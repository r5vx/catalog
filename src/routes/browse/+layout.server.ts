import { existingSourceKeysWithIds, libraryPosters } from '$lib/server/db/queries';
import { mangaInLibrary } from '$lib/server/mangaProgress';
import type { LayoutServerLoad } from './$types';

/**
 * What's in the library already, for the marks and posters on Browse's cards. Here rather than in
 * the page's own load because that runs with every letter typed into the search, and this was two
 * thirds of what each one sent (it matters on a phone). Asked for on arriving and after a change.
 */
export const load: LayoutServerLoad = () => ({ owned: existingSourceKeysWithIds(), posters: libraryPosters(), manga: mangaInLibrary() });
