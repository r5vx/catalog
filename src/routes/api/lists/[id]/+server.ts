import { error, json } from '@sveltejs/kit';
import { changeList, deleteList, ListProblem, orderList } from '$lib/server/myLists';
import { listsSoon } from '$lib/server/listsOnline';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

/** Changes one of your lists: any of { name, about, ranked, shared }, and { order: [keys] } for its titles. */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = await request.json().catch(() => null);
	if (!body || typeof body !== 'object') return error(400, 'Nothing sent');
	try {
		const { order, ...fields } = body;
		const found = Array.isArray(order)
			? orderList(params.id, order.filter((key: unknown) => typeof key === 'string'))
			: changeList(params.id, fields);
		if (!found) return error(404, 'No such list');
	} catch (problem) {
		if (problem instanceof ListProblem) return json({ error: problem.message }, { status: 400 });
		throw problem;
	}
	listsSoon(currentProfile());
	return json({ ok: true });
};

export const DELETE: RequestHandler = ({ params }) => {
	if (!deleteList(params.id)) return error(404, 'No such list');
	listsSoon(currentProfile());
	return json({ ok: true });
};
