import { json, error } from '@sveltejs/kit';
import { searchAll } from '$lib/server/metadata';
import { normalizeTitle, withoutQualifier } from '$lib/server/metadata/types';
import { addFromSource } from '$lib/server/entries';
import { addProfileTitleFromSource } from '$lib/server/profileTitles';
import { profileTitleFor } from '$lib/server/db/queries';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import { isFilm } from '$lib/listImport';
import { releaseParts } from '$lib/release';
import type { RequestHandler } from './$types';

/**
 * Adds what's playing to the library: as completed (the player's "+ Add to library"), or as
 * watching at the episode reached (Autosync, a minute into a show that isn't in it yet).
 * Body: { title, type, tmdbId, year, watching?, season?, episode? }.
 */
export const POST: RequestHandler = async ({ request }) => {
	const { title, type, tmdbId, year, watching, season, episode } = (await request.json()) as {
		title: string;
		type: string;
		tmdbId?: number;
		year?: string;
		watching?: boolean;
		season?: number;
		episode?: number;
	};
	if (!title) return error(400, 'Missing title');

	const which = await playing(title, type === 'movie', year ?? '', Number(tmdbId));
	if (!which) return json({ error: 'not_found' });
	const status = watching ? 'watching' : 'completed';
	const reached = watching ? { season, episode } : {};

	// Someone else's profile on the TV: their own list, not the library.
	if (currentProfile() !== MAIN_PROFILE) {
		const owned = profileTitleFor(which.source, which.sourceId);
		if (owned) return json({ id: owned.id, already: true });
		const id = await addProfileTitleFromSource(which.source, which.sourceId, status, reached);
		return json(id ? { id, status } : { error: 'not_found' });
	}

	const added = await addFromSource(which.source, which.sourceId, status, reached);
	return json(added ? { ...added, status } : { error: 'not_found' });
};

/**
 * Which title that is: by its TMDB number, which the player nearly always has. By name, only the same name
 * and kind will do. The first one in the Movies category was taken, and an anime film is in Anime, so
 * finishing Your Name. added Call Me by Your Name (14 of 18 anime films tried, 2026-12-14).
 */
async function playing(label: string, film: boolean, labelYear: string, tmdbId: number): Promise<{ source: string; sourceId: string } | null> {
	if (Number.isSafeInteger(tmdbId) && tmdbId > 0) return { source: 'tmdb', sourceId: `${film ? 'movie' : 'tv'}:${tmdbId}` };
	const { title, year } = releaseParts(label, labelYear);
	const plain = (name: string) => normalizeTitle(withoutQualifier(name));
	const found = await searchAll(title, { year: Number(year) || null, limit: 10 });
	return found.find((one) => isFilm(one) === film && [one.title, one.altTitle].some((name) => name && plain(name) === plain(title))) ?? null;
}
