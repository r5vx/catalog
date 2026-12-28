import { json } from '@sveltejs/kit';
import { readSettings, updateSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

const isOn = () => readSettings().browseHideWatched === '1';

/** { on }: whether Browse's filter hides titles already watched / manga already read. Off unless turned on. */
export const GET: RequestHandler = async () => json({ on: isOn() });

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (typeof body?.on !== 'boolean') return json({ error: 'on or off?' }, { status: 400 });
	updateSettings({ browseHideWatched: body.on ? '1' : undefined });
	return json({ on: isOn() });
};
