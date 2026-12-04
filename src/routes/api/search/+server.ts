import { json } from '@sveltejs/kit';
import { searchAll, hasTmdbKey } from '$lib/server/metadata';
import { libraryMatches } from '$lib/server/db/queries';
import { parseTitle } from '$lib/parseTitle';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	// Typing "Fantastic Four (2005)" into the box should work exactly as well
	// as typing it into the importer, so the same parser handles both.
	const { title, year } = parseTitle(url.searchParams.get('q') ?? '');
	const results = await searchAll(title, { year });

	// Which are in the library already, by result key (the Add page: "+1 rewatch" instead of Add).
	return json({ results, inLibrary: libraryMatches(results), tmdbEnabled: hasTmdbKey() });
};
