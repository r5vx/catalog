/**
 * Connected TVs whose own app is older than the one this computer serves.
 *
 * A Roku that was installed with "Remember it" is remembered by address; its developer app
 * version is read from the Roku's ECP app list. Fire TVs report `CatalogTV.appVersion()` when
 * their page opens (src/routes/api/tv-client), stored in fireTvKnown by address. The PC update
 * banner asks this module so it can remind the person to update the TV apps as well.
 */
import { readSettings } from './settings';
import { ROKU_APP_VERSION } from '$lib/rokuApp';
import { TV_APP_VERSION } from '$lib/tvInstall';
import { findRokus, rokuDevVersion } from './rokuInstall';

export type TvAppUpdate = {
	kind: 'Roku' | 'Fire TV';
	name: string;
	address: string;
	version: number;
	newest: number;
};

let cached: { at: number; updates: TvAppUpdate[] } | null = null;
const TTL = 60_000;

export async function tvAppUpdates(force = false): Promise<TvAppUpdate[]> {
	if (!force && cached && Date.now() - cached.at < TTL) return cached.updates;
	const settings = readSettings();
	const updates: TvAppUpdate[] = [];
	try {
		const recalled = JSON.parse(settings.rokuPasswords ?? '{}') as Record<string, { name?: string; address?: string }>;
		const rokus = new Map<string, string>();
		for (const one of Object.values(recalled).slice(0, 8)) if (one?.address) rokus.set(one.address, one.name || 'Roku');
		// A Roku on this network that was installed without remembering the password still has a
		// developer app version; finding it lets the PC tell the person to update it by hand.
		try {
			for (const found of await findRokus()) if (found.developerMode) rokus.set(found.address, found.name || 'Roku');
		} catch {}
		await Promise.all([...rokus].slice(0, 12).map(async ([address, name]) => {
			const version = await rokuDevVersion(address, 1500).catch(() => null);
			if (version !== null && version < ROKU_APP_VERSION) {
				updates.push({ kind: 'Roku', name, address, version, newest: ROKU_APP_VERSION });
			}
		}));
	} catch {}
	try {
		const known = JSON.parse(settings.fireTvKnown ?? '{}') as Record<string, { name?: string; version?: number; seen?: number }>;
		for (const [address, one] of Object.entries(known)) {
			if (typeof one?.version === 'number' && one.version < TV_APP_VERSION) {
				updates.push({ kind: 'Fire TV', name: one.name || 'Fire TV', address, version: one.version, newest: TV_APP_VERSION });
			}
		}
	} catch {}
	cached = { at: Date.now(), updates };
	return updates;
}
