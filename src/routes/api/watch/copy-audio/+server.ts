import { json } from '@sveltejs/kit';
import { saveOrderCache } from '$lib/server/db/queries';
import { keptSounds, soundsKey } from '$lib/server/likelyCopy';
import type { RequestHandler } from './$types';

/**
 * The languages a copy's sound comes in, as its player found them the first time it played
 * (a Showbox copy of Re:Zero has Japanese and the English dub; another has Japanese only).
 * Shown in the player's Files menu on every screen, and what the next one is picked by. Kept per
 * copy (Showbox file number, or another source's share key) in the library.
 *
 * GET ?keys=fid:1,aniwave:… → { "<key>": ["Japanese", "English"] | [] }  ([] = one track, no language said)
 * POST { key, languages }
 */
const MAX_KEYS = 60;

export const GET: RequestHandler = async ({ url }) =>
	json(keptSounds((url.searchParams.get('keys') ?? '').split(',').filter(Boolean).slice(0, MAX_KEYS)));

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { key?: string; languages?: unknown } | null;
	const key = String(body?.key ?? '').slice(0, 300);
	const languages = Array.isArray(body?.languages) ? body.languages.map((l) => String(l).slice(0, 40)).slice(0, 12) : null;
	if (key && languages) saveOrderCache(soundsKey(key), languages, Date.now());
	return json({ ok: true });
};
