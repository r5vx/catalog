interface FetchResult {
	status: number;
	body: string;
	error?: string;
}

export interface TurnstileResult {
	token: string;
	provider: string;
	solved: boolean;
	error?: string;
	streamUrl?: string;
	episodeData?: unknown;
}

interface VideoUrlResult {
	playerHtml: string;
	dlText: string;
	capturedUrl?: string;
	videoInfo?: string;
	error?: string;
}

interface CookieSyncResult {
	token: string;
	error?: string;
}

interface CookieDetail {
	name: string;
	domain: string;
	path: string;
	secure: boolean;
	httpOnly: boolean;
	sameSite: string;
	valueLen: number;
}

interface DebugCookiesResult {
	cookies: CookieDetail[];
	error?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pending = new Map<string, (result: any) => void>();
/** Movy lookups whose page is still going through its other servers, by the lookup's id. */
const movyServers = new Map<string, (servers: { server: string; url: string }[]) => void>();
/** A page can offer several potential playlists before its player stops. */
const playlistCandidates = new Map<string, (url: string, key?: string) => void>();

try {
	if (typeof process.send === 'function') {
		process.on('message', (msg: unknown) => {
			const m = msg as Record<string, unknown>;
			// (Comes some seconds after the lookup's own answer, which is no longer waited for by then.)
			if (m?.type === 'movy-playlist' && typeof m.url === 'string') {
				playlistCandidates.get(String(m.id))?.(m.url, typeof m.key === 'string' && m.key ? m.key : undefined);
				return;
			}
			if (m?.type === 'movy-servers') {
				movyServers.get(String(m.id))?.(Array.isArray(m.servers) ? m.servers : []);
				movyServers.delete(String(m.id));
				return;
			}
			if (m?.id && typeof m.id === 'string' && pending.has(m.id)) {
				if (m.type === 'febbox-list-result') {
					pending.get(m.id)!({
						status: (m.status as number) ?? 0,
						body: (m.body as string) ?? '',
						challenged: Boolean(m.challenged),
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
				if (m.type === 'site-fetch-result') {
					pending.get(m.id)!({ status: (m.status as number) ?? 0, body: (m.body as string) ?? '', challenged: Boolean(m.challenged), error: m.error as string | undefined });
					pending.delete(m.id);
				}
				if (m.type === 'site-fetch-binary-result') {
					pending.get(m.id)!({
						status: (m.status as number) ?? 0,
						bytes: Buffer.from(typeof m.bodyBase64 === 'string' ? m.bodyBase64 : '', 'base64'),
						contentType: typeof m.contentType === 'string' ? m.contentType : '',
						challenged: Boolean(m.challenged),
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
				if (m.type === 'site-page-result') {
					pending.get(m.id)!({ status: (m.status as number) ?? 0, body: (m.body as string) ?? '', challenged: Boolean(m.challenged), error: m.error as string | undefined });
					pending.delete(m.id);
				}
				if (m.type === 'site-auto-solve-result') {
					pending.get(m.id)!({ passed: Boolean(m.passed) });
					pending.delete(m.id);
				}
				if (m.type === 'site-page-fetch-result') {
					pending.get(m.id)!({ status: (m.status as number) ?? 0, body: (m.body as string) ?? '', challenged: Boolean(m.challenged), error: m.error as string | undefined, contentType: typeof m.contentType === 'string' ? m.contentType : undefined, headers: m.headers && typeof m.headers === 'object' ? m.headers as Record<string, string> : undefined });
					pending.delete(m.id);
				}
				if (m.type === 'site-clearance-cookies-result') {
					pending.get(m.id)!({ cookies: (m.cookies as { domain: string; value: string }[]) ?? [], userAgent: typeof m.userAgent === 'string' ? m.userAgent : '' });
					pending.delete(m.id);
				}
				if (m.type === 'site-pass-result') {
					pending.get(m.id)!({ passed: Boolean(m.passed), reason: m.reason === 'host timed out (522)' ? m.reason : undefined });
					pending.delete(m.id);
				}
				if (m.type === 'fetch-febbox-result') {
					pending.get(m.id)!({
						status: (m.status as number) ?? 0,
						body: (m.body as string) ?? '',
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
				if (m.type === 'get-video-url-result') {
					pending.get(m.id)!({
						playerHtml: (m.playerHtml as string) ?? '',
						dlText: (m.dlText as string) ?? '',
						capturedUrl: (m.capturedUrl as string) ?? '',
						videoInfo: (m.videoInfo as string) ?? '',
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
				if (m.type === 'sync-cookies-result') {
					pending.get(m.id)!({
						token: (m.token as string) ?? '',
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
				if (m.type === 'live-capture-result') {
					pending.get(m.id)!({ url: (m.url as string) ?? '', headers: (m.headers as Record<string, string>) ?? {}, error: m.error as string | undefined });
					pending.delete(m.id);
				}
				if (m.type === 'movy-find-result') {
					pending.get(m.id)!({ url: (m.url as string) ?? '', error: m.error as string | undefined, server: m.server as string | undefined, sources: m.sources as { sourceUrl: string; sourceName: string; type: string; className: string; streamerId: string }[] | undefined });
					pending.delete(m.id);
				}
				if (m.type === 'page-answer-result') {
					pending.get(m.id)!({
						body: (m.body as string) ?? '',
						status: m.status as number | undefined,
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
				if (m.type === 'solve-turnstile-result') {
					pending.get(m.id)!({
						token: (m.token as string) ?? '',
						provider: (m.provider as string) ?? 'turnstile',
						solved: Boolean(m.solved),
						error: m.error as string | undefined,
						streamUrl: m.streamUrl as string | undefined,
						episodeData: m.episodeData
					});
					pending.delete(m.id);
				}
				if (m.type === 'debug-cookies-result') {
					pending.get(m.id)!({
						cookies: (m.cookies as CookieDetail[]) ?? [],
						error: m.error as string | undefined
					});
					pending.delete(m.id);
				}
			}
		});
	}
} catch {}

let counter = 0;

/**
 * A live channel's stream address and the headers it's asked with, read from its page by the
 * desktop app (electron/liveCapture.cjs). Null outside the app.
 */
export function electronLiveCapture(page: string, referrer: string, channelName?: string, waitMs?: number): Promise<{ url: string; headers: Record<string, string>; error?: string } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve as (r: unknown) => void);
		process.send!({ type: 'live-capture', id, page, referrer, channelName, waitMs });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ url: '', headers: {}, error: 'timeout' });
			}
		}, 35_000);
	});
}

export function electronFetch(
	url: string,
	options?: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<FetchResult> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ status: 0, body: '', error: 'not in Electron' });
	}

	const id = String(++counter);

	return new Promise<FetchResult>((resolve) => {
		pending.set(id, resolve as (r: FetchResult | VideoUrlResult) => void);
		process.send!({ type: 'fetch-febbox', id, url, options });

		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ status: 0, body: '', error: 'timeout' });
			}
		}, 15000);
	});
}

/**
 * One page of a Febbox folder listing, asked by the desktop app as its browser, with its cookies
 * (electron/main.cjs, `febboxList`). Null outside the app.
 */
export function electronFebboxList(url: string): Promise<(FetchResult & { challenged?: boolean }) | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve as (r: FetchResult | VideoUrlResult) => void);
		process.send!({ type: 'febbox-list', id, url });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ status: 0, body: '', error: 'timeout' });
			}
		}, 15000);
	});
}

/** `account`: another Febbox account's sign-in and the desktop app's cookie store for it (febboxAccounts.ts). */
export function electronGetVideoUrl(
	shareKey: string,
	fid: number,
	account?: { partition: string; token: string }
): Promise<VideoUrlResult> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ playerHtml: '', dlText: '', error: 'not in Electron' });
	}

	const id = String(++counter);

	return new Promise<VideoUrlResult>((resolve) => {
		pending.set(id, resolve as (r: FetchResult | VideoUrlResult) => void);
		process.send!({ type: 'get-video-url', id, shareKey, fid, partition: account?.partition, token: account?.token });

		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ playerHtml: '', dlText: '', capturedUrl: '', videoInfo: '', error: 'timeout' });
			}
		}, 20000);
	});
}

export function electronDebugCookies(): Promise<DebugCookiesResult> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ cookies: [], error: 'not in Electron' });
	}

	const id = String(++counter);

	return new Promise<DebugCookiesResult>((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'debug-cookies', id });

		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ cookies: [], error: 'timeout' });
			}
		}, 10000);
	});
}

export function electronSyncCookies(): Promise<CookieSyncResult> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ token: '', error: 'not in Electron' });
	}

	const id = String(++counter);

	return new Promise<CookieSyncResult>((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'sync-cookies', id });

		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ token: '', error: 'timeout' });
			}
		}, 10000);
	});
}

/**
 * movy.sx's video playlist for a page of its (electron/main.cjs opens it out of sight and notes
 * what its player asks for). `url` is empty when none came (it hasn't got it, or took too long).
 *
 * Movy only: `server` asks one of its servers by name; `onServers` is handed, some seconds after the
 * answer, every server that has it (the answer's own first).
 */
export function electronMovyFind(
	pageUrl: string,
	signal?: AbortSignal,
	site: 'movy' | 'vidfast' | 'allanime' | 'rive' | 'vixsrc' | 'animeembed' | 'nfb' | 'hydrahd' | 'flixcloud' = 'movy',
	dub?: string,
	movy: { server?: string; onServers?: (servers: { server: string; url: string }[]) => void; onPlaylist?: (url: string, key?: string) => void } = {}
): Promise<{ url: string; error?: string; server?: string; sources?: { sourceUrl: string; sourceName: string; type: string; className: string; streamerId: string }[] }> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ url: '', error: 'not in Electron' });
	}
	if (signal?.aborted) return Promise.resolve({ url: '', error: 'cancelled' });
	const id = String(++counter);
	return new Promise((resolve) => {
		const stop = () => process.send!({ type: 'movy-stop', id, checked: signal?.reason === 'playlist checked' });
		const timer = setTimeout(() => {
			stop();
			pending.get(id)?.({ url: '', error: 'timeout' });
		}, 150000);
		pending.set(id, result => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', stop);
			playlistCandidates.delete(id);
			pending.delete(id);
			resolve(result);
		});
		if (movy.onPlaylist) playlistCandidates.set(id, movy.onPlaylist);
		if (movy.onServers) {
			movyServers.set(id, movy.onServers);
			setTimeout(() => movyServers.delete(id), 200_000).unref?.();
		}
		process.send!({ type: 'movy-find', id, url: pageUrl, site, dub, server: movy.server, look: Boolean(movy.onServers), playlists: Boolean(movy.onPlaylist) });
		signal?.addEventListener('abort', stop, { once: true });
	});
}

/**
 * Opens a page out of sight in the "sources" session (muted, pop-ups blocked), waits for the
 * page's own lookup whose address contains `answerFrom`, and hands back what it answered.
 * The page is closed as soon as it has. Desktop app only.
 *
 * `status` 403 means the site wants its human check first. With `visible`, its page is shown
 * so the owner can pass it, and this waits (up to three minutes) for the lookup to go through.
 */
export function electronPageAnswer(
	pageUrl: string,
	answerFrom: string,
	visible = false
): Promise<{ body: string; status?: number; error?: string }> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ body: '', error: 'not in Electron' });
	}
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'page-answer', id, url: pageUrl, answerFrom, visible });
		setTimeout(
			() => {
				if (pending.has(id)) {
					pending.delete(id);
					resolve({ body: '', error: 'timeout' });
				}
			},
			visible ? 200000 : 30000
		);
	});
}

export function electronCloseTurnstile(): void {
	if (typeof process.send !== 'function') return;
	try {
		process.send({ type: 'close-turnstile' });
	} catch {}
}

export function electronSolveTurnstile(url: string, timeout = 60000, autoSolve = true): Promise<TurnstileResult> {
	if (typeof process.send !== 'function') {
		return Promise.resolve({ token: '', provider: 'turnstile', solved: false, error: 'not in Electron' });
	}
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'solve-turnstile', id, url, timeout, autoSolve });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ token: '', provider: 'turnstile', solved: false, error: 'timeout' });
			}
		}, timeout + 30000);
	});
}

/**
 * A lookup through the desktop app's browser session for sources (electron/main.cjs `siteFetch`),
 * which keeps what Cloudflare gave it once the person passed a site's check. Null outside the app.
 */
export function electronSiteFetch(
	url: string,
	options?: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<{ status: number; body: string; challenged: boolean; error?: string } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-fetch', id, url, options });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ status: 0, body: '', challenged: false, error: 'timeout' });
			}
		}, 25_000);
	});
}

/**
 * A binary lookup through the desktop app's browser session (the same cookies as electronSiteFetch),
 * for covers and pages whose site only lets the browser session read them. Null outside the app.
 */
export function electronSiteFetchBytes(
	url: string,
	options?: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<{ status: number; bytes: Buffer; contentType: string; challenged: boolean; error?: string } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-fetch-binary', id, url, options });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ status: 0, bytes: Buffer.alloc(0), contentType: '', challenged: false, error: 'timeout' });
			}
		}, 28_000);
	});
}


/**
 * Shows a site's own page in a window on the computer for the person there to pass its security
 * check by hand (electron/main.cjs `passSiteCheck`). Null outside the app.
 */
export function electronSitePass(name: string, url: string): Promise<{ passed: boolean; reason?: 'host timed out (522)' } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-pass', id, name, url });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ passed: false });
			}
		}, 5 * 60_000 + 10_000);
	});
}

/**
 * A page of a site read in a window nobody sees, in the session holding the person's pass
 * (electron/main.cjs `readSitePage`): one at a time, a little apart; `urgent` ones (the title on
 * screen, Watch) go before the rest. Null outside the app.
 * With `autoSolve`, the window auto-clicks any Cloudflare Turnstile it encounters.
 */
export function electronHurrySitePage(url: string): void {
	if (typeof process.send !== 'function') return;
	try {
		process.send({ type: 'site-page-hurry', url });
	} catch {}
}

export function electronSitePage(url: string, autoSolve = false, urgent = false): Promise<{ status: number; body: string; challenged: boolean; error?: string } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-page', id, url, autoSolve, urgent });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ status: 0, body: '', challenged: false, error: 'timeout' });
			}
		}, autoSolve ? 120_000 : 90_000);
	});
}

/**
 * Loads a page on the site, then fetches an API URL from within that page's JavaScript.
 * For sites that block direct API navigation but let same-origin XHR through.
 * Own queue, doesn't block the page-load queue. Desktop app only.
 */
export function electronSitePageFetch(baseUrl: string, apiUrl: string, headers?: Record<string, string>, method?: string, body?: string, autoSolve?: boolean, binary?: boolean): Promise<{ status: number; body: string; challenged: boolean; error?: string; contentType?: string; headers?: Record<string, string> } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-page-fetch', id, baseUrl, url: apiUrl, headers, method, body, autoSolve, binary });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ status: 0, body: '', challenged: false, error: 'timeout' });
			}
		}, 90_000);
	});
}

/**
 * Proactively solves a site's Cloudflare check in the background. Loads the page in a
 * hidden window, auto-clicks any Turnstile, and waits for clearance. Desktop app only.
 */
export function electronClearanceCookies(): Promise<{ cookies: { domain: string; value: string }[]; userAgent?: string }> {
	if (typeof process.send !== 'function') return Promise.resolve({ cookies: [] });
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-clearance-cookies', id });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ cookies: [] });
			}
		}, 5_000);
	});
}

export function electronAutoSolveCheck(name: string, url: string): Promise<{ passed: boolean } | null> {
	if (typeof process.send !== 'function') return Promise.resolve(null);
	const id = String(++counter);
	return new Promise((resolve) => {
		pending.set(id, resolve);
		process.send!({ type: 'site-auto-solve', id, name, url });
		setTimeout(() => {
			if (pending.has(id)) {
				pending.delete(id);
				resolve({ passed: false });
			}
		}, 60_000);
	});
}
