import { isAnimeKey } from './animeFilm';
import { titleLanguage } from './likelyCopy';
import type { ContentVisibility } from './contentVisibility';

type Keyed = { key?: string; type?: string; anime?: unknown };

/** Whether one friend-feed/profile item must stay hidden under the local Hide manga / Hide anime switches. */
export async function hiddenFriendItem(item: Keyed, visibility: ContentVisibility): Promise<boolean> {
	const key = typeof item.key === 'string' ? item.key : '';
	const type = typeof item.type === 'string' ? item.type : '';
	if (type === 'manga' || key.startsWith('manga:')) return visibility.hideManga;
	if (!visibility.hideAnime) return false;
	if (type === 'anime' || item.anime === true || key.startsWith('anilist:')) return true;
	// (A newer Catalog marks each title: trust its "not anime" too, rather than asking TMDB again.)
	if (item.anime === false) return false;
	return isAnimeKey(key).catch(() => false);
}

/** Runs `work` over items with at most `limit` in flight at once, keeping their order. */
export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(items.length);
	let at = 0;
	const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
		while (at < items.length) {
			const i = at++;
			out[i] = await work(items[i], i);
		}
	});
	await Promise.all(runners);
	return out;
}

/** Drops manga and/or anime from a friend's watched list, library page, top list or list titles. */
export async function visibleFriendItems<T extends Keyed>(items: T[], visibility: ContentVisibility): Promise<T[]> {
	if (!visibility.hideManga && !visibility.hideAnime) return items;
	// Bounded: a friend's whole library (up to 1200 titles) must not ask TMDB all at once.
	const hidden = await mapLimit(items, 8, (item) => hiddenFriendItem(item, visibility));
	return items.filter((_, i) => !hidden[i]);
}

/** A friend's "watching now", null when it's a hidden kind (watching carries no key, so anime is asked of TMDB by name). */
export async function visibleWatching<T extends { title?: string; type?: string; year?: string | number | null }>(
	watching: T | null | undefined, visibility: ContentVisibility
): Promise<T | null> {
	if (!watching) return null;
	if (watching.type === 'manga') return visibility.hideManga ? null : watching;
	if (!visibility.hideAnime || (watching.type !== 'tv' && watching.type !== 'movie')) return watching;
	const known = await Promise.race([
		titleLanguage(watching.title ?? '', watching.type, String(watching.year ?? '')).catch(() => null),
		new Promise<null>((late) => setTimeout(() => late(null), 1500))
	]);
	return known?.anime === true ? null : watching;
}

/** The same for `/v1/activity`'s `{ friends: [{ id, name, avatar, items }] }` shape. */
export async function visibleFriendActivity<T extends { friends?: unknown }>(data: T, visibility: ContentVisibility): Promise<T> {
	if (!visibility.hideManga && !visibility.hideAnime) return data;
	const friends = Array.isArray(data?.friends) ? (data.friends as { items?: Keyed[] }[]) : null;
	if (!friends) return data;
	const cleaned = await mapLimit(friends, 3, async (friend) => {
		const items = Array.isArray(friend.items) ? friend.items : [];
		return { ...friend, items: await visibleFriendItems(items, visibility) };
	});
	return { ...data, friends: cleaned };
}
