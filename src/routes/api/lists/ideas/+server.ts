import { json } from '@sveltejs/kit';
import { browseShelves } from '$lib/server/metadata';
import { watchRegion } from '$lib/server/metadata/providers';
import { libraryIdeas } from '$lib/server/myLists';
import { watchTypeOf } from '$lib/watchType';
import { contentVisibility } from '$lib/server/contentVisibility';
import type { ListIdea } from '$lib/lists';
import type { RequestHandler } from './$types';

/**
 * Titles to put in a list before anything is typed (src/lib/ListMaker.svelte): `?from=library`, your
 * own, the best rated first; or what's popular now (the same as Browse's front page), a film, a show
 * and an anime in turn.
 */
export const GET: RequestHandler = async ({ url }) => {
	const visibility = contentVisibility();
	if (url.searchParams.get('from') === 'library') return json({ titles: libraryIdeas(visibility.hideAnime) });
	const shelves = await browseShelves(undefined, 'trending', watchRegion());
	const titles: ListIdea[] = [];
	const shown = visibility.hideAnime ? shelves.filter((shelf) => shelf.key !== 'anime') : shelves;
	const longest = Math.max(0, ...shown.map((shelf) => shelf.results.length));
	for (let i = 0; i < longest && titles.length < 120; i++) {
		for (const { results } of shown) {
			const one = results[i];
			if (!one || (visibility.hideAnime && one.categorySlug === 'anime')) continue;
			if (titles.some((t) => t.key === `${one.source}:${one.sourceId}`)) continue;
			titles.push({ key: `${one.source}:${one.sourceId}`, title: one.title, year: one.year, type: watchTypeOf(one), poster: one.posterUrl, kind: one.kind });
		}
	}
	return json({ titles });
};
