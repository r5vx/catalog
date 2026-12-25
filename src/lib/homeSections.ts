/**
 * Home's sections that can be hidden (right-click a section's heading, or Settings →
 * Personalization → Home), kept in the `hiddenHome` setting by these keys.
 */
export const HOME_SECTIONS = [
	{ key: 'continue', label: 'Continue watching' },
	{ key: 'reading', label: 'Continue reading' },
	{ key: 'comics', label: 'Trending Manga & Webtoons' },
	{ key: 'watchlist', label: 'From your Want to watch list' },
	{ key: 'yours', label: 'Updates' },
	{ key: 'popular', label: 'Popular right now' },
	{ key: 'streaming', label: 'New movies to stream' },
	{ key: 'shows', label: 'New shows and seasons' },
	{ key: 'cinemas', label: 'Movies in cinemas' },
	{ key: 'anime', label: 'Anime this week' }
] as const;

export const homeSectionName = (key: string) => HOME_SECTIONS.find((s) => s.key === key)?.label ?? key;

/** What the Home hero slideshow cycles through (kept in `homeHero`). */
export const HOME_HERO_MODES = [
	{ key: 'all', label: 'Everything (mix)' },
	{ key: 'anime', label: 'Anime only' },
	{ key: 'comics', label: 'Manga & Webtoons only' },
	{ key: 'movies', label: 'Movies only' },
	{ key: 'shows', label: 'TV shows only' },
	{ key: 'cinemas', label: 'In cinemas only' },
	{ key: 'streaming', label: 'New to stream only' }
] as const;

export type HomeHeroMode = (typeof HOME_HERO_MODES)[number]['key'];

export const isHomeHeroMode = (value: unknown): value is HomeHeroMode =>
	typeof value === 'string' && HOME_HERO_MODES.some((m) => m.key === value);

export const homeHeroLabel = (key: string) => HOME_HERO_MODES.find((m) => m.key === key)?.label ?? 'Everything (mix)';

/** How tall the Home hero slideshow is (kept in `homeHeroSize`). */
export const HOME_HERO_SIZES = [
	{ key: 'compact', label: 'Compact' },
	{ key: 'medium', label: 'Medium' },
	{ key: 'large', label: 'Large' },
	{ key: 'full', label: 'Full screen' },
	{ key: 'fade', label: 'Fade in' }
] as const;

export type HomeHeroSize = (typeof HOME_HERO_SIZES)[number]['key'];

export const TITLE_BACKDROP_SIZES = [
	{ key: 'compact', label: 'Compact' },
	{ key: 'medium', label: 'Medium' },
	{ key: 'large', label: 'Large' },
	{ key: 'full', label: 'Full screen' }
] as const;

export type TitleBackdropSize = (typeof TITLE_BACKDROP_SIZES)[number]['key'];

export const isHomeHeroSize = (value: unknown): value is HomeHeroSize =>
	typeof value === 'string' && HOME_HERO_SIZES.some((s) => s.key === value);
