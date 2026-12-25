/**
 * "Up to S2E3" on a library entry marks every episode before S2E3 watched (owner, 2026-12-10:
 * "if the user says they got to s2e3 it should mark everything before that as watched"); S2E3
 * itself is where they are, shown as Up next on the episode list. Uses
 * the same season list as the Season/Episode pickers (TMDB counts; an AniList entry is one
 * season). A season whose length isn't known is left alone. Episodes already watched keep their
 * own date, and nothing is unmarked when the number goes down.
 */
import { getEntry, markEpisodes, watchedEpisodesForTitle } from './db/queries';
import { seasonsOf } from './metadata/seasons';

export async function markEpisodesUpTo(entryId: number, season: number, episode: number): Promise<number> {
	const entry = getEntry(entryId);
	if (!entry || season < 1 || episode < 1) return 0;
	const isSeries = entry.source === 'anilist' || /^tv:\d+$/.test(entry.sourceId ?? '');
	if (!isSeries) return 0;
	const seasons = await seasonsOf(entry.source, entry.sourceId, entry.episodesTotal).catch(() => null);
	const wanted: { season: number; episode: number }[] = [];
	for (let s = 1; s <= season; s++) {
		const count = s === season ? episode - 1 : seasons?.find((one) => one.season === s)?.episodes;
		if (!count) continue;
		for (let e = 1; e <= count; e++) wanted.push({ season: s, episode: e });
	}
	const done = new Set(
		watchedEpisodesForTitle(entry.title)
			.filter((w) => w.pct >= 0.8)
			.map((w) => `${w.season}:${w.episode}`)
	);
	const todo = wanted.filter((w) => !done.has(`${w.season}:${w.episode}`)).slice(-2000);
	if (!todo.length) return 0;
	const tmdbId = entry.source === 'tmdb' ? Number(/^tv:(\d+)$/.exec(entry.sourceId ?? '')?.[1] ?? 0) : 0;
	markEpisodes(entry.title, todo, true, tmdbId, entry.year ? String(entry.year) : '', { season, episode });
	return todo.length;
}
