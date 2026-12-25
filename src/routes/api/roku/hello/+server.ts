import { json } from '@sveltejs/kit';
import { hostname } from 'node:os';
import { readSettings } from '$lib/server/settings';
import { ROKU_APP_VERSION } from '$lib/rokuApp';
import { rokuLook } from '$lib/rokuLook';
import { updateRokuIfOld } from '$lib/server/rokuInstall';
import { rokuSay } from '$lib/server/rokuWords';
import type { RequestHandler } from './$types';

/**
 * How a Roku gets the newer app, said by the Roku when this computer's is newer (`rokuAppHow`, from
 * Roku app 1.1.3 on: before, its own words named a Settings section that doesn't exist).
 */
const ROKU_APP_HOW =
	'On the computer Catalog runs on, open Settings, then TV and phones. Under Catalog on a Roku, choose Find Rokus, pick this Roku, type its developer password, tick Remember it, then choose Install. After that this Roku updates by itself.';

/**
 * The Roku app's first question (roku/README.md): is this Catalog, what's the computer called,
 * does it need the PIN, and which version of the Roku app it has (`rokuApp`, src/lib/rokuApp.ts).
 * Open without the PIN, like /api/diagnostics.
 *
 * When this Roku's developer password is remembered and its app is older, the computer installs the
 * newer one a moment later (rokuInstall.ts updateRokuIfOld). Then `rokuApp` is left out, so an older
 * Roku app doesn't offer the update it's about to get, and `updating` lets newer ones (1.1.4 on) say so.
 */
export const GET: RequestHandler = async ({ getClientAddress }) => {
	let address = '';
	try {
		address = getClientAddress();
	} catch {}
	const updating = address ? await updateRokuIfOld(address).catch(() => false) : false;
	const settings = readSettings();
	const base = { app: 'catalog', name: hostname(), pin: Boolean(settings.pinHash), rokuAppHow: (await rokuSay())(ROKU_APP_HOW), look: rokuLook(settings) };
	return json(updating ? { ...base, updating: true } : { ...base, rokuApp: ROKU_APP_VERSION });
};
