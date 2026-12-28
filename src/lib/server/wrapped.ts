/**
 * The numbers behind Wrapped ($lib/wrapped.ts, routes/wrapped), for the current profile and one year.
 *
 * What was watched comes from three places, and the same thing is never counted twice:
 * - watch_days: minutes played in each hour. Exact, but only kept since 2026-12-12.
 * - watch_progress: how far into each film and episode, and when it last played. For anything from
 *   before that, all of it counts as watched then. Episodes ticked by hand (no length) don't count.
 * - the library (other profiles: their own list): films finished, for their whole length, as a film
 *   watched elsewhere, or before 2026-12-12, has no place kept. Shows finished this way count as
 *   shows, with no time: nothing says how much of them was watched this year.
 *
 * Genres and actors are the library's. A title that isn't in it has TMDB's kept answer, or asks once.
 */
import { db } from './db';
import { getOrderCache, listProfiles } from './db/queries';
import { currentProfile, MAIN_PROFILE } from './profile';
import { contentVisibility } from './contentVisibility';
import { readSettings, updateSettings } from './settings';
import { isHiddenFromFriends } from './online';
import { fetchDetails } from './metadata/details';
import { isAnimeKey } from './animeFilm';
import { titleLanguage } from './likelyCopy';
import { mapLimit } from './friendVisibility';
import { homeBackdropFor } from './thisWeek';
import { genresByEntry, importDays, tasteOf, timeOf, watchedDay } from './profileStats';
import { localDay, watchedHours } from './watchDays';
import { runtime as lengthText, WATCHED_SQL } from '$lib/constants';
import { releaseParts } from '$lib/release';
import { shortDay } from '$lib/dates';
import { FIRST_WRAPPED_YEAR, hourName, wrappedSeason, type Wrapped, type WrappedArt, type WrappedOffer, type WrappedTitle } from '$lib/wrapped';

/** Fewer titles and episodes than this in a year, and there's nothing to look back on. */
const ENOUGH = 5;
/** A title opened for less than this (seconds) wasn't watched. */
const A_GLANCE = 300;
/** Played this far, an episode or film counts as watched: the rest is its credits. */
const WATCHED_TO = 0.85;
/** How far down a cast list still counts as being in it: a cameo is near the end. */
const MAIN_CAST = 12;
/** Titles TMDB is asked about at most, when nothing here knows their genres and cast. */
const MOST_ASKED = 30;

/* ------------------------------------------------------------ what's kept */

type ListRow = {
	id: number | null;
	source: string;
	sourceId: string | null;
	title: string;
	year: number | null;
	category: string | null;
	poster: string | null;
	seen: 0 | 1;
	rating: number | null;
	runtime: number | null;
	rewatches: number;
	finished: string | null;
	watched: string | null;
	added: string | null;
};

/** The library, or another profile's own list. */
function listRows(profile: number): ListRow[] {
	const rows =
		profile === MAIN_PROFILE
			? db
					.prepare(
						`SELECT e.id, e.source, e.source_id AS sourceId, e.title, e.year, c.slug AS category, e.poster_url AS poster, e.status IN ${WATCHED_SQL} AS seen,
							e.rating, e.runtime_minutes AS runtime, e.rewatches, e.finished_on AS finished, e.watched_at AS watched, e.created_at AS added
						 FROM entries e LEFT JOIN categories c ON c.id = e.category_id`
					)
					.all()
			: // (Its genres, cast and length come from the library, when the same title is there too.)
				db
					.prepare(
						`SELECT e.id, t.source, t.source_id AS sourceId, t.title, t.year, t.category, COALESCE(NULLIF(t.poster_url, ''), e.poster_url) AS poster, t.status IN ${WATCHED_SQL} AS seen,
							NULL AS rating, e.runtime_minutes AS runtime, 0 AS rewatches, NULL AS finished, t.updated_at AS watched, t.updated_at AS added
						 FROM profile_titles t LEFT JOIN entries e ON e.source = t.source AND e.source_id = t.source_id
						 WHERE t.profile = ?`
					)
					.all(profile);
	return rows as ListRow[];
}

type Place = { title: string; type: string; season: number; episode: number; place: number; duration: number; at: string; poster: string; tmdbId: number; year: string };
const places = (profile: number) =>
	db
		.prepare(
			`SELECT title, type, season, episode, "current_time" AS place, duration, updated_at AS at, poster_url AS poster, tmdb_id AS tmdbId, release_year AS year
			 FROM watch_progress WHERE profile = ?`
		)
		.all(profile) as Place[];

/* ------------------------------------------------------------ what was played */

type Hour = { day: string; hour: number; seconds: number };
/** One film or episode, and when it was watched this year. */
type Play = Pick<Place, 'title' | 'type' | 'season' | 'episode' | 'poster' | 'tmdbId' | 'year'> & { hours: Hour[]; seconds: number; done: boolean };

const playKey = (p: { title: string; type: string; season: number; episode: number }) => JSON.stringify([p.title, p.type, p.season, p.episode]);

/** `seconds` of watching that ended at `end`, over the hours it took. */
function hoursUpTo(end: number, seconds: number): Hour[] {
	const out: Hour[] = [];
	let at = end;
	let left = seconds;
	while (left > 0.5) {
		const d = new Date(at);
		const intoHour = d.getMinutes() * 60 + d.getSeconds() + 1;
		const here = Math.min(left, intoHour);
		out.push({ day: localDay(at), hour: d.getHours(), seconds: here });
		left -= here;
		at -= here * 1000;
	}
	return out;
}

function playsIn(year: number, profile: number): Play[] {
	const from = new Date(year, 0, 1).getTime();
	const to = new Date(year + 1, 0, 1).getTime();
	const plays = new Map<string, Play>();
	for (const { day, hour, seconds, ...what } of watchedHours(year)) {
		const key = playKey(what);
		const play = plays.get(key) ?? { ...what, poster: '', tmdbId: 0, year: '', hours: [], seconds: 0, done: false };
		play.hours.push({ day, hour, seconds });
		play.seconds += seconds;
		plays.set(key, play);
	}
	for (const row of places(profile)) {
		// (A length of a second: ticked by hand. None: only lined up as the next episode.)
		if (row.duration <= 60) continue;
		const key = playKey(row);
		let play = plays.get(key);
		const at = timeOf(row.at);
		const reached = Math.min(row.place, row.duration);
		if (at >= from && at < to && reached > 1) {
			play ??= { ...row, hours: [], seconds: 0, done: false };
			plays.set(key, play);
			// Most of it is in the minutes kept: that's all there was. Else it began before those were.
			if (play.seconds < reached / 2) {
				play.hours.push(...hoursUpTo(at, reached - play.seconds));
				play.seconds = reached;
			}
			play.done = reached / row.duration >= WATCHED_TO;
		} else if (play) play.done = play.seconds / row.duration >= WATCHED_TO;
		if (play) Object.assign(play, { poster: row.poster, tmdbId: row.tmdbId, year: row.year });
	}
	return [...plays.values()];
}

/* ------------------------------------------------------------ the year's titles */

type Item = WrappedTitle & {
	/** Its number in the library (null: not in it). */
	entry: number | null;
	film: boolean;
	rating: number | null;
	/** Seconds (0: not known). */
	length: number;
	finished: string;
	seconds: number;
	episodes: number;
	plays: Play[];
	hours: Hour[];
	rewatches: number;
	/** The day it was added to the library ("2026-09-20"), when that's known. */
	added: string | null;
	first: string;
	last: string;
};

const plain = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const keyOf = (row: ListRow) => (row.sourceId && row.source !== 'manual' ? `${row.source}:${row.sourceId}` : `name:${plain(row.title)}|${row.year ?? ''}`);

/** Finds the list's title for something played: by TMDB's number, else its name (and a season's for its show). */
function finder(rows: ListRow[]) {
	const byKey = new Map(rows.map((row) => [keyOf(row), row]));
	const byName = new Map<string, ListRow[]>();
	for (const row of rows) byName.set(plain(row.title), [...(byName.get(plain(row.title)) ?? []), row]);
	const fits = (row: ListRow, type: string) => row.source !== 'tmdb' || Boolean(row.sourceId?.startsWith(`${type}:`));
	// (Once for each show, not for every episode of it.)
	const found = new Map<string, ListRow | undefined>();
	return (play: Play): ListRow | undefined => {
		const asked = JSON.stringify([play.title, play.type, play.tmdbId, play.year]);
		if (!found.has(asked)) found.set(asked, search(play));
		return found.get(asked);
	};
	function search(play: Play): ListRow | undefined {
		const numbered = play.tmdbId ? byKey.get(`tmdb:${play.type}:${play.tmdbId}`) : undefined;
		if (numbered) return numbered;
		const { title, year } = releaseParts(play.title, play.year);
		const name = plain(title);
		const same = (byName.get(name) ?? []).filter((row) => fits(row, play.type));
		if (same.length) return same.find((row) => String(row.year) === year) ?? (year && same.every((row) => row.year) && play.type === 'movie' ? undefined : same[0]);
		if (play.type !== 'tv' || name.length < 4) return undefined;
		// "Kaiju No. 8" for "Kaiju No. 8 Season 2": the longest name one of them starts with.
		return rows
			.filter((row) => fits(row, 'tv') && row.category !== 'movies' && plain(row.title).length >= 4 && (plain(row.title).startsWith(name) || name.startsWith(plain(row.title))))
			.sort((a, b) => plain(b.title).length - plain(a.title).length)[0];
	}
}

function itemsIn(year: number, profile: number, plays: Play[]): Item[] {
	const rows = listRows(profile);
	const imports = importDays(rows);
	const find = finder(rows);
	const items = new Map<string, Item>();
	const inYear = (day: string) => day.startsWith(`${year}-`);
	const itemOf = (row: ListRow): Item => {
		const key = keyOf(row);
		const kept = items.get(key);
		if (kept) return kept;
		const film = row.source === 'tmdb' ? Boolean(row.sourceId?.startsWith('movie:')) : row.category === 'movies';
		const item: Item = {
			key, title: row.title, year: row.year, poster: row.poster, entry: row.id, film,
			kind: row.category === 'anime' ? 'anime' : film ? 'movie' : 'tv',
			rating: row.rating, length: film ? (row.runtime ?? 0) * 60 : 0,
			finished: '', seconds: 0, episodes: 0, plays: [], hours: [], rewatches: row.rewatches ?? 0,
			added: row.added ? String(row.added).slice(0, 10) : null, first: '', last: ''
		};
		items.set(key, item);
		return item;
	};

	for (const row of rows) {
		if (!row.seen) continue;
		let day = watchedDay(row, imports);
		// Seen before, and again this year: only its last "Rewatched" says when.
		const again = timeOf(row.watched);
		if (!inYear(day) && row.rewatches > 0 && again - timeOf(row.added) > 3_600_000) day = localDay(again);
		if (inYear(day)) itemOf(row).finished = day;
	}
	for (const play of plays) {
		if (play.type !== 'movie' && play.type !== 'tv') continue;
		const row = find(play);
		let item: Item;
		if (row) item = itemOf(row);
		else {
			const { title, year: released } = releaseParts(play.title, play.year);
			const key = play.tmdbId ? `tmdb:${play.type}:${play.tmdbId}` : `name:${plain(title)}|${released}`;
			item = items.get(key) ?? {
				key, title, year: Number(released) || null, poster: play.poster || null, entry: null, film: play.type === 'movie',
				kind: play.type === 'movie' ? 'movie' : 'tv', rating: null, length: 0, finished: '', seconds: 0, episodes: 0, plays: [], hours: [], rewatches: 0, added: null, first: '', last: ''
			};
			items.set(key, item);
		}
		item.poster ??= play.poster || null;
		item.seconds += play.seconds;
		item.plays.push(play);
		item.hours.push(...play.hours);
		if (play.type === 'tv' && play.done) item.episodes++;
		if (play.type === 'movie' && play.done && !item.finished) item.finished = play.hours.map((h) => h.day).sort().at(-1) ?? '';
	}

	const list = [...items.values()];
	for (const item of list) {
		// A film finished, and little or none of it played here: its whole length, that day (at no known hour).
		const missing = item.film && item.finished ? item.length - item.seconds : 0;
		if (missing > item.length * 0.2) {
			item.hours.push({ day: item.finished, hour: -1, seconds: missing });
			item.seconds += missing;
		}
		const days = [...item.hours.filter((h) => h.seconds > 1).map((h) => h.day), ...(item.finished ? [item.finished] : [])].sort();
		item.first = days[0] ?? '';
		item.last = days.at(-1) ?? '';
	}
	return list.filter((item) => item.finished || item.seconds >= A_GLANCE).sort((a, b) => b.last.localeCompare(a.last) || b.seconds - a.seconds);
}

/* ------------------------------------------------------------ genres and actors */

type Actor = { id: string; name: string; photo: string | null; place: number };
type Facts = { genres: string[]; cast: Actor[] };

async function factsOf(items: Item[]): Promise<Map<Item, Facts>> {
	const facts = new Map<Item, Facts>();
	const genres = genresByEntry();
	const castOf = db.prepare(
		'SELECT p.source_id AS id, p.name, p.photo, ec.ord AS place FROM entry_cast ec JOIN people p ON p.id = ec.person_id WHERE ec.entry_id = ? AND ec.ord < ? ORDER BY ec.ord'
	);
	const unknown: Item[] = [];
	for (const item of items) {
		const known: Facts = item.entry === null ? { genres: [], cast: [] } : { genres: [...(genres.get(item.entry) ?? [])], cast: castOf.all(item.entry, MAIN_CAST) as Actor[] };
		facts.set(item, known);
		if (!known.genres.length && !known.cast.length && /^(tmdb:(movie|tv):\d+|anilist:\d+)$/.test(item.key)) unknown.push(item);
	}
	let asked = 0;
	const next = async (): Promise<void> => {
		const item = unknown.shift();
		if (!item) return;
		const [source, ...id] = item.key.split(':');
		const kept = getOrderCache(`details|${source}|${id.join(':')}`)?.value as Awaited<ReturnType<typeof fetchDetails>> | undefined;
		const details = kept ?? (asked++ < MOST_ASKED ? await fetchDetails(source, id.join(':')) : null);
		if (details?.title) {
			facts.set(item, {
				genres: [...new Set(details.tags.filter((tag) => tag.kind === 'genre').map((tag) => tasteOf(tag.name)).filter(Boolean))],
				cast: details.cast.slice(0, MAIN_CAST).map((one, place) => ({ id: one.sourceId, name: one.name, photo: one.photo ?? null, place }))
			});
			if (details.categorySlug === 'anime') item.kind = 'anime';
			item.year ??= details.year;
			item.poster ??= details.posterUrl;
			if (item.film && !item.length) item.length = (details.runtimeMinutes ?? 0) * 60;
		}
		return next();
	};
	await Promise.all([next(), next(), next()]);
	return facts;
}

/* ------------------------------------------------------------ Wrapped */

const minutes = (seconds: number) => Math.round(seconds / 60);
const sum = (list: number[]) => list.reduce((all, n) => all + n, 0);
const shown = ({ key, title, year, kind, poster }: Item): WrappedTitle => ({
	key, title, year, kind, poster,
	...(isHiddenFromFriends(currentProfile(), { title, key }) ? { hidden: true } : {})
});
const dayAfter = (day: string) => localDay(new Date(`${day}T12:00:00`).getTime() + 86_400_000);

/** The most days in a row, the latest when there are two. */
function longestRun(days: string[]): Wrapped['run'] {
	let best: Wrapped['run'] = null;
	let from = '';
	let length = 0;
	days.forEach((day, i) => {
		const follows = i > 0 && dayAfter(days[i - 1]) === day;
		length = follows ? length + 1 : 1;
		if (!follows) from = day;
		if (!best || length >= best.days) best = { days: length, from, to: day };
	});
	return best;
}

/** First, latest, oldest, newest and longest: each a different title. */
function marksOf(items: Item[]): Wrapped['marks'] {
	const marks: Wrapped['marks'] = [];
	const taken = new Set<Item>();
	const add = (mark: Wrapped['marks'][number]['mark'], list: Item[], note: (item: Item) => string | null) => {
		const item = list.find((one) => !taken.has(one));
		if (!item) return;
		taken.add(item);
		marks.push({ ...shown(item), mark, note: note(item) ?? '' });
	};
	const byYear = items.filter((item) => item.year).sort((a, b) => a.year! - b.year!);
	const films = items.filter((item) => item.film && item.length).sort((a, b) => b.length - a.length);
	add('First watched', [...items].sort((a, b) => a.first.localeCompare(b.first)), (item) => shortDay(item.first));
	add('Latest watched', items, (item) => shortDay(item.last));
	add('Oldest title', byYear, (item) => String(item.year));
	add('Longest movie', films, (item) => lengthText(minutes(item.length)));
	add('Newest title', [...byYear].reverse(), (item) => String(item.year));
	return marks;
}

function mangaIn(year: number, profile: number): Wrapped['manga'] {
	// (Page 0: marked read by hand, with "Read up to chapter…".)
	const rows = db
		.prepare(
			`SELECT json_extract(p.series, '$[0]') AS name, p.chapter, a.title, a.cover FROM manga_progress p
			 LEFT JOIN manga_progress_art a ON a.profile = p.profile AND a.series = p.series AND a.chapter = p.chapter
			 WHERE p.profile = ? AND p.finished = 1 AND p.page > 0 AND p.updated_at >= ? AND p.updated_at < ?
			 ORDER BY p.updated_at DESC`
		)
		.all(profile, new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()) as { name: string; chapter: string; title: string | null; cover: string | null }[];
	const series = new Map<string, { title: string; cover: string | null; chapters: Set<string> }>();
	for (const row of rows) {
		const one = series.get(row.name) ?? { title: row.title ?? row.name, cover: null, chapters: new Set<string>() };
		one.cover ??= row.cover;
		one.chapters.add(row.chapter);
		series.set(row.name, one);
	}
	const list = [...series.values()].map((one) => ({ ...one, chapters: one.chapters.size })).sort((a, b) => b.chapters - a.chapters);
	return list.length ? { chapters: sum(list.map((one) => one.chapters)), series: list.slice(0, 5) } : null;
}

/** The year for the current profile, or null when there's too little of it. */
export async function wrappedFor(year: number): Promise<Wrapped | null> {
	const profile = currentProfile();
	const hidden = contentVisibility();
	const plays = playsIn(year, profile);
	let items = itemsIn(year, profile, plays);
	const manga = hidden.hideManga ? null : mangaIn(year, profile);
	const enough = () => items.length + sum(items.map((item) => item.episodes)) + (manga?.chapters ?? 0) >= ENOUGH && items.length > 0;
	if (!enough()) return null;
	const facts = await factsOf(items);
	// (TMDB says which titles played outside the library are anime, so this has to come after factsOf.)
	if (hidden.hideAnime) items = items.filter((item) => item.kind !== 'anime');
	if (!enough()) return null;
	const episodes = sum(items.map((item) => item.episodes));

	const sports = plays.filter((play) => play.type === 'replay');
	const timeOn = (kind: Item['kind']) => minutes(sum(items.filter((item) => item.kind === kind).map((item) => item.seconds)));
	const split = { movie: timeOn('movie'), tv: timeOn('tv'), anime: timeOn('anime'), sports: minutes(sum(sports.map((play) => play.seconds))) };

	// Each day and hour: the seconds watched, and of what.
	const byDay = new Map<string, Map<Item | null, number>>();
	const hours = Array<number>(24).fill(0);
	const weekdays = Array<number>(7).fill(0);
	for (const [item, list] of [...items.map((one) => [one, one.hours] as const), [null, sports.flatMap((play) => play.hours)] as const]) {
		for (const { day, hour, seconds } of list) {
			const there = byDay.get(day) ?? new Map<Item | null, number>();
			there.set(item, (there.get(item) ?? 0) + seconds);
			byDay.set(day, there);
			if (hour >= 0) hours[hour] += seconds / 60;
			weekdays[new Date(`${day}T12:00:00`).getDay()] += seconds / 60;
		}
	}
	const secondsOn = (day: string) => sum([...byDay.get(day)!.values()]);
	const days = [...byDay.keys()].filter((day) => secondsOn(day) >= A_GLANCE).sort();
	const top = [...days].sort((a, b) => secondsOn(b) - secondsOn(a))[0];
	// (An episode belongs to the day most of it was watched.)
	const episodesOn = (item: Item, day: string) => item.plays.filter((play) => play.type === 'tv' && play.done && mostOf(play.hours) === day).length;

	const months = new Map<string, Item[]>();
	for (const item of [...items].sort((a, b) => (a.finished || a.last).localeCompare(b.finished || b.last))) {
		const month = (item.finished || item.last).slice(0, 7);
		months.set(month, [...(months.get(month) ?? []), item]);
	}
	const first = [...months.keys()].sort()[0];
	const last = [...months.keys()].sort().at(-1)!;
	const everyMonth = Array.from({ length: Number(last.slice(5)) - Number(first.slice(5)) + 1 }, (_, i) => `${year}-${String(Number(first.slice(5)) + i).padStart(2, '0')}`);

	const genres = new Map<string, number>();
	const people = new Map<string, { name: string; photo: string | null; titles: Item[]; weight: number }>();
	for (const item of items) {
		const known = facts.get(item)!;
		for (const name of known.genres) genres.set(name, (genres.get(name) ?? 0) + 1);
		for (const actor of known.cast) {
			const one = people.get(actor.id) ?? { name: actor.name, photo: actor.photo, titles: [], weight: 0 };
			one.titles.push(item);
			one.weight += 1 / (actor.place + 1);
			people.set(actor.id, one);
		}
	}
	const rated = items.filter((item) => item.rating !== null).sort((a, b) => b.rating! - a.rating! || b.seconds - a.seconds);
	const posters = (list: Item[]) => list.flatMap((item) => (item.poster ? [item.poster] : []));
	const shows = items.filter((item) => !item.film);

	// What surprised us in the year: a one-day binge, a comfort watch, a long wait, and three quick words about how they watch.
	const daysWith = (item: Item) => new Set(item.hours.filter((hour) => hour.seconds > 1).map((hour) => hour.day)).size;
	// The longest sitting: back-to-back active hours (nothing played in an hour between ends it),
	// whatever was watched, with the title that took most of that sitting.
	const session = (() => {
		type Bucket = { at: number; day: string; seconds: number; items: Map<Item, number> };
		const buckets = new Map<string, Bucket>();
		for (const item of items) {
			for (const hour of item.hours) {
				if (hour.seconds <= 0) continue;
				const key = `${hour.day}|${hour.hour}`;
				const at = Date.parse(`${hour.day}T00:00:00Z`) + hour.hour * 3_600_000;
				const one = buckets.get(key) ?? { at, day: hour.day, seconds: 0, items: new Map<Item, number>() };
				one.seconds += hour.seconds;
				one.items.set(item, (one.items.get(item) ?? 0) + hour.seconds);
				buckets.set(key, one);
			}
		}
		const ordered = [...buckets.values()].sort((a, b) => a.at - b.at);
		type Run = { item: Item; seconds: number; from: string; to: string; days: Set<string> };
		let best: Run | null = null;
		let run: Bucket[] = [];
		let last = 0;
		const settle = () => {
			if (!run.length) return;
			const seconds = sum(run.map((one) => one.seconds));
			if (seconds >= 90 * 60) {
				const totals = new Map<Item, number>();
				for (const bucket of run) for (const [item, value] of bucket.items) totals.set(item, (totals.get(item) ?? 0) + value);
				const [item] = [...totals].sort((a, b) => b[1] - a[1])[0];
				if (!best || seconds > best.seconds) best = { item, seconds, from: run[0].day, to: run[run.length - 1].day, days: new Set(run.map((one) => one.day)) };
			}
			run = [];
		};
		for (const bucket of ordered) {
			if (run.length && bucket.at - last > 3_600_000) settle();
			if (!run.length) run = [bucket];
			else run.push(bucket);
			last = bucket.at;
		}
		settle();
		if (!best) return null;
		const chosen: Run = best;
		let sessionEpisodes = 0;
		for (const play of chosen.item.plays) if (play.type === 'tv' && play.done && chosen.days.has(mostOf(play.hours))) sessionEpisodes++;
		return { title: shown(chosen.item), minutes: Math.round(chosen.seconds / 60), from: chosen.from, to: chosen.to, episodes: sessionEpisodes };
	})();

	let binge: Wrapped['binge'] = null;
	let bingeItem: Item | null = null;
	let bingeEpisodes = 0;
	for (const item of items) {
		const perDay = new Map<string, number>();
		for (const play of item.plays) {
			if (play.type !== 'tv' || !play.done) continue;
			const day = mostOf(play.hours);
			if (day) perDay.set(day, (perDay.get(day) ?? 0) + 1);
		}
		for (const [day, count] of perDay) {
			if (count >= 3 && (count > bingeEpisodes || (count === bingeEpisodes && item.seconds > (bingeItem?.seconds ?? 0)))) {
				bingeItem = item;
				bingeEpisodes = count;
				binge = { title: shown(item), episodes: count, day };
			}
		}
	}
	const mostRewatched = items.filter((item) => item.rewatches > 0).sort((a, b) => b.rewatches - a.rewatches || b.seconds - a.seconds)[0];
	const mostReturned = [...items].filter((item) => item.seconds >= A_GLANCE).sort((a, b) => daysWith(b) - daysWith(a) || b.seconds - a.seconds)[0];
	const rewatchTimes = mostRewatched ? mostRewatched.rewatches + 1 : 0;
	const comfort: Wrapped['comfort'] = mostRewatched
		? { title: shown(mostRewatched), note: `Watched ${rewatchTimes} times` }
		: mostReturned && daysWith(mostReturned) >= 3
			? { title: shown(mostReturned), note: `Watched on ${daysWith(mostReturned)} different days` }
			: null;
	let wait: Wrapped['wait'] = null;
	for (const item of items) {
		if (!item.added || !item.first || !/^\d{4}-\d{2}-\d{2}$/.test(item.added) || !/^\d{4}-\d{2}-\d{2}$/.test(item.first)) continue;
		const waited = Math.round((Date.parse(`${item.first}T12:00:00Z`) - Date.parse(`${item.added}T12:00:00Z`)) / 86_400_000);
		if (Number.isFinite(waited) && waited >= 60 && (!wait || waited > wait.days)) wait = { title: shown(item), since: item.added, days: waited };
	}
	const totalMinutes = sum(hours);
	const contentMinutes = split.movie + split.tv + split.anime;
	const share = (value: number, total = totalMinutes) => (total > 0 ? value / total : 0);
	const peakHour = hours.indexOf(Math.max(...hours));
	const nightShare = share(hours[22] + hours[23] + hours[0] + hours[1] + hours[2]);
	const morningShare = share(hours[5] + hours[6] + hours[7] + hours[8] + hours[9]);
	const weekendShare = share(weekdays[0] + weekdays[6], sum(weekdays));
	const animeShare = share(split.anime, contentMinutes);
	const filmShare = share(split.movie, contentMinutes);
	const seriesShare = share(split.tv + split.anime, contentMinutes);
	const daysSpan = Math.max(1, Math.round((Date.parse(`${last}-01T12:00:00Z`) - Date.parse(`${first}-01T12:00:00Z`)) / 86_400_000) + 1);
	const timeLabel = nightShare >= 0.3 || ((peakHour >= 22 || peakHour <= 2) && nightShare >= 0.15) ? 'Night owl'
		: morningShare >= 0.3 || ((peakHour >= 5 && peakHour <= 9) && morningShare >= 0.15) ? 'Early bird'
			: peakHour >= 17 && peakHour <= 22 ? 'Evening viewer' : 'Daytime watcher';
	const habitLabel = binge ? 'Binge-watcher'
		: weekendShare >= 0.45 ? 'Weekend warrior'
			: days.length >= 150 || days.length >= daysSpan * 0.5 ? 'Daily watcher' : 'Slow burn';
	const genreTotal = sum([...genres.values()]);
	const topGenre = [...genres].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
	const genreLabels: Record<string, string> = {
		Comedy: 'Comedy soul', Action: 'Adrenaline chaser', Adventure: 'Adrenaline chaser',
		Horror: 'Thrill seeker', Thriller: 'Thrill seeker', Mystery: 'Thrill seeker', Crime: 'Thrill seeker',
		'Science Fiction': 'World builder', Fantasy: 'World builder', Romance: 'Hopeless romantic',
		Animation: 'Animation fan', Family: 'Animation fan', Documentary: 'Truth seeker', Drama: 'Drama devotee'
	};
	const tasteLabel = animeShare >= 0.5 ? 'Anime devotee'
		: filmShare >= 0.6 ? 'Film buff'
			: (topGenre && genreLabels[topGenre[0]])
				?? (genres.size >= 5 && topGenre && topGenre[1] / Math.max(1, genreTotal) <= 0.3 ? 'Genre explorer' : seriesShare >= 0.6 ? 'Series loyalist' : 'Genre explorer');
	const persona: Wrapped['persona'] = {
		time: { label: timeLabel, note: `Most watching around ${hourName(peakHour)}` },
		habit: {
			label: habitLabel,
			note: binge ? `${binge.episodes} episodes in one day`
				: weekendShare >= 0.45 ? `${Math.round(weekendShare * 100)}% of your time on weekends`
					: `Watched on ${days.length} days`
		},
		taste: {
			label: tasteLabel,
			note: tasteLabel === 'Anime devotee' ? `${Math.round(animeShare * 100)}% of your time in anime`
				: tasteLabel === 'Film buff' ? `${Math.round(filmShare * 100)}% of your time in films`
					: tasteLabel === 'Series loyalist' ? `${Math.round(seriesShare * 100)}% of your time in shows`
						: tasteLabel === 'Genre explorer' ? `${genres.size} different genres`
							: `Top genre: ${topGenre?.[0] ?? ''}`
		}
	};

	return {
		year,
		name: listProfiles().find((one) => one.id === profile)?.name ?? '',
		from: days[0] ?? items.at(-1)!.first,
		to: days.at(-1) ?? items[0].last,
		minutes: { ...split, all: split.movie + split.tv + split.anime + split.sports },
		counts: { movies: items.filter((item) => item.film && item.finished).length, shows: shows.length, episodes },
		posters: posters(items).slice(0, 80),
		moviePosters: posters(items.filter((item) => item.film)).slice(0, 24),
		showPosters: posters([...shows].sort((a, b) => b.seconds - a.seconds)).slice(0, 24),
		mostWatched: shows.filter((item) => item.seconds >= A_GLANCE).sort((a, b) => b.seconds - a.seconds).slice(0, 5).map((item) => ({ ...shown(item), minutes: minutes(item.seconds), episodes: item.episodes })),
		rated: rated.slice(0, 5).map((item) => ({ ...shown(item), rating: item.rating! })),
		average: rated.length ? Math.round((sum(rated.map((item) => item.rating!)) / rated.length) * 10) / 10 : null,
		genres: [...genres].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 5),
		people: [...people.values()]
			.filter((one) => one.titles.length > 1)
			.sort((a, b) => b.titles.length - a.titles.length || b.weight - a.weight)
			.slice(0, 5)
			.map((one) => ({ name: one.name, photo: one.photo, titles: one.titles.map(shown) })),
		months: everyMonth.map((month) => ({
			month,
			titles: (months.get(month) ?? []).map(shown),
			minutes: minutes(sum(days.filter((day) => day.startsWith(month)).map(secondsOn)))
		})),
		biggest: top
			? {
					day: top,
					minutes: minutes(secondsOn(top)),
					titles: [...byDay.get(top)!]
						.flatMap(([item, seconds]) => (item && seconds >= A_GLANCE ? [{ item, seconds }] : []))
						.sort((a, b) => b.seconds - a.seconds)
						.slice(0, 5)
						.map(({ item }) => ({ ...shown(item), episodes: episodesOn(item, top) }))
				}
			: null,
		run: longestRun(days),
		hours: hours.map(Math.round),
		weekdays: weekdays.map(Math.round),
		marks: marksOf(items),
		manga,
		session,
		binge,
		comfort,
		wait,
		persona
	};
}

/** The day most of it was watched. */
function mostOf(hours: Hour[]): string {
	const days = new Map<string, number>();
	for (const h of hours) days.set(h.day, (days.get(h.day) ?? 0) + h.seconds);
	return [...days].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** Wide pictures and title logos for the titles shown large (TMDB's, kept a day as everywhere). */
export async function wrappedArt(w: Wrapped): Promise<WrappedArt> {
	const large = [w.mostWatched[0], w.rated[0], w.biggest?.titles[0], w.marks.find((one) => one.mark === 'Latest watched'), w.mostWatched[1], w.binge?.title, w.session?.title, w.comfort?.title, w.wait?.title];
	const titles = new Map(large.flatMap((one) => (one && /^(tmdb|anilist):/.test(one.key) ? [[one.key, one] as const] : [])));
	const art: WrappedArt = {};
	await Promise.all(
		[...titles.values()].map(async ({ key, title, year }) => {
			const found = await homeBackdropFor({ key, title, year, backdrop: null }).catch(() => null);
			if (found) art[key] = { backdrop: found.url, logo: found.logo };
		})
	);
	return art;
}

/* ------------------------------------------------------------ where it's offered */

/** Titles finished and episodes played in a year, counted quickly: whether there's a Wrapped to show. */
function countIn(year: number, profile: number): number {
	const day = `${year}-%`;
	const span = [new Date(year, 0, 1), new Date(year + 1, 0, 1)].map((d) => d.toISOString().slice(0, 19).replace('T', ' '));
	const hideAnime = contentVisibility().hideAnime;
	const played = db.prepare(`SELECT COUNT(*) AS n FROM watch_progress w WHERE w.profile = ? AND w.duration > 60 AND w.updated_at >= ? AND w.updated_at < ?
		${hideAnime ? (profile === MAIN_PROFILE
			? "AND NOT EXISTS (SELECT 1 FROM entries e JOIN categories c ON c.id = e.category_id WHERE c.slug = 'anime' AND e.title = w.title)"
			: "AND NOT EXISTS (SELECT 1 FROM profile_titles p WHERE p.profile = w.profile AND p.category = 'anime' AND p.title = w.title)") : ''}`)
		.get(profile, ...span) as { n: number };
	const finished = db
		.prepare(
			profile === MAIN_PROFILE
				? `SELECT COUNT(*) AS n FROM entries e ${hideAnime ? 'JOIN categories c ON c.id = e.category_id' : ''} WHERE e.status IN ${WATCHED_SQL} AND e.finished_on LIKE ? ${hideAnime ? "AND c.slug != 'anime'" : ''}`
				: `SELECT COUNT(*) AS n FROM profile_titles WHERE status IN ${WATCHED_SQL} AND updated_at LIKE ? AND profile = ? ${hideAnime ? "AND category != 'anime'" : ''}`
		)
		.get(...(profile === MAIN_PROFILE ? [day] : [day, profile])) as { n: number };
	return played.n + finished.n;
}

/** Every year the current profile can look back on, the latest first: this one from December. */
export function wrappedYears(now = new Date()): number[] {
	const latest = now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1;
	const years: number[] = [];
	for (let year = latest; year > latest - 10 && year >= FIRST_WRAPPED_YEAR; year--) if (countIn(year, currentProfile()) >= ENOUGH) years.push(year);
	return years;
}

/** The years each profile took off its Home, as {"0": [2026]}. */
function hiddenYears(): Record<string, number[]> {
	try {
		return JSON.parse(readSettings().wrappedHidden ?? '{}') as Record<string, number[]>;
	} catch {
		return {};
	}
}

export const wrappedHidden = (year: number) => (hiddenYears()[String(currentProfile())] ?? []).includes(year);

export function hideWrapped(year: number, hide: boolean): void {
	const all = hiddenYears();
	const mine = (all[String(currentProfile())] ?? []).filter((one) => one !== year);
	all[String(currentProfile())] = hide ? [...mine, year] : mine;
	updateSettings({ wrappedHidden: JSON.stringify(all) });
}

/** What Home shows in December and early January: null when it isn't time, there's too little, or it was taken off. */
export async function wrappedOffer(now = new Date()): Promise<WrappedOffer | null> {
	const year = wrappedSeason(now);
	const profile = currentProfile();
	if (year === null || wrappedHidden(year) || countIn(year, profile) < ENOUGH) return null;
	const hidden = contentVisibility();
	const noAnime = hidden.hideAnime;
	const finished = db
		.prepare(
			profile === MAIN_PROFILE
				? `SELECT e.poster_url AS poster FROM entries e LEFT JOIN categories c ON c.id = e.category_id
					WHERE e.status IN ${WATCHED_SQL} AND e.finished_on LIKE ? AND e.poster_url <> '' ${noAnime ? "AND c.slug != 'anime'" : ''}
					ORDER BY e.finished_on DESC, e.id DESC LIMIT 16`
				: `SELECT poster_url AS poster FROM profile_titles WHERE status IN ${WATCHED_SQL} AND updated_at LIKE ? AND poster_url <> '' AND profile = ? ${noAnime ? "AND category != 'anime'" : ''} ORDER BY updated_at DESC LIMIT 16`
		)
		.all(...(profile === MAIN_PROFILE ? [`${year}-%`] : [`${year}-%`, profile])) as { poster: string }[];
	let played = db
		.prepare(`SELECT w.poster_url AS poster, w.title, w.type, w.tmdb_id AS tmdbId, w.release_year AS year FROM watch_progress w WHERE w.profile = ? AND w.poster_url <> '' AND w.type IN ('movie', 'tv') AND w.updated_at LIKE ?
			${noAnime ? (profile === MAIN_PROFILE
				? "AND NOT EXISTS (SELECT 1 FROM entries e JOIN categories c ON c.id = e.category_id WHERE c.slug = 'anime' AND e.title = w.title)"
				: "AND NOT EXISTS (SELECT 1 FROM profile_titles p WHERE p.profile = w.profile AND p.category = 'anime' AND p.title = w.title)") : ''}
			GROUP BY w.title ORDER BY MAX(w.updated_at) DESC LIMIT 16`)
		.all(profile, `${year}-%`) as { poster: string; title: string; type: string; tmdbId: number | null; year: string | number | null }[];
	if (noAnime && played.length) {
		// (Watched outside the library: ask TMDB, kept a month per title, so those anime don't show on the card.)
		const isAnime = await mapLimit(played, 8, async (row) => {
			if (row.tmdbId) return isAnimeKey(`tmdb:${row.type}:${row.tmdbId}`).catch(() => false);
			const known = await Promise.race([
				titleLanguage(row.title, row.type, String(row.year ?? '')).catch(() => null),
				new Promise<null>((late) => setTimeout(() => late(null), 1500))
			]);
			return known?.anime === true;
		});
		played = played.filter((_, i) => !isAnime[i]);
	}
	return { year, posters: [...new Set([...finished, ...played].map((row) => row.poster))].slice(0, 16) };
}
