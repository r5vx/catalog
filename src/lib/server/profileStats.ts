import { db } from './db';
import { localDay } from './watchDays';
import { WATCHED_SQL } from '$lib/constants';
import type { ProfileStats } from '$lib/profileStats';

/**
 * The profile's extra numbers (see $lib/profileStats.ts), from the main library. Titles kept from
 * friends are left out by the caller's `hidden` check, as they are everywhere else friends look.
 *
 * When a title was watched (watchedDay): the day it was finished, else when it was marked watched,
 * else when it was added. Days when lots of titles were added at once (an import of a whole history,
 * like the 379 on 2026-09-15/16) say nothing about watching, so titles dated by those are left out
 * of the months. Wrapped (wrapped.ts) goes by the same days and genres.
 */
const IMPORT_DAY = 25;

/** A library time as a moment: "2026-12-11T22:21:33.448Z", or SQLite's "2026-12-11 22:21:33", which is UTC too. */
export const timeOf = (text: string | null | undefined): number =>
	text ? Date.parse(/[zZ]$/.test(text) ? text : `${text.replace(' ', 'T')}Z`) || 0 : 0;

type Dated = { finished: string | null; watched: string | null; added: string | null };
const addedDay = (r: Dated) => (timeOf(r.added) ? localDay(timeOf(r.added)) : '');

/** The days a whole history was added on. */
export function importDays(rows: Dated[]): Set<string> {
	const count = new Map<string, number>();
	for (const r of rows) count.set(addedDay(r), (count.get(addedDay(r)) ?? 0) + 1);
	return new Set([...count].filter(([day, n]) => day && n > IMPORT_DAY).map(([day]) => day));
}

/** The day a title was watched ("2026-10-08"), or '' when nothing says. */
export function watchedDay(r: Dated, imports: Set<string>): string {
	const day = /^\d{4}-\d{2}-\d{2}/.test(r.finished ?? '') ? r.finished!.slice(0, 10) : timeOf(r.watched) ? localDay(timeOf(r.watched)) : addedDay(r);
	// An import stamps its own day on what it adds as finished (hundreds of titles weren't all
	// watched then), and a title added again later keeps that day.
	return imports.has(day) ? '' : day;
}

/**
 * TMDB names genres differently for series: "Action & Adventure" is a show's "Action", and so on.
 * Counted under the film name, so a library of action films and action shows reads as Action
 * instead of losing to Comedy, which has one name for both (owner, 2026-12-10).
 */
const SERIES_GENRE_AS: Record<string, string> = {
	'Action & Adventure': 'Action',
	'Sci-Fi & Fantasy': 'Science Fiction',
	'War & Politics': 'War',
	Kids: 'Family'
};
/** How a title was made, not what it's about: every anime has it, so it says nothing as a favorite. */
const NOT_A_TASTE = new Set(['Animation']);

/** Each library title's genres, by its number: as tags say them, shows' under the film names. */
export function genresByEntry(): Map<number, Set<string>> {
	const rows = db
		.prepare("SELECT t.name, et.entry_id AS id FROM tags t JOIN entry_tags et ON et.tag_id = t.id WHERE t.kind = 'genre'")
		.all() as { name: string; id: number }[];
	const byEntry = new Map<number, Set<string>>();
	for (const { id, name } of rows) {
		const taste = tasteOf(name);
		if (!taste) continue;
		if (!byEntry.has(id)) byEntry.set(id, new Set());
		byEntry.get(id)!.add(taste);
	}
	return byEntry;
}

/** A genre under its film name, or '' when it says nothing about taste. */
export const tasteOf = (genre: string) => (NOT_A_TASTE.has(genre) ? '' : (SERIES_GENRE_AS[genre] ?? genre));

type Row = Dated & { id: number; title: string; key: string; year: number | null; rating: number | null };

/**
 * Which titles are counted. `finished`: only what's been seen all the way through, which is what
 * the meeting point counts for friends (cloud/src/worker.js WATCHED). `started`: everything but
 * Want to watch, for your own profile, so a show you're partway through and have rated shows on its tiles.
 */
export type Scope = 'finished' | 'started';
const inScope = (scope: Scope) => (scope === 'started' ? "status != 'planned'" : `status IN ${WATCHED_SQL}`);

/** The four tiles at the top of a profile (watched, films, shows, rated), from the library itself. */
export function libraryCounts(hidden: (title: string, key: string) => boolean = () => false, scope: Scope = 'finished') {
	const rows = (
		db
			.prepare(
				`SELECT e.title, e.source || ':' || COALESCE(e.source_id, e.id) AS key, e.source_id AS sourceId, e.rating, c.slug AS category
				 FROM entries e LEFT JOIN categories c ON c.id = e.category_id WHERE ${inScope(scope).replace('status', 'e.status')}`
			)
			.all() as { title: string; key: string; sourceId: string | null; rating: number | null; category: string | null }[]
	).filter((r) => !hidden(r.title, r.key));
	const film = (r: (typeof rows)[number]) => r.category === 'movies' || (r.category === 'anime' && Boolean(r.sourceId?.startsWith('movie:')));
	const films = rows.filter(film).length;
	return {
		total: rows.length,
		films,
		shows: rows.filter((r) => !film(r) && r.category).length,
		rated: rows.filter((r) => r.rating !== null && Number.isFinite(r.rating)).length
	};
}

export function libraryStats(hidden: (title: string, key: string) => boolean = () => false, now = new Date(), scope: Scope = 'finished'): ProfileStats {
	const rows = (
		db
			.prepare(
				`SELECT id, title, source || ':' || COALESCE(source_id, id) AS key, year, rating, finished_on AS finished, watched_at AS watched, created_at AS added
				 FROM entries WHERE ${inScope(scope)}`
			)
			.all() as Row[]
	).filter((r) => !hidden(r.title, r.key));

	const imports = importDays(rows);
	const end = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
	const keys = Array.from({ length: 12 }, (_, i) => {
		const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
	});
	const months = keys.map(() => 0);
	for (const r of rows) {
		const at = keys.indexOf(watchedDay(r, imports).slice(0, 7));
		if (at >= 0) months[at]++;
	}

	const decades = new Map<number, number>();
	for (const r of rows) if (r.year && r.year > 1880) decades.set(Math.floor(r.year / 10) * 10, (decades.get(Math.floor(r.year / 10) * 10) ?? 0) + 1);
	const decade = [...decades].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];

	const rated = rows.filter((r) => r.rating !== null && Number.isFinite(r.rating));
	const avg = rated.length ? Math.round((rated.reduce((sum, r) => sum + Number(r.rating), 0) / rated.length) * 10) / 10 : null;

	// The genre with the most watched titles (tags of kind "genre", from `npm run tag` / adding).
	// Each title counts once per genre, so a show tagged both "Action" and "Action & Adventure" is one.
	const genres = genresByEntry();
	const genreCount = new Map<string, number>();
	for (const r of rows) for (const name of genres.get(r.id) ?? []) genreCount.set(name, (genreCount.get(name) ?? 0) + 1);
	const genre = [...genreCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';

	return { months, end, genre, decade: decade ? `${decade}s` : '', avg };
}
