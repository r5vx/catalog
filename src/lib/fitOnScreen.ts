import { menuKeys } from '$lib/menuKeys';

/**
 * Keeps a menu inside the window: `<div class="ctx-menu" use:fitOnScreen ...>`. A menu opens where
 * it was clicked, and on a phone a ⋯ near the right edge put most of it off the screen, out of
 * reach (owner, 2026-11-15). It's moved back in after it's drawn (and again when it's moved to
 * another spot while open); one taller than the window scrolls. `share`: how much of the window's
 * height it may take (the player's Sources, over the video).
 */
export function fitOnScreen(node: HTMLElement, share = 1) {
	const EDGE = 8;
	// Every right-click menu comes through here, so their arrow keys do too.
	const keysOff = node.classList.contains('ctx-menu') ? menuKeys(node) : null;
	const place = () => {
		node.style.translate = '';
		node.style.maxHeight = `${Math.min(window.innerHeight - EDGE * 2, Math.max(260, Math.round(window.innerHeight * share)))}px`;
		node.style.overflowY = 'auto';
		const box = node.getBoundingClientRect();
		let dx = 0;
		let dy = 0;
		if (box.right > window.innerWidth - EDGE) dx = window.innerWidth - EDGE - box.right;
		if (box.left + dx < EDGE) dx = EDGE - box.left;
		if (box.bottom > window.innerHeight - EDGE) dy = window.innerHeight - EDGE - box.bottom;
		if (box.top + dy < EDGE) dy = EDGE - box.top;
		if (dx || dy) node.style.translate = `${dx}px ${dy}px`;
	};
	place();
	// (Moved to another spot while open: its left/top change. Its own changes above leave them be.)
	let last = `${node.style.left}|${node.style.top}`;
	const moved = new MutationObserver(() => {
		const now = `${node.style.left}|${node.style.top}`;
		if (now !== last) {
			last = now;
			place();
		}
	});
	moved.observe(node, { attributes: true, attributeFilter: ['style'] });
	const resized = new ResizeObserver(place);
	resized.observe(node);
	window.addEventListener('resize', place);
	return {
		destroy() {
			keysOff?.();
			moved.disconnect();
			resized.disconnect();
			window.removeEventListener('resize', place);
		}
	};
}
