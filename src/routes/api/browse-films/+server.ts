import { json } from '@sveltejs/kit';
import { updateSettings } from '$lib/server/settings';
import { browseGroupsFilms } from '$lib/server/metadata';
import type { RequestHandler } from './$types';

/** { on }: whether Browse keeps an anime's films in its Specials tab (on unless turned off) or lists them beside it. */
export const GET: RequestHandler = async () => json({ on: browseGroupsFilms() });

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (typeof body?.on !== 'boolean') return json({ error: 'on or off?' }, { status: 400 });
	updateSettings({ browseFilmsApart: body.on ? undefined : '1' });
	return json({ on: browseGroupsFilms() });
};
