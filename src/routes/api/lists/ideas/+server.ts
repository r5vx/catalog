import { json } from '@sveltejs/kit';
import { browseShelves } from '$lib/server/metadata';
import { watchRegion } from '$lib/server/metadata/providers';
import { libraryIdeas } from '$lib/server/myLists';
import { watchTypeOf } from '$lib/watchType';
import type { ListIdea } from '$lib/lists';
import type { RequestHandler } from './$types';

/**
 * Titles to put in a list before anything is typed (src/lib/ListMaker.svelte): `?from=library`, your
 * own, the best rated first; or what's popular now (the same as Browse's front page), a film, a show
 * and an anime in turn.
 */
export const GET: RequestHandler = async ({ url }) => {
	if (url.searchParams.get('from') === 'library') return json({ titles: libraryIdeas() });
	const shelves = await browseShelves(undefined, 'trending', watchRegion());
	const titles: ListIdea[] = [];
	const longest = Math.max(0, ...shelves.map((shelf) => shelf.results.length));
	for (let i = 0; i < longest && titles.length < 120; i++) {
		for (const { results } of shelves) {
			const one = results[i];
			if (!one || titles.some((t) => t.key === `${one.source}:${one.sourceId}`)) continue;
			titles.push({ key: `${one.source}:${one.sourceId}`, title: one.title, year: one.year, type: watchTypeOf(one), poster: one.posterUrl, kind: one.kind });
		}
	}
	return json({ titles });
};
