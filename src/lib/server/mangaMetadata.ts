import { mangaKinds, mangaStatuses, mangaTitleKey, type MangaExternalLink, type MangaMetadata, type MangaRelatedCard } from '../manga';
import { anilistResting, anilistSaidWait } from './metadata/anilistNodes';
import { plainText } from './metadata/types';
import { pickHomeBackdrop, type TmdbBackdrop, type TmdbLogo } from '../homeBackdrop';
import { hasTmdbKey, tmdbGet } from './metadata/tmdb';
import { baseAdaptationLogo, baseMangaAdaptation, catalogMangaCover, localizedManga, mangaDexCover } from './mangaIdentity';
import { getOrderCache, saveOrderCache } from './db/queries';

const fields = `
	id title { english romaji native } synonyms
	startDate { year } coverImage { large extraLarge } bannerImage
	description(asHtml: false) genres status countryOfOrigin averageScore chapters isAdult
`;
const details = `
	idMal siteUrl source volumes
	startDate { year month day } endDate { year month day }
	tags { name rank isMediaSpoiler isGeneralSpoiler }
	externalLinks { site url type }
	staff(perPage: 10) { edges { role node { name { full } } } }
	relations {
		edges {
			relationType
			node {
				id type format
				title { english romaji }
				startDate { year }
				coverImage { large extraLarge }
				countryOfOrigin averageScore isAdult
			}
		}
	}
	recommendations(perPage: 14, sort: RATING_DESC) {
		nodes {
			mediaRecommendation {
				id type format
				title { english romaji }
				startDate { year }
				coverImage { large extraLarge }
				countryOfOrigin averageScore chapters isAdult
			}
		}
	}
`;

const countryNames: Record<string, string> = { JP: 'Japan', KR: 'South Korea', CN: 'China', TW: 'Taiwan' };
const sourceNames: Record<string, string> = {
	ORIGINAL: 'Original', MANGA: 'Manga', LIGHT_NOVEL: 'Light Novel', WEB_NOVEL: 'Web Novel',
	NOVEL: 'Novel', VISUAL_NOVEL: 'Visual Novel', VIDEO_GAME: 'Video Game', ANIME: 'Anime',
	DOUJINSHI: 'Doujinshi', COMIC: 'Comic', LIVE_ACTION: 'Live Action', MULTIMEDIA_PROJECT: 'Multimedia', OTHER: 'Other'
};
const relationNames: Record<string, string> = {
	SEQUEL: 'Sequel', PREQUEL: 'Prequel', SIDE_STORY: 'Side story', SPIN_OFF: 'Spin-off',
	ALTERNATIVE: 'Alternative', PARENT: 'Parent story', SUMMARY: 'Summary', CHARACTER: 'Shared characters', OTHER: 'Related'
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatDate(d?: { year?: number | null; month?: number | null; day?: number | null }) {
	if (!d?.year) return undefined;
	if (!d.month) return String(d.year);
	const m = MONTHS[d.month - 1];
	return d.day ? `${m} ${d.day}, ${d.year}` : `${m} ${d.year}`;
}

async function metadata(row: Record<string, any>, fast = false): Promise<MangaMetadata> {
	const baseNames = [row.title.english, row.title.romaji, row.title.native].filter(Boolean) as string[];
	const originalNames = [...new Set<string>([...baseNames, ...(row.synonyms ?? [])].filter(Boolean))];
	const anime = baseMangaAdaptation(baseNames, row.relations?.edges
		.filter((edge: any) => edge.relationType === 'ADAPTATION' && edge.node.type === 'ANIME').map((edge: any) => edge.node) ?? []);
	const localized = row.title.native && ['KR', 'CN', 'TW'].includes(row.countryOfOrigin)
		? fast ? (readyLocales.get(row.id) ?? keptLocale(row.id)) : await mangaDexLocale(row.id, row.title.native) : null;
	const cover = fast
		? (row.coverImage.large ?? row.coverImage.extraLarge ?? undefined)
		: (row.coverImage.extraLarge ?? row.coverImage.large ?? undefined);

	const staffEdges: any[] = row.staff?.edges ?? [];
	const authors = [...new Set<string>(staffEdges.filter(edge => /story|author|original creator/i.test(edge.role))
		.map(edge => edge.node.name.full))];
	const artists = [...new Set<string>(staffEdges.filter(edge => /\bart\b|illustrat/i.test(edge.role))
		.map(edge => edge.node.name.full))];

	const tags: string[] | undefined = row.tags
		? [...new Set<string>(row.tags
			.filter((t: any) => !t.isMediaSpoiler && !t.isGeneralSpoiler && (t.rank ?? 0) >= 20)
			.sort((a: any, b: any) => (b.rank ?? 0) - (a.rank ?? 0))
			.slice(0, 50)
			.map((t: any) => t.name))]
		: undefined;

	const links: MangaExternalLink[] = [];
	const seenSites = new Set<string>();
	const addLink = (site: string, url?: string | null) => {
		if (!url || !/^https?:\/\//i.test(url)) return;
		const key = site.toLowerCase();
		if (seenSites.has(key)) return;
		seenSites.add(key);
		links.push({ site, url });
	};
	if (row.siteUrl) addLink('AniList', row.siteUrl);
	if (row.idMal) addLink('MyAnimeList', `https://myanimelist.net/manga/${row.idMal}`);
	for (const ext of row.externalLinks ?? []) {
		if (ext?.site && ext?.url) addLink(ext.site, ext.url);
	}

	const related: MangaRelatedCard[] = [];
	const seenRelated = new Set<number>([row.id]);
	for (const edge of row.relations?.edges ?? []) {
		const n = edge?.node;
		if (!n || n.type !== 'MANGA' || n.format === 'NOVEL' || n.isAdult || seenRelated.has(n.id)) continue;
		const t = n.title?.english || n.title?.romaji;
		if (!t) continue;
		seenRelated.add(n.id);
		related.push({
			id: n.id,
			title: t,
			year: n.startDate?.year ?? undefined,
			cover: n.coverImage?.extraLarge ?? n.coverImage?.large ?? undefined,
			kind: mangaKinds[n.countryOfOrigin as keyof typeof mangaKinds],
			relation: relationNames[edge.relationType as string] ?? undefined,
			score: n.averageScore ?? undefined
		});
	}

	const recommendations: MangaRelatedCard[] = [];
	const seenRec = new Set<number>([row.id]);
	for (const node of row.recommendations?.nodes ?? []) {
		const n = node?.mediaRecommendation;
		if (!n || n.type !== 'MANGA' || n.format === 'NOVEL' || n.isAdult || seenRec.has(n.id)) continue;
		const t = n.title?.english || n.title?.romaji;
		if (!t) continue;
		seenRec.add(n.id);
		recommendations.push({
			id: n.id,
			title: t,
			year: n.startDate?.year ?? undefined,
			cover: n.coverImage?.extraLarge ?? n.coverImage?.large ?? undefined,
			kind: mangaKinds[n.countryOfOrigin as keyof typeof mangaKinds],
			score: n.averageScore ?? undefined,
			chapters: n.chapters ?? undefined
		});
	}

	return {
		id: row.id, title: row.title.english || localized?.title || row.title.romaji,
		names: localized?.title ? [...new Set([...originalNames, localized.title])] : originalNames,
		nativeTitle: row.title.native ?? undefined,
		year: row.startDate?.year ?? undefined,
		endYear: row.endDate?.year ?? undefined,
		startDate: formatDate(row.startDate),
		endDate: formatDate(row.endDate),
		cover: catalogMangaCover(localized?.cover ?? cover), fallbackCover: localized?.cover ? cover : undefined,
		banner: row.bannerImage ?? undefined, description: plainText(row.description) ?? undefined,
		genres: row.genres ?? [],
		tags: tags?.length ? tags : undefined,
		status: mangaStatuses[row.status as keyof typeof mangaStatuses],
		kind: mangaKinds[row.countryOfOrigin as keyof typeof mangaKinds],
		country: countryNames[row.countryOfOrigin as string],
		sourceMaterial: sourceNames[row.source as string],
		score: row.averageScore ?? undefined,
		chapters: row.chapters ?? undefined,
		volumes: row.volumes ?? undefined,
		authors,
		artists: artists.length ? artists : undefined,
		links: links.length ? links : undefined,
		related: related.length ? related : undefined,
		recommendations: recommendations.length ? recommendations : undefined,
		anime: anime ? { id: anime.id, title: [anime.title?.english, anime.title?.romaji].find(name =>
			name && baseNames.some(alias => mangaTitleKey(name) === mangaTitleKey(alias)))!, year: anime.startDate?.year } : undefined
	};
}

const localizedCache = new Map<number, { until: number; job: ReturnType<typeof fetchMangaDexLocale> }>();
const readyLocales = new Map<number, NonNullable<Awaited<ReturnType<typeof fetchMangaDexLocale>>>>();
let nextLocaleRequest = 0;
let localeRestUntil = 0;
function localeSlot() {
	const now = Date.now();
	const start = Math.max(now, nextLocaleRequest);
	if (localeRestUntil > now || start - now > 1500) return null;
	nextLocaleRequest = start + 250;
	return start - now;
}

/**
 * MangaDex's English name and cover for a series, from last time: kept a month (three days when it
 * had none), so Home's manga row is there at once after a restart. It used to wait about 3 seconds
 * on these, the first few times it was opened (2026-12-12). undefined: not asked yet, or too long ago.
 */
type Locale = NonNullable<ReturnType<typeof localizedManga>>;
const localeKey = (id: number) => `manga-locale-v1|${id}`;
function keptLocale(id: number): Locale | null | undefined {
	const saved = getOrderCache(localeKey(id));
	if (!saved || Date.now() - saved.at > (saved.value ? 30 : 3) * 24 * 60 * 60_000) return undefined;
	return saved.value as Locale | null;
}

function mangaDexLocale(id: number, native: string) {
	const now = Date.now();
	const cached = localizedCache.get(id);
	if (cached && cached.until > now) return cached.job;
	const kept = keptLocale(id);
	if (kept !== undefined) return Promise.resolve(kept);
	const delay = localeSlot();
	if (delay === null) return Promise.resolve(null);
	const job = fetchMangaDexLocale(id, native, delay).then(locale => {
		if (locale) {
			if (readyLocales.size >= 400) readyLocales.delete(readyLocales.keys().next().value!);
			readyLocales.set(id, locale);
		}
		return locale;
	});
	if (localizedCache.size >= 400) localizedCache.delete(localizedCache.keys().next().value!);
	localizedCache.set(id, { until: now + 30 * 60_000, job });
	return job;
}

async function fetchMangaDexLocale(id: number, native: string, delay: number) {
	if (delay) await new Promise(resolve => setTimeout(resolve, delay));
	if (Date.now() < localeRestUntil) { localizedCache.delete(id); return null; }
	try {
		const params = new URLSearchParams({ title: native, limit: '5', 'includes[]': 'cover_art' });
		const item = localizedManga(id, await mangaDexRows('manga', params));
		const coverDelay = item && !item.cover ? localeSlot() : null;
		// (Not kept when its cover couldn't be asked for just now.)
		let complete = !item || Boolean(item.cover);
		if (item && coverDelay !== null) {
			if (coverDelay) await new Promise(resolve => setTimeout(resolve, coverDelay));
			const covers = await mangaDexRows('cover', new URLSearchParams({
				'manga[]': item.id, 'locales[]': 'en', 'order[volume]': 'asc', limit: '5'
			})).then((rows) => { complete = true; return rows; }).catch(() => []);
			const cover = covers.find((row: { attributes: { locale?: string; volume?: string; fileName?: string } }) =>
				row.attributes.locale === 'en' && (!row.attributes.volume || row.attributes.volume === '1'))?.attributes.fileName;
			if (cover) item.cover = mangaDexCover(item.id, cover, '512');
		}
		if (complete) saveOrderCache(localeKey(id), item, Date.now());
		return item;
	} catch {
		localizedCache.delete(id);
		return null;
	}
}

async function mangaDexRows(path: 'manga' | 'cover', params: URLSearchParams) {
	if (Date.now() < localeRestUntil) throw Error('MangaDex unavailable');
	const response = await fetch(`https://api.mangadex.org/${path}?` + params, { signal: AbortSignal.timeout(1500) });
	if (response.status === 429) localeRestUntil = Date.now() + 60_000;
	if (!response.ok) throw Error('MangaDex unavailable');
	return (await response.json()).data;
}

const cache = new Map<string, { until: number; job: Promise<any> }>();
/**
 * `patient`: when AniList says too many were asked, waits as long as it wants and asks once more.
 * Never for a search: every letter typed is one, so they use up AniList's 30 a minute by
 * themselves, and Browse then waited up to 4.5 s for its films too (4.15.0 to 2026-12-13).
 */
function query<T>(body: string, variables: Record<string, unknown> = {}, patient = true): Promise<T | null> {
	const key = JSON.stringify([body, variables]);
	const hit = cache.get(key);
	if (hit && hit.until > Date.now()) return hit.job;
	const runOnce = async (attempt: number): Promise<T | null> => {
		if (anilistResting()) return null;
		const response = await fetch('https://graphql.anilist.co', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ query: body, variables }),
			signal: AbortSignal.timeout(6000)
		});
		if (response.status === 429) {
			if (patient && attempt === 0) {
				const retrySec = Number(response.headers.get('retry-after')) || 2;
				await new Promise((r) => setTimeout(r, Math.min(4500, Math.max(1500, retrySec * 1000))));
				return runOnce(1);
			}
			anilistSaidWait(response);
			throw Error('AniList HTTP 429');
		}
		if (!response.ok) throw Error(`AniList HTTP ${response.status}`);
		const { data } = await response.json();
		if (!data) throw Error('AniList results unavailable');
		return data as T;
	};
	const job = runOnce(0).catch(() => {
		cache.delete(key);
		return null;
	});
	if (cache.size >= 160) cache.delete(cache.keys().next().value!);
	cache.set(key, { until: Date.now() + 30 * 60_000, job });
	return job;
}

const rows = (page?: { media: Record<string, any>[] }) => {
	const entries = page?.media.filter(row => !row.isAdult) ?? [];
	const jobs = new Map(entries.slice().sort((a, b) => Number(!!a.title.english) - Number(!!b.title.english))
		.map(row => [row.id, metadata(row)]));
	return Promise.all(entries.map(row => jobs.get(row.id)!));
};
/** Metadata cached before MangaDex blocked hotlinks may still carry a direct MangaDex cover. */
const withCatalogCovers = (item: MangaMetadata): MangaMetadata =>
	item.cover || item.fallbackCover
		? { ...item, cover: catalogMangaCover(item.cover) ?? item.cover, fallbackCover: catalogMangaCover(item.fallbackCover) }
		: item;
const pageFields = `pageInfo { hasNextPage } media(type: MANGA, isAdult: false`;
type MediaPage = { media: Record<string, any>[]; pageInfo: { hasNextPage: boolean } };

const featuredKey = 'manga-featured-v1';
let refreshingFeatured: Promise<MangaMetadata[]> | undefined;

/**
 * Home's manga row: what's read most right now, of what at least 10,000 people have on their AniList
 * (a brand-new one with 1,700 readers stood between One Piece and Omniscient Reader).
 *
 * The last one shows at once and is looked up again behind it when it's half an
 * hour old, as Browse's first page is: after every start Home waited for AniList, then MangaDex,
 * then the covers, one after another (0.7 s, or 2.2 s on the first start of a day).
 */
export function featuredManga(): Promise<MangaMetadata[]> {
	const saved = getOrderCache(featuredKey);
	const kept = saved?.value as MangaMetadata[] | undefined;
	if (!saved || Date.now() - saved.at >= 30 * 60_000) {
		refreshingFeatured ??= fetchFeatured()
			.then((items) => {
				if (items.length) saveOrderCache(featuredKey, items, Date.now());
				return items;
			})
			.catch(() => [])
			.finally(() => { refreshingFeatured = undefined; });
	}
	return kept?.length ? Promise.resolve(kept.map(withCatalogCovers)) : refreshingFeatured!;
}

async function fetchFeatured(): Promise<MangaMetadata[]> {
	const result = await query<{ trending: MediaPage }>(`{
		trending: Page(perPage: 24) { ${pageFields}, popularity_greater: 10000, sort: TRENDING_DESC) { ${fields}
			relations { edges { relationType node { id type title { english romaji } startDate { year } } } }
		} }
	}`);
	return rows(result?.trending);
}

const order: Record<string, string> = { popular: 'POPULARITY_DESC', trending: 'TRENDING_DESC', latest: 'START_DATE_DESC', newest: 'START_DATE_DESC', oldest: 'START_DATE', title: 'TITLE_ENGLISH', rating: 'SCORE_DESC' };
type MangaFilterPage = { results: MangaMetadata[]; next: boolean };
type MangaFilters = {
	query: string; genre: string; genres?: string[]; excludeGenres?: string[];
	tags?: string[]; excludeTags?: string[];
	kind: string; status: string; yearFrom: number; yearTo: number; sort: string; page: number; adult?: boolean;
};
const defaultBrowseKey = 'manga-browse-trending-v1';
let refreshingDefault: Promise<MangaFilterPage | null> | undefined;

export function filteredManga(filters: MangaFilters): Promise<MangaFilterPage | null> {
	const { query, genre, genres, excludeGenres, tags, excludeTags, kind, status, yearFrom, yearTo, sort, page, adult } = filters;
	const hasExtra = Boolean(genres?.length || excludeGenres?.length || tags?.length || excludeTags?.length);
	if (page !== 1 || query || genre || hasExtra || kind || status || yearFrom || yearTo || adult || (sort && sort !== 'trending')) return fetchMangaPage(filters);
	const saved = getOrderCache(defaultBrowseKey);
	const cached = saved?.value as MangaFilterPage | undefined;
	if (!saved || Date.now() - saved.at >= 30 * 60_000) {
		refreshingDefault ??= fetchMangaPage(filters).then(result => {
			if (result?.results.length) saveOrderCache(defaultBrowseKey, result, Date.now());
			return result;
		}).finally(() => { refreshingDefault = undefined; });
	}
	return cached ? Promise.resolve({ ...cached, results: cached.results.map(withCatalogCovers) }) : refreshingDefault!;
}

async function fetchMangaPage(filters: MangaFilters): Promise<MangaFilterPage | null> {
	const { query: search, genre, genres, excludeGenres, tags, excludeTags, kind, status, yearFrom, yearTo, sort, page, adult } = filters;
	const adultClause = adult ? '' : ', isAdult: false';
	const genreIn = [...new Set([...(genre ? [genre] : []), ...(genres ?? [])])];
	const genreNotIn = [...new Set([...(excludeGenres ?? []), ...(!adult ? ['Hentai', 'Ecchi'] : [])])];
	const tagIn = [...new Set([...(kind === 'webtoon' ? ['Long Strip'] : []), ...(tags ?? [])])];
	const tagNotIn = [...new Set([...(excludeTags ?? []), ...(!adult ? ['Erotica'] : [])])];
	const isTrendingFilter = !search && (!sort || sort === 'trending') && !yearFrom && !yearTo && (tagIn.length > 0 || genreIn.length > 0);
	const after = yearFrom
		? yearFrom * 10000
		: isTrendingFilter
			? (new Date().getFullYear() - 5) * 10000
			: sort === 'latest'
				? 18000000
				: undefined;
	const before = yearTo
		? (yearTo + 1) * 10000
		: sort === 'latest' && status !== 'NOT_YET_RELEASED'
			? Number(new Date(Date.now() + 86400_000).toISOString().slice(0, 10).replaceAll('-', ''))
			: undefined;
	const minTagRank = tagIn.length ? ', minimumTagRank: 70' : '';
	const sortList = search
		? (sort && order[sort] ? [order[sort]] : ['POPULARITY_DESC'])
		: (!sort || sort === 'trending')
			? ['TRENDING_DESC', 'POPULARITY_DESC']
			: [order[sort] ?? 'TRENDING_DESC'];
	const mdBoostJob = (search && page === 1 && (!sort || sort === 'trending') && !genreIn.length && !tagIn.length)
		? fetch(`https://api.mangadex.org/manga?title=${encodeURIComponent(search)}&limit=10&order[followedCount]=desc&contentRating[]=safe&contentRating[]=suggestive`, {
				headers: { 'user-agent': 'Catalog/1.0' },
				signal: AbortSignal.timeout(3500)
			})
			.then(r => (r.ok ? r.json() : null))
			.then((j: { data?: { attributes?: { links?: { al?: string } } }[] } | null) =>
				(j?.data ?? []).map(m => Number(m?.attributes?.links?.al)).filter(id => Number.isInteger(id) && id > 0)
			)
			.catch(() => [] as number[])
		: Promise.resolve([] as number[]);
	const [result, mdIds] = await Promise.all([
		query<{ Page: MediaPage }>(`query($search: String, $genreIn: [String], $genreNotIn: [String], $kind: CountryCode, $tagIn: [String], $tagNotIn: [String], $status: MediaStatus, $sort: [MediaSort], $page: Int, $after: FuzzyDateInt, $before: FuzzyDateInt) {
		Page(page: $page, perPage: 50) {
			pageInfo { hasNextPage } media(type: MANGA${adultClause}${minTagRank}, search: $search, genre_in: $genreIn, genre_not_in: $genreNotIn, countryOfOrigin: $kind, tag_in: $tagIn, tag_not_in: $tagNotIn, status: $status, startDate_greater: $after, startDate_lesser: $before, sort: $sort) { ${fields} }
		}
	}`, { search: search || undefined,
		genreIn: genreIn.length ? genreIn : undefined,
		genreNotIn: genreNotIn.length ? genreNotIn : undefined,
		kind: kind === 'webtoon' ? undefined : kind || undefined,
		tagIn: tagIn.length ? tagIn : undefined,
		tagNotIn: tagNotIn.length ? tagNotIn : undefined,
		status: status || undefined,
		sort: sortList,
		after, before, page }, !search),
		mdBoostJob
	]);
	if (!result?.Page) return null;
	let entries = adult ? result.Page.media : result.Page.media.filter(row => !row.isAdult);
	if (mdIds.length) {
		const have = new Set(entries.map(r => r.id));
		const missing = [...new Set(mdIds)].filter(id => !have.has(id)).slice(0, 8);
		if (missing.length) {
			const boosted = await query<{ Page: MediaPage }>(`query($ids: [Int], $genreNotIn: [String], $kind: CountryCode, $status: MediaStatus) {
				Page(page: 1, perPage: 10) {
					media(type: MANGA, id_in: $ids${adultClause}, genre_not_in: $genreNotIn, countryOfOrigin: $kind, status: $status, sort: POPULARITY_DESC) { ${fields} }
				}
			}`, {
				ids: missing,
				genreNotIn: genreNotIn.length ? genreNotIn : undefined,
				kind: kind === 'webtoon' ? undefined : kind || undefined,
				status: status || undefined
			}, !search).catch(() => null);
			const extraRows = (boosted?.Page?.media ?? []).filter(r => adult || !r.isAdult);
			if (extraRows.length) {
				const byOrder = new Map(mdIds.map((id, i) => [id, i]));
				extraRows.sort((a, b) => (byOrder.get(a.id) ?? 99) - (byOrder.get(b.id) ?? 99));
				entries = [...extraRows, ...entries];
			}
		} else {
			// Reorder existing hits so MangaDex's most-followed hits lead.
			const byOrder = new Map(mdIds.map((id, i) => [id, i]));
			entries = [...entries].sort((a, b) => (byOrder.get(a.id) ?? 999) - (byOrder.get(b.id) ?? 999));
		}
	}
	let results = await Promise.all(entries.map(row => metadata(row, true)));
	if (search && page === 1 && (!sort || sort === 'trending') && !mdIds.length) {
		const qKey = mangaTitleKey(search);
		if (qKey.length >= 4) {
			results = [...results].sort((a, b) => {
				const aExact = a.names.some(n => mangaTitleKey(n) === qKey) ? 1 : 0;
				const bExact = b.names.some(n => mangaTitleKey(n) === qKey) ? 1 : 0;
				return bExact - aExact;
			});
		}
	}
	return { results, next: result.Page.pageInfo.hasNextPage };
}

export type AnimeMangaLink = { id: number; title: string; year?: number };

export async function mangaForAnime(title: string, anilistId?: number): Promise<AnimeMangaLink | null> {
	const cacheKey = `anime-manga-v1|${anilistId ?? ''}|${mangaTitleKey(title)}`;
	const saved = getOrderCache(cacheKey);
	if (saved && Date.now() - saved.at < 24 * 60 * 60_000) return saved.value as AnimeMangaLink | null;
	try {
		const query = anilistId
			? `query ($id: Int) { Media(id: $id, type: ANIME) { relations { edges { relationType node { id type format title { english romaji } startDate { year } } } } } }`
			: `query ($search: String) { Media(search: $search, type: ANIME) { relations { edges { relationType node { id type format title { english romaji } startDate { year } } } } } }`;
		const variables = anilistId ? { id: anilistId } : { search: title };
		const response = await fetch('https://graphql.anilist.co', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(5000)
		});
		if (!response.ok) return null;
		const data = await response.json();
		const edges = (data?.data?.Media?.relations?.edges ?? []) as {
			relationType?: string;
			node?: { id?: number; type?: string; format?: string; title?: { english?: string; romaji?: string }; startDate?: { year?: number } };
		}[];
		const pick =
			edges.find((e) => e.relationType === 'SOURCE' && e.node?.type === 'MANGA' && e.node?.format !== 'NOVEL') ??
			edges.find((e) => e.relationType === 'ADAPTATION' && e.node?.type === 'MANGA' && e.node?.format !== 'NOVEL');
		const node = pick?.node;
		const found: AnimeMangaLink | null = node?.id
			? { id: node.id, title: node.title?.english || node.title?.romaji || title, year: node.startDate?.year ?? undefined }
			: null;
		saveOrderCache(cacheKey, found, Date.now());
		return found;
	} catch {
		return null;
	}
}

function parseWikiChapters(text: string, titles: Record<string, string>) {
	const cleanTitle = (s: string) => s.replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1').replace(/''+/g, '').trim();
	// Pattern 1: {{Numbered list|start=N |{{Nihongo|"Title"|...}} ...}}
	for (const m of text.matchAll(/\{\{Numbered list\|start=(\d+)([\s\S]*?)\n\}\}/gi)) {
		let n = Number(m[1]);
		for (const line of m[2].split('\n')) {
			const trimmed = line.trim();
			if (!trimmed.startsWith('|')) continue;
			const q = trimmed.match(/"([^"|\n]{1,120})"/);
			if (q && !titles[String(n)]) titles[String(n)] = cleanTitle(q[1]);
			n++;
		}
	}
	// Pattern 2: * 001. {{nihongo|"Title"|...}} or # 1. "Title"
	for (const m of text.matchAll(/(?:^|\n)\s*[*#]\s*0*(\d+(?:\.\d+)?)\.\s*(?:\{\{nihongo\|)?\s*"([^"|\n]{1,120})"/gi)) {
		if (!titles[m[1]]) titles[m[1]] = cleanTitle(m[2]);
	}
}

async function fetchWikiPage(pageTitle: string): Promise<string> {
	const url = `https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&prop=wikitext&format=json&redirects=1`;
	const r = await fetch(url, { headers: { 'user-agent': 'Catalog/4.14 (personal media app)' }, signal: AbortSignal.timeout(4500) });
	if (!r.ok) return '';
	const j = await r.json();
	return j?.parse?.wikitext?.['*'] || '';
}

/**
 * The Wikipedia "List of … chapters" page for a title: as named, the part before a colon ("List of
 * Frieren chapters"), or the search's hit with the same name ("One Punch Man" is One-Punch Man,
 * "Spy x Family" is Spy × Family). Frieren, One-Punch Man and Spy x Family had no chapter titles.
 */
async function wikiChapterListText(title: string): Promise<string> {
	const short = title.split(/[:：]/)[0].trim();
	for (const name of new Set([title, short])) {
		const text = await fetchWikiPage(`List of ${name} chapters`).catch(() => '');
		if (text) return text;
	}
	const same = (name: string) => mangaTitleKey(name).replace(/\bx\b/g, ' ').replace(/\s+/g, ' ').trim();
	const wants = new Set([same(title), same(short)]);
	const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(`intitle:chapters ${short}`)}&srlimit=8&format=json`;
	const r = await fetch(url, { headers: { 'user-agent': 'Catalog/4.14 (personal media app)' }, signal: AbortSignal.timeout(4500) }).catch(() => null);
	const hits = (r?.ok ? ((await r.json().catch(() => null))?.query?.search ?? []) : []) as { title?: string }[];
	const page = hits
		.map((hit) => hit.title ?? '')
		.find((name) => /^List of .+ chapters$/i.test(name) && wants.has(same(name.replace(/^List of (.+) chapters$/i, '$1'))));
	return page ? fetchWikiPage(page).catch(() => '') : '';
}

/** "Chapter 8", "Ep. 8", "(Page 3)": a number, not a title. */
const NOT_A_CHAPTER_TITLE = /^(?:ch(?:apter)?\.?|ep(?:isode)?\.?|\(page)\s*\d+(?:\.\d+)?\)?$/i;

/** Cached English chapter titles from Wikipedia + MangaDex (24h), keyed by chapter number string (e.g. "271" -> "From Now On"). */
export async function mangaChapterTitles(title: string, year?: number): Promise<Record<string, string>> {
	// (v3: v2 kept empty answers for Frieren and others, and another series' titles for "Blue".)
	const cacheKey = `manga-chtitles-v3|${mangaTitleKey(title)}|${year ?? ''}`;
	const saved = getOrderCache(cacheKey);
	// (None found is looked for again in an hour: the sites may just not have answered.)
	const keptFor = saved && Object.keys(saved.value as object).length ? 24 : 1;
	if (saved && Date.now() - saved.at < keptFor * 60 * 60_000) return saved.value as Record<string, string>;
	const titles: Record<string, string> = {};

	// 1. Wikipedia "List of <Title> chapters" (has complete official English chapter titles for major manga)
	try {
		const mainText = await wikiChapterListText(title);
		if (mainText) {
			parseWikiChapters(mainText, titles);
			// Long-running series (One Piece, Bleach, Naruto) split into sub-pages like [[List of Bleach volumes (1–21)]] or [[List of One Piece chapters (1–186)]]
			if (Object.keys(titles).length < 15) {
				const subPages = [...new Set([...mainText.matchAll(/\[\[(List of [^\]|]+(?:chapters|volumes)[^\]|]*)/gi)].map(m => m[1].trim()))].slice(0, 6);
				if (subPages.length) {
					const texts = await Promise.all(subPages.map(p => fetchWikiPage(p).catch(() => '')));
					for (const t of texts) if (t) parseWikiChapters(t, titles);
				}
			}
		}
	} catch {}

	// 2. MangaDex fallback/supplement (fills in webtoons, manhwa, and indie manga not on Wikipedia)
	if (Object.keys(titles).length < 10) {
		try {
			const q = new URLSearchParams({ title, limit: '5' });
			const search = await fetch(`https://api.mangadex.org/manga?${q}`, {
				headers: { accept: 'application/json', 'user-agent': 'Catalog/4.14' },
				signal: AbortSignal.timeout(4500)
			});
			if (search.ok) {
				const list = ((await search.json())?.data ?? []) as {
					id: string;
					attributes?: { title?: Record<string, string>; altTitles?: Record<string, string>[]; year?: number | null };
				}[];
				const want = mangaTitleKey(title);
				const match =
					list.find((m) => {
						const names = [
							...Object.values(m.attributes?.title ?? {}),
							...(m.attributes?.altTitles ?? []).flatMap((a) => Object.values(a))
						];
						const sameName = names.some((n) => mangaTitleKey(n) === want);
						return sameName && (!year || !m.attributes?.year || Math.abs(m.attributes.year - year) <= 1);
					});
				// (No "else the first hit": "Blue" took Grand Blue Dreaming's chapter titles.)
				if (match?.id) {
					for (const offset of [0, 500]) {
						const feed = await fetch(
							`https://api.mangadex.org/manga/${match.id}/feed?translatedLanguage[]=en&limit=500&offset=${offset}&order[chapter]=desc`,
							{ headers: { accept: 'application/json', 'user-agent': 'Catalog/4.14' }, signal: AbortSignal.timeout(5000) }
						);
						if (!feed.ok) break;
						const rows = ((await feed.json())?.data ?? []) as { attributes?: { chapter?: string | null; title?: string | null } }[];
						for (const row of rows) {
							const num = row.attributes?.chapter?.trim();
							const raw = row.attributes?.title?.trim();
							if (!num || !raw || titles[num]) continue;
							const clean = raw.replace(/\s*\[[^\]]{1,40}\]\s*$/, '').trim();
							if (clean && !/^chapter\s+\d/i.test(clean) && !NOT_A_CHAPTER_TITLE.test(clean)) titles[num] = clean;
						}
						if (rows.length < 500) break;
					}
				}
			}
		} catch {}
	}

	saveOrderCache(cacheKey, titles, Date.now());
	return titles;
}

async function withFranchiseRelated(item: MangaMetadata): Promise<MangaMetadata> {
	const core = mangaTitleKey(item.title);
	if (core.length < 4) return item;
	const extra = await query<{ Page: MediaPage }>(`query($search: String!) {
		Page(perPage: 10) {
			media(type: MANGA, search: $search, sort: POPULARITY_DESC, isAdult: false) {
				id format countryOfOrigin title { english romaji } startDate { year } coverImage { large extraLarge }
			}
		}
	}`, { search: item.title }).catch(() => null);
	const list = extra?.Page?.media ?? [];
	if (!list.length) return item;
	const merged = [...(item.related ?? [])];
	const seen = new Set<number>([item.id, ...merged.map((r) => r.id)]);
	for (const n of list) {
		if (!n?.id || n.format === 'NOVEL' || seen.has(n.id)) continue;
		const t = n.title?.english || n.title?.romaji;
		if (!t) continue;
		const key = mangaTitleKey(t);
		if (!key.includes(core)) continue;
		seen.add(n.id);
		merged.push({
			id: n.id,
			title: t,
			year: n.startDate?.year ?? undefined,
			cover: n.coverImage?.extraLarge ?? n.coverImage?.large ?? undefined,
			kind: mangaKinds[n.countryOfOrigin as keyof typeof mangaKinds],
			relation: n.format === 'ONE_SHOT' ? 'One-shot' : 'Spin-off'
		});
	}
	return merged.length ? { ...item, related: merged } : item;
}

/** Instant synchronous read of cached manga metadata (triggers background refresh if missing/stale). */
export function cachedMangaMetadata(title: string, year?: number, id?: number): MangaMetadata | null {
	const cacheKey = `manga-meta-v3|${id ?? ''}|${mangaTitleKey(title)}|${year ?? ''}`;
	const saved = getOrderCache(cacheKey);
	if (saved && Date.now() - saved.at < 24 * 60 * 60_000) {
		const item = saved.value as MangaMetadata | null;
		return item ? withCatalogCovers(item) : null;
	}
	void mangaMetadata(title, year, id).catch(() => null);
	return (saved?.value as MangaMetadata | null) ?? null;
}

export async function mangaMetadata(title: string, year?: number, id?: number) {
	const cacheKey = `manga-meta-v3|${id ?? ''}|${mangaTitleKey(title)}|${year ?? ''}`;
	const saved = getOrderCache(cacheKey);
	if (saved && Date.now() - saved.at < 24 * 60 * 60_000) {
		const item = saved.value as MangaMetadata | null;
		return item ? withCatalogCovers(item) : null;
	}
	if (id) {
		const result = await query<{ Media: Record<string, any> }>(`query($id: Int!) {
			Media(type: MANGA, id: $id) { ${fields} ${details} }
		}`, { id });
		if (result?.Media) {
			const found = await metadata(result.Media, true);
			const enriched = await withFranchiseRelated(found);
			saveOrderCache(cacheKey, enriched, Date.now());
			return enriched;
		}
	}
	const result = await query<{ Page: MediaPage }>(`query($title: String!) {
		Page(perPage: 8) { media(type: MANGA, search: $title, sort: POPULARITY_DESC, isAdult: false) { ${fields} ${details} } }
	}`, { title });
	const exact = (await rows(result?.Page)).filter(item => item.names.some(name => mangaTitleKey(name) === mangaTitleKey(title)));
	const match = (year ? exact.find(item => item.year === year) : exact[0]) ?? null;
	if (match) {
		const enriched = await withFranchiseRelated(match);
		saveOrderCache(cacheKey, enriched, Date.now());
		return enriched;
	}
	return null;
}

export async function mangaHeroArt(item: MangaMetadata | null): Promise<{ backdrop: string | null; logo: string | null } | null> {
	const anime = item?.anime;
	if (!item || !anime?.year || !hasTmdbKey()) return null;
	const cacheKey = `manga-hero-art-v1|${item.id}|${anime.id}`;
	const saved = getOrderCache(cacheKey);
	if (saved && Date.now() - saved.at < 24 * 60 * 60_000) {
		return saved.value as { backdrop: string | null; logo: string | null } | null;
	}
	const result = await tmdbGet<{ results: { id: number; name: string; original_name: string; genre_ids: number[]; first_air_date: string }[] }>(
		'/search/tv', { query: anime.title });
	if (!result) return (saved?.value as { backdrop: string | null; logo: string | null } | null) ?? null;
	const ak = mangaTitleKey(anime.title);
	const matches = result.results.filter(row => {
		if (!row.genre_ids?.includes(16)) return false;
		const yr = Number(row.first_air_date?.slice(0, 4));
		if (!yr || Math.abs(yr - anime.year!) > 1) return false;
		return [row.name, row.original_name].some(n => {
			if (!n) return false;
			const nk = mangaTitleKey(n);
			return nk === ak || (ak.length >= 6 && (nk.startsWith(ak) || ak.startsWith(nk)));
		});
	});
	const match = matches[0];
	if (!match) {
		saveOrderCache(cacheKey, null, Date.now());
		return null;
	}
	const series = await tmdbGet<{ number_of_seasons?: number; images?: { backdrops?: TmdbBackdrop[]; logos?: TmdbLogo[] } }>(
		`/tv/${match.id}`, { append_to_response: 'images', include_image_language: 'en,ja,null' });
	if (!series) return (saved?.value as { backdrop: string | null; logo: string | null } | null) ?? null;
	const art = {
		backdrop: pickHomeBackdrop(series.images?.backdrops ?? [], null),
		logo: baseAdaptationLogo(anime.id, match.id, series.number_of_seasons, series.images?.logos ?? [])
	};
	saveOrderCache(cacheKey, art, Date.now());
	return art;
}

export async function mangaLogo(item: MangaMetadata | null) {
	return (await mangaHeroArt(item))?.logo ?? null;
}
