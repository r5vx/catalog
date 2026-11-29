import type { Sport } from '$lib/live';

export type FeedItem = {
	from: 'recent' | 'channel';
	id: string;
	sport: Sport;
	game?: string;
	title: string;
	line: string;
	date: string;
	poster: string | null;
	condensed?: number | null;
	channel?: string;
};

/** A list sorted once for `mergeReplayFeed` (see replayFeed.js). */
export type PreparedReplays = { items: FeedItem[]; texts: string[]; kept: Map<string, unknown> };

export function prepareReplays(items: FeedItem[]): PreparedReplays;

export function mergeReplayFeed(
	recent: FeedItem[],
	channels: FeedItem[] | PreparedReplays,
	filters?: { sports?: string[]; sport?: string; game?: string; q?: string }
): { items: FeedItem[]; counts: Record<string, number>; games: Record<string, number> };

export function replayFeedPage(items: FeedItem[], offset: number, pageSize?: number): { items: FeedItem[]; next: number | null };
