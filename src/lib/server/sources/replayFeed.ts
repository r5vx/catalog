/*
 * Live TV's Replays as one list, newest first: the games the schedule's sites keep (recent, a few
 * hundred at most) and the official channels' replays (over 124,000). Every request (opening
 * Replays, picking a sport, each page while scrolling) used to sort and search all of them again,
 * 1.1 to 1.9 s each (2026-11-29). Now the channels' list is sorted once (`prepareReplays`), what
 * matches a filter is kept, and only the recent games are merged in each time.
 */
import type { Sport } from '../../live';
import { plainLetters } from '../teamNames';

export type FeedItem = {
	/** One of the sites' own, or an official channel's (its id is the YouTube video). */
	from: 'recent' | 'channel';
	id: string;
	sport: Sport;
	/** What its card says it is: a league, a channel, or the game in esports. */
	kind: string;
	title: string;
	line: string;
	date: string;
	poster: string | null;
	/** Whose it is, to see more from it. */
	channel: string;
};

/** A list that doesn't change, sorted once, with each one's search text and room for kept answers. */
export type PreparedReplays = { items: FeedItem[]; texts: string[]; kept: Map<string, unknown> };

/** Newest first. */
const byDay = (a: FeedItem, b: FeedItem) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/** Small letters without accents ("munchen" finds München). Most titles have none, and skip the work. */
const plain = (text: string) => (/[^\x00-\x7f]/.test(text) ? plainLetters(text) : text.toLowerCase());
const textOf = (item: FeedItem) => plain(`${item.title} ${item.line} ${item.kind} ${item.channel}`);

export function prepareReplays(items: FeedItem[]): PreparedReplays {
	const sorted = items.slice().sort((a, b) => byDay(a, b) || (a.id < b.id ? -1 : 1));
	return { items: sorted, texts: sorted.map(textOf), kept: new Map() };
}

/** Kept answers per filter: the last few (each holds only references to the items). */
const KEEP = 16;
function keep<T>(prepared: PreparedReplays, key: string, make: () => T): T {
	const made = prepared.kept.has(key) ? (prepared.kept.get(key) as T) : make();
	// Most recently used last.
	prepared.kept.delete(key);
	prepared.kept.set(key, made);
	if (prepared.kept.size > KEEP) prepared.kept.delete(prepared.kept.keys().next().value!);
	return made;
}

/** Two lists already newest first, as one: on the same day `a`'s come first. */
function mergeSorted(a: FeedItem[], b: FeedItem[]): FeedItem[] {
	if (!a.length) return b;
	if (!b.length) return a;
	const out = new Array<FeedItem>(a.length + b.length);
	let i = 0;
	let j = 0;
	let k = 0;
	while (i < a.length && j < b.length) out[k++] = byDay(a[i], b[j]) <= 0 ? a[i++] : b[j++];
	while (i < a.length) out[k++] = a[i++];
	while (j < b.length) out[k++] = b[j++];
	return out;
}

type Counts = Record<string, number>;
function count(items: FeedItem[], counts: Counts, games: Counts) {
	for (const item of items) {
		counts[item.sport] = (counts[item.sport] ?? 0) + 1;
		if (item.sport === 'esports') games[item.kind] = (games[item.kind] ?? 0) + 1;
	}
}

/**
 * The replays matching the filters, newest first, with how many each sport (and esports game)
 * has among the profile's sports and the search, for the chips.
 */
export function mergeReplayFeed(
	recent: FeedItem[],
	channels: PreparedReplays,
	{ sports = [], sport = 'all', game = '', q = '' }: { sports?: string[]; sport?: string; game?: string; q?: string } = {}
): { items: FeedItem[]; counts: Counts; games: Counts } {
	const allowedList = sports.filter(Boolean).sort();
	const allowed = new Set(allowedList);
	const words = plain(q).trim().split(/\s+/).filter(Boolean);
	const fits = (item: FeedItem, text: string) =>
		(!allowed.size || allowed.has(item.sport)) && words.every((word) => text.includes(word) || item.sport.startsWith(word));

	// The channels' replays that fit the profile's sports and the search, and their counts.
	const baseKey = `${allowedList.join(',')}|${words.join(' ')}`;
	const base = keep(channels, `base|${baseKey}`, () => {
		const items = channels.items.filter((item, i) => fits(item, channels.texts[i]));
		const counts: Counts = {};
		const games: Counts = {};
		count(items, counts, games);
		return { items, counts, games };
	});
	const picked = (item: FeedItem) => (sport === 'all' || item.sport === sport) && (!game || item.kind === game);
	const shown = sport === 'all' && !game ? base.items : keep(channels, `shown|${baseKey}|${sport}|${game}`, () => base.items.filter(picked));

	// The sites' own replays: few, so worked out each time.
	const recentFit = recent.filter((item) => fits(item, textOf(item))).sort(byDay);
	const counts = { ...base.counts };
	const games = { ...base.games };
	count(recentFit, counts, games);
	return { items: mergeSorted(recentFit.filter(picked), shown), counts, games };
}
