/**
 * Browse's sections and the two content switches that hide manga or anime across Catalog.
 * Kept apart from the server settings so screens can share the same names and order.
 */
export const BROWSE_TABS = [
	{ value: '', label: 'Everything' },
	{ value: 'movies', label: 'Movies' },
	{ value: 'tv', label: 'TV Shows' },
	{ value: 'anime', label: 'Anime' },
	{ value: 'comics', label: 'Manga & Webtoons' },
	{ value: 'actors', label: 'Actors' }
] as const;

/** Tabs that can be hidden. Everything stays as the way back to the whole of Browse. */
export const BROWSE_SECTIONS = ['movies', 'tv', 'anime', 'comics', 'actors'] as const;
export type BrowseSection = (typeof BROWSE_SECTIONS)[number];

export function isBrowseSection(value: unknown): value is BrowseSection {
	return typeof value === 'string' && (BROWSE_SECTIONS as readonly string[]).includes(value);
}

export function browseSectionName(value: string): string {
	return BROWSE_TABS.find((tab) => tab.value === value)?.label ?? value;
}

/** Sections hidden by the settings: chosen ones, plus manga/anime when they're hidden everywhere. */
export function hiddenBrowseSections(hidden: readonly string[], hideManga: boolean, hideAnime: boolean): BrowseSection[] {
	const out = new Set<BrowseSection>();
	for (const key of hidden) if (isBrowseSection(key)) out.add(key);
	if (hideManga) out.add('comics');
	if (hideAnime) out.add('anime');
	return [...out];
}
