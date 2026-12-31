import { ambiguousRelease } from '$lib/server/seriesIdentity';
import { json, error } from '@sveltejs/kit';
import { leftAt } from '$lib/server/db/queries';
import { showSeasons, showStart } from '$lib/server/tvEpisodes';
import type { RequestHandler } from './$types';

/**
 * What the computer's episode list opens with (src/lib/EpisodePicker.svelte), as the TV's title page has it; null for a
 * title without episodes.
 * ?source=tmdb|anilist&id=<its id>&title=<the name it plays under>&year=<its year>&alt=<other name>
 */
export const GET: RequestHandler = async ({ url }) => {
	const source = url.searchParams.get('source') ?? '';
	const id = url.searchParams.get('id') ?? '';
	const title = url.searchParams.get('title') ?? '';
	const year = Number(url.searchParams.get('year')) || null;
	const alt = url.searchParams.get('alt') ?? '';
	if ((source !== 'tmdb' && source !== 'anilist') || !id || !title) error(400, 'Which show?');

	// Seasons and the same-name check are independent TMDB questions: ask both at once.
	const [show, dated] = await Promise.all([
		showSeasons(source, id, title, year).catch(() => null),
		ambiguousRelease(title, 'tv', String(year ?? '')).catch(() => false)
	]);
	if (!show?.seasons.length) return json(null);

	const continuing = leftAt('tv', [title, alt], year, dated, show.showId);
	return json(showStart(show, { source, title: dated ? `${title} (${year})` : title, year, continuing }));
};
