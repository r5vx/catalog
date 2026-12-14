import { chapterNumber, groupMangaTitles, mangaSources, mangaTitleKey, matchingMangaCopy, type MangaMetadata, type MangaChapter, type MangaSource, type MangaTitle } from '../manga';
import { mangaSourcePages, mangaSourceSeries, searchMangaSource } from './mangaProviders';

function cached<T>(load: (key: string) => Promise<T>, ttl: number) {
	const entries = new Map<string, { expires: number; pending: Promise<T> }>();
	return (key: string) => {
		const entry = entries.get(key);
		if (entry && entry.expires > Date.now()) return entry.pending;
		if (entries.size >= 96) entries.delete(entries.keys().next().value!);
		const pending = load(key).catch(error => {
			if (entries.get(key)?.pending === pending) entries.delete(key);
			throw error;
		});
		entries.set(key, { expires: Date.now() + ttl, pending });
		return pending;
	};
}

const search = Object.fromEntries(Object.keys(mangaSources).map(key => [
	key, cached(query => searchMangaSource(key as MangaSource, query), 10 * 60_000)
])) as Record<MangaSource, (query: string) => Promise<MangaTitle[]>>;

const series = cached(async (key): Promise<SeriesDetail> => {
	const { title, chapters } = await mangaSourceSeries(JSON.parse(key));
	return { title, ...withoutPieces(chapters) };
}, 5 * 60_000);
const pages = cached(key => {
	const [title, chapter] = JSON.parse(key);
	return mangaSourcePages(title, chapter);
}, 3 * 60_000);

export const isMangaSource = (value: unknown): value is MangaSource => typeof value === 'string' && Object.hasOwn(mangaSources, value);

const sources = Object.keys(mangaSources) as MangaSource[];
export function mangaCopyLookups(title: string, year?: number, edition?: string, metadata?: Promise<MangaMetadata | null>) {
	const pinnedSource = edition?.split(':')[0];
	const find = async (source: MangaSource) => {
		const initial = await search[source](title);
		const exact = matchingMangaCopy(initial, title, year, pinnedSource === source ? edition : undefined);
		if (exact || !metadata) return exact;
		const entry = await metadata;
		if (!entry) return undefined;
		const best = matchingMangaCopy(initial, title, year, pinnedSource === source ? edition : undefined, entry);
		if (best) return best;
		const seenKeys = new Set([mangaTitleKey(title)]);
		const aliases = entry.names.filter(name => {
			if (!/^[\x20-\x7e]+$/.test(name) || name.trim().length < 5) return false;
			const key = mangaTitleKey(name);
			if (!key || seenKeys.has(key)) return false;
			seenKeys.add(key);
			return true;
		}).slice(0, 3);
		for (const alias of aliases) {
			const hit = matchingMangaCopy(await search[source](alias), title, year, pinnedSource === source ? edition : undefined, entry);
			if (hit) return hit;
		}
		return undefined;
	};
	return sources.map(source => ({ source, copy: find(source).catch(() => undefined) }));
}

export async function mangaCover(metadata: Promise<MangaMetadata | null>, lookups: ReturnType<typeof mangaCopyLookups>) {
	const item = await metadata;
	if (item?.cover) return item.cover;
	for (const { copy } of lookups) {
		const found = await copy;
		if (found?.cover) return found.cover;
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
		for (let part = byNumber.get(chapterNumber(number + 0.1)); part; part = byNumber.get(chapterNumber(number + (run.length + 1) / 10))) run.push(part);
		const pages = run.map((part) => part.pages ?? 0);
		const together = pages.reduce((sum, n) => sum + n, 0) / whole.pages;
		const same = run.length === 1 && Math.abs(pages[0] - whole.pages) <= 1;
		const split = run.length > 1 && together >= 0.5 && together <= 2 && Math.max(...pages) <= whole.pages && Math.min(...pages) >= 0.35 * Math.max(...pages);
		if (same || split) for (const part of run) pieces.add(part);
	}
	return { chapters: chapters.filter((chapter) => !pieces.has(chapter)), pieces: [...pieces] };
}

const sourcePriority: Record<MangaSource, number> = { weebcentral: 4, atsumaru: 3, mangadot: 2, toonkotsu: 1 };
/** How many chapters it really has (12, 12.1 and 12.2 are one), and how many entries are only a piece of one. */
const chaptersIn = ({ chapters }: SeriesDetail) => new Set(chapters.map((chapter) => (chapter.number === null ? chapter.id : Math.floor(chapter.number)))).size;
const piecesIn = ({ chapters }: SeriesDetail) => chapters.filter(({ number }) => number !== null && ![0, 0.5].includes(chapterNumber(number % 1))).length;

/**
 * The site with the most chapters: not the most entries, which was whoever cut them up the most. Two
 * chapters either way count as the same; then the one that cuts up fewer wins, then the preferred site.
 */
export function pickBestSeries(results: SeriesDetail[]): SeriesDetail | null {
	if (!results.length) return null;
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
