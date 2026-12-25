import { json } from '@sveltejs/kit';
import { replayDay, sportLabel, type ReplayCard } from '$lib/live';
import { channelReplays, replayCondensedOnly, replayNotReady } from '$lib/server/replayAnswer';
import { mergeReplayFeed, type FeedItem } from '$lib/server/sources/replayFeed';
import { listedDay, replayList } from '$lib/server/sources/replays';
import { videoListing } from '$lib/server/sources/videoListing';
import type { RequestHandler } from './$types';

const PAGE = 24;

/**
 * Live TV's Replays, newest first, a page at a time (?offset=): the sites' own (sources/replays.ts) and the official
 * channels' (sources/publisherReplays.ts), by sport, esports game and search. Ones known not to play yet are left out
 * (server/replayAnswer.ts), and every channel's is checked with YouTube before it's shown (owner, 2026-11-26: "why
 * cant we just make sure they all work ourselves").
 */
export const GET: RequestHandler = async ({ url }) => {
	const { channelReplayFeed, videoPicture } = await channelReplays();
	const recent = (await replayList().catch(() => []))
		.filter((replay) => !replayNotReady(replay.id))
		.map((replay): FeedItem => {
			const condensed = replayCondensedOnly(replay.id);
			return {
				from: 'recent',
				id: replay.id,
				sport: replay.sport,
				kind: replay.league || sportLabel(replay.sport),
				title: replay.title,
				line: [condensed ? `Condensed, ${condensed} min` : '', replayDay(replay.date)].filter(Boolean).join(' · '),
				date: listedDay(replay),
				poster: replay.poster,
				channel: replay.league
			};
		});
	const { items, counts, games } = mergeReplayFeed(recent, channelReplayFeed(), {
		sports: (url.searchParams.get('sports') || '').split(','),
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
		const plays = await Promise.all(batch.map(async (item) => item.from === 'recent' || (await videoListing(item.id)) !== 'unavailable'));
		for (const [i, { from, id, sport, kind, title, line, poster, channel }] of batch.entries()) {
			if (!plays[i]) continue;
			page.push({ sport, kind, title, line, channel, ...(from === 'recent' ? { id, poster } : { id: `channel:${id}`, poster: videoPicture(id) }) });
		}
	}
	return json({ items: page, counts, games, next: offset < items.length ? offset : null });
};
