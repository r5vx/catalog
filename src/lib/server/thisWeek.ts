/**
 * Home (/new): what's out, what's popular, and what's coming in the next seven days.
 *
 *   - Your shows: library shows still airing, with an episode out in the last 7 days or due in
 *     the next 7 (TMDB's last/next episode, asked per show and kept 6 hours);
 *   - Anime: every episode that aired this week (AniList's airing schedule), most popular first,
 *     laid out by day;
 *   - Popular right now: what most people are watching, new or not (TMDB's trending of the week);
 *   - New to stream / In cinemas: films of the last six weeks people have heard of (TMDB's release
 *     kinds: digital or disc, and cinema), best known first;
 *   - New shows and seasons: the same for series, with well-known ones back for a new season;
 * Every list is kept a few hours, so opening the page again is instant.
 */
import { getOrderCache, followedShows, tvLibrary } from './db/queries';
import { kept } from './kept';
import { lastAndNext } from './releaseDates';
import { keptPlayerList } from './tvEpisodes';
import { freshness, mostKnown, type Rank } from './wellKnown';
import { tmdbGet } from './metadata/tmdb';
import { anilistResting, anilistSaidWait } from './metadata/anilistNodes';
import { watchRegion } from './metadata/providers';
import { currentProfile, MAIN_PROFILE } from './profile';
import { normalizeTitle } from './metadata/types';
import { pickHomeBackdrop, pickHomeLogo, type TmdbBackdrop, type TmdbLogo } from '$lib/homeBackdrop';

const HOUR = 60 * 60 * 1000;
const IMAGE = 'https://image.tmdb.org/t/p/';

export type WeekList = { items: WeekItem[]; failed: boolean };

export type WeekItem = {
	key: string;
	title: string;
	year: number | null;
	poster: string | null;
	backdrop: string | null;
	href: string;
	/** Its day (YYYY-MM-DD), in this computer's time. */
	date: string;
	/** "S2 E7", "Episode 12": what came out. */
	what: string;
	overview: string;
	popularity: number;
};

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The week this page covers: the last 7 days up to today, and the 7 after. */
export function weekWindow(now = new Date()) {
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const start = new Date(today);
	start.setDate(start.getDate() - 6);
	const ahead = new Date(today);
	ahead.setDate(ahead.getDate() + 7);
	return { start: day(start), today: day(today), ahead: day(ahead), startMs: start.getTime(), todayEndMs: today.getTime() + 24 * HOUR };
}

/** `fn` over every one of `things`, at most `size` at once, the next starting as soon as one ends. */
async function eachLimited<T>(things: T[], size: number, fn: (thing: T) => Promise<void>): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < things.length) await fn(things[next++]);
	};
	await Promise.all(Array.from({ length: Math.min(size, things.length) }, worker));
}

const tmdbHref = (kind: 'movie' | 'tv', id: number) => `/title/tmdb/${encodeURIComponent(`${kind}:${id}`)}`;

type TmdbListItem = {
	id: number;
	title?: string;
	name?: string;
	original_name?: string;
	release_date?: string;
	first_air_date?: string;
	poster_path?: string | null;
	backdrop_path?: string | null;
	overview?: string;
	popularity?: number;
	vote_count?: number;
	original_language?: string;
	genre_ids?: number[];
};

function cleanAnimeTitle(title: string): string {
	return title
		.replace(/\s*[:\-–—]?\s*(?:season|part|cour|series)\s*\d+.*$/i, '')
		.replace(/\s*[:\-–—]?\s*\d+(?:st|nd|rd|th)\s*season.*$/i, '')
		.replace(/\s*[:\-–—]?\s*(?:the\s+)?final\s*season.*$/i, '')
		.replace(/\s+(?:II|III|IV|V|VI)$/i, '')
		.trim() || title.trim();
}

/**
 * The wide picture and logo for a title. Kept by the title alone (the list's own picture was in the key too,
 * and TMDB changes a new film's every few days: each time, Home opened with the plain one and swapped it
 * seconds later, The Hunger Games: Sunrise on the Reaping, 2026-12-16). An older answer, up to a month, is
 * given at once and asked for again behind it.
 */
export function homeBackdropFor(item: Pick<WeekItem, 'key' | 'title' | 'year' | 'backdrop'>) {
	const [source, kind, id] = item.key.split(':');
	const lookup = source === 'anilist' ? `anilist:${kind}` : `${source}:${kind}:${id}`;
	return kept(`home-backdrop-v5|${lookup}`, 24, async () => {
		let path: string;
		if (source === 'anilist') {
			const base = cleanAnimeTitle(item.title);
			const result = await tmdbGet<{ results: TmdbListItem[] }>('/search/tv', { query: base });
			const rows = result?.results ?? [];
			const wantedBase = normalizeTitle(base);
			const wantedFull = normalizeTitle(item.title);
			const isAnim = (s: TmdbListItem) => s.genre_ids?.includes(16) ?? false;
			const exact = (s: TmdbListItem) => [s.name, s.original_name].some((n) => {
				if (!n) return false;
				const norm = normalizeTitle(n);
				return norm === wantedBase || norm === wantedFull;
			});
			const loose = (s: TmdbListItem) => [s.name, s.original_name].some((n) => {
				if (!n) return false;
				const norm = normalizeTitle(n);
				return norm.startsWith(wantedBase) || wantedBase.startsWith(norm);
			});
			const match =
				rows.find((s) => isAnim(s) && exact(s))
				?? rows.find(exact)
				?? rows.find((s) => isAnim(s) && loose(s))
				?? (base.length >= 4 ? rows.find(isAnim) : undefined);
			if (!match) return null;
			path = `/tv/${match.id}`;
		} else if (source === 'tmdb' && (kind === 'movie' || kind === 'tv') && /^\d+$/.test(id)) {
			path = `/${kind}/${id}`;
		} else return null;
		const result = await tmdbGet<{ backdrops: TmdbBackdrop[]; logos?: TmdbLogo[] }>(`${path}/images`);
		return result ? { url: pickHomeBackdrop(result.backdrops, null), logo: pickHomeLogo(result.logos) } : null;
	}, undefined, { behind: 24 * 30 });
}

function fromTmdb(kind: 'movie' | 'tv', r: TmdbListItem, what: string): WeekItem {
	const date = (kind === 'movie' ? r.release_date : r.first_air_date) ?? '';
	return {
		key: `tmdb:${kind}:${r.id}`,
		title: r.title ?? r.name ?? 'Untitled',
		year: date ? Number(date.slice(0, 4)) : null,
		poster: r.poster_path ? `${IMAGE}w342${r.poster_path}` : null,
		backdrop: r.backdrop_path ? `${IMAGE}w1280${r.backdrop_path}` : null,
		href: tmdbHref(kind, r.id),
		date,
		what,
		overview: r.overview ?? '',
		popularity: r.popularity ?? 0
	};
}

type FilmDates = { results: { iso_3166_1: string; release_dates: { type: number; release_date: string }[] }[] };
const filmDates = (id: string) => kept(`week-film-dates|${id}`, 24, () => tmdbGet<FilmDates>(`/movie/${id}/release_dates`), undefined, { stale: false });
const firstRelease = (releases: FilmDates, types: number[], region?: string) => releases.results
	.filter((r) => !region || r.iso_3166_1 === region)
	.flatMap((r) => r.release_dates)
	.filter((r) => types.includes(r.type))
	.map((r) => r.release_date.slice(0, 10))
	.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
	.sort()[0];

/**
 * How far back "new" goes. One week alone often has nothing most people have heard of: on 2026-12-13
 * five of the slideshow's eight had a dozen votes or fewer, weeks after a Hunger Games film came out.
 */
const NEW_FILM_DAYS = 45;
const NEW_SHOW_DAYS = 60;

const daysAgo = (days: number) => {
	const now = new Date();
	return day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
};

type Page = { results: TmdbListItem[] };
const released = (r: TmdbListItem) => {
	const date = r.release_date ?? r.first_air_date ?? '';
	return Boolean(date) && date <= day(new Date());
};
/** Several pages of one TMDB list as one; null when its first page didn't come. */
async function listOf(path: string, params: Record<string, string>, pages: number): Promise<TmdbListItem[] | null> {
	const got = await Promise.all(Array.from({ length: pages }, (_, i) => tmdbGet<Page>(path, { ...params, page: String(i + 1) })));
	return got[0] ? got.flatMap((page) => page?.results ?? []).filter((r) => r.poster_path) : null;
}

/** The 60 films and 60 shows most looked at on TMDB this week, in their order. */
const trending = () =>
	kept('home-trending-v1', 6, async () => {
		const [movie, tv] = await Promise.all([listOf('/trending/movie/week', {}, 3), listOf('/trending/tv/week', {}, 3)]);
		return movie && tv ? { movie, tv } : null;
	}, undefined, { behind: 72 });
async function rankIn(kind: 'movie' | 'tv'): Promise<Rank> {
	const places = new Map((await trending())?.[kind].map((r, i) => [r.id, i]));
	return (id) => places.get(id);
}

const byStanding = (items: WeekItem[], most: number) => items.sort((a, b) => b.popularity - a.popularity).slice(0, most);

/**
 * Films people know that came out in the last six weeks: to stream (first digital or disc release
 * anywhere), or in this country's cinemas and nowhere else yet. The best known first, newer ones
 * ahead of older ones as well known (wellKnown.ts).
 */
export function newFilms(types: '4|5' | '2|3'): Promise<WeekItem[] | null> {
	const region = watchRegion();
	const cinema = types === '2|3';
	return kept(`home-films-v1|${types}|${region}`, 6, async () => {
		const today = day(new Date());
		const since = daysAgo(NEW_FILM_DAYS);
		const [rank, found] = await Promise.all([
			rankIn('movie'),
			listOf('/discover/movie', {
				...(cinema ? { region } : { 'vote_count.gte': '10' }),
				with_release_type: types,
				'release_date.gte': since,
				'release_date.lte': today,
				sort_by: 'popularity.desc',
				include_adult: 'false'
			}, 3)
		]);
		if (!found) return null;
		const items: WeekItem[] = [];
		let failed = 0;
		const known = mostKnown(found, rank).slice(0, 48);
		await eachLimited(known, 8, async ({ title, fame }) => {
			const releases = await filmDates(String(title.id));
			if (!releases) return void failed++;
			// (Its first release: an old film back in cinemas, or on a new disc, isn't new.)
			const date = firstRelease(releases, cinema ? [2, 3] : [4, 5], cinema ? region : undefined);
			if (!date || date < since || date > today) return;
			const home = cinema ? firstRelease(releases, [4, 5]) : undefined;
			if (home && home <= today) return;
			items.push({ ...fromTmdb('movie', title, cinema ? 'In cinemas' : 'To stream'), date, popularity: fame + freshness(date, NEW_FILM_DAYS) });
		});
		return failed > known.length / 3 ? null : byStanding(items, 20);
	}, undefined, { behind: 72 });
}

/** The season a show is in now, and the day it started. */
const seasonNow = (id: number) =>
	kept(`home-season|${id}`, 12, async () => {
		const d = await tmdbGet<{ last_episode_to_air: { season_number: number } | null; seasons?: { season_number: number; air_date: string | null }[] }>(`/tv/${id}`);
		const number = d?.last_episode_to_air?.season_number ?? 0;
		return d ? { number, date: d.seasons?.find((s) => s.season_number === number)?.air_date ?? '' } : null;
	});

/**
 * Shows people know that started in the last two months, and well-known ones back with a new season
 * in that time (not news or talk shows).
 */
export function newShows(): Promise<WeekItem[] | null> {
	return kept('home-shows-v1', 6, async () => {
		const today = day(new Date());
		const since = daysAgo(NEW_SHOW_DAYS);
		const list = { sort_by: 'popularity.desc', without_genres: '10763,10767', include_adult: 'false' };
		const [rank, started, airing] = await Promise.all([
			rankIn('tv'),
			listOf('/discover/tv', { ...list, 'first_air_date.gte': since, 'first_air_date.lte': today }, 3),
			listOf('/discover/tv', { ...list, 'air_date.gte': daysAgo(10), 'air_date.lte': today, 'first_air_date.lte': since, 'vote_count.gte': '50' }, 3)
		]);
		if (!started || !airing) return null;
		const standing = (date: string, fame: number) => fame + freshness(date, NEW_SHOW_DAYS);
		const items = mostKnown(started, rank).map(({ title, fame }) => ({ ...fromTmdb('tv', title, 'New show'), popularity: standing(title.first_air_date ?? '', fame) }));
		const have = new Set(items.map((item) => item.key));
		await eachLimited(mostKnown(airing, rank, 4).slice(0, 48), 8, async ({ title, fame }) => {
			const season = await seasonNow(title.id);
			if (!season?.date || season.number < 2 || season.date < since || season.date > today || have.has(`tmdb:tv:${title.id}`)) return;
			items.push({ ...fromTmdb('tv', title, `Season ${season.number}`), date: season.date, popularity: standing(season.date, fame) });
		});
		return byStanding(items, 24);
	}, undefined, { behind: 72 });
}

/** What most people are watching this week, new or not: a film and a show in turn, in TMDB's trending order. */
export async function popularNow(): Promise<WeekItem[] | null> {
	const lists = await trending();
	if (!lists) return null;
	const [films, shows] = (['movie', 'tv'] as const).map((kind) => {
		const place = new Map(lists[kind].map((r, i) => [r.id, i]));
		return mostKnown(lists[kind].filter(released), (id) => place.get(id), POPULAR)
			.sort((a, b) => place.get(a.title.id)! - place.get(b.title.id)!)
			.map(({ title, fame }) => ({ ...fromTmdb(kind, title, kind === 'movie' ? 'Movie' : 'TV'), popularity: fame }));
	});
	return Array.from({ length: Math.max(films.length, shows.length) }, (_, i) => [films[i], shows[i]]).flat().filter((item) => item !== undefined);
}
/** (Above wellKnown.ts's KNOWN: every title is in the trending list already, so being in it says less.) */
const POPULAR = 3.6;

/* ------------------------------------------------------------ anime by day */

const AIRING = `
query ($from: Int, $to: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
      episode
      airingAt
      media {
        id
        isAdult
        popularity
        countryOfOrigin
        format
        title { romaji english }
        coverImage { large }
        bannerImage
        startDate { year }
        description(asHtml: false)
      }
    }
  }
}`;

type Airing = {
	episode: number;
	airingAt: number;
	media: {
		id: number;
		isAdult: boolean;
		popularity: number;
		countryOfOrigin: string;
		format: string;
		title: { romaji: string | null; english: string | null };
		coverImage: { large: string | null };
		bannerImage: string | null;
		startDate: { year: number | null };
		description: string | null;
	};
};

/** Every anime episode that aired in the last 7 days, popular ones only (not shorts or adult). */
export function animeThisWeek(): Promise<WeekList | null> {
	const w = weekWindow();
	// Kept 3 hours (AniList allows only a few asks a minute).
	return kept<WeekList>(`week-anime-complete|${w.today}`, 3, async () => {
		if (anilistResting()) return null;
		const all: Airing[] = [];
		let failed = true;
		const to = Math.floor(Date.now() / 1000);
		for (let page = 1; page <= 20; page++) {
			try {
				const resp = await fetch('https://graphql.anilist.co', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
					body: JSON.stringify({ query: AIRING, variables: { from: Math.floor(w.startMs / 1000), to, page } }),
					signal: AbortSignal.timeout(10000)
				});
				if (resp.status === 429) {
					anilistSaidWait(resp);
					break;
				}
				if (!resp.ok) break;
				const data = (await resp.json()) as { errors?: unknown[]; data?: { Page?: { pageInfo: { hasNextPage: boolean }; airingSchedules: Airing[] } } };
				const got = data.data?.Page;
				if (data.errors?.length || !got?.pageInfo || !Array.isArray(got.airingSchedules)) break;
				all.push(...got.airingSchedules);
				if (!got.pageInfo.hasNextPage) {
					failed = false;
					break;
				}
			} catch {
				break;
			}
		}
		const items = all
			.filter((a) => !a.media.isAdult && a.media.countryOfOrigin === 'JP' && a.media.popularity >= 3000 && a.media.format !== 'TV_SHORT')
			.map((a) => {
				const when = new Date(a.airingAt * 1000);
				return {
					key: `anilist:${a.media.id}:${a.episode}`,
					title: a.media.title.english || a.media.title.romaji || 'Untitled',
					year: a.media.startDate.year,
					poster: a.media.coverImage.large,
					backdrop: a.media.bannerImage,
					href: `/title/anilist/${a.media.id}`,
					date: day(when),
					what: `Episode ${a.episode}`,
					overview: (a.media.description ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
					popularity: a.media.popularity
				} satisfies WeekItem;
			})
			.sort((a, b) => b.popularity - a.popularity);
		return { items, failed };
	}, (result) => !result.failed);
}

/* ------------------------------------------------------------ your shows */

type ShowDetails = {
	name: string;
	poster_path: string | null;
	backdrop_path: string | null;
	popularity: number;
	first_air_date?: string | null;
	last_episode_to_air: Episode | null;
	next_episode_to_air: Episode | null;
};
type Episode = { air_date: string | null; season_number: number; episode_number: number; name: string; still_path: string | null; overview: string };

/**
 * Library shows still airing (not dropped or finished-and-ended) with an episode out in the last
 * 7 days (`out`) or due in the next 7 (`soon`). One TMDB ask per show, kept 6 hours, a few at once.
 */
export async function yourShows(shows = followedShows()): Promise<{ out: WeekItem[]; soon: WeekItem[]; failed: boolean }> {
	const w = weekWindow();
	const out: WeekItem[] = [];
	const soon: WeekItem[] = [];
	let failed = false;
	const ask = async (show: { id: number; title: string; tmdb: number }) => {
		const d = await kept<ShowDetails>(`week-show|${show.tmdb}`, 6, () => tmdbGet<ShowDetails>(`/tv/${show.tmdb}`));
		if (!d) {
			failed = true;
			return;
		}
		const mapSeasonEp = (seasonNum: number, epNum: number): { season: number; episode: number } => {
			if (seasonNum !== 1 || epNum <= 26) return { season: seasonNum, episode: epNum };
			// TMDB numbers some anime as one long Season 1 (e.g. Apothecary Diaries S1E58 = S3E10).
			// Translate using the player's own list as it was last kept, or the anime sources' placements.
			const year = d.first_air_date?.slice(0, 4) ?? '';
			for (const when of [year, '']) {
				const ordered = (keptPlayerList(show.title, when)?.list.seasons ?? [])
					.filter((s) => s.number > 0 && s.count > 0)
					.sort((a, b) => a.number - b.number);
				if (ordered.length >= 2) {
					let rem = epNum;
					for (let i = 0; i < ordered.length; i++) {
						const s = ordered[i];
						if (rem <= s.count || i === ordered.length - 1) return { season: s.number, episode: rem };
						rem -= s.count;
					}
				}
			}
			for (const prefix of ['kaa-placed-v3', 'anipm-placed-v5', 'animesuge-placed-v4']) {
				const cached = getOrderCache(`${prefix}|${show.tmdb}`)?.value as { season: number; count: number }[] | undefined;
				if (!Array.isArray(cached) || !cached.length) continue;
				const bySeason = new Map<number, number>();
				for (const p of cached) {
					if (p.season > 0) bySeason.set(p.season, Math.max(bySeason.get(p.season) ?? 0, p.count ?? 0));
				}
				const ordered = [...bySeason.entries()].sort((a, b) => a[0] - b[0]);
				if (ordered.length < 2) continue;
				let rem = epNum;
				for (let i = 0; i < ordered.length; i++) {
					const [sNum, cnt] = ordered[i];
					if (rem <= cnt || i === ordered.length - 1) return { season: sNum, episode: rem };
					rem -= cnt;
				}
			}
			return { season: seasonNum, episode: epNum };
		};
		const item = (e: Episode): WeekItem => {
			const mapped = mapSeasonEp(e.season_number, e.episode_number);
			return {
				key: `tmdb:tv:${show.tmdb}:${mapped.season}:${mapped.episode}`,
				title: show.title,
				year: null,
				poster: d.poster_path ? `${IMAGE}w342${d.poster_path}` : null,
				backdrop: e.still_path ? `${IMAGE}w780${e.still_path}` : d.backdrop_path ? `${IMAGE}w780${d.backdrop_path}` : null,
				href: `/entry/${show.id}`,
				date: e.air_date ?? '',
				what: `S${mapped.season} E${mapped.episode}${e.name && !/^episode \d+$/i.test(e.name) ? ` · ${e.name}` : ''}`,
				overview: e.overview,
				popularity: d.popularity
			};
		};
		const { last, next } = await lastAndNext(show.tmdb, d.last_episode_to_air, d.next_episode_to_air);
		if (last?.air_date && last.air_date >= w.start && last.air_date <= w.today) out.push(item(last));
		if (next?.air_date && next.air_date > w.today && next.air_date <= w.ahead) soon.push(item(next));
	};
	await eachLimited(shows, 6, ask);
	out.sort((a, b) => b.date.localeCompare(a.date));
	soon.sort((a, b) => a.date.localeCompare(b.date));
	return { out, soon, failed };
}

export async function fromWatchList(): Promise<WeekList> {
	const w = weekWindow();
	const followed = new Set(currentProfile() === MAIN_PROFILE ? followedShows().map((show) => `tv:${show.tmdb}`) : []);
	const planned = tvLibrary().filter((item) => item.status === 'planned' && item.source === 'tmdb'
		&& /^(movie|tv):\d+$/.test(item.sourceId ?? '') && !followed.has(item.sourceId!)).slice(0, 80);
	const shows = await yourShows(planned.filter((item) => item.sourceId!.startsWith('tv:'))
		.map((item) => ({ id: item.id, title: item.title, tmdb: Number(item.sourceId!.slice(3)) })));
	const items = [...shows.out, ...shows.soon].map((item) => ({ ...item, href: tmdbHref('tv', Number(item.key.split(':')[2])) }));
	let failed = shows.failed;
	const films = planned.filter((item) => item.sourceId!.startsWith('movie:'));
	const ask = async (film: typeof films[number]) => {
		const id = film.sourceId!.slice(6);
		const releases = await filmDates(id);
		if (!releases) { failed = true; return; }
		const date = firstRelease(releases, [4, 5]);
		if (!date || date < w.start || date > w.ahead) return;
		items.push({ key: `tmdb:movie:${id}`, title: film.title, year: film.year, poster: film.posterUrl,
			backdrop: null, href: tmdbHref('movie', Number(id)), date, what: 'To stream', overview: film.overview ?? '', popularity: 0 });
	};
	await eachLimited(films, 6, ask);
	items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
	return { items, failed };
}
