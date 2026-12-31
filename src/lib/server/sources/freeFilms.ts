import { tmdbGet } from '../metadata/tmdb';
import { noteNoAnswer } from '../noAnswer';
import { getOrderCache, saveOrderCache } from '../db/queries';
import type { FileOption } from '../showbox';
import { videoListing } from './videoListing';
import {
	archiveImdbMatches,
	archiveSearchTitleMatches,
	excerpt,
	filmDurationMatches,
	looseTitleMatch,
	matchesArchiveTitle,
	titleKey,
	titleMentionsFilm,
	type ArchiveFilm
} from '$lib/archiveMatch';
export { filmDurationMatches };

type Film = ArchiveFilm & {
	id: number;
	alternative_titles?: { titles?: { title?: string; iso_3166_1?: string }[] };
};
type Archive = { id: string; file: string };
type Copy = { archive?: Archive; youtube?: string };
type Binding = Record<string, { value: string } | undefined>;
// v4: titles with their year/cast/edition notes, alternate titles, missing metadata years and .ia.mp4 derivatives.
const key = (id: number) => `verified-free-film-v4|${id}`;
const day = 86400_000;
const archiveFid = -91;
const youtubeFid = -92;
const jobs = new Map<number, Promise<Copy>>();
const name = (value: string) => value.normalize('NFKC').toLowerCase().trim();
const archiveUrl = (work: Archive) => `https://archive.org/download/${encodeURIComponent(work.id)}/${work.file.split('/').map(encodeURIComponent).join('/')}`;

async function json<T>(url: URL | string, signal: AbortSignal): Promise<T> {
	const res = await fetch(url, { signal, headers: { Accept: 'application/json', 'User-Agent': 'Catalog/4 (https://github.com/r5vx/catalog)' } });
	if (!res.ok) {
		const error = new Error(`answered ${res.status}`) as Error & { status?: number };
		error.status = res.status;
		throw error;
	}
	return await res.json() as T;
}

type ArchiveSearchState = { failed: boolean };

type ArchiveMetadata = {
	metadata?: {
		licenseurl?: string;
		rights?: string;
		mediatype?: string;
		title?: string;
		date?: string | string[];
		year?: string | string[] | number;
		description?: string;
		identifier?: string;
		imdb?: string;
		'external-identifier'?: string | string[];
	};
	files?: { name?: string; format?: string; length?: string | number; height?: string | number; source?: string; size?: string | number }[];
};

/** A file's length in seconds: "5752.8", "5752", "1:35:52" or "35:52". */
function lengthSeconds(length: string | number | undefined): number {
	if (typeof length === 'number') return Number.isFinite(length) ? length : 0;
	if (typeof length !== 'string') return 0;
	const text = length.trim();
	if (!text) return 0;
	if (!text.includes(':')) return Number.isFinite(Number(text)) ? Number(text) : 0;
	return text.split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0);
}

const altTitlesOf = (film: Film): string[] => {
	const preferred = new Set(['US', 'GB', 'CA', 'AU']);
	const titles = [...(film.alternative_titles?.titles ?? [])]
		.filter((one) => typeof one?.title === 'string' && one.title.trim())
		.sort((a, b) => Number(preferred.has(b.iso_3166_1 ?? '')) - Number(preferred.has(a.iso_3166_1 ?? '')));
	return [...new Set(titles.map((one) => one.title!.trim()))];
};

/** Search names: the title, original title and a few better-known alternative titles, with and without a leading article. */
function searchNames(film: Film, alternatives: string[]): string[] {
	const names: string[] = [];
	const seen = new Set<string>();
	for (const value of [film.title, film.original_title, ...alternatives]) {
		const clean = (value ?? '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
		if (clean.length < 2) continue;
		const bare = clean.replace(/^(?:the|a|an)\s+/i, '').trim();
		for (const form of [clean, bare]) {
			const folded = form.toLowerCase();
			if (form.length >= 2 && !seen.has(folded) && names.length < 10) {
				seen.add(folded);
				names.push(form);
			}
		}
	}
	return names;
}

async function archiveCopy(
	id: string,
	film: Film,
	publicDomain: boolean,
	signal: AbortSignal,
	fromArchiveSearch = false,
	alternatives: string[] = [],
	state?: ArchiveSearchState,
	stop?: AbortSignal
): Promise<Archive | null> {
	if (!/^[\w.-]{1,120}$/.test(id) || id === '.' || id === '..' || stop?.aborted) return null;
	let item: ArchiveMetadata | null = null;
	try {
		item = await json<ArchiveMetadata>(`https://archive.org/metadata/${id}`, signal);
	} catch (error) {
		if (stop?.aborted) return null;
		const status = (error as { status?: number })?.status;
		if (status !== 404 && status !== 410) {
			if (state) state.failed = true;
			noteNoAnswer('Internet Archive');
		}
		return null;
	}
	if (!item) return null;
	const meta = item.metadata;
	if (meta?.mediatype !== 'movies') return null;
	const license = typeof meta.licenseurl === 'string' ? meta.licenseurl.trim() : meta.licenseurl;
	const rights = typeof meta.rights === 'string' ? meta.rights.trim() : meta.rights;
	const archivePublicDomain =
		(typeof license === 'string' && /^https?:\/\/creativecommons\.org\/(?:publicdomain\/(?:zero|mark)\/|licenses\/publicdomain(?:\/|$))/i.test(license)) ||
		(typeof rights === 'string' && /^public domain\.?$/i.test(rights));
	const filmWithNames: Film = { ...film, alternative_titles: alternatives };
	const files = item?.files ?? [];
	if (fromArchiveSearch) {
		const extra = [id, ...files.map((f) => f.name ?? '')];
		const evidenceMeta = { ...meta, identifier: meta.identifier ?? id };
		const byImdb = archiveImdbMatches(evidenceMeta, film.imdb_id, extra);
		if (!byImdb && !archiveSearchTitleMatches(evidenceMeta, filmWithNames, extra)) return null;
	} else if (!archivePublicDomain && (!publicDomain || license || rights || !matchesArchiveTitle(meta, filmWithNames))) {
		return null;
	}
	const runtime = Number(film.runtime) || 0;
	// Prefer the sharpest browser-playable MP4; Archive's own streaming derivative (.ia.mp4) is used when it is the
	// only copy (an upload whose original is AVI/MKV/MPEG), or when it is sharper than an older derivative.
	const candidates = files
		.filter((f): f is { name: string; format?: string; length?: string | number; height?: string | number; source?: string; size?: string | number } => Boolean(f?.name))
		.filter((f) => /\.mp4$/i.test(f.name))
		.filter((f) => /(?:h\.?264|mpeg-?4|512\s*kb|av1|vp0?9)/i.test(f.format ?? ''))
		.filter((f) => !excerpt.test(titleKey(f.name)))
		.map((f) => ({
			f,
			seconds: lengthSeconds(f.length),
			height: Number(f.height) || 0,
			ia: /\.ia\.mp4$/i.test(f.name),
			mentions: titleMentionsFilm(f.name.replace(/\.mp4$/i, ''), filmWithNames)
		}))
		.filter((entry) => runtime > 0 && filmDurationMatches(runtime, entry.seconds));
	// A collection upload ("Ben Hur (1959" holding dozens of films) can have several files of matching length:
	// take the one whose own name is this film, never the tallest other film in the box.
	const named = candidates.filter((entry) => entry.mentions);
	const usable = named.length ? named : candidates.length === 1 ? candidates : [];
	const chosen = usable.sort(
		(a, b) =>
			Number(b.mentions) - Number(a.mentions) ||
			b.height - a.height ||
			Number(a.ia) - Number(b.ia) ||
			Number(b.f.source === 'original') - Number(a.f.source === 'original')
	);
	for (const entry of chosen.slice(0, 3)) {
		if (stop?.aborted) return null;
		const work = { id, file: entry.f.name };
		try {
			const probe = await fetch(archiveUrl(work), { signal, headers: { Range: 'bytes=0-0' } });
			await probe.body?.cancel().catch(() => {});
			if (probe.status === 206 && /^video\/mp4\b/i.test(probe.headers.get('content-type') ?? '')) return work;
			if (probe.status === 429 || probe.status >= 500) {
				if (state) state.failed = true;
				noteNoAnswer('Internet Archive');
			}
		} catch {
			if (stop?.aborted) return null;
			// A dropped or slow probe for one file can still leave another copy of the film in the same upload,
			// but it isn't a proven miss and must not be cached as one.
			if (state) state.failed = true;
			noteNoAnswer('Internet Archive');
		}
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

type SearchDoc = { identifier?: string; title?: string; year?: string | number; date?: string | number };
type SearchAnswer = { response?: { docs?: SearchDoc[] } };

const SEARCH_SITE = ['mediatype:movies', 'AND', 'NOT', 'collection:movie_trailers', 'AND', 'NOT', 'collection:movie_trailers_unsorted'].join(' ');
/** Search hits that are plainly extras, clips, parts or talk rather than a film (checked before spending metadata calls). */
const EXTRA_DOC = /\b(?:bonus(?: features?)?|special features?|featurettes?|outtakes?|deleted scenes?|bloopers?|gag reel|home movies?|behind the scenes|making of|interviews?|commentary|extraits?|trailers?|teasers?|promos?|previews?|samples?|clips?|excerpts?|inserts?|parts?\s+\d+|reaction video|movie review|film review|explained|breakdown|comparison|music video|soundtrack|ost)\b/i;

async function archiveSearch(query: string, rows: number, signal: AbortSignal, stop?: AbortSignal): Promise<SearchDoc[] | null> {
	const url = new URL('https://archive.org/advancedsearch.php');
	url.searchParams.set('q', query);
	url.searchParams.append('fl[]', 'identifier');
	url.searchParams.append('fl[]', 'title');
	url.searchParams.append('fl[]', 'year');
	url.searchParams.set('sort[]', 'downloads desc');
	url.searchParams.set('rows', String(rows));
	url.searchParams.set('output', 'json');
	try {
		const res = await json<SearchAnswer>(url, signal);
		return res.response?.docs ?? [];
	} catch {
		if (!stop?.aborted) noteNoAnswer('Internet Archive');
		return null;
	}
}

async function searchArchiveMovies(film: Film, alternatives: string[], signal: AbortSignal, state: ArchiveSearchState, stop?: AbortSignal): Promise<Archive | undefined> {
	if (stop?.aborted) return undefined;
	const year = film.release_date?.slice(0, 4) ?? '';
	if (!(film.runtime && film.runtime > 0) || !/^\d{4}$/.test(year)) return undefined;
	const names = searchNames(film, alternatives);
	if (!names.length) return undefined;
	const targetYear = Number(year);
	const titleClause = '(' + names.map((one) => `title:("${one}")`).join(' OR ') + ')';
	// Restrict by year first: without it a short or common title ("M", "The Kid", "Impact", "The Unknown")
	// is buried under thousands of other uploads. The upload's year may be in its metadata, its date,
	// its title or its identifier; a plain archive upload often has only one of those.
	const yearValues = [targetYear - 2, targetYear - 1, targetYear, targetYear + 1, targetYear + 2];
	const yearClause = '(' + [
		...yearValues.flatMap((y) => [`year:${y}`, 'OR', `date:${y}*`, 'OR']),
		`title:${targetYear}`, 'OR', `identifier:${targetYear}`
	].join(' ') + ')';
	const qualified = await archiveSearch([SEARCH_SITE, titleClause, yearClause].join(' AND '), 30, signal, stop);
	if (stop?.aborted) return undefined;
	if (qualified === null) {
		state.failed = true;
		return undefined;
	}
	const filmForTitles: Film = { ...film, alternative_titles: alternatives };
	const tried = new Set<string>();
	const tryDocs = async (docs: SearchDoc[], filterYear: boolean): Promise<Archive | undefined> => {
		if (stop?.aborted) return undefined;
		const usable = docs.filter((doc) => {
			if (stop?.aborted) return false;
			if (!doc.identifier || !/^[\w.-]{1,120}$/.test(doc.identifier)) return false;
			if (tried.has(doc.identifier)) return false;
			if (excerpt.test(doc.title ?? '') || excerpt.test(doc.identifier)) return false;
			if (!looseTitleMatch(doc.title ?? '', filmForTitles) && EXTRA_DOC.test(doc.title ?? '')) return false;
			if (filterYear && doc.year) {
				const found = Number(String(doc.year).slice(0, 4));
				if (found && Math.abs(found - targetYear) > 2) return false;
			}
			return true;
		});
		// Uploads whose own title is the film's name (with year / edition notes) come first; a collection of
		// another film with the same words in its title ("Star Wars Holiday Special") comes after.
		usable.sort((a, b) => Number(looseTitleMatch(b.title ?? '', filmForTitles)) - Number(looseTitleMatch(a.title ?? '', filmForTitles)));
		for (const doc of usable.slice(0, 10)) {
			if (stop?.aborted) return undefined;
			const id = doc.identifier!;
			tried.add(id);
			const per = AbortSignal.timeout(8_000);
			const combined = typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, per]) : signal;
			const hit = await archiveCopy(id, film, false, combined, true, alternatives, state, stop).catch(() => null);
			if (hit) return hit;
		}
		return undefined;
	};
	const found = await tryDocs(qualified, false);
	if (found) return found;
	if (stop?.aborted) return undefined;
	// The upload may predate Archive's year fields or have a wrong one: fall back to the old unfiltered search.
	const broad = await archiveSearch([SEARCH_SITE, titleClause].join(' AND '), 30, signal, stop);
	if (stop?.aborted) return undefined;
	if (broad === null) {
		state.failed = true;
		return undefined;
	}
	if (!broad.length) return undefined;
	return tryDocs(broad, true);
}

async function discover(film: Film): Promise<{ copy: Copy; cache: boolean }> {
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
	const alternatives = altTitlesOf(film);
	// Ask Wikidata and Archive's own search side by side: the SPARQL endpoint is often slow on its first answer
	// while the Archive title search usually answers in a second, and most films have no Wikidata Archive link.
	const wikiState: ArchiveSearchState = { failed: false };
	const wikiJob = (async () => {
		const response = await json<{ results?: { bindings?: Binding[] } }>(wikidata, AbortSignal.timeout(10_000)).catch(() => null);
		const rows = response?.results?.bindings;
		if (!rows) return { asked: false as const, archive: undefined as Archive | undefined, youtube: undefined as string | undefined, failed: true };
		let archive: Archive | undefined;
		let youtube: string | undefined;
		if (new Set(rows.map((row) => row.item?.value)).size === 1) {
			const values = (property: string) => [...new Set(rows.filter((row) => row.property?.value === property).map((row) => row.value?.value ?? ''))].filter(Boolean).slice(0, 8);
			const rights = values('copyright');
			const publicDomain = rights.some((value) => /^https?:\/\/www\.wikidata\.org\/entity\/Q19652$/.test(value));
			const archivePublicDomain = rights.length === 1 && publicDomain &&
				rows.some((row) => row.unqualifiedPublicDomain?.value === rights[0]);
			// Each stage gets its own budget: one slow archive or YouTube answer must not abort the rest.
			[archive, youtube] = await Promise.all([
				Promise.allSettled(values('archive').map((id) => archiveCopy(id, film, archivePublicDomain, AbortSignal.timeout(8_000), false, alternatives, wikiState))).then((matches) => {
					if (matches.some((match) => match.status === 'rejected')) wikiState.failed = true;
					return matches.flatMap((match) => (match.status === 'fulfilled' && match.value ? [match.value] : []))[0];
				}),
				youtubeCopy(values('youtube').filter((id) => /^[\w-]{11}$/.test(id)), film.runtime!, publicDomain, AbortSignal.timeout(8_000)).catch(() => {
					wikiState.failed = true;
					return undefined;
				})
			]);
		}
		return { asked: true as const, archive, youtube, failed: !archive && wikiState.failed };
	})();
	const searchState: ArchiveSearchState = { failed: false };
	const searchStop = new AbortController();
	const searchSignal = typeof AbortSignal.any === 'function'
		? AbortSignal.any([searchStop.signal, AbortSignal.timeout(20_000)])
		: searchStop.signal;
	const searchJob = searchArchiveMovies(film, alternatives, searchSignal, searchState, searchStop.signal)
		.then((archive) => ({ archive, failed: searchState.failed }))
		.catch(() => ({ archive: undefined as Archive | undefined, failed: true }));
	const wiki = await wikiJob;
	if (wiki.archive) {
		// Wikidata already linked a verified Archive copy: don't hold the film page for Archive's title search.
		searchStop.abort();
		return { copy: { archive: wiki.archive, youtube: wiki.youtube }, cache: true };
	}
	const searched = await searchJob;
	const archive = searched.archive;
	if (!wiki.asked && !archive) return { copy: { archive: undefined, youtube: wiki.youtube }, cache: false };
	const failed = Boolean(searchState.failed || searched.failed || (wiki.asked && wiki.failed));
	return { copy: { archive, youtube: wiki.youtube }, cache: Boolean(archive) || !failed };
}

export async function discoveredFilmCopies(id: number, title: string, year: string): Promise<FileOption[]> {
	if (!Number.isSafeInteger(id) || id < 1 || !/^\d{4}$/.test(year)) return [];
	const film = await tmdbGet<Film>(`/movie/${id}`, { append_to_response: 'alternative_titles' });
	if (!film?.runtime || film.id !== id || film.release_date?.slice(0, 4) !== year || !film.title) return [];
	const names = [film.title, film.original_title, ...(film.alternative_titles?.titles ?? []).map((one) => one?.title)];
	if (!names.some((one) => one && (name(one) === name(title) || titleKey(one) === titleKey(title)))) return [];
	const cached = getOrderCache(key(id));
	let copy: Copy;
	if (cached && Date.now() - cached.at < ((cached.value as Copy).archive || (cached.value as Copy).youtube ? day : 3600_000)) {
		copy = cached.value as Copy;
	} else {
		let job = jobs.get(id);
		if (!job) {
			job = discover(film).then((found) => {
				if (found.cache && found.copy) saveOrderCache(key(id), found.copy, Date.now());
				return found.copy ?? {};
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
	const row = getOrderCache(key(id));
	const archive = (row?.value as Copy | undefined)?.archive;
	return archive && row && Date.now() - row.at < day ? archiveUrl(archive) : '';
}
