import { isOwnPicture } from './background';
import { isHexColour } from './accent';
import { fitFrom, type Fit } from './pictureFit';

/**
 * The logo at the top of the sidebar, the library, the TV menu and the sign-in page
 * (Settings → Personalization → Logo): Catalog's own, words of your own, or a picture.
 * `dot` recolors the pink circle in Catalog's own logo ('' keeps the theme's pink).
 */
export type Logo = {
	kind: 'catalog' | 'words' | 'picture';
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
	const kind = settings.logoKind === 'words' && words.trim() ? 'words' : settings.logoKind === 'picture' && image ? 'picture' : 'catalog';
	const size = within(settings.logoSize, LOGO_SIZE.least, LOGO_SIZE.most, 100);
	const x = within(settings.logoX, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0);
	const y = within(settings.logoY, -LOGO_MOVE_MOST, LOGO_MOVE_MOST, 0);
	return { kind, words, image, dot, size, x, y };
}

/**
 * The app icon (Settings → Personalization → App icon): the pink circle, a circle in a color of
 * your own, or a picture (cut to a square, round or not). The picture itself is drawn on the page
 * and saved as app-icon.png beside the library (src/lib/server/appIcon.ts).
 */
export type CatIconStyle = 'neon' | 'minimal' | 'mochi';

export type AppIconChoice = {
	kind: 'pink' | 'color' | 'picture' | 'cat';
	color: string;
	image: string;
	round: boolean;
	/** Which cat-ear icon style is active when kind === 'cat'. */
	catStyle?: CatIconStyle;
	/** How the picture sits in the square (moved, zoomed). */
	fit: Fit;
};

export const PINK = '#e994c2';

/**
 * Generates the crisp 512×512 SVG for each Cat Ears desktop icon style with
 * delicate anime line-art inner-ear fluff.
 */
export function catIconSvg(style: CatIconStyle = 'neon'): string {
	// Strict square 484×484 viewBox (14 2 484 484) so ears + bottom stroke are never clipped
	// while still filling ~96% of the icon square for the Windows taskbar.
	const earOuter = 'M64 226 C42 138 44 54 74 20 C126 34 184 72 224 122 C180 144 118 184 64 226 Z';
	const earInner = 'M90 186 C82 156 86 134 98 122 C86 120 82 100 92 72 C124 84 160 106 188 134 C156 152 122 170 90 186 Z';
	const earTuft = 'M90 156 Q110 142 130 144 M98 122 Q116 112 136 116';

	if (style === 'neon') {
		return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="14 2 484 484">
			<g>
				<path d="${earOuter}" fill="#171920" stroke="#f58ac4" stroke-width="17" stroke-linejoin="round"/>
				<path d="${earInner}" fill="#f58ac4" fill-opacity="0.16" stroke="#f58ac4" stroke-width="9" stroke-linejoin="round"/>
				<path d="${earTuft}" fill="none" stroke="#f58ac4" stroke-width="9" stroke-linecap="round"/>
			</g>
			<g transform="translate(512 0) scale(-1 1)">
				<path d="${earOuter}" fill="#171920" stroke="#f58ac4" stroke-width="17" stroke-linejoin="round"/>
				<path d="${earInner}" fill="#f58ac4" fill-opacity="0.16" stroke="#f58ac4" stroke-width="9" stroke-linejoin="round"/>
				<path d="${earTuft}" fill="none" stroke="#f58ac4" stroke-width="9" stroke-linecap="round"/>
			</g>
			<circle cx="256" cy="274" r="196" fill="#171920" stroke="#f58ac4" stroke-width="17"/>
			<circle cx="176" cy="260" r="24" fill="#f58ac4"/>
			<circle cx="336" cy="260" r="24" fill="#f58ac4"/>
			<path d="M214 320 Q235 346 256 316 Q277 346 298 320" fill="none" stroke="#f58ac4" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>
		</svg>`;
	}

	if (style === 'minimal') {
		return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="14 2 484 484">
			<g>
				<path d="${earOuter}" fill="#e994c2" stroke="#ffffff" stroke-width="17" stroke-linejoin="round"/>
				<path d="${earInner}" fill="#ffffff" fill-opacity="0.24" stroke="#ffffff" stroke-width="9" stroke-linejoin="round"/>
				<path d="${earTuft}" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round"/>
			</g>
			<g transform="translate(512 0) scale(-1 1)">
				<path d="${earOuter}" fill="#e994c2" stroke="#ffffff" stroke-width="17" stroke-linejoin="round"/>
				<path d="${earInner}" fill="#ffffff" fill-opacity="0.24" stroke="#ffffff" stroke-width="9" stroke-linejoin="round"/>
				<path d="${earTuft}" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round"/>
			</g>
			<circle cx="256" cy="274" r="196" fill="#e994c2" stroke="#ffffff" stroke-width="17"/>
			<circle cx="176" cy="260" r="24" fill="#ffffff"/>
			<circle cx="336" cy="260" r="24" fill="#ffffff"/>
			<path d="M214 320 Q235 346 256 316 Q277 346 298 320" fill="none" stroke="#ffffff" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>
		</svg>`;
	}

	// 'mochi' — Kawaii Mochi Pink with crisp white outline & clean scalloped ear tufts
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="14 2 484 484">
		<defs>
			<radialGradient id="mochiBg" cx="45%" cy="35%" r="68%">
				<stop offset="0%" stop-color="#fad0e6"/>
				<stop offset="100%" stop-color="#e382b6"/>
			</radialGradient>
		</defs>
		<g>
			<path d="${earOuter}" fill="url(#mochiBg)" stroke="#fff7fb" stroke-width="16" stroke-linejoin="round"/>
			<path d="${earInner}" fill="#fff7fb" fill-opacity="0.32" stroke="#fff7fb" stroke-width="8.5" stroke-linejoin="round"/>
			<path d="${earTuft}" fill="none" stroke="#fff7fb" stroke-width="8.5" stroke-linecap="round"/>
		</g>
		<g transform="translate(512 0) scale(-1 1)">
			<path d="${earOuter}" fill="url(#mochiBg)" stroke="#fff7fb" stroke-width="16" stroke-linejoin="round"/>
			<path d="${earInner}" fill="#fff7fb" fill-opacity="0.32" stroke="#fff7fb" stroke-width="8.5" stroke-linejoin="round"/>
			<path d="${earTuft}" fill="none" stroke="#fff7fb" stroke-width="8.5" stroke-linecap="round"/>
		</g>
		<circle cx="256" cy="274" r="196" fill="url(#mochiBg)" stroke="#fff7fb" stroke-width="16"/>
		<ellipse cx="132" cy="308" rx="34" ry="18" fill="#ff6ca4" opacity="0.46"/>
		<ellipse cx="380" cy="308" rx="34" ry="18" fill="#ff6ca4" opacity="0.46"/>
		<circle cx="174" cy="260" r="30" fill="#231c24"/>
		<circle cx="164" cy="249" r="10.5" fill="#ffffff"/>
		<circle cx="185" cy="271" r="5" fill="#ffffff"/>
		<circle cx="338" cy="260" r="30" fill="#231c24"/>
		<circle cx="328" cy="249" r="10.5" fill="#ffffff"/>
		<circle cx="349" cy="271" r="5" fill="#ffffff"/>
		<path d="M242 290 Q256 282 270 290 Q256 304 242 290 Z" fill="#a8436e"/>
		<path d="M216 320 Q236 344 256 316 Q276 344 296 320" fill="none" stroke="#36222c" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
	</svg>`;
}

export function appIconFrom(saved: string | undefined): AppIconChoice {
	try {
		const parsed = JSON.parse(saved ?? 'null') as Partial<AppIconChoice> | null;
		if (parsed && (parsed.kind === 'color' || parsed.kind === 'picture' || parsed.kind === 'cat')) {
			const catStyle: CatIconStyle =
				parsed.catStyle === 'minimal' || parsed.catStyle === 'mochi' ? parsed.catStyle : 'neon';
			return {
				kind:
					parsed.kind === 'cat'
						? 'cat'
						: parsed.kind === 'picture' && isOwnPicture(parsed.image ?? '')
							? 'picture'
							: 'color',
				color: isHexColour(parsed.color ?? '') ? parsed.color! : PINK,
				image: isOwnPicture(parsed.image ?? '') ? parsed.image! : '',
				round: parsed.round !== false,
				catStyle,
				fit: fitFrom(parsed.fit)
			};
		}
	} catch {}
	return { kind: 'pink', color: PINK, image: '', round: true, catStyle: 'neon', fit: fitFrom(null) };
}
