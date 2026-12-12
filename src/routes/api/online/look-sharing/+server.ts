import { json } from '@sveltejs/kit';
import { currentProfile } from '$lib/server/profile';
import { lookShared, setLookShared } from '$lib/server/online';
import type { RequestHandler } from './$types';

/** Whether friends can try this profile's look: GET { on }, POST { on }. */
export const GET: RequestHandler = () => json({ on: lookShared(currentProfile()) });

export const POST: RequestHandler = async ({ request }) => {
	const sent = (await request.json().catch(() => ({}))) as { on?: unknown };
	const profile = currentProfile();
	setLookShared(profile, sent.on !== false);
	return json({ on: lookShared(profile) });
};
