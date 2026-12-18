import { json } from '@sveltejs/kit';
import { tvAppUpdates } from '$lib/server/tvAppUpdates';
import type { RequestHandler } from './$types';

/** Connected TVs with an older Catalog app, for the PC update banner. */
export const GET: RequestHandler = async () => json({ updates: await tvAppUpdates() });
