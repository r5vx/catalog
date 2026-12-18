-- Catalog's meeting point (cloud/README.md). Applied with:
--   npx wrangler d1 execute catalog-meeting --remote --file cloud/schema.sql
-- Every statement can be run again safely.

-- One Catalog on one computer. Its key is never kept, only its SHA-256.
CREATE TABLE IF NOT EXISTS houses (
	id TEXT PRIMARY KEY,
	key_hash TEXT NOT NULL,
	name TEXT NOT NULL DEFAULT '',
	created INTEGER NOT NULL,
	seen INTEGER NOT NULL
);

-- One person, on however many computers. google_sub is Google's own id for them, when they signed in that way.
CREATE TABLE IF NOT EXISTS accounts (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL DEFAULT '',
	google_sub TEXT UNIQUE,
	email TEXT,
	rev INTEGER NOT NULL DEFAULT 0,
	created INTEGER NOT NULL
);

-- A profile of a house is one account.
CREATE TABLE IF NOT EXISTS members (
	house TEXT NOT NULL,
	profile INTEGER NOT NULL,
	account TEXT NOT NULL,
	PRIMARY KEY (house, profile)
);
CREATE INDEX IF NOT EXISTS members_account ON members (account);

-- Short codes that are used once: "link" joins a computer to an account, "friend" makes two accounts friends,
-- "google" is a Google sign-in under way (code = its state).
CREATE TABLE IF NOT EXISTS codes (
	code TEXT PRIMARY KEY,
	kind TEXT NOT NULL,
	account TEXT NOT NULL,
	house TEXT NOT NULL DEFAULT '',
	profile INTEGER NOT NULL DEFAULT 0,
	expires INTEGER NOT NULL
);

-- Each person's own friend code, the same for good (owner, 2026-11-15: "like how destiny 2 has
-- join codes that stay the same"). A new one only when they ask for it.
CREATE TABLE IF NOT EXISTS friend_codes (
	account TEXT PRIMARY KEY,
	code TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS friends (
	a TEXT NOT NULL,
	b TEXT NOT NULL,
	since INTEGER NOT NULL,
	PRIMARY KEY (a, b)
);

-- What someone is watching right now (only while they share it).
CREATE TABLE IF NOT EXISTS presence (
	account TEXT PRIMARY KEY,
	what TEXT NOT NULL,
	at INTEGER NOT NULL
);

-- The status someone picked beside My profile (online, away, dnd, invisible) and when they last used
-- Catalog (sent every couple of minutes while they do). The worker also makes this table itself.
CREATE TABLE IF NOT EXISTS status (
	account TEXT PRIMARY KEY,
	status TEXT NOT NULL,
	seen INTEGER NOT NULL
);

-- What someone has watched, for "friends who've seen this" (only while they share it).
CREATE TABLE IF NOT EXISTS seen (
	account TEXT NOT NULL,
	tkey TEXT NOT NULL,
	title TEXT NOT NULL DEFAULT '',
	rating REAL,
	PRIMARY KEY (account, tkey)
);
CREATE INDEX IF NOT EXISTS seen_key ON seen (tkey);

-- What an account watched lately, for its friends' feed: its newest 20 (a JSON list), replaced whole
-- each time it's sent. Each Catalog sends its own: the title, when, and the rating given.
CREATE TABLE IF NOT EXISTS activity (
	account TEXT PRIMARY KEY,
	items TEXT NOT NULL,
	updated INTEGER NOT NULL
);

-- Asked to be friends: by friend code, or from someone a friend knows (a friend's friend), until answered.
CREATE TABLE IF NOT EXISTS friend_requests (
	from_account TEXT NOT NULL,
	to_account TEXT NOT NULL,
	at INTEGER NOT NULL,
	PRIMARY KEY (from_account, to_account)
);
CREATE INDEX IF NOT EXISTS friend_requests_to ON friend_requests (to_account);

-- More about each watched title, for a friend's library and profile: year, film or show, poster,
-- status. Sent with `seen`; a row may be missing (older Catalogs only sent the title).
CREATE TABLE IF NOT EXISTS seen_info (
	account TEXT NOT NULL,
	tkey TEXT NOT NULL,
	year TEXT NOT NULL DEFAULT '',
	type TEXT NOT NULL DEFAULT '',
	poster TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (account, tkey)
);

-- What a person says about themselves on their profile: a line or two, up to eight favorites
-- (a JSON list), and a color.
CREATE TABLE IF NOT EXISTS profiles (
	account TEXT PRIMARY KEY,
	bio TEXT NOT NULL DEFAULT '',
	favorites TEXT NOT NULL DEFAULT '[]',
	color TEXT NOT NULL DEFAULT '',
	updated INTEGER NOT NULL
);

-- What a person keeps from their friends (2026-11-15): their profile (watched, favorites, library)
-- and who their friends are (also not offered as "people you may know" through them).
CREATE TABLE IF NOT EXISTS privacy (
  account TEXT PRIMARY KEY,
  hide_profile INTEGER NOT NULL DEFAULT 0,
  hide_friends INTEGER NOT NULL DEFAULT 0
);

-- How a profile looks (2026-11-15): the name's style (a JSON { font, effect, colors }) and a picture
-- across the top (a data: address, at most ~520 KB; banner_rev changes with each new one, 0 = none).
CREATE TABLE IF NOT EXISTS looks (
	account TEXT PRIMARY KEY,
	name_style TEXT NOT NULL DEFAULT '',
	banner TEXT,
	banner_rev INTEGER NOT NULL DEFAULT 0
);

-- Messages: a whisper to one friend (to_account), or a line in a watch-together room (room).
CREATE TABLE IF NOT EXISTS messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	from_account TEXT NOT NULL,
	to_account TEXT NOT NULL DEFAULT '',
	room TEXT NOT NULL DEFAULT '',
	body TEXT NOT NULL,
	at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_to ON messages (to_account, id);
CREATE INDEX IF NOT EXISTS messages_from ON messages (from_account, id);
CREATE INDEX IF NOT EXISTS messages_room ON messages (room, id);

-- The newest whisper from `other` that `account` has read.
CREATE TABLE IF NOT EXISTS message_reads (
	account TEXT NOT NULL,
	other TEXT NOT NULL,
	last INTEGER NOT NULL,
	PRIMARY KEY (account, other)
);

-- Watching together: one room, what's playing and where, and who's in it.
CREATE TABLE IF NOT EXISTS rooms (
	code TEXT PRIMARY KEY,
	host TEXT NOT NULL,
	state TEXT NOT NULL,
	rev INTEGER NOT NULL DEFAULT 0,
	updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_members (
	code TEXT NOT NULL,
	account TEXT NOT NULL,
	name TEXT NOT NULL DEFAULT '',
	at INTEGER NOT NULL,
	PRIMARY KEY (code, account)
);

-- Problem reports a Catalog sent by itself.
CREATE TABLE IF NOT EXISTS reports (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	house TEXT NOT NULL,
	house_name TEXT NOT NULL DEFAULT '',
	kind TEXT NOT NULL,
	title TEXT NOT NULL DEFAULT '',
	body TEXT NOT NULL,
	created INTEGER NOT NULL
);

-- Work one house did that every house can use (intro and credit times, subtitle timing, copy sharpness).
CREATE TABLE IF NOT EXISTS shared (
	kind TEXT NOT NULL,
	skey TEXT NOT NULL,
	value TEXT NOT NULL,
	house TEXT NOT NULL,
	updated INTEGER NOT NULL,
	PRIMARY KEY (kind, skey)
);

-- A computer waiting for a TV to find it by a short code.
CREATE TABLE IF NOT EXISTS pairs (
	code TEXT PRIMARY KEY,
	house TEXT NOT NULL,
	what TEXT NOT NULL,
	expires INTEGER NOT NULL
);

-- An account's library and progress, kept in step between its computers. Newest change wins.
CREATE TABLE IF NOT EXISTS sync_rows (
	account TEXT NOT NULL,
	kind TEXT NOT NULL,
	skey TEXT NOT NULL,
	value TEXT NOT NULL,
	updated INTEGER NOT NULL,
	rev INTEGER NOT NULL,
	PRIMARY KEY (account, kind, skey)
);
CREATE INDEX IF NOT EXISTS sync_rev ON sync_rows (account, rev);

-- How many times an address tried something limited today (new houses, pairing codes).
CREATE TABLE IF NOT EXISTS tries (
	who TEXT NOT NULL,
	day TEXT NOT NULL,
	n INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (who, day)
);

-- An account's picture (Settings → Profile): a small square image as a data address. `rev` goes up
-- with each new one, so a Catalog knows when to fetch it again.
CREATE TABLE IF NOT EXISTS avatars (
	account TEXT PRIMARY KEY,
	image TEXT NOT NULL,
	rev INTEGER NOT NULL DEFAULT 1
);

-- Requests and database rows read and written, per day (UTC), for the owner's look at the free
-- plan's limits (Settings → Online in the owner's Catalog). The worker makes it itself if missing.
CREATE TABLE IF NOT EXISTS usage (
	day TEXT PRIMARY KEY,
	requests INTEGER NOT NULL DEFAULT 0,
	rows_read INTEGER NOT NULL DEFAULT 0,
	rows_written INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS usage_features (
	day TEXT PRIMARY KEY,
	counts TEXT NOT NULL
);

-- The games' best streaks (Games page leaderboard), per account and board: the game, its level or
-- genre, and how it was answered ("anisong|easy|choice", "freeze-day"). The worker also makes it itself.
CREATE TABLE IF NOT EXISTS game_bests (
	account TEXT NOT NULL,
	board TEXT NOT NULL,
	best INTEGER NOT NULL,
	at INTEGER NOT NULL,
	PRIMARY KEY (account, board)
);

-- A profile's extra numbers (Catalog 4.15; the worker also makes this itself).
CREATE TABLE IF NOT EXISTS profile_stats (account TEXT PRIMARY KEY, stats TEXT NOT NULL, updated INTEGER NOT NULL);

-- People's own lists that a friend can see (Catalog 4.16.1; the worker also makes these itself).
-- `items`: its titles in order (a JSON list). `rev`: changes with what's in it. `open`: all their
-- friends see it. `list_guests`: the friends one was sent to, who see it whether it's open or not.
CREATE TABLE IF NOT EXISTS list_guests (
	account TEXT NOT NULL,
	list TEXT NOT NULL,
	guest TEXT NOT NULL,
	at INTEGER NOT NULL,
	PRIMARY KEY (account, list, guest)
);
CREATE TABLE IF NOT EXISTS lists (
	account TEXT NOT NULL,
	id TEXT NOT NULL,
	name TEXT NOT NULL,
	about TEXT NOT NULL DEFAULT '',
	ranked INTEGER NOT NULL DEFAULT 0,
	open INTEGER NOT NULL DEFAULT 1,
	count INTEGER NOT NULL DEFAULT 0,
	posters TEXT NOT NULL DEFAULT '[]',
	items TEXT NOT NULL,
	rev TEXT NOT NULL,
	updated INTEGER NOT NULL,
	PRIMARY KEY (account, id)
);

-- The background and picture logo in someone's look, for friends' "Try their look" (Catalog 4.15;
-- the worker also makes this itself). `image` is a data: address, `rev` the time it went up.
CREATE TABLE IF NOT EXISTS look_pictures (account TEXT NOT NULL, kind TEXT NOT NULL, image TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (account, kind));
