import { error, json } from '@sveltejs/kit';
import { createList, listTitleFrom, listsForTitle, ListProblem } from '$lib/server/myLists';
import { friendList, listsSoon } from '$lib/server/listsOnline';
import { onlineConnected } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { LIST_KEY } from '$lib/lists';
import type { RequestHandler } from './$types';

/** Your lists, and whether each has the title `?key=` ("Add to a list", src/lib/ListPicker.svelte). */
export const GET: RequestHandler = ({ url }) => {
	const key = url.searchParams.get('key') ?? '';
	return json({ lists: listsForTitle(LIST_KEY.test(key) ? key : ''), online: onlineConnected() });
};

/**
 * A new list: { name, about?, ranked?, shared?, title? } with `title` in it already, or
 * { copy: { account, list } }, a friend's public list copied into your own (private until you share it).
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (!body || typeof body !== 'object') return error(400, 'Nothing sent');
	try {
		if (body.copy) {
			const { account, list } = body.copy;
			if (!/^[A-Z0-9]{16}$/.test(account ?? '') || !/^[a-z0-9]{8,24}$/.test(list ?? '')) return error(400, 'Which list?');
			const theirs = await friendList(currentProfile(), account, list);
			if (!theirs.ok || !theirs.data) return json({ error: theirs.error }, { status: 502 });
			const titles = theirs.data.items.map(listTitleFrom).filter((t) => t !== null);
			const { name, about, ranked } = theirs.data.list;
			const id = createList({ name, about, ranked }, titles);
			listsSoon(currentProfile());
			return json({ id });
		}
		const title = body.title ? listTitleFrom(body.title) : null;
		if (body.title && !title) return json({ error: "That title can't go in a list" }, { status: 400 });
		const id = createList(body, title ? [title] : []);
		listsSoon(currentProfile());
		return json({ id });
	} catch (problem) {
		if (problem instanceof ListProblem) return json({ error: problem.message }, { status: 400 });
		throw problem;
	}
};
