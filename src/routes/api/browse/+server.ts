import { json } from '@sveltejs/kit';
import { browsePage, BROWSE_CATEGORIES, peopleByRoleTmdb, type BrowseMode, type BrowseFilters, type PersonRoleFilter } from '$lib/server/metadata';
import { existingSourceKeysWithIds } from '$lib/server/db/queries';
import { watchRegion } from '$lib/server/metadata/providers';
import { addonListPage, isAddonShelf } from '$lib/server/sources/addons';
import { comicBrowsePage, comicFilters, mangaForEverything } from '$lib/server/comicsBrowse';
import { readSettings } from '$lib/server/settings';
import { parseMediaFilters } from '$lib/server/browseFilters';
import { hiddenBrowseSections } from '$lib/browseSections';
import { browseSeen, filterSeenManga, filterSeenTitles } from '$lib/server/browseSeen';
import type { RequestHandler } from './$types';

const VALID_SORTS = ['vote_count', 'vote_average', 'popularity', 'release_date_desc', 'release_date_asc'];

export const GET: RequestHandler = async ({ url }) => {
	const category = url.searchParams.get('cat') ?? '';
	const mode: BrowseMode = url.searchParams.get('mode') === 'popular' ? 'popular' : 'trending';
	const page = Math.min(Math.max(Number(url.searchParams.get('page')) || 1, 1), 500);
	const settings = readSettings();
	const hideManga = settings.hideManga === '1';
	const hideAnime = settings.hideAnime === '1';
	const hidden = new Set<string>(hiddenBrowseSections((settings.hiddenBrowse ?? '').split(',').filter(Boolean), hideManga, hideAnime));
	const seen = browseSeen();

	if (category === 'comics') {
		if (hidden.has('comics')) return json({ results: [], page, owned: [] });
		const results = await comicBrowsePage(comicFilters(url), { quick: url.searchParams.get('quick') === '1' });
		return results ? json({ ...results, results: filterSeenManga(results.results, seen) }) : json({ message: "Couldn't load manga & webtoons." }, { status: 502 });
	}

	if (category === 'actors') {
		const roleRaw = url.searchParams.get('role') ?? '';
		const actorSort = url.searchParams.get('sort') === 'popular' ? 'popular' : 'trending';
		const actorLang = url.searchParams.get('lang') ?? '';
		const validRoles: PersonRoleFilter[] = ['live', 'voice', 'directing', 'writing'];
		const hasFilter = validRoles.includes(roleRaw as PersonRoleFilter) || actorSort === 'popular' || Boolean(actorLang);
		// Unfiltered pages continue the same recent-trending actor ranking the first page showed.
		const people = await peopleByRoleTmdb((validRoles.includes(roleRaw as PersonRoleFilter) ? roleRaw : 'all') as PersonRoleFilter, page, actorSort, actorLang);
		return json({ people, page, next: people.length > 0 && page < (hasFilter ? 10 : 50) });
	}

	// A Stremio addon list's next page (sources/addons.ts); 502 leaves Show more to try again.
	if (isAddonShelf(category)) {
		const results = await addonListPage(category, page);
		if (results === null) return json({ results: [], page, owned: [] }, { status: 502 });
		const visible = results.filter((item) => !hidden.has(item.categorySlug));
		return json({ results: filterSeenTitles(visible, seen), page, owned: existingSourceKeysWithIds(), next: results.length > 0 });
	}

	if (category !== 'manga' && !BROWSE_CATEGORIES.includes(category as (typeof BROWSE_CATEGORIES)[number])) {
		return json({ results: [], page, owned: [] });
	}

	const { filters } = parseMediaFilters(url, category);

	// The manga among Everything's films and shows, under their filters (the tab of its own is `comics`).
	if (category === 'manga') {
		if (hidden.has('comics')) return json({ results: [], page, owned: [] });
		const results = await mangaForEverything(mode, page, filters);
		return results ? json({ ...results, results: filterSeenManga(results.results, seen) }) : json({ message: "Couldn't load manga & webtoons." }, { status: 502 });
	}

	if ((category === 'movies' || category === 'tv' || category === 'anime') && hidden.has(category)) return json({ results: [], page, owned: [] });
	const raw = await browsePage(category, mode, page, watchRegion(), filters);
	return json({
		results: filterSeenTitles(raw, seen),
		page,
		owned: existingSourceKeysWithIds(),
		next: raw.length > 0
	});
};
