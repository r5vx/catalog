import { readSettings, type Settings } from './settings';

/**
 * The two "Hide everywhere" content switches from Settings → Personalization.
 * Server pages and APIs use this so manga/anime never leave listings, search, feeds or recommendations.
 */
export type ContentVisibility = { hideManga: boolean; hideAnime: boolean };

export function contentVisibility(settings: Settings = readSettings()): ContentVisibility {
	return { hideManga: settings.hideManga === '1', hideAnime: settings.hideAnime === '1' };
}

/** Categories left visible in tabs, counts and pickers. */
export function visibleCategories<T extends { slug: string }>(categories: T[], hideAnime: boolean): T[] {
	return hideAnime ? categories.filter((category) => category.slug !== 'anime') : categories;
}

/** Category ids whose entries and counts must be left out. */
export function hiddenCategoryIds(categories: { id: number; slug: string }[], hideAnime: boolean): Set<number> {
	return new Set(hideAnime ? categories.filter((category) => category.slug === 'anime').map((category) => category.id) : []);
}

/** Copies `counts` with hidden categories set to 0. */
export function visibleCounts(counts: Record<number, number>, hiddenIds: Set<number>): Record<number, number> {
	const out = { ...counts };
	for (const id of hiddenIds) delete out[id];
	return out;
}

/** True when a search result / title key says anime. */
export function isAnimeSlug(slug?: string | null): boolean {
	return slug === 'anime';
}
