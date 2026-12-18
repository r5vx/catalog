/**
 * How Catalog looks beyond its colours (Settings → Personalization → Text and shape): the fonts for
 * headings and for everything else, the text size, how round corners are, how big posters are,
 * and whether things move. Kept as JSON in the `look` setting. The server puts it on every page's
 * <html> (hooks.server.ts), so it never flashes the default first; Personalization puts it on the
 * page at once while choosing (applyLook).
 *
 * Fonts other than the computer's own come from Google Fonts, loaded only when picked; with no
 * internet the computer's own font stands in. Headings use the body font unless another is picked.
 */

export type Look = {
	heading: string;
	body: string;
	/** Text size, percent of the usual. */
	text: number;
	corners: string;
	/** Status badge shape on library cards: match corners ('square') or pill ('pill'). */
	badges: 'square' | 'pill';
	/** Poster size, percent of the usual. */
	posters: number;
	motion: 'full' | 'reduced';
};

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

export const DEFAULT_LOOK: Look = { heading: '', body: '', text: 100, corners: '', badges: 'square', posters: 100, motion: 'full' };

/** The saved setting, every part checked; anything unknown is the usual. */
export function readLook(saved: string | undefined): Look {
	let parsed: Record<string, unknown> = {};
	try {
		parsed = JSON.parse(saved || '{}') ?? {};
	} catch {
		parsed = {};
	}
	const font = (value: unknown) => (FONTS.some((f) => f.value === value) ? (value as string) : '');
	return {
		heading: font(parsed.heading),
		body: font(parsed.body),
		text: TEXT_SIZES.some((s) => s.value === parsed.text) ? (parsed.text as number) : 100,
		corners: CORNERS.some((c) => c.value === parsed.corners) ? (parsed.corners as string) : '',
		badges: parsed.badges === 'pill' ? 'pill' : 'square',
		posters: POSTER_SIZES.some((s) => s.value === parsed.posters) ? (parsed.posters as number) : 100,
		motion: parsed.motion === 'reduced' ? 'reduced' : 'full'
	};
}

/** CSS custom properties for <html>'s style ('' when everything is the usual). */
export function lookCss(look: Look): string {
	const parts: string[] = [];
	const heading = FONTS.find((f) => f.value === look.heading)?.stack;
	const body = FONTS.find((f) => f.value === look.body)?.stack;
	if (heading) parts.push(`--display: ${heading}`);
	if (body) parts.push(`--body: ${body}`);
	if (look.text !== 100) parts.push(`--text-scale: ${look.text / 100}`);
	const corners = CORNERS.find((c) => c.value === look.corners);
	if (corners && corners.value) parts.push(`--radius: ${corners.radius}px`, `--radius-sm: ${corners.small}px`, `--radius-scale: ${corners.radius / 6}`);
	if (look.badges === 'pill') parts.push('--pill-radius: 999px');
	if (look.posters !== 100) parts.push(`--poster-scale: ${look.posters / 100}`);
	return parts.join('; ');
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
}
