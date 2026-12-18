import { json, error } from '@sveltejs/kit';
import { connectTailscale, installTailscale, phoneAddress, tailscaleWithCatalog, turnOnPhoneAddress } from '$lib/server/tailscale';
import { updateSettings } from '$lib/server/settings';
import { onThisComputer } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * The phone app's secure address (src/lib/server/tailscale.ts): GET how it stands, POST turns it on.
 * POST { action } for Tailscale itself: 'install' opens its installer, 'connect' connects it (or gives its
 * sign-in page), 'withCatalog' { on } has it connect whenever Catalog opens.
 */
export const GET: RequestHandler = async ({ request, getClientAddress, url }) => {
	let address = '';
	try {
		address = getClientAddress();
	} catch {}
	const local = onThisComputer(request.headers, address);
	if (local && url.searchParams.has('startup')) await tailscaleWithCatalog();
	return json(await phoneAddress(local), { headers: { 'Cache-Control': 'no-store' } });
};

/** Only from the computer Catalog runs on: it changes that computer's Tailscale. */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	let address = '';
	try {
		address = getClientAddress();
	} catch {}
	if (!onThisComputer(request.headers, address)) return error(403, 'Turn it on from the computer Catalog runs on');
	const { action, on } = (await request.json().catch(() => ({}))) as { action?: string; on?: boolean };
	if (action === 'install') return json(await installTailscale());
	if (action === 'connect') return json(await connectTailscale());
	if (action === 'withCatalog') {
		updateSettings({ tailscaleWithCatalog: on ? '1' : '' });
		return json({ ok: true });
	}
	if (action !== undefined && action !== 'serve') return error(400, 'Unknown Tailscale action');
	return json(await turnOnPhoneAddress());
};
