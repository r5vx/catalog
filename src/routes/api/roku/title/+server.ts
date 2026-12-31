import { error, json } from '@sveltejs/kit';
import { ambiguousRelease } from '$lib/server/seriesIdentity';
import { playsAsFilm, selectedTmdbId } from '$lib/watchType';
import { fetchDetails } from '$lib/server/metadata/details';
import { leftAt } from '$lib/server/db/queries';
import { ownTitle } from '$lib/server/ownTitle';
import { rokuSay } from '$lib/server/rokuWords';
import { keptPlayerList, showSeasons } from '$lib/server/tvEpisodes';
import { seasonsWord } from '$lib/seasonsWord';
import { bigPicture } from '$lib/tv/tiles';
import type { RequestHandler } from './$types';

/**
 * One title for the Roku (?source=tmdb|anilist&id=…), as on the TV's title screen: what it is,
 * the name it plays under, where it was left, and a show's seasons (their episodes come from
 * /api/roku/season).
 */
export const GET: RequestHandler = async ({ url }) => {
	const source = url.searchParams.get('source') ?? '';
	const id = url.searchParams.get('id') ?? '';
	if (source !== 'tmdb' && source !== 'anilist') return error(400, 'Which title?');

	const details = await fetchDetails(source, id);
	if (!details.title) return error(404, 'Nothing found for that.');
	const entry = await ownTitle(source, id, details);

	const film = playsAsFilm({ categorySlug: details.categorySlug, sourceId: id, kind: details.kind, episodesTotal: details.episodesTotal });
	const type = film ? 'movie' : 'tv';
	const dated = await ambiguousRelease(details.title, type, String(details.year ?? ''));
	const all = type === 'tv' ? await showSeasons(source, id, entry?.title ?? details.title, details.year).catch(() => null) : null;
	const tmdbId = all?.showId || (source === 'tmdb' ? selectedTmdbId(type, id) : 0) ||
		(entry?.source === 'tmdb' ? selectedTmdbId(type, entry.sourceId) : 0);
	const continuing = leftAt(type, [entry?.title, details.title, details.altTitle], details.year, dated, tmdbId);
	// Not Specials on the Roku yet: its app would call them "Season 0" (roku/components/TitleScreen.brs).
	const show = all ? { ...all, seasons: all.seasons.filter((s) => s.number > 0) } : null;
	let season = continuing?.season ?? -1;
	if (show && !show.seasons.some((s) => s.number === season)) season = show.seasons[0]?.number ?? 0;
	// The player's own seasons from last time (Bleach's 18, not TMDB's 2), for the line under the name.
	const playTitle = entry?.title ?? details.title;
	const kept = show ? keptPlayerList(playTitle, String(details.year ?? ''))?.list : null;

	// (Seen to the end, with nothing noted after it: Play, and the computer goes on at the next one.)
	const resumes = continuing?.done ? null : continuing;
	const left = resumes && resumes.duration > 0 ? Math.round((resumes.duration - resumes.currentTime) / 60) : null;
	const say = await rokuSay();
	return json({
		title: details.title,
		playTitle,
		year: details.year,
		type,
		overview: details.overview ?? '',
		poster: details.posterUrl,
		backdrop: details.backdropUrl,
		rating: details.externalRating ?? null,
		runtime: details.runtimeMinutes ?? null,
		unreleased: details.unreleased ?? false,
		showId: source === 'tmdb' && type === 'tv' ? Number(id.replace(/^tv:/, '')) : show?.showId ?? null,
		seasons: show?.seasons.map((s) => ({ number: s.number, name: s.name, count: s.count })) ?? [],
		season,
		big: bigPicture(details.posterUrl),
		// What the Fire TV's title screen says under the name: "2024 · TV · 2 seasons · ★ 8.4".
		facts: say([
			details.year,
			details.kind,
			seasonsWord(details.seasons, kept?.seasons),
			details.runtimeMinutes && type === 'movie' ? `${Math.floor(details.runtimeMinutes / 60)}h ${details.runtimeMinutes % 60}m`.replace(/^0h /, '') : null,
			details.externalRating ? `★ ${details.externalRating.toFixed(1)}` : null
		]
			.filter(Boolean)
			.join(' · ')),
		entryId: entry?.id ?? null,
		// The Play button's words, as on the Fire TV.
		playLabel: say(resumes
			? type === 'tv' && resumes.season
				? resumes.newEpisode
					? `Play new episode S${resumes.season}E${resumes.episode}`
					: `Resume S${resumes.season}E${resumes.episode}`
				: 'Resume'
			: 'Play'),
		// Resume and newly selected episodes need the same release identity.
		playYear: String(details.year ?? ''),
		source,
		id,
		inList: Boolean(entry),
		continuing: resumes && !resumes.guess
			? {
					season: resumes.season,
					episode: resumes.episode,
					progress: resumes.duration > 0 ? resumes.currentTime / resumes.duration : 0,
					left,
					leftText: left === null ? '' : say(`${left} min left`)
				}
			: null
	});
};
