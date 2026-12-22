import type { AnimeCopies } from './server/sources';

export const ANIMEGG_ORIGIN = 'https://www.animegg.org';

// Animegg's listings omit release years. Record the exact releases and episodes
// whose player has been checked before matching them to a library title.
const episodes = [
	{ showId: 79287, season: 1, episode: 1, page: 'yokohama-kaidashi-kikou-episode-1', embed: 111596, quality: '480p' },
	{ showId: 79287, season: 1, episode: 2, page: 'yokohama-kaidashi-kikou-episode-2', embed: 111595, quality: '480p' },
	{ showId: 34708, season: 0, episode: 1, page: 'genshiken-ova-episode-1', embed: 52181, quality: '360p' },
	{ showId: 34708, season: 0, episode: 2, page: 'genshiken-ova-episode-2', embed: 52183, quality: '360p' },
	{ showId: 34708, season: 0, episode: 3, page: 'genshiken-ova-episode-3', embed: 52185, quality: '360p' }
];

export const animeggShowIds = [...new Set(episodes.map(e => e.showId))];

/** The Animegg episode a copy's `animegg:<show>:<season>:<episode>` key names. */
export function parseAnimeggShareKey(shareKey: string) {
	const m = /^animegg:(\d+):(\d+):(\d+)$/.exec(shareKey);
	if (!m) return null;
	return episodes.find(e => e.showId === Number(m[1]) && e.season === Number(m[2]) && e.episode === Number(m[3])) ?? null;
}

/** A series copy's `animegg:series:<slug>:<episode>:<sub|dub>` key. */
export function parseAnimeggSeriesKey(shareKey: string) {
	const m = /^animegg:series:([a-z0-9-]+):(\d+):(sub|dub)$/.exec(shareKey);
	return m ? { slug: m[1], episode: Number(m[2]), kind: m[3] as 'sub' | 'dub' } : null;
}

export function animeggFiles(showId: number) {
	const result = new Map<string, AnimeCopies>();
	for (const entry of episodes) {
		if (entry.showId !== showId) continue;
		const slot = `${entry.showId}:${entry.season}:${entry.episode}`;
		result.set(`${entry.season}-${entry.episode}`, {
			...(entry.season === 0 ? { specialKey: slot, tmdbEpisode: entry.episode, name: `OVA · Episode ${entry.episode}` } : {}),
			files: [{ fid: -62, source: 'Animegg', audio: 'Japanese', quality: entry.quality, size: '',
				name: 'Animegg · Japanese audio', shareKey: `animegg:${slot}` }]
		});
	}
	return result;
}

export function animeggPlayer(shareKey: string | null | undefined) {
	const entry = episodes.find(e => shareKey === `animegg:${e.showId}:${e.season}:${e.episode}`);
	if (!entry) return null;
	return { source: 'Animegg', page: `${ANIMEGG_ORIGIN}/${entry.page}`, player: `${ANIMEGG_ORIGIN}/embed/${entry.embed}` };
}

export function isAnimeggPlayer(url: string) {
	return episodes.some(e => url.split('#')[0] === `${ANIMEGG_ORIGIN}/embed/${e.embed}`);
}
