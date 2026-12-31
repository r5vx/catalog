/**
 * How Catalog looks beyond its colours (Settings → Personalization → Text and shape): the fonts for
 * headings and for everything else, the text size, how round corners are, how big posters are,
 * and whether things move. Kept as JSON in the `look` setting. The server puts it on every page's
 * <html> (hooks.server.ts), so it never flashes the default first; Personalization puts it on the
 * page at once while choosing (applyLook).
 *
 * Fonts other than the computer's own come from Google Fonts, as Fraunces (the default headings)
 * already does; with no internet the computer's own font stands in.
 */

export type Look = {
	heading: string;
	body: string;
	/** Font files added in Settings → Personalization, kept on this computer. */
	customFonts?: CustomFont[];
	/** Text size, percent of the usual. */
	text: number;
	corners: string;
	/** Status badge shape on library cards: match corners ('square') or pill ('pill'). */
	badges: 'square' | 'pill';
	/** Poster size, percent of the usual. */
	posters: number;
	motion: 'full' | 'reduced';
};

export type CustomFont = { id: string; label: string; file: string };

/** A picked Playbill upload is `custom:<id>` in the heading or body field. */
export const customFontValue = (id: string) => `custom:${id}`;
const CUSTOM_FONT_PREFIX = 'custom:';

/** `google`: the family as Google Fonts names it (loaded only when picked). */
export const FONTS: { value: string; label: string; stack: string; google?: string }[] = [
	{ value: '', label: 'Catalog', stack: '' },
	{ value: 'system', label: "Your computer's", stack: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" },
	{ value: 'inter', label: 'Inter', stack: "'Inter', system-ui, sans-serif", google: 'Inter:wght@400;500;600;700' },
	{ value: 'nunito', label: 'Nunito (rounded)', stack: "'Nunito', system-ui, sans-serif", google: 'Nunito:wght@400;600;700' },
	{ value: 'poppins', label: 'Poppins', stack: "'Poppins', system-ui, sans-serif", google: 'Poppins:wght@400;500;600;700' },
	{ value: 'grotesk', label: 'Space Grotesk', stack: "'Space Grotesk', system-ui, sans-serif", google: 'Space+Grotesk:wght@400;500;600;700' },
	{ value: 'outfit', label: 'Outfit', stack: "'Outfit', system-ui, sans-serif", google: 'Outfit:wght@400;500;600;700' },
	{ value: 'fraunces', label: 'Fraunces', stack: "'Fraunces', Georgia, serif", google: 'Fraunces:opsz,wght@9..144,400;9..144,600' },
	{ value: 'lora', label: 'Lora', stack: "'Lora', Georgia, serif", google: 'Lora:wght@400;500;600;700' },
	{ value: 'playfair', label: 'Playfair Display', stack: "'Playfair Display', Georgia, serif", google: 'Playfair+Display:wght@400;600;700' },
	{ value: 'merriweather', label: 'Merriweather', stack: "'Merriweather', Georgia, serif", google: 'Merriweather:wght@400;700' },
	{ value: 'georgia', label: 'Georgia', stack: "Georgia, 'Times New Roman', serif" },
	{ value: 'bebas', label: 'Bebas Neue (tall capitals)', stack: "'Bebas Neue', Impact, sans-serif", google: 'Bebas+Neue' },
	{ value: 'mono', label: 'JetBrains Mono', stack: "'JetBrains Mono', ui-monospace, Consolas, monospace", google: 'JetBrains+Mono:wght@400;500;700' }
];

export const TEXT_SIZES = [
	{ value: 90, label: 'Small' },
	{ value: 100, label: 'Normal' },
	{ value: 110, label: 'Large' },
	{ value: 120, label: 'Larger' },
	{ value: 135, label: 'Largest' }
];

/** Corner radius for boxes and buttons, and the small one for tags. */
export const CORNERS: { value: string; label: string; radius: number; small: number }[] = [
	{ value: 'square', label: 'Square', radius: 0, small: 0 },
	{ value: '', label: 'Soft', radius: 6, small: 3 },
	{ value: 'round', label: 'Round', radius: 12, small: 6 },
	{ value: 'rounder', label: 'Very round', radius: 20, small: 10 }
];

export const POSTER_SIZES = [
	{ value: 80, label: 'Small' },
	{ value: 100, label: 'Normal' },
	{ value: 125, label: 'Large' },
	{ value: 150, label: 'Huge' }
];

export const DEFAULT_LOOK: Look = { heading: '', body: '', text: 100, corners: '', badges: 'square', posters: 100, motion: 'full', customFonts: [] };

/** The saved setting, every part checked; anything unknown is the usual. */
export function readLook(saved: string | undefined): Look {
	let parsed: Record<string, unknown> = {};
	try {
		parsed = JSON.parse(saved || '{}') ?? {};
	} catch {
		parsed = {};
	}
	// Font files the person added here. Keep only the shape this app writes: a random id,
	// a short label and its own basename in /fonts. Anything else is ignored.
	const customFonts: CustomFont[] = [];
	const seenFont = new Set<string>();
	for (const item of Array.isArray(parsed.customFonts) ? parsed.customFonts : []) {
		if (customFonts.length >= 24 || !item || typeof item !== 'object') break;
		const one = item as Record<string, unknown>;
		const id = typeof one.id === 'string' ? one.id : '';
		const file = typeof one.file === 'string' ? one.file : '';
		if (!/^[a-f0-9]{12}$/.test(id) || seenFont.has(id) || !new RegExp(`^${id}\\.(ttf|otf|woff|woff2)$`).test(file)) continue;
		const label = (typeof one.label === 'string' ? one.label : '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || 'Custom font';
		seenFont.add(id);
		customFonts.push({ id, label, file });
	}
	const font = (value: unknown) =>
		FONTS.some((f) => f.value === value) ||
		(typeof value === 'string' &&
			value.startsWith(CUSTOM_FONT_PREFIX) &&
			customFonts.some((f) => customFontValue(f.id) === value))
			? (value as string)
			: '';
	return {
		heading: font(parsed.heading),
		body: font(parsed.body),
		text: TEXT_SIZES.some((s) => s.value === parsed.text) ? (parsed.text as number) : 100,
		corners: CORNERS.some((c) => c.value === parsed.corners) ? (parsed.corners as string) : '',
		badges: parsed.badges === 'pill' ? 'pill' : 'square',
		posters: POSTER_SIZES.some((s) => s.value === parsed.posters) ? (parsed.posters as number) : 100,
		motion: parsed.motion === 'reduced' ? 'reduced' : 'full',
		customFonts
	};
}

/**
 * A look from a parsed value (a friend's shared appLook.look, or session storage): every part
 * checked, anything unknown is the usual, and custom fonts are never taken from someone else.
 * Null when the value isn't an object at all.
 */
export function lookFrom(value: unknown): Look | null {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const parsed = value as Record<string, unknown>;
	const font = (raw: unknown) => (FONTS.some((f) => f.value === raw) ? (raw as string) : '');
	return {
		heading: font(parsed.heading),
		body: font(parsed.body),
		text: TEXT_SIZES.some((s) => s.value === parsed.text) ? (parsed.text as number) : 100,
		corners: CORNERS.some((c) => c.value === parsed.corners) ? (parsed.corners as string) : '',
		badges: parsed.badges === 'pill' ? 'pill' : 'square',
		posters: POSTER_SIZES.some((s) => s.value === parsed.posters) ? (parsed.posters as number) : 100,
		motion: parsed.motion === 'reduced' ? 'reduced' : 'full',
		customFonts: []
	};
}

/** CSS custom properties for <html>'s style ('' when everything is the usual). */
export function lookCss(look: Look): string {
	const parts: string[] = [];
	const stack = (value: string, heading: boolean) => {
		const known = FONTS.find((f) => f.value === value);
		if (known) return known.stack;
		if (!value?.startsWith(CUSTOM_FONT_PREFIX) || !look.customFonts?.some((f) => customFontValue(f.id) === value)) return '';
		const id = value.slice(CUSTOM_FONT_PREFIX.length);
		return `'CatalogFont${id}', ${heading ? "'Fraunces', Georgia, serif" : "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"}`;
	};
	const heading = stack(look.heading, true);
	const body = stack(look.body, false);
	if (heading) parts.push(`--display: ${heading}`);
	if (body) parts.push(`--body: ${body}`);
	if (look.text !== 100) parts.push(`--text-scale: ${look.text / 100}`);
	const corners = CORNERS.find((c) => c.value === look.corners);
	if (corners && corners.value) parts.push(`--radius: ${corners.radius}px`, `--radius-sm: ${corners.small}px`, `--radius-scale: ${corners.radius / 6}`);
	if (look.badges === 'pill') parts.push('--pill-radius: 999px');
	if (look.posters !== 100) parts.push(`--poster-scale: ${look.posters / 100}`);
	return parts.join('; ');
}

/** The @font-face rules for the custom heading and body fonts picked, if any. */
export function lookFontFaces(look: Look): string {
	const formats: Record<string, string> = { woff2: 'woff2', woff: 'woff', otf: 'opentype', ttf: 'truetype' };
	const seen = new Set<string>();
	const faces: string[] = [];
	for (const font of look.customFonts ?? []) {
		if (seen.has(font.id)) continue;
		seen.add(font.id);
		const ext = font.file.slice(font.file.lastIndexOf('.') + 1).toLowerCase();
		faces.push(`@font-face{font-family:'CatalogFont${font.id}';src:url('/fonts/${font.file}') format('${formats[ext] ?? 'truetype'}');font-display:swap}`);
	}
	return faces.join('\n');
}

/** The names lookCss can set, to take them off again. */
export const LOOK_PROPERTIES = ['--display', '--body', '--text-scale', '--radius', '--radius-sm', '--radius-scale', '--pill-radius', '--poster-scale'];

/** The Google Fonts address for the picked fonts, or null when none need loading. */
export function lookFontsUrl(look: Look): string | null {
	const families = [look.heading, look.body]
		.map((value) => FONTS.find((f) => f.value === value)?.google)
		.filter((g, i, all): g is string => Boolean(g) && all.indexOf(g) === i);
	return families.length ? `https://fonts.googleapis.com/css2?${families.map((f) => `family=${f}`).join('&')}&display=swap` : null;
}

/** A look as a friend may see it: no computer-local custom font files are sent. */
export function shareLook(look: Look): Look {
	const standard = (value: string) => (FONTS.some((f) => f.value === value) ? value : '');
	return { ...look, heading: standard(look.heading), body: standard(look.body), customFonts: [] };
}

/** Puts a look on the page now: Personalization's live preview. */
export function applyLook(look: Look): void {
	const root = document.documentElement;
	for (const name of LOOK_PROPERTIES) root.style.removeProperty(name);
	for (const part of lookCss(look).split('; ').filter(Boolean)) {
		const at = part.indexOf(':');
		root.style.setProperty(part.slice(0, at), part.slice(at + 1).trim());
	}
	if (look.motion === 'reduced') root.dataset.motion = 'reduced';
	else delete root.dataset.motion;
	const url = lookFontsUrl(look);
	let link = document.getElementById('look-fonts') as HTMLLinkElement | null;
	if (url) {
		if (!link) {
			link = document.createElement('link');
			link.id = 'look-fonts';
			link.rel = 'stylesheet';
			document.head.appendChild(link);
		}
		if (link.href !== url) link.href = url;
	} else link?.remove();

	const fontFaces = lookFontFaces(look);
	let faceStyle = document.getElementById('look-custom-fonts') as HTMLStyleElement | null;
	if (fontFaces) {
		if (!faceStyle) {
			faceStyle = document.createElement('style');
			faceStyle.id = 'look-custom-fonts';
			document.head.appendChild(faceStyle);
		}
		faceStyle.textContent = fontFaces;
	} else faceStyle?.remove();
}
