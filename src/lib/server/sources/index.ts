/**
 * Sources other than Showbox, slotted into a show's one episode list (TMDB's numbering).
 *
 * Anime sites list each season as its own show ("Kaiju No. 8", "Kaiju No. 8 Season 2"), and
 * sometimes split one TMDB season in two. Each of their entries is placed by when it started
 * airing: it belongs to the TMDB season that started around then, and entries landing in the
 * same season follow on from each other (episode 13 of a 24-episode season is episode 1 of its
 * second half). Entries whose names add something else ("Kaiju No. 8: Narumi's Week at Work")
 * only fill a season that is still short of episodes.
 *
 * Only anime is looked up (TMDB: Japanese or Chinese, animation).
 */
import { normalizeTitle, withoutQualifier } from '../metadata/types';
import { fetchRomajiTitle, fetchAnimeFilm } from '../metadata/anilist';
import { isAnimeFilm } from '../animeFilm';
import { searchAnipm, anipmBootstrap, anipmSpecial, anipmCopies, hasAnipmAudio, type AnipmBootstrap, type AnipmItem } from './anipm';
import { fanymeFiles as keptFanymeSpecials, fanymeShowId } from '../../fanyme';
import { searchFanyme, fanymeAliases, fanymeRelations, fanymeRelease, fanymeEpisodesFor, type FanymeEntry } from './fanyme';
import { runName, type Release } from './specials';
import { searchAnimesuge, findAnimesuge, animesugeShowId, animesugeShowInfo, animesugeEpisodes, animesugeListing, animesugeServers, animesugeCopies, type AnimesugeEntry } from './animesuge';
import { tmdbGet } from '../metadata/tmdb';
import { anilistResting } from '../metadata/anilistNodes';
import { timed, type ResolveTiming } from '../resolveTiming';
import { getOrderCache, saveOrderCache } from '../db/queries';
import type { TmdbShow } from '../combinedEpisodes';
import type { FileOption } from '../showbox';
import {
	searchAniwave,
	aniwaveEpisodes,
	aniwaveShareKey,
	aniwaveHasSoftSub,
	aniwaveSubIsClean,
	type AniwaveEntry,
	type AniwaveEpisode
} from './aniwave';
import { searchNexus, nexusEpisodes, nexusSubtitles, type NexusShow, type NexusSubtitle } from './animenexus';
import { hianimeCopies, hianimeEpisodeCount, hianimeHas } from './hianime';
import { searchAllanime, keepAllanimeDetails, allanimeShowDetails, allanimeCopies, type AllanimeShow } from './allanime';
import { searchKaa, kaaShowDetails, kaaEpisodes, kaaCopies } from './kickassanime';
import { searchAnidream, anidreamEpisodes, anidreamCopies, type AnidreamEntry } from './anidream';
import { tmdbSeasonEpisodes } from '../tvEpisodes';
import { noAnswerSince, noteNoAnswer, waitForListing } from '../noAnswer';
import { refusedLately } from '../siteRefusals';
import { malEpisodeOf } from '../metadata/skiptimes';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/* ------------------------------------------------ placing seasons */

interface Candidate {
	key: string;
	names: string[];
	type: string;
	start: string | null;
	/** The site only says the year: `start` is a guess. */
	rough?: boolean;
	count: () => Promise<number>;
}

interface Placed {
	key: string;
	season: number;
	/** Unique, separately titled TMDB special matched by name and release year. */
	singleSlot?: number;
	/** Episodes of the season before this entry's first one. */
	offset: number;
}

const words = (title: string) => normalizeTitle(withoutQualifier(title)).split(' ').filter(Boolean);

/** Words a film's name often has on one site and not another ("A Silent Voice: The Movie" / "A Silent Voice"). */
const FILM_FILLER = new Set(['the', 'movie', 'film', 'gekijouban', 'gekijoban']);
/**
 * A film's name as compared: exactly, and without the filler words. Only used where the type
 * (film, OVA, special) and the year (within one) must match too, so a show's film isn't taken for
 * the show (2026-12-10: AnimeSuge has A Silent Voice, but its name check said no).
 */
const filmKeys = (title: string): string[] => {
	const all = words(title);
	return [all.join(' '), all.filter((w) => !FILM_FILLER.has(w)).join(' ')].filter((k) => k.length > 2);
};

/**
 * Shorter names to search a film by when its whole name finds nothing: sites' searches are strict,
 * and "A Silent Voice: The Movie" or "Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train" found
 * nothing on KickAssAnime though it has both as "A Silent Voice" and "Demon Slayer - The Movie:
 * Mugen Train" (the inventory, 2026-12-11). The part before the colon (dash asides and filler
 * dropped), and the part after it.
 */
function shorterFilmNames(title: string): string[] {
	const clean = (text: string) => text.replace(/\s-[^-]+-\s?/g, ' ').replace(/\b(the movie|movie|film|gekijouban|gekijoban)\b/gi, ' ').replace(/\s+/g, ' ').trim();
	const parts = title.split(/:\s+/);
	const names = parts.length > 1 ? [clean(parts[0]), parts.slice(1).join(': ')] : [clean(title)];
	return [...new Set(names)].filter((n) => n.length > 2 && words(n).length >= 2 && n.toLowerCase() !== title.toLowerCase());
}

/**
 * Whether a site's film name is the film asked for: the same name (with or without filler words),
 * or a name of 3+ words that are all in the asked names ("Demon Slayer Mugen Train" in "Demon
 * Slayer Kimetsu no Yaiba The Movie Mugen Train"). Used only with the type and year checked too.
 */
function filmNameFits(name: string, asked: string[]): boolean {
	const wanted = new Set(asked.flatMap(filmKeys));
	if (filmKeys(name).some((k) => wanted.has(k))) return true;
	const askedWords = new Set(asked.flatMap(words));
	const own = words(name).filter((w) => !FILM_FILLER.has(w));
	return own.length >= 3 && own.every((w) => askedWords.has(w));
}

/** A film's entry on a site that searches by name: the whole name (and AniList's romaji) first, then shorter names. */
async function findFilm<T>(
	title: string,
	search: (query: string) => Promise<T[]>,
	fits: (entry: T, asked: string[]) => boolean
): Promise<T | null> {
	const romaji = await fetchRomajiTitle(title).catch(() => null);
	const asked = [title, ...(romaji && romaji !== title ? [romaji] : [])];
	const first = (await Promise.all(asked.map(search))).flat().find((e) => fits(e, asked));
	if (first) return first;
	const shorter = shorterFilmNames(title).filter((n) => !asked.includes(n));
	if (!shorter.length) return null;
	return (await Promise.all(shorter.map(search))).flat().find((e) => fits(e, asked)) ?? null;
}

/** Words that say which season, not which show. */
const SEASON_WORDS = new Set(['season', 'part', 'cour', 'the', 'final', 'tv', 'arc']);
const isSeasonWord = (w: string) => SEASON_WORDS.has(w) || /^\d+(st|nd|rd|th)?$/.test(w) || /^(i|ii|iii|iv|v)$/.test(w);

const startsWith = (name: string[], prefix: string[]) => prefix.length > 0 && prefix.every((w, i) => name[i] === w);

async function place(show: TmdbShow, titles: string[], candidates: Candidate[]): Promise<Placed[]> {
	const showWords = new Set(titles.flatMap(words));
	const titleWords = titles.map(words).filter(t => t.length);
	const seasons = show.seasons.filter((s) => s.number > 0 && s.airDate).sort((a, b) => a.number - b.number);
	const placed: Placed[] = [];
	const used = new Set<string>();

	for (let i = 0; i < seasons.length; i++) {
		const season = seasons[i];
		// Streaming releases can come weeks before TMDB's date (Stone Ocean on Netflix).
		const from = Date.parse(season.airDate!) - 60 * DAY;
		const to = seasons[i + 1] ? Date.parse(seasons[i + 1].airDate!) - DAY : Infinity;
		const named = normalizeTitle(season.name);
		const seasonWords = new Set(/^(season \d+|specials)$/.test(named) ? [] : words(season.name));

		const here = candidates.filter((c) => {
			if (used.has(c.key) || !c.start || !/^(tv|ona)$/i.test(c.type.trim())) return false;
			const at = Date.parse(c.start);
			return at >= from && at < to;
		});
		// Nothing but the show's name, the season's name, and season words.
		const plain = (c: Candidate) =>
			c.names.some((n) => words(n).length && words(n).every((w) => showWords.has(w) || seasonWords.has(w) || isSeasonWord(w)));
		const related = (c: Candidate) => c.names.some((n) => titleWords.some((t) => startsWith(words(n), t)));

		const chosen: { c: Candidate; n: number }[] = [];
		let total = 0;
		// (Oldest first: Attack on Titan's two last specials took the place of the sixteen episodes before them.)
		const inTime = (list: Candidate[]) => [...list].sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!));
		for (const group of [inTime(here.filter(plain)), inTime(here.filter((c) => !plain(c) && related(c)))]) {
			if (chosen.length && total >= season.count) break;
			for (const c of group) {
				const n = await c.count();
				if (!n || (total > 0 && total + n > season.count + 1)) continue;
				chosen.push({ c, n });
				total += n;
			}
		}
		chosen.sort((a, b) => Date.parse(a.c.start!) - Date.parse(b.c.start!));
		// Each one goes on from the last. But a site without a season's first half has the second one all the
		// same, and that went in as episodes 1 to 12: so from the episode of the day it began, where that's known.
		const late = (c: Candidate) => Date.parse(c.start!) - Date.parse(season.airDate!) > 100 * DAY;
		const doubtful = chosen.length > 1 || chosen.some(({ c }) => late(c));
		const dates = doubtful ? (await tmdbSeasonEpisodes(show.id, season.number).catch(() => [])).filter((e) => e.airDate) : [];
		let offset = 0;
		for (const { c, n } of chosen) {
			const apart = (e: { airDate: string | null }) => Math.abs(Date.parse(e.airDate!) - Date.parse(c.start!));
			const closest = dates.length ? dates.reduce((a, b) => (apart(b) < apart(a) ? b : a)) : undefined;
			const known = !c.rough && !c.start!.endsWith('-01-01');
			if (known && closest && apart(closest) <= 3 * DAY) offset = closest.episode - 1;
			// After the season's last episode, it's something else (Owarimonogatari's second season, two years later).
			else if (!offset && late(c) && dates.length && (known || c.start!.slice(0, 4) > dates[dates.length - 1].airDate!.slice(0, 4))) continue;
			used.add(c.key);
			placed.push({ key: c.key, season: season.number, offset });
			offset += n;
		}
	}
	return placed;
}

/**
 * What to search a site for: the show's names (the Japanese one exactly as AniList writes it,
 * "(TV)" and all, which is how a remake is told from the original), the name with the year it
 * started, and each later season by name. A site's quick search only shows its top five.
 */
function searchTerms(show: TmdbShow, title: string, names: string[]): string[] {
	const firstYear = show.seasons.find((s) => s.number === 1)?.airDate?.slice(0, 4);
	const terms = [withoutQualifier(title), show.name, ...names, ...(firstYear ? [`${show.name} (${firstYear})`] : [])];
	for (const s of show.seasons.filter((s) => s.number > 1).slice(0, 8)) {
		const named = normalizeTitle(s.name);
		terms.push(/^season \d+$/.test(named) ? `${show.name} season ${s.number}` : `${show.name} ${s.name}`);
	}
	// OVAs and specials rarely make a show's top five on their own.
	terms.push(`${show.name} OVA`, ...names.filter((n) => n !== show.name).map((n) => `${withoutQualifier(n)} OVA`));
	return [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
}

/** Quick searches often stop at five hits. Give extras their own queries even
 * when a long series uses up the normal search budget with season names. */
function videoTerms(show: TmdbShow, title: string, names: string[], limit?: number): string[] {
	const terms = new Set(searchTerms(show, title, names).slice(0, limit));
	terms.add(`${show.name} OVA`);
	terms.add(`${show.name} Specials`);
	if (show.id === 34708) terms.add('Ramen Tenshi Pretty Menma');
	return [...terms];
}

type Specials = Awaited<ReturnType<typeof tmdbSeasonEpisodes>>;
const specialLists = new Map<number, Promise<Specials>>();

/** Share the season lookup between providers. A separately released OVA can
 * be absent from every search for the parent series, even under its aliases. */
function specialList(show: TmdbShow): Promise<Specials> {
	if (!show.seasons.some(s => s.number === 0 && s.count)) return Promise.resolve([]);
	const pending = specialLists.get(show.id);
	if (pending) return pending;
	const request = tmdbSeasonEpisodes(show.id, 0).catch(() => []).then(episodes => {
		if (!episodes.length) noteNoAnswer('TMDB');
		return episodes;
	}).finally(() => specialLists.delete(show.id));
	specialLists.set(show.id, request);
	return request;
}

/**
 * Specials TMDB has that go by a name of their own: Monogatari's Hanamonogatari, Koyomimonogatari and four
 * more. The sites have them as series with nothing of the show's name in them, so only a search for
 * that name finds them. (Three episodes or more, and not shorts.)
 */
function ownRuns(show: TmdbShow, season: Specials): string[] {
	const shows = new Set(words(show.name));
	const runs = new Map<string, { count: number; minutes: number }>();
	for (const e of season) {
		const name = /:\s|\s[-–]\s/.test(e.name) ? runName(e.name) : '';
		if (!e.airDate || name.length < 6 || words(name).every((w) => shows.has(w))) continue;
		const { count, minutes } = runs.get(name) ?? { count: 0, minutes: 0 };
		runs.set(name, { count: count + 1, minutes: minutes + (e.runtime ?? 0) });
	}
	return [...runs].filter(([, { count, minutes }]) => count >= 3 && minutes >= 40).map(([name]) => name).slice(0, 6);
}

/** Whether a site's entry is one of those ("Owarimonogatari Second Season"). */
function isOwnRun(show: TmdbShow, season: Specials, ...labels: string[]): boolean {
	const runs = ownRuns(show, season);
	return runs.length > 0 && labels.filter(Boolean).map(normalizeTitle).some((name) =>
		runs.some((run) => name === run || (name.startsWith(`${run} `) && name.slice(run.length + 1).split(' ').every(isSeasonWord))));
}

async function videoSearch<T>(show: TmdbShow, terms: string[], search: (term: string) => Promise<T[]>, labelsOf: (entry: T) => string[]) {
	const [base, season] = await Promise.all([Promise.all(terms.map(search)), specialList(show)]);
	// Keep additional requests bounded. Avoid generic titles and collections of shorts.
	const titles = season.filter(e => e.airDate && e.runtime && e.runtime >= 10 && words(e.name).length >= 3
		&& !/^(?:episode|special|ova|recap|season)\b/i.test(e.name) && !terms.includes(e.name));
	const found = base.flat().flatMap(labelsOf).filter(Boolean).map(normalizeTitle);
	const runs = ownRuns(show, season).filter((run) => !found.some((name) => name.includes(run)));
	const extra = [...new Set([...runs, ...titles.map(e => e.name).slice(0, 2)])];
	const additional = await Promise.all(extra.map(search));
	return { results: [...base, ...additional], season };
}

const extraType = /^(ova|oad|specials?|tv[ _-]special|movie)$/i;

function placeExtra(show: TmdbShow, names: string[], season: Specials, type: string, year: number | null, ...labels: string[]) {
	const trimmed = type.trim();
	const film = /^movie$/i.test(trimmed);
	const label = labels.find(Boolean);
	if (label && isOwnRun(show, season, ...labels)) return { label, film };
	// An ONA of the show's own franchise can be a special (Scissor Seven Extras), not a season.
	const related = relatedExtra(show, names, ...labels);
	if (!label || (!extraType.test(trimmed) && !(/^ona$/i.test(trimmed) && related))) return null;
	if (related) return { label, film };
	if (film || !year) return null;
	const titles = labels.filter(Boolean).map(normalizeTitle);
	const hits = season.filter(e => e.airDate?.startsWith(String(year)) && titles.includes(normalizeTitle(e.name)));
	return hits.length === 1 ? { label: hits[0].name, film, singleSlot: hits[0].episode } : null;
}
function relatedExtra(show: TmdbShow, names: string[], ...labels: string[]) {
	const titles = names.map(words).filter(t => t.length);
	return labels.some(label => label && (titles.some(t => startsWith(words(label), t)) ||
		(show.id === 34708 && normalizeTitle(label) === 'ramen tenshi pretty menma')));
}

/** Whether a site's series can be one of the show's, by its names: its searches answer with anything near. */
function nearTo(show: TmdbShow, names: string[]): (...labels: string[]) => boolean {
	const titles = names.map(words).filter((t) => t.length);
	const own = new Set([...titles.flat(), ...show.seasons.flatMap((s) => words(s.name))]);
	return (...labels) => labels.filter(Boolean).some((label) => {
		const its = words(label);
		return its.length > 0 && (titles.some((t) => startsWith(its, t)) || its.every((w) => own.has(w) || isSeasonWord(w)));
	});
}

/** A site asked about `at` of a show's entries at once, so a long list is there in time. */
async function inTurns<T>(list: T[], at: number, work: (item: T) => Promise<void>): Promise<void> {
	for (let i = 0; i < list.length; i += at) await Promise.all(list.slice(i, i + at).map(work));
}

/** Incomplete placement can otherwise hide an entire release for six hours. */
function savePlacement(source: string, since: number, key: string, placed: Placed[]) {
	if (placed.length && !anilistResting() && !noAnswerSince(source, since) && !noAnswerSince('TMDB', since) && !refusedLately(source)) {
		saveOrderCache(key, placed, Date.now());
	}
}

/** A provider may finish with some copies after a failed request, or still be
 * filling its map when the player needs it. Return a snapshot in both cases. */
async function listWithin<T>(source: string, out: Map<string, T>, wait: number, onPending: (() => void) | undefined, load: () => Promise<void>) {
	const since = Date.now();
	await waitForListing(source, load(), wait);
	if (noAnswerSince(source, since) || noAnswerSince('TMDB', since) || refusedLately(source)) onPending?.();
	return new Map(out);
}

async function namesFor(show: TmdbShow, title: string): Promise<string[]> {
	const romaji = await fetchRomajiTitle(title).catch(() => null);
	return [...new Set([title, show.name, ...(romaji ? [romaji] : []), ...(show.original ? [show.original] : [])])];
}

function saved<T>(key: string, maxAge: number): T | undefined {
	const hit = getOrderCache(key);
	return hit && Date.now() - hit.at < maxAge ? (hit.value as T) : undefined;
}

/* ------------------------------------------------ Aniwave */

/** `label`: an OVA, special or film's own name, for the Specials tab. `film`: it's a film. */
type AniwavePlaced = Placed & { id: number; label?: string; film?: boolean };

/**
 * The show's films, from TMDB: animated films whose names start with the show's ("Re:ZERO
 * -Starting Life in Another World- Memory Snow"), with when they came out. Kept a week.
 */
async function tmdbFilms(show: TmdbShow): Promise<{ title: string; date: string }[]> {
	const key = `tmdb-films|${show.id}`;
	const known = saved<{ title: string; date: string }[]>(key, 7 * DAY);
	if (known) return known;
	type Found = { results: { title: string; release_date?: string; genre_ids?: number[] }[] };
	const found = await tmdbGet<Found>('/search/movie', { query: show.name });
	if (!found) return [];
	const showWords = words(show.name);
	const films = found.results
		// TMDB's "Animation" genre is 16.
		.filter((r) => r.release_date && (r.genre_ids ?? []).includes(16))
		.filter((r) => words(r.title).length > showWords.length && startsWith(words(r.title), showWords))
		.map((r) => ({ title: r.title, date: r.release_date! }));
	saveOrderCache(key, films, Date.now());
	return films;
}

async function placeAniwave(show: TmdbShow, title: string, namesForList?: Promise<string[]>, timing?: ResolveTiming): Promise<AniwavePlaced[]> {
	const key = `aniwave-placed3|${show.id}`;
	const known = saved<AniwavePlaced[]>(key, 6 * HOUR);
	if (known) return known;

	const found = new Map<number, AniwaveEntry>();
	// All the searches at once, then every series' episode count at once. The show's films are
	// searched by their own names: a search for the show only shows its seasons.
	const [names, films] = await Promise.all([
		namesForList ?? timed(timing, 'anilist-romaji', () => namesFor(show, title)),
		timed(timing, 'tmdb-anime-films', () => tmdbFilms(show)).catch(() => [])
	]);
	const terms = [...searchTerms(show, title, names), ...films.map((f) => f.title)];
	for (const results of await Promise.all(terms.map(searchAniwave))) {
		for (const entry of results) found.set(entry.id, entry);
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const counts = new Map(
		await Promise.all(series.map(async (e) => [e.id, (await aniwaveEpisodes(e.id)).length] as const))
	);
	const candidates: Candidate[] = series.map((e) => ({
		key: String(e.id),
		names: [e.name, e.jp].filter(Boolean),
		type: e.type,
		start: e.start,
		count: async () => counts.get(e.id) ?? 0
	}));
	const placed: AniwavePlaced[] = (await place(show, names, candidates)).map((p) => ({ ...p, id: Number(p.key) }));

	// OVAs, specials and films: the Specials tab, in the order they came out, under their own names.
	const titleWords = names.map(words);
	const extras = [...found.values()]
		.filter((e) => /^(ova|special|tv special|movie)$/i.test(e.type.trim()) && e.start)
		.filter((e) => [e.name, e.jp].some((n) => n && titleWords.some((t) => startsWith(words(n), t))))
		.sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!));
	const extraCounts = await Promise.all(extras.map(async (e) => (await aniwaveEpisodes(e.id)).length));
	let next = 0;
	extras.forEach((e, i) => {
		if (!extraCounts[i]) return;
		const film = /^movie$/i.test(e.type.trim());
		placed.push({ key: String(e.id), season: 0, offset: next, id: e.id, label: e.name, ...(film ? { film } : {}) });
		next += extraCounts[i];
	});

	// Matched without AniList's Japanese name (it was resting): good enough for now, redone next time.
	if (!anilistResting()) saveOrderCache(key, placed, Date.now());
	return placed;
}

/**
 * What an OVA's name adds to the show's: "Attack on Titan: No Regrets" → "No Regrets",
 * "Attack on Titan OAD" → "OAD", "Haikyuu!! (OVA)" → "OVA".
 */
function ownPart(label: string, names: string[]): string {
	const tokens = label.split(/\s+/);
	for (const name of names) {
		const count = name.split(/\s+/).length;
		if (count < tokens.length && normalizeTitle(tokens.slice(0, count).join(' ')) === normalizeTitle(name)) {
			return tokens.slice(count).join(' ').replace(/^[\s:\-–]+/, '').replace(/^\((.*)\)$/, '$1').trim();
		}
	}
	return label;
}

/**
 * A special's name in the Specials tab: its episode's title, with what the OVA's name adds when
 * the title doesn't already say it ("OAD: Distress", "No Regrets: Part 1"), or the OVA's name and
 * episode number when there's no title ("OVA · Episode 2").
 */
function specialName(label: string, names: string[], episodeTitle: string, number: number, count: number): string {
	const own = ownPart(label, names) || label;
	if (!episodeTitle) return count > 1 ? `${own} · Episode ${number}` : own;
	const lastPart = own.split(/\s+-\s+|:\s*/).pop()!.toLowerCase();
	return episodeTitle.toLowerCase().includes(lastPart) ? episodeTitle : `${own}: ${episodeTitle}`;
}

/**
 * Which Japanese-audio copy a series has on Aniwave: S-Sub ('ssub', clean picture), a plain "Sub"
 * whose picture is clean after all ('sub-clean': its subtitles are tracks in the playlist), or
 * only the one with subtitles burned in ('sub').
 */
type AniwavePicture = 'ssub' | 'sub-clean' | 'sub';

async function aniwavePicture(id: number): Promise<AniwavePicture> {
	if (await aniwaveHasSoftSub(id)) return 'ssub';
	return (await aniwaveSubIsClean(id).catch(() => false)) ? 'sub-clean' : 'sub';
}

/**
 * One episode's files on Aniwave: Japanese audio (without subtitles in the picture unless the
 * series only has a copy with them, `picture`) and the English dub, whichever it has.
 */
function copiesOf(id: number, e: AniwaveEpisode, name: string, picture: AniwavePicture): FileOption[] {
	const list: FileOption[] = [];
	if (e.sub) {
		const burnedIn = picture === 'sub';
		list.push({
			fid: -1,
			quality: '1080p',
			name: `${name} · Japanese audio${burnedIn ? ' · Subtitles in the picture' : ''}`,
			size: '',
			source: 'Aniwave',
			audio: 'Japanese',
			...(burnedIn ? { burnedIn: true } : {}),
			shareKey: aniwaveShareKey(id, e.number, picture === 'ssub' ? 'ssub' : 'sub')
		});
	}
	if (e.dub) {
		list.push({
			fid: -2,
			quality: '720p',
			name: `${name} · English dub`,
			size: '',
			source: 'Aniwave',
			audio: 'English',
			shareKey: aniwaveShareKey(id, e.number, 'dub')
		});
	}
	return list;
}

/**
 * A film (or one-off OVA or special) on Aniwave, by its exact name in English or Japanese and the
 * year it came out: its files, for one Showbox doesn't have (Re:Zero's Memory Snow). Null when
 * Aniwave has nothing that's certainly it.
 */
export async function aniwaveFilm(title: string, year: string): Promise<FileOption[] | null> {
	// Only anime is on Aniwave: skip live-action films without hitting Aniwave.
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const romaji = await fetchRomajiTitle(title).catch(() => null);
	const asked = [title, ...(romaji && romaji !== title ? [romaji] : [])];
	const wanted = new Set(asked.flatMap(filmKeys));
	const results = (await Promise.all(asked.map(searchAniwave))).flat();
	const entry = results.find(
		(e) =>
			(extraType.test(e.type.trim()) || /^ona$/i.test(e.type.trim())) &&
			[e.name, e.jp].some((n) => n && filmKeys(n).some((k) => wanted.has(k))) &&
			(!year || !e.start || Math.abs(Number(e.start.slice(0, 4)) - Number(year)) <= 1)
	);
	if (!entry) return null;
	const first = (await aniwaveEpisodes(entry.id))[0];
	if (!first) return null;
	const files = copiesOf(entry.id, first, entry.name, await aniwavePicture(entry.id));
	return files.length ? files : null;
}

/**
 * An anime film (or one-off OVA/special) on HiAnime, by its MyAnimeList id (Japanese audio + English dub).
 * Null when AniList doesn't know it as an anime film or HiAnime doesn't have episode 1.
 */
export async function hianimeFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await fetchAnimeFilm(title, year).catch(() => null);
	if (!entry) return null;
	const mal = entry.id;
	const [sub, dub] = await Promise.all([hianimeHas(mal, 'sub'), hianimeHas(mal, 'dub')]);
	if (!sub && !dub) return null;
	// A film told in parts (Memories: three segments) is that many episodes on HiAnime.
	const [subCount, dubCount] = entry.episodes > 1
		? await Promise.all([sub ? hianimeEpisodeCount(mal, 'sub', entry.episodes) : 0, dub ? hianimeEpisodeCount(mal, 'dub', entry.episodes) : 0])
		: [sub ? 1 : 0, dub ? 1 : 0];
	const files: FileOption[] = [];
	const parts = Math.max(subCount, dubCount);
	for (let part = 1; part <= parts; part++) {
		files.push(...hianimeCopies(mal, part, { sub: part <= subCount, dub: part <= dubCount }, parts));
	}
	return files.length ? files : null;
}

/**
 * An anime film (or one-off OVA/special) on KickAssAnime, by exact English or Japanese name and year.
 * Null when AniList doesn't know it or KickAssAnime has no playable copy.
 */
export async function kaaFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await findFilm(title, searchKaa, (e, asked) =>
		(extraType.test(e.type.trim()) || /^ona$/i.test(e.type.trim())) &&
		[e.name, e.en].some((n) => n && filmNameFits(n, asked)) &&
		(!year || !e.start || Math.abs(Number(e.start.slice(0, 4)) - Number(year)) <= 1)
	);
	if (!entry) return null;
	const [subEps, dubEps] = await Promise.all([
		kaaEpisodes(entry.slug, 'ja-JP'),
		kaaEpisodes(entry.slug, 'en-US')
	]);
	const subSlug = subEps[0]?.slug ?? null;
	const dubSlug = dubEps[0]?.slug ?? null;
	const files = kaaCopies(entry.slug, subEps[0]?.number ?? dubEps[0]?.number ?? 1, subSlug, dubSlug);
	return files.length ? files : null;
}

/** Sites assign different numbers to the same special. Match by release and episode instead. */
export type AnimeCopies = {
	files: FileOption[]; name?: string; specialKey?: string;
	/** Its number among TMDB's specials, where that's certain, or likely (going by the year alone). */
	tmdbEpisode?: number; likelyEpisode?: number;
	/** What the site says the OVA, special or film is, and which of its episodes this is (specials.ts). */
	release?: Release; part?: number;
};

/** The provider's episode numbers can have holes or start at zero. Never use
 * the previous release's item count as a unique key for another special. */
function addAnimeCopies(out: Map<string, AnimeCopies>, p: Placed, number: number, copies: AnimeCopies) {
	if (!copies.files.length) return;
	const key = p.season === 0 ? `0-${p.key}:${number}` : `${p.season}-${p.offset + number}`;
	const existing = out.get(key);
	if (existing) existing.files.push(...copies.files);
	else out.set(key, copies);
}

function genshikenSlot(label: string, episode: number, count: number): number | undefined {
	if (/^genshiken (ova|oad)$/.test(label) && episode <= 3) return episode;
	if (label === 'ramen tenshi pretty menma' && count === 1) return 4;
	if (/^genshiken (second generation (ova|oad)|nidaime (no roku|ova|oad))$/.test(label) && count === 1) return 5;
	if (/^genshiken (second generation|nidaime) specials?$/.test(label) && episode <= 4) return 5 + episode;
}

function animeCopies(
	files: FileOption[], entry: Placed & { label?: string; film?: boolean; release?: Release },
	episode: number, count: number, show: TmdbShow, name?: string
): AnimeCopies {
	if (entry.season !== 0 || !entry.label) return { files, name };
	if (count === 1 && episode === 0) episode = 1;
	const known = { release: entry.release, part: episode };
	if (entry.singleSlot) {
		if (count !== 1 || episode !== 1) return { files: [] };
		return { files, ...known, name: entry.label, tmdbEpisode: entry.singleSlot, specialKey: `${show.id}:0:${entry.singleSlot}` };
	}
	let label = normalizeTitle(entry.label) || entry.label;
	// Only use a known translated title when it matches a season of this series.
	const base = label.replace(/ (specials?|ova|oad)$/, '');
	if (base !== label) {
		const rawBase = (entry.label ?? '').replace(/ (specials?|ova|oad)$/i, '').toLowerCase();
		const alias = getOrderCache('anilist-romaji|' + rawBase)?.value ?? getOrderCache('anilist-romaji|' + base)?.value;
		if (typeof alias === 'string' && show.seasons.some(s => normalizeTitle(s.name) === normalizeTitle(alias))) {
			label = normalizeTitle(alias) + label.slice(base.length);
		}
	}
	// Genshiken's December OAD is numbered before the four earlier shorts.
	// Use the verified release names even when a site omits the OAD's year.
	if (show.id === 34708 && !entry.film && episode >= 1) {
		const slot = genshikenSlot(label, episode, count);
		if (slot) {
			const own = specialName(entry.label, [show.name], '', episode, count);
			return { files, ...known, name: name || own, tmdbEpisode: slot, specialKey: `34708:0:${slot}` };
		}
	}
	const specialKey = JSON.stringify([label, !!entry.film, episode]);
	const own = specialName(entry.label, [show.name], '', episode, count);
	return { files, ...known, specialKey, name: name || (entry.film ? own + ' · Movie' : own) };
}

/**
 * An anime film (or one-off OVA/special) on AniPM, by exact English or Japanese name and year.
 */
export async function anipmFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await findFilm(title, searchAnipm, (e, asked) =>
		(extraType.test(e.type.trim()) || /^ona$/i.test(e.type.trim())) &&
		[e.title, e.native, ...e.names].filter(Boolean).some((n) => filmNameFits(n, asked)) &&
		(!year || !e.year || Math.abs(e.year - Number(year)) <= 1)
	);
	if (!entry) return null;
	const boot = await anipmSpecial(entry.id, entry.source);
	if (!boot) return null;
	// A film told in parts (Memories: 3 segments, 3 episodes on AniPM): each part is its own copy.
	const episodes = boot.episodes.filter((n) => n >= 1);
	const parts = episodes.length > 1 ? episodes : [1];
	const files: FileOption[] = [];
	for (const ep of parts) files.push(...anipmCopies(entry.id, ep, boot.episodeAudio?.get(ep) ?? boot.availability, entry.source, boot.betaSlug, parts.length));
	return files.length ? files : null;
}

/**
 * An anime film (or one-off OVA/special) on AnimeSuge, by exact English or Japanese name and year.
 */
export async function animesugeFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await findFilm(title, searchAnimesuge, (e, asked) =>
		(!e.type || (extraType.test(e.type.trim()) || /^ona$/i.test(e.type.trim()))) &&
		[e.name, e.jp].filter(Boolean).some((n) => filmNameFits(n, asked)) &&
		(!year || !e.year || Math.abs(e.year - Number(year)) <= 1)
	);
	if (!entry) return null;
	const showId = await animesugeShowId(entry.slug);
	if (!showId) return null;
	const eps = await animesugeEpisodes(showId);
	const numbered = [...eps.keys()].filter((n) => n > 0).sort((a, b) => a - b);
	// A film told in parts (Memories: 3 segments, 3 episodes): each part is its own copy.
	const parts = numbered.length > 1 ? numbered : [eps.size === 1 && eps.has(0) ? 0 : 1];
	const files: FileOption[] = [];
	for (const ep of parts) {
		const dataIds = eps.get(ep);
		if (!dataIds) continue;
		const servers = await animesugeServers(dataIds);
		if (!servers.sub && !servers.dub) continue;
		files.push(...animesugeCopies(showId, ep, { sub: Boolean(servers.sub), dub: Boolean(servers.dub) }, parts.length));
	}
	return files.length ? files : null;
}

/**
 * Aniwave's copies of a show's episodes, by "season-episode": a Japanese-audio file (S-Sub,
 * no subtitles in the picture) and an English dub, whichever the episode has. OVAs and
 * specials are season 0, numbered in the order they came out.
 */
export async function aniwaveFiles(show: TmdbShow, title: string, timing?: ResolveTiming): Promise<Map<string, AnimeCopies>> {
	const files = new Map<string, AnimeCopies>();
	if (!show.anime) return files;
	try {
		const namesWork = timed(timing, 'anilist-romaji', () => namesFor(show, title));
		const [names, placed] = await Promise.all([namesWork, placeAniwave(show, title, namesWork, timing)]);
		// Series with no Japanese copy free of burned-in subtitles offer the burned-in one instead.
		const picture = new Map(await Promise.all(placed.map(async (p) => [p.id, await aniwavePicture(p.id)] as const)));
		for (const p of placed) {
			const episodes = await aniwaveEpisodes(p.id);
			for (const e of episodes) {
				const episode = p.offset + e.number;
				// A film is named as one ("Memory Snow · Movie").
				const name = p.film
					? `${ownPart(p.label!, names) || p.label} · Movie`
					: p.label
						? specialName(p.label, names, e.title, e.number, episodes.length)
						: e.title || undefined;
				const list = copiesOf(p.id, e, `${show.name} S${p.season}E${episode}`, picture.get(p.id) ?? 'ssub');
				if (list.length) files.set(`${p.season}-${episode}`, animeCopies(list, p, e.number, episodes.length, show, name));
			}
		}
	} catch (error) {
		console.warn('[aniwave] could not list:', error);
	}
	return files;
}

/* ------------------------------------------------ counting from the first episode */

/** How many episodes come before a TMDB season, counting every season from the first. */
export function episodesBefore(show: TmdbShow, season: number): number {
	return show.seasons.filter((s) => s.number > 0 && s.number < season).reduce((n, s) => n + s.count, 0);
}

/** Where each of Aniwave's series for the show begins, counting from the show's first episode (1 = the first). */
export async function aniwaveSeriesStarts(show: TmdbShow, title: string, timing?: ResolveTiming): Promise<number[]> {
	return (await placeAniwave(show, title, undefined, timing))
		.filter((p) => p.season > 0)
		.map((p) => episodesBefore(show, p.season) + p.offset + 1);
}

/** The same from KickAssAnime and AniPM, which are up (Aniwave hasn't been for weeks). Both keep most anime as one series a season. */
export async function animeSeriesStarts(show: TmdbShow, title: string): Promise<number[]> {
	const placed = (await Promise.all([placeKaa(show, title).catch(() => []), placeAnipm(show, title).catch(() => [])])).flat();
	return [...new Set(placed.filter((p) => p.season > 0).map((p) => episodesBefore(show, p.season) + p.offset + 1))];
}

/** An OVA, special or film's own name on Aniwave (a Specials episode), by its Aniwave series. */
export async function aniwaveExtra(show: TmdbShow, title: string, aniwaveId: number): Promise<{ name: string; film: boolean } | null> {
	const p = (await placeAniwave(show, title)).find((p) => p.id === aniwaveId && p.season === 0);
	return p?.label ? { name: p.label, film: Boolean(p.film) } : null;
}

/** The TMDB season and episode of an Aniwave episode (its series and its own number there). */
export async function tmdbEpisodeOfAniwave(
	show: TmdbShow,
	title: string,
	aniwaveId: number,
	number: number
): Promise<{ season: number; episode: number } | null> {
	const p = (await placeAniwave(show, title)).find((p) => p.id === aniwaveId);
	return p ? { season: p.season, episode: p.offset + number } : null;
}

/* ------------------------------------------------ anime.nexus subtitles */

type NexusPlaced = Placed & { id: string };

async function placeNexus(show: TmdbShow, title: string): Promise<NexusPlaced[]> {
	const since = Date.now();
	const key = `nexus-placed-v2|${show.id}`;
	const known = saved<NexusPlaced[]>(key, 12 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, NexusShow>();
	const names = await namesFor(show, title);
	for (const results of await Promise.all(searchTerms(show, title, names).map(searchNexus))) {
		for (const s of results) found.set(s.id, s);
	}
	const candidates: Candidate[] = [...found.values()].map((s) => ({
		key: s.id,
		names: [s.name, s.alt].filter(Boolean),
		type: s.type,
		start: s.start,
		count: async () => s.count || (await nexusEpisodes(s.id)).length
	}));
	const placed = (await place(show, names, candidates)).map((p) => ({ ...p, id: p.key }));
	savePlacement('Anime Nexus', since, key, placed);
	return placed;
}

/**
 * anime.nexus's subtitle files for one episode (TMDB numbering), or none. "check" when it
 * wants its human check first; `visible` shows its page so the owner can pass it.
 */
export async function nexusSubtitlesFor(
	show: TmdbShow,
	title: string,
	season: number,
	episode: number,
	visible = false
): Promise<NexusSubtitle[] | 'check'> {
	if (!show.anime) return [];
	try {
		const here = (await placeNexus(show, title))
			.filter((p) => p.season === season && p.offset < episode)
			.sort((a, b) => b.offset - a.offset)[0];
		if (!here) return [];
		const match = (await nexusEpisodes(here.id)).find((e) => e.number === episode - here.offset);
		return match ? await nexusSubtitles(match, visible) : [];
	} catch (error) {
		console.warn('[anime.nexus] could not find subtitles:', error);
		return [];
	}
}

/* ------------------------------------------------ HiAnime */

/**
 * HiAnime's copies of a show's episodes, by "season-episode" (of the list given, with each one's
 * number counted from the series' first episode, `overall`). Each episode is placed on
 * MyAnimeList's numbering (the chain AniSkip uses); whether HiAnime has a MyAnimeList entry, and
 * its dub, is asked once per entry (kept 12 hours). Waited on for `wait` ms at most: a slower
 * answer is kept for the next time the list is opened.
 */
export async function hianimeFiles(
	show: TmdbShow,
	title: string,
	episodes: { season: number; episode: number; overall: number }[],
	wait: number,
	onPending?: () => void
): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	if (!show.anime || !episodes.length) return out;
	return listWithin('HiAnime', out, wait, onPending, async () => {
		// One at a time: the first builds the chain (a few Kitsu requests), the rest read it.
		const spots: { e: { season: number; episode: number }; spot: { malId: number; episode: number } | null }[] = [];
		let romaji: string | null | undefined;
		for (const e of episodes) {
			let spot = await malEpisodeOf(title, e.overall).catch(() => null);
			if (!spot) {
				if (romaji === undefined) romaji = await fetchRomajiTitle(title).catch(() => null);
				if (romaji && romaji !== title) spot = await malEpisodeOf(romaji, e.overall).catch(() => null);
			}
			spots.push({ e, spot });
		}
		// The last episode wanted of each entry: HiAnime may have only its first few (hianimeEpisodeCount).
		const wanted = new Map<number, number>();
		for (const { spot } of spots) if (spot) wanted.set(spot.malId, Math.max(wanted.get(spot.malId) ?? 0, spot.episode));
		const upTo = async (mal: number, kind: 'sub' | 'dub') =>
			(await hianimeHas(mal, kind)) ? await hianimeEpisodeCount(mal, kind, wanted.get(mal) ?? 1) : 0;
		const has = new Map<number, { sub: number; dub: number }>();
		// Bounded fan-out: each count does several HiAnime requests.
		await inTurns([...wanted.keys()], 4, async (mal) => {
			const [sub, dub] = await Promise.all([upTo(mal, 'sub'), upTo(mal, 'dub')]);
			has.set(mal, { sub, dub });
		});
		for (const { e, spot } of spots) {
			if (!spot) continue;
			const count = has.get(spot.malId) ?? { sub: 0, dub: 0 };
			const files = hianimeCopies(spot.malId, spot.episode, { sub: spot.episode <= count.sub, dub: spot.episode <= count.dub });
			if (files.length) out.set(`${e.season}-${e.episode}`, files);
		}
	});
}

/* ------------------------------------------------ AllAnime */

/** `slots`: TMDB's numbers for a special's episodes; `sure` when by name, not just the year. */
type AllanimePlaced = Placed & { showId: string; label?: string; slots?: number[]; sure?: boolean };

async function placeAllanime(show: TmdbShow, title: string): Promise<AllanimePlaced[]> {
	const since = Date.now();
	const key = `allanime-placed-v4|${show.id}`;
	const known = saved<AllanimePlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, AllanimeShow>();
	const names = await namesFor(show, title);
	// (Its searches answer with up to 40, under any of their names: a few will do.)
	const terms = videoTerms(show, title, names, 3);
	const { results: matches, season } = await videoSearch(show, terms, searchAllanime, (e) => [e.name, e.english ?? '']);
	for (const results of matches) {
		for (const entry of results) found.set(entry.id, entry);
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const candidates: Candidate[] = series.map((e) => ({
		key: e.id,
		names: [e.name, e.english ?? ''].filter(Boolean),
		type: e.type,
		start: e.start,
		count: async () => Math.max(e.sub, e.dub)
	}));
	let placed: AllanimePlaced[] = (await place(show, names, candidates)).map((p) => ({ ...p, showId: p.key }));
	if (!placed.length && candidates.length) {
		const seasons = show.seasons.filter((s) => s.number > 0 && s.airDate).sort((a, b) => a.number - b.number);
		const used = new Set<string>();
		for (let i = 0; i < seasons.length; i++) {
			const season = seasons[i];
			const from = Date.parse(season.airDate!) - 60 * DAY;
			const to = seasons[i + 1] ? Date.parse(seasons[i + 1].airDate!) - DAY : Infinity;
			const here = candidates.filter((c) => {
				if (used.has(c.key) || !c.start || !relatedExtra(show, names, ...c.names)) return false;
				const at = Date.parse(c.start);
				return at >= from && at < to;
			});
			let offset = 0;
			for (const c of here.sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!))) {
				used.add(c.key);
				placed.push({ key: c.key, season: season.number, offset, showId: c.key });
				offset += await c.count();
			}
		}
	}
	// A related special can have its own title. Require a matching TMDB name
	// and year for those so unrelated search hits never enter Specials.
	const inSeasons = new Set(placed.map((p) => p.showId));
	const extras = [...found.values()].filter(e => Math.max(e.sub, e.dub) > 0 && !inSeasons.has(e.id) &&
		((extraType.test(e.type.trim()) && !/^movie$/i.test(e.type.trim())) || isOwnRun(show, season, e.name, e.english ?? '')));
	for (const extra of extras.sort((a, b) => (a.start ?? '9999').localeCompare(b.start ?? '9999'))) {
		const year = extra.start?.slice(0, 4) ?? '';
		const count = Math.max(extra.sub, extra.dub);
		const named = season.filter(e => year && e.airDate?.startsWith(year) && normalizeTitle(e.name) === normalizeTitle(extra.name));
		const match = placeExtra(show, names, season, extra.type, Number(year), extra.name, extra.english ?? '');
		if (!match || (match.singleSlot && count !== 1)) continue;
		// Preserve TMDB's order when the run beginning that year is unambiguous.
		const ova = extra.type.toLowerCase() === 'ova';
		const run = season.filter(e => e.runtime && (e.runtime >= 10) === ova && e.airDate && [year, String(Number(year) + 1)].includes(e.airDate.slice(0, 4)));
		const sameKind = extras.filter(e => e.start?.startsWith(year) && (e.type.toLowerCase() === 'ova') === ova);
		const fits = year && sameKind.length === 1 && run.length === count && run[0]?.airDate?.startsWith(year) && run.every((e, i) => e.episode === run[0].episode + i);
		const sure = count === 1 && named.length === 1;
		const slots = sure ? [named[0].episode] : fits ? run.map(e => e.episode) : undefined;
		placed.push({ key: extra.id, showId: extra.id, season: 0, offset: 0, ...match, slots, sure });
	}
	for (const { showId } of placed) keepAllanimeDetails(found.get(showId)!);
	savePlacement('AllAnime', since, key, placed);
	return placed;
}

/** A unique first-season match can answer the title check while other aliases
 * and specials are loading. Watch still uses the full placement pass. */
async function allanimePilot(show: TmdbShow) {
	const season = show.seasons.find(s => s.number === 1);
	if (!season?.airDate || !season.count) return;
	const year = season.airDate.slice(0, 4);
	const title = normalizeTitle(show.name);
	const matches = (await searchAllanime(show.name)).filter(entry =>
		/^(tv|ona)$/i.test(entry.type.trim()) && entry.start?.startsWith(year) &&
		[entry.name, entry.english].some(name => name && normalizeTitle(name) === title) &&
		(entry.count || Math.max(entry.sub, entry.dub)) === season.count);
	if (matches.length !== 1) return;
	const entry = matches[0];
	const files = allanimeCopies(entry.id, 1, {
		sub: !!entry.subEpisodes?.includes(1), dub: !!entry.dubEpisodes?.includes(1)
	});
	if (files.length) return new Map([['1-1', { files }]]);
}

export async function allanimeCheckFiles(show: TmdbShow, title: string, wait: number, onPending: () => void) {
	const listing = allanimeFiles(show, title, wait, onPending);
	const pilot = allanimePilot(show).catch(() => undefined);
	return Promise.race([listing, pilot.then(result => result ?? listing)]);
}

/** AllAnime's complete episode list, including separately released specials. */
export async function allanimeFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, AnimeCopies>> {
	const out = new Map<string, AnimeCopies>();
	if (!show.anime) return out;
	return listWithin('AllAnime', out, wait, onPending, async () => {
		const placed = await placeAllanime(show, title);
		for (const p of placed) {
			const details = await allanimeShowDetails(p.showId);
			if (!details) continue;
			const sequence = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
			const sub = new Set(details.subEpisodes ?? sequence(details.sub));
			const dub = new Set(details.dubEpisodes ?? sequence(details.dub));
			const episodes = [...new Set([...sub, ...dub])].sort((a, b) => a - b);
			const release: Release = {
				mal: details.mal, anilist: details.anilist, names: [...new Set([p.label ?? '', ...(details.names ?? [])])].filter(Boolean),
				year: Number(details.start?.slice(0, 4)) || null, start: details.start, film: /^movie$/i.test(details.type?.trim() ?? ''), count: details.count ?? 0
			};
			for (const ep of episodes) {
				const files = allanimeCopies(p.showId, ep, { sub: sub.has(ep), dub: dub.has(ep) });
				if (files.length) {
					const copies = animeCopies(files, { ...p, release }, ep, episodes.length, show);
					if (p.sure) copies.tmdbEpisode ??= p.slots?.[ep - 1];
					else copies.likelyEpisode = p.slots?.[ep - 1];
					addAnimeCopies(out, p, ep, copies);
				}
			}
		}
	});
}

/* ------------------------------------------------ KickAssAnime */

type KaaPlaced = Placed & { slug: string; label?: string; film?: boolean; release?: Release };

async function placeKaa(show: TmdbShow, title: string): Promise<KaaPlaced[]> {
	const since = Date.now();
	const key = `kaa-placed-v6|${show.id}`;
	const known = saved<KaaPlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, { slug: string; name: string; en: string; type: string; start: string | null; locales: string[] }>();
	const names = await namesFor(show, title);
	const terms = videoTerms(show, title, names, 3);
	const { results: matches, season } = await videoSearch(show, terms, searchKaa, (e) => [e.name, e.en]);
	for (const results of matches) {
		for (const entry of results) found.set(entry.slug, entry);
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const near = nearTo(show, names);
	const relevant = series.filter((e) => near(e.name, e.en)).slice(0, 24);
	const detailed: Awaited<ReturnType<typeof kaaShowDetails>>[] = [];
	await inTurns(relevant, 8, async (e) => void detailed.push(await kaaShowDetails(e.slug)));
	const items = detailed.filter((d): d is NonNullable<typeof d> => Boolean(d));
	const candidates: Candidate[] = items.map((e) => ({
		key: e.slug,
		names: [e.name, e.en].filter(Boolean),
		type: e.type,
		start: e.start,
		count: async () => (await kaaEpisodes(e.slug, 'ja-JP')).length || (await kaaEpisodes(e.slug, 'en-US')).length
	}));
	const placed: KaaPlaced[] = (await place(show, names, candidates)).map((p) => ({ ...p, slug: p.key }));

	// OVAs, specials and films → Season 0 (Specials tab), ordered chronologically.
	const inSeasons = new Set(placed.map((p) => p.slug));
	const extras = [...found.values()]
		.filter(e => !inSeasons.has(e.slug) && (extraType.test(e.type.trim()) || isOwnRun(show, season, e.name, e.en) ||
			(/^ona$/i.test(e.type.trim()) && relatedExtra(show, names, e.en, e.name))))
		.sort((a, b) => Date.parse(a.start ?? '9999-01-01') - Date.parse(b.start ?? '9999-01-01'));
	for (const e of extras) {
		let start = e.start;
		if (/^ona$/i.test(e.type.trim())) start = (await kaaShowDetails(e.slug).catch(() => null))?.start ?? start;
		const year = Number(start?.slice(0, 4)) || null;
		const match = placeExtra(show, names, season, e.type, year, e.en, e.name);
		if (match) placed.push({ key: e.slug, slug: e.slug, season: 0, offset: 0, ...match, release: { names: [e.en, e.name].filter(Boolean), year, start, film: match.film, count: 0 } });
	}

	savePlacement('KickAssAnime', since, key, placed);
	return placed;
}

/** KickAssAnime's copies of a show's episodes, by "season-episode": Japanese audio and English dub. */
export async function kaaFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, AnimeCopies>> {
	const out = new Map<string, AnimeCopies>();
	if (!show.anime) return out;
	return listWithin('KickAssAnime', out, wait, onPending, async () => {
		const placed = await placeKaa(show, title);
		await inTurns(placed, 5, async (p) => {
			const [subEps, dubEps] = await Promise.all([
				kaaEpisodes(p.slug, 'ja-JP'),
				kaaEpisodes(p.slug, 'en-US')
			]);
			const subMap = new Map(subEps.map((e) => [e.number, e.slug]));
			const dubMap = new Map(dubEps.map((e) => [e.number, e.slug]));
			const nums = new Set([...subMap.keys(), ...dubMap.keys()]);
			for (const ep of nums) {
				const files = kaaCopies(p.slug, ep, subMap.get(ep) ?? null, dubMap.get(ep) ?? null);
				addAnimeCopies(out, p, ep, animeCopies(files, p, ep, nums.size, show));
			}
		});
	});
}

/* ------------------------------------------------ AniDream */

type AnidreamPlaced = Placed & { id: number; label?: string; film?: boolean; release?: Release };
const anidreamLabels = (entry: AnidreamEntry) =>
	[entry.title?.english, entry.title?.romaji, entry.title?.native, ...(entry.synonyms ?? [])]
		.filter((name): name is string => typeof name === 'string' && name.length > 0);
function anidreamDate(entry: AnidreamEntry): string | null {
	const date = entry.start_date;
	if (!date?.year) return null;
	const pad = (n: number | null | undefined) => String(n ?? 1).padStart(2, '0');
	return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

async function placeAnidream(show: TmdbShow, title: string): Promise<AnidreamPlaced[]> {
	const since = Date.now();
	const key = `anidream-placed-v2|${show.id}`;
	const known = saved<AnidreamPlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;
	const names = await namesFor(show, title);
	const { results: matches, season } = await videoSearch(show, videoTerms(show, title, names, 3), searchAnidream, anidreamLabels);
	const found = new Map<number, AnidreamEntry>();
	for (const group of matches) for (const entry of group) if (Number.isSafeInteger(entry.id) && entry.id > 0) found.set(entry.id, entry);
	const series = [...found.values()].filter((entry) => /^(tv|ona)$/i.test((entry.format ?? '').trim()));
	const candidates: Candidate[] = series.map((entry) => ({
		key: String(entry.id),
		names: anidreamLabels(entry),
		type: entry.format ?? '',
		start: anidreamDate(entry),
		count: async () => {
			try {
				return (await anidreamEpisodes(entry.id)).filter((ep) => ep.has_sub || ep.has_dub).length || Number(entry.episodes_total) || 0;
			} catch {
				// One announced/empty entry must not hide the whole show's episodes.
				return Number(entry.episodes_total) || 0;
			}
		}
	}));
	const placed: AnidreamPlaced[] = (await place(show, names, candidates)).map((one) => ({ ...one, id: Number(one.key) }));
	const inSeasons = new Set(placed.map((one) => one.id));
	const extras = [...found.values()]
		.filter((entry) => {
			if (inSeasons.has(entry.id)) return false;
			const labels = anidreamLabels(entry);
			return extraType.test((entry.format ?? '').trim()) || isOwnRun(show, season, ...labels) ||
				(/^ona$/i.test((entry.format ?? '').trim()) && Boolean(entry.mal_id || entry.anilist_id || entry.id) && relatedExtra(show, names, ...labels));
		})
		.sort((a, b) => Date.parse(anidreamDate(a) ?? '9999-01-01') - Date.parse(anidreamDate(b) ?? '9999-01-01'));
	for (const entry of extras) {
		const labels = anidreamLabels(entry);
		const start = anidreamDate(entry);
		const year = Number(start?.slice(0, 4)) || null;
		const match = placeExtra(show, names, season, entry.format ?? '', year, ...labels);
		if (match) placed.push({
			key: String(entry.id), id: entry.id, season: 0, offset: 0, ...match,
			release: {
				mal: entry.mal_id ?? undefined, anilist: entry.anilist_id ?? entry.id,
				names: labels, year, start, film: match.film, count: Number(entry.episodes_total) || 0
			}
		});
	}
	savePlacement('AniDream', since, key, placed);
	return placed;
}

export async function anidreamFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, AnimeCopies>> {
	const out = new Map<string, AnimeCopies>();
	if (!show.anime) return out;
	return listWithin('AniDream', out, wait, onPending, async () => {
		const placed = await placeAnidream(show, title);
		await inTurns(placed, 5, async (p) => {
			let episodes;
			try { episodes = await anidreamEpisodes(p.id); } catch { noteNoAnswer('AniDream'); return; }
			const nums = new Set(episodes.filter((ep) => Number.isInteger(ep.number) && ep.number >= 0 && (ep.has_sub || ep.has_dub)).map((ep) => ep.number));
			for (const ep of episodes) {
				if (!Number.isInteger(ep.number) || ep.number < 0 || !(ep.has_sub || ep.has_dub)) continue;
				const files = anidreamCopies(p.id, ep.number, { sub: Boolean(ep.has_sub), dub: Boolean(ep.has_dub) });
				addAnimeCopies(out, p, ep.number, animeCopies(files, p, ep.number, nums.size, show));
			}
		});
	});
}

/** A film (or one-off OVA) on AniDream, matched by its own title and year. */
export async function anidreamFilm(title: string, year: string, knownAnime = false, id = 0): Promise<FileOption[] | null> {
	if (!knownAnime) {
		const anime = await isAnimeFilm(title, year, id);
		if (anime === null) noteNoAnswer('TMDB');
		if (!anime) return null;
	}
	const romaji = await fetchRomajiTitle(title).catch(() => null);
	try {
		const entries = [...await searchAnidream(title), ...(romaji && normalizeTitle(romaji) !== normalizeTitle(title) ? await searchAnidream(romaji) : [])];
		const wanted = new Set([title, romaji ?? ''].map(normalizeTitle).filter(Boolean));
		const matches = [...new Map(entries.map((entry) => [entry.id, entry])).values()].filter((entry) =>
			extraType.test((entry.format ?? '').trim()) &&
			(!year || !anidreamDate(entry) || anidreamDate(entry)!.slice(0, 4) === year.slice(0, 4)) &&
			anidreamLabels(entry).some((name) => wanted.has(normalizeTitle(name)))
		);
		if (matches.length !== 1) return null;
		const eps = await anidreamEpisodes(matches[0].id);
		if (eps.length !== 1) return null;
		const ep = eps[0];
		return anidreamCopies(matches[0].id, ep.number, { sub: Boolean(ep.has_sub), dub: Boolean(ep.has_dub) });
	} catch {
		noteNoAnswer('AniDream');
		return null;
	}
}

/* ------------------------------------------------ Fanyme */

// Release-local episode numbers for collections that TMDB interleaves with
// unrelated specials. The lookup changes placement only, never discovery.
const fanymeSpecialSlots: Record<number, Record<string, number[]>> = {
	57041: {
		'gintama-jump-festa-2005-special-2951': [1],
		'gintama-jump-festa-2008-special-6945': [2],
		'gintama-dai-hanseikai-10643': [3],
		'gintama-futon-ni-haitte-kara-buki-nokoshi-ni-kizuite-neru-ni-nerenai-toki-mo-aru-25313': [6],
		'gintama-jump-festa-2015-special-32122': [7],
		'gintama-love-incense-arc-32366': [8, 9],
		'gintama-monster-strike-hen-40323': [10, 11]
	},
	31911: {
		'fullmetal-alchemist-brotherhood-ova-collection-6421': [1, 2, 3, 4],
		'fullmetal-alchemist-brotherhood-4-koma-theater-7902': [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]
	},
	209867: {
		'sousou-no-frieren-no-mahou-56885': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13],
		'sousou-no-frieren-no-mahou-part-2': [15, 16, 17, 18, 19, 20],
		'sousou-no-frieren-no-mahou-part-3': [21, 22]
	}
};

const fanymeLabels = (entry: FanymeEntry) => [entry.title, entry.originName ?? ''].filter(Boolean);

async function fanymeLabelsMatching(entry: FanymeEntry, matches: (name: string) => boolean) {
	const labels = fanymeLabels(entry);
	return labels.some(matches) ? labels : [...labels, ...await fanymeAliases(entry)];
}

/** Resolve the feature or a one-off OVA cataloged as a movie. Multi-episode OVAs remain series. */
export async function fanymeFilm(title: string, year: string, knownAnime = false, id = 0): Promise<FileOption[] | null> {
	if (!knownAnime) {
		const anime = await isAnimeFilm(title, year, id);
		if (anime === null) noteNoAnswer('TMDB');
		if (!anime) return null;
	}
	const [byTitle, romaji] = await Promise.all([searchFanyme(title), fetchRomajiTitle(title).catch(() => null)]);
	const alternate = romaji && normalizeTitle(title) !== normalizeTitle(romaji) ? await searchFanyme(romaji) : [];
	const wanted = new Set([title, romaji || ''].flatMap(filmKeys).filter(Boolean));
	const candidates = [...new Map([...byTitle, ...alternate].map(e => [e.slug, e])).values()]
		.filter(e => extraType.test(e.type) && e.episodesCount === 1 && (!year || Number(year) === e.year));
	if (candidates.length > 8) { noteNoAnswer('Fanyme'); return null; }
	const matchTitle = (name: string) => filmKeys(name).some(k => wanted.has(k));
	const matches = (await Promise.all(candidates.map(async e => (await fanymeLabelsMatching(e, matchTitle)).some(matchTitle) ? e : null))).filter(Boolean);
	if (matches.length !== 1 || !matches[0]) return null;
	const entry = matches[0];
	const episodes = await fanymeEpisodesFor(entry);
	return episodes.size === 1 ? episodes.get(1) ?? episodes.get(0) ?? null : null;
}

export async function fanymeFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, AnimeCopies>> {
	const backup = keptFanymeSpecials(show.id);
	if (!show.anime) return backup;
	const out = new Map<string, AnimeCopies>();
	const live = await listWithin('Fanyme', out, wait, onPending, async () => {
		const names = await namesFor(show, title);
		const { results, season } = await videoSearch(show, videoTerms(show, title, names, 5), searchFanyme, fanymeLabels);
		const hits = [...new Map(results.flat().filter(e => e.episodesCount > 0).map(e => [e.slug, e])).values()];
		const bySlug = new Map(hits.map(e => [e.slug, e]));
		const seasons = show.seasons.filter(s => s.number > 0 && s.count).sort((a, b) => a.number - b.number);
		const base = names.map(normalizeTitle).filter(Boolean);
		const used = new Set<string>();
		const sideStories = new Set<string>();
		const placements: (Placed & { label?: string; film?: boolean })[] = [];
		const series = (e: FanymeEntry) => /^(tv|ona)$/i.test(e.type);
		const available = (i: number, count: number) => {
			// A single release may span whole consecutive TMDB seasons.
			let capacity = seasons[i].count;
			for (let j = i + 1; capacity < count && j < seasons.length && seasons[j].number === seasons[j - 1].number + 1; j++) {
				capacity += seasons[j].count;
			}
			return count <= seasons[i].count || count === capacity;
		};
		let nextSlug: string | undefined;
		let offset = 0;
		for (let i = 0; i < seasons.length; i++) {
			const s = seasons[i];
			if (offset >= s.count) { offset -= s.count; continue; }
			const label = normalizeTitle(s.name);
			const named = label && !/^season \d+$/.test(label) ? [label, ...base.map(n => n + ' ' + label)] : [];
			const known = new Set([...base, ...named, ...base.flatMap(n => [n + ' ' + s.number, n + ' season ' + s.number])]);
			const candidates = hits.filter(e => !used.has(e.slug) && !sideStories.has(e.slug) && s.airDate?.startsWith(e.year + '-') &&
				(series(e) ? available(i, e.episodesCount) : s.count === e.episodesCount && /^(ova|oad|special|tv[ _-]special)$/i.test(e.type)));
			let entry = candidates.find(e => e.slug === nextSlug);
			if (!entry) {
				if (candidates.length > 8) { noteNoAnswer('Fanyme'); continue; }
				const matchesName = (name: string) => known.has(normalizeTitle(name));
				const matches = (await Promise.all(candidates.map(async e => (await fanymeLabelsMatching(e, matchesName)).some(matchesName) ? e : null))).filter(e => e !== null);
				const tv = matches.filter(series);
				const preferred = tv.length ? tv : matches;
				if (preferred.length !== 1) {
					if (preferred.length) noteNoAnswer('Fanyme');
					nextSlug = undefined;
					continue;
				}
				entry = preferred[0];
			}
			// Only join split releases via a unique sequel of the same format.
			while (entry && !used.has(entry.slug)) {
				used.add(entry.slug);
				placements.push({ key: entry.slug, season: s.number, offset });
				offset += entry.episodesCount;
				const related = await fanymeRelations(entry);
				for (const r of related) if (r.relation === 'Side Story') sideStories.add(r.slug);
				const sequels = related.filter(r => r.relation === 'Sequel' && r.type === entry?.type && bySlug.has(r.slug));
				nextSlug = sequels.length === 1 ? sequels[0].slug : undefined;
				if (offset >= s.count || !nextSlug || !series(entry)) break;
				const next = bySlug.get(nextSlug);
				const nextYear = Number(seasons[i + 1]?.airDate?.slice(0, 4));
				if (!next || next.type !== entry.type || next.year < entry.year || (nextYear && next.year >= nextYear) || offset + next.episodesCount > s.count) break;
				entry = next;
			}
			offset = Math.max(0, offset - s.count);
		}
		const relatedNames = [...names, ...hits.filter(e => used.has(e.slug)).flatMap(fanymeLabels)];
		const exactNames = new Set(relatedNames.map(normalizeTitle));
		for (const e of hits) {
			if (used.has(e.slug)) continue;
			const ona = /^ona$/i.test(e.type);
			const labels = fanymeLabels(e);
			if (!sideStories.has(e.slug) && labels.some(n => exactNames.has(normalizeTitle(n)))) continue;
			const match = sideStories.has(e.slug) && ona ? { label: e.title } :
				placeExtra(show, relatedNames, season, ona ? 'special' : e.type, e.year, ...labels);
			if (!match || (e.year < Number(seasons[0]?.airDate?.slice(0, 4)) && !sideStories.has(e.slug) && !('singleSlot' in match))) continue;
			placements.push({ key: e.slug, season: 0, offset: 0, ...match });
		}
		// Publish each release as it arrives. Sort extras by release date and keep their
		// display order stable even when the provider answers out of order.
		const extraOrder = new Map<string, number>();
		const extras = placements.filter(p => !p.season).sort((a, b) => bySlug.get(a.key)!.year - bySlug.get(b.key)!.year);
		extras.forEach((p, i) => extraOrder.set(p.key, i));
		await Promise.all(placements.map(async p => {
			const entry = bySlug.get(p.key)!;
			const release = p.season === 0 ? await fanymeRelease(entry) : undefined;
			for (const [ep, files] of await fanymeEpisodesFor(entry)) {
				if (p.season === 0) {
					const copies = animeCopies(files, { ...p, release }, ep, entry.episodesCount, show);
					const slot = fanymeSpecialSlots[show.id]?.[entry.slug]?.[ep - 1];
					if (slot) {
						copies.tmdbEpisode = slot;
						copies.name = season.find(e => e.episode === slot)?.name || copies.name;
					}
					addAnimeCopies(out, p, ep, copies);
					continue;
				}
				if (ep <= 0 || ep > entry.episodesCount) continue;
				let number = p.offset + ep;
				for (const slot of seasons) {
					if (slot.number < p.season) continue;
					if (number <= slot.count) {
						const key = `${slot.number}-${number}`;
						const existing = out.get(key);
						if (existing) existing.files.push(...files);
						else out.set(key, { files });
						break;
					}
					number -= slot.count;
				}
			}
		}));
		const order = (key: string) => extraOrder.get(key.slice(2).split(':')[0]) ?? -1;
		const rows = [...out].sort(([a], [b]) => order(a) - order(b));
		out.clear();
		for (const [key, value] of rows) out.set(key, value);
	});
	if (show.id === fanymeShowId) {
		const supplied = new Set([...live.values()].map(e => e.specialKey));
		for (const [key, entry] of backup) if (!supplied.has(entry.specialKey)) live.set(key, entry);
	}
	return live;
}

/* ------------------------------------------------ AniPM */

/** Align a year-only release date to the matching TMDB season air date so Spring/Summer/Fall anime fit place()'s 60-day window. */
function seasonDateForYear(show: TmdbShow, year: number | null): string | null {
	if (!year) return null;
	const y = String(year);
	return show.seasons.find((s) => s.number > 0 && s.airDate?.startsWith(y))?.airDate ?? `${y}-07-01`;
}

type AnipmPlaced = Placed & { id: number; source: 'anilist' | 'settlar'; label?: string; film?: boolean; release?: Release };

async function placeAnipm(show: TmdbShow, title: string): Promise<AnipmPlaced[]> {
	const since = Date.now();
	const key = `anipm-placed-v9|${show.id}`;
	const known = saved<AnipmPlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, AnipmItem>();
	const names = await namesFor(show, title);
	const terms = videoTerms(show, title, names, 6);
	const { results: matches, season } = await videoSearch(show, terms, searchAnipm, (e) => [e.title, ...e.names]);
	for (const results of matches) {
		for (const entry of results) found.set(`${entry.source}|${entry.id}`, entry);
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const candidates: Candidate[] = series.map((e) => ({
		key: `${e.source}|${e.id}`,
		names: [e.title, e.native].filter(Boolean),
		type: e.type,
		start: seasonDateForYear(show, e.year),
		rough: true,
		count: async () => {
			const boot = await anipmBootstrap(e.id, 1, 'sub', e.source);
			return boot && hasAnipmAudio(boot) ? (boot.episodes.at(-1) ?? 1) : 0;
		}
	}));
	const placed: AnipmPlaced[] = (await place(show, names, candidates)).map((p) => {
		const [src, idStr] = p.key.split('|');
		return { ...p, source: src === 'anilist' ? 'anilist' : 'settlar', id: Number(idStr) };
	});

	// OVAs, specials and films → Season 0 (Specials tab), ordered chronologically.
	const inSeasons = new Set(placed.map((p) => p.key));
	const anipmLabels = (e: AnipmItem) => [e.title, e.native, ...e.names];
	const extras = [...found.values()]
		.filter(e => !inSeasons.has(`${e.source}|${e.id}`) && (
			extraType.test(e.type.trim()) || isOwnRun(show, season, e.title, ...e.names) ||
			(/^ona$/i.test(e.type.trim()) && Boolean(e.mal || e.anilist) && relatedExtra(show, names, ...anipmLabels(e)))
		))
		.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
	for (const e of extras) {
		const match = placeExtra(show, names, season, e.type, e.year, ...anipmLabels(e));
		if (match) placed.push({
			key: `${e.source}|${e.id}`, source: e.source, id: e.id, season: 0, offset: 0, ...match,
			release: { mal: e.mal, anilist: e.anilist, names: [...new Set(anipmLabels(e))].filter(Boolean), year: e.year, film: match.film, count: e.count }
		});
	}

	savePlacement('AniPM', since, key, placed);
	return placed;
}

function addAnipmRelease(out: Map<string, AnimeCopies>, show: TmdbShow, p: AnipmPlaced, boot: AnipmBootstrap) {
	const nums = boot.episodes.length ? boot.episodes : [1];
	for (const ep of nums) {
		const tracks = boot.episodeAudio?.get(ep) ?? boot.availability;
		const files = anipmCopies(p.id, ep, tracks, p.source, boot.betaSlug);
		addAnimeCopies(out, p, ep, animeCopies(files, p, ep, nums.length, show));
	}
}

/** Exact first-season matches can answer before slower aliases, OVAs and later seasons.
 * Only the full placement pass can save a listing or decide the order of split releases. */
async function anipmPremiere(show: TmdbShow, out: Map<string, AnimeCopies>) {
	const season = show.seasons.find(s => s.number === 1);
	if (!season?.airDate || !season.count) return;
	const year = Number(season.airDate.slice(0, 4));
	const name = normalizeTitle(show.name);
	const matches = (await searchAnipm(show.name)).filter(e => e.year === year && /^(tv|ona)$/i.test(e.type.trim()) && normalizeTitle(e.title) === name);
	if (matches.length !== 1) return;
	const { id, source } = matches[0];
	const boot = await anipmBootstrap(id, 1, 'sub', source);
	if (!boot?.settlarSelection || boot.episodes[0] !== 1 || boot.episodes.at(-1)! > season.count) return;
	const first = boot.episodeAudio?.get(1) ?? boot.availability;
	if (!first.sub && !first.dub) return;
	addAnipmRelease(out, show, { id, source, key: `${source}|${id}`, season: 1, offset: 0 }, boot);
}

/** AniPM's copies of a show's episodes, by "season-episode": Japanese audio and English dub. */
export async function anipmFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void, checkOnly = false): Promise<Map<string, AnimeCopies>> {
	const out = new Map<string, AnimeCopies>();
	if (!show.anime) return out;
	const preview = new Map<string, AnimeCopies>();
	const premiere = anipmPremiere(show, preview).catch(() => {});
	const listing = listWithin('AniPM', out, wait, onPending, async () => {
		const placed = await placeAnipm(show, title);
		// Keep the matching releases in placement even when one fails to load.
		// Fetch a few at a time, then emit in release order regardless of timing.
		for (let i = 0; i < placed.length; i += 4) {
			const group = placed.slice(i, i + 4);
			const boots = await Promise.all(group.map(p => p.season === 0
				? anipmSpecial(p.id, p.source) : anipmBootstrap(p.id, 1, 'sub', p.source)));
			for (const [index, p] of group.entries()) {
				const boot = boots[index];
				if (boot && hasAnipmAudio(boot)) addAnipmRelease(out, show, p, boot);
			}
		}
	});
	if (checkOnly) return Promise.race([listing, premiere.then(() => preview.size ? preview : listing)]);
	const rows = await listing;
	return rows.size ? rows : preview;
}

/* ------------------------------------------------ AnimeSuge */

type AnimesugePlaced = Placed & { slug: string; showId: number; label?: string; film?: boolean; release?: Release };

async function placeAnimesuge(show: TmdbShow, title: string): Promise<AnimesugePlaced[]> {
	const since = Date.now();
	const key = `animesuge-placed-v7|${show.id}`;
	const known = saved<AnimesugePlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, AnimesugeEntry>();
	const names = await namesFor(show, title);
	const terms = videoTerms(show, title, names, 3);
	const { results: matches, season } = await videoSearch(show, terms, findAnimesuge, (e) => [e.name, e.jp]);
	for (const results of matches) {
		for (const entry of results) found.set(entry.slug, entry);
	}
	const series = [...found.values()].filter((e) => !e.type || /^(tv|ona)$/i.test(e.type.trim()));
	const near = nearTo(show, names);
	const withInfo: (AnimesugeEntry & { info: Awaited<ReturnType<typeof animesugeShowInfo>> })[] = [];
	await inTurns(series.filter((e) => near(e.name, e.jp)).slice(0, 24), 8, async (e) => void withInfo.push({ ...e, info: await animesugeShowInfo(e.slug) }));
	const valid = withInfo.filter((e): e is AnimesugeEntry & { info: { id: number; start: string | null } } => Boolean(e.info?.id));
	const candidates: Candidate[] = valid.map((e) => ({
		key: `${e.info.id}|${e.slug}`,
		names: [e.name, e.jp].filter(Boolean),
		type: e.type || 'TV',
		start: e.info.start ?? seasonDateForYear(show, e.year),
		rough: !e.info.start,
		count: async () => (await animesugeEpisodes(e.info.id)).size
	}));
	const placed: AnimesugePlaced[] = (await place(show, names, candidates)).map((p) => {
		const [idStr, ...rest] = p.key.split('|');
		return { ...p, showId: Number(idStr), slug: rest.join('|') };
	});

	// OVAs, specials and films → Season 0 (Specials tab), ordered chronologically.
	const inSeasons = new Set(placed.map((p) => p.slug));
	const extras = [...found.values()]
		.filter(e => !inSeasons.has(e.slug) && (extraType.test(e.type.trim()) || isOwnRun(show, season, e.name, e.jp)))
		.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
	for (const e of extras) {
		const info = await animesugeShowInfo(e.slug).catch(() => null);
		const showId = e.showId ?? info?.id ?? 0;
		const listing = showId ? await animesugeListing(showId).catch(() => null) : null;
		const start = info?.start ?? null;
		const year = e.year ?? (start ? Number(start.slice(0, 4)) || null : null);
		const match = placeExtra(show, names, season, e.type, year, e.name, e.jp);
		if (match) placed.push({
			key: e.slug, showId, slug: e.slug, season: 0, offset: 0, ...match,
			release: {
				mal: listing?.mal, names: [e.name, e.jp].filter(Boolean), year, start,
				film: match.film, count: listing?.episodes.size ?? 0
			}
		});
	}

	savePlacement('AnimeSuge', since, key, placed);
	return placed;
}

/** AnimeSuge's copies of a show's episodes, by "season-episode": Japanese audio and English dub. */
export async function animesugeFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, AnimeCopies>> {
	const out = new Map<string, AnimeCopies>();
	if (!show.anime) return out;
	return listWithin('AnimeSuge', out, wait, onPending, async () => {
		const placed = await placeAnimesuge(show, title);
		await inTurns(placed, 5, async (p) => {
			const showId = p.showId || await animesugeShowId(p.slug);
			if (!showId) return;
			const { mal, episodes: eps } = await animesugeListing(showId);
			const entries = [...eps];
			if (!entries.length) return;
			const release = p.release && { ...p.release, mal };
			// Its list says which audio each episode has. Where it doesn't, its servers are asked: short
			// runs one by one; of a long series only a few, and the episode itself again at playback.
			const unsaid = entries.filter(([, e]) => e.sub === undefined && e.dub === undefined);
			const sample = unsaid.length <= 12 ? unsaid : [unsaid[0], unsaid[unsaid.length - 1]];
			const servers = new Map(await Promise.all(sample.map(async ([ep, e]) => [ep, await animesugeServers(e.ids)] as const)));
			for (const [ep, e] of entries) {
				const tracks = e.sub !== undefined || e.dub !== undefined ? e : servers.get(ep);
				// Resolve unsampled languages only for the episode being watched.
				// An earlier episode's server list says nothing about a later dub.
				const files = tracks
					? animesugeCopies(showId, ep, { sub: !!tracks.sub, dub: !!tracks.dub })
					: animesugeCopies(showId, ep, { sub: true, dub: true }).map(file => ({ ...file, unverifiedAudio: true }));
				addAnimeCopies(out, p, ep, animeCopies(files, { ...p, release }, ep, eps.size, show));
			}
		});
	});
}
