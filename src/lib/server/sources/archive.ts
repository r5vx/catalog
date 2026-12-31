import { keepAtMost } from '$lib/server/keepAtMost';
import { noteNoAnswer } from '$lib/server/noAnswer';
import { tmdbGet } from '../metadata/tmdb';
import type { FileOption } from '../showbox';
import { excerpt, titleTokens, titleVariants } from '$lib/archiveMatch';
import { episodeNameMatches, extraFolder, isShowUploadTitle, nameVariants, parseEpisodeFile as parseArchiveEpisode, parseExtras, seasonOfUploadTitle, uploadTitleYears } from '$lib/archiveTitles';

type Work = {
	id: string;
	file: string;
	title: string;
	aliases?: string[];
	year: number;
};

type SeriesWork = {
	id: string;
	title: string;
	aliases?: string[];
	year: number;
	/** Optional year tolerance when TMDB / entry year differs by 1 (e.g. pilot vs series premiere). */
	years?: number[];
	/** When Archive numbers the pilot as 01x01 but TMDB places it in Season 0 (Specials) and has fewer S1 episodes. */
	pilotIsSpecialWhenS1Count?: number;
	/** Found by searching, not picked by hand. */
	found?: boolean;
	/** The one season its title says it has. */
	season?: number;
};

// Reviewed full films only; an Archive search hit does not establish upload rights or identity.
const works: Work[] = [
	{ id: 'PassageDeVenus1874', file: 'Passage de Venus, 1874.mp4', title: 'Passage of Venus', aliases: ['The Passage of Venus', 'Passage de Vénus'], year: 1874 },
	{ id: 'Roundhay_Garden_Scene', file: '1888roundhaygardenscene1888mpg1.mp4', title: 'Roundhay Garden Scene', year: 1888 },
	{ id: 'his_girl_friday', file: 'his_girl_friday.mp4', title: 'His Girl Friday', year: 1940 },
	{ id: 'suddenly', file: 'suddenly.mp4', title: 'Suddenly', year: 1954 }
];

// Curated TV series collections hosted on Internet Archive (direct MP4 episodes).
const seriesWorks: SeriesWork[] = [
	{
		id: 'Spider-Man-67-Collection',
		title: 'Spider-Man',
		aliases: ['Spider-Man (1967)', 'Spider-Man 1967', 'Spiderman'],
		year: 1967
	},
	{
		id: 'theamazingspider-man1977',
		title: 'The Amazing Spider-Man',
		aliases: ['The Amazing Spider-Man (1977)', 'Amazing Spider-Man', 'The Amazing Spider-Man (1978)'],
		year: 1977,
		years: [1977, 1978],
		pilotIsSpecialWhenS1Count: 5
	}
];

const exact = (name: string) => name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const prefix = 'archive:';
const epPrefix = 'archive:ep:';
const fid = -90;
const epFid = -93;
const byId = new Map(works.map((work) => [prefix + work.id, work]));
const allowedSeriesIds = new Set(seriesWorks.map((work) => work.id));
const discoveredSeriesCache = new Map<string, { at: number; episodes: Map<string, FileOption[]> }>();
const DISCOVER_HIT_TTL = 12 * 60 * 60 * 1000;
const DISCOVER_MISS_TTL = 30 * 60 * 1000;

function encodePath(file: string): string {
	return file.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

export function archiveMovies(title: string, year: string): FileOption[] {
	if (!/^\d{4}$/.test(year)) return [];
	const name = exact(title);
	return works
		.filter((work) => work.year === Number(year) && [work.title, ...(work.aliases ?? [])].some((candidate) => exact(candidate) === name))
		.map((work) => ({ fid, name: work.title, size: '', quality: '', source: 'Internet Archive', shareKey: prefix + work.id }));
}

function matchSeries(title: string, year: string): SeriesWork | undefined {
	const name = exact(title);
	const y = /^\d{4}$/.test(year) ? Number(year) : 0;
	return seriesWorks.find((work) => {
		const years = work.years ?? [work.year];
		if (y && !years.includes(y)) return false;
		return [work.title, ...(work.aliases ?? [])].some((candidate) => exact(candidate) === name);
	});
}

export function hasArchiveSeries(title: string, year: string): boolean {
	return Boolean(matchSeries(title, year));
}

type ArchiveMetaFile = { name?: string; source?: string; format?: string; size?: string | number; height?: string | number; length?: string | number };
type ArchiveMeta = { files?: ArchiveMetaFile[] };
/** An episode's copy, and how long its file says it is (seconds, 0 when it doesn't). */
type ArchiveEpisode = FileOption & { seconds: number; bare?: boolean };
/** What's needed of a show to tell its uploads from other shows': TMDB's seasons. */
type Show = { id: number; name: string; original?: string; language?: string; seasons: { number: number; count: number; airDate?: string | null }[] };

const seriesCache = new Map<string, { at: number; episodes: Map<string, ArchiveEpisode[]> }>();
const SERIES_TTL = 12 * 60 * 60 * 1000;

function formatSize(bytesStr?: string | number): string {
	const bytes = Number(bytesStr);
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	const mb = bytes / (1024 * 1024);
	return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** A file's length in seconds: "2640.5", 2640, or "44:00". */
function secondsOf(length?: string | number): number {
	if (typeof length === 'number') return Number.isFinite(length) && length > 0 ? length : 0;
	if (typeof length !== 'string') return 0;
	const text = length.trim();
	if (!text) return 0;
	if (!text.includes(':')) {
		const seconds = Number(text);
		return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
	}
	return text.split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0);
}

type ArchiveFile = ArchiveMetaFile & { name: string };
type ParsedArchiveFile = NonNullable<ReturnType<typeof parseArchiveEpisode>>;

const archiveMetaCache = new Map<string, { at: number; data: ArchiveMeta | null }>();
const ARCHIVE_META_TTL = 10 * 60 * 1000;

/** Archive's item metadata, briefly shared by the series parser and a second look at the same upload. */
async function getArchiveMeta(id: string, timeoutMs: number): Promise<ArchiveMeta | null> {
	const kept = archiveMetaCache.get(id);
	if (kept && Date.now() - kept.at < ARCHIVE_META_TTL) return kept.data;
	let data: ArchiveMeta | null = null;
	try {
		const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}`, {
			signal: AbortSignal.timeout(timeoutMs),
			headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' }
		});
		if (res.ok) data = (await res.json()) as ArchiveMeta;
		else noteNoAnswer('Internet Archive');
	} catch {
		noteNoAnswer('Internet Archive');
		data = null;
	}
	if (data) {
		if (archiveMetaCache.size >= 500) archiveMetaCache.delete(archiveMetaCache.keys().next().value!);
		archiveMetaCache.set(id, { at: Date.now(), data });
		keepAtMost(archiveMetaCache);
	}
	return data;
}

/** Every browser-playable MP4 in an item, dropping Archive's .ia.mp4 copy when the real MP4 exists and the _512kb derivative. */
function archiveMp4Files(data: ArchiveMeta | null): ArchiveFile[] {
	const all = (data?.files ?? []).filter((f): f is ArchiveFile => Boolean(f.name && /\.mp4$/i.test(f.name)));
	const hasFull = new Set(
		all
			.filter((f) => !/\.ia\.mp4$/i.test(f.name) && !/_\d+kb\.mp4$/i.test(f.name))
			.map((f) => f.name.replace(/\.mp4$/i, '').toLowerCase())
	);
	return all.filter((f) => {
		const lower = f.name.toLowerCase();
		if (/\.ia\.mp4$/i.test(f.name)) return !hasFull.has(lower.replace(/\.ia\.mp4$/i, ''));
		if (/_\d+kb\.mp4$/i.test(f.name)) return !hasFull.has(lower.replace(/_\d+kb\.mp4$/i, ''));
		return true;
	});
}

function archiveOption(id: string, file: ArchiveFile, label: string, bare = false): ArchiveEpisode {
	const quality = Number(file.height) >= 700 ? '720p' : 'SD';
	return {
		seconds: secondsOf(file.length),
		...(bare ? { bare: true } : {}),
		fid: epFid,
		name: label,
		size: formatSize(file.size),
		quality,
		source: 'Internet Archive',
		shareKey: `${epPrefix}${id}:${encodeURIComponent(file.name)}`
	};
}

const seasonCache = new Map<string, { at: number; episodes: TmdbEpisode[] }>();
const seasonPending = new Map<string, Promise<TmdbEpisode[]>>();
const SEASON_TTL = 12 * 60 * 60 * 1000;
async function getSeasonEpisodes(show: Show, season: number): Promise<TmdbEpisode[]> {
	const key = `${show.id}|${season}`;
	const kept = seasonCache.get(key);
	if (kept && Date.now() - kept.at < SEASON_TTL) return kept.episodes;
	const under = seasonPending.get(key);
	if (under) return under;
	const job = tmdbGet<TmdbSeasonEpisodes>(`/tv/${show.id}/season/${season}`)
		.then((listed) => {
			if (!listed?.episodes?.length) return [];
			seasonCache.set(key, { at: Date.now(), episodes: listed.episodes });
			keepAtMost(seasonCache, 3000);
			return listed.episodes;
		})
		.catch(() => [])
		.finally(() => {
			if (seasonPending.get(key) === job) seasonPending.delete(key);
		});
	seasonPending.set(key, job);
	return job;
}

type IndexedEpisode = { season: number; episode: number; name: string; runtime?: number | null; airDate?: string; compact?: string };
const episodeIndexCache = new Map<string, { at: number; list: IndexedEpisode[]; complete: boolean }>();
const INDEX_TTL = 12 * 60 * 60 * 1000;
const INDEX_PARTIAL_TTL = 30 * 60 * 1000;

/** All of a show's regular episodes with names (for matching title-only uploads); fetched once, quietly. */
async function getEpisodeIndex(show: Show): Promise<IndexedEpisode[]> {
	const key = String(show.id);
	const kept = episodeIndexCache.get(key);
	if (kept && Date.now() - kept.at < (kept.complete ? INDEX_TTL : INDEX_PARTIAL_TTL)) return kept.list;
	const seasons = show.seasons.filter((season) => season.number > 0 && season.count > 0).map((season) => season.number);
	// Long-running daily shows can have dozens of seasons; fetching all of them for a title guess is not worth it.
	if (!seasons.length || seasons.length > 30) return [];
	let complete = true;
	const lists = await Promise.all(seasons.map(async (season) => {
		const episodes = await getSeasonEpisodes(show, season);
		if (!episodes.length) complete = false;
		return episodes.map((episode) => {
			const name = episode.name ?? '';
			return { season, episode: episode.episode_number, name, runtime: episode.runtime, airDate: undefined, compact: titleTokens(name).join('') };
		});
	}));
	const list = lists.flat().filter((episode) => episode.episode >= 1);
	if (!list.length) return [];
	episodeIndexCache.set(key, { at: Date.now(), list, complete });
	keepAtMost(episodeIndexCache, 300);
	return list;
}

async function fetchSeriesEpisodes(work: SeriesWork, timeoutMs: number, season1Count?: number, show?: Show): Promise<Map<string, ArchiveEpisode[]>> {
	const shiftS1Pilot = Boolean(work.pilotIsSpecialWhenS1Count && season1Count === work.pilotIsSpecialWhenS1Count);
	const cacheKey = `${work.id}|${shiftS1Pilot ? 's0' : 's1'}|${show?.id ?? ''}`;
	const cached = seriesCache.get(cacheKey);
	if (cached && Date.now() - cached.at < SERIES_TTL) return cached.episodes;

	const data = await getArchiveMeta(work.id, timeoutMs);
	if (!data) return new Map();
	const chosen = archiveMp4Files(data);
	const names = [...new Set([show?.name, show?.original, work.title, ...(work.aliases ?? [])].filter((n): n is string => Boolean(n && n.trim())))];
	const parsedFiles: { file: ArchiveFile; parsed: ParsedArchiveFile }[] = [];
	for (const file of chosen) {
		const parsed = parseArchiveEpisode(file.name, work.season ?? 1, names);
		if (!parsed || parsed.season < 0 || parsed.extra || parseExtras(file.name)) continue;
		parsedFiles.push({ file, parsed });
	}
	// Some uploads number every episode of the series straight through ("Green Acres - 001" .. "170") while
	// their folders name the season. Turn those into the season's own episode numbers using TMDB's counts.
	if (show) {
		const counts = new Map(show.seasons.map((s) => [s.number, s.count]));
		const bySeason = new Map<number, { file: ArchiveFile; parsed: ParsedArchiveFile }[]>();
		for (const entry of parsedFiles) {
			if (!entry.parsed.overall || entry.parsed.written === undefined) continue;
			const list = bySeason.get(entry.parsed.season) ?? [];
			list.push(entry);
			bySeason.set(entry.parsed.season, list);
		}
		for (const [season, entries] of bySeason) {
			if (season <= 1) continue;
			let previous = 0;
			for (let s = 1; s < season; s++) previous += counts.get(s) ?? 0;
			if (!previous) continue;
			const least = Math.min(...entries.map((entry) => entry.parsed.written!));
			if (least <= previous) continue;
			for (const entry of entries) entry.parsed.episodes = entry.parsed.episodes.map((n) => n - previous);
		}
	}
	const map = new Map<string, ArchiveEpisode[]>();
	for (const { file, parsed } of parsedFiles) {
		const option = archiveOption(work.id, file, parsed.label, parsed.bare);
		for (const ep of parsed.episodes) {
			let season = parsed.season;
			let episode = ep;
			if (shiftS1Pilot && season === 1) {
				if (episode === 1) {
					season = 0;
					episode = 1;
				} else {
					episode = ep - 1;
				}
			}
			const key = `${season}-${episode}`;
			const list = map.get(key) ?? [];
			list.push(option);
			map.set(key, list);
		}
	}
	for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
	if (map.size) seriesCache.set(cacheKey, { at: Date.now(), episodes: map });
	keepAtMost(seriesCache);
	return map;
}

/* ------------------------------------------------ uploads found by searching */

/** Kept as the exported name used by scripts; the logic lives in archiveTitles.ts. */
export const titleIsTheShow = isShowUploadTitle;

/** The years a title gives ("(1965-1966)"), all within the show's own, give or take one. */
function yearsFit(upload: string, show: Show): boolean {
	const own = show.seasons.map((s) => Number(s.airDate?.slice(0, 4)) || 0).filter(Boolean);
	if (!own.length) return true;
	const named = new Set(titleTokens(show.name));
	const said = uploadTitleYears(upload).filter((year) => !named.has(String(year)));
	return said.every((year) => year >= Math.min(...own) - 1 && year <= Math.max(...own) + 1);
}

/** The Archive writes languages as it likes: "eng", "English", "Japanese", "jpn". */
function inEnglishOr(code: string): RegExp {
	const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
	const own = { ja: 'jpn', zh: 'zho', de: 'deu', nl: 'nld', cs: 'ces', el: 'ell' }[code];
	return new RegExp(`^(?:en|${[code, name.slice(0, 3), ...(own ? [own] : [])].join('|')})`, 'i');
}

type TmdbEpisode = { episode_number: number; name?: string; runtime?: number | null };
type TmdbSeasonEpisodes = { episodes?: TmdbEpisode[] };

const FILE_NOISE = /^(?:episode|ep|season|series|s|e|vol|volume|part|pt|disc|disk|dvd|dvdrip|bluray|brrip|bdrip|web|webrip|webdl|hdtv|hd|sd|sdtv|pdtv|fhd|uhd|4k|1080p|720p|480p|2160p|x264|x265|h264|h265|hevc|avc|aac|ac3|dts|ddp|multi|dual|audio|sub|subs|subtitled|subtitles?|complete|full|tv|show|xvid|divx|rip|remux|amzn|nf|cr|dsnp|hmax|dvdscr|cam|ts|colorized|colourized|colored|coloured|restored|remastered|remaster|restoration|uncut|unrated|uncensored|widescreen|fullscreen|dubbed|subbed|proper|repack|internal|limited|512kb|64kb)$/i;
const CODE_TOKEN = /^(?:s\d+e\d+|\d{1,2}x\d{1,3}|ep\d+|e\d+|s\d+)$/i;
const EPISODE_EXTRA = /\b(?:bonus|extras?|deleted scenes?|bloopers?|gag reel|outtakes?|promos?|commentary|samples?|credits?)\b/i;

/** A file's own base name, without its extension or Archive's .ia derivative marker. */
const fileBase = (fileName: string) =>
	(fileName.split('/').pop() ?? fileName)
		.replace(/(?:\.ia)?\.(?:mp4|mkv|avi|m4v|webm)$/i, '')
		.replace(/_\d+kb$/i, '');

/** Whether a file's own name carries words beyond the show's name, its number and quality tags (so a title can be compared). */
function hasNamedEpisode(fileName: string, show: Show): boolean {
	const base = fileBase(fileName);
	const showWords = new Set([...titleTokens(show.name), ...titleTokens(show.original ?? '')]);
	const compact = [...new Set([titleTokens(show.name).join(''), titleTokens(show.original ?? '').join('')])].filter((word) => word.length >= 2);
	for (const word of titleTokens(base)) {
		if (showWords.has(word)) continue;
		let rest = word;
		for (const name of compact) if (rest.startsWith(name)) rest = rest.slice(name.length);
		if (!rest || word.length <= 1) continue;
		if (FILE_NOISE.test(rest) || CODE_TOKEN.test(rest) || /^\d+(?:st|nd|rd|th)?$/.test(rest) || /^\d+p$/.test(rest)) continue;
		return true;
	}
	return false;
}

function genericEpisodeName(name?: string): boolean {
		const said = (name ?? '').trim();
	return !said || /^(?:episode|ep\.?)\s*\d+$/i.test(said) || /^tba$/i.test(said);
}


/**
 * The episodes of an upload that are the show's, or null when it's another show or numbered another way.
 * Every one has to be an episode TMDB lists (Doctor Who of 2005 took all 691 of the first one's), with no
 * more than a couple of files each (a Hungarian upload of The Expanse had whole seasons on one episode),
 * and as far as the files say, the same names and length as TMDB's. A 0-based upload (S01E00..) or an
 * off-by-one list is realigned using the episode names first.
 */
async function ownEpisodes(found: Map<string, ArchiveEpisode[]>, show: Show): Promise<Map<string, ArchiveEpisode[]> | null> {
	if (!found.size) return null;
	const count = new Map(show.seasons.map((s) => [s.number, s.count]));
	const seasonsPresent = [...new Set([...found.keys()].map((key) => Number(key.split('-')[0])))].filter((season) => season > 0).sort((a, b) => a - b);
	if (!seasonsPresent.length) return null;
	const details = new Map<number, TmdbEpisode[]>();
	for (const season of seasonsPresent.slice(0, 2)) {
		const episodes = await getSeasonEpisodes(show, season);
		if (episodes.length) details.set(season, episodes);
	}
	let map = new Map(found);
	for (const [season, listed] of details) {
		const score = (shift: number) => {
			let compared = 0;
			let matched = 0;
			for (const episode of listed) {
				if (genericEpisodeName(episode.name)) continue;
				const files = map.get(`${season}-${episode.episode_number - shift}`);
				if (!files?.length) continue;
				const namedFiles = files.filter((file) => hasNamedEpisode(file.name, show));
				if (!namedFiles.length) continue;
				compared++;
				if (namedFiles.some((file) => episodeNameMatches(file.name, episode.name!))) matched++;
			}
			return { compared, matched };
		};
		const before = score(0);
		let best = before;
		let bestShift = 0;
		for (const shift of [1, -1]) {
			const after = score(shift);
			const better = after.compared >= 2 && after.matched >= 2 && after.matched >= after.compared * 0.6 &&
				after.matched > best.matched + Math.max(1, Math.floor(before.matched * 0.3));
			if (better) {
				best = after;
				bestShift = shift;
			}
		}
		if (!bestShift) continue;
		const shifted = new Map<string, ArchiveEpisode[]>();
		for (const [key, files] of map) {
			const [seasonOfKey, episodeOfKey] = key.split('-').map(Number);
			if (seasonOfKey === season && episodeOfKey + bestShift >= 0) shifted.set(`${seasonOfKey}-${episodeOfKey + bestShift}`, files);
			else shifted.set(key, files);
		}
		map = shifted;
	}
	const regular = [...map].filter(([key]) => !key.startsWith('0-'));
	const known = regular.filter(([key]) => {
		const [season, episode] = key.split('-').map(Number);
		return episode >= 1 && episode <= (count.get(season) ?? 0);
	});
	// Every regular file has to be an episode TMDB lists: one numbered 0 or past the end means the
	// upload is numbered another way, and serving it shifted by one would play the wrong episodes.
	if (known.length < 2 || known.length !== regular.length) return null;
	if (known.reduce((n, [, files]) => n + files.length, 0) > known.length * 2.5) return null;

	let named = 0;
	let right = 0;
	const lengths: number[] = [];
	for (const [season, listed] of details) {
		for (const episode of listed) {
			const files = map.get(`${season}-${episode.episode_number}`);
			if (!files?.length) continue;
			const first = files[0];
			if (first.seconds && episode.runtime) lengths.push(first.seconds / (episode.runtime * 60));
			if (genericEpisodeName(episode.name)) continue;
			const namedFiles = files.filter((file) => hasNamedEpisode(file.name, show));
			if (!namedFiles.length) continue;
			named++;
			if (namedFiles.some((file) => episodeNameMatches(file.name, episode.name!))) right++;
		}
	}
	if (named && right <= named / 2) return null;
	// (Files with just a number on them may be tapes, "1 TV_VHS_RIP": only the names can say they're episodes.)
	if (!named && known.some(([, files]) => files.some((file) => file.bare))) return null;
	// (Clips, not episodes. TMDB's lengths are rounded, with the adverts for some.)
	const middle = lengths.sort((a, b) => a - b)[Math.floor(lengths.length / 2)];
	if (middle !== undefined && middle < 0.5) return null;
	const specials = [...map].filter(([key]) => key.startsWith('0-')).filter(([key]) => {
		const episode = Number(key.split('-')[1]);
		return episode >= 1 && episode <= (count.get(0) ?? 0);
	});
	return new Map([...known, ...specials]);
}

function leftoverAfterShow(tokens: string[], names: string[]): { left: string[]; start: number; found: boolean } {
	let best: { start: number; len: number } | null = null;
	for (const name of names) {
		if (!name) continue;
		for (const variant of nameVariants(name)) {
			const target = variant.split(' ');
			if (!target.length) continue;
			for (let i = 0; i + target.length <= tokens.length; i++) {
				if (!target.every((word, j) => tokens[i + j] === word)) continue;
				if (!best || i < best.start || (i === best.start && target.length > best.len)) best = { start: i, len: target.length };
				break;
			}
		}
	}
	if (!best) return { left: tokens, start: -1, found: false };
	return { left: [...tokens.slice(0, best.start), ...tokens.slice(best.start + best.len)], start: best.start, found: true };
}

function meaningfulTokens(tokens: string[]): string[] {
	return tokens.filter((word) => {
		if (word.length <= 1) return false;
		if (FILE_NOISE.test(word) || CODE_TOKEN.test(word)) return false;
		if (/^\d+(?:st|nd|rd|th)?$/.test(word)) return false;
		return true;
	});
}

/** What a single-episode upload's title calls the episode, after the show's own name and numbering. */
function docEpisodeRest(upload: string, names: string[]): { text: string; compact: string } | null {
	const tokens = titleTokens(upload);
	if (!tokens.length) return null;
	const { left, start, found } = leftoverAfterShow(tokens, names);
	if (!found || start > 2) return null;
	const kept = meaningfulTokens(left);
	if (!kept.length) return null;
	return { text: kept.join(' '), compact: kept.join('') };
}

/** What a file's name calls the episode, stripped of the show's name, number and quality tags. */
function fileEpisodeRest(fileName: string, names: string[]): { text: string; compact: string } | null {
	const base = fileBase(fileName);
	let tokens = titleTokens(base);
	if (!tokens.length) return null;
	const { left, start, found } = leftoverAfterShow(tokens, names);
	if (found && start <= 2) tokens = left;
	while (tokens.length && /^\d{1,3}$/.test(tokens[0])) tokens = tokens.slice(1);
	const kept = meaningfulTokens(tokens);
	if (!kept.length) return null;
	return { text: kept.join(' '), compact: kept.join('') };
}

function withinOneEdit(a: string, b: string): boolean {
	if (a === b) return true;
	if (Math.abs(a.length - b.length) > 1) return false;
	if (a.length === b.length) {
		let diff = 0;
		for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return false;
		return true;
	}
	const [short, long] = a.length < b.length ? [a, b] : [b, a];
	let i = 0;
	let j = 0;
	let skipped = false;
	while (i < short.length && j < long.length) {
		if (short[i] === long[j]) {
			i++;
			j++;
			continue;
		}
		if (skipped) return false;
		skipped = true;
		j++;
	}
	return true;
}

const compactEpisodeName = (name: string) => titleTokens(name).join('');

function matchEpisodeIndex(rest: { compact: string } | null, index: IndexedEpisode[], seconds = 0): IndexedEpisode[] {
	if (!rest?.compact) return [];
	let hits = index.filter((episode) => (episode.compact ?? compactEpisodeName(episode.name)) === rest.compact);
	if (!hits.length && rest.compact.length >= 8) hits = index.filter((episode) => withinOneEdit(episode.compact ?? compactEpisodeName(episode.name), rest.compact));
	if (hits.length > 1 && seconds > 0) {
		const near = hits.filter((episode) => episode.runtime && Math.abs(episode.runtime * 60 - seconds) <= Math.max(episode.runtime * 60 * 0.3, 300));
		if (near.length) hits = near;
	}
	if (hits.length > 1 && seconds > 0) {
		const exact = hits.filter((episode) => episode.runtime && Math.abs(episode.runtime * 60 - seconds) <= 300);
		if (exact.length === 1) return exact;
	}
	return hits;
}

function runtimeFits(runtime: number | null | undefined, seconds: number): boolean {
	if (!runtime || runtime <= 0 || !(seconds > 0)) return true;
	const ratio = seconds / (runtime * 60);
	return ratio >= 0.35 && ratio <= 2.5 && seconds >= 180;
}

function addArchiveFile(map: Map<string, ArchiveEpisode[]>, key: string, option: ArchiveEpisode) {
	const list = map.get(key) ?? [];
	if (!list.some((one) => one.shareKey === option.shareKey)) list.push(option);
	map.set(key, list);
}

function usableItemFiles(data: ArchiveMeta | null): ArchiveFile[] {
	return archiveMp4Files(data).filter((file) => !parseExtras(file.name) && !extraFolder(file.name));
}

/**
 * One upload that is a single episode (its title or files give the episode number, or its file/title
 * names the episode). Verified against TMDB's episode name and length before it is offered.
 */
async function episodesFromSingleItem(id: string, docTitle: string, show: Show, names: string[], timeoutMs: number): Promise<Map<string, ArchiveEpisode[]>> {
	const data = await getArchiveMeta(id, timeoutMs);
	if (!data) return new Map();
	const files = usableItemFiles(data);
	if (!files.length) return new Map();
	const out = new Map<string, ArchiveEpisode[]>();
	const titleCode = parseArchiveEpisode(docTitle, 1, names);
	const docRest = docEpisodeRest(docTitle, names);
	const seasonDefault = titleCode?.season ?? seasonOfUploadTitle(docTitle) ?? 1;
	const parsedByKey = new Map<string, { season: number; episode: number; files: { file: ArchiveFile; label: string; bare?: boolean }[] }>();
	for (const file of files) {
		const parsed = parseArchiveEpisode(file.name, seasonDefault, names);
		if (!parsed || parsed.extra) continue;
		for (const ep of parsed.episodes) {
			const key = `${parsed.season}-${ep}`;
			const entry = parsedByKey.get(key) ?? { season: parsed.season, episode: ep, files: [] };
			entry.files.push({ file, label: parsed.label, bare: parsed.bare });
			parsedByKey.set(key, entry);
		}
	}
	const acceptCode = async (season: number, episodeNumber: number, entries: { file: ArchiveFile; label: string; bare?: boolean }[], fallbackLabel: string) => {
		const episodes = await getSeasonEpisodes(show, season);
		const episode = episodes.find((one) => one.episode_number === episodeNumber);
		if (!episode) return;
		const good = entries.filter((item) => runtimeFits(episode.runtime, secondsOf(item.file.length)));
		if (!good.length) return;
		const named = !genericEpisodeName(episode.name) && [docTitle, ...good.map((item) => item.file.name)].some((text) => episodeNameMatches(text, episode.name!));
		const hasWords = Boolean(docRest) || good.some((item) => hasNamedEpisode(item.file.name, show));
		if (!genericEpisodeName(episode.name) && hasWords && !named) return;
		for (const item of good) addArchiveFile(out, `${season}-${episodeNumber}`, archiveOption(id, item.file, episode.name && !genericEpisodeName(episode.name) ? episode.name : item.label || fallbackLabel, item.bare));
	};
	if (parsedByKey.size) {
		for (const [key, entry] of parsedByKey) await acceptCode(entry.season, entry.episode, entry.files, entry.files[0]?.label ?? key);
		if (out.size) return out;
	}
	if (!parsedByKey.size && titleCode && titleCode.episodes.length) {
		for (const episodeNumber of titleCode.episodes) {
			await acceptCode(titleCode.season, episodeNumber, files.map((file) => ({ file, label: titleCode.label })), titleCode.label || 'Episode');
		}
		if (out.size) return out;
	}
	// No usable number: match the file name (or the title after the show's name) to a TMDB episode title.
	const index = await getEpisodeIndex(show);
	if (!index.length) return out;
	if (files.length === 1) {
		const seconds = secondsOf(files[0].length);
		for (const rest of [fileEpisodeRest(files[0].name, names), docRest]) {
			if (!rest) continue;
			const hits = matchEpisodeIndex(rest, index, seconds).filter((episode) => runtimeFits(episode.runtime, seconds));
			if (hits.length === 1) {
				addArchiveFile(out, `${hits[0].season}-${hits[0].episode}`, archiveOption(id, files[0], hits[0].name || files[0].name));
				break;
			}
		}
		return out;
	}
	for (const file of files) {
		const rest = fileEpisodeRest(file.name, names);
		const seconds = secondsOf(file.length);
		const hits = matchEpisodeIndex(rest, index, seconds).filter((episode) => runtimeFits(episode.runtime, seconds));
		if (hits.length === 1) addArchiveFile(out, `${hits[0].season}-${hits[0].episode}`, archiveOption(id, file, hits[0].name || file.name));
	}
	if (!out.size && docRest && files.length <= 2) {
		const seconds = files.length === 1 ? secondsOf(files[0].length) : 0;
		const hits = matchEpisodeIndex(docRest, index, seconds).filter((episode) => runtimeFits(episode.runtime, seconds));
		if (hits.length === 1) for (const file of files) addArchiveFile(out, `${hits[0].season}-${hits[0].episode}`, archiveOption(id, file, hits[0].name || file.name));
	}
	return out;
}

/** Files in an item whose own names carry episode titles (no season/episode numbering at all). */
async function titleOnlyItemEpisodes(id: string, show: Show, names: string[], timeoutMs: number): Promise<Map<string, ArchiveEpisode[]>> {
	const data = await getArchiveMeta(id, timeoutMs);
	if (!data) return new Map();
	const files = usableItemFiles(data);
	// A title-only box with hundreds of files is a dump, not matching episode names one by one.
	if (!files.length || files.length > 300) return new Map();
	const index = await getEpisodeIndex(show);
	if (!index.length) return new Map();
	const out = new Map<string, ArchiveEpisode[]>();
	for (const file of files) {
		const rest = fileEpisodeRest(file.name, names);
		const seconds = secondsOf(file.length);
		const hits = matchEpisodeIndex(rest, index, seconds).filter((episode) => runtimeFits(episode.runtime, seconds));
		if (hits.length === 1) addArchiveFile(out, `${hits[0].season}-${hits[0].episode}`, archiveOption(id, file, hits[0].name || file.name));
	}
	return out;
}

type SeriesSearchDoc = { identifier?: string; title?: string; year?: string | number; language?: string | string[]; downloads?: number };

const discoveredSeriesPending = new Map<string, Promise<Map<string, FileOption[]>>>();

async function discoverSeriesEpisodes(show: Show, title: string, year: string, timeoutMs: number): Promise<Map<string, FileOption[]>> {
	const clean = title.replace(/["\\!?]+/g, ' ').replace(/\s+/g, ' ').trim();
	if (clean.length < 2) return new Map();
	// Canonical by the show's TMDB id: the title page and the episode list can name the same
	// show slightly differently, and must share one search and one cache entry.
	const cacheKey = `${show.id || exact(clean)}|${year}`;
	const hit = discoveredSeriesCache.get(cacheKey);
	if (hit && Date.now() - hit.at < (hit.episodes.size ? DISCOVER_HIT_TTL : DISCOVER_MISS_TTL)) return hit.episodes;
	// The title page's availability check and its episode lookup can ask for the same show at once.
	const under = discoveredSeriesPending.get(cacheKey);
	if (under) return under;
	const work = discoverSeriesEpisodesWork(show, clean, year, timeoutMs, cacheKey).finally(() => {
		if (discoveredSeriesPending.get(cacheKey) === work) discoveredSeriesPending.delete(cacheKey);
	});
	discoveredSeriesPending.set(cacheKey, work);
	// The caller must not wait past the show list's budget: the work keeps going and warms the
	// cache, while this answer says "no answer yet" so a later visit picks up the full result.
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<Map<string, FileOption[]>>((resolve) => {
		timer = setTimeout(() => {
			noteNoAnswer('Internet Archive');
			resolve(new Map());
		}, Math.max(1000, timeoutMs));
		timer.unref?.();
	});
	try {
		return await Promise.race([work, deadline]);
	} finally {
		clearTimeout(timer);
	}
}

async function discoverSeriesEpisodesWork(show: Show, clean: string, year: string, timeoutMs: number, cacheKey: string): Promise<Map<string, FileOption[]>> {
	const names = [...new Set([clean, show.name, show.original ?? ''].filter((n) => n && n.trim().length >= 2))];
	const searchNames: string[] = [];
	const addName = (name: string) => {
		const cleaned = name.replace(/["\\!?]+/g, ' ').replace(/\s+/g, ' ').trim();
		if (cleaned.length < 2) return;
		const forms = [cleaned, cleaned.replace(/^(?:the|a|an)\s+/i, '').trim()];
		for (const variant of titleVariants(cleaned)) if (variant !== titleTokens(cleaned).join(' ')) forms.push(variant);
		for (const form of forms) {
			if (form.length >= 2 && !searchNames.some((one) => one.toLowerCase() === form.toLowerCase())) searchNames.push(form);
		}
	};
	for (const name of names) addName(name);
	if (!searchNames.length) return new Map();
	const nameClause = '(' + searchNames.map((name) => `title:("${name}")`).join(' OR ') + ')';
	const base = ['mediatype:movies', 'AND', 'NOT', 'collection:movie_trailers', 'AND', 'NOT', 'collection:movie_trailers_unsorted'].join(' ');
	const ask = async (q: string, rows: number): Promise<SeriesSearchDoc[]> => {
		const url = new URL('https://archive.org/advancedsearch.php');
		url.searchParams.set('q', q);
		url.searchParams.append('fl[]', 'identifier');
		url.searchParams.append('fl[]', 'title');
		url.searchParams.append('fl[]', 'year');
		url.searchParams.append('fl[]', 'language');
		url.searchParams.append('fl[]', 'downloads');
		url.searchParams.set('sort[]', 'downloads desc');
		url.searchParams.set('rows', String(rows));
		url.searchParams.set('output', 'json');
		const res = await fetch(url, {
			// Its search API is regularly slow (5-10 s). A 4.5 s cap called that "no answer" while
			// the same search succeeded a minute later.
			signal: AbortSignal.timeout(Math.min(timeoutMs, 12000)),
			headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' }
		});
		if (!res.ok) throw new Error(`answered ${res.status}`);
		const payload = (await res.json()) as { response?: { docs?: SeriesSearchDoc[] } };
		return payload.response?.docs ?? [];
	};
	const [general, classic] = await Promise.allSettled([
		ask([base, nameClause].join(' AND '), 40),
		ask([base, 'AND', 'collection:classic_tv', 'AND', nameClause].join(' '), 30)
	]);
	if (general.status === 'rejected' && classic.status === 'rejected') {
		noteNoAnswer('Internet Archive');
		return new Map();
	}
	const searchFailed = general.status === 'rejected' || classic.status === 'rejected';
	const seen = new Set<string>();
	const docs: SeriesSearchDoc[] = [];
	for (const result of [general, classic]) {
		if (result.status !== 'fulfilled') continue;
		for (const doc of result.value) {
			if (!doc.identifier || seen.has(doc.identifier)) continue;
			seen.add(doc.identifier);
			docs.push(doc);
		}
	}
	const targetYear = /^\d{4}$/.test(year) ? Number(year) : 0;
	const spoken = inEnglishOr(show.language || 'en');
	const seriesDocs: SeriesSearchDoc[] = [];
	const episodeDocs: SeriesSearchDoc[] = [];
	for (const doc of docs) {
		if (!doc.identifier || !/^[\w.-]{1,120}$/.test(doc.identifier)) continue;
		const docTitle = String(doc.title ?? '');
		if (doc.language?.length && ![doc.language].flat().some((language) => spoken.test(String(language).trim()))) continue;
		const listedYear = Number(String(doc.year ?? '').slice(0, 4));
		if (targetYear && listedYear && Math.abs(listedYear - targetYear) > 3) continue;
		if (isShowUploadTitle(docTitle, names)) {
			if (yearsFit(docTitle, show)) seriesDocs.push(doc);
			continue;
		}
		if (excerpt.test(docTitle) || EPISODE_EXTRA.test(docTitle) || !yearsFit(docTitle, show)) continue;
		if (docEpisodeRest(docTitle, names)) episodeDocs.push(doc);
	}
	const near = (doc: SeriesSearchDoc) => {
		if (!targetYear || !doc.year) return 1;
		const found = Number(String(doc.year).slice(0, 4));
		return found && Math.abs(found - targetYear) <= 3 ? 0 : 2;
	};
	const byOrder = (a: SeriesSearchDoc, b: SeriesSearchDoc) => near(a) - near(b) || Number(b.downloads ?? 0) - Number(a.downloads ?? 0);
	seriesDocs.sort(byOrder);
	episodeDocs.sort(byOrder);
	const asDubbed = (doc: SeriesSearchDoc, episodes: Map<string, ArchiveEpisode[]>): Map<string, ArchiveEpisode[]> => {
		const dub = (show.language || 'en') !== 'en' && /\bdub(?:bed)?\b/i.test(String(doc.title)) && !/\bdual\b/i.test(String(doc.title));
		return dub ? new Map([...episodes].map(([key, files]) => [key, files.map((file) => ({ ...file, audio: 'English' }))])) : episodes;
	};

	// Often one upload a season or the whole show, and often single-episode uploads for older shows.
	// Each is checked on its own; an episode comes from the first upload that has it.
	const episodes = new Map<string, FileOption[]>();
	let metaFailed = false;
	const seriesUploads = await Promise.all(seriesDocs.slice(0, 8).map(async (doc) => {
		const id = doc.identifier!;
		// Fetch metadata once: a slow/failed item is skipped instead of trying it again in the fallbacks.
		const data = await getArchiveMeta(id, Math.min(timeoutMs, 5000));
		if (!data) {
			metaFailed = true;
			return new Map<string, ArchiveEpisode[]>();
		}
		const found = await fetchSeriesEpisodes(
			{ id, title: clean, year: targetYear, found: true, season: seasonOfUploadTitle(String(doc.title ?? '')) },
			Math.min(timeoutMs, 5000),
			undefined,
			show
		).catch(() => new Map<string, ArchiveEpisode[]>());
		let episodes = await ownEpisodes(found, show);
		if (!episodes && found.size === 1) episodes = await episodesFromSingleItem(id, String(doc.title ?? ''), show, names, Math.min(timeoutMs, 5000)).catch(() => new Map<string, ArchiveEpisode[]>());
		if (!episodes?.size) episodes = await titleOnlyItemEpisodes(id, show, names, Math.min(timeoutMs, 5000)).catch(() => new Map<string, ArchiveEpisode[]>());
		if (!episodes?.size) return new Map<string, ArchiveEpisode[]>();
		allowedSeriesIds.add(id);
		return asDubbed(doc, episodes);
	}));
	for (const upload of seriesUploads) for (const [key, files] of upload) if (!episodes.has(key)) episodes.set(key, files);
	// Single-episode uploads fill gaps (or are all there is for shows with no collection): skip them once every
	// regular episode TMDB lists is already covered, and skip a numbered upload whose episode is already here.
	const expected = show.seasons.filter((season) => season.number > 0 && season.count > 0).reduce((n, season) => n + season.count, 0);
	const covered = () => {
		if (!expected) return false;
		let count = 0;
		for (const key of episodes.keys()) {
			if (key.startsWith('0-')) continue;
			const [season, episode] = key.split('-').map(Number);
			if (episode >= 1 && episode <= (show.seasons.find((one) => one.number === season)?.count ?? 0)) count++;
		}
		return count >= expected;
	};
	if (!covered()) {
		const episodeUploads = await Promise.all(episodeDocs.slice(0, 10).map(async (doc) => {
			const docTitle = String(doc.title ?? '');
			const code = parseArchiveEpisode(docTitle, 1, names);
			if (code && code.season > 0 && code.episodes.length && code.episodes.every((episode) => episodes.has(`${code.season}-${episode}`))) return new Map<string, ArchiveEpisode[]>();
			const id = doc.identifier!;
			const data = await getArchiveMeta(id, Math.min(timeoutMs, 5000));
			if (!data) {
				metaFailed = true;
				return new Map<string, ArchiveEpisode[]>();
			}
			const found = await episodesFromSingleItem(id, docTitle, show, names, Math.min(timeoutMs, 5000)).catch(() => new Map<string, ArchiveEpisode[]>());
			if (!found.size) return new Map<string, ArchiveEpisode[]>();
			allowedSeriesIds.add(id);
			return asDubbed(doc, found);
		}));
		for (const upload of episodeUploads) for (const [key, files] of upload) if (!episodes.has(key)) episodes.set(key, files);
	}
	if (!episodes.size && (searchFailed || metaFailed)) {
		// A search or item lookup failed and nothing was found: retry next time rather than keep a miss.
		if (searchFailed) noteNoAnswer('Internet Archive');
		return episodes;
	}
	discoveredSeriesCache.set(cacheKey, { at: Date.now(), episodes }); keepAtMost(discoveredSeriesCache);
	return episodes;
}

/** `title` and `year`: what the show is called and began here, for the collections picked by hand. */
export async function archiveSeriesFiles(show: Show, title: string, year: string, timeoutMs = 8000): Promise<Map<string, FileOption[]>> {
	const first = show.seasons.find((s) => s.number === 1);
	const began = year || (first?.airDate?.slice(0, 4) ?? '');
	const work = matchSeries(title, began);
	try {
		if (work) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const deadline = new Promise<Map<string, FileOption[]>>((resolve) => {
				timer = setTimeout(() => {
					noteNoAnswer('Internet Archive');
					resolve(new Map());
				}, Math.max(1000, timeoutMs));
				timer.unref?.();
			});
			try {
				return await Promise.race([fetchSeriesEpisodes(work, timeoutMs, first?.count, show), deadline]);
			} finally {
				clearTimeout(timer);
			}
		}
		return await discoverSeriesEpisodes(show, title, began, timeoutMs);
	} catch {
		noteNoAnswer('Internet Archive');
		return new Map();
	}
}

export function archiveStream(shareKey: string, file: number): string {
	if (file === fid) {
		const work = byId.get(shareKey);
		return work ? `https://archive.org/download/${encodeURIComponent(work.id)}/${encodePath(work.file)}` : '';
	}
	if (file === epFid && shareKey.startsWith(epPrefix)) {
		const rest = shareKey.slice(epPrefix.length);
		const colon = rest.indexOf(':');
		if (colon <= 0) return '';
		const id = rest.slice(0, colon);
		// Only an upload discovered for a show (or curated) may be streamed, and its path is a
		// list of real file-name segments ("Full match..mp4" is a valid file name, ".." is not).
		if (!allowedSeriesIds.has(id) || !/^[\w.-]{1,120}$/.test(id) || id === '.' || id === '..') return '';
		let filePath = '';
		try {
			filePath = decodeURIComponent(rest.slice(colon + 1));
		} catch {
			return '';
		}
		if (!filePath || filePath.startsWith('/') || filePath.includes('\\') || filePath.includes('\0')) return '';
		const segments = filePath.split('/');
		if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return '';
		return `https://archive.org/download/${encodeURIComponent(id)}/${encodePath(filePath)}`;
	}
	return '';
}
