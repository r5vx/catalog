/**
 * The volume as a percentage while it's being changed, in a small bubble over the control, as the
 * movie player shows it (owner, 2026-12-11, profile theme song players). One bubble for the page,
 * fixed on top of everything, so a player's own clipped box never cuts it off.
 *
 * `volumeTip` goes on a range input (use:volumeTip): the bubble follows the thumb while it's
 * dragged or moved with the keys. `flashVolumeTip` is for the other controls (the Retro Deck's
 * knob): the bubble shows over the given element for a moment.
 */
let bubble: HTMLDivElement | null = null;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let held = false;

function bubbleEl(): HTMLDivElement {
	if (bubble?.isConnected) return bubble;
	bubble = document.createElement('div');
	bubble.setAttribute('aria-hidden', 'true');
	bubble.style.cssText =
		'position:fixed;z-index:2147483000;transform:translate(-50%,-100%);padding:3px 7px;border-radius:5px;' +
		'background:rgba(18,18,18,0.92);color:#fff;font:600 0.75rem/1.2 system-ui,sans-serif;font-variant-numeric:tabular-nums;' +
		'white-space:nowrap;pointer-events:none;opacity:0;transition:opacity 0.15s ease;';
	document.body.appendChild(bubble);
	return bubble;
}

function show(x: number, y: number, value: number): void {
	const el = bubbleEl();
	el.textContent = `${Math.round(value)}%`;
	el.style.left = `${Math.round(x)}px`;
	el.style.top = `${Math.round(y - 6)}px`;
	el.style.opacity = '1';
	clearTimeout(hideTimer);
	hideTimer = setTimeout(() => {
		if (!held && bubble) bubble.style.opacity = '0';
	}, 700);
}

/** Over the middle top of `anchor`, for a moment. */
export function flashVolumeTip(anchor: Element | null | undefined, value: number): void {
	if (!anchor) return;
	const box = anchor.getBoundingClientRect();
	show(box.left + box.width / 2, box.top, value);
}

/** On a range input: the bubble over the thumb while it moves. */
export function volumeTip(node: HTMLInputElement) {
	const place = () => {
		const box = node.getBoundingClientRect();
		const min = Number(node.min || 0);
		const max = Number(node.max || 100);
		const value = Number(node.value);
		const share = max > min ? (value - min) / (max - min) : 0;
		// A slider stood on its end (the Retro Deck's) moves up and down.
		if (box.height > box.width * 1.5) show(box.left + box.width / 2, box.bottom - share * box.height, value);
		else show(box.left + 8 + share * Math.max(0, box.width - 16), box.top, value);
	};
	const down = () => {
		held = true;
		place();
	};
	const up = () => {
		if (!held) return;
		held = false;
		clearTimeout(hideTimer);
		hideTimer = setTimeout(() => bubble && (bubble.style.opacity = '0'), 700);
	};
	node.addEventListener('input', place);
	node.addEventListener('pointerdown', down);
	window.addEventListener('pointerup', up);
	window.addEventListener('pointercancel', up);
	return {
		destroy() {
			node.removeEventListener('input', place);
			node.removeEventListener('pointerdown', down);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
		}
	};
}
