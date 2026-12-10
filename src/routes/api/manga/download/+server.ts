import { error, json } from '@sveltejs/kit';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isMangaSource, mangaCopyLookups, mangaPages, mangaSeries } from '$lib/server/mangaCatalog';
import { mangaMetadata } from '$lib/server/mangaMetadata';
import { atsuPageAsset } from '$lib/server/mangaAtsumaru';
import { fetchAtsumaruImage, fetchToonkotsuImage, toonkotsuAssetRequest } from '$lib/server/mangaProviders';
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

function extFrom(contentType: string, url: string): string {
	const ct = contentType.toLowerCase();
	if (ct.includes('avif')) return 'avif';
	if (ct.includes('webp')) return 'webp';
	if (ct.includes('png')) return 'png';
	if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
	const m = url.match(/\.(avif|webp|png|jpe?g)(?:$|\?)/i);
	return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

async function fetchPageBytes(url: string): Promise<{ bytes: Uint8Array; ext: string } | null> {
	try {
		if (url.startsWith('/api/manga/atsumaru/')) {
			const rest = url.slice('/api/manga/atsumaru/'.length);
			const upstream = atsuPageAsset(rest);
			if (!upstream) return null;
			const got = await fetchAtsumaruImage(upstream);
			return got?.length ? { bytes: new Uint8Array(got), ext: extFrom('', upstream) } : null;
		}
		if (url.startsWith('/api/manga/toonkotsu/')) {
			const parts = url.slice('/api/manga/toonkotsu/'.length).split('/');
			if (parts.length < 3) return null;
			const req = toonkotsuAssetRequest(parts[0], parts[1], parts.slice(2).join('/'));
			if (!req) return null;
			const got = await fetchToonkotsuImage(req);
			return got?.length ? { bytes: new Uint8Array(got), ext: extFrom('', url) } : null;
		}
		if (!/^https:\/\//i.test(url)) return null;
		const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15_000) });
		if (!res.ok) return null;
		const bytes = new Uint8Array(await res.arrayBuffer());
		if (!bytes.length) return null;
		return { bytes, ext: extFrom(res.headers.get('content-type') || '', url) };
	} catch {
		return null;
	}
}

function safeFilename(raw: string): string {
	return raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'chapter';
}

async function packChapters(opts: {
	title: string;
	source: string;
	chapterIds: string[];
	format: 'cbz' | 'zip';
	year?: number;
	edition?: string;
	metaId?: number;
}): Promise<{ zip: Uint8Array; filename: string; pageCount: number }> {
	const { title, source, chapterIds, format, year, edition, metaId } = opts;
	if (!title || !isMangaSource(source) || !chapterIds.length) error(400, 'Missing chapter parameters');

	const metadata = mangaMetadata(title, year, metaId);
	const lookups = mangaCopyLookups(title, year, edition, metadata);
	const copy = await lookups.find((item) => item.source === source)?.copy;
	if (!copy) error(404, 'Manga source not found');

	const series = await mangaSeries(copy).catch(() => null);
	const entries: { name: string; data: Uint8Array }[] = [];
	const multi = chapterIds.length > 1;
	const labels: string[] = [];

	for (const chapterId of chapterIds.slice(0, 25)) {
		const chapter = series?.chapters.find((c) => c.id === chapterId);
		const pages = await mangaPages(copy, chapterId).catch(() => null);
		if (!pages?.length) continue;
		const results: ({ bytes: Uint8Array; ext: string } | null)[] = new Array(pages.length).fill(null);
		let cursor = 0;
		const worker = async () => {
			while (cursor < pages.length) {
				const idx = cursor++;
				results[idx] = await fetchPageBytes(pages[idx].url);
			}
		};
		await Promise.all(Array.from({ length: Math.min(6, pages.length) }, () => worker()));
		const pad = String(pages.length).length < 3 ? 3 : String(pages.length).length;
		const chLabel = safeFilename(chapter?.label || chapterId);
		labels.push(chLabel);
		for (let i = 0; i < results.length; i++) {
			const item = results[i];
			if (!item) continue;
			const base = `${String(i + 1).padStart(pad, '0')}.${item.ext}`;
			entries.push({ name: multi ? `${chLabel}/${base}` : base, data: item.bytes });
		}
	}
	if (!entries.length) error(502, 'Could not download chapter pages');

	const zip = buildZip(entries);
	const ext = format === 'zip' ? 'zip' : 'cbz';
	const suffix = multi ? `${labels[0]} to ${labels[labels.length - 1]} (${labels.length} chapters)` : (labels[0] || 'Chapter');
	const filename = `${safeFilename(title)} - ${safeFilename(suffix)}.${ext}`;
	return { zip, filename, pageCount: entries.length };
}

export const GET: RequestHandler = async ({ url }) => {
	if (url.searchParams.get('defaultDir') === '1') {
		return json({ dir: join(homedir(), 'Downloads', 'Catalog Manga') });
	}
	const title = (url.searchParams.get('title') ?? '').trim();
	const source = url.searchParams.get('source') ?? '';
	const single = (url.searchParams.get('chapter') ?? '').trim();
	const multiRaw = (url.searchParams.get('chapters') ?? '').trim();
	const chapterIds = multiRaw ? multiRaw.split(',').map((s) => s.trim()).filter(Boolean) : (single ? [single] : []);
	const format: 'cbz' | 'zip' = url.searchParams.get('format') === 'zip' ? 'zip' : 'cbz';
	const year = Number(url.searchParams.get('year')) || undefined;
	const edition = url.searchParams.get('edition') || undefined;
	const metaId = Number(url.searchParams.get('meta')) || undefined;

	const { zip, filename } = await packChapters({ title, source, chapterIds, format, year, edition, metaId });
	const cleanName = filename.replace(/"/g, '');
	// HTTP header ByteString must be ASCII (<= 255); keep full UTF-8 name in filename*=
	const asciiName = cleanName.replace(/[^\x20-\x7e]+/g, '').replace(/\s+/g, ' ').trim() || `chapter.${format}`;
	return new Response(new Uint8Array(zip), {
		headers: {
			'content-type': format === 'zip' ? 'application/zip' : 'application/octet-stream',
			'content-disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(cleanName)}`,
			'content-length': String(zip.length),
			'cache-control': 'private, no-store'
		}
	});
};

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as {
		title?: string;
		source?: string;
		chapters?: string[];
		format?: 'cbz' | 'zip';
		saveDir?: string;
		year?: number;
		edition?: string;
		metaId?: number;
		rawFilename?: string;
		rawBase64?: string;
	} | null;
	if (body?.rawFilename && body.rawBase64) {
		const targetDir = resolve((body.saveDir || '').trim() || join(homedir(), 'Downloads', 'Catalog Manga'));
		await mkdir(targetDir, { recursive: true });
		const safeName = body.rawFilename.replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'chapter.png';
		const savedPath = join(targetDir, safeName);
		await writeFile(savedPath, Buffer.from(body.rawBase64, 'base64'));
		return json({ ok: true, savedPath });
	}
	if (!body?.title || !body.source || !Array.isArray(body.chapters) || !body.chapters.length) {
		error(400, 'Missing chapter parameters');
	}
	const format: 'cbz' | 'zip' = body.format === 'zip' ? 'zip' : 'cbz';
	const { zip, filename, pageCount } = await packChapters({
		title: body.title.trim(),
		source: body.source,
		chapterIds: body.chapters.map(String),
		format,
		year: body.year,
		edition: body.edition,
		metaId: body.metaId
	});
	const targetDir = resolve((body.saveDir || '').trim() || join(homedir(), 'Downloads', 'Catalog Manga'));
	await mkdir(targetDir, { recursive: true });
	const fullPath = join(targetDir, filename);
	await writeFile(fullPath, zip);
	return json({ ok: true, savedPath: fullPath, filename, pageCount });
};
