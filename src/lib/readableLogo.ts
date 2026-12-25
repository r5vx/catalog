/**
 * Title logos (TMDB's pictures of a title's name) come in any color, and a black one can't be read
 * on a dark page (The Girl Who Cried Pearls), nor a white one on a light page. This looks at the
 * logo's own pixels and marks the picture; src/app.css (data-logo-fix) does the rest:
 *   - `white` / `black`: a logo of one plain color the page swallows is shown in white or black.
 *   - `light-edge` / `dark-edge`: one with colors of its own keeps them, with a thin edge around it.
 * Anything else is left exactly as it came.
 *
 * The picture carries `data-logo-wait` from the start, which keeps it unseen (app.css) until its colors
 * are known, so a black logo never shows before its white one. `readLogosAhead` does that for logos
 * about to be shown (Home's slides).
 *
 *   {#if logo && !brokenLogos.has(logo)}
 *     <img src={logo} data-logo-wait use:readableLogo={{ src: logo }} />
 *   {:else}…the title in words…{/if}
 *   `over: 'dark'` where the words always sit on a dark picture, whatever the theme (Home, Wrapped).
 */
import { SvelteSet } from 'svelte/reactivity';

/** Logos that couldn't be fetched: the title is written out instead. Forgotten on the next page, which tries again. */
export const brokenLogos = new SvelteSet<string>();

type Look = { dark: number; light: number; plain: boolean; solid: boolean };
type Options = { src: string | null | undefined; over?: 'page' | 'dark' };

/** Read once per logo while Catalog is open. */
const looks = new Map<string, Promise<Look | null>>();

/** 0 (black) to 1 (white), as bright as it looks. */
const brightness = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** How much of the logo is dark or light, and whether it's all one plain color. Null when it can't be read. */
async function readLook(src: string): Promise<Look | null> {
	// A small copy is enough (2–5 KB), and asked for by itself so its pixels may be read.
	const small = src.replace(/(\/\/image\.tmdb\.org\/t\/p\/)[^/]+\//, '$1w154/');
	const image = new Image();
	image.crossOrigin = 'anonymous';
	image.src = small;
	await image.decode();
	const width = 120;
	const height = Math.max(1, Math.round((width * image.naturalHeight) / (image.naturalWidth || width)));
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const drawing = canvas.getContext('2d', { willReadFrequently: true });
	if (!drawing) return null;
	drawing.drawImage(image, 0, 0, width, height);
	const { data } = drawing.getImageData(0, 0, width, height);
	let seen = 0;
	let dark = 0;
	let light = 0;
	let colored = 0;
	for (let i = 0; i < data.length; i += 4) {
		const weight = data[i + 3] / 255;
		if (weight < 0.3) continue;
		const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
		const bright = brightness(r, g, b);
		seen += weight;
		// (Bright red is dark by its brightness alone, yet easy to read: Domestic Girlfriend.)
		if (bright < 0.3 && Math.max(r, g, b) < 170) dark += weight;
		else if (bright > 0.75) light += weight;
		if (Math.max(r, g, b) - Math.min(r, g, b) > 60) colored += weight;
	}
	if (!seen) return null;
	return { dark: dark / seen, light: light / seen, plain: colored / seen < 0.02, solid: seen / (width * height) > 0.9 };
}

/** Reads logos about to be shown, so each comes up at once, in the right color. */
export function readLogosAhead(logos: (string | null | undefined)[]): void {
	for (const src of logos) if (src) void lookOf(src);
}

/** The longest a logo is kept unseen while its colors are read (a slow line). */
const LONGEST_WAIT = 1500;

function lookOf(src: string): Promise<Look | null> {
	let look = looks.get(src);
	if (!look) {
		look = readLook(src).catch(() => null);
		looks.set(src, look);
		// (Couldn't be fetched just now: asked again next time.)
		void look.then((found) => found ?? looks.delete(src));
	}
	return look;
}

/** Whether the page's own color (--paper) is a light one, in any theme, Custom included. */
function pageIsLight(): boolean {
	const drawing = document.createElement('canvas').getContext('2d');
	if (!drawing) return false;
	drawing.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim() || '#111614';
	drawing.fillRect(0, 0, 1, 1);
	const [r, g, b] = drawing.getImageData(0, 0, 1, 1).data;
	return brightness(r, g, b) > 0.5;
}

function fixFor(look: Look | null, lightPage: boolean): string {
	// (A logo that fills its whole picture has a background of its own.)
	if (!look || look.solid) return '';
	if (!lightPage) {
		if (look.dark < 0.7) return '';
		return look.plain && look.dark > 0.9 ? 'white' : 'light-edge';
	}
	// (A light part is enough here: She-Hulk's green name kept its white line, which vanished. The
	// other way round, a dark part is mostly an outline drawn around light letters, and fine.)
	if (look.light < 0.2) return '';
	return look.plain && look.light > 0.9 ? 'black' : 'dark-edge';
}

export function readableLogo(node: HTMLImageElement, options: Options) {
	let now = options;
	let gone = false;
	const show = () => node.removeAttribute('data-logo-wait');
	let longest = setTimeout(show, LONGEST_WAIT);
	async function apply() {
		const { src, over } = now;
		const look = src ? await lookOf(src) : null;
		if (gone || now.src !== src) return;
		const fix = fixFor(look, over !== 'dark' && pageIsLight());
		if (fix) node.dataset.logoFix = fix;
		else delete node.dataset.logoFix;
		clearTimeout(longest);
		show();
	}
	void apply();
	const broken = () => { if (now.src) brokenLogos.add(now.src); };
	node.addEventListener('error', broken);
	// (It may have failed before this ran.)
	if (node.complete && !node.naturalWidth) node.decode().catch(() => { if (!gone && now === options) broken(); });
	// The theme can change with the page open.
	const themes = new MutationObserver(() => void apply());
	themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
	return {
		update(next: Options) {
			if (next.src === now.src && next.over === now.over) return;
			if (next.src !== now.src) {
				delete node.dataset.logoFix;
				node.setAttribute('data-logo-wait', '');
				clearTimeout(longest);
				longest = setTimeout(show, LONGEST_WAIT);
			}
			now = next;
			void apply();
		},
		destroy() {
			gone = true;
			clearTimeout(longest);
			node.removeEventListener('error', broken);
			themes.disconnect();
		}
	};
}
