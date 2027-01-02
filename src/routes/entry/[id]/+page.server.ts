import {
	listCategories,
	getEntry,
	updateEntryDetails,
	updateEntrySource,
	deleteEntry,
	saveOverview,
	saveFacts,
	clearScoreStamp,
	profileTitle
} from '$lib/server/db/queries';
import { castForEntry, setCast } from '$lib/server/db/people';
import { tagsForEntry, setTags } from '$lib/server/db/tags';
import { fetchDetails } from '$lib/server/metadata/details';
import { localizedTitle } from '$lib/server/metadata/localized';
import { searchAll } from '$lib/server/metadata';
import { omdbConfigured } from '$lib/server/metadata/omdb';
import { parseEntryForm } from '$lib/server/form';
import { markEpisodesUpTo } from '$lib/server/episodesReached';
import { error, fail, redirect } from '@sveltejs/kit';
import { safeBack, withBack } from '$lib/back';
import { mangaForAnime } from '$lib/server/mangaMetadata';
import { startMoreLikeThis } from '$lib/server/recommendations';
import { nextAirOf } from '$lib/server/nextAirs';
import { homeBackdropFor } from '$lib/server/thisWeek';
import { extrasAnswered } from '$lib/server/extrasSeen';
import { playsAsFilm } from '$lib/watchType';
import { isHiddenFromFriends, onlineSwitches } from '$lib/server/online';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import type { PageServerLoad, Actions } from './$types';

const verifiedSources = new Set<number>();

/**
 * Of titles found by an entry's name, the one it really is: the same name, a film for a film, and from its
 * year. By name alone, a show renamed "Daredevil" here turned into the 2003 film as its page opened.
 */
function sameTitle(entry: { title: string; year: number | null; source: string; sourceId: string | null }, results: Awaited<ReturnType<typeof searchAll>>) {
	const film = entry.source === 'tmdb' && entry.sourceId ? entry.sourceId.startsWith('movie:') : null;
	return results.find(
		(r) =>
			r.title.toLowerCase() === entry.title.toLowerCase() &&
			(!entry.year || (r.year !== null && Math.abs(r.year - entry.year) <= 1)) &&
			(film === null || r.source !== 'tmdb' || r.sourceId.startsWith('movie:') === film)
	);
}

/** Whether the entry pointed at the wrong TMDB/AniList title and now points at the right one. */
async function verifySource(entry: { id: number; title: string; year: number | null; source: string; sourceId: string | null }): Promise<boolean> {
	if (!entry.sourceId || verifiedSources.has(entry.id)) return false;
	verifiedSources.add(entry.id);
	try {
		const details = await fetchDetails(entry.source, entry.sourceId);
		if (!details.title || details.title.toLowerCase() === entry.title.toLowerCase()) return false;
		const results = await searchAll(entry.title);
		const match = sameTitle(entry, results);
		if (!match?.sourceId || match.sourceId === entry.sourceId) return false;
		updateEntrySource(entry.id, match.source, match.sourceId);
		const correct = await fetchDetails(match.source, match.sourceId);
		if (correct.cast.length > 0) setCast(entry.id, correct.cast);
		if (correct.tags.length > 0) setTags(entry.id, correct.tags, match.source === 'tmdb');
		if (correct.overview) saveOverview(entry.id, correct.overview);
		return true;
	} catch {
		return false;
	}
}


/** These pages are the owner's: what's on someone else's own list has the title's page for its own. */
const ownersOnly = () => {
	if (currentProfile() !== MAIN_PROFILE) error(403, 'Not on this profile');
};

export const load: PageServerLoad = async ({ params, url }) => {
	if (currentProfile() !== MAIN_PROFILE) {
		const theirs = profileTitle(Number(params.id));
		if (!theirs) error(404, "That entry doesn't exist.");
		const its = `/title/${theirs.source}/${encodeURIComponent(theirs.sourceId)}`;
		const back = safeBack(url.searchParams.get('back'));
		redirect(303, back ? withBack(its, back) : its);
	}
	const entry = getEntry(Number(params.id));
	if (!entry) error(404, "That entry doesn't exist.");
	// "More like this" starts now, while the page loads.
	if (entry.sourceId) startMoreLikeThis(entry.source, entry.sourceId, entry.title);
	const categories = listCategories();
	const cat = categories.find((c) => c.id === entry.categoryId);
	const film = playsAsFilm({ categorySlug: cat?.slug, sourceId: entry.source === 'tmdb' ? entry.sourceId : null, episodesTotal: entry.episodesTotal });
	const heroKey = entry.source === 'anilist' && entry.sourceId
		? `anilist:${entry.sourceId}`
		: entry.source === 'tmdb' && entry.sourceId
			? `tmdb:${entry.sourceId.startsWith('movie:') || entry.sourceId.startsWith('tv:') ? entry.sourceId : `${film ? 'movie' : 'tv'}:${entry.sourceId}`}`
			: null;
	const heroArtWork = heroKey
		? homeBackdropFor({ key: heroKey, title: entry.title, year: entry.year, backdrop: null }).catch(() => null)
		: Promise.resolve(null);
	const initialHeroArt = heroKey
		? await Promise.race([heroArtWork, new Promise<null>((r) => setTimeout(() => r(null), 80).unref?.())])
		: null;

	// The description in the profile's language (Settings → Language), only to show: the library keeps its own.
	const localWork = entry.sourceId ? localizedTitle(entry.source, entry.sourceId, entry.overview).then((local) => local?.overview ?? null, () => null) : Promise.resolve(null);
	const localNow = await Promise.race([localWork, new Promise<undefined>((r) => setTimeout(() => r(undefined), 80).unref?.())]);

	const isAnime = entry.source === 'anilist' || cat?.slug === 'anime';
	const mangaSource = isAnime
		? mangaForAnime(entry.title, entry.source === 'anilist' && entry.sourceId ? Number(entry.sourceId) || undefined : undefined)
		: Promise.resolve(null);

	return {
		// The saved details show straight away; this checks the match meanwhile (the page reloads if it was fixed).
		rechecked: verifySource(entry),
		// Set when opened from somewhere other than the library (a watch order, say).
		back: safeBack(url.searchParams.get('back')),
		hiddenFromFriends: isHiddenFromFriends(currentProfile(), {
			title: entry.title,
			key: entry.sourceId ? `${entry.source}:${entry.sourceId}` : undefined
		}),
		showHideButton: onlineSwitches().hideButton,
		// "Seen all of it?" was answered (src/lib/SeenAllOfIt.svelte).
		extrasAnswered: extrasAnswered(entry.id),
		entry,
		/** The day the next episode of a caught-up show airs, as last asked of TMDB. */
		nextAir: nextAirOf(entry.title, entry.year)?.date ?? null,
		heroBackdrop: initialHeroArt?.url ?? null,
		titleLogo: initialHeroArt?.logo ?? null,
		localOverview: localNow ?? null,
		/** That description when it came too late to be in the page. */
		lateOverview: localNow === undefined ? localWork : null,
		heroArt: initialHeroArt ? Promise.resolve(initialHeroArt) : heroArtWork,
		categories,
		cast: castForEntry(entry.id),
		tags: tagsForEntry(entry.id),
		scoresAvailable: omdbConfigured(),
		mangaSource
	};
};

export const actions: Actions = {
	/**
	 * "More details": name, category, year, dates, notes and poster. Rating, status and the rest
	 * save themselves at the top of the page (QuickEdit), so this never writes over them.
	 */
	details: async ({ request, params }) => {
		ownersOnly();
		const form = await request.formData();
		const { error: problem, values } = parseEntryForm(form);

		if (problem) return fail(400, { error: problem });

		updateEntryDetails(Number(params.id), values);
		// "Up to S2E3" marks the episodes before it watched (src/lib/server/episodesReached.ts).
		if (values.lastSeason && values.lastEpisode) await markEpisodesUpTo(Number(params.id), values.lastSeason, values.lastEpisode).catch(() => 0);
		return { saved: true };
	},

	/**
	 * Fetch everything again from TMDB or AniList.
	 *
	 * Worth having when what the databases return changes — series cast used to
	 * come back four people deep, so anything added before that fix still has a
	 * short cast list until it's asked again.
	 */
	refresh: async ({ params }) => {
		ownersOnly();
		const entry = getEntry(Number(params.id));
		if (!entry) error(404, "That entry doesn't exist.");

		if (!entry.sourceId) {
			return fail(400, { error: 'Nothing to refresh — this one was added by hand.' });
		}

		let details = await fetchDetails(entry.source, entry.sourceId, true);
		let source = entry.source;

		// If the stored sourceId points to a different title, re-search and
		// pick the correct one. This fixes entries that were added with a
		// wrong TMDB match.
		if (details.title && details.title.toLowerCase() !== entry.title.toLowerCase()) {
			const results = await searchAll(entry.title);
			const match = sameTitle(entry, results);
			if (match?.sourceId) {
				updateEntrySource(entry.id, match.source, match.sourceId);
				source = match.source;
				details = await fetchDetails(match.source, match.sourceId, true);
			}
		}

		if (!details.title) {
			return fail(400, { error: "Couldn't reach the database. Try again in a minute." });
		}

		if (details.overview) saveOverview(entry.id, details.overview);
		if (details.tags.length > 0) setTags(entry.id, details.tags, source === 'tmdb');
		if (details.cast.length > 0) setCast(entry.id, details.cast);

		saveFacts(entry.id, {
			runtimeMinutes: details.runtimeMinutes,
			episodesTotal: details.episodesTotal,
			checked: true
		});

		clearScoreStamp(entry.id);

		return { refreshed: details.cast.length };
	},

	delete: async ({ params }) => {
		ownersOnly();
		deleteEntry(Number(params.id));
		redirect(303, '/?library=1');
	}
};
