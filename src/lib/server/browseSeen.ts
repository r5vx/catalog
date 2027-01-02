import { ownedId } from '$lib/titleKey';
import { mangaTitleKey, type MangaBrowseCard } from '$lib/manga';
import { existingSourceKeysWithIds, watchedSourceKeys } from './db/queries';
import { mangaInLibrary, mangaReadKeys } from './mangaProgress';
import { readSettings } from './settings';
import type { SearchResult } from './metadata/types';

/** Browse's library filter: off, only finished titles/manga, or everything in the library (including Want to watch/read). */
export type BrowseHideMode = 'off' | 'watched' | 'library';
export function browseHideMode(): BrowseHideMode {
	const saved = readSettings().browseHideWatched;
	return saved === 'all' ? 'library' : saved === '1' ? 'watched' : 'off';
}

/**
 * Browse's library filter: titles/manga already watched/read, or everything in the library.
 * Null when the setting is off.
 */
export type BrowseSeen = {
	watched: Record<string, number>;
	mangaNames: Set<string>;
	mangaIds: Set<number>;
};

export function browseSeen(): BrowseSeen | null {
	const mode = browseHideMode();
	if (mode === 'off') return null;
	if (mode === 'library') {
		const library = mangaInLibrary();
		return { watched: existingSourceKeysWithIds(), mangaNames: new Set(library.names), mangaIds: new Set(library.ids) };
	}
	const read = mangaReadKeys();
	return { watched: watchedSourceKeys(), mangaNames: read.names, mangaIds: read.ids };
}

export const titleIsSeen = (seen: BrowseSeen, result: Pick<SearchResult, 'source' | 'sourceId' | 'title' | 'year'>): boolean =>
	ownedId(seen.watched, result) !== undefined;

export function mangaIsSeen(seen: BrowseSeen, card: Pick<MangaBrowseCard, 'title' | 'href'> & { key?: string }): boolean {
	let title = card.title;
	const path = card.href.split('?')[0];
	if (path.startsWith('/manga/')) {
		try {
			title = decodeURIComponent(path.slice('/manga/'.length));
		} catch {}
	}
	const meta = Number(/[?&]meta=(\d+)(?:&|$)/.exec(card.href)?.[1]) || 0;
	const keyId = /^manga:(\d+)$/.exec(card.key ?? '')?.[1];
	const id = meta || (keyId ? Number(keyId) : 0);
	return (Boolean(title) && seen.mangaNames.has(mangaTitleKey(title))) || (id > 0 && seen.mangaIds.has(id));
}

export const filterSeenTitles = <T extends SearchResult>(list: T[], seen: BrowseSeen | null): T[] =>
	seen ? list.filter((one) => !titleIsSeen(seen, one)) : list;

export const filterSeenManga = <T extends MangaBrowseCard>(list: T[], seen: BrowseSeen | null): T[] =>
	seen ? list.filter((one) => !mangaIsSeen(seen, one)) : list;

export const filterSeenMixed = <T extends SearchResult | MangaBrowseCard>(list: T[], seen: BrowseSeen | null): T[] =>
	seen ? list.filter((one) => (one.source === 'manga' ? !mangaIsSeen(seen, one) : !titleIsSeen(seen, one as SearchResult))) : list;
