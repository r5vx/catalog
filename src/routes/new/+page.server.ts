import { loadThisWeek } from '$lib/server/thisWeekPage';
import { homeBackdropFor } from '$lib/server/thisWeek';
import { hasTmdbKey } from '$lib/server/metadata/tmdb';
import { readSettings } from '$lib/server/settings';
import { isHomeHeroMode, type HomeHeroMode } from '$lib/homeSections';
import { mixWeekly } from '$lib/mixWeekly';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const data = await loadThisWeek();
	const { cinemas, streaming, shows, anime } = data.lists;
	const saved = readSettings().homeHero;
	const mode: HomeHeroMode = isHomeHeroMode(saved) ? saved : 'all';
	const picked =
		mode === 'anime' ? [anime]
		: mode === 'movies' ? [cinemas, streaming]
		: mode === 'shows' ? [shows]
		: mode === 'cinemas' ? [cinemas]
		: mode === 'streaming' ? [streaming]
		: [cinemas, streaming, shows, anime];
	const emptyArt = { backdrops: {} as Record<string, string>, logos: {} as Record<string, string> };
	const heroArtWork = hasTmdbKey()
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
	// Await hero backdrops + title logos up to 2.5s so they render on frame 1 with zero pop-in
	// (cached in SQLite for 24h, so repeat visits resolve in <10ms).
	const initialArt = await Promise.race([
		heroArtWork,
		new Promise<null>((r) => setTimeout(() => r(null), 2500).unref?.())
	]);
	const heroBackdrops = initialArt ? Promise.resolve(initialArt.backdrops) : heroArtWork.then((a) => a.backdrops);
	const heroLogos = initialArt ? Promise.resolve(initialArt.logos) : heroArtWork.then((a) => a.logos);
	return {
		...data,
		initialHeroBackdrops: initialArt?.backdrops ?? {},
		initialHeroLogos: initialArt?.logos ?? {},
		heroBackdrops,
		heroLogos
	};
};
