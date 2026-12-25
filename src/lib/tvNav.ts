/**
 * The remote on Catalog's TV screens (src/routes/tv), the way Netflix and Hulu work on a TV:
 * one thing is highlighted at a time, and the arrows move the highlight.
 *
 *  - The menu down the left ([data-tv-nav]): up and down move through it, right goes back to
 *    the screen.
 *  - The screen is made of rows ([data-tv-row]): left and right move along a row, up and down go
 *    to the row above or below — back to where you were in it, if you've been there. Left from
 *    the start of a row opens the menu.
 *  - A grid ([data-tv-row][data-tv-grid]): the arrows move by position inside it (the keyboard,
 *    a page of posters); leaving its edge goes to the next thing over in that direction.
 *  - Things you can pick are [data-tv-item] links and buttons; OK presses them.
 *  - Rows inside a sliding track ([data-tv-track]) slide up so the highlighted row sits at the
 *    top of the track (the banner above stays put); anything else scrolls into view.
 *  - Back to a screen lands on what was highlighted there (TvSpot; routes/tv/+layout.svelte keeps
 *    one for each step back).
 *
 * The rest of the app keeps its own simpler remote handling (src/lib/tv.ts), which stands
 * aside while a TV screen ([data-tv-app]) is showing.
 */
import { goto } from '$app/navigation';

type Direction = 'up' | 'down' | 'left' | 'right';
const DIRECTIONS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/** Where you were in each row, so coming back to it lands there. */
const remembered = new WeakMap<Element, number>();
/** The last thing highlighted on the screen (not the menu), for coming back from the menu. */
let lastInMain: HTMLElement | null = null;
/**
 * Where that was on the screen. When it goes away under the highlight (a "More" button while
 * the next page loads, a list redrawn), the nearest thing to this spot is highlighted instead of
 * the first thing on the screen, which jumped a held arrow back to the top.
 */
let lastSpot: { x: number; y: number } | null = null;
/** The last thing highlighted on the screen itself, not in a box over it ([data-tv-sheet]). */
let lastOnScreen: HTMLElement | null = null;

/** A disabled button can't take the highlight: it looked highlighted while OK pressed the one before. */
const disabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled === true;

const items = (scope: Element) =>
	[...scope.querySelectorAll<HTMLElement>('[data-tv-item]')].filter((el) => {
		if (el.closest('[inert]') || disabled(el)) return false;
		// Inside a closed box (Live TV's "Browse all channels"): still measured, but it can't take the
		// highlight, so Down from "More replays" aimed at a hidden link and nothing moved.
		const shut = el.closest("details");
		if (shut && !shut.open && !el.closest('summary')) return false;
		const box = el.getBoundingClientRect();
		return box.width > 1 && box.height > 1;
	});

const rows = (app: Element) =>
	[...app.querySelectorAll<HTMLElement>('[data-tv-main] [data-tv-row]')].filter((row) => items(row).length > 0);

const center = (el: Element) => {
	const box = el.getBoundingClientRect();
	return { x: box.left + box.width / 2, y: box.top + box.height / 2, box };
};

/** Inside a grid (or between grids side by side): the nearest item that way, by position. */
function byPosition(from: HTMLElement, pool: HTMLElement[], direction: Direction, anyLine = false): HTMLElement | null {
	const a = center(from);
	let best: HTMLElement | null = null;
	let bestScore = Infinity;
	for (const el of pool) {
		if (el === from) continue;
		const b = center(el);
		const along =
			direction === 'right' ? b.x - a.x : direction === 'left' ? a.x - b.x : direction === 'down' ? b.y - a.y : a.y - b.y;
		if (along <= 4) continue;
		const sideways = direction === 'left' || direction === 'right';
		const across = sideways ? Math.abs(b.y - a.y) : Math.abs(b.x - a.x);
		// Things in line first: a key on the same row of the keyboard beats a closer one below.
		const inLine = sideways
			? b.box.bottom > a.box.top + 2 && b.box.top < a.box.bottom - 2
			: b.box.right > a.box.left + 2 && b.box.left < a.box.right - 2;
		// Left and right stay on their own line: from the start of a line, left used to slip to a
		// narrower chip on the line below instead of opening the menu.
		if (sideways && !inLine && !anyLine) continue;
		const score = along + across * (inLine ? 0.2 : 4) + (inLine ? 0 : 10000);
		if (score < bestScore) {
			bestScore = score;
			best = el;
		}
	}
	return best;
}

/** The row above or below this one: the nearest whose top is past it that way. */
function nextRow(app: Element, row: HTMLElement, direction: 'up' | 'down'): HTMLElement | null {
	const all = rows(app);
	const here = all.indexOf(row);
	const step = direction === 'down' ? 1 : -1;
	// Rows stacked in the page's order: the next one that isn't beside this one.
	const box = row.getBoundingClientRect();
	for (let i = here + step; i >= 0 && i < all.length; i += step) {
		const other = all[i].getBoundingClientRect();
		const beside = other.top < box.bottom - 2 && other.bottom > box.top + 2;
		if (!beside) return all[i];
	}
	return null;
}

/** Into a row: where you were in it before, else the item nearest across from `from`. */
function landIn(row: HTMLElement, from: HTMLElement | null): HTMLElement | null {
	const list = items(row);
	if (!list.length) return null;
	const before = remembered.get(row);
	if (before !== undefined && !row.hasAttribute('data-tv-grid')) return list[Math.min(before, list.length - 1)];
	if (!from) return list[0];
	const x = center(from).x;
	// In a grid, only its first line (going down) or last line (going up) is near.
	let best = list[0];
	let bestDistance = Infinity;
	for (const el of list) {
		const distance = Math.abs(center(el).x - x) + Math.abs(center(el).y - center(from).y) * 0.01;
		if (distance < bestDistance) {
			bestDistance = distance;
			best = el;
		}
	}
	return best;
}

function slideTo(el: HTMLElement) {
	const row = el.closest<HTMLElement>('[data-tv-row]');
	const track = el.closest<HTMLElement>('[data-tv-track]');
	if (row && track) {
		// The highlighted row goes to the top of the track; the banner above doesn't move.
		const firstRow = track.querySelector<HTMLElement>('[data-tv-row]');
		const offset = row.offsetTop - (firstRow?.offsetTop ?? 0);
		track.style.transform = `translateY(${-offset}px)`;
	}
	// Along a row: keep the highlighted card in view, with a little of the next one showing.
	const strip = el.closest<HTMLElement>('[data-tv-strip]');
	// A strip on a page that scrolls (Live TV's sports in Replays): the page brings it into view too.
	if (strip && !track) strip.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: glide() });
	if (strip) {
		const left = el.offsetLeft - strip.clientWidth * 0.06;
		const right = el.offsetLeft + el.offsetWidth - strip.clientWidth * 0.86;
		if (strip.scrollLeft > left) strip.scrollTo({ left: Math.max(0, left), behavior: glide() });
		else if (strip.scrollLeft < right) strip.scrollTo({ left: right, behavior: glide() });
	} else if (!track) {
		el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: glide() });
	}
}

/** Highlights something on a TV screen. It's also marked with a class, for drawing the highlight. */
export function tvFocus(el: HTMLElement | null) {
	if (!el || disabled(el)) return;
	document.querySelectorAll('.tv-focused').forEach((other) => other.classList.remove('tv-focused'));
	el.classList.add('tv-focused');
	el.focus({ preventScroll: true });
	const app = el.closest('[data-tv-app]');
	if (el.closest('[data-tv-nav]')) {
		app?.classList.add('nav-open');
	} else {
		app?.classList.remove('nav-open');
		lastInMain = el;
		if (!el.closest('[data-tv-sheet]')) lastOnScreen = el;
		const { x, y } = center(el);
		lastSpot = { x, y };
		const row = el.closest<HTMLElement>('[data-tv-row]');
		if (row) remembered.set(row, items(row).indexOf(el));
		slideTo(el);
	}
}

function openNav(app: Element) {
	const nav = app.querySelector('[data-tv-nav]');
	if (!nav) return;
	const here = nav.querySelector<HTMLElement>('[data-tv-item][aria-current="page"]') ?? items(nav)[0];
	tvFocus(here ?? null);
}

function move(app: HTMLElement, direction: Direction): boolean {
	const current = document.activeElement as HTMLElement | null;
	const inApp = current && app.contains(current) && current.hasAttribute('data-tv-item');
	if (!inApp) {
		tvFocus(backInMain(app));
		return true;
	}

	// The menu.
	const nav = current.closest('[data-tv-nav]');
	if (nav) {
		if (direction === 'right') {
			tvFocus(backInMain(app));
		} else if (direction === 'up' || direction === 'down') {
			const list = items(nav);
			const at = list.indexOf(current);
			const next = list[at + (direction === 'down' ? 1 : -1)];
			if (next) tvFocus(next);
		}
		return true;
	}

	const row = current.closest<HTMLElement>('[data-tv-row]');
	if (!row) return false;
	const list = items(row);
	const grid = row.hasAttribute('data-tv-grid');

	// Inside the row (or grid).
	let target: HTMLElement | null = null;
	if (grid) {
		target = byPosition(current, list, direction);
	} else if (direction === 'left' || direction === 'right') {
		target = list[list.indexOf(current) + (direction === 'right' ? 1 : -1)] ?? null;
	}
	if (target) {
		tvFocus(target);
		return true;
	}

	// Out of it.
	if (direction === 'up' || direction === 'down') {
		const other = nextRow(app, row, direction);
		if (other) tvFocus(landIn(other, current));
		return true;
	}
	// Sideways out of a row: whatever stands wholly beside it that way (the keyboard and its
	// results). Rows above and below don't count, or left never reached the menu.
	const rowBox = row.getBoundingClientRect();
	const beside = byPosition(
		current,
		rows(app)
			.filter((r) => {
				if (r === row || r.contains(row) || row.contains(r)) return false;
				const box = r.getBoundingClientRect();
				return direction === 'left' ? box.right <= rowBox.left + 2 : box.left >= rowBox.right - 2;
			})
			.flatMap(items),
		direction,
		true
	);
	if (beside) {
		const besideRow = beside.closest<HTMLElement>('[data-tv-row]');
		tvFocus(besideRow ? landIn(besideRow, current) : beside);
		return true;
	}
	if (direction === 'left') openNav(app);
	return true;
}

/** The screens the menu goes to. Back on them opens the menu rather than leaving. */
export const MENU_SCREENS = /^\/tv(\/(new|search|library|friends|live|youtube|twitch|settings|browse\/[^/]+))?\/?$/;

/**
 * The remote's Back, as on Netflix. On a screen from the menu it opens the menu; with the menu
 * open it goes Home; from Home with the menu open it leaves the app. Anywhere else (a title,
 * the player) it goes back a page as usual ("default").
 */
export function tvBack(): 'handled' | 'exit' | 'default' {
	// The TV app's update offer up: Back puts it off (its Later).
	const later = document.querySelector<HTMLButtonElement>('.tv-app-offer [data-tv-later]');
	if (later) {
		later.click();
		return 'handled';
	}
	// A poster's menu open: Back closes it.
	if (document.querySelector('[data-tv-sheet]')) {
		window.dispatchEvent(new Event('catalog:tv-menu-close'));
		return 'handled';
	}
	const app = document.querySelector<HTMLElement>('[data-tv-app]');
	if (!app || !MENU_SCREENS.test(location.pathname)) return 'default';
	if (!app.classList.contains('nav-open')) {
		openNav(app);
		return 'handled';
	}
	if (location.pathname.replace(/\/$/, '') !== '/tv') {
		goto('/tv');
		return 'handled';
	}
	return 'exit';
}

/**
 * Back to the screen: the last thing highlighted there, or, when that's gone (the page under it
 * changed), whatever is now nearest to where it was. Only a new screen starts from the top.
 */
function backInMain(app: Element): HTMLElement | null {
	if (lastInMain && lastInMain.isConnected && app.contains(lastInMain) && !lastInMain.closest('[inert]')) return lastInMain;
	const main = app.querySelector('[data-tv-main]');
	if (lastSpot && main) {
		const spot = lastSpot;
		let best: HTMLElement | null = null;
		let bestDistance = Infinity;
		for (const el of items(main)) {
			const c = center(el);
			const distance = Math.hypot(c.x - spot.x, (c.y - spot.y) * 1.5);
			if (distance < bestDistance) {
				bestDistance = distance;
				best = el;
			}
		}
		if (best) return best;
	}
	return firstItem(app);
}

/** Where a screen starts: what it marks [data-tv-autofocus], else the first thing on it. */
function firstItem(app: Element): HTMLElement | null {
	const main = app.querySelector('[data-tv-main]') ?? app;
	return main.querySelector<HTMLElement>('[data-tv-autofocus]') ?? items(main)[0] ??
		app.querySelector<HTMLElement>('[data-tv-nav] [data-tv-item][aria-current="page"]') ??
		app.querySelector<HTMLElement>('[data-tv-nav] [data-tv-item]');
}

/** Something on a screen, to find it again later: what it opens, its name, and its place (its row's heading and number). */
export type TvSpot = { opens: string; title: string; heading: string; row: number; at: number };

const rowsIn = (app: Element) => [...app.querySelectorAll<HTMLElement>('[data-tv-main] [data-tv-row]')];
const headingOf = (row: Element | null | undefined) => row?.querySelector('h2')?.textContent?.trim() ?? '';
const opens = (el: HTMLElement) => el.getAttribute('href') ?? el.dataset.game ?? el.dataset.view ?? el.textContent?.trim() ?? '';

/** Where the highlight is (the last thing highlighted, with the menu or a box open), or null. */
export function tvSpot(el: HTMLElement | null = lastOnScreen): TvSpot | null {
	const app = el?.closest('[data-tv-app]');
	const row = el?.closest<HTMLElement>('[data-tv-row]');
	if (!el?.isConnected || !app || !row) return null;
	return {
		opens: opens(el),
		title: el.dataset.tvTitle ?? '',
		heading: headingOf(row),
		row: rowsIn(app).indexOf(row),
		at: items(row).indexOf(el)
	};
}

/** The same thing in the same row; when that row no longer has it, what's in its place there. Null while the row isn't there. */
function atSpot(app: Element, spot: TvSpot): HTMLElement | null {
	const all = rowsIn(app);
	const alike = all.filter((row) => headingOf(row) === spot.heading);
	const list = alike.flatMap((row) => items(row));
	const same = list.find((el) => opens(el) === spot.opens) ?? (spot.title ? list.find((el) => el.dataset.tvTitle === spot.title) : null);
	if (same) return same;
	const row = spot.heading ? alike[0] : alike.find((one) => one === all[spot.row]);
	const there = row ? items(row) : [];
	return there[Math.min(Math.max(0, spot.at), there.length - 1)] ?? null;
}

/**
 * An arrow held down repeats many times a second; each smooth scroll would cancel the one before,
 * so the row stood still until the arrow was let go. While it repeats, rows move straight there.
 */
let holding = false;
const glide = (): ScrollBehavior => (holding ? 'auto' : 'smooth');

function onKey(event: KeyboardEvent) {
	// A card over the screen handles the remote itself (What's new, the TV app's update offer and steps).
	if (document.querySelector('.whats-new, .tv-app-offer, .tv-steps')) return;
	holding = event.repeat;
	// (Whoever has the remote in hand already isn't moved to where they were.)
	starting++;
	sought = null;
	const app = document.querySelector<HTMLElement>('[data-tv-app]');
	if (!app || event.altKey || event.ctrlKey || event.metaKey) return;
	const direction = DIRECTIONS[event.key];
	if (direction) {
		const current = document.activeElement;
		if ((direction === 'left' || direction === 'right') && current?.hasAttribute('data-tv-carousel')) {
			current.dispatchEvent(new CustomEvent('catalog:tv-slide', { detail: direction === 'right' ? 1 : -1 }));
			event.preventDefault();
			return;
		}
		if (move(app, direction)) event.preventDefault();
		return;
	}
	// Trying the TV screens on a computer: the context-menu key (or M) is the remote's menu button.
	if (event.key === 'ContextMenu' || event.key === 'm') {
		event.preventDefault();
		window.dispatchEvent(new Event('catalog:tv-menu'));
		return;
	}
	// Trying the TV screens on a computer: Esc (or Backspace) is the remote's Back.
	if (event.key === 'Escape' || event.key === 'Backspace' || event.keyCode === 10009) {
		event.preventDefault();
		if (tvBack() === 'default') history.back();
		return;
	}
	if (event.key === 'Enter') {
		const current = document.activeElement as HTMLElement | null;
		if (current?.hasAttribute('data-tv-item') && current.tagName !== 'A' && current.tagName !== 'BUTTON') {
			event.preventDefault();
			current.click();
		}
	}
}

let started = false;
/** Goes up with each screen started and each key pressed: a search for an earlier spot ends there. */
let starting = 0;
/** The spot being looked for. */
let sought: TvSpot | null = null;

/**
 * Turns the TV remote handling on (once), and highlights where a screen starts: on `spot` when it's one that
 * was here before. A row that takes a moment to come (what's popular, search results) is waited for up to
 * five seconds, with the screen's first thing highlighted meanwhile.
 */
export function startTvNav(app: HTMLElement | null, spot: TvSpot | null = sought) {
	if (!started) {
		started = true;
		window.addEventListener('keydown', onKey, true);
	}
	if (!app) return;
	sought = spot;
	const mine = ++starting;
	const began = performance.now();
	const look = () => {
		if (mine !== starting) return;
		const there = spot && atSpot(app, spot);
		if (there) {
			// (Straight there, however far down.)
			holding = true;
			tvFocus(there);
			holding = false;
			sought = null;
			return;
		}
		const waited = performance.now() - began;
		if (!spot || (waited > 300 && !app.contains(document.activeElement))) tvFocus(firstItem(app));
		if (spot && waited < 5000) setTimeout(look, 100);
		else sought = null;
	};
	requestAnimationFrame(look);
}
