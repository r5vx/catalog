import { error, json } from '@sveltejs/kit';
import { noteFireTvVersion } from '$lib/server/fireTvInstall';
import type { RequestHandler } from './$types';

/** The Fire TV page reports its own app version so the PC update prompt can tell if it's old. */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const body = (await request.json().catch(() => null)) as { version?: unknown } | null;
	const version = Number(body?.version);
	if (!Number.isInteger(version) || version <= 0) return error(400, 'Bad app version');
	let address = '';
	try {
		address = getClientAddress();
	} catch {}
	try {
		noteFireTvVersion(address, version);
	} catch {}
	return json({ ok: true });
};
