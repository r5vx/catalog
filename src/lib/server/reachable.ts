/**
 * Whether a source's site answers, for when it gave nothing and for Settings' Sources cards: "nothing
 * for this", "the site is down" and "can't be reached from here" (an internet provider blocking it)
 * need different words on screen. Kept two minutes.
 */
import { connect } from 'node:tls';

/**
 * `up`: it answers, a "not for you" page included. `down`: its server picks up, but has only an error to
 * give, or nothing in time: the site's own trouble, the same for everyone (NFB's on 2026-12-14: every page
 * of it a 504, ten seconds in). `away`: it can't be reached from here at all.
 */
export type SiteState = 'up' | 'down' | 'away';
/** What a server in front of a site says when the site behind it is broken (520 to 530 are Cloudflare's). */
const BROKEN = new Set([500, 502, 504, 520, 521, 522, 523, 524, 525, 526, 530]);

export const SITES: Record<string, string> = {
	'7Movies': 'https://embed.vidrift.net/api/server',
	Movy: 'https://www.movy.sc/robots.txt',
	Vidfast: 'https://vidfast.vc/robots.txt',
	Rive: 'https://rivestream.st/robots.txt',
	Vixsrc: 'https://vixsrc.to/robots.txt',
	HydraHD: 'https://hydrahd.app/robots.txt',
	AnimeTosho: 'https://animetosho.net/robots.txt',
	Kitsunekko: 'https://kitsunekko.net/robots.txt',
	cdnlivetv: 'https://cdnlivetv.tv/robots.txt',
	TheTVApp: 'https://thetvapp.plus/robots.txt',
	StreamFree: 'https://strmfree.pk/robots.txt',
	OnDemand: 'https://ondemand.st/robots.txt',
	TDTChannels: 'https://www.tdtchannels.com/lists/tv.json',
	'Xumo Play': 'https://valencia-app-mds.xumo.com/v2/proxy/channels/list/10006.json',
	Plex: 'https://plex.tv/api/v2/ping',
	'Pluto TV': 'https://boot.pluto.tv/v4/start?appName=web&appVersion=9',
	Tubi: 'https://tubitv.com/robots.txt',
	// (Where its videos come from. The server its pages come from is often down, and isn't needed to play.)
	'Library of Congress': 'https://tile.loc.gov/robots.txt',
	NFB: 'https://www.nfb.ca/robots.txt',
	ARTE: 'https://www.arte.tv/robots.txt',
	HiAnime: 'https://zokoanime.video/robots.txt',
	AniPM: 'https://anipm.pk/robots.txt',
	AniDream: 'https://anidream.to/',
	Fanyme: 'https://fanyme.net/robots.txt',
	Animegg: 'https://www.animegg.org/robots.txt',
	AnimeSuge: 'https://animesuge.cz/robots.txt',
	// Aniwave disabled while aniwaves.ru is down/parked — uncomment if it returns.
	// Aniwave: 'https://aniwaves.ru/robots.txt',
	Showbox: 'https://showbox.media/robots.txt',
	Febbox: 'https://www.febcloud.com/robots.txt',
	Torrentio: 'https://torrentio.strem.fun/manifest.json',
	'Real-Debrid': 'https://api.real-debrid.com/rest/1.0/time',
	TorBox: 'https://api.torbox.app/',
	AllDebrid: 'https://api.alldebrid.com/robots.txt',
	Premiumize: 'https://www.premiumize.me/robots.txt',
	KickAssAnime: 'https://kaa.al/robots.txt',
	// AllAnime disabled while allmanga.to is down (origin 522).
	// AllAnime: 'https://allmanga.to/robots.txt',
	'Anime Nexus': 'https://anime.nexus/robots.txt',
	'Internet Archive': 'https://archive.org/robots.txt',
	Nyaa: 'https://nyaa.si/robots.txt',
	DaddyLive: 'https://thedaddy.li/robots.txt',
	YouTube: 'https://www.youtube.com/robots.txt',
	'Football replays': 'https://nfl-video.com/robots.txt',
	'Basketball replays': 'https://basketball-video.com/robots.txt',
	'Soccer replays': 'https://soccerfull.net/robots.txt',
	'Weeb Central': 'https://weebcentral.com/robots.txt',
	MangaDot: 'https://mangadot.net/robots.txt',
	Toonkotsu: 'https://toonkotsu.com/robots.txt',
	Atsumaru: 'https://atsu.moe/robots.txt',
	MangaDex: 'https://api.mangadex.org/manga?limit=1'
};
const known = new Map<string, { at: number; state: SiteState }>();
const asking = new Map<string, Promise<SiteState>>();

export async function probeStatus(url: string, timeout: number): Promise<number> {
	try {
		const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeout) });
		void response.body?.cancel().catch(() => {});
		return response.status;
	} catch {
		return 0;
	}
}

/** Whether the site's server takes a secure connection in its own name: there, whatever its pages do. */
function picksUp(site: string): Promise<boolean> {
	const { hostname, port } = new URL(site);
	return new Promise((resolve) => {
		const socket = connect({ host: hostname, port: Number(port) || 443, servername: hostname });
		const done = (there: boolean) => {
			socket.destroy();
			resolve(there);
		};
		socket.setTimeout(3000, () => done(false));
		socket.once('secureConnect', () => done(true));
		socket.once('error', () => done(false));
	});
}

async function look(site: string): Promise<SiteState> {
	const status = await probeStatus(site, 6000);
	if (status) return BROKEN.has(status) ? 'down' : 'up';
	return (await picksUp(site)) ? 'down' : 'away';
}

export function siteState(source: string): Promise<SiteState> {
	const site = SITES[source];
	if (!site) return Promise.resolve('up');
	const hit = known.get(source);
	if (hit && Date.now() - hit.at < 120_000) return Promise.resolve(hit.state);
	let work = asking.get(source);
	if (!work) {
		work = look(site)
			.then((state) => {
				known.set(source, { at: Date.now(), state });
				return state;
			})
			.finally(() => asking.delete(source));
		asking.set(source, work);
	}
	return work;
}

/** What to say when a source gave nothing: "unreachable" or "site-down" (the player has the words), when that's why. */
export async function nothingFrom(source: string, otherwise: string): Promise<string> {
	const state = await siteState(source);
	return state === 'up' ? otherwise : state === 'down' ? 'site-down' : 'unreachable';
}
