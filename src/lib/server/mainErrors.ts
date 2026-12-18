/**
 * Errors the desktop app's main process didn't catch (electron/main.cjs writes them to
 * main-errors.log in the data folder). Shown in diagnostics, and new ones go out as a problem
 * report a few minutes after Catalog opens, so an error box a friend saw while updating arrives
 * with its text.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '$lib/server/db';
import { readSettings, updateSettings } from '$lib/server/settings';
import { reportProblem, onlineConnected, onlineSwitches } from '$lib/server/online';

const LOG = join(dataDir, 'main-errors.log');

/** The newest lines, newest first. */
export function mainErrors(count = 10): string[] {
	try {
		if (!existsSync(LOG)) return [];
		return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).slice(-count).reverse();
	} catch {
		return [];
	}
}

/** Windows ending every program as it shuts down. (Not written down since 4.16.2, but an older Catalog's lines are still there.) */
const WINDOWS_CLOSING = /\(code 1073807364\)/;

/** Sends lines newer than the last report as one problem report. */
export function reportMainErrors(): void {
	if (!onlineConnected() || !onlineSwitches().reports) return;
	const lines = mainErrors(20);
	if (!lines.length) return;
	const since = readSettings().mainErrorsReported ?? '';
	const fresh = lines.filter((line) => line.slice(0, 24) > since && !WINDOWS_CLOSING.test(line));
	if (!fresh.length) return;
	reportProblem('desktop error', 'Desktop app error', { errors: fresh });
	updateSettings({ mainErrorsReported: fresh[0].slice(0, 24) });
}
