/**
 * An Xbox, PlayStation or other game controller on the computer: it drives Catalog the way the
 * Fire TV's remote does (src/lib/tv.ts and src/lib/tvNav.ts), with one thing highlighted at a
 * time.
 *
 *  - D-pad or left stick: move the highlight (in the player with nothing highlighted: left and
 *    right skip 10 s, up and down bring up the controls)
 *  - A / Cross: press what's highlighted (in the player: play or pause)
 *  - B / Circle: back (closes an open menu first)
 *  - X / Square: the highlighted card's options (its "⋯" menu)
 *  - Y / Triangle: full screen in the player
 *  - LB / RB (L1 / R1): back or ahead 10 s; LT / RT (L2 / R2): 30 s
 *  - Start / Options: play or pause
 *
 * The browser only tells a page about a controller once a button on it has been pressed. The
 * mouse or keyboard takes over again as soon as it's used (the highlight's outline goes).
 */
import { browser } from '$app/environment';
import { startRemoteKeys, tvPlayer } from './tv';

/** Standard button numbers (Chromium maps Xbox, PlayStation and most others to these). */
const BUTTON = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
/*
 * The stick counts as pushed past STICK and as let go only back under STICK_BACK, so a stick that
 * drifts near the edge doesn't press again and again. A friend's Erased went back 10 s four times
 * in a row with nobody touching anything, every jump marked as pressed (2026-12-06): a drifting
 * stick, or a device that isn't a controller at all, read as "left". In the player the stick
 * doesn't skip any more (the D-pad and shoulder buttons do), and only controllers the browser
 * knows the layout of ("standard" mapping: Xbox, PlayStation and most others) are read.
 */
const STICK = 0.75;
const STICK_BACK = 0.35;
const stickHeld = { up: false, down: false, left: false, right: false };
/** When the controller last pressed something (the player's stop log says "controller" for its jumps). */
let lastPress = 0;
export const padPressedAt = () => lastPress;
/** Holding a direction: the first repeat after this long, then one every REPEAT_EVERY. */
const REPEAT_AFTER = 400;
const REPEAT_EVERY = 130;

let active = false;
let started = false;
let timer: ReturnType<typeof setInterval> | undefined;
const held = new Map<string, number>(); // what's held → when it next repeats (0: no repeat)

/** True while the controller is what's being used (the player then acts as on a TV). */
export function padActive(): boolean {
	return active;
}

function key(name: string) {
	const target = (document.activeElement as HTMLElement | null) ?? document.body;
	target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
	target.dispatchEvent(new KeyboardEvent('keyup', { key: name, bubbles: true, cancelable: true }));
}

// (Not the player kept out of sight while another page is open: src/lib/keptPlayer.svelte.ts.)
const inPlayer = () => Boolean(document.querySelector('[data-tv-player]:not([inert] *)'));
const remote = () =>
	(window as unknown as { __catalogTv?: { back: () => string; menu: () => void } }).__catalogTv;

function press(name: string) {
	lastPress = performance.now();
	switch (name) {
		case 'up':
		case 'down':
		case 'left':
		case 'right':
			key(`Arrow${name[0].toUpperCase()}${name.slice(1)}`);
			break;
		case 'a': {
			// Enter is what the remote's OK sends: the player and the TV screens act on it, and a
			// highlighted link or button is pressed by it too.
			// (A made-up Enter doesn't press anything by itself, so the highlighted thing is clicked;
			// in the player the Enter first keeps its controls up.)
			const focused = document.activeElement as HTMLElement | null;
			const onSomething = focused && focused !== document.body && focused.tagName !== 'VIDEO' && !focused.classList.contains('click-layer');
			if (onSomething) {
				if (inPlayer()) key('Enter');
				focused.click();
			} else key('Enter');
			break;
		}
		case 'b': {
			const answer = remote()?.back() ?? 'default';
			if (answer !== 'default') break;
			if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
			else history.back();
			break;
		}
		case 'x':
			remote()?.menu();
			break;
		case 'y':
			if (inPlayer()) key('f');
			break;
		case 'lb':
			tvPlayer.seek?.(-10);
			break;
		case 'rb':
			tvPlayer.seek?.(10);
			break;
		case 'lt':
			tvPlayer.seek?.(-30);
			break;
		case 'rt':
			tvPlayer.seek?.(30);
			break;
		case 'start':
			tvPlayer.playPause?.();
			break;
	}
}

function use() {
	if (!active) {
		active = true;
		document.documentElement.classList.add('pad');
	}
}

function poll() {
	const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected && p.mapping === 'standard');
	if (!pad) return;
	const down = (i: number) => Boolean(pad.buttons[i]?.pressed);
	const [sx = 0, sy = 0] = pad.axes;
	// Pushed past STICK: pressed (and repeats while held there). Between STICK_BACK and STICK after
	// a push: still held, but no repeats; it presses again only after coming back under STICK_BACK.
	const latched = new Set<string>();
	const stick = (name: keyof typeof stickHeld, value: number) => {
		stickHeld[name] = stickHeld[name] ? value > STICK_BACK : value > STICK;
		if (stickHeld[name] && value <= STICK) latched.add(name);
		return stickHeld[name] && value > STICK;
	};
	const sticks = { up: stick('up', -sy), down: stick('down', sy), left: stick('left', -sx), right: stick('right', sx) };
	// (In the player the stick neither skips nor brings up the controls: only the D-pad does.)
	const useStick = !inPlayer();
	const now: Record<string, boolean> = {
		up: down(BUTTON.UP) || (useStick && sticks.up),
		down: down(BUTTON.DOWN) || (useStick && sticks.down),
		left: down(BUTTON.LEFT) || (useStick && sticks.left),
		right: down(BUTTON.RIGHT) || (useStick && sticks.right),
		a: down(BUTTON.A),
		b: down(BUTTON.B),
		x: down(BUTTON.X),
		y: down(BUTTON.Y),
		lb: down(BUTTON.LB),
		rb: down(BUTTON.RB),
		lt: down(BUTTON.LT),
		rt: down(BUTTON.RT),
		start: down(BUTTON.START)
	};
	const t = performance.now();
	for (const [name, isDown] of Object.entries(now)) {
		if (!isDown && latched.has(name) && useStick) continue;
		if (!isDown) {
			held.delete(name);
			continue;
		}
		const repeats = name === 'up' || name === 'down' || name === 'left' || name === 'right';
		const next = held.get(name);
		if (next === undefined) {
			use();
			press(name);
			held.set(name, repeats ? t + REPEAT_AFTER : 0);
		} else if (repeats && next && t >= next) {
			press(name);
			held.set(name, t + REPEAT_EVERY);
		}
	}
}

/** The mouse or keyboard is back: the controller's highlight outline goes. */
function handBack(event: Event) {
	if (!event.isTrusted || !active) return;
	active = false;
	document.documentElement.classList.remove('pad');
}

export function startGamepad(): void {
	if (!browser || started || !('getGamepads' in navigator)) return;
	started = true;
	const update = () => {
		clearInterval(timer);
		timer = undefined;
		held.clear();
		if (document.hidden || !document.hasFocus()) return;
		if ([...navigator.getGamepads()].some((pad) => pad?.connected && pad.mapping === 'standard')) {
			startRemoteKeys();
			timer = setInterval(poll, 16);
		}
	};
	for (const event of ['focus', 'blur', 'gamepadconnected', 'gamepaddisconnected']) window.addEventListener(event, update);
	document.addEventListener('visibilitychange', update);
	update();
	window.addEventListener('mousedown', handBack, true);
	window.addEventListener('keydown', handBack, true);
}
