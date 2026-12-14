import { animeThisWeek, newFilms, newShows, popularNow, weekWindow, yourShows, fromWatchList, type WeekItem, type WeekList } from '$lib/server/thisWeek';
import { existingSourceKeysWithIds, playedFilms, olderLibraryFilmKeys, tvLibrary } from '$lib/server/db/queries';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import { hasTmdbKey } from '$lib/server/metadata/tmdb';
import { withBack } from '$lib/back';
import { titleHref } from '$lib/tv/tiles';
import { titleKey } from '$lib/titleKey';
import { continueWatchingWithPosters } from '$lib/server/continueWatching';
import { continueTitleLink } from '$lib/server/tvLinks';

/** At most `ms` for one list; the page shows the rest either way. */
const within = <T>(work: Promise<T>, ms: number, fallback: T) =>
	Promise.race([work.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms).unref?.())]);

/**
 * This week (src/lib/server/thisWeek.ts). Every list comes in on its own as it's ready (streamed),
 * so the page opens at once; lists are kept for hours, so mostly they're there straight away.
 */
export async function loadThisWeek(tv = false) {
	const mine = currentProfile() === MAIN_PROFILE;
	const owned = mine ? existingSourceKeysWithIds() : {};
	const library = tvLibrary();
	// The library's anime has AniList's numbers and TMDB's lists their own: those are matched by name and year.
	const named = new Map(library.filter((item) => item.source !== 'tmdb').map((item) => [titleKey(item.title, item.year), item.id]));
	const tmdbReady = hasTmdbKey();
	const played = playedFilms();
	const watchedFilms = library.filter((item) => ['completed', 'watching', 'rewatching', 'caught_up'].includes(item.status)
		&& (item.category === 'movies' || item.sourceId?.startsWith('movie:')));
	const watched = new Set([...olderLibraryFilmKeys(weekWindow().startMs), ...played.keys]);
	for (const item of watchedFilms) watched.add(item.source === 'tmdb' ? `tmdb:${item.sourceId}` : titleKey(item.title, item.year));
	const unwatched = (items: WeekItem[] | null) => items?.filter((item) => !item.key.startsWith('tmdb:movie:')
		|| (!watched.has(item.key) && !watched.has(titleKey(item.title, item.year)) && !played.names.has(item.title.trim().toLowerCase()))) ?? null;
	// One in the library opens its entry ("tmdb:movie:123", "anilist:456").
	const mark = (items: WeekItem[] | null) =>
		(items ?? []).map((i) => {
			const id = owned[i.key.split(':').slice(0, i.key.startsWith('anilist:') ? 2 : 3).join(':')] ?? (mine ? named.get(titleKey(i.title, i.year)) : undefined);
			const parts = i.key.split(':');
			const href = tv
				? titleHref(parts[0], parts[0] === 'anilist' ? parts[1] : `${parts[1]}:${parts[2]}`)
				: withBack(id !== undefined ? `/entry/${id}` : i.href, '/new');
			return { ...i, owned: id !== undefined, href };
		});
	const list = async (work: Promise<WeekItem[] | null>) => {
		const items = await within(work, 15_000, null);
		return { items: mark(items), failed: items === null };
	};
	const anime = within<WeekList | null>(animeThisWeek(), 15_000, null).then((result) => ({
		items: mark(result?.items ?? null),
		failed: result === null || result.failed
	}));
	const streaming = list(tmdbReady ? newFilms('4|5').then(unwatched) : Promise.resolve([]));
	const cinemas = list(tmdbReady ? newFilms('2|3') : Promise.resolve([]));
	const shows = list(tmdbReady ? newShows() : Promise.resolve([]));
	// (Not what you've finished or dropped: everyone else is watching it, but you're done with it.)
	const done = new Set(library.filter((item) => ['completed', 'dropped'].includes(item.status)).map((item) => (item.source === 'tmdb' ? `tmdb:${item.sourceId}` : titleKey(item.title, item.year))));
	const popular = list(tmdbReady ? popularNow().then(unwatched).then((items) => items?.filter((item) => !done.has(item.key) && !done.has(titleKey(item.title, item.year))).slice(0, 24) ?? null) : Promise.resolve([]));
	const watchList = within<WeekList>(tmdbReady ? fromWatchList() : Promise.resolve({ items: [], failed: false }), 15_000, { items: [], failed: true })
		.then((result) => ({ ...result, items: mark(unwatched(result.items)) }));
	const continueWatching = continueWatchingWithPosters().then(async (items) => Promise.all(items.map(async (item) => ({
		...item,
		link: tv ? await continueTitleLink(item) : null
	}))));
	const yours = (tmdbReady && mine
		? within(yourShows(), 12_000, { out: [], soon: [], failed: true })
		: Promise.resolve({ out: [], soon: [], failed: false })).then((result) => ({
			...result,
			out: mark(result.out),
			soon: mark(result.soon)
		}));
	return {
		week: weekWindow(),
		continueWatching,
		watchList,
		// The library's own shows only on its owner's profile (a phone profile has its own list).
		yours,
		lists: { anime, streaming, cinemas, shows, popular }
	};
}
