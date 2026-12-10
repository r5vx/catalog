import { json } from '@sveltejs/kit';
import { readSettings, updateSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

/** { on, allow }: whether Browse shows 18+ titles (off unless enabled in Settings → Personalization). */
export const GET: RequestHandler = async () => {
	const s = readSettings();
	return json({ on: s.allowAdultFilter === '1' && s.browseAdult === '1', allow: s.allowAdultFilter === '1' });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (typeof body?.allow === 'boolean') {
		updateSettings({
			allowAdultFilter: body.allow ? '1' : undefined,
			browseAdult: body.allow ? '1' : undefined
		});
		const s = readSettings();
		return json({ on: s.allowAdultFilter === '1' && s.browseAdult === '1', allow: s.allowAdultFilter === '1' });
	}
	if (typeof body?.on !== 'boolean') return json({ error: 'on or off?' }, { status: 400 });
	updateSettings({ browseAdult: body.on ? '1' : undefined });
	const s = readSettings();
	return json({ on: s.allowAdultFilter === '1' && s.browseAdult === '1', allow: s.allowAdultFilter === '1' });
};
