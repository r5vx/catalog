/**
 * Where a source's episodes go in TMDB's season, by what they're called. For the free sources (Plex, Pluto TV,
 * Tubi, Xumo Play), whose numbers can't be taken at their word: some count a double-length opening as two, so
 * everything after it is one off (Deep Space Nine), some go by the order it was filmed in (Becker), and some
 * have another show of the same name altogether (Antiques Roadshow, the American one for the British).
 * Tried on 36 shows on 2026-12-14: by number alone, 482 of 1,560 episodes were another one than the page said.
 */
import { numbersAsDigits } from '../../numberWords';
import { kept } from '../kept';
import { tmdbGet } from '../metadata/tmdb';

export type Theirs = { number: number; name: string };
export type Ours = { episode: number; name: string };

/** A season's episodes and their names, kept a week. Null when TMDB did not answer. */
const namesOf = (show: number, season: number) =>
	kept<Ours[]>(`episode-names1|${show}|${season}`, 7 * 24, async () => {
		const answer = await tmdbGet<{ episodes?: { episode_number: number; name?: string }[] }>(`/tv/${show}/season/${season}`);
		return answer && (answer.episodes ?? []).map((one) => ({ episode: one.episode_number, name: one.name ?? '' }));
	});

/** Words that say nothing of which episode it is. */
const EMPTY = new Set(['the', 'a', 'an', 'and', 'of', 'part', 'pt', 'episode', 'ep', 'chapter']);
const ROMAN: Record<string, string> = { ii: '2', iii: '3', iv: '4' };

function wordsOf(name: string): string[] {
	const plain = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '');
	return numbersAsDigits(plain.replace(/[^a-z0-9]+/g, ' ')).split(' ').filter((word) => word && !EMPTY.has(word)).map((word) => ROMAN[word] ?? word);
}
const isNumber = (word: string) => /^\d+$/.test(word);

/** How alike two names are, 0 to 1. "Part 1" is not "Part 2", whatever else they share. */
function alike(a: string[], b: string[]): number {
	if (!a.length || !b.length) return 0;
	const [x, y] = [new Set(a), new Set(b)];
	const [n, m] = [a.filter(isNumber), b.filter(isNumber)];
	if (n.length && m.length && !n.some((word) => m.includes(word))) return 0;
	return [...x].filter((word) => y.has(word)).length / Math.max(x.size, y.size);
}

/** Names that can't tell one episode from the next: "Episode 4", or the show's own name on every one. */
function sayNothing(names: string[][]): boolean {
	const count = new Map<string, number>();
	for (const words of names) {
		const bare = words.filter((word) => !isNumber(word)).join(' ');
		count.set(bare, (count.get(bare) ?? 0) + 1);
	}
	return Math.max(0, ...count.values()) > names.length / 2;
}

/**
 * For each of `theirs`, in order, its number in TMDB's season (0: none of them). Null when the names can't
 * tell, so the numbers have to do; every one 0 when they say it's another show.
 */
export function placeByName(theirs: Theirs[], ours: Ours[]): number[] | null {
	const a = theirs.map((one) => wordsOf(one.name));
	const b = ours.map((one) => wordsOf(one.name));
	if (!theirs.length || !ours.length || sayNothing(a) || sayNothing(b)) return null;

	// Pairs that are each other's best.
	const score = a.map((one) => b.map((other) => alike(one, other)));
	const bestOf = (row: number[]) => row.reduce((best, value, i) => (value > (row[best] ?? 0) ? i : best), 0);
	const place = theirs.map(() => 0);
	let named = 0;
	for (const [i, row] of score.entries()) {
		const j = bestOf(row);
		if (row[j] < 0.5 || bestOf(score.map((one) => one[j])) !== i) continue;
		place[i] = ours[j].episode;
		named++;
	}
	const least = Math.min(theirs.length, ours.length);
	if (named < Math.max(2, least * 0.3)) return least >= 5 && named <= least * 0.1 ? place.map(() => 0) : null;

	// The rest by their numbers, as far off as the named ones around them, where that place is still free.
	const taken = new Set(place.filter(Boolean));
	const known = new Set(ours.map((one) => one.episode));
	const offBy = theirs.map((one, i) => (place[i] ? place[i] - one.number : null));
	for (const [i, one] of theirs.entries()) {
		if (place[i]) continue;
		const before = offBy.slice(0, i).findLast((off) => off !== null);
		const after = offBy.slice(i + 1).find((off) => off !== null);
		const at = [before, after, 0].map((off) => (off == null ? 0 : one.number + off)).find((n) => known.has(n) && !taken.has(n));
		if (!at) continue;
		place[i] = at;
		taken.add(at);
	}
	return place;
}

/** The same for one season of a TMDB show. Null as well when TMDB did not answer. */
export async function placeInSeason(show: number, season: number, theirs: Theirs[]): Promise<number[] | null> {
	const ours = theirs.length ? await namesOf(show, season).catch(() => null) : null;
	return ours && placeByName(theirs, ours);
}
