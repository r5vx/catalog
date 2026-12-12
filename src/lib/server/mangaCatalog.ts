import { groupMangaTitles, mangaSources, mangaTitleKey, matchingMangaCopy, type MangaMetadata, type MangaChapter, type MangaSource, type MangaTitle } from '../manga';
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

const series = cached(key => mangaSourceSeries(JSON.parse(key)), 5 * 60_000);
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

export type SeriesDetail = { title: MangaTitle; chapters: MangaChapter[] };
const sourcePriority: Record<MangaSource, number> = { weebcentral: 4, atsumaru: 3, mangadot: 2, toonkotsu: 1 };

/** The site with the most chapters; nearly as many counts as the same, then the preferred site wins. */
export function pickBestSeries(results: SeriesDetail[]): SeriesDetail | null {
	if (!results.length) return null;
	return [...results].sort((a, b) => {
		const diff = b.chapters.length - a.chapters.length;
		const max = Math.max(a.chapters.length, b.chapters.length, 1);
		if (Math.abs(diff) / max > 0.05) return diff;
		return sourcePriority[b.title.source] - sourcePriority[a.title.source] || diff;
	})[0];
}

export async function mangaPages(copy: MangaTitle, chapterId: string) {
	const { chapters } = await mangaSeries(copy);
	const chapter = chapters.find(item => item.id === chapterId);
	return chapter ? pages(JSON.stringify([copy, chapter])) : null;
}
