/**
 * HydraHD (hydrahd.app): films and TV by TMDB id, season and episode.
 * Its /ajax endpoints return a list of embed servers. The first working one is loaded in
 * a hidden Electron window (electron/main.cjs, `findOnHydrahdNow`, like Movy/Rive) to
 * intercept its HLS playlist. Answers are kept five minutes.
 * Only in the desktop app: elsewhere (npm run dev) HydraHD never has anything.
 */
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileOption } from '../showbox';
import { normalizeTitle } from '../metadata/types';
import { playerPlaylist } from './playerPlaylist';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';
import { noteNoAnswer, waitForListing } from '../noAnswer';

const HYDRAHD_LOG = join(tmpdir(), 'catalog-source-debug.log');
function hLog(msg: string): void {
	try { appendFileSync(HYDRAHD_LOG, `${new Date().toISOString()} [hydrahd] ${msg}\n`); } catch {}
}

const SITE = 'https://hydrahd.app';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;

export const HYDRAHD_HEADERS = { 'User-Agent': UA, Referer: 'https://hydrahd.app/', Origin: 'https://hydrahd.app' };
const videoHeaders = new Map<string, Record<string, string>>();
/** Headers tuned to the playlist's own server: CDNs that check the Referer get their own origin. */
export function hydrahdHeadersFor(url: URL): Record<string, string> {
	return videoHeaders.get(url.host) ?? HYDRAHD_HEADERS;
}
function rememberVideoHeaders(cdnUrl: string, embedUrl: string): void {
	try {
		const { host } = new URL(cdnUrl);
		const origin = new URL(embedUrl).origin;
		videoHeaders.set(host, { 'User-Agent': UA, Referer: embedUrl, Origin: origin });
	} catch {}
}

type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number };

export function hydrahdShareKey(what: What): string {
	return `hydrahd:${what.type}:${what.id}:${what.season}:${what.episode}`;
}

export function parseHydrahdShareKey(shareKey: string): What | null {
	const m = shareKey.match(/^hydrahd:(tv|movie):(\d+):(\d+):(\d+)$/);
	if (!m) return null;
	return { type: m[1] as 'tv' | 'movie', id: Number(m[2]), season: Number(m[3]), episode: Number(m[4]) };
}

export function hydrahdCopy(what: What): FileOption {
	return { fid: -20, quality: 'HD', name: 'HydraHD', size: '', source: 'HydraHD', shareKey: hydrahdShareKey(what) };
}

/** Only on an explicit source click. The site search often misses titles with subtitles. */
export async function hydrahdPage(title: string, what: What): Promise<string> {
	const query = what.type === 'tv' ? title.split(':')[0].trim() || title : title;
	const search = SITE + '/index.php?menu=search&query=' + encodeURIComponent(query);
	if (!query || what.type !== 'tv' || !what.id || !what.season || !Number.isSafeInteger(what.season) || !Number.isSafeInteger(what.episode)) return search;
	const signal = AbortSignal.timeout(6000);
	try {
		const result = await fetch(search, { signal });
		if (!result.ok) return search;
		const html = await result.text();
		const links = html.matchAll(/href="(\/watchseries\/[a-z0-9-]+-online-free)"[^>]*title="([^"]+) online free"/gi);
		const match = Array.from(links).find(([, , name]) => normalizeTitle(name) === normalizeTitle(title));
		if (!match) return search;
		const page = SITE + match[1] + '/season/' + what.season + '/episode/' + what.episode;
		const response = await fetch(page, { signal });
		if (!response.ok) return search;
		// Verify the page's own episode request before sending someone to a same-name series.
		const ids = /"t"\s*:\s*"(\d+)"\s*,\s*"s"\s*:\s*"(\d+)"\s*,\s*"e"\s*:\s*"(\d+)"/.exec(await response.text());
		if (ids && Number(ids[1]) === what.id && Number(ids[2]) === what.season && Number(ids[3]) === what.episode) return page;
	} catch { /* The browser can still open the search. */ }
	return search;
}

/** Best-first embed order. Alfa (1src.org) removed: under maintenance since late 2026. */
const PREFER = ['vidup.to', 'ythd.org', 'play.xpass.top', 'vixsrc.to', 'vidbolt.pro', 'airflix1.com', 'www.vidy.st', 'primesrc.me', 'embedmaster.link'];

/** Fetch the AJAX endpoint and return usable embed URLs, best first. */
async function pickServers(what: What, signal: AbortSignal, failure: Lookup): Promise<string[]> {
	const url =
		what.type === 'tv'
			? `${SITE}/ajax/tv_0.php?i=&t=${what.id}&s=${what.season}&e=${what.episode}`
			: `${SITE}/ajax/mov_0.php?i=&t=${what.id}`;
	hLog(`pickServers ${what.type}:${what.id} s${what.season}e${what.episode} url=${url}`);
	try {
		const response = await fetch(url, {
			headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: `${SITE}/`, 'User-Agent': UA },
			signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
		});
		if (!response.ok) { hLog(`pickServers ${response.status}`); return []; }
		const html = await response.text();
		hLog(`pickServers html length=${html.length}`);
		const links: string[] = [];
		for (const m of html.matchAll(/data-link="([^"]+)"/g)) {
			const link = m[1].replace(/&amp;/g, '&');
			if (!link.startsWith('https://') || !URL.canParse(link) || link.includes('premium')) continue;
			if (link === `${SITE}/ajax/update.html`) {
				if (/^[^>]*>\s*<p>\s*Alfa\s*<\/p>/i.test(html.slice(m.index + m[0].length))) failure.alfaMaintenance = true;
				hLog(`pickServers: skipped update.html (alfaMaintenance=${failure.alfaMaintenance})`);
				continue;
			}
			links.push(link);
		}
		hLog(`pickServers: ${links.length} embed links found: ${links.map(l => new URL(l).hostname).join(', ')}`);
		if (!links.length) return [];
		const sorted: string[] = [];
		if (what.type === 'tv') {
			for (const url of [alfaUrl(what), hydraOneUrl(what)]) {
				if (links.includes(url)) sorted.push(url);
			}
		}
		for (const host of PREFER) {
			const found = links.find(link => new URL(link).hostname === host);
			if (found && !sorted.includes(found)) sorted.push(found);
		}
		for (const link of links) {
			if (!sorted.includes(link)) sorted.push(link);
		}
		hLog(`pickServers: sorted order = ${sorted.map(l => new URL(l).hostname).join(', ')}`);
		return sorted;
	} catch (err) {
		hLog(`pickServers error: ${(err as Error)?.message}`);
		return [];
	}
}

const alfaUrl = (what: What) => `https://www.1src.org/embed/tv/${what.id}/${what.season}/${what.episode}`;
const hydraOneUrl = (what: What) => `https://ythd.org/embed/${what.id}/${what.season}-${what.episode}/`;
type Lookup = { url: string | null; alfaMaintenance?: boolean; reason?: 'timeout' | 'playlist unavailable' | 'video refused' | 'load failed' };
const known = new Map<string, Lookup & { at: number }>();
const asking = new Map<string, Promise<Lookup>>();
const POSITIVE = 5 * MINUTE;
// Two slots compete: the preferred server starts immediately, a backup starts after a
// short delay. Each slot moves to the next server when one fails quickly. The budget
// must be wide enough for 4–5 servers (most respond in <8 s but some stall).
const LOOKUP_BUDGET = 30_000;
const BACKUP_DELAY = 1_500;

export function confirmedHydrahd(what: What): FileOption[] {
	const kept = known.get(hydrahdShareKey(what));
	return kept?.url && Date.now() - kept.at < POSITIVE ? [hydrahdCopy(what)] : [];
}

export function forgetHydrahdPlaylist(shareKey: string, url: string): void {
	if (known.get(shareKey)?.url === url) known.delete(shareKey);
}

export async function hydrahdStream(shareKey: string, fresh = false): Promise<string | null> {
	const what = parseHydrahdShareKey(shareKey);
	return what ? (await checkHydrahd(what, fresh)).url : null;
}

export function checkHydrahd(what: What, fresh = false): Promise<Lookup> {
	const shareKey = hydrahdShareKey(what);
	const kept = known.get(shareKey);
	if (kept && !fresh && Date.now() - kept.at < POSITIVE) return Promise.resolve({ url: kept.url });
	if (kept) known.delete(shareKey);
	const under = asking.get(shareKey);
	if (under) return under;
	const result = resolveStream(what, shareKey);
	asking.set(shareKey, result);
	return result;
}

/** Give the preferred player a head start. A stall opens a second slot, a failure
 * immediately reuses its slot. At most two windows compete for the shared queue. */
async function firstPlaylist(what: What, signal: AbortSignal, failure: Lookup): Promise<{ url: string; embedUrl: string } | null> {
	const servers = await pickServers(what, signal, failure);
	if (!servers.length || signal.aborted) return null;
	return new Promise(resolve => {
		let active = 0;
		let done = false;
		const backup = setTimeout(start, BACKUP_DELAY);
		function finish(result: { url: string; embedUrl: string } | null) {
			if (done) return;
			done = true;
			clearTimeout(backup);
			resolve(result);
		}
		async function start() {
			if (done || signal.aborted) return;
			const server = servers.shift();
			if (!server) {
				if (!active) finish(null);
				return;
			}
			active++;
			const origin = new URL(server).origin;
			const reply = await playerPlaylist(server, 'hydrahd', HYDRAHD_HEADERS, signal, () => {
				return { 'User-Agent': UA, Referer: server, Origin: origin };
			}, { hydrahd: true }).catch(() => null);
			active--;
			if (done || signal.aborted) return;
			if (reply?.url) return finish({ url: reply.url, embedUrl: server });
			if (reply?.error === 'cancelled') return finish(null);
			if (reply?.error === 'video refused') failure.reason = 'video refused';
			else if (reply?.error === 'playlist unavailable' && failure.reason !== 'video refused') failure.reason = 'playlist unavailable';
			else if (reply?.error === 'timeout' && failure.reason === 'load failed') failure.reason = 'timeout';
			void start();
		}
		signal.addEventListener('abort', () => finish(null), { once: true });
		void start();
	});
}

async function resolveStream(what: What, shareKey: string): Promise<Lookup> {
	hLog(`resolveStream ${shareKey}`);
	const controller = new AbortController();
	const failure: Lookup = { url: null, reason: 'load failed' };
	try {
		const result = await waitForListing('HydraHD', firstPlaylist(what, controller.signal, failure), LOOKUP_BUDGET);
		if (!result) {
			noteNoAnswer('HydraHD');
			noteSourceAnswer('HydraHD', what, 'unsure');
			if (result === undefined && failure.reason === 'load failed') failure.reason = 'timeout';
			hLog(`resolveStream ${shareKey} → FAIL reason=${failure.reason} alfaMaintenance=${failure.alfaMaintenance}`);
			return failure;
		}
		const { url, embedUrl } = result;
		hLog(`resolveStream ${shareKey} → OK url=${url} embedUrl=${embedUrl}`);
		trustVideoHost(url, 'hydrahd');
		rememberVideoHeaders(url, embedUrl);
		known.set(shareKey, { at: Date.now(), url });
		noteSourceAnswer('HydraHD', what, true);
		return { url };
	} finally {
		controller.abort();
		asking.delete(shareKey);
	}
}
