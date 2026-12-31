import { error, json, type RequestEvent } from '@sveltejs/kit';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { onThisComputer } from '$lib/server/profile';
import { isMangaSource, mangaCopyOn, mangaPages, mangaSeries } from '$lib/server/mangaCatalog';
import { mangaMetadata } from '$lib/server/mangaMetadata';
import { pictureType } from '$lib/server/mangaProviders';
import type { RequestHandler } from './$types';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Minimal CRC-32 table + uncompressed ZIP (CBZ) builder — zero external dependencies.
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
	let c = i;
	for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
	CRC_TABLE[i] = c >>> 0;
}
function crc32(buf: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
	const enc = new TextEncoder();
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = enc.encode(entry.name);
		const crc = crc32(entry.data);
		const size = entry.data.length;

		const local = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, 0x0800, true);
		lv.setUint16(8, 0, true); // store (images are already compressed)
		lv.setUint32(14, crc, true);
		lv.setUint32(18, size, true);
		lv.setUint32(22, size, true);
		lv.setUint16(26, nameBytes.length, true);
		local.set(nameBytes, 30);
		locals.push(local, entry.data);

		const central = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(central.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, 0x0800, true);
		cv.setUint16(10, 0, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, size, true);
		cv.setUint32(24, size, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint32(42, offset, true);
		central.set(nameBytes, 46);
		centrals.push(central);

		offset += local.length + size;
	}

	const centralSize = centrals.reduce((sum, b) => sum + b.length, 0);
	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, centralSize, true);
	ev.setUint32(16, offset, true);

	const total = offset + centralSize + eocd.length;
	const out = new Uint8Array(total);
	let pos = 0;
	for (const part of locals) { out.set(part, pos); pos += part.length; }
	for (const part of centrals) { out.set(part, pos); pos += part.length; }
	out.set(eocd, pos);
	return out;
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };
type Picture = { bytes: Uint8Array<ArrayBuffer>; type: string };

/** A page's picture: Catalog's own address where the reader shows it by one (`ask` is the request's own fetch), else the site's. Asked twice. */
async function pagePicture(ask: typeof fetch, address: string): Promise<Picture | null> {
	// Only Catalog's own address (one leading slash; `//host` would leave this server) or a plain https page URL. Anything else (http, localhost, LAN) is refused.
	const own = /^\/(?!\/)/.test(address);
	let remote = false;
	if (!own) {
		try {
			remote = new URL(address).protocol === 'https:';
		} catch {}
		if (!remote) return null;
	}
	for (let go = 0; go < 2; go++) {
		const answer = await (own
			? ask(address)
			: fetch(address, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) })
		).catch(() => null);
		const bytes = answer?.ok ? new Uint8Array(await answer.arrayBuffer().catch(() => new ArrayBuffer(0))) : null;
		const type = bytes && pictureType(bytes);
		if (bytes && type) return { bytes, type };
	}
	return null;
}

function safeFilename(raw: string): string {
	return raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'chapter';
}

type Wanted = { title: string; source: unknown; year?: number; edition?: string; metaId?: number; lang?: unknown };

/** A MangaDex locale ("es-la", "pt-br") from a link; anything else is the profile's own choice. */
const langCode = (value: unknown) => {
	const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
	return /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/.test(raw) ? raw : undefined;
};

async function copyOf({ title, source, year, edition, metaId, lang }: Wanted) {
	if (!title || !isMangaSource(source)) error(400, 'Missing chapter parameters');
	const copy = await mangaCopyOn(source, title, year, edition, mangaMetadata(title, year, metaId), langCode(lang)).catch(() => undefined);
	if (!copy) error(404, 'Manga source not found');
	return copy;
}

/**
 * One chapter of a whole manga (src/lib/wholeManga.svelte.ts), in a folder named after it. One that's there already
 * isn't fetched again. (With pages missing it's named otherwise, so that one is.)
 */
async function saveOneOfAll(ask: typeof fetch, wanted: Wanted, chapterId: string, format: 'cbz' | 'zip', root: string) {
	const folder = join(root, safeFilename(wanted.title).replace(/[. ]+$/, '') || 'Manga');
	await mkdir(folder, { recursive: true }).catch(() => error(400, "Catalog can't write to that folder."));
	const series = await mangaSeries(await copyOf(wanted)).catch(() => null);
	const listed = series ? [...series.chapters, ...series.pieces] : [];
	const label = listed.find((one) => one.id === chapterId)?.label ?? '';
	// (Two of the same name: the second would be taken for the first.)
	const twin = listed.filter((one) => safeFilename(one.label) === safeFilename(label)).length > 1 ? ` [${safeFilename(chapterId)}]` : '';
	const nameOf = (more = '') => `${safeFilename(wanted.title)} - ${safeFilename(label || chapterId)}${twin}${more}.${format}`;
	if (await access(join(folder, nameOf())).then(() => true, () => false)) return { folder, missing: 0 };
	const { zip, missing } = await packChapters(ask, wanted, [chapterId], format);
	await save(folder, nameOf(missing ? ` (${missing} ${missing === 1 ? 'page' : 'pages'} missing)` : ''), zip);
	return { folder, missing };
}

/** Chapters in one file at most: the reader asks for more in several (src/lib/chapterDownload.svelte.ts). */
const MOST = 25;

async function packChapters(ask: typeof fetch, wanted: Wanted, chapterIds: string[], format: 'cbz' | 'zip') {
	if (!chapterIds.length || chapterIds.length > MOST) error(400, 'Missing chapter parameters');
	const copy = await copyOf(wanted);
	const series = await mangaSeries(copy).catch(() => null);
	const listed = series ? [...series.chapters, ...series.pieces] : [];
	const entries: { name: string; data: Uint8Array }[] = [];
	const multi = chapterIds.length > 1;
	const labels: string[] = [];
	let missing = 0;

	for (const chapterId of chapterIds) {
		const pages = await mangaPages(copy, chapterId).catch(() => null);
		if (!pages?.length) continue;
		const results: (Picture | null)[] = [];
		let cursor = 0;
		const worker = async () => {
			while (cursor < pages.length) {
				const idx = cursor++;
				results[idx] = await pagePicture(ask, pages[idx].url);
			}
		};
		await Promise.all(Array.from({ length: Math.min(6, pages.length) }, () => worker()));
		const digits = Math.max(3, String(pages.length).length);
		const chLabel = safeFilename(listed.find((c) => c.id === chapterId)?.label || chapterId);
		labels.push(chLabel);
		for (const [i, item] of results.entries()) {
			if (!item) {
				missing++;
				continue;
			}
			const base = `${String(i + 1).padStart(digits, '0')}.${EXTENSIONS[item.type]}`;
			entries.push({ name: multi ? `${chLabel}/${base}` : base, data: item.bytes });
		}
	}
	if (!entries.length) error(502, "Couldn't download the chapter's pages");

	const suffix = multi ? `${labels[0]} to ${labels[labels.length - 1]} (${labels.length} chapters)` : labels[0];
	// (Said in the name too: a chapter's own link on the page has nowhere else to say it.)
	const lost = missing ? ` (${missing} ${missing === 1 ? 'page' : 'pages'} missing)` : '';
	const filename = `${safeFilename(wanted.title)} - ${safeFilename(suffix)}${lost}.${format}`;
	return { zip: buildZip(entries), filename, pageCount: entries.length, missing };
}

const USUAL_FOLDER = join(homedir(), 'Downloads', 'Catalog Manga');

/**
 * The folder to save in, made if it isn't there. Another one than the usual can only be picked on the computer
 * itself: until 2026-12-23 any device could have any file written anywhere, among the programs Windows starts too.
 */
async function folderFor(typed: string | undefined, event: RequestEvent): Promise<string> {
	const wanted = (typed ?? '').trim();
	const folder = isAbsolute(wanted) && onThisComputer(event) ? resolve(wanted) : USUAL_FOLDER;
	await mkdir(folder, { recursive: true }).catch(() => error(400, "Catalog can't write to that folder."));
	return folder;
}

async function save(folder: string, name: string, bytes: Uint8Array): Promise<string> {
	const path = join(folder, name);
	await writeFile(path, bytes).catch(() => error(400, "Catalog can't write to that folder."));
	return path;
}

/**
 * Chapters as a file (`chapter`, or `chapters` with commas between), for a browser to save. With `page` too, one
 * page's picture: for a page shown straight from its site, where a browser doesn't hand the picture over.
 */
export const GET: RequestHandler = async (event) => {
	const given = event.url.searchParams;
	if (given.get('defaultDir') === '1') return json({ dir: USUAL_FOLDER, here: onThisComputer(event) });
	const wanted = {
		title: (given.get('title') ?? '').trim(),
		source: given.get('source'),
		year: Number(given.get('year')) || undefined,
		edition: given.get('edition') || undefined,
		metaId: Number(given.get('meta')) || undefined,
		lang: given.get('lang') ?? undefined
	};
	const chapters = (given.get('chapters') ?? given.get('chapter') ?? '').split(',').map((id) => id.trim()).filter(Boolean);

	const page = given.get('page');
	if (page !== null) {
		const pages = await mangaPages(await copyOf(wanted), chapters[0] ?? '').catch(() => null);
		const address = pages?.[Number(page)]?.url;
		const picture = address ? await pagePicture(event.fetch, address) : null;
		if (!picture) error(502);
		return new Response(picture.bytes, { headers: { 'content-type': picture.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600' } });
	}

	const format = given.get('format') === 'zip' ? 'zip' : 'cbz';
	const { zip, filename, missing } = await packChapters(event.fetch, wanted, chapters, format);
	// HTTP header ByteString must be ASCII (<= 255); keep full UTF-8 name in filename*=
	const asciiName = filename.replace(/[^\x20-\x7e]+/g, '').replace(/\s+/g, ' ').trim() || `chapter.${format}`;
	return new Response(new Uint8Array(zip), {
		headers: {
			'content-type': format === 'zip' ? 'application/zip' : 'application/octet-stream',
			'content-disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
			'content-length': String(zip.length),
			'x-missing-pages': String(missing),
			'cache-control': 'private, no-store'
		}
	});
};

/** Saves on the computer: chapters (as a CBZ or ZIP), or a chapter the reader made into one long picture (a form with the picture in it). */
export const POST: RequestHandler = async (event) => {
	if (event.request.headers.get('content-type')?.startsWith('multipart/form-data')) {
		const form = await event.request.formData().catch(() => null);
		const sent = form?.get('picture');
		const picture = sent instanceof File ? new Uint8Array(await sent.arrayBuffer()) : null;
		if (!form || !picture || pictureType(picture) !== 'image/jpeg') error(415, "That isn't a picture.");
		const said = (name: string) => safeFilename(String(form.get(name) ?? ''));
		const folder = await folderFor(String(form.get('saveDir') ?? ''), event);
		return json({ ok: true, savedPath: await save(folder, `${said('title')} - ${said('label')}.jpg`, picture) });
	}
	const body = (await event.request.json().catch(() => null)) as (Wanted & { chapters?: unknown[]; format?: string; saveDir?: string; whole?: boolean }) | null;
	if (!body?.title || !Array.isArray(body.chapters)) error(400, 'Missing chapter parameters');
	// (Before the pages are fetched, which takes a while.)
	const folder = await folderFor(body.saveDir, event);
	if (body.whole) return json(await saveOneOfAll(event.fetch, { ...body, title: body.title.trim() }, String(body.chapters[0] ?? ''), body.format === 'zip' ? 'zip' : 'cbz', folder));
	const { zip, filename, pageCount, missing } = await packChapters(
		event.fetch, { ...body, title: body.title.trim() }, body.chapters.map(String), body.format === 'zip' ? 'zip' : 'cbz'
	);
	return json({ ok: true, savedPath: await save(folder, filename, zip), pageCount, missing });
};
