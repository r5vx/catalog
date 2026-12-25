import { json } from '@sveltejs/kit';
import { liveScores } from '$lib/server/liveGames';
import type { RequestHandler } from './$types';

/** Just the scores, by game (Live TV asks every minute while it's open; the guide is bigger). */
export const GET: RequestHandler = async () => json({ scores: await liveScores() });
