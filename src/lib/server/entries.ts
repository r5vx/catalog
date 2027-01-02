import { insertEntry, categoryIdForSlug, listCategories, saveFacts, saveProfileTitle, entryIdForSource, entryIdForShow, localToday } from './db/queries';
import { currentProfile, MAIN_PROFILE } from './profile';
import { showRoots } from './metadata/franchise';
import { setTags } from './db/tags';
import { setCast } from './db/people';
import { fetchDetails } from './metadata/details';
import { fillOtherNames } from './otherNames';
import type { SearchResult } from './metadata';

export const today = () => localToday();

type Overrides = {
	categoryId?: number | null;
	status?: string;
	/** Bulk imports of old watches leave this off - you do not remember the date. */
	markWatchedToday?: boolean;
	/** Where you left off, e.g. from "(S1E23)" in an imported list. */
	lastSeason?: number | null;
	lastEpisode?: number | null;
	/** Your rating out of 10, brought from another site's list (src/lib/server/listImport.ts). */
	rating?: number | null;
};

/**
 * Turn a search result into a library entry. Everything the provider knows is
 * filled in; everything only you know (rating, notes) stays empty until you
 * feel like adding it. On someone else's profile it goes on their own list.
 */
export function createFromResult(result: SearchResult, overrides: Overrides = {}): number {
	const categoryId = overrides.categoryId ?? categoryIdForSlug(result.categorySlug);
	// Not out yet (its release date is still to come: VisionQuest, the week before it started)
	// can't have been watched, however it was added: it goes on the list as wanted.
	const notOut = Boolean(result.unreleased);
	const status = notOut ? 'planned' : (overrides.status ?? 'completed');

	if (currentProfile() !== MAIN_PROFILE) {
		return saveProfileTitle({
			source: result.source, sourceId: result.sourceId, title: result.title, year: result.year,
			category: listCategories().find((one) => one.id === categoryId)?.slug ?? result.categorySlug,
			posterUrl: result.posterUrl, overview: result.overview,
			status, lastSeason: overrides.lastSeason ?? null, lastEpisode: overrides.lastEpisode ?? null
		});
	}

	const id = insertEntry({
		categoryId,
		title: result.title,
		year: result.year,
		posterUrl: result.posterUrl,
		overview: result.overview,
		source: result.source,
		sourceId: result.sourceId,
		episodesTotal: result.episodesTotal,
		runtimeMinutes: result.runtimeMinutes,
		externalRating: result.externalRating,
		externalVotes: result.externalVotes,
		lastSeason: overrides.lastSeason ?? null,
		lastEpisode: overrides.lastEpisode ?? null,
		rating: overrides.rating ?? null,
		// Always Completed. A season/episode marker often just records where a
		// finished show ended, not that you're partway through — so it's yours
		// to change, not ours to guess.
		status,
		finishedOn: overrides.markWatchedToday && !notOut ? today() : null
	});

	// Tags and cast, fetched in the background so adding stays instant.
	if (result.sourceId) {
		soon(async () => {
			const details = await fetchDetails(result.source, result.sourceId);
			if (!details.title) return false;
			setTags(id, details.tags, result.source === 'tmdb');
			setCast(id, details.cast);
			// Runtime only comes back from the detail endpoint, never search.
			saveFacts(id, {
				runtimeMinutes: details.runtimeMinutes,
				episodesTotal: details.episodesTotal,
				// A title in the reply means the lookup worked, even if it
				// carried no runtime. A failed one must not count as asked.
				checked: true
			});
		});
		// Its other names, so searching finds it by either ("Dungeon Meshi").
		soon(() => fillOtherNames(id));
		// A TMDB anime gets AniList's descriptive tags too, as soon as its other names are in.
		if (result.source === 'tmdb' && result.categorySlug === 'anime') {
			soon(async () => {
				const { fillAnimeTags } = await import('./backfill');
				await fillAnimeTags();
			});
		}
	}

	return id;
}

/**
 * Lookups for new titles, two at a time with a breath between. An import of 500 titles asked TMDB for all
 * of them at once, which turns most of that away (it takes about 50 a second), so they had no genres or
 * cast until Catalog was opened again. One that got no answer (false) is asked again after the others.
 */
const waiting: { work: () => Promise<false | void>; tries: number }[] = [];
let going = 0;
function soon(work: () => Promise<false | void>): void {
	waiting.push({ work, tries: 0 });
	if (going >= 2) return;
	going++;
	void (async () => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const answer = await next.work().catch(() => false);
			if (answer === false && ++next.tries < 3) waiting.push(next);
			if (waiting.length) await new Promise((r) => setTimeout(r, 120));
		}
		going--;
	})();
}

/**
 * Add something by its number alone, wherever you're looking at a title rather than a search result:
 * into the library, or onto their own list for someone else in the house. One that's there already
 * (`already`) is left as it is.
 */
export async function addFromSource(
	source: string,
	sourceId: string,
	status = 'planned',
	reached: { season?: number | null; episode?: number | null } = {}
): Promise<{ id: number; already: boolean } | null> {
	if (source !== 'tmdb' && source !== 'anilist') return null;

	const existing = entryIdForSource(source, sourceId);
	if (existing) return { id: existing, already: true };

	// Season 2 of a show you already have isn't a new entry — it's the same show.
	if (source === 'anilist') {
		const root = (await showRoots([Number(sourceId)])).get(Number(sourceId));
		const sameShow = root ? entryIdForShow(root) : null;
		if (sameShow) return { id: sameShow, already: true };
	}

	const details = await fetchDetails(source, sourceId);
	if (!details.title) return null;

	const id = createFromResult(
		{
			key: `${source}:${sourceId}`,
			source,
			sourceId,
			title: details.title,
			altTitle: details.altTitle,
			year: details.year,
			posterUrl: details.posterUrl,
			overview: details.overview,
			categorySlug: details.categorySlug,
			confident: true,
			kind: details.kind,
			episodesTotal: details.episodesTotal,
			runtimeMinutes: details.runtimeMinutes,
			externalRating: details.externalRating,
			externalVotes: details.externalVotes,
			popularity: 0,
			unreleased: details.unreleased
		},
		{
			categoryId: categoryIdForSlug(details.categorySlug),
			status,
			lastSeason: reached.season ?? null,
			lastEpisode: reached.episode ?? null,
			// Something you've just found goes on the list, not into history —
			// unless you say you've already seen it.
			markWatchedToday: status === 'completed'
		}
	);
	return { id, already: false };
}
