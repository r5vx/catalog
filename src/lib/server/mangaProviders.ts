import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chapterNumber, mangaChapterLabel, mangaDexLanguageName, mangaDexLocales, type MangaChapter, type MangaPage, type MangaSource, type MangaTitle } from '../manga';
import { electronClearanceCookies, electronSiteFetch, electronSiteFetchBytes, electronSitePage, electronSitePageFetch } from './electron-fetch';
import { atsuChapters, atsuPages, atsuTitles } from './mangaAtsumaru';
import { decodeText } from './pageText';

const weeb = 'https://weebcentral.com';
const dot = 'https://mangadot.net';
const toon = 'https://toonkotsu.com';
const toonCdn = 'https://img.toonkotsu.com';
const atsu = 'https://atsu.moe';
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const plain = (html: string) => decodeText(html.replace(/<[^>]*>/g, '')).trim();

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

export const weebText = (path: string) => publicText(weeb, path);

export async function atsuJson(path: string, params: Record<string, string>) {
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
const toonCoverFile = /^(?:ed-[eo]-[a-f0-9]{6,16}|[a-f0-9]{24,64})\.(?:jpe?g|png|webp|avif)$/i;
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

let toonSession: { cookie: string; userAgent: string; until: number } | null = null;

async function toonDirect(url: string, referer: string, clearance?: { cookie?: string; userAgent?: string }): Promise<Buffer | { location: string }> {
	const ua = clearance?.userAgent || userAgent;
	const headers = { 'user-agent': ua, referer: toon + referer };
	if (process.platform === 'win32') {
		const command = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
		const args = [
			'--disable', '--fail', '--silent', '--show-error', '--globoff', '--proto', '=https', '--max-time', '9',
			'--max-filesize', String(toonMaxBytes), '--user-agent', ua, '--referer', headers.referer,
			...(clearance?.cookie ? ['--cookie', clearance.cookie] : []),
			'--write-out', '\n%{http_code} %{redirect_url}', url
		];
		const { stdout } = await curl(command, args, { windowsHide: true, encoding: 'buffer', maxBuffer: toonMaxBytes });
		return parseToonkotsuCurl(stdout);
	}
	const response = await fetch(url, { headers: { ...headers, ...(clearance?.cookie ? { cookie: clearance.cookie } : {}) }, signal: AbortSignal.timeout(9000), redirect: 'manual' });
	if (!response.ok || response.headers.get('cf-mitigated') === 'challenge') {
		await response.body?.cancel();
		const location = response.headers.get('location');
		if (toonRedirectStatuses.has(response.status) && location) return { location };
		throw new Error(`Toonkotsu HTTP ${response.status}`);
	}
	return readImageBody(response);
}

/** The app's own browser session can pass Toonkotsu's Cloudflare check; plain requests cannot. */
async function readToonClearance(): Promise<{ cookie: string; userAgent: string } | null> {
	const raw = (await electronClearanceCookies().catch(() => null)) as unknown;
	const value = raw && !Array.isArray(raw) ? raw as { cookies?: { domain?: unknown; value?: unknown }[]; userAgent?: unknown } : null;
	const cookie = Array.isArray(value?.cookies) ? value.cookies.find((c) => typeof c?.domain === 'string' && typeof c?.value === 'string' && /(?:^|\.)toonkotsu\.com$/i.test(c.domain)) : undefined;
	return cookie && typeof cookie.value === 'string' ? { cookie: `cf_clearance=${cookie.value}`, userAgent: typeof value?.userAgent === 'string' ? value.userAgent : userAgent } : null;
}

function keepToonSession(clearance: { cookie: string; userAgent: string } | null): void {
	if (clearance) toonSession = { ...clearance, until: Date.now() + 20 * 60_000 };
}

/** Toonkotsu answers protected routes with a small script page that sets the tkv cookie and reloads. */
const isTkvPage = (text: string) => /tkv-try|Please turn on JavaScript to read here/i.test(text);
const isChallengePage = (text: string) => /Just a moment|Attention Required|Verify you are human|_cf_chl_opt|cf-chl-/i.test(text);
/** A real answer, not Cloudflare's or the site's own JS gate page; API answers must be JSON. */
function toonTextAnswer(path: string, text: string): boolean {
	if (isTkvPage(text) || isChallengePage(text)) return false;
	if (path.startsWith('/api/') && !/^\s*[[{]/.test(text)) return false;
	return true;
}

let toonWarming: Promise<unknown> | null = null;
let toonWarmedAt = 0;
/**
 * Load /browse in the hidden browser: passing Cloudflare sets cf_clearance, and the protected
 * page's own script sets tkv (a root page is never protected and sets neither).
 */
function warmToonSession(): Promise<unknown> {
	if (Date.now() - toonWarmedAt < 10 * 60_000) return Promise.resolve();
	if (!toonWarming) {
		toonWarming = electronSitePage(toon + '/browse', true, true)
			.then((answer) => {
				if (answer?.status === 200 && !answer.challenged) toonWarmedAt = Date.now();
				return answer;
			})
			.catch(() => null)
			.finally(() => { toonWarming = null; });
	}
	return toonWarming;
}

/** API JSON and pages through the app's browser session (session.fetch), when it answers. */
async function toonSessionText(url: string, referer: string): Promise<Buffer | null> {
	const path = url.startsWith(toon) ? url.slice(toon.length) : url;
	const headers = { Accept: path.startsWith('/api/') ? 'application/json' : 'text/html, */*', Referer: toon + referer };
	const answer = await electronSiteFetch(url, { headers }).catch(() => null);
	return answer?.status === 200 && !answer.challenged && toonTextAnswer(path, answer.body) ? Buffer.from(answer.body, 'utf8') : null;
}

async function toonViaPage(url: string): Promise<Buffer | null> {
	// Load the protected /browse page in the hidden browser: passing its check sets the tkv cookie,
	// then the same-origin fetch below returns the API answer or page. If the page was still on
	// its cookie gate (an HTML answer to an API URL, or a check), one more page load is tried.
	const path = url.startsWith(toon) ? url.slice(toon.length) : url;
	const headers = { Accept: url.includes('/api/') ? 'application/json' : 'text/html, */*' };
	for (let attempt = 0; attempt < 2; attempt++) {
		const answer = await electronSitePageFetch(toon + '/browse', url, headers, 'GET', undefined, true).catch(() => null);
		if (!answer || answer.status === 0) return null;
		if (answer.status === 200 && !answer.challenged && answer.body && toonTextAnswer(path, answer.body)) {
			toonWarmedAt = Date.now();
			// Keep the pass the page earned so image responses can use it directly.
			keepToonSession(await readToonClearance());
			return Buffer.from(answer.body, 'utf8');
		}
	}
	return null;
}

async function toonClearance(): Promise<{ cookie: string; userAgent: string } | null> {
	const first = await readToonClearance();
	if (first) return first;
	// Load a protected page in the app session so its auto-solver can pass the check and leave the cookies behind.
	await warmToonSession();
	return readToonClearance();
}

async function toonViaClearance(url: string, referer: string): Promise<Buffer | { location: string } | null> {
	const clearance = await toonClearance();
	if (!clearance) return null;
	try {
		const result = await toonDirect(url, referer, clearance);
		keepToonSession(clearance);
		return result;
	} catch {
		try { await toonRequest(toon + '/browse', '/'); } catch {}
		return null;
	}
}

async function toonRequest(url: string, referer: string): Promise<Buffer | { location: string }> {
	// The clearance cookie belongs to toonkotsu.com; the image host and the page CDN answer without it.
	let toonHost = false;
	try {
		const host = new URL(url).hostname.toLowerCase();
		toonHost = (host === 'toonkotsu.com' || host.endsWith('.toonkotsu.com')) && !url.startsWith(toonCdn + '/');
	} catch {}
	const session = toonHost && toonSession && Date.now() < toonSession.until ? toonSession : null;
	let firstError: unknown;
	try {
		const result = await toonDirect(url, referer, session ?? undefined);
		if (!Buffer.isBuffer(result)) return result;
		// The image host and the page CDN answer with picture bytes; on the site host, reject gate pages.
		if (!url.startsWith(toon + '/')) return result;
		const path = url.slice(toon.length);
		if (path.startsWith('/api/page/') || path.startsWith('/api/cover/') || toonTextAnswer(path, result.subarray(0, 8000).toString('utf8'))) return result;
	} catch (error) {
		firstError = error;
	}
	if (session) toonSession = null;
	if (url.startsWith(toon + '/')) {
		const path = url.slice(toon.length);
		// Pages and API answers go through the app's browser session once /browse set tkv (or from
		// within a /browse page); images and redirects go direct with the clearance cookie.
		if (!path.startsWith('/api/page/') && !path.startsWith('/api/cover/')) {
			const viaSession = await toonSessionText(url, referer);
			if (viaSession) return viaSession;
			const viaPage = await toonViaPage(url);
			if (viaPage) return viaPage;
		}
		const viaCookie = await toonViaClearance(url, referer);
		if (viaCookie) {
			if (!Buffer.isBuffer(viaCookie) || path.startsWith('/api/page/') || path.startsWith('/api/cover/') ||
				toonTextAnswer(path, viaCookie.subarray(0, 8000).toString('utf8'))) return viaCookie;
		}
	}
	throw firstError ?? new Error('Unexpected Toonkotsu response');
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

/** What kind of picture it is, by its first bytes; null when it isn't one (a site's error page, say). */
export function pictureType(bytes: Uint8Array) {
	const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (data.length < 12) return null;
	if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
	if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
	if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
	if (['ftypavif', 'ftypavis'].includes(data.toString('ascii', 4, 12))) return 'image/avif';
	if (data.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
	return null;
}

function allowedToonkotsuTarget(target: URL) {
	if (target.username || target.password || target.hash) return false;
	if (target.origin === toonCdn && (target.pathname.startsWith('/api/page/') || target.pathname.startsWith('/api/cover/'))) return true;
	if (target.origin === 'https://i.cloudsstrservices.top' && target.pathname.startsWith('/p/') && target.pathname.length > 3) return true;
	return false;
}

export async function fetchToonkotsuImage(request: NonNullable<ReturnType<typeof toonkotsuAssetRequest>>) {
	const imageUrl = toonCdn + request.path;
	// 1) The reader's CDN host: covers answer directly; page URLs redirect to the page CDN, which
	// answers with the picture (the same redirect chain the reader's own <img> follows).
	try {
		let current = imageUrl;
		let atFinalCdn = false;
		for (let hop = 0; hop < 3; hop++) {
			const answer = await toonRequest(current, request.referer);
			if (Buffer.isBuffer(answer)) {
				if (pictureType(answer)) return answer;
				throw new Error('Unexpected Toonkotsu response');
			}
			if (atFinalCdn) throw new Error('Unexpected Toonkotsu CDN redirect');
			const target = new URL(answer.location);
			if (!allowedToonkotsuTarget(target)) throw new Error('Untrusted Toonkotsu image redirect');
			atFinalCdn = target.origin === 'https://i.cloudsstrservices.top';
			current = target.href;
		}
		throw new Error('Unexpected Toonkotsu CDN redirect');
	} catch (error) {
		// 2) Through the desktop app's browser session, when the CDN refuses the plain lookup.
		const isPicture = (answer: { status: number; bytes: Buffer; challenged: boolean } | null) =>
			answer?.status === 200 && !answer.challenged && answer.bytes.length > 0 && Boolean(pictureType(answer.bytes));
		const headers = { Accept: 'image/webp,image/png,image/jpeg,image/avif,image/*;q=0.8' };
		const first = await electronSiteFetchBytes(imageUrl, { headers }).catch(() => null);
		if (isPicture(first)) return first!.bytes;
		await warmToonSession();
		const again = await electronSiteFetchBytes(imageUrl, { headers }).catch(() => null);
		if (isPicture(again)) return again!.bytes;
		// 3) A same-origin fetch from the image host's own page in the hidden browser.
		const viaPage = await electronSitePageFetch(toonCdn + '/', imageUrl, headers, 'GET', undefined, true, true).catch(() => null);
		if (viaPage?.status === 200 && !viaPage.challenged && viaPage.body) {
			const bytes = Buffer.from(viaPage.body, 'base64');
			if (bytes.length && pictureType(bytes)) return bytes;
		}
		throw error;
	}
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

type ToonCard = { id?: unknown; title?: unknown; cover?: unknown; year?: unknown; tagNames?: unknown; originalLanguage?: unknown };
/** Search/browse cards from Toonkotsu's JSON API (/api/browse): titles, ids, covers and years. */
export function toonkotsuSearchTitles(data: unknown): MangaTitle[] {
	const items = Array.isArray((data as { items?: unknown })?.items) ? (data as { items: ToonCard[] }).items : [];
	return items.flatMap((row) => {
		if (!row || typeof row.id !== 'string' || !toonSeriesId.test(row.id) || typeof row.title !== 'string' || !row.title.trim()) return [];
		const file = typeof row.cover === 'string' && toonkotsuAssetRequest('cover', row.id, row.cover) ? row.cover : '';
		const cover = file ? `/api/manga/toonkotsu/cover/${row.id}/${file}` : '';
		const year = Number(row.year);
		const tags = Array.isArray(row.tagNames) ? row.tagNames.map(String) : [];
		const origin = typeof row.originalLanguage === 'string' ? row.originalLanguage : '';
		const longStrip = tags.some((tag) => /^long\s*strip$/i.test(tag) || /^webtoon$/i.test(tag)) || origin === 'ko' || origin === 'zh';
		return [{ source: 'toonkotsu' as const, id: row.id, title: row.title.trim(), cover,
			...(Number.isInteger(year) && year >= 1800 && year <= 2100 ? { year } : {}), ...(longStrip ? { longStrip: true } : {}) }];
	});
}

type ToonChapter = { id: string; number?: number | string | null; volume?: number | string | null; title?: string | null; label?: string; pages?: number; date?: string | null; groups?: unknown; external?: unknown; lang?: string; alt?: boolean };

function toonkotsuChapterRows(rows: ToonChapter[], series: string) {
	const result = new Map<number | string, MangaChapter>();
	for (const row of rows) {
		// The site lists another group's uploads with the chapter; its own chapter list hides alt rows.
		if (!toonChapterId.test(row.id) || !row.id.startsWith(series + '~') || row.alt ||
			row.external || (row.pages !== undefined && row.pages <= 0) || (row.lang && row.lang !== 'en')) continue;
		const rawNumber = row.number ?? row.label?.match(/^Ch\.\s*(\d+(?:\.\d+)?)/)?.[1] ?? row.id.split('~ch').at(-1);
		const number = rawNumber != null && rawNumber !== '' && Number.isFinite(Number(rawNumber)) ? chapterNumber(Number(rawNumber)) : null;
		const label = mangaChapterLabel(number, row.title?.trim() || row.label?.trim());
		const key = number ?? row.id;
		const volume = Number(row.volume);
		const out = typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(row.date) ? row.date.slice(0, 10) : undefined;
		if (!result.has(key)) result.set(key, { id: row.id, number, label, ...(row.pages ? { pages: Math.round(row.pages) } : {}),
			...(Number.isFinite(volume) && volume > 0 && Number.isInteger(volume) ? { volume } : {}), ...(out ? { out } : {}) });
	}
	return [...result.values()].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

export function toonkotsuSeries(html: string, title: MangaTitle, rows?: ToonChapter[]) {
	const description = html.match(/<meta property="og:description" content="([^"]*)"/)?.[1];
	const cover = toonCover(title.id, html.match(/<img\b[^>]*\bsrc="([^"]*\/api\/cover\/[^"]+)"/)?.[1]) || title.cover;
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

/* ------------------------------------------------ MangaDex (many languages, official API) */

const MD_API = 'https://api.mangadex.org';
const MD_UA = 'Catalog/1.0 (+https://github.com/r5vx/catalog)';
const mdUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mdSafeFile = /^[A-Za-z0-9][A-Za-z0-9._-]{2,160}$/;
let mdRestUntil = 0;

async function mdJson(path: string, params?: URLSearchParams, timeout = 10_000): Promise<any | null> {
	if (Date.now() < mdRestUntil) return null;
	const url = MD_API + path + (params?.size ? '?' + params : '');
	const response = await fetch(url, {
		headers: { 'User-Agent': MD_UA, Accept: 'application/json' },
		signal: AbortSignal.timeout(timeout)
	}).catch(() => null);
	if (!response?.ok) {
		if (response?.status === 429) {
			const seconds = Math.min(1800, Math.max(1, Number(response.headers.get('retry-after')) || 60));
			mdRestUntil = Date.now() + seconds * 1000;
		}
		await response?.body?.cancel().catch(() => {});
		return null;
	}
	return response.json().catch(() => null);
}

const mdTitles = (attr: any): string => {
	const title = attr?.title ?? {};
	const alt = Array.isArray(attr?.altTitles) ? attr.altTitles : [];
	const pick = (key: string) => typeof title[key] === 'string' && title[key].trim() ? title[key].trim() : '';
	const altOf = (key: string) => alt.find((one: any) => typeof one?.[key] === 'string' && one[key].trim())?.[key]?.trim() ?? '';
	return pick('en') || altOf('en') || pick('ja-ro') || pick('ko-ro') || pick('zh-ro') || pick('ja') || pick('ko') || pick('zh') ||
		altOf('ja-ro') || altOf('ko-ro') || altOf('zh-ro') || Object.values(title).find((v) => typeof v === 'string' && v.trim())?.toString()?.trim() || altOf('ja') || 'Untitled';
};

const mdDescription = (attr: any): string | undefined => {
	const desc = attr?.description ?? {};
	const raw = (typeof desc.en === 'string' && desc.en.trim()) || Object.values(desc).find((v) => typeof v === 'string' && v.trim())?.toString()?.trim();
	if (!raw) return undefined;
	const text = raw.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_~`#>]+/g, '').replace(/\s+/g, ' ').trim();
	return text ? text.slice(0, 300) : undefined;
};

const mdCover = (id: string, file?: unknown): string =>
	typeof file === 'string' && mdSafeFile.test(file) ? `/api/manga/cover?id=${id}&file=${encodeURIComponent(file)}&size=512` : '';

const mdLongStrip = (attr: any) => (attr?.tags ?? []).some((tag: any) => String(tag?.attributes?.name?.en ?? '').toLowerCase() === 'long strip');

function mdRow(row: any): MangaTitle | null {
	const id = row?.id;
	const attr = row?.attributes;
	if (typeof id !== 'string' || !mdUuid.test(id) || !attr) return null;
	const coverFile = row.relationships?.find((rel: any) => rel?.type === 'cover_art')?.attributes?.fileName;
	const year = typeof attr.year === 'number' && attr.year > 1000 ? attr.year : undefined;
	return {
		source: 'mangadex', id, title: mdTitles(attr), cover: mdCover(id, coverFile), ...(year ? { year } : {}),
		description: mdDescription(attr), ...(mdLongStrip(attr) ? { longStrip: true } : {})
	};
}

/** One MangaDex title by its id (used when a browse card or an edition pins it, whatever its name there). */
export async function mangaDexTitleById(id: string): Promise<MangaTitle | null> {
	if (!mdUuid.test(id)) return null;
	const data = await mdJson(`/manga/${id}`, new URLSearchParams({ 'includes[]': 'cover_art' }));
	return mdRow(data?.data);
}

async function mangaDexSearch(query: string): Promise<MangaTitle[]> {
	const params = new URLSearchParams({ title: query, limit: '12', 'includes[]': 'cover_art', 'order[followedCount]': 'desc' });
	for (const rating of ['safe', 'suggestive']) params.append('contentRating[]', rating);
	const data = await mdJson('/manga', params, 9000);
	return (Array.isArray(data?.data) ? data.data : []).flatMap((row: any) => mdRow(row) ?? []).filter((row: MangaTitle) => row.title !== 'Untitled');
}

const mdFeedCache = new Map<string, { at: number; chapters: MangaChapter[] }>();
async function mangaDexFeed(id: string, locale: string): Promise<MangaChapter[] | null> {
	const key = `${id}|${locale}`;
	const kept = mdFeedCache.get(key);
	if (kept && Date.now() - kept.at < 5 * 60_000) return kept.chapters;
	const rows: any[] = [];
	let complete = true;
	for (let offset = 0; offset < 5000; offset += 500) {
		const params = new URLSearchParams({ limit: '500', offset: String(offset), 'order[chapter]': 'asc', 'includes[]': 'scanlation_group' });
		params.append('translatedLanguage[]', locale);
		for (const rating of ['safe', 'suggestive', 'erotica', 'pornographic']) params.append('contentRating[]', rating);
		const data = await mdJson(`/manga/${id}/feed`, params, 12_000);
		if (!data || !Array.isArray(data.data)) {
			complete = false;
			break;
		}
		const batch = data.data;
		rows.push(...batch);
		if (batch.length < 500 || rows.length >= Number(data?.total ?? rows.length)) break;
	}
	const picked = new Map<string, MangaChapter & { pagesCount: number }>();
	for (const row of rows) {
		const attr = row?.attributes;
		if (typeof row?.id !== 'string' || !mdUuid.test(row.id) || !attr) continue;
		if (attr.translatedLanguage !== locale || attr.externalUrl) continue;
		const pages = Number(attr.pages) || 0;
		if (!(pages > 0)) continue;
		const rawChapter = typeof attr.chapter === 'string' ? attr.chapter.trim() : '';
		const rawNumber = rawChapter ? Number(rawChapter) : Number.NaN;
		const number = Number.isFinite(rawNumber) ? chapterNumber(rawNumber) : null;
		const rawTitle = typeof attr.title === 'string' ? attr.title.trim() : '';
		if (number === null && !rawTitle) continue;
		const label = number === null ? rawTitle : mangaChapterLabel(number, rawTitle || undefined);
		const volume = Number(attr.volume);
		const keyOfChapter = number === null ? `label:${rawTitle.toLowerCase()}` : `n:${number}`;
		const existing = picked.get(keyOfChapter);
		if (existing && existing.pagesCount >= pages) continue;
		const out = typeof attr.readableAt === 'string' ? attr.readableAt.slice(0, 10) : typeof attr.publishAt === 'string' ? attr.publishAt.slice(0, 10) : undefined;
		picked.set(keyOfChapter, {
			id: row.id, number, label, pages, pagesCount: pages,
			...(Number.isFinite(volume) && volume > 0 && Number.isInteger(volume) ? { volume } : {}),
			...(out && /^\d{4}-\d{2}-\d{2}$/.test(out) ? { out } : {})
		});
	}
	const chapters = [...picked.values()].map(({ pagesCount: _pagesCount, ...chapter }) => chapter)
		.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
	// A failed/incomplete fetch is not a genuine empty language: tell the caller so it doesn't
	// walk every fallback language during a timeout/rate limit.
	if (!complete) return null;
	if (mdFeedCache.size >= 30) mdFeedCache.delete(mdFeedCache.keys().next().value!);
	mdFeedCache.set(key, { at: Date.now(), chapters });
	return chapters;
}

async function mangaDexSeries(title: MangaTitle): Promise<{ title: MangaTitle; chapters: MangaChapter[] }> {
	if (!mdUuid.test(title.id)) throw new Error('Invalid MangaDex manga');
	const params = new URLSearchParams({ 'includes[]': 'cover_art' });
	const detail = await mdJson(`/manga/${title.id}`, params);
	const attr = detail?.data?.attributes;
	if (!attr) throw new Error('MangaDex unavailable');
	const available = Array.isArray(attr.availableTranslatedLanguages)
		? [...new Set<string>(attr.availableTranslatedLanguages.filter((one: unknown): one is string => typeof one === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/i.test(one)))]
			.sort((a, b) => Number(b === 'en') - Number(a === 'en') || mangaDexLanguageName(a).localeCompare(mangaDexLanguageName(b)))
		: [];
	const requested = (title.lang ?? 'en').toLowerCase();
	// The profile's language first, then English, then the other languages MangaDex lists: some
	// editions have only external (licensed) links in English, so the first language with chapters
	// here is shown instead of an empty chapter list.
	const candidates = [...new Set([...mangaDexLocales(requested), 'en', ...available])];
	let chosen = '';
	let chapters: MangaChapter[] = [];
	for (const locale of candidates) {
		const found = await mangaDexFeed(title.id, locale);
		if (found === null) throw new Error('MangaDex unavailable');
		if (found.length) { chosen = locale; chapters = found; break; }
	}
	const languages = [...new Set([...(available.length ? available : [chosen || requested, 'en']), ...(chosen ? [chosen] : [])])]
		.sort((a, b) => Number(b === 'en') - Number(a === 'en') || mangaDexLanguageName(a).localeCompare(mangaDexLanguageName(b)));
	const coverFile = detail?.data?.relationships?.find((rel: any) => rel?.type === 'cover_art')?.attributes?.fileName;
	const year = typeof attr.year === 'number' && attr.year > 1000 ? attr.year : title.year;
	return {
		title: {
			...title, lang: chosen || requested, requestedLang: requested, languages,
			cover: mdCover(title.id, coverFile) || title.cover,
			description: mdDescription(attr) ?? title.description, ...(year ? { year } : {}),
			...(mdLongStrip(attr) ? { longStrip: true } : {})
		},
		chapters
	};
}

type MdAtHome = { at: number; baseUrl: string; hash: string; data: string[]; saver: string[] };
const mdAtHomeCache = new Map<string, MdAtHome>();

async function mangaDexAtHome(chapterId: string, fresh = false): Promise<MdAtHome | null> {
	if (!mdUuid.test(chapterId)) return null;
	const kept = mdAtHomeCache.get(chapterId);
	if (!fresh && kept && Date.now() - kept.at < 10 * 60_000) return kept;
	const data = await mdJson(`/at-home/server/${chapterId}`, undefined, 9000);
	const baseUrl = typeof data?.baseUrl === 'string' ? data.baseUrl.replace(/\/+$/, '') : '';
	const hash = typeof data?.chapter?.hash === 'string' ? data.chapter.hash : '';
	const files = Array.isArray(data?.chapter?.data) ? data.chapter.data.filter((one: unknown): one is string => typeof one === 'string' && mdSafeFile.test(one)) : [];
	const saver = Array.isArray(data?.chapter?.dataSaver) ? data.chapter.dataSaver.filter((one: unknown): one is string => typeof one === 'string' && mdSafeFile.test(one)) : [];
	if (!/^https:\/\/[^/]+/i.test(baseUrl) || !/^[a-f0-9]{16,128}$/i.test(hash) || !files.length) return null;
	const entry = { at: Date.now(), baseUrl, hash, data: files, saver };
	if (mdAtHomeCache.size >= 40) mdAtHomeCache.delete(mdAtHomeCache.keys().next().value!);
	mdAtHomeCache.set(chapterId, entry);
	return entry;
}

async function mangaDexPages(title: MangaTitle, chapter: MangaChapter): Promise<MangaPage[]> {
	if (!mdUuid.test(title.id) || !mdUuid.test(chapter.id)) return [];
	const home = await mangaDexAtHome(chapter.id);
	return home ? home.data.map((_, index) => ({ url: `/api/manga/mangadex/${chapter.id}/${index}` })) : [];
}

/** One page of a MangaDex chapter, fetched with Catalog's own User-Agent and Referer (MangaDex refuses browser hotlinks). */
export async function mangaDexImage(chapterId: string, index: number): Promise<{ bytes: Uint8Array; type: string } | null> {
	if (!mdUuid.test(chapterId) || !Number.isInteger(index) || index < 0 || index > 2000) return null;
	for (let attempt = 0; attempt < 2; attempt++) {
		const home = await mangaDexAtHome(chapterId, attempt > 0);
		if (!home || index >= home.data.length) return null;
		const response = await fetch(`${home.baseUrl}/data/${home.hash}/${home.data[index]}`, {
			headers: { 'User-Agent': MD_UA, Referer: 'https://mangadex.org/', Accept: 'image/*' },
			signal: AbortSignal.timeout(20_000)
		}).catch(() => null);
		const type = (response?.headers.get('content-type') ?? '').toLowerCase();
		if (response?.ok && type.startsWith('image/') && (Number(response.headers.get('content-length')) || 0) <= 30 * 1024 * 1024) {
			try {
				const bytes = new Uint8Array(await response.arrayBuffer());
				if (bytes.length > 12 && bytes.length <= 30 * 1024 * 1024) return { bytes, type: type.split(';')[0] };
			} catch {
				// Body read failed/timed out: retry with a fresh At-Home answer below.
			}
		}
		await response?.body?.cancel().catch(() => {});
		if (attempt === 0) mdAtHomeCache.delete(chapterId);
	}
	return null;
}

/** The site's search treats punctuation such as a hyphen as syntax: "Mieruko-chan" finds nothing, "Mieruko chan" finds it. */
async function weebSearch(query: string) {
	const seen = new Set<string>();
	const cleaned = query.normalize('NFKC').replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
	const queries = [query, cleaned].filter((one) => one && !seen.has(one.toLowerCase()) && Boolean(seen.add(one.toLowerCase())));
	for (const text of queries) {
		const found = weebTitles(await publicText(weeb, '/search/data?text=' + encodeURIComponent(text)));
		if (found.length) return found;
	}
	return [];
}

export async function searchMangaSource(source: MangaSource, query: string) {
	if (source === 'atsumaru') return atsuTitles(await atsuJson('/collections/manga/documents/search', {
		q: query, query_by: 'title', filter_by: 'isAdult:=false', per_page: '24'
	}));
	if (source === 'weebcentral') return weebSearch(query);
	if (source === 'toonkotsu') {
		const queryPart = query ? '?q=' + encodeURIComponent(query) : '';
		try {
			const parsed = JSON.parse((await toonFetch('/api/browse' + queryPart)).toString()) as { items?: unknown };
			if (Array.isArray(parsed?.items)) return toonkotsuSearchTitles(parsed);
		} catch {}
		return toonkotsuTitles((await toonFetch('/browse' + queryPart)).toString());
	}
	if (source === 'mangadex') return mangaDexSearch(query);
	const data = readMangaDotData(await dotText('/search.data?search=' + encodeURIComponent(query)), 'SearchPage');
	return (data.payload?.manga_list ?? []).filter((row: { title?: string; id?: number }) =>
		typeof row.title === 'string' && Number.isSafeInteger(row.id)).map(dotTitle) as MangaTitle[];
}

export async function mangaSourceSeries(title: MangaTitle): Promise<{ title: MangaTitle; chapters: MangaChapter[] }> {
	if (title.source === 'mangadex') return mangaDexSeries(title);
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
	if (title.source === 'mangadex') return mangaDexPages(title, chapter);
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
		if (Number.isInteger(chapter.pages) && chapter.pages! > 0 && chapter.pages! <= 1000) {
			return Array.from({ length: chapter.pages! }, (_, index) => ({ url: `/api/manga/toonkotsu/page/${chapter.id}/${index}` }));
		}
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
