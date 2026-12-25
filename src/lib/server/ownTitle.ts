import { titleFinder, type Named } from '$lib/titleFinder';
import { libraryTitles } from './db/people';
import { entryIdForShow, savedAnimeRoots } from './db/queries';
import type { TitleDetails } from './metadata/details';
import { showRoots } from './metadata/franchise';

/**
 * Finds a title in the library of whoever is watching (or on their own list): by its number, any season of the same show on
 * AniList, or the other site's copy of it, by name and year (titleFinder.ts).
 */
export function libraryFinder() {
	const library = libraryTitles();
	const find = titleFinder(library, true);
	return (wanted: Named) => {
		const same = library.find((one) => one.source === wanted.source && one.sourceId === wanted.sourceId);
		if (same || wanted.source !== 'anilist') return same ?? find(wanted);
		const root = savedAnimeRoots([Number(wanted.sourceId)]).get(Number(wanted.sourceId));
		const season = root ? entryIdForShow(root) : null;
		return library.find((one) => one.id === season) ?? find(wanted);
	};
}

/** The library's own of a title that has its page open, or null. */
export async function ownTitle(source: string, sourceId: string, { title, altTitle, year, categorySlug }: TitleDetails) {
	// (Asks AniList which show a season belongs to, once: savedAnimeRoots has it from then on.)
	if (source === 'anilist') await showRoots([Number(sourceId)]).catch(() => null);
	const find = libraryFinder();
	const named = (name: string | null | undefined) => find({ title: name ?? '', year, source, sourceId, categorySlug });
	return named(title) ?? named(altTitle) ?? null;
}

export type Owned = { id: number; status: string; rewatches: number };

/** Which of these search results are in the library already, by their keys. */
export function ownedAmong(results: (Named & { key: string })[]): Record<string, Owned> {
	const find = libraryFinder();
	const found: Record<string, Owned> = {};
	for (const result of results) {
		const mine = find(result);
		if (mine) found[result.key] = { id: mine.id, status: mine.status, rewatches: mine.rewatches };
	}
	return found;
}
