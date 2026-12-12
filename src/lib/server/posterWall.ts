import { trendingTmdb } from './metadata/tmdb';
import { trendingAniList } from './metadata/anilist';

/**
 * Posters for the slow wall behind the PIN lock and the first-start page: what's popular right
 * now, never the library's own (someone without the PIN shouldn't see what's in it). Films and
 * shows from TMDB when there's a key, anime from AniList always (it needs none, so the first
 * start has a wall too). Kept six hours; a failed ask gives an empty wall, never an error.
 */
let kept: { at: number; posters: string[] } | null = null;
let asking: Promise<string[]> | null = null;
const KEEP_MS = 6 * 3_600_000;

async function ask(): Promise<string[]> {
	const lists = await Promise.allSettled([trendingTmdb('movie'), trendingTmdb('tv'), trendingAniList(24)]);
	const each = lists.map((list) => (list.status === 'fulfilled' ? list.value : []).map((r) => r.posterUrl).filter((url): url is string => Boolean(url)));
	// Taken in turns so films, shows and anime are mixed across the wall.
	const mixed: string[] = [];
	for (let i = 0; mixed.length < 40 && each.some((list) => i < list.length); i++) for (const list of each) if (list[i] && !mixed.includes(list[i])) mixed.push(list[i]);
	return mixed.slice(0, 36);
}

export async function wallPosters(): Promise<string[]> {
	if (kept && Date.now() - kept.at < KEEP_MS && kept.posters.length) return kept.posters;
	asking ??= ask()
		.then((posters) => {
			kept = { at: Date.now(), posters };
			return posters;
		})
		.catch(() => [])
		.finally(() => (asking = null));
	return asking;
}
