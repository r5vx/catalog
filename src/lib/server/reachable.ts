/**
 * Whether a source's site answers at all, for when it gave nothing: "nothing for this" and "can't
 * be reached" (an internet provider blocking it, the site down) need different words on screen.
 * Any answer counts as reachable, even an error page; only no answer at all doesn't. Kept two minutes.
 */
export const SITES: Record<string, string> = {
	'7Movies': 'https://embed.vidrift.net/api/server',
	Movy: 'https://www.movy.sx/robots.txt',
	Vidfast: 'https://vidfast.vc/robots.txt',
	Rive: 'https://rivestream.st/robots.txt',
	Vixsrc: 'https://vixsrc.to/robots.txt',
	HydraHD: 'https://hydrahd.app/robots.txt',
	AnimeTosho: 'https://animetosho.net/robots.txt',
	Kitsunekko: 'https://kitsunekko.net/robots.txt',
	cdnlivetv: 'https://cdnlivetv.tv/robots.txt',
	TheTVApp: 'https://thetvapp.plus/robots.txt',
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
	AnimeSuge: 'https://animesuge.cz/robots.txt',
	// Aniwave disabled while aniwaves.ru is down/parked — uncomment if it returns.
	// Aniwave: 'https://aniwaves.ru/robots.txt',
	Showbox: 'https://showbox.media/robots.txt',
	Febbox: 'https://www.febbox.com/robots.txt',
	Torrentio: 'https://torrentio.strem.fun/manifest.json',
	'Real-Debrid': 'https://api.real-debrid.com/rest/1.0/time',
	TorBox: 'https://api.torbox.app/',
	AllDebrid: 'https://api.alldebrid.com/robots.txt',
	Premiumize: 'https://www.premiumize.me/robots.txt',
	KickAssAnime: 'https://kaa.lt/robots.txt',
	AllAnime: 'https://allmanga.to/robots.txt',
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
	Atsumaru: 'https://atsu.moe/robots.txt'
};
const known = new Map<string, { at: number; ok: boolean }>();

export async function probeStatus(url: string, timeout: number): Promise<number> {
	try {
		const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeout) });
		void response.body?.cancel().catch(() => {});
		return response.status;
	} catch {
		return 0;
	}
}

export async function sourceReachable(source: string): Promise<boolean> {
	const site = SITES[source];
	if (!site) return true;
	const hit = known.get(source);
	if (hit && Date.now() - hit.at < 120_000) return hit.ok;
	const ok = (await probeStatus(site, 6000)) !== 0;
	known.set(source, { at: Date.now(), ok });
	return ok;
}

/** What to say when a source gave nothing: "unreachable" when its site doesn't answer at all. */
export async function nothingFrom(source: string, otherwise: string): Promise<string> {
	return (await sourceReachable(source)) ? otherwise : 'unreachable';
}
