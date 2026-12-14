import { error, json } from '@sveltejs/kit';
import { addToList, listTitleFrom, ListProblem, takeFromList } from '$lib/server/myLists';
import { listsSoon } from '$lib/server/listsOnline';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/** Puts a title ({ key, title, year, type, poster }) at the end of one of your lists. */
export const POST: RequestHandler = async ({ params, request }) => {
	const title = listTitleFrom(await request.json().catch(() => null));
	if (!title) return json({ error: "That title can't go in a list" }, { status: 400 });
	try {
		if (!addToList(params.id, title)) return error(404, 'No such list');
	} catch (problem) {
		if (problem instanceof ListProblem) return json({ error: problem.message }, { status: 400 });
		throw problem;
	}
	listsSoon(currentProfile());
	return json({ ok: true });
};

/** Takes a title ({ key }) out of it. */
export const DELETE: RequestHandler = async ({ params, request }) => {
	const { key } = await request.json().catch(() => ({}));
	if (typeof key !== 'string') return error(400, 'Which title?');
	if (!takeFromList(params.id, key)) return error(404, 'No such list');
	listsSoon(currentProfile());
	return json({ ok: true });
};
