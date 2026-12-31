/**
 * Live TV from OnDemand: events per sport with their teams' badges, each on one or more channels
 * (TNT Sports 2 UK, Sky Sport 2 NZ…), and a few channels that are always on. The player asks for a
 * "Retry" click first, which electron/liveCapture.cjs gives it.
 */
import { sportOf, type LiveGame, type Sport } from '$lib/live';
import { countryOf } from '../liveCountries';
import { UA, askSite, gameSite, type AlwaysOn } from '../liveSite';

const SITE = 'https://ondemand.st';

const SPORTS: Record<string, Sport> = {
	football: 'soccer', 'american-football': 'football', basketball: 'basketball', hockey: 'hockey', cricket: 'cricket',
	snooker: 'pool', darts: 'darts', f1: 'motorsport', 'motor-sports': 'motorsport', rugby: 'rugby', fight: 'fighting',
	volleyball: 'olympics', handball: 'other'
};

type Side = { name?: string; badge?: string };
type Stream = {
	id?: string;
	name?: string;
	league?: string;
	category_name?: string;
	/** In seconds. */
	starts_at?: number;
	always_live?: number;
	teams?: { home?: Side; away?: Side };
	sources?: { id?: string; name?: string; embed?: string }[];
};

/** "Server 2 SD" says nothing beside the other sites' channels: "OnDemand 2 SD". Null for a channel's real name. */
function server(name: string): string | null {
	const [all, before, number, after] = /^(HD |SD )?server(?: (\d+))?( HD| SD)?$/i.exec(name) ?? [];
	return all ? ['OnDemand', Number(number) > 1 && number, (before ?? after)?.trim()].filter(Boolean).join(' ') : null;
}

/** Both teams' badges, for the games ESPN's lists don't have (teamArt.ts). Not the site's own drawings. */
function badges({ home, away }: NonNullable<Stream['teams']>): LiveGame['art'] {
	const [a, b] = [home, away].map((side) => ({ name: side?.name?.trim() ?? '', logo: side?.badge ?? '', color: '#444444' }));
	const real = (logo: string) => logo.startsWith('https://') && !logo.startsWith(SITE);
	return a.name && b.name && real(a.logo) && real(b.logo) ? { teams: [a, b] } : undefined;
}

export const onDemand = gameSite({
	name: 'OnDemand',
	key: 'ondemand-schedule',
	from: 4_000_000,
	size: 1_000_000,
	referrer: `${SITE}/`,
	// Its pieces are pictures on TikTok's servers, which refuse the player's address as referrer.
	pieces: { 'User-Agent': UA },
	async read(number) {
		const answer = (await (await askSite(`${SITE}/papi/api/streams`, { headers: { Accept: 'application/json' }, timeout: 25_000 })).json()) as {
			streams?: { category?: string; streams?: Stream[] }[];
		};
		const games: LiveGame[] = [];
		const channels: AlwaysOn[] = [];
		for (const { category = '', streams = [] } of answer.streams ?? []) {
			for (const stream of streams) {
				const title = stream.name?.trim();
				const league = String(stream.league ?? '').trim();
				const start = Number(stream.starts_at) * 1000;
				if (!stream.id || !title) continue;
				const sources = (stream.sources ?? []).flatMap(({ id, name, embed }) =>
					name && embed ? [{ id: number(`${stream.id}|${id ?? name}`, new URL(embed, SITE).href), name: name.trim() }] : []
				);
				if (stream.always_live) {
					// "NFL Network" on "Server 1": the channel's own name, and whose it is.
					for (const { id, name } of sources) {
						const channel = server(name) ? title : name;
						channels.push({ id, name: `${channel} (OnDemand)`, sport: sportOf(`${channel} ${league}`) ?? 'tv', country: countryOf(channel) });
					}
				} else if (sources.length && start > 0) {
					games.push({
						id: `od-${stream.id}`,
						sport: SPORTS[stream.category_name ?? category] ?? sportOf(`${league} ${title}`) ?? 'other',
						league,
						title,
						start,
						channels: sources.map(({ id, name }) => ({ id, name: server(name) ?? name })),
						art: stream.teams && badges(stream.teams)
					});
				}
			}
		}
		if (!games.length && !channels.length) throw new Error('no streams in the answer');
		return { games, channels };
	}
});
