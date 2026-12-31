/**
 * Settings → Library → Restore a backup: puts a Full backup (export.ts, or backup.mjs's library.json)
 * back into the library that's open.
 *
 * In this order, and nothing in the library changes before the last step:
 *   1. `readBackup` checks the file: that it's a full backup, whole, and that every row in it goes in,
 *      by restoring it into an empty library in memory first.
 *   2. `keepSafetyCopy` puts two copies of the library as it is now into `backups/`: the whole file
 *      (.db), and a full backup (.json) that can be picked here to undo the restore.
 *   3. `restoreInto` swaps the rows, as one change: all of it or none.
 *
 * The `settings` table (keys, sign-ins, the look) is never read from a backup or written here, even
 * when a file has one. Things kept only to load faster stay as they are too.
 *
 * A table the backup doesn't have (one made by an older Catalog) keeps what it has now.
 *
 * With library sync on, other computers aren't changed: rows keep the dates they had, so nothing
 * restored counts as newer than what's there.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, dataDir } from './db';
import { BACKUP_TABLES } from './backupTables';
import { fullExport } from './export';

type Row = Record<string, unknown>;
export type Backup = { exportedAt: string; tables: Map<string, Row[]> };
/** What's in a backup, or in the library now, for the page to show side by side. */
export type Contents = { titles: number; categories: { name: string; count: number }[]; notes: number; profiles: number; progress: number; lists: number; manga: number };

/** What a backup calls each table, in the order they go in (a table after the ones it points at). */
const TABLES: { key: string; table: string; where?: string }[] = [
	{ key: 'categories', table: 'categories' },
	{ key: 'entries', table: 'entries' },
	{ key: 'tags', table: 'tags' },
	{ key: 'entryTags', table: 'entry_tags' },
	{ key: 'notes', table: 'notes' },
	{ key: 'noteTags', table: 'note_tags' },
	{ key: 'noteTagLinks', table: 'note_tag_links' },
	{ key: 'noteVersions', table: 'note_versions' },
	{ key: 'watchOrders', table: 'my_watch_orders' },
	{ key: 'people', table: 'people' },
	{ key: 'entryCast', table: 'entry_cast' },
	// (Which one-time fixes ran is handled by itself: see REDO.)
	...BACKUP_TABLES.filter((one) => one.table !== 'one_time_fixes').map(({ key, table, where }) => ({ key, table, where }))
];
/** Without these it isn't a full backup. */
const NEEDED = ['categories', 'entries', 'tags', 'entryTags'];

/** One-time fixes (db/index.ts) that change these tables' rows: run again at the next start when the backup is from before them. */
const REDO: Record<string, string> = { 'continue-not-by-status': 'watch_progress', 'live-sports-tv-shows': 'live_saved' };

/** Something wrong with the file, said the way the page shows it. */
export class BackupProblem extends Error {}

const name = (word: string) => `"${word.replaceAll('"', '""')}"`;
const isRow = (one: unknown): one is Row => typeof one === 'object' && one !== null && !Array.isArray(one);

/* ------------------------------------------------------------ 1. the file */

export function readBackup(text: string): Backup {
	let file: unknown;
	try {
		file = JSON.parse(text.replace(/^\uFEFF/, ''));
	} catch {
		throw new BackupProblem("This file isn't a Catalog backup, or part of it is missing.");
	}
	if (!isRow(file)) throw new BackupProblem("This file isn't a Catalog backup, or part of it is missing.");
	if ('catalogShare' in file) throw new BackupProblem("This is a share file. Use “Open someone else's” instead.");
	if (NEEDED.some((key) => !Array.isArray((file as Row)[key]))) throw new BackupProblem("This file isn't a Catalog backup, or part of it is missing.");
	if (Number(file.formatVersion ?? 1) > 1) throw new BackupProblem('This backup is from a newer Catalog. Update Catalog first.');

	const tables = new Map<string, Row[]>();
	for (const { key, table } of TABLES) {
		const rows = file[key];
		if (rows === undefined) continue;
		if (!Array.isArray(rows) || !rows.every(isRow)) throw new BackupProblem('Part of this backup is damaged.');
		tables.set(table, rows);
	}
	const fixes = file.oneTimeFixes;
	if (Array.isArray(fixes) && fixes.every(isRow)) tables.set('one_time_fixes', fixes);

	if (!['entries', 'notes', 'profile_titles'].some((table) => tables.get(table)?.length)) throw new BackupProblem('There is nothing in this backup.');

	const backup = { exportedAt: typeof file.exportedAt === 'string' && Number.isFinite(Date.parse(file.exportedAt)) ? file.exportedAt : '', tables };
	tryOut(backup);
	return backup;
}

/** Restores it into an empty library in memory: a row that doesn't fit is found here, not halfway through the real one. */
function tryOut(backup: Backup): void {
	const empty = new DatabaseSync(':memory:');
	try {
		empty.exec('PRAGMA foreign_keys = ON');
		const made = db.prepare("SELECT sql, name FROM sqlite_master WHERE type IN ('table', 'trigger') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type").all() as { sql: string; name: string }[];
		for (const { sql } of made) empty.exec(sql);
		restoreInto(empty, backup);
	} catch (error) {
		console.warn('[restore] the backup does not go in:', error instanceof Error ? error.message : error);
		throw new BackupProblem('Part of this backup is damaged.');
	} finally {
		empty.close();
	}
}

/* ------------------------------------------------------------ 2. what's there now */

/** Safety copies kept: the last few restores'. */
const KEEP = 5;

/** The library as it is now, twice, in `backups/`. Throws when it can't be kept: then nothing is restored. */
export function keepSafetyCopy(now = new Date()): string {
	const dir = join(dataDir, 'backups');
	mkdirSync(dir, { recursive: true });
	const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
	const file = join(dir, `library-before-restore-${stamp}`);

	db.exec(`VACUUM INTO '${`${file}.db`.replace(/'/g, "''")}'`);
	const copy = new DatabaseSync(`${file}.db`, { readOnly: true });
	try {
		const count = (from: DatabaseSync) => (from.prepare('SELECT COUNT(*) AS n FROM entries').get() as { n: number }).n;
		if (count(copy) !== count(db)) throw new Error('The safety copy is not whole.');
	} finally {
		copy.close();
	}
	writeFileSync(`${file}.json`, JSON.stringify(fullExport()) + '\n', 'utf8');

	for (const ending of ['.db', '.json']) {
		// (Their names hold the time, so they sort by age.)
		const old = readdirSync(dir).filter((one) => one.startsWith('library-before-restore-') && one.endsWith(ending)).sort().slice(0, -KEEP);
		for (const one of old) rmSync(join(dir, one), { force: true });
	}
	return `library-before-restore-${stamp}.json`;
}

/* ------------------------------------------------------------ 3. putting it back */

type Column = { name: string; notnull: number; dflt_value: string | null; pk: number };

export function restoreInto(library: DatabaseSync, backup: Backup): void {
	const columnsOf = (table: string) => library.prepare(`PRAGMA table_info(${name(table)})`).all() as Column[];
	library.exec('BEGIN IMMEDIATE');
	try {
		// What a new title sets off (its "watched" time becomes now) mustn't happen to the ones coming back.
		const triggers = library.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; sql: string }[];
		for (const one of triggers) library.exec(`DROP TRIGGER ${name(one.name)}`);

		// Which copy and subtitles an episode last played is only kept on this computer (backupTables `skip`):
		// an episode that's in the backup too keeps them.
		const stays = new Map<string, Row>();
		const skipped = BACKUP_TABLES.flatMap((one) => (one.skip && backup.tables.has(one.table) ? [{ ...one, skip: one.skip }] : []));
		const keyOf = (table: string) => columnsOf(table).filter((one) => one.pk).map((one) => one.name);
		const rowKey = (table: string, keys: string[], row: Row) => JSON.stringify([table, ...keys.map((key) => row[key] ?? null)]);
		for (const { table } of skipped) {
			const keys = keyOf(table);
			for (const row of library.prepare(`SELECT * FROM ${name(table)}`).all() as Row[]) stays.set(rowKey(table, keys, row), row);
		}

		// Out: the last one in first, so nothing is left pointing at a row that's gone. A filtered
		// backup (the profile choices in watch_order_cache) only replaces the rows it covers, leaving
		// the lookups and other kept values that aren't in a backup alone.
		for (const { table, where } of [...TABLES].reverse()) if (backup.tables.has(table)) library.exec(`DELETE FROM ${name(table)}${where ? ` WHERE ${where}` : ''}`);

		const ids = (table: string) => new Set((backup.tables.get(table) ?? []).map((row) => row.id));
		const entries = ids('entries');
		const people = ids('people');
		const tags = ids('tags');
		for (const { table } of TABLES) {
			let rows = backup.tables.get(table);
			if (!rows?.length) continue;
			// (A backup can have the cast or tags of a title long gone.)
			if (table === 'entry_cast') rows = rows.filter((row) => entries.has(row.entry_id) && people.has(row.person_id));
			if (table === 'entry_tags') rows = rows.filter((row) => entries.has(row.entry_id) && tags.has(row.tag_id));

			const skip = skipped.find((one) => one.table === table)?.skip ?? [];
			const keys = skip.length ? keyOf(table) : [];
			const given = new Set([...rows.flatMap((row) => Object.keys(row)), ...skip]);
			const columns = columnsOf(table).filter((column) => given.has(column.name));
			const insert = library.prepare(
				`INSERT INTO ${name(table)} (${columns.map((column) => name(column.name)).join(', ')})
				 VALUES (${columns.map((column) => (column.notnull && column.dflt_value !== null ? `COALESCE(?, ${column.dflt_value})` : '?')).join(', ')})`
			);
			for (const row of rows) {
				const here = skip.length ? stays.get(rowKey(table, keys, row)) : undefined;
				insert.run(...columns.map((column) => value(skip.includes(column.name) ? here?.[column.name] : row[column.name])));
			}
		}

		// A title that's back was not removed: left in this list, library sync would take it off again.
		library.exec(`
			DELETE FROM library_removed WHERE EXISTS (SELECT 1 FROM entries e WHERE library_removed.profile = 0 AND e.source = library_removed.source AND e.source_id = library_removed.source_id)
				OR EXISTS (SELECT 1 FROM profile_titles t WHERE t.profile = library_removed.profile AND t.source = library_removed.source AND t.source_id = library_removed.source_id)
		`);

		const done = new Set((backup.tables.get('one_time_fixes') ?? []).map((row) => row.name));
		for (const [fix, table] of Object.entries(REDO)) {
			if (backup.tables.has(table) && !done.has(fix)) library.prepare('DELETE FROM one_time_fixes WHERE name = ?').run(fix);
		}

		for (const one of triggers) library.exec(one.sql);
		if (library.prepare('PRAGMA foreign_key_check').get()) throw new Error('A row points at one that is not there.');
		library.exec('COMMIT');
	} catch (error) {
		library.exec('ROLLBACK');
		throw error;
	}
}

/** What SQLite takes. Anything else in a backup (a list, a true) didn't come from Catalog. */
function value(from: unknown): string | number | null {
	if (from === undefined || from === null) return null;
	if (typeof from === 'string' || typeof from === 'number') return from;
	throw new Error(`A ${typeof from} where a value belongs.`);
}

/* ------------------------------------------------------------ what's in it */

export function contentsOf(tables: Map<string, Row[]>): Contents {
	const rows = (table: string) => tables.get(table) ?? [];
	return {
		titles: rows('entries').length,
		categories: rows('categories')
			.map((one) => ({ name: String(one.name), count: rows('entries').filter((entry) => entry.category_id === one.id).length }))
			.filter((one) => one.count),
		notes: rows('notes').filter((one) => !one.deleted_at).length,
		profiles: rows('profiles').length,
		progress: rows('watch_progress').length,
		lists: rows('my_lists').filter((one) => !one.deleted_at).length,
		manga: new Set(rows('manga_progress').map((one) => one.series)).size
	};
}

/** The same for the library as it is now. */
export function contentsNow(): Contents {
	const all = (sql: string) => db.prepare(sql).all() as Row[];
	return contentsOf(
		new Map([
			['entries', all('SELECT category_id FROM entries')],
			['categories', all('SELECT id, name FROM categories ORDER BY sort_order, id')],
			['notes', all('SELECT deleted_at FROM notes')],
			['profiles', all('SELECT id FROM profiles')],
			['watch_progress', all('SELECT 1 FROM watch_progress')],
			['my_lists', all('SELECT deleted_at FROM my_lists')],
			['manga_progress', all('SELECT DISTINCT series FROM manga_progress')]
		])
	);
}

/** The safety copy, then the swap. The name of the copy that undoes it. */
export function restoreBackup(backup: Backup): string {
	const kept = keepSafetyCopy();
	restoreInto(db, backup);
	return kept;
}
