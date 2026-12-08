/**
 * Every site Catalog plays from, for Settings' Sources cards. `name` matches SITES in
 * server/reachable.ts (its Online check); `domain` is where the card's icon comes from.
 */
export type SourceInfo = { name: string; domain: string; color: string; about: string };
export type SourceGroup = { title: string; sources: SourceInfo[] };

export const SOURCE_GROUPS: SourceGroup[] = [
	{
		title: 'Movies and TV',
		sources: [
			{ name: 'Showbox', domain: 'showbox.media', color: '#409f9b', about: 'Films and series, played through your Febbox accounts' },
			{ name: '7Movies', domain: 'vidrift.net', color: '#4c8de4', about: 'Films and series' },
			{ name: 'Movy', domain: 'movy.sx', color: '#ab65ed', about: 'Films and series' },
			{ name: 'Vidfast', domain: 'vidfast.vc', color: '#3aade2', about: 'Films and series' },
			{ name: 'Rive', domain: 'rivestream.st', color: '#e0507a', about: 'Films and series' },
			{ name: 'Vixsrc', domain: 'vixsrc.to', color: '#22c55e', about: 'Films and series' },
			{ name: 'YouTube', domain: 'youtube.com', color: '#ff0033', about: 'Full films and episodes uploaded by their own publishers' }
		]
	},
	{
		title: 'Free with no account',
		sources: [
			{ name: 'Internet Archive', domain: 'archive.org', color: '#6b7a98', about: 'Reviewed public-domain films' },
			{ name: 'Tubi', domain: 'tubitv.com', color: '#ff6744', about: 'Free films and shows (non-DRM titles)' },
			{ name: 'Plex', domain: 'plex.tv', color: '#e5a00d', about: 'Free films and shows' },
			{ name: 'Pluto TV', domain: 'pluto.tv', color: '#f8cb00', about: 'Free films, shows and live channels' },
			{ name: 'Xumo Play', domain: 'xumo.com', color: '#598fee', about: 'Free films and shows' }
		]
	},
	{
		title: 'Anime',
		sources: [
			{ name: 'HiAnime', domain: 'hianime.to', color: '#ffa7c4', about: 'Japanese audio and English dub' },
			{ name: 'AniPM', domain: 'anipm.pk', color: '#6ee7b7', about: 'Japanese audio and English dub (series and films; auto-failover across backup domains, status: anipm.tv)' },
			{ name: 'AnimeSuge', domain: 'animesuge.cz', color: '#ff9e5e', about: 'Japanese audio and English dub (series and films)' },
			// Disabled while aniwaves.ru is down/parked — keep aniwave.ts for later if it returns.
			// { name: 'Aniwave', domain: 'aniwaves.ru', color: '#a294ff', about: 'Japanese audio and English dub' },
			{ name: 'KickAssAnime', domain: 'kaa.lt', color: '#e44a61', about: 'Japanese audio and English dub' },
			{ name: 'AllAnime', domain: 'allmanga.to', color: '#61b4cf', about: 'Japanese audio and English dub, used last' },
			{ name: 'Anime Nexus', domain: 'anime.nexus', color: '#97a7ff', about: 'Subtitles for anime' },
			{ name: 'AnimeTosho', domain: 'animetosho.net', color: '#5e9fd8', about: 'Subtitles for anime, from its releases' },
			{ name: 'Kitsunekko', domain: 'kitsunekko.net', color: '#d9894a', about: "Fans' subtitles for older anime" }
		]
	},
	{
		title: 'Torrents, with a debrid account',
		sources: [
			{ name: 'Torrentio', domain: 'strem.io', color: '#854ee7', about: 'Finds torrents for films and series' },
			{ name: 'Nyaa', domain: 'nyaa.si', color: '#558ac9', about: 'Finds anime torrents' },
			{ name: 'Real-Debrid', domain: 'real-debrid.com', color: '#99cf50', about: 'Plays a torrent straight away' },
			{ name: 'TorBox', domain: 'torbox.app', color: '#4eddb4', about: 'Plays a torrent straight away' },
			{ name: 'AllDebrid', domain: 'alldebrid.com', color: '#efbd45', about: 'Plays a torrent straight away' },
			{ name: 'Premiumize', domain: 'premiumize.me', color: '#e7aa46', about: 'Plays a torrent straight away' }
		]
	},
	{
		title: 'Live and sports',
		sources: [
			{ name: 'DaddyLive', domain: 'thedaddy.li', color: '#e75954', about: 'Live games and sports channels' },
			{ name: 'cdnlivetv', domain: 'cdnlivetv.tv', color: '#4d9be0', about: 'Live games and sports channels' },
			{ name: 'TheTVApp', domain: 'thetvapp.plus', color: '#9b6be3', about: 'Live games' },
			{ name: 'Football replays', domain: 'nfl-video.com', color: '#426bb0', about: 'Full NFL game replays' },
			{ name: 'Basketball replays', domain: 'basketball-video.com', color: '#f38a46', about: 'Full NBA game replays' },
			{ name: 'Soccer replays', domain: 'soccerfull.net', color: '#62a75f', about: 'Full soccer match replays' }
		]
	}
];

export const ALL_SOURCES: SourceInfo[] = SOURCE_GROUPS.flatMap((g) => g.sources);
