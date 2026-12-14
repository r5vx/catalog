import { json } from '@sveltejs/kit';
import { ALL_SOURCES } from '$lib/sourceList';
import { siteState } from '$lib/server/reachable';
import type { RequestHandler } from './$types';

/**
 * Each site's state (reachable.ts, kept two minutes): { name: 'up' | 'down' | 'away' }. The ones that
 * haven't answered after a second and a half are left out, and the page asks again for them: one slow
 * site used to keep every card on "Checking" for six seconds.
 */
export const GET: RequestHandler = async () => {
	const late = new Promise<null>((done) => setTimeout(() => done(null), 1500));
	const answers = await Promise.all(ALL_SOURCES.map(async (s) => [s.name, await Promise.race([siteState(s.name), late])] as const));
	return json(Object.fromEntries(answers.filter(([, state]) => state)), { headers: { 'cache-control': 'no-store' } });
};
