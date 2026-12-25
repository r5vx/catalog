/** One episode of a show, by its numbers. */
export type Place = { season: number; episode: number };
export const isAfter = (a: Place, b: Place) => a.season > b.season || (a.season === b.season && a.episode > b.episode);

/** How far into an episode, and when that was saved. `again`: its turn came (or it began) another time after it had been seen. */
type SavedPlace = { place: number; duration: number; again: number; updated: string };
/**
 * Which place in an episode counts, ours or one from another computer: the farther of the two (owner, 2026-11-14: "for tv
 * shows make it accept the one that has farther progress"), whichever was saved last. But seen to the end on one and being
 * watched another time on the other, the one saved last: the old end was always farther, and took a rewatch away.
 */
export function whichPlace(ours: SavedPlace, theirs: SavedPlace): 'ours' | 'theirs' | 'same' {
	const seen = (one: SavedPlace) => one.duration > 0 && one.place >= one.duration * 0.9;
	const place = (one: SavedPlace) => (one.again && seen(one) ? 0 : one.place);
	const byTime = Boolean(ours.again) !== Boolean(theirs.again) && seen(ours.again ? theirs : ours);
	const [mine, other] = byTime ? [ours.updated, theirs.updated] : [place(ours), place(theirs)];
	if (mine === other) {
		// Same place but one side started another viewing after finishing: the newer flag must travel.
		if (Boolean(ours.again) === Boolean(theirs.again)) return 'same';
		if (ours.updated === theirs.updated) return ours.again ? 'ours' : 'theirs';
		return ours.updated > theirs.updated ? 'ours' : 'theirs';
	}
	return mine > other ? 'ours' : 'theirs';
}
