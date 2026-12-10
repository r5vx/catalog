import { error } from '@sveltejs/kit';
import { browseFor } from '$lib/server/tvBrowse';
import { comicBrowsePage } from '$lib/server/comicsBrowse';
import { browseShowsAdult } from '$lib/server/metadata';
import { mangaLibraryEntries } from '$lib/server/mangaProgress';
import { withBack } from '$lib/back';
import type { Tile, TileRow } from '$lib/tv/tiles';
import type { PageServerLoad } from './$types';

const mangaBaseFilters = () => ({
	query: '', genre: '', genres: [] as string[], excludeGenres: [] as string[],
	tags: [] as string[], excludeTags: [] as string[], kind: '', status: '',
	yearFrom: 0, yearTo: 0, sort: '', page: 1, adult: browseShowsAdult()
});

/** Movies, TV Shows, Anime or Manga & Webtoons on the TV. */
export const load: PageServerLoad = async ({ params }) => {
	if (params.cat === 'manga') {
		const back = '/tv/browse/manga';
		const reading: Tile[] = (await mangaLibraryEntries()).map((m) => ({
			key: `manga:${m.title}:${m.year ?? ''}`,
			href: withBack(m.link, back),
			title: m.title,
			poster: m.posterUrl ?? null,
			meta: [m.year, 'Manga'].filter(Boolean).join(' · '),
			overview: ''
		}));
		const toTiles = (items: { href: string; title: string; posterUrl?: string; year?: number; kind?: string; overview?: string }[]): Tile[] =>
			items.map((item) => ({
				key: `manga:${item.href}`,
				href: withBack(item.href, back),
				title: item.title,
				poster: item.posterUrl ?? null,
				meta: [item.year, item.kind ?? 'Manga'].filter(Boolean).join(' · '),
				overview: item.overview ?? ''
			}));
		const shelves: Promise<TileRow[]> = Promise.all([
			comicBrowsePage({ ...mangaBaseFilters(), sort: 'trending' }).then((r) => ({ label: 'Trending Manga & Webtoons', tiles: toTiles(r?.results ?? []) })).catch(() => ({ label: 'Trending Manga & Webtoons', tiles: [] as Tile[] })),
			comicBrowsePage({ ...mangaBaseFilters(), sort: 'popular' }).then((r) => ({ label: 'Most Popular', tiles: toTiles(r?.results ?? []) })).catch(() => ({ label: 'Most Popular', tiles: [] as Tile[] })),
			comicBrowsePage({ ...mangaBaseFilters(), kind: 'KR', sort: 'popular' }).then((r) => ({ label: 'Popular Manhwa & Webtoons', tiles: toTiles(r?.results ?? []) })).catch(() => ({ label: 'Popular Manhwa & Webtoons', tiles: [] as Tile[] })),
			comicBrowsePage({ ...mangaBaseFilters(), genre: 'Action', sort: 'popular' }).then((r) => ({ label: 'Action', tiles: toTiles(r?.results ?? []) })).catch(() => ({ label: 'Action', tiles: [] as Tile[] })),
			comicBrowsePage({ ...mangaBaseFilters(), genre: 'Fantasy', sort: 'popular' }).then((r) => ({ label: 'Fantasy', tiles: toTiles(r?.results ?? []) })).catch(() => ({ label: 'Fantasy', tiles: [] as Tile[] })),
			comicBrowsePage({ ...mangaBaseFilters(), genre: 'Romance', sort: 'popular' }).then((r) => ({ label: 'Romance', tiles: toTiles(r?.results ?? []) })).catch(() => ({ label: 'Romance', tiles: [] as Tile[] }))
		]).then((rows) => rows.filter((r) => r.tiles.length > 0));
		return {
			name: 'Manga & Webtoons',
			isManga: true as const,
			library: [],
			mangaReading: reading,
			shelves: Promise.resolve([]),
			mangaShelves: shelves
		};
	}
	const found = browseFor(params.cat);
	if (!found) error(404, 'Nothing here.');
	return { ...found, isManga: false as const, mangaReading: [] as Tile[], mangaShelves: Promise.resolve([] as TileRow[]) };
};
