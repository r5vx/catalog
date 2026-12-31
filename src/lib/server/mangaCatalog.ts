import { chapterNumber, groupMangaTitles, mangaSources, mangaTitleKey, matchingMangaCopy, type MangaMetadata, type MangaChapter, type MangaSource, type MangaTitle } from '../manga';
import { subtitleLanguage } from '../i18n/languages';
import { languagePrefs } from './audioLanguage';
import { remembered } from './kept';
import { mangaDexTitleById, mangaSourcePages, mangaSourceSeries, searchMangaSource } from './mangaProviders';

/** The profile's chosen subtitle language (the app language unless set apart) is the default manga language. */
export const defaultMangaLanguage = () => subtitleLanguage(languagePrefs());

const search = Object.fromEntries(Object.keys(mangaSources).map(key => [
	key, remembered(query => searchMangaSource(key as MangaSource, query), 10 * 60_000)
])) as Record<MangaSource, (query: string) => Promise<MangaTitle[]>>;

const series = remembered(async (key): Promise<SeriesDetail> => {
	const { title, chapters } = await mangaSourceSeries(JSON.parse(key));
	return { title, ...withoutPieces(chapters) };
}, 5 * 60_000);
const pages = remembered(key => {
	const [title, chapter] = JSON.parse(key);
	return mangaSourcePages(title, chapter);
}, 3 * 60_000);

export const isMangaSource = (value: unknown): value is MangaSource => typeof value === 'string' && Object.hasOwn(mangaSources, value);

const sources = Object.keys(mangaSources) as MangaSource[];
type Metadata = Promise<MangaMetadata | null>;

/** A manga on one site: by its name, or else by the other names AniList has for it. */
export async function mangaCopyOn(source: MangaSource, title: string, year?: number, edition?: string, metadata?: Metadata, language?: string): Promise<MangaTitle | undefined> {
	const pinned = edition?.split(':')[0] === source ? edition : undefined;
	const lang = language || defaultMangaLanguage();
	const withLang = (copy: MangaTitle | undefined) => copy && source === 'mangadex' ? { ...copy, lang, requestedLang: lang } : copy;
	// A pinned MangaDex entry is that id, whatever name the page (or the site) gave it.
	if (source === 'mangadex' && pinned) {
		const copy = await mangaDexTitleById(pinned.slice('mangadex:'.length)).catch(() => null);
		if (copy) return withLang(copy);
	}
	const initial = await search[source](title);
	const exact = matchingMangaCopy(initial, title, year, pinned);
	if (exact || !metadata) return withLang(exact);
	const entry = await metadata;
	if (!entry) return undefined;
	// A title opened without its year (a chapter link, a Comment section): AniList's year tells the
	// 2020 printing from an older one with the same name.
	const releaseYear = year ?? entry.year;
	const best = matchingMangaCopy(initial, title, releaseYear, pinned, entry);
	if (best) return withLang(best);
	const seenKeys = new Set([mangaTitleKey(title)]);
	const aliases = entry.names.filter(name => {
		if (!/^[\x20-\x7e]+$/.test(name) || name.trim().length < 5) return false;
		const key = mangaTitleKey(name);
		if (!key || seenKeys.has(key)) return false;
		seenKeys.add(key);
		return true;
	}).slice(0, 3);
	for (const alias of aliases) {
		// Compare against the alias that found it: site titles use that spelling, not the original query.
		const hit = matchingMangaCopy(await search[source](alias), alias, releaseYear, pinned, entry);
		if (hit) return withLang(hit);
	}
	return undefined;
}

/** The same on every site; they're all asked as soon as this is called. */
export const mangaCopyLookups = (title: string, year?: number, edition?: string, metadata?: Metadata, language?: string) =>
	sources.map(source => ({ source, copy: mangaCopyOn(source, title, year, edition, metadata, language).catch(() => undefined) }));

export async function mangaCover(metadata: Promise<MangaMetadata | null>, lookups: ReturnType<typeof mangaCopyLookups>) {
	// Race already-started metadata and source lookups: a slow first source or metadata must not hide
	// a cover another source has already answered with.
	const sources = [
		metadata.then((item) => item?.cover ?? '').catch(() => ''),
		...lookups.map(({ copy }) => copy.then((found) => found?.cover ?? '').catch(() => ''))
	];
	try {
		return await Promise.any(sources.map((work) => work.then((cover) => cover || Promise.reject(undefined))));
	} catch {
		return undefined;
	}
}

export async function browseManga(query: string) {
	const responses = await Promise.allSettled(sources.map(source => search[source](query)));
	const groups = groupMangaTitles(responses.flatMap(response => response.status === 'fulfilled' ? response.value : []))
		.sort((a, b) => Number(mangaTitleKey(b[0].title) === mangaTitleKey(query)) - Number(mangaTitleKey(a[0].title) === mangaTitleKey(query)));
	return { groups, unavailable: sources.filter((_, i) => responses[i].status === 'rejected') };
}

export const mangaSeries = (copy: MangaTitle) => series(JSON.stringify(copy));

/** `pieces`: parts of chapters that are in `chapters` whole. Not listed, but a link to one, or a place kept in one, still opens. */
export type SeriesDetail = { title: MangaTitle; chapters: MangaChapter[]; pieces: MangaChapter[] };

/**
 * A site's chapters without the ones it has twice. Where one group put a chapter up whole and another in
 * pieces, MangaDot and Atsumaru list both: 12, 12.1, 12.2, 12.3 (a friend's report, 2026-12-13:
 * The Apothecary Diaries had 334 chapters for its 89).
 *
 * Pages tell pieces from extras (looked at in nine series): pieces run from .1 on, are about the same
 * size, and come to the whole chapter together (37 pages, and 13 + 14 + 15). An extra is a few pages, or
 * .5. One .1 with the whole's own number of pages is the same chapter again. Pieces stay where the
 * chapter isn't there whole: some are published that way.
 */
function withoutPieces(chapters: MangaChapter[]): { chapters: MangaChapter[]; pieces: MangaChapter[] } {
	const byNumber = new Map(chapters.filter((chapter) => chapter.number !== null).map((chapter) => [chapter.number!, chapter]));
	const pieces = new Set<MangaChapter>();
	for (const [number, whole] of byNumber) {
		if (!Number.isInteger(number) || !whole.pages) continue;
		/** 12.1, 12.2, 12.3… as far as they go without a gap (12.9 at most). */
		const run: MangaChapter[] = [];
		// Only fractional tenths 0.1..0.9 belong to this chapter, never the next integer.
		for (let tenth = 1; tenth <= 9; tenth++) {
			const part = byNumber.get(chapterNumber(number + tenth / 10));
			if (!part) break;
			run.push(part);
		}
		const pages = run.map((part) => part.pages ?? 0);
		const together = pages.reduce((sum, n) => sum + n, 0) / whole.pages;
		const same = run.length === 1 && Math.abs(pages[0] - whole.pages) <= 1;
		const split = run.length > 1 && together >= 0.5 && together <= 2 && Math.max(...pages) <= whole.pages && Math.min(...pages) >= 0.35 * Math.max(...pages);
		if (same || split) for (const part of run) pieces.add(part);
	}
	return { chapters: chapters.filter((chapter) => !pieces.has(chapter)), pieces: [...pieces] };
}

const sourcePriority: Record<MangaSource, number> = { weebcentral: 4, atsumaru: 3, mangadot: 2, toonkotsu: 1, mangadex: 0 };
/** How many chapters it really has (12, 12.1 and 12.2 are one), and how many entries are only a piece of one. */
const chaptersIn = ({ chapters }: SeriesDetail) => new Set(chapters.map((chapter) => (chapter.number === null ? chapter.id : Math.floor(chapter.number)))).size;
const piecesIn = ({ chapters }: SeriesDetail) => chapters.filter(({ number }) => number !== null && ![0, 0.5].includes(chapterNumber(number % 1))).length;

/**
 * The site with the most chapters: not the most entries, which was whoever cut them up the most. Two
 * chapters either way count as the same; then the one that cuts up fewer wins, then the preferred site.
 */
export function pickBestSeries(results: SeriesDetail[]): SeriesDetail | null {
	if (!results.length) return null;
	// A MangaDex copy in another language than English is what the profile asked to read: the
	// English-only sites aren't compared with it by chapter count (they would win on length).
	// One or two stray chapters in that language don't make it the main copy; the profile can
	// still pick MangaDex in Sources (and MangaDex's own Browse cards open on it by id).
	// (Only when MangaDex actually has the language that was asked for: its fallback to another
	// language must not beat a longer copy in the requested language on another site.)
	const inChosenLanguage = results.filter((one) => {
		const copy = one.title;
		if (copy.source !== 'mangadex' || !copy.lang || copy.lang === 'en' || chaptersIn(one) < 5) return false;
		const asked = (copy.requestedLang ?? copy.lang).toLowerCase();
		return asked.split('-')[0] === copy.lang.toLowerCase().split('-')[0];
	});
	if (inChosenLanguage.length) return [...inChosenLanguage].sort((a, b) => chaptersIn(b) - chaptersIn(a) || piecesIn(a) - piecesIn(b))[0];
	return [...results].sort((a, b) => {
		const more = chaptersIn(b) - chaptersIn(a);
		if (Math.abs(more) > 2) return more;
		const cutUp = piecesIn(a) - piecesIn(b);
		if (Math.abs(cutUp) > 3) return cutUp;
		return sourcePriority[b.title.source] - sourcePriority[a.title.source] || more;
	})[0];
}

export async function mangaPages(copy: MangaTitle, chapterId: string) {
	const { chapters, pieces } = await mangaSeries(copy);
	const chapter = [...chapters, ...pieces].find(item => item.id === chapterId);
	return chapter ? pages(JSON.stringify([copy, chapter])) : null;
}
