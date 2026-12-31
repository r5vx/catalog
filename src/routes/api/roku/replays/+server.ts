import { json } from '@sveltejs/kit';
import { playsForList, replayFeed } from '$lib/server/replaysFeed';
import { rokuReplayItem, type RokuReplayItem } from '$lib/server/rokuReplays';
import { rokuSay } from '$lib/server/rokuWords';
import { languagePrefs } from '$lib/server/audioLanguage';
import { currentProfile } from '$lib/server/profile';
import type { FeedItem } from '$lib/server/sources/replayFeed';
import type { RequestHandler } from './$types';

const MOST = 30;
const checkedAt = new Map<string, { at: number; items: RokuReplayItem[] }>();

/**
 * Replays matching a Roku search (?q=): the sites' recent games, the official channels' games
 * and the pre-2009 NFL archive, newest first. The Roku's own search only sees its current rows,
 * so this is how a team's old games (e.g. "patriots") are found there. Kept 30 seconds per query.
 */
export const GET: RequestHandler = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	if (!q) return json({ items: [] });
	// (The items carry this server's origin in their poster addresses and the profile's language
	// in their text, so both are part of the key.)
	const words = languagePrefs();
	const key = `${url.origin}|${currentProfile()}|${words.app}|${words.dates}|${q.toLowerCase()}`;
	const kept = checkedAt.get(key);
	if (kept && Date.now() - kept.at < 30_000) return json({ items: kept.items });
	const { items } = await replayFeed({ q });
	const good: FeedItem[] = [];
	// (In pages of 24, like the computer's Replays: each channel upload is checked with YouTube.)
	for (let at = 0; at < items.length && good.length < MOST && at < 96; at += 24) {
		const batch = items.slice(at, at + 24);
		const plays = await Promise.all(batch.map((item) => playsForList(item).catch(() => true)));
		for (let i = 0; i < batch.length && good.length < MOST; i++) if (plays[i]) good.push(batch[i]);
	}
	const say = await rokuSay();
	const out = good.map((item) => rokuReplayItem(item, url.origin, say));
	checkedAt.set(key, { at: Date.now(), items: out });
	if (checkedAt.size > 20) checkedAt.delete(checkedAt.keys().next().value!);
	return json({ items: out });
};
