import { json } from '@sveltejs/kit';
import { readSettings, updateSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

/** { on }: whether Browse shows 18+ anime (ecchi, erotic). Off unless turned on; search always finds them. */
export const GET: RequestHandler = async () => json({ on: readSettings().browseAdult === '1' });

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (typeof body?.on !== 'boolean') return json({ error: 'on or off?' }, { status: 400 });
	updateSettings({ browseAdult: body.on ? '1' : undefined });
	return json({ on: readSettings().browseAdult === '1' });
};
