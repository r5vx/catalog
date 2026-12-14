import { getNote, setNoteLocked, listVersions, KEEP_DELETED_DAYS } from '$lib/server/db/notes';
import { pinIsSet } from '$lib/server/settings';
import { pinWait, tryPin } from '$lib/server/pinTries';
import { closeNotes, mayOpenNote, openAllNotes, openThisNote } from '$lib/server/noteLock';
import { error, fail, redirect } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';

export const load: PageServerLoad = async (event) => {
	const { params, cookies } = event;
	const note = getNote(Number(params.id));
	if (!note) error(404, 'That page does not exist.');

	// A locked page hands over its title and nothing else. The body never
	// leaves the server until the PIN has been entered.
	if (!mayOpenNote(note, cookies)) {
		return {
			note: { id: note.id, title: note.title, body: '', locked: true, createdAt: note.createdAt, updatedAt: note.updatedAt, deletedAt: note.deletedAt },
			locked: true,
			pinSet: pinIsSet(),
			pinWait: pinWait(event),
			versionCount: 0,
			erasedOn: null
		};
	}

	return {
		note,
		locked: false,
		pinSet: pinIsSet(),
		pinWait: 0,
		versionCount: listVersions(note.id).length,
		// When a page in Recently deleted goes for good.
		erasedOn: note.deletedAt ? new Date(Date.parse(note.deletedAt) + KEEP_DELETED_DAYS * 86_400_000).toISOString() : null
	};
};

export const actions: Actions = {
	unlock: async (event) => {
		const pin = String((await event.request.formData()).get('pin') ?? '').trim();

		if (!tryPin(pin, event)) return fail(400, { pinError: 'That PIN is not right.' });

		openAllNotes(event.cookies);
		return { unlocked: true };
	},

	lock: async ({ params, cookies }) => {
		if (!pinIsSet()) {
			return fail(400, { lockError: 'Set a PIN in Settings first — it is what unlocks a page.' });
		}

		const note = getNote(Number(params.id));
		if (!note) error(404, 'That page does not exist.');
		// (Locked already, and not opened here: asking to lock it again doesn't open it.)
		if (!mayOpenNote(note, cookies)) return fail(403, { lockError: 'Enter the PIN first.' });

		setNoteLocked(note.id, true);

		// Whoever just locked it can still read it, so they aren't shut out of
		// the page they are looking at. Only this page: the others need the PIN.
		openThisNote(cookies, note.id);

		return { locked: true };
	},

	unlockPermanently: async ({ params, cookies }) => {
		const note = getNote(Number(params.id));
		if (!note) error(404, 'That page does not exist.');

		// Only someone who has already proved the PIN can take the lock off.
		if (!mayOpenNote(note, cookies)) {
			return fail(403, { lockError: 'Enter the PIN first.' });
		}

		setNoteLocked(note.id, false);
		return { unlockedPermanently: true };
	},

	forget: async ({ cookies }) => {
		closeNotes(cookies);
		redirect(303, '/notes');
	}
};
