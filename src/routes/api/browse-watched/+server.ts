import { json } from '@sveltejs/kit';
import { updateSettings } from '$lib/server/settings';
import { browseHideMode } from '$lib/server/browseSeen';
import type { RequestHandler } from './$types';

/** { on, mode }: whether Browse's library filter is on, and which mode: off, watched, or everything in the library. */
export const GET: RequestHandler = async () => {
	const mode = browseHideMode();
	return json({ on: mode !== 'off', mode });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	let mode: 'off' | 'watched' | 'library' | null = null;
	if (body?.mode === 'off' || body?.mode === 'watched' || body?.mode === 'library') mode = body.mode;
	else if (typeof body?.on === 'boolean') mode = body.on ? 'watched' : 'off';
	if (!mode) return json({ error: 'Bad request' }, { status: 400 });
	updateSettings({ browseHideWatched: mode === 'library' ? 'all' : mode === 'watched' ? '1' : undefined });
	const now = browseHideMode();
	return json({ on: now !== 'off', mode: now });
};
