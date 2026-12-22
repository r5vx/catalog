/**
 * How a person's name looks on their profile and friend cards (owner, 2026-11-15: "pick gradients or
 * custom fonts like how discord lets you do that"). Chosen under Edit profile, kept on the meeting
 * point with the profile (cloud/src/worker.js, the `looks` table), drawn by src/lib/StyledName.svelte.
 *
 * To add a font: one more line in FONTS with a Google Fonts family. The server only checks the id's
 * shape, so older Catalogs just show an unknown font in the normal one.
 */
import { sharedBackgroundFrom, sharedLogoFrom, type SharedBackground, type SharedLogo } from './lookPictures';

export type NameStyle = {
	/** An id from FONTS ('' = the app's own). */
	font: string;
	/** solid: one color; gradient: the first color into the second; glow: one color, lit up. */
	effect: 'solid' | 'gradient' | 'glow';
	/** One or two #rrggbb colors ([] = the normal text color). */
	colors: string[];
	/**
	 * Lit up, on top of one color or a gradient (owner, 2026-11-20: "combine stuff like gradient and
	 * glow"). A name saved as `effect: 'glow'` before is one color, lit up.
	 */
	glow?: boolean;
	/** A shine passing across the letters now and then. */
	shimmer?: boolean;
	/** Shimmer speed multiplier (0.5 = slow, 1 = default 3.5s, 3 = fast). Omitted when 1. */
	shimmerSpeed?: number;
	/** A contrasting edge so the name stays readable on bright or busy backgrounds. */
	outline?: 'dark' | 'light';
	/** Profile banner height: 'compact' | 'medium' (default) | 'large' | 'tall'. Omitted when 'medium'. */
	bannerSize?: 'compact' | 'medium' | 'large' | 'tall';
	/** Profile banner gradient fade/dimming (0–85%, default 45). */
	bannerDim?: number;
	/** Profile banner zoom & position ({ x, y, zoom }). */
	bannerFit?: { x: number; y: number; zoom: number };
	/** The color banner without the darker fade toward the right (owner, 2026-12-10). Omitted when faded. */
	bannerFlat?: boolean;
	/** The color fills the whole header behind the name, as a picture does. Omitted when only a strip. */
	bannerFill?: boolean;
	/**
	 * What sits behind the name and picture on a banner, and its shape (owner, 2026-12-10: "blur is
	 * just the default option … not just a rectangle and a semicircle"). Omitted when blur, round on
	 * the picture's side.
	 */
	panel?: { style?: PanelStyle; shape?: PanelShape };
	/**
	 * A picture behind the whole profile page, as Settings' background is behind Catalog: its
	 * darkening and blur (0–90, 0–20) and how it sits. `rev`: the meeting point's copy (friends see it
	 * through it); `local`: the picture on this computer, for your own profile (never sent).
	 */
	pageBg?: { rev?: number; local?: string; dim: number; blur: number; fit?: { x: number; y: number; zoom: number } };
	/** Optional MySpace-style profile theme song (full YouTube track or preview URL + player style, size & position). */
	profileSong?: {
		title: string;
		artist: string;
		youtubeId?: string;
		previewUrl?: string;
		art?: string;
		style?: SongPlayerStyle;
		size?: SongPlayerSize;
		pos?: SongPlayerPos;
		/**
		 * Dragged anywhere on the header (owner, 2026-12-09): where it sits, 0–1 across the room it
		 * can move in (the header plus a little past its edges). Wins over `pos` on wide screens;
		 * `pos` stays the nearest of the old spots, for older Catalogs and phones.
		 */
		x?: number;
		y?: number;
		/** Where in the video the song starts, in seconds (owner, 2026-12-10: "play a specific part"). */
		start?: number;
		/** The player's own color (its highlight), instead of the theme's. */
		color?: string;
	};
	/** Snapshot of the user's Catalog personalization so friends can temporarily try their look. */
	appLook?: { theme?: string; accent?: string; customTheme?: Record<string, string>; look?: Record<string, unknown>; titleBar?: boolean; titleBarColor?: string; background?: SharedBackground; logo?: SharedLogo; /** They turned off "Let friends try my look". */ closed?: boolean };
};

export const PANEL_STYLES = [
	{ id: 'blur', label: 'Blur' },
	{ id: 'glass', label: 'Glass' },
	{ id: 'dark', label: 'Dark' },
	{ id: 'solid', label: 'Solid' },
	{ id: 'tint', label: 'Color tint' },
	{ id: 'outline', label: 'Outline' },
	{ id: 'none', label: 'Nothing' }
] as const;
export type PanelStyle = (typeof PANEL_STYLES)[number]['id'];

export const PANEL_SHAPES = [
	{ id: 'side', label: 'Round by the picture' },
	{ id: 'rounded', label: 'Rounded' },
	{ id: 'pill', label: 'Pill' },
	{ id: 'square', label: 'Square' },
	{ id: 'slant', label: 'Slanted' },
	{ id: 'leaf', label: 'Leaf' },
	{ id: 'bubble', label: 'Speech bubble' }
] as const;
export type PanelShape = (typeof PANEL_SHAPES)[number]['id'];

/** A profile background's darkening and blur, at most (Settings' background uses the same). */
export const PAGE_BG_DIM_MOST = 90;
export const PAGE_BG_BLUR_MOST = 20;
const PANEL_STYLE_IDS = new Set<string>(PANEL_STYLES.map((s) => s.id));
const PANEL_SHAPE_IDS = new Set<string>(PANEL_SHAPES.map((s) => s.id));
const within = (v: unknown, low: number, high: number, fallback: number) => {
	const n = Number(v);
	return Number.isFinite(n) && v !== null && v !== '' ? Math.min(high, Math.max(low, n)) : fallback;
};
/** A profile's panel, kept to what it can be (undefined when it's the usual blur, round by the picture). */
export function panelFrom(v: unknown): NameStyle['panel'] {
	if (!v || typeof v !== 'object') return undefined;
	const o = v as Record<string, unknown>;
	const style = typeof o.style === 'string' && PANEL_STYLE_IDS.has(o.style) && o.style !== 'blur' ? (o.style as PanelStyle) : undefined;
	const shape = typeof o.shape === 'string' && PANEL_SHAPE_IDS.has(o.shape) && o.shape !== 'side' ? (o.shape as PanelShape) : undefined;
	return style || shape ? { ...(style ? { style } : {}), ...(shape ? { shape } : {}) } : undefined;
}
/**
 * A profile background, kept to what it can be; `local` only when `keepLocal` (this computer's own
 * copy). `needPicture` false keeps the settings of a picture that has no number yet (a new one going
 * up with the save: the meeting point gives it its number).
 */
export function pageBgFrom(v: unknown, keepLocal = false, needPicture = true): NameStyle['pageBg'] {
	if (!v || typeof v !== 'object') return undefined;
	const o = v as Record<string, unknown>;
	const rev = typeof o.rev === 'number' && Number.isFinite(o.rev) && o.rev > 0 ? Math.round(o.rev) : undefined;
	const local = keepLocal && typeof o.local === 'string' && /^\/media\/[\w.-]+$/.test(o.local) ? o.local : undefined;
	if (needPicture && !rev && !local) return undefined;
	const f = o.fit && typeof o.fit === 'object' ? (o.fit as Record<string, unknown>) : null;
	const fit = f ? { x: Math.round(within(f.x, 0, 100, 50) * 10) / 10, y: Math.round(within(f.y, 0, 100, 50) * 10) / 10, zoom: Math.round(within(f.zoom, 1, 3, 1) * 100) / 100 } : undefined;
	return {
		...(rev ? { rev } : {}),
		...(local ? { local } : {}),
		dim: Math.round(within(o.dim, 0, PAGE_BG_DIM_MOST, 45)),
		blur: Math.round(within(o.blur, 0, PAGE_BG_BLUR_MOST, 0)),
		...(fit && (fit.x !== 50 || fit.y !== 50 || fit.zoom !== 1) ? { fit } : {})
	};
}

export const SONG_PLAYER_STYLES = [
	{ id: 'catasong', label: 'Catasong' },
	{ id: 'wmp', label: 'Y2K Player' },
	{ id: 'cassette', label: 'Cassette' },
	{ id: 'vinyl', label: 'Vinyl' },
	{ id: 'retro', label: 'Retro Deck' },
	{ id: 'minimal', label: 'Minimal' },

	{ id: 'ipod', label: 'iPod' }
] as const;

export type SongPlayerStyle = (typeof SONG_PLAYER_STYLES)[number]['id'];

export const SONG_PLAYER_SIZES = [
	{ id: 'compact', label: 'Small' },
	{ id: 'normal', label: 'Medium' },
	{ id: 'large', label: 'Large' }
] as const;

export type SongPlayerSize = (typeof SONG_PLAYER_SIZES)[number]['id'];

export const SONG_PLAYER_POSITIONS = [
	{ id: 'right', label: 'Beside name' },
	{ id: 'left', label: 'Below, left' },
	{ id: 'center', label: 'Below, center' }
] as const;

export type SongPlayerPos = (typeof SONG_PLAYER_POSITIONS)[number]['id'];

const VALID_SONG_STYLES = new Set<string>(SONG_PLAYER_STYLES.map((s) => s.id));
const VALID_SONG_SIZES = new Set<string>(SONG_PLAYER_SIZES.map((s) => s.id));
const VALID_SONG_POS = new Set<string>(SONG_PLAYER_POSITIONS.map((s) => s.id));

/** A dragged player's spot, both numbers 0–1, or nothing. */
export function songSpot(x: unknown, y: unknown): { x: number; y: number } | Record<string, never> {
	const nx = Number(x);
	const ny = Number(y);
	if (x === undefined || y === undefined || !Number.isFinite(nx) || !Number.isFinite(ny)) return {};
	const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
	return { x: clamp(nx), y: clamp(ny) };
}

/** Theme songs longer than this aren't used, so nobody's song fills a friend's computer (owner, 2026-12-10). */
export const SONG_MAX_SECONDS = 10 * 60;

/** Where a song starts, in whole seconds, or nothing when it starts at the beginning. */
export function songStart(start: unknown): { start: number } | Record<string, never> {
	const n = Math.round(Number(start));
	if (!Number.isFinite(n) || n <= 0) return {};
	return { start: Math.min(SONG_MAX_SECONDS, n) };
}

export const BANNER_SIZES = [
	{ id: 'compact', label: 'Compact' },
	{ id: 'medium', label: 'Medium' },
	{ id: 'large', label: 'Large' },
	{ id: 'tall', label: 'Tall' }
] as const;

export type BannerSize = (typeof BANNER_SIZES)[number]['id'];

export function readBannerSize(v: unknown): BannerSize | undefined {
	return v === 'compact' || v === 'large' || v === 'tall' ? v : undefined;
}

export const NO_STYLE: NameStyle = { font: '', effect: 'solid', colors: [] };

/** Fonts a name can have. `google` is the family as Google Fonts spells it, with the weight wanted. */
export const FONTS: { id: string; label: string; family: string; google: string }[] = [
	{ id: '', label: 'Normal', family: '', google: '' },
	{ id: 'fraunces', label: 'Serif', family: "'Fraunces', serif", google: 'Fraunces:wght@600' },
	{ id: 'fredoka', label: 'Rounded', family: "'Fredoka', sans-serif", google: 'Fredoka:wght@600' },
	{ id: 'bungee', label: 'Bold', family: "'Bungee', sans-serif", google: 'Bungee' },
	{ id: 'orbitron', label: 'Future', family: "'Orbitron', sans-serif", google: 'Orbitron:wght@700' },
	{ id: 'pacifico', label: 'Script', family: "'Pacifico', cursive", google: 'Pacifico' },
	{ id: 'caveat', label: 'Handwritten', family: "'Caveat', cursive", google: 'Caveat:wght@700' },
	{ id: 'marker', label: 'Marker', family: "'Permanent Marker', cursive", google: 'Permanent+Marker' },
	{ id: 'cinzel', label: 'Classic', family: "'Cinzel', serif", google: 'Cinzel:wght@700' },
	{ id: 'gothic', label: 'Gothic', family: "'UnifrakturMaguntia', serif", google: 'UnifrakturMaguntia' },
	{ id: 'pixel', label: 'Pixel', family: "'Press Start 2P', monospace", google: 'Press+Start+2P' },
	{ id: 'mono', label: 'Typewriter', family: "'Special Elite', monospace", google: 'Special+Elite' }
];

/** Ready-made color pairs for a gradient (any two colors can be picked as well). */
export const GRADIENTS: [string, string][] = [
	['#ff7eb3', '#7afcff'],
	['#f6d365', '#fda085'],
	['#a18cd1', '#fbc2eb'],
	['#43e97b', '#38f9d7'],
	['#fa709a', '#fee140'],
	['#30cfd0', '#8b5cf6'],
	['#ff512f', '#dd2476'],
	['#e0e0e0', '#7f8c8d']
];

const HEX = /^#[0-9a-f]{6}$/i;
export const SHIMMER_SPEED_MIN = 0.5;
export const SHIMMER_SPEED_MAX = 3;

export function clampShimmerSpeed(v: unknown): number | undefined {
	if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
	const clamped = Math.round(Math.min(SHIMMER_SPEED_MAX, Math.max(SHIMMER_SPEED_MIN, v)) * 100) / 100;
	return clamped === 1 ? undefined : clamped;
}

/** Whatever came from the server or a form, as a NameStyle (anything odd is left out). */
export function readNameStyle(value: unknown): NameStyle {
	let v = value;
	if (typeof v === 'string') {
		try {
			v = JSON.parse(v);
		} catch {
			return { ...NO_STYLE };
		}
	}
	const o = (v && typeof v === 'object' ? v : {}) as Partial<NameStyle>;
	const effect = o.effect === 'gradient' || o.effect === 'glow' ? o.effect : 'solid';
	const colors = (Array.isArray(o.colors) ? o.colors : []).filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, 2);
	const font = typeof o.font === 'string' && FONTS.some((f) => f.id === o.font) ? o.font : '';
	const style: NameStyle = { font, effect, colors };
	if (o.glow === true || effect === 'glow') style.glow = true;
	if (o.shimmer === true) {
		style.shimmer = true;
		const speed = clampShimmerSpeed(o.shimmerSpeed);
		if (speed !== undefined) style.shimmerSpeed = speed;
	}
	if (o.outline === 'dark' || o.outline === 'light') style.outline = o.outline;
	const bannerSize = readBannerSize(o.bannerSize);
	if (bannerSize) style.bannerSize = bannerSize;
	if (typeof o.bannerDim === 'number' && Number.isFinite(o.bannerDim)) {
		style.bannerDim = Math.round(Math.min(85, Math.max(0, o.bannerDim)));
	}
	if (o.bannerFlat === true) style.bannerFlat = true;
	if (o.bannerFill === true) style.bannerFill = true;
	const panel = panelFrom(o.panel);
	if (panel) style.panel = panel;
	const pageBg = pageBgFrom(o.pageBg, true);
	if (pageBg) style.pageBg = pageBg;
	if (o.bannerFit && typeof o.bannerFit === 'object') {
		const fx = Number(o.bannerFit.x);
		const fy = Number(o.bannerFit.y);
		const fz = Number(o.bannerFit.zoom);
		if (Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) {
			style.bannerFit = {
				x: Math.round(Math.min(100, Math.max(0, fx)) * 10) / 10,
				y: Math.round(Math.min(100, Math.max(0, fy)) * 10) / 10,
				zoom: Math.round(Math.min(3, Math.max(1, fz)) * 100) / 100
			};
		}
	}
	if (o.profileSong && typeof o.profileSong === 'object') {
		const yt = typeof o.profileSong.youtubeId === 'string' && /^[\w-]{6,20}$/.test(o.profileSong.youtubeId) ? o.profileSong.youtubeId : undefined;
		const prev = typeof o.profileSong.previewUrl === 'string' && /^https:\/\//i.test(o.profileSong.previewUrl) ? o.profileSong.previewUrl.slice(0, 500) : undefined;
		if (yt || prev) {
			const rawStyle = (o.profileSong.style as string | undefined) === 'glow' ? 'cassette' : o.profileSong.style;
			const ps = typeof rawStyle === 'string' && VALID_SONG_STYLES.has(rawStyle) ? (rawStyle as SongPlayerStyle) : undefined;
			const psz = typeof o.profileSong.size === 'string' && VALID_SONG_SIZES.has(o.profileSong.size) ? (o.profileSong.size as SongPlayerSize) : undefined;
			const ppos = typeof o.profileSong.pos === 'string' && VALID_SONG_POS.has(o.profileSong.pos) ? (o.profileSong.pos as SongPlayerPos) : undefined;
			style.profileSong = {
				title: String(o.profileSong.title ?? '').slice(0, 120),
				artist: String(o.profileSong.artist ?? '').slice(0, 120),
				...(yt ? { youtubeId: yt } : {}),
				...(prev ? { previewUrl: prev } : {}),
				...(typeof o.profileSong.art === 'string' && /^https:\/\//i.test(o.profileSong.art) ? { art: o.profileSong.art.slice(0, 500) } : {}),
				...(ps ? { style: ps } : {}),
				...(psz ? { size: psz } : {}),
				...(ppos ? { pos: ppos } : {}),
				...songSpot(o.profileSong.x, o.profileSong.y),
				...songStart(o.profileSong.start),
				...(typeof o.profileSong.color === 'string' && HEX.test(o.profileSong.color) ? { color: o.profileSong.color.toLowerCase() } : {})
			};
		}
	}
	if (o.appLook && typeof o.appLook === 'object') {
		const al = o.appLook;
		const clean: NonNullable<NameStyle['appLook']> = {};
		if (typeof al.theme === 'string' && al.theme.length <= 24) clean.theme = al.theme;
		if (typeof al.accent === 'string' && HEX.test(al.accent)) clean.accent = al.accent.toLowerCase();
		if (al.customTheme && typeof al.customTheme === 'object') clean.customTheme = al.customTheme;
		if (al.look && typeof al.look === 'object') clean.look = al.look;
		if (typeof al.titleBar === 'boolean') clean.titleBar = al.titleBar;
		if (typeof al.titleBarColor === 'string' && HEX.test(al.titleBarColor)) clean.titleBarColor = al.titleBarColor.toLowerCase();
		// Their background and logo (src/lib/lookPictures.ts).
		const background = sharedBackgroundFrom(al.background);
		if (background) clean.background = background;
		const logo = sharedLogoFrom(al.logo);
		if (logo) clean.logo = logo;
		// They turned off "Let friends try my look": nothing else comes with it.
		if (al.closed === true) style.appLook = { closed: true };
		else if (Object.keys(clean).length) style.appLook = clean;
	}
	return style;
}

/**
 * Saved so an older Catalog shows the nearest it can: one color lit up is still `glow`, a gradient
 * stays `gradient` (it just shows it without the extras).
 */
export function nameStyleToSave(s: NameStyle): NameStyle {
	const effect = s.effect === 'gradient' ? 'gradient' : s.glow ? 'glow' : 'solid';
	const speed = s.shimmer ? clampShimmerSpeed(s.shimmerSpeed) : undefined;
	const bannerSize = readBannerSize(s.bannerSize);
	const bannerDim = typeof s.bannerDim === 'number' && Number.isFinite(s.bannerDim) && Math.round(s.bannerDim) !== 45
		? Math.round(Math.min(85, Math.max(0, s.bannerDim)))
		: undefined;
	const bannerFit = s.bannerFit && (s.bannerFit.x !== 50 || s.bannerFit.y !== 50 || s.bannerFit.zoom !== 1)
		? {
			x: Math.round(Math.min(100, Math.max(0, s.bannerFit.x)) * 10) / 10,
			y: Math.round(Math.min(100, Math.max(0, s.bannerFit.y)) * 10) / 10,
			zoom: Math.round(Math.min(3, Math.max(1, s.bannerFit.zoom)) * 100) / 100
		}
		: undefined;
	return {
		font: s.font,
		effect,
		colors: s.colors,
		...(s.glow ? { glow: true } : {}),
		...(s.shimmer ? { shimmer: true } : {}),
		...(speed !== undefined ? { shimmerSpeed: speed } : {}),
		...(s.outline === 'dark' || s.outline === 'light' ? { outline: s.outline } : {}),
		...(bannerSize ? { bannerSize } : {}),
		...(bannerDim !== undefined ? { bannerDim } : {}),
		...(bannerFit ? { bannerFit } : {}),
		...(s.bannerFlat ? { bannerFlat: true } : {}),
		...(s.bannerFill ? { bannerFill: true } : {}),
		...(panelFrom(s.panel) ? { panel: panelFrom(s.panel) } : {}),
		// (Its picture on this computer stays here: friends get the meeting point's copy.)
		...(s.pageBg ? { pageBg: pageBgFrom(s.pageBg, false, false) } : {}),
		...(s.profileSong && (s.profileSong.youtubeId || s.profileSong.previewUrl) ? { profileSong: s.profileSong } : {}),
		...(s.appLook && Object.keys(s.appLook).length ? { appLook: s.appLook } : {})
	};
}

/** The inline style for a name drawn with `s`. */
export function nameCss(s: NameStyle): string {
	const parts: string[] = [];
	const font = FONTS.find((f) => f.id === s.font);
	if (font?.family) parts.push(`font-family: ${font.family}`);
	const [a, b] = s.colors;
	const filters: string[] = [];
	if (a) {
		const gradient = s.effect === 'gradient';
		if (gradient || s.shimmer) {
			// Drawn across the letters themselves. A shine is a light band in the colors, moved along.
			const colors = gradient ? `${a}, ${b ?? a}` : `${a}, ${a}`;
			const image = s.shimmer
				? `linear-gradient(100deg, ${colors.split(', ')[0]} 0%, ${colors.split(', ')[1]} 40%, color-mix(in srgb, ${b ?? a} 35%, white) 50%, ${colors.split(', ')[1]} 60%, ${colors.split(', ')[0]} 100%)`
				: `linear-gradient(90deg, ${colors})`;
			parts.push(
				`background-image: ${image}`,
				'-webkit-background-clip: text',
				'background-clip: text',
				'color: transparent',
				'-webkit-text-fill-color: transparent'
			);
			if (s.shimmer) {
				const speed = clampShimmerSpeed(s.shimmerSpeed) ?? 1;
				const secs = (3.5 / speed).toFixed(2);
				parts.push('background-size: 250% 100%', `animation: name-shimmer ${secs}s ease-in-out infinite`);
			}
		} else {
			parts.push(`color: ${a}`);
		}
		// A glow as a shadow of the drawn letters (a text-shadow would show through a gradient's
		// see-through letters and muddy it): the first color, and the second for a gradient.
		if (s.glow) filters.push(`drop-shadow(0 0 4px ${a}) drop-shadow(0 0 10px color-mix(in srgb, ${b ?? a} 70%, transparent))`);
	}
	// A contrasting edge for busy banners and backgrounds.
	if (s.outline === 'dark') filters.push('drop-shadow(0 0 1px rgb(0 0 0 / 95%)) drop-shadow(0 0 3px rgb(0 0 0 / 80%))');
	else if (s.outline === 'light') filters.push('drop-shadow(0 0 1px rgb(255 255 255 / 95%)) drop-shadow(0 0 3px rgb(255 255 255 / 80%))');
	if (filters.length) parts.push(`filter: ${filters.join(' ')}`);
	return parts.join('; ');
}

/** Whether a name's chosen colours are dark (so friend cards can give them a light edge). */
export function nameIsDark(s: NameStyle): boolean {
	if (!s.colors.length) return false;
	let total = 0;
	for (const hex of s.colors.slice(0, 2)) {
		const n = parseInt(hex.slice(1), 16);
		const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
		total += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
	}
	return total / Math.min(s.colors.length, 2) < 0.42;
}

/** The Google Fonts stylesheet for one font id, or '' for the normal one. */
export function fontHref(id: string): string {
	const font = FONTS.find((f) => f.id === id);
	return font?.google ? `https://fonts.googleapis.com/css2?family=${font.google}&display=swap` : '';
}

/** Loads a font's stylesheet once (a <link> in the page's head). */
export function loadFont(id: string): void {
	if (typeof document === 'undefined') return;
	const href = fontHref(id);
	if (!href || document.head.querySelector(`link[data-name-font="${id}"]`)) return;
	const link = document.createElement('link');
	link.rel = 'stylesheet';
	link.href = href;
	link.dataset.nameFont = id;
	document.head.appendChild(link);
}
