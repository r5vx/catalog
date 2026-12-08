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
	let intersecting = false;
	let raf = 0;

	const observer = new IntersectionObserver(
		(entries) => {
			intersecting = entries.some((e) => e.isIntersecting);
			if (callback && intersecting) callback();
		},
		{ rootMargin: '1600px 0px' }
	);
	observer.observe(node);

	// If adding a page of items doesn't push the sentinel past the 1600px rootMargin,
	// IntersectionObserver won't fire again because isIntersecting never flipped to false.
	// Re-arm once the parent grows so another page loads automatically instead of sticking on "Loading more…".
	const resizer = typeof ResizeObserver !== 'undefined' && node.parentElement
		? new ResizeObserver(() => {
				if (!intersecting || !callback || raf) return;
				raf = requestAnimationFrame(() => {
					raf = 0;
					if (!intersecting || !callback) return;
					observer.unobserve(node);
					observer.observe(node);
				});
			})
		: null;
	if (resizer && node.parentElement) resizer.observe(node.parentElement);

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
			if (raf) cancelAnimationFrame(raf);
			resizer?.disconnect();
			observer.disconnect();
		}
	};
}
