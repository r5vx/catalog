import { tvLibrary } from '$lib/server/db/queries';
import { nextAirOf } from '$lib/server/nextAirs';
import { isWatched } from '$lib/constants';
import type { LibraryCardItem } from '$lib/tv/tiles';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const status = url.searchParams.get('status') ?? '';
	const library = tvLibrary();
	// "Watched" takes in Rewatching and Caught up too.
	const shown = (item: { status: string }) => (status === 'completed' ? isWatched(item.status) : item.status === status);
	const visible = status ? library.filter(shown) : library;
	const items: LibraryCardItem[] = visible.map(({ id, title, year, posterUrl, source, sourceId, category, lastSeason, lastEpisode, status }) => {
		const date = status === 'caught_up' ? nextAirOf(title, year)?.date : undefined;
		return { id, title, year, posterUrl, source, sourceId, category, lastSeason, lastEpisode, status, ...(date ? { nextAir: { date } } : {}) };
	});
	return { status, items };
};
