import { json, error } from '@sveltejs/kit';
import { renameNoteTag, deleteNoteTag } from '$lib/server/db/notes';
import { updateSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

/** Rename a notes tag. Body: { id, name }. */
export const PATCH: RequestHandler = async ({ request }) => {
	const { id, name } = (await request.json()) as { id?: number; name?: string };
	const clean = name?.trim().slice(0, 40);
	if (!id || !clean) error(400, 'Need a tag and a name.');
	if (!renameNoteTag(id, clean)) error(409, 'There is already a tag with that name.');
	return json({ ok: true });
};

/** Delete a notes tag. The pages keep everything else. Body: { id }. */
export const DELETE: RequestHandler = async ({ request }) => {
	const { id } = (await request.json()) as { id?: number };
	if (!id) error(400, 'Which tag?');
	deleteNoteTag(id);
	return json({ ok: true });
};

/**
 * Remembers how the notes list is sorted. Body: { sort: 'updated' | 'created' | 'title' }, or
 * { sort: 'manual', order: [ids] } after notes are dragged (kept, not only while the page is open).
 */
export const POST: RequestHandler = async ({ request }) => {
	const { sort, order } = (await request.json()) as { sort?: string; order?: unknown };
	if (sort === 'manual') {
		const ids = Array.isArray(order) ? order.filter((id): id is number => Number.isSafeInteger(id) && id > 0).slice(0, 5000) : [];
		if (!ids.length) error(400, 'No order.');
		updateSettings({ notesSort: 'manual', notesOrder: JSON.stringify(ids) });
		return json({ ok: true });
	}
	if (sort !== 'updated' && sort !== 'created' && sort !== 'title') error(400, 'Unknown sort.');
	updateSettings({ notesSort: sort });
	return json({ ok: true });
};
