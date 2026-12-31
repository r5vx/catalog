import { DatabaseSync } from 'node:sqlite';
import { slimSubtitle } from '../subtitleFonts';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { WATCHED_SQL } from '$lib/constants';
import { searchKey } from '$lib/searchKey';

/**
 * SQLite is built into Node itself, so this app has no database driver to
 * install, compile, or keep up to date. Your entire library is one file.
 *
 * It lives in the same place whether you open the Catalog app or run
 * `npm run dev`, so there's only ever one library to think about (and only one
 * file to back up). On Windows that's %APPDATA%\Catalog\library.db.
 */
function defaultDbPath(): string {
	const base =
		process.env.APPDATA ??
		(process.platform === 'darwin'
			? join(homedir(), 'Library', 'Application Support')
			: join(homedir(), '.local', 'share'));

	return join(base, 'Catalog', 'library.db');
}

export const dbPath = process.env.CATALOG_DB || defaultDbPath();

/** The folder holding your library, your settings, and your backups. */
export const dataDir = dirname(dbPath);

mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
// For searching: "les miserables" finds Les Misérables (src/lib/searchKey.ts).
db.function('search_key', { deterministic: true }, (text) => searchKey(text === null ? '' : String(text)));

db.exec(`
	CREATE TABLE IF NOT EXISTS categories (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		slug TEXT NOT NULL UNIQUE,
		emoji TEXT NOT NULL DEFAULT '📁',
		sort_order INTEGER NOT NULL DEFAULT 0
	);

	CREATE TABLE IF NOT EXISTS entries (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
		title TEXT NOT NULL,
		year INTEGER,
		status TEXT NOT NULL DEFAULT 'completed',
		rating REAL,
		rewatches INTEGER NOT NULL DEFAULT 0,
		favorite INTEGER NOT NULL DEFAULT 0,
		notes TEXT NOT NULL DEFAULT '',
		started_on TEXT,
		finished_on TEXT,
		poster_url TEXT,
		overview TEXT,
		source TEXT NOT NULL DEFAULT 'manual',
		source_id TEXT,
		runtime_minutes INTEGER,
		episodes_total INTEGER,
		episodes_watched INTEGER,
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	);

	CREATE INDEX IF NOT EXISTS entries_category_idx ON entries(category_id);
	CREATE INDEX IF NOT EXISTS entries_title_idx    ON entries(title);
	CREATE INDEX IF NOT EXISTS entries_status_idx   ON entries(status);

	CREATE TABLE IF NOT EXISTS notes (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		title TEXT NOT NULL DEFAULT 'Untitled',
		body TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS tags (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE,
		-- genre / studio / director / franchise, so the filter can group them
		kind TEXT NOT NULL DEFAULT 'other'
	);

	-- Who appears in what. Normalised so "everything with this actor" is one
	-- lookup rather than a scan through every entry.
	CREATE TABLE IF NOT EXISTS people (
		id        INTEGER PRIMARY KEY AUTOINCREMENT,
		source_id TEXT NOT NULL UNIQUE,
		name      TEXT NOT NULL,
		photo     TEXT
	);

	CREATE TABLE IF NOT EXISTS entry_cast (
		entry_id  INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
		person_id INTEGER NOT NULL REFERENCES people(id)  ON DELETE CASCADE,
		character TEXT,
		ord       INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (entry_id, person_id)
	);

	CREATE INDEX IF NOT EXISTS entry_cast_person_idx ON entry_cast(person_id);
	CREATE INDEX IF NOT EXISTS people_name_idx ON people(name);

	CREATE TABLE IF NOT EXISTS entry_tags (
		entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
		tag_id   INTEGER NOT NULL REFERENCES tags(id)    ON DELETE CASCADE,
		PRIMARY KEY (entry_id, tag_id)
	);
`);

// Three starter categories on a brand new library. They're ordinary rows —
// delete them, rename them, or add your own.
const { count } = db.prepare('SELECT COUNT(*) AS count FROM categories').get() as {
	count: number;
};

if (count === 0) {
	const insert = db.prepare(
		'INSERT INTO categories (name, slug, emoji, sort_order) VALUES (?, ?, ?, ?)'
	);
	insert.run('Movies', 'movies', '\u{1F3AC}', 0);
	insert.run('TV Shows', 'tv', '\u{1F4FA}', 1);
	insert.run('Anime', 'anime', '\u{1F338}', 2);
}

/**
 * Columns added after the first version. SQLite has no "ADD COLUMN IF NOT
 * EXISTS", so we check what's there and add what's missing. Safe to re-run.
 */
const existing = new Set(
	(db.prepare('PRAGMA table_info(entries)').all() as { name: string }[]).map((c) => c.name)
);

const laterColumns: Record<string, string> = {
	// What everyone else scored it out of 10, so you can sort by that as well as
	// by your own rating.
	external_rating: 'REAL',
	external_votes: 'INTEGER',
	// How far into a series you got: "(S1E23)" in an imported list.
	last_season: 'INTEGER',
	last_episode: 'INTEGER',
	// Scores from everywhere else, fetched from OMDb and kept so the page can
	// show them instantly. `scores_checked_at` is what stops us asking again
	// for something we looked up last week.
	imdb_id: 'TEXT',
	imdb_rating: 'REAL',
	imdb_votes: 'INTEGER',
	rt_score: 'INTEGER',
	metascore: 'INTEGER',
	content_rating: 'TEXT',
	awards: 'TEXT',
	box_office: 'INTEGER',
	scores_checked_at: 'TEXT',
	// When the detail endpoint was last asked about this title. Some things
	// genuinely have no runtime and no synopsis to give — a stamp is the only
	// way to tell those apart from the ones nobody has looked up yet.
	details_checked_at: 'TEXT',
	// Where you can stream it, as JSON, with the date it was fetched. Cached
	// because availability moves slowly and the page shouldn't wait on it.
	providers: 'TEXT',
	providers_checked_at: 'TEXT',
	// Its other names, one per line ("Dungeon Meshi" for Delicious in Dungeon), so searching
	// finds it either way. NULL until asked (src/lib/server/otherNames.ts).
	other_titles: 'TEXT',
	// When it was last finished (or started again), set by the triggers below. Not updated_at:
	// changing a rating moves that, and friends saw a re-rated film as just watched (owner, 2026-11-16).
	watched_at: 'TEXT',
	// Movie rewatch number → local completion day. Older counts have no dated events.
	rewatch_dates: 'TEXT'
};

for (const [name, type] of Object.entries(laterColumns)) {
	if (!existing.has(name)) db.exec(`ALTER TABLE entries ADD COLUMN ${name} ${type}`);
}

// Finding a title by its TMDB number, and the titles with a tag: each read the whole table before (20 search
// results in a library of 3,800 titles took 16 ms, now 0.1).
db.exec(`
	CREATE INDEX IF NOT EXISTS entries_source_idx ON entries(source, source_id);
	CREATE INDEX IF NOT EXISTS entry_tags_tag_idx ON entry_tags(tag_id);
`);

// Notes can be locked behind the PIN, one by one.
const noteColumns = new Set(
	(db.prepare('PRAGMA table_info(notes)').all() as { name: string }[]).map((c) => c.name)
);
if (!noteColumns.has('locked')) {
	db.exec('ALTER TABLE notes ADD COLUMN locked INTEGER NOT NULL DEFAULT 0');
}

// Deleting a note moves it to Recently deleted for 7 days instead of erasing it.
if (!noteColumns.has('deleted_at')) {
	db.exec('ALTER TABLE notes ADD COLUMN deleted_at TEXT');
}

// Pinned notes stay at the top of the list, whatever the sort.
if (!noteColumns.has('pinned')) {
	db.exec('ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
}

// Tags for notes ("School", "Work"…). Separate from the library's tags, which are genres.
db.exec(`
	CREATE TABLE IF NOT EXISTS note_tags (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL UNIQUE COLLATE NOCASE
	);
	CREATE TABLE IF NOT EXISTS note_tag_links (
		note_id INTEGER NOT NULL,
		tag_id INTEGER NOT NULL,
		PRIMARY KEY (note_id, tag_id)
	);
`);

// Earlier versions of each note, so a page wiped by accident can be brought back.
db.exec(`
	CREATE TABLE IF NOT EXISTS note_versions (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		note_id INTEGER NOT NULL,
		title TEXT NOT NULL,
		body TEXT NOT NULL,
		saved_at TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS note_versions_note_idx ON note_versions(note_id, saved_at);
`);

// `tags` predates the kind column, so add it to an existing table too.
const tagColumns = new Set(
	(db.prepare('PRAGMA table_info(tags)').all() as { name: string }[]).map((c) => c.name)
);
if (!tagColumns.has('kind')) {
	db.exec("ALTER TABLE tags ADD COLUMN kind TEXT NOT NULL DEFAULT 'other'");
}

db.exec(`
	CREATE TABLE IF NOT EXISTS watch_progress (
		title TEXT NOT NULL,
		type TEXT NOT NULL DEFAULT 'movie',
		season INTEGER NOT NULL DEFAULT 0,
		episode INTEGER NOT NULL DEFAULT 0,
		current_time REAL NOT NULL DEFAULT 0,
		duration REAL NOT NULL DEFAULT 0,
		updated_at TEXT NOT NULL DEFAULT (datetime('now')),
		PRIMARY KEY (title, type, season, episode)
	)
`);

db.exec(`
	CREATE TABLE IF NOT EXISTS shared_catalogs (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		titles_count INTEGER NOT NULL DEFAULT 0,
		data TEXT NOT NULL,
		imported_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);

// Removing a card from Continue Watching hides it here; the episode progress (the green ticks) is kept.
db.exec(`
	CREATE TABLE IF NOT EXISTS continue_hidden (
		title TEXT NOT NULL,
		type TEXT NOT NULL,
		hidden_at TEXT NOT NULL DEFAULT (datetime('now')),
		PRIMARY KEY (title, type)
	)
`);

// Something on your watchlist that you then start or finish counts as newly added, so it
// comes up at the top of "Recently added" rather than wherever it was put on the list.
db.exec(`
	CREATE TRIGGER IF NOT EXISTS planned_to_watched
	AFTER UPDATE OF status ON entries
	WHEN OLD.status = 'planned' AND NEW.status IN ('completed', 'watching', 'rewatching', 'caught_up')
	BEGIN
		UPDATE entries SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
	END
`);

// A title taken out takes its cast list along. The table says so itself (ON DELETE CASCADE), but not in a library
// an older scripts/restore.mjs or tag-library.mjs made: in one, 229 rows of titles long gone still counted in a
// search for people (2026-12-14).
db.exec(`
	CREATE TRIGGER IF NOT EXISTS entry_cast_goes_along
	AFTER DELETE ON entries
	BEGIN
		DELETE FROM entry_cast WHERE entry_id = OLD.id;
	END;
	DELETE FROM entry_cast WHERE entry_id NOT IN (SELECT id FROM entries);
`);

// Finishing something (or starting a rewatch) stamps when: friends' "watched lately" goes by this.
db.exec(`
	CREATE TRIGGER IF NOT EXISTS entries_watched_on_update
	AFTER UPDATE OF status ON entries
	WHEN NEW.status IN ${WATCHED_SQL} AND OLD.status IS NOT NEW.status
	BEGIN
		UPDATE entries SET watched_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
	END
`);
db.exec(`
	CREATE TRIGGER IF NOT EXISTS entries_watched_on_rewatch
	AFTER UPDATE OF rewatches ON entries
	WHEN NEW.rewatches > OLD.rewatches
	BEGIN
		UPDATE entries SET watched_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
	END
`);
db.exec(`
	CREATE TRIGGER IF NOT EXISTS entries_watched_on_insert
	AFTER INSERT ON entries
	WHEN NEW.status IN ${WATCHED_SQL}
	BEGIN
		UPDATE entries SET watched_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
	END
`);

// Watch orders you've added: a hand-made list ("mcu") or a TMDB film collection ("collection-10").
db.exec(`
	CREATE TABLE IF NOT EXISTS my_watch_orders (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		added_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);

// Your own lists (src/lib/server/myLists.ts), each profile's own. A deleted list keeps its row
// (deleted_at) and none of its titles, so the person's other computer hears it's gone.
db.exec(`
	CREATE TABLE IF NOT EXISTS my_lists (
		id TEXT PRIMARY KEY,
		profile INTEGER NOT NULL DEFAULT 0,
		name TEXT NOT NULL,
		about TEXT NOT NULL DEFAULT '',
		ranked INTEGER NOT NULL DEFAULT 0,
		shared INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		deleted_at INTEGER
	);
	CREATE TABLE IF NOT EXISTS my_list_titles (
		list TEXT NOT NULL,
		profile INTEGER NOT NULL DEFAULT 0,
		key TEXT NOT NULL,
		title TEXT NOT NULL,
		year TEXT NOT NULL DEFAULT '',
		type TEXT NOT NULL DEFAULT 'movie',
		poster TEXT NOT NULL DEFAULT '',
		place INTEGER NOT NULL,
		added_at INTEGER NOT NULL,
		PRIMARY KEY (list, key)
	)
`);

// What TMDB said about each watch-order title and film series, so opening a watch order
// doesn't wait on a hundred lookups every time the app starts. JSON, keyed by lookup.
db.exec(`
	CREATE TABLE IF NOT EXISTS watch_order_cache (
		key TEXT PRIMARY KEY,
		value TEXT NOT NULL,
		saved_at INTEGER NOT NULL
	)
`);

// Watch-order extras (Marvel One-Shots and the like) you've seen. Kept out of the library
// on purpose, so a five-minute short doesn't turn up under Movies. Keyed by "movie:76122".
db.exec(`
	CREATE TABLE IF NOT EXISTS watched_extras (
		source_id TEXT PRIMARY KEY,
		watched_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);

// Finished shows whose "Seen all of it?" was answered (src/lib/server/extrasSeen.ts): not asked again.
db.exec(`
	CREATE TABLE IF NOT EXISTS extras_answered (
		entry_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
		answered_at TEXT NOT NULL
	)
`);

// Subtitle files kept on this PC for a show you're watching, so they load instantly and don't
// depend on the site staying up. Cleared once the show is finished, unwatched for a week, or
// taken off Continue Watching (forgetFinishedSubtitles). A few dozen KB each.
db.exec(`
	CREATE TABLE IF NOT EXISTS saved_subtitles (
		url TEXT PRIMARY KEY,
		show TEXT NOT NULL,
		content TEXT NOT NULL,
		saved_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);
db.exec('CREATE INDEX IF NOT EXISTS saved_subtitles_show ON saved_subtitles (show)');

// Watch-list titles you've chosen to skip: no longer "up next", and not counted. Keyed like
// the list items, "movie:1726:1" (type, TMDB id, season).
db.exec(`
	CREATE TABLE IF NOT EXISTS skipped_titles (
		item_key TEXT PRIMARY KEY,
		skipped_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);

// Which AniList entry is the first season of the show an entry belongs to (itself, if none).
db.exec(`
	CREATE TABLE IF NOT EXISTS anime_roots (
		id INTEGER PRIMARY KEY,
		root INTEGER NOT NULL,
		checked_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);

// Fixes that should run once on an existing library, by name.
db.exec('CREATE TABLE IF NOT EXISTS one_time_fixes (name TEXT PRIMARY KEY, done_at TEXT NOT NULL)');
function once(name: string, fix: () => void): void {
	if (db.prepare('SELECT 1 FROM one_time_fixes WHERE name = ?').get(name)) return;
	fix();
	db.prepare("INSERT INTO one_time_fixes (name, done_at) VALUES (?, datetime('now'))").run(name);
}

// Shows are now also grouped the way TMDB groups them (JoJo's parts are one show), so the
// saved groupings from before need working out again.
once('anime-roots-tmdb-seasons', () => db.exec('DELETE FROM anime_roots'));

// Subtitles kept with fonts and drawings inside (32 MB a file for Re:Zero's): those go, then the
// space they took, and any other empty space, is given back (the library was 190 MB, 120 MB of
// it nothing). From then on the file gives space back as things are deleted.
once('subtitles-slimmed', () => {
	const big = db.prepare('SELECT url, content FROM saved_subtitles WHERE length(content) > 500000').all() as { url: string; content: string }[];
	const update = db.prepare('UPDATE saved_subtitles SET content = ? WHERE url = ?');
	for (const row of big) update.run(slimSubtitle(row.content), row.url);
	db.exec('PRAGMA auto_vacuum = INCREMENTAL');
	db.exec('VACUUM');
	db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
});

// Subtitles kept with "unknown character" marks: files saved in an older character set were
// read as UTF-8 before (subtitleText.ts). They go, so the next play fetches and reads them right.
// Watch-list titles found only by a partial name: "The Fantastic Four: First Steps" had picked the
// World Premiere special (TMDB calls the film "The Fantastic 4"). Those are looked up again, once,
// with numbers counted either way and the most-voted partial match (watchOrders.ts).
// Again after 2026-11-19: TMDB's search never returned the film itself for that name, so the
// lookup now also asks with the numbers swapped ("Four" → "4").
const partialNamesAgain = () => {
	const plain = (title: string) =>
		title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	const rows = db.prepare("SELECT key, value FROM watch_order_cache WHERE key LIKE 'title|%'").all() as { key: string; value: string }[];
	const remove = db.prepare('DELETE FROM watch_order_cache WHERE key = ?');
	for (const row of rows) {
		try {
			const found = JSON.parse(row.value) as { title?: string } | null;
			if (found?.title && plain(found.title) !== row.key.split('|')[2]) remove.run(row.key);
		} catch {}
	}
};
once('watch-orders-partial-names', partialNamesAgain);
once('watch-orders-numbers-swapped', partialNamesAgain);

once('subtitles-character-sets', () => db.exec('DELETE FROM saved_subtitles WHERE instr(content, char(65533)) > 0'));
// Sound heard from fragmented-MP4 pieces before 2026-11-04 could be 4% short and smeared
// (soundTrack.ts says why), so the talking kept for auto-timing and the intros and credits found
// by sound are worked out again, once. (The skip databases' times aren't touched.)
once('sound-heard-again', () => {
	db.exec("DELETE FROM watch_order_cache WHERE key LIKE 'skip-found|%' OR key LIKE 'word-timing|%'");
	const previews = join(dataDir, 'previews');
	try {
		for (const name of readdirSync(previews)) if (/^speech-.*\.bin(\.partial)?$/.test(name)) rmSync(join(previews, name), { force: true });
	} catch {}
});
// Intros and credits found by comparing sound before 2026-12-29 stopped at the first neighbouring
// episode that shared any credits part. On Bleach E143 (KickAssAnime) that was E144's 38 s
// production credit roll at the very end, never trying E142, which shares the 89 s ending song
// and E143's intro (skipMerge.ts betterFound). Worked out again on the next watch.
once('skip-found-better-match', () => db.exec("DELETE FROM watch_order_cache WHERE key LIKE 'skip-found|%'"));
// Talking kept from the player's own downloads (copies kept by share key: "speech-c…") could hold
// the episode before's sound after Next Episode, until 2026-11-19 (WatchPlayer's episodeKey). Those
// are heard again as they play; Showbox's own sound tracks (kept by file number) weren't affected.
once('sound-heard-episodes-mixed', () => {
	const previews = join(dataDir, 'previews');
	try {
		for (const name of readdirSync(previews)) if (/^speech-c[0-9a-f]+-.*\.bin(\.partial)?$/.test(name)) rmSync(join(previews, name), { force: true });
	} catch {}
});

// 4.19.0 (2026-12-22) started anime in the English dub by itself, and after a minute kept that as the language picked
// for the show. Those go, so the show starts in Japanese again (copyChoice.ts); a dub picked by hand is kept from now on.
once('dub-kept-by-itself', () => db.exec("DELETE FROM watch_order_cache WHERE key LIKE 'show-audio|%' AND value = '\"English\"' AND saved_at >= 1797973641000"));

// Which Showbox entry a title opened as, so the slow search is skipped after a restart.
db.exec(`
	CREATE TABLE IF NOT EXISTS showbox_matches (
		lookup TEXT PRIMARY KEY,
		showbox_id INTEGER NOT NULL,
		title TEXT NOT NULL,
		type TEXT NOT NULL,
		poster_url TEXT NOT NULL DEFAULT '',
		share_key TEXT NOT NULL,
		start_season INTEGER NOT NULL DEFAULT 0,
		saved_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);

try { db.exec("ALTER TABLE watch_progress ADD COLUMN sub_url TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE watch_progress ADD COLUMN sub_delay REAL NOT NULL DEFAULT 0"); } catch {}
try { db.exec("ALTER TABLE watch_progress ADD COLUMN sub_file_name TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE watch_progress ADD COLUMN poster_url TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE watch_progress ADD COLUMN share_key TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE watch_progress ADD COLUMN fid INTEGER NOT NULL DEFAULT 0"); } catch {}

// Who's watching, on the TV (src/lib/server/profile.ts). Profile 0 is the library's owner and
// has no row until it's given a name; everyone else's list of titles is in profile_titles.
// A deleted profile's number is never given out again, so a TV still set to it can't land in
// someone new's profile.
db.exec(`
	CREATE TABLE IF NOT EXISTS profiles (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		color TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT (datetime('now'))
	)
`);
db.exec(`
	CREATE TABLE IF NOT EXISTS profile_titles (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		profile INTEGER NOT NULL,
		source TEXT NOT NULL,
		source_id TEXT NOT NULL,
		title TEXT NOT NULL,
		year INTEGER,
		category TEXT NOT NULL,
		poster_url TEXT,
		overview TEXT,
		status TEXT NOT NULL,
		last_season INTEGER,
		last_episode INTEGER,
		updated_at TEXT NOT NULL DEFAULT (datetime('now')),
		UNIQUE (profile, source, source_id)
	)
`);

// Watch progress and Continue Watching belong to a profile. The key changes, which SQLite can
// only do by copying into a new table; everything there so far is the owner's (profile 0).
once('progress-per-profile', () => {
	const PROGRESS_COLUMNS = ['title', 'type', 'season', 'episode', '"current_time"', 'duration', 'updated_at', 'sub_url', 'sub_delay', 'sub_file_name', 'poster_url', 'share_key', 'fid'].join(', ');
	db.exec('BEGIN');
	try {
		db.exec(`
			CREATE TABLE watch_progress_new (
				profile INTEGER NOT NULL DEFAULT 0,
				title TEXT NOT NULL,
				type TEXT NOT NULL DEFAULT 'movie',
				season INTEGER NOT NULL DEFAULT 0,
				episode INTEGER NOT NULL DEFAULT 0,
				"current_time" REAL NOT NULL DEFAULT 0,
				duration REAL NOT NULL DEFAULT 0,
				updated_at TEXT NOT NULL DEFAULT (datetime('now')),
				sub_url TEXT NOT NULL DEFAULT '',
				sub_delay REAL NOT NULL DEFAULT 0,
				sub_file_name TEXT NOT NULL DEFAULT '',
				poster_url TEXT NOT NULL DEFAULT '',
				share_key TEXT NOT NULL DEFAULT '',
				fid INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (profile, title, type, season, episode)
			)
		`);
		db.exec(`INSERT INTO watch_progress_new (${PROGRESS_COLUMNS}) SELECT ${PROGRESS_COLUMNS} FROM watch_progress`);
		db.exec('DROP TABLE watch_progress');
		db.exec('ALTER TABLE watch_progress_new RENAME TO watch_progress');

		db.exec(`
			CREATE TABLE continue_hidden_new (
				profile INTEGER NOT NULL DEFAULT 0,
				title TEXT NOT NULL,
				type TEXT NOT NULL,
				hidden_at TEXT NOT NULL DEFAULT (datetime('now')),
				PRIMARY KEY (profile, title, type)
			)
		`);
		db.exec('INSERT INTO continue_hidden_new (title, type, hidden_at) SELECT title, type, hidden_at FROM continue_hidden');
		db.exec('DROP TABLE continue_hidden');
		db.exec('ALTER TABLE continue_hidden_new RENAME TO continue_hidden');
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
});

// How fast the subtitles run against the video (auto-timing's rate: 0.959 for subtitles made for a
// 25 fps copy), kept with their delay. Only the delay came back on resuming, so Chernobyl E5's were a
// minute and a half out until auto-timing fitted again, and for good on one TV (2026-10-31).
// (After the move to per-profile progress above, so a new library's table gets it too.)
try { db.exec('ALTER TABLE watch_progress ADD COLUMN sub_rate REAL NOT NULL DEFAULT 1'); } catch {}
// The delay was set by hand (the player's Timing buttons): auto-timing leaves it alone when it's
// opened again (owner, 2026-11-16).
try { db.exec('ALTER TABLE watch_progress ADD COLUMN sub_by_hand INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE watch_progress ADD COLUMN tmdb_id INTEGER NOT NULL DEFAULT 0'); } catch {}
try { db.exec("ALTER TABLE watch_progress ADD COLUMN release_year TEXT NOT NULL DEFAULT ''"); } catch {}
// Being watched another time: 1 from when its turn comes until it's been seen to the end again. (Its old place stays
// until it plays, so it stays ticked; Continue Watching took that for where it was, "100% · 0m left".)
try { db.exec('ALTER TABLE watch_progress ADD COLUMN again INTEGER NOT NULL DEFAULT 0'); } catch {}

db.exec(`CREATE TABLE IF NOT EXISTS sync_conflicts (
	id INTEGER PRIMARY KEY,
	profile INTEGER NOT NULL,
	at INTEGER NOT NULL,
	title TEXT NOT NULL,
	field TEXT NOT NULL,
	local TEXT NOT NULL,
	remote TEXT NOT NULL,
	winner TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sync_conflicts_profile ON sync_conflicts (profile, id DESC);`);

/**
 * Shows someone has watched to the last episode there was to play (src/lib/server/newEpisodes.ts).
 * They leave Continue Watching, and come back with a "New" mark when a later episode can be
 * played. `known_*`: the last episode that could be played when last looked (NULL: not looked yet,
 * so nothing found on the first look counts as new). `new_*`: the first new one, once found.
 */
db.exec(`
	CREATE TABLE IF NOT EXISTS caught_up (
		profile INTEGER NOT NULL,
		title TEXT NOT NULL,
		year TEXT NOT NULL DEFAULT '',
		season INTEGER NOT NULL,
		episode INTEGER NOT NULL,
		known_season INTEGER,
		known_episode INTEGER,
		finished_at TEXT NOT NULL DEFAULT (datetime('now')),
		new_season INTEGER,
		new_episode INTEGER,
		found_at TEXT,
		dismissed INTEGER NOT NULL DEFAULT 0,
		checked_at TEXT,
		PRIMARY KEY (profile, title)
	)
`);

// Continue Watching used to drop a show marked completed once its latest episode was 90% in —
// Re:Zero vanished at 25:00 of 27:29 midway through season 2. Now only reaching the last episode
// there is, or Remove, takes a show off. So nothing jumps back on, what that rule was hiding stays
// hidden: watched to the end, it counts as caught up (and gets new-episode checks); left midway, it's
// as if Remove had been pressed (it comes back when played again).
once('continue-not-by-status', () => {
	const hidden = db
		.prepare(`
			SELECT w.profile, w.title, w.season, w.episode, w.updated_at AS updatedAt,
				w.duration > 0 AND CAST(w."current_time" AS REAL) / w.duration >= 0.9 AS finished
			FROM watch_progress w
			WHERE w.type = 'tv' AND w.rowid = (
				SELECT w2.rowid FROM watch_progress w2
				WHERE w2.profile = w.profile AND w2.title = w.title AND w2.type = w.type
				ORDER BY w2.updated_at DESC, w2.season DESC, w2.episode DESC LIMIT 1
			)
			AND EXISTS (
				SELECT 1 FROM (
					SELECT 0 AS profile, title, status, updated_at FROM entries
					UNION ALL SELECT profile, title, status, updated_at FROM profile_titles
				) e
				WHERE e.profile = w.profile AND lower(e.title) = lower(w.title) AND e.status = 'completed'
					AND (w.duration = 0 OR CAST(w."current_time" AS REAL) / w.duration >= 0.9
						OR datetime(w.updated_at) <= datetime(e.updated_at))
			)
		`)
		.all() as { profile: number; title: string; season: number; episode: number; updatedAt: string; finished: number }[];
	const caughtUp = db.prepare('INSERT OR IGNORE INTO caught_up (profile, title, season, episode, finished_at) VALUES (?, ?, ?, ?, ?)');
	const hide = db.prepare(`
		INSERT INTO continue_hidden (profile, title, type, hidden_at) VALUES (?, ?, 'tv', datetime('now'))
		ON CONFLICT (profile, title, type) DO UPDATE SET hidden_at = excluded.hidden_at
	`);
	for (const row of hidden) {
		if (row.finished) caughtUp.run(row.profile, row.title, row.season, row.episode, row.updatedAt);
		else hide.run(row.profile, row.title);
	}
});

/**
 * Live TV's saved channels and games, and the channels watched lately, for each profile
 * (src/routes/api/live). `kind`: 'channel', 'game' or 'recent'; `key`: the channel's number or
 * the game's id. A saved game keeps its details in `data` (as JSON), so it still shows once it's
 * gone from the schedule; it's dropped a few hours after it ends.
 */
db.exec(`
	CREATE TABLE IF NOT EXISTS live_saved (
		profile INTEGER NOT NULL,
		kind TEXT NOT NULL,
		key TEXT NOT NULL,
		name TEXT NOT NULL,
		data TEXT,
		saved_at TEXT NOT NULL DEFAULT (datetime('now')),
		PRIMARY KEY (profile, kind, key)
	)
`);

// TV shows (Jeopardy!, SNL…) became their own kind on Live TV, after some profiles had picked
// their sports: added to those picks once, so the shows aren't hidden from them unasked.
once('live-sports-tv-shows', () => {
	const rows = db.prepare("SELECT profile, data FROM live_saved WHERE kind = 'sports' AND key = 'picked'").all() as { profile: number; data: string | null }[];
	const update = db.prepare("UPDATE live_saved SET data = ? WHERE profile = ? AND kind = 'sports' AND key = 'picked'");
	for (const row of rows) {
		try {
			const picked = JSON.parse(row.data ?? '[]');
			if (Array.isArray(picked) && picked.length && !picked.includes('tv')) update.run(JSON.stringify([...picked, 'tv']), row.profile);
		} catch {}
	}
});

/**
 * Downloads (downloads.ts): films, episodes and replays kept on this computer to watch without
 * the internet, or to save onto a phone. One folder each in downloads/, named by id. `state`:
 * waiting, downloading, finishing (made into one file), done, failed.
 */
db.exec(`
	CREATE TABLE IF NOT EXISTS downloads (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		kind TEXT NOT NULL,
		title TEXT NOT NULL,
		year TEXT NOT NULL DEFAULT '',
		season INTEGER NOT NULL DEFAULT 0,
		episode INTEGER NOT NULL DEFAULT 0,
		episode_name TEXT,
		poster TEXT,
		source TEXT NOT NULL DEFAULT '',
		share_key TEXT,
		fid INTEGER,
		replay_id TEXT,
		replay_version INTEGER,
		height INTEGER NOT NULL DEFAULT 0,
		audio TEXT NOT NULL DEFAULT '',
		has_subtitles INTEGER NOT NULL DEFAULT 0,
		state TEXT NOT NULL DEFAULT 'waiting',
		done_pieces INTEGER NOT NULL DEFAULT 0,
		total_pieces INTEGER NOT NULL DEFAULT 0,
		bytes INTEGER NOT NULL DEFAULT 0,
		estimate INTEGER NOT NULL DEFAULT 0,
		error TEXT,
		place REAL NOT NULL DEFAULT 0,
		duration REAL NOT NULL DEFAULT 0,
		added_at TEXT NOT NULL DEFAULT (datetime('now')),
		finished_at TEXT
	)
`);
// What to ask for its captions with (JSON, downloads.ts CaptionsAsk), from a title's page.
try { db.exec("ALTER TABLE downloads ADD COLUMN captions TEXT NOT NULL DEFAULT ''"); } catch {}

/*
 * Titles taken off a library or a profile's list by hand (Remove), so library sync can take them
 * off the person's other computers too (librarySync.ts). Only TMDB and AniList titles: the others
 * have nothing to match on. Kept 90 days; a title added again later simply wins (it's newer).
 */
db.exec(`
	CREATE TABLE IF NOT EXISTS library_removed (
		profile INTEGER NOT NULL,
		source TEXT NOT NULL,
		source_id TEXT NOT NULL,
		title TEXT NOT NULL DEFAULT '',
		year INTEGER,
		removed_at INTEGER NOT NULL,
		PRIMARY KEY (profile, source, source_id)
	)
`);

// Comments written while this Catalog isn't online (api/comments): kept nowhere else.
db.exec(`
	CREATE TABLE IF NOT EXISTS local_comments (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		tkey TEXT NOT NULL,
		parent_id INTEGER,
		profile INTEGER NOT NULL DEFAULT 0,
		name TEXT NOT NULL,
		body TEXT NOT NULL,
		rating REAL,
		spoiler INTEGER NOT NULL DEFAULT 0,
		at INTEGER NOT NULL,
		deleted INTEGER NOT NULL DEFAULT 0
	);
	CREATE TABLE IF NOT EXISTS local_comment_votes (
		comment_id INTEGER NOT NULL,
		profile INTEGER NOT NULL,
		PRIMARY KEY (comment_id, profile)
	)
`);

/**
 * Runs `work` as one change: all of it is kept, or none. Each write on its own waits for the disk, about fifty
 * times for one title's cast and tags. (Savepoints, so it can be used inside another change too.)
 */
export function together<T>(work: () => T): T {
	db.exec('SAVEPOINT together');
	try {
		const result = work();
		db.exec('RELEASE together');
		return result;
	} catch (error) {
		db.exec('ROLLBACK TO together');
		db.exec('RELEASE together');
		throw error;
	}
}

/**
 * node:sqlite hands back null-prototype objects. SvelteKit needs plain ones to
 * send them to the browser, so every query result goes through here.
 */
export function plain<T>(row: unknown): T {
	return { ...(row as object) } as T;
}

export function plainAll<T>(rows: unknown[]): T[] {
	return rows.map((row) => plain<T>(row));
}

/** SQLite has no boolean type — it stores 0 and 1. */
export const toInt = (value: boolean) => (value ? 1 : 0);
