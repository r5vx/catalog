import { tmdbGet } from '../metadata/tmdb';
import { noteNoAnswer } from '../noAnswer';
import { getOrderCache, saveOrderCache } from '../db/queries';
import type { FileOption } from '../showbox';
import { videoListing } from './videoListing';

type Film = { id: number; title?: string; original_title?: string; release_date?: string; runtime?: number; imdb_id?: string };
type Archive = { id: string; file: string };
type Copy = { archive?: Archive; youtube?: string };
type Binding = Record<string, { value: string } | undefined>;
const key = (id: number) => `verified-free-film-v2|${id}`;
const previousKey = (id: number) => `verified-free-film-v1|${id}`;
const day = 86400_000;
const archiveFid = -91;
const youtubeFid = -92;
const jobs = new Map<number, Promise<Copy>>();
const name = (value: string) => value.normalize('NFKC').toLowerCase().trim();
const archiveUrl = (work: Archive) => `https://archive.org/download/${encodeURIComponent(work.id)}/${work.file.split('/').map(encodeURIComponent).join('/')}`;

export function filmDurationMatches(runtime: number, seconds: number): boolean {
	if (!(runtime > 0) || !Number.isFinite(seconds) || seconds <= 0) return false;
	// TMDB rounds shorts to whole minutes, even when the original is only a few frames long.
	if (runtime <= 1) return seconds < 90;
	return Math.abs(seconds - runtime * 60) <= Math.max(runtime * 6, runtime < 15 ? 30 : 0);
}

async function json<T>(url: URL | string, signal: AbortSignal): Promise<T | null> {
	const res = await fetch(url, { signal, headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' } });
	if (!res.ok) return null;
	return await res.json() as T;
}

type ArchiveMetadata = {
	metadata?: { licenseurl?: string; rights?: string; mediatype?: string; title?: string; date?: string; year?: string };
	files?: { name: string; format?: string; length?: string; height?: string }[];
};
const titleKey = (title: string) => name(title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const excerpt = /\b(?:trailers?|teasers?|clips?|excerpts?|previews?|featurettes?|samples?|reviews?|commentar(?:y|ies)|behind the scenes|making of|interviews?|podcasts?)\b/i;

function matchesArchiveTitle(meta: NonNullable<ArchiveMetadata['metadata']>, film: Film): boolean {
	const year = film.release_date?.slice(0, 4);
	const title = typeof meta.title === 'string' ? titleKey(meta.title) : '';
	if (!year || !title) return false;
	const dates = [meta.year, meta.date].filter(Boolean);
	if (dates.some(date => typeof date !== 'string' || date.match(/^\d{4}/)?.[0] !== year)) return false;
	return [film.title, film.original_title].some(candidate => {
		const key = titleKey(candidate ?? '');
		if (!key) return false;
		if ((title === key && dates.length > 0) || title === `${key} ${year}`) return true;
		const credit = typeof meta.title === 'string' && /^(.*?)\s*\((\d{4})\)\s+(?:starring|directed by)\s+(.+)$/i.exec(meta.title);
		return Boolean(credit && credit[2] === year && titleKey(credit[1]) === key && !excerpt.test(titleKey(credit[3])));
	});
}

function looseTitleMatch(archiveTitle: string, film: Film): boolean {
	if (!archiveTitle || excerpt.test(archiveTitle)) return false;
	const cleanArchive = titleKey(
		archiveTitle
			.replace(/\((?:18|19|20)\d{2}\)/g, ' ')
			.replace(/\[[^\]]*\]/g, ' ')
			.replace(/\b(?:full movie|complete|hd|uhd|4k|1080p|720p|480p|dvd|bluray|blu ray|remastered|restored|colorized|uncut|unrated|raw|ws|widescreen)\b/gi, ' ')
	);
	if (!cleanArchive) return false;
	return [film.title, film.original_title].some((candidate) => {
		const k = titleKey(candidate ?? '');
		return Boolean(k && (cleanArchive === k || cleanArchive.startsWith(`${k} `) && cleanArchive.length <= k.length + 14));
	});
}

async function archiveCopy(id: string, film: Film, publicDomain: boolean, signal: AbortSignal, fromArchiveSearch = false): Promise<Archive | null> {
	if (!/^[\w.-]{1,120}$/.test(id) || id === '.' || id === '..') return null;
	const item = await json<ArchiveMetadata>(`https://archive.org/metadata/${id}`, signal);
	const meta = item?.metadata;
	if (meta?.mediatype !== 'movies') return null;
	const license = typeof meta.licenseurl === 'string' ? meta.licenseurl.trim() : meta.licenseurl;
	const rights = typeof meta.rights === 'string' ? meta.rights.trim() : meta.rights;
	const archivePublicDomain =
		(typeof license === 'string' && /^https?:\/\/creativecommons\.org\/(?:publicdomain\/(?:zero|mark)\/|licenses\/publicdomain(?:\/|$))/i.test(license)) ||
		(typeof rights === 'string' && /^public domain\.?$/i.test(rights));
	if (fromArchiveSearch) {
		const metaTitle = typeof meta.title === 'string' ? meta.title : '';
		if (!matchesArchiveTitle(meta, film) && !looseTitleMatch(metaTitle, film)) return null;
		const filmYear = Number(film.release_date?.slice(0, 4));
		const metaYearStr = [meta.year, meta.date].find((d): d is string => typeof d === 'string' && /^\d{4}/.test(d));
		const metaYear = metaYearStr ? Number(metaYearStr.slice(0, 4)) : 0;
		if (metaYear && filmYear && Math.abs(metaYear - filmYear) > 2) return null;
	} else if (!archivePublicDomain && (!publicDomain || license || rights || !matchesArchiveTitle(meta, film))) {
		return null;
	}
	const files = (item?.files ?? []).filter(f => /^(?:h\.264|mpeg4|512kb mpeg4)/i.test(f.format ?? '') &&
		/\.mp4$/i.test(f.name) && !/\.ia\.mp4$/i.test(f.name) && !excerpt.test(titleKey(f.name)) && filmDurationMatches(film.runtime!, Number(f.length)))
		.sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
	for (const f of files.slice(0, 2)) {
		const work = { id, file: f.name };
		const probe = await fetch(archiveUrl(work), { signal, headers: { Range: 'bytes=0-0' } });
		await probe.body?.cancel().catch(() => {});
		if (probe.status === 206 && /^video\/mp4\b/i.test(probe.headers.get('content-type') ?? '')) return work;
	}
	return null;
}

type Video = { id: string; contentDetails?: { duration?: string }; status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string; license?: string } };
function isoSeconds(value: string): number {
	const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value);
	return match ? Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0) : 0;
}

async function youtubeCopy(ids: string[], runtime: number, publicDomain: boolean, signal: AbortSignal): Promise<string | undefined> {
	const apiKey = process.env.YOUTUBE_API_KEY?.trim();
	if (!ids.length || !apiKey) return;
	const url = new URL('https://www.googleapis.com/youtube/v3/videos');
	url.search = new URLSearchParams({ part: 'contentDetails,status', id: ids.join(','), key: apiKey }).toString();
	const response = await json<{ items?: Video[] }>(url, signal);
	for (const item of response?.items ?? []) {
		const status = item.status;
		if (!ids.includes(item.id) || !status?.embeddable || status.privacyStatus !== 'public' || status.uploadStatus !== 'processed' ||
			(!publicDomain && status.license !== 'creativeCommon') ||
			!filmDurationMatches(runtime, isoSeconds(item.contentDetails?.duration ?? ''))) continue;
		if (await videoListing(item.id) === 'listed') return item.id;
	}
}

async function searchArchiveMovies(film: Film, signal: AbortSignal): Promise<Archive | undefined> {
	const title = (film.title ?? film.original_title ?? '').trim();
	const year = film.release_date?.slice(0, 4) ?? '';
	if (!title || !/^\d{4}$/.test(year) || !(film.runtime && film.runtime > 0)) return undefined;
	const clean = title.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
	if (!clean) return undefined;
	const url = new URL('https://archive.org/advancedsearch.php');
	// Search ALL of Internet Archive's mediatype:movies (17M+ items), excluding trailer collections.
	url.searchParams.set('q', `mediatype:movies AND NOT collection:movie_trailers AND NOT collection:movie_trailers_unsorted AND title:("${clean}")`);
	url.searchParams.append('fl[]', 'identifier');
	url.searchParams.append('fl[]', 'title');
	url.searchParams.append('fl[]', 'year');
	url.searchParams.set('sort[]', 'downloads desc');
	url.searchParams.set('rows', '8');
	url.searchParams.set('output', 'json');
	const res = await json<{ response?: { docs?: { identifier?: string; title?: string; year?: string | number }[] } }>(url, signal).catch(() => null);
	if (!res) noteNoAnswer('Internet Archive');
	const docs = res?.response?.docs ?? [];
	const targetYear = Number(year);
	const candidates = docs
		.filter((d) => {
			if (!d.identifier || excerpt.test(d.title ?? '') || excerpt.test(d.identifier)) return false;
			if (d.year) {
				const dy = Number(String(d.year).slice(0, 4));
				if (dy && Math.abs(dy - targetYear) > 2) return false;
			}
			return true;
		})
		.map((d) => d.identifier!)
		.slice(0, 4);
	for (const id of candidates) {
		const hit = await archiveCopy(id, film, false, signal, true).catch(() => null);
		if (hit) return hit;
	}
	return undefined;
}

async function discover(film: Film): Promise<Copy | null> {
	const imdb = /^tt\d{7,10}$/.test(film.imdb_id ?? '') ? film.imdb_id : '';
	const exactId = imdb ? `?item wdt:P345 "${imdb}".` : `?item wdt:P4947 "${film.id}".`;
	const query = `SELECT DISTINCT ?item ?property ?value ?unqualifiedPublicDomain WHERE {
		${exactId}
		OPTIONAL { VALUES (?predicate ?property) { (wdt:P724 "archive") (wdt:P1651 "youtube") (wdt:P6216 "copyright") } ?item ?predicate ?value. }
		OPTIONAL {
			?item p:P6216 ?statement. ?statement a wikibase:BestRank; ps:P6216 ?unqualifiedPublicDomain.
			FILTER(?unqualifiedPublicDomain = wd:Q19652)
			FILTER NOT EXISTS { ?statement ?qualifier ?modifier. FILTER(STRSTARTS(STR(?qualifier), STR(pq:))) }
		}
	} LIMIT 48`;
	const wikidata = new URL('https://query.wikidata.org/sparql');
	wikidata.search = new URLSearchParams({ query, format: 'json' }).toString();
	const signal = AbortSignal.timeout(7500);
	const response = await json<{ results?: { bindings?: Binding[] } }>(wikidata, signal);
	const rows = response?.results?.bindings;
	let archive: Archive | undefined;
	let youtube: string | undefined;
	if (rows && new Set(rows.map(row => row.item?.value)).size === 1) {
		const values = (property: string) => [...new Set(rows.filter(row => row.property?.value === property).map(row => row.value?.value ?? ''))].filter(Boolean).slice(0, 8);
		const rights = values('copyright');
		const publicDomain = rights.some(value => /^https?:\/\/www\.wikidata\.org\/entity\/Q19652$/.test(value));
		const archivePublicDomain = rights.length === 1 && publicDomain &&
			rows.some(row => row.unqualifiedPublicDomain?.value === rights[0]);
		[archive, youtube] = await Promise.all([
			Promise.allSettled(values('archive').map(id => archiveCopy(id, film, archivePublicDomain, signal))).then(matches =>
				matches.flatMap(match => match.status === 'fulfilled' && match.value ? [match.value] : [])[0]),
			youtubeCopy(values('youtube').filter(id => /^[\w-]{11}$/.test(id)), film.runtime!, publicDomain, signal).catch(() => undefined)
		]);
	}
	// Fallback: search all of Internet Archive's mediatype:movies (excluding trailers) and verify
	// exact/clean title + year, exact TMDB runtime match, and live 206 video/mp4 Range playback.
	if (!archive) {
		archive = await searchArchiveMovies(film, signal).catch(() => undefined);
	}
	if (!rows && !archive) return null;
	return { archive, youtube };
}

export async function discoveredFilmCopies(id: number, title: string, year: string): Promise<FileOption[]> {
	if (!Number.isSafeInteger(id) || id < 1 || !/^\d{4}$/.test(year)) return [];
	const film = await tmdbGet<Film>(`/movie/${id}`);
	if (!film?.runtime || film.id !== id || film.release_date?.slice(0, 4) !== year ||
		![film.title, film.original_title].some(t => t && name(t) === name(title))) return [];
	const cached = getOrderCache(key(id));
	let copy: Copy;
	if (cached && Date.now() - cached.at < ((cached.value as Copy).archive || (cached.value as Copy).youtube ? day : 3600_000)) {
		copy = cached.value as Copy;
	} else {
		let job = jobs.get(id);
		if (!job) {
			job = discover(film).then(found => {
				if (found) saveOrderCache(key(id), found, Date.now());
				return found ?? {};
			}).catch(() => ({})).finally(() => jobs.delete(id));
			jobs.set(id, job);
		}
		copy = await job;
	}
	return [
		...(copy.archive ? [{ fid: archiveFid, name: title, size: '', quality: '', source: 'Internet Archive', shareKey: `archive:tmdb:${id}` }] : []),
		...(copy.youtube ? [{ fid: youtubeFid, name: title, size: '', quality: '', source: 'YouTube (free)', shareKey: `channel:${copy.youtube}` }] : [])
	];
}

export function discoveredArchiveStream(shareKey: string, fid: number): string {
	const match = /^archive:tmdb:(\d+)$/.exec(shareKey);
	if (!match || fid !== archiveFid) return '';
	const id = Number(match[1]);
	const row = getOrderCache(key(id)) ?? getOrderCache(previousKey(id));
	const archive = (row?.value as Copy | undefined)?.archive;
	return archive && row && Date.now() - row.at < day ? archiveUrl(archive) : '';
}
