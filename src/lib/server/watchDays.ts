/**
 * How long was watched, hour by hour: a row for each film or episode in each hour it played, added to
 * as the player reports its place (every 10 seconds, from any screen). `watch_progress` only knows
 * where each was left and when it last played, so nothing could say how much was watched on a day.
 * For Wrapped (wrapped.ts). Kept since 2026-12-12, each profile's own, on the computer it played from.
 */
import { db } from './db';
import { currentProfile } from './profile';

db.exec(`
	CREATE TABLE IF NOT EXISTS watch_days (
		profile INTEGER NOT NULL,
		day TEXT NOT NULL,
		hour INTEGER NOT NULL,
		title TEXT NOT NULL,
		type TEXT NOT NULL,
		season INTEGER NOT NULL,
		episode INTEGER NOT NULL,
		seconds REAL NOT NULL,
		PRIMARY KEY (profile, day, hour, title, type, season, episode)
	)
`);

const two = (n: number) => String(n).padStart(2, '0');
/** A moment's date on this computer: "2026-12-31". */
export const localDay = (at: number) => {
	const d = new Date(at);
	return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** Reports come every 10 seconds; after a longer silence it was closed, or the computer slept. */
const LONGEST_GAP = 45;
const MOST_KEPT = 50;
/** Each video's last report: when, and how far in. */
const last = new Map<string, { at: number; place: number }>();

type Playing = { title: string; type: string; season: number; episode: number };

/** The player says where it is: the time since it last did counts as watched, if it moved. */
export function noteWatchedTime({ title, type, season, episode }: Playing, place: number, now = Date.now()): void {
	const profile = currentProfile();
	const key = `${profile}|${type}|${season}|${episode}|${title}`;
	const before = last.get(key);
	last.delete(key);
	last.set(key, { at: now, place });
	if (last.size > MOST_KEPT) last.delete(last.keys().next().value!);
	if (!before || place === before.place) return;
	const seconds = (now - before.at) / 1000;
	if (seconds <= 0 || seconds > LONGEST_GAP) return;
	db.prepare(`
		INSERT INTO watch_days (profile, day, hour, title, type, season, episode, seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (profile, day, hour, title, type, season, episode) DO UPDATE SET seconds = seconds + excluded.seconds
	`).run(profile, localDay(now), new Date(now).getHours(), title, type, season, episode, seconds);
}

export type WatchedHour = Playing & { day: string; hour: number; seconds: number };

/** Everything the current profile watched in a year, hour by hour. */
export const watchedHours = (year: number) =>
	db
		.prepare('SELECT day, hour, title, type, season, episode, seconds FROM watch_days WHERE profile = ? AND day BETWEEN ? AND ?')
		.all(currentProfile(), `${year}-01-01`, `${year}-12-31`) as WatchedHour[];
