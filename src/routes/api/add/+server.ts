import { json, error } from '@sveltejs/kit';
import { addFromSource } from '$lib/server/entries';
import { STATUSES } from '$lib/constants';
import { pickedAgain } from '$lib/server/db/queries';
import { searchAll } from '$lib/server/metadata';
import { watchTypeOf } from '$lib/watchType';
import type { RequestHandler } from './$types';

/**
 * A title known only by its name, year and kind (what a friend is watching: their Catalog says
 * no more): TMDB's best match. Null when nothing fits.
 */
async function findByName(title: string, year: string, type: string): Promise<{ source: string; sourceId: string } | null> {
	const found = await searchAll(title, { year: Number(year) || null, limit: 8 });
	const fits = found.filter((one) => watchTypeOf(one) === (type === 'movie' ? 'movie' : 'tv'));
	const sameName = (one: { title: string }) => one.title.toLowerCase() === title.toLowerCase();
	const best = fits.find((one) => sameName(one) && (!year || String(one.year) === year)) ?? fits.find(sameName) ?? fits[0];
	return best ? { source: best.source, sourceId: best.sourceId } : null;
}

/** A title's card puts it in the library (or on their own list, for someone else in the house) from the page it's on. */
export const POST: RequestHandler = async ({ request }) => {
	const sent = await request.json();
	let { source, sourceId } = sent;
	const { status } = sent;

	// Only a name (a friend's "Watching now", a room's film): found by it first.
	if ((!source || !sourceId) && typeof sent.title === 'string' && sent.title.trim()) {
		const found = await findByName(sent.title.trim(), String(sent.year ?? ''), String(sent.type ?? ''));
		if (!found) error(404, "Couldn't find that title");
		({ source, sourceId } = found);
	}

	if (!source || !sourceId) error(400, 'Nothing to add.');

	// Never trust a status off the wire into the database.
	const wanted = STATUSES.some((one) => one.value === status) ? status : 'planned';

	const added = await addFromSource(String(source), String(sourceId), wanted);
	if (!added) error(502, "Couldn't reach the database for that title.");
	if (added.already) pickedAgain(added.id, wanted);
	return json(added);
};
