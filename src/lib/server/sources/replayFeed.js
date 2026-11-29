/*
 * Live TV's Replays as one list, newest first: the games the schedule's sites keep (recent, a few
 * hundred at most) and the official channels' replays (over 124,000). Every request (opening
 * Replays, picking a sport, each page while scrolling) used to sort and search all of them again,
 * 1.1 to 1.9 s each (2026-11-29). Now the channels' list is sorted once (`prepareReplays`), what
 * matches a filter is kept, and only the recent games are merged in each time.
 */

/** Newest first; on the same day the schedule's own replay before a channel's, then by id. */
const newestFirst = (a, b) =>
	a.date < b.date ? 1 : a.date > b.date ? -1 : a.from !== b.from ? (a.from === 'recent' ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

const textOf = (item) => `${item.title} ${item.line} ${item.channel ?? ''} ${item.game ?? ''}`.toLowerCase();

/** A list that doesn't change, sorted once, with each one's search text and room for kept answers. */
export function prepareReplays(items) {
	const sorted = items.slice().sort(newestFirst);
	return { items: sorted, texts: sorted.map(textOf), kept: new Map() };
}

/** Kept answers per filter: the last few (each holds only references to the items). */
const KEEP = 16;
function keep(prepared, key, make) {
	const hit = prepared.kept.get(key);
	if (hit) {
		// Most recently used last.
		prepared.kept.delete(key);
		prepared.kept.set(key, hit);
		return hit;
	}
	const made = make();
	prepared.kept.set(key, made);
	if (prepared.kept.size > KEEP) prepared.kept.delete(prepared.kept.keys().next().value);
	return made;
}

/** Two lists already newest first, as one. */
function mergeSorted(a, b) {
	if (!a.length) return b;
	if (!b.length) return a;
	const out = new Array(a.length + b.length);
	let i = 0;
	let j = 0;
	let k = 0;
	while (i < a.length && j < b.length) out[k++] = newestFirst(a[i], b[j]) <= 0 ? a[i++] : b[j++];
	while (i < a.length) out[k++] = a[i++];
	while (j < b.length) out[k++] = b[j++];
	return out;
}

function count(items, counts, games) {
	for (const item of items) {
		counts[item.sport] = (counts[item.sport] ?? 0) + 1;
		if (item.sport === 'esports' && item.game) games[item.game] = (games[item.game] ?? 0) + 1;
	}
}

/**
 * The replays matching the filters, newest first, with how many each sport (and esports game)
 * has among the profile's sports and the search, for the chips. `channels` is a plain list or
 * one made by `prepareReplays` (much faster when asked again and again).
 */
export function mergeReplayFeed(recent, channels, { sports = [], sport = 'all', game = '', q = '' } = {}) {
	const prepared = Array.isArray(channels) ? prepareReplays(channels) : channels;
	const allowedList = sports.filter(Boolean).sort();
	const allowed = new Set(allowedList);
	const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
	const fits = (item, text) => (!allowed.size || allowed.has(item.sport)) && words.every((word) => text.includes(word));

	// The channels' replays that fit the profile's sports and the search, and their counts.
	const baseKey = `${allowedList.join(',')}|${words.join(' ')}`;
	const base = keep(prepared, `base|${baseKey}`, () => {
		const items = [];
		for (let i = 0; i < prepared.items.length; i++) if (fits(prepared.items[i], prepared.texts[i])) items.push(prepared.items[i]);
		const counts = {};
		const games = {};
		count(items, counts, games);
		return { items, counts, games };
	});
	const picked = (item) => (sport === 'all' || item.sport === sport) && (!game || item.game === game);
	const shown = sport === 'all' && !game ? base.items : keep(prepared, `shown|${baseKey}|${sport}|${game}`, () => base.items.filter(picked));

	// The schedule's own replays: few, so worked out each time.
	const recentFit = recent.filter((item) => fits(item, textOf(item))).sort(newestFirst);
	const counts = { ...base.counts };
	const games = { ...base.games };
	count(recentFit, counts, games);
	return { items: mergeSorted(recentFit.filter(picked), shown), counts, games };
}

export function replayFeedPage(items, offset, pageSize = 24) {
	const start = Math.min(items.length, Math.max(0, Math.trunc(Number(offset)) || 0));
	return { items: items.slice(start, start + pageSize), next: start + pageSize < items.length ? start + pageSize : null };
}
