/**
 * The icon maker (Settings → Personalization → App icon → Make your own; owner, 2026-12-11: "pick
 * colors … the outer ring of color, change the colors of both, and add a bunch of cool things you
 * can do to the icon … cat ears … as something you can put on your catalog icon. Go crazy").
 *
 * A design is a few plain choices; `iconSvg` draws it as one SVG on a 512 grid. The page shows that
 * SVG as the preview and draws the same SVG onto a canvas for the saved PNG, so what you see is
 * what the taskbar gets. Only system fonts in the letter (an SVG drawn as a picture can't load web
 * fonts). Every choice is checked again by `iconDesignFrom`, which the server uses on save.
 */
import { catEars } from './logo';

/** Catalog's pink (also PINK in logo.ts, which imports this file). */
const PINK = '#e994c2';

export const ICON_SHAPES = [
	{ id: 'circle', label: 'Circle' },
	{ id: 'rounded', label: 'Rounded' },
	{ id: 'squircle', label: 'Squircle' },
	{ id: 'hexagon', label: 'Hexagon' },
	{ id: 'diamond', label: 'Diamond' },
	{ id: 'shield', label: 'Shield' },
	{ id: 'star', label: 'Star' },
	{ id: 'heart', label: 'Heart' },
	{ id: 'blob', label: 'Blob' }
] as const;

export const ICON_FILLS = [
	{ id: 'solid', label: 'Solid' },
	{ id: 'gradient', label: 'Gradient' },
	{ id: 'glow', label: 'Glow' },
	{ id: 'split', label: 'Split' },
	{ id: 'stripes', label: 'Stripes' },
	{ id: 'dots', label: 'Dots' },
	{ id: 'rays', label: 'Rays' },
	{ id: 'waves', label: 'Waves' }
] as const;

export const ICON_RINGS = [
	{ id: 'none', label: 'None' },
	{ id: 'thin', label: 'Thin' },
	{ id: 'thick', label: 'Thick' },
	{ id: 'double', label: 'Double' },
	{ id: 'dashed', label: 'Dashed' },
	{ id: 'dotted', label: 'Dotted' },
	{ id: 'neon', label: 'Neon' }
] as const;

export const ICON_MARKS = [
	{ id: 'none', label: 'None' },
	{ id: 'dot', label: 'Dot' },
	{ id: 'play', label: 'Play' },
	{ id: 'star', label: 'Star' },
	{ id: 'heart', label: 'Heart' },
	{ id: 'bolt', label: 'Bolt' },
	{ id: 'moon', label: 'Moon' },
	{ id: 'sparkle', label: 'Sparkle' },
	{ id: 'film', label: 'Film strip' },
	{ id: 'popcorn', label: 'Popcorn' },
	{ id: 'paw', label: 'Paw' },
	{ id: 'letter', label: 'Letter' }
] as const;

export const ICON_TOPPERS = [
	{ id: 'none', label: 'None' },
	{ id: 'cat', label: 'Cat ears' },
	{ id: 'bunny', label: 'Bunny ears' },
	{ id: 'bear', label: 'Bear ears' },
	{ id: 'horns', label: 'Horns' },
	{ id: 'crown', label: 'Crown' },
	{ id: 'halo', label: 'Halo' },
	{ id: 'sprout', label: 'Sprout' }
] as const;

export const ICON_EXTRAS = [
	{ id: 'shine', label: 'Shine' },
	{ id: 'shadow', label: 'Shadow' },
	{ id: 'sticker', label: 'Sticker edge' },
	{ id: 'sparkles', label: 'Sparkles' },
	{ id: 'badge', label: 'Badge' }
] as const;

type Id<T extends readonly { id: string }[]> = T[number]['id'];
export type IconShape = Id<typeof ICON_SHAPES>;
export type IconFill = Id<typeof ICON_FILLS>;
export type IconRing = Id<typeof ICON_RINGS>;
export type IconMark = Id<typeof ICON_MARKS>;
export type IconTopper = Id<typeof ICON_TOPPERS>;
export type IconExtra = Id<typeof ICON_EXTRAS>;

export type IconDesign = {
	shape: IconShape;
	fill: IconFill;
	/** The main color, then the second one (gradient, split, stripes…). */
	color: string;
	color2: string;
	ring: IconRing;
	ringColor: string;
	mark: IconMark;
	markColor: string;
	/** The letter for the Letter mark (one or two characters). */
	letter: string;
	/** The mark's size, percent (40–140) of its usual size, and its turn in degrees (-45 to 45). */
	markSize: number;
	markTurn: number;
	topper: IconTopper;
	topperColor: string;
	extras: IconExtra[];
	badgeColor: string;
};

export const DEFAULT_DESIGN: IconDesign = {
	shape: 'circle',
	fill: 'solid',
	color: PINK,
	color2: '#7a5af5',
	ring: 'none',
	ringColor: '#ffffff',
	mark: 'none',
	markColor: '#ffffff',
	letter: 'C',
	markSize: 100,
	markTurn: 0,
	topper: 'none',
	topperColor: PINK,
	extras: [],
	badgeColor: '#ff3b5c'
};

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, fallback: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback);
const oneOf = <T extends string>(list: readonly { id: string }[], v: unknown, fallback: T): T =>
	typeof v === 'string' && list.some((o) => o.id === v) ? (v as T) : fallback;
const num = (v: unknown, low: number, high: number, fallback: number) => {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && v !== null && v !== '' ? Math.min(high, Math.max(low, n)) : fallback;
};

/** A saved or sent design, every part checked (anything odd falls back to the default's). */
export function iconDesignFrom(raw: unknown): IconDesign {
	const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const extras = Array.isArray(o.extras) ? [...new Set(o.extras.filter((e): e is IconExtra => typeof e === 'string' && ICON_EXTRAS.some((x) => x.id === e)))] : [];
	const color = hex(o.color, DEFAULT_DESIGN.color);
	return {
		shape: oneOf(ICON_SHAPES, o.shape, DEFAULT_DESIGN.shape),
		fill: oneOf(ICON_FILLS, o.fill, DEFAULT_DESIGN.fill),
		color,
		color2: hex(o.color2, DEFAULT_DESIGN.color2),
		ring: oneOf(ICON_RINGS, o.ring, DEFAULT_DESIGN.ring),
		ringColor: hex(o.ringColor, DEFAULT_DESIGN.ringColor),
		mark: oneOf(ICON_MARKS, o.mark, DEFAULT_DESIGN.mark),
		markColor: hex(o.markColor, DEFAULT_DESIGN.markColor),
		letter: typeof o.letter === 'string' && o.letter.trim() ? [...o.letter.trim()].slice(0, 2).join('') : DEFAULT_DESIGN.letter,
		markSize: num(o.markSize, 40, 140, 100),
		markTurn: num(o.markTurn, -45, 45, 0),
		topper: oneOf(ICON_TOPPERS, o.topper, DEFAULT_DESIGN.topper),
		topperColor: hex(o.topperColor, color),
		extras,
		badgeColor: hex(o.badgeColor, DEFAULT_DESIGN.badgeColor)
	};
}

/* ------------------------------------------------------------------ drawing */

const f = (n: number) => +n.toFixed(2);
/** The gap between a topper and the body, on the 196-radius grid (the cat ears' "Cut out" gap). */
const TOPPER_GAP = 18;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Points round a center, starting at the top. */
function around(cx: number, cy: number, r: number, count: number, turn = 0): [number, number][] {
	return Array.from({ length: count }, (_, i) => {
		const a = ((i / count) * 360 - 90 + turn) * (Math.PI / 180);
		return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
	});
}
const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;

/** The body's outline as one path, round (cx, cy) and about `r` across from the middle. */
function shapePath(shape: IconShape, cx: number, cy: number, r: number): string {
	switch (shape) {
		case 'rounded':
		case 'squircle': {
			const half = r * (shape === 'rounded' ? 0.92 : 0.9);
			const k = shape === 'rounded' ? half * 0.42 : half * 0.75;
			const x0 = cx - half, x1 = cx + half, y0 = cy - half, y1 = cy + half;
			return `M${f(x0 + k)} ${f(y0)}H${f(x1 - k)}C${f(x1)} ${f(y0)} ${f(x1)} ${f(y0)} ${f(x1)} ${f(y0 + k)}V${f(y1 - k)}C${f(x1)} ${f(y1)} ${f(x1)} ${f(y1)} ${f(x1 - k)} ${f(y1)}H${f(x0 + k)}C${f(x0)} ${f(y1)} ${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - k)}V${f(y0 + k)}C${f(x0)} ${f(y0)} ${f(x0)} ${f(y0)} ${f(x0 + k)} ${f(y0)}Z`;
		}
		case 'hexagon':
			return poly(around(cx, cy, r * 1.04, 6, 30));
		case 'diamond':
			return poly(around(cx, cy, r * 1.08, 4));
		case 'shield': {
			const w = r * 0.9, top = cy - r * 0.95, bottom = cy + r * 1.02;
			return `M${f(cx)} ${f(top)}C${f(cx + w * 0.55)} ${f(top + r * 0.12)} ${f(cx + w)} ${f(top + r * 0.12)} ${f(cx + w)} ${f(top + r * 0.12)}V${f(cy + r * 0.05)}C${f(cx + w)} ${f(cy + r * 0.6)} ${f(cx + w * 0.4)} ${f(bottom - r * 0.18)} ${f(cx)} ${f(bottom)}C${f(cx - w * 0.4)} ${f(bottom - r * 0.18)} ${f(cx - w)} ${f(cy + r * 0.6)} ${f(cx - w)} ${f(cy + r * 0.05)}V${f(top + r * 0.12)}C${f(cx - w)} ${f(top + r * 0.12)} ${f(cx - w * 0.55)} ${f(top + r * 0.12)} ${f(cx)} ${f(top)}Z`;
		}
		case 'star': {
			const outer = around(cx, cy + r * 0.06, r * 1.1, 5);
			const inner = around(cx, cy + r * 0.06, r * 0.55, 5, 36);
			return poly(outer.flatMap((p, i) => [p, inner[i]]));
		}
		case 'heart': {
			const s = r / 100;
			const X = (x: number) => f(cx + x * s), Y = (y: number) => f(cy + y * s);
			return `M${X(0)} ${Y(92)}C${X(-30)} ${Y(70)} ${X(-104)} ${Y(22)} ${X(-104)} ${Y(-32)}C${X(-104)} ${Y(-72)} ${X(-72)} ${Y(-98)} ${X(-40)} ${Y(-98)}C${X(-18)} ${Y(-98)} ${X(-4)} ${Y(-86)} ${X(0)} ${Y(-70)}C${X(4)} ${Y(-86)} ${X(18)} ${Y(-98)} ${X(40)} ${Y(-98)}C${X(72)} ${Y(-98)} ${X(104)} ${Y(-72)} ${X(104)} ${Y(-32)}C${X(104)} ${Y(22)} ${X(30)} ${Y(70)} ${X(0)} ${Y(92)}Z`;
		}
		case 'blob': {
			const s = r / 100;
			const X = (x: number) => f(cx + x * s), Y = (y: number) => f(cy + y * s);
			return `M${X(6)} ${Y(-98)}C${X(58)} ${Y(-102)} ${X(100)} ${Y(-62)} ${X(98)} ${Y(-8)}C${X(96)} ${Y(46)} ${X(70)} ${Y(96)} ${X(10)} ${Y(98)}C${X(-48)} ${Y(100)} ${X(-102)} ${Y(64)} ${X(-98)} ${Y(4)}C${X(-94)} ${Y(-54)} ${X(-50)} ${Y(-94)} ${X(6)} ${Y(-98)}Z`;
		}
		default:
			return `M${f(cx - r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 0 ${f(cx + r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 0 ${f(cx - r)} ${f(cy)}Z`;
	}
}

/** The marks, drawn on a 100 grid round (0, 0). */
function markShape(mark: IconMark, color: string, letter: string): string {
	switch (mark) {
		case 'dot':
			return `<circle r="34" fill="${color}"/>`;
		case 'play':
			return `<path d="M-22 -36Q-22 -44 -14 -40L36 -6Q42 0 36 6L-14 40Q-22 44 -22 36Z" fill="${color}"/>`;
		case 'star':
			return `<path d="${poly(around(0, 4, 44, 5).flatMap((p, i) => [p, around(0, 4, 19, 5, 36)[i]]))}" fill="${color}" stroke="${color}" stroke-width="5" stroke-linejoin="round"/>`;
		case 'heart':
			return `<path d="M0 38C-12 28-44 8-44-14C-44-30-31-40-18-40C-9-40-3-35 0-28C3-35 9-40 18-40C31-40 44-30 44-14C44 8 12 28 0 38Z" fill="${color}"/>`;
		case 'bolt':
			return `<path d="M8 -46L-30 6H-2L-10 46L30 -8H2Z" fill="${color}" stroke="${color}" stroke-width="4" stroke-linejoin="round"/>`;
		case 'moon':
			return `<path d="M14 -40A42 42 0 1 0 40 18A34 34 0 1 1 14 -40Z" fill="${color}"/>`;
		case 'sparkle':
			return `<path d="M0 -46C4 -14 14 -4 46 0C14 4 4 14 0 46C-4 14 -14 4 -46 0C-14 -4 -4 -14 0 -46Z" fill="${color}"/>`;
		case 'film':
			return `<g fill="${color}"><path d="M-40 -30H40V30H-40Z" fill="none" stroke="${color}" stroke-width="9"/>${[-27, -9, 9, 27].map((x) => `<rect x="${x - 5}" y="-25" width="10" height="9" rx="2"/><rect x="${x - 5}" y="16" width="10" height="9" rx="2"/>`).join('')}<path d="M-8 -11L12 0L-8 11Z"/></g>`;
		case 'popcorn':
			return `<g fill="${color}"><circle cx="-18" cy="-24" r="14"/><circle cx="2" cy="-32" r="15"/><circle cx="20" cy="-22" r="13"/><path d="M-32 -12H32L24 42H-24Z"/></g>`;
		case 'paw':
			return `<g fill="${color}"><ellipse cx="0" cy="18" rx="24" ry="20"/><ellipse cx="-30" cy="-6" rx="10" ry="13"/><ellipse cx="30" cy="-6" rx="10" ry="13"/><ellipse cx="-13" cy="-30" rx="10" ry="13"/><ellipse cx="13" cy="-30" rx="10" ry="13"/></g>`;
		case 'letter':
			return `<text x="0" y="0" dy="0.35em" text-anchor="middle" font-family="'Segoe UI', 'Helvetica Neue', Arial, sans-serif" font-weight="800" font-size="${[...letter].length > 1 ? 70 : 92}" fill="${color}">${esc(letter)}</text>`;
		default:
			return '';
	}
}

/**
 * What sits on top of the icon, round a body of radius r at (cx, cy). Drawn behind the body, and
 * cut back from it by a thin gap (`TOPPER_GAP`, the `-gap` mask in iconSvg) so every topper stands
 * apart from the body like the cat ears do: at taskbar size a joined topper reads as a bump.
 */
function topperShape(topper: IconTopper, cx: number, cy: number, r: number, color: string): string {
	const s = r / 196;
	const X = (x: number) => f(cx + x * s), Y = (y: number) => f(cy + y * s);
	switch (topper) {
		case 'cat': {
			const ears = catEars(cx, cy, r);
			return `<g fill="${color}" stroke="${color}" stroke-width="${ears.round}" stroke-linejoin="round"><polygon points="${ears.left}"/><polygon points="${ears.right}"/></g>`;
		}
		case 'bunny':
			return `<g fill="${color}"><ellipse cx="${X(-70)}" cy="${Y(-210)}" rx="${f(42 * s)}" ry="${f(110 * s)}" transform="rotate(-12 ${X(-70)} ${Y(-210)})"/><ellipse cx="${X(70)}" cy="${Y(-210)}" rx="${f(42 * s)}" ry="${f(110 * s)}" transform="rotate(12 ${X(70)} ${Y(-210)})"/></g>`;
		case 'bear':
			return `<g fill="${color}"><circle cx="${X(-128)}" cy="${Y(-138)}" r="${f(62 * s)}"/><circle cx="${X(128)}" cy="${Y(-138)}" r="${f(62 * s)}"/></g>`;
		case 'horns':
			return `<g fill="${color}"><path d="M${X(-120)} ${Y(-120)}Q${X(-150)} ${Y(-220)} ${X(-96)} ${Y(-262)}Q${X(-104)} ${Y(-190)} ${X(-50)} ${Y(-170)}Z"/><path d="M${X(120)} ${Y(-120)}Q${X(150)} ${Y(-220)} ${X(96)} ${Y(-262)}Q${X(104)} ${Y(-190)} ${X(50)} ${Y(-170)}Z"/></g>`;
		case 'crown':
			return `<path d="M${X(-112)} ${Y(-150)}L${X(-130)} ${Y(-262)}L${X(-62)} ${Y(-200)}L${X(0)} ${Y(-276)}L${X(62)} ${Y(-200)}L${X(130)} ${Y(-262)}L${X(112)} ${Y(-150)}Z" fill="${color}" stroke="${color}" stroke-width="${f(14 * s)}" stroke-linejoin="round"/>`;
		case 'halo':
			return `<ellipse cx="${X(0)}" cy="${Y(-236)}" rx="${f(120 * s)}" ry="${f(30 * s)}" fill="none" stroke="${color}" stroke-width="${f(22 * s)}"/>`;
		case 'sprout':
			return `<g fill="${color}"><path d="M${X(-6)} ${Y(-180)}Q${X(-4)} ${Y(-216)} ${X(0)} ${Y(-236)}" stroke="${color}" stroke-width="${f(14 * s)}" fill="none" stroke-linecap="round"/><path d="M${X(0)} ${Y(-226)}C${X(-30)} ${Y(-290)} ${X(-110)} ${Y(-290)} ${X(-120)} ${Y(-246)}C${X(-80)} ${Y(-210)} ${X(-30)} ${Y(-206)} ${X(0)} ${Y(-226)}Z"/><path d="M${X(0)} ${Y(-226)}C${X(30)} ${Y(-300)} ${X(110)} ${Y(-300)} ${X(122)} ${Y(-256)}C${X(84)} ${Y(-214)} ${X(30)} ${Y(-206)} ${X(0)} ${Y(-226)}Z"/></g>`;
		default:
			return '';
	}
}

/** The fill inside the body (clipped to it by the caller). */
function fillLayer(d: IconDesign, id: string): { defs: string; layer: string } {
	const a = d.color, b = d.color2;
	switch (d.fill) {
		case 'gradient':
			return { defs: `<linearGradient id="${id}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`, layer: `<rect width="512" height="512" fill="url(#${id}-g)"/>` };
		case 'glow':
			return { defs: `<radialGradient id="${id}-g" cx="0.38" cy="0.32" r="0.75"><stop offset="0" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></radialGradient>`, layer: `<rect width="512" height="512" fill="url(#${id}-g)"/>` };
		case 'split':
			return { defs: '', layer: `<rect width="512" height="512" fill="${a}"/><path d="M512 0V512H0Z" fill="${b}"/>` };
		case 'stripes':
			return { defs: `<pattern id="${id}-p" width="64" height="64" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="64" height="64" fill="${a}"/><rect width="26" height="64" fill="${b}"/></pattern>`, layer: `<rect width="512" height="512" fill="url(#${id}-p)"/>` };
		case 'dots':
			return { defs: `<pattern id="${id}-p" width="56" height="56" patternUnits="userSpaceOnUse"><rect width="56" height="56" fill="${a}"/><circle cx="14" cy="14" r="9" fill="${b}"/><circle cx="42" cy="42" r="9" fill="${b}"/></pattern>`, layer: `<rect width="512" height="512" fill="url(#${id}-p)"/>` };
		case 'rays':
			return { defs: '', layer: `<rect width="512" height="512" fill="${a}"/><g fill="${b}">${Array.from({ length: 12 }, (_, i) => `<path d="M256 256L${f(256 + 600 * Math.cos((i * 30 - 4) * Math.PI / 180))} ${f(256 + 600 * Math.sin((i * 30 - 4) * Math.PI / 180))}L${f(256 + 600 * Math.cos((i * 30 + 11) * Math.PI / 180))} ${f(256 + 600 * Math.sin((i * 30 + 11) * Math.PI / 180))}Z"/>`).join('')}</g>` };
		case 'waves':
			return { defs: '', layer: `<rect width="512" height="512" fill="${a}"/><g fill="${b}">${[300, 380].map((y, i) => `<path d="M0 ${y}C90 ${y - 50} 170 ${y + 50} 256 ${y}S420 ${y - 50} 512 ${y}V512H0Z" opacity="${i ? 1 : 0.55}"/>`).join('')}</g>` };
		default:
			return { defs: '', layer: `<rect width="512" height="512" fill="${a}"/>` };
	}
}

/** The icon as an SVG document (512 × 512). `id` keeps the inner names apart when several are on a page. */
export function iconSvg(design: IconDesign, id = 'ic'): string {
	const d = design;
	const has = (e: IconExtra) => d.extras.includes(e);
	// Room above for what sits on top: the body moves down and shrinks a little.
	const topped = d.topper !== 'none';
	const cx = 256;
	const cy = topped ? 300 : 256;
	const r = topped ? (d.topper === 'bunny' || d.topper === 'crown' || d.topper === 'sprout' ? 168 : 184) : has('sticker') || has('shadow') ? 208 : 226;
	const body = shapePath(d.shape, cx, cy, r);
	const fill = fillLayer(d, id);

	const ringWidth = { none: 0, thin: 16, thick: 34, double: 14, dashed: 22, dotted: 22, neon: 18 }[d.ring];
	let ring = '';
	if (d.ring !== 'none') {
		// The stroke is twice as wide and clipped to the body, so the ring sits just inside its edge.
		const dash = d.ring === 'dashed' ? ` stroke-dasharray="${f(r * 0.32)} ${f(r * 0.18)}"` : d.ring === 'dotted' ? ` stroke-dasharray="0.1 ${f(r * 0.2)}" stroke-linecap="round"` : '';
		const width = d.ring === 'dotted' ? ringWidth * 2.4 : ringWidth * 2;
		ring = `<path d="${body}" fill="none" stroke="${d.ringColor}" stroke-width="${f(width)}"${dash} stroke-linejoin="round"/>`;
		if (d.ring === 'double') ring += `<path d="${shapePath(d.shape, cx, cy, r - 50)}" fill="none" stroke="${d.ringColor}" stroke-width="12" stroke-linejoin="round"/>`;
	}
	const neon = d.ring === 'neon' ? `<path d="${body}" fill="none" stroke="${d.ringColor}" stroke-width="22" filter="url(#${id}-blur)" opacity="0.9"/>` : '';

	const markScale = (r / 100) * 1.25 * (d.markSize / 100);
	const mark = d.mark !== 'none' ? `<g transform="translate(${cx} ${cy}) rotate(${d.markTurn}) scale(${f(markScale)})">${markShape(d.mark, d.markColor, d.letter)}</g>` : '';
	const shine = has('shine') ? `<ellipse cx="${f(cx - r * 0.25)}" cy="${f(cy - r * 0.42)}" rx="${f(r * 0.62)}" ry="${f(r * 0.36)}" fill="url(#${id}-shine)" transform="rotate(-18 ${f(cx - r * 0.25)} ${f(cy - r * 0.42)})"/>` : '';
	const sparkles = has('sparkles')
		? `<g fill="${d.ringColor === d.color ? '#ffffff' : d.ringColor}">${[
				[cx + r * 0.95, cy - r * 0.78, 26],
				[cx + r * 1.08, cy - r * 0.32, 14],
				[cx - r * 1.0, cy + r * 0.72, 18]
			]
				.map(([x, y, s]) => `<path d="M${f(x)} ${f(y - s)}C${f(x + s * 0.12)} ${f(y - s * 0.12)} ${f(x + s * 0.12)} ${f(y - s * 0.12)} ${f(x + s)} ${f(y)}C${f(x + s * 0.12)} ${f(y + s * 0.12)} ${f(x + s * 0.12)} ${f(y + s * 0.12)} ${f(x)} ${f(y + s)}C${f(x - s * 0.12)} ${f(y + s * 0.12)} ${f(x - s * 0.12)} ${f(y + s * 0.12)} ${f(x - s)} ${f(y)}C${f(x - s * 0.12)} ${f(y - s * 0.12)} ${f(x - s * 0.12)} ${f(y - s * 0.12)} ${f(x)} ${f(y - s)}Z"/>`)
				.join('')}</g>`
		: '';
	const badge = has('badge') ? `<circle cx="${f(cx + r * 0.72)}" cy="${f(cy - r * 0.72)}" r="${f(r * 0.24)}" fill="${d.badgeColor}" stroke="#ffffff" stroke-width="${f(r * 0.07)}"/>` : '';
	// The gap between the topper and the body: the body's outline, widened, cut out of the topper.
	const gapMask = topped
		? `<mask id="${id}-gap" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="#fff"/><path d="${body}" fill="#000" stroke="#000" stroke-width="${f(2 * TOPPER_GAP * (r / 196))}" stroke-linejoin="round"/></mask>`
		: '';
	const shape = topperShape(d.topper, cx, cy, r, d.topperColor);
	const topper = shape ? `<g mask="url(#${id}-gap)">${shape}</g>` : '';
	// Sticker edge: a white border round the body and what's on top, as if cut out of a sheet.
	// (The topper's white copy isn't cut back: the sheet is one piece, gap and all.)
	const sticker = has('sticker') ? `<g fill="#ffffff" stroke="#ffffff" stroke-width="30" stroke-linejoin="round">${shape.replace(/fill="#[0-9a-f]{6}"/gi, 'fill="#ffffff"').replace(/stroke="#[0-9a-f]{6}"/gi, 'stroke="#ffffff"')}<path d="${body}"/></g>` : '';

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
<clipPath id="${id}-body"><path d="${body}"/></clipPath>
<filter id="${id}-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10"/></filter>
<filter id="${id}-shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="14" stdDeviation="12" flood-color="#000" flood-opacity="0.45"/></filter>
<radialGradient id="${id}-shine" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff" stop-opacity="0.55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
${fill.defs}
${gapMask}
</defs>
<g${has('shadow') ? ` filter="url(#${id}-shadow)"` : ''}>
${sticker}
${neon}
${topper}
<g clip-path="url(#${id}-body)">${fill.layer}${ring}${shine}</g>
${mark}
</g>
${sparkles}
${badge}
</svg>`;
}

/** The SVG as an address for an <img>. */
export const iconSvgUrl = (design: IconDesign, id?: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg(design, id))}`;

/** A Catalog theme's icon as a design: its color, with a thick ring in its other color. */
export function themeIconDesign(icon: { bg: string; ring?: string }): IconDesign {
	return { ...DEFAULT_DESIGN, color: icon.bg, topperColor: icon.bg, ring: icon.ring ? 'thick' : 'none', ringColor: icon.ring ?? '#ffffff' };
}

/** Surprise me: a random design that still looks put together (colors from one family). */
export function randomDesign(): IconDesign {
	const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
	const hue = Math.floor(Math.random() * 360);
	const color = hsl(hue, 70 + Math.random() * 20, 50 + Math.random() * 12);
	const color2 = hsl((hue + pick([30, 60, 150, 180, 210])) % 360, 80, 60);
	const light = Math.random() < 0.5;
	return iconDesignFrom({
		shape: pick(ICON_SHAPES).id,
		fill: pick(ICON_FILLS).id,
		color,
		color2,
		ring: pick(ICON_RINGS).id,
		ringColor: light ? '#ffffff' : color2,
		mark: pick(ICON_MARKS.filter((m) => m.id !== 'letter')).id,
		markColor: '#ffffff',
		markSize: 100,
		markTurn: pick([0, 0, 0, -12, 12]),
		topper: pick(ICON_TOPPERS).id,
		topperColor: color,
		extras: ICON_EXTRAS.filter(() => Math.random() < 0.3).map((e) => e.id),
		badgeColor: '#ff3b5c'
	});
}

function hsl(h: number, s: number, l: number): string {
	s /= 100;
	l /= 100;
	const k = (n: number) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const c = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
	return `#${[c(0), c(8), c(4)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
