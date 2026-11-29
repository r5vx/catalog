/**
 * Svelte action that calls `onMore` when a sentinel element approaches the viewport.
 * Replaces manual "Show more" buttons with automatic scroll-to-load.
 *
 * `null` pauses it (a page is loading) without taking the sentinel away: when it's a "More"
 * button with the TV's highlight on it, taking it away lost the highlight. When it comes back
 * from null, it looks again at once, so a sentinel still in view asks for the next page.
 */
export function onReachBottom(node: HTMLElement, onMore: (() => void) | null) {
	let callback = onMore;
	if (typeof IntersectionObserver === 'undefined') return {};
	const observer = new IntersectionObserver(
		(entries) => {
			if (callback && entries.some((e) => e.isIntersecting)) callback();
		},
		{ rootMargin: '1600px 0px' }
	);
	observer.observe(node);
	return {
		update(next: (() => void) | null) {
			const resumed = !callback && next;
			callback = next;
			if (resumed) {
				observer.unobserve(node);
				observer.observe(node);
			}
		},
		destroy() {
			observer.disconnect();
		}
	};
}
