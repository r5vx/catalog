import { requireOwner } from '$lib/server/ownerSession';
import { json } from '@sveltejs/kit';
import { cloud } from '$lib/server/online';
import type { RequestHandler } from './$types';

/** Everyone on Catalog Online (Settings → Owner → Users), read with the owner's key. */
export const GET: RequestHandler = async ({ cookies }) => {
	requireOwner(cookies);
	const answer = await cloud<{ users?: unknown[]; now?: number }>('/v1/owner/users', { admin: true });
	// (A 404 means the server is older than this Catalog: it's updated with the next release.)
	if (!answer.ok) return json({ error: answer.status === 404 ? 'old-server' : answer.error }, { status: answer.status || 502 });
	return json(answer.data);
};

/** { id, joined }: corrects when someone joined (milliseconds). */
export const PUT: RequestHandler = async ({ request, cookies }) => {
	requireOwner(cookies);
	const sent = (await request.json().catch(() => ({}))) as { id?: unknown; joined?: unknown };
	const id = typeof sent.id === 'string' && /^[A-Z0-9]{16}$/.test(sent.id) ? sent.id : '';
	const joined = Number(sent.joined);
	if (!id || !Number.isFinite(joined)) return json({ error: 'Pick a date' }, { status: 400 });
	const answer = await cloud<{ joined: number }>(`/v1/owner/users/${id}`, { method: 'PUT', admin: true, body: { joined } });
	if (!answer.ok) return json({ error: answer.error }, { status: answer.status || 502 });
	return json(answer.data);
};
