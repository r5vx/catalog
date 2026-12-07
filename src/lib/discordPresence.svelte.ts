import { ANIME_GAME_NAME } from './gameNames';

export type DiscordActivity = {
	kind: 'video' | 'live' | 'game';
	title: string;
	episode?: string;
	poster?: string | null;
	paused?: boolean;
	start?: number;
	end?: number;
};

type Preference = { enabled: boolean; hideTitle: boolean; hideGames?: boolean };
type Report = Preference & { profile: number; activity: DiscordActivity | null };

export const discordPlayback = $state<{ activity: DiscordActivity | null }>({ activity: null });
export const discordLocal = $state<{ override: { profile: number; preference: Preference } | null }>({ override: null });

export function reportDiscord(report: Report) {
	(window as Window & { catalogDiscord?: { update(report: Report): void } }).catalogDiscord?.update({
		...report,
		activity: report.activity && { ...report.activity }
	});
}

export function gameActivity(path: string): DiscordActivity | null {
	const title = path === '/catasong' ? 'Catasong' : path === '/catasong/anime' ? ANIME_GAME_NAME :
		path === '/games/movie' ? 'Freeze Frame' : '';
	return title ? { kind: 'game', title } : null;
}
