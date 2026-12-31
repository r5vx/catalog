import { myWatchOrders } from '$lib/server/db/queries';
import { libraryHeaderData } from '$lib/server/libraryHeader';
import { resolveOrder, warmFranchiseSuggestions, counts, isFinished } from '$lib/server/watchOrders';
import { titleProgress } from '$lib/orderProgress';
import { myLists } from '$lib/server/myLists';
import { onlineConnected } from '$lib/server/online';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ depends, locals }) => {
	depends('catalog:lists');
	const mine = myWatchOrders();
	warmFranchiseSuggestions();

	const lookingUp = Promise.all(
		mine.map(async ({ id, name }) => {
			const order = await resolveOrder(id);
			const released = (order?.items ?? []).filter(counts);
			const upNext = released.find((i) => i.status !== 'watched') ?? null;
			return {
				id,
				name: order?.name ?? name,
				// A show's seasons count as one title.
				watched: titleProgress(released).watched,
				released: titleProgress(released).total,
				upNext,
				finished: isFinished(order?.items ?? []),
				// The next one to watch sets the scene; the finished ones show what's done.
				backdropUrl: (upNext ?? released.at(-1))?.backdropUrl ?? null,
				posters: released.slice(0, 6).map((i) => i.posterUrl)
			};
		})
	);

	return {
		...libraryHeaderData(locals.notesAllowed),
		// Your own lists, above the franchises (friends' are asked for by the page).
		lists: await myLists(),
		online: onlineConnected(),
		mine,
		franchises: lookingUp
	};
};
