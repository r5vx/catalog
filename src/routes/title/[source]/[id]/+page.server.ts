import { fetchDetails } from '$lib/server/metadata/details';
import { homeBackdropFor } from '$lib/server/thisWeek';
import { fetchCast } from '$lib/server/metadata/tmdb';
import { anilistResting } from '$lib/server/metadata/anilistNodes';
import { isAvailable } from '$lib/server/availability';
import { quickScores, omdbConfigured } from '$lib/server/metadata/omdb';
import { ownTitle } from '$lib/server/ownTitle';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import { knownPeople } from '$lib/server/db/people';
import { safeBack } from '$lib/back';
import { mangaForAnime } from '$lib/server/mangaMetadata';
import { playsAsFilm, selectedTmdbId } from '$lib/watchType';
import { startMoreLikeThis } from '$lib/server/recommendations';
import { localizedTitle } from '$lib/server/metadata/localized';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/**
 * A title's page, from Browse, someone's credits or a list. One that's in the library says so and leads to its own page
 * there (/entry/…); on someone else's profile this is its page.
 */
export const load: PageServerLoad = async ({ params, url }) => {
	const { source, id } = params;

	if (source !== 'tmdb' && source !== 'anilist') error(404, 'Unknown source.');
	// "More like this" starts now, while the page's own details load.
	startMoreLikeThis(source, id);

	let details = await fetchDetails(source, id);
	// A hiccup gets one more try; AniList asking Catalog to slow down isn't "nothing found".
	if (!details.title && !anilistResting()) details = await fetchDetails(source, id);
	if (!details.title && source === 'anilist' && anilistResting()) error(503, 'AniList is busy. Try again in a few seconds.');
	if (!details.title) error(404, 'Nothing found for that.');
	const own = await ownTitle(source, id, details);
	// Someone else's profile (a family phone): their own list, which has no entry pages. The library's
	// "In your library" and its entry page showed under every profile (2026-11-09).
	const ownList = currentProfile() !== MAIN_PROFILE;

	// A film plays as a film, wherever it's listed: an anime film is under Anime (Re:Zero's
	// Memory Snow), and played as a series it opened the show instead.
	const film = playsAsFilm({ categorySlug: details.categorySlug, sourceId: source === 'tmdb' ? id : null, kind: details.kind, episodesTotal: details.episodesTotal });
	const watchType = film ? 'movie' : 'tv';

	// Started now, so the Watch button's own check (sent once the page shows) finds it under way.
	if (!details.unreleased) {
		const selectedId = source === 'tmdb' ? selectedTmdbId(watchType, id) : 0;
		isAvailable(details.title, watchType, details.year ? String(details.year) : '', selectedId).catch(() => {});
	}

	// No cast from the title's own site (AniList's anime often come back with none when it's
	// asked too often): TMDB's for the show, as the player's Cast shows it. Without it the page had
	// no cast until an episode was opened (owner, 2026-11-15).
	if (!details.cast.length && !details.unreleased) {
		const names = [details.title, details.altTitle].filter((n): n is string => Boolean(n));
		for (const name of names) {
			const found = await fetchCast(name, watchType, undefined, false, String(details.year ?? '')).catch(() => []);
			if (found.length) {
				details = {
					...details,
					cast: found.slice(0, 20).map((person) => ({ sourceId: `tmdb:${person.id}`, name: person.name, photo: person.photo, character: person.character || null }))
				};
				break;
			}
		}
	}

	// Anyone in the cast you've already seen elsewhere gets a link.
	const known = knownPeople(details.cast.map((person) => person.sourceId));
	const cast = details.cast.map((person) => ({
		...person,
		entryPersonId: known.get(person.sourceId) ?? null
	}));

	const heroKey = source === 'anilist'
		? `anilist:${id}`
		: `tmdb:${id.startsWith('movie:') || id.startsWith('tv:') ? id : `${watchType === 'movie' ? 'movie' : 'tv'}:${id}`}`;
	const heroArtWork = homeBackdropFor({ key: heroKey, title: details.title ?? '', year: details.year, backdrop: details.backdropUrl ?? null }).catch(() => null);
	// Scores (OMDb, up to 2 s) and the profile's language (TMDB, up to 1.5 s) don't hold the page
	// back: whatever isn't ready in a moment arrives after it shows. Waiting for both made a title
	// from Browse take ~5 s to open (Songbirds & Snakes, 2026-12-11).
	const scoresWork = omdbConfigured()
		? quickScores({
				imdbId: details.imdbId,
				title: details.title,
				year: details.year,
				isSeries: details.categorySlug === 'tv'
			}).then((s) => s ?? null).catch(() => null)
		: Promise.resolve(null);
	const localWork = localizedTitle(source, id, details.overview).catch(() => null);
	const soon = <T>(work: Promise<T>, ms: number) => Promise.race([work, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms).unref?.())]);
	const [scoresNow, initialHeroArt, localNow] = await Promise.all([soon(scoresWork, 150), soon(heroArtWork, 120), soon(localWork, 150)]);
	const scores = scoresNow ?? null;
	const local = localNow ?? null;

	const isAnime = source === 'anilist' || details.categorySlug === 'anime';
	const mangaSource = isAnime
		? mangaForAnime(details.title ?? '', source === 'anilist' ? Number(id) || undefined : undefined)
		: Promise.resolve(null);

	return {
		source,
		sourceId: id,
		originalOverview: details.overview ?? null,
		details: {
			...details,
			backdropUrl: initialHeroArt?.url ?? details.backdropUrl,
			cast: [],
			...(local?.overview ? { overview: local.overview } : {}),
			...(local?.title && local.title !== details.title ? { altTitle: local.title } : {})
		},
		titleLogo: initialHeroArt?.logo ?? null,
		heroArt: initialHeroArt ? Promise.resolve(initialHeroArt) : heroArtWork,
		cast,
		scores,
		/** Scores still on their way when the page was sent (null when they came in time). */
		lateScores: scoresNow === undefined ? scoresWork : null,
		/** The name and description in the profile's language (Settings → Language), when they came too late to be in `details`. */
		lateLocal: localNow === undefined ? localWork : null,
		mangaSource,
		ownedEntryId: ownList ? null : (own?.id ?? null),
		ownedStatus: ownList ? null : (own?.status ?? null),
		/** Someone else's profile: whether it's on their own list, and as what. */
		ownList,
		listStatus: ownList ? (own?.status ?? null) : null,
		listId: ownList ? (own?.id ?? null) : null,
		watchType,
		// Set when you arrived from somewhere in the app, so "back" returns there.
		back: safeBack(url.searchParams.get('back'))
	};
};
