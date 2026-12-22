import { getOrderCache, saveOrderCache } from '../db/queries';
import type { FillerMark } from '$lib/episodeMarks';
import { fetchRomajiTitle } from './anilist';
import { malEpisodeOf } from './skiptimes';

/**
 * Which of an anime's episodes are filler (not in the manga) or recaps, from MyAnimeList through
 * Jikan (free, no key). MyAnimeList has each season as its own entry, so an episode is found by
 * counting from the show's first (`malEpisodeOf`), and the marks go back with the day each aired:
 * the page checks that against its own list before marking anything (episodeMarks.ts).
 *
 * Jikan allows three questions a second and sixty a minute, and is out of reach for hours at times:
 * one question at a time, and after one that isn't answered none for ten minutes. What it said is
 * kept: two weeks for a page of episodes that's full, two days for a show's last page.
 */
const DAY = 24 * 60 * 60 * 1000;
const PER_PAGE = 100;
const GAP = 400;
const REST = 10 * 60 * 1000;

type Page = { last: boolean; marks: { episode: number; kind: FillerMark['kind']; aired: string | null }[] };
type Answer = { pagination?: { has_next_page?: boolean }; data?: { mal_id: number; aired?: string | null; filler?: boolean; recap?: boolean }[] };

let restUntil = 0;
let line: Promise<unknown> = Promise.resolve();
const asking = new Map<string, Promise<Page | null>>();

/** One page of an entry's episodes; null when it couldn't be asked. */
function pageOf(malId: number, page: number): Promise<Page | null> {
	const key = `mal-episodes1|${malId}|${page}`;
	const kept = getOrderCache(key);
	const known = kept?.value as Page | undefined;
	if (kept && known && Date.now() - kept.at < (known.last ? 2 * DAY : 14 * DAY)) return Promise.resolve(known);
	const pending = asking.get(key);
	if (pending) return pending;

	const work = line.then(async () => {
		// (Not reached: what was kept before is still right, episodes don't stop being filler.)
		if (Date.now() < restUntil) return known ?? null;
		try {
			const response = await fetch(`https://api.jikan.moe/v4/anime/${malId}/episodes?page=${page}`, {
				headers: { 'User-Agent': 'Catalog/4 (personal media library)', Accept: 'application/json' },
				signal: AbortSignal.timeout(10_000)
			});
			if (!response.ok) throw new Error(`Jikan said ${response.status}`);
			const answer = (await response.json()) as Answer;
			if (!Array.isArray(answer.data)) throw new Error('Jikan sent something else');
			const found: Page = {
				last: !answer.pagination?.has_next_page,
				marks: answer.data
					.filter((one) => one.filler || one.recap)
					.map((one) => ({ episode: one.mal_id, kind: one.filler ? 'filler' : 'recap', aired: one.aired?.slice(0, 10) ?? null }))
			};
			saveOrderCache(key, found, Date.now());
			return found;
		} catch {
			restUntil = Date.now() + REST;
			return known ?? null;
		} finally {
			await new Promise((done) => setTimeout(done, GAP));
		}
	});
	line = work.catch(() => {});
	asking.set(key, work);
	void work.finally(() => asking.delete(key));
	return work;
}

/**
 * The marks for `count` episodes after the show's first `before`. `at`: which of those it is by
 * counting (1 is the first), which can be outside them when the two lists count differently.
 */
export async function fillerMarks(title: string, year: string, before: number, count: number): Promise<FillerMark[]> {
	const spots = async (name: string) => {
		// Each entry these episodes are in, with the place of its own first episode among them.
		const starts = new Map<number, { zero: number; pages: Set<number> }>();
		for (let n = 1; n <= count; n++) {
			const spot = await malEpisodeOf(name, before + n, year).catch(() => null);
			if (!spot) continue;
			const entry = starts.get(spot.malId) ?? { zero: n - spot.episode, pages: new Set<number>() };
			entry.pages.add(Math.ceil(spot.episode / PER_PAGE));
			starts.set(spot.malId, entry);
		}
		return starts;
	};
	let entries = await spots(title);
	if (!entries.size) {
		const romaji = await fetchRomajiTitle(title).catch(() => null);
		if (romaji && romaji !== title) entries = await spots(romaji);
	}
	const out: FillerMark[] = [];
	for (const [malId, { zero, pages }] of entries) {
		for (const page of pages) {
			const found = await pageOf(malId, page);
			for (const one of found?.marks ?? []) out.push({ at: zero + one.episode, kind: one.kind, aired: one.aired });
		}
	}
	return out;
}
