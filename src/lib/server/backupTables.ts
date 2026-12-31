/**
 * What a backup holds beside the list itself: everyone else's profiles and lists, where each person
 * got to, watch-list ticks, saved games, and manga.
 *
 * One list for all three: the app's Full backup (export.ts), and scripts/backup.mjs and
 * scripts/restore.mjs, which run on their own in Node (so nothing here may import from $lib). Each
 * used to name its tables by itself, and all of these were missing from every backup until
 * 2026-12-12. A new table of somebody's own data goes here; `settings` never does (it holds keys),
 * nor anything only kept to load faster.
 *
 * `create` makes the table when restoring into a new library. `skip`: columns left out, because they
 * only mean something on the computer they were kept on (which copy and subtitle file last played).
 */
export type BackupTable = { key: string; table: string; skip?: string[]; where?: string; create: string };

/**
 * Choice keys kept in watch_order_cache (beside lookups, which aren't backed up): each profile's
 * language and audio choices, look visibility, show audio/subtitle picks, game picks, cleared
 * notifications and hand-added channel links. All are left out of cache trimming too (storage.ts).
 */
export const PROFILE_CHOICE_KINDS = [
	'language-prefs', 'audio-language', 'look-private', 'show-audio', 'show-subs', 'channel-links', 'glitchy', 'game-cycle1', 'notifications-cleared'
];
const PROFILE_CHOICE_WHERE = PROFILE_CHOICE_KINDS.map((kind) => `key GLOB '${kind}|*'`).join(' OR ');

export const BACKUP_TABLES: BackupTable[] = [
	{
		key: 'profiles',
		table: 'profiles',
		create: `CREATE TABLE profiles (
			id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL,
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`
	},
	{
		key: 'profileTitles',
		table: 'profile_titles',
		create: `CREATE TABLE profile_titles (
			id INTEGER PRIMARY KEY AUTOINCREMENT, profile INTEGER NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL,
			title TEXT NOT NULL, year INTEGER, category TEXT NOT NULL, poster_url TEXT, overview TEXT, status TEXT NOT NULL,
			last_season INTEGER, last_episode INTEGER, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
			UNIQUE (profile, source, source_id)
		)`
	},
	{
		key: 'watchProgress',
		table: 'watch_progress',
		skip: ['sub_url', 'sub_delay', 'sub_rate', 'sub_by_hand', 'sub_file_name', 'share_key', 'fid'],
		create: `CREATE TABLE watch_progress (
			profile INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'movie',
			season INTEGER NOT NULL DEFAULT 0, episode INTEGER NOT NULL DEFAULT 0,
			"current_time" REAL NOT NULL DEFAULT 0, duration REAL NOT NULL DEFAULT 0,
			updated_at TEXT NOT NULL DEFAULT (datetime('now')),
			sub_url TEXT NOT NULL DEFAULT '', sub_delay REAL NOT NULL DEFAULT 0, sub_file_name TEXT NOT NULL DEFAULT '',
			poster_url TEXT NOT NULL DEFAULT '', share_key TEXT NOT NULL DEFAULT '', fid INTEGER NOT NULL DEFAULT 0,
			sub_rate REAL NOT NULL DEFAULT 1, sub_by_hand INTEGER NOT NULL DEFAULT 0,
			tmdb_id INTEGER NOT NULL DEFAULT 0, release_year TEXT NOT NULL DEFAULT '', again INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (profile, title, type, season, episode)
		)`
	},
	{
		// Minutes watched in each hour, for Wrapped (watchDays.ts): kept nowhere else.
		key: 'watchDays',
		table: 'watch_days',
		create: `CREATE TABLE watch_days (
			profile INTEGER NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL,
			title TEXT NOT NULL, type TEXT NOT NULL, season INTEGER NOT NULL, episode INTEGER NOT NULL, seconds REAL NOT NULL,
			PRIMARY KEY (profile, day, hour, title, type, season, episode)
		)`
	},
	{
		key: 'caughtUp',
		table: 'caught_up',
		create: `CREATE TABLE caught_up (
			profile INTEGER NOT NULL, title TEXT NOT NULL, year TEXT NOT NULL DEFAULT '',
			season INTEGER NOT NULL, episode INTEGER NOT NULL, known_season INTEGER, known_episode INTEGER,
			finished_at TEXT NOT NULL DEFAULT (datetime('now')), new_season INTEGER, new_episode INTEGER,
			found_at TEXT, dismissed INTEGER NOT NULL DEFAULT 0, checked_at TEXT,
			PRIMARY KEY (profile, title)
		)`
	},
	{
		key: 'continueHidden',
		table: 'continue_hidden',
		create: `CREATE TABLE continue_hidden (
			profile INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL, type TEXT NOT NULL,
			hidden_at TEXT NOT NULL DEFAULT (datetime('now')),
			PRIMARY KEY (profile, title, type)
		)`
	},
	{
		key: 'watchedExtras',
		table: 'watched_extras',
		create: `CREATE TABLE watched_extras (source_id TEXT PRIMARY KEY, watched_at TEXT NOT NULL DEFAULT (datetime('now')))`
	},
	{
		// "Seen all of it?" answered for a finished show (extrasSeen.ts): asked only once.
		key: 'extrasAnswered',
		table: 'extras_answered',
		create: `CREATE TABLE extras_answered (entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE, answered_at TEXT NOT NULL)`
	},
	{
		key: 'skippedTitles',
		table: 'skipped_titles',
		create: `CREATE TABLE skipped_titles (item_key TEXT PRIMARY KEY, skipped_at TEXT NOT NULL DEFAULT (datetime('now')))`
	},
	{
		key: 'myLists',
		table: 'my_lists',
		create: `CREATE TABLE my_lists (
			id TEXT PRIMARY KEY, profile INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '',
			ranked INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
		)`
	},
	{
		key: 'myListTitles',
		table: 'my_list_titles',
		create: `CREATE TABLE my_list_titles (
			list TEXT NOT NULL, profile INTEGER NOT NULL DEFAULT 0, key TEXT NOT NULL, title TEXT NOT NULL,
			year TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'movie', poster TEXT NOT NULL DEFAULT '',
			place INTEGER NOT NULL, added_at INTEGER NOT NULL,
			PRIMARY KEY (list, key)
		)`
	},
	{
		key: 'liveSaved',
		table: 'live_saved',
		create: `CREATE TABLE live_saved (
			profile INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, data TEXT,
			saved_at TEXT NOT NULL DEFAULT (datetime('now')),
			PRIMARY KEY (profile, kind, key)
		)`
	},
	{
		key: 'mangaProgress',
		table: 'manga_progress',
		create: `CREATE TABLE manga_progress (
			profile INTEGER NOT NULL, series TEXT NOT NULL, chapter TEXT NOT NULL, source TEXT NOT NULL, edition TEXT NOT NULL,
			page INTEGER NOT NULL, finished INTEGER NOT NULL, updated_at INTEGER NOT NULL,
			PRIMARY KEY (profile, series, chapter)
		)`
	},
	{
		key: 'mangaProgressArt',
		table: 'manga_progress_art',
		create: `CREATE TABLE manga_progress_art (
			profile INTEGER NOT NULL, series TEXT NOT NULL, chapter TEXT NOT NULL,
			title TEXT NOT NULL, cover TEXT, label TEXT, page_count INTEGER, metadata INTEGER,
			PRIMARY KEY (profile, series, chapter)
		)`
	},
	{
		key: 'mangaAdded',
		table: 'manga_added',
		create: `CREATE TABLE manga_added (
			profile INTEGER NOT NULL, series TEXT NOT NULL, title TEXT NOT NULL,
			cover TEXT, metadata INTEGER, status TEXT NOT NULL, added_at INTEGER NOT NULL,
			PRIMARY KEY (profile, series)
		)`
	},
	{
		key: 'mangaReadingOff',
		table: 'manga_reading_off',
		create: `CREATE TABLE manga_reading_off (profile INTEGER NOT NULL, name TEXT NOT NULL, off_at INTEGER NOT NULL, PRIMARY KEY (profile, name))`
	},
	{
		// Comments written while this Catalog wasn't online (api/comments): kept nowhere else.
		key: 'localComments',
		table: 'local_comments',
		create: `CREATE TABLE local_comments (
			id INTEGER PRIMARY KEY AUTOINCREMENT, tkey TEXT NOT NULL, parent_id INTEGER, profile INTEGER NOT NULL DEFAULT 0,
			name TEXT NOT NULL, body TEXT NOT NULL, rating REAL, spoiler INTEGER NOT NULL DEFAULT 0,
			at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0
		)`
	},
	{
		key: 'localCommentVotes',
		table: 'local_comment_votes',
		create: `CREATE TABLE local_comment_votes (comment_id INTEGER NOT NULL, profile INTEGER NOT NULL, PRIMARY KEY (comment_id, profile))`
	},
	{
		// Lists friends sent as a file (Shared with you).
		key: 'sharedCatalogs',
		table: 'shared_catalogs',
		create: `CREATE TABLE shared_catalogs (
			id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, titles_count INTEGER NOT NULL DEFAULT 0,
			data TEXT NOT NULL, imported_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`
	},
	{
		// The profile's own choices kept in watch_order_cache: only these keys, never the lookups.
		key: 'profileChoices',
		table: 'watch_order_cache',
		where: PROFILE_CHOICE_WHERE,
		create: `CREATE TABLE watch_order_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, saved_at INTEGER NOT NULL)`
	},
	{
		// Which one-time fixes this library has had (db/index.ts), so they don't run again on what's restored.
		key: 'oneTimeFixes',
		table: 'one_time_fixes',
		create: `CREATE TABLE one_time_fixes (name TEXT PRIMARY KEY, done_at TEXT NOT NULL)`
	}
];

type Reader = { prepare(sql: string): { all(): unknown[] } };

/** A table's rows for the backup, with the columns this library has: none if it's too old to have the table. */
export function backupRows(db: Reader, { table, skip = [], where }: BackupTable): Record<string, unknown>[] {
	const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
		.map((column) => column.name)
		.filter((name) => !skip.includes(name));
	if (!columns.length) return [];
	// (Quoted: SQLite reads a bare current_time as the time of day.)
	const rows = db.prepare(`SELECT ${columns.map((name) => `"${name}"`).join(', ')} FROM ${table}${where ? ` WHERE ${where}` : ''}`).all() as Record<string, unknown>[];
	return rows.map((row) => ({ ...row }));
}
