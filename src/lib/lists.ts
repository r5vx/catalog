/**
 * Your own lists (owner, 2026-12-12): what the pages and the server both need to know about one.
 * Kept by src/lib/server/myLists.ts, shown on the Watch list page (/orders) and on their own pages
 * (/lists/<id>; a friend's at /friends/<who>/lists/<id>).
 */

/** A title in a list. `key`: its site and id there ("tmdb:movie:550", "anilist:21", "manga:al:30013"). */
export type ListTitle = { key: string; title: string; year: string; type: 'movie' | 'tv' | 'manga'; poster: string };

/** The same, with what your own library says about it. */
export type ListedTitle = ListTitle & {
	/** Its status in your library (null: not in it). */
	status: string | null;
	watched: boolean;
	/** Its library page, when it has one. */
	entryId: number | null;
};

/** A list as its card shows it. */
export type ListCardInfo = {
	id: string;
	name: string;
	about: string;
	/** Numbered 1, 2, 3 in its order. */
	ranked: boolean;
	count: number;
	/** The first few posters. */
	posters: string[];
	/** Your own: friends can see it. */
	shared?: boolean;
	/** Your own: how many of its titles you've watched. */
	watched?: number;
	/** A friend's: whose it is. */
	owner?: { id: string; name: string; avatar: number };
	/** A friend's: they sent it to you. */
	sent?: boolean;
};

/** A title as it's handed to "Add to a list" (src/lib/listBox.svelte.ts). */
export type ListPick = { key: string; title: string; year?: string | number | null; type?: string | null; poster?: string | null };

/** One offered while making a list (src/lib/ListMaker.svelte); `kind`: "Movie", "TV", "Anime", "Manga". */
export type ListIdea = ListPick & { kind: string };

export const LIST_NAME_MOST = 80;
export const LIST_ABOUT_MOST = 400;
/** The most titles in one list, and the most lists one person has. */
export const LIST_TITLES_MOST = 500;
export const LISTS_MOST = 100;

/** What a list can hold: films, shows and anime by their TMDB or AniList id, and manga. Titles typed in by hand have no id, so they can't be told apart on another computer. */
export const LIST_KEY = /^(tmdb:(movie|tv):\d{1,12}|anilist:\d{1,12}|manga:al:\d{1,12}|manga:t:[0-9a-f]{16})$/;

/** A manga's key in a list: by its AniList id, which is how Catalog finds it again. Null without one. */
export const mangaListKey = (metaId: number | null | undefined) => (metaId ? `manga:al:${metaId}` : null);

/** The same from a link to its page (`mangaHref` puts the id in `meta`), for cards that only have that. */
export const mangaListKeyFrom = (href: string | null | undefined) => mangaListKey(Number(/[?&]meta=(\d+)/.exec(href ?? '')?.[1]) || null);
