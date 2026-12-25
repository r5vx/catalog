/**
 * "Seen all of it?" on a finished show's page (src/lib/SeenAllOfIt.svelte): the movies and specials of
 * something watched long ago, ticked off together. Asked once per title: any answer is kept.
 */
import { db } from './db';
import { getEntry, hideFromContinueWatching } from './db/queries';
import { ambiguousRelease } from './seriesIdentity';
import { currentProfile } from './profile';

/**
 * The day these are kept under. They were seen at some point, not now: with today's date they'd be the
 * show's newest place (Continue Watching would offer special 6), and friends would see it all as watched today.
 */
const LONG_AGO = '2000-01-01 00:00:00';

export type SeenExtras = { specials: number[]; films: { id: number; title: string; year: number | null }[] };

export function extrasAnswered(entryId: number): boolean {
	return Boolean(db.prepare('SELECT 1 FROM extras_answered WHERE entry_id = ?').get(entryId));
}

/** Keeps the answer, with what was seen. False when there's no such entry. */
export async function answerExtras(entryId: number, seen: SeenExtras): Promise<boolean> {
	const entry = getEntry(entryId);
	if (!entry) return false;
	const year = entry.year ? String(entry.year) : '';
	// (The name its episodes are kept under, as /api/episodes gives it.)
	const title = (await ambiguousRelease(entry.title, 'tv', year)) ? `${entry.title} (${year})` : entry.title;
	const profile = currentProfile();
	const tmdb = Number(/^tv:(\d+)$/.exec(entry.source === 'tmdb' ? (entry.sourceId ?? '') : '')?.[1] ?? 0);
	const played = db.prepare("SELECT 1 FROM watch_progress WHERE profile = ? AND title = ? AND type = 'tv' LIMIT 1").get(profile, title);
	const keep = db.prepare(`
		INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, tmdb_id, release_year, updated_at)
		VALUES (?, ?, ?, 0, ?, 100, 100, ?, ?, ?)
		ON CONFLICT (profile, title, type, season, episode)
		DO UPDATE SET duration = MAX(watch_progress.duration, 1), "current_time" = MAX(watch_progress.duration, 1), again = 0
	`);
	db.exec('BEGIN');
	try {
		for (const episode of seen.specials) keep.run(profile, title, 'tv', episode, tmdb, year, LONG_AGO);
		for (const film of seen.films) keep.run(profile, film.title, 'movie', 0, film.id, film.year ? String(film.year) : '', LONG_AGO);
		db.prepare("INSERT OR REPLACE INTO extras_answered (entry_id, answered_at) VALUES (?, datetime('now'))").run(entryId);
		// Never played here: the specials would be its only places, and put it in Continue Watching.
		if (seen.specials.length && !played) hideFromContinueWatching(title, 'tv');
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
	return true;
}
