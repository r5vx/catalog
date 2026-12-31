import { json, error } from '@sveltejs/kit';
import { getOrderCache, saveOrderCache } from '$lib/server/db/queries';
import { sharedGet, sharedPut } from '$lib/server/online';
import type { RequestHandler } from './$types';

/**
 * Intros and credits the player found itself by comparing episodes' sound (src/lib/skipFinder.ts),
 * kept per copy so each is only worked out once. A copy is a Showbox file's number, or another
 * source's share key (skipKeyOf). An empty list means it was looked for and nothing was found;
 * `null` that it hasn't been looked for.
 */

type Found = { type: 'intro' | 'credits'; start: number; end: number };

/**
 * A Showbox file number, or a share key of any other source (7Movies, Movy, Aniwave, HiAnime,
 * KickAssAnime, Fanyme, ...). Every copy's own found parts are kept under skipKeyOf(file), which
 * for another source is its share key; accepting only a list of sources silently dropped KAA's
 * and the other anime sites' answers.
 */
// (Internet Archive share keys carry percent-encoded file names and brackets, and can be long.)
const isKey = (key: string) => /^\d+$/.test(key) || /^[a-z][a-z0-9-]*:[\w:.\-%()!~*']{3,699}$/i.test(key);
const keyFor = (key: string) => `skip-found|${key}`;
const cleanFound = (list: unknown): Found[] =>
	Array.isArray(list)
		? list
			.filter((s) => (s?.type === 'intro' || s?.type === 'credits') && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
			.slice(0, 6)
			.map((s) => ({ type: s.type, start: s.start, end: s.end }))
		: [];

/** ?key=, or ?fid= for a Showbox file. */
export const GET: RequestHandler = async ({ url }) => {
	const key = url.searchParams.get('key') ?? url.searchParams.get('fid') ?? '';
	if (!isKey(key) || key === '0') return error(400, 'Missing key');
	const here = (getOrderCache(keyFor(key))?.value as Found[] | undefined) ?? null;
	if (here !== null) return json({ segments: here });
	// Not looked for here yet: another house may have worked it out (Catalog online). Only
	// answers from the version that keeps the longest match across neighbours (`v: 2`): older
	// plain lists can hold the shortened credits the finder kept before (skipMerge.ts betterFound).
	const theirs = await sharedGet<Found[] | { v?: number; segments?: Found[] }>('skips', key).catch(() => null);
	const clean = theirs && !Array.isArray(theirs) && theirs.v === 2 ? cleanFound(theirs.segments) : [];
	if (clean.length) {
		saveOrderCache(keyFor(key), clean, Date.now());
		return json({ segments: clean });
	}
	return json({ segments: null });
};

/** Body: { found: [{ key (or fid), segments }] }. */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json()) as { found?: { key?: string; fid?: number; segments: Found[] }[] };
	for (const { key: given, fid, segments } of body.found ?? []) {
		const key = String(given ?? fid ?? '');
		if (!isKey(key) || key === '0' || !Array.isArray(segments)) continue;
		const clean = segments
			.filter((s) => (s.type === 'intro' || s.type === 'credits') && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
			.map((s) => ({ type: s.type, start: Math.round(s.start * 10) / 10, end: Math.round(s.end * 10) / 10 }));
		saveOrderCache(keyFor(key), clean, Date.now());
		// Found something: the other houses needn't work it out again.
		if (clean.length) sharedPut('skips', key, { v: 2, segments: clean });
	}
	return json({ ok: true });
};
