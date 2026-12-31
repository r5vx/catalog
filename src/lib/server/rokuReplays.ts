/** A replay as the Roku's LiveScreen shows it (the same shape its games and channels have). */
import { SPORT_COLORS, sportLabel, sportPicture } from '$lib/live';
import { replayPicture } from './replaysFeed';
import type { FeedItem } from './sources/replayFeed';

export type RokuReplayItem = {
	id: string;
	replay: string;
	label: string;
	sub: string;
	on: boolean;
	channels: never[];
	game: string;
	poster: string;
	logos: never[];
	sport: string;
	sportColor: string;
	sportPicture: string;
};

/** One replay feed item as a Roku tile: "channel:<video>" for a YouTube upload, its site id otherwise. */
export function rokuReplayItem(item: FeedItem, origin: string, say: (line: string) => string): RokuReplayItem {
	const replay = item.from === 'channel' ? `channel:${item.id}` : item.id;
	const poster = item.poster ?? (item.from === 'channel' ? replayPicture(item.id) : '');
	return {
		id: `replay-${replay}`,
		replay,
		label: item.title,
		sub: say([item.line, item.kind].filter(Boolean).join(' · ')),
		on: false,
		channels: [],
		game: '',
		poster,
		logos: [],
		sport: say(sportLabel(item.sport)),
		sportColor: SPORT_COLORS[item.sport] ?? SPORT_COLORS.other,
		sportPicture: new URL(sportPicture(item.sport), origin).href
	};
}
