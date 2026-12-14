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
 * Only anime is looked up (TMDB: Japanese, animation).
 */
import { normalizeTitle, withoutQualifier } from '../metadata/types';
import { fetchRomajiTitle, fetchAnimeFilmMalId } from '../metadata/anilist';
import { isAnimeFilm } from '../animeFilm';
import { searchAnipm, anipmBootstrap, anipmCopies, type AnipmItem } from './anipm';
import { searchAnimesuge, animesugeShowId, animesugeShowInfo, animesugeEpisodes, animesugeServers, animesugeCopies, type AnimesugeEntry } from './animesuge';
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
import { searchAllanime, allanimeShowDetails, allanimeCopies } from './allanime';
import { searchKaa, kaaShowDetails, kaaEpisodes, kaaCopies } from './kickassanime';
import { malEpisodeOf } from '../metadata/skiptimes';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/* ------------------------------------------------ placing seasons */

interface Candidate {
	key: string;
	names: string[];
	type: string;
	start: string | null;
	count: () => Promise<number>;
}

interface Placed {
	key: string;
	season: number;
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
	const titleWords = titles.map(words);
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
			c.names.some((n) => words(n).every((w) => showWords.has(w) || seasonWords.has(w) || isSeasonWord(w)));
		const related = (c: Candidate) => c.names.some((n) => titleWords.some((t) => startsWith(words(n), t)));

		const chosen: { c: Candidate; n: number }[] = [];
		let total = 0;
		for (const group of [here.filter(plain), here.filter((c) => !plain(c) && related(c))]) {
			if (chosen.length && total >= season.count) break;
			for (const c of group) {
				const n = await c.count();
				if (!n || (total > 0 && total + n > season.count + 1)) continue;
				chosen.push({ c, n });
				total += n;
			}
		}
		chosen.sort((a, b) => Date.parse(a.c.start!) - Date.parse(b.c.start!));
		let offset = 0;
		for (const { c, n } of chosen) {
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

async function namesFor(show: TmdbShow, title: string): Promise<string[]> {
	const romaji = await fetchRomajiTitle(title).catch(() => null);
	return [...new Set([title, show.name, ...(romaji ? [romaji] : [])])];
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
			name: `${name} · Japanese audio${burnedIn ? ', subtitles in the picture' : ''}`,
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
			/^(movie|ova|special|tv special|ona)$/i.test(e.type.trim()) &&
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
	const mal = await fetchAnimeFilmMalId(title, year).catch(() => null);
	if (!mal) return null;
	const [sub, dub] = await Promise.all([hianimeHas(mal, 'sub'), hianimeHas(mal, 'dub')]);
	if (!sub && !dub) return null;
	const files = hianimeCopies(mal, 1, { sub, dub });
	return files.length ? files : null;
}

/**
 * An anime film (or one-off OVA/special) on KickAssAnime, by exact English or Japanese name and year.
 * Null when AniList doesn't know it or KickAssAnime has no playable copy.
 */
export async function kaaFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await findFilm(title, searchKaa, (e, asked) =>
		/^(movie|ova|special|tv special|ona)$/i.test(e.type.trim()) &&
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

/** An episode's copies on Aniwave, and its name there (an OVA's own name, for the Specials tab). */
export type AniwaveCopies = { files: FileOption[]; name?: string };

/**
 * An anime film (or one-off OVA/special) on AniPM, by exact English or Japanese name and year.
 */
export async function anipmFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await findFilm(title, searchAnipm, (e, asked) =>
		/^(movie|ova|special|ona)$/i.test(e.type.trim()) &&
		[e.title, e.native].filter(Boolean).some((n) => filmNameFits(n, asked)) &&
		(!year || !e.year || Math.abs(e.year - Number(year)) <= 1)
	);
	if (!entry) return null;
	const boot = await anipmBootstrap(entry.id, 1, 'sub', entry.source);
	if (!boot || (!boot.availability.sub && !boot.availability.dub)) return null;
	return anipmCopies(entry.id, 1, boot.availability, entry.source);
}

/**
 * An anime film (or one-off OVA/special) on AnimeSuge, by exact English or Japanese name and year.
 */
export async function animesugeFilm(title: string, year: string): Promise<FileOption[] | null> {
	if ((await isAnimeFilm(title, year).catch(() => null)) === false) return null;
	const entry = await findFilm(title, searchAnimesuge, (e, asked) =>
		(!e.type || /^(movie|ova|special|ona)$/i.test(e.type.trim())) &&
		[e.name, e.jp].filter(Boolean).some((n) => filmNameFits(n, asked)) &&
		(!year || !e.year || Math.abs(e.year - Number(year)) <= 1)
	);
	if (!entry) return null;
	const showId = await animesugeShowId(entry.slug);
	if (!showId) return null;
	const eps = await animesugeEpisodes(showId);
	const dataIds = eps.get(1);
	if (!dataIds) return null;
	const servers = await animesugeServers(dataIds);
	if (!servers.sub && !servers.dub) return null;
	return animesugeCopies(showId, 1, { sub: Boolean(servers.sub), dub: Boolean(servers.dub) });
}

/**
 * Aniwave's copies of a show's episodes, by "season-episode": a Japanese-audio file (S-Sub,
 * no subtitles in the picture) and an English dub, whichever the episode has. OVAs and
 * specials are season 0, numbered in the order they came out.
 */
export async function aniwaveFiles(show: TmdbShow, title: string, timing?: ResolveTiming): Promise<Map<string, AniwaveCopies>> {
	const files = new Map<string, AniwaveCopies>();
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
				if (list.length) files.set(`${p.season}-${episode}`, { files: list, name });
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
	const key = `nexus-placed|${show.id}`;
	const known = saved<NexusPlaced[]>(key, 12 * HOUR);
	if (known) return known;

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
	if (!anilistResting()) saveOrderCache(key, placed, Date.now());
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
	const work = (async () => {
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
		const has = new Map(await Promise.all([...wanted.keys()].map(async (mal) => {
			const [sub, dub] = await Promise.all([upTo(mal, 'sub'), upTo(mal, 'dub')]);
			return [mal, { sub, dub }] as const;
		})));
		for (const { e, spot } of spots) {
			if (!spot) continue;
			const count = has.get(spot.malId) ?? { sub: 0, dub: 0 };
			const files = hianimeCopies(spot.malId, spot.episode, { sub: spot.episode <= count.sub, dub: spot.episode <= count.dub });
			if (files.length) out.set(`${e.season}-${e.episode}`, files);
		}
	})().catch((error) => console.warn('[hianime] could not list:', error));
	const done = await Promise.race([work.then(() => true), new Promise<false>((resolve) => setTimeout(() => resolve(false), wait))]);
	if (!done) onPending?.();
	return new Map(out);
}

/* ------------------------------------------------ AllAnime */

type AllanimePlaced = Placed & { showId: string };

async function placeAllanime(show: TmdbShow, title: string): Promise<AllanimePlaced[]> {
	const key = `allanime-placed|${show.id}`;
	const known = saved<AllanimePlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, { id: string; name: string; type: string; start: string | null; sub: number; dub: number }>();
	const names = await namesFor(show, title);
	const terms = searchTerms(show, title, names);
	for (const results of await Promise.all(terms.map(searchAllanime))) {
		for (const entry of results) found.set(entry.id, entry);
	}
	const details = await Promise.all(
		[...found.keys()].map(async (id) => {
			const d = await allanimeShowDetails(id);
			return [id, d] as const;
		})
	);
	for (const [id, d] of details) {
		if (d) {
			const entry = found.get(id)!;
			entry.type = d.type;
			entry.start = d.start;
			entry.sub = d.sub;
			entry.dub = d.dub;
		}
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const candidates: Candidate[] = series.map((e) => ({
		key: e.id,
		names: [e.name],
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
				if (used.has(c.key) || !c.start) return false;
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
	if (placed.length && !anilistResting()) saveOrderCache(key, placed, Date.now());
	return placed;
}

/**
 * AllAnime is on, for testing: an episode's ask opens AllAnime's check in a small window
 * (electron/turnstileSolver.cjs) for the person at the computer to tick. How long a ticked
 * check counts is not known yet. Desktop app only.
 */
const ALLANIME_ON = true;

/**
 * AllAnime's copies of a show's episodes, by "season-episode": Japanese audio and English
 * dub, whichever the show has. Desktop app only (the video comes through a hidden window).
 */
export async function allanimeFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	if (!ALLANIME_ON || !show.anime) return out;
	let done = false;
	const work = (async () => {
		const placed = await placeAllanime(show, title);
		for (const p of placed) {
			const details = await allanimeShowDetails(p.showId);
			if (!details) continue;
			const maxEp = Math.max(details.sub, details.dub);
			for (let ep = 1; ep <= maxEp; ep++) {
				const episode = p.offset + ep;
				const files = allanimeCopies(p.showId, ep, { sub: ep <= details.sub, dub: ep <= details.dub });
				if (files.length) out.set(`${p.season}-${episode}`, files);
			}
		}
	})().catch((error) => console.warn('[allanime] could not list:', error)).finally(() => { done = true; });
	await Promise.race([work, new Promise((resolve) => setTimeout(resolve, wait))]);
	if (!done) {
		console.warn(`[allanime] timed out after ${wait} ms for "${title}" (${out.size} episodes so far)`);
		onPending?.();
	}
	return new Map(out);
}

/* ------------------------------------------------ KickAssAnime */

type KaaPlaced = Placed & { slug: string; label?: string; film?: boolean };

async function placeKaa(show: TmdbShow, title: string): Promise<KaaPlaced[]> {
	const key = `kaa-placed-v3|${show.id}`;
	const known = saved<KaaPlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, { slug: string; name: string; en: string; type: string; start: string | null; locales: string[] }>();
	const names = await namesFor(show, title);
	const terms = searchTerms(show, title, names).slice(0, 6);
	for (const results of await Promise.all(terms.map(searchKaa))) {
		for (const entry of results) found.set(entry.slug, entry);
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const detailed = await Promise.all(series.slice(0, 10).map((e) => kaaShowDetails(e.slug)));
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
	const titleWords = names.map(words);
	const extras = [...found.values()]
		.filter((e) => /^(ova|special|tv special|movie)$/i.test(e.type.trim()))
		.filter((e) => [e.name, e.en].some((n) => n && titleWords.some((t) => startsWith(words(n), t))))
		.sort((a, b) => Date.parse(a.start ?? '9999-01-01') - Date.parse(b.start ?? '9999-01-01'))
		.slice(0, 12);
	const extraCounts = await Promise.all(
		extras.map(async (e) => (await kaaEpisodes(e.slug, 'ja-JP')).length || (await kaaEpisodes(e.slug, 'en-US')).length)
	);
	let next = 0;
	extras.forEach((e, i) => {
		if (!extraCounts[i]) return;
		const film = /^movie$/i.test(e.type.trim());
		placed.push({ key: e.slug, slug: e.slug, season: 0, offset: next, label: e.en || e.name, ...(film ? { film } : {}) });
		next += extraCounts[i];
	});

	if (placed.length && !anilistResting()) saveOrderCache(key, placed, Date.now());
	return placed;
}

/** KickAssAnime's copies of a show's episodes, by "season-episode": Japanese audio and English dub. */
export async function kaaFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	if (!show.anime) return out;
	let done = false;
	const work = (async () => {
		const placed = await placeKaa(show, title);
		for (const p of placed) {
			const [subEps, dubEps] = await Promise.all([
				kaaEpisodes(p.slug, 'ja-JP'),
				kaaEpisodes(p.slug, 'en-US')
			]);
			const subMap = new Map(subEps.map((e) => [e.number, e.slug]));
			const dubMap = new Map(dubEps.map((e) => [e.number, e.slug]));
			const nums = new Set([...subMap.keys(), ...dubMap.keys()]);
			for (const ep of nums) {
				const episode = p.offset + ep;
				const files = kaaCopies(p.slug, ep, subMap.get(ep) ?? null, dubMap.get(ep) ?? null);
				if (files.length) out.set(`${p.season}-${episode}`, files);
			}
		}
	})().catch((error) => console.warn('[kaa] could not list:', error)).finally(() => { done = true; });
	await Promise.race([work, new Promise((resolve) => setTimeout(resolve, wait))]);
	if (!done) {
		console.warn(`[kaa] timed out after ${wait} ms for "${title}" (${out.size} episodes so far)`);
		onPending?.();
	}
	return new Map(out);
}

/* ------------------------------------------------ AniPM */

/** Align a year-only release date to the matching TMDB season air date so Spring/Summer/Fall anime fit place()'s 60-day window. */
function seasonDateForYear(show: TmdbShow, year: number | null): string | null {
	if (!year) return null;
	const y = String(year);
	return show.seasons.find((s) => s.number > 0 && s.airDate?.startsWith(y))?.airDate ?? `${y}-07-01`;
}

type AnipmPlaced = Placed & { id: number; source: 'anilist' | 'settlar'; label?: string; film?: boolean };

async function placeAnipm(show: TmdbShow, title: string): Promise<AnipmPlaced[]> {
	const key = `anipm-placed-v5|${show.id}`;
	const known = saved<AnipmPlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, AnipmItem>();
	const names = await namesFor(show, title);
	const terms = searchTerms(show, title, names).slice(0, 6);
	for (const results of await Promise.all(terms.map(searchAnipm))) {
		for (const entry of results) found.set(`${entry.source}|${entry.id}`, entry);
	}
	const series = [...found.values()].filter((e) => /^(tv|ona)$/i.test(e.type.trim()));
	const candidates: Candidate[] = series.slice(0, 10).map((e) => ({
		key: `${e.source}|${e.id}`,
		names: [e.title, e.native].filter(Boolean),
		type: e.type,
		start: seasonDateForYear(show, e.year),
		count: async () => (await anipmBootstrap(e.id, 1, 'sub', e.source))?.episodes.length ?? 0
	}));
	const placed: AnipmPlaced[] = (await place(show, names, candidates)).map((p) => {
		const [src, idStr] = p.key.split('|');
		return { ...p, source: src === 'anilist' ? 'anilist' : 'settlar', id: Number(idStr) };
	});

	// OVAs, specials and films → Season 0 (Specials tab), ordered chronologically.
	const titleWords = names.map(words);
	const extras = [...found.values()]
		.filter((e) => /^(ova|special|tv special|movie)$/i.test(e.type.trim()))
		.filter((e) => [e.title, e.native].some((n) => n && titleWords.some((t) => startsWith(words(n), t))))
		.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999))
		.slice(0, 12);
	const extraCounts = await Promise.all(
		extras.map(async (e) => {
			const boot = await anipmBootstrap(e.id, 1, 'sub', e.source);
			if (!boot || (!boot.availability.sub && !boot.availability.dub)) return 0;
			return boot.episodes.length || 1;
		})
	);
	let next = 0;
	extras.forEach((e, i) => {
		if (!extraCounts[i]) return;
		const film = /^movie$/i.test(e.type.trim());
		placed.push({ key: `${e.source}|${e.id}`, source: e.source, id: e.id, season: 0, offset: next, label: e.title, ...(film ? { film } : {}) });
		next += extraCounts[i];
	});

	if (placed.length && !anilistResting()) saveOrderCache(key, placed, Date.now());
	return placed;
}

/** AniPM's copies of a show's episodes, by "season-episode": Japanese audio and English dub. */
export async function anipmFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	if (!show.anime) return out;
	let done = false;
	const work = (async () => {
		const placed = await placeAnipm(show, title);
		for (const p of placed) {
			const boot = await anipmBootstrap(p.id, 1, 'sub', p.source);
			if (!boot || (!boot.availability.sub && !boot.availability.dub)) continue;
			const nums = boot.episodes.length ? boot.episodes : [1];
			for (const ep of nums) {
				const episode = p.offset + ep;
				const files = anipmCopies(p.id, ep, boot.availability, p.source);
				if (files.length) out.set(`${p.season}-${episode}`, files);
			}
		}
	})().catch((error) => console.warn('[anipm] could not list:', error)).finally(() => { done = true; });
	await Promise.race([work, new Promise((resolve) => setTimeout(resolve, wait))]);
	if (!done) onPending?.();
	return new Map(out);
}

/* ------------------------------------------------ AnimeSuge */

type AnimesugePlaced = Placed & { slug: string; showId: number; label?: string; film?: boolean };

async function placeAnimesuge(show: TmdbShow, title: string): Promise<AnimesugePlaced[]> {
	const key = `animesuge-placed-v4|${show.id}`;
	const known = saved<AnimesugePlaced[]>(key, 6 * HOUR);
	if (known?.length) return known;

	const found = new Map<string, AnimesugeEntry>();
	const names = await namesFor(show, title);
	const terms = searchTerms(show, title, names).slice(0, 6);
	for (const results of await Promise.all(terms.map(searchAnimesuge))) {
		for (const entry of results) found.set(entry.slug, entry);
	}
	const series = [...found.values()].filter((e) => !e.type || /^(tv|ona)$/i.test(e.type.trim()));
	const withInfo = await Promise.all(
		series.slice(0, 10).map(async (e) => ({ ...e, info: await animesugeShowInfo(e.slug) }))
	);
	const valid = withInfo.filter((e): e is AnimesugeEntry & { info: { id: number; start: string | null } } => Boolean(e.info?.id));
	const candidates: Candidate[] = valid.map((e) => ({
		key: `${e.info.id}|${e.slug}`,
		names: [e.name, e.jp].filter(Boolean),
		type: e.type || 'TV',
		start: e.info.start ?? seasonDateForYear(show, e.year),
		count: async () => (await animesugeEpisodes(e.info.id)).size
	}));
	const placed: AnimesugePlaced[] = (await place(show, names, candidates)).map((p) => {
		const [idStr, ...rest] = p.key.split('|');
		return { ...p, showId: Number(idStr), slug: rest.join('|') };
	});

	// OVAs, specials and films → Season 0 (Specials tab), ordered chronologically.
	const titleWords = names.map(words);
	const extras = [...found.values()]
		.filter((e) => /^(ova|special|tv special|movie)$/i.test((e.type ?? '').trim()))
		.filter((e) => [e.name, e.jp].some((n) => n && titleWords.some((t) => startsWith(words(n), t))))
		.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999))
		.slice(0, 12);
	const extraWithInfo = await Promise.all(
		extras.map(async (e) => {
			const info = await animesugeShowInfo(e.slug);
			const count = info?.id ? (await animesugeEpisodes(info.id)).size : 0;
			return { ...e, info, count };
		})
	);
	let next = 0;
	for (const e of extraWithInfo) {
		if (!e.info?.id || !e.count) continue;
		const film = /^movie$/i.test((e.type ?? '').trim());
		placed.push({ key: `${e.info.id}|${e.slug}`, showId: e.info.id, slug: e.slug, season: 0, offset: next, label: e.name, ...(film ? { film } : {}) });
		next += e.count;
	}

	if (placed.length && !anilistResting()) saveOrderCache(key, placed, Date.now());
	return placed;
}

/** AnimeSuge's copies of a show's episodes, by "season-episode": Japanese audio and English dub. */
export async function animesugeFiles(show: TmdbShow, title: string, wait: number, onPending?: () => void): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	if (!show.anime) return out;
	let done = false;
	const work = (async () => {
		const placed = await placeAnimesuge(show, title);
		for (const p of placed) {
			const eps = await animesugeEpisodes(p.showId);
			const firstData = eps.get(1) ?? eps.values().next().value;
			if (!firstData) continue;
			const servers = await animesugeServers(firstData);
			const avail = { sub: Boolean(servers.sub), dub: Boolean(servers.dub) };
			if (!avail.sub && !avail.dub) continue;
			for (const ep of eps.keys()) {
				const episode = p.offset + ep;
				const files = animesugeCopies(p.showId, ep, avail);
				if (files.length) out.set(`${p.season}-${episode}`, files);
			}
		}
	})().catch((error) => console.warn('[animesuge] could not list:', error)).finally(() => { done = true; });
	await Promise.race([work, new Promise((resolve) => setTimeout(resolve, wait))]);
	if (!done) onPending?.();
	return new Map(out);
}
