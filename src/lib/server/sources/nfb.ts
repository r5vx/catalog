/**
 * NFB, the National Film Board of Canada (nfb.ca): documentaries, animation and short films from
 * 1917 on, free to watch.
 *
 * Its video plays in Catalog's own player: the desktop app loads the embed page in a hidden window
 * (electron/main.cjs, `findOnNfbNow`) and picks up the HLS playlist the player asks for.
 *
 * What it has comes from the API its own site reads (publicapi.nfb.ca/api/v5/openapi.json): every
 * film and series, 500 a page (17 pages, about 20 s), each with its year, length, directors and
 * whether it's blocked in this computer's country. From the United States 6,266 of 7,974 films
 * play (2026-12-12). Kept in the library and made again every three days.
 *
 * Most films are there twice, in English and in French. The English one is the copy; the French
 * one is listed too when French is the film's own language.
 */
import { keepAtMost } from '$lib/server/keepAtMost';
import { noteNoAnswer, waitForListing } from '$lib/server/noAnswer';
import { filmFacts, nameKey, sameFilm, type FilmFacts } from '../filmFacts';
import type { FileOption } from '../showbox';
import type { TmdbShow } from '../combinedEpisodes';
import { keptList } from './keptList';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import type { HasName } from '../inventoryOwn';

const API = 'https://publicapi.nfb.ca/api/v5';
const UA = 'Catalog/4 (https://github.com/r5vx/catalog)';

export const NFB_HEADERS: Record<string, string> = { 'User-Agent': UA };
const DAY = 24 * 60 * 60 * 1000;
const PAGE = 500;
const FIELDS = ['slug', 'duration', 'year', 'directors', 'geoblocked', 'availability', 'cataloging_language', 'coming_soon'];
/** NFB among TMDB's production companies, in either language. */
const MAKER = /\b(?:nfb|onf)\b|national film ?board|office national du film/i;

async function ask<T>(path: string): Promise<T> {
	const response = await fetch(API + path, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`answered ${response.status}`);
	return (await response.json()) as T;
}

/* ------------------------------------------------ the list of what it has */

type Work = {
	title?: string;
	category?: string;
	slug?: string;
	/** Seconds. */
	duration?: number;
	year?: number;
	directors?: { first_name?: string; last_name?: string }[];
	geoblocked?: boolean;
	availability?: { is_public?: boolean };
	cataloging_language?: string;
	coming_soon?: unknown;
};
/** [its page on nfb.ca, name, year, seconds, directors, 1 for the French version]. */
type Film = [string, string, number, number, string[], 0 | 1];
/** [its page, name, year, 1 for the French version]. */
type Series = [string, string, number, 0 | 1];
type Saved = { films: Film[]; series: Series[] };

/** Free to watch from this computer's country. */
const open = (work: Work) => !work.geoblocked && work.availability?.is_public === true && !work.coming_soon;
const french = (work: Work) => (work.cataloging_language === 'fr' ? 1 : 0);

async function make(): Promise<Saved> {
	const films: Film[] = [];
	const series: Series[] = [];
	const fields = FIELDS.map((field) => `include_fields=${field}`).join('&');
	type Answer = { items?: Work[]; meta?: { pagination?: { pages?: number } } };
	const pathOf = (page: number) => `/works?category=film,series&size=${PAGE}&page=${page}&locale=en&sort=title&${fields}`;
	const first = await ask<Answer>(pathOf(1));
	const pages = Math.min(60, Math.max(1, first.meta?.pagination?.pages ?? 1));
	const answers: Answer[] = [first];
	// The remaining pages are independent: fetch them a few at a time instead of one after another.
	for (let page = 2; page <= pages; page += 5) {
		const batch: Promise<Answer>[] = [];
		for (let p = page; p < Math.min(page + 5, pages + 1); p++) batch.push(ask<Answer>(pathOf(p)));
		answers.push(...(await Promise.all(batch)));
	}
	for (const answer of answers) {
		for (const work of answer.items ?? []) {
			if (!work.slug || !work.title || !open(work)) continue;
			if (work.category === 'series') series.push([work.slug, work.title, work.year ?? 0, french(work)]);
			else films.push([work.slug, work.title, work.year ?? 0, Math.round(work.duration ?? 0), (work.directors ?? []).map((d) => `${d.first_name ?? ''} ${d.last_name ?? ''}`.trim()), french(work)]);
		}
	}
	if (films.length < 1000) throw new Error(`only ${films.length} films came`);
	return { films, series };
}

function byName<Row extends [string, string, ...unknown[]]>(rows: Row[]): Map<string, Row[]> {
	const map = new Map<string, Row[]>();
	for (const row of rows) {
		const key = nameKey(row[1]);
		if (key) map.set(key, [...(map.get(key) ?? []), row]);
	}
	return map;
}

const list = keptList<Saved, { films: Map<string, Film[]>; series: Map<string, Series[]>; counts: { movies: number; shows: number } }>({
	name: 'NFB',
	key: 'nfb-list1',
	maxAge: 3 * DAY,
	make,
	load: (saved) => ({
		films: byName(saved.films),
		series: byName(saved.series),
		// Counted once each, not once per language.
		counts: { movies: saved.films.filter((film) => !film[5]).length, shows: saved.series.filter((one) => !one[3]).length }
	})
});

/** Starts making the list if it's missing or old (nothing waits on it). */
export const warmNfb = () => void list.now();

/** How many films and series it has to watch here, or undefined if the first list isn't made within `wait` ms. */
export const nfbCatalogCounts = async (wait = 5000) => (await list.within(wait))?.counts;

/** For the inventory: whether its list has this name, from about that year. Null when the first list isn't made yet. */
export async function nfbNames(): Promise<HasName | null> {
	const all = await list.within(90_000);
	if (!all) return null;
	return (kind, names, year) =>
		names.some((name) => ((kind === 'movie' ? all.films : all.series).get(nameKey(name)) ?? []).some(([, , made]) => !made || !year || Math.abs(made - year) <= 3));
}

/* ------------------------------------------------ copies */

function copy(slug: string, isFrench: 0 | 1): FileOption {
	return { fid: isFrench ? -41 : -40, quality: 'HD', name: 'NFB', size: '', source: 'NFB', shareKey: `nfb:${slug}`, ...(isFrench ? { audio: 'French' } : { language: 'English' }) };
}

/** NFB's copy of a film, or none. Waits up to `wait` ms for the list the first time it's made. */
export async function nfbFilm(film: FilmFacts, wait = 3000): Promise<FileOption[]> {
	const films = (await list.within(wait))?.films;
	if (!films) return [];
	const named = [...new Set(film.names.map(nameKey))].flatMap((key) => (key && films.get(key)) || []);
	if (!named.length) return [];
	const details = await film.details();
	if (!details) return [];
	const sure = named
		.map((row) => ({ row, score: sameFilm({ name: row[1], year: row[2], seconds: row[3], directors: row[4] }, film.year, details, MAKER) }))
		.filter((one) => one.score > 0)
		.sort((a, b) => b.score - a.score);
	const english = sure.find(({ row }) => !row[5]);
	const own = details.language === 'fr' ? sure.find(({ row }) => row[5]) : undefined;
	return [english, own].flatMap((one) => (one ? [copy(one.row[0], one.row[5])] : []));
}

/** Films NFB has for a TMDB id, however it's named there. */
export async function nfbFilmById(id: number, title: string, year: string): Promise<FileOption[]> {
	return nfbFilm(await filmFacts(id, title, year));
}

type Episodes = { item?: { seasons?: { number?: number; episodes?: Work[] }[] } };
const episodeLists = new Map<string, { at: number; seasons: NonNullable<NonNullable<Episodes['item']>['seasons']> }>();

async function seasonsOf(slug: string) {
	const kept = episodeLists.get(slug);
	if (kept && Date.now() - kept.at < DAY) return kept.seasons;
	const seasons = (await ask<Episodes>(`/series/${encodeURIComponent(slug)}?locale=en`)).item?.seasons ?? [];
	episodeLists.set(slug, { at: Date.now(), seasons });
	keepAtMost(episodeLists, 200);
	return seasons;
}

/** NFB's copies of a series' episodes, by "season-episode", where TMDB's season has that many. At most `wait` ms. */
export async function nfbFiles(show: TmdbShow, wait: number): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	const work = (async () => {
		const series = (await list.within(wait))?.series;
		if (!series) return;
		const started = Number(show.seasons.find((s) => s.number === 1)?.airDate?.slice(0, 4)) || 0;
		const named = [...new Set([show.name, show.original ?? ''].map(nameKey))]
			.flatMap((key) => (key && series.get(key)) || [])
			.filter((row) => started && row[2] && Math.abs(row[2] - started) <= 1)
			// English first; in French only when that's the show's own language.
			.filter((row) => !row[3] || show.language === 'fr')
			.sort((a, b) => a[3] - b[3]);
		for (const [slug, , , isFrench] of named.slice(0, 2)) {
			for (const season of await seasonsOf(slug)) {
				const tmdb = show.seasons.find((s) => s.number === season.number);
				if (!tmdb) continue;
				// Its episodes aren't numbered, only in order.
				(season.episodes ?? []).slice(0, tmdb.count).forEach((episode, i) => {
					if (!episode.slug || !open(episode)) return;
					const at = `${season.number}-${i + 1}`;
					out.set(at, [...(out.get(at) ?? []), copy(episode.slug, isFrench)]);
				});
			}
		}
	})().catch((error) => {
		noteNoAnswer('NFB');
		console.warn('[nfb] could not list a series:', error instanceof Error ? error.message : error);
	});
	await waitForListing('NFB', work, wait);
	return new Map(out);
}

export function parseNfbShareKey(shareKey: string): string | null {
	return /^nfb:([\w-]{1,160})$/.exec(shareKey)?.[1] ?? null;
}

const streamKnown = new Map<string, { at: number; url: string | null; keep: number }>();
const streamAsking = new Map<string, Promise<string | null>>();
const STREAM_POSITIVE = 5 * 60 * 1000;
const STREAM_NEGATIVE = 30 * 60 * 1000;
/** Its site was down, or took too long: that says nothing about the film, so it's asked again soon. */
const STREAM_UNKNOWN = 60 * 1000;

/** The HLS stream for an NFB film, found by loading the embed in a hidden window. Desktop app only. */
export function nfbStream(shareKey: string, refresh = false): Promise<string | null> {
	const slug = parseNfbShareKey(shareKey);
	if (!slug) return Promise.resolve(null);
	const kept = streamKnown.get(shareKey);
	if (kept && !refresh && Date.now() - kept.at < kept.keep) return Promise.resolve(kept.url);
	const inflight = streamAsking.get(shareKey);
	if (inflight) return inflight;
	const work = electronMovyFind(`https://www.nfb.ca/film/${slug}/embed/player/`, undefined, 'nfb')
		.then(({ url, error }) => {
			const found = url || null;
			if (found) trustVideoHost(found, 'nfb');
			streamKnown.set(shareKey, { at: Date.now(), url: found, keep: found ? STREAM_POSITIVE : error ? STREAM_UNKNOWN : STREAM_NEGATIVE });
			keepAtMost(streamKnown, 200);
			return found;
		})
		.catch((error) => {
			console.warn('[nfb] stream failed:', error instanceof Error ? error.message : error);
			streamKnown.set(shareKey, { at: Date.now(), url: null, keep: STREAM_UNKNOWN });
			return null;
		})
		.finally(() => streamAsking.delete(shareKey));
	streamAsking.set(shareKey, work);
	return work;
}
