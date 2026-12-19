/**
 * Svelte action: run something once, when the element is nearly on screen.
 *
 * The bottom of a title page asks the slowest questions in the app — other people's comments
 * (2.2 s), where to watch (1.3 s), more like this — and used to ask all of them the moment the
 * page opened, while you were still reading the top of it. The page looked half-finished for
 * seconds because it was busy fetching things you couldn't see (2026-12-19).
 *
 * Asking as the section comes up to the screen means scrolling to it normally finds it already
 * there, and never scrolling to it costs nothing at all.
 *
 * It runs at once where there's no IntersectionObserver, so nothing can end up never loading.
 */

/**
 * How long to let the page settle before deciding what's near.
 *
 * A title page is almost empty when it opens — the episodes, the cast and the pictures are still
 * coming — so everything on it is within a screen of the top, and asking straight away marked the
 * whole page as near and loaded the lot (measured: 2,213 px tall at 300 ms, 5,378 px at 700 ms).
 * By the time this is up the page is its real height and the question has a real answer.
 */
const SETTLE_MS = 700;

export function whenNear(node: HTMLElement, run: () => void) {
	if (typeof IntersectionObserver === 'undefined') {
		run();
		return {};
	}

	let done = false;
	// Far enough ahead that scrolling towards a section usually finds it already loaded.
	const observer = new IntersectionObserver(
		(entries) => {
			if (done || !entries.some((e) => e.isIntersecting)) return;
			finish();
		},
		{ rootMargin: '600px 0px' }
	);

	function finish() {
		if (done) return;
		done = true;
		clearTimeout(timer);
		observer.disconnect();
		run();
	}

	// Watching for an early scroll to start sooner doesn't work: a title page puts itself back
	// where you were reading it, and that scroll arrives at ~150 ms, while the page is still
	// short — which marked everything below as near and loaded all of it (2026-12-19).
	const timer = setTimeout(() => {
		if (!done) observer.observe(node);
	}, SETTLE_MS);

	return {
		destroy() {
			done = true;
			clearTimeout(timer);
			observer.disconnect();
		}
	};
}
