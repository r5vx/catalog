import { digitsAsWords, hasNumberToSwap, numbersAsDigits } from '../../numberWords';
import { db, plain, plainAll, toInt } from './index';
import { rewatchDays } from './rewatches';
import type { Category, Entry, EntryCard } from './types';
import { progressMatches, releaseParts } from '../../release';
import { normalizeTitle } from '../metadata/types';
import { copyKey, titleKey } from '../../titleKey';
import { searchKey } from '../../searchKey';
import { watchTypeOf } from '../../watchType';
import { PERSON_HAS, personWord } from './people';
import { currentProfile, MAIN_PROFILE } from '../profile';
import { libraryTable } from './libraryTable';
import { isWatched, PROFILE_COLORS, WATCHED_SQL } from '../../constants';
import { isAfter, type Place } from '../../progress';
import { livePosterUrl, watchHref, type LiveGame, type RecentReplay, type Sport } from '../../live';
import type { Replay } from '../sources/replays';

/**
 * Every database query in the app lives here, as plain SQL. If you want to
 * change what the library shows or how it's ordered, this is the file.
 */

/** As it comes out of SQLite, where booleans are still 0 and 1. */
type Stored<T extends { favorite: boolean }> = Omit<T, 'favorite'> & { favorite: number };

// The columns of `entries`, aliased to the names the rest of the app uses.
const ENTRY_COLUMNS = `
	id,
	category_id      AS categoryId,
	title,
	year,
	status,
	rating,
	rewatches,
	favorite,
	notes,
	started_on       AS startedOn,
	finished_on      AS finishedOn,
	rewatch_dates    AS history,
	poster_url       AS posterUrl,
	overview,
	source,
	source_id        AS sourceId,
	runtime_minutes  AS runtimeMinutes,
	episodes_total   AS episodesTotal,
	external_rating  AS externalRating,
	external_votes   AS externalVotes,
	last_season      AS lastSeason,
	last_episode     AS lastEpisode,
	imdb_id          AS imdbId,
	imdb_rating      AS imdbRating,
	imdb_votes       AS imdbVotes,
	rt_score         AS rtScore,
	metascore,
	content_rating   AS contentRating,
	awards,
	box_office       AS boxOffice,
	scores_checked_at AS scoresCheckedAt,
	details_checked_at AS detailsCheckedAt,
	providers,
	providers_checked_at AS providersCheckedAt,
	created_at       AS createdAt,
	updated_at       AS updatedAt
`;

/* ----------------------------------------------------------------- categories */

export function listCategories(): Category[] {
	return plainAll<Category>(
		db
			.prepare('SELECT id, name, slug, emoji, sort_order AS sortOrder FROM categories ORDER BY sort_order')
			.all()
	);
}

export function categoryIdForSlug(slug: string): number {
	const match = db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug) as
		| { id: number }
		| undefined;

	if (match) return match.id;

	const first = db.prepare('SELECT id FROM categories ORDER BY sort_order LIMIT 1').get() as {
		id: number;
	};
	return first.id;
}

/* -------------------------------------------------------------------- reading */

type ListOptions = {
	search?: string;
	categoryId?: number | null;
	status?: string;
	tagIds?: number[];
	yearFrom?: number | null;
	yearTo?: number | null;
	/** Must be one of SORT_COLUMNS below — never raw user input. */
	sortColumn?: string;
	sortDir?: 'asc' | 'desc';
};

/** Only these columns can be sorted on, so the sort value can't inject SQL. */
const SORT_COLUMNS: Record<string, string> = {
	created_at: 'e.created_at',
	updated_at: 'e.updated_at',
	rating: 'e.rating',
	title: 'e.title',
	year: 'e.year',
	rewatches: 'e.rewatches',
	finished_on: 'e.finished_on',
	external_rating: 'e.external_rating',
	external_votes: 'e.external_votes',
	runtime_minutes: 'e.runtime_minutes',
	// Filled in from OMDb, so these are null until a title has been looked up.
	imdb_rating: 'e.imdb_rating',
	rt_score: 'e.rt_score',
	metascore: 'e.metascore',
	box_office: 'e.box_office'
};

export function listEntries(options: ListOptions = {}): EntryCard[] {
	const where: string[] = [];
	const params: (string | number)[] = [];

	if (options.search) {
		const like = (value: string) => `%${value.replace(/[!%_]/g, '!$&')}%`;
		const needle = like(options.search);

		const words = options.search.trim().split(/\s+/).filter(Boolean);
		const nameMatch = words.map(() => PERSON_HAS).join(' AND ') || '1 = 0';

		// As typed without its accents and punctuation (searchKey.ts): "pokemon", "spiderman", "wall e".
		// And with numbers written the other way: "fantastic four" finds "The Fantastic 4: First Steps".
		// (Not for a search with % or _ in it: "100%" means just that.)
		const lower = options.search.toLowerCase().replace(/[^a-z0-9\s]/g, '');
		const ways = /[%_]/.test(options.search)
			? []
			: [options.search, ...(hasNumberToSwap(lower) ? [numbersAsDigits(lower), digitsAsWords(lower)] : [])];
		const keys = [...new Set(ways.map(searchKey))].filter(Boolean).map((key) => `%${key}%`);

		where.push(`(
			e.title LIKE ? ESCAPE '!' OR e.notes LIKE ? ESCAPE '!' OR e.other_titles LIKE ? ESCAPE '!'
			${keys.map(() => 'OR search_key(e.title) LIKE ? OR search_key(e.other_titles) LIKE ?').join(' ')}
			OR e.id IN (
				SELECT ec.entry_id FROM entry_cast ec
				JOIN people p ON p.id = ec.person_id
				WHERE ${nameMatch}
			)
		)`);
		params.push(needle, needle, needle);
		params.push(...keys.flatMap((key) => [key, key]));
		params.push(...words.flatMap(personWord));
	}

	if (options.categoryId) {
		where.push('e.category_id = ?');
		params.push(options.categoryId);
	}

	if (options.status) {
		where.push('e.status = ?');
		params.push(options.status);
	}

	// Every selected tag must apply, so filters narrow rather than widen.
	for (const tagId of options.tagIds ?? []) {
		where.push('e.id IN (SELECT entry_id FROM entry_tags WHERE tag_id = ?)');
		params.push(tagId);
	}

	if (options.yearFrom) {
		where.push('e.year >= ?');
		params.push(options.yearFrom);
	}
	if (options.yearTo) {
		where.push('e.year <= ?');
		params.push(options.yearTo);
	}

	const column = SORT_COLUMNS[options.sortColumn ?? 'created_at'] ?? 'e.created_at';
	const direction = options.sortDir === 'asc' ? 'ASC' : 'DESC';

	/**
	 * Two things matter here beyond the column itself.
	 *
	 * Unrated entries sort LAST rather than mixing in — "highest rated" should
	 * show what you've actually rated, not a wall of blanks.
	 *
	 * And ties break on title. Without it, everything unrated tied with
	 * everything else and the database fell back to insertion order — which,
	 * after an alphabetical import, looked exactly like sorting alphabetically
	 * and made the sort appear broken.
	 */
	const ordering = `(${column} IS NULL) ASC, ${column} ${direction}, e.title ASC`;

	const sql = `
		SELECT
			abs(e.id) AS id,
			e.title,
			e.year,
			e.status,
			e.rating,
			e.rewatches,
			e.favorite,
			e.poster_url AS posterUrl,
			e.external_rating AS externalRating,
			e.external_votes  AS externalVotes,
			e.last_season AS lastSeason,
			e.last_episode AS lastEpisode,
			e.episodes_total AS episodesTotal,
			e.runtime_minutes AS runtimeMinutes,
			e.box_office      AS boxOffice,
			e.imdb_rating     AS imdbRating,
			e.rt_score        AS rtScore,
			e.metascore,
			e.created_at  AS createdAt,
			e.updated_at  AS updatedAt,
			e.finished_on AS finishedOn,
			e.source,
			e.source_id   AS sourceId,
			e.category_id AS categoryId,
			c.name AS categoryName
		FROM ${libraryTable()} e
		JOIN categories c ON c.id = e.category_id
		${where.length ? `WHERE ${where.join(' AND ')}` : ''}
		ORDER BY ${ordering}
		LIMIT 20000
	`;
	// (It was 1,000: in a bigger library sorted by Recently finished or My rating, a new title with
	// neither sorted past the end and was nowhere to be seen until marked Completed. A friend's
	// VisionQuest, 2026-11-16. Posters load as they scroll into view, so all of them is fine.)

	const rows = plainAll<Stored<EntryCard>>(db.prepare(sql).all(...params));
	return rows.map((row) => ({ ...row, favorite: Boolean(row.favorite) }));
}

export function countsByCategory(): Record<number, number> {
	const rows = db
		.prepare(`SELECT category_id AS categoryId, COUNT(*) AS n FROM ${libraryTable()} GROUP BY category_id`)
		.all() as { categoryId: number; n: number }[];

	return Object.fromEntries(rows.map((row) => [row.categoryId, row.n]));
}

export function completedCount(): number {
	const row = db.prepare(`SELECT COUNT(*) AS n FROM ${libraryTable()} WHERE status IN ${WATCHED_SQL}`).get() as { n: number };
	return row.n;
}

export function completedByCategory(): Record<number, number> {
	const rows = db
		.prepare(`SELECT category_id AS categoryId, COUNT(*) AS n FROM ${libraryTable()} WHERE status IN ${WATCHED_SQL} GROUP BY category_id`)
		.all() as { categoryId: number; n: number }[];
	return Object.fromEntries(rows.map((row) => [row.categoryId, row.n]));
}

/**
 * The posters behind the library's stat tiles (src/lib/LibraryHeader.svelte, owner 2026-11-15):
 * the last three watched titles with a poster, overall (`all`) and in each category, newest first
 * (by the day it was finished, else when it was last changed).
 */
export function recentlyWatchedPosters(hiddenCategoryIds: ReadonlySet<number> = new Set()): { all: string[]; byCategory: Record<number, string[]> } {
	const order = `COALESCE(finished_on, '') DESC, updated_at DESC`;
	const watched = `status IN ${WATCHED_SQL} AND poster_url IS NOT NULL AND poster_url != ''`;
	const hidden = [...hiddenCategoryIds];
	const notHidden = hidden.length ? ` AND category_id NOT IN (${hidden.map(() => '?').join(',')})` : '';
	const all = db.prepare(`SELECT poster_url AS poster FROM ${libraryTable()} WHERE ${watched}${notHidden} ORDER BY ${order} LIMIT 3`).all(...hidden) as { poster: string }[];
	const rows = db
		.prepare(
			`SELECT categoryId, poster FROM (
				SELECT category_id AS categoryId, poster_url AS poster, ROW_NUMBER() OVER (PARTITION BY category_id ORDER BY ${order}) AS n
				FROM ${libraryTable()} WHERE ${watched}${notHidden}
			) WHERE n <= 3 ORDER BY categoryId, n`
		)
		.all(...hidden) as { categoryId: number; poster: string }[];
	const byCategory: Record<number, string[]> = {};
	for (const row of rows) (byCategory[row.categoryId] ??= []).push(row.poster);
	return { all: all.map((row) => row.poster), byCategory };
}

/**
 * The library's best rated titles, for your own profile's "Highest rated" (read here, so a new
 * rating shows at once; the meeting point's copy is up to a few seconds behind). Same order as the
 * meeting point's: rating, then title. `kind`: just films, shows or anime, by the library's categories
 * (a profile's chips beside Highest rated).
 */
export function topRatedEntries(limit = 12, kind: 'movie' | 'tv' | 'anime' | null = null): { id: number; key: string; title: string; year: string; type: string; poster: string; rating: number }[] {
	const rows = db
		.prepare(
			`SELECT e.id, e.source, e.source_id AS sourceId, e.title, e.year, e.poster_url AS poster, e.rating, c.slug AS category
			 FROM entries e LEFT JOIN categories c ON c.id = e.category_id
			 WHERE e.rating IS NOT NULL AND e.status IN ${WATCHED_SQL} ${kind ? 'AND c.slug = ?' : ''}
			 ORDER BY e.rating DESC, e.title LIMIT ?`
		)
		.all(...(kind ? [kind === 'movie' ? 'movies' : kind] : []), limit) as { id: number; source: string; sourceId: string | null; title: string; year: number | null; poster: string | null; rating: number; category: string | null }[];
	return rows.map((r) => ({
		id: r.id,
		key: r.sourceId ? `${r.source}:${r.sourceId}` : `entry:${r.id}`,
		title: r.title,
		year: r.year ? String(r.year) : '',
		type: r.category ? watchTypeOf({ categorySlug: r.category, sourceId: r.sourceId }) : '',
		poster: r.poster ?? '',
		rating: r.rating
	}));
}

/** Each library title's entry number by its key ("tmdb:movie:550"), for links into the library. */
export function entryIdsByKey(): Map<string, number> {
	const rows = db.prepare(`SELECT id, source, source_id AS sourceId FROM entries WHERE source_id IS NOT NULL`).all() as { id: number; source: string; sourceId: string }[];
	return new Map(rows.map((r) => [`${r.source}:${r.sourceId}`, r.id]));
}

/* -------------------------------------------------------- shared catalogs */

export type SharedCatalog = {
	id: number;
	name: string;
	titlesCount: number;
	importedAt: string;
};

export function listSharedCatalogs(): SharedCatalog[] {
	return plainAll<SharedCatalog>(
		db.prepare('SELECT id, name, titles_count AS titlesCount, imported_at AS importedAt FROM shared_catalogs ORDER BY imported_at DESC').all()
	);
}

export function sharedCatalogCount(): number {
	return (db.prepare('SELECT COUNT(*) AS n FROM shared_catalogs').get() as { n: number }).n;
}

export function getSharedCatalog(id: number): { name: string; data: string } | null {
	const row = db.prepare('SELECT name, data FROM shared_catalogs WHERE id = ?').get(id) as { name: string; data: string } | undefined;
	return row ?? null;
}

export function importSharedCatalog(name: string, data: string, titlesCount: number): number {
	const now = new Date().toISOString();
	const result = db.prepare('INSERT INTO shared_catalogs (name, data, titles_count, imported_at) VALUES (?, ?, ?, ?)').run(name, data, titlesCount, now);
	return Number(result.lastInsertRowid);
}

export function removeSharedCatalog(id: number): void {
	db.prepare('DELETE FROM shared_catalogs WHERE id = ?').run(id);
}

export function getEntry(id: number): Entry | null {
	const row = db.prepare(`SELECT ${ENTRY_COLUMNS} FROM entries WHERE id = ?`).get(id);
	if (!row) return null;

	const { history, ...entry } = plain<Stored<Entry> & { history: string | null }>(row);
	return { ...entry, favorite: Boolean(entry.favorite), rewatchDates: Object.values(rewatchDays(history, entry.rewatches)) };
}

/** Used by the importer to avoid adding the same thing twice. */
export function existingSourceKeys(): Set<string> {
	const rows = db
		.prepare(`SELECT source, source_id AS sourceId FROM ${libraryTable()} WHERE source_id IS NOT NULL`)
		.all() as { source: string; sourceId: string }[];

	return new Set(rows.map((row) => `${row.source}:${row.sourceId}`));
}

export function existingSourceKeysWithIds(): Record<string, number> {
	const rows = db
		.prepare(`SELECT abs(id) AS id, source, source_id AS sourceId FROM ${libraryTable()} WHERE source_id IS NOT NULL`)
		.all() as { id: number; source: string; sourceId: string }[];

	const map: Record<string, number> = {};
	for (const row of rows) map[`${row.source}:${row.sourceId}`] = row.id;

	// Browse and search show one card per show (its first season), so owning any season counts.
	const roots = db
		.prepare(`
			SELECT abs(e.id) AS id, r.root FROM ${libraryTable()} e
			JOIN anime_roots r ON r.id = CAST(e.source_id AS INTEGER)
			WHERE e.source = 'anilist' AND r.root != r.id
			ORDER BY abs(e.id)
		`)
		.all() as { id: number; root: number }[];
	for (const row of roots) map[`anilist:${row.root}`] ??= row.id;

	// The same title and year from the other site (an AniList result for a TMDB entry): ownedId() in titleKey.ts.
	const titled = db.prepare(`SELECT abs(id) AS id, source, title, year FROM ${libraryTable()} WHERE year IS NOT NULL`).all() as { id: number; source: string; title: string; year: number }[];
	for (const row of titled) for (const site of ['tmdb', 'anilist']) if (site !== row.source) map[copyKey(site, row.title, row.year)] ??= row.id;
	return map;
}

/** Like existingSourceKeysWithIds, but only titles already watched (Completed, Rewatching, Caught up). */
export function watchedSourceKeys(): Record<string, number> {
	const rows = db
		.prepare(`SELECT abs(id) AS id, source, source_id AS sourceId FROM ${libraryTable()} WHERE source_id IS NOT NULL AND status IN ${WATCHED_SQL}`)
		.all() as { id: number; source: string; sourceId: string }[];
	const map: Record<string, number> = {};
	for (const row of rows) map[`${row.source}:${row.sourceId}`] = row.id;
	const roots = db
		.prepare(`
			SELECT abs(e.id) AS id, r.root FROM ${libraryTable()} e
			JOIN anime_roots r ON r.id = CAST(e.source_id AS INTEGER)
			WHERE e.source = 'anilist' AND r.root != r.id AND e.status IN ${WATCHED_SQL}
			ORDER BY abs(e.id)
		`)
		.all() as { id: number; root: number }[];
	for (const row of roots) map[`anilist:${row.root}`] ??= row.id;
	const titled = db
		.prepare(`SELECT abs(id) AS id, source, title, year FROM ${libraryTable()} WHERE year IS NOT NULL AND status IN ${WATCHED_SQL}`)
		.all() as { id: number; source: string; title: string; year: number }[];
	for (const row of titled) for (const site of ['tmdb', 'anilist']) if (site !== row.source) map[copyKey(site, row.title, row.year)] ??= row.id;
	return map;
}

/** Each library entry's poster, by its id: what a search result shows when it's in the library. */
export function libraryPosters(): Record<number, string> {
	const rows = db.prepare(`SELECT abs(id) AS id, poster_url AS poster FROM ${libraryTable()} WHERE poster_url IS NOT NULL AND poster_url != ''`).all() as {
		id: number;
		poster: string;
	}[];
	return Object.fromEntries(rows.map((r) => [r.id, r.poster]));
}

/** The library's entry for any season of the same show, if there is one. */
export function entryIdForShow(rootId: number): number | null {
	const row = db
		.prepare(`
			SELECT abs(e.id) AS id FROM ${libraryTable()} e
			LEFT JOIN anime_roots r ON r.id = CAST(e.source_id AS INTEGER)
			WHERE e.source = 'anilist' AND (e.source_id = ? OR r.root = ?)
			ORDER BY (e.source_id = ?) DESC, abs(e.id)
			LIMIT 1
		`)
		.get(String(rootId), rootId, String(rootId)) as { id: number } | undefined;
	return row?.id ?? null;
}

export function myWatchOrders(): { id: string; name: string }[] {
	return db.prepare('SELECT id, name FROM my_watch_orders ORDER BY added_at').all() as { id: string; name: string }[];
}

export function addWatchOrder(id: string, name: string): void {
	db.prepare('INSERT INTO my_watch_orders (id, name) VALUES (?, ?) ON CONFLICT(id) DO NOTHING').run(id, name);
}

export function removeWatchOrder(id: string): void {
	db.prepare('DELETE FROM my_watch_orders WHERE id = ?').run(id);
}

export function getOrderCache(key: string): { value: unknown; at: number } | undefined {
	const row = db.prepare('SELECT value, saved_at AS at FROM watch_order_cache WHERE key = ?').get(key) as
		| { value: string; at: number }
		| undefined;
	return row ? { value: JSON.parse(row.value), at: row.at } : undefined;
}

/** The kept answers whose key starts with this, saved since then. */
export function orderCacheSince(start: string, since: number): { key: string; value: unknown; at: number }[] {
	const rows = db
		.prepare('SELECT key, value, saved_at AS at FROM watch_order_cache WHERE key >= ? AND key < ? AND saved_at > ?')
		.all(start, `${start}\uffff`, since) as { key: string; value: string; at: number }[];
	return rows.map((row) => ({ ...row, value: JSON.parse(row.value) }));
}

export function forgetOrderCache(key: string): void {
	db.prepare('DELETE FROM watch_order_cache WHERE key = ?').run(key);
}

export function saveOrderCache(key: string, value: unknown, at: number): void {
	db.prepare(
		'INSERT INTO watch_order_cache (key, value, saved_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, saved_at = excluded.saved_at'
	).run(key, JSON.stringify(value), at);
}

/** Every anime in the library (the theme game's "My anime" level): AniList's, and TMDB's in the Anime category. */
export function libraryAnime(): { key: string; title: string; year: number | null }[] {
	return db
		.prepare(
			`SELECT DISTINCT e.source || ':' || e.source_id AS key, e.title, e.year
			 FROM entries e LEFT JOIN categories c ON c.id = e.category_id
			 WHERE e.source_id IS NOT NULL AND (e.source = 'anilist' OR (e.source = 'tmdb' AND c.slug = 'anime'))`
		)
		.all() as { key: string; title: string; year: number | null }[];
}

/* ---------------------------------------------------------------- saved subtitles */

export function savedSubtitle(url: string): string | undefined {
	const row = db.prepare('SELECT content FROM saved_subtitles WHERE url = ?').get(url) as { content: string } | undefined;
	return row?.content;
}

export function forgetSubtitle(url: string): void {
	db.prepare('DELETE FROM saved_subtitles WHERE url = ?').run(url);
}

export function saveSubtitle(url: string, show: string, content: string): void {
	db.prepare(
		'INSERT INTO saved_subtitles (url, show, content) VALUES (?, ?, ?) ON CONFLICT(url) DO UPDATE SET show = excluded.show, content = excluded.content'
	).run(url, show, content);
}

/**
 * Lets go of the subtitles kept for shows that are done with: marked completed in the library,
 * not watched for 7 days, or taken off Continue Watching. Watching it again fetches them anew.
 */
export function forgetFinishedSubtitles(): void {
	try {
		db.exec(`
			DELETE FROM saved_subtitles WHERE show IN (
				SELECT s.show FROM (SELECT DISTINCT show FROM saved_subtitles) s
				WHERE EXISTS (
						SELECT 1 FROM entries e WHERE lower(e.title) = lower(s.show) AND e.status = 'completed'
					)
					OR COALESCE(
						(SELECT max(w.updated_at) FROM watch_progress w WHERE lower(w.title) = lower(s.show)),
						(SELECT min(x.saved_at) FROM saved_subtitles x WHERE x.show = s.show)
					) < datetime('now', '-7 days')
					OR EXISTS (
						SELECT 1 FROM continue_hidden h
						WHERE lower(h.title) = lower(s.show)
							AND h.hidden_at >= COALESCE((SELECT max(w.updated_at) FROM watch_progress w WHERE lower(w.title) = lower(s.show)), '')
					)
			)
		`);
	} catch (e) {
		console.error('[forgetFinishedSubtitles]', e);
	}
}

/** The watch lists' ticks and skips are each person's own: the owner's as they always were, anyone else's with their number in front. */
const ownKey = (key = '') => (currentProfile() === MAIN_PROFILE ? key : `${currentProfile()}|${key}`);
function ownKeys(rows: { key: string }[]): Set<string> {
	const mine = ownKey();
	return new Set(rows.filter(({ key }) => (mine ? key.startsWith(mine) : !key.includes('|'))).map(({ key }) => key.slice(mine.length)));
}

export function skippedTitles(): Set<string> {
	return ownKeys(db.prepare('SELECT item_key AS key FROM skipped_titles').all() as { key: string }[]);
}

export function setTitleSkipped(itemKey: string, skipped: boolean): void {
	if (skipped) db.prepare('INSERT INTO skipped_titles (item_key) VALUES (?) ON CONFLICT DO NOTHING').run(ownKey(itemKey));
	else db.prepare('DELETE FROM skipped_titles WHERE item_key = ?').run(ownKey(itemKey));
}

export function watchedExtras(): Set<string> {
	return ownKeys(db.prepare('SELECT source_id AS key FROM watched_extras').all() as { key: string }[]);
}

export function setExtraWatched(sourceId: string, watched: boolean): void {
	if (watched) db.prepare('INSERT INTO watched_extras (source_id) VALUES (?) ON CONFLICT DO NOTHING').run(ownKey(sourceId));
	else db.prepare('DELETE FROM watched_extras WHERE source_id = ?').run(ownKey(sourceId));
}

export function savedAnimeRoots(ids: number[]): Map<number, number> {
	const map = new Map<number, number>();
	if (ids.length === 0) return map;
	const rows = db
		.prepare(`SELECT id, root FROM anime_roots WHERE checked_at > datetime('now', '-30 days') AND id IN (${ids.map(() => '?').join(',')})`)
		.all(...ids) as { id: number; root: number }[];
	for (const row of rows) map.set(row.id, row.root);
	return map;
}

export function saveAnimeRoots(roots: Map<number, number>) {
	const insert = db.prepare(`
		INSERT INTO anime_roots (id, root, checked_at) VALUES (?, ?, datetime('now'))
		ON CONFLICT(id) DO UPDATE SET root = excluded.root, checked_at = excluded.checked_at
	`);
	for (const [id, root] of roots) insert.run(id, root);
}

/* -------------------------------------------------------------------- writing */

type EntryInput = {
	categoryId: number;
	title: string;
	year?: number | null;
	status?: string;
	rating?: number | null;
	rewatches?: number;
	favorite?: boolean;
	notes?: string;
	startedOn?: string | null;
	finishedOn?: string | null;
	posterUrl?: string | null;
	overview?: string | null;
	source?: string;
	sourceId?: string | null;
	runtimeMinutes?: number | null;
	episodesTotal?: number | null;
	externalRating?: number | null;
	externalVotes?: number | null;
	lastSeason?: number | null;
	lastEpisode?: number | null;
};

export function insertEntry(input: EntryInput): number {
	const now = new Date().toISOString();

	const result = db
		.prepare(
			`INSERT INTO entries (
				category_id, title, year, status, rating, rewatches, favorite, notes,
				started_on, finished_on, poster_url, overview, source, source_id,
				runtime_minutes, episodes_total, external_rating, external_votes,
				last_season, last_episode, created_at, updated_at
			) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
		)
		.run(
			input.categoryId,
			input.title,
			input.year ?? null,
			input.status ?? 'completed',
			input.rating ?? null,
			input.rewatches ?? 0,
			toInt(input.favorite ?? false),
			input.notes ?? '',
			input.startedOn ?? null,
			input.finishedOn ?? null,
			input.posterUrl ?? null,
			input.overview ?? null,
			input.source ?? 'manual',
			input.sourceId ?? null,
			input.runtimeMinutes ?? null,
			input.episodesTotal ?? null,
			input.externalRating ?? null,
			input.externalVotes ?? null,
			input.lastSeason ?? null,
			input.lastEpisode ?? null,
			now,
			now
		);

	return Number(result.lastInsertRowid);
}

/**
 * Today's date where the computer is (YYYY-MM-DD). The UTC date ran a day ahead from 5 pm in
 * California: finished "tomorrow" (2026-10-23).
 */
export function localToday(): string {
	const now = new Date();
	return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** The parts of an entry you change with a click on its page (or the player's "Rate it"). */
export type QuickFields = {
	rating?: number | null;
	status?: string;
	favorite?: boolean;
	rewatches?: number;
	lastSeason?: number | null;
	lastEpisode?: number | null;
};

/** What a title says now, and whether it's a movie (films filed under Anime too), as on its page. */
export function entryNow(id: number) {
	const row = db.prepare(`SELECT e.title, e.year, e.status, e.rewatches, e.rewatch_dates AS history,
		e.source_id AS sourceId, e.episodes_total AS episodesTotal, c.slug AS categorySlug
		FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.id = ?`).get(id) as {
		title: string; year: number | null; status: string; rewatches: number; history: string | null;
		sourceId: string | null; episodesTotal: number | null; categorySlug: string;
	} | undefined;
	return row && { ...row, movie: watchTypeOf(row) === 'movie' };
}

const seenToTheEnd = (status?: string) => status === 'completed' || status === 'caught_up';

/**
 * What's changed with a click on a title's page, or by the player. Rewatching that becomes Completed or Caught up is
 * one more rewatch, with its day; the day it was first finished stays.
 */
export function setEntryFields(id: number, fields: QuickFields) {
	const was = fields.rewatches !== undefined || fields.status ? entryNow(id) : undefined;
	const again = was?.status === 'rewatching' && seenToTheEnd(fields.status);
	if (again && fields.rewatches === undefined) fields = { ...fields, rewatches: was.rewatches + 1 };
	const columns: Record<keyof QuickFields, string> = {
		rating: 'rating',
		status: 'status',
		favorite: 'favorite',
		rewatches: 'rewatches',
		lastSeason: 'last_season',
		lastEpisode: 'last_episode'
	};
	const sets: string[] = [];
	const values: (string | number | null)[] = [];
	for (const [key, column] of Object.entries(columns) as [keyof QuickFields, string][]) {
		if (!(key in fields)) continue;
		const value = fields[key];
		sets.push(`${column} = ?`);
		values.push(typeof value === 'boolean' ? toInt(value) : (value ?? null));
	}
	if (was && fields.rewatches !== undefined) {
		// Minus undoes the latest watch. A bulk count correction can't date past watches.
		const days = rewatchDays(was.history, Math.min(was.rewatches, fields.rewatches));
		if (fields.rewatches === was.rewatches + 1) days[fields.rewatches] = localToday();
		sets.push('rewatch_dates = ?');
		values.push(JSON.stringify(days));
	}
	// Starting it dates it (a date already there is kept).
	if (fields.status === 'watching') {
		sets.push('started_on = COALESCE(started_on, ?)');
		values.push(localToday());
	}
	// Finishing it dates it, as "Mark as completed" does (a date already there is kept).
	if (seenToTheEnd(fields.status)) {
		// An undated first watch stays unknown when a rewatch finishes.
		if (!again && !(was?.movie && was.rewatches > 0)) {
			sets.push('finished_on = COALESCE(finished_on, ?)');
			values.push(localToday());
		}
	}
	// Completed picked by mistake and taken back the same day: its date goes too. It stayed, and was still
	// there as the finished date when the title really was finished, weeks later.
	else if (fields.status && fields.status !== 'rewatching' && !(was?.movie && was.rewatches)) {
		sets.push('finished_on = NULLIF(finished_on, ?)');
		values.push(localToday());
		if (fields.status === 'planned') {
			sets.push('started_on = NULLIF(started_on, ?)');
			values.push(localToday());
		}
	}
	if (sets.length) db.prepare(`UPDATE entries SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...values, new Date().toISOString(), id);
	const row = db.prepare(`SELECT status, started_on AS startedOn, finished_on AS finishedOn, rewatches,
		rewatch_dates AS history FROM entries WHERE id = ?`).get(id) as
		| { status: string; startedOn: string | null; finishedOn: string | null; rewatches: number; history: string | null }
		| undefined;
	return {
		status: row?.status,
		startedOn: row?.startedOn ?? null,
		finishedOn: row?.finishedOn ?? null,
		rewatches: row?.rewatches ?? 0,
		rewatchDates: Object.values(rewatchDays(row?.history, row?.rewatches ?? 0))
	};
}

/*
 * What the player and a title's buttons change, for whoever is watching: `id` is the library's own, or one on their own list,
 * which keeps no dates and counts no rewatches.
 */
const theirs = () =>
	currentProfile() === MAIN_PROFILE
		? { table: 'entries', only: '', now: "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')" }
		: { table: 'profile_titles', only: `AND profile = ${Number(currentProfile())}`, now: "datetime('now')" };

/** A title's name, year, number and status (for the end of a show). */
export function titleBasics(id: number): { title: string; year: number | null; sourceId: string | null; status: string } | null {
	const { table, only } = theirs();
	const row = db.prepare(`SELECT title, year, source_id AS sourceId, status FROM ${table} WHERE id = ? ${only}`).get(id);
	return row ? plain(row) : null;
}

/**
 * Its status. In the library a show that's Completed or Caught up was finished today, whatever day an earlier season
 * was, and one played to the end again counts as a rewatch: a Completed movie (`fromPlayback`), anything Rewatching.
 */
export function setTitleStatus(id: number, status: string, fromPlayback = false): void {
	const { table, only, now } = theirs();
	const was = table === 'entries' && seenToTheEnd(status) ? entryNow(id) : undefined;
	if (was?.movie && was.status === 'completed' && fromPlayback) incrementRewatches(id);
	else if (was?.movie || was?.status === 'rewatching') setEntryFields(id, { status });
	else {
		const day = was ? { set: ', finished_on = ?', on: [localToday()] } : { set: '', on: [] };
		db.prepare(`UPDATE ${table} SET status = ?, updated_at = ${now}${day.set} WHERE id = ? ${only}`).run(status, ...day.on, id);
	}
}

/** Only when that's further than it says already (episodes ticked by hand). */
const FURTHER = 'AND (IFNULL(last_season, 0), IFNULL(last_episode, 0)) < (?, ?)';

/** The episode reached: Want to watch becomes Watching. False when `onlyFurther` left it as it was. */
export function titleReached(id: number, season: number, episode: number, onlyFurther = false): boolean {
	const { table, only, now } = theirs();
	const change = `UPDATE ${table} SET last_season = ?, last_episode = ?, status = CASE WHEN status = 'planned' THEN 'watching' ELSE status END, updated_at = ${now}`;
	return Boolean(db.prepare(`${change} WHERE id = ? ${only} ${onlyFurther ? FURTHER : ''}`).run(season, episode, id, ...(onlyFurther ? [season, episode] : [])).changes);
}

/** The "More details" part of an entry's page: what the quick controls above it don't cover. */
export function updateEntryDetails(
	id: number,
	input: Pick<EntryInput, 'categoryId' | 'title' | 'year' | 'notes' | 'startedOn' | 'finishedOn' | 'posterUrl'>
): void {
	db.prepare(
		`UPDATE entries SET category_id = ?, title = ?, year = ?, notes = ?, started_on = ?, finished_on = ?,
			poster_url = ?, updated_at = ? WHERE id = ?`
	).run(
		input.categoryId,
		input.title,
		input.year ?? null,
		input.notes ?? '',
		input.startedOn ?? null,
		input.finishedOn ?? null,
		input.posterUrl ?? null,
		new Date().toISOString(),
		id
	);
}

/**
 * A minute of it played: Want to watch becomes Watching, and in the library it's dated today when there's no Started date
 * yet. (Not once it's finished: watching a Completed one again would have started it after it was finished.)
 * The status it has now.
 */
export function titleStarted(id: number): string | null {
	const { status } = titleBasics(id) ?? {};
	if (currentProfile() !== MAIN_PROFILE) {
		if (status === 'planned') setTitleStatus(id, 'watching');
		return status === 'planned' ? 'watching' : (status ?? null);
	}
	db.prepare(
		`UPDATE entries SET
			started_on = CASE WHEN started_on IS NULL AND (finished_on IS NULL OR status = 'planned') THEN ? ELSE started_on END,
			status = CASE WHEN status = 'planned' THEN 'watching' ELSE status END,
			updated_at = ?
		 WHERE id = ? AND ((started_on IS NULL AND (finished_on IS NULL OR status = 'planned')) OR status = 'planned')`
	).run(localToday(), new Date().toISOString(), id);
	return titleBasics(id)?.status ?? null;
}

/** Seen once more. One marked Rewatching is done with that: it's `ended` from then on. */
export function incrementRewatches(id: number, ended = 'completed') {
	const was = entryNow(id);
	return was && setEntryFields(id, { rewatches: was.rewatches + 1, ...(was.status === 'rewatching' ? { status: ended } : {}) });
}

export function updateEntrySource(id: number, source: string, sourceId: string): void {
	db.prepare('UPDATE entries SET source = ?, source_id = ?, updated_at = ? WHERE id = ?')
		.run(source, sourceId, new Date().toISOString(), id);
}

/** Removed by hand (its page, or Remove from library): noted for library sync first (`noteRemoved`). */
export function deleteEntry(id: number): void {
	const row = db.prepare('SELECT source, source_id AS sourceId, title, year FROM entries WHERE id = ?').get(id) as RemovedTitle | undefined;
	db.exec('BEGIN');
	try {
		if (row) noteRemoved(MAIN_PROFILE, row, Date.now());
		db.prepare('DELETE FROM entries WHERE id = ?').run(id);
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}

type RemovedTitle = { source: string; sourceId: string | null; title: string; year: number | null };

/**
 * A TMDB or AniList title taken off by hand, kept so library sync takes it off this person's other
 * computers too (src/lib/server/librarySync.ts). `at` is when, in ms: the other computer's time
 * when the removal came from there, so it isn't sent back as news.
 */
export function noteRemoved(profile: number, row: RemovedTitle, at: number): void {
	if ((row.source !== 'tmdb' && row.source !== 'anilist') || !row.sourceId) return;
	db.prepare(
		`INSERT INTO library_removed (profile, source, source_id, title, year, removed_at) VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT (profile, source, source_id) DO UPDATE SET title = excluded.title, year = excluded.year, removed_at = excluded.removed_at`
	).run(profile, row.source, row.sourceId, row.title ?? '', row.year ?? null, at);
	// Old ones go: after 90 days every computer that syncs has had it.
	db.prepare('DELETE FROM library_removed WHERE removed_at < ?').run(Date.now() - 90 * 86_400_000);
}

/* --------------------------------------------------------------- exporting */

/**
 * A whole row, flattened for export: the category and tags come out as their
 * names, not ids, so the file makes sense on its own in a spreadsheet or on
 * paper. Unlike `listEntries` there is no limit — an export is everything.
 */
export type ExportRow = {
	title: string;
	year: number | null;
	category: string;
	status: string;
	rating: number | null;
	externalRating: number | null;
	rewatches: number;
	favorite: number;
	startedOn: string | null;
	finishedOn: string | null;
	lastSeason: number | null;
	lastEpisode: number | null;
	episodesTotal: number | null;
	tags: string[];
	notes: string | null;
	addedOn: string;
	posterUrl: string | null;
	imdbRating: number | null;
	rtScore: number | null;
	metascore: number | null;
	/**
	 * Which database it came from, and its id there.
	 *
	 * Not for the spreadsheet — for the share file. Without them a shared list
	 * is only text, and nothing in it can be opened, read about or added; with
	 * them every title someone sends you is a title you can look into.
	 */
	source: string;
	sourceId: string | null;
	runtimeMinutes: number | null;
	boxOffice: number | null;
	externalVotes: number | null;
};

export function listForExport(
	options: {
		categoryId?: number | null;
		status?: string;
		sortColumn?: string;
		sortDir?: 'asc' | 'desc';
	} = {}
): ExportRow[] {
	const where: string[] = [];
	const params: (string | number)[] = [];

	if (options.categoryId) {
		where.push('e.category_id = ?');
		params.push(options.categoryId);
	}

	if (options.status) {
		where.push('e.status = ?');
		params.push(options.status);
	}

	const column = SORT_COLUMNS[options.sortColumn ?? 'title'] ?? 'e.title';
	const direction = options.sortDir === 'asc' ? 'ASC' : 'DESC';

	// Category first, so a printed list comes out already grouped under its
	// own heading; the chosen sort then orders the titles within each group.
	const ordering = `c.sort_order ASC, (${column} IS NULL) ASC, ${column} ${direction}, e.title ASC`;

	const sql = `
		SELECT
			e.title,
			e.year,
			c.name AS category,
			e.status,
			e.rating,
			e.external_rating AS externalRating,
			e.rewatches,
			e.favorite,
			e.started_on  AS startedOn,
			e.finished_on AS finishedOn,
			e.last_season   AS lastSeason,
			e.last_episode  AS lastEpisode,
			e.episodes_total AS episodesTotal,
			(
				SELECT json_group_array(t.name)
				FROM entry_tags et JOIN tags t ON t.id = et.tag_id
				WHERE et.entry_id = e.id
			) AS tags,
			e.notes,
			e.created_at AS addedOn,
			e.poster_url AS posterUrl,
			e.imdb_rating AS imdbRating,
			e.rt_score    AS rtScore,
			e.metascore,
			e.source,
			e.source_id       AS sourceId,
			e.runtime_minutes AS runtimeMinutes,
			e.box_office      AS boxOffice,
			e.external_votes  AS externalVotes
		FROM ${libraryTable()} e
		JOIN categories c ON c.id = e.category_id
		${where.length ? `WHERE ${where.join(' AND ')}` : ''}
		ORDER BY ${ordering}
	`;

	// (A list, not names with commas between: "Monsters, Inc." came out of a shared list as two tags.)
	return plainAll<Omit<ExportRow, 'tags'> & { tags: string }>(db.prepare(sql).all(...params)).map((row) => ({ ...row, tags: JSON.parse(row.tags) as string[] }));
}

/* ------------------------------------------------------------------- scores */

/**
 * Scores from IMDb, Rotten Tomatoes and Metacritic, saved against the entry.
 *
 * They're written once and read forever after: the page shows what's stored
 * instantly, and only asks OMDb again when the stamp is old. Nobody's IMDb
 * score moves enough to be worth a network round trip on every page view.
 */
export function saveScores(
	id: number,
	scores: {
		imdbId: string | null;
		imdbRating: number | null;
		imdbVotes: number | null;
		rtScore: number | null;
		metascore: number | null;
		contentRating: string | null;
		awards: string | null;
		boxOffice: number | null;
	}
): void {
	db.prepare(
		`UPDATE entries SET
			imdb_id = ?, imdb_rating = ?, imdb_votes = ?, rt_score = ?,
			metascore = ?, content_rating = ?, awards = ?, box_office = ?,
			scores_checked_at = ?
		 WHERE id = ?`
	).run(
		scores.imdbId,
		scores.imdbRating,
		scores.imdbVotes,
		scores.rtScore,
		scores.metascore,
		scores.contentRating,
		scores.awards,
		scores.boxOffice,
		new Date().toISOString(),
		id
	);
}

/** Fills in a synopsis for an older entry that was added before we kept one. */
export function saveOverview(id: number, overview: string): void {
	db.prepare('UPDATE entries SET overview = ? WHERE id = ?').run(overview, id);
}

/**
 * Runtime and episode counts, which the *search* endpoints don't return.
 *
 * TMDB gives a runtime only on the detail endpoint, so anything added by
 * search arrives without one — which is why sorting by "Longest" had nothing
 * to work with. Saved whenever details are fetched.
 *
 * `checked` says the database answered, which is not the same as it having
 * something to say. Plenty of titles have no runtime at all — a series TMDB
 * has no episode length for, a short nobody timed. Recording the *asking*
 * is what stops those being counted as missing for the rest of time.
 */
export function saveFacts(
	id: number,
	facts: { runtimeMinutes: number | null; episodesTotal: number | null; checked?: boolean }
): void {
	db.prepare(
		`UPDATE entries
		 SET runtime_minutes    = COALESCE(?, runtime_minutes),
		     episodes_total     = COALESCE(?, episodes_total),
		     details_checked_at = COALESCE(?, details_checked_at)
		 WHERE id = ?`
	).run(
		facts.runtimeMinutes,
		facts.episodesTotal,
		facts.checked ? new Date().toISOString() : null,
		id
	);
}

/** Where to stream something, kept so the page doesn't ask on every view. */
export function saveProviders(id: number, providers: string | null): void {
	db.prepare('UPDATE entries SET providers = ?, providers_checked_at = ? WHERE id = ?').run(
		providers,
		new Date().toISOString(),
		id
	);
}

/** Forget when the outside scores were last checked, so they're fetched again. */
export function clearScoreStamp(id: number): void {
	db.prepare('UPDATE entries SET scores_checked_at = NULL WHERE id = ?').run(id);
}

/** Whether something is in the library already (or on their own list, for someone else in the house), and which one it is. */
export function entryIdForSource(source: string, sourceId: string): number | null {
	const row = db.prepare(`SELECT abs(id) AS id FROM ${libraryTable()} WHERE source = ? AND source_id = ?`).get(source, sourceId) as { id: number } | undefined;
	return row?.id ?? null;
}

/**
 * Added again, with this status: it stays as it is, unless that takes it further (Want to watch to anything else, or
 * anything not seen yet to Completed).
 */
export function pickedAgain(id: number, status: string): void {
	const now = titleBasics(id)?.status;
	if (!now || isWatched(now) || (status !== 'completed' && (now !== 'planned' || status === 'planned'))) return;
	// (By hand: Watching is dated as well.)
	if (currentProfile() === MAIN_PROFILE && status !== 'completed') setEntryFields(id, { status });
	else setTitleStatus(id, status);
}

/** A library entry, or for someone else's profile the title on their own list. */
type FoundEntry = { id: number; status: string; source: string; posterUrl: string; lastSeason: number | null; lastEpisode: number | null; rating: number | null; rateable: boolean };

/** `rateable`: the library's own entry (another profile's list has no ratings). */
function findEntry(which: string, args: (string | number | null)[]): FoundEntry | null {
	const profile = currentProfile();
	const fields = 'id, status, source, poster_url AS posterUrl, last_season AS lastSeason, last_episode AS lastEpisode';
	const row = (
		profile === MAIN_PROFILE
			? db.prepare(`SELECT ${fields}, rating, 1 AS rateable FROM entries WHERE ${which} LIMIT 1`).get(...args)
			: db.prepare(`SELECT ${fields}, NULL AS rating, 0 AS rateable FROM profile_titles WHERE profile = ? AND ${which} LIMIT 1`).get(profile, ...args)
	) as (Omit<FoundEntry, 'rateable'> & { rateable: number }) | undefined;
	return row ? { ...row, rateable: Boolean(row.rateable) } : null;
}

export const findEntryByTitle = (title: string, year = '', type = '', tmdbId?: number | null) =>
	findEntry(`title = ? COLLATE NOCASE AND (? IS NULL OR year = ?)
		AND (? IS NULL OR source != 'tmdb' OR source_id LIKE ?)`,
		[title, year || null, year || null, type || null, `${type}:${tmdbId || '%'}`]);

export const findEntryById = (id: number) => findEntry('id = ?', [id]);

/** The same by its TMDB number: one renamed in the library is still the one playing. */
export const findEntryByTmdb = (type: 'movie' | 'tv', id: number | null | undefined) => (id ? findEntry("source = 'tmdb' AND source_id = ?", [`${type}:${id}`]) : null);
export const findShow = (tmdbId: number | null | undefined, title: string, year = '') => findEntryByTmdb('tv', tmdbId) ?? findEntryByTitle(title, year, 'tv', tmdbId);

/**
 * How far the library says you are in a show ("Up to S9E2"): where one that was never played here goes on. From an imported
 * list, or from before ticking an episode was the same as watching it. `done`: seen, as the show is completed or caught up with.
 */
export function libraryPlace(entry: FoundEntry | null): (Place & { done: boolean }) | null {
	const at = { season: entry?.lastSeason || 1, episode: entry?.lastEpisode ?? 0 };
	// (An AniList season's own entry doesn't say which season of the show it is.)
	if (!entry || entry.source === 'anilist' || !isAfter(at, { season: 1, episode: 1 })) return null;
	return { ...at, done: entry.status === 'completed' || entry.status === 'caught_up' };
}

interface WatchProgress {
	title: string;
	type: string;
	season: number;
	episode: number;
	currentTime: number;
	duration: number;
	subUrl: string;
	subDelay: number;
	subFileName: string;
	/** How fast the subtitles run against the video (auto-timing's rate; 1 for most). */
	subRate: number;
	/** The delay was set by hand: auto-timing leaves it alone. */
	subByHand?: boolean;
	/** The copy it was saved on (0: not known). */
	fid?: number;
	shareKey?: string;
	tmdbId?: number;
	/** When it was saved, UTC: "2026-12-23 18:21:26". */
	updatedAt?: string;
}

/** How far into a film counts as having watched it. */
const FILM_FINISHED = 0.93;

/*
 * How far a saved place is, in SQL (0.9 and 0.95 of its length are the player's own measures).
 * SEEN: ticked as watched. DONE: nothing left to go on with (a last few minutes may still be story).
 * LEFT_BEHIND: the show has gone on to another episode since ("up next" is saved in the same second).
 */
const SEEN = '(duration > 0 AND "current_time" >= duration * 0.9)';
const DONE = '(duration > 0 AND "current_time" >= duration * 0.95 AND NOT again)';
const LEFT_BEHIND = `EXISTS (SELECT 1 FROM watch_progress later WHERE later.profile = watch_progress.profile AND later.title = watch_progress.title
	AND later.type = watch_progress.type AND later.updated_at >= watch_progress.updated_at
	AND (later.season != watch_progress.season OR later.episode != watch_progress.episode))`;

export function saveWatchProgress(
	title: string,
	type: string,
	season: number,
	episode: number,
	currentTime: number,
	duration: number,
	subUrl?: string,
	subDelay?: number,
	subFileName?: string,
	posterUrl?: string,
	shareKey?: string,
	fid?: number,
	subRate?: number,
	subByHand?: boolean,
	tmdbId = 0,
	releaseYear = ''
): void {
	// A film in its last minutes is finished: kept at its very end, so it leaves Continue Watching,
	// starts over when it's played again, and stays marked watched. (Its place used to be deleted
	// whenever Home opened, and the tick on an anime's films in Specials went with it, 2026-12-12.)
	if (type === 'movie' && duration > 0 && currentTime / duration >= FILM_FINISHED) currentTime = duration;
	// No length yet (duration 0) is "started this episode", or "up next": it moves to the front of
	// Continue Watching, but a place already saved in it is kept, with the copy its subtitles were timed for.
	db.prepare(`
		INSERT INTO watch_progress (profile, title, type, season, episode, current_time, duration, sub_url, sub_delay, sub_file_name, poster_url, share_key, fid, sub_rate, sub_by_hand, tmdb_id, release_year, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
		ON CONFLICT (profile, title, type, season, episode)
		DO UPDATE SET
			current_time = CASE WHEN excluded.duration > 0 THEN excluded.current_time ELSE watch_progress.current_time END,
			duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE watch_progress.duration END,
			sub_url = CASE WHEN excluded.duration > 0 THEN excluded.sub_url ELSE watch_progress.sub_url END,
			sub_delay = CASE WHEN excluded.duration > 0 THEN excluded.sub_delay ELSE watch_progress.sub_delay END,
			sub_rate = CASE WHEN excluded.duration > 0 THEN excluded.sub_rate ELSE watch_progress.sub_rate END,
			sub_by_hand = CASE WHEN excluded.duration > 0 THEN excluded.sub_by_hand ELSE watch_progress.sub_by_hand END,
			sub_file_name = CASE WHEN excluded.duration > 0 THEN excluded.sub_file_name ELSE watch_progress.sub_file_name END,
			poster_url = CASE WHEN excluded.poster_url != '' THEN excluded.poster_url ELSE watch_progress.poster_url END,
			share_key = CASE WHEN excluded.share_key != '' AND (excluded.duration > 0 OR watch_progress.duration = 0) THEN excluded.share_key ELSE watch_progress.share_key END,
			fid = CASE WHEN excluded.fid != 0 AND (excluded.duration > 0 OR watch_progress.duration = 0) THEN excluded.fid ELSE watch_progress.fid END,
			tmdb_id = COALESCE(NULLIF(excluded.tmdb_id, 0), watch_progress.tmdb_id),
			release_year = COALESCE(NULLIF(excluded.release_year, ''), watch_progress.release_year),
			again = CASE WHEN excluded.duration > 0 THEN excluded.current_time < excluded.duration * 0.9 AND (again OR ${SEEN})
				ELSE again OR (${SEEN} AND ${LEFT_BEHIND}) END,
			updated_at = excluded.updated_at
	`).run(currentProfile(), title, type, season, episode, currentTime, duration, subUrl ?? '', subDelay ?? 0, subFileName ?? '', posterUrl ?? '', shareKey ?? '', fid ?? 0, subRate && subRate > 0.5 && subRate < 2 ? subRate : 1, subByHand ? 1 : 0, tmdbId, releaseYear);
}

/** The place saved in an episode or film: its start when it's been seen and the show went on from it, or it's its turn again. */
export function getWatchProgress(
	title: string,
	type: string,
	season: number,
	episode: number
): WatchProgress | null {
	const row = db
		.prepare(`
			SELECT title, type, season, episode, CASE WHEN ${SEEN} AND (again OR ${LEFT_BEHIND}) THEN 0 ELSE "current_time" END AS currentTime,
				duration, sub_url AS subUrl, sub_delay AS subDelay, sub_file_name AS subFileName, sub_rate AS subRate, sub_by_hand AS subByHand,
				fid, share_key AS shareKey, tmdb_id AS tmdbId, updated_at AS updatedAt
			FROM watch_progress WHERE profile = ? AND title = ? AND type = ? AND season = ? AND episode = ?
		`)
		.get(currentProfile(), title, type, season, episode) as (Omit<WatchProgress, 'subByHand'> & { subByHand: number }) | undefined;
	return row ? { ...row, subByHand: row.subByHand === 1 } : null;
}

export interface SavedShowboxMatch {
	showboxId: number;
	title: string;
	type: string;
	posterUrl: string;
	shareKey: string;
	startSeason: number;
}

/** A remembered Showbox match, if it's under 30 days old. */
export function getSavedShowboxMatch(lookup: string): SavedShowboxMatch | null {
	const row = db
		.prepare(`
			SELECT showbox_id AS showboxId, title, type, poster_url AS posterUrl,
			       share_key AS shareKey, start_season AS startSeason
			FROM showbox_matches
			WHERE lookup = ? AND saved_at > datetime('now', '-30 days')
		`)
		.get(lookup);
	return row ? plain<SavedShowboxMatch>(row) : null;
}

export function saveShowboxMatch(lookup: string, match: SavedShowboxMatch) {
	db.prepare(`
		INSERT INTO showbox_matches (lookup, showbox_id, title, type, poster_url, share_key, start_season, saved_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
		ON CONFLICT(lookup) DO UPDATE SET
			showbox_id = excluded.showbox_id, title = excluded.title, type = excluded.type,
			poster_url = excluded.poster_url, share_key = excluded.share_key,
			start_season = excluded.start_season, saved_at = excluded.saved_at
	`).run(lookup, match.showboxId, match.title, match.type, match.posterUrl, match.shareKey, match.startSeason);
}

export function forgetShowboxMatch(lookup: string) {
	db.prepare('DELETE FROM showbox_matches WHERE lookup = ?').run(lookup);
}

export function listAllWatchProgress(): (WatchProgress & { updatedAt: string })[] {
	return db
		.prepare('SELECT title, type, season, episode, "current_time" AS currentTime, duration, updated_at AS updatedAt FROM watch_progress WHERE profile = ? ORDER BY updated_at DESC LIMIT 50')
		.all(currentProfile()) as unknown as (WatchProgress & { updatedAt: string })[];
}

export function clearAllWatchProgress(): void {
	db.prepare('DELETE FROM watch_progress WHERE profile = ?').run(currentProfile());
}

export function deleteWatchProgress(title: string, type: string, season: number, episode: number): void {
	db.prepare('DELETE FROM watch_progress WHERE profile = ? AND title = ? AND type = ? AND season = ? AND episode = ?')
		.run(currentProfile(), title, type, season, episode);
}

function unassignedRelease(title: string, type: string) {
	if (releaseParts(title).year) return false;
	if (getOrderCache(`same-name|${type}|${title.trim().toLowerCase()}`)?.value === true) return true;
	if (type !== 'tv') return false;
	// Older libraries can have TMDB answers for both releases but no year on their progress.
	const name = normalizeTitle(title);
	return Boolean(db.prepare(`SELECT 1 FROM watch_order_cache WHERE
		((key BETWEEN ? AND ?) OR (key BETWEEN ? AND ?) OR (key BETWEEN ? AND ?)) AND json_type(value, '$.id') = 'integer'
		GROUP BY lower(json_extract(value, '$.name')) HAVING COUNT(DISTINCT json_extract(value, '$.id')) > 1`)
		.get(`tmdb-show3|${name}|`, `tmdb-show3|${name}|9999`, `tmdb-show4|${name}|`, `tmdb-show4|${name}|9999`, `tmdb-show5|${name}|`, `tmdb-show5|${name}|9999`));
}

export type ContinueItem = WatchProgress & {
	needsRelease?: boolean;
	updatedAt: string;
	posterUrl: string | null;
	entryId: number | null;
	entryStatus: string | null;
	/** A new episode came out after the show was caught up: season/episode are that one's. */
	newEpisode: boolean;
	/** This episode was seen to the end, and nothing after it is known here: it opens on the next one there is. */
	done?: boolean;
	/** Where it opens, when not the usual player address (a sports replay). */
	href?: string;
	tmdbId?: number;
	releaseYear?: string;
	savedCopy?: string;
	savedPoster?: string;
	/** The library's category for this title, when it's in the library ("anime", "movies", "tv"). */
	categorySlug?: string | null;
	/** A live card's live_saved key (`game:...` or `channel:...`), so two channels with one name stay separate. */
	liveKey?: string;
};

export function rememberProgressIdentity(title: string, type: string, season: number, episode: number, tmdbId: number, year: string) {
	db.prepare("UPDATE watch_progress SET tmdb_id = ?, release_year = ? WHERE profile = ? AND title = ? AND type = ? AND season = ? AND episode = ? AND (tmdb_id = 0 OR release_year = '')")
		.run(tmdbId, year, currentProfile(), title, type, season, episode);
}

export function libraryProgressTmdbId(title: string, type: string, year: string): number {
	if (!year || (type !== 'movie' && type !== 'tv')) return 0;
	const profile = currentProfile();
	const list = profile === MAIN_PROFILE ? 'entries' : `(SELECT * FROM profile_titles WHERE profile = ${Number(profile)})`;
	const rows = db.prepare(`SELECT DISTINCT source_id AS id FROM ${list}
		WHERE title = ? COLLATE NOCASE AND year = ? AND source = 'tmdb' AND source_id LIKE ?`)
		.all(title, Number(year), `${type}:%`) as { id: string }[];
	return rows.length === 1 && /^\d+$/.test(rows[0].id.split(':')[1]) ? Number(rows[0].id.split(':')[1]) : 0;
}

/**
 * Keep using an existing undated row only after its release is known, never by name alone. `tmdbId` (this release's
 * number, when known) also recovers an old undated row of that very release made before releases were kept.
 */
export function progressIdentityForRelease(title: string, type: string, year: string, tmdbId = 0) {
	if (!year) return null;
	const label = `${title} (${year})`;
	return db.prepare(`SELECT title, tmdb_id AS tmdbId FROM watch_progress WHERE profile = ? AND type = ?
		AND title COLLATE NOCASE IN (?, ?) AND (release_year = ? OR title = ? COLLATE NOCASE
			OR (release_year = '' AND title = ? COLLATE NOCASE AND ? > 0 AND (tmdb_id = 0 OR tmdb_id = ?)))
		ORDER BY title = ? COLLATE NOCASE DESC, (release_year = ?) DESC, updated_at DESC LIMIT 1`)
		.get(currentProfile(), type, title, label, year, label, title, tmdbId, tmdbId, label, year) as { title: string; tmdbId: number } | undefined;
}

export function savedEpisodeCopy(title: string, year: string, season: number, episode: number) {
	return db.prepare(`SELECT share_key AS shareKey, fid FROM watch_progress
		WHERE profile = ? AND type = 'tv' AND title COLLATE NOCASE = ? AND (release_year = ? OR title = ? COLLATE NOCASE)
			AND season = ? AND episode = ? AND fid > 0 AND share_key != ''
		LIMIT 1`).get(currentProfile(), title, year, title.endsWith(` (${year})`) ? title : '', season, episode) as { shareKey: string; fid: number } | undefined;
}

/** A show's saved places in this profile, by its name and its year or TMDB number where those are known. */
const SHOW_HISTORY = `WITH history AS (
		SELECT title, season, episode, "current_time", duration, share_key, fid, updated_at, again
		FROM watch_progress WHERE profile = :profile AND type = 'tv'
			AND title COLLATE NOCASE IN (:title, :label)
			AND (release_year = :year OR (:year != '' AND title = :label COLLATE NOCASE) OR (:undated AND release_year = ''))
			AND (:tmdbId = 0 OR tmdb_id IN (0, :tmdbId))
	)`;
const showHistory = (title: string, year: string, tmdbId: number, dated: boolean) =>
	({ profile: currentProfile(), title, year, label: year ? `${title} (${year})` : title, tmdbId, undated: dated ? 0 : 1 });

/** The copy a show was last watched on, or goes on on (the player notes the next episode's), from any source. `finished`: that episode was watched to the end. */
export function lastEpisodeCopy(title: string, year: string, tmdbId: number, dated: boolean) {
	if (!year && unassignedRelease(title, 'tv')) return undefined;
	return db.prepare(`${SHOW_HISTORY} SELECT share_key AS shareKey, fid, season, episode, ${DONE} AS finished FROM history
		WHERE share_key != '' AND fid != 0 ORDER BY updated_at DESC, season DESC, episode DESC LIMIT 1`)
		.get(showHistory(title, year, tmdbId, dated)) as { shareKey: string; fid: number; season: number; episode: number; finished: 0 | 1 } | undefined;
}

export function upNextEpisodeShare(title: string, year: string, season: number, episode: number, tmdbId: number, dated: boolean) {
	if (!year && unassignedRelease(title, 'tv')) return undefined;
	return db.prepare(`${SHOW_HISTORY}, target AS (
		SELECT * FROM history WHERE season = :season AND episode = :episode
		ORDER BY title = :label COLLATE NOCASE DESC, updated_at DESC LIMIT 1
	)
	SELECT COALESCE(NULLIF(target.share_key, ''), (
		SELECT h.share_key FROM history h WHERE h.title = target.title COLLATE NOCASE AND h.duration > 0 AND h.share_key != ''
			AND (h.season != target.season OR h.episode != target.episode)
		ORDER BY h.updated_at DESC, h.season DESC, h.episode DESC LIMIT 1
	)) AS shareKey, 0 AS fid FROM target WHERE target.duration = 0 AND target."current_time" = 0 AND target.fid = 0`)
		.get({ ...showHistory(title, year, tmdbId, dated), season, episode }) as { shareKey: string | null; fid: 0 } | undefined;
}

/**
 * What you're in the middle of, newest first. A show stays until Remove is pressed, or its last
 * episode there is has been watched (`caught_up`) — not because it's marked completed: Re:Zero,
 * marked completed long ago, vanished halfway through season 2 that way. A caught-up show comes
 * back when a later episode can be played, at that episode, marked new (`newEpisode`) until
 * that's dismissed; it comes back even after Remove, as long as the new episode turned up later.
 */
type OwnedTitle = { id: number; title: string; year: number | null; source: string; sourceId: string | null; status: string; poster: string | null; categorySlug: string | null };

/** The library's titles, or another profile's own list. */
const ownedTitles = (profile: number): OwnedTitle[] =>
	(profile === MAIN_PROFILE
		? db.prepare('SELECT e.id, e.title, e.year, e.source, e.source_id AS sourceId, e.status, e.poster_url AS poster, c.slug AS categorySlug FROM entries e LEFT JOIN categories c ON c.id = e.category_id').all()
		: db.prepare('SELECT id, title, year, source, source_id AS sourceId, status, poster_url AS poster, category AS categorySlug FROM profile_titles WHERE profile = ?').all(profile)) as OwnedTitle[];

/** What follows a show's name when the rest only says which season: " Season 2", ": The Final Season", " II". */
const ONLY_A_SEASON = /^[\s:,–-]*(?:(?:the )?final season|season \d+|\d+(?:st|nd|rd|th) season|part \d+|cour \d+|[ivx]{1,4}|\d{1,2})\b/;

/**
 * Which of `titles` something in Continue Watching is: by its TMDB number, else its name and year, else the show
 * its season belongs to ("Kaiju No. 8" for "Kaiju No. 8 Season 2"). Any name that began the other's used to do:
 * Mark as completed on House of the Dragon did it to House.
 */
function ownedAs(item: { title: string; type: string; tmdbId?: number; releaseYear?: string }, titles: OwnedTitle[]): OwnedTitle | undefined {
	const { title, year } = releaseParts(item.title, item.releaseYear ?? '');
	const name = title.toLowerCase();
	const fits = titles.filter((one) => one.source !== 'tmdb' || one.sourceId?.startsWith(`${item.type}:`));
	const byNumber = item.tmdbId ? fits.find((one) => one.source === 'tmdb' && one.sourceId === `${item.type}:${item.tmdbId}`) : undefined;
	if (byNumber) return byNumber;
	const named = fits.filter((one) => one.title.toLowerCase() === name);
	// (TMDB's own with another year, or another number, is another title of that name.)
	const same =
		named.find((one) => year && String(one.year) === year) ??
		named.find((one) => one.source !== 'tmdb' || !one.year || (!year && !item.tmdbId));
	if (same || item.type !== 'tv' || title !== item.title) return same;
	const seasonOf = (long: string, short: string) => long.startsWith(short) && ONLY_A_SEASON.test(long.slice(short.length));
	return fits.find((one) => seasonOf(name, one.title.toLowerCase()) || seasonOf(one.title.toLowerCase(), name));
}

/** A live channel or game stays in Continue Watching this long after it was last played. */
const LIVE_CONTINUE_KEEP = 24 * 60 * 60 * 1000;

/** Live channels and games watched lately, as Continue Watching cards (they reopen at the live edge). */
function liveContinueItems(): ContinueItem[] {
	const now = Date.now();
	const out: ContinueItem[] = [];
	for (const one of recentLiveContinue()) {
		const at = Date.parse(`${one.savedAt.replace(' ', 'T')}Z`);
		if (Number.isFinite(at) && now - at > LIVE_CONTINUE_KEEP) continue;
		if (!liveContinueFresh(one.savedAt)) continue;
		// A live card always opens its channel at the live edge (the game still comes along for
		// its other channels), never a countdown for a game watched early via "Watch now".
		const params = new URLSearchParams({ live: String(one.channel.id), name: one.channel.name });
		if (one.game) params.set('game', one.game.id);
		const posterUrl = livePosterUrl(one.game);
		out.push({
			title: one.title,
			type: 'live',
			liveKey: one.key,
			season: 0,
			episode: 0,
			currentTime: 0,
			duration: 0,
			subUrl: '',
			subDelay: 0,
			subFileName: '',
			subRate: 1,
			done: false,
			updatedAt: one.savedAt,
			posterUrl,
			entryId: null,
			entryStatus: null,
			categorySlug: null,
			newEpisode: false,
			href: `/watch?${params}`
		});
	}
	return out;
}

export function continueWatchingList(includeEvidence = false, options: { includeLive?: boolean } = {}): ContinueItem[] {
	// The owner's list is the library; anyone else's is their own titles.
	const profile = currentProfile();
	const includeLive = options.includeLive !== false;
	try {
		const live = includeLive ? liveContinueItems() : [];
		// Without live cards, take enough watch rows that a filtered list still fills 20.
		const rowLimit = includeLive ? 20 : 32;
		const rows = db
			.prepare(`
				SELECT w.title, w.type, w.season, w.episode, w.currentTime, w.duration, w.done,
						w.tmdbId, w.releaseYear, w.savedCopy, w.savedPoster, w.updatedAt, w.newSeason, w.newEpisodeNumber, w.dismissed
				-- Each title's newest place is found in one pass: looking it up again for every episode
				-- watched took 100 ms with 12,000 of them.
				FROM (
					SELECT w.title, w.type, w.season, w.episode, w.type = 'tv' AND ${DONE} AS done,
						-- (Its turn again: up next, like one that hasn't been played.)
						CASE WHEN again AND ${SEEN} THEN 0 ELSE "current_time" END AS currentTime,
						CASE WHEN again AND ${SEEN} THEN 0 ELSE duration END AS duration,
						w.tmdb_id AS tmdbId, w.release_year AS releaseYear, w.share_key AS savedCopy, w.poster_url AS savedPoster,
						MAX(w.updated_at, COALESCE(c.found_at, '')) AS updatedAt,
						c.new_season AS newSeason, c.new_episode AS newEpisodeNumber, c.dismissed AS dismissed
					FROM (
						SELECT rowid AS place, ROW_NUMBER() OVER (PARTITION BY title, type ORDER BY updated_at DESC, season DESC, episode DESC) AS nth
						FROM watch_progress WHERE profile = :profile
					) newest
					JOIN watch_progress w ON w.rowid = newest.place
					-- Caught up at the episode watched last (not one since): done, unless a new one is out.
					LEFT JOIN caught_up c ON w.type = 'tv' AND c.profile = w.profile AND c.title = w.title
						AND c.season = w.season AND c.episode = w.episode
					WHERE newest.nth = 1 AND (
						w.type = 'tv'
						OR (w.type IN ('movie', 'replay') AND w.duration > 0 AND w."current_time" > 30
							AND CAST(w."current_time" AS REAL) / w.duration < CASE w.type WHEN 'movie' THEN ${FILM_FINISHED} ELSE 0.95 END)
					)
					-- Hidden until it's watched again after being removed, or a new episode comes out.
					AND NOT EXISTS (
						SELECT 1 FROM continue_hidden h
						WHERE h.profile = w.profile AND h.title = w.title AND h.type = w.type
							AND h.hidden_at >= MAX(w.updated_at, COALESCE(c.found_at, ''))
					)
					AND NOT (c.title IS NOT NULL AND c.new_season IS NULL AND NOT again AND ${SEEN})
					ORDER BY updatedAt DESC
					LIMIT ${rowLimit}
				) w
				ORDER BY w.updatedAt DESC
			`)
				.all({ profile }) as unknown as (Omit<ContinueItem, 'posterUrl' | 'entryId' | 'entryStatus' | 'done'> & { done: number; newSeason: number | null; newEpisodeNumber: number | null; dismissed: number | null })[];
		if (!rows.length) return live.slice(0, 20);
		const mine = ownedTitles(profile);
		// (Posters come from the library, whoever is watching.)
		const library = profile === MAIN_PROFILE ? mine : ownedTitles(MAIN_PROFILE);
		// A replay opens itself again (Live TV's, by its id), with the picture it was watched with.
		const replays = new Map(recentReplays().map((r) => [r.title, r]));
		const played = rows.flatMap(({ newSeason, newEpisodeNumber, dismissed, savedCopy, savedPoster, ...row }) => {
			const owned = ownedAs(row, mine);
			const found = { ...row, done: row.done === 1, posterUrl: savedPoster || ownedAs(row, library)?.poster || null, entryId: owned?.id ?? null, entryStatus: owned?.status ?? null, categorySlug: owned?.categorySlug ?? null };
			const item = includeEvidence ? { ...found, savedCopy, savedPoster } : found;
			if (item.type === 'replay') {
				const replay = replays.get(item.title);
				if (!replay) return [];
				return [{ ...item, posterUrl: replay.poster, newEpisode: false, href: `/watch?${new URLSearchParams({ replay: replay.id, name: item.title })}` }];
			}
			if (!item.tmdbId && !item.releaseYear && unassignedRelease(item.title, item.type)) return [{ ...item, needsRelease: true, href: `/browse?q=${encodeURIComponent(item.title)}`, posterUrl: null, entryId: null, entryStatus: null, newEpisode: false }];
			return [
				newSeason !== null && newEpisodeNumber !== null
					? { ...item, season: newSeason, episode: newEpisodeNumber, currentTime: 0, duration: 0, done: false, newEpisode: !dismissed }
					: { ...item, newEpisode: false }
			];
		});
		// Live channels and games take their turn by when they were last played, among the rest.
		return [...played, ...live].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 20);
	} catch (e) {
		console.error('[continueWatchingList]', e);
		return [];
	}
}

/**
 * Marked completed by hand: out of this profile's Continue Watching, under every name and kind
 * it was watched as (any case). Owner, 2026-10-30: "if i finish a series and mark it as completed
 * it should leave continue watching". Watching it again, or a new episode, brings it back.
 * `entryId` is a library entry, or on another profile a title on their list.
 */
export function hideCompletedFromContinueWatching(entryId: number): void {
	try {
		const named = db.prepare(`SELECT title, year, source_id AS sourceId FROM ${theirs().table} WHERE id = ?`).get(entryId) as { title?: string; year?: number; sourceId?: string } | undefined;
		if (!named?.title) return;
		const watched = db
			.prepare(`SELECT title, type, MAX(tmdb_id) AS tmdbId, MAX(release_year) AS year FROM watch_progress
				WHERE profile = ? AND (lower(title) = lower(?) OR lower(title) = lower(?)) GROUP BY title, type`)
			.all(currentProfile(), named.title, named.year ? `${named.title} (${named.year})` : named.title) as { title: string; type: string; tmdbId: number; year: string }[];
		const [, kind, number] = /^(tv|movie):(\d+)$/.exec(named.sourceId ?? '') ?? [];
		for (const { title, type, tmdbId, year } of watched) {
			if (kind && kind !== type) continue;
			// Not another title of that name, or one nobody knows which it is.
			if (number && tmdbId ? tmdbId !== Number(number) : !year && unassignedRelease(title, type)) continue;
			hideFromContinueWatching(title, type);
		}
	} catch (e) {
		console.error('[hideCompletedFromContinueWatching]', e);
	}
}

export function hideFromContinueWatching(title: string, type: string): void {
	db.prepare(`
		INSERT INTO continue_hidden (profile, title, type, hidden_at) VALUES (?, ?, ?, datetime('now'))
		ON CONFLICT (profile, title, type) DO UPDATE SET hidden_at = excluded.hidden_at
	`).run(currentProfile(), title, type);
}

/* ------------------------------------------------------- caught up, and new episodes */

/**
 * This profile has watched `season`/`episode` of a show, and nothing after it could be played:
 * it leaves Continue Watching until a new episode can (src/lib/server/newEpisodes.ts). Again
 * after a new episode was found: that one's watched now, so it's looked for afresh.
 */
export function noteCaughtUp(title: string, year: string, season: number, episode: number): void {
	db.prepare(`
		INSERT INTO caught_up (profile, title, year, season, episode, known_season, known_episode, finished_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
		ON CONFLICT (profile, title) DO UPDATE SET
			year = excluded.year, season = excluded.season, episode = excluded.episode,
			known_season = excluded.known_season, known_episode = excluded.known_episode,
			finished_at = excluded.finished_at, new_season = NULL, new_episode = NULL,
			found_at = NULL, dismissed = 0, checked_at = NULL
	`).run(currentProfile(), title, year, season, episode, season, episode);
}

/** The "New" mark on a show goes; the show stays in Continue Watching, at the new episode. */
export function dismissNewEpisode(title: string): void {
	db.prepare('UPDATE caught_up SET dismissed = 1 WHERE profile = ? AND title = ?').run(currentProfile(), title);
}

export type CaughtUp = {
	profile: number;
	title: string;
	year: string;
	season: number;
	episode: number;
	knownSeason: number | null;
	knownEpisode: number | null;
	finishedAt: string;
	checkedAt: string | null;
};

/** Every profile's caught-up shows with no new episode found yet. */
export function caughtUpWaiting(): CaughtUp[] {
	return db
		.prepare(`
			SELECT profile, title, year, season, episode, known_season AS knownSeason, known_episode AS knownEpisode,
				finished_at AS finishedAt, checked_at AS checkedAt
			FROM caught_up WHERE new_season IS NULL ORDER BY finished_at DESC
		`)
		.all()
		.map((row) => ({ ...(row as CaughtUp) }));
}

/** New episodes found in the last `days` days (one row per show and episode, whoever it's new for). */
export function newEpisodesFound(days: number): { title: string; year: string; season: number; episode: number }[] {
	return db
		.prepare(`
			SELECT title, year, new_season AS season, new_episode AS episode
			FROM caught_up
			WHERE new_season IS NOT NULL AND found_at >= datetime('now', ?)
			GROUP BY lower(title), year, new_season, new_episode
		`)
		.all(`-${Math.max(1, Math.round(days))} days`)
		.map((row) => ({ ...(row as { title: string; year: string; season: number; episode: number }) }));
}

/** A look at a caught-up show: the last episode that can be played now, and the new one if any. */
export function caughtUpChecked(
	row: { profile: number; title: string },
	known: { season: number; episode: number } | null,
	found: { season: number; episode: number } | null
): void {
	db.prepare(`
		UPDATE caught_up SET checked_at = datetime('now'),
			known_season = COALESCE(?, known_season), known_episode = COALESCE(?, known_episode),
			new_season = ?, new_episode = ?, found_at = CASE WHEN ? IS NULL THEN NULL ELSE datetime('now') END
		WHERE profile = ? AND title = ?
	`).run(known?.season ?? null, known?.episode ?? null, found?.season ?? null, found?.episode ?? null, found?.season ?? null, row.profile, row.title);
}

/** For /api/diagnostics: what's caught up and what's been found. */
export function caughtUpSummary(): unknown[] {
	return db
		.prepare(`
			SELECT profile, title, season, episode, known_season AS knownSeason, known_episode AS knownEpisode,
				new_season AS newSeason, new_episode AS newEpisode, dismissed, finished_at AS finishedAt,
				checked_at AS checkedAt, found_at AS foundAt
			FROM caught_up ORDER BY COALESCE(found_at, finished_at) DESC LIMIT 50
		`)
		.all()
		.map((row) => ({ ...(row as object) }));
}

export function deleteTitleProgress(title: string, type: string): void {
	db.prepare('DELETE FROM watch_progress WHERE profile = ? AND title = ? AND type = ?').run(currentProfile(), title, type);
}

/** A show in one of these isn't being watched: ticking its episodes doesn't put it on Continue Watching. */
const AT_REST = ['completed', 'caught_up', 'paused', 'dropped'];

/**
 * Ticks episodes off (or back on) by hand, from the player's episode list. Only the position
 * changes — subtitles and delay saved for an episode stay. "Not watched" keeps the row at the
 * start rather than deleting it, so nothing else saved for it is lost. One that was never played has no
 * row, and gets none: made now, it was the show's newest place, and Continue Watching jumped from
 * season 2 to the end of the season 1 just marked not watched.
 *
 * Continue Watching goes on at `next` (the one after the last ticked), or where it was when that's further on:
 * ticking an old episode took the show back to it, at "100% · 0m left". A show that wasn't there isn't put there
 * when it's at rest, or when there's nothing to go on with.
 */
export function markEpisodes(title: string, episodes: Place[], watched: boolean, tmdbId = 0, year = '', next: Place | null = null): void {
	const upsert = db.prepare(`
		INSERT INTO watch_progress (profile, title, type, season, episode, current_time, duration, sub_url, sub_delay, sub_file_name, poster_url, share_key, fid, tmdb_id, release_year, updated_at)
		VALUES (?, ?, 'tv', ?, ?, ?, 1, '', 0, '', '', '', 0, ?, ?, datetime('now'))
		ON CONFLICT (profile, title, type, season, episode)
		DO UPDATE SET current_time = CASE WHEN ? THEN MAX(watch_progress.duration, 1) ELSE 0 END,
			duration = MAX(watch_progress.duration, 1),
			again = 0,
			tmdb_id = COALESCE(NULLIF(watch_progress.tmdb_id, 0), excluded.tmdb_id),
			release_year = COALESCE(NULLIF(watch_progress.release_year, ''), excluded.release_year),
			updated_at = CASE WHEN ? THEN datetime('now') ELSE watch_progress.updated_at END
	`);
	const played = db.prepare("SELECT 1 FROM watch_progress WHERE profile = ? AND title = ? AND type = 'tv' AND season = ? AND episode = ?");
	const profile = currentProfile();
	const place = db
		.prepare("SELECT season, episode FROM watch_progress WHERE profile = ? AND title = ? AND type = 'tv' ORDER BY updated_at DESC, season DESC, episode DESC LIMIT 1")
		.get(profile, title) as Place | undefined;
	const last = episodes.filter((one) => one.season > 0).reduce<Place | null>((best, one) => (best && isAfter(best, one) ? best : one), null);
	const stays = !last || (place && isAfter(place, last)) ? place : undefined;
	const wasThere = watched && continueWatchingList().some((item) => item.type === 'tv' && item.title === title);
	db.exec('BEGIN');
	try {
		for (const { season, episode } of episodes) {
			if (!watched && !played.get(profile, title, season, episode)) continue;
			upsert.run(profile, title, season, episode, watched ? 1 : 0, tmdbId, year, watched ? 1 : 0, watched ? 1 : 0);
		}
		if (watched) {
			if (stays) {
				db.prepare("UPDATE watch_progress SET updated_at = datetime('now') WHERE profile = ? AND title = ? AND type = 'tv' AND season = ? AND episode = ?")
					.run(profile, title, stays.season, stays.episode);
			}
			// (No length: up next.)
			else if (next) saveWatchProgress(title, 'tv', next.season, next.episode, 0, 0, '', 0, '', '', '', 0, 1, false, tmdbId, year);
			const status = findShow(tmdbId, title, year)?.status ?? '';
			if (!wasThere && (!(stays ?? next) || AT_REST.includes(status))) hideFromContinueWatching(title, 'tv');
		}
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}

/**
 * Where this profile left a show: its newest place, as Continue Watching has it. `done`: seen to the end, so it goes on
 * after that one. (A special that's been seen isn't where a show was left.)
 */
export function whereLeft(title: string): (Place & { done: boolean }) | null {
	const row = db
		.prepare(`SELECT season, episode, ${DONE} AS done FROM watch_progress
			WHERE profile = ? AND title = ? AND type = 'tv' AND NOT (season = 0 AND ${DONE})
			ORDER BY updated_at DESC, season DESC, episode DESC LIMIT 1`)
		.get(currentProfile(), title) as (Place & { done: number }) | undefined;
	return row ? { ...row, done: Boolean(row.done) } : null;
}

type LeftAt = Pick<ContinueItem, 'season' | 'episode' | 'currentTime' | 'duration' | 'newEpisode' | 'done'> & {
	/** Not from Continue watching: the computer works out the episode once more as it opens, so a link names none. */
	guess?: boolean;
};

/**
 * Where a title was left, for its page: as Continue watching has it, under any of its names. A show that isn't there (taken off
 * it, or never played here) is where the player will open it, unless that one was seen to the end: then its page starts at the top.
 */
export function leftAt(type: string, names: (string | null | undefined)[], year: number | null | undefined, dated: boolean, tmdbId = 0): LeftAt | null {
	const known = names.filter((name) => name) as string[];
	const lower = known.map((name) => name.toLowerCase());
	const release = String(year ?? '');
	const watching = continueWatchingList();
	let item = watching.find((one) => one.type === type && progressMatches(one.title, lower, year, dated, one.releaseYear));
	// An old undated row of this very film: its name alone can't tell remakes apart, its TMDB number can.
	if (!item && type === 'movie' && tmdbId) {
		const identity = known.map((name) => progressIdentityForRelease(name, 'movie', release, tmdbId)).find(Boolean);
		if (identity) item = watching.find((one) => one.type === 'movie' && one.title === identity.title);
	}
	if (item || type !== 'tv') return item ?? null;
	let at: ReturnType<typeof whereLeft> = null;
	for (const name of known) at ??= whereLeft(progressIdentityForRelease(name, 'tv', release)?.title ?? (dated ? `${name} (${release})` : name));
	at ??= libraryPlace(findShow(tmdbId, known[0] ?? '', release));
	return at && !at.done ? { season: at.season, episode: at.episode, currentTime: 0, duration: 0, newEpisode: false, guess: true } : null;
}

export function watchedEpisodesForTitle(title: string): { season: number; episode: number; pct: number }[] {
	return db
		.prepare(`SELECT season, episode, CAST("current_time" AS REAL) / duration AS pct
			FROM watch_progress WHERE profile = ? AND title = ? AND type = 'tv' AND duration > 0`)
		.all(currentProfile(), title) as { season: number; episode: number; pct: number }[];
}

export function listAllWatchProgressFull(): (WatchProgress & { updatedAt: string })[] {
	return db
		.prepare('SELECT title, type, season, episode, "current_time" AS currentTime, duration, sub_url AS subUrl, sub_delay AS subDelay, sub_file_name AS subFileName, updated_at AS updatedAt FROM watch_progress WHERE profile = ? ORDER BY updated_at DESC')
		.all(currentProfile()) as unknown as (WatchProgress & { updatedAt: string })[];
}

/* ------------------------------------------------------------------ the TV screens */

/** A library title as the TV screens show it: a poster card, and the banner above the rows. */
export type TvItem = {
	id: number;
	title: string;
	year: number | null;
	status: string;
	posterUrl: string | null;
	overview: string | null;
	source: string;
	sourceId: string | null;
	category: string;
	categoryName: string;
	lastSeason: number | null;
	lastEpisode: number | null;
};

/**
 * Films played here: `keys` by TMDB number, or name and year; `names` for ones from before either was kept.
 * By name alone, having seen the 1922 Nosferatu kept the 2024 one off Home.
 */
export function playedFilms(): { keys: Set<string>; names: Set<string> } {
	const rows = db.prepare(`SELECT DISTINCT title, tmdb_id AS id, release_year AS released FROM watch_progress
		WHERE profile = ? AND type = 'movie' AND "current_time" > 0`).all(currentProfile()) as { title: string; id: number; released: string }[];
	const keys = new Set<string>();
	const names = new Set<string>();
	for (const row of rows) {
		const { title, year } = releaseParts(row.title, row.released);
		if (row.id) keys.add(`tmdb:movie:${row.id}`);
		else if (year) keys.add(titleKey(title, year));
		else names.add(title.toLowerCase());
	}
	return { keys, names };
}

export function olderLibraryFilmKeys(before: number): Set<string> {
	if (currentProfile() !== MAIN_PROFILE) return new Set();
	return new Set((db.prepare(`SELECT source_id AS sourceId FROM entries
		WHERE source = 'tmdb' AND source_id LIKE 'movie:%'
		AND julianday(created_at) < julianday(?, 'unixepoch')`).all(before / 1000) as { sourceId: string }[]).map((row) => `tmdb:${row.sourceId}`));
}

/** The whole library, most recently touched first; for someone else's profile, their own list. */
export function tvLibrary(): TvItem[] {
	return db
		.prepare(`
			SELECT abs(e.id) AS id, e.title, e.year, e.status, e.poster_url AS posterUrl, e.overview, e.source,
				e.source_id AS sourceId, c.slug AS category, c.name AS categoryName,
				e.last_season AS lastSeason, e.last_episode AS lastEpisode
			FROM ${libraryTable()} e
			JOIN categories c ON c.id = e.category_id
			ORDER BY e.updated_at DESC
		`)
		.all()
		.map((row) => ({ ...(row as TvItem) }));
}

/** A friend's shared catalog, under the name you'd rather call them by. */
export function renameSharedCatalog(id: number, name: string): void {
	db.prepare('UPDATE shared_catalogs SET name = ? WHERE id = ?').run(name, id);
}

/* ------------------------------------------------------------------ who's watching (TV profiles) */

export type Profile = { id: number; name: string; color: string };


/**
 * Everyone who watches on the TVs, the library's owner first. The owner (profile 0) is there
 * from the start, called "Me" until it's given a name.
 */
export function listProfiles(): Profile[] {
	const rows = db.prepare('SELECT id, name, color FROM profiles ORDER BY id').all().map((row) => plain<Profile>(row));
	if (!rows.some((row) => row.id === MAIN_PROFILE)) rows.unshift({ id: MAIN_PROFILE, name: 'Me', color: PROFILE_COLORS[0] });
	return rows;
}

/**
 * What each profile watched last (for "Who's watching?": "Re:Zero · S3E13" under the picture).
 * Only places from the last 30 days, so an old film doesn't sit there for good.
 */
export function lastWatchedByProfile(): Record<number, { title: string; season: number; episode: number }> {
	// (With max() in a GROUP BY, SQLite takes the other columns from that same row. Looking the latest up for
	// every row took 6 seconds with 12,000 episodes, and everything else waited for it: 2 ms this way.)
	const rows = db
		.prepare(
			`SELECT profile, title, season, episode, max(updated_at) AS at FROM watch_progress
			 WHERE updated_at >= datetime('now', '-30 days') GROUP BY profile`
		)
		.all() as { profile: number; title: string; season: number; episode: number }[];
	return Object.fromEntries(rows.map(({ profile, title, season, episode }) => [profile, { title, season, episode }]));
}

export function profileExists(id: number): boolean {
	return id === MAIN_PROFILE || Boolean(db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(id));
}

export function addProfile(name: string): number {
	const used = listProfiles().length;
	const added = db.prepare('INSERT INTO profiles (name, color) VALUES (?, ?)').run(name, PROFILE_COLORS[used % PROFILE_COLORS.length]);
	return Number(added.lastInsertRowid);
}

export function updateProfile(id: number, name: string, color: string): void {
	db.prepare(`
		INSERT INTO profiles (id, name, color) VALUES (?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET name = excluded.name, color = excluded.color
	`).run(id, name, color);
}

/**
 * Someone's profile goes, with everything kept for it: what they'd watched, their list, saved games,
 * manga. Never the owner's. Every table with a `profile` column is found by looking, as the ones
 * named here by hand had missed four: new episodes were still checked for, and fetched, for someone
 * long deleted (2026-12-12).
 */
export function deleteProfile(id: number): void {
	if (id === MAIN_PROFILE) return;
	const tables = db
		.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'profile' WHERE m.type = 'table'")
		.all() as { name: string }[];
	db.exec('BEGIN');
	try {
		for (const { name } of tables) db.prepare(`DELETE FROM "${name}" WHERE profile = ?`).run(id);
		db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}

export type ProfileTitleInput = {
	source: string;
	sourceId: string;
	title: string;
	year: number | null;
	category: string;
	posterUrl: string | null;
	overview: string | null;
	status: string;
	lastSeason?: number | null;
	lastEpisode?: number | null;
};

/** Puts a title on the current profile's own list (or updates it there). Returns its id. */
export function saveProfileTitle(input: ProfileTitleInput): number {
	const profile = currentProfile();
	db.prepare(`
		INSERT INTO profile_titles (profile, source, source_id, title, year, category, poster_url, overview, status, last_season, last_episode, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
		ON CONFLICT (profile, source, source_id) DO UPDATE SET
			status = excluded.status,
			last_season = COALESCE(excluded.last_season, profile_titles.last_season),
			last_episode = COALESCE(excluded.last_episode, profile_titles.last_episode),
			updated_at = excluded.updated_at
	`).run(profile, input.source, input.sourceId, input.title, input.year, input.category, input.posterUrl, input.overview, input.status, input.lastSeason ?? null, input.lastEpisode ?? null);
	return (db.prepare('SELECT id FROM profile_titles WHERE profile = ? AND source = ? AND source_id = ?').get(profile, input.source, input.sourceId) as { id: number }).id;
}

/** Which title one on the current profile's own list is, by its number there. */
export function profileTitle(id: number): { source: string; sourceId: string } | null {
	const row = db.prepare('SELECT source, source_id AS sourceId FROM profile_titles WHERE id = ? AND profile = ?').get(id, currentProfile());
	return row ? plain<{ source: string; sourceId: string }>(row) : null;
}

/** Where a title in the library (or someone's own list) is from, by its name: for linking to its page. */
export function titleSourceByName(title: string): { source: string; sourceId: string } | null {
	const row = db
		.prepare(`SELECT source, source_id AS sourceId FROM ${libraryTable()} WHERE title = ? COLLATE NOCASE AND source != 'manual' AND source_id IS NOT NULL LIMIT 1`)
		.get(title) as { source: string; sourceId: string } | undefined;
	return row ? { ...row } : null;
}

/** Whether anything has played (on any screen, for anyone) in the last few minutes. */
export function watchedLately(minutes: number): boolean {
	return Boolean(db.prepare(`SELECT 1 FROM watch_progress WHERE updated_at > datetime('now', ?) LIMIT 1`).get(`-${minutes} minutes`));
}

/** Takes a title off the current profile's own list (noted for library sync first, as `deleteEntry`). */
export function deleteProfileTitle(id: number): void {
	const profile = currentProfile();
	const row = db.prepare('SELECT source, source_id AS sourceId, title, year FROM profile_titles WHERE id = ? AND profile = ?').get(id, profile) as RemovedTitle | undefined;
	if (row) noteRemoved(profile, row, Date.now());
	db.prepare('DELETE FROM profile_titles WHERE id = ? AND profile = ?').run(id, profile);
}

/* ------------------------------------------------------------------ live TV */

export type LiveSavedKind = 'channel' | 'game' | 'recent' | 'sports' | 'team' | 'replay' | 'live';
export type LiveSaved = { kind: LiveSavedKind; key: string; name: string; data: string | null; savedAt: string };

/** The current profile's saved channels and games, and channels watched lately, newest first. */
export function liveSavedList(): LiveSaved[] {
	return plainAll<LiveSaved>(
		db
			.prepare('SELECT kind, key, name, data, saved_at AS savedAt FROM live_saved WHERE profile = ? ORDER BY saved_at DESC, rowid DESC')
			.all(currentProfile())
	);
}

export function saveLive(kind: LiveSavedKind, key: string, name: string, data: string | null = null): void {
	db.prepare(`
		INSERT INTO live_saved (profile, kind, key, name, data, saved_at) VALUES (?, ?, ?, ?, ?, datetime('now'))
		ON CONFLICT (profile, kind, key) DO UPDATE SET name = excluded.name, data = excluded.data, saved_at = excluded.saved_at
	`).run(currentProfile(), kind, key, name, data);
}

export function unsaveLive(kind: LiveSavedKind, key: string): void {
	db.prepare('DELETE FROM live_saved WHERE profile = ? AND kind = ? AND key = ?').run(currentProfile(), kind, key);
}

/**
 * The sports this profile picked to see on Live TV (asked the first time it opens), or null when
 * it hasn't been asked yet. Kept as one row (kind 'sports').
 */
export function liveSports(): Sport[] | null {
	const row = db.prepare("SELECT data FROM live_saved WHERE profile = ? AND kind = 'sports' AND key = 'picked'").get(currentProfile()) as { data: string | null } | undefined;
	if (!row) return null;
	try {
		const list = JSON.parse(row.data ?? '[]');
		return Array.isArray(list) ? list : null;
	} catch {
		return null;
	}
}

export function setLiveSports(sports: Sport[]): void {
	saveLive('sports', 'picked', 'Sports', JSON.stringify(sports));
}

/**
 * A replay was played: first among those watched lately (the last 12 kept), with what Continue
 * Watching and Live TV's Recently watched need to show it and open it again (its place is kept
 * in watch_progress, as type "replay", under its title), and all that's known of it (`watchedReplay`).
 */
export function noteReplayWatched(id: string, title: string, details: Partial<Replay>): void {
	saveLive('replay', id, title, JSON.stringify(details));
	db.prepare(`
		DELETE FROM live_saved WHERE profile = ? AND kind = 'replay' AND key NOT IN (
			SELECT key FROM live_saved WHERE profile = ? AND kind = 'replay' ORDER BY saved_at DESC, rowid DESC LIMIT 12
		)
	`).run(currentProfile(), currentProfile());
}

/** A replay somebody here watched lately, as it was listed then. (Noted before 2026-12-24: only its picture and sport.) */
export function watchedReplay(id: string): Replay | null {
	const rows = plainAll<{ data: string | null }>(db.prepare("SELECT data FROM live_saved WHERE kind = 'replay' AND key = ?").all(id));
	for (const { data } of rows) {
		try {
			const replay = JSON.parse(data ?? '{}') as Replay;
			if (replay.title) return { ...replay, id };
		} catch {}
	}
	return null;
}

/** Replays watched lately by this profile, newest first, with how far each got. */
export function recentReplays(): (RecentReplay & { watchedAt: string })[] {
	const rows = plainAll<{ key: string; name: string; data: string | null; savedAt: string; currentTime: number | null; duration: number | null }>(
		db
			.prepare(`
				SELECT r.key, r.name, r.data, r.saved_at AS savedAt, w."current_time" AS currentTime, w.duration
				FROM live_saved r
				LEFT JOIN watch_progress w ON w.profile = r.profile AND w.type = 'replay' AND w.title = r.name AND w.season = 0 AND w.episode = 0
				WHERE r.profile = ? AND r.kind = 'replay'
				ORDER BY COALESCE(w.updated_at, r.saved_at) DESC
			`)
			.all(currentProfile())
	);
	return rows.map((r) => {
		let details: { poster?: string | null; sport?: Sport } = {};
		try {
			details = JSON.parse(r.data ?? '{}');
		} catch {}
		return { id: r.key, title: r.name, poster: details.poster ?? null, sport: details.sport ?? 'other', currentTime: r.currentTime ?? 0, duration: r.duration ?? 0, watchedAt: r.savedAt };
	});
}

/** What a live game card in Continue Watching needs to show and reopen. */
export type LiveContinueGame = Pick<LiveGame, 'id' | 'title' | 'sport' | 'league' | 'start' | 'channels' | 'poster' | 'art'>;
export type LiveContinue = { key: string; title: string; channel: { id: number; name: string }; game: LiveContinueGame | null; savedAt: string };

/**
 * A channel was played: first among the ones watched lately (the last 12 are kept), and in
 * Continue Watching for a day as a live card. A game is one card (on whichever of its channels
 * it was played); a channel on its own is one card per channel.
 */
export function noteLiveWatched(channel: number, name: string, game?: LiveContinueGame | null): void {
	saveLive('recent', String(channel), name);
	db.prepare(`
		DELETE FROM live_saved WHERE profile = ? AND kind = 'recent' AND key NOT IN (
			SELECT key FROM live_saved WHERE profile = ? AND kind = 'recent' ORDER BY saved_at DESC, rowid DESC LIMIT 12
		)
	`).run(currentProfile(), currentProfile());
	const cleanName = String(name || `Channel ${channel}`).slice(0, 160);
	let cleanGame: LiveContinueGame | null = game && typeof game.id === 'string' && game.id && typeof game.title === 'string' && game.title
		? {
				id: game.id.slice(0, 200),
				title: game.title.slice(0, 200),
				sport: (game.sport ?? 'other') as Sport,
				league: String(game.league ?? '').slice(0, 120),
				start: Number(game.start) || 0,
				channels: (Array.isArray(game.channels) ? game.channels : [])
					.filter((one) => Number.isInteger(one?.id) && one.id > 0)
					.map((one) => ({ id: one.id, name: String(one.name || `Channel ${one.id}`).slice(0, 120) }))
					.slice(0, 24),
				...(game.poster ? { poster: String(game.poster).slice(0, 1000) } : {}),
				...(() => {
					if (!game.art) return {};
					try {
						return JSON.stringify(game.art).length <= 4000 ? { art: game.art } : {};
					} catch {
						return {};
					}
				})()
			}
		: null;
	// A game without a single valid channel is just the plain channel card (never a game: id
	// card with no channels to play or fail over to).
	if (cleanGame && !cleanGame.channels.length) cleanGame = null;
	const key = cleanGame && cleanGame.channels.length ? `game:${cleanGame.id}` : `channel:${channel}`;
	// (A game card replaces the bare channel card for the channel it was started on.)
	if (cleanGame && cleanGame.channels.some((one) => one.id === channel)) unsaveLive('live', `channel:${channel}`);
	saveLive('live', key, cleanGame?.title || cleanName, JSON.stringify({ channel: { id: channel, name: cleanName }, game: cleanGame }));
	db.prepare(`
		DELETE FROM live_saved WHERE profile = ? AND kind = 'live' AND key NOT IN (
			SELECT key FROM live_saved WHERE profile = ? AND kind = 'live' ORDER BY saved_at DESC, rowid DESC LIMIT 12
		)
	`).run(currentProfile(), currentProfile());
}

/** Live channels and games played lately that can show in Continue Watching, newest first. */
export function recentLiveContinue(): LiveContinue[] {
	const rows = plainAll<{ key: string; name: string; data: string | null; savedAt: string }>(
		db.prepare("SELECT key, name, data, saved_at AS savedAt FROM live_saved WHERE profile = ? AND kind = 'live' ORDER BY saved_at DESC, rowid DESC LIMIT 12").all(currentProfile())
	);
	const out: LiveContinue[] = [];
	for (const row of rows) {
		try {
			const data = JSON.parse(row.data ?? '{}') as { channel?: { id?: unknown; name?: unknown }; game?: LiveContinueGame | null };
			const channel = data?.channel;
			const id = Number(channel?.id);
			if (!channel || !Number.isInteger(id) || id <= 0) continue;
			const game = data?.game && typeof data.game.id === 'string' && data.game.id && typeof data.game.title === 'string' && data.game.title ? data.game : null;
			const name = String(channel.name ?? row.name ?? `Channel ${id}`);
			out.push({
				key: row.key,
				title: game?.title || row.name || name,
				channel: { id, name },
				game,
				savedAt: row.savedAt
			});
		} catch {}
	}
	return out;
}

/** Taken off Continue Watching: the live card with this key (or title, for older callers). */
export function forgetLiveContinue(keyOrTitle: string): void {
	const profile = currentProfile();
	// Prefer an exact key match: a title fallback must not delete every card sharing a name.
	const byKey = db.prepare("SELECT 1 FROM live_saved WHERE profile = ? AND kind = 'live' AND key = ?").get(profile, keyOrTitle);
	if (byKey) db.prepare("DELETE FROM live_saved WHERE profile = ? AND kind = 'live' AND key = ?").run(profile, keyOrTitle);
	else db.prepare("DELETE FROM live_saved WHERE profile = ? AND kind = 'live' AND name = ?").run(profile, keyOrTitle);
}

/** Whether a live Continue card's saved_at is still within the 24 h keep window. */
const liveContinueFresh = (savedAt: string) => {
	const at = Date.parse(`${savedAt.replace(' ', 'T')}Z`);
	return !Number.isFinite(at) || Date.now() - at <= LIVE_CONTINUE_KEEP;
};

/** A game's kept details from a live Continue Watching card (when it has left the schedule). */
export function liveContinueGame(id: string): LiveContinueGame | null {
	return recentLiveContinue().find((one) => one.game?.id === id && liveContinueFresh(one.savedAt))?.game ?? null;
}

/**
 * Taken off Live TV's Recently watched: one channel or replay, or all of them. A replay's place
 * stays in watch_progress (it just stops showing in Continue Watching, which lists it from here).
 */
export function forgetLiveWatched(what: { channel: number } | { replay: string } | 'all'): void {
	if (what === 'all') db.prepare("DELETE FROM live_saved WHERE profile = ? AND kind IN ('recent', 'replay')").run(currentProfile());
	else if ('replay' in what) unsaveLive('replay', what.replay);
	else unsaveLive('recent', String(what.channel));
}

/* ---------------------------------------------------------------- downloads */

export type DownloadRow = {
	id: number;
	kind: 'film' | 'episode' | 'replay';
	title: string;
	year: string;
	season: number;
	episode: number;
	episodeName: string | null;
	poster: string | null;
	source: string;
	shareKey: string | null;
	fid: number | null;
	replayId: string | null;
	replayVersion: number | null;
	height: number;
	audio: string;
	hasSubtitles: boolean;
	captions: string;
	state: 'waiting' | 'downloading' | 'finishing' | 'done' | 'failed';
	donePieces: number;
	totalPieces: number;
	bytes: number;
	estimate: number;
	error: string | null;
	place: number;
	duration: number;
	addedAt: string;
	finishedAt: string | null;
};

const DOWNLOAD_COLUMNS = `id, kind, title, year, season, episode, episode_name AS episodeName, poster, source,
	share_key AS shareKey, fid, replay_id AS replayId, replay_version AS replayVersion, height, audio,
	has_subtitles AS hasSubtitles, captions, state, done_pieces AS donePieces, total_pieces AS totalPieces, bytes,
	estimate, error, place, duration, added_at AS addedAt, finished_at AS finishedAt`;

const downloadRow = (row: unknown) => {
	const d = plain<DownloadRow>(row);
	return { ...d, hasSubtitles: Boolean(d.hasSubtitles) };
};

/** Every download, newest first. */
export function listDownloads(): DownloadRow[] {
	return db.prepare(`SELECT ${DOWNLOAD_COLUMNS} FROM downloads ORDER BY id DESC`).all().map(downloadRow);
}

export function getDownload(id: number): DownloadRow | null {
	const row = db.prepare(`SELECT ${DOWNLOAD_COLUMNS} FROM downloads WHERE id = ?`).get(id);
	return row ? downloadRow(row) : null;
}

/** The same episode, film or replay already downloaded or on its way (not a failed one). */
export function findDownload(kind: string, title: string, year: string, season: number, episode: number, replayId: string | null): DownloadRow | null {
	const row = db
		.prepare(
			`SELECT ${DOWNLOAD_COLUMNS} FROM downloads WHERE kind = ? AND title = ? AND (kind = 'replay' OR year = ?) AND season = ? AND episode = ? AND IFNULL(replay_id, '') = ? AND state != 'failed'`
		)
		.get(kind, title, year, season, episode, replayId ?? '');
	return row ? downloadRow(row) : null;
}

export function addDownload(d: Pick<DownloadRow, 'kind' | 'title' | 'year' | 'season' | 'episode' | 'episodeName' | 'poster' | 'source' | 'shareKey' | 'fid' | 'replayId' | 'replayVersion' | 'height' | 'audio' | 'hasSubtitles' | 'captions' | 'estimate'>): number {
	const result = db
		.prepare(
			`INSERT INTO downloads (kind, title, year, season, episode, episode_name, poster, source, share_key, fid, replay_id, replay_version, height, audio, has_subtitles, captions, estimate)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.run(d.kind, d.title, d.year, d.season, d.episode, d.episodeName, d.poster, d.source, d.shareKey, d.fid, d.replayId, d.replayVersion, d.height, d.audio, toInt(d.hasSubtitles), d.captions, d.estimate);
	return Number(result.lastInsertRowid);
}

/** A download's progress or outcome. */
export function updateDownload(id: number, fields: Partial<Pick<DownloadRow, 'state' | 'donePieces' | 'totalPieces' | 'bytes' | 'error' | 'duration' | 'hasSubtitles'>> & { finished?: boolean }): void {
	const sets: string[] = [];
	const values: (string | number | null)[] = [];
	const columns: Record<string, string> = { state: 'state', donePieces: 'done_pieces', totalPieces: 'total_pieces', bytes: 'bytes', error: 'error', duration: 'duration', hasSubtitles: 'has_subtitles' };
	for (const [key, column] of Object.entries(columns)) {
		const value = fields[key as keyof typeof fields];
		if (value === undefined) continue;
		sets.push(`${column} = ?`);
		values.push(typeof value === 'boolean' ? toInt(value) : (value as string | number | null));
	}
	if (fields.finished) sets.push("finished_at = datetime('now')");
	if (!sets.length) return;
	db.prepare(`UPDATE downloads SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
}

/** Where a download was left (seconds into it). */
export function saveDownloadPlace(id: number, place: number, duration: number): void {
	db.prepare('UPDATE downloads SET place = ?, duration = CASE WHEN ? > 0 THEN ? ELSE duration END WHERE id = ?').run(place, duration, duration, id);
}

export function deleteDownloadRow(id: number): void {
	db.prepare('DELETE FROM downloads WHERE id = ?').run(id);
}

/* ---------------------------------------------------------------- next episodes' air dates */

/** Shows someone is caught up with (any profile): the ones whose next episode is worth a countdown. */
export function caughtUpShows(): { title: string; year: string }[] {
	return db
		.prepare(`
			SELECT title, COALESCE(CAST(year AS TEXT), '') AS year FROM entries WHERE status = 'caught_up'
			UNION
			SELECT title, COALESCE(CAST(year AS TEXT), '') AS year FROM profile_titles WHERE status = 'caught_up'
		`)
		.all() as { title: string; year: string }[];
}

/**
 * Library shows that could have a new episode this week (This week, thisWeek.ts): TMDB shows not
 * dropped, the ones being followed first (watching, caught up, rewatching, paused, planned), then
 * finished ones by when they were last touched. At most 80, as each costs TMDB an ask.
 */
export function followedShows(hideAnime = false): { id: number; title: string; tmdb: number }[] {
	return (
		db
			.prepare(`
				SELECT abs(e.id) AS id, e.title, CAST(substr(e.source_id, 4) AS INTEGER) AS tmdb FROM ${libraryTable()} e
				JOIN categories c ON c.id = e.category_id
				WHERE e.source = 'tmdb' AND e.source_id LIKE 'tv:%' AND e.status != 'dropped'
					${hideAnime ? "AND c.slug != 'anime'" : ''}
				ORDER BY CASE e.status WHEN 'watching' THEN 0 WHEN 'caught_up' THEN 0 WHEN 'rewatching' THEN 1
					WHEN 'paused' THEN 2 WHEN 'planned' THEN 3 ELSE 4 END, e.updated_at DESC
				LIMIT 80
			`)
			.all() as { id: number; title: string; tmdb: number }[]
	).filter((s) => s.tmdb > 0);
}

/** TMDB ids of the films in the library (Guess the Movie's "My movies": catasong/movie.ts). */
export function libraryFilmIds(): number[] {
	const rows = db.prepare(`SELECT source_id FROM entries WHERE source = 'tmdb' AND source_id LIKE 'movie:%'`).all() as { source_id: string }[];
	return rows.map((row) => Number(row.source_id.slice('movie:'.length))).filter((id) => Number.isInteger(id) && id > 0);
}

/** Titles marked Want to watch (this profile's), newest first: suggestions on an empty Downloads page. */
export function plannedTitles(limit = 12, hideAnime = false): { title: string; year: number | null; poster: string | null; type: 'movie' | 'tv' }[] {
	const rows = db.prepare(`SELECT e.title, e.year, e.poster_url AS poster, e.source_id AS sourceId, c.slug AS category
		FROM ${libraryTable()} e JOIN categories c ON c.id = e.category_id
		WHERE e.status = 'planned' ${hideAnime ? "AND c.slug != 'anime'" : ''} ORDER BY e.updated_at DESC LIMIT ?`).all(limit) as {
		title: string; year: number | null; poster: string | null; sourceId: string | null; category: string;
	}[];
	return rows.map((r) => ({
		title: r.title,
		year: r.year,
		poster: r.poster,
		type: r.sourceId?.startsWith('movie:') ? 'movie' : r.sourceId?.startsWith('tv:') ? 'tv' : r.category === 'movies' ? 'movie' : 'tv'
	}));
}
