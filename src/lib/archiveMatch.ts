/**
 * Whether an Internet Archive upload is the film a TMDB entry says it is.
 *
 * The Archive is user uploads: a title search can return another film with a longer name
 * ("Resident Evil: Retribution" for "Resident Evil" 2026) or a same-named film from another
 * year. Title, a year, and the file's length all have to agree before a copy is offered.
 * Kept free of imports so scripts/dev/archive-match-test.mjs can test it directly.
 */
export type ArchiveFilm = { title?: string; original_title?: string; release_date?: string; runtime?: number };
export type ArchiveMetaLike = { title?: unknown; year?: unknown; date?: unknown };

export const name = (value: string) => value.normalize('NFKC').toLowerCase().trim();
export const titleKey = (title: string) => name(title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const excerpt = /\b(?:trailers?|teasers?|clips?|excerpts?|previews?|featurettes?|samples?|reviews?|commentar(?:y|ies)|behind the scenes|making of|interviews?|podcasts?)\b/i;

/** From before 1964: mostly out of copyright, so the Internet Archive is where it belongs, often in the best copy there is. */
export const oldEnoughForArchive = (year: number) => year > 0 && year < 1964;

/** The copies with the Internet Archive's uploads of a newer title at the end, marked: they're played when nothing else is left. */
export function uploadsLast<T extends { source?: string }>(files: T[], year: number): (T & { lastResort?: boolean })[] {
	const upload = (file: T) => file.source === 'Internet Archive' && !oldEnoughForArchive(year);
	return [...files.filter((file) => !upload(file)), ...files.filter(upload).map((file) => ({ ...file, lastResort: true }))];
}

export function filmDurationMatches(runtime: number, seconds: number): boolean {
	if (!(runtime > 0) || !Number.isFinite(seconds) || seconds <= 0) return false;
	// TMDB rounds shorts to whole minutes, even when the original is only a few frames long.
	if (runtime <= 1) return seconds < 90;
	return Math.abs(seconds - runtime * 60) <= Math.max(runtime * 6, runtime < 15 ? 30 : 0);
}

/** The upload's year: its metadata year/date, else a four-digit year written in its title. */
export function archiveYear(meta: ArchiveMetaLike): number {
	const title = typeof meta.title === 'string' ? meta.title : '';
	const dates = [meta.year, meta.date].filter(Boolean);
	for (const date of dates) {
		const year = String(date).match(/^(\d{4})/)?.[1];
		if (year) return Number(year);
	}
	const inTitle = /\b(?:19|20)\d{2}\b/.exec(titleKey(title))?.[0];
	return inTitle ? Number(inTitle) : 0;
}

/** A substantially different title never passes by having the right film's name as its first words. */
const CONNECTORS = /^(?:the|a|an|of|and|or)$/;
const wordsOf = (key: string) => key.split(' ').filter((word) => Boolean(word) && !CONNECTORS.test(word));
const sameWords = (a: string[], b: string[]) => a.length === b.length && a.every((word, i) => word === b[i]);

/** "The Hunger Games - 2012", "Suzume (2022)", "[Eng dub] Suzume (2022)" -> the film's own name. */
export function cleanArchiveTitle(archiveTitle: string): string {
	return titleKey(
		archiveTitle
			.replace(/\[[^\]]*\]/g, ' ')
			.replace(/\(\s*(?:18|19|20)\d{2}\s*\)/g, ' ')
			.replace(/\b(?:full movie|complete|hd|uhd|4k|1080p|720p|480p|dvd|bluray|blu ray|bdrip|brrip|webrip|web dl|webdl|remastered|restored|colorized|uncut|unrated|raw|ws|widescreen|hindi|english|japanese|dubbed|dub|subbed|sub|subs|multi|dual audio)\b/gi, ' ')
	);
}

/**
 * Does the cleaned upload title say exactly the film's name (allowing a trailing year and
 * "the/a/of/and" style connecting words)? Extra words - "Retribution" - are another film.
 */
export function looseTitleMatch(archiveTitle: string, film: ArchiveFilm): boolean {
	if (!archiveTitle || excerpt.test(archiveTitle)) return false;
	const clean = wordsOf(cleanArchiveTitle(archiveTitle));
	if (!clean.length) return false;
	return [film.title, film.original_title].some((candidate) => {
		const own = wordsOf(titleKey(candidate ?? ''));
		if (!own.length) return false;
		if (sameWords(clean, own)) return true;
		// "The Hunger Games - 2012" (a year at the end, not in brackets).
		return /^(?:19|20)\d{2}$/.test(clean[clean.length - 1]) && sameWords(clean.slice(0, -1), own);
	});
}

/**
 * The Wikidata-linked path: the upload is known to be the film (an IMDb/TMDB id links to it),
 * so only the title and the presence of a matching year are checked here.
 */
export function matchesArchiveTitle(meta: ArchiveMetaLike, film: ArchiveFilm): boolean {
	const year = film.release_date?.slice(0, 4);
	const title = typeof meta.title === 'string' ? titleKey(meta.title) : '';
	if (!year || !title) return false;
	const dates = [meta.year, meta.date].filter(Boolean);
	if (dates.some((date) => String(date).match(/^\d{4}/)?.[0] !== year)) return false;
	return [film.title, film.original_title].some((candidate) => {
		const key = titleKey(candidate ?? '');
		if (!key) return false;
		if ((title === key && dates.length > 0) || title === `${key} ${year}`) return true;
		const credit = typeof meta.title === 'string' && /^(.*?)\s*\((\d{4})\)\s+(?:starring|directed by)\s+(.+)$/i.exec(meta.title);
		return Boolean(credit && credit[2] === year && titleKey(credit[1]) === key && !excerpt.test(titleKey(credit[3])));
	});
}

/**
 * Identity check for an upload found by an Archive title search (not linked from Wikidata).
 * A missing year is not a match: same-titled films from other years have the same name and
 * often almost the same length. A wrong-year result is never this film.
 */
export function archiveSearchTitleMatches(meta: ArchiveMetaLike, film: ArchiveFilm): boolean {
	const title = typeof meta.title === 'string' ? meta.title : '';
	const filmYear = Number(film.release_date?.slice(0, 4));
	if (!title || !filmYear) return false;
	const uploadYear = archiveYear(meta);
	if (!uploadYear || Math.abs(uploadYear - filmYear) > 2) return false;
	return looseTitleMatch(title, film);
}
