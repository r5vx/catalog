import { json } from '@sveltejs/kit';
import { tmdbShow } from '$lib/server/combinedEpisodes';
import { aniwaveExtra } from '$lib/server/sources';
import { parseAniwaveShareKey } from '$lib/server/sources/aniwave';
import { tmdbGet } from '$lib/server/metadata/tmdb';
import { normalizeTitle } from '$lib/server/metadata/types';
import { findEntryByTitle, findEntryByTmdb, setTitleStatus } from '$lib/server/db/queries';
import { addFromSource } from '$lib/server/entries';
import type { RequestHandler } from './$types';

/**
 * A show's film watched to the end from its Specials tab (Re:Zero's Memory Snow), with Autosync
 * on: the film itself is marked completed in the library, or added as completed.
 * Body: { title (the show's), year, ref (the film's Aniwave share key) }.
 */
export const POST: RequestHandler = async ({ request }) => {
	const { title, year, ref } = await request.json().catch(() => ({}));
	const share = parseAniwaveShareKey(String(ref ?? ''));
	if (!title || !share) return json({ ok: false });

	const show = await tmdbShow(String(title), String(year ?? ''));
	const extra = show ? await aniwaveExtra(show, String(title), share.id) : null;
	if (!extra?.film) return json({ ok: false });

	// The film on TMDB: the one named exactly that, else the top animated one.
	type Found = { results: { id: number; title: string; release_date?: string; genre_ids?: number[] }[] };
	const found = await tmdbGet<Found>('/search/movie', { query: extra.name });
	const film =
		found?.results.find((r) => normalizeTitle(r.title) === normalizeTitle(extra.name)) ??
		found?.results.find((r) => (r.genre_ids ?? []).includes(16));
	if (!film) return json({ ok: false });

	const filmYear = film.release_date?.slice(0, 4);
	const owned = findEntryByTmdb('movie', film.id) ?? (filmYear ? findEntryByTitle(film.title, filmYear, 'movie', film.id) : null);
	if (owned) {
		setTitleStatus(owned.id, 'completed', true);
		return json({ ok: true, id: owned.id });
	}
	const added = await addFromSource('tmdb', `movie:${film.id}`, 'completed');
	return json({ ok: Boolean(added), id: added?.id ?? null });
};
