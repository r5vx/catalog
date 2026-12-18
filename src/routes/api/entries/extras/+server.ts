import { json, error } from '@sveltejs/kit';
import { answerExtras } from '$lib/server/extrasSeen';
import { currentProfile, MAIN_PROFILE } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * The answer to "Seen all of it?" on a finished show's page, which isn't asked again after it.
 * { id, specials: [1, 2], films: [{ id, title, year }] }: what was seen (nothing, for "Just the episodes").
 */
export const POST: RequestHandler = async ({ request }) => {
	if (currentProfile() !== MAIN_PROFILE) return error(403, 'Not on this profile');
	const body = await request.json().catch(() => ({}));
	const specials = (Array.isArray(body.specials) ? body.specials : []).filter((n: unknown) => Number.isInteger(n) && (n as number) > 0).slice(0, 500);
	const films = (Array.isArray(body.films) ? body.films : [])
		.filter((f: { id?: unknown; title?: unknown }) => Number.isInteger(f?.id) && typeof f?.title === 'string' && f.title.trim())
		.slice(0, 200)
		.map((f: { id: number; title: string; year?: unknown }) => ({ id: f.id, title: f.title.slice(0, 300), year: Number.isInteger(f.year) ? (f.year as number) : null }));
	if (!(await answerExtras(Number(body.id), { specials, films }))) return error(404, 'No such entry');
	return json({ ok: true });
};
