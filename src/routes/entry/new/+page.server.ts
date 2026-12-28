import { listCategories } from '$lib/server/db/queries';
import { hasTmdbKey } from '$lib/server/metadata';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import { contentVisibility, visibleCategories } from '$lib/server/contentVisibility';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const visibility = contentVisibility();
	return {
		categories: visibleCategories(listCategories(), visibility.hideAnime),
		tmdbEnabled: hasTmdbKey(),
		// Someone else's own list: no rewatches kept, and nothing typed in by hand (libraryTable.ts).
		ownList: currentProfile() !== MAIN_PROFILE,
		hideManga: visibility.hideManga,
		hideAnime: visibility.hideAnime
	};
};
