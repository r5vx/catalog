import { json } from '@sveltejs/kit';
import type { ReplayCard } from '$lib/live';
import { replayCard, replayFeed, playsForList } from '$lib/server/replaysFeed';
import type { RequestHandler } from './$types';

const PAGE = 24;

/**
 * Live TV's Replays, newest first, a page at a time (?offset=): the sites' own (sources/replays.ts), the
 * official channels' (sources/publisherReplays.ts, including the pre-2009 NFL archive), by sport, esports game and search.
 * Ones known not to play yet are left out (server/replayAnswer.ts), and every channel's is checked with YouTube before it's
 * shown (owner, 2026-11-26: "why cant we just make sure they all work ourselves").
 */
export const GET: RequestHandler = async ({ url }) => {
	const { items, counts, games } = await replayFeed({
		sports: url.searchParams.get('sports') || '',
		sport: url.searchParams.get('sport') || 'all',
		game: url.searchParams.get('game') || '',
		q: url.searchParams.get('q') || ''
	});
	let offset = Math.min(items.length, Math.max(0, Math.trunc(Number(url.searchParams.get('offset'))) || 0));
	const page: ReplayCard[] = [];
	// (At most four rounds of asking, so a run of removed videos can't hold the page up.)
	for (let round = 0; round < 4 && offset < items.length && page.length < PAGE; round++) {
		const batch = items.slice(offset, offset + PAGE - page.length);
		offset += batch.length;
		const plays = await Promise.all(batch.map(playsForList));
		for (const [i, item] of batch.entries()) if (plays[i]) page.push(replayCard(item));
	}
	return json({ items: page, counts, games, next: offset < items.length ? offset : null });
};
