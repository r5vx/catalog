import { localizedTitle } from '$lib/server/metadata/localized';
import { ambiguousRelease } from '$lib/server/seriesIdentity';
import { playsAsFilm, selectedTmdbId } from '$lib/watchType';
import { error } from '@sveltejs/kit';
import { fetchDetails } from '$lib/server/metadata/details';
import { homeBackdropFor } from '$lib/server/thisWeek';
import { anilistResting } from '$lib/server/metadata/anilistNodes';
import { leftAt } from '$lib/server/db/queries';
import { ownTitle } from '$lib/server/ownTitle';
import { showSeasons, showStart } from '$lib/server/tvEpisodes';
import { startMoreLikeThis } from '$lib/server/recommendations';
import type { PageServerLoad } from './$types';

/**
 * One title on the TV: its picture, what it's about, and Play (or Resume, where you left off).
 * Whether it's in the library decides the Want to watch button.
 */
export const load: PageServerLoad = async ({ params }) => {
	const { source, id } = params;
	if (source !== 'tmdb' && source !== 'anilist') error(404, 'Nothing here.');
	// "More like this" starts now, while the page's own details load.
	startMoreLikeThis(source, id);

	let details = await fetchDetails(source, id);
	if (!details.title && !anilistResting()) details = await fetchDetails(source, id);
	if (!details.title) error(anilistResting() ? 503 : 404, anilistResting() ? 'AniList is busy. Try again in a few seconds.' : 'Nothing found for that.');
	const entry = await ownTitle(source, id, details);

	// A film plays as a film wherever it's listed (anime films are under Anime).
	const film = playsAsFilm({ categorySlug: details.categorySlug, sourceId: id, kind: details.kind, episodesTotal: details.episodesTotal });
	const type = film ? 'movie' : 'tv';

	const heroKey = source === 'anilist'
		? `anilist:${id}`
		: `tmdb:${id.startsWith('movie:') || id.startsWith('tv:') ? id : `${type === 'movie' ? 'movie' : 'tv'}:${id}`}`;
	// These all depend only on the title's details, not on each other. Awaiting them one by one
	// made a slow TMDB/AniList answer add up four times before the TV could show its page.
	const [dated, show, heroArt, local] = await Promise.all([
		ambiguousRelease(details.title, type, String(details.year ?? '')),
		type === 'tv' ? showSeasons(source, id, entry?.title ?? details.title, details.year).catch(() => null) : Promise.resolve(null),
		homeBackdropFor({ key: heroKey, title: details.title ?? '', year: details.year, backdrop: details.backdropUrl ?? null }).catch(() => null),
		localizedTitle(source, id, details.overview)
	]);
	// A film has no show, but its TMDB number still tells this release's old progress from a remake's.
	const tmdbId = show?.showId || (source === 'tmdb' ? selectedTmdbId(type, id) : 0) ||
		(entry?.source === 'tmdb' ? selectedTmdbId(type, entry.sourceId) : 0);
	const continuing = leftAt(type, [entry?.title, details.title, details.altTitle], details.year, dated, tmdbId);

	const playTitle = entry?.title ?? details.title;

	// The description in the profile's language (Settings → Language), for showing only.
	return {
		source,
		id,
		type,
		// A show's seasons and episodes, for picking one before playing.
		episodes: showStart(show, { source, title: dated ? `${playTitle} (${details.year})` : playTitle, year: details.year ?? null, continuing }),
		titleLogo: heroArt?.logo ?? null,
		originalOverview: details.overview ?? null,
		details: {
			title: details.title,
			year: details.year,
			overview: local?.overview ?? details.overview,
			imdbId: details.imdbId,
			posterUrl: details.posterUrl,
			backdropUrl: heroArt?.url ?? details.backdropUrl,
			kind: details.kind,
			runtimeMinutes: details.runtimeMinutes,
			seasons: details.seasons,
			externalRating: details.externalRating,
			unreleased: details.unreleased ?? false
		},
		entry: entry ? { id: entry.id, title: entry.title, status: entry.status } : null,
		continuing: continuing
			? {
					season: continuing.season,
					episode: continuing.episode,
					left: continuing.duration > 0 ? Math.round((continuing.duration - continuing.currentTime) / 60) : null,
					progress: continuing.duration > 0 ? continuing.currentTime / continuing.duration : 0,
					newEpisode: continuing.newEpisode,
					done: Boolean(continuing.done),
					guess: Boolean(continuing.guess)
				}
			: null
	};
};
