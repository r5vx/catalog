/** What the desktop app's tests share (closing-test.mjs, server-stops-test.mjs). */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { lowTrust } from '../folder-trust.mjs';

export const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The Electron this project runs on. (In a folder marked as low trust it stops at once, with exit 0x80000003.) */
export function testElectron() {
	const trouble = lowTrust(repo);
	if (trouble) throw new Error(trouble);
	return join(repo, 'node_modules', 'electron', 'dist', 'electron.exe');
}

/** An empty folder with a library copy in it, without anything that acts on this computer (Tailscale) or online. */
export function testLibrary(from, folder) {
	if (/AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy, please, never the real one');
	rmSync(folder, { recursive: true, force: true });
	mkdirSync(folder, { recursive: true });
	const library = join(folder, 'library.db');
	copyFileSync(from, library);
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key LIKE 'tailscale%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'nyaa')");
	db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	db.close();
	return library;
}
