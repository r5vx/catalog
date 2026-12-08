import {
	getPerson,
	getPersonBySourceId,
	entriesWithPerson,
	allLibraryEntrySummaries,
	allTitleKeys
} from '$lib/server/db/people';
import { fetchKnownFor, fetchPerson } from '$lib/server/metadata/details';
import { anilistResting } from '$lib/server/metadata/anilistNodes';
import { safeBack } from '$lib/back';
import { error } from '@sveltejs/kit';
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

	const yours = resolved.id ? entriesWithPerson(resolved.id) : [];
	const owned = allTitleKeys();
	const normalise = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	const seriesBase = (t: string) =>
		normalise(
			t
				.replace(/\b(?:season\s*\d+|part\s*\d+|cour\s*\d+|\d+(?:st|nd|rd|th)\s+season|final\s+season|the\s+final\s+chapters?)\b.*$/i, '')
				.replace(/\s+(?:ii|iii|iv|v|vi)$/i, '')
				.replace(/[:\-–—\s]+$/, '')
		);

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
	const collapsedMap = new Map<string, KnownCredit>();
	for (const credit of rawKnownFor as KnownCredit[]) {
		const isAnime = credit.source === 'anilist' || credit.categorySlug === 'anime';
		const key = isAnime ? `anime:${seriesBase(credit.title) || normalise(credit.title)}` : `${credit.source}:${credit.sourceId}`;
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
	const collapsedKnownFor = [...collapsedMap.values()];

	// Also match library entries by base series title so AniList voice actors (like Sean Chiplock)
	// still show your TMDB library entries (like Re:Zero) under "In your library".
	const yourIds = new Set(yours.map((e) => e.id));
	const libEntries = allLibraryEntrySummaries();
	const libByBase = new Map<string, typeof libEntries[number]>();
	for (const entry of libEntries) {
		const full = normalise(entry.title);
		const base = seriesBase(entry.title);
		if (full && !libByBase.has(full)) libByBase.set(full, entry);
		if (base && !libByBase.has(base)) libByBase.set(base, entry);
	}
	const matchedOwnedBases = new Set<string>();
	for (const credit of collapsedKnownFor) {
		const full = normalise(credit.title);
		const base = seriesBase(credit.title);
		const hit = libByBase.get(full) ?? libByBase.get(base);
		if (hit) {
			matchedOwnedBases.add(base || full);
			if (!yourIds.has(hit.id)) {
				yourIds.add(hit.id);
				yours.push({ ...hit, character: credit.character ?? null });
			}
		}
	}

	const knownFor = collapsedKnownFor.filter((credit) => {
		const full = normalise(credit.title);
		const base = seriesBase(credit.title);
		return !owned.has(full) && !owned.has(base) && !matchedOwnedBases.has(base || full);
	});

	return {
		person: resolved,
		entries: yours,
		knownFor,
		// Set when you arrived from a film, so "back" returns there.
		back: safeBack(url.searchParams.get('back'))
	};
};
