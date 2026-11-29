import { json } from '@sveltejs/kit';
import { twitchWall } from '$lib/server/twitchWall';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => json({ thumbs: await twitchWall() });
