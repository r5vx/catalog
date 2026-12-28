import { loadThisWeek } from '$lib/server/thisWeekPage';
import { homeBackdropFor } from '$lib/server/thisWeek';
import { hasTmdbKey } from '$lib/server/metadata/tmdb';
import { readSettings } from '$lib/server/settings';
import { isHomeHeroMode, type HomeHeroMode } from '$lib/homeSections';
import { mixWeekly } from '$lib/mixWeekly';
import { continueReading } from '$lib/server/mangaProgress';
import { withMangaUpdates } from '$lib/server/mangaUpdates';
import { featuredManga, mangaHeroArt } from '$lib/server/mangaMetadata';
import { mangaHref } from '$lib/manga';
import { withBack } from '$lib/back';
import { hiddenTokensFor } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { wrappedOffer } from '$lib/server/wrapped';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const settings = readSettings();
	const hideManga = settings.hideManga === '1';
	const hideAnime = settings.hideAnime === '1';
	const data = await loadThisWeek(false, { hideAnime });
	const { cinemas, streaming, shows, anime } = data.lists;
	const saved = settings.homeHero;
	let mode: HomeHeroMode = isHomeHeroMode(saved) ? saved : 'all';
	if ((mode === 'anime' && hideAnime) || (mode === 'comics' && hideManga)) mode = 'all';
	const picked =
		mode === 'anime' ? [anime]
		: mode === 'movies' ? [cinemas, streaming]
		: mode === 'shows' ? [shows]
		: mode === 'cinemas' ? [cinemas]
		: mode === 'streaming' ? [streaming]
		: mode === 'comics' ? []
		: [cinemas, streaming, shows, anime];
	const manga = (!hideManga && (mode === 'comics' || !settings.hiddenHome?.split(',').includes('comics')) ? featuredManga() : Promise.resolve([]))
		.then(items => {
			const seen = new Set<number>();
			return items.filter(item => !seen.has(item.id) && seen.add(item.id));
		}).catch(() => []);
	// Wide pictures and logos, for the slideshow only (the row below shows covers and plain names).
	const mangaArtWork = (mode === 'comics' ? manga : Promise.resolve([])).then(async items => {
		const entries = await Promise.all(items.map(async item => ['manga:' + item.id, await mangaHeroArt(item).catch(() => null)] as const));
		const backdrops: Record<string, string> = {};
		const logos: Record<string, string> = {};
		for (const [key, art] of entries) {
			if (art?.backdrop) backdrops[key] = art.backdrop;
			if (art?.logo) logos[key] = art.logo;
		}
		return { backdrops, logos };
	}).catch(() => ({ backdrops: {} as Record<string, string>, logos: {} as Record<string, string> }));
	const hrefOf = (item: Awaited<typeof manga>[number]) =>
		withBack(mangaHref(item.names[0] ?? item.title, item.year, undefined, undefined, undefined, item.id), '/new');
	// The row needs names and covers only: it used to wait for the slideshow's wide pictures too.
	const mangaItems = manga.then(items => items.map(item => ({
		key: 'manga:' + item.id, title: item.title, year: item.year, poster: item.cover, fallback: item.fallbackCover, href: hrefOf(item)
	})));
	// The slideshow's, when it's set to Comics (picking it there loads the page again).
	const mangaHeroItems = mode !== 'comics' ? Promise.resolve([]) : Promise.all([manga, mangaArtWork]).then(([items, art]) => items.map(item => {
		const key = 'manga:' + item.id;
		const href = hrefOf(item);
		return {
			key, title: item.title, year: item.year, poster: item.cover, fallback: item.fallbackCover,
			backdrop: art.backdrops[key] ?? item.banner,
			hasTmdbBackdrop: !!art.backdrops[key],
			hasLogo: !!art.logos[key],
			href, infoHref: href, readHref: href + '&read=1', tag: item.kind ?? 'Manga', overview: item.description
		};
	})).then(items => {
		const crisp = items.filter(item => item.hasTmdbBackdrop);
		const pool = crisp.length >= 4 ? crisp : items.filter(item => item.backdrop);
		return [...pool].sort((a, b) =>
			Number(b.hasTmdbBackdrop && b.hasLogo) - Number(a.hasTmdbBackdrop && a.hasLogo)
			|| Number(b.hasTmdbBackdrop) - Number(a.hasTmdbBackdrop)
			|| Number(b.hasLogo) - Number(a.hasLogo)
		);
	});
	const emptyArt = { backdrops: {} as Record<string, string>, logos: {} as Record<string, string> };
	const heroArtWork = mode === 'comics'
		? mangaArtWork
		: picked.length && hasTmdbKey()
			? Promise.all(picked).then(async (lists) => {
				const items = mixWeekly(lists.map(({ items }) => items.filter((item) => item.backdrop)), 8);
				const entries = await Promise.all(items.map(async (item) => [item.key, await homeBackdropFor(item)] as const));
				const backdrops: Record<string, string> = {};
				const logos: Record<string, string> = {};
				for (const [key, art] of entries) {
					if (art?.url) backdrops[key] = art.url;
					if (art?.logo) logos[key] = art.logo;
				}
				return { backdrops, logos };
			}).catch(() => emptyArt)
			: Promise.resolve(emptyArt);
	// Await cached hero backdrops + title logos up to 350ms so warm visits render on frame 1
	// with zero pop-in while cold visits never stall Home navigation.
	const initialArt = await Promise.race([
		heroArtWork,
		new Promise<null>((r) => setTimeout(() => r(null), 350).unref?.())
	]);
	const heroBackdrops = initialArt ? Promise.resolve(initialArt.backdrops) : heroArtWork.then((a) => a.backdrops);
	const heroLogos = settings.homeLogos === '0'
		? Promise.resolve({} as Record<string, string>)
		: initialArt ? Promise.resolve(initialArt.logos) : heroArtWork.then((a) => a.logos);
	const readingWork = hideManga ? Promise.resolve([]) : continueReading();
	const yoursWithManga = hideManga ? data.yours : withMangaUpdates(data.yours, readingWork);
	return {
		...data,
		// (The resolved slideshow mode: a hidden anime/comics mode falls back to Everything for the page too.)
		homeHero: mode,
		// December and early January: a look back at the year.
		wrapped: await wrappedOffer(),
		yours: yoursWithManga,
		hiddenTokens: hiddenTokensFor(currentProfile()),
		continueReading: readingWork,
		hideManga,
		hideAnime,
		mangaItems,
		mangaHeroItems,
		initialHeroBackdrops: initialArt?.backdrops ?? {},
		initialHeroLogos: settings.homeLogos === '0' ? {} : (initialArt?.logos ?? {}),
		heroBackdrops,
		heroLogos
	};
};
