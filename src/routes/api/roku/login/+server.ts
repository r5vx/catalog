import { error, json } from '@sveltejs/kit';
import { pinIsSet, sessionToken } from '$lib/server/settings';
import { pinWait, tryPin } from '$lib/server/pinTries';
import type { RequestHandler } from './$types';

/**
 * The PIN typed on the Roku: the sign-in it then sends as its catalog_auth cookie with every
 * request, the video's too (the Roku keeps it, as a browser keeps the cookie). { pin }.
 */
export const POST: RequestHandler = async (event) => {
	const body = await event.request.json().catch(() => null);
	if (!pinIsSet()) return json({ token: '' });
	if (pinWait(event)) return error(429, 'Too many wrong PINs.');
	if (!tryPin(String(body?.pin ?? ''), event)) return error(403, 'That PIN is not right.');
	return json({ token: sessionToken() });
};
