import { listCategories } from '$lib/server/db/queries';
import { hasTmdbKey } from '$lib/server/metadata';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
	categories: listCategories(),
	tmdbEnabled: hasTmdbKey(),
	/** Someone else's own list keeps no ratings (libraryTable.ts). */
	keepsRatings: currentProfile() === MAIN_PROFILE
});
