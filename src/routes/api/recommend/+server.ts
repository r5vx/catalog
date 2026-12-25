import { json } from '@sveltejs/kit';
import { cloud } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * Recommending a title to a friend (RecommendButton.svelte): GET lists your friends, POST sends it.
 *
 * Its own address since 2026-12-13. It was put on /api/recommendations in 4.15.0, which is where
 * "More like this" asks, so that row was gone from every title until then.
 */
export const GET: RequestHandler = async () => {
	const answer = await cloud<{ friends?: { id: string; name: string; avatar?: number }[] }>('/v1/friends', { profile: currentProfile() });
	return json(answer.ok ? { friends: answer.data?.friends ?? [] } : { friends: null, problem: answer.error });
};

export const POST: RequestHandler = async ({ request }) => {
	const profile = currentProfile();
	const body = (await request.json().catch(() => ({}))) as {
		to?: string;
		tkey?: string;
		title?: string;
		poster?: string | null;
		href?: string;
		note?: string;
	};
	if (!body.to || !body.title || !body.href) {
		return json({ error: 'Choose a friend first' }, { status: 400 });
	}
	const res = await cloud('/v1/recommendations', { method: 'POST', profile, body });
	if (!res.ok) return json({ error: res.error || "Couldn't send the recommendation." }, { status: res.status || 502 });
	return json({ ok: true });
};
