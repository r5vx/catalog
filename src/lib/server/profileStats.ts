import { db } from './db';
import { WATCHED_SQL } from '$lib/constants';
import type { ProfileStats } from '$lib/profileStats';

/**
 * The profile's extra numbers (see $lib/profileStats.ts), from the main library. Titles kept from
 * friends are left out by the caller's `hidden` check, as they are everywhere else friends look.
 *
 * When a title was watched: the day it was finished, else when it was marked watched, else when
 * it was added. Days when lots of titles were added at once (an import of a whole history, like
 * the 379 on 2026-09-15/16) say nothing about watching, so titles dated only by those are left
 * out of the months.
 */
const IMPORT_DAY = 25;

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

type Row = { id: number; title: string; key: string; year: number | null; rating: number | null; finished: string | null; watched: string | null; added: string | null };

export function libraryStats(hidden: (title: string, key: string) => boolean = () => false, now = new Date()): ProfileStats {
	const rows = (
		db
			.prepare(
				`SELECT id, title, source || ':' || COALESCE(source_id, id) AS key, year, rating, finished_on AS finished, watched_at AS watched, created_at AS added
				 FROM entries WHERE status IN ${WATCHED_SQL}`
			)
			.all() as Row[]
	).filter((r) => !hidden(r.title, r.key));

	const addedPerDay = new Map<string, number>();
	for (const r of rows) {
		const day = (r.added ?? '').slice(0, 10);
		if (day) addedPerDay.set(day, (addedPerDay.get(day) ?? 0) + 1);
	}
	const monthOf = (r: Row): string => {
		if (r.finished && /^\d{4}-\d{2}/.test(r.finished)) return r.finished.slice(0, 7);
		if (r.watched && /^\d{4}-\d{2}/.test(r.watched)) return r.watched.slice(0, 7);
		const day = (r.added ?? '').slice(0, 10);
		if (day && (addedPerDay.get(day) ?? 0) <= IMPORT_DAY) return day.slice(0, 7);
		return '';
	};
	const end = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
	const keys = Array.from({ length: 12 }, (_, i) => {
		const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
	});
	const months = keys.map(() => 0);
	for (const r of rows) {
		const at = keys.indexOf(monthOf(r));
		if (at >= 0) months[at]++;
	}

	const decades = new Map<number, number>();
	for (const r of rows) if (r.year && r.year > 1880) decades.set(Math.floor(r.year / 10) * 10, (decades.get(Math.floor(r.year / 10) * 10) ?? 0) + 1);
	const decade = [...decades].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];

	const rated = rows.filter((r) => r.rating !== null && Number.isFinite(r.rating));
	const avg = rated.length ? Math.round((rated.reduce((sum, r) => sum + Number(r.rating), 0) / rated.length) * 10) / 10 : null;

	// The genre with the most watched titles (tags of kind "genre", from `npm run tag` / adding).
	// Each title counts once per genre, so a show tagged both "Action" and "Action & Adventure" is one.
	const counted = new Set(rows.map((r) => r.id));
	const genres = db
		.prepare(
			`SELECT t.name, et.entry_id AS id FROM tags t JOIN entry_tags et ON et.tag_id = t.id
			 WHERE t.kind = 'genre'`
		)
		.all() as { name: string; id: number }[];
	const perTitle = new Map<number, Set<string>>();
	for (const g of genres) {
		if (!counted.has(g.id)) continue;
		const name = SERIES_GENRE_AS[g.name] ?? g.name;
		if (NOT_A_TASTE.has(name)) continue;
		if (!perTitle.has(g.id)) perTitle.set(g.id, new Set());
		perTitle.get(g.id)!.add(name);
	}
	const genreCount = new Map<string, number>();
	for (const names of perTitle.values()) for (const name of names) genreCount.set(name, (genreCount.get(name) ?? 0) + 1);
	const genre = [...genreCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';

	return { months, end, genre, decade: decade ? `${decade}s` : '', avg };
}
