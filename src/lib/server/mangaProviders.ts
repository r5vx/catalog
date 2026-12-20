import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chapterNumber, mangaChapterLabel, type MangaChapter, type MangaPage, type MangaSource, type MangaTitle } from '../manga';
import { electronClearanceCookies, electronSitePageFetch } from './electron-fetch';
import { atsuChapters, atsuPages, atsuTitles } from './mangaAtsumaru';

const weeb = 'https://weebcentral.com';
const dot = 'https://mangadot.net';
const toon = 'https://toonkotsu.com';
const atsu = 'https://atsu.moe';
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (match, entity: string) => {
	if (!entity.startsWith('#')) return entities[entity] ?? match;
	const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
	return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
}).trim();

function image(value: unknown, base: string, allowed: (url: URL) => boolean) {
	if (typeof value !== 'string' || !value) return '';
	try {
		const url = new URL(value, base);
		return url.protocol === 'https:' && !url.username && !url.password && allowed(url) ? url.href : '';
	} catch { return ''; }
}

const weebCover = (value: unknown) => image(value, weeb, url => url.hostname === 'temp.compsci88.com' && url.pathname.startsWith('/cover/'));
const dotCover = (value: unknown) => image(value, dot, url => url.origin === dot && url.pathname.startsWith('/uploads/'));
const dotPage = (value: unknown) => image(value, dot, url => url.origin === dot && url.pathname.startsWith('/chapters/'));

async function publicText(base: string, path: string) {
	const response = await fetch(base + path, {
		headers: { 'user-agent': userAgent },
		signal: AbortSignal.timeout(9000)
	});
	if (!response.ok || response.headers.get('cf-mitigated') === 'challenge') throw new Error(`Source HTTP ${response.status}`);
	return response.text();
}

async function atsuJson(path: string, params: Record<string, string>) {
	const requestPath = path + '?' + new URLSearchParams(params);
	try {
		return JSON.parse(await publicText(atsu, requestPath));
	} catch {
		const response = await electronSitePageFetch(atsu, atsu + requestPath, { Accept: 'application/json' }, 'GET', undefined, false);
		if (response?.status !== 200 || response.challenged) throw new Error('Atsumaru unavailable');
		return JSON.parse(response.body);
	}
}

/**
 * MangaDot serves its page data to a browser, but a plain request to its /api chapter routes gets
 * a Cloudflare challenge. Ask from a real Electron page as the fallback when plain fetch is refused.
 */
async function dotText(path: string) {
	try {
		return await publicText(dot, path);
	} catch (error) {
		const fetchPage = () => electronSitePageFetch(dot, dot + path, { Accept: 'application/json, text/x-script, */*' }, 'GET', undefined, true);
		let response = await fetchPage();
		if (!response || response.status !== 200 || response.challenged || !response.body) {
			await new Promise(resolve => setTimeout(resolve, 800));
			response = await fetchPage();
		}
		if (!response || response.status !== 200 || response.challenged || !response.body) throw error;
		return response.body;
	}
}

let dotClearing: Promise<unknown> | null = null;
/** One browser check at a time while a chapter's images all find the old cf_clearance expired. */
function refreshMangadotClearance(): Promise<unknown> {
	if (!dotClearing) {
		dotClearing = electronSitePageFetch(dot, dot + '/', { Accept: 'text/html' }, 'GET', undefined, true)
			.catch(() => null)
			.finally(() => { dotClearing = null; });
	}
	return dotClearing;
}

/** MangaDot's chapter images need the cf_clearance cookie from the site-check browser session. */
export async function fetchMangadotImage(url: string): Promise<Buffer | null> {
	let target: URL;
	try {
		target = new URL(url);
	} catch {
		return null;
	}
	if (target.origin !== dot || !target.pathname.startsWith('/chapters/')) return null;
	const attempt = async (): Promise<Buffer | null> => {
		const clearance = await electronClearanceCookies();
		const cookie = clearance.cookies.find(c => /(?:^|\.)mangadot\.net$/i.test(c.domain));
		if (!cookie) return null;
		try {
			const response = await fetch(target, {
				headers: { Cookie: `cf_clearance=${cookie.value}`, 'User-Agent': clearance.userAgent || userAgent, Referer: dot + '/' },
				redirect: 'error',
				signal: AbortSignal.timeout(25_000)
			});
			if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
				await response.body?.cancel();
				return null;
			}
			const bytes = Buffer.from(await response.arrayBuffer());
			return bytes.length >= 12 && bytes.length <= 16 * 1024 * 1024 ? bytes : null;
		} catch {
			return null;
		}
	};
	let bytes = await attempt();
	if (!bytes) {
		// A cf_clearance can be present and still refused by Cloudflare. Clear it once as a page,
		// then retry with the new cookie; one shared check covers all pages asked for together.
		await refreshMangadotClearance();
		bytes = await attempt();
	}
	return bytes;
}

const curl = promisify(execFile);
const toonSeriesId = /^w[a-z0-9]{5,20}$/;
const toonChapterId = /^w[a-z0-9]{5,20}~[a-z0-9-]{1,20}~[a-z0-9-]{1,24}~ch\d+(?:\.\d+)?$/;
const toonCoverFile = /^[a-f0-9]{24,64}\.(?:jpe?g|png|webp|avif)$/i;
const toonMaxBytes = 16 * 1024 * 1024;
const toonRedirectStatuses = new Set([301, 302, 303, 307, 308]);

export function parseToonkotsuCurl(stdout: Buffer) {
	const end = stdout.lastIndexOf(0x0a);
	const statusLine = end < 0 ? null : /^(\d{3}) ([^\r\n]*)$/.exec(stdout.subarray(end + 1).toString());
	if (!statusLine) throw new Error('Unexpected Toonkotsu response');
	const status = Number(statusLine[1]);
	if (status === 200) return stdout.subarray(0, end);
	if (toonRedirectStatuses.has(status) && statusLine[2]) return { location: statusLine[2] };
	throw new Error(`Toonkotsu HTTP ${status}`);
}

async function toonRequest(url: string, referer: string): Promise<Buffer | { location: string }> {
	const headers = { 'user-agent': userAgent, referer: toon + referer };
	if (process.platform === 'win32') {
		const command = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
		const { stdout } = await curl(command, [
			'--disable', '--fail', '--silent', '--show-error', '--globoff', '--proto', '=https', '--max-time', '9',
			'--max-filesize', String(toonMaxBytes), '--user-agent', userAgent, '--referer', headers.referer,
			'--write-out', '\n%{http_code} %{redirect_url}', url
		], { windowsHide: true, encoding: 'buffer', maxBuffer: toonMaxBytes });
		return parseToonkotsuCurl(stdout);
	}
	const response = await fetch(url, { headers, signal: AbortSignal.timeout(9000), redirect: 'manual' });
	if (!response.ok || response.headers.get('cf-mitigated') === 'challenge') {
		await response.body?.cancel();
		const location = response.headers.get('location');
		if (toonRedirectStatuses.has(response.status) && location) return { location };
		throw new Error(`Toonkotsu HTTP ${response.status}`);
	}
	return readImageBody(response);
}

export async function fetchAtsumaruImage(url: string) {
	const response = await fetch(url, { headers: { 'user-agent': userAgent }, signal: AbortSignal.timeout(9000), redirect: 'error' });
	if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
		await response.body?.cancel();
		throw new Error('Atsumaru image unavailable');
	}
	return readImageBody(response);
}

async function readImageBody(response: Response) {
	if (!response.body) throw new Error('Image response is empty');
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > toonMaxBytes) throw new Error('Image response is too large');
			chunks.push(value);
		}
	} finally {
		if (size > toonMaxBytes) await reader.cancel();
		reader.releaseLock();
	}
	return Buffer.concat(chunks);
}

async function toonFetch(path: string, referer = '/') {
	const answer = await toonRequest(toon + path, referer);
	if (!Buffer.isBuffer(answer)) throw new Error('Unexpected Toonkotsu redirect');
	return answer;
}

export function toonkotsuAssetRequest(asset: string, id: string, file: string) {
	if (asset === 'cover' && toonSeriesId.test(id) && toonCoverFile.test(file))
		return { path: `/api/cover/${id}/${file}?s=512`, referer: '/manga/' + id };
	if (asset === 'page' && toonChapterId.test(id) && /^(?:0|[1-9]\d{0,2})$/.test(file))
		return { path: `/api/page/${id}/data/${file}`, referer: '/read/' + id };
	return null;
}

export function toonkotsuImageType(bytes: Uint8Array) {
	const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (data.length < 12) return null;
	if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
	if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
	if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
	if (['ftypavif', 'ftypavis'].includes(data.toString('ascii', 4, 12))) return 'image/avif';
	return null;
}

function allowedToonkotsuTarget(target: URL) {
	if (target.username || target.password || target.hash) return false;
	if (target.origin === 'https://img.toonkotsu.com' && target.pathname.startsWith('/api/page/')) return true;
	if (target.origin === 'https://i.cloudsstrservices.top' && target.pathname.startsWith('/p/') && target.pathname.length > 3) return true;
	return false;
}

export async function fetchToonkotsuImage(request: NonNullable<ReturnType<typeof toonkotsuAssetRequest>>) {
	let current = toon + request.path;
	let atFinalCdn = false;
	for (let hop = 0; hop < 3; hop++) {
		const answer = await toonRequest(current, request.referer);
		if (Buffer.isBuffer(answer)) return answer;
		if (atFinalCdn) throw new Error('Unexpected Toonkotsu CDN redirect');
		const target = new URL(answer.location);
		if (!allowedToonkotsuTarget(target)) throw new Error('Untrusted Toonkotsu image redirect');
		atFinalCdn = target.origin === 'https://i.cloudsstrservices.top';
		current = target.href;
	}
	throw new Error('Unexpected Toonkotsu CDN redirect');
}

function toonCover(id: string, raw?: string) {
	const file = raw?.match(/\/api\/cover\/[a-z0-9]+\/([^?"&]+)/)?.[1];
	return file && toonkotsuAssetRequest('cover', id, file) ? `/api/manga/toonkotsu/cover/${id}/${file}` : '';
}

export function toonkotsuTitles(html: string): MangaTitle[] {
	return [...html.matchAll(/<article\b[^>]*\bdata-card="([^"]+)"[^>]*>([^]*?)<\/article>/g)]
		.flatMap(([, id, card]) => {
			const rawName = card.match(/<h3\b[^>]*\bclass="card-name"[^>]*>([^]*?)<\/h3>/)?.[1];
			if (!rawName || !toonSeriesId.test(id)) return [];
			const enName = rawName.match(/<span\b[^>]*\bclass="name-en"[^>]*>([^]*?)<\/span>/)?.[1];
			const name = enName ?? rawName.replace(/<span\b[^>]*\bclass="name-native"[^>]*>[^]*?<\/span>/g, '');
			const title = plain(name) || plain(rawName);
			if (!title) return [];
			const cover = toonCover(id, card.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1]);
			const kind = plain(card.match(/\bclass="card-foot-kind"[^>]*>([^<]+)/)?.[1] ?? '');
			return [{ source: 'toonkotsu' as const, id, title, cover, longStrip: /^Manhwa$/i.test(kind) }];
		});
}

type ToonChapter = { id: string; number?: number | string | null; title?: string | null; label?: string; pages?: number; external?: unknown; lang?: string };

function toonkotsuChapterRows(rows: ToonChapter[], series: string) {
	const result = new Map<number | string, MangaChapter>();
	for (const row of rows) {
		if (!toonChapterId.test(row.id) || !row.id.startsWith(series + '~') ||
			row.external || (row.pages !== undefined && row.pages <= 0) || (row.lang && row.lang !== 'en')) continue;
		const rawNumber = row.number ?? row.label?.match(/^Ch\.\s*(\d+(?:\.\d+)?)/)?.[1] ?? row.id.split('~ch').at(-1);
		const number = rawNumber != null && rawNumber !== '' && Number.isFinite(Number(rawNumber)) ? chapterNumber(Number(rawNumber)) : null;
		const label = mangaChapterLabel(number, row.title?.trim() || row.label?.trim());
		const key = number ?? row.id;
		if (!result.has(key)) result.set(key, { id: row.id, number, label, ...(row.pages ? { pages: row.pages } : {}) });
	}
	return [...result.values()].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

export function toonkotsuSeries(html: string, title: MangaTitle, rows?: ToonChapter[]) {
	const description = html.match(/<meta property="og:description" content="([^"]*)"/)?.[1];
	const cover = toonCover(title.id, html.match(/<img\b[^>]*\bsrc="(\/api\/cover\/[^"]+)"/)?.[1]) || title.cover;
	const rendered = [...html.matchAll(/href="\/read\/([^"]+)"[^>]*>\s*<span\b[^>]*>([^<]+)<\/span>\s*<span\b[^>]*>([^]*?)<\/span>/g)]
		.map(([, id, label, chapterTitle]) => ({ id, label: plain(label), title: plain(chapterTitle) }));
	const chapters = toonkotsuChapterRows(rows ?? [], title.id);
	return { title: { ...title, description: description ? plain(description) : title.description, cover },
		chapters: chapters.length ? chapters : toonkotsuChapterRows(rendered, title.id) };
}

export function toonkotsuPages(html: string, id: string, series: string): MangaPage[] {
	if (!toonChapterId.test(id) || !id.startsWith(series + '~')) return [];
	let flight = '';
	for (const [, chunk] of html.matchAll(/<script>self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/g))
		flight += JSON.parse(chunk) as string;
	for (const line of flight.split('\n')) {
		if (!line.includes('"chapter":{"id":"' + id + '"')) continue;
		const payload = JSON.parse(line.slice(line.indexOf(':') + 1));
		if (!Array.isArray(payload)) continue;
		for (const entry of payload) {
			const props = Array.isArray(entry) ? entry[3] : undefined;
			const pages = props?.chapter?.pages;
			if (props?.manga?.id !== series || props?.chapter?.id !== id || props?.chapter?.external ||
				!Number.isInteger(pages) || pages < 1 || pages > 1000) continue;
			return Array.from({ length: pages }, (_, index) => ({ url: `/api/manga/toonkotsu/page/${id}/${index}` }));
		}
	}
	return [];
}

export function readMangaDotData(text: string, route: string) {
	const table: unknown[] = JSON.parse(text);
	const decode = (index: unknown, depth = 0): any => {
		if (typeof index !== 'number' || depth > 16) return undefined;
		const value = table[index];
		if (Array.isArray(value)) return value.map(item => decode(item, depth + 1));
		if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
			.filter(([key]) => /^_\d+$/.test(key))
			.map(([key, item]) => [String(table[Number(key.slice(1))]), decode(item, depth + 1)]));
		return value;
	};
	const root = table[0];
	if (!root || typeof root !== 'object') throw new Error('MangaDot loader missing');
	const entry = Object.entries(root).find(([key]) => table[Number(key.slice(1))] === 'pages/' + route);
	const data = decode(entry?.[1])?.data;
	if (!data) throw new Error('MangaDot loader missing');
	return data;
}

function dotTitle(row: { id: number; title: string; photo?: string; year?: number; description?: string; is_longstrip?: boolean }): MangaTitle {
	return { source: 'mangadot', id: String(row.id), title: row.title, cover: dotCover(row.photo),
		year: Number(row.year) || undefined, description: row.description?.trim(), longStrip: row.is_longstrip };
}

export function weebTitles(html: string): MangaTitle[] {
	return [...html.matchAll(/href="(?:https:\/\/weebcentral\.com)?\/series\/([0-9A-Z]{26})\/([\w%-]+)"([^]*?)<\/a>/g)]
		.flatMap(([, id, slug, body]) => {
			const cover = weebCover(body.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1]);
			if (!cover) return [];
			const title = plain(body.match(/<img\b[^>]*\balt="([^"]+) cover"/)?.[1] ?? decodeURIComponent(slug).replace(/-/g, ' '));
			const year = Number(body.match(/Released:\s*<\/strong>\s*<span>(\d{4})<\/span>/)?.[1]) || undefined;
			return [{ source: 'weebcentral' as const, id: id + '/' + slug, title, cover, year }];
		});
}

export function weebLatestUpdates(html: string) {
	const distinct = new Set<string>();
	return [...html.matchAll(/<article\b[^>]*data-tip="[^"]+"[^>]*>([^]*?)<\/article>/g)]
		.flatMap(([, body]) => {
			const [title] = weebTitles(body);
			const chapter = body.match(/href="(?:https:\/\/weebcentral\.com)?\/chapters\/([0-9A-Z]{26})"/)?.[1];
			const time = body.match(/\bdatetime="([^"]+)"/)?.[1];
			const label = [...body.matchAll(/<span>([^<]+)<\/span>/g)].map(([, text]) => plain(text)).find(Boolean);
			const key = title && chapter && title.id + ':' + chapter;
			if (!key || !time || distinct.has(key)) return [];
			distinct.add(key);
			return [{ ...title, chapter, time, label }];
		}).slice(0, 16);
}

export function weebChapters(html: string): MangaChapter[] {
	const chapters = new Map<string, MangaChapter>();
	for (const [, id, body] of html.matchAll(/href="(?:https:\/\/weebcentral\.com)?\/chapters\/([0-9A-Z]{26})"[^>]*>([^]*?)<\/a>/g)) {
		const label = [...body.matchAll(/<span\b[^>]*>([^<>]+)<\/span>/g)].map(([, value]) => plain(value)).find(Boolean);
		if (!label) continue;
		const number = label.match(/^Chapter\s+(\d+(?:\.\d+)?)(?![\d.\w])/i);
		const out = body.match(/\bdatetime="(\d{4}-\d\d-\d\dT[\d:.]+Z)"/)?.[1];
		chapters.set(id, { id, label, number: number ? Number(number[1]) : null, ...(out ? { out } : {}) });
	}
	return [...chapters.values()].reverse();
}

export function dotChapters(rows: { id: number; source: string; chapter_number: number; chapter_title?: string; language: string; page_count?: number; volume?: number; volume_number?: number }[]) {
	const chapters = new Map<number, MangaChapter>();
	for (const row of rows) {
		if (row.language !== 'en' || !Number.isFinite(row.chapter_number) || !Number.isSafeInteger(row.id) ||
			!row.page_count || !/^[a-z0-9_-]+$/.test(row.source)) continue;
		const number = chapterNumber(row.chapter_number);
		if ((chapters.get(number)?.pages ?? 0) >= row.page_count) continue;
		const label = mangaChapterLabel(number, row.chapter_title?.trim());
		const volume = Number(row.volume_number ?? row.volume);
		chapters.set(number, { id: row.id + ':' + row.source, number, label, pages: row.page_count, ...(volume > 0 && Number.isInteger(volume) ? { volume } : {}) });
	}
	return [...chapters.values()].sort((a, b) => a.number! - b.number!);
}

export async function searchMangaSource(source: MangaSource, query: string) {
	if (source === 'atsumaru') return atsuTitles(await atsuJson('/collections/manga/documents/search', {
		q: query, query_by: 'title', filter_by: 'isAdult:=false', per_page: '24'
	}));
	if (source === 'weebcentral') return weebTitles(await publicText(weeb, '/search/data?text=' + encodeURIComponent(query)));
	if (source === 'toonkotsu') return toonkotsuTitles((await toonFetch('/browse' + (query ? '?q=' + encodeURIComponent(query) : ''))).toString());
	const data = readMangaDotData(await dotText('/search.data?search=' + encodeURIComponent(query)), 'SearchPage');
	return (data.payload?.manga_list ?? []).filter((row: { title?: string; id?: number }) =>
		typeof row.title === 'string' && Number.isSafeInteger(row.id)).map(dotTitle) as MangaTitle[];
}

export async function mangaSourceSeries(title: MangaTitle): Promise<{ title: MangaTitle; chapters: MangaChapter[] }> {
	if (title.source === 'atsumaru') {
		if (!/^[a-z0-9]{1,32}$/i.test(title.id)) throw new Error('Invalid Atsumaru series');
		const [info, page] = await Promise.all([
			atsuJson('/api/manga/info', { mangaId: title.id }),
			atsuJson('/api/manga/page', { id: title.id }).catch(() => null)
		]);
		if (info?.id !== title.id || info.isAdult !== false) throw new Error('Atsumaru series unavailable');
		return { title: { ...title, longStrip: info.forceStrip === true || /manhwa|manhua/i.test(info.type ?? ''),
			description: typeof page?.mangaPage?.synopsis === 'string' ? plain(page.mangaPage.synopsis) : undefined },
			chapters: atsuChapters(info) };
	}
	if (title.source === 'weebcentral') {
		const id = title.id.split('/')[0];
		const [html, list] = await Promise.all([publicText(weeb, '/series/' + title.id), publicText(weeb, '/series/' + id + '/full-chapter-list')]);
		const raw = html.match(/<strong>Description<\/strong>\s*<p[^>]*>([^]*?)<\/p>/)?.[1];
		const year = Number(html.match(/Released:\s*<\/strong>\s*<span>(\d{4})<\/span>/)?.[1]) || title.year;
		return { title: { ...title, year, description: raw ? plain(raw) : undefined }, chapters: weebChapters(list) };
	}
	if (title.source === 'toonkotsu') {
		if (!toonSeriesId.test(title.id)) throw new Error('Invalid Toonkotsu series');
		const referer = '/manga/' + title.id;
		const [html, rows] = await Promise.all([
			toonFetch(referer),
			toonFetch('/api/chapters/' + title.id + '?lang=en', referer).then(bytes => {
				const list = JSON.parse(bytes.toString()).chapters;
				return Array.isArray(list) ? list as ToonChapter[] : undefined;
			}).catch(() => undefined)
		]);
		return toonkotsuSeries(html.toString(), title, rows);
	}
	const [html, list] = await Promise.all([
		dotText('/manga/' + title.id + '.data'),
		dotText('/api/manga/' + title.id + '/chapters/list?lang=en')
	]);
	return { title: dotTitle(readMangaDotData(html, 'MangaDetailPage').mangaData.manga), chapters: dotChapters(JSON.parse(list)) };
}

export async function mangaSourcePages(title: MangaTitle, chapter: MangaChapter): Promise<MangaPage[]> {
	if (title.source === 'atsumaru') {
		if (![title.id, chapter.id].every(id => /^[a-z0-9]{1,32}$/i.test(id))) return [];
		const result = await atsuJson('/api/read/chapter', { mangaId: title.id, chapterId: chapter.id });
		return atsuPages(result, title.id, chapter.id).map(page => ({
			...page, url: '/api/manga/atsumaru/' + new URL(page.url).pathname.slice('/static/pages/'.length)
		}));
	}
	if (title.source === 'weebcentral') {
		const html = await publicText(weeb, '/chapters/' + chapter.id + '/images?is_prev=False&reading_style=long_strip&current_page=1');
		return [...html.matchAll(/<img\b[^>]*>/g)].flatMap(([tag]) => {
			if (!/\balt="Page \d+"/i.test(tag)) return [];
			const url = image(tag.match(/\bsrc="([^"]+)"/)?.[1], weeb, page =>
				page.protocol === 'https:' &&
				page.pathname.startsWith('/manga/') &&
				!page.pathname.includes('broken_image'));
			return url ? [{ url }] : [];
		});
	}
	if (title.source === 'toonkotsu') {
		if (!toonChapterId.test(chapter.id) || !chapter.id.startsWith(title.id + '~')) return [];
		return toonkotsuPages((await toonFetch('/read/' + chapter.id, '/manga/' + title.id)).toString(), chapter.id, title.id);
	}
	const [id, source] = chapter.id.split(':');
	const data = readMangaDotData(await dotText('/chapter/' + id + '.data?source=' + encodeURIComponent(source)), 'ChapterReaderPage');
	if (String(data.chapter?.manga?.id) !== title.id) return [];
	return (data.chapter?.images ?? []).flatMap((page: { url: string; w?: number; h?: number }) => {
		const url = dotPage(page.url);
		if (!url) return [];
		const parts = new URL(url).pathname.split('/').filter(Boolean);
		if (parts.length !== 4 || parts[0] !== 'chapters') return [];
		return [{
			url: '/api/manga/mangadot/' + parts.slice(1).map(encodeURIComponent).join('/'),
			width: page.w || undefined,
			height: page.h || undefined
		}];
	});
}
