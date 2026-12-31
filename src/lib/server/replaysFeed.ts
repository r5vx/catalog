/**
 * Live TV's Replays feed, shared by the computer/phone/TV page (/api/live/replays) and the Roku
 * (/api/roku/live, /api/roku/replays): the sites' recent games (sources/replays.ts) and the
 * official channels' games (sources/publisherReplays.ts, including the pre-2009 NFL archive).
 */
import { replayDay, sportLabel, type ReplayCard } from '$lib/live';
import { channelReplays, replayCondensedOnly, replayNotReady } from './replayAnswer';
import { mergeReplayFeed, type FeedItem } from './sources/replayFeed';
import { listedDay, replayList } from './sources/replays';
import { videoListing } from './sources/videoListing';
import { rankGameReplays } from './gameReplayMatch';
import type { LiveContinueGame } from './db/queries';

export const replayPicture = (video: string) => `https://i.ytimg.com/vi/${video}/hqdefault.jpg`;

/** The sites' own recent replays as feed items; ones known not to play yet are left out. */
export async function recentReplayItems(): Promise<FeedItem[]> {
	const recent = (await replayList().catch(() => [])).filter((replay) => !replayNotReady(replay.id));
	return recent.map((replay): FeedItem => {
		const condensed = replayCondensedOnly(replay.id);
		return {
			from: 'recent',
			id: replay.id,
			sport: replay.sport,
			kind: replay.league || sportLabel(replay.sport),
			title: replay.title,
			line: [condensed ? `Condensed, ${condensed} min` : '', replay.date ? replayDay(replay.date) : replay.about || ''].filter(Boolean).join(' · '),
			date: listedDay(replay),
			poster: replay.poster,
			channel: replay.league
		};
	});
}

/** The whole replay feed for some filters: recent site games merged with all the channel games. */
export async function replayFeed(filters: { sports?: string; sport?: string; game?: string; q?: string } = {}) {
	const { channelReplayFeed } = await channelReplays();
	const recent = await recentReplayItems();
	return mergeReplayFeed(recent, channelReplayFeed(), {
		sports: (filters.sports || '').split(','),
		sport: filters.sport || 'all',
		game: filters.game || '',
		q: filters.q || ''
	});
}

/** A feed item as a ReplayCard, its id "channel:<video>" for a YouTube channel's upload. */
export function replayCard(item: FeedItem): ReplayCard {
	return item.from === 'recent'
		? { id: item.id, sport: item.sport, kind: item.kind, title: item.title, line: item.line, poster: item.poster, channel: item.channel }
		: { id: `channel:${item.id}`, sport: item.sport, kind: item.kind, title: item.title, line: item.line, poster: replayPicture(item.id), channel: item.channel };
}

/** Whether an item is still listed: a channel's upload is checked with YouTube (oEmbed), a site's always plays its page's servers. */
export const playsForList = async (item: FeedItem) => item.from === 'recent' || (await videoListing(item.id)) !== 'unavailable';

/**
 * A replay of a game that has finished, for its Continue Watching card: the same teams/sport near
 * its date, a full-game replay before highlights, and only one whose video still plays.
 */
export async function findGameReplay(game: LiveContinueGame): Promise<ReplayCard | null> {
	const work = (async () => {
		const { channelReplayFeed } = await channelReplays();
		const recent = await Promise.race([
			recentReplayItems().catch(() => [] as FeedItem[]),
			new Promise<FeedItem[]>((resolve) => setTimeout(() => resolve([]), 2500).unref?.())
		]);
		const ranked = rankGameReplays(game, [...recent, ...channelReplayFeed().items]);
		for (const item of ranked.slice(0, 4)) {
			if (await playsForList(item).catch(() => false)) return replayCard(item);
		}
		return null;
	})();
	// The card click must not hang: a slow feed or listing check gives way to the plain ended state.
	return Promise.race([
		work.catch(() => null),
		new Promise<null>((resolve) => setTimeout(() => resolve(null), 6500).unref?.())
	]);
}
