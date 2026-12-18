/**
 * An anime's OVAs, specials and films from every site, put together as one Specials list.
 *
 * Each site has its own names for them: "The Movie 1 - Crimson Sakura Chapter" on one is "Shinyaku
 * Benizakura-hen" on another. Going by names alone, Gintama's Specials had 33 rows for 20 things, and
 * Attack on Titan's three OADs were there three times (2026-12-14). But the sites also say which
 * number each one has on MyAnimeList or AniList, and that settles it. Where a site doesn't, its names
 * (with AniList's other names for it), the year and how many episodes it has must agree.
 *
 * Then each one gets its place:
 *   - the same thing as one of TMDB's specials, by the days they came out: TMDB's number and name;
 *   - really one of the show's episodes (Attack on Titan's Final Chapters): with that episode;
 *   - a film TMDB has: left out, as the show's films are listed by themselves and play as films;
 *   - the rest: after TMDB's, oldest first, under its English name.
 */
import { normalizeTitle } from '../metadata/types';
import { anilistResting, anilistSaidWait } from '../metadata/anilistNodes';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { filmsOfShow, spinOffsOf, startsOfName, type ShowFilm } from '../showFilms';
import { isSameFilm } from '../../inlineExtras';
import { showBackdrops, tmdbSeasonEpisodes, type TvEpisode } from '../tvEpisodes';
import type { TmdbShow } from '../combinedEpisodes';
import type { FileOption } from '../showbox';
import type { AnimeCopies } from './index';

/** What a site says about one OVA, special or film, to tell whether another site's is the same. */
export type Release = {
	/** Its numbers on MyAnimeList and AniList. */
	mal?: number;
	anilist?: number;
	names: string[];
	year: number | null;
	/** The day it came out, when the site says. */
	start?: string | null;
	film: boolean;
	/** How many episodes it has in all (0: the site doesn't say). */
	count: number;
};

/** A row for the Specials list (season 0), or more copies for one of the show's own episodes. */
export type PlacedSpecial = {
	season: number;
	episode: number;
	files: FileOption[];
	specialKey: string;
	name?: string;
	/** Only for one of TMDB's, which go between the episodes they came out with (inlineExtras.ts). */
	airDate?: string | null;
	still?: string | null;
	runtime?: number | null;
	/** A film TMDB has of several of these together (KonoSuba's two-part Bonus Stage): not listed beside them. */
	film?: number;
};

const DAY = 24 * 60 * 60 * 1000;
/** What AniList or TMDB hasn't said by then is done without this time, and kept for the next. */
const WAIT = 2500;
const within = <T>(work: Promise<T>, otherwise: T): Promise<T> =>
	Promise.race([work.catch(() => otherwise), new Promise<T>((late) => setTimeout(() => late(otherwise), WAIT))]);

/* ------------------------------------------------ what AniList says about each */

type Facts = {
	mal: number | null;
	anilist: number;
	english: string;
	romaji: string;
	names: string[];
	film: boolean;
	/** A season of a series (on TV, or full episodes put online), whatever a site files it under. */
	season: boolean;
	episodes: number;
	minutes: number;
	/** The days its first and last episodes came out. */
	start: string | null;
	end: string | null;
	year: number | null;
	picture: string | null;
};

const QUERY = `query ($ids: [Int], $mals: [Int]) {
  a: Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ...facts } }
  b: Page(perPage: 50) { media(idMal_in: $mals, type: ANIME) { ...facts } }
}
fragment facts on Media {
  id idMal title { romaji english native } synonyms format episodes duration bannerImage
  startDate { year month day } endDate { year month day }
}`;

type FuzzyDate = { year: number | null; month: number | null; day: number | null } | null;
type Media = {
	id: number; idMal: number | null; title: { romaji: string | null; english: string | null; native: string | null }; synonyms: string[] | null;
	format: string | null; episodes: number | null; duration: number | null; bannerImage: string | null; startDate: FuzzyDate; endDate: FuzzyDate;
};
const dateOf = (d: FuzzyDate) => (d?.year && d.month && d.day ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` : null);

const factsKeys = (release: Release) => [release.anilist ? `al:${release.anilist}` : '', release.mal ? `mal:${release.mal}` : ''].filter(Boolean);
const keptFacts = (key: string) => {
	const kept = getOrderCache(`anime-release|${key}`);
	return kept && Date.now() - kept.at < 60 * DAY ? { facts: kept.value as Facts | null } : undefined;
};
const factsOf = (release: Release): Facts | undefined => factsKeys(release).map((key) => keptFacts(key)?.facts).find(Boolean) ?? undefined;

/** AniList's facts for the ones not known yet, in one request; kept for two months. */
async function askAnilist(releases: Release[]): Promise<void> {
	const unknown = releases.filter((r) => r.anilist || r.mal).filter((r) => !factsKeys(r).some((key) => keptFacts(key)));
	const ids = [...new Set(unknown.flatMap((r) => r.anilist ?? []))].slice(0, 50);
	const mals = [...new Set(unknown.flatMap((r) => (r.anilist ? [] : (r.mal ?? []))))].slice(0, 50);
	if ((!ids.length && !mals.length) || anilistResting()) return;
	const response = await fetch('https://graphql.anilist.co', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
		body: JSON.stringify({ query: QUERY, variables: { ids, mals } }),
		signal: AbortSignal.timeout(10_000)
	});
	if (response.status === 429) anilistSaidWait(response);
	if (!response.ok) return;
	const data = ((await response.json()) as { data?: { a?: { media?: Media[] }; b?: { media?: Media[] } } }).data;
	if (!data) return;
	const missing = new Set([...ids.map((id) => `al:${id}`), ...mals.map((mal) => `mal:${mal}`)]);
	for (const m of [...(data.a?.media ?? []), ...(data.b?.media ?? [])]) {
		const facts: Facts = {
			mal: m.idMal, anilist: m.id, english: m.title.english ?? '', romaji: m.title.romaji ?? '',
			names: [m.title.english, m.title.romaji, m.title.native, ...(m.synonyms ?? [])].filter((name): name is string => Boolean(name)),
			film: m.format === 'MOVIE', season: m.format === 'TV' || (m.format === 'ONA' && (m.duration ?? 0) >= 15),
			episodes: m.episodes ?? 0, minutes: m.duration ?? 0,
			start: dateOf(m.startDate), end: dateOf(m.endDate), year: m.startDate?.year ?? null, picture: m.bannerImage
		};
		for (const key of [`al:${m.id}`, ...(m.idMal ? [`mal:${m.idMal}`] : [])]) {
			missing.delete(key);
			// (One without its day yet is asked about again in three days.)
			saveOrderCache(`anime-release|${key}`, facts, facts.start ? Date.now() : Date.now() - 57 * DAY);
		}
	}
	// (A number AniList doesn't have: again in a week.)
	for (const key of missing) saveOrderCache(`anime-release|${key}`, null, Date.now() - 53 * DAY);
}

/* ------------------------------------------------ telling them apart */

const words = (name: string) => normalizeTitle(name).split(' ').filter(Boolean);
/** Words one site has in a name and the next hasn't. */
const FILLER = new Set(['the', 'movie', 'film', 'gekijouban', 'gekijoban']);
const releaseName = (name: string) =>
	words(name)
		.filter((w) => !FILLER.has(w))
		.map((w) => (w === 'oad' ? 'ova' : w))
		.join(' ');

type Part = { files: FileOption[]; name?: string; specialKey: string; tmdbEpisode?: number; likely?: number };
/** One release: its episodes by their own numbers. */
type Group = { release: Release | null; facts?: Facts; parts: Map<number, Part>; /** How many episodes it has, once that's settled. */ size: number };

function isSame(a: Group, b: Group): boolean {
	const [one, other] = [a.release, b.release];
	if (!one || !other) return false;
	if (one.mal && other.mal) return one.mal === other.mal;
	if (one.anilist && other.anilist) return one.anilist === other.anilist;
	if (one.film !== other.film) return false;
	if (one.year && other.year && Math.abs(one.year - other.year) > 1) return false;
	// (A site may have fewer of its episodes, never more.)
	const most = (group: Group) => Math.max(...group.parts.keys());
	if ((one.count && most(b) > one.count) || (other.count && most(a) > other.count)) return false;
	const names = new Set(one.names.map(releaseName).filter((name) => name.length > 2));
	return other.names.some((name) => names.has(releaseName(name)));
}

function addFiles(part: Part, from: Part): void {
	for (const file of from.files) if (!part.files.some((f) => f.shareKey === file.shareKey && f.fid === file.fid)) part.files.push(file);
	part.tmdbEpisode ??= from.tmdbEpisode;
	part.likely ??= from.likely;
}

function join(into: Group, from: Group): void {
	for (const [number, part] of from.parts) {
		const own = into.parts.get(number);
		if (own) addFiles(own, part);
		else into.parts.set(number, part);
	}
	into.facts ??= from.facts;
	const [one, other] = [into.release, from.release];
	if (one && other) into.release = { ...one, mal: one.mal ?? other.mal, anilist: one.anilist ?? other.anilist, names: [...new Set([...one.names, ...other.names])], year: one.year ?? other.year, start: one.start ?? other.start, count: one.count || other.count };
	else into.release ??= other;
}

/** The same release from several sites as one; the ones told apart best (by their numbers) first. */
function joined(groups: Group[]): Group[] {
	const out: Group[] = [];
	const known = (group: Group) => Number(Boolean(group.facts)) * 2 + Number(Boolean(group.release?.mal || group.release?.anilist));
	// A single special is its own first episode, whatever a site numbers it ("14", for one between 14 and 15).
	for (const group of groups) {
		if (group.release?.count !== 1) continue;
		const only = group.parts.size === 1 ? [...group.parts.values()][0] : undefined;
		if (only) group.parts = new Map([[1, only]]);
		// (Fanyme has My Hero Academia's fourth film with a whole season's 25 episodes.)
		else if (group.release.film && group.parts.has(1)) group.parts = new Map([[1, group.parts.get(1)!]]);
	}
	for (const group of [...groups].sort((a, b) => known(b) - known(a))) {
		const same = out.find((other) => isSame(other, group));
		if (same) join(same, group);
		else out.push(group);
	}
	return out;
}

function gather(listings: Map<string, AnimeCopies>[]): Group[] {
	const groups: Group[] = [];
	// A number checked by hand ("34708:0:3"), and a copy whose site says nothing about its release, go by the key.
	const byKey = new Map<string, Part>();
	const handKept = (key: string) => /^\d+:0:\d+$/.test(key);
	for (const list of listings) {
		const here = new Map<Release | string, Group>();
		for (const [key, { files, name, specialKey, tmdbEpisode, likelyEpisode, release, part: number = 1 }] of list) {
			if (!key.startsWith('0-') || !specialKey || !files.length) continue;
			const part: Part = { files: [...files], name, specialKey, tmdbEpisode, likely: likelyEpisode };
			const known = byKey.get(specialKey);
			if (known && (handKept(specialKey) || !release)) {
				addFiles(known, part);
				continue;
			}
			if (!known) byKey.set(specialKey, part);
			const group = here.get(release ?? specialKey) ?? { release: release ?? null, parts: new Map<number, Part>(), size: 0 };
			here.set(release ?? specialKey, group);
			const twice = group.parts.get(number);
			if (twice) addFiles(twice, part);
			else group.parts.set(number, part);
		}
		groups.push(...here.values());
	}
	return groups;
}

/* ------------------------------------------------ their places */

const day = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY;
const apart = (a: string | null | undefined, b: string | null | undefined) => (a && b ? Math.abs(day(a) - day(b)) : Infinity);
/** Words that say what kind of thing it is, not which. */
const KIND = new Set(['ova', 'oad', 'special', 'specials', 'episode', 'part', 'season', 'the', 'movie', 'film', 'tv', 'of', 'no', 'a', 'and', 'in', 'to']);

/** Whether a name is one of the group's: what both add to the show's name is the same, or one says all the other does. */
function sameWords(name: string, group: Group, showWords: Set<string>): boolean {
	const own = (text: string) => words(text).filter((w) => !showWords.has(w) && !KIND.has(w) && !/^\d+$/.test(w));
	const telling = (list: string[]) => list.length >= 2 || (list.length === 1 && list[0].length >= 5);
	const wanted = own(name);
	if (!telling(wanted)) return false;
	return (group.release?.names ?? []).map(own).some((theirs) => telling(theirs) && (theirs.every((w) => wanted.includes(w)) || wanted.every((w) => theirs.includes(w))));
}

/** (Between shorts every minute tells: two of five minutes among The Apothecary Diaries' 24 of two.) */
const lengthFits = (tmdb: number | null, anilist: number) => !tmdb || !anilist || Math.abs(tmdb - anilist) <= Math.max(Math.min(tmdb, anilist) < 8 ? 2 : 4, 0.35 * Math.max(tmdb, anilist));

/** What the parts of one thing share in TMDB's names: "Chibi Theater: Fly, Cadets, Fly!: Day 1 / Day 2" → "chibi theater". */
export const runName = (name: string) => normalizeTitle(name.split(/:\s|\s[-–]\s|\(/)[0]).replace(/(?:\s+(?:\d+|episode|part|volume|day))+$/, '');

/** Which of TMDB's specials a release's episodes are, by its own numbers (none when it isn't certain). */
function slotsOf(group: Group, season: TvEpisode[], used: Set<number>, showWords: Set<string>): Map<number, number> {
	const out = new Map<number, number>();
	const numbers = [...group.parts.keys()].sort((a, b) => a - b);
	// Said outright (hand-checked lists, a name that fits only one).
	for (const n of numbers) {
		const said = group.parts.get(n)!.tmdbEpisode;
		if (said && !used.has(said)) out.set(n, said);
	}
	if (out.size) return out;
	const most = Math.max(...numbers);
	const count = group.release?.count || most;
	const free = season.filter((e) => e.airDate && !used.has(e.episode));
	const inOrder = (list: TvEpisode[]) => {
		const sorted = [...list].sort((a, b) => a.airDate!.localeCompare(b.airDate!) || a.episode - b.episode);
		for (const n of numbers) if (sorted[n - 1]) out.set(n, sorted[n - 1].episode);
		return out;
	};
	const { end, minutes = 0 } = group.facts ?? {};
	const start = group.release?.start;
	if (start) {
		const last = count > 1 ? (end ?? start) : start;
		const meanwhile = (e: TvEpisode) => Boolean(e.airDate) && day(e.airDate!) >= day(start) - 3 && day(e.airDate!) <= day(last) + 3;
		if (most > 2) {
			// A site may have all that came after it in one: Attack on Titan's three OADs and the five since
			// are eight episodes there (and three things elsewhere, so some may have been placed already).
			const since = season.filter((e) => e.airDate && day(e.airDate) >= day(start) - 3 && lengthFits(e.runtime, minutes));
			if (since.length === most && since.some((e) => apart(e.airDate, start) <= 31)) return inOrder(since);
		}
		const then = free.filter((e) => meanwhile(e) && lengthFits(e.runtime, minutes));
		if (then.length === count) return inOrder(then);
		const named = then.filter((e) => sameWords(e.name, group, showWords));
		if (named.length === count) return inOrder(named);
		const thatDay = then.filter((e) => apart(e.airDate, start) === 0);
		if (count === 1 && thatDay.length === 1) return inOrder(thatDay);
		if (count > 1) {
			// In cinemas first, on TV or disc some weeks later (KonoSuba's Bonus Stage): TMDB has no others from about then.
			const about = free.filter((e) => apart(e.airDate, start) <= 120 && lengthFits(e.runtime, minutes));
			if (about.length === count && new Set(about.map((e) => e.airDate)).size === 1) return inOrder(about);
			// Weekly from its first day, where the last one's isn't known.
			const weekly = free.filter((e) => day(e.airDate!) >= day(start) - 3 && day(e.airDate!) <= day(start) + 7 * count);
			if (!end && weekly.length === count) return inOrder(weekly);
		}
		if (count > 2) {
			// One of TMDB's runs of shorts, where it has their lengths wrong.
			const runs = new Map<string, TvEpisode[]>();
			for (const e of free.filter(meanwhile)) runs.set(runName(e.name), [...(runs.get(runName(e.name)) ?? []), e]);
			const fitting = [...runs.values()].filter((run) => run.length === count);
			if (fitting.length === 1) return inOrder(fitting[0]);
		}
	}
	const year = group.release?.year;
	const called = (list: TvEpisode[]) => list.filter((e) => e.airDate && (!year || Math.abs(Number(e.airDate.slice(0, 4)) - year) <= 1) && sameWords(e.name, group, showWords));
	const named = called(free);
	if (named.length === count) return inOrder(named);
	// From a site that doesn't say which it is, it may be one that's placed already.
	if (!group.facts && called(season).length === count) return inOrder(called(season));
	// The site's own guess, by the year alone, where the days aren't known.
	if (!start) {
		for (const n of numbers) {
			const likely = group.parts.get(n)!.likely;
			if (likely && !used.has(likely)) out.set(n, likely);
		}
	}
	return out;
}

/**
 * What a season's episodes past TMDB's last one are, when TMDB has them as specials: Attack on Titan's
 * two Final Chapters are episodes 29 and 30 on Showbox. The one run of just as many that came out after
 * the season ended (`after`) and before the next (`before`). By episode number.
 */
export function specialsAtTheEnd(episodes: number[], after: string, before: string | null, season: TvEpisode[]): Map<number, TvEpisode> {
	const later = season.filter((e) => e.airDate && day(e.airDate) > day(after) && (!before || day(e.airDate) < day(before)) && (e.runtime ?? 20) >= 20);
	const runs = new Map<string, TvEpisode[]>();
	for (const e of later) runs.set(runName(e.name), [...(runs.get(runName(e.name)) ?? []), e]);
	const fitting = episodes.length > 1 ? [...runs.values()].filter((run) => run.length === episodes.length) : later.length === 1 ? [later] : [];
	if (fitting.length !== 1) return new Map();
	const run = fitting[0].sort((a, b) => a.airDate!.localeCompare(b.airDate!) || a.episode - b.episode);
	return new Map([...episodes].sort((a, b) => a - b).map((episode, i) => [episode, run[i]]));
}

/** The film TMDB lists for the show that this is, if any: it has its own place among the show's films. */
function listedFilm(group: Group, films: ShowFilm[], showWords: Set<string>): ShowFilm | undefined {
	const { release } = group;
	if (!release?.film || group.parts.size > 1) return undefined;
	const names = new Set(release.names.map(releaseName));
	const thatYear = films.filter((film) => !release.year || !film.year || Math.abs(film.year - release.year) <= 1);
	const named = thatYear.filter((film) => names.has(releaseName(film.title)));
	// (One has "Infinity Castle", the other "Infinity Castle - Part 1: Akaza Returns".)
	const alike = named.length ? named : thatYear.filter((film) => sameWords(film.title, group, showWords));
	return films.find((film) => apart(release.start, film.date) <= 12) ?? (alike.length === 1 ? alike[0] : named[0]);
}

/**
 * The film TMDB has an OVA as as well: named after it ("Re:ZERO … The Frozen Bond"), or out the same day
 * with words in common. `row`: the row's own name and day. `whole`: the film is this one row, not several
 * of them together.
 */
function alsoFilm(group: Group, row: { name?: string; airDate?: string | null }, films: ShowFilm[], showWords: Set<string>): { id: number; whole: boolean } | undefined {
	const own = (text: string) => words(text).filter((w) => !showWords.has(w) && !KIND.has(w) && w.length > 3);
	const thatDay = (film: ShowFilm, date: string | null | undefined) => {
		if (apart(film.date, date) > 1) return false;
		const title = own(film.title);
		return sameWords(film.title, group, showWords) || (group.release?.names ?? []).some((name) => own(name).filter((w) => title.includes(w)).length >= 2);
	};
	const itself = films.find((film) => isSameFilm(row, film)) ?? films.find((film) => thatDay(film, row.airDate));
	if (itself) return { id: itself.id, whole: true };
	// (Not by the show's name alone: "Gintama: The Movie" isn't every OVA of Gintama's.)
	const names = new Set((group.release?.names ?? []).map(releaseName).filter((name) => words(name).some((w) => !showWords.has(w))));
	const release = films.find((film) => thatDay(film, group.release?.start)) ??
		films.find((film) => names.has(releaseName(film.title)) && Math.abs((film.year ?? 0) - (group.release?.year ?? 0)) <= 1);
	return release && { id: release.id, whole: group.size <= 1 };
}

/**
 * Whether a release is another series' (a special of Fairy Tail: 100 Years Quest's, or of Naruto
 * Shippuden's): its name goes on from that one's, which goes on from this show's. ("Shippuuden" here,
 * "Shippuden" there.) One that is only the name itself stays: Gintama's The Semi-Final is a series on
 * TMDB, and two episodes of a special everywhere else.
 */
function isSpinOff(group: Group, spinOffs: string[]): boolean {
	const plain = (name: string) => normalizeTitle(name).replace(/uu/g, 'u').replace(/o[ou]/g, 'o');
	const others = spinOffs.map(plain);
	const names = (group.release?.names ?? []).map(plain);
	return !names.some((name) => others.includes(name)) && names.some((name) => others.some((other) => name.startsWith(`${other} `)));
}

/** A film's copies found with its show's specials, for when it's played as a film: the sites don't all find it by TMDB's name. */
export function filmCopiesOfShow(filmId: number): FileOption[] {
	const kept = getOrderCache(`show-film-copies|${filmId}`);
	return kept && Date.now() - kept.at < 7 * DAY ? (kept.value as FileOption[]) : [];
}

/** What a special is called where TMDB hasn't got it: its English name, without the show's in front. */
function ownName(group: Group, number: number, show: TmdbShow): string {
	const { facts, release } = group;
	const full = [facts?.english, ...(release?.names ?? []), facts?.romaji].find((name) => name && /[a-z]/i.test(name));
	if (!full) return group.parts.get(number)?.name ?? `Special ${number}`;
	const tokens = full.split(/\s+/);
	const title = normalizeTitle(show.name);
	const size = tokens.findIndex((_, i) => normalizeTitle(tokens.slice(0, i + 1).join(' ')) === title) + 1;
	let own = full;
	if (size && size < tokens.length) {
		own = tokens.slice(size).join(' ').replace(/^[\s:°'.\-–]+/, '').replace(/^\((.*)\)$/, '$1').trim();
		// ("the Movie 2026: Yoshiwara in Flames".)
		own = own.replace(/^(?:the\s+)?movie(?:\s+\d+)?\s*[:\-–]\s*/i, '');
		// ("Gintama x Mameshiba" and "Naruto, the Genie, and the Three Wishes" stay whole.)
		if (!own || /^[a-z]/.test(own) || tokens[size - 1].endsWith(',')) own = full;
	}
	const kind = release?.film ? `${own.replace(/\s*\((?:the )?movie\)$/i, '')} · Movie` : own;
	return group.parts.size > 1 || (release?.count ?? 1) > 1 ? `${kind} · Episode ${number}` : kind;
}

/** A name that says nothing ("Episode 12", "OVA 2"): the sites' own is better. */
const isPlain = (name: string) => /^(?:episode|special|ova|oad|extra)?\s*#?\d*$/i.test(name.trim());

/**
 * Every site's specials for a show, each once and in its place. `taken`: Showbox's own specials, by
 * number, with their files' names. `regular`: when the show's own episodes came out, by season.
 */
export async function arrangeSpecials(
	show: TmdbShow,
	listings: Map<string, AnimeCopies>[],
	taken: Map<number, string>,
	regular: { season: number; dates: Map<number, string | null> }[]
): Promise<PlacedSpecial[]> {
	let groups = joined(gather(listings));
	if (!groups.length) return [];
	const hasSpecials = show.seasons.some((s) => s.number === 0 && s.count);
	const [season, films, spinOffs, starts] = await Promise.all([
		hasSpecials ? tmdbSeasonEpisodes(show.id, 0).catch(() => [] as TvEpisode[]) : Promise.resolve([] as TvEpisode[]),
		within(filmsOfShow(show.id), [] as ShowFilm[]),
		within(spinOffsOf(show.name), [] as string[]),
		within(startsOfName(show.name), [] as string[]),
		within(askAnilist(groups.flatMap((g) => g.release ?? [])), undefined)
	]);
	for (const group of groups) {
		const facts = group.release && factsOf(group.release);
		if (!facts || !group.release) continue;
		group.facts = facts;
		group.release = {
			mal: facts.mal ?? group.release.mal, anilist: facts.anilist, names: [...new Set([...group.release.names, ...facts.names])],
			year: facts.year ?? group.release.year, start: facts.start ?? group.release.start, film: facts.film, count: facts.episodes || group.release.count
		};
	}
	// Several series of one name (JoJo's 1993 OVAs and its 2012 series, Hunter x Hunter's two): each has
	// what came out since it began, up to the next one.
	const first = show.seasons.find((s) => s.number === 1)?.airDate;
	const mine = starts.find((start) => apart(start, first) <= 60);
	const isOurs = ({ release }: Group) => {
		const date = release?.start ?? (release?.year ? `${release.year}-12-31` : null);
		if (!mine || starts.length < 2 || !date) return true;
		return ([...starts].reverse().find((start) => day(start) - 60 <= day(date)) ?? starts[0]) === mine;
	};
	groups = groups.filter((group) => !isSpinOff(group, spinOffs) && isOurs(group));
	const filmCopies = new Map<number, FileOption[]>();
	const keepForFilm = (id: number, files: FileOption[]) => filmCopies.set(id, [...(filmCopies.get(id) ?? []), ...files]);
	// Once more, now that AniList's other names for them are known too.
	const showWords = new Set([show.name, show.original ?? ''].flatMap(words));
	groups = joined(groups).filter((group) => {
		group.size = Math.max(group.release?.count ?? 0, ...group.parts.keys());
		const film = listedFilm(group, films, showWords);
		if (film) keepForFilm(film.id, [...group.parts.values()].flatMap((part) => part.files));
		return !film;
	});

	const used = new Set<number>();
	const places = new Map<Group, Map<number, number>>();
	// (The ones said outright first, so none of their numbers are given away; the big collections last.)
	const said = (group: Group) => [...group.parts.values()].some((part) => part.tmdbEpisode);
	for (const group of [...groups].sort((a, b) => Number(said(b)) - Number(said(a)) || a.parts.size - b.parts.size)) {
		const slots = slotsOf(group, season, used, showWords);
		for (const episode of slots.values()) used.add(episode);
		places.set(group, slots);
	}

	type Row = Omit<PlacedSpecial, 'film'> & { film?: { id: number; whole: boolean } };
	const out: Row[] = [];
	const keyOf = (group: Group, number: number, part: Part) =>
		group.release?.mal ? `mal:${group.release.mal}:${number}` : group.release?.anilist ? `al:${group.release.anilist}:${number}` : part.specialKey;
	/** After TMDB's last and Showbox's. */
	let next = Math.max(0, ...taken.keys(), ...used, ...season.map((e) => e.episode), show.seasons.find((s) => s.number === 0)?.count ?? 0);
	const rest: Group[] = [];
	for (const [group, slots] of places) {
		for (const [number, episode] of slots) {
			const part = group.parts.get(number)!;
			const tmdb = season.find((e) => e.episode === episode);
			const named = tmdb && !isPlain(tmdb.name) ? tmdb.name : group.release ? ownName(group, number, show) : (part.name ?? tmdb?.name);
			// Showbox numbers its specials as the files do, often not TMDB's way: only with its own when the file has the name.
			const showbox = taken.get(episode);
			const alone = showbox !== undefined && !sameWords(showbox, { release: { names: [named ?? ''], year: null, film: false, count: 0 }, parts: new Map(), size: 1 }, showWords);
			const there = !alone && out.find((row) => row.episode === episode);
			if (there) {
				for (const file of part.files) if (!there.files.some((f) => f.shareKey === file.shareKey && f.fid === file.fid)) there.files.push(file);
				group.parts.delete(number);
				continue;
			}
			out.push({
				season: 0, episode: alone ? ++next : episode, files: part.files, specialKey: keyOf(group, number, part), name: named,
				airDate: tmdb?.airDate ?? null, still: tmdb?.still ?? null, runtime: tmdb?.runtime ?? null,
				film: alsoFilm(group, { name: named, airDate: tmdb?.airDate }, films, showWords)
			});
			group.parts.delete(number);
		}
		if (group.parts.size) rest.push(group);
	}

	/** Puts a release's episodes with the show's own, after the `before` first ones of a season. */
	const asEpisodes = (group: Group, number: number, before: number) => {
		const dates = regular.find((r) => r.season === number)?.dates;
		for (const [n, part] of group.parts) {
			if (dates?.has(before + n)) out.push({ season: number, episode: before + n, files: part.files, specialKey: keyOf(group, n, part) });
		}
		rest.splice(rest.indexOf(group), 1);
	};
	for (const group of [...rest]) {
		const start = group.release?.start;
		if (!start || group.release?.film) continue;
		const spots = regular.flatMap(({ season, dates }) => [...dates].filter(([, date]) => apart(date, start) <= 1).map(([episode]) => ({ season, episode })));
		const [spot] = spots;
		if (!spot) continue;
		// A season a site files among the specials (Bleach's last, on AnimeSuge): from that day's episode on.
		if (group.facts?.season) asEpisodes(group, spot.season, spot.episode - 1);
		else if (group.parts.size === 1 && spots.length === 1) {
			// One that's an episode of the show: out the same day, with its name.
			const name = (await tmdbSeasonEpisodes(show.id, spot.season).catch(() => [])).find((e) => e.episode === spot.episode)?.name;
			if (name && sameWords(name, group, showWords)) asEpisodes(group, spot.season, spot.episode - [...group.parts.keys()][0]);
		}
	}
	// And one in several parts that TMDB dates otherwise (JoJo's Stone Ocean: on Netflix a month before TV),
	// when together they're just as long as the season.
	for (const [i, s] of regular.entries()) {
		const from = show.seasons.find((one) => one.number === s.season)?.airDate;
		const to = show.seasons.find((one) => one.number === regular[i + 1]?.season)?.airDate;
		const here = rest.filter(({ facts }) => facts?.season && facts.start && from && day(facts.start) >= day(from) - 60 && (!to || day(facts.start) < day(to) - 60));
		if (!here.length || here.reduce((n, group) => n + group.size, 0) !== s.dates.size) continue;
		let before = 0;
		for (const group of here.sort((a, b) => a.facts!.start!.localeCompare(b.facts!.start!))) {
			asEpisodes(group, s.season, before);
			before += group.size;
		}
	}

	const when = (group: Group) => group.release?.start ?? `${group.release?.year ?? 9999}-12-31`;
	// (One with no picture of its own has one of the show's, as TMDB's episodes do.)
	const pictures = rest.some((group) => !group.facts?.picture) ? await within(showBackdrops(show.id), []) : [];
	for (const group of rest.sort((a, b) => when(a).localeCompare(when(b)))) {
		for (const [number, part] of [...group.parts].sort(([a], [b]) => a - b)) {
			const name = group.release ? ownName(group, number, show) : part.name;
			out.push({
				season: 0, episode: ++next, files: part.files, specialKey: keyOf(group, number, part), name, runtime: group.facts?.minutes || null,
				still: group.facts?.picture ?? pictures[next % pictures.length] ?? null, film: alsoFilm(group, { name }, films, showWords)
			});
		}
	}
	// One that is a film of the show's as well is listed as the film, which more sources have; its copies go with it.
	const rows = out.filter(({ film, files }) => {
		if (!film?.whole || out.filter((row) => row.film?.id === film.id).length > 1) return true;
		keepForFilm(film.id, files);
		return false;
	});
	for (const [id, files] of filmCopies) {
		const each = [...new Map(files.map((file) => [`${file.shareKey}|${file.fid}`, file])).values()];
		saveOrderCache(`show-film-copies|${id}`, each, Date.now());
	}
	return rows.map(({ film, ...row }) => ({ ...row, ...(film ? { film: film.id } : {}) }));
}
