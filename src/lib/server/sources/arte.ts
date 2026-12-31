/**
 * ARTE (arte.tv/en): the French and German public channel's films, series and documentaries, free
 * to watch, with English subtitles. Many are for Europe only; those are left out elsewhere.
 *
 * Its video plays in Catalog's own player: the HLS stream comes from the same player API
 * (api.arte.tv/api/player/v2) the site itself reads.
 *
 * It has no list by name to ask, so its English programmes come from its site map (about 4,000, one
 * file), kept in the library and made again every day. The map gives each programme's address in
 * every language it's shown in, and the address is made from its name, so the original German or
 * French name finds it too ("Nackt über Berlin" is "Naked Above Berlin" here).
 *
 * A name that matches is then asked about: the programme's own page (its year, length and
 * director) and its player (whether it may be shown elsewhere, and plays in this country).
 */
import { keepAtMost } from '$lib/server/keepAtMost';
import { noteNoAnswer, waitForListing } from '$lib/server/noAnswer';
import { filmFacts, nameKey, sameFilm, type FilmFacts } from '../filmFacts';
import type { FileOption } from '../showbox';
import type { TmdbShow } from '../combinedEpisodes';
import { keptList } from './keptList';
import type { HasName } from '../inventoryOwn';

const SITE_MAP = 'https://www.arte.tv/static/opa_static/sitemap/en_programs.xml';
const PAGES = 'https://api-cdn.arte.tv/api/emac/v4/en/web';
const PLAYER = 'https://api.arte.tv/api/player/v2/config/en';
const UA = 'Catalog/4 (https://github.com/r5vx/catalog)';

export const ARTE_HEADERS: Record<string, string> = { 'User-Agent': UA };
const HOUR = 60 * 60 * 1000;

const get = (url: string) => fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });

/** An answer as JSON; null for a programme it doesn't have. Throws when it didn't answer. */
async function ask<T>(url: string): Promise<T | null> {
	const response = await get(url);
	if (response.status === 404 || response.status === 400) return null;
	if (!response.ok) throw new Error(`answered ${response.status}`);
	return (await response.json()) as T;
}

/* ------------------------------------------------ the list of what it has */

/** [programme or collection number, its name in each language as its address has it]. */
type Row = [string, string[]];

async function make(): Promise<Row[]> {
	const response = await get(SITE_MAP);
	if (!response.ok) throw new Error(`answered ${response.status}`);
	const rows: Row[] = [];
	for (const [, entry] of (await response.text()).matchAll(/<url>([\s\S]*?)<\/url>/g)) {
		const id = entry.match(/<loc>https:\/\/www\.arte\.tv\/en\/videos\/(\d{6}-\d{3}-[A-Z]|RC-\d{6})\//)?.[1];
		if (!id) continue;
		const names = [...entry.matchAll(/https:\/\/www\.arte\.tv\/[a-z]{2}\/videos\/[^/"<]+\/([^/"<]+)\//g)].map((m) => m[1]);
		if (names.length) rows.push([id, [...new Set(names)]]);
	}
	if (rows.length < 500) throw new Error(`only ${rows.length} programmes came`);
	return rows;
}

const list = keptList<Row[], { films: Map<string, string[]>; series: Map<string, string[]>; counts: { entries: number } }>({
	name: 'ARTE',
	key: 'arte-list1',
	maxAge: 24 * HOUR,
	make,
	load: (rows) => {
		const films = new Map<string, string[]>();
		const series = new Map<string, string[]>();
		for (const [id, names] of rows) {
			const into = id.startsWith('RC-') ? series : films;
			for (const key of new Set(names.map((name) => nameKey(name.replace(/-/g, ' '))))) {
				if (key) into.set(key, [...(into.get(key) ?? []), id]);
			}
		}
		return { films, series, counts: { entries: rows.length } };
	}
});

/** Starts making the list if it's missing or old (nothing waits on it). */
export const warmArte = () => void list.now();

/** How many programmes it lists in English, or undefined if the first list isn't made within `wait` ms. */
export const arteCatalogCounts = async (wait = 5000) => (await list.within(wait))?.counts;

/** A name as ARTE's addresses may write it: plain, and with "ü" as "ue" (German ones). */
function keysOf(names: string[]): string[] {
	const spelled = (name: string) => name.replace(/ä/gi, 'ae').replace(/[öø]/gi, 'oe').replace(/ü/gi, 'ue').replace(/ß/g, 'ss');
	return [...new Set(names.flatMap((name) => [nameKey(name), nameKey(spelled(name))]))].filter(Boolean);
}

/** For the inventory: whether its list has this name. Null when the first list isn't made yet. */
export async function arteNames(): Promise<HasName | null> {
	const all = await list.within(90_000);
	return all && ((kind, names) => keysOf(names).some((key) => (kind === 'movie' ? all.films : all.series).has(key)));
}

/* ------------------------------------------------ one programme */

type Teaser = {
	programId?: string;
	title?: string;
	kind?: { code?: string };
	duration?: number | null;
	credits?: { code?: string; values?: string[] }[];
	episodeInfo?: { episode?: number | null; absoluteEpisode?: number | null; totalEpisodes?: number | null } | null;
};
type Page = { zones?: { code?: string; content?: { data?: Teaser[] } }[] };
type Programme = { name: string; year: number; seconds: number; directors: string[] };

const kept = new Map<string, { at: number; value: unknown }>();
const keeping = new Map<string, Promise<unknown>>();
/** Asked once every 6 hours at most; concurrent callers share one request. */
async function remembered<T>(key: string, work: () => Promise<T>): Promise<T> {
	const hit = kept.get(key);
	if (hit && Date.now() - hit.at < 6 * HOUR) return hit.value as T;
	const under = keeping.get(key);
	if (under) return under as Promise<T>;
	const job = work().then((value) => {
		kept.set(key, { at: Date.now(), value });
		keepAtMost(kept);
		return value;
	}).finally(() => keeping.delete(key));
	keeping.set(key, job);
	return job;
}

const programme = (id: string) =>
	remembered(`programme|${id}`, async (): Promise<Programme | null> => {
		const page = await ask<Page>(`${PAGES}/programs/${id}/`);
		const about = page?.zones?.find((zone) => zone.code?.startsWith('program_content'))?.content?.data?.[0];
		if (!about?.title) return null;
		const credit = (code: string) => about.credits?.find((c) => c.code === code)?.values ?? [];
		return { name: about.title, year: Number(credit('PRODUCTION_YEAR')[0]) || 0, seconds: about.duration ?? 0, directors: credit('REA') };
	});

/** Whether ARTE's player shows it in another app, in this country. */
const playsHere = (id: string) =>
	remembered(`plays|${id}`, async (): Promise<boolean> => {
		type Config = { data?: { attributes?: { streams?: unknown[]; live?: boolean; restriction?: { allowEmbed?: boolean; geoblocking?: { restrictedArea?: boolean } } } } };
		const about = (await ask<Config>(`${PLAYER}/${id}`))?.data?.attributes;
		return Boolean(about?.streams?.length && !about.live && about.restriction?.allowEmbed && !about.restriction.geoblocking?.restrictedArea);
	});

const copy = (id: string): FileOption => ({ fid: -42, quality: 'HD', name: 'ARTE', size: '', source: 'ARTE', shareKey: `arte:${id}` });

export function parseArteShareKey(shareKey: string): string | null {
	return /^arte:(\d{6}-\d{3}-[A-Z])$/.exec(shareKey)?.[1] ?? null;
}

type StreamEntry = { url?: string; mainQuality?: { code?: string }; protocol?: string; versions?: { shortLabel?: string }[] };

/** The HLS stream URL for a programme, or null. */
export async function arteStream(shareKey: string, refresh = false): Promise<string | null> {
	const id = parseArteShareKey(shareKey);
	if (!id) return null;
	const key = `stream|${id}`;
	if (!refresh) {
		const hit = kept.get(key);
		if (hit && Date.now() - hit.at < 6 * HOUR) return hit.value as string | null;
	}
	try {
		type Config = { data?: { attributes?: { streams?: StreamEntry[]; restriction?: { geoblocking?: { restrictedArea?: boolean } } } } };
		const about = (await ask<Config>(`${PLAYER}/${id}`))?.data?.attributes;
		if (!about?.streams?.length || about.restriction?.geoblocking?.restrictedArea) {
			kept.set(key, { at: Date.now(), value: null });
			keepAtMost(kept);
			return null;
		}
		const hls = about.streams.find((s) => /hls/i.test(s.protocol ?? ''));
		const url = (hls ?? about.streams[0])?.url ?? null;
		kept.set(key, { at: Date.now(), value: url });
		keepAtMost(kept);
		return url;
	} catch (error) {
		console.warn('[arte] stream failed:', error instanceof Error ? error.message : error);
		return null;
	}
}

/* ------------------------------------------------ films */

/** ARTE's copy of a film, or none. Waits up to `wait` ms for the list the first time it's made. */
export async function arteFilm(film: FilmFacts, wait = 3000): Promise<FileOption[]> {
	const films = (await list.within(wait))?.films;
	const ids = [...new Set(keysOf(film.names).flatMap((key) => films?.get(key) ?? []))];
	if (!ids.length) return [];
	const details = await film.details();
	if (!details) return [];
	const guess = ids.slice(0, 5);
	const abouts = await Promise.all(guess.map((id) => programme(id)));
	const sure: { id: string; score: number }[] = [];
	for (const [i, id] of guess.entries()) {
		const about = abouts[i];
		const score = about ? sameFilm(about, film.year, details, /\barte\b/i) : 0;
		if (score > 0) sure.push({ id, score });
	}
	const order = sure.sort((a, b) => b.score - a.score);
	const playing = await Promise.all(order.map(({ id }) => playsHere(id).catch(() => false)));
	const hit = order.find((_, i) => playing[i]);
	return hit ? [copy(hit.id)] : [];
}

/** ARTE's copy of a film by its TMDB id, however it's named there. */
export async function arteFilmById(id: number, title: string, year: string): Promise<FileOption[]> {
	return arteFilm(await filmFacts(id, title, year));
}

/* ------------------------------------------------ series */

/** An episode: its number from the series' start, how many it says its season (or the series) has, its programme number. */
type Episode = { overall: number; total: number; id: string };

/**
 * A series' episodes, in order. Counted from the first one, since the seasons aren't named
 * reliably ("Merci de ne pas toucher !" has its first ten as season 2 and the rest as none).
 */
const episodesOf = (id: string) =>
	remembered(`series|${id}`, async (): Promise<Episode[]> => {
		const page = await ask<Page>(`${PAGES}/collections/${id}/`);
		const kind = page?.zones?.find((zone) => zone.code?.startsWith('collection_content'))?.content?.data?.[0]?.kind?.code;
		if (kind !== 'TV_SERIES') return [];
		const found = new Map<number, Episode>();
		for (const zone of page?.zones ?? []) {
			if (!/^collection_(?:subcollection|videos)_/.test(zone.code ?? '')) continue;
			for (const one of zone.content?.data ?? []) {
				const overall = one.episodeInfo?.absoluteEpisode ?? one.episodeInfo?.episode;
				if (!overall || !one.programId || one.kind?.code !== 'SHOW') continue;
				found.set(overall, { overall, total: one.episodeInfo?.totalEpisodes ?? 0, id: one.programId });
			}
		}
		return [...found.values()].sort((a, b) => a.overall - b.overall);
	});

/**
 * ARTE's copies of a series' episodes, by TMDB's "season-episode". The same series when its first
 * episode was made the year TMDB says it started, or up to two before, and both count as many
 * episodes ("Kids" is also a Channel 4 series of the same year, with 3 where ARTE's has 12). At
 * most `wait` ms.
 */
export async function arteFiles(show: TmdbShow, wait: number): Promise<Map<string, FileOption[]>> {
	const out = new Map<string, FileOption[]>();
	const work = (async () => {
		const series = (await list.within(wait))?.series;
		const ids = [...new Set(keysOf([show.name, show.original ?? '']).flatMap((key) => series?.get(key) ?? []))];
		const seasons = show.seasons.filter((s) => s.number > 0).sort((a, b) => a.number - b.number);
		const all = seasons.reduce((n, s) => n + s.count, 0);
		/** TMDB's season and episode for a number counted from the series' start. */
		const placeOf = (overall: number) => {
			let left = overall;
			for (const s of seasons) {
				if (left <= s.count) return { season: s.number, episode: left, of: s.count };
				left -= s.count;
			}
			return null;
		};
		const started = Number(seasons.find((s) => s.number === 1)?.airDate?.slice(0, 4)) || 0;
		for (const id of ids.slice(0, 3)) {
			const episodes = await episodesOf(id);
			if (!episodes.length || !started) continue;
			const [opening] = episodes;
			if (opening.total !== all && opening.total !== placeOf(opening.overall)?.of) continue;
			const first = await programme(opening.id);
			if (!first?.year || first.year > started + 1 || first.year < started - 2) continue;
			if (!(await playsHere(opening.id))) continue;
			for (const one of episodes) {
				const place = placeOf(one.overall);
				if (place) out.set(`${place.season}-${place.episode}`, [copy(one.id)]);
			}
			if (out.size) return;
		}
	})().catch((error) => {
		noteNoAnswer('ARTE');
		console.warn('[arte] could not list a series:', error instanceof Error ? error.message : error);
	});
	await waitForListing('ARTE', work, wait);
	return new Map(out);
}
