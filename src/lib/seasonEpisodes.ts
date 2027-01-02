/**
 * A season's episodes for the list on a title's page: the computer's and phones' (EpisodePicker.svelte) and the TV's.
 * TMDB's own seasons, or the player's when it numbers the show its own way (Bleach is 2 seasons on TMDB, 18 in the player),
 * each episode with how far through it whoever's watching is.
 */
import { askOnce, A_WHILE } from './askOnce';
import type { PlayerList } from './server/tvEpisodes';

export type SeasonEpisode = {
	episode: number;
	name: string;
	still: string | null;
	airDate: string | null;
	runtime: number | null;
	overview: string | null;
	/** How far through it, 0 to 1. */
	progress: number;
	/** In the player's list but no source has it (yet). */
	missing?: boolean;
};
type Show = { showId: number; seasons: { number: number; count: number }[] };

const answer = <T>(url: string, otherwise: T, keepFor = 0): Promise<T> =>
	askOnce(url, { keepFor }).then((r) => (r.ok ? r.json() : otherwise)).catch(() => otherwise);

/** TMDB's list of a season. Kept a while, so how far through each episode you are isn't in it. */
export const tmdbList = (show: number, season: number): Promise<Omit<SeasonEpisode, 'progress'>[]> =>
	answer<{ episodes?: Omit<SeasonEpisode, 'progress'>[] }>(`/api/tv/season?show=${show}&season=${season}`, {}, A_WHILE).then(({ episodes }) => episodes ?? []);

/** How far through each episode of a season, asked every time: what was just watched or ticked shows. */
async function progressIn(title: string, season: number): Promise<(episode: number) => number> {
	// (fresh=0: what this computer knows, without waiting for places from the others.)
	const seen = await answer<{ season: number; episode: number; pct: number }[]>(`/api/watch/progress?${new URLSearchParams({ title, type: 'tv', episodes: '1', fresh: '0' })}`, []);
	return (episode) => Math.min(1, seen.find((one) => one.season === season && one.episode === episode)?.pct ?? 0);
}

/** One of TMDB's seasons. `title`: the name the show plays under. */
export async function tmdbSeason(show: number, season: number, title: string): Promise<SeasonEpisode[]> {
	const [list, progress] = await Promise.all([tmdbList(show, season), progressIn(title, season)]);
	return list.map((ep) => ({ ...ep, progress: progress(ep.episode) }));
}

/** A season of the player's own list: its names as the player shows them, its pictures from TMDB (`base`). */
export async function playerSeason(list: PlayerList, wanted: number, base: Show | null): Promise<SeasonEpisode[]> {
	const eps = list.episodes.filter((e) => e.season === wanted);
	// (Not the specials, season 0: every name was that many episodes out, Attack on Titan's season 3 opening
	// on season 4's, 2026-12-15.)
	const before = list.seasons.reduce((sum, s) => sum + (s.number > 0 && s.number < wanted ? s.count : 0), 0);
	// TMDB's pictures: from its season of the same number and near the same length, or, where
	// TMDB has the whole show as one long season (Re:Zero's 85), counted on from the seasons before.
	// (Specials have TMDB's numbers, with the sites' own after its last: each has its own name.)
	const same = base?.seasons.find((s) => s.number === wanted && (!wanted || Math.abs(s.count - eps.length) <= 2));
	// (Specials don't count: The Apothecary Diaries is TMDB's one season of 60 plus 57 specials, and
	// had no pictures at all. Nor do they take pictures from a season: Doraemon's took the pictures,
	// lengths and places of season 1's first episodes, TMDB having the show as one season of 1,553, 2026-12-06.)
	const regular = base?.seasons.filter((s) => s.number > 0) ?? [];
	const whole = !same && wanted > 0 && regular.length === 1 && regular[0].count >= before + eps.length ? regular[0] : null;
	const from = same ?? whole;
	const [names, progress, tmdb] = await Promise.all([
		answer<Record<number, string>>(
			`/api/watch/episode-names?${new URLSearchParams({ title: list.title, season: String(wanted), before: String(before), count: String(eps.length), tmdb: String(base?.showId ?? '') })}`,
			{},
			A_WHILE
		),
		progressIn(list.title, wanted),
		from ? tmdbList(base!.showId, from.number) : []
	]);
	const offset = whole ? before : 0;
	const out: SeasonEpisode[] = eps.map((e) => {
		// A regular episode's number is the same episode even when the anime site and TMDB name it
		// differently (Scissor Seven's list showed grey boxes for every one: the names never matched).
		// Specials keep matching by name: sites number their own specials differently after TMDB's.
		const theirs = wanted === 0
			? tmdb.find((t) => t.episode === e.episode + offset && (!e.name || t.name === e.name))
			: tmdb.find((t) => t.episode === e.episode + offset);
		return {
			episode: e.episode,
			name: e.name ?? names[e.episode] ?? `Episode ${e.episode}`,
			still: theirs?.still ?? e.still ?? null,
			airDate: theirs?.airDate ?? e.airDate,
			runtime: theirs?.runtime ?? e.runtime ?? null,
			overview: theirs?.overview ?? null,
			progress: progress(e.episode),
			missing: !e.available
		};
	});
	// After the latest season's last episode, the ones still to come (The Apothecary Diaries' season 3,
	// where TMDB puts everything in one), with the day they're out.
	if (wanted > 0 && wanted === Math.max(...list.seasons.map((s) => s.number))) {
		const last = Math.max(0, ...out.map((e) => e.episode));
		const cutoff = Date.now() - 30 * 3600 * 1000;
		for (const t of tmdb) {
			const episode = t.episode - offset;
			if (episode <= last || !t.airDate || Date.parse(`${t.airDate}T00:00:00Z`) < cutoff) continue;
			out.push({ ...t, episode, name: t.name || `Episode ${episode}`, progress: 0, missing: true });
		}
	}
	return out;
}

/** "Episode 3": no name of its own (yet). */
export const isUnnamed = (name: string) => /^(Episode|Special) \d+$/i.test(name);
/** "3. The Pool", or just "Episode 3". */
export const numbered = (ep: { episode: number; name: string }) => (isUnnamed(ep.name) ? ep.name : `${ep.episode}. ${ep.name}`);
