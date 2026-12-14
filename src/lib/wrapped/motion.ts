/**
 * How things move on Wrapped's slides (routes/wrapped). Only Less movement (Settings →
 * Personalization) stops it, as with the themes' backgrounds: the page's own animations go still with
 * Windows' "Animation effects" off, so these are run from here instead of from the styles.
 */
import { backgroundsStill } from '$lib/themeScenes';

const SETTLE = 'cubic-bezier(0.22, 1, 0.36, 1)';

type Frames = Keyframe[];
const play = (frames: Frames, options: KeyframeAnimationOptions) => (el: HTMLElement) => {
	if (backgroundsStill()) return;
	const move = el.animate(frames, { fill: 'backwards', ...options });
	return () => move.cancel();
};

/** Comes up into place, `delay` ms after its slide opens. */
export const rise = (delay = 0, from = '3vh') =>
	play([{ opacity: 0, transform: `translateY(${from})` }, { opacity: 1, transform: 'none' }], { duration: 750, delay, easing: SETTLE });

/** Fades in. */
export const appear = (delay = 0, duration = 900) => play([{ opacity: 0 }, { opacity: 1 }], { duration, delay, easing: 'ease-out' });

/** A bar grows to its length (`x`) or height (`y`) from its start. */
export const grow = (axis: 'x' | 'y', delay = 0) =>
	play([{ transform: axis === 'x' ? 'scaleX(0)' : 'scaleY(0)' }, { transform: 'none' }], { duration: 1000, delay, easing: SETTLE });

/** A wide picture moves in very slowly for as long as its slide is up. */
export const drift = play([{ transform: 'scale(1)' }, { transform: 'scale(1.07)' }], { duration: 14_000, fill: 'both', easing: 'linear' });

/** A strip of posters slides along (`x`) or a column up (`y`) without end: what's in it is there twice. */
export const loop = (axis: 'x' | 'y', seconds: number, backwards = false) =>
	play([{ transform: 'none' }, { transform: axis === 'x' ? 'translateX(-50%)' : 'translateY(-50%)' }], {
		duration: seconds * 1000,
		iterations: Infinity,
		direction: backwards ? 'reverse' : 'normal',
		easing: 'linear'
	});

/**
 * The year on the first slide: as large as the screen takes, whatever its letters turn out to be (the
 * heavy ones come from the internet). It starts far larger than that, inside the stroke of its 0, so
 * all the posters show, and shrinks into place.
 */
export const yearOpens = (el: HTMLElement) => {
	let gone = false;
	const fit = () => {
		el.style.fontSize = '100px';
		const lines = [...el.children].map((line) => line.getBoundingClientRect().width);
		const upright = getComputedStyle(el).flexDirection === 'column';
		const wide = upright ? Math.max(...lines) : lines.reduce((all, n) => all + n, 0);
		el.style.fontSize = `${Math.min((window.innerWidth * 94) / wide, window.innerHeight * (upright ? 0.44 : 0.84))}px`;
	};
	const open = () => {
		if (gone) return;
		fit();
		el.style.opacity = '';
		const zero = el.querySelectorAll('b')[1]?.getBoundingClientRect();
		if (backgroundsStill() || !zero) return;
		el.style.transformOrigin = `${zero.left + zero.width * 0.17}px ${zero.top + zero.height * 0.5}px`;
		el.animate([{ transform: 'scale(16)', opacity: 0 }, { transform: 'scale(16)', opacity: 1, offset: 0.1 }, { transform: 'none', opacity: 1 }], { duration: 2300, easing: 'cubic-bezier(0.7, 0, 0.15, 1)' });
	};
	el.style.opacity = '0';
	void Promise.race([document.fonts.load('800 100px "Bricolage Grotesque"', '2026'), new Promise((r) => setTimeout(r, 1500))]).catch(() => {}).then(open);
	window.addEventListener('resize', fit);
	return () => {
		gone = true;
		window.removeEventListener('resize', fit);
	};
};

/** A number counts up from nothing. */
export const countUp = (to: number, delay = 0) => (el: HTMLElement) => {
	const write = (n: number) => (el.textContent = Math.round(n).toLocaleString('en-US'));
	if (backgroundsStill()) return void write(to);
	const began = performance.now() + delay;
	let frame = 0;
	const step = (now: number) => {
		const t = Math.min(1, Math.max(0, (now - began) / 1300));
		write(to * (1 - (1 - t) ** 4));
		if (t < 1) frame = requestAnimationFrame(step);
	};
	write(0);
	frame = requestAnimationFrame(step);
	return () => cancelAnimationFrame(frame);
};
