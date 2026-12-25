/**
 * The keyboard in every dropdown and right-click menu, the way Windows' own work: arrows move
 * along the list, Home and End go to its ends, a letter jumps to the next line starting with it,
 * Escape closes it and puts the highlight back on the button that opened it.
 *
 *   <div class="wrap" use:dropdownKeys={{ open, set: (on) => (open = on) }}>   a button and its list
 *
 * Right-click menus get the same from fitOnScreen.ts, which every one of them already uses.
 */

const LINES = 'button:not(:disabled), a[href], input:not(:disabled), summary, [tabindex="0"]';

/** What the arrows stop at, in the page's order. */
const lines = (list: Element) =>
	[...list.querySelectorAll<HTMLElement>(LINES)].filter((el) => el.getClientRects().length > 0);

const typing = (el: Element | null) =>
	el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button'].includes(el.type));

/** On a TV (or with a controller) the arrows also leave a closed dropdown for whatever is beside it. */
const remote = () => /(^|\s)(tv|pad)(\s|$)/.test(document.documentElement.className);

let typed = '';
let typedAt = 0;

/** Moves the highlight in an open list. True when the key was one of its own. */
export function moveInList(event: KeyboardEvent, list: Element): boolean {
	if (event.altKey || event.ctrlKey || event.metaKey) return false;
	const on = document.activeElement;
	if (on instanceof HTMLInputElement && (on.type === 'number' || on.type === 'range')) return false;
	const all = lines(list);
	if (!all.length) return false;
	const at = all.indexOf(document.activeElement as HTMLElement);
	let to = -1;
	if (event.key === 'ArrowDown') to = at < 0 ? 0 : Math.min(all.length - 1, at + 1);
	else if (event.key === 'ArrowUp') to = at < 0 ? all.length - 1 : Math.max(0, at - 1);
	else if (typing(document.activeElement)) return false;
	else if (event.key === 'Home') to = 0;
	else if (event.key === 'End') to = all.length - 1;
	else if (event.key.length === 1 && event.key !== ' ') {
		const now = Date.now();
		typed = now - typedAt > 700 ? event.key : typed + event.key;
		typedAt = now;
		// The same letter again goes to the next one; more letters narrow it down.
		const word = [...typed].every((c) => c === typed[0]) ? typed[0] : typed;
		const from = word.length > 1 ? Math.max(0, at) : at + 1;
		const order = [...all.slice(from), ...all.slice(0, from)];
		const found = order.find((el) => (el.closest('label') ?? el).textContent?.trim().toLowerCase().startsWith(word.toLowerCase()));
		if (!found) return false;
		to = all.indexOf(found);
	} else return false;
	all[to].focus();
	all[to].scrollIntoView({ block: 'nearest' });
	return true;
}

/** The picked line of a list, or its first. */
function start(list: Element) {
	const all = lines(list);
	const picked = all.find((el) => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true');
	(picked ?? all[0])?.focus();
}

type Dropdown = { open: boolean; set: (open: boolean) => void };

/** On the box around a dropdown's button and its list: the button is the first one in it, the list whatever follows. */
export function dropdownKeys(node: HTMLElement, state: Dropdown) {
	let now = state;
	/** The highlight went into the list while it was open. */
	let inside = false;
	const button = () => node.querySelector<HTMLElement>('button[aria-expanded]');
	const list = () => button()?.nextElementSibling ?? null;

	function onkeydown(event: KeyboardEvent) {
		const onButton = event.target === button();
		if (!now.open) {
			if (!onButton || remote() || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
			event.preventDefault();
			event.stopPropagation();
			now.set(true);
			// (After the list is on the page.)
			requestAnimationFrame(() => list() && start(list()!));
			return;
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			now.set(false);
			button()?.focus();
			return;
		}
		const open = list();
		if (!open) return;
		if (onButton && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
			event.preventDefault();
			event.stopPropagation();
			start(open);
		} else if (!onButton && moveInList(event, open)) {
			event.preventDefault();
			event.stopPropagation();
		}
	}
	/** Tab out of it closes it. */
	function onfocusout(event: FocusEvent) {
		if (now.open && event.relatedTarget instanceof Node && !node.contains(event.relatedTarget)) now.set(false);
	}
	const onfocusin = (event: FocusEvent) => {
		if (now.open && event.target !== button()) inside = true;
	};
	node.addEventListener('keydown', onkeydown);
	node.addEventListener('focusin', onfocusin);
	node.addEventListener('focusout', onfocusout);
	return {
		update(next: Dropdown) {
			const closed = now.open && !next.open;
			now = next;
			if (!closed) return;
			// A pick closed it: the highlight goes back to the button instead of the top of the page.
			const went = inside;
			inside = false;
			queueMicrotask(() => {
				if (went && (!document.activeElement || document.activeElement === document.body)) button()?.focus();
			});
		},
		destroy() {
			node.removeEventListener('keydown', onkeydown);
			node.removeEventListener('focusin', onfocusin);
			node.removeEventListener('focusout', onfocusout);
		}
	};
}

/** On a right-click menu while it's up (fitOnScreen.ts). Returns what takes it off again. */
export function menuKeys(node: HTMLElement): () => void {
	const before = document.activeElement;
	let entered = false;
	const onkeydown = (event: KeyboardEvent) => {
		if (event.defaultPrevented) return;
		// Like a click beside it.
		const beside = node.previousElementSibling;
		if (event.key === 'Escape' && beside instanceof HTMLElement && beside.classList.contains('ctx-backdrop')) {
			event.preventDefault();
			event.stopPropagation();
			return beside.click();
		}
		const outside = !node.contains(document.activeElement);
		// Only the arrows go into it from outside: letters still belong to the page.
		if (outside && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		if (outside ? (start(node), true) : moveInList(event, node)) {
			entered = true;
			event.preventDefault();
			event.stopPropagation();
		}
	};
	// Opened from the keyboard (the menu key, or Enter on a ⋯ button): straight onto its first line.
	if (before instanceof HTMLElement && before !== document.body && before.matches(':focus-visible') && !typing(before)) {
		requestAnimationFrame(() => {
			if (node.isConnected && document.activeElement === before) {
				entered = true;
				start(node);
			}
		});
	}
	window.addEventListener('keydown', onkeydown, true);
	return () => {
		window.removeEventListener('keydown', onkeydown, true);
		queueMicrotask(() => {
			const lost = document.activeElement === document.body || !document.activeElement;
			if (entered && lost && before instanceof HTMLElement && before.isConnected) before.focus();
		});
	};
}
