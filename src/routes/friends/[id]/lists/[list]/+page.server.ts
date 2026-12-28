import { error } from '@sveltejs/kit';
import { friendList } from '$lib/server/listsOnline';
import { libraryLookup, listTitleFrom } from '$lib/server/myLists';
import { withNicknames } from '$lib/server/friendNicknames';
import { currentProfile } from '$lib/server/profile';
import { onlineConnected } from '$lib/server/online';
import { contentVisibility } from '$lib/server/contentVisibility';
import { visibleFriendItems } from '$lib/server/friendVisibility';
import type { PageServerLoad } from './$types';

/** A friend's public list, with what your own library says about each title. */
export const load: PageServerLoad = async ({ params }) => {
	if (!onlineConnected()) error(404, "This Catalog isn't online");
	if (!/^[A-Z0-9]{16}$/.test(params.id) || !/^[a-z0-9]{8,24}$/.test(params.list)) error(404, 'No list by that name.');
	const answer = await friendList(currentProfile(), params.id, params.list);
	if (!answer.ok || !answer.data) error(answer.status === 403 || answer.status === 404 ? answer.status : 502, answer.error || "Couldn't open that list");
	const { list, items } = withNicknames(currentProfile(), answer.data);
	// (Checked as anything from outside is, like a title added here.)
	const all = items.map(listTitleFrom).filter((t) => t !== null);
	const titles = await visibleFriendItems(all, contentVisibility());
	const shown = titles.map(libraryLookup());
	return {
		// Its header posters and count shouldn't show hidden manga/anime either.
		list: { ...list, count: shown.length, posters: shown.map((one) => one.poster).filter(Boolean).slice(0, 5) },
		titles: shown,
		hiddenTitles: all.length - shown.length
	};
};
