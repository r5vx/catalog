import { listNotes, createNote, countDeletedNotes, eraseExpiredNotes, listNoteTags, setNoteTag, type NotesSort } from '$lib/server/db/notes';
import { readSettings } from '$lib/server/settings';
import { libraryHeaderData } from '$lib/server/libraryHeader';
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad, Actions } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	eraseExpiredNotes();
	const settings = readSettings();
	const sort = (settings.notesSort ?? 'updated') as NotesSort | 'manual';
	// The dragged order: notes not in it yet (new ones) first, newest first, then the order.
	let manualOrder: number[] | null = null;
	if (sort === 'manual') {
		try {
			const saved = JSON.parse(settings.notesOrder ?? '[]');
			if (Array.isArray(saved)) manualOrder = saved.filter((id): id is number => Number.isSafeInteger(id));
		} catch {}
	}
	const notes = listNotes(sort === 'manual' ? 'updated' : sort);
	if (manualOrder) {
		const rank = new Map(manualOrder.map((id, index) => [id, index]));
		notes.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1));
	}
	return {
		...libraryHeaderData(locals.notesAllowed),
		notes,
		sort,
		manualOrder,
		tags: listNoteTags(),
		deletedCount: countDeletedNotes()
	};
};

export const actions: Actions = {
	// Made while looking at one tag, a new page gets that tag.
	create: async ({ request }) => {
		const tag = Number((await request.formData()).get('tag'));
		const id = createNote();
		if (tag > 0) setNoteTag(id, tag, true);
		redirect(303, `/notes/${id}`);
	}
};
