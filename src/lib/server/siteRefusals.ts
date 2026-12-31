/**
 * Sites that answered with Cloudflare's security check or block page instead of what was asked
 * ("Just a moment…", "Attention Required!"). That isn't the same as not having the title: on
 * 2026-12-03 Showbox's site and 7Movies both did it to every lookup, and Wednesday's page said no
 * source had it. Such a source is shown as refusing rather than as "no" (availability.ts).
 *
 * Showbox (managed challenge): solved automatically via CDP — Target.setAutoAttach discovers the
 * Turnstile iframe, DOM.getDocument(pierce:true) finds the checkbox through shadow DOM, DOM.focus
 * focuses it, Input.dispatchKeyEvent presses Space (from cloudflare-skip). After solving, each
 * lookup is the site's page read in a hidden window of that session (main.cjs readSitePage).
 * Plain requests carrying the cookie are refused: the pass only counts in the browser that
 * earned it. The pass lasts about 30 minutes; after that the check shows up again.
 *
 * 7Movies (firewall block on non-browser requests): lookups are run as fetch() inside a page on
 * the site (a real same-origin XHR, which Cloudflare lets through). No check to solve.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { electronSitePage, electronSitePass, electronSitePageFetch, electronHurrySitePage, electronAutoSolveCheck } from './electron-fetch';
import { readSettings } from './settings';
import { reportProblem } from './online';
import { reportContext } from './reportContext';

/**
 * Page reads asked inside `urgently` go before the rest (the title on screen, Watch): hovering
 * cards starts their checks too, and those were read first (main.cjs readSitePage).
 */
const urgentReads = new AsyncLocalStorage<boolean>();
export function urgently<T>(work: () => Promise<T>): Promise<T> {
	return urgentReads.run(true, work);
}
/** A page already asked for (or about to be) by a background check, now wanted on screen. */
export function hurryRead(url: string): void {
	electronHurrySitePage(url);
}

/**
 * Answers that mean a site is turning lookups away. A timeout, a dropped connection or a server
 * error is not that: counting those hid a source for 10 minutes and sent "refused" problem reports
 * while the site answered fine (AnimeSuge, 2026-12-11).
 */
export const REFUSING_STATUS = new Set([403, 429, 503]);
/** A page that is Cloudflare's check instead of what was asked. */
export const looksLikeCheck = (text: string) => /Just a moment|Attention Required|cf-chl|challenge-platform/i.test(text.slice(0, 5000));

/** Milliseconds a Retry-After header asks us to wait (60 s when absent). */
export function retryAfterMs(response: Response, fallback = 60_000): number {
	const raw = response.headers.get('retry-after');
	if (raw) {
		const seconds = Number(raw);
		if (Number.isFinite(seconds) && seconds > 0) return Math.min(30 * 60_000, Math.max(1000, seconds * 1000));
		const at = Date.parse(raw);
		if (Number.isFinite(at)) return Math.min(30 * 60_000, Math.max(1000, at - Date.now()));
	}
	return fallback;
}

/** Sources that asked us to slow down (HTTP 429), by when their wait ends. */
const rateLimited = new Map<string, number>();

/** Records a source's rate limit (Retry-After): sourceFetch sends nothing more until then. */
export function noteRateLimited(source: string, ms: number): void {
	const until = Date.now() + Math.max(1000, ms);
	rateLimited.set(source, Math.max(until, rateLimited.get(source) ?? 0));
}

/** Milliseconds left in a source's rate-limit wait (0 when none). */
export function rateLimitedFor(source: string): number {
	const until = rateLimited.get(source);
	if (!until) return 0;
	const left = until - Date.now();
	if (left <= 0) {
		rateLimited.delete(source);
		return 0;
	}
	return left;
}

/**
 * A polite gap between requests to an API that rate-limits: 7Movies allows ~15 requests a
 * minute, so one every 5 s (12 a minute) never reaches the wall.
 */
const REQUEST_GAP: Record<string, number> = { '7Movies': 5000 };
const requestGates = new Map<string, { tail: Promise<void>; next: number }>();

async function paceRequest(source: string): Promise<void> {
	const gap = REQUEST_GAP[source];
	if (!gap) return;
	let gate = requestGates.get(source);
	if (!gate) {
		gate = { tail: Promise.resolve(), next: 0 };
		requestGates.set(source, gate);
	}
	const mine = gate.tail.then(async () => {
		const wait = gate!.next - Date.now();
		if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
		gate!.next = Date.now() + gap;
	});
	gate.tail = mine.catch(() => {});
	await mine;
}

function rateIfLimited(source: string, response: Response): Response {
	if (response.status === 429) noteRateLimited(source, retryAfterMs(response));
	return response;
}

function responseHeadersOf(from?: Record<string, string>): Headers {
	const headers = new Headers();
	for (const [name, value] of Object.entries(from ?? {})) {
		try {
			headers.set(name, String(value));
		} catch {}
	}
	return headers;
}

const REFUSAL_LASTS = 10 * 60_000;
const REFUSAL_REPORT_GAP = 60 * 60_000;
const refused = new Map<string, number>();
const refusedReported = new Map<string, number>();

/** True when the response is Cloudflare's check or block page. Reads the body only for those statuses. */
export async function isCloudflareRefusal(response: Response): Promise<boolean> {
	if (response.ok || ![403, 429, 503].includes(response.status)) return false;
	if (response.headers.get('cf-mitigated')) return true;
	if (!response.headers.get('server')?.toLowerCase().includes('cloudflare')) return false;
	const text = await response.clone().text().catch(() => '');
	return /Just a moment|Attention Required|cf-chl|challenge-platform/i.test(text.slice(0, 5000));
}

function reportRefusal(source: string, why = ''): void {
	if (process.env.CATALOG_INVENTORY === '1') return;
	const title = reportContext.getStore()?.title;
	// Only report when a user actually requested a title; background source-health probes
	// hit Cloudflare blocks routinely and would otherwise flood the owner's reports list.
	if (!title) return;
	const reportKey = source;
	const now = Date.now();
	const lastReported = refusedReported.get(reportKey) ?? 0;
	if (now - lastReported >= REFUSAL_REPORT_GAP) {
		refusedReported.set(reportKey, now);
		reportProblem('source refused', `${source} refused: ${title}`.slice(0, 160), { source, ...(why ? { why: why.slice(0, 300) } : {}) });
	}
}

/** Notes that a source's site refused just now (see above). */
export function noteRefusal(source: string, afterRecovery = false, why = ''): void {
	refused.set(source, Date.now());
	// Sources with automatic browser-session recovery (7Movies, Showbox) always get refused on their
	// initial plain-fetch probe before seamlessly switching to the browser session — only report them
	// if browser-session recovery itself gets blocked.
	// Showbox's check is passed by the person, with the Pass button its title page shows
	// (SourceChecks.svelte): the site asking for it isn't a fault in Catalog, so it isn't sent to the
	// owner as a problem report (two a day from friends, 2026-12-10).
	if (CHECK_PAGES[source]) return;
	if (afterRecovery || !FETCH_VIA_PAGE[source]) {
		reportRefusal(source, why);
	}
}

/** Notes a refusal when the response is one; true if it was. */
export async function checkRefusal(source: string, response: Response): Promise<boolean> {
	const refusal = await isCloudflareRefusal(response);
	if (refusal) noteRefusal(source);
	return refusal;
}

/** Whether the source's site refused in the last ten minutes. */
export function refusedLately(source: string): boolean {
	const at = refused.get(source);
	return at !== undefined && Date.now() - at < REFUSAL_LASTS;
}

/** A source answered properly again. */
export function answeredAgain(source: string): void {
	refused.delete(source);
}

/** Showbox: a managed challenge, solved automatically via CDP (DOM.focus + Space on the Turnstile checkbox). */
export const CHECK_PAGES: Record<string, string> = {
	Showbox: 'https://www.showbox.media/'
};

/**
 * Sites whose lookups go through fetch() inside a page on the site (the base URL is loaded in a
 * BrowserWindow, then the API URL is fetched from within it as a same-origin XHR, which Cloudflare
 * lets through). Showbox can't use this: its WAF blocks in-page XHR the same as direct requests,
 * so its lookups load each URL directly in a BrowserWindow instead.
 *
 * When the base page itself gets a Cloudflare challenge, the CDP Turnstile solver auto-clicks it
 * before the in-page fetch runs (autoSolve, added 2026-12-15).
 */
const FETCH_VIA_PAGE: Record<string, { base: string; autoSolve: boolean }> = {
	'7Movies': { base: 'https://embed.vidrift.net/embed2/play', autoSolve: true },
	AnimeSuge: { base: 'https://animesuge.cz/', autoSolve: true },
	HiAnime: { base: 'https://zokoanime.video/', autoSolve: true },
	Fanyme: { base: 'https://fanyme.net/', autoSolve: true },
	KickAssAnime: { base: 'https://kaa.al/', autoSolve: true }
};

/** Whether a source's lookups can be routed through the desktop app's browser. */
function isSessionRoute(source: string): boolean {
	return Boolean(CHECK_PAGES[source]) || Boolean(FETCH_VIA_PAGE[source]);
}

/** Sources whose lookups go through the desktop app's session, and since when. */
const viaSession = new Map<string, number>();
const SESSION_LASTS = 30 * 60_000;

type Ask = { method?: string; headers?: Record<string, string>; body?: string; timeout?: number; deadline?: number };

/** When the session last got the check too (its pass gone or not given): not asked again for a minute. */
const sessionRefusedAt = new Map<string, number>();

/**
 * A lookup through the session worked: it's used straight away from now on, and the minute's
 * hold-off after a refusal ends. (The hold-off wasn't cleared before: a page that came back fine
 * two seconds after one that got the check still left every lookup for the next minute refused
 * without asking, so Watch never looked up Shrek 2's film page or Febbox link, 2026-12-03.)
 */
function workedAgain(source: string): void {
	const wasRefused = sessionRefusedAt.has(source);
	sessionRefusedAt.delete(source);
	viaSession.set(source, Date.now());
	answeredAgain(source);
	if (wasRefused) console.log(`[verification] ${source}: session recovered, lookups working again`);
}

/**
 * A lookup through the desktop app's browser session. 7Movies uses in-page fetch (a base page is
 * loaded and the API URL is fetched from within it via JavaScript). Showbox reads each page in a
 * hidden window of the session that holds the pass.
 */
async function throughSession(source: string, url: string, ask: Ask): Promise<Response | null> {
	const refusedAt = sessionRefusedAt.get(source);
	if (refusedAt && Date.now() - refusedAt < 60_000) return null;

	const fetchEntry = FETCH_VIA_PAGE[source];
	if (fetchEntry) {
		console.log(`[verification] ${source}: in-page fetch ${new URL(url).pathname} via ${new URL(fetchEntry.base).host} (autoSolve ${fetchEntry.autoSolve ? 'on' : 'off'})`);
		const answer = await electronSitePageFetch(fetchEntry.base, url, ask.headers, ask.method, ask.body, fetchEntry.autoSolve);
		if (!answer || !answer.status) return new Response('', { status: 502 });
		const headers = responseHeadersOf(answer.headers);
		if (answer.challenged) {
			console.log(`[verification] ${source}: in-page fetch got challenged, session refused`);
			viaSession.delete(source);
			sessionRefusedAt.set(source, Date.now());
			noteRefusal(source, true);
		} else if (answer.status === 429) {
			// The site's own rate limit: sourceFetch records Retry-After and backs off.
		} else if (answer.status && answer.status < 500) {
			workedAgain(source);
		}
		return new Response(answer.body, { status: answer.status >= 200 && answer.status <= 599 ? answer.status : 502, headers });
	}

	// Showbox: every lookup is the site's page read in a hidden window of the session holding the
	// pass. Sending the pass cookie from Catalog's background (plain fetch with cf_clearance) was
	// tried in the tenth round and always got the check back: Cloudflare ties the pass to the
	// browser that earned it, so the search worked (page) but the film's page and share link
	// (sent with the cookie) were refused, and Watch had no Showbox copy (2026-12-03).
	// A page read is a GET: the autocomplete POST isn't sent this way (the search page covers it).
	if ((ask.method ?? 'GET').toUpperCase() !== 'GET') return new Response('', { status: 405 });

	const answer = await electronSitePage(url, false, urgentReads.getStore() === true);
	// Waited too long behind newer reads (main.cjs): no answer, but not a refusal either.
	if (answer?.error === 'busy') return new Response('', { status: 503, headers: { 'x-catalog-busy': '1' } });
	if (!answer || (!answer.status && answer.error)) return null;
	if (answer.challenged) {
		viaSession.delete(source);
		sessionRefusedAt.set(source, Date.now());
		noteRefusal(source, true);
	} else if (answer.status && answer.status < 500 && answer.status !== 429) {
		workedAgain(source);
	}
	return new Response(answer.body, { status: answer.status >= 200 && answer.status <= 599 ? answer.status : 502 });
}

/** In-progress auto-solves, so only one runs per source at a time. */
const autoSolving = new Map<string, Promise<boolean>>();
/** After a failed auto-solve, don't try again for 45 seconds. */
const autoSolveRetryAt = new Map<string, number>();

async function ensureAutoSolve(source: string): Promise<boolean> {
	const page = CHECK_PAGES[source];
	if (!page) return false;
	if (readSettings().autoSolve === '0') return false;
	const retryAt = autoSolveRetryAt.get(source);
	if (retryAt && Date.now() < retryAt) return false;

	const running = autoSolving.get(source);
	if (running) return running;

	const work = (async () => {
		console.log(`[verification] ${source}: auto-solving Cloudflare check on ${page}`);
		const result = await electronAutoSolveCheck(source, page);
		console.log(`[verification] ${source}: auto-solve ${result?.passed ? 'PASSED' : 'FAILED'}`);
		if (result?.passed) {
			sessionRefusedAt.delete(source);
			viaSession.set(source, Date.now());
			answeredAgain(source);
			return true;
		}
		autoSolveRetryAt.set(source, Date.now() + 45_000);
		return false;
	})();
	autoSolving.set(source, work);
	try { return await work; } finally { autoSolving.delete(source); }
}

/**
 * Pre-solves Showbox's Cloudflare check in the background on startup (and refreshes before its
 * ~30-minute pass expires) so opening a movie doesn't hit a Cloudflare refusal banner first.
 */
export async function warmShowboxSession(): Promise<boolean> {
	if (!process.send || readSettings().autoSolve === '0') return false;
	const at = viaSession.get('Showbox');
	if (at && Date.now() - at < 22 * 60_000) return true;
	return ensureAutoSolve('Showbox').catch(() => false);
}

/**
 * A source's lookup: as a plain request, or, once its site refuses, through the desktop app's
 * browser session (Showbox: pages read in the session holding the person's pass; 7Movies: fetch
 * inside one of its pages). When Showbox refuses and auto-solve is on, the check is solved
 * automatically in the background before reading through the session.
 */
export async function sourceFetch(source: string, url: string, ask: Ask = {}): Promise<Response> {
	const left = () => (ask.deadline === undefined ? Infinity : ask.deadline - Date.now());
	const timedOut = () => new Response('', { status: 408 });
	const wait = rateLimitedFor(source);
	if (wait > 0) return new Response('', { status: 429, headers: { 'retry-after': String(Math.ceil(wait / 1000)) } });
	if (left() <= 0) return timedOut();
	await paceRequest(source);
	const waitNow = rateLimitedFor(source);
	if (waitNow > 0) return new Response('', { status: 429, headers: { 'retry-after': String(Math.ceil(waitNow / 1000)) } });
	if (left() <= 0) return timedOut();
	const sessionRoute = isSessionRoute(source);
	const at = sessionRoute ? viaSession.get(source) : undefined;
	// Once a page-fetch source's direct API has just refused or hung, go straight to
	// the browser session for the next lookups instead of paying another direct
	// timeout each time while the session is being proved. 7Movies' API rejects
	// every plain server request, so inside the app it always starts in the page
	// session; a direct attempt only added a hanging timeout before the same page.
	const sessionOnly = source === '7Movies' && typeof process.send === 'function';
	const sessionFirst = sessionOnly || Boolean(at && Date.now() - at < SESSION_LASTS) || Boolean(FETCH_VIA_PAGE[source] && refusedLately(source));
	if (sessionFirst) {
		console.log(`[verification] ${source}: using browser session for ${new URL(url).pathname}`);
		const answer = await throughSession(source, url, ask);
		if (answer && answer.status === 429) return rateIfLimited(source, answer);
		if (answer && !refusedLately(source)) return answer;
		// Pass expired mid-session: auto-solve once and retry through the session before refusing.
		if (CHECK_PAGES[source] && readSettings().autoSolve !== '0') {
			const solved = await ensureAutoSolve(source);
			if (solved) {
				const retry = await throughSession(source, url, ask);
				if (retry) return rateIfLimited(source, retry);
			}
		}
		if (answer) return answer;
		if (refusedLately(source)) return new Response('', { status: 403 });
	}
	const refusedAt = sessionRefusedAt.get(source);
	if (refusedLately(source) && (!sessionRoute || (refusedAt && Date.now() - refusedAt < 60_000))) return new Response('', { status: 403 });
	const timeout = Math.min(ask.timeout ?? 10_000, left());
	if (timeout <= 0) return timedOut();
	let response: Response;
	try {
		response = await fetch(url, { method: ask.method, headers: ask.headers, body: ask.body, signal: AbortSignal.timeout(timeout) });
	} catch {
		// A direct request that hangs or drops (Cloudflare sometimes drops 7Movies'
		// server requests instead of answering 403) still has the browser session to fall back on.
		if (sessionRoute) {
			noteRefusal(source);
			const answer = await throughSession(source, url, ask);
			if (answer && answer.status === 429) return rateIfLimited(source, answer);
			if (answer) return answer;
		}
		return new Response('', { status: 504 });
	}
	if (response.status === 429) return rateIfLimited(source, response);
	if (response.ok) {
		answeredAgain(source);
		return response;
	}
	if (!(await isCloudflareRefusal(response))) return response;
	console.log(`[verification] ${source}: Cloudflare blocked ${new URL(url).pathname} (${response.status}), falling back to browser session`);
	if (!sessionRoute) {
		noteRefusal(source);
		return response;
	}

	// Auto-solve: when a CHECK_PAGES source (Showbox) is refused, solve its Cloudflare check
	// automatically BEFORE marking refused so the UI doesn't flash a refusal while it solves.
	if (CHECK_PAGES[source]) {
		const solved = await ensureAutoSolve(source);
		if (solved) {
			const answer = await throughSession(source, url, ask);
			if (answer) return rateIfLimited(source, answer);
		}
	}

	noteRefusal(source);
	return rateIfLimited(source, (await throughSession(source, url, ask)) ?? response);
}

/**
 * Opens the source's site in a window on the computer for the person to pass its check by hand.
 * `passed`: they did (lookups read pages through that session from now on); null outside the desktop app.
 */
export async function passCheck(source: string): Promise<{ passed: boolean } | null> {
	const page = CHECK_PAGES[source];
	if (!page) return { passed: false };
	const result = await electronSitePass(source, page);
	if (result?.passed) {
		sessionRefusedAt.delete(source);
		viaSession.set(source, Date.now());
		answeredAgain(source);
	}
	return result;
}
