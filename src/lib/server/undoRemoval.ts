/**
 * "Undo" after a title is taken out of the library: its rows are kept as they were (rating, review, dates, tags,
 * cast; a manga's read chapters), so it comes back just the same. Taking one out is a single click on a card, and
 * until 2026-12-23 only a backup had it after that. In memory: Undo is for the moments after.
 */
import { randomUUID } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { db } from './db';
import { deleteEntry, deleteProfileTitle } from './db/queries';
import { removalSent } from './librarySync';
import { removeMangaProgress } from './mangaProgress';
import { currentProfile, MAIN_PROFILE } from './profile';

type Kept = { profile: number; rows: { table: string; row: Record<string, SQLInputValue> }[] };
const kept = new Map<string, Kept>();
const MOST_KEPT = 30;

/** Runs `remove` and keeps the rows of these tables that went with it. Gives the key for Undo. */
function removing(tables: [name: string, column: string, value: number][], remove: () => void): string | null {
	const find = () => tables.flatMap(([table, column, value]) =>
		db.prepare(`SELECT * FROM ${table} WHERE ${column} = ?`).all(value).map((row) => ({ table, row: { ...row } as Kept['rows'][number]['row'] })));
	const before = find();
	remove();
	const still = new Set(find().map((one) => JSON.stringify(one)));
	const rows = before.filter((one) => !still.has(JSON.stringify(one)));
	if (!rows.length) return null;
	const key = randomUUID();
	kept.set(key, { profile: currentProfile(), rows });
	if (kept.size > MOST_KEPT) kept.delete([...kept.keys()][0]);
	return key;
}

/** Out of the library, or off someone else's own list. */
export const removeTitle = (id: number) => currentProfile() === MAIN_PROFILE
	? removing([['entries', 'id', id], ['entry_cast', 'entry_id', id], ['entry_tags', 'entry_id', id], ['extras_answered', 'entry_id', id]], () => deleteEntry(id))
	: removing([['profile_titles', 'id', id]], () => deleteProfileTitle(id));

export const removeManga = (title: string, series?: string) => {
	const profile = currentProfile();
	return removing([['manga_added', 'profile', profile], ['manga_progress', 'profile', profile], ['manga_progress_art', 'profile', profile]], () => removeMangaProgress(title, series));
};

/** Puts back what the key was given for. False: not known here any more, or added again since. */
export function undoRemoval(key: string): boolean {
	const found = kept.get(key);
	if (!found || found.profile !== currentProfile()) return false;
	const { profile, rows } = found;
	const title = rows.find(({ table }) => table === 'entries' || table === 'profile_titles');
	const its = title ? [title.row.source, title.row.source_id] : [];
	if (title?.row.source_id) {
		const mine = title.table === 'entries' ? '' : `AND profile = ${profile}`;
		if (db.prepare(`SELECT 1 FROM ${title.table} WHERE source = ? AND source_id = ? ${mine}`).get(...its)) return false;
	}
	db.exec('BEGIN');
	try {
		for (const { table, row } of rows) {
			const columns = Object.keys(row);
			db.prepare(`INSERT OR IGNORE INTO ${table} (${columns.map((name) => `"${name}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row));
		}
		if (title) {
			// (A new row is stamped as watched today: its own day again.)
			if (title.table === 'entries') db.prepare('UPDATE entries SET watched_at = ? WHERE id = ?').run(title.row.watched_at, title.row.id);
			// This person's other computers may have been told it's gone (librarySync.ts): then it has to be news there.
			const removed = db.prepare('SELECT removed_at AS at FROM library_removed WHERE profile = ? AND source = ? AND source_id = ?').get(profile, ...its) as { at: number } | undefined;
			if (removed && removalSent(profile, removed.at)) db.prepare(`UPDATE ${title.table} SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), title.row.id);
			db.prepare('DELETE FROM library_removed WHERE profile = ? AND source = ? AND source_id = ?').run(profile, ...its);
		}
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
	kept.delete(key);
	return true;
}
