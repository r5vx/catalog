/**
 * Backs up your library. Run by hand with `npm run backup`, or nightly by the
 * scheduled task.
 *
 * Two layers, both in the backups folder next to the library:
 *
 *   1. library.json   — a readable export, which `npm run restore` rebuilds
 *                       the library from.
 *   2. snapshots/*.db — real database copies. This is the FAST restore: drop one
 *                       back and you're running again in seconds.
 */
import { backup, DatabaseSync } from 'node:sqlite';
import {
	mkdirSync,
	renameSync,
	writeFileSync,
	existsSync,
	readdirSync,
	rmSync,
	unlinkSync,
	statSync,
	cpSync
} from 'node:fs';
import { join } from 'node:path';
import { dbPath, backupDir } from './paths.mjs';
import { BACKUP_TABLES, backupRows } from '../src/lib/server/backupTables.ts';

const KEEP_SNAPSHOTS = 14;

const source = dbPath();
const dest = backupDir();
const snapshotDir = join(dest, 'snapshots');

if (!existsSync(source)) {
	console.error(`No library found at ${source}. Nothing to back up.`);
	process.exit(1);
}

mkdirSync(snapshotDir, { recursive: true });

/* ----------------------------------------------------- database snapshot */

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const snapshotPath = join(snapshotDir, `library-${stamp}.db`);
const pendingPath = `${snapshotPath}.${process.pid}.tmp`;
const live = new DatabaseSync(source, { readOnly: true });
try {
	await backup(live, pendingPath);
	renameSync(pendingPath, snapshotPath);
} finally {
	live.close();
	if (existsSync(pendingPath)) unlinkSync(pendingPath);
}

/* ------------------------------------------------------- readable export */

const db = new DatabaseSync(snapshotPath, { readOnly: true });

const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }));
/** For tables an older library may not have yet. */
const rowsIfAny = (table, sql) =>
	db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) ? rows(sql) : [];

const snapshot = {
	exportedAt: new Date().toISOString(),
	formatVersion: 1,
	categories: rows('SELECT * FROM categories ORDER BY id'),
	entries: rows('SELECT * FROM entries ORDER BY id'),
	tags: rows('SELECT * FROM tags ORDER BY id'),
	entryTags: rows('SELECT * FROM entry_tags ORDER BY entry_id, tag_id'),
	notes: rows('SELECT * FROM notes ORDER BY id'),
	noteTags: rowsIfAny('note_tags', 'SELECT * FROM note_tags ORDER BY id'),
	noteTagLinks: rowsIfAny('note_tag_links', 'SELECT * FROM note_tag_links ORDER BY note_id, tag_id'),
	noteVersions: rowsIfAny('note_versions', 'SELECT * FROM note_versions ORDER BY id'),
	watchOrders: rowsIfAny('my_watch_orders', 'SELECT * FROM my_watch_orders ORDER BY added_at'),
	people: rows('SELECT * FROM people ORDER BY id'),
	entryCast: rows('SELECT * FROM entry_cast ORDER BY entry_id, ord'),
	// The other profiles and their lists, everyone's progress, saved games and manga.
	...Object.fromEntries(BACKUP_TABLES.map((one) => [one.key, backupRows(db, one)]))
	// NOTE: the `settings` table is deliberately NOT exported — it holds your
	// TMDB key.
};

db.close();

// Written beside the last one, then put in its place: stopped halfway, the last one is still whole.
const exportPath = join(dest, 'library.json');
writeFileSync(`${exportPath}.tmp`, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
renameSync(`${exportPath}.tmp`, exportPath);

// Note images and custom fonts are files, not rows, so they're copied alongside the snapshot.
const copied = (from, to) => existsSync(to) && statSync(to).size === statSync(from).size;
const mediaSrc = join(source, '..', 'media');
if (existsSync(mediaSrc)) {
	// (Only the new ones: a picture's name never changes hands, and backgrounds can be videos of 60 MB.)
	cpSync(mediaSrc, join(dest, 'media'), { recursive: true, filter: (from, to) => statSync(from).isDirectory() || !copied(from, to) });
	console.log('Copied note images');
}
const fontsSrc = join(source, '..', 'fonts');
if (existsSync(fontsSrc)) {
	cpSync(fontsSrc, join(dest, 'fonts'), { recursive: true, filter: (from, to) => statSync(from).isDirectory() || !copied(from, to) });
	console.log('Copied custom fonts');
}

// Keep the most recent few, drop the rest.
const snapshots = readdirSync(snapshotDir)
	.filter((name) => name.endsWith('.db'))
	.map((name) => ({ name, at: statSync(join(snapshotDir, name)).mtimeMs }))
	.sort((a, b) => b.at - a.at);

for (const old of snapshots.slice(KEEP_SNAPSHOTS)) {
	unlinkSync(join(snapshotDir, old.name));
}
// Reading a snapshot leaves two small files beside it ("-shm", "-wal"), empty ones: they stayed for good,
// for snapshots long gone too.
for (const name of readdirSync(snapshotDir)) {
	const [, db] = /^(.+\.db)-(?:shm|wal)$/.exec(name) ?? [];
	if (!db) continue;
	const unsaved = join(snapshotDir, `${db}-wal`);
	// (One with something in it belongs to a snapshot that was opened and changed: left alone.)
	if (existsSync(join(snapshotDir, db)) && existsSync(unsaved) && statSync(unsaved).size) continue;
	rmSync(join(snapshotDir, name), { force: true });
}

/* ------------------------------------------------------------ a short guide */

writeFileSync(
	join(dest, 'README.md'),
	`# Catalog backups

Written automatically. You should not need to edit anything in here.

- **library.json** - everything you've watched, every profile's list and progress, notes, manga and preferences, as readable text.
- **snapshots/** - the last ${KEEP_SNAPSHOTS} copies of the database itself.
  To restore: close Catalog, delete \`library.db-wal\` and \`library.db-shm\` if they are there (stale ones would be replayed into the restored file), copy one over \`${source}\`, reopen.
- **media/** - note images and pictures you added, copied beside the backup.
- **fonts/** - custom fonts you added.

When moving to another computer, copy \`media/\` and \`fonts/\` into Catalog's data folder beside \`library.db\` too. To restore from library.json instead, run \`npm run restore\` in the project folder; it copies the \`media/\` and \`fonts/\` folders beside it (or beside the backup folder) when they are there.
`,
	'utf8'
);

console.log(`Exported ${snapshot.entries.length} entries to ${join(dest, 'library.json')}`);
console.log(`Snapshot saved (keeping the last ${KEEP_SNAPSHOTS})`);
