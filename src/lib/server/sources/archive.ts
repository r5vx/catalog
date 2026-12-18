import { keepAtMost } from '$lib/server/keepAtMost';
import { noteNoAnswer } from '$lib/server/noAnswer';
import { tmdbGet } from '../metadata/tmdb';
import type { FileOption } from '../showbox';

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

type ArchiveMetaFile = { name?: string; source?: string; format?: string; size?: string; height?: string; length?: string };
type ArchiveMeta = { files?: ArchiveMetaFile[] };
/** An episode's copy, and how long its file says it is (seconds, 0 when it doesn't). */
type ArchiveEpisode = FileOption & { seconds: number; bare?: boolean };
/** What's needed of a show to tell its uploads from other shows': TMDB's seasons. */
type Show = { id: number; name: string; original?: string; language?: string; seasons: { number: number; count: number; airDate?: string | null }[] };

const seriesCache = new Map<string, { at: number; episodes: Map<string, ArchiveEpisode[]> }>();
const SERIES_TTL = 12 * 60 * 60 * 1000;

/** `only`: the one season the upload says it is, for files with just an episode number. `bare`: just a number, which may not be an episode's. */
function parseEpisodeFile(fileName: string, only = 1): { season: number; episodes: number[]; part?: string; label: string; bare?: boolean } | null {
	const cleanBase = fileName.replace(/\.ia\.mp4$/i, '').replace(/\.mp4$/i, '');
	const parts = cleanBase.split('/');
	const base = parts[parts.length - 1] ?? cleanBase;
	const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';

	// Pattern 1: "01x02-03 The Deadly Dust" or "01x01 Spider-Man" or "S01E02 ..."
	const sx = base.match(/^(?:S)?(\d{1,2})[xXeE](\d{1,3})(?:-(\d{1,3}))?\s*[-–._ ]*(.*)$/);
	if (sx) {
		const season = Number(sx[1]);
		const start = Number(sx[2]);
		const end = sx[3] ? Number(sx[3]) : start;
		const eps: number[] = [];
		for (let n = start; n <= Math.min(end, start + 4); n++) eps.push(n);
		return { season, episodes: eps, label: (sx[4] || base).trim() };
	}

	// Pattern 2: Folder "Season 1 (1967-1968)/10B - The Sinister Prime Minister"
	const seasonFolder = folder.match(/\bSeason\s*(\d{1,2})\b/i);
	if (seasonFolder) {
		const epMatch = base.match(/^(\d{1,3})([A-Za-z])?\s*[-–._ ]*(.*)$/);
		if (epMatch) {
			const season = Number(seasonFolder[1]);
			const ep = Number(epMatch[1]);
			const part = epMatch[2]?.toUpperCase();
			const rest = (epMatch[3] || base).trim();
			return { season, episodes: [ep], part, label: part ? `Part ${part}: ${rest}` : rest };
		}
	}

	// Pattern 3: "S01E02", "1x02", "S1 Ep2" anywhere in the filename (e.g. "Show.Name.S01E02.Title")
	const anywhereSx = base.match(/\b(?:S|Season\s*)?(\d{1,2})\s*(?:x|ep?)\s*(\d{1,3})(?:-(\d{1,3}))?\b/i);
	if (anywhereSx) {
		let season = Number(anywhereSx[1]);
		const start = Number(anywhereSx[2]);
		const end = anywhereSx[3] ? Number(anywhereSx[3]) : start;
		if (start === 0 && end === 0) return { season: 0, episodes: [1], label: base.trim() };
		const eps: number[] = [];
		for (let n = start; n <= Math.min(end, start + 4); n++) eps.push(n);
		return { season, episodes: eps, label: base.trim() };
	}

	// Pattern 4: "Episode 03 ..." or "Ep 03 ..." or leading "03 - Title", "(3) Title", "03 Title"
	const epOnly = base.match(/^(?:ep(?:isode)?\.?\s*)?\(?(\d{1,3})\)?(?:\s*[-–._ ]+(.*))?$/i);
	if (epOnly) {
		const ep = Number(epOnly[1]);
		if (ep >= 1 && ep <= 500) return { season: only, episodes: [ep], label: (epOnly[2] || base).trim(), bare: !/^ep/i.test(base) };
	}

	return null;
}

function formatSize(bytesStr?: string): string {
	const bytes = Number(bytesStr);
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	const mb = bytes / (1024 * 1024);
	return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** A file's length in seconds: "2640.5", or "44:00". */
const secondsOf = (length?: string) => (length ?? '').split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0);

/** Not the episode itself, though it may carry its number ("S05E07 Extra - Inside Breaking Bad"). */
const EXTRA = /\b(?:extras?|featurettes?|behind the scenes|making of|interviews?|trailers?|teasers?|promos?|previews?|deleted scenes?|bloopers?|gag reel|commentary|samples?|credits?)\b/i;

async function fetchSeriesEpisodes(work: SeriesWork, timeoutMs: number, season1Count?: number): Promise<Map<string, ArchiveEpisode[]>> {
	const shiftS1Pilot = Boolean(work.pilotIsSpecialWhenS1Count && season1Count === work.pilotIsSpecialWhenS1Count);
	const cacheKey = `${work.id}|${shiftS1Pilot ? 's0' : 's1'}`;
	const cached = seriesCache.get(cacheKey);
	if (cached && Date.now() - cached.at < SERIES_TTL) return cached.episodes;

	const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(work.id)}`, {
		signal: AbortSignal.timeout(timeoutMs),
		headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' }
	});
	if (!res.ok) return new Map();
	const data = (await res.json()) as ArchiveMeta;
	const allMp4 = (data.files ?? []).filter((f): f is ArchiveMetaFile & { name: string } => Boolean(f.name && /\.mp4$/i.test(f.name)));
	// Prefer original .mp4 over .ia.mp4 derivative when both exist for the same base name.
	const origNames = new Set(allMp4.filter((f) => f.source === 'original').map((f) => f.name.replace(/\.mp4$/i, '').toLowerCase()));
	const chosen = allMp4.filter((f) => {
		if (/\.ia\.mp4$/i.test(f.name)) {
			const base = f.name.replace(/\.ia\.mp4$/i, '').toLowerCase();
			return !origNames.has(base);
		}
		return true;
	});

	const map = new Map<string, ArchiveEpisode[]>();
	for (const file of chosen) {
		const parsed = parseEpisodeFile(file.name, work.season);
		if (!parsed || parsed.season < 0) continue;
		if (work.found && EXTRA.test(exact(file.name))) continue;
		const quality = Number(file.height) >= 700 ? '720p' : 'SD';
		const option: ArchiveEpisode = {
			seconds: secondsOf(file.length),
			...(parsed.bare ? { bare: true } : {}),
			fid: epFid,
			name: parsed.label,
			size: formatSize(file.size),
			quality,
			source: 'Internet Archive',
			shareKey: `${epPrefix}${work.id}:${encodeURIComponent(file.name)}`
		};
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
	// Keep Part A before Part B inside split episodes.
	for (const list of map.values()) {
		list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
	}
	if (map.size) seriesCache.set(cacheKey, { at: Date.now(), episodes: map }); keepAtMost(seriesCache);
	return map;
}

/* ------------------------------------------------ uploads found by searching */

/** What an upload's title may say besides the show's name, without being another show's. */
const AROUND = new Set(
	`the a an of and to in with only all complete completed completa full entire whole tv television series show shows cartoon cartoons
	anime collection collections box set season seasons episode episodes ep eps e s part parts pt vol volume volumes disc discs disk disks dvd dvds
	dvdrip bluray blu ray bdrip brrip bd web webdl dl webrip rip hdtv hdrip hd fhd uhd sd hq nf amzn dsnp hulu hmax atvp p k fps
	hevc avc av1 x264 x265 h264 h265 h 10bit 8bit bit aac ac3 dts ddp dd opus mp4 mkv remaster remastered restored
	uncut uncensored unedited english eng en dub dubbed sub subs subbed subtitle subtitles subtitled dual audio original
	run upscale upscaled ai high quality version widescreen fullscreen first second third fourth fifth final pilot`.split(/\s+/)
);
const numbered = /^(?:\d+|\d+p|\d+k|\d+fps|s\d{1,2}|e\d{1,3}|ep\d{1,3}|s\d{1,2}e\d{1,3}|\d{1,2}x\d{1,3})$/;

/**
 * Whether an upload's title is the show's name with nothing more than the season, quality and so on around
 * it. Having the name in it somewhere isn't enough: Friends took "Thomas & Friends", and NCIS an upload of
 * The Invisible Man (2026-12-13).
 */
export function titleIsTheShow(upload: string, names: string[]): boolean {
	const said = ` ${exact(upload)} `;
	return names.some((name) => {
		const key = ` ${exact(name)} `;
		if (key.trim().length < 2 || !said.includes(key)) return false;
		return said.replace(key, ' ').trim().split(' ').every((word) => !word || AROUND.has(word) || numbered.test(word));
	});
}

/** The years a title gives ("(1965-1966)"), all within the show's own, give or take one. */
function yearsFit(upload: string, show: Show): boolean {
	const own = show.seasons.map((s) => Number(s.airDate?.slice(0, 4)) || 0).filter(Boolean);
	if (!own.length) return true;
	const named = exact(show.name).split(' ');
	const said = (exact(upload).match(/\b(?:19|20)\d\d\b/g) ?? []).filter((year) => !named.includes(year)).map(Number);
	return said.every((year) => year >= Math.min(...own) - 1 && year <= Math.max(...own) + 1);
}

/** The Archive writes languages as it likes: "eng", "English", "Japanese", "jpn". */
function inEnglishOr(code: string): RegExp {
	const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
	const own = { ja: 'jpn', zh: 'zho', de: 'deu', nl: 'nld', cs: 'ces', el: 'ell' }[code];
	return new RegExp(`^(?:en|${[code, name.slice(0, 3), ...(own ? [own] : [])].join('|')})`, 'i');
}

/** The season an upload's title names, when it's just one: "Season 2", "S02", "Season 3 (1080p)". */
function oneSeason(title: string): number | undefined {
	const said = new Set([...title.matchAll(/\b(?:season|series|s)\.?\s*0?(\d{1,2})\b(?!\s*(?:-|–|to|and|&)\s*\d)/gi)].map((m) => Number(m[1])));
	return said.size === 1 ? [...said][0] : undefined;
}

type TmdbSeasonEpisodes = { episodes?: { episode_number: number; name?: string; runtime?: number | null }[] };
const words = (name: string) => exact(name).split(' ').filter((w) => w.length > 2 && !AROUND.has(w) && !numbered.test(w));

/**
 * The episodes of an upload that are the show's, or null when it's another show or numbered another way.
 * Every one has to be an episode TMDB lists (Doctor Who of 2005 took all 691 of the first one's), with no
 * more than a couple of files each (a Hungarian upload of The Expanse had whole seasons on one episode),
 * and as far as the files say, the same names and length as TMDB's.
 */
async function ownEpisodes(found: Map<string, ArchiveEpisode[]>, show: Show): Promise<Map<string, ArchiveEpisode[]> | null> {
	const count = new Map(show.seasons.map((s) => [s.number, s.count]));
	// (Uploads number their specials after other lists than TMDB's.)
	const regular = [...found].filter(([key]) => !key.startsWith('0-'));
	const known = regular.filter(([key]) => {
		const [season, episode] = key.split('-').map(Number);
		return episode >= 1 && episode <= (count.get(season) ?? 0);
	});
	if (known.length < 2 || known.length < regular.length * 0.9) return null;
	if (known.reduce((n, [, files]) => n + files.length, 0) > known.length * 2.5) return null;

	// The episode's own words in a file's name: not the ones in most of them (the show's name, who made the copy).
	const said = new Map<string, number>();
	for (const [, [file]] of known) for (const w of new Set(words(file.name))) said.set(w, (said.get(w) ?? 0) + 1);
	const ownWords = (file: ArchiveEpisode) => new Set(words(file.name).filter((w) => said.get(w)! <= Math.max(1, known.length / 3)));

	let named = 0;
	let right = 0;
	const lengths: number[] = [];
	for (const season of [...new Set(known.map(([key]) => Number(key.split('-')[0])))].slice(0, 2)) {
		const listed = await tmdbGet<TmdbSeasonEpisodes>(`/tv/${show.id}/season/${season}`);
		for (const episode of listed?.episodes ?? []) {
			const [file] = found.get(`${season}-${episode.episode_number}`) ?? [];
			if (!file) continue;
			if (file.seconds && episode.runtime) lengths.push(file.seconds / (episode.runtime * 60));
			const theirs = words(episode.name ?? '').filter((w) => w !== 'episode');
			const ours = ownWords(file);
			if (!theirs.length || !ours.size) continue;
			named++;
			if (theirs.filter((w) => ours.has(w)).length > theirs.length / 2) right++;
		}
	}
	if (named && right <= named / 2) return null;
	// (Files with just a number on them may be tapes, "1 TV_VHS_RIP": only the names can say they're episodes.)
	if (!named && known.some(([, files]) => files.some((file) => file.bare))) return null;
	// (Clips, not episodes. TMDB's lengths are rounded, with the adverts for some.)
	const middle = lengths.sort((a, b) => a - b)[Math.floor(lengths.length / 2)];
	if (middle !== undefined && middle < 0.5) return null;
	return new Map(known);
}

async function discoverSeriesEpisodes(show: Show, title: string, year: string, timeoutMs: number): Promise<Map<string, FileOption[]>> {
	const clean = title.replace(/["\\!?]+/g, ' ').replace(/\s+/g, ' ').trim();
	if (clean.length < 2) return new Map();
	const cacheKey = `${show.id}|${exact(clean)}`;
	const hit = discoveredSeriesCache.get(cacheKey);
	if (hit && Date.now() - hit.at < (hit.episodes.size ? DISCOVER_HIT_TTL : DISCOVER_MISS_TTL)) return hit.episodes;

	const url = new URL('https://archive.org/advancedsearch.php');
	url.searchParams.set('q', `mediatype:movies AND NOT collection:movie_trailers AND NOT collection:movie_trailers_unsorted AND title:("${clean}")`);
	url.searchParams.append('fl[]', 'identifier');
	url.searchParams.append('fl[]', 'title');
	url.searchParams.append('fl[]', 'year');
	url.searchParams.append('fl[]', 'language');
	url.searchParams.set('sort[]', 'downloads desc');
	url.searchParams.set('rows', '25');
	url.searchParams.set('output', 'json');
	const res = await fetch(url, {
		// Its search API is regularly slow (5-10 s). A 4.5 s cap called that "no answer" while
		// the same search succeeded a minute later.
		signal: AbortSignal.timeout(Math.min(timeoutMs, 12000)),
		headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' }
	});
	if (!res.ok) {
		noteNoAnswer('Internet Archive');
		return new Map();
	}
	type Doc = { identifier?: string; title?: string; year?: string | number; language?: string | string[] };
	const payload = (await res.json()) as { response?: { docs?: Doc[] } };
	const names = [clean, show.name, show.original ?? ''].filter(Boolean);
	const targetYear = /^\d{4}$/.test(year) ? Number(year) : 0;
	const spoken = inEnglishOr(show.language || 'en');
	const candidates = (payload.response?.docs ?? []).filter((doc) => {
		if (!doc.identifier || !/^[\w.-]{1,120}$/.test(doc.identifier)) return false;
		const docTitle = String(doc.title ?? '');
		if (!titleIsTheShow(docTitle, names) || !yearsFit(docTitle, show)) return false;
		if (doc.language?.length && ![doc.language].flat().some((language) => spoken.test(language.trim()))) return false;
		if (targetYear && doc.year) {
			const dy = Number(String(doc.year).slice(0, 4));
			if (dy && Math.abs(dy - targetYear) > 3) return false;
		}
		return true;
	}).slice(0, 5);

	// Often one upload a season: each is checked on its own, and an episode comes from the first that has it.
	const uploads = await Promise.all(candidates.map(async (doc) => {
		const id = doc.identifier!;
		const found = await fetchSeriesEpisodes({ id, title: clean, year: targetYear, found: true, season: oneSeason(String(doc.title ?? '')) }, Math.min(timeoutMs, 8000));
		const episodes = await ownEpisodes(found, show);
		if (!episodes) return new Map<string, ArchiveEpisode[]>();
		allowedSeriesIds.add(id);
		// A dub says so, so it's never what an anime starts on by itself ("1080p ENGLISH DUB"; not "Dual Audio").
		const dub = (show.language || 'en') !== 'en' && /\bdub(?:bed)?\b/i.test(String(doc.title)) && !/\bdual\b/i.test(String(doc.title));
		return dub ? new Map([...episodes].map(([key, files]) => [key, files.map((file) => ({ ...file, audio: 'English' }))])) : episodes;
	}));
	const episodes = new Map<string, FileOption[]>();
	for (const upload of uploads) for (const [key, files] of upload) if (!episodes.has(key)) episodes.set(key, files);
	discoveredSeriesCache.set(cacheKey, { at: Date.now(), episodes }); keepAtMost(discoveredSeriesCache);
	return episodes;
}

/** `title` and `year`: what the show is called and began here, for the collections picked by hand. */
export async function archiveSeriesFiles(show: Show, title: string, year: string, timeoutMs = 8000): Promise<Map<string, FileOption[]>> {
	const first = show.seasons.find((s) => s.number === 1);
	const began = year || (first?.airDate?.slice(0, 4) ?? '');
	const work = matchSeries(title, began);
	try {
		if (work) return await fetchSeriesEpisodes(work, timeoutMs, first?.count);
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
		if (!allowedSeriesIds.has(id) && !/^[\w.-]{1,120}$/.test(id)) return '';
		let filePath = '';
		try {
			filePath = decodeURIComponent(rest.slice(colon + 1));
		} catch {
			return '';
		}
		if (!filePath || filePath.includes('..') || filePath.startsWith('/')) return '';
		return `https://archive.org/download/${encodeURIComponent(id)}/${encodePath(filePath)}`;
	}
	return '';
}
