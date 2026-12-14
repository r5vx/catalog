import { json } from '@sveltejs/kit';
import { movyServers } from '$lib/server/sources/movy';
import type { RequestHandler } from './$types';

/**
 * ?key=<a Movy copy's share key>&u=<the playlist playing> → Movy's copies of it, one a server, and whether
 * another is clearly better than the one playing (sources/movy.ts). Waits while they're being looked at
 * (up to about 25 s); null when there's nothing to say.
 */
export const GET: RequestHandler = async ({ url }) =>
	json(await movyServers(url.searchParams.get('key') ?? '', url.searchParams.get('u') ?? '').catch(() => null));
