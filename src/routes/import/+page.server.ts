import { listCategories } from '$lib/server/db/queries';
import { hasTmdbKey } from '$lib/server/metadata';
import { contentVisibility, visibleCategories } from '$lib/server/contentVisibility';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	categories: visibleCategories(listCategories(), contentVisibility().hideAnime),
	tmdbEnabled: hasTmdbKey()
});
