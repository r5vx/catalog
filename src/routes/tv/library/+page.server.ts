import { tvLibrary } from '$lib/server/db/queries';
import { nextAirOf } from '$lib/server/nextAirs';
import { hasStatus } from '$lib/constants';
import { contentVisibility } from '$lib/server/contentVisibility';
import type { LibraryCardItem } from '$lib/tv/tiles';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const status = url.searchParams.get('status') ?? '';
	const hideAnime = contentVisibility().hideAnime;
	const items: LibraryCardItem[] = tvLibrary().filter((item) => !(hideAnime && item.category === 'anime') && hasStatus(item, status)).map(({ id, title, year, posterUrl, source, sourceId, category, lastSeason, lastEpisode, status }) => {
		const date = status === 'caught_up' ? nextAirOf(title, year)?.date : undefined;
		return { id, title, year, posterUrl, source, sourceId, category, lastSeason, lastEpisode, status, ...(date ? { nextAir: { date } } : {}) };
	});
	return { status, items };
};
