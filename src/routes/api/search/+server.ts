import { json } from '@sveltejs/kit';
import { searchAll, hasTmdbKey } from '$lib/server/metadata';
import { ownedAmong } from '$lib/server/ownTitle';
import { parseTitle } from '$lib/parseTitle';
import { contentVisibility } from '$lib/server/contentVisibility';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	// Typing "Fantastic Four (2005)" into the box should work exactly as well
	// as typing it into the importer, so the same parser handles both.
	const { title, year } = parseTitle(url.searchParams.get('q') ?? '');
	const found = await searchAll(title, { year });
	// (The screen's search leaves anime out while hidden; add-by-name and imports keep using searchAll plainly.)
	const results = contentVisibility().hideAnime ? found.filter((one) => one.categorySlug !== 'anime') : found;

	// Which are in the library already, by result key (the Add page: "+1 rewatch" instead of Add).
	return json({ results, inLibrary: ownedAmong(results), tmdbEnabled: hasTmdbKey() });
};
