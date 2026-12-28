import { error } from '@sveltejs/kit';
import { sentTo } from '$lib/server/listsOnline';
import { myList } from '$lib/server/myLists';
import { onlineConnected, onlineSwitches } from '$lib/server/online';
import { contentVisibility } from '$lib/server/contentVisibility';
import { visibleFriendItems } from '$lib/server/friendVisibility';
import type { ListCardInfo, ListedTitle } from '$lib/lists';
import type { PageServerLoad } from './$types';

const BLANK: ListCardInfo = { id: '', name: '', about: '', ranked: false, shared: false, count: 0, watched: 0, posters: [] };

/** One of your own lists. `/lists/new` is one being made: it's kept once it has a name or a title. */
export const load: PageServerLoad = async ({ params, depends }) => {
	depends('catalog:lists');
	const found = params.id === 'new' ? { list: BLANK, titles: [] as ListedTitle[], hiddenTitles: 0 } : await myList(params.id);
	if (!found) error(404, 'No list by that name.');
	// The list page uses the same full check as friends' lists (TMDB shows too), keeping its card numbers in step.
	const titles = await visibleFriendItems(found.titles, contentVisibility());
	const list = titles.length === found.titles.length ? found.list : {
		...found.list,
		count: titles.length,
		watched: titles.filter((title) => title.watched).length,
		posters: titles.map((title) => title.poster).filter(Boolean).slice(0, 5)
	};
	// (A list whose titles are all hidden is still a list, not a new empty one to start over.)
	const hasTitles = titles.length > 0 || found.hiddenTitles > 0 || found.titles.length > 0;
	return { list, titles, hasTitles, online: onlineConnected(), sharing: onlineSwitches().share, sentTo: sentTo(params.id) };
};
