// node scripts/dev/library-backup-test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_TABLES } from '../../src/lib/server/backupTables.ts';

const dir = mkdtempSync(join(homedir(), '.catalog-library-test-'));
const source = join(dir, 'source.db');
const backups = join(dir, 'backups');
const json = join(backups, 'library.json');
const dest = join(dir, 'restored.db');
const env = { ...process.env, CATALOG_DB: source };
const run = (script, ...args) => spawnSync(process.execPath, [`scripts/${script}.mjs`, ...args], { env, encoding: 'utf8' });
const success = (result) => assert.equal(result.status, 0, result.stderr);
const check = (name, test) => {
	try { test(); console.log(`PASS ${name}`); }
	catch (err) { console.error(`FAIL ${name}: ${err.message}`); process.exitCode = 1; }
};

try {
	const writer = new DatabaseSync(source);
	writer.exec(`
		PRAGMA journal_mode = WAL;
		CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT, slug TEXT);
		CREATE TABLE entries (id INTEGER PRIMARY KEY, category_id INTEGER, title TEXT, created_at TEXT, updated_at TEXT);
		CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT);
		CREATE TABLE entry_tags (entry_id INTEGER, tag_id INTEGER);
		CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT, body TEXT, created_at TEXT, updated_at TEXT);
		CREATE TABLE people (id INTEGER PRIMARY KEY, source_id TEXT, name TEXT);
		CREATE TABLE entry_cast (entry_id INTEGER, person_id INTEGER, ord INTEGER);
		CREATE TABLE note_versions (id INTEGER PRIMARY KEY, note_id INTEGER, title TEXT, body TEXT, saved_at TEXT);
		CREATE TABLE my_watch_orders (id TEXT PRIMARY KEY, name TEXT, added_at TEXT);
		CREATE TABLE settings (key TEXT, value TEXT);
		INSERT INTO categories VALUES (1, 'Films', 'movies');
		INSERT INTO entries VALUES (1, 1, 'Before', '2026-01-01', '2026-01-01');
		INSERT INTO notes VALUES (1, 'A note', 'Current body', '2026-01-01', '2026-01-01');
		INSERT INTO note_versions VALUES (1, 1, 'A note', 'Earlier body', '2026-01-01');
		INSERT INTO my_watch_orders VALUES ('mcu', 'Marvel', '2026-01-01'), ('collection-99', 'Fixture films', '2026-01-02');
		INSERT INTO settings VALUES ('key', 'fixture-only');
		PRAGMA wal_checkpoint(TRUNCATE);
	`);
	for (const { create } of BACKUP_TABLES) writer.exec(create);
	writer.exec(`
		INSERT INTO profiles (id, name, color) VALUES (3, 'Robin', '#5b8def');
		INSERT INTO profile_titles (profile, source, source_id, title, category, status) VALUES (3, 'tmdb', 'tv:1', 'A show', 'tv', 'watching');
		INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, sub_url, share_key)
			VALUES (3, 'A show', 'tv', 1, 2, 61.5, 1400, 'https://example.com/sub?token=fixture-only', 'fixture-only');
		INSERT INTO manga_progress VALUES (0, '["a manga",2018,""]', 'number:12', 'mangadot', 'x', 4, 0, 1765500000000);
		INSERT INTO one_time_fixes VALUES ('progress-per-profile', '2026-01-01');
		INSERT INTO my_lists VALUES ('abcdefgh234567', 0, 'Rainy days', 'For the sofa', 1, 1, 1765500000000, 1765500000001, NULL);
		INSERT INTO my_list_titles VALUES ('abcdefgh234567', 0, 'tmdb:movie:550', 'Fight Club', '1999', 'movie', '', 0, 1765500000000);
		INSERT INTO extras_answered VALUES (1, '2026-01-02');
		INSERT INTO watch_order_cache VALUES ('language-prefs|3', '{"app":"de"}', 1765500000000);
		INSERT INTO watch_order_cache VALUES ('channel-links|9', '{"links":[]}', 1765500000000);
		INSERT INTO watch_order_cache VALUES ('details|tmdb|movie:550', '"fixture-only-lookup"', 1765500000000);
	`);
	const reader = new DatabaseSync(source);
	reader.exec('BEGIN');
	reader.prepare('SELECT * FROM entries').get();
	writer.exec("UPDATE entries SET title = 'Latest commit' WHERE id = 1");
	mkdirSync(join(dir, 'fonts'), { recursive: true });
	const fontBytes = Buffer.from([0, 1, 0, 0, 0, 1]);
	writeFileSync(join(dir, 'fonts', 'custom.ttf'), fontBytes);
	mkdirSync(join(dir, 'media'), { recursive: true });
	const imageBytes = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
	writeFileSync(join(dir, 'media', 'note-image.png'), imageBytes);
	try { success(run('backup')); } finally { reader.close(); writer.close(); }

	const backup = JSON.parse(readFileSync(json, 'utf8'));
	check('database snapshot includes commits still in WAL', () => {
		const snapshots = join(backups, 'snapshots');
		const snapshot = new DatabaseSync(join(snapshots, readdirSync(snapshots)[0]));
		try {
			assert.equal(snapshot.prepare('SELECT title FROM entries').get().title, 'Latest commit');
			assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
		} finally { snapshot.close(); }
	});
	check('readable backup includes note history but not settings', () => {
		assert.equal(backup.entries[0].title, 'Latest commit');
		assert.equal(backup.noteVersions?.[0]?.body, 'Earlier body');
		assert.equal('settings' in backup, false);
	});
	check('custom fonts and note images are included beside the backup', () => {
		assert.deepEqual(readFileSync(join(backups, 'fonts', 'custom.ttf')), fontBytes);
		assert.deepEqual(readFileSync(join(backups, 'media', 'note-image.png')), imageBytes);
	});
	check('extras answered and profile choices are backed up, lookups are not', () => {
		assert.deepEqual(backup.extrasAnswered.map(({ entry_id, answered_at }) => ({ entry_id, answered_at })), [{ entry_id: 1, answered_at: '2026-01-02' }]);
		assert.deepEqual(backup.profileChoices.map(({ key }) => key).sort(), ['channel-links|9', 'language-prefs|3']);
		assert.equal(JSON.stringify(backup).includes('fixture-only-lookup'), false);
		assert.match(readFileSync(join(backups, 'README.md'), 'utf8'), /library\.db-wal.*library\.db-shm/);
	});
	check('a downloaded backup can be previewed and restored without renaming it', () => {
		const download = join(dir, 'catalog-download.json');
		writeFileSync(download, JSON.stringify({ ...backup, entries: [{ ...backup.entries[0], title: 'From download' }] }));
		const target = join(dir, 'from-download.db');
		success(run('restore', '--from', download, '--to', target));
		assert.equal(readdirSync(dir).includes('from-download.db'), false);
		success(run('restore', '--write', '--from', download, '--to', target));
		const restored = new DatabaseSync(target, { readOnly: true });
		try {
			assert.equal(restored.prepare('SELECT title FROM entries').get().title, 'From download');
			assert.equal(restored.prepare('SELECT body FROM note_versions').get().body, 'Earlier body');
		} finally { restored.close(); }
	});
	check('saved franchise watch lists round-trip through JSON in their original order', () => {
		const expected = [
			{ id: 'mcu', name: 'Marvel', added_at: '2026-01-01' },
			{ id: 'collection-99', name: 'Fixture films', added_at: '2026-01-02' }
		];
		assert.deepEqual(backup.watchOrders, expected);
		success(run('restore', '--write', '--to', dest));
		const restored = new DatabaseSync(dest, { readOnly: true });
		try {
			const orders = restored.prepare('SELECT * FROM my_watch_orders ORDER BY added_at').all();
			assert.deepEqual(orders.map(order => ({ ...order })), expected);
		} finally { restored.close(); }
	});
	check("other profiles, progress and manga come back, without the copy and subtitle file they last played with", () => {
		assert.equal(JSON.stringify(backup).includes('fixture-only'), false);
		success(run('restore', '--write', '--to', dest));
		const restored = new DatabaseSync(dest, { readOnly: true });
		try {
			assert.equal(restored.prepare('SELECT name FROM profiles WHERE id = 3').get().name, 'Robin');
			assert.equal(restored.prepare('SELECT title FROM profile_titles WHERE profile = 3').get().title, 'A show');
			const place = restored.prepare('SELECT profile, episode, "current_time" AS at, sub_url FROM watch_progress').get();
			assert.deepEqual({ ...place }, { profile: 3, episode: 2, at: 61.5, sub_url: '' });
			assert.equal(restored.prepare('SELECT page FROM manga_progress').get().page, 4);
			assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM one_time_fixes WHERE name = 'progress-per-profile'").get().n, 1);
			assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM extras_answered').get().n, 1);
			assert.deepEqual(restored.prepare('SELECT key FROM watch_order_cache ORDER BY key').all().map((row) => row.key), ['channel-links|9', 'language-prefs|3']);
		} finally { restored.close(); }
	});
	check('media and fonts beside library.json are copied beside the rebuilt library', () => {
		const moved = join(dir, 'moved', 'library.db');
		success(run('restore', '--write', '--to', moved));
		assert.deepEqual(readFileSync(join(dir, 'moved', 'media', 'note-image.png')), imageBytes);
		assert.deepEqual(readFileSync(join(dir, 'moved', 'fonts', 'custom.ttf')), fontBytes);
	});
	check('own lists come back with their titles', () => {
		success(run('restore', '--write', '--to', dest));
		const restored = new DatabaseSync(dest, { readOnly: true });
		try {
			const list = restored.prepare('SELECT name, ranked, shared FROM my_lists').get();
			assert.deepEqual({ ...list }, { name: 'Rainy days', ranked: 1, shared: 1 });
			assert.equal(restored.prepare("SELECT title FROM my_list_titles WHERE list = 'abcdefgh234567'").get().title, 'Fight Club');
		} finally { restored.close(); }
	});
	check('failed restore leaves the original library untouched', () => {
		success(run('restore', '--write', '--to', dest));
		const before = readFileSync(dest);
		writeFileSync(json, JSON.stringify({ ...backup, entries: [...backup.entries, { ...backup.entries[0], id: 2, category_id: 999 }] }));
		assert.notEqual(run('restore', '--write', '--to', dest).status, 0);
		assert.ok(readFileSync(dest).equals(before), 'original database bytes changed');
	});
	check('older backups still restore and an open WAL library is not replaced', () => {
		const { noteVersions, watchOrders, ...oldBackup } = backup;
		for (const { key } of BACKUP_TABLES) delete oldBackup[key];
		writeFileSync(json, JSON.stringify(oldBackup));
		success(run('restore', '--write', '--to', dest));
		const restored = new DatabaseSync(dest);
		try {
			assert.equal(restored.prepare('SELECT COUNT(*) AS count FROM my_watch_orders').get().count, 0);
			// (Left for Catalog to make when it opens, so its own updates to that table still run.)
			assert.equal(restored.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('watch_progress', 'one_time_fixes')").get().n, 0);
			restored.exec("PRAGMA journal_mode = WAL; UPDATE entries SET title = 'Open library edit'");
			const refused = run('restore', '--write', '--to', dest);
			assert.notEqual(refused.status, 0);
			assert.match(refused.stderr, /Close Catalog/);
			assert.equal(restored.prepare('SELECT title FROM entries').get().title, 'Open library edit');
		} finally { restored.close(); }
	});
} finally {
	rmSync(dir, { recursive: true, force: true });
}
