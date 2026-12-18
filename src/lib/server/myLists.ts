/**
 * Your own lists (owner, 2026-12-12): a name, a few words about it, and titles in your own order:
 * films, shows, anime and manga together. Each profile has its own. They're on the Watch list page
 * beside the franchises, with how much of each you've watched.
 *
 * Nothing here goes online by itself: src/lib/server/listsOnline.ts sends the ones friends can see,
 * and keeps all of them in step between one person's computers. So a deleted list leaves its row
 * behind (`deleted_at`, no titles), which is how the other computer hears it's gone.
 */
import { randomBytes } from 'node:crypto';
import { db } from './db/index';
import { currentProfile, MAIN_PROFILE } from './profile';
import { mangaInLibraryKeys, mangaLibraryStatus } from './mangaProgress';
import { catalogMangaCover } from './mangaIdentity';
import { normalizeTitle } from './metadata/types';
import { isWatched } from '$lib/constants';
import { mangaTitleKey } from '$lib/manga';
import { watchTypeOf } from '$lib/watchType';
import { LISTS_MOST, LIST_ABOUT_MOST, LIST_KEY, LIST_NAME_MOST, LIST_TITLES_MOST, type ListCardInfo, type ListedTitle, type ListIdea, type ListTitle } from '$lib/lists';

type ListRow = { id: string; name: string; about: string; ranked: number; shared: number; updated: number };

const FIELDS = 'id, name, about, ranked, shared, updated_at AS updated';

const listRow = (id: string) =>
	db.prepare(`SELECT ${FIELDS} FROM my_lists WHERE id = ? AND profile = ? AND deleted_at IS NULL`).get(id, currentProfile()) as ListRow | undefined;

const titlesOf = (id: string) =>
	(db.prepare('SELECT key, title, year, type, poster FROM my_list_titles WHERE list = ? ORDER BY place, added_at').all(id) as ListTitle[]).map((t) => ({ ...t, poster: catalogMangaCover(t.poster) ?? '' }));

/** One line of text, at most `most` characters. */
const line = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/** A title as a page or another computer sent it, checked; null when it can't go in a list. */
export function listTitleFrom(value: unknown): ListTitle | null {
	const v = (value ?? {}) as Record<string, unknown>;
	const key = typeof v.key === 'string' ? v.key : '';
	const title = line(v.title, 200);
	if (!LIST_KEY.test(key) || !title) return null;
	const year = String(v.year ?? '').match(/^\d{4}$/)?.[0] ?? '';
	const poster = typeof v.poster === 'string' && /^(https:\/\/|\/(?!\/))[^\s"'<>]{1,400}$/.test(v.poster) ? (catalogMangaCover(v.poster) ?? v.poster) : '';
	const type = key.startsWith('manga:') ? 'manga' : key.startsWith('tmdb:movie:') ? 'movie' : key.startsWith('tmdb:tv:') ? 'tv' : v.type === 'movie' ? 'movie' : 'tv';
	return { key, title, year, type, poster };
}

/* ------------------------------------------------------------ what your library says about a title */

/**
 * Looks titles up in this profile's library: by site and id, else by name and year when the library
 * has it from the other site (an anime from AniList here, TMDB in the list). Two titles of one site
 * with the same name and year are two titles.
 */
export function libraryLookup(): (title: ListTitle) => ListedTitle {
	const profile = currentProfile();
	type Row = { id: number | null; source: string; sourceId: string | null; title: string; year: number | null; status: string; poster: string | null };
	const rows = (
		profile === MAIN_PROFILE
			? db.prepare('SELECT id, source, source_id AS sourceId, title, year, status, poster_url AS poster FROM entries').all()
			: db.prepare('SELECT NULL AS id, source, source_id AS sourceId, title, year, status, poster_url AS poster FROM profile_titles WHERE profile = ?').all(profile)
	) as Row[];
	const byKey = new Map(rows.filter((r) => r.sourceId).map((r) => [`${r.source}:${r.sourceId}`, r]));
	const byName = new Map(rows.map((r) => [`${normalizeTitle(r.title)}|${r.year ?? ''}`, r]));
	let manga: Set<string> | null = null;
	return (title) => {
		if (title.type === 'manga') {
			manga ??= mangaInLibraryKeys();
			const status = mangaLibraryStatus(title.title) ?? (manga.has(mangaTitleKey(title.title)) ? 'watching' : null);
			return { ...title, status, watched: isWatched(status), entryId: null };
		}
		let row = byKey.get(title.key);
		if (!row) {
			const named = byName.get(`${normalizeTitle(title.title)}|${title.year}`);
			if (named && normalizeTitle(title.title) && !title.key.startsWith(`${named.source}:`)) row = named;
		}
		// (Your own picture for it, when you've changed it in the library.)
		return { ...title, poster: row?.poster || title.poster, status: row?.status ?? null, watched: isWatched(row?.status), entryId: row?.id ?? null };
	};
}

/* ------------------------------------------------------------ reading them */

const card = (row: ListRow, titles: ListedTitle[]): ListCardInfo => ({
	id: row.id,
	name: row.name,
	about: row.about,
	ranked: row.ranked === 1,
	shared: row.shared === 1,
	count: titles.length,
	watched: titles.filter((t) => t.watched).length,
	posters: titles.map((t) => t.poster).filter(Boolean).slice(0, 5)
});

/** This profile's lists, the one changed last first. */
export function myLists(): ListCardInfo[] {
	const rows = db.prepare(`SELECT ${FIELDS} FROM my_lists WHERE profile = ? AND deleted_at IS NULL ORDER BY updated_at DESC`).all(currentProfile()) as ListRow[];
	if (!rows.length) return [];
	const look = libraryLookup();
	return rows.map((row) => card(row, titlesOf(row.id).map(look)));
}

/** One of this profile's lists with its titles, or null. */
export function myList(id: string): { list: ListCardInfo; titles: ListedTitle[] } | null {
	const row = listRow(id);
	if (!row) return null;
	const titles = titlesOf(id).map(libraryLookup());
	return { list: card(row, titles), titles };
}

/** Every list by name, and whether each has this title ("Add to a list"). */
export function listsForTitle(key: string): { id: string; name: string; count: number; has: boolean }[] {
	const rows = db
		.prepare(
			`SELECT l.id, l.name, (SELECT COUNT(*) FROM my_list_titles t WHERE t.list = l.id) AS count,
				EXISTS (SELECT 1 FROM my_list_titles t WHERE t.list = l.id AND t.key = ?) AS has
			 FROM my_lists l WHERE l.profile = ? AND l.deleted_at IS NULL ORDER BY l.updated_at DESC`
		)
		.all(key, currentProfile()) as { id: string; name: string; count: number; has: number }[];
	return rows.map((r) => ({ ...r, has: r.has === 1 }));
}

/** This profile's own titles to make a list from: favorites and the best rated first, then the latest. Not what's only planned. */
export function libraryIdeas(): ListIdea[] {
	const profile = currentProfile();
	type Row = { source: string; sourceId: string; title: string; year: number | null; poster: string | null; category: string; episodes: number | null };
	const rows = (
		profile === MAIN_PROFILE
			? db
					.prepare(
						`SELECT e.source, e.source_id AS sourceId, e.title, e.year, e.poster_url AS poster, c.slug AS category, e.episodes_total AS episodes
						 FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.source_id IS NOT NULL AND e.status != 'planned'
						 ORDER BY e.favorite DESC, COALESCE(e.rating, 0) DESC, COALESCE(e.finished_on, e.updated_at) DESC`
					)
					.all()
			: db
					.prepare(
						`SELECT source, source_id AS sourceId, title, year, poster_url AS poster, category, NULL AS episodes
						 FROM profile_titles WHERE profile = ? AND status != 'planned' ORDER BY updated_at DESC`
					)
					.all(profile)
	) as Row[];
	const kinds: Record<string, string> = { movies: 'Movie', tv: 'TV', anime: 'Anime' };
	return rows
		.map((r) => ({
			key: `${r.source}:${r.sourceId}`,
			title: r.title,
			year: r.year,
			type: watchTypeOf({ categorySlug: r.category, sourceId: r.sourceId, episodesTotal: r.episodes }),
			poster: r.poster,
			kind: kinds[r.category] ?? ''
		}))
		.filter((r) => LIST_KEY.test(r.key));
}

/* ------------------------------------------------------------ changing them */

/** Runs `change` as one step: all of it is kept or none. */
function together<T>(change: () => T): T {
	db.exec('BEGIN');
	try {
		const result = change();
		db.exec('COMMIT');
		return result;
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}

/** Changed now: always later than its last change, so the newer of two copies is never in doubt. */
const touch = (id: string) => db.prepare('UPDATE my_lists SET updated_at = MAX(?, updated_at + 1) WHERE id = ?').run(Date.now(), id);

const ID_LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';
const newId = () => [...randomBytes(14)].map((b) => ID_LETTERS[b % ID_LETTERS.length]).join('');

export class ListProblem extends Error {}

function putTitles(id: string, titles: ListTitle[], from: number): void {
	const put = db.prepare('INSERT OR IGNORE INTO my_list_titles (list, profile, key, title, year, type, poster, place, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
	const now = Date.now();
	titles.forEach((t, i) => put.run(id, currentProfile(), t.key, t.title, t.year, t.type, t.poster, from + i, now));
}

/** A new list, with `titles` in it already when given. Returns its id. */
export function createList(input: { name: unknown; about?: unknown; ranked?: unknown; shared?: unknown }, titles: ListTitle[] = []): string {
	const name = line(input.name, LIST_NAME_MOST);
	if (!name) throw new ListProblem('Give the list a name');
	const { n } = db.prepare('SELECT COUNT(*) AS n FROM my_lists WHERE profile = ? AND deleted_at IS NULL').get(currentProfile()) as { n: number };
	if (n >= LISTS_MOST) throw new ListProblem(`That's the most lists there can be (${LISTS_MOST})`);
	const id = newId();
	const now = Date.now();
	together(() => {
		db.prepare('INSERT INTO my_lists (id, profile, name, about, ranked, shared, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
			.run(id, currentProfile(), name, line(input.about, LIST_ABOUT_MOST), input.ranked === true ? 1 : 0, input.shared === true ? 1 : 0, now, now);
		putTitles(id, titles.slice(0, LIST_TITLES_MOST), 0);
	});
	return id;
}

/** Changes what's given and leaves the rest. False when there's no such list. */
export function changeList(id: string, input: { name?: unknown; about?: unknown; ranked?: unknown; shared?: unknown }): boolean {
	const row = listRow(id);
	if (!row) return false;
	const name = 'name' in input ? line(input.name, LIST_NAME_MOST) : row.name;
	if (!name) throw new ListProblem('Give the list a name');
	db.prepare('UPDATE my_lists SET name = ?, about = ?, ranked = ?, shared = ? WHERE id = ?').run(
		name,
		'about' in input ? line(input.about, LIST_ABOUT_MOST) : row.about,
		'ranked' in input ? (input.ranked === true ? 1 : 0) : row.ranked,
		'shared' in input ? (input.shared === true ? 1 : 0) : row.shared,
		id
	);
	touch(id);
	return true;
}

export function deleteList(id: string): boolean {
	if (!listRow(id)) return false;
	together(() => {
		db.prepare('DELETE FROM my_list_titles WHERE list = ?').run(id);
		db.prepare('UPDATE my_lists SET deleted_at = ?, shared = 0 WHERE id = ?').run(Date.now(), id);
		touch(id);
	});
	return true;
}

/** Puts a title at the end of a list (nothing happens when it's in it already). False when there's no such list. */
export function addToList(id: string, title: ListTitle): boolean {
	if (!listRow(id)) return false;
	const { n, last } = db.prepare('SELECT COUNT(*) AS n, MAX(place) AS last FROM my_list_titles WHERE list = ?').get(id) as { n: number; last: number | null };
	if (n >= LIST_TITLES_MOST) throw new ListProblem(`That's the most titles a list can hold (${LIST_TITLES_MOST})`);
	together(() => {
		putTitles(id, [title], (last ?? -1) + 1);
		touch(id);
	});
	return true;
}

export function takeFromList(id: string, key: string): boolean {
	if (!listRow(id)) return false;
	if (db.prepare('DELETE FROM my_list_titles WHERE list = ? AND key = ?').run(id, key).changes) touch(id);
	return true;
}

/** Puts the titles in this order. Any not named (added meanwhile on another page) keep theirs, after them. */
export function orderList(id: string, keys: string[]): boolean {
	if (!listRow(id)) return false;
	const asked = new Map(keys.map((key, i) => [key, i]));
	const now = titlesOf(id).map((t) => t.key);
	const next = [...now].sort((a, b) => (asked.get(a) ?? keys.length + now.indexOf(a)) - (asked.get(b) ?? keys.length + now.indexOf(b)));
	together(() => {
		const place = db.prepare('UPDATE my_list_titles SET place = ? WHERE list = ? AND key = ?');
		next.forEach((key, i) => place.run(i, id, key));
		touch(id);
	});
	return true;
}

/* ------------------------------------------------------------ for listsOnline.ts */

/** A list whole, deleted ones too, as another of the person's computers needs it. */
export type WholeList = { id: string; name: string; about: string; ranked: boolean; shared: boolean; created: number; updated: number; deleted: boolean; titles: ListTitle[] };

/** Every list of `profile` changed after `since`, deleted ones too, oldest change first. */
export function wholeLists(profile: number, since = 0): WholeList[] {
	const rows = db
		.prepare(`SELECT ${FIELDS}, created_at AS created, deleted_at AS deletedAt FROM my_lists WHERE profile = ? AND updated_at > ? ORDER BY updated_at`)
		.all(profile, since) as (ListRow & { created: number; deletedAt: number | null })[];
	return rows.map((r) => ({
		id: r.id,
		name: r.name,
		about: r.about,
		ranked: r.ranked === 1,
		shared: r.shared === 1,
		created: r.created,
		updated: r.updated,
		deleted: r.deletedAt !== null,
		titles: r.deletedAt === null ? titlesOf(r.id) : []
	}));
}

/** A list as its synced row holds it (listsOnline.ts): short names, as a long list is a lot of titles. */
export function packList(list: WholeList) {
	return {
		n: list.name,
		a: list.about,
		r: list.ranked ? 1 : 0,
		s: list.shared ? 1 : 0,
		c: list.created,
		// (A picture kept on this computer means nothing on another.)
		i: list.titles.map((t) => [t.key, t.title, t.year, t.type, t.poster.startsWith('https://') ? t.poster : '']),
		...(list.deleted ? { x: 1 } : {})
	};
}

/** A synced row (kind "list") from the person's other computer, put in here when it's the later change. True when it was. */
export function takeListRow(profile: number, row: { key: string; value: unknown; updated: number }): boolean {
	const v = (row.value ?? {}) as Record<string, unknown>;
	const name = line(v.n, LIST_NAME_MOST);
	if (!/^[a-z0-9]{8,24}$/.test(row.key) || !name || !(row.updated > 0)) return false;
	const titles = (Array.isArray(v.i) ? v.i : [])
		.slice(0, LIST_TITLES_MOST)
		.map((t) => (Array.isArray(t) ? listTitleFrom({ key: t[0], title: t[1], year: t[2], type: t[3], poster: t[4] }) : null))
		.filter((t) => t !== null);
	return takeWholeList(profile, {
		id: row.key,
		name,
		about: line(v.a, LIST_ABOUT_MOST),
		ranked: v.r === 1,
		shared: v.s === 1,
		created: Number(v.c) || row.updated,
		updated: row.updated,
		deleted: v.x === 1,
		titles: v.x === 1 ? [] : titles
	});
}

/** A list from the person's other computer takes the place of the one here when it was changed later. True when it did. */
function takeWholeList(profile: number, list: WholeList): boolean {
	const here = db.prepare('SELECT profile, updated_at AS updated FROM my_lists WHERE id = ?').get(list.id) as { profile: number; updated: number } | undefined;
	// (An id another profile of this computer has: not this person's to change.)
	if (here && (here.profile !== profile || here.updated >= list.updated)) return false;
	together(() => {
		db.prepare('DELETE FROM my_list_titles WHERE list = ?').run(list.id);
		db.prepare(
			`INSERT INTO my_lists (id, profile, name, about, ranked, shared, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT (id) DO UPDATE SET name = excluded.name, about = excluded.about, ranked = excluded.ranked, shared = excluded.shared,
				updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`
		).run(list.id, profile, list.name, list.about, list.ranked ? 1 : 0, list.shared ? 1 : 0, list.created, list.updated, list.deleted ? list.updated : null);
		const put = db.prepare('INSERT OR IGNORE INTO my_list_titles (list, profile, key, title, year, type, poster, place, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
		list.titles.forEach((t, i) => put.run(list.id, profile, t.key, t.title, t.year, t.type, t.poster, i, list.updated));
	});
	return true;
}
