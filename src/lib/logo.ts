import { isOwnPicture } from './background';
import { isHexColour } from './accent';
import { fitFrom, type Fit } from './pictureFit';
import { iconDesignFrom, type IconDesign } from './iconMaker';

/**
 * The logo at the top of the sidebar, the library, the TV menu and the sign-in page
 * (Settings → Personalization → Logo): Catalog's own, words of your own, or a picture.
 * `dot` recolors the pink circle in Catalog's own logo ('' keeps the theme's pink).
 */
export type Logo = {
	/**
	 * `cat`: Catalog's own with cat ears on the pink circle (the ears take the dot's color). `theme`: the Catalog
	 * theme's own logo (src/lib/themePacks.ts), Catalog's when the theme has none.
	 */
	kind: 'catalog' | 'cat' | 'words' | 'picture' | 'theme';
	words: string;
	image: string;
	dot: string;
	/** A picture's size (percent of the usual, 50-250) and how far it's moved (percent of its own size, -50 to 50), for one that doesn't fit well as it is. */
	size: number;
	x: number;
	y: number;
};

export const LOGO_SIZE = { least: 50, most: 250 };
export const LOGO_MOVE_MOST = 50;
const within = (value: unknown, low: number, high: number, fallback: number) => {
	const n = Math.round(Number(value));
	return Number.isFinite(n) && value !== '' && value !== undefined ? Math.min(high, Math.max(low, n)) : fallback;
};

export const LOGO_WORDS_MOST = 24;

export function logoFrom(settings: { logoKind?: string; logoWords?: string; logoImage?: string; logoDot?: string; logoSize?: string; logoX?: string; logoY?: string }): Logo {
	const words = (settings.logoWords ?? '').slice(0, LOGO_WORDS_MOST);
	const image = isOwnPicture(settings.logoImage ?? '') ? settings.logoImage! : '';
	const dot = isHexColour(settings.logoDot ?? '') ? settings.logoDot! : '';
	const kind = settings.logoKind === 'words' && words.trim() ? 'words' : settings.logoKind === 'picture' && image ? 'picture' : settings.logoKind === 'cat' || settings.logoKind === 'theme' ? settings.logoKind : 'catalog';
	const size = within(settings.logoSize, LOGO_SIZE.least, LOGO_SIZE.most, 100);
	const x = within(settings.logoX, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0);
	const y = within(settings.logoY, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0);
	return { kind, words, image, dot, size, x, y };
}

/**
 * The app icon (Settings → Personalization → App icon): the pink circle, a Catalog theme's icon,
 * one made in the icon maker (src/lib/iconMaker.ts), or a picture (cut to a square, round or not).
 * The picture itself is drawn on the page and saved as app-icon.png beside the library
 * (src/lib/server/appIcon.ts).
 */
export type AppIconChoice = {
	/** `theme`: a Catalog theme's icon (`pack`). `made`: the icon maker's `design`. */
	kind: 'pink' | 'picture' | 'theme' | 'made';
	pack?: string;
	design?: IconDesign;
	color: string;
	image: string;
	round: boolean;
	/** How the picture sits in the square (moved, zoomed). */
	fit: Fit;
};

export const PINK = '#e994c2';

/**
 * Cat ears on a circle, "Cut out" (owner picked option E, 2026-12-10): two rounded ears with a thin
 * gap between them and the circle, no face. Drawn on a 512 grid round a circle at (256, 292) of
 * radius 196; `catEars` places it round any circle (the app icon's, or the o in the logo).
 */
const EAR = [[92, 204], [112, 36], [244, 112]] as const;
const EAR_ROUND = 30;
const EAR_GAP = 214;
const HEAD = 196;

export function catEars(cx: number, cy: number, r: number) {
	const s = r / HEAD;
	const at = (x: number, y: number) => `${(cx + (x - 256) * s).toFixed(2)},${(cy + (y - 292) * s).toFixed(2)}`;
	return {
		left: EAR.map(([x, y]) => at(x, y)).join(' '),
		right: EAR.map(([x, y]) => at(512 - x, y)).join(' '),
		round: +(EAR_ROUND * s).toFixed(2),
		gap: +(EAR_GAP * s).toFixed(2)
	};
}

export function appIconFrom(saved: string | undefined): AppIconChoice {
	try {
		const parsed = JSON.parse(saved ?? 'null') as (Partial<Omit<AppIconChoice, 'kind'>> & { kind?: string; design?: unknown }) | null;
		if (parsed && ['color', 'picture', 'cat', 'theme', 'made'].includes(parsed.kind ?? '')) {
			const color = isHexColour(parsed.color ?? '') ? parsed.color! : PINK;
			const base = {
				color,
				image: isOwnPicture(parsed.image ?? '') ? parsed.image! : '',
				round: parsed.round !== false,
				fit: fitFrom(parsed.fit)
			};
			if (parsed.kind === 'picture' && base.image) return { kind: 'picture', ...base };
			if (parsed.kind === 'theme' && typeof parsed.pack === 'string' && /^[a-z]{2,16}$/.test(parsed.pack)) return { kind: 'theme', pack: parsed.pack, ...base };
			// The old Color and Cat ears icons are icon-maker designs now (a plain circle, or with ears).
			const design =
				parsed.kind === 'made'
					? iconDesignFrom(parsed.design)
					: iconDesignFrom({ color, topper: parsed.kind === 'cat' ? 'cat' : 'none', topperColor: color });
			return { kind: 'made', design, ...base };
		}
	} catch {}
	return { kind: 'pink', color: PINK, image: '', round: true, fit: fitFrom(null) };
}
