/**
 * Live TV from cdnlivetv: games per sport, each with the channels that show it (most only get
 * theirs shortly before they start). A channel is a player page, by its name.
 */
import { sportOf, type LiveGame, type Sport } from '$lib/live';
import { askSite, gameSite } from '../liveSite';

const ACCOUNT = 'user=cdnlivetv&plan=free';

const SPORTS: Record<string, Sport> = {
	Soccer: 'soccer', Football: 'soccer', Futsal: 'soccer',
	NFL: 'football', NCAA: 'football',
	NBA: 'basketball', NCAAW: 'basketball', Basketball: 'basketball',
	NHL: 'hockey', Hockey: 'hockey',
	MLB: 'baseball',
	Tennis: 'tennis',
	Golf: 'golf',
	UFC: 'fighting', MMA: 'fighting', WWE: 'fighting', Boxing: 'fighting',
	Cricket: 'cricket',
	Rugby: 'rugby',
	Motorsport: 'motorsport', Cycling: 'motorsport',
	Badminton: 'badminton',
	Darts: 'darts',
	Volleyball: 'olympics', 'Winter Sports': 'olympics',
	Handball: 'other', 'Horse Racing': 'other'
};

type Game = {
	gameID?: string;
	event?: string;
	homeTeam?: string;
	awayTeam?: string;
	tournament?: string;
	status?: string;
	/** "2026-12-06 18:00", in UTC. */
	start?: string;
	channels?: { channel_name?: string; url?: string }[];
};

export const cdnLiveTv = gameSite({
	name: 'cdnlivetv',
	key: 'cdn-schedule',
	from: 100_000,
	size: 900_000,
	referrer: 'https://cdnlivetv.tv/',
	async read(number) {
		const answer = (await (await askSite(`https://api.cdnlivetv.is/api/v1/events/sports/?${ACCOUNT}`)).json()) as Record<string, unknown>;
		const sports = Object.entries((answer['cdn-live-tv'] ?? answer) as Record<string, Game[]>).filter(([, games]) => Array.isArray(games));
		if (!sports.some(([, games]) => games.length)) throw new Error('no games in the answer');
		const games = new Map<string, LiveGame>();
		for (const [name, listed] of sports) {
			for (const game of listed) {
				const title = game.event?.trim() || [game.homeTeam, game.awayTeam].filter(Boolean).join(' vs ');
				const start = Date.parse(`${game.start?.replace(' ', 'T')}Z`);
				const channels = (game.channels ?? []).flatMap(({ channel_name, url }) => {
					const channel = channel_name?.trim();
					if (!channel) return [];
					const player = url ? new URL(url, 'https://cdnlivetv.is').href : `https://cdnlivetv.tv/api/v1/channels/player/?name=${encodeURIComponent(channel)}&${ACCOUNT}`;
					return [{ id: number(channel, player), name: channel }];
				});
				if (!game.gameID || !title || !start || !channels.length || game.status === 'CANC') continue;
				const league = game.tournament?.trim() ?? '';
				games.set(game.gameID, {
					id: `cdn-${game.gameID}`,
					sport: sportOf(`${league} ${title}`) ?? (name === 'NCAA' ? undefined : SPORTS[name]) ?? sportOf(name) ?? 'other',
					league,
					title,
					start,
					channels: channels.filter((c, at) => channels.findIndex((other) => other.id === c.id) === at)
				});
			}
		}
		return { games: [...games.values()] };
	}
});
