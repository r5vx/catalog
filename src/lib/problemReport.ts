/**
 * Problems sent to the owner by themselves, from any screen (this computer, a phone, the Fire TV
 * app): a video that wouldn't play, or an error on a page. They go to the computer Catalog runs
 * on (api/online/report), which adds which screen and profile it was, and sends them on only when
 * that Catalog is online with reports on (Settings → Online). Read in Settings → Online on the
 * owner's computer.
 */

/** Each problem is sent once per visit, and at most this many altogether (one that repeats stays quiet). */
const MOST_PER_VISIT = 20;
const sent = new Set<string>();

export function sendProblemReport(title: string, details: Record<string, unknown>): void {
	if (typeof window === 'undefined') return;
	const key = `${title}|${JSON.stringify(details).slice(0, 300)}`;
	if (sent.has(key) || sent.size >= MOST_PER_VISIT) return;
	sent.add(key);
	fetch('/api/online/report', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ kind: 'error', title, details: { ...details, page: location.pathname } }),
		keepalive: true
	}).catch(() => {});
}

/**
 * A TV page that took a while to come up after a press (owner, 2026-11-23: "a loading thing every
 * time he clicks on a page"): sent as a report with how long it took and how much of that the
 * computer spent on it (its Server-Timing), so a slow computer can be told from a slow Wi-Fi.
 * Pages on the computer itself answer in milliseconds; this is for TVs. Returns the two hooks
 * the layout calls before and after each move.
 */
const SLOW_PAGE = 2500;
export function watchSlowPages(): { before: () => void; after: (path: string) => void } {
	let started = 0;
	return {
		before: () => (started = performance.now()),
		after: (path) => {
			if (!started) return;
			const took = Math.round(performance.now() - started);
			started = 0;
			if (took < SLOW_PAGE) return;
			// The computer's own time over this page's data, when it said.
			let computerMs: number | null = null;
			try {
				const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
				const data = entries.filter((one) => one.name.includes('__data.json')).pop();
				const own = data?.serverTiming?.find((one) => one.name === 'app');
				if (own) computerMs = Math.round(own.duration);
				performance.clearResourceTimings();
			} catch {}
			sendProblemReport('Slow pages on the TV', { error: 'A page took a while to come up', path, tookMs: took, computerMs });
		}
	};
}

/**
 * Errors nobody caught on a page, sent as reports. Not sent: the connection dropping (the
 * computer asleep or the Wi-Fi gone), which isn't a fault in Catalog and couldn't be sent anyway.
 */
// (Firefox serializes an inline SVG to an image when it holds a mask or gradient reference; a browser
// image decode of that copy can fail as a window error event with no JS error of ours behind it. The
// SVGs carry xmlns so the copy loads; older cached pages and other SVGs stay out of reports too.)
const NOT_FAULTS = /Failed to fetch|NetworkError|Load failed|network error|AbortError|aborted|ResizeObserver loop|^Script error|^Unable to load image data:image\/svg\+xml/i;

/*
 * What led up to a page error, sent with it: the last clicks and pages (a released build's error
 * says only "each_key_duplicate" with no list named, two friends' Browse reports, 2026-12-06), and
 * whatever a part of the page adds (the player: its last events).
 */
const trail: { at: number; what: string }[] = [];
const contexts = new Map<string, () => unknown>();
function noteTrail(what: string) {
	trail.push({ at: performance.now(), what: what.slice(0, 80) });
	if (trail.length > 12) trail.shift();
}
/** Adds `read()`'s answer to page error reports while it's in place; returns its removal. */
export function addReportContext(name: string, read: () => unknown): () => void {
	contexts.set(name, read);
	return () => {
		if (contexts.get(name) === read) contexts.delete(name);
	};
}

export function reportPageErrors(): () => void {
	const send = (error: unknown) => {
		const err = error instanceof Error ? error : new Error(String(error ?? 'Unknown error'));
		if (NOT_FAULTS.test(`${err.name}: ${err.message}`)) return;
		const now = performance.now();
		const context: Record<string, unknown> = {};
		for (const [name, read] of contexts) {
			try {
				context[name] = read();
			} catch {}
		}
		sendProblemReport(`Page error: ${err.message.slice(0, 100)}`, {
			error: err.message.slice(0, 500),
			stack: String(err.stack ?? '').slice(0, 1500),
			search: location.search.slice(0, 200),
			before: trail.map((one) => `-${((now - one.at) / 1000).toFixed(1)}s ${one.what}`),
			...(Object.keys(context).length ? { context } : {})
		});
	};
	const onError = (event: ErrorEvent) => send(event.error ?? event.message);
	const onRejection = (event: PromiseRejectionEvent) => send(event.reason);
	// A click's button or link, by its words (never what's typed in a box).
	const onClick = (event: MouseEvent) => {
		const target = (event.target as Element | null)?.closest?.('a, button, [role="button"], [role="tab"], label');
		if (!target) return;
		const words = (target.getAttribute('aria-label') || target.textContent || '').replace(/\s+/g, ' ').trim();
		noteTrail(`clicked ${target.tagName.toLowerCase()} "${words.slice(0, 40)}" on ${location.pathname}`);
	};
	let path = location.pathname + location.search;
	const pages = setInterval(() => {
		const now = location.pathname + location.search;
		if (now !== path) noteTrail(`page ${(path = now).slice(0, 70)}`);
	}, 500);
	window.addEventListener('error', onError);
	window.addEventListener('unhandledrejection', onRejection);
	window.addEventListener('click', onClick, true);
	return () => {
		clearInterval(pages);
		window.removeEventListener('error', onError);
		window.removeEventListener('unhandledrejection', onRejection);
		window.removeEventListener('click', onClick, true);
	};
}
