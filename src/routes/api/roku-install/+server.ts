import { json, error } from '@sveltejs/kit';
import {
	findRokus,
	forgetRokuPassword,
	installOnRoku,
	isHomeAddress,
	lastRokuUpdate,
	rememberedPassword,
	rememberRokuPassword,
	rokuInfo,
	withRemembered
} from '$lib/server/rokuInstall';
import { onThisComputer } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/**
 * Settings → TV's "Install on Roku" (src/lib/server/rokuInstall.ts), from the computer Catalog runs on only.
 * GET: the Rokus on the home network (each says whether its password is remembered, never the password),
 *   and the last automatic update; GET ?address=: that one Roku (typed in when the search misses it).
 * POST { address, password?, remember }: installs Catalog on it. With no password, the remembered one is
 *   used; with `remember`, a password that worked is kept for automatic updates.
 * DELETE ?serial=: forgets that Roku's password.
 */
function fromComputer(request: Request, getClientAddress: () => string) {
	let address = '';
	try {
		address = getClientAddress();
	} catch {}
	if (!onThisComputer(request.headers, address)) error(403, 'Only from the computer Catalog runs on');
}

const allowed = (address: string) => isHomeAddress(address) || (Boolean(process.env.CATALOG_ROKU_TEST_PORT) && address === '127.0.0.1');

export const GET: RequestHandler = async ({ request, getClientAddress, url }) => {
	fromComputer(request, getClientAddress);
	const address = url.searchParams.get('address')?.trim();
	if (address) {
		if (!allowed(address)) return error(400, "That isn't an address on this home network.");
		const roku = await rokuInfo(address);
		return json({ rokus: roku ? [withRemembered(roku)] : [], lastUpdate: lastRokuUpdate });
	}
	return json({ rokus: await findRokus(), lastUpdate: lastRokuUpdate });
};

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	fromComputer(request, getClientAddress);
	const body = (await request.json().catch(() => ({}))) as { address?: string; password?: string; remember?: boolean };
	const address = String(body.address ?? '').trim();
	if (!allowed(address)) return error(400, "That isn't an address on this home network.");
	const roku = await rokuInfo(address);
	const typed = String(body.password ?? '');
	const password = typed || (roku ? rememberedPassword(roku) : '');
	if (!password) return error(400, "The Roku's developer password is needed.");
	const answer = await installOnRoku(address, password);
	if (roku) {
		if (answer.ok && body.remember) rememberRokuPassword(roku, password);
		else if (answer.ok && typed && !body.remember) forgetRokuPassword(roku.serial);
		else if (!answer.ok && !typed && /didn't accept that password/.test(answer.message)) forgetRokuPassword(roku.serial);
	}
	return json({ ...answer, roku: roku ? withRemembered(roku) : null });
};

export const DELETE: RequestHandler = async ({ request, getClientAddress, url }) => {
	fromComputer(request, getClientAddress);
	const serial = url.searchParams.get('serial')?.trim();
	if (!serial) return error(400, 'Which Roku?');
	forgetRokuPassword(serial);
	return json({ ok: true });
};
