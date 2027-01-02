import { json } from '@sveltejs/kit';
import { randomPick, tmdbGet, trendingPeopleTmdb } from '$lib/server/metadata/tmdb';
import { comicBrowsePage, comicFilters, genreIn } from '$lib/server/comicsBrowse';
import { mangaLibraryEntries } from '$lib/server/mangaProgress';
import { mangaTitleKey } from '$lib/manga';
import { existingSourceKeysWithIds } from '$lib/server/db/queries';
import { readSettings, updateSettings } from '$lib/server/settings';
import { hiddenBrowseSections } from '$lib/browseSections';
import type { RequestHandler } from './$types';

/**
 * The Random window (src/lib/RandomPick.svelte).
 *   GET ?kind=movies|tv|anime&genre=&deep=1&library=1  one title: `deep` really random,
 *       `library` lets titles already in the library come up too (left out unless it's 1).
 *   GET ?prefs=1   the window's choices as last left (kept in settings: this app's browser
 *       storage doesn't last, see CATALOG_CONTEXT.md).
 *   POST { kinds, deep, library, quick }   keeps them (`quick`: no box to open, the pick at once).
 */
type Kind = 'movies' | 'tv' | 'anime' | 'comics';
type Prefs = { kinds: Kind[]; deep: boolean; library: boolean; quick: boolean };
const KINDS: Kind[] = ['movies', 'tv', 'anime', 'comics'];

/** The kinds kept: one or more (`kinds`), or the single `kind` kept before 2026-11-16. */
function kindsOf(sent: { kinds?: unknown; kind?: unknown }): Kind[] {
	const asked = Array.isArray(sent.kinds) ? sent.kinds : [sent.kind];
	const kinds = KINDS.filter((k) => asked.includes(k));
	return kinds.length ? kinds : ['movies'];
}

function prefs(): Prefs | null {
	try {
		const saved = JSON.parse(readSettings().randomPrefs ?? 'null') as (Partial<Prefs> & { kind?: string }) | null;
		if (!saved) return null;
		return { kinds: kindsOf(saved), deep: saved.deep === true, library: saved.library === true, quick: saved.quick === true };
	} catch {
		return null;
	}
}

export const GET: RequestHandler = async ({ url }) => {
	const visibility = readSettings();
	const hidden = new Set<string>(hiddenBrowseSections((visibility.hiddenBrowse ?? '').split(',').filter(Boolean), visibility.hideManga === '1', visibility.hideAnime === '1'));
	const kindHidden = (kind: string) => hidden.has(kind);
	if (url.searchParams.get('prefs') === '1') {
		const saved = prefs();
		if (saved) saved.kinds = saved.kinds.filter((kind) => !kindHidden(kind));
		return json({ prefs: saved && saved.kinds.length ? saved : null });
	}
	const asked = url.searchParams.get('kind');
	if (asked && ['movies', 'tv', 'anime', 'comics'].includes(asked) && kindHidden(asked)) return json({ pick: null }, { status: 400 });
	// The window has the genres of the tab it's opened on (a manga's by name, the rest by TMDB's number), whatever it picks.
	const { number: genre, name: mangaGenre } = genreIn(url.searchParams.get('genre') ?? '');
	if (asked === 'comics') {
		const typeUrl = new URL(url);
		typeUrl.searchParams.set('kind', url.searchParams.get('type') ?? '');
		typeUrl.searchParams.set('genre', mangaGenre);
		const filters = comicFilters(typeUrl);
		const isDeep = url.searchParams.get('deep') === '1';
		const skipTitles = url.searchParams.get('library') === '1'
			? new Set<string>()
			: new Set((await mangaLibraryEntries()).map((m) => mangaTitleKey(m.title)));
		const hasNarrow = Boolean(
			filters.query || filters.genre || filters.genres.length || filters.excludeGenres.length ||
			filters.tags.length || filters.excludeTags.length || filters.kind || filters.status ||
			filters.yearFrom || filters.yearTo
		);
		const maxPage = isDeep ? (hasNarrow ? 30 : 200) : (hasNarrow ? 6 : 25);
		const candidatePages = [1 + Math.floor(Math.random() * maxPage)];
		if (candidatePages[0] > 3) candidatePages.push(1 + Math.floor(Math.random() * 3));
		if (!candidatePages.includes(1)) candidatePages.push(1);
		let pool: NonNullable<Awaited<ReturnType<typeof comicBrowsePage>>>['results'] = [];
		for (const p of candidatePages) {
			// Unnarrowed picks draw from All-time popular, not only the last 90 days of updates.
			const page = await comicBrowsePage({ ...filters, sort: filters.sort || (hasNarrow ? '' : 'popular'), page: p });
			if (page?.results.length) {
				const fresh = page.results.filter((r) => !skipTitles.has(mangaTitleKey(r.title)));
				pool = fresh.length ? fresh : page.results;
				break;
			}
		}
		if (!pool.length) return json({ pick: null }, { status: 502 });
		const item = pool[Math.floor(Math.random() * pool.length)];
		return json({ pick: item ? {
			title: item.title, href: item.href, posterUrl: item.posterUrl ?? null, year: item.year, kind: item.kind,
			overview: item.overview, externalRating: item.externalRating
		} : null });
	}
	if (asked === 'actors') {
		const film = await randomPick('movies', undefined, new Set(), true);
		const id = film?.sourceId.match(/^movie:(\d+)$/)?.[1];
		const credits = id ? await tmdbGet<{ cast: { id: number; name: string; profile_path: string | null; character: string; adult?: boolean }[] }>(`/movie/${id}/credits`) : null;
		const cast = credits?.cast?.filter(person => !person.adult) ?? [];
		const pool = cast.length ? cast.map(person => ({
			id: person.id, name: person.name, photo: person.profile_path ? 'https://image.tmdb.org/t/p/w342' + person.profile_path : null,
			knownFor: film?.title ?? ''
		})) : await trendingPeopleTmdb();
		const actor = pool[Math.floor(Math.random() * pool.length)];
		return json({ pick: actor ? {
			title: actor.name, href: `/person/${actor.id}?name=${encodeURIComponent(actor.name)}`,
			posterUrl: actor.photo, kind: 'Actor', overview: actor.knownFor
		} : null });
	}
	const kind = asked === 'tv' || asked === 'anime' ? asked : 'movies';
	const skip = url.searchParams.get('library') === '1' ? new Set<string>() : new Set(Object.keys(existingSourceKeysWithIds()));
	const deep = url.searchParams.get('deep') === '1';
	// A "Movie" or "TV show" roll must not hand back a title of a hidden category (an anime film/series
	// while anime is hidden, or a hidden film/show): TMDB's categories only say so on the result, so skip
	// those results and roll again.
	let pick = await randomPick(kind, genre, skip, deep);
	for (let tries = 0; tries < 6 && pick && kindHidden(pick.categorySlug); tries++) {
		skip.add(pick.key);
		pick = await randomPick(kind, genre, skip, deep);
	}
	if (pick && kindHidden(pick.categorySlug)) pick = null;
	return json({ pick });
};

export const POST: RequestHandler = async ({ request }) => {
	const sent = (await request.json().catch(() => ({}))) as Partial<Prefs> & { kind?: string };
	const settings = readSettings();
	const hidden = new Set<string>(hiddenBrowseSections((settings.hiddenBrowse ?? '').split(',').filter(Boolean), settings.hideManga === '1', settings.hideAnime === '1'));
	const kinds = kindsOf(sent).filter((kind) => !hidden.has(kind));
	const kept: Prefs = { kinds: kinds.length ? kinds : ['movies'], deep: sent.deep === true, library: sent.library === true, quick: sent.quick === true };
	updateSettings({ randomPrefs: JSON.stringify(kept) });
	return json({ ok: true });
};
