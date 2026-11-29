/**
 * The facts a "Stuck loading" report carries about how a TV plays (WatchPlayer `reportStuck`):
 * owner, 2026-11-23, a family Fire TV "plays 1 second and stops and infinitely buffers", and
 * nothing had ever been reported. Empty-ish away from a TV.
 */
import { frameRateLog, tvBridge } from './tvFrameRate';

export function tvPlaybackFacts(): Record<string, unknown> {
	if (typeof window === 'undefined') return {};
	const tv = tvBridge() as (ReturnType<typeof tvBridge> & { appVersion?: () => number }) | undefined;
	let frameRateMatching: boolean | null = null;
	let tvApp: number | null = null;
	try {
		frameRateMatching = tv?.frameRateMatching ? tv.frameRateMatching() : null;
		tvApp = tv?.appVersion ? tv.appVersion() : null;
	} catch {}
	// Which TV and how much memory it has and the page uses: a Fire TV short of memory stalls and
	// then closes the app (JoJo on Aniwave, 2026-11-29), and the reports couldn't say which model it was.
	const heap = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
	return {
		frameRateMatching,
		frameRate: frameRateLog(),
		tvApp,
		browser: /Chrome\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? navigator.userAgent.slice(0, 80),
		model: /Android [\d.]+; ([^;)]+)/.exec(navigator.userAgent)?.[1]?.trim() ?? null,
		deviceMemoryGB: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
		pageMemoryMB: heap ? Math.round(heap.usedJSHeapSize / 1048576) : null
	};
}

/**
 * The Fire TV app reopened the page after Android stopped it (MainActivity.rendererGone, TV app
 * 1.13): told to the owner once, with why ("memory": Android needed the memory back, "crash"), then
 * taken out of the address.
 */
export function noteTvReopened(send: (title: string, details: Record<string, unknown>) => void): void {
	if (typeof window === 'undefined') return;
	const url = new URL(location.href);
	const why = url.searchParams.get('tvReopened');
	if (!why) return;
	url.searchParams.delete('tvReopened');
	history.replaceState(history.state, '', url.pathname + url.search + url.hash);
	send('The TV app reopened its page', {
		error: why === 'crash' ? 'The TV app’s page crashed and was reopened' : 'Android stopped the TV app’s page (short of memory) and it was reopened',
		why,
		page: url.pathname,
		...tvPlaybackFacts()
	});
}
