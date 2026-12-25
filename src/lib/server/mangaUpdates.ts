/**
 * "Chapter 372 · Manga" among Home's Updates: a chapter of something you're reading that came out in the
 * last two weeks and you haven't read. Shared by the computer's Home (/new) and the TV's (/tv/new).
 *
 * Goes by the chapter lists of the sites Catalog reads from. It went by when a series' page on MangaDex
 * was last edited: Berserk had a new chapter whenever somebody changed a word there, and Blue Lock's real
 * one wasn't noticed (2026-12-13).
 */
import { getOrderCache, saveOrderCache } from '$lib/server/db/queries';
import { mangaCopyLookups, mangaSeries, pickBestSeries, type SeriesDetail } from '$lib/server/mangaCatalog';
import { mangaMetadata } from '$lib/server/mangaMetadata';
import { continueReading, furthestRead } from '$lib/server/mangaProgress';

type Reading = Awaited<ReturnType<typeof continueReading>>;
/** A series' newest chapter, and when it came out (null when that isn't known: it was there the first time). */
type Newest = { chapter: number; out: string | null };

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const keyOf = (series: string) => `manga-newest|${series}`;
const looking = new Set<string>();

async function newestOf({ key: series, title, metaId }: Reading[number], before: Newest | undefined): Promise<Newest | null> {
	const [, year, edition] = JSON.parse(series) as [string, number | null, string];
	const lists = await Promise.all(
		mangaCopyLookups(title, year ?? undefined, edition || undefined, mangaMetadata(title, year ?? undefined, metaId ?? undefined)).map(async ({ copy }) => {
			const found = await copy;
			return found ? mangaSeries(found).catch(() => null) : null;
		})
	);
	const best = pickBestSeries(lists.filter((list): list is SeriesDetail => list !== null));
	const last = best?.chapters.filter((chapter) => chapter.number !== null).at(-1);
	if (!last) return null;
	// (A site that's behind, the usual one not answering: nothing new.)
	if (before && last.number! <= before.chapter) return before;
	return { chapter: last.number!, out: last.out ?? (before ? new Date().toISOString() : null) };
}

/** Looks at the chapter lists again where that was some hours ago: one series after the other, behind the page. */
async function lookAgain(list: Reading) {
	for (const item of list) {
		const kept = getOrderCache(keyOf(item.key));
		if (looking.has(item.key) || (kept && Date.now() - kept.at < 6 * HOUR)) continue;
		looking.add(item.key);
		try {
			const newest = await newestOf(item, kept?.value as Newest | undefined);
			if (newest) saveOrderCache(keyOf(item.key), newest, Date.now());
		} catch {
			// The sites aren't answering: asked again next time.
		} finally {
			looking.delete(item.key);
		}
	}
}

export function withMangaUpdates<T extends { out: unknown[] }>(yours: Promise<T>, reading: Promise<Reading> = continueReading()): Promise<T> {
	// (The shows' updates don't wait for this: what's known by then is shown.)
	const soon = Promise.race([reading.catch(() => []), new Promise<Reading>((done) => setTimeout(() => done([]), 1500).unref?.())]);
	return Promise.all([yours, soon]).then(([found, list]) => {
		void lookAgain(list.slice(0, 8));
		const manga = list.slice(0, 8).flatMap((item) => {
			const newest = getOrderCache(keyOf(item.key))?.value as Newest | undefined;
			if (!newest?.out || Date.now() - Date.parse(newest.out) > 14 * DAY || furthestRead(item.key) >= newest.chapter) return [];
			return [{
				key: `manga-upd:${item.key}:${newest.chapter}`,
				title: item.title,
				what: `Chapter ${newest.chapter} · Manga`,
				date: newest.out.slice(0, 10),
				href: item.href,
				// The TV's cards show `poster`, the computer's `backdrop`.
				poster: item.cover ?? null,
				backdrop: item.cover ?? null
			}];
		});
		return { ...found, out: [...found.out, ...manga] };
	});
}
