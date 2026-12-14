import { error } from '@sveltejs/kit';
import { sentTo } from '$lib/server/listsOnline';
import { myList } from '$lib/server/myLists';
import { onlineConnected, onlineSwitches } from '$lib/server/online';
import type { ListCardInfo, ListedTitle } from '$lib/lists';
import type { PageServerLoad } from './$types';

const BLANK: ListCardInfo = { id: '', name: '', about: '', ranked: false, shared: false, count: 0, watched: 0, posters: [] };

/** One of your own lists. `/lists/new` is one being made: it's kept once it has a name or a title. */
export const load: PageServerLoad = ({ params, depends }) => {
	depends('catalog:lists');
	const found = params.id === 'new' ? { list: BLANK, titles: [] as ListedTitle[] } : myList(params.id);
	if (!found) error(404, 'No list by that name.');
	return { ...found, online: onlineConnected(), sharing: onlineSwitches().share, sentTo: sentTo(params.id) };
};
