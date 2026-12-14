import { error } from '@sveltejs/kit';
import { friendList } from '$lib/server/listsOnline';
import { libraryLookup, listTitleFrom } from '$lib/server/myLists';
import { withNicknames } from '$lib/server/friendNicknames';
import { currentProfile } from '$lib/server/profile';
import { onlineConnected } from '$lib/server/online';
import type { PageServerLoad } from './$types';

/** A friend's public list, with what your own library says about each title. */
export const load: PageServerLoad = async ({ params }) => {
	if (!onlineConnected()) error(404, "This Catalog isn't online");
	if (!/^[A-Z0-9]{16}$/.test(params.id) || !/^[a-z0-9]{8,24}$/.test(params.list)) error(404, 'No list by that name.');
	const answer = await friendList(currentProfile(), params.id, params.list);
	if (!answer.ok || !answer.data) error(answer.status === 403 || answer.status === 404 ? answer.status : 502, answer.error || "Couldn't open that list");
	const { list, items } = withNicknames(currentProfile(), answer.data);
	// (Checked as anything from outside is, like a title added here.)
	const titles = items.map(listTitleFrom).filter((t) => t !== null);
	return { list, titles: titles.map(libraryLookup()) };
};
