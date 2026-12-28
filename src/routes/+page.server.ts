import { listCategories, listEntries, countsByCategory, completedByCategory as completedByCategoryCounts, recentlyWatchedPosters, sharedCatalogCount, listSharedCatalogs } from '$lib/server/db/queries';
import { libraryTitles } from '$lib/server/db/people';
import { friendsSnapshot, onlineConnected } from '$lib/server/online';
import { countNotes } from '$lib/server/db/notes';
import { withNextAir } from '$lib/server/nextAirs';
import { mangaLibraryEntries } from '$lib/server/mangaProgress';
import { anyTags, tagsById } from '$lib/server/db/tags';
import { SORTS, KEPT_FILTERS } from '$lib/constants';
import { readSettings } from '$lib/server/settings';
import { redirect } from '@sveltejs/kit';
import { currentProfile, MAIN_PROFILE, TV_REMEMBER_COOKIE } from '$lib/server/profile';
import { nameMatches, nameRank } from '$lib/searchKey';
import type { EntryCard } from '$lib/server/db/types';
import { savedView } from '$lib/server/libraryView';
import { wrappedOffer } from '$lib/server/wrapped';
import { hiddenTokensFor } from '$lib/server/online';
import { hiddenCategoryIds, visibleCategories, visibleCounts } from '$lib/server/contentVisibility';
import { visibleFriendActivity, visibleWatching } from '$lib/server/friendVisibility';
import type { PageServerLoad } from './$types';

/**
 * Status, sort, tags and years stay as you last set them, even after closing the app.
 * Whatever the address says wins; anything it leaves out comes from last time. Clearing one
 * puts it in the address empty ("status="), so it clears for good.
 *
 * Remembered by the page once it's really been opened (`remember`), not here: this also runs
 * when a link to the library is only pointed at (the app loads a page ahead on hover), and
 * pointing at a studio's chip on Dungeon Meshi's page filtered the library by "Ultra Super
 * Pictures" (2026-10-23).
 */
function keptView(url: URL): { view: URLSearchParams; remember: string | null } {
	// What's remembered is the library's. On someone else's own list only their address counts: with Want
	// to watch picked on the computer, a family phone showed only that of its own list, with no way to clear it.
	if (currentProfile() !== MAIN_PROFILE) return { view: url.searchParams, remember: null };
	const saved = savedView();
	const view = new URLSearchParams();
	let changed = false;
	for (const key of KEPT_FILTERS) {
		const from = url.searchParams.has(key) ? url.searchParams : saved;
		if (from === url.searchParams) changed = true;
		for (const value of from.getAll(key)) if (value) view.append(key, value);
	}
	return { view, remember: changed && view.toString() !== saved.toString() ? view.toString() : null };
}

/** The sorts someone's own list has something for (libraryTable.ts). */
const OWN_LIST_SORTS: string[] = ['updated', 'title', 'year', 'oldest'];

/** Each sort's value on a card (the columns listEntries sorts by). Manga have no scores of their own. */
const SORT_FIELD = {
	created_at: 'createdAt',
	updated_at: 'updatedAt',
	rating: 'rating',
	rewatches: 'rewatches',
	finished_on: 'finishedOn',
	external_rating: 'externalRating',
	imdb_rating: 'imdbRating',
	rt_score: 'rtScore',
	metascore: 'metascore',
	external_votes: 'externalVotes',
	title: 'title',
	year: 'year',
	box_office: 'boxOffice',
	runtime_minutes: 'runtimeMinutes'
} as const satisfies Record<(typeof SORTS)[number]['column'], keyof EntryCard>;

/**
 * The library and its manga in one order: by the sort picked, anything without that value last, ties
 * by title (as listEntries orders the library). Until 2026-12-12 only title, year and the two dates
 * were known here, so My rating, IMDb, Box office and five more all came out as Recently added.
 */
function inOrder(cards: EntryCard[], sort: (typeof SORTS)[number]): EntryCard[] {
	const field = SORT_FIELD[sort.column];
	const direction = (sort.dir as string) === 'asc' ? 1 : -1;
	const titles = new Intl.Collator(undefined, { numeric: true });
	return cards.sort((a, b) => {
		const x = a[field] ?? null;
		const y = b[field] ?? null;
		if (x === null || y === null) return Number(x === null) - Number(y === null) || titles.compare(a.title, b.title);
		const order = field === 'title' ? titles.compare(a.title, b.title) : x < y ? -1 : x > y ? 1 : 0;
		return order * direction || titles.compare(a.title, b.title);
	});
}

export const load: PageServerLoad = async ({ url, request, isDataRequest, cookies }) => {
	// The TV app opens the TV layout (big rows for the remote) unless it's been switched off.
	// It starts at "Who's watching?", every time the TV app opens (like Netflix), unless this TV
	// remembers its profile (picked there with "Remember this profile on this TV").
	if (/CatalogTV\//.test(request.headers.get('user-agent') ?? '') && readSettings().tvLayout !== 'full') {
		const remembered = cookies.get(TV_REMEMBER_COOKIE) === '1' && cookies.get('catalog_profile') !== undefined;
		redirect(303, remembered ? (readSettings().openOn === 'library' ? '/tv' : '/tv/new') : '/tv/profiles');
	}
	if (!isDataRequest && !url.search && readSettings().openOn !== 'library') redirect(303, '/new');
	const { view, remember } = keptView(url);
	const q = (url.searchParams.get('q') ?? '').trim();
	const cat = url.searchParams.get('cat') ?? '';
	// (Its Continue watching tab until Home had it.)
	if (cat === 'watching') redirect(303, '/new');
	const status = view.get('status') ?? '';
	const ownList = currentProfile() !== MAIN_PROFILE;
	const sortKey = view.get('sort') ?? (ownList ? 'updated' : 'recent');
	const tagIds = view
		.getAll('tag')
		.map((value) => Number(value))
		.filter((value) => Number.isFinite(value) && value > 0);
	const yearFrom = Number(view.get('yearFrom')) || null;
	const yearTo = Number(view.get('yearTo')) || null;

	const sort = SORTS.find((s) => s.value === sortKey) ?? SORTS[0];

	const settings = readSettings();
	const hideManga = settings.hideManga === '1';
	const hideAnime = settings.hideAnime === '1';
	const allCategories = listCategories();
	const categories = visibleCategories(allCategories, hideAnime);
	const hiddenIds = hiddenCategoryIds(allCategories, hideAnime);
	const activeCategory = categories.find((c) => c.slug === cat);
	if ((cat === 'manga' && hideManga) || (cat === 'anime' && hideAnime)) redirect(303, '/?library=1');
	// Wrapped's card is Home's: here only for someone who opens on the library instead.
	const wrapped = readSettings().openOn === 'library' && !cat && !q ? await wrappedOffer() : null;

	const allManga = hideManga ? [] : await mangaLibraryEntries();
	const mangaItems = !hideManga && (cat === '' || cat === 'manga') && !tagIds.length
		? allManga.filter((m) =>
			nameMatches(m.title, q) &&
			(!status || m.status === status) &&
			(!yearFrom || (m.year !== null && m.year >= yearFrom)) &&
			(!yearTo || (m.year !== null && m.year <= yearTo))
		) as unknown as EntryCard[]
		: [];

	// Caught-up shows carry their next episode's air date (their card's countdown).
	const listedEntries = cat === 'friends' || cat === 'manga' ? [] : listEntries({
		search: q,
		categoryId: activeCategory?.id ?? null,
		status,
		tagIds,
		yearFrom,
		yearTo,
		sortColumn: sort.column,
		sortDir: sort.dir
	});
	// (listEntries cards carry categoryId/categoryName, not a slug: filter by the anime category id.)
	const dbEntries = withNextAir(hideAnime ? listedEntries.filter((entry) => !hiddenIds.has(entry.categoryId)) : listedEntries);
	// (On the Manga tab, a sort manga have nothing for leaves them as they come: last read first.)
	const sorted = cat === 'manga' && !mangaItems.some((m) => m[SORT_FIELD[sort.column]] != null)
		? mangaItems
		: inOrder([...dbEntries, ...mangaItems], sort);
	// Searching "star": Star Wars before a series someone with that name is in, whatever the order picked.
	const entries = q
		? sorted.map((card) => ({ card, rank: nameRank(card.title, q) })).sort((a, b) => a.rank - b.rank).map(({ card }) => card)
		: sorted;

	const countByCategory = visibleCounts(countsByCategory(), hiddenIds);
	const total = categories.reduce((sum, category) => sum + (countByCategory[category.id] ?? 0), 0);
	const completedByCategory = visibleCounts(completedByCategoryCounts(), hiddenIds);
	const completed = categories.reduce((sum, category) => sum + (completedByCategory[category.id] ?? 0), 0);
	const mangaPosters = allManga.map((m) => m.posterUrl).filter((u): u is string => Boolean(u)).slice(0, 3);
	const mangaCompleted = allManga.filter((m) => m.status === 'completed').length;
	const basePosters = recentlyWatchedPosters(hiddenIds);
	let friendsStart = null;
	if (cat === 'friends') {
		const snapshot = friendsSnapshot(currentProfile());
		let activity = snapshot.activity;
		if ((hideManga || hideAnime) && activity) {
			activity = await visibleFriendActivity(activity as { friends?: unknown }, { hideManga, hideAnime });
		}
		// The kept answer can be old: hide manga/anime "watching now" before the page is drawn, too.
		let friends = snapshot.friends;
		if ((hideManga || hideAnime) && friends && Array.isArray((friends as { friends?: unknown }).friends)) {
			const keptFriends = (friends as { friends: { watching?: Parameters<typeof visibleWatching>[0] }[] }).friends;
			const shown = await Promise.all(keptFriends.map(async (friend) => friend.watching
				? { ...friend, watching: await visibleWatching(friend.watching, { hideManga, hideAnime }) }
				: friend));
			friends = { ...(friends as object), friends: shown };
		}
		friendsStart = {
			online: onlineConnected(),
			friends,
			activity,
			files: listSharedCatalogs(),
			feedSize: settings.friendsFeedSize ?? 'large',
			feedPeople: (settings.friendsFeedPeople ?? '').split(',').filter(Boolean)
		};
	}

	return {
		wrapped,
		entries,
		categories,
		countByCategory,
		total,
		completed,
		hiddenTokens: hiddenTokensFor(currentProfile()),
		completedByCategory,
		mangaStats: { total: allManga.length, completed: mangaCompleted, posters: mangaPosters },
		// The last few watched posters behind each stat tile (src/lib/LibraryHeader.svelte).
		tilePosters: basePosters,
		noteCount: currentProfile() === MAIN_PROFILE ? countNotes() : 0,
		// The ones filtered by; the rest come when the Filter menu opens (2,842 of them, and the two lists
		// only the Friends tab uses, were half of what this page sent on every visit, 2026-12-12).
		tags: tagsById(tagIds),
		// (Someone else's own list has no tags, ratings or scores, and its cards open the title's page: libraryTable.ts.)
		hasTags: !ownList && anyTags(),
		ownList,
		...(ownList ? { hiddenSorts: SORTS.filter((one) => !OWN_LIST_SORTS.includes(one.value)).map((one) => one.value as string) } : {}),
		filters: { q, cat, status, sort: sort.value, tags: tagIds, yearFrom, yearTo },
		/** The view to remember for next time, once this page is shown (null: nothing new). */
		rememberView: remember,
		friendCount: sharedCatalogCount(),
		/** Your own titles, which the Friends tab marks in a friend's file. */
		myTitles: cat === 'friends' ? libraryTitles().filter((one) => !(hideAnime && one.categorySlug === 'anime')).map(({ id, title, year, source, sourceId, categorySlug, status }) => ({ id, title, year, source, sourceId, categorySlug, status })) : [],
		// The Friends tab shows straight away: friends' files from here, and the last answers about
		// friends online (asked again by the page). Read only; nothing is asked of the meeting point here.
		friendsStart
	};
};
