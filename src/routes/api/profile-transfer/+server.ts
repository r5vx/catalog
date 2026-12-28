import { json } from '@sveltejs/kit';
import { randomBytes } from 'node:crypto';
import { currentProfile, MAIN_PROFILE, onThisComputer } from '$lib/server/profile';
import { profileExists } from '$lib/server/db/queries';
import { exportProfile, importProfileTransfer, previewProfileTransfer, ProfileTransferProblem, profileTransferName, readProfileTransfer, type ProfileTransfer } from '$lib/server/profileTransfer';
import type { RequestEvent } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * Move one profile to a Catalog of its own (Settings → Library):
 *   GET  ?profile=          → the file (the current profile; the owner on this computer may pick any profile)
 *   PUT  the file           → what's in it and how it will come in, plus a pass
 *   POST { pass }           → imports it, as the owner on an empty Catalog or as a new family profile
 * Importing is only on the computer Catalog runs on, as its owner.
 */
const MINUTES = 15;
let waiting: { pass: string; at: number; file: ProfileTransfer } | null = null;

const canImport = (event: RequestEvent) => onThisComputer(event) && currentProfile() === MAIN_PROFILE;
const refused = () => json({ error: 'Open Catalog on the computer it runs on to bring in a profile.' }, { status: 403 });

export const GET: RequestHandler = async (event) => {
	const me = currentProfile();
	const ownerHere = me === MAIN_PROFILE && onThisComputer(event);
	const asked = event.url.searchParams.get('profile');
	const id = asked === null || asked === '' ? me : Number(asked);
	if (!Number.isInteger(id) || !profileExists(id)) return json({ error: 'No such profile' }, { status: 404 });
	// (Anyone may save their own profile; the owner on this computer may save any profile in the house.)
	if (!(id === me || ownerHere)) return json({ error: "That profile can't be saved from here." }, { status: 403 });
	try {
		const file = exportProfile(id);
		return new Response(JSON.stringify(file, null, 2) + '\n', {
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Content-Disposition': `attachment; filename="${profileTransferName(file.profile.name)}"`,
				'Cache-Control': 'no-store'
			}
		});
	} catch (error) {
		if (error instanceof ProfileTransferProblem) return json({ error: error.message }, { status: 400 });
		throw error;
	}
};

export const PUT: RequestHandler = async (event) => {
	if (!canImport(event)) return refused();
	waiting = null;
	let raw: string;
	try {
		raw = await event.request.text();
	} catch {
		return json({ error: 'This file is too big to be a profile file.' }, { status: 413 });
	}
	try {
		const file = readProfileTransfer(raw);
		const summary = previewProfileTransfer(file);
		waiting = { pass: randomBytes(16).toString('hex'), at: Date.now(), file };
		return json({ pass: waiting.pass, summary });
	} catch (error) {
		if (error instanceof ProfileTransferProblem) return json({ error: error.message }, { status: 400 });
		throw error;
	}
};

export const POST: RequestHandler = async (event) => {
	if (!canImport(event)) return refused();
	const { pass } = (await event.request.json().catch(() => ({}))) as { pass?: string };
	const chosen = waiting;
	if (!chosen || !pass || pass !== chosen.pass || Date.now() - chosen.at > MINUTES * 60_000) {
		return json({ error: 'Pick the profile file again.' }, { status: 409 });
	}
	waiting = null;
	try {
		const result = importProfileTransfer(chosen.file);
		if (result.titles > 0) void import('$lib/server/backfill').then((module) => module.startBackfill()).catch(() => {});
		return json({ ok: true, ...result });
	} catch (error) {
		if (error instanceof ProfileTransferProblem) return json({ error: error.message }, { status: 400 });
		console.error('[profile-transfer] failed, nothing changed:', error);
		return json({ error: "Couldn't bring in that profile. Nothing was changed." }, { status: 500 });
	}
};
