type Slot = { season: number; episode: number };

// TMDB 85937 separates the seven-episode TV retelling of Mugen Train from
// Entertainment District. Catalog's four-season order uses the film instead.
const DEMON_SLAYER = 85937;

export function catalogSeason(showId: number, tmdbSeason: number): number | null {
	return showId !== DEMON_SLAYER || tmdbSeason < 2 ? tmdbSeason : tmdbSeason === 2 ? null : tmdbSeason - 1;
}

export function tmdbSeasonOf(showId: number, season: number): number {
	return showId === DEMON_SLAYER && season >= 2 ? season + 1 : season;
}

export function malChainEpisodeOf(showId: number, tmdbSeason: number, overall: number): number {
	// The Kitsu sequel chain used for MAL skips the seven-episode TV retelling.
	return showId === DEMON_SLAYER && tmdbSeason >= 3 ? overall - 7 : overall;
}

export function imdbEpisodeForCatalog(imdb: string, season: number, episode: number): Slot {
	if (imdb !== 'tt9335498') return { season, episode };
	const slot = imdbEpisodeOf({ id: DEMON_SLAYER, season: tmdbSeasonOf(DEMON_SLAYER, season), episode });
	return { season: slot.season, episode: slot.episode };
}

/** IMDb season 2 includes both Mugen Train and Entertainment District. */
export function imdbEpisodeOf<T extends Slot & { id: number }>(what: T): T {
	if (what.id !== DEMON_SLAYER || what.season < 3) return what;
	return { ...what, season: what.season - 1, episode: what.episode + (what.season === 3 ? 7 : 0) };
}

/**
 * Some shares contain both a merged season and separate copies of all the
 * seasons that spilled into it. Only trust that interpretation if the whole
 * merged run and every overlapping season are complete and contiguous.
 */
export function overlappingSeasonSlots(
	episodes: Slot[],
	metadata: { number: number; count: number }[]
): Map<string, Slot> {
	const counts = new Map(metadata.filter((s) => s.number > 0 && s.count > 0).map((s) => [s.number, s.count]));
	const listed = new Map<number, Set<number>>();
	for (const { season, episode } of episodes) {
		const run = listed.get(season) ?? new Set<number>();
		run.add(episode);
		listed.set(season, run);
	}
	const complete = (run: Set<number> | undefined, count: number) =>
		run?.size === count && [...run].every((episode) => episode >= 1 && episode <= count);
	const slots = new Map<string, Slot>();
	for (const [season, run] of listed) {
		const firstCount = counts.get(season);
		if (!firstCount || run.size <= firstCount || !complete(run, run.size)) continue;
		let passed = firstCount;
		const overlap = new Map<string, Slot>();
		for (let next = season + 1; passed < run.size; next++) {
			const count = counts.get(next);
			if (!count || !complete(listed.get(next), count)) break;
			for (let episode = 1; episode <= count; episode++) overlap.set(`${season}-${passed + episode}`, { season: next, episode });
			passed += count;
		}
		if (passed === run.size) for (const [from, to] of overlap) slots.set(from, to);
	}
	return slots;
}
