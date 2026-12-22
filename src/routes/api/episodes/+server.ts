import { progressMatches } from '$lib/release';
import { ambiguousRelease } from '$lib/server/seriesIdentity';
import { json, error } from '@sveltejs/kit';
import { continueWatchingList } from '$lib/server/db/queries';
import { keptPlayerList, showSeasons } from '$lib/server/tvEpisodes';
import type { RequestHandler } from './$types';

/**
 * A show's seasons for the computer's episode list (src/lib/EpisodePicker.svelte), worked out
 * as the TV's title page does: opens on the season being watched (an anime season's own entry
 * on the season that came out that year), with the player's own list from last time.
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
		showSeasons(source, id, title).catch(() => null),
		ambiguousRelease(title, 'tv', String(year ?? '')).catch(() => false)
	]);
	if (!show?.seasons.length) return json({ show: null });

	// Where it was left: Continue Watching, under either of its names.
	const names = [title, alt].filter(Boolean).map((n) => n.toLowerCase());
	const continuing = continueWatchingList().find((item) => item.type === 'tv' && progressMatches(item.title, names, year, dated, item.releaseYear)) ?? null;

	// (-1 when nothing's being watched: 0 is Specials now, and the page opened on them, 2026-11-15.)
	let season = continuing?.season ?? -1;
	if (!show.seasons.some((s) => s.number === season)) {
		const sameYear = source === 'anilist' ? show.seasons.find((s) => s.year === year)?.number : 0;
		season = sameYear || show.seasons[0].number;
	}

	const playTitle = dated ? `${title} (${year})` : title;
	const playYear = String(year ?? '');
	return json({
		show: { ...show, season },
		playTitle,
		playYear,
		keptList: keptPlayerList(playTitle, playYear)?.list ?? null,
		continuing: continuing ? { season: continuing.season, episode: continuing.episode } : null
	});
};
