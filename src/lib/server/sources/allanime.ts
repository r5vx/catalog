/**
 * AllAnime (api.allanime.day): anime by its own show IDs, searched by name. Japanese audio
 * with English subtitles and English dubs, up to 1080p.
 *
 * In automatic mode a required human check returns immediately so Watch can
 * continue with another copy. Only manual mode may open a verification window.
 *
 * Searches and show details work without a token and never open the check.
 *
 * Catalog verifies opening media with the relay headers before caching a link.
 */
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { electronMovyFind, electronSolveTurnstile } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { readableMp4, readablePlaylist } from '../readOpening';
import { readSettings } from '../settings';
import { noteSourceAnswer } from '../sourceAnswers';
import { noteNoAnswer } from '../noAnswer';
import type { FileOption } from '../showbox';

const API = 'https://api.allanime.day/api';
const SITE = 'https://allmanga.to';
const FALLBACK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

/** What it says about a title. */
export interface AllanimeDetails {
	type: string;
	/** The day it came out. */
	start: string | null;
	/** How many episodes it has in each audio, and which. */
	sub: number;
	dub: number;
	subEpisodes: number[];
	dubEpisodes: number[];
	/** How many episodes there are in all (0: not said). */
	count: number;
	/** Its numbers on MyAnimeList and AniList, and all its names. */
	mal?: number;
	anilist?: number;
	english?: string;
	names: string[];
}
export type AllanimeShow = AllanimeDetails & { id: string; name: string };

export type AllanimeKind = 'sub' | 'dub';

export function allanimeShareKey(showId: string, episode: number, kind: AllanimeKind): string {
	return `allanime:${showId}:${episode}:${kind}`;
}

export function parseAllanimeShareKey(shareKey: string): { showId: string; episode: number; kind: AllanimeKind } | null {
	const m = /^allanime:([A-Za-z0-9]+):(\d+):(sub|dub)$/.exec(shareKey);
	return m ? { showId: m[1], episode: Number(m[2]), kind: m[3] as AllanimeKind } : null;
}

function saved<T>(key: string, maxAge: number): T | undefined {
	const hit = getOrderCache(key);
	return hit && Date.now() - hit.at < maxAge ? (hit.value as T) : undefined;
}

/* ------------------------------------------------ log */

const LOG = join(tmpdir(), 'catalog-turnstile.log');

function log(msg: string): void {
	try {
		appendFileSync(LOG, `${new Date().toISOString()} [allanime] ${msg}\n`);
	} catch {
		/* the log is only a help */
	}
}

/* ------------------------------------------------ API */

/**
 * Why an ask has no answer: `check` = answered NEED_CAPTCHA, `not-done` = the check wasn't
 * finished on the computer, `turned-down` = the person ticked it and Cloudflare said no,
 * `refused` = still NEED_CAPTCHA with a token, `unreachable` = no usable answer at all.
 */
type Problem = '' | 'unsupported' | 'check' | 'not-done' | 'turned-down' | 'refused' | 'unreachable';

interface Answer<T> {
	data: T | null;
	problem: Problem;
	streamUrl?: string;
	/** "Too many requests": how many seconds it wants to be left alone. */
	waitFor?: number;
}

interface Captcha {
	token: string;
	provider: string;
}

/** Cookies the API sets, sent back like its own page would, so a passed check that it remembers counts. */
const cookies = new Map<string, string>();

async function ask<T>(query: string, variables: Record<string, unknown>, captcha?: Captcha): Promise<Answer<T>> {
	try {
		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
			'User-Agent': FALLBACK_UA,
			Origin: SITE,
			Referer: `${SITE}/`
		};
		if (cookies.size) headers.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
		const payload: Record<string, unknown> = { query, variables };
		if (captcha) payload.extensions = { captcha };

		const resp = await fetch(API, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(12_000) });
		for (const line of resp.headers.getSetCookie()) {
			const pair = /^([^=;\s]+)=([^;]*)/.exec(line);
			if (!pair) continue;
			if (!cookies.has(pair[1])) log(`the API set a cookie: ${pair[1]}`);
			cookies.set(pair[1], pair[2]);
		}
		if (!resp.ok) {
			const body = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
			log(`HTTP ${resp.status}${captcha ? ' (token sent)' : ''}: ${body}`);
			return { data: null, problem: 'unreachable' };
		}

		const json = (await resp.json()) as { data?: T; errors?: { message: string }[] };
		const errors = (json.errors ?? []).map((e) => e.message);
		if (errors.includes('AA_CRYPTO_MISSING')) {
			log('the API returned AA_CRYPTO_MISSING');
			return { data: null, problem: 'unsupported' };
		}
		if (errors.includes('NEED_CAPTCHA')) return { data: null, problem: 'check' };
		if (errors.length) log(`the API answered with errors${captcha ? ' (token sent)' : ''}: ${errors.join('; ').slice(0, 300)}`);
		const tooMany = errors.find((e) => /too many requests/i.test(e));
		if (tooMany) return { data: null, problem: 'unreachable', waitFor: Math.min(30, Number(/in (\d+) second/.exec(tooMany)?.[1]) || 10) };
		return json.data ? { data: json.data, problem: '' } : { data: null, problem: 'unreachable' };
	} catch (error) {
		log(`ask failed${captcha ? ' (token sent)' : ''}: ${error instanceof Error ? error.message : String(error)}`);
		return { data: null, problem: 'unreachable' };
	}
}

/** "Too many requests" (about eight in ten seconds): it's left alone until then, and for a minute after a second one in a row. */
let restUntil = 0;
let refusals = 0;

/** Searches and show details: never open the check. */
async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T | null> {
	for (let tries = 0; tries < 2; tries++) {
		if (refusals > 1 && Date.now() < restUntil) return null;
		await new Promise((rested) => setTimeout(rested, Math.max(0, restUntil - Date.now())));
		const answer = await ask<T>(query, variables);
		if (answer.waitFor) {
			// (Several asked at the same moment are refused together: that's once.)
			if (Date.now() >= restUntil) restUntil = Date.now() + (++refusals > 1 ? 60 : answer.waitFor) * 1000;
			continue;
		}
		if (answer.data) refusals = 0;
		if (answer.problem === 'check') log('a search or show ask was answered NEED_CAPTCHA; the check is only opened for an episode');
		return answer.data;
	}
	return null;
}

/* ------------------------------------------------ the check */

/** How long the person has to tick the box. */
const CHECK_WAIT = 2 * MINUTE;

let turn: Promise<unknown> = Promise.resolve();
let lastPassed = 0;

const since = (at: number) => `${Math.round((Date.now() - at) / 1000)} s`;

/**
 * An ask that may need the check. One window at a time, and one token per ask: asks that
 * arrive together wait their turn rather than share a token, which counts only once.
 */
async function askWithCheck<T>(
	what: string,
	query: string,
	variables: Record<string, unknown>,
	episodeUrl?: string
): Promise<Answer<T>> {
	const asked = Date.now();
	const first = await ask<T>(query, variables);
	if (first.problem !== 'check') {
		if (lastPassed && !first.problem) log(`${what}: answered without a token, ${since(lastPassed)} after the last passed check`);
		return first;
	}
	log(`${what}: check required${lastPassed ? `, ${since(lastPassed)} after the last passed check` : ''}`);

	if (!episodeUrl || readSettings().autoSolve !== '0') return first;

	const mine = turn.then(async (): Promise<Answer<T>> => {
		// A check passed while this ask waited its turn: see whether it still counts before asking the person again.
		if (lastPassed > asked) {
			const again = await ask<T>(query, variables);
			if (again.problem !== 'check') {
				log(`${what}: answered without its own token after another ask's check passed`);
				return again;
			}
			log(`${what}: check required again right after another ask's check passed`);
		}
		const result = await electronSolveTurnstile(episodeUrl || API, CHECK_WAIT, false);
		if (result.solved && result.episodeData) {
			lastPassed = Date.now();
			log(`${what}: episode sourceUrls captured directly from MKissa API`);
			return { data: result.episodeData as T, problem: '' };
		}
		if (result.solved && result.streamUrl) {
			lastPassed = Date.now();
			return { data: null, problem: '', streamUrl: result.streamUrl };
		}
		if (!result.solved || !result.token) {
			log(`${what}: the check was not finished (${result.error || 'no token'})`);
			return { data: null, problem: result.error?.startsWith('turned down') ? 'turned-down' : 'not-done' };
		}
		const checked = await ask<T>(query, variables, { token: result.token, provider: result.provider });
		if (checked.problem === 'check') {
			log(`${what}: token sent, answered NEED_CAPTCHA again: the token was refused`);
			return { data: null, problem: 'refused' };
		}
		if (!checked.problem) {
			lastPassed = Date.now();
			log(`${what}: token sent and accepted`);
		}
		return checked;
	});
	turn = mine.catch(() => null);
	return mine;
}

/* ------------------------------------------------ search */

/**
 * Everything the lists need, asked for with the search itself. It used to be a question more for each
 * entry found, some 40 a show, which is far past its limit: the first look at a show went without
 * AllAnime, or with half of it (2026-12-15).
 */
const SHOW_FIELDS = '_id name englishName nativeName altNames malId aniListId episodeCount availableEpisodesDetail airedStart type';
const SEARCH_QUERY = `query($search:SearchInput,$limit:Int,$page:Int,$translationType:VaildTranslationTypeEnumType!,$countryOrigin:VaildCountryOriginEnumType){shows(search:$search,limit:$limit,page:$page,translationType:$translationType,countryOrigin:$countryOrigin){edges{${SHOW_FIELDS}}}}`;

type Row = {
	_id: string; name: string; englishName?: string | null; nativeName?: string | null; altNames?: string[] | null;
	malId?: string | number | null; aniListId?: string | number | null; episodeCount?: string | number | null;
	availableEpisodesDetail?: { sub?: string[] | null; dub?: string[] | null } | null;
	airedStart?: { year: number; month?: number; date?: number } | null; type?: string;
};

/** Null when its episodes aren't in the answer as they should be. */
function detailsOf(row: Row): AllanimeDetails | null {
	const eps = row.availableEpisodesDetail;
	if (!eps || (eps.sub != null && !Array.isArray(eps.sub)) || (eps.dub != null && !Array.isArray(eps.dub))) return null;
	const numbers = (rows?: string[] | null) => [...new Set((rows ?? []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
	// (Its numbers come as text.)
	const number = (value: unknown) => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined);
	const subEpisodes = numbers(eps.sub);
	const dubEpisodes = numbers(eps.dub);
	// Its months count from 0. Taken as they are, a season that starts in January had no date at all, and
	// went missing from its show (2026-12-15).
	const { year, month = 0, date = 1 } = row.airedStart ?? { year: 0 };
	const names = [row.name, row.englishName, row.nativeName, ...(Array.isArray(row.altNames) ? row.altNames : [])];
	return {
		type: row.type || 'TV',
		start: year ? `${year}-${String(month + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}` : null,
		sub: subEpisodes.length, dub: dubEpisodes.length, subEpisodes, dubEpisodes,
		count: number(row.episodeCount) ?? 0,
		mal: number(row.malId), anilist: number(row.aniListId),
		english: row.englishName || undefined,
		names: names.filter((name): name is string => typeof name === 'string' && Boolean(name.trim()))
	};
}

// Title checks and Watch often request the same aliases concurrently.
const searches = new Map<string, Promise<AllanimeShow[]>>();

export function searchAllanime(query: string): Promise<AllanimeShow[]> {
	const key = 'allanime-search2|' + query.toLowerCase();
	const pending = searches.get(key);
	if (pending) return pending;
	const request = searchShows(query, key).finally(() => searches.delete(key));
	searches.set(key, request);
	return request;
}

async function searchShows(query: string, key: string): Promise<AllanimeShow[]> {
	const known = saved<AllanimeShow[]>(key, 24 * HOUR);
	if (known?.length) return known;

	const data = await graphql<{ shows: { edges: Row[] } }>(SEARCH_QUERY, {
		search: { allowAdult: false, allowUnknown: false, query },
		limit: 40,
		page: 1,
		translationType: 'sub',
		countryOrigin: 'ALL'
	});
	if (!Array.isArray(data?.shows?.edges)) {
		noteNoAnswer('AllAnime');
		return [];
	}
	const shows = data.shows.edges.flatMap((row): AllanimeShow[] => {
		const details = row?._id && row.name ? detailsOf(row) : null;
		return details ? [{ id: row._id, name: row.name, ...details }] : [];
	});
	if (shows.length !== data.shows.edges.length) noteNoAnswer('AllAnime');
	else if (shows.length) saveOrderCache(key, shows, Date.now());
	return shows;
}

/** What a search said about one that's wanted, for allanimeShowDetails. */
export function keepAllanimeDetails({ id, name, ...details }: AllanimeShow): void {
	if (details.sub || details.dub) saveOrderCache(`allanime-show2|${id}`, details, Date.now());
}

/* ------------------------------------------------ show details */

const SHOW_QUERY = `query($showId:String!){show(_id:$showId){${SHOW_FIELDS}}}`;

export async function allanimeShowDetails(showId: string): Promise<AllanimeDetails | null> {
	const key = `allanime-show2|${showId}`;
	const known = saved<AllanimeDetails>(key, 12 * HOUR);
	if (known && (known.sub > 0 || known.dub > 0)) return known;

	const data = await graphql<{ show: Row | null }>(SHOW_QUERY, { showId });
	const details = data?.show ? detailsOf(data.show) : null;
	if (!details) noteNoAnswer('AllAnime');
	else if (details.sub || details.dub) saveOrderCache(key, details, Date.now());
	return details;
}

/* ------------------------------------------------ episode sources */

const EPISODE_QUERY = `query($showId:String!,$translationType:VaildTranslationTypeEnumType!,$episodeString:String!){episode(showId:$showId,translationType:$translationType,episodeString:$episodeString){episodeString sourceUrls}}`;

interface SourceUrl {
	sourceUrl: string;
	sourceName: string;
	type: string;
	className: string;
	streamerId: string;
}

function decryptSourceUrl(enc: string): string {
	if (!enc.startsWith('--')) return enc;
	const hex = enc.slice(2);
	let out = '';
	for (let i = 0; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.substring(i, i + 2), 16) >> 3 ^ 56);
	return out;
}

async function resolveClockUrl(clockUrl: string, signal: AbortSignal): Promise<string | null> {
	try {
		const resp = await fetch(clockUrl, {
			headers: { 'User-Agent': FALLBACK_UA, Referer: `${SITE}/` },
			signal
		});
		if (!resp.ok) {
			log(`video link ask: HTTP ${resp.status} from ${clockUrl.slice(0, 120)}`);
			return null;
		}
		const json = await resp.json() as { links?: { link: string; hls?: boolean; mp4?: boolean; resolutionStr?: string }[] };
		if (!json.links?.length) {
			log(`video link ask: no links from ${clockUrl.slice(0, 120)}`);
			return null;
		}
		const hls = json.links.find((l) => l.hls) ?? json.links.find((l) => /\.m3u8/i.test(l.link)) ?? json.links[0];
		return hls?.link || null;
	} catch (error) {
		log(`video link ask failed for ${clockUrl.slice(0, 120)}: ${error instanceof Error ? error.message : String(error)}`);
		return null;
	}
}

/** A listed link can resolve to HTML or an expired file. Try each distinct native candidate once. */
async function* mediaCandidates(sources: SourceUrl[], signal: AbortSignal) {
	const links = sources.map(s => decryptSourceUrl(s.sourceUrl));
	for (const link of links) {
		if (!/allanime|clock|apivtwo/i.test(link) || /\.(m3u8|mp4)(?:[?#]|$)/i.test(link)) continue;
		const address = link.startsWith('http') ? link : link.startsWith('/') ? 'https://allanime.day' + link : 'https://' + link;
		if (signal.aborted) return;
		const url = await resolveClockUrl(address, signal);
		if (url) yield url;
	}
	for (const link of links) {
		if (/\.(m3u8|mp4)(?:[?#]|$)/i.test(link)) yield link.startsWith('http') ? link : 'https://' + link.replace(/^\/\//, '');
	}
}

/* ------------------------------------------------ stream */

/** What AllAnime's video servers expect to be asked with (no Origin header so direct MP4 CDNs accept GET/Range). */
export const ALLANIME_HEADERS = { 'User-Agent': FALLBACK_UA, Referer: 'https://mkissa.to/' };

/** The video's playlist, or why there is none (`why` is said in the player). */
export interface AllanimeFound {
	url: string;
	why: string;
}

const WHY: Record<Exclude<Problem, '' | 'check'>, string> = {
	unsupported: 'AllAnime declined the episode request (AA_CRYPTO_MISSING)',
	'not-done': "AllAnime's check wasn't ticked on the computer running Catalog",
	'turned-down': 'Cloudflare turned down the check on the computer running Catalog',
	refused: "AllAnime didn't accept the check; try again",
	unreachable: "AllAnime isn't answering right now"
};

/** A found video is kept 30 minutes, a real "nothing" 6 hours, an unfinished or refused check 2 minutes. */
const urlCache = new Map<string, { until: number; found: AllanimeFound }>();
const asking = new Map<string, Promise<AllanimeFound>>();

export function allanimeStream(shareKey: string, fresh = false, background = false): Promise<AllanimeFound> {
	const parsed = parseAllanimeShareKey(shareKey);
	if (!parsed) return Promise.resolve({ url: '', why: '' });
	const kept = urlCache.get(shareKey);
	if (kept && !fresh && Date.now() < kept.until) return Promise.resolve(kept.found);
	// A title check never opens or waits on a manual verification window.
	const interactive = !background && readSettings().autoSolve === '0';
	const requestKey = interactive ? 'manual:' + shareKey : shareKey;
	const under = asking.get(requestKey);
	if (under) return under;
	const keep = (found: AllanimeFound, time: number): AllanimeFound => {
		if (time) urlCache.set(shareKey, { until: Date.now() + time, found });
		else if (urlCache.get(shareKey) === kept) urlCache.delete(shareKey);
		return found;
	};
	const result = (async (): Promise<AllanimeFound> => {
		type EpData = { episode: { sourceUrls: SourceUrl[] } | null };
		const what = `${parsed.showId} episode ${parsed.episode} ${parsed.kind}`;
		const { data, problem, streamUrl } = await askWithCheck<EpData>(
			what,
			EPISODE_QUERY,
			{
				showId: parsed.showId,
				translationType: parsed.kind,
				episodeString: String(parsed.episode)
			},
			interactive ? `https://mkissa.to/anime/${parsed.showId}/p-${parsed.episode}-${parsed.kind}` : undefined
		);
		const autoCheck = problem === 'check' && readSettings().autoSolve !== '0';
		if (problem === 'unsupported' || autoCheck) {
			// The API needs crypto Catalog can't provide, or asked for a Turnstile check.
			// Load the MKissa page and let its JavaScript clear the check and make the
			// request; CDP intercepts the sourceUrls. Manual mode already handled the
			// check in askWithCheck above.
			const episodeUrl = `https://mkissa.to/anime/${parsed.showId}/p-${parsed.episode}-${parsed.kind}`;
			log(`${what}: trying browser fallback via MKissa page`);
			const timeout = background ? 45_000 : 60_000;
			const browserResult = await electronMovyFind(episodeUrl, AbortSignal.timeout(timeout), 'allanime');
			// Since December 2026 MKissa answers the episode API with an encrypted envelope
			// (`tobeparsed`). Its own page decrypts it and plays a media file in a player frame;
			// the video element's request names that file, which AllAnime's headers can fetch.
			if (browserResult.url) {
				const deadline = AbortSignal.timeout(9000);
				const playerUrl = browserResult.url;
				const readable = /\.m3u8(?:[?#]|$)/i.test(playerUrl)
					? await readablePlaylist(playerUrl, ALLANIME_HEADERS, deadline)
					: await readableMp4(playerUrl, { ...ALLANIME_HEADERS, Range: 'bytes=0-2047' }, deadline);
				if (readable) {
					trustVideoHost(playerUrl, 'allanime');
					log(`${what}: browser player URL is readable`);
					return keep({ url: playerUrl, why: '' }, 30 * MINUTE);
				}
				log(`${what}: browser player URL was not readable (${playerUrl.slice(0, 140)})`);
			}
			if (browserResult.sources?.length) {
				const tried = new Set<string>();
				const deadline = AbortSignal.timeout(9000);
				for await (const url of mediaCandidates(browserResult.sources as SourceUrl[], deadline)) {
					if (deadline.aborted) break;
					if (tried.has(url)) continue;
					tried.add(url);
					const readable = /\.m3u8(?:[?#]|$)/i.test(url)
						? await readablePlaylist(url, ALLANIME_HEADERS, deadline)
						: await readableMp4(url, ALLANIME_HEADERS, deadline);
					if (!readable) continue;
					trustVideoHost(url, 'allanime');
					log(`${what}: browser fallback found a working stream`);
					return keep({ url, why: '' }, 30 * MINUTE);
				}
				log(`${what}: browser fallback found ${browserResult.sources.length} sources but none readable`);
				return keep({ url: '', why: tried.size ? 'Video unavailable' : 'No native video link' }, 0);
			}
			log(`${what}: browser fallback returned no sources (${browserResult.error || 'unknown'}${browserResult.url ? ', player URL unreadable' : ''})`);
			if (browserResult.error === 'not in Electron') return keep({ url: '', why: WHY.unsupported }, 0);
			if (browserResult.url) return keep({ url: '', why: 'Video unavailable' }, 2 * MINUTE);
			return keep({ url: '', why: WHY.unsupported }, 2 * MINUTE);
		}
		if (problem === 'check') return keep({ url: '', why: 'verification-required' }, 0);
		if (problem === 'not-done' || problem === 'turned-down' || problem === 'refused') return keep({ url: '', why: WHY[problem] }, 2 * MINUTE);
		if (problem) return keep({ url: '', why: WHY.unreachable }, 0);
		const sources = data?.episode?.sourceUrls ?? [];
		if (streamUrl || sources.length) {
			const tried = new Set<string>();
			const deadline = AbortSignal.timeout(9000);
			const candidates = streamUrl ? [streamUrl] : mediaCandidates(sources, deadline);
			for await (const url of candidates) {
				if (deadline.aborted) break;
				if (tried.has(url)) continue;
				tried.add(url);
				const readable = /\.m3u8(?:[?#]|$)/i.test(url)
					? await readablePlaylist(url, ALLANIME_HEADERS, deadline)
					: await readableMp4(url, ALLANIME_HEADERS, deadline);
				if (!readable) continue;
				trustVideoHost(url, 'allanime');
				return keep({ url, why: '' }, 30 * MINUTE);
			}
			return keep({ url: '', why: tried.size ? 'Video unavailable' : 'No native video link' }, 0);
		}
		if (!data?.episode) return keep({ url: '', why: WHY.unreachable }, 0);
		noteSourceAnswer('AllAnime', { type: 'tv', id: 0, season: 0, episode: 0 }, false);
		return keep({ url: '', why: 'AllAnime has nothing for this right now' }, 6 * 60 * MINUTE);
	})().finally(() => asking.delete(requestKey));
	asking.set(requestKey, result);
	return result;
}

/** Check an actual episode, including its opening media, before reporting it as playable. */
export async function checkAllanime(files: FileOption[]) {
	const keys = [...new Set(files.map(f => f.shareKey).filter((key): key is string => !!key && !!parseAllanimeShareKey(key)))];
	for (const key of keys) {
		const found = await allanimeStream(key, false, true);
		if (found.url) return 'yes';
		if (found.why === WHY.unsupported) return 'Cloudflare check failed';
		if (found.why === 'verification-required') return 'verification required';
	}
	return 'video unavailable';
}

/* ------------------------------------------------ copies */

export function allanimeCopies(showId: string, episode: number, has: { sub: boolean; dub: boolean }): FileOption[] {
	const list: FileOption[] = [];
	if (has.sub) {
		list.push({
			fid: -20,
			quality: '1080p',
			name: 'AllAnime · Japanese audio',
			size: '',
			source: 'AllAnime',
			audio: 'Japanese',
			burnedIn: true,
			shareKey: allanimeShareKey(showId, episode, 'sub')
		});
	}
	if (has.dub) {
		list.push({
			fid: -21,
			quality: '1080p',
			name: 'AllAnime · English dub',
			size: '',
			source: 'AllAnime',
			audio: 'English',
			shareKey: allanimeShareKey(showId, episode, 'dub')
		});
	}
	return list;
}
