/**
 * Live TV from StreamFree: events per sport, each with a key. Asked with the key, the site says
 * where the event's players are.
 */
import { sportOf, type LiveGame, type Sport } from '$lib/live';
import { askSite, gameSite } from '../liveSite';

const SITE = 'https://streamfree.top';
const JSON_PLEASE = { Accept: 'application/json' };

const SPORTS: Record<string, Sport> = {
	soccer: 'soccer', basketball: 'basketball', hockey: 'hockey', combat: 'fighting', baseball: 'baseball',
	football: 'football', racing: 'motorsport', tennis: 'tennis', cricket: 'cricket'
};

type Event = { name?: string; stream_key?: string; /** In seconds. */ match_timestamp?: number; league?: string; is_external?: boolean };

export const streamFree = gameSite({
	name: 'StreamFree',
	key: 'streamfree-schedule',
	from: 3_000_000,
	size: 1_000_000,
	referrer: `${SITE}/`,
	async read(number) {
		const answer = (await (await askSite(`${SITE}/streams`, { headers: JSON_PLEASE })).json()) as { streams?: Record<string, Event[]> };
		const games: LiveGame[] = [];
		for (const [category, events] of Object.entries(answer.streams ?? {})) {
			if (!Array.isArray(events)) continue;
			for (const { name, stream_key: key, match_timestamp, league, is_external } of events) {
				const start = Number(match_timestamp) * 1000;
				if (is_external || !name || !key || !(start > 0)) continue;
				games.push({
					id: `sf-${key}`,
					sport: SPORTS[category] ?? sportOf(name) ?? 'other',
					league: String(league ?? '').trim(),
					title: name.trim(),
					start,
					channels: [{ id: number(key, key), name: 'StreamFree' }]
				});
			}
		}
		if (!games.length) throw new Error('no events in the answer');
		return { games };
	},
	async player(key) {
		const answer = (await (await askSite(`${SITE}/api/v1/sources/${encodeURIComponent(key)}`, { headers: { ...JSON_PLEASE, Referer: `${SITE}/` }, timeout: 15_000 })).json()) as {
			sources?: { url?: string; live?: boolean }[];
		};
		const players = (answer.sources ?? []).filter((source) => source.url);
		const player = players.find((source) => source.live) ?? players[0];
		return player ? new URL(player.url!, SITE).href : null;
	}
});
