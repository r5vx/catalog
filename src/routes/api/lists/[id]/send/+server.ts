import { json } from '@sveltejs/kit';
import { withNicknames } from '$lib/server/friendNicknames';
import { listGuests, sendList, takeListBack } from '$lib/server/listsOnline';
import { cloud, onlineConnected } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

const FRIEND = /^[A-Z0-9]{16}$/;
const LIST = /^[a-z0-9]{8,24}$/;

/**
 * Sending one of your lists to friends (src/lib/SendList.svelte). GET: your friends, each with
 * `sentAt` when they have it already; `ready` is false while the online server can't send lists.
 */
export const GET: RequestHandler = async ({ params }) => {
	if (!onlineConnected()) return json({ online: false, ready: false, friends: [] });
	const profile = currentProfile();
	const [answer, guests] = await Promise.all([
		cloud<{ friends: { id: string; name: string; avatar?: number }[] }>('/v1/friends', { profile }),
		listGuests(profile, params.id)
	]);
	if (!answer.ok || !answer.data) return json({ error: answer.error }, { status: 502 });
	const at = new Map((guests ?? []).map((g) => [g.id, g.at]));
	const friends = withNicknames(profile, answer.data.friends ?? []).map((f) => ({ id: f.id, name: f.name, avatar: f.avatar ?? 0, sentAt: at.get(f.id) ?? null }));
	return json({ online: true, ready: guests !== null, friends });
};

/** { to: [friends' account ids], note? }. Answers whom it reached (the day's limit can cut it short). */
export const POST: RequestHandler = async ({ params, request }) => {
	const body = (await request.json().catch(() => null)) as { to?: unknown; note?: unknown } | null;
	const to = (Array.isArray(body?.to) ? body.to : []).filter((id): id is string => typeof id === 'string' && FRIEND.test(id)).slice(0, 20);
	if (!LIST.test(params.id) || !to.length) return json({ error: 'Choose a friend first' }, { status: 400 });
	const answer = await sendList(currentProfile(), params.id, to, typeof body?.note === 'string' ? body.note.trim().slice(0, 240) : '');
	if (!answer.ok || !answer.data) return json({ error: answer.error }, { status: answer.status || 502 });
	return json({ sent: answer.data.sent });
};

/** { friend }: takes it back from one of them. */
export const DELETE: RequestHandler = async ({ params, request }) => {
	const { friend } = (await request.json().catch(() => ({}))) as { friend?: string };
	if (!LIST.test(params.id) || !FRIEND.test(friend ?? '')) return json({ error: 'Which friend?' }, { status: 400 });
	const answer = await takeListBack(currentProfile(), params.id, friend!);
	return answer.ok ? json({ ok: true }) : json({ error: answer.error }, { status: answer.status || 502 });
};
