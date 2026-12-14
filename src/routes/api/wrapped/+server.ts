import { error, json } from '@sveltejs/kit';
import { hideWrapped } from '$lib/server/wrapped';
import type { RequestHandler } from './$types';

/** A year's Wrapped taken off this profile's Home, or put back: { year: 2026, hide: true }. */
export const POST: RequestHandler = async ({ request }) => {
	const { year, hide } = await request.json();
	if (!Number.isInteger(year) || year < 2000 || year > 2200 || typeof hide !== 'boolean') return error(400, 'Bad year');
	hideWrapped(year, hide);
	return json({ ok: true });
};
