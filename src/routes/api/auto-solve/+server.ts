import { json } from '@sveltejs/kit';
import { readSettings, updateSettings } from '$lib/server/settings';
import { catalogDesktop } from '$lib/youtubeDevice';
import type { RequestHandler } from './$types';

/**
 * { on, here }: whether Showbox's Cloudflare check is solved automatically, and whether this is
 * Catalog's own window on the computer (where the check can be passed by hand when it's off).
 */
export const GET: RequestHandler = async ({ request }) => {
	return json({ on: readSettings().autoSolve !== '0', here: catalogDesktop(request.headers.get('user-agent') ?? '') });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (typeof body?.on !== 'boolean') return json({ error: 'on or off?' }, { status: 400 });
	updateSettings({ autoSolve: body.on ? '' : '0' });
	return json({ on: readSettings().autoSolve !== '0' });
};
