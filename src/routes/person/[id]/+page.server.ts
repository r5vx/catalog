import { entriesWithPerson, getPerson, getPersonBySourceId, libraryTitles } from '$lib/server/db/people';
import { fetchKnownFor, fetchPerson } from '$lib/server/metadata/details';
import { anilistResting } from '$lib/server/metadata/anilistNodes';
import { safeBack } from '$lib/back';
import { searchKey } from '$lib/searchKey';
import { showKey, titleFinder } from '$lib/titleFinder';
import { error } from '@sveltejs/kit';
import { contentVisibility } from '$lib/server/contentVisibility';
import type { PageServerLoad } from './$types';

/**
 * Someone's page, whether or not they're in your library.
 *
 * `[id]` is either our own numeric id, or the provider's — `tmdb:2231`. The
 * second form is what lets the cast of a film you *don't* own be clickable:
 * those people have no row here, so there is no number to link to, and every
 * one of them used to be a dead end.
 */
export const load: PageServerLoad = async ({ params, url }) => {
	const numeric = /^\d+$/.test(params.id);

	const person = numeric ? getPerson(Number(params.id)) : getPersonBySourceId(params.id);

	// Someone we've never stored: ask the provider who they are, or go by the name and photo the
	// link brought (a cast list's) when it won't say.
	const given = {
		name: url.searchParams.get('name')?.trim() ?? '',
		photo: /^https:\/\/(image\.tmdb\.org|s4\.anilist\.co)\//.test(url.searchParams.get('photo') ?? '') ? url.searchParams.get('photo') : null
	};
	const sourceId = person?.sourceId ?? params.id;
	const [profile, rawKnownFor] = await Promise.all([
		fetchPerson(sourceId),
		fetchKnownFor(sourceId)
	]);

	const resolved = {
		id: person?.id ?? 0,
		sourceId,
		name: person?.name || profile?.name || given.name,
		photo: profile?.photo ?? person?.photo ?? given.photo,
		biography: profile?.biography ?? null,
		birthday: profile?.birthday ?? null,
		deathday: profile?.deathday ?? null,
		placeOfBirth: profile?.placeOfBirth ?? null,
		department: profile?.department ?? null
	};

	if (!resolved.name && params.id.startsWith('anilist:') && anilistResting()) error(503, 'AniList is busy. Try again in a few seconds.');
	if (!resolved.name) error(404, 'No one by that name here.');

	// Collapse multi-season AniList credits (e.g. Re:Zero Season 2 + Season 2 Part 2) into one card per series.
	type KnownCredit = {
		title: string;
		year?: string | number | null;
		poster?: string | null;
		source?: string;
		sourceId?: string;
		kind?: string;
		categorySlug?: string;
		rating?: number | null;
		votes?: number | null;
		character?: string | null;
		job?: string | null;
		jobs?: string[];
	};
	const hideAnime = contentVisibility().hideAnime;
	const collapsedMap = new Map<string, KnownCredit>();
	for (const credit of (rawKnownFor as KnownCredit[]).filter((one) => !(hideAnime && (one.source === 'anilist' || one.categorySlug === 'anime')))) {
		const isAnime = credit.source === 'anilist' || credit.categorySlug === 'anime';
		const key = isAnime ? `anime:${showKey(credit.title) || searchKey(credit.title)}` : `${credit.source}:${credit.sourceId}`;
		const prev = collapsedMap.get(key);
		if (!prev) {
			collapsedMap.set(key, { ...credit });
			continue;
		}
		// Prefer the cleaner/shorter base title (e.g. "Re:ZERO ..." over "... Season 2 Part 2"), and keep best rating/votes & earliest year.
		const preferThis = credit.title.length < prev.title.length;
		const chars = new Set(
			[prev.character, credit.character]
				.filter(Boolean)
				.flatMap((c) => String(c).split(',').map((s) => s.trim()))
				.filter(Boolean)
		);
		collapsedMap.set(key, {
			...(preferThis ? credit : prev),
			character: [...chars].join(', ') || null,
			votes: Math.max(prev.votes ?? 0, credit.votes ?? 0) || null,
			rating: prev.rating ?? credit.rating ?? null,
			year:
				prev.year && credit.year
					? String(Math.min(Number(prev.year), Number(credit.year)))
					: (prev.year ?? credit.year ?? '')
		});
	}

	// What the library has of theirs: the titles whose cast lists them, and the ones their own credits name (a small
	// part isn't in the cast kept here, and a director or composer never is).
	const yours: (ReturnType<typeof entriesWithPerson>[number] & { job?: string | null })[] = (resolved.id ? entriesWithPerson(resolved.id) : [])
		.filter((entry) => !(hideAnime && entry.categorySlug === 'anime'));
	const has = new Set(yours.map((entry) => entry.id));
	const inLibrary = titleFinder(libraryTitles(), true);
	const knownFor = [...collapsedMap.values()].filter((credit) => {
		const mine = inLibrary(credit);
		if (mine && hideAnime && mine.categorySlug === 'anime') return false;
		if (mine && !has.has(mine.id)) {
			has.add(mine.id);
			const { source: _site, sourceId: _number, ...entry } = mine;
			yours.push({ ...entry, character: credit.character ?? null, job: credit.job ?? null });
		}
		return !mine;
	});
	yours.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));

	return {
		person: resolved,
		entries: yours,
		knownFor,
		// Set when you arrived from a film, so "back" returns there.
		back: safeBack(url.searchParams.get('back'))
	};
};
