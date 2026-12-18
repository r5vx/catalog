import type { AnimeCopies } from './server/sources';

export const ANIMEGG_ORIGIN = 'https://www.animegg.org';

// Animegg's listings omit release years. Record the exact releases and episodes
// whose player has been checked before matching them to a library title.
const episodes = [
	{ showId: 79287, season: 1, episode: 1, page: 'yokohama-kaidashi-kikou-episode-1', embed: 111596 },
	{ showId: 79287, season: 1, episode: 2, page: 'yokohama-kaidashi-kikou-episode-2', embed: 111595 },
	{ showId: 34708, season: 0, episode: 1, page: 'genshiken-ova-episode-1', embed: 52181 },
	{ showId: 34708, season: 0, episode: 2, page: 'genshiken-ova-episode-2', embed: 52183 },
	{ showId: 34708, season: 0, episode: 3, page: 'genshiken-ova-episode-3', embed: 52185 }
];

export const animeggShowIds = [...new Set(episodes.map(e => e.showId))];

export function animeggFiles(showId: number) {
	const result = new Map<string, AnimeCopies>();
	for (const entry of episodes) {
		if (entry.showId !== showId) continue;
		const slot = `${entry.showId}:${entry.season}:${entry.episode}`;
		result.set(`${entry.season}-${entry.episode}`, {
			...(entry.season === 0 ? { specialKey: slot, tmdbEpisode: entry.episode, name: `OVA · Episode ${entry.episode}` } : {}),
			files: [{ fid: -62, source: 'Animegg', audio: 'Japanese', quality: '360p', size: '',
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
