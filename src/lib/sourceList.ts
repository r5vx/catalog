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
			{ name: 'Showbox', domain: 'showbox.media', color: '#409f9b', about: 'Movies and shows (via Febbox)' },
			{ name: '7Movies', domain: 'vidrift.net', color: '#4c8de4', about: 'Movies and shows' },
			{ name: 'Movy', domain: 'movy.sc', color: '#ab65ed', about: 'Movies and shows' },
			{ name: 'Vidfast', domain: 'vidfast.vc', color: '#3aade2', about: 'Movies and shows' },
			{ name: 'Rive', domain: 'rivestream.st', color: '#e0507a', about: 'Movies and shows' },
			{ name: 'Vixsrc', domain: 'vixsrc.to', color: '#22c55e', about: 'Movies and shows' },
			{ name: 'HydraHD', domain: 'hydrahd.app', color: '#ce0d0d', about: 'Movies and shows' },
			{ name: 'YouTube', domain: 'youtube.com', color: '#ff0033', about: 'Movies and episodes from official channels' }
		]
	},
	{
		title: 'Free with no account',
		sources: [
			{ name: 'Internet Archive', domain: 'archive.org', color: '#6b7a98', about: 'Public-domain movies' },
			{ name: 'Tubi', domain: 'tubitv.com', color: '#ff6744', about: 'Free movies and shows' },
			{ name: 'Plex', domain: 'plex.tv', color: '#e5a00d', about: 'Free movies and shows' },
			{ name: 'Pluto TV', domain: 'pluto.tv', color: '#f8cb00', about: 'Free movies, shows and live TV' },
			{ name: 'Xumo Play', domain: 'xumo.com', color: '#598fee', about: 'Free movies and shows' },
			{ name: 'Library of Congress', domain: 'loc.gov', color: '#c8a24a', about: 'Historic American movies' },
			{ name: 'NFB', domain: 'nfb.ca', color: '#16a97c', about: 'Canadian documentaries and animation' },
			{ name: 'ARTE', domain: 'arte.tv', color: '#fa481c', about: 'European movies, shows and documentaries' }
		]
	},
	{
		title: 'Anime',
		sources: [
			{ name: 'HiAnime', domain: 'hianime.to', color: '#ffa7c4', about: 'Sub and English dub' },
			{ name: 'AniPM', domain: 'anipm.pk', color: '#6ee7b7', about: 'Sub and English dub' },
			{ name: 'AniDream', domain: 'anidream.to', color: '#8bd4ff', about: 'Sub and English dub' },
			{ name: 'Fanyme', domain: 'fanyme.net', color: '#a89aff', about: 'Anime series, movies, OVAs and specials' },
			{ name: 'Animegg', domain: 'www.animegg.org', color: '#ffbd7a', about: 'Anime series, movies, OVAs and specials' },
			{ name: 'AnimeSuge', domain: 'animesuge.cz', color: '#ff9e5e', about: 'Sub and English dub' },
			// Disabled while aniwaves.ru is down/parked — keep aniwave.ts for later if it returns.
			// { name: 'Aniwave', domain: 'aniwaves.ru', color: '#a294ff', about: 'Sub and English dub' },
			{ name: 'KickAssAnime', domain: 'kaa.al', color: '#e44a61', about: 'Sub and English dub' },
			// Disabled while allmanga.to is down (origin 522) and its API refuses requests.
			// { name: 'AllAnime', domain: 'allmanga.to', color: '#61b4cf', about: 'Sub and English dub when direct video is available' },
			{ name: 'Anime Nexus', domain: 'anime.nexus', color: '#97a7ff', about: 'Anime subtitles' },
			{ name: 'AnimeTosho', domain: 'animetosho.net', color: '#5e9fd8', about: 'Anime subtitles' },
			{ name: 'Kitsunekko', domain: 'kitsunekko.net', color: '#d9894a', about: 'Classic anime subtitles' }
		]
	},
	{
		title: 'Manga & Webtoons',
		sources: [
			{ name: 'Weeb Central', domain: 'weebcentral.com', color: '#e85d9a', about: 'Manga and manhwa' },
			{ name: 'Atsumaru', domain: 'atsu.moe', color: '#7c8cff', about: 'Manga and manhwa' },
			{ name: 'MangaDot', domain: 'mangadot.net', color: '#38bdf8', about: 'Manga, manhwa and manhua' },
			{ name: 'Toonkotsu', domain: 'toonkotsu.com', color: '#f59e0b', about: 'Manga and webtoons' },
			{ name: 'MangaDex', domain: 'mangadex.org', color: '#ff6740', about: 'Manga, manhwa and manhua in many languages' }
		]
	},
	{
		title: 'Torrents, with a debrid account',
		sources: [
			{ name: 'Torrentio', domain: 'strem.io', color: '#854ee7', about: 'Movie and show torrents' },
			{ name: 'Nyaa', domain: 'nyaa.si', color: '#558ac9', about: 'Anime torrents' },
			{ name: 'Real-Debrid', domain: 'real-debrid.com', color: '#99cf50', about: 'Instant torrent playback' },
			{ name: 'TorBox', domain: 'torbox.app', color: '#4eddb4', about: 'Instant torrent playback' },
			{ name: 'AllDebrid', domain: 'alldebrid.com', color: '#efbd45', about: 'Instant torrent playback' },
			{ name: 'Premiumize', domain: 'premiumize.me', color: '#e7aa46', about: 'Instant torrent playback' }
		]
	},
	{
		title: 'Live and sports',
		sources: [
			{ name: 'DaddyLive', domain: 'thedaddy.li', color: '#e75954', about: 'Live sports channels' },
			{ name: 'cdnlivetv', domain: 'cdnlivetv.tv', color: '#4d9be0', about: 'Live sports channels' },
			{ name: 'TheTVApp', domain: 'thetvapp.plus', color: '#9b6be3', about: 'Live sports' },
			{ name: 'StreamFree', domain: 'strmfree.pk', color: '#3fb8a5', about: 'Live sports' },
			{ name: 'OnDemand', domain: 'ondemand.st', color: '#d6a13c', about: 'Live sports channels' },
			{ name: 'TDTChannels', domain: 'tdtchannels.com', color: '#e44d3a', about: 'Live TV channels from Spain and around the world' },
			{ name: 'Football replays', domain: 'nfl-video.com', color: '#426bb0', about: 'NFL game replays' },
			{ name: 'Basketball replays', domain: 'basketball-video.com', color: '#f38a46', about: 'NBA game replays' },
			{ name: 'Soccer replays', domain: 'soccerfull.net', color: '#62a75f', about: 'Soccer match replays' }
		]
	}
];

export const ALL_SOURCES: SourceInfo[] = SOURCE_GROUPS.flatMap((g) => g.sources);
