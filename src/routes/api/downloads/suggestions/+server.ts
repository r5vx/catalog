import { json } from '@sveltejs/kit';
import { continueWatchingList, plannedTitles } from '$lib/server/db/queries';
import { visibleContinueWatching } from '$lib/server/continueWatching';
import { listDownloads } from '$lib/server/downloads';
import { contentVisibility } from '$lib/server/contentVisibility';
import type { RequestHandler } from './$types';

/**
 * What to download, for an empty Downloads page (owner, 2026-12-06): what's being watched (a show's
 * next episodes, a film part-way through), then what's marked Want to watch. Twelve at most, each
 * title once, none already downloaded.
 */
export const GET: RequestHandler = async () => {
	const visibility = contentVisibility();
	const have = new Set(listDownloads().map((d) => d.title.toLowerCase()));
	const seen = new Set<string>();
	const out: { title: string; type: 'movie' | 'tv'; year: string; poster: string | null; why: string }[] = [];
	const add = (item: (typeof out)[number]) => {
		const key = `${item.type}|${item.title.toLowerCase()}`;
		if (seen.has(key) || have.has(item.title.toLowerCase()) || out.length >= 12) return;
		seen.add(key);
		out.push(item);
	};
	// (The plain list: this only offers titles, and the poster repairs could hold it up a second
	// and a half when there is nothing to hide.)
	for (const item of await visibleContinueWatching(continueWatchingList(false, { includeLive: false }), visibility.hideAnime)) {
		if (item.type !== 'movie' && item.type !== 'tv') continue;
		if (item.href) continue;
		const title = item.title.replace(/ \(\d{4}\)$/, '');
		add({
			title,
			type: item.type,
			year: item.releaseYear || (item.title.match(/\((\d{4})\)$/)?.[1] ?? ''),
			poster: item.posterUrl ?? null,
			why: item.type === 'tv' ? `Watching · S${item.season}E${item.episode}` : 'Part-way through'
		});
	}
	for (const item of plannedTitles(24, visibility.hideAnime)) {
		add({ title: item.title, type: item.type, year: item.year ? String(item.year) : '', poster: item.poster, why: 'Want to watch' });
	}
	return json({ suggestions: out });
};
