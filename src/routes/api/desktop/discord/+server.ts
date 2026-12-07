import { error, json } from '@sveltejs/kit';
import { currentProfile } from '$lib/server/profile';
import { discordAvailable, saveDiscordPreference } from '$lib/server/discordPresence';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, getClientAddress, url, cookies }) => {
	if (cookies.get('catalog_tv_preview') || !discordAvailable(request, getClientAddress) || request.headers.get('origin') !== url.origin) error(403, 'Discord activity is only available in the desktop app.');
	const body = await request.json().catch(() => null);
	const profile = currentProfile();
	if (body?.profile !== profile) error(409, 'The active profile changed.');
	if (typeof body.enabled !== 'boolean' || typeof body.hideTitle !== 'boolean') error(400, 'Missing Discord activity settings.');
	saveDiscordPreference(profile, { enabled: body.enabled, hideTitle: body.hideTitle, hideGames: body.hideGames === true });
	return json({ ok: true });
};
