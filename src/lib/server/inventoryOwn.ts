/**
 * For the inventory (inventory.ts): which TMDB titles a source that publishes its whole list may have,
 * found by going through that list, not by asking the source about every title on TMDB.
 *
 * Only a first pick, by TMDB number or by name: the source's own check says yes or no to each one.
 * Runs on the scan's own server, beside inventory.db, which it only reads.
 */
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { dbPath } from './db';
import { arteNames } from './sources/arte';
import { locIds } from './sources/libraryOfCongress';
import { nfbNames } from './sources/nfb';
import { placedTitles } from './sources/official';

export type OwnTitle = { kind: 'movie' | 'tv'; id: number; title: string; original: string; date: string; anime: number; imdb: string; rank: number };

/** Whether a source's list has this name: a film or a show, its names (TMDB's and the original one), the year it came out. */
export type HasName = (kind: 'movie' | 'tv', names: string[], year: number) => boolean;

const FIELDS = "kind, id, COALESCE(title, original_title, '') AS title, COALESCE(original_title, '') AS original, COALESCE(date, '') AS date, COALESCE(anime, 0) AS anime, COALESCE(imdb, '') AS imdb, COALESCE(rank, 1000000000) AS rank";
// (A timer, not setImmediate: the scan's server answers other lookups meanwhile, and a long
// loop of check-phase callbacks held their replies back.)
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

/** The titles to ask `source` about, the most popular first. Null while its list is still being made. */
export async function ownTitles(source: string): Promise<OwnTitle[] | null> {
	const db = new DatabaseSync(join(dirname(dbPath), 'inventory.db'), { readOnly: true });
	try {
		db.exec('PRAGMA busy_timeout = 10000');
		if (source === 'Library of Congress') return byNumber(db, locIds().map((id) => ['movie', id]));
		if (source === 'YouTube') return byNumber(db, placedTitles());
		const has = source === 'NFB' ? await nfbNames() : source === 'ARTE' ? await arteNames() : null;
		return has && (await byName(db, has));
	} finally {
		db.close();
	}
}

/** Placed on TMDB already: every one, whatever TMDB says of it (some are marked as videos, or have no details yet). */
function byNumber(db: DatabaseSync, numbers: ['movie' | 'tv', number][]): OwnTitle[] {
	const one = db.prepare(`SELECT ${FIELDS} FROM titles WHERE kind = ? AND id = ?`);
	return numbers
		.map(([kind, id]) => (one.get(kind, id) as OwnTitle | undefined) ?? { kind, id, title: '', original: '', date: '', anime: 0, imdb: '', rank: 1e9 })
		.sort((a, b) => a.rank - b.rank);
}

async function byName(db: DatabaseSync, has: HasName): Promise<OwnTitle[]> {
	const last = (db.prepare('SELECT MAX(rank) AS n FROM titles').get() as { n: number | null }).n ?? 0;
	const part = db.prepare(`SELECT ${FIELDS} FROM titles WHERE rank > ? AND rank <= ? AND details = 'ok' AND date != '' AND date <= ? ORDER BY rank`);
	const today = new Date().toLocaleDateString('en-CA');
	const found: OwnTitle[] = [];
	// (1.4 million names, a few thousand at a time: the other sources' questions go on meanwhile.)
	for (let at = 0; at < last; at += 5000) {
		for (const row of part.all(at, at + 5000, today) as OwnTitle[]) if (has(row.kind, [row.title, row.original], Number(row.date.slice(0, 4)))) found.push(row);
		await breathe();
	}
	return found;
}
