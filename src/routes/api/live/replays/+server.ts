import { json } from '@sveltejs/kit';
import { replayList } from '$lib/server/sources/replays';
import { replayCondensedOnly, replayNotReady } from '$lib/server/replayAnswer';
import { replayLine } from '$lib/live';
import { videoListing } from '$lib/server/sources/videoListing';
import { mergeReplayFeed, replayFeedPage, type FeedItem } from '$lib/server/sources/replayFeed.js';
import type { RequestHandler } from './$types';

/*
 * The official channels' replays (over 124,000, a 28 MB list) are loaded only when Replays asks
 * for them, or a moment after Live TV opens (`warmChannelReplays`): loaded with this route, they
 * held up Live TV's first page, schedule included, by about a second (2026-11-29).
 */
const channelReplays = () => import('$lib/server/sources/publisherReplays');
let warming = false;
function warmChannelReplays() {
	if (warming) return;
	warming = true;
	// (After the page's other asks are answered: making the list takes the server half a second.)
	setTimeout(() => {
		channelReplays()
			.then((list) => list.publisherReplayFeed())
			.catch(() => (warming = false));
	}, 1500);
}

/**
 * Replays of past games (sources/replays.ts), newest first: for Live TV's Replays. Ones known not
 * to play yet are left out (server/replayAnswer.ts).
 */
export const GET: RequestHandler = async ({ url }) => {
	if (url.searchParams.get('publisher') === '1') return json(await (await channelReplays()).publisherReplayPage(url.searchParams));
	if (url.searchParams.get('feed') === '1') {
		const { publisherReplayFeed } = await channelReplays();
		const recent: FeedItem[] = (await replayList().catch(() => []))
			.filter((replay) => !replayNotReady(replay.id))
			.map((replay) => {
				const item = { ...replay, condensed: replayCondensedOnly(replay.id) };
				return {
					from: 'recent',
					id: item.id,
					sport: item.sport,
					title: item.title,
					line: replayLine(item),
					date: item.date,
					poster: item.poster,
					condensed: item.condensed,
					channel: item.league
				};
			});
		const filtered = mergeReplayFeed(recent, publisherReplayFeed(), {
			sports: (url.searchParams.get('sports') || '').split(','),
			sport: url.searchParams.get('sport') || 'all',
			game: url.searchParams.get('game') || '',
			q: url.searchParams.get('q') || ''
		});
		const pageSize = 24;
		let offset = Math.min(filtered.items.length, Math.max(0, Math.trunc(Number(url.searchParams.get('offset'))) || 0));
		const items: FeedItem[] = [];
		for (let round = 0; round < 4 && offset < filtered.items.length && items.length < pageSize; round++) {
			const { items: batch } = replayFeedPage(filtered.items, offset, pageSize - items.length);
			offset += batch.length;
			const listings = await Promise.all(batch.map((item) => item.from === 'channel' ? videoListing(item.id) : 'available'));
			batch.forEach((item, index) => {
				if (listings[index] !== 'unavailable') items.push(item);
			});
		}
		return json({ items, counts: filtered.counts, games: filtered.games, next: offset < filtered.items.length ? offset : null });
	}
	warmChannelReplays();
	const replays = (await replayList().catch(() => [])).filter((r) => !replayNotReady(r.id));
	return json({ replays: replays.map(({ page: _page, ...replay }) => ({ ...replay, condensed: replayCondensedOnly(replay.id) })) });
};
