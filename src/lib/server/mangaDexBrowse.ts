import { mangaHref, mangaKinds, type MangaBrowseCard } from '$lib/manga';

const API = 'https://api.mangadex.org';
const UA = 'Catalog/1.0 (+https://github.com/r5vx/catalog)';
const PER_PAGE = 50;

export type MangaDexBrowseFilters = {
	query: string;
	genre: string;
	genres: string[];
	excludeGenres: string[];
	tags: string[];
	excludeTags: string[];
	kind: string;
	status: string;
	yearFrom: number;
	yearTo: number;
	sort: string;
	page: number;
	adult: boolean;
	_prefetch?: boolean;
};

/** Maps Catalog / AniList genre & tag names to MangaDex's official English tag names. */
const TAG_ALIASES: Record<string, string> = {
	'yuri': "girls' love",
	'gl': "girls' love",
	'bl': "boys' love",
	'time manipulation': 'time travel',
	'office': 'office workers',
	'school': 'school life',
	'gender bending': 'genderswap',
	'ghost': 'ghosts',
	'zombie': 'zombies',
	'vampire': 'vampires',
	'demon': 'demons',
	'monster': 'monsters',
	'webtoon': 'long strip',
	'virtual world': ['virtual', 'reality'].join(' '),
	'food': 'cooking',
	'full color': 'full color',
	'4-koma': '4-koma',
	'anthology': 'anthology',
	'one-shot': 'oneshot',
	'oneshot': 'oneshot',
	'post-apocalyptic': 'post-apocalyptic',
	'reverse harem': 'reverse harem',
	'martial arts': 'martial arts',
	'slice of life': 'slice of life',
	'magical girl': 'magical girls',
	'mahou shoujo': 'magical girls',
	'sci-fi': 'sci-fi'
};

/**
 * AniList calls the four publication demographics genres/tags; MangaDex has no tag for them and
 * uses `publicationDemographic[]` instead. (Josei used to fall back to AniList on every click,
 * which took seconds and made Browse feel stuck.)
 */
const DEMOGRAPHIC_NAMES: Record<string, string> = {
	shounen: 'shounen',
	shonen: 'shounen',
	shoujo: 'shoujo',
	shojo: 'shoujo',
	seinen: 'seinen',
	josei: 'josei'
};

const LANG_TO_KIND: Record<string, string> = {
	ja: mangaKinds.JP,
	ko: mangaKinds.KR,
	zh: mangaKinds.CN,
	'zh-hk': mangaKinds.TW
};

const STATUS_MAP: Record<string, string> = {
	RELEASING: 'ongoing',
	FINISHED: 'completed',
	HIATUS: 'hiatus',
	CANCELLED: 'cancelled'
};

let tagCache: { at: number; byName: Map<string, string> } | null = null;
let tagLoading: Promise<Map<string, string> | null> | null = null;

async function mangaDexTags(): Promise<Map<string, string> | null> {
	if (tagCache && Date.now() - tagCache.at < 24 * 60 * 60_000) return tagCache.byName;
	tagLoading ??= fetch(`${API}/manga/tag`, {
		headers: { 'user-agent': UA },
		signal: AbortSignal.timeout(8_000)
	})
		.then((r) => (r.ok ? r.json() : null))
		.then((j: { data?: { id?: string; attributes?: { name?: { en?: string } } }[] } | null) => {
			if (!Array.isArray(j?.data) || !j.data.length) return null;
			const byName = new Map<string, string>();
			for (const row of j.data) {
				const en = row?.attributes?.name?.en?.trim().toLowerCase();
				if (en && row.id) byName.set(en, row.id);
			}
			tagCache = { at: Date.now(), byName };
			return byName;
		})
		.catch(() => null)
		.finally(() => {
			tagLoading = null;
		});
	return tagLoading;
}

function resolveTagId(name: string, byName: Map<string, string>): string | null {
	const key = name.trim().toLowerCase();
	if (byName.has(key)) return byName.get(key)!;
	const aliased = TAG_ALIASES[key];
	if (aliased && byName.has(aliased.toLowerCase())) return byName.get(aliased.toLowerCase())!;
	return null;
}

function pickTitle(attr: { title?: Record<string, string>; altTitles?: Record<string, string>[] }): { display: string; canonical: string } {
	const titleObj = attr.title ?? {};
	const enAlt = (attr.altTitles ?? []).find((a) => typeof a?.en === 'string' && a.en.trim().length > 0)?.en?.trim();
	const enMain = titleObj.en?.trim();
	const romaji = titleObj['ja-ro']?.trim() || titleObj['ko-ro']?.trim() || titleObj['zh-ro']?.trim();
	const anyTitle = Object.values(titleObj).find((v) => typeof v === 'string' && v.trim().length > 0)?.trim() ?? 'Untitled';
	// MangaDex stores many manhwa/manga main titles under `ko-ro`/`ja-ro` with the English name in `altTitles`.
	const display = enMain || enAlt || romaji || anyTitle;
	return { display, canonical: enMain || enAlt || romaji || anyTitle };
}

function cleanDescription(desc?: Record<string, string>): string | undefined {
	const raw = desc?.en?.trim();
	if (!raw) return undefined;
	const stripped = raw
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/[*_~`#>]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return stripped ? stripped.slice(0, 260) : undefined;
}

const pageCache = new Map<string, { at: number; ttl?: number; value: { results: MangaBrowseCard[]; next: boolean; page: number } }>();
/** One request per page at a time: the page and its background prefetch share the same work. */
const pagePending = new Map<string, Promise<{ results: MangaBrowseCard[]; next: boolean; page: number } | null>>();
const PAGE_TTL = 15 * 60_000;
/** A page shown before its Volume 1 covers arrived: kept briefly so asking again is instant. */
const INCOMPLETE_COVER_TTL = 2 * 60_000;
/** How long a page waits for nicer Volume 1 covers before falling back to MangaDex's own. */
const COVER_WAIT_MS = 1800;
const vol1CoverCache = new Map<string, { at: number; file: string | null; ttl?: number }>();
const VOL1_TTL = 6 * 60 * 60_000;
/** A real answer with no Volume 1 cover is tried again sooner than a found one is refreshed. */
const VOL1_MISS_TTL = 15 * 60_000;

/** Volume 1 covers, but the page never waits long: a slow cover API gets the default covers instead. */
async function vol1CoversWithin(
	rows: { id: string; attributes: { originalLanguage?: string } }[]
): Promise<{ covers: Map<string, string>; complete: boolean }> {
	const work = resolveVol1Covers(rows).catch(() => ({ covers: new Map<string, string>(), complete: false }));
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timed = new Promise<{ covers: Map<string, string>; complete: boolean }>((resolve) => {
		timer = setTimeout(() => resolve({ covers: new Map(), complete: false }), COVER_WAIT_MS);
		timer.unref?.();
	});
	try {
		return await Promise.race([work, timed]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

/**
 * MangaDex's default `cover_art` relationship is the *latest* volume cover (e.g. Vol. 15 for Frieren),
 * whereas series detail pages display the canonical Volume 1 cover. Batch-fetch Volume 1 covers for
 * a page of manga (2 parallel calls of 25, cached 6 h) so Browse cards match their title pages.
 */
async function resolveVol1Covers(
	rows: { id: string; attributes: { originalLanguage?: string } }[]
): Promise<{ covers: Map<string, string>; complete: boolean }> {
	const now = Date.now();
	const out = new Map<string, string>();
	let complete = true;
	const missing: { id: string; lang: string }[] = [];
	/** Ids whose batch request was really answered: only those may be remembered as having no Vol. 1 cover. */
	const answered = new Set<string>();

	for (const r of rows) {
		const hit = vol1CoverCache.get(r.id);
		if (hit && now - hit.at < (hit.ttl ?? VOL1_TTL)) {
			if (hit.file) out.set(r.id, hit.file);
		} else {
			missing.push({ id: r.id, lang: r.attributes.originalLanguage ?? 'ja' });
		}
	}
	if (!missing.length) return { covers: out, complete };

	const langById = new Map(missing.map((m) => [m.id, m.lang]));
	const chunks: string[][] = [];
	// 10 ids x 4 locales x 2 volumes = at most 80 rows, inside the API's limit=100.
	for (let i = 0; i < missing.length; i += 10) {
		chunks.push(missing.slice(i, i + 10).map((m) => m.id));
	}

	type Candidate = { vol: number; score: number; file: string };
	const best = new Map<string, Candidate>();

	await Promise.all(
		chunks.map(async (ids) => {
			const p = new URLSearchParams();
			for (const id of ids) p.append('manga[]', id);
			for (const loc of ['ja', 'ko', 'zh', 'en']) p.append('locales[]', loc);
			p.set('order[volume]', 'asc');
			p.set('limit', '100');
			try {
				const res = await fetch(`${API}/cover?${p.toString()}`, {
					headers: { 'user-agent': UA },
					signal: AbortSignal.timeout(3_500)
				});
				if (!res.ok) return;
				const data = (await res.json()) as {
					data?: {
						attributes?: { volume?: string | null; locale?: string | null; fileName?: string };
						relationships?: { id?: string; type?: string }[];
					}[];
				};
				if (!Array.isArray(data?.data)) return;
				for (const id of ids) answered.add(id);
				for (const c of data.data) {
					const file = c.attributes?.fileName;
					const mangaId = c.relationships?.find((rel) => rel.type === 'manga')?.id;
					if (!file || !mangaId) continue;
					const rawVol = c.attributes?.volume;
					const volNum = rawVol ? Number.parseFloat(rawVol) : Number.NaN;
					// Ignore unnumbered or > Vol 2 covers so we don't replace the default cover with a random late volume.
					if (!Number.isFinite(volNum) || volNum <= 0 || volNum > 2) continue;
					const origLang = langById.get(mangaId) ?? 'ja';
					const loc = c.attributes?.locale ?? '';
					const score = loc === origLang ? 3 : loc === 'en' ? 2 : 1;
					const prev = best.get(mangaId);
					if (!prev || volNum < prev.vol || (volNum === prev.vol && score > prev.score)) {
						best.set(mangaId, { vol: volNum, score, file });
					}
				}
			} catch {
				// Best-effort: fall back to MangaDex's default cover_art.
			}
		})
	);

	for (const m of missing) {
		const pick = best.get(m.id)?.file ?? null;
		if (pick) out.set(m.id, pick);
		// (A request that timed out or failed remembers nothing: the next page tries it again, rather than
		// hiding its cover for six hours. A real "no Vol. 1" answer is only kept for fifteen minutes.)
		if (!answered.has(m.id)) {
			complete = false;
			continue;
		}
		if (vol1CoverCache.size >= 5000) vol1CoverCache.delete(vol1CoverCache.keys().next().value!);
		vol1CoverCache.set(m.id, { at: now, file: pick, ttl: pick ? VOL1_TTL : VOL1_MISS_TTL });
	}
	return { covers: out, complete };
}

/**
 * Primary fast Browse & Search backed by MangaDex (5 req/s, ~85k+ manga/manhwa/manhua/webtoons,
 * lightweight 256px thumbnails). Returns `null` when a filter requires AniList (e.g. a niche
 * AniList-only tag or multi-year range) or if MangaDex is unavailable, so the caller can fall back
 * to AniList seamlessly.
 */
export async function mangaDexBrowsePage(
	filters: MangaDexBrowseFilters
): Promise<{ results: MangaBrowseCard[]; next: boolean; page: number } | null> {
	const { query, genre, genres, excludeGenres, tags, excludeTags, kind, status, yearFrom, yearTo, sort, page, adult } = filters;

	// (It doesn't list what isn't out yet: "Upcoming" showed everything.)
	if (status && !STATUS_MAP[status]) return null;
	// Multi-year ranges (e.g. 2015–2020) aren't supported by MangaDex's single `year` param → AniList fallback.
	if ((yearFrom && yearTo && yearFrom !== yearTo) || (yearFrom && !yearTo) || (!yearFrom && yearTo)) {
		return null;
	}

	const includeNames = [...new Set([genre, ...genres, ...tags].filter(Boolean))];
	const excludeNames = [...new Set([...excludeGenres, ...excludeTags].filter(Boolean))];
	const includedDemographics: string[] = [];
	const includedTagNames: string[] = [];
	for (const name of includeNames) {
		const demo = DEMOGRAPHIC_NAMES[name.trim().toLowerCase()];
		if (demo) includedDemographics.push(demo);
		else includedTagNames.push(name);
	}
	const excludedTagNames: string[] = [];
	for (const name of excludeNames) {
		// MangaDex can't leave a demographic out (only list them): let AniList handle that filter.
		if (DEMOGRAPHIC_NAMES[name.trim().toLowerCase()]) return null;
		excludedTagNames.push(name);
	}

	let byName: Map<string, string> | null = null;
	if (includedTagNames.length || excludedTagNames.length || kind === 'webtoon' || !adult) {
		byName = await mangaDexTags();
		if (!byName) return null;
	}

	const includedTagIds: string[] = [];
	for (const name of includedTagNames) {
		const id = resolveTagId(name, byName!);
		if (!id) return null; // Unmapped AniList-specific tag → let AniList handle it accurately.
		includedTagIds.push(id);
	}
	if (kind === 'webtoon') {
		const longStrip = byName!.get('long strip');
		if (longStrip && !includedTagIds.includes(longStrip)) includedTagIds.push(longStrip);
	}

	const excludedTagIds: string[] = [];
	for (const name of excludedTagNames) {
		const id = resolveTagId(name, byName!);
		if (!id) return null;
		excludedTagIds.push(id);
	}
	if (!adult && byName) {
		for (const mature of ['sexual violence', 'smut', 'erotica', 'sexual content']) {
			const id = byName.get(mature);
			if (id && !includedTagIds.includes(id) && !excludedTagIds.includes(id)) excludedTagIds.push(id);
		}
	}

	const params = new URLSearchParams();
	params.set('limit', String(PER_PAGE));
	params.set('offset', String((page - 1) * PER_PAGE));
	params.append('includes[]', 'cover_art');

	if (query) {
		params.set('title', query);
	} else {
		params.set('hasAvailableChapters', 'true');
	}

	// With 18+ off only MangaDex's `safe` rating is allowed. `suggestive` includes sexualised
	// covers/themes such as Harmless Yandere, which leaked into the clean Browse list.
	params.append('contentRating[]', 'safe');
	if (adult) {
		params.append('contentRating[]', 'suggestive');
		params.append('contentRating[]', 'erotica');
		params.append('contentRating[]', 'pornographic');
	}

	// Origin / kind
	if (kind === 'JP') params.append('originalLanguage[]', 'ja');
	else if (kind === 'KR') params.append('originalLanguage[]', 'ko');
	else if (kind === 'CN') {
		params.append('originalLanguage[]', 'zh');
		params.append('originalLanguage[]', 'zh-hk');
	} else if (kind === 'TW') params.append('originalLanguage[]', 'zh-hk');

	if (status) params.append('status[]', STATUS_MAP[status]);
	if (yearFrom && yearFrom === yearTo) params.set('year', String(yearFrom));

	for (const demo of [...new Set(includedDemographics)]) params.append('publicationDemographic[]', demo);
	for (const id of includedTagIds) params.append('includedTags[]', id);
	for (const id of excludedTagIds) params.append('excludedTags[]', id);

	// Sort order (each sort option produces a genuinely distinct ordering)
	const ninetyDaysAgo = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00';
	if (sort === 'rating') {
		params.set('order[rating]', 'desc');
		params.set('order[followedCount]', 'desc');
	} else if (sort === 'latest' || sort === 'newest') {
		// By the year it came out, the most followed first. (createdAt is when it was added to
		// MangaDex: a 1997 series uploaded this week led "Newest releases", 2026-12-10.)
		params.set('order[year]', 'desc');
		params.set('order[followedCount]', 'desc');
	} else if (sort === 'oldest') {
		params.set('order[year]', 'asc');
		params.set('order[followedCount]', 'desc');
	} else if (sort === 'title') {
		params.set('order[title]', 'asc');
	} else if (sort === 'popular') {
		params.set('order[followedCount]', 'desc');
	} else if (sort === 'trending' || (!sort && !query)) {
		// Trending: active in the last 90 days, most followed first. Ordering by updatedAt (before
		// 2026-12-21) put a 1988 one-shot first after a single metadata edit bumped its date.
		// The cut-off is day-precise so the page cache key is stable and prefetches hit.
		params.set('updatedAtSince', ninetyDaysAgo);
		params.set('order[followedCount]', 'desc');
	} else if (query) {
		// Search Best match: popularity-weighted so top hits lead.
		params.set('order[followedCount]', 'desc');
	} else {
		params.set('updatedAtSince', ninetyDaysAgo);
		params.set('order[followedCount]', 'desc');
	}

	const cacheKey = params.toString();
	const cached = pageCache.get(cacheKey);
	if (cached && Date.now() - cached.at < (cached.ttl ?? PAGE_TTL)) return cached.value;
	const pending = pagePending.get(cacheKey);
	if (pending) return pending;

	const work = (async () => {
	try {
		const res = await fetch(`${API}/manga?${cacheKey}`, {
			headers: { 'user-agent': UA },
			signal: AbortSignal.timeout(7_000)
		});
		if (!res.ok) return null;
		const json = (await res.json()) as {
			total?: number;
			data?: {
				id: string;
				attributes: {
					title?: Record<string, string>;
					altTitles?: Record<string, string>[];
					description?: Record<string, string>;
					originalLanguage?: string;
					contentRating?: string;
					year?: number | null;
					links?: { al?: string };
					tags?: { attributes?: { name?: { en?: string } } }[];
				};
				relationships?: { type?: string; attributes?: { fileName?: string } }[];
			}[];
		};
		const rawRows = json?.data;
		if (!Array.isArray(rawRows)) return null;
		const rows = adult ? rawRows : rawRows.filter((m) => !m.attributes.contentRating || m.attributes.contentRating === 'safe');

		const { covers: vol1Covers, complete: coversComplete } = await vol1CoversWithin(rows);

		const results: MangaBrowseCard[] = rows.map((m) => {
			const { display, canonical } = pickTitle(m.attributes);
			const year = typeof m.attributes.year === 'number' && m.attributes.year > 1900 ? m.attributes.year : undefined;
			const alId = Number(m.attributes.links?.al);
			const metaId = Number.isInteger(alId) && alId > 0 ? alId : undefined;
			const coverFile =
				vol1Covers.get(m.id) ||
				m.relationships?.find((r) => r.type === 'cover_art')?.attributes?.fileName;
			const posterUrl = coverFile ? `/api/manga/cover?id=${m.id}&file=${encodeURIComponent(coverFile)}&size=256` : undefined;
			const fallback = coverFile ? `/api/manga/cover?id=${m.id}&file=${encodeURIComponent(coverFile)}&size=512` : undefined;
			const isLongStrip = (m.attributes.tags ?? []).some((t) => t?.attributes?.name?.en?.toLowerCase() === 'long strip');
			const kindLabel =
				m.attributes.originalLanguage === 'ko' && isLongStrip
					? 'Webtoon'
					: LANG_TO_KIND[m.attributes.originalLanguage ?? ''] ?? (isLongStrip ? 'Webtoon' : 'Manga');
			return {
				key: metaId ? `manga:${metaId}` : `manga:md:${m.id}`,
				source: 'manga' as const,
				// (Opened on its MangaDex entry, by id, so its chapters are found in the reader's language.)
				href: mangaHref(canonical, year, 'mangadex', undefined, `mangadex:${m.id}`, metaId),
				title: display,
				year,
				kind: kindLabel,
				posterUrl,
				fallback,
				overview: cleanDescription(m.attributes.description)
			};
		});

		const total = Number(json.total ?? 0);
		const offset = (page - 1) * PER_PAGE;
		const value = {
			results,
			next: rows.length >= PER_PAGE && offset + rows.length < Math.min(total, 5000) && page < 100,
			page
		};
		// (Even when some Volume 1 covers didn't arrive in time, keep the page: a short TTL means
		// the next visit asks again, instead of waiting for the cover API on every filter click.)
		if (pageCache.size >= 200) pageCache.delete(pageCache.keys().next().value!);
		pageCache.set(cacheKey, { at: Date.now(), ttl: coversComplete ? PAGE_TTL : INCOMPLETE_COVER_TTL, value });
		// Silently prefetch the next page into pageCache so fast scrolling hits RAM in 0 ms.
		if (value.next && !filters._prefetch && page < 20) {
			void mangaDexBrowsePage({ ...filters, page: page + 1, _prefetch: true }).catch(() => {});
		}
		return value;
	} catch {
		return null;
	}
	})();
	pagePending.set(cacheKey, work);
	try {
		return await work;
	} finally {
		if (pagePending.get(cacheKey) === work) pagePending.delete(cacheKey);
	}
}
