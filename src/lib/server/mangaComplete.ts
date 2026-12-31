import { mangaChapterKey, type MangaChapter } from '../manga';
import { mangaCopyLookups, mangaSeries, pickBestSeries } from './mangaCatalog';
import { mangaMetadata } from './mangaMetadata';
import { mangaLibraryStatus, markMangaReadUpTo, safeMangaCover } from './mangaProgress';

/**
 * A manga set to Completed has every chapter marked read (owner, 2026-12-11). The chapters come from
 * the manga sites, so this can take a few seconds. A chapter only one site has is marked too, so
 * switching sites on its page doesn't show it unread. Returns how many were marked (0: no site has it).
 */
export async function markMangaCompleted(title: string, year: number | undefined, scope: string | undefined, metaId: number | undefined, cover: string | undefined): Promise<number> {
	const metadata = mangaMetadata(title, year, metaId).catch(() => null);
	const found = await Promise.all(
		mangaCopyLookups(title, year, scope, metadata).map(async ({ copy }) => {
			const it = await copy;
			const series = it ? await mangaSeries(it).catch(() => null) : null;
			return series?.chapters.length ? series : null;
		})
	);
	const all = found.filter((series) => series !== null);
	const best = pickBestSeries(all);
	const details = await metadata;
	// (The status may have been changed again, or the manga removed, while the sites answered.)
	if (!best || mangaLibraryStatus(title, year) !== 'completed') return 0;

	// The best list goes last, in its own order, so its last chapter is the newest one read.
	const bestKeys = new Set(best.chapters.map(mangaChapterKey));
	const others = new Map<string, MangaChapter>();
	for (const series of all) for (const chapter of series.chapters) {
		const key = mangaChapterKey(chapter);
		if (!bestKeys.has(key)) others.set(key, chapter);
	}
	const read = [...others.values(), ...best.chapters].map((chapter) => ({ chapter: mangaChapterKey(chapter), label: chapter.label }));
	markMangaReadUpTo(title, year, scope, { source: best.title.source, edition: best.title.id }, read, [], {
		// (For friends' Watched lately, when the page sent none.)
		cover: cover ?? safeMangaCover(details?.cover),
		metadata: metaId ?? details?.id
	});
	return read.length;
}
