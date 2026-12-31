/**
 * Live TV from StreamFree: events per sport, each with a key. Asked with the key, the site says
 * where the event's players are.
 */
import { sportOf, type LiveGame, type Sport } from '$lib/live';
import { askSite, gameSite } from '../liveSite';

// Its domain rotates; the mirror directory (strmfree.link) currently lists these, newest first.
const SITES = ['https://strmfree.pk', 'https://streamfree.top'];
const JSON_PLEASE = { Accept: 'application/json' };

async function askAt<T>(site: string, path: string, referer = ''): Promise<T> {
	const response = await askSite(`${site}${path}`, {
		headers: { ...JSON_PLEASE, ...(referer ? { Referer: new URL(referer, site).href } : {}) },
		timeout: 15_000
	});
	if (!response.ok) throw new Error(`answered ${response.status}`);
	const body = (await response.json()) as T;
	if (!body || typeof body !== 'object') throw new Error('bad JSON');
	return body;
}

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
	referrer: `${SITES[0]}/`,
	async read(number) {
		let last: unknown = 'no mirror answered';
		for (const site of SITES) {
			try {
				const answer = await askAt<{ streams?: Record<string, Event[]> }>(site, '/streams');
				const games: LiveGame[] = [];
				for (const [category, events] of Object.entries(answer.streams ?? {})) {
					if (!Array.isArray(events)) continue;
					for (const { name, stream_key: key, match_timestamp, league, is_external } of events) {
						const start = Number(match_timestamp) * 1000;
						if (is_external || !name || !key || !(start > 0)) continue;
						games.push({
							id: `sf-${key}`,
							sport: SPORTS[category.toLowerCase()] ?? sportOf(`${league ?? ''} ${name}`) ?? sportOf(category) ?? 'other',
							league: String(league ?? '').trim(),
							title: name.trim(),
							start,
							channels: [{ id: number(key, key), name: 'StreamFree' }]
						});
					}
				}
				if (!games.length) throw new Error('no events in the answer');
				return { games };
			} catch (error) { last = error; }
		}
		throw last;
	},
	async player(key) {
		for (const site of SITES) {
			try {
				const answer = await askAt<{ sources?: { url?: string; live?: boolean }[] }>(site, `/api/v1/sources/${encodeURIComponent(key)}`, '/');
				const players = (answer.sources ?? []).filter((source) => source.url);
				const player = players.find((source) => source.live) ?? players[0];
				if (player) return new URL(player.url!, site).href;
			} catch {}
		}
		return null;
	}
});
