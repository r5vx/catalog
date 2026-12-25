import { json } from '@sveltejs/kit';
import { undoRemoval } from '$lib/server/undoRemoval';
import type { RequestHandler } from './$types';

/** Puts back a title just taken out of the library: { key } as its removal gave it. */
export const POST: RequestHandler = async ({ request }) => {
	const { key } = (await request.json()) as { key?: string };
	const ok = Boolean(key) && undoRemoval(key!);
	return json({ ok }, { status: ok ? 200 : 404 });
};
