import { menuKeys } from '$lib/menuKeys';

/**
 * A menu that must escape a scrolling/overflowing bar (the player's top bar on a phone) is placed
 * fixed under its button, or above it when there's no room, always inside the window.
 */
export function fixedMenu(node: HTMLElement, gap = 4) {
	const EDGE = 8;
	const anchor = node.previousElementSibling as HTMLElement | null;
	const place = () => {
		if (!anchor) return;
		const a = anchor.getBoundingClientRect();
		node.style.position = 'fixed';
		node.style.right = 'auto';
		node.style.bottom = 'auto';
		node.style.left = '0';
		node.style.top = '0';
		node.style.transform = '';
		node.style.translate = '';
		// (Clear an earlier clamp first so a wider screen can widen the menu back again.)
		node.style.width = '';
		const width = Math.min(node.getBoundingClientRect().width || 240, window.innerWidth - EDGE * 2);
		const left = Math.max(EDGE, Math.min(a.right - width, window.innerWidth - EDGE - width));
		node.style.left = `${left}px`;
		const below = a.bottom + gap;
		const belowRoom = window.innerHeight - EDGE - below;
		const aboveRoom = a.top - gap - EDGE;
		node.style.width = `${width}px`;
		if (aboveRoom > belowRoom && node.scrollHeight > belowRoom) {
			node.style.top = 'auto';
			node.style.bottom = `${window.innerHeight - a.top + gap}px`;
			node.style.maxHeight = `${Math.max(100, aboveRoom)}px`;
		} else {
			node.style.top = `${Math.max(EDGE, below)}px`;
			node.style.maxHeight = `${Math.max(100, belowRoom)}px`;
		}
		node.style.overflowY = 'auto';
	};
	place();
	// Scrolling inside a long menu mustn't re-run layout on every frame; only the page behind it moves the anchor.
	const onScroll = (event: Event) => {
		if (event.target instanceof Node && node.contains(event.target)) return;
		place();
	};
	window.addEventListener('resize', place);
	window.addEventListener('scroll', onScroll, true);
	return {
		destroy() {
			window.removeEventListener('resize', place);
			window.removeEventListener('scroll', onScroll, true);
		}
	};
}

/**
 * Keeps a menu inside the window: `<div class="ctx-menu" use:fitOnScreen ...>`. A menu opens where
 * it was clicked, and on a phone a tap near the right edge put most of it off the screen, out of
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
