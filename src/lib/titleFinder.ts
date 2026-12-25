import { searchKey } from './searchKey';

/** Enough of a title (someone's credit, a friend's film, a library entry) to tell whether it's one you have. */
export type Named = {
	title: string;
	year?: string | number | null;
	source?: string | null;
	sourceId?: string | null;
	categorySlug?: string | null;
};

/** The show a season belongs to: "Attack on Titan Final Season" and "Attack on Titan Season 2" are both "attackontitan". */
export const showKey = (title: string): string =>
	searchKey(
		title
			.replace(/\b(?:season\s*\d+|part\s*\d+|cour\s*\d+|\d+(?:st|nd|rd|th)\s+season|final\s+season|the\s+final\s+chapters?)\b.*$/i, '')
			.replace(/\s+(?:ii|iii|iv|v|vi)$/i, '')
			.replace(/[:\-–—\s]+$/, '')
	);

const isAnime = (title: Named) => title.source === 'anilist' || title.categorySlug === 'anime';

/** "Hunter x Hunter (2011)": AniList puts the year in the name of a show that was made twice. */
const withoutYear = (title: string) => title.replace(/\s*\((?:19|20)\d\d\)\s*$/, '');

/**
 * Finds a title in the library.
 *
 * By its number where both come from the same site. (On AniList each season is a title of its own: with `anySeason`,
 * another one of the show will do.) Between two sites (AniList's cast of an anime the library has from TMDB) or
 * without a number, the name and the year decide. The name alone was enough until 2026-12-23: Hugo Weaving was in the
 * wrong The Interview, and Frozen hid Frozen II.
 */
export function titleFinder<T extends Named>(library: T[], anySeason = false): (wanted: Named) => T | undefined {
	const byNumber = new Map<string, T>();
	const byName = new Map<string, T[]>();
	for (const entry of library) {
		if (entry.sourceId) byNumber.set(`${entry.source}:${entry.sourceId}`, entry);
		for (const key of new Set([showKey(entry.title), searchKey(withoutYear(entry.title)), showKey(withoutYear(entry.title))])) {
			byName.set(key, [...(byName.get(key) ?? []), entry]);
		}
	}

	return (wanted) => {
		const numbered = wanted.sourceId ? byNumber.get(`${wanted.source}:${wanted.sourceId}`) : undefined;
		if (numbered) return numbered;

		const show = showKey(wanted.title);
		const name = searchKey(withoutYear(wanted.title));
		if (!name) return undefined;
		const sameSite = (entry: T) => Boolean(wanted.sourceId && entry.sourceId) && entry.source === wanted.source;
		return [...new Set([...(byName.get(name) ?? []), ...(byName.get(showKey(withoutYear(wanted.title))) ?? [])])].find((entry) => {
			if (sameSite(entry)) return anySeason && wanted.source === 'anilist' && showKey(entry.title) === show;

			const [year, theirs] = [Number(wanted.year) || 0, Number(entry.year) || 0];
			// (The two sites can put an anime that began at New Year's in different years.)
			if (searchKey(withoutYear(entry.title)) === name) return !year || !theirs || Math.abs(year - theirs) <= (isAnime(entry) && isAnime(wanted) ? 1 : 0);

			// A season on AniList, the whole show on TMDB: it can't be older than the show.
			const [season, whole] = wanted.source === 'anilist' ? [wanted, entry] : [entry, wanted];
			if (season.source !== 'anilist' || !whole.sourceId?.startsWith('tv:')) return false;
			return !year || !theirs || Number(season.year) >= Number(whole.year) - 1;
		});
	};
}
