import { loadThisWeek } from '$lib/server/thisWeekPage';
import { homeBackdropFor } from '$lib/server/thisWeek';
import { hasTmdbKey } from '$lib/server/metadata/tmdb';
import { mixWeekly } from '$lib/mixWeekly';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const data = await loadThisWeek();
	const { cinemas, streaming, shows, anime } = data.lists;
	const heroBackdrops = hasTmdbKey()
		? Promise.all([cinemas, streaming, shows, anime]).then(async (lists) => {
			const items = mixWeekly(lists.map(({ items }) => items.filter((item) => item.backdrop)), 8);
			const choices = await Promise.all(items.map(async (item) => [item.key, (await homeBackdropFor(item))?.url] as const));
			return Object.fromEntries(choices.filter((choice): choice is readonly [string, string] => Boolean(choice[1])));
		}).catch(() => ({}))
		: Promise.resolve({});
	return { ...data, heroBackdrops };
};
