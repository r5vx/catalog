import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { electronMovyFind } from '../electron-fetch';
import { readableMp4, readablePlaylist } from '../readOpening';

const LOG = join(tmpdir(), 'catalog-source-debug.log');
function log(msg: string): void {
	try { appendFileSync(LOG, `${new Date().toISOString()} [playerPlaylist] ${msg}\n`); } catch {}
}

type Result = { url: string; error?: string; key?: string };

/** Verify each candidate with the relay's headers while the player keeps looking.
 * An early failed request must not close a page that can still switch servers.
 * `headersFor`: when set, derives per-URL headers so each CDN gets its own Referer.
 * `trustBrowser`: skip readablePlaylist and accept browser-intercepted playlists directly
 *   (for CDNs that authenticate segments via browser session cookies). */
export async function playerPlaylist(page: string, site: 'rive' | 'hydrahd' | 'flixcloud', headers: HeadersInit, signal: AbortSignal, headersFor?: (url: string) => HeadersInit, options?: { trustBrowser?: boolean; hydrahd?: boolean }): Promise<Result> {
	log(`start site=${site} page=${page}`);
	const window = new AbortController();
	const stop = AbortSignal.any([signal, window.signal]);
	const checks = new Map<string, Promise<void>>();
	let mediaRefused = false;
	let accept: (result: Result) => void;
	const found = new Promise<Result>(resolve => { accept = resolve; });
	function onPlaylist(url: string, key?: string) {
		if (stop.aborted || checks.has(url) || checks.size >= 8) return;
		log(`${site}: candidate playlist ${url}`);
		if (options?.trustBrowser) {
			try {
				const path = new URL(url).pathname;
				if (!(/\.m3u8/i.test(path) || /\/(playlist|plp)\//i.test(path))) {
					log(`${site}: skipped non-playlist URL ${url}`);
					return;
				}
			} catch { return; }
			const h = headersFor ? headersFor(url) : headers;
			checks.set(url, (async () => {
				try {
					const probe = await fetch(url, { headers: h, signal: AbortSignal.any([stop, AbortSignal.timeout(6000)]) });
					if (probe.status === 401 || probe.status === 403) {
						log(`${site}: trusted playlist rejected (${probe.status}) ${url}`);
						return;
					}
					probe.body?.cancel().catch(() => {});
				} catch (e: any) {
					log(`${site}: trusted playlist probe failed (${e?.message}) ${url}`);
				}
				log(`${site}: trusted browser playlist ${url}`);
				if (!stop.aborted) accept({ url });
			})());
			return;
		}
		const h = headersFor ? headersFor(url) : headers;
		// Rive's providers now hand out whole MP4 files (through their CORS proxy) as well as
		// HLS. A byte range is what that proxy answers promptly, and is also what a <video> sends.
		const direct = /\.mp4(?:\?|$|#|%3f)/i.test(url);
		const check = direct
			? readableMp4(url, { ...h, Range: 'bytes=0-2047' }, stop)
			: readablePlaylist(url, h, stop, () => { mediaRefused = true; log(`${site}: media REFUSED for ${url}`); }, { hydrahd: options?.hydrahd, flixcloudKey: key });
		checks.set(url, check.then(ok => {
			log(`${site}: ${direct ? 'readableMp4' : 'readablePlaylist'} ${url} → ${ok ? 'OK' : 'FAIL'}`);
			if (ok && !stop.aborted) accept({ url, key });
		}));
	}
	const lookup = electronMovyFind(page, stop, site, undefined, { onPlaylist }).then(async reply => {
		log(`${site}: electronMovyFind done url=${reply.url || '(none)'} error=${reply.error || '(none)'}`);
		if (reply.url) onPlaylist(reply.url);
		if (stop.aborted) return { url: '', error: 'cancelled' };
		if (!checks.size) { log(`${site}: no playlists found`); return { url: '', error: reply.error }; }
		await Promise.all(checks.values());
		const error = mediaRefused ? 'video refused' : 'playlist unavailable';
		log(`${site}: all checks done, result=${error}`);
		return { url: '', error };
	});
	try {
		return await Promise.race([found, lookup]);
	} finally {
		window.abort('playlist checked');
	}
}
