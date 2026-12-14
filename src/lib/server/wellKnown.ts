/**
 * Telling what people really know and watch from what merely came out, for Home (owner, 2026-12-13:
 * "make sure it's giving actually popular media").
 *
 * TMDB's own "popularity" is clicks on its site this week. A film big in one country can top it with
 * a dozen votes (Recep Ivedik 8: 797, the highest of the week, with 12), and five of the eight on Home's
 * slideshow had about that many or fewer. So clicks count only as far as votes back them up, votes
 * count themselves, and being in the week's trending list adds a little.
 */
export type Counted = { id: number; popularity?: number; vote_count?: number };

/** Where a title stands in the week's trending list, from 0; undefined when it isn't in it. */
export type Rank = (id: number) => number | undefined;

/** About 2 for something hardly anyone has seen, 3 for a title some have heard of, 5 and up for what everyone knows. */
export function fameOf(title: Counted, rank?: number): number {
	const votes = title.vote_count ?? 0;
	const clicks = Math.min(title.popularity ?? 0, votes * 3 + 20);
	const trending = rank === undefined ? 0 : rank < 20 ? 0.6 : rank < 40 ? 0.4 : 0.2;
	return Math.log10(votes + 1) + 0.8 * Math.log10(clicks + 1) + trending;
}

/** The least a title needs to be on Home. */
export const KNOWN = 3;
/** With too few of those, the best known of the rest fill a row up to this many, down to ENOUGH. */
const AT_LEAST = 8;
const ENOUGH = 2.4;

/** The ones people know, best known first, each once. */
export function mostKnown<T extends Counted>(titles: T[], rank: Rank, least = KNOWN): { title: T; fame: number }[] {
	const seen = new Set<number>();
	const all = titles
		.filter((title) => !seen.has(title.id) && seen.add(title.id))
		.map((title) => ({ title, fame: fameOf(title, rank(title.id)) }))
		.sort((a, b) => b.fame - a.fame);
	const known = all.filter((one) => one.fame >= least);
	return known.length >= AT_LEAST || least > KNOWN ? known : all.filter((one) => one.fame >= ENOUGH).slice(0, AT_LEAST);
}

/** Up to 1 for something out today, down to 0 at `days` old: the newer of two equally known titles comes first. */
export function freshness(date: string, days: number, now = Date.now()): number {
	const age = (now - Date.parse(`${date}T12:00:00`)) / 86_400_000;
	return Number.isFinite(age) ? Math.min(1, Math.max(0, 1 - age / days)) : 0;
}
