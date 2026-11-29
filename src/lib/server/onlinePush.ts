/**
 * News from the meeting point the moment it happens, instead of at the pages' next look (owner,
 * 2026-11-18: whispers took minutes to arrive while a friend had another window in front).
 *
 * This computer keeps one socket open to its own "bell" at the meeting point (GET /v1/push; the
 * Bell class in cloud/src/worker.js). A whisper to someone here, or a change in a room someone here
 * is in, rings it with only "something new": `{ t: 'msg', to: <account>, id }` or
 * `{ t: 'room', code }`. Nothing private comes down it; the pages then ask as they always did, at
 * once. Pages hear it through /api/online/news (src/routes/api/online/news/+server.ts).
 *
 * While the socket is open (`pushLive`), the pages' own looks slow to a safety look now and then;
 * while it isn't (a dropped line, a meeting point without bells), they look as often as before.
 * The line is checked with a "ping" every 50 s (under the 100 s an idle line may be cut after),
 * answered without waking the bell; a computer coming back from sleep opens a new one at once.
 * Every new socket tells the pages to look once, for whatever came while there was none.
 *
 * Open only while some screen is listening (a page of this computer's, a phone, a TV): nobody would
 * hear the news otherwise, and each ping counts toward the meeting point's free daily allowance
 * (Durable Object requests, 100,000 a day). Closed two minutes after the last one goes.
 */
import { pushAddress } from './online';

export type News = { t: 'msg'; to: string; id: number } | { t: 'room'; code: string } | { t: 'live'; live: boolean } | { t: 'resync' };

const PING_EVERY = 50_000;
/** Nothing heard for this long (not even "pong"): the line is gone. */
const DEAD_AFTER = 130_000;
/** The last screen stopped listening: the socket is closed this long after (a page reloading comes straight back). */
const CLOSE_AFTER = 2 * 60_000;
/** Waits before trying again after a socket failed, one after another; then the last, over and over. */
const WAITS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000];
/** How often a meeting point without bells is asked again whether it has them now. */
const RECHECK_EVERY = 60 * 60_000;

const listeners = new Set<(news: News) => void>();
let wanted = false;
let socket: WebSocket | null = null;
let live = false;
let failures = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
let pinger: ReturnType<typeof setInterval> | undefined;
let lastHeard = 0;
let lastTick = 0;
let closing: ReturnType<typeof setTimeout> | undefined;
/** The meeting point said whether it has bells (GET /v1/info), and when. */
let hasBells: { url: string; yes: boolean; at: number } | null = null;

/** The socket is open: news comes the moment it happens. */
export const pushLive = () => live;

/** For /api/diagnostics: whether it's open, how many screens listen, tries failed in a row, and whether the meeting point has bells. */
export const pushState = () => ({ live, listening: listeners.size, failures, serverHasBells: hasBells?.yes ?? null });

/** Hears every piece of news (and `live` changes); answers how to stop hearing. */
export function listenForNews(run: (news: News) => void): () => void {
	listeners.add(run);
	clearTimeout(closing);
	if (wanted && !socket) void connect();
	return () => {
		listeners.delete(run);
		if (listeners.size) return;
		clearTimeout(closing);
		closing = setTimeout(() => {
			if (listeners.size) return;
			clearTimeout(retry);
			drop();
		}, CLOSE_AFTER);
		closing.unref?.();
	};
}

function tell(news: News): void {
	for (const run of listeners) {
		try {
			run(news);
		} catch {}
	}
}

function setLive(now: boolean): void {
	if (live === now) return;
	live = now;
	tell({ t: 'live', live: now });
}

/** Opens the socket and keeps it open (again after a dropped line) while this computer is online. */
export function startPush(): void {
	if (wanted) return;
	wanted = true;
	failures = 0;
	void connect();
}

/** Closes it (the computer went offline for now). */
export function stopPush(): void {
	wanted = false;
	clearTimeout(retry);
	drop();
}

/** Lets go of the socket there is (if any), quietly. */
function drop(): void {
	clearInterval(pinger);
	const old = socket;
	socket = null;
	setLive(false);
	if (old) {
		old.onopen = old.onmessage = old.onclose = old.onerror = null;
		try {
			old.close();
		} catch {}
	}
}

function tryLater(wait = WAITS[Math.min(failures, WAITS.length - 1)]): void {
	clearTimeout(retry);
	if (!wanted) return;
	// (A little either way, so computers that lost the server together don't all come back at once.)
	retry = setTimeout(() => void connect(), wait * (0.8 + Math.random() * 0.4));
	retry.unref?.();
}

/** Whether the meeting point has bells (an older one doesn't: it's then asked again in an hour, and nothing else is tried). */
async function serverHasBells(url: string): Promise<boolean> {
	if (hasBells && hasBells.url === url && Date.now() - hasBells.at < RECHECK_EVERY) return hasBells.yes;
	try {
		const response = await fetch(`${url}/v1/info`, { signal: AbortSignal.timeout(15_000) });
		const info = (await response.json().catch(() => null)) as { push?: number } | null;
		if (!response.ok) return false;
		hasBells = { url, yes: info?.push === 1, at: Date.now() };
		return hasBells.yes;
	} catch {
		// (Not reached: asked again at the next try, not kept.)
		return false;
	}
}

async function connect(): Promise<void> {
	clearTimeout(retry);
	if (!wanted || socket) return;
	const where = pushAddress();
	// Not online any more: stopped until it is again (startOnline starts it).
	if (!where) {
		wanted = false;
		return;
	}
	// (Nobody listening: opened when someone is.)
	if (!listeners.size) return;
	if (!(await serverHasBells(where.url))) {
		failures++;
		return tryLater(hasBells && !hasBells.yes ? RECHECK_EVERY : undefined);
	}
	if (!wanted || socket || !listeners.size) return;
	let opened = 0;
	let ws: WebSocket;
	try {
		// (Node's own WebSocket takes headers, unlike a browser's: the house's key goes as it does for every request.)
		ws = new WebSocket(`${where.url.replace(/^http/, 'ws')}/v1/push`, { headers: { Authorization: where.authorization } } as unknown as string[]);
	} catch {
		failures++;
		return tryLater();
	}
	socket = ws;
	// (A socket that neither opens nor fails, on a line that hangs: given up on after 20 s.)
	const opening = setTimeout(() => {
		if (socket !== ws || opened) return;
		drop();
		failures++;
		tryLater();
	}, 20_000);
	opening.unref?.();
	ws.onopen = () => {
		clearTimeout(opening);
		opened = Date.now();
		lastHeard = lastTick = Date.now();
		setLive(true);
		// Whatever came while there was no socket: every page looks once.
		tell({ t: 'resync' });
		clearInterval(pinger);
		pinger = setInterval(check, PING_EVERY);
		pinger.unref?.();
	};
	ws.onmessage = (event) => {
		lastHeard = Date.now();
		const data = typeof event.data === 'string' ? event.data : '';
		if (!data || data === 'pong') return;
		try {
			const news = JSON.parse(data) as News;
			if (news?.t === 'msg' && typeof news.to === 'string') tell({ t: 'msg', to: news.to, id: Number(news.id) || 0 });
			else if (news?.t === 'room' && typeof news.code === 'string') tell({ t: 'room', code: news.code });
		} catch {}
	};
	ws.onerror = () => {};
	ws.onclose = () => {
		if (socket !== ws) return;
		clearTimeout(opening);
		drop();
		// (Open a good while before it closed: a dropped line, tried again straight away.)
		failures = opened && Date.now() - opened > 60_000 ? 0 : failures + 1;
		tryLater();
	};

	/** Every 50 s: the line is asked whether it's still there, and one gone quiet is opened again. */
	function check(): void {
		if (socket !== ws) return;
		const now = Date.now();
		// The computer slept (the 30 s took far longer): the line is surely gone, so a new one now.
		const slept = now - lastTick > PING_EVERY * 2;
		lastTick = now;
		if (slept || now - lastHeard > DEAD_AFTER) {
			drop();
			failures = 0;
			return void connect();
		}
		try {
			ws.send('ping');
		} catch {}
	}
}
