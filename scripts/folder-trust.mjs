/**
 * Whether Windows has the project folder marked as low trust, and how to put that right.
 *
 * Another program's sandbox once marked every file here (2026-12-21). Programs started from a folder
 * like that get next to no rights, and nothing says why: the packed app asked for permission and never opened, and
 * the release hung at the installer. So pack.mjs and release.mjs look before they start.
 */
import { spawnSync } from 'node:child_process';

/** What to tell whoever's packing, or null when all is well. */
export function lowTrust(folder) {
	if (process.platform !== 'win32') return null;
	const { stdout } = spawnSync('icacls', [folder], { encoding: 'utf8', windowsHide: true });
	if (!/Low Mandatory Level/.test(stdout ?? '')) return null;
	return `Windows has this folder marked as low trust, so nothing built here would run. This puts it back (about a minute):

  icacls "${folder}" /setintegritylevel "(OI)(CI)M"

Another program did that (an AI tool's sandbox, last time): it does it again when it's used in this folder.`;
}
