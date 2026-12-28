import { json } from '@sveltejs/kit';
import { cloud, onlineConnected } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { isFriendAnime } from '$lib/server/friendAnime';
import { contentVisibility } from '$lib/server/contentVisibility';
import { visibleFriendItems } from '$lib/server/friendVisibility';
import type { Titled } from '../+page.server';
import type { RequestHandler } from './$types';

/**
 * A friend's highest rated, just films, shows or anime (the chips beside "Highest rated" on their
 * profile; owner, 2026-11-16: "top 10 anime or top 10 movies"). ?kind=movie|tv|anime.
 *
 * The meeting point only knows film or show, so anime is told apart here: anything from AniList,
 * or a TMDB show that's Japanese and animated (asked once, kept a month). Your own profile doesn't
 * ask this: it has the library's own categories (+page.server.ts).
 */
type Kind = 'movie' | 'tv' | 'anime' | 'all';
const MOST = 12;

/** Marked by a newer Catalog, else looked up (friendAnime.ts). */
const isAnime = async (item: Titled & { anime?: boolean }) => item.anime ?? (await isFriendAnime(item.key));

export const GET: RequestHandler = async ({ params, url }) => {
	const kind = url.searchParams.get('kind') as Kind;
	if (!onlineConnected() || !/^[A-Z0-9]{16}$/.test(params.id) || !['movie', 'tv', 'anime', 'all'].includes(kind)) return json({ items: [] });
	const visibility = contentVisibility();
	if (kind === 'anime' && visibility.hideAnime) return json({ items: [] });
	// Show more on their profile asks for more (owner, 2026-12-10); the library answers 120 at most.
	const most = Math.min(120, Math.max(MOST, Number(url.searchParams.get('count')) || MOST));

	// Their library, best rated first, of films or of shows (anime is among the shows), or of everything.
	const type = kind === 'all' ? '' : `?type=${kind === 'movie' ? 'movie' : 'tv'}`;
	const answer = await cloud<{ items?: Titled[] }>(`/v1/people/${params.id}/library${type}`, { profile: currentProfile() });
	const rated = (answer.ok ? (answer.data?.items ?? []) : []).filter((item) => item.rating != null);
	if (kind === 'movie' || kind === 'all') {
		const visible = await visibleFriendItems(rated as (Titled & { anime?: boolean })[], visibility);
		return json({ items: visible.slice(0, most) });
	}

	const items: Titled[] = [];
	for (const item of rated) {
		const anime = await isAnime(item);
		if (visibility.hideAnime && anime) continue;
		if (anime === (kind === 'anime')) items.push(item);
		if (items.length >= most) break;
	}
	return json({ items });
};
