import { json } from '@sveltejs/kit';
import { randomBytes } from 'node:crypto';
import { BackupProblem, contentsNow, contentsOf, readBackup, restoreBackup, type Backup } from '$lib/server/restoreBackup';
import { currentProfile, MAIN_PROFILE, onThisComputer } from '$lib/server/profile';
import type { RequestEvent } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * Restore a backup (Settings → Library), in two asks so nothing changes before you've seen what's in it:
 *   PUT   the file itself   → what's in it, what's here now, and a pass
 *   POST  { pass }          → restores that file
 * Only from the computer Catalog runs on, as its owner.
 */
const MINUTES = 15;
let waiting: { pass: string; at: number; backup: Backup } | null = null;

const allowed = (event: RequestEvent) => onThisComputer(event.request.headers, event.getClientAddress()) && currentProfile() === MAIN_PROFILE;
const refused = () => json({ error: 'Open Catalog on the computer it runs on to restore a backup.' }, { status: 403 });

export const PUT: RequestHandler = async (event) => {
	if (!allowed(event)) return refused();
	waiting = null;
	let text: string;
	try {
		text = await event.request.text();
	} catch {
		return json({ error: 'This file is too big to be a Catalog backup.' }, { status: 413 });
	}
	try {
		const backup = readBackup(text);
		waiting = { pass: randomBytes(16).toString('hex'), at: Date.now(), backup };
		return json({ pass: waiting.pass, madeAt: backup.exportedAt, inside: contentsOf(backup.tables), now: contentsNow() });
	} catch (error) {
		if (error instanceof BackupProblem) return json({ error: error.message }, { status: 400 });
		throw error;
	}
};

export const POST: RequestHandler = async (event) => {
	if (!allowed(event)) return refused();
	const { pass } = (await event.request.json().catch(() => ({}))) as { pass?: string };
	const chosen = waiting;
	if (!chosen || !pass || pass !== chosen.pass || Date.now() - chosen.at > MINUTES * 60_000) {
		return json({ error: 'Pick the file again.' }, { status: 409 });
	}
	waiting = null;
	try {
		return json({ ok: true, kept: restoreBackup(chosen.backup) });
	} catch (error) {
		console.error('[restore] failed, nothing changed:', error);
		return json({ error: "Couldn't restore it. Nothing was changed." }, { status: 500 });
	}
};
