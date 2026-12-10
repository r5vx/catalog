import { keepAtMost } from '$lib/server/keepAtMost';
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
const NON_EN_TAG = /\b(?:russian|español|espanol|spanish|french|français|german|deutsch|italian|italiano|portuguese|português|arabic|turkish|hindi)\s*(?:dub|sub|subtitulado)?\b/i;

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

type ArchiveMetaFile = { name?: string; source?: string; format?: string; size?: string; height?: string };
type ArchiveMeta = { files?: ArchiveMetaFile[] };

const seriesCache = new Map<string, { at: number; episodes: Map<string, FileOption[]> }>();
const SERIES_TTL = 12 * 60 * 60 * 1000;

function parseEpisodeFile(fileName: string): { season: number; episodes: number[]; part?: string; label: string } | null {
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

	// Pattern 3: "S01E02", "1x02" anywhere in the filename (e.g. "Show.Name.S01E02.Title")
	const anywhereSx = base.match(/\b(?:S|Season\s*)?(\d{1,2})\s*[xXeE]\s*(\d{1,3})(?:-(\d{1,3}))?\b/i);
	if (anywhereSx) {
		let season = Number(anywhereSx[1]);
		const start = Number(anywhereSx[2]);
		const end = anywhereSx[3] ? Number(anywhereSx[3]) : start;
		if (start === 0 && end === 0) return { season: 0, episodes: [1], label: base.trim() };
		const eps: number[] = [];
		for (let n = start; n <= Math.min(end, start + 4); n++) eps.push(n);
		return { season, episodes: eps, label: base.trim() };
	}

	// Pattern 4: "Episode 03 ..." or "Ep 03 ..." or leading "03 - Title" (defaults to Season 1)
	const epOnly = base.match(/^(?:(?:Ep(?:isode)?\.?\s*)|(?:\d{1,2}\s*[-–.]\s*))?(\d{1,3})\s*[-–._ ]+(.*)$/i);
	if (epOnly && /^(?:ep(?:isode)?\.?\s*\d+|\d{1,3}\s*[-–.])/i.test(base)) {
		const ep = Number(epOnly[1]);
		if (ep >= 1 && ep <= 500) return { season: 1, episodes: [ep], label: (epOnly[2] || base).trim() };
	}

	return null;
}

function formatSize(bytesStr?: string): string {
	const bytes = Number(bytesStr);
	if (!Number.isFinite(bytes) || bytes <= 0) return '';
	const mb = bytes / (1024 * 1024);
	return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

async function fetchSeriesEpisodes(work: SeriesWork, timeoutMs: number, season1Count?: number): Promise<Map<string, FileOption[]>> {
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

	const map = new Map<string, FileOption[]>();
	for (const file of chosen) {
		const parsed = parseEpisodeFile(file.name);
		if (!parsed || parsed.season < 0) continue;
		const quality = Number(file.height) >= 700 ? '720p' : 'SD';
		const option: FileOption = {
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

async function discoverSeriesEpisodes(title: string, year: string, timeoutMs: number): Promise<Map<string, FileOption[]>> {
	const clean = title.replace(/["\\!?]+/g, ' ').replace(/\s+/g, ' ').trim();
	if (clean.length < 2) return new Map();
	const cacheKey = `${exact(clean)}|${year}`;
	const hit = discoveredSeriesCache.get(cacheKey);
	if (hit && Date.now() - hit.at < (hit.episodes.size ? DISCOVER_HIT_TTL : DISCOVER_MISS_TTL)) return hit.episodes;

	const url = new URL('https://archive.org/advancedsearch.php');
	url.searchParams.set('q', `mediatype:movies AND NOT collection:movie_trailers AND NOT collection:movie_trailers_unsorted AND title:("${clean}")`);
	url.searchParams.append('fl[]', 'identifier');
	url.searchParams.append('fl[]', 'title');
	url.searchParams.append('fl[]', 'year');
	url.searchParams.set('sort[]', 'downloads desc');
	url.searchParams.set('rows', '6');
	url.searchParams.set('output', 'json');
	const res = await fetch(url, {
		signal: AbortSignal.timeout(Math.min(timeoutMs, 4500)),
		headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' }
	});
	if (!res.ok) return new Map();
	const payload = (await res.json()) as { response?: { docs?: { identifier?: string; title?: string; year?: string | number }[] } };
	const targetName = exact(clean);
	const targetYear = /^\d{4}$/.test(year) ? Number(year) : 0;
	const candidates = (payload.response?.docs ?? []).filter((doc) => {
		if (!doc.identifier || !/^[\w.-]{1,120}$/.test(doc.identifier)) return false;
		const docTitle = doc.title ?? '';
		if (NON_EN_TAG.test(docTitle) || /\b(?:trailer|teaser|promo|review|interview|dvd singles?)\b/i.test(docTitle)) return false;
		const norm = exact(docTitle);
		if (!norm.includes(targetName)) return false;
		if (targetYear && doc.year) {
			const dy = Number(String(doc.year).slice(0, 4));
			if (dy && Math.abs(dy - targetYear) > 3) return false;
		}
		return true;
	}).slice(0, 3);

	for (const doc of candidates) {
		const id = doc.identifier!;
		const episodes = await fetchSeriesEpisodes({ id, title: clean, year: targetYear }, Math.min(timeoutMs, 5000));
		if (episodes.size >= 2) {
			allowedSeriesIds.add(id);
			discoveredSeriesCache.set(cacheKey, { at: Date.now(), episodes }); keepAtMost(discoveredSeriesCache);
			return episodes;
		}
	}
	discoveredSeriesCache.set(cacheKey, { at: Date.now(), episodes: new Map() }); keepAtMost(discoveredSeriesCache);
	return new Map();
}

export async function archiveSeriesFiles(title: string, year: string, timeoutMs = 8000, season1Count?: number): Promise<Map<string, FileOption[]>> {
	const work = matchSeries(title, year);
	try {
		if (work) return await fetchSeriesEpisodes(work, timeoutMs, season1Count);
		return await discoverSeriesEpisodes(title, year, timeoutMs);
	} catch {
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
