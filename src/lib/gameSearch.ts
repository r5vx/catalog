export const GAME_SEARCH_LIMIT = 12;

export const searchWords = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
	.replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function titleRank(query: string, title: string): number {
	if (!title || !query) return 0;
	if (title === query || title.replaceAll(' ', '') === query.replaceAll(' ', '')) return 4;
	if (title.startsWith(query + ' ')) return 3;
	if ((' ' + title + ' ').includes(' ' + query + ' ')) return 2;
	return query.split(' ').every((word) => title.includes(word)) ? 1 : 0;
}

export function rankAnimeNames<T extends { name: string; other: string | null }>(index: { entry: T; title: string; alias: string }[], text: string): T[] {
	const query = searchWords(text);
	if (query.length < 2) return [];
	return index.map(({ entry, title, alias }) => ({ entry, rank: Math.max(titleRank(query, title), titleRank(query, alias)) }))
		.filter(({ rank }) => rank > 0)
		.sort((a, b) => b.rank - a.rank || a.entry.name.length - b.entry.name.length)
		.slice(0, GAME_SEARCH_LIMIT).map(({ entry }) => entry);
}

export function rankSongMatches<T extends { title: string; artist: string; artistId: number }>(
	results: T[], text: string, dedupeTitle: (title: string) => string
): T[] {
	const query = searchWords(text);
	const seen = new Set<string>();
	return results.map((track) => {
		const title = searchWords(track.title);
		const artist = searchWords(track.artist);
		const titleScore = titleRank(query, title);
		const combined = Math.max(titleRank(query, title + ' ' + artist), titleRank(query, artist + ' ' + title));
		const rank = Math.max(titleScore ? 4 + titleScore : 0, combined === 4 ? 7 : 0, titleRank(query, artist), combined);
		return { track, rank };
	}).sort((a, b) => b.rank - a.rank)
		.filter(({ track }) => {
			const key = `${dedupeTitle(track.title)}|${track.artistId}`;
			return !seen.has(key) && seen.add(key);
		}).slice(0, GAME_SEARCH_LIMIT).map(({ track }) => track);
}
