import { json, error } from '@sveltejs/kit';
import { fetchEpisodeNames } from '$lib/server/metadata/tmdb';
import { tmdbShow } from '$lib/server/combinedEpisodes';
import { episodesBefore } from '$lib/server/sources';
import { tmdbSeasonEpisodes } from '$lib/server/tvEpisodes';
import { tmdbSeasonOf } from '$lib/server/episodeOrder';
import type { RequestHandler } from './$types';

/**
 * Episode names for one season of the player's list (?title=&season=&before=&count=&tmdb=). When Showbox splits a show into seasons
 * TMDB doesn't have (Re:Zero: TMDB has one season of 85), `before` — how many episodes come
 * before this season — finds them by counting into TMDB's seasons instead.
 */
export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title')?.trim();
	const season = Number(url.searchParams.get('season'));
	const before = Number(url.searchParams.get('before')) || 0;
	const count = Number(url.searchParams.get('count')) || 0;

	if (!title || !Number.isInteger(season) || season < 0) return error(400, 'Missing title or season');
	// (By its number when it's known: there are two Hunter x Hunters.)
	const show = await tmdbShow(title, '', Number(url.searchParams.get('tmdb')) || 0);
	if (!show) return json(await fetchEpisodeNames(title, season));
	const tmdbSeason = tmdbSeasonOf(show.id, season);
	const namesOf = async (number: number) => Object.fromEntries(
		(await tmdbSeasonEpisodes(show.id, number)).map((e) => [e.episode, e.name])
	);
	if (!season || !before || !count || tmdbSeason !== season) return json(await namesOf(tmdbSeason));

	// TMDB's season of the same number is only this one when it starts at the same episode:
	// Black Clover's Showbox season 2 is episodes 52–102, TMDB's season 2 is the 2026 one. Or starts a few
	// episodes off and is as long: The Expanse's season 1 had three too many, and counting on gave every
	// season after it the names from three episodes later (2026-12-13).
	const theirs = show.seasons.find((s) => s.number === season);
	const off = Math.abs(episodesBefore(show, season) - before);
	const names: Record<number, string> = {};
	if (theirs && ((off === 0 && theirs.count >= count) || (off <= 5 && Math.abs(theirs.count - count) <= 2))) return json(await namesOf(season));
	// Walk TMDB's seasons, counting episodes from the first, and take this season's stretch.
	let passed = 0;
	for (const s of show.seasons.filter((s) => s.number > 0).sort((a, b) => a.number - b.number)) {
		const from = passed;
		passed += s.count;
		if (passed <= before || from >= before + count) continue;
		for (const [number, name] of Object.entries(await namesOf(s.number))) {
			const ours = from + Number(number) - before;
			if (ours >= 1 && ours <= count) names[ours] = name;
		}
	}
	return json(names);
};
