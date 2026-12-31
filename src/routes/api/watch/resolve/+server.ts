import { nativeCopy, youtubeCopy } from '$lib/sourceFallback';
import { json, error } from '@sveltejs/kit';
import { selectedTmdbId } from '$lib/watchType';
import { refusedLately, urgently } from '$lib/server/siteRefusals';
import {
	searchShowbox,
	getFebboxLink,
	extractShareKey,
	listEpisodes,
	listMovieFiles,
	getStreamUrl,
	deadShowboxFile,
	FebboxRefused,
	bestMatch,
	isBadCompanionMatch,
	resolveSlugId,
	type ShowboxAsk
} from '$lib/server/showbox';
import { ambiguousRelease } from '$lib/server/seriesIdentity';
import { bestCopy, siteOf, toMeasure, WEAK_MBPS } from '$lib/copyChoice';
import { choosingFor, lastCopyOf } from '$lib/server/likelyCopy';
import { expandedSeriesName, releaseParts, filmHit } from '$lib/release';
import { readSettings } from '$lib/server/settings';
import { febboxAccountsName } from '$lib/server/febboxAccounts';
import {
	findEntryByTitle,
	findEntryByTmdb,
	findShow,
	getSavedShowboxMatch,
	getWatchProgress,
	saveShowboxMatch,
	forgetShowboxMatch,
	libraryPlace,
	whereLeft,
	progressIdentityForRelease,
	savedEpisodeCopy,
	upNextEpisodeShare,
	libraryProgressTmdbId
} from '$lib/server/db/queries';
import { freshenProgress } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { isAfter, type Place } from '$lib/progress';
import { filmOnlyInCinemas } from '$lib/server/metadata/cinemas';
import { isFourK, movieCopyKey, movieCut, movieWarning, savedMovieCut } from '$lib/watch';
import { fetchAlternativeTitles, tmdbGet } from '$lib/server/metadata/tmdb';
import { fetchRomajiTitle } from '$lib/server/metadata/anilist';
import { combineEpisodes, discoverEpisodes, tmdbShow, unasked, unaskedSetup, type EpisodeList, type ListedEpisode } from '$lib/server/combinedEpisodes';
import { aniwaveFilm, hianimeFilm, kaaFilm, anipmFilm, animesugeFilm } from '$lib/server/sources';
import { filmCopiesOfShow } from '$lib/server/sources/specials';
import { aniwaveStream, parseAniwaveShareKey } from '$lib/server/sources/aniwave';
import { sourceHas, sourceHasNot } from '$lib/server/sourceAnswers';
import { confirmedVidfast, parseVidfastShareKey, vidfastStream } from '$lib/server/sources/vidfast';
import { confirmedRive, riveStream } from '$lib/server/sources/rive';
import { confirmedVixsrc, vixsrcStream } from '$lib/server/sources/vixsrc';
import { confirmedHydrahd, hydrahdStream } from '$lib/server/sources/hydrahd';
import { vidriftCopyBroken, vidriftStream } from '$lib/server/sources/vidrift';
import { movyStream } from '$lib/server/sources/movy';
import { movyDubCopy, parseMovyShareKey } from '$lib/server/sources/movy';
import { audioLanguage, audioLanguageName, dubLanguage, languagePrefs, subtitleLanguageName } from '$lib/server/audioLanguage';
import type { FileOption } from '$lib/server/showbox';
import { nyaaCopy, nyaaOn } from '$lib/server/sources/nyaa';
import { xumoFilm, withXumo } from '$lib/server/sources/xumo';
import { tubiFilm, withTubi } from '$lib/server/sources/tubi';
import { plexFilm, withPlex } from '$lib/server/sources/plex';
import { plutoFilm, withPluto } from '$lib/server/sources/pluto';
import { officialMovies } from '$lib/server/sources/official';
import { archiveMovies } from '$lib/server/sources/archive';
import { uploadsLast } from '$lib/archiveMatch';
import { discoveredFilmCopies } from '$lib/server/sources/freeFilms';
import { locFilm } from '$lib/server/sources/libraryOfCongress';
import { nfbFilm } from '$lib/server/sources/nfb';
import { arteFilm } from '$lib/server/sources/arte';
import { animeggFilm } from '$lib/server/sources/animegg';
import { filmFacts } from '$lib/server/filmFacts';
import { isAnimeFilm } from '$lib/server/animeFilm';
import { ensureMinutes, keptMinutes, keptSharpness, measureAhead } from '$lib/server/copySharpness';
import { downloadLikelyAhead, neverAhead, readyShowboxStart, stopLikelyAhead } from '$lib/server/downloadAheadAsk';
import { streamLink } from '$lib/server/streamLink';
import { atMost } from '$lib/server/atMost';
import { ResolveTiming, timed } from '$lib/server/resolveTiming';
import type { RequestHandler } from './$types';

/**
 * A film's cuts by length: an explicitly named Extended file is longer than the theatrical
 * runtime; a provider-named copy (just "Movy") whose measured length matches a named cut, or
 * TMDB's runtime, gets that cut too. This is what lets the movie page's cut picker offer
 * Theatrical as well as Showbox's Extended files (owner, 2026-12-16).
 */
function applyLengthCuts(files: { fid: number; shareKey?: string; name?: string; cut?: string }[], runtimeMinutes: number): void {
	const labelled = new Map<string, number[]>();
	for (const f of files) {
		const label = movieCut(f.name ?? '');
		if (!label) continue;
		f.cut = label;
		const minutes = keptMinutes(movieCopyKey(f));
		if (minutes) labelled.set(label, [...(labelled.get(label) ?? []), minutes]);
	}
	for (const f of files) {
		if (movieCut(f.name ?? '')) continue;
		const minutes = keptMinutes(movieCopyKey(f));
		if (!minutes) continue;
		let inferred = '';
		for (const [label, lengths] of labelled) {
			if (lengths.some((len) => Math.abs(len - minutes) <= Math.max(3, len * 0.02))) {
				inferred = label;
				break;
			}
		}
		if (!inferred && runtimeMinutes > 0 && Math.abs(minutes - runtimeMinutes) <= Math.max(3, runtimeMinutes * 0.03)) inferred = 'Theatrical';
		if (inferred) f.cut = inferred;
	}
	// A film with any known cut has no "unspecified" copies in the UI: a copy without its own
	// release tag and without a matching measured length is the ordinary theatrical version.
	const hasCut = files.some((f) => Boolean(movieCut(f.name ?? '') || f.cut));
	if (hasCut) {
		for (const f of files) {
			const explicit = movieCut(f.name ?? '');
			if (explicit) f.cut = explicit;
			else if (!f.cut) f.cut = 'Theatrical';
		}
	}
}

/**
 * How long Watch waits for Showbox altogether before another source plays, and when that source is got ready. Its
 * search, its Cloudflare check, the title's other names, its link and Febbox's list each had their own limit and came
 * one after another, before any other source was asked: over a minute of loading (Chernobyl, report 348, 2026-12-27).
 * What was left unfinished goes on and is kept, and the player adds Showbox's files when it asks again.
 */
const SHOWBOX_WAIT = 12_000;
const STAND_IN_AFTER = 6000;
/** Seconds until the player asks again for what Showbox was too slow with. */
const ASK_AGAIN = 15;
const LATE = Symbol('late');

/**
 * A Showbox folder listing, or how long until Febbox will list again. Febbox's host refuses
 * listings for a while after too many (febboxList.ts); that's "busy", never "no files" — taking it
 * for "no files" is what made Spider-Man: Brand New Day's Showbox files vanish and stay gone.
 */
async function listing<T>(asked: Promise<T | typeof LATE>): Promise<{ value: T } | { busy: number }> {
	try {
		const value = await asked;
		return value === LATE ? { busy: ASK_AGAIN } : { value };
	} catch (e) {
		if (e instanceof FebboxRefused) return { busy: Math.max(5, e.retryInSeconds) };
		throw e;
	}
}

/** TMDB's poster for a film, for one only another source has (no Showbox poster). */
async function tmdbFilmPoster(title: string, year: string): Promise<string | null> {
	const found = await tmdbGet<{ results: { title?: string; release_date?: string; poster_path?: string | null }[] }>('/search/movie', {
		query: title,
		...(year ? { year } : {})
	});
	// The one named exactly that: TMDB's top hit for one Re:Zero film can be the other.
	const film = filmHit(found?.results ?? [], title, year);
	const path = film?.poster_path;
	return path ? `https://image.tmdb.org/t/p/w342${path}` : null;
}

/** A film's TMDB id: the one named exactly that (in that year, when known), else TMDB's top hit. */
async function tmdbFilmId(title: string, year: string): Promise<number | null> {
	type Found = { results: { id: number; title?: string; release_date?: string }[] };
	const found = await tmdbGet<Found>('/search/movie', { query: title, ...(year ? { year } : {}) });
	const film = filmHit(found?.results ?? [], title, year);
	return film?.id ?? null;
}

/** 7Movies' and Movy's copies of a film, which play alongside (or instead of) Showbox's. */
async function filmCopies(title: string, year: string, knownId: number): Promise<FileOption[]> {
	const id = knownId || await tmdbFilmId(title, year).catch(() => null);
	const archive = archiveMovies(title, year);
	if (!id) return archive;
	const what = { type: 'movie' as const, id, season: 0, episode: 0 };
	// (Not a source's that said lately it hasn't got the film: picked, it failed at once.)
	// Nyaa's copy last, for an anime film, when it's turned on (sources/nyaa.ts).
	// Xumo Play, Plex, and Pluto TV free copies, when matched by name and year.
	const facts = filmFacts(id, title, year);
	const ownPlayer = (look: typeof nfbFilm) => Promise.race([
		facts.then((film) => look(film)).catch(() => []),
		new Promise<FileOption[]>((r) => setTimeout(() => r([]), 5000))
	]);
	const [official, discovered, anime, xumo, tubi, plex, pluto, nfb, arte] = await Promise.all([
		officialMovies(title, year, id),
		discoveredFilmCopies(id, title, year).catch(() => []),
		Promise.race([isAnimeFilm(title, year).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 3000))]),
		xumoFilm(title, year),
		tubiFilm(title, year),
		plexFilm(title, year),
		plutoFilm(title, year),
		ownPlayer(nfbFilm),
		ownPlayer(arteFilm)
	]);
	const animeCopies = anime
		? (
				await Promise.race([
					Promise.all([
						hianimeFilm(title, year).catch(() => null),
						kaaFilm(title, year).catch(() => null),
						anipmFilm(title, year).catch(() => null),
						animeggFilm(title, year).catch(() => []),
						animesugeFilm(title, year).catch(() => null)
						// Aniwave disabled while aniwaves.ru is down/parked — keep aniwaveFilm for later.
						// aniwaveFilm(title, year).catch(() => null)
					]).then((lists) => lists.flatMap((l) => l ?? [])),
					new Promise<FileOption[]>((r) => setTimeout(() => r([]), 6000))
				])
			)
		: [];
	// Found with its show's specials (sources/specials.ts): the very film, where a search by its name may
	// find nothing, or the first of two (Gintama's Love Incense Arc). So those sites aren't believed besides.
	const ofShow = filmCopiesOfShow(id);
	const besides = (found: FileOption[]) => found.filter((f) => !ofShow.some((other) => other.source === f.source));
	const freeCopies = withPluto(withPlex(withTubi(withXumo(unasked(what), xumo), tubi), plex), pluto);
	const verified = discovered.filter(f => ![...official, ...archive].some(other => other.shareKey === f.shareKey || (other.source === 'Internet Archive' && other.source === f.source)));
	// Archive uploads are the last resort: they are user uploads (often slow, small or the wrong
	// transfer), so a real source's copy comes first. (uploadsLast() puts all of them there; Fight Club started on
	// one in 480p, report 340, 2026-12-27.) NFB and ARTE are proper publishers' copies;
	// the Library of Congress's scans are next after the official lists.
	return [...official, ...locFilm(id), ...verified, ...ofShow, ...besides(animeCopies), ...freeCopies, ...nfb, ...arte, ...archive, ...(anime && nyaaOn() ? nyaaCopy(what) : [])];
}

/**
 * The other sources' copies of a film, asked once at a time per title: a film's page preview and
 * the player opening while it is still going share the same lookups. (The film itself can start
 * on Showbox's copy without waiting for the slower free sites; see `pendingMovieExtras` below.)
 */
const filmExtraAsks = new Map<string, Promise<FileOption[]>>();
function filmExtras(title: string, year: string, knownId: number): Promise<FileOption[]> {
	// (The key includes the debrid/addon/Nyaa setup: changing one in Settings shows at once.)
	const key = `${title.toLowerCase()}|${year}|${knownId}|${unaskedSetup()}`;
	const running = filmExtraAsks.get(key);
	if (running) return running;
	const work = filmCopies(title, year, knownId).catch(() => []).finally(() => {
		// (Kept a moment so a preview's answer and the player's own ask share it.)
		setTimeout(() => { if (filmExtraAsks.get(key) === work) filmExtraAsks.delete(key); }, 30_000).unref?.();
	});
	filmExtraAsks.set(key, work);
	return work;
}

async function findOnShowbox(title: string, type: string, year: string, watcher?: ShowboxAsk) {
	const results = await searchShowbox(title, watcher);
	if (!results.length) return null;
	return bestMatch(results, title, type, year, await ambiguousRelease(title, type, year));
}

/**
 * Not on Showbox at all: a show other sources have (7Movies; Aniwave for anime). Same
 * one-list-per-show numbering as everything else. Null when no source has it.
 */
async function fromOtherSources(title: string, year: string, timing?: ResolveTiming, selectedId = 0) {
	const seasonPart = title.match(/\s+(season|s)\s*(\d+)\s*$/i);
	const base = seasonPart ? title.replace(/\s+(season|s)\s*\d+\s*$/i, '').trim() : title;
	// A later season's year isn't the year the show started.
	const showYear = seasonPart ? '' : year;
	const show = await timed(timing, 'fallback-tmdb-show', () => tmdbShow(base, showYear, selectedId));
	if (!show) return null;
	const episodes = await timed(timing, 'combined-episodes', () =>
		combineEpisodes({ seasons: [], episodes: [], qualities: [] }, base, 0, showYear, timing,
			selectedId ? discoverEpisodes(base, showYear, 0, timing, selectedId) : undefined));
	if (!episodes.episodes.some((e) => e.available !== false && (e.files.length || e.vidfastCandidate))) return null;
	return { title: base, episodes, startSeason: seasonPart ? Number(seasonPart[2]) : 0 };
}

interface ResolveCache {
	match: { id: number; title: string; type: string; slug?: string; posterUrl?: string };
	shareKey: string;
	episodes?: unknown;
	files?: unknown[];
	startSeason: number;
	time: number;
	/** unaskedSetup() when it was made. */
	setup: string;
}
const resolveCache = new Map<string, ResolveCache>();
const RESOLVE_TTL = 30 * 60 * 1000;
const completingResumes = new Map<string, Promise<ResolveCache>>();
/** Films whose Showbox copy answered first: the full list of other sources is still being put together. */
const completingMovies = new Map<string, Promise<ResolveCache>>();

/** The title other sources' links were last warmed for. */
let warming = '';
// Only the latest title can change the speculative download. Other screens can
// still reuse its links and measurements, and playback owns its own download.
let warmRequest = 0;
let warmingFilm = 0;

function warmFilmLinks(title: string, year: string, tmdb: number, wanted: () => boolean, refresh: () => void): void {
	void (tmdb > 0 && Number.isSafeInteger(tmdb) ? Promise.resolve(tmdb) : tmdbFilmId(title, year)).then(id => {
		if (!id || !wanted()) return;
		// Each source shares in-flight requests and caches its own links. Caching the
		// promises here too would prevent a retry after a cancelled or timed-out lookup.
		warmingFilm = id;
		const sameFilm = () => warmingFilm === id;
		const what = { type: 'movie' as const, id };
		const links: Promise<unknown>[] = [];
		if (!sourceHasNot('7Movies', what)) links.push(vidriftStream(`vidrift:movie:${id}:0:0:avc`));
		if (!sourceHasNot('Movy', what)) links.push(movyStream(`movy:movie:${id}:0:0`, false, { start: sameFilm, keep: sameFilm }));
		if (!sourceHasNot('Vidfast', what)) links.push(vidfastStream(`vidfast:movie:${id}:0:0`));
		if (!sourceHasNot('Rive', what)) links.push(riveStream(`rive:movie:${id}:0:0`));
		if (!sourceHasNot('Vixsrc', what)) links.push(vixsrcStream(`vixsrc:movie:${id}:0:0`));
		if (!sourceHasNot('HydraHD', what)) links.push(hydrahdStream(`hydrahd:movie:${id}:0:0`));
		for (const link of links) void link.then(() => { if (wanted()) refresh(); }).catch(() => {});
	}).catch(() => {});
}

/**
 * An episode Showbox doesn't have: 7Movies' and Movy's links are looked up now, as checks that make way for anything
 * about to play. Movy takes 15–20 s on its own: SVU S28E3, on Movy before 7Movies had it, took 25 s to start.
 */
function warmEpisodeLinks(title: string, files: FileOption[]): void {
	// (Called off once another title is warmed: the TV's highlight passing over shows doesn't queue Movy's searches up.)
	warming = title;
	const stillWanted = () => warming === title;
	for (const { source, shareKey } of files) {
		if (!shareKey) continue;
		if (source === '7Movies') vidriftStream(shareKey).catch(() => null);
		else if (source === 'Movy') movyStream(shareKey, false, { start: stillWanted, keep: stillWanted }).catch(() => null);
		else if (source === 'Vidfast') vidfastStream(shareKey).catch(() => null);
		else if (source === 'Rive') riveStream(shareKey).catch(() => null);
		else if (source === 'Vixsrc') vixsrcStream(shareKey).catch(() => null);
	}
}

/**
 * The copy that will most likely play, got ready while the rest of the lookup and the player's own steps go on:
 * Showbox's link (its playlists too, for the computer's own player), or another source's first minutes
 * (downloadAheadAsk.ts). Play then picks up what's already on its way, about 2 s sooner. A wrong guess costs one
 * extra lookup and nothing else.
 */
function getReady(file: FileOption | null, share: string, here: boolean, movie = false): void {
	// (Not a paid copy, a torrent, an add-on, a site that only lets its own player watch it, or a YouTube
	// copy: only once they're picked. Prefetching is for the free sources that stream straight from their site.)
	if (file?.source && file.shareKey && !file.pendingLink && !youtubeCopy(file) && !neverAhead(file.shareKey)) {
		return downloadLikelyAhead(file.shareKey, file.fid, movie);
	}
	stopLikelyAhead();
	const { febboxToken } = readSettings();
	const folder = file?.shareKey ?? share;
	if (!file || file.source || !febboxToken || !folder) return;
	if (here) readyShowboxStart(folder, file.fid, isFourK(file) ? 1080 : undefined);
	else getStreamUrl(folder, file.fid, febboxToken).catch(() => {});
}

const plays = (episode?: ListedEpisode) => Boolean(episode && episode.available !== false && episode.files.length);

type InLibrary = () => ReturnType<typeof findShow>;
const samePlace = (a: Place, b: Place) => a.season === b.season && a.episode === b.episode;

/**
 * Where a show goes on: at the episode asked for, else where this profile left it, else (never played here) where its library
 * says it is, if there is such an episode. That one seen to the end: the next one that plays. None after it: from the start
 * again when the show's marked completed, else the next there is (not out yet: the player says when it airs), else that one
 * once more. Null: from the start.
 */
function goesOnAt(episodes: ListedEpisode[], title: string, asked: Place, inLibrary: InLibrary): Place | null {
	if (asked.episode > 0) return asked;
	const entry = inLibrary();
	const listed = (at: ReturnType<typeof libraryPlace>) => (at && episodes.some((one) => samePlace(one, at)) ? at : null);
	const left = whereLeft(title) ?? listed(libraryPlace(entry));
	if (!left?.done) return left;
	const later = episodes.filter((one) => one.season > 0 && isAfter(one, left));
	return later.find(plays) ?? (entry?.status === 'completed' ? null : later[0] ?? left);
}

/** The episode the player opens on (none when nothing here plays it), and its place in the show. */
function opensOn(episodes: ListedEpisode[], title: string, startSeason: number, asked: Place, inLibrary: InLibrary): { at: Place | null; episode?: ListedEpisode } {
	const on = goesOnAt(episodes, title, asked, inLibrary);
	if (on) {
		const found = episodes.find((one) => one.season === on.season && one.episode === on.episode);
		return { at: { season: on.season, episode: on.episode }, episode: plays(found) ? found : undefined };
	}
	const playable = episodes.filter(plays);
	// The season Showbox's entry starts at, else the first episode, specials aside.
	const first = playable.find((e) => startSeason > 0 && e.season === startSeason) ?? playable.find((e) => e.season > 0) ?? playable[0];
	// Only unverified embed copies for the first episode, but the official channel has later ones
	// (Rotten Mango's YouTube starts at S4E18): a fresh start begins where the official copies do.
	const guessOnly = !startSeason && first?.files.every((f) => f.source === 'Movy' || f.source === '7Movies');
	const official = guessOnly ? playable.find((e) => e.season > 0 && e.files.some((f) => f.shareKey?.startsWith('channel:'))) : undefined;
	const episode = official ?? first;
	return { at: episode ? { season: episode.season, episode: episode.episode } : null, episode };
}

/**
 * Lookups of one title wait for each other: a Watch button pointed at starts one (src/lib/watch.ts
 * warmUpTitle), and the player's own, a moment later, then gets its answer from what that one
 * kept instead of doing the same Showbox search and Febbox listing a second time beside it.
 */
const lookingUp = new Map<string, Promise<unknown>>();
/**
 * Told when Watch is pressed while a film's page is still being answered: that answer waits up to 12 s for how long each
 * copy runs, and the player waited behind it (4.17.0 to 4.19.1; a friend's Angel's Egg "took forever", 2026-12-25).
 */
const watchPressed = new Map<string, AbortController>();
/** The page's preview lookups by key, so Watch can open at once instead of waiting behind one. */
const previewLookups = new Map<string, Promise<unknown>>();

export const GET: RequestHandler = async (event) => {
	const params = event.url.searchParams;
	// A label may carry its year ("Spider-Man (2002)") or leave it beside it: one title, one queue and one preview.
	const parts = releaseParts(params.get('title') ?? '', params.get('year') ?? '');
	const key = `${parts.title.trim().toLowerCase()}:${params.get('type') ?? ''}:${parts.year || ''}`;
	const request = params.get('warm') === '1' || params.get('playing') === '1' ? ++warmRequest : 0;
	if (request && params.get('type') !== 'movie') warmingFilm = 0;
	if (request && params.get('playing') !== '1') stopLikelyAhead();
	const before = lookingUp.get(key);
	const pressed = new AbortController();
	const preview = params.get('preview') === '1';
	if (preview) {
		// A newer preview takes over from an older one still waiting.
		watchPressed.get(key)?.abort();
		watchPressed.set(key, pressed);
	} else watchPressed.get(key)?.abort();
	const timing = params.get('timing') === '1' ? new ResolveTiming() : undefined;
	// Watch opening the player doesn't wait behind the page's preview: the preview is called off
	// above and the player takes over (source lookups in flight are shared).
	const independent = !preview && params.get('playing') === '1' && before && previewLookups.get(key) === before;
	const queue = independent ? undefined : before;
	const queued = queue && timing?.begin('queue');
	// (Behind a Watch button's own lookup for a while at most: one that hangs isn't worth waiting for.)
	const playingNow = params.get('playing') === '1';
	const showboxBy = playingNow ? Date.now() + SHOWBOX_WAIT : undefined;
	const turn = queue && playingNow ? atMost(SHOWBOX_WAIT, queue) : queue ?? Promise.resolve();
	const mine = turn.catch(() => {}).then(() => {
		queued?.();
		// Watch (and a Watch button rested on): its Showbox pages go before background checks.
		return urgently(() => lookUp(event.url, request, timing, pressed.signal, showboxBy));
	});
	lookingUp.set(key, mine);
	if (preview) previewLookups.set(key, mine);
	let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
	try {
		const response = await Promise.race([
			mine,
			new Promise<'timeout'>((resolve) => {
				timeoutTimer = setTimeout(() => resolve('timeout'), 75_000);
				timeoutTimer.unref?.();
			})
		]);
		if (typeof response === 'string') {
			// Do not leave a stuck lookup in the queue: a Retry must be able to start fresh.
			void mine.catch(() => {});
			return json({ error: 'timeout' }, { status: 504 });
		}
		if (timing) response.headers.set('Server-Timing', timing.header());
		return response;
	} finally {
		clearTimeout(timeoutTimer);
		if (lookingUp.get(key) === mine) lookingUp.delete(key);
		if (previewLookups.get(key) === mine) previewLookups.delete(key);
		if (watchPressed.get(key) === pressed) watchPressed.delete(key);
	}
};

async function lookUp(url: URL, request: number, timing: ResolveTiming | undefined, pressed: AbortSignal, showboxBy = Date.now() + SHOWBOX_WAIT): Promise<Response> {
	const { title, year } = releaseParts(url.searchParams.get('title') ?? '', url.searchParams.get('year') ?? '');
	const type = url.searchParams.get('type') ?? '';
	// For series the player picks the episode itself, then asks for that stream.
	const skipEpisodeStream = url.searchParams.get('nostream') === '1';
	// The player (or a Watch button pointed at) wants the likely episode's link started.
	const warm = skipEpisodeStream && url.searchParams.get('warm') === '1';
	// Asked by Catalog's own window, not a TV or a phone (streamLink.ts `ahead`).
	const here = url.searchParams.get('ahead') === '1';
	const asked: Place = { season: Number(url.searchParams.get('resume_s') ?? -1), episode: Number(url.searchParams.get('resume_e') ?? 0) };

	if (!title) return error(400, 'Missing title');
	const selectedId = selectedTmdbId(type, url.searchParams.get('tmdb'));
	const libraryId = libraryProgressTmdbId(title, type, year);
	const prior = progressIdentityForRelease(title, type, year, selectedId || libraryId);
	const progress = selectedId && prior?.tmdbId && prior.tmdbId !== selectedId ? null : prior;
	const knownId = selectedId || prior?.tmdbId || libraryId;
	// Start alongside the source lookups so a cold release-date request has time to finish.
	const releaseCheck = type === 'movie' && knownId ? filmOnlyInCinemas(knownId).catch(() => null) : null;
	const playing = url.searchParams.get('playing') === '1';
	// Only the title page explicitly opts out of a stream in a movie response.
	const preview = warm && !playing && url.searchParams.get('preview') === '1';
	const wanted = () => warm && request === warmRequest;
	let refreshMovie: (() => void) | undefined;
	if (wanted() && type === 'movie') warmFilmLinks(title, year, knownId, wanted, () => refreshMovie?.());

	// Where the show was left, on the person's other computers too: asked for alongside, and waited for before an episode is chosen.
	const placesHere = playing && type === 'tv' && asked.episode <= 0 ? freshenProgress(currentProfile()) : undefined;
	const inLibrary = () => findShow(knownId, title, year);

	const dated = await timed(timing, 'release-identity', () => ambiguousRelease(title, type, year));
	/** The name this profile's places in it are kept under. */
	const watchTitle = progress?.title ?? (dated ? `${title} (${year})` : title);
	/*
	 * Showbox's copies come first, and one of them is enough to start on while the other sources are asked. Not when
	 * the show was last watched on another source, or on a weak copy of Showbox's (unless it goes on on that very copy);
	 * when there may be a dub in Catalog's language elsewhere; or when nobody is signed in to Febbox. Then all of them
	 * are waited for, and the sharpest plays: Bleach, left on AnimeSuge, came back on Showbox's copy (a friend,
	 * 2026-12-22).
	 */
	const last = type === 'tv' ? lastCopyOf(title, year, knownId, dated) : null;
	const goesOnIt = last && (asked.episode > 0 ? last.season === asked.season && last.episode === asked.episode : !last.finished);
	const showboxWillDo = url.searchParams.get('whole') !== '1' && Boolean(readSettings().febboxToken) &&
		(last ? !siteOf(last) && (goesOnIt || (last.mbps ?? WEAK_MBPS) >= WEAK_MBPS) : dubLanguage() === 'en');
	const choosing = (kind: string) => choosingFor(title, kind, year, { id: knownId, last, dub: url.searchParams.get('dub') === '1' });
	const askedHow = choosing(type);
	askedHow.catch(() => {});
	/** Starts the film's likely Showbox link (and the computer's download ahead) as soon as its files are listed. */
	const readyMovie = (files: FileOption[], share: string) => {
		if (!wanted() || !share || !files.length) return;
		void askedHow.then((rule) => {
			if (!wanted()) return;
			const own = files.filter((f) => !f.source && nativeCopy(f));
			const pick = own.length ? bestCopy(own, rule(own)) ?? own[0] : null;
			if (pick) getReady(pick, share, here, true);
		}).catch(() => {});
	};
	const cacheKey = `${title.toLowerCase()}:${type}:${year}${dated ? ':dated' : ''}`;
	const runtimeKey = selectedId ? `${cacheKey}:selected:${selectedId}` : knownId ? `${cacheKey}:tmdb:${knownId}` : cacheKey;
	const cached = resolveCache.get(runtimeKey);
	const setup = unaskedSetup();
	const continuationKey = JSON.stringify([runtimeKey, setup, currentProfile()]);
	const completing = url.searchParams.get('resume_finish') === '1'
		? completingResumes.get(continuationKey) ?? completingMovies.get(continuationKey)
		: undefined;
	const reuse = completing ? await timed(timing, 'resume-completion', () => completing) :
		cached && Date.now() - cached.time < RESOLVE_TTL && cached.setup === setup ? cached : undefined;
	const resumeCopy = !reuse && warm && type === 'tv' && url.searchParams.get('resume_fast') === '1' &&
		Number.isSafeInteger(asked.season) && asked.season > 0 && Number.isSafeInteger(asked.episode) && asked.episode > 0 &&
		readSettings().febboxToken
		? (progress && savedEpisodeCopy(progress.title, year, asked.season, asked.episode)) ??
			(showboxWillDo ? upNextEpisodeShare(title, year, asked.season, asked.episode, knownId, dated) : undefined)
		: undefined;
	let matchTitle = '';
	let matchId = 0;
	let matchType = '';
	let matchPosterUrl: string | undefined;
	let shareKey = '';
	let episodeData: unknown | undefined;
	let movieFileList: unknown[] | undefined;
	/** A film opening in the player: Showbox's files start it, the other sources' list joins in the background. */
	const fastMovie = playing && warm && type === 'movie' && !url.searchParams.has('cut_fid') && url.searchParams.get('whole') !== '1';
	let movieBaseFiles: FileOption[] | undefined;
	let pendingMovieExtras: Promise<FileOption[]> | undefined;
	let completingMovie: Promise<ResolveCache> | undefined;
	let startSeason = 0;
	/** Seconds until Febbox lists folders again, when it refused Showbox's just now (else 0). */
	let showboxBusy = 0;
	/** What may have to play instead, looked up once per name: a Showbox title and the name asked for can differ. */
	const standInAsks = new Map<string, Promise<Awaited<ReturnType<typeof fromOtherSources>>>>();
	const showFromOthers = (name: string) => {
		let asked = standInAsks.get(name);
		if (!asked) {
			// (A failure here is "nothing else has it", never an error over the title: its busy answer
			// lets the player ask again a few seconds later.)
			asked = fromOtherSources(name, year, timing, selectedId).catch(() => null);
			standInAsks.set(name, asked);
		}
		return asked;
	};
	/** Something of Showbox's; LATE when its time is up. While it's slow, what may have to play instead is looked up. */
	const fromShowbox = async <T>(work: Promise<T>): Promise<T | typeof LATE> => {
		if (!playing) return work;
		const left = showboxBy - Date.now();
		const standIn = setTimeout(() => {
			if (type === 'movie') void filmExtras(title, year, knownId);
			else if (type === 'tv') showFromOthers(title).catch(() => {});
		}, left - SHOWBOX_WAIT + STAND_IN_AFTER);
		try {
			return await atMost<T, typeof LATE>(Math.max(0, left), work, LATE);
		} finally {
			clearTimeout(standIn);
		}
	};
	/**
	 * Another source's episode list stood in for Showbox's this time (its folder came back empty
	 * or busy). Said in the answer, so the TV's kept list isn't replaced with it: Bleach's 18
	 * seasons went back to another source's 2 that way (2026-11-23).
	 */
	let standIn = false;
	let resumeFid = 0;
	let resumeShareKey = '';

	if (reuse) {
		if (!completing) timing?.begin('episode-cache-hit')();
		matchTitle = reuse.match.title;
		matchId = reuse.match.id;
		matchType = reuse.match.type;
		matchPosterUrl = reuse.match.posterUrl;
		shareKey = reuse.shareKey;
		episodeData = reuse.episodes;
		movieFileList = reuse.files;
		startSeason = reuse.startSeason;
	} else {
		// Remembered from an earlier session: skips the Showbox search, but re-lists so new episodes show.
		// (One kept with no folder is no use: it was looked for afresh. Before 2026-11-23 a busy Febbox
		// on a new lookup kept the match without its folder, and the show came from other sources
		// from then on: Bleach's 18 seasons became another source's 2.)
		const kept = getSavedShowboxMatch(cacheKey);
		const saved = kept?.shareKey && !isBadCompanionMatch(kept.title, title) &&
			!(type === 'tv' && (kept.type !== type || expandedSeriesName(title, kept.title))) ? kept : null;
		let restored = false;
		let discovery: ReturnType<typeof discoverEpisodes> | undefined;
		/** Playing from another source because Showbox's folder came back empty this time. */
		let otherInstead = false;
		if (saved) {
			const shareUrl = `https://www.febcloud.com/share/${saved.shareKey}`;
			if (saved.type === 'tv') {
				discovery = discoverEpisodes(saved.title, year, saved.showboxId, timing, selectedId);
				const listed = await timed(timing, 'febbox-list', () => listing(fromShowbox(listEpisodes(shareUrl))));
				if ('busy' in listed) showboxBusy = listed.busy;
				else if (listed.value.episodes.length) { episodeData = listed.value; restored = true; }
			} else {
				const extras = filmExtras(title, year, knownId);
				const listed = await listing(fromShowbox(listMovieFiles(shareUrl)));
				if ('busy' in listed) {
					// Febbox busy: the match stays; 7Movies plays meanwhile, and Showbox's files join
					// when the player asks again.
					const sevenMovies = await extras;
					showboxBusy = listed.busy;
					if (!sevenMovies.length) return json({ error: 'busy', retryIn: showboxBusy });
					matchTitle = saved.title;
					matchType = 'movie';
					movieFileList = sevenMovies;
					otherInstead = true;
				} else if (listed.value.length) {
					movieBaseFiles = listed.value;
					readyMovie(listed.value, saved.shareKey);
					if (fastMovie) {
						movieFileList = [...listed.value];
						pendingMovieExtras = extras;
					} else movieFileList = [...listed.value, ...await extras];
					restored = true;
				}
			}
			if (restored) {
				matchTitle = saved.title;
				matchId = saved.showboxId;
				matchType = saved.type;
				matchPosterUrl = saved.posterUrl || undefined;
				shareKey = saved.shareKey;
				startSeason = saved.startSeason;
			} else if (saved.type === 'tv') {
				// Busy, or an empty folder (which can be the host acting up too): the match is kept,
				// and another source plays it in the meantime if it has it.
				const other = await showFromOthers(saved.title);
				if (other) {
					matchTitle = other.title;
					matchType = 'tv';
					episodeData = other.episodes;
					startSeason = other.startSeason;
					otherInstead = true;
				} else if (showboxBusy) {
					return json({ error: 'busy', retryIn: showboxBusy });
				}
			} else if (!otherInstead) {
				// Listed, and really empty: the film's gone from that folder; looked for afresh.
				forgetShowboxMatch(cacheKey);
			}
		}

		if (!restored && !otherInstead) {
			/** Showbox's entry for it and its folder, by any of its names. */
			const search = async (watcher: ShowboxAsk) => {
				let from = 0;
				let match = await timed(timing, 'showbox-search', () => findOnShowbox(title, type, year, watcher));

				if (!match) {
					const seasonPart = title.match(/\s+(season|s)\s*(\d+)\s*$/i);
					const partPart = title.match(/\s+(part)\s*(\d+)\s*$/i);
					if (seasonPart || partPart) {
						const cleaned = title.replace(/\s+(season|part|s)\s*\d+\s*$/i, '').trim();
						if (cleaned.length >= 2) {
							const forceType = seasonPart ? 'tv' : type;
							match = await timed(timing, 'showbox-search-qualified', () => findOnShowbox(cleaned, forceType, year, watcher));
							if (match && seasonPart) from = Number(seasonPart[2]);
						}
					}
				}

				if (!match && !dated) {
					const altTitles: string[] = [];
					const tmdbType = type === 'movie' ? 'movie' as const : 'tv' as const;
					const [tmdbAlts, romaji] = await Promise.all([
						timed(timing, 'tmdb-alternative-titles', () => fetchAlternativeTitles(title, tmdbType)),
						type === 'tv' || !type ? timed(timing, 'anilist-romaji', () => fetchRomajiTitle(title)) : null
					]);
					altTitles.push(...tmdbAlts);
					if (romaji && !altTitles.includes(romaji)) altTitles.push(romaji);
					const origWords = new Set(title.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(w => w.length > 1));
					for (const alt of altTitles) {
						const candidate = await findOnShowbox(alt, type, year, watcher);
						if (!candidate || (candidate.type === 'tv' && expandedSeriesName(title, candidate.title))) continue;
						const matchWords = candidate.title.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(w => w.length > 1);
						const altWords = alt.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(w => w.length > 1);
						const related = matchWords.some(w => origWords.has(w)) || altWords.some(w => origWords.has(w));
						if (related) { match = candidate; break; }
					}
				}

				if (match && !match.id && match.slug) match.id = await resolveSlugId(match.slug, match.type, watcher);
				const matched = match;
				const link = matched?.id ? await timed(timing, 'showbox-share', () => getFebboxLink(matched.id, matched.type, watcher)) : null;
				return { match, link, sk: link && extractShareKey(link), from };
			};
			const silence: ShowboxAsk = { silent: false };
			const searched = await fromShowbox(search(silence));
			// (Nothing found because it didn't answer is no "Showbox hasn't got it" either.)
			const late = searched === LATE || (!searched.sk && silence.silent);
			const { link, sk, from } = late ? { link: null, sk: null, from: 0 } : searched;
			// A search hit with no usable share isn't a source. Try other providers for the requested release.
			const hit = late ? null : searched.match;
			const hadShowboxHit = Boolean(hit);
			const fallbackType = type || hit?.type;
			const match = sk ? hit : null;
			if (from) startSeason = from;
			// (Not kept as the title's list: Showbox may well have it.)
			if (late) { showboxBusy = ASK_AGAIN; otherInstead = true; }
			// Not found because Showbox's site answered with Cloudflare's check (siteRefusals.ts): said
			// as such, not as "unavailable" (Wednesday, 2026-12-03).
			const missing = hadShowboxHit ? 'no_link' : refusedLately('Showbox') ? 'refused' : 'not_found';
			if (!match && fallbackType === 'movie') {
				// A film Showbox doesn't have: an anime one from HiAnime/KickAssAnime/Aniwave,
				// any from 7Movies/Movy/Vidfast/Rive/Vixsrc/free sources.
				const [hi, kaa, pm, suge, ani, sevenMovies] = await Promise.all([
					// (One of these sites hanging held up the film from everywhere else.)
					atMost(8000, hianimeFilm(title, year).catch(() => null), null),
					atMost(8000, kaaFilm(title, year).catch(() => null), null),
					atMost(8000, anipmFilm(title, year).catch(() => null), null),
					atMost(8000, animesugeFilm(title, year).catch(() => null), null),
					// Aniwave disabled while aniwaves.ru is down/parked — keep aniwaveFilm for later.
					Promise.resolve(null as FileOption[] | null),
					// aniwaveFilm(title, year).catch(() => null),
					filmExtras(title, year, knownId)
				]);
				void aniwaveFilm;
				const seen = new Set(sevenMovies.map((f) => f.source).filter(Boolean));
				const extraAnime = [...(hi ?? []), ...(kaa ?? []), ...(pm ?? []), ...(suge ?? []), ...(ani ?? [])].filter((f) => !seen.has(f.source));
				const film = [...extraAnime, ...sevenMovies];
				if (!film.length) return json(late ? { error: 'busy', retryIn: ASK_AGAIN } : { error: missing });
				matchTitle = title;
				matchType = 'movie';
				movieFileList = film;
			} else if (!match) {
				// (A silent Showbox and no type to tell a film from a show: ask again rather than
				// look a film up as a show.)
				if (late && !fallbackType) return json({ error: 'busy', retryIn: ASK_AGAIN });
				const other = await showFromOthers(title);
				if (!other) return json(late ? { error: 'busy', retryIn: ASK_AGAIN } : { error: missing });
				matchTitle = other.title;
				matchType = 'tv';
				episodeData = other.episodes;
				startSeason = other.startSeason;
			}

			if (match && link && sk) {
				matchTitle = match.title;
				matchId = match.id;
				matchType = match.type;
				matchPosterUrl = match.posterUrl;
				shareKey = sk;

				if (match.type === 'tv') {
					discovery = discoverEpisodes(matchTitle, year, matchId, timing, selectedId);
					const answer = await timed(timing, 'febbox-list', () => listing(fromShowbox(listEpisodes(link))));
					if ('busy' in answer) showboxBusy = answer.busy;
					const listed = 'busy' in answer ? { seasons: [], episodes: [], qualities: [] } : answer.value;
					episodeData = listed;
					if (!listed.episodes.length) {
						// Same as above: another source plays it while Showbox's folder is busy or empty.
						const other = await showFromOthers(match.title);
						if (!other) return json(showboxBusy ? { error: 'busy', retryIn: showboxBusy } : { error: 'no_file' });
						matchTitle = other.title;
						episodeData = other.episodes;
						startSeason = other.startSeason;
						shareKey = '';
						otherInstead = true;
					}
				} else {
					// Showbox's files, then 7Movies' (played when Showbox's won't, or picked).
					const extras = filmExtras(title, year, knownId);
					const answer = await listing(fromShowbox(listMovieFiles(link)));
					const files = 'busy' in answer ? [] : answer.value;
					if ('busy' in answer) {
						showboxBusy = answer.busy;
						otherInstead = true;
					}
					if (files.length) readyMovie(files, sk);
					if (files.length && fastMovie) {
						movieBaseFiles = files;
						movieFileList = [...files];
						pendingMovieExtras = extras;
					} else {
						const sevenMovies = await extras;
						if (!files.length && !sevenMovies.length) return json(showboxBusy ? { error: 'busy', retryIn: showboxBusy } : { error: 'no_file' });
						movieFileList = [...files, ...sevenMovies];
					}
				}

				// (Found on Showbox even when its folder was busy: next time skips the search.)
				// (Its own folder, `sk`: `shareKey` is cleared above while another source stands in.)
				if (!otherInstead || showboxBusy) saveShowboxMatch(cacheKey, {
					showboxId: matchId,
					title: matchTitle,
					type: matchType,
					posterUrl: matchPosterUrl ?? '',
					shareKey: sk,
					startSeason
				});
			}
		}

		// Showbox's own copy is started on now, where that's the one to play: the other sources take longer.
		if (wanted() && matchType === 'tv' && episodeData && shareKey && (resumeCopy || showboxWillDo)) {
			const { episode } = opensOn((episodeData as EpisodeList).episodes, watchTitle, startSeason, asked, inLibrary);
			const share = episode?.shareKey ?? shareKey;
			const saved = episode?.files.find((f) => f.fid === resumeCopy?.fid);
			if (episode) void askedHow.then((how) => { if (wanted()) getReady(saved ?? bestCopy(episode.files, how(episode.files)), share, here); });
		}
		// Other Showbox entries for the same show (JoJo's Steel Ball Run) and other sources join
		// the list, and episodes no one has yet show greyed out. (Already done for a show only
		// other sources have.)
		standIn = otherInstead;
		const keep = (episodes: unknown): ResolveCache => {
			const result = {
				match: { id: matchId, title: matchTitle, type: matchType, posterUrl: matchPosterUrl },
				shareKey,
				episodes,
				files: movieFileList,
				startSeason,
				time: Date.now(),
				setup
			};
			// A provisional or incomplete list must not stand in for the full list on other visits.
			// Nor a list made while Showbox's site was refusing: kept, it hid Showbox's copy for half an
			// hour after the person passed the check (Shrek 2, 2026-12-03).
			const showboxRefused = !shareKey && refusedLately('Showbox');
			if (!(episodes as EpisodeList | undefined)?.partial && !pendingMovieExtras && !standIn && !showboxRefused && unaskedSetup() === setup) resolveCache.set(runtimeKey, result);
			return result;
		};
		if (matchType === 'tv' && episodeData && shareKey) {
			const main = episodeData as EpisodeList;
			const verified = resumeCopy?.shareKey ? Promise.withResolvers<EpisodeList>() : undefined;
			/*
			 * Opening the player without a saved Showbox copy: answer with the show's copies from
			 * Showbox's own folder as soon as its numbering is worked out, while the other sources
			 * (HiAnime, AniDream, KickAssAnime...) join in the background (finishResumeSources /
			 * refreshEpisodeSources asks again with resume_finish=1 and merges them). Without this an
			 * anime's Watch waited for every source before the first frame (8-10 s). Other callers
			 * (title pages, downloads, Roku rows) still get the complete list in one answer.
			 */
			const early = !verified && playing && type === 'tv' && showboxWillDo ? Promise.withResolvers<EpisodeList>() : undefined;
			const onShowboxReady = async (episodes: ListedEpisode[]) => {
				if (verified) {
					const target = episodes.find(ep => ep.season === asked.season && ep.episode === asked.episode);
					if (!target || target.available === false ||
						!target.files.some(f => !f.source && f.fid > 0 &&
							(f.shareKey || target.shareKey || shareKey) === resumeCopy!.shareKey &&
							(!resumeCopy!.fid || f.fid === resumeCopy!.fid))) return;
					verified.resolve({
						seasons: [target.season], episodes: [{ ...target, files: [...target.files] }],
						qualities: main.qualities, partial: true, pendingSources: ['Other sources']
					});
					return;
				}
				if (!early) return;
				// Only where the show goes on at an episode Showbox's own list has (in its numbering): another source may
				// have the right one, or the one after the last seen here, so the full list is waited for.
				await placesHere;
				const { at, episode } = opensOn(episodes, watchTitle, startSeason, asked, inLibrary);
				const left = asked.episode > 0 ? null : whereLeft(watchTitle) ?? libraryPlace(inLibrary());
				if (!at || !episode || (left && !(left.done ? isAfter(at, left) : samePlace(at, left)))) return;
				const list = episodes.map(ep => ({ ...ep, files: [...ep.files] }));
				early.resolve({
					seasons: [...new Set(list.map(ep => ep.season))],
					episodes: list,
					qualities: main.qualities,
					partial: true,
					pendingSources: ['Other sources']
				});
			};
			const combined = timed(timing, 'combined-episodes', () =>
				combineEpisodes(main, matchTitle, matchId, year, timing, discovery, onShowboxReady)).then(keep);
			const provisional = verified ?? early;
			const first = provisional ? await Promise.race([
				combined.then(result => ({ result })),
				provisional.promise.then(value => ({ provisional: value }))
			]) : { result: await combined };
			if ('result' in first) episodeData = first.result.episodes;
			else {
				episodeData = first.provisional;
				if (verified) {
					resumeFid = resumeCopy!.fid;
					resumeShareKey = resumeCopy!.shareKey!;
				}
				completingResumes.set(continuationKey, combined);
				void combined.finally(() => setTimeout(() => {
					if (completingResumes.get(continuationKey) === combined) completingResumes.delete(continuationKey);
				}, 60_000).unref()).catch(() => {});
			}
		} else {
			keep(episodeData);
			if (pendingMovieExtras) {
				const extras = pendingMovieExtras;
				const base = movieBaseFiles ?? [];
				completingMovie = extras.then((sevenMovies) => {
					const result: ResolveCache = {
						match: { id: matchId, title: matchTitle, type: matchType, posterUrl: matchPosterUrl },
						shareKey,
						episodes: undefined,
						files: [...base, ...sevenMovies],
						startSeason,
						time: Date.now(),
						setup
					};
					if (unaskedSetup() === setup) resolveCache.set(runtimeKey, result);
					return result;
				});
				completingMovies.set(continuationKey, completingMovie);
				void completingMovie.finally(() => setTimeout(() => {
					if (completingMovies.get(continuationKey) === completingMovie) completingMovies.delete(continuationKey);
				}, 60_000).unref()).catch(() => {});
			}
		}
	}
	const { febboxToken } = readSettings();
	// This profile's audio language (audioLanguage.ts): wherever Movy has the title, its dubbed copy
	// in that language goes first in the list.
	const dub = audioLanguage();
	const withDub = (list: FileOption[]): FileOption[] => {
		if (!dub) return list;
		const movy = list.map((file) => parseMovyShareKey(file.shareKey ?? '')).find((what) => what && !what.dub);
		if (!movy) return list;
		const copy = movyDubCopy(movy, dub);
		return [copy, ...list.filter((file) => file.shareKey !== copy.shareKey)];
	};
	const filmId = matchType === 'movie' ? (matchType === type ? knownId : 0) || await tmdbFilmId(matchTitle, year) : null;
	const cinemaCheck = filmId && filmId === knownId && releaseCheck ? releaseCheck :
		filmId ? filmOnlyInCinemas(filmId).catch(() => null) : null;
	const libraryEntry = findEntryByTmdb('movie', filmId) ?? findEntryByTitle(title || matchTitle, year, matchType, filmId) ?? findEntryByTitle(matchTitle, year, matchType, filmId);
	const progressTitle = matchType === type ? watchTitle : dated ? `${title} (${year})` : title;
	const how = await (matchType === type ? askedHow : choosing(matchType));
	const tmdbSeries = matchType === 'tv' ? await timed(timing, 'tmdb-response', () => tmdbShow(matchTitle, year, selectedId)) : null;
	// The library's poster, else TMDB's (Showbox's can be missing or broken, and a show only
	// another source has has none) — it's what Continue Watching shows.
	const tmdbPoster = libraryEntry?.posterUrl
		? null
		: matchType === 'tv'
			? tmdbSeries?.poster
			: !matchPosterUrl
				? await tmdbFilmPoster(matchTitle, year)
				: null;
	const posterUrl = libraryEntry?.posterUrl || tmdbPoster || matchPosterUrl || '';

	if (matchType === 'tv') {
		const original = episodeData as EpisodeList;
		const epData = { ...original, episodes: original.episodes.map(ep => {
			const candidate = parseVidfastShareKey(ep.vidfastCandidate ?? '');
			const files = ep.files.filter(f => nativeCopy(f) && f.source !== 'Vidfast' && f.source !== 'Rive' && f.source !== 'Vixsrc' && f.source !== 'HydraHD' && !(cached && candidate && (f.source === 'Movy' || f.source === '7Movies') && sourceHasNot(f.source, candidate)) && !vidriftCopyBroken(f) &&
				(f.source || !deadShowboxFile(ep.shareKey ?? shareKey, f.fid)));
			const riveWhat = candidate ? { ...candidate, type: candidate.type } : null;
			return { ...ep, files: uploadsLast(withDub(candidate ? [...files, ...confirmedVidfast(candidate), ...(riveWhat ? confirmedRive(riveWhat) : []), ...(riveWhat ? confirmedVixsrc(riveWhat) : []), ...(riveWhat ? confirmedHydrahd(riveWhat) : [])] : files), Number(ep.airDate?.slice(0, 4) || year)) };
		}) };
		await placesHere;
		const { at: startAt, episode: target } = opensOn(epData.episodes, progressTitle, startSeason, asked, inLibrary);
		// An episode from another Showbox entry plays from that entry's share.
		const targetShare = target?.shareKey ?? shareKey;
		const pick = () => (target ? bestCopy(target.files, how(target.files)) : null);
		if (target && wanted()) {
			// (A player on another source's copy fetches that itself.)
			const ready = () => {
				const file = pick();
				if (wanted() && !(playing && file?.source)) getReady(file, targetShare, here);
			};
			ready();
			if (!target.files.some((f) => !f.source)) warmEpisodeLinks(title, target.files);
			// The other copies in that language are measured while its page is open, or as the player opens: the
			// sharpest plays. Not where the episode goes on on the copy it was left on.
			const left = last?.season === target.season && last.episode === target.episode && target.files.some((f) => f.fid === last.fid && (f.fid > 0 || f.shareKey === last.shareKey));
			if ((preview || playing) && !left) measureAhead(toMeasure(target.files, how(target.files)), targetShare, undefined, ready);
		}
		let streamUrl = '';
		let streamDebug: string | undefined;

		const file = pick();
		if (file && !file.source && febboxToken && !skipEpisodeStream) {
			const result = await getStreamUrl(file.shareKey ?? targetShare, file.fid, febboxToken);
			streamUrl = result.url ?? '';
			streamDebug = result.debug;
		}

		const seriesId = (matchType === type ? knownId : 0) || tmdbSeries?.id;
		return json({
			title: progressTitle,
			tmdbId: seriesId,
			showboxId: matchId,
			type: matchType,
			shareKey,
			streamUrl,
			fid: file?.fid ?? 0,
			hasToken: Boolean(febboxToken),
			febboxAccount: febboxAccountsName(),
			...(resumeShareKey ? { resumeShareKey, ...(resumeFid ? { resumeFid } : {}) } : {}),
			// The copy the show was last watched on: its source goes on (copyChoice.ts).
			lastCopy: last,
			episodes: epData,
			audioLanguage: audioLanguageName(dubLanguage()),
			subtitleLanguage: subtitleLanguageName(),
			subtitlesWhenForeign: languagePrefs().subtitlesWhenForeign,
			subtitlesEnglishToo: languagePrefs().subtitlesEnglishToo,
			debug: streamDebug,
			posterUrl,
			libraryEntry: libraryEntry ?? findEntryByTmdb('tv', seriesId),
			startAt,
			// Showbox's folder couldn't be listed just now: the player asks again in this many seconds.
			showboxBusy,
			// The list is Showbox's own (its numbering), not another source's standing in.
			fromShowbox: Boolean(shareKey) && !standIn,
			// Showbox has the show, but another source's list stood in for its folder this time.
			showboxStandIn: standIn
		});
	}

	// 7Movies and Movy are listed by the film's id before they've answered, and this list is often made
	// (and kept) while the title page is still asking them. So their answers are read again each time:
	// a "no" since then takes the copy out, as the title page does (The Girl Who Cried Pearls started
	// on 7Movies, which its page didn't list, 2026-12-13), and one still not answered goes after the
	// copies that are known to be there.
	const film = { type: 'movie' as const, id: filmId ?? 0, season: 0, episode: 0 };
	const listedUnasked = (f: FileOption) => Boolean(filmId) && (f.source === '7Movies' || f.source === 'Movy');
	const requestedCut = Number(url.searchParams.get('cut_fid'));
	const saved = getWatchProgress(progressTitle, 'movie', 0, 0);
	const movieResume = saved && saved.currentTime > 5 && saved.currentTime < saved.duration * 0.95 &&
		(!saved.tmdbId || !filmId || saved.tmdbId === filmId) &&
		(!saved.shareKey || !saved.fid || saved.fid < 0 || saved.shareKey === shareKey) ? saved : null;
	function movieChoice() {
		const known = (movieFileList as FileOption[]).filter(f => nativeCopy(f) && !['Vidfast', 'Rive', 'Vixsrc', 'HydraHD'].includes(f.source ?? '') && !(listedUnasked(f) && sourceHasNot(f.source!, film)) && !vidriftCopyBroken(f) &&
			(f.source || !deadShowboxFile(shareKey, f.fid)));
		const unanswered = (f: FileOption) => listedUnasked(f) && !sourceHas(f.source!, film);
		const confirmed = filmId ? [...confirmedVidfast(film), ...confirmedRive(film), ...confirmedVixsrc(film), ...confirmedHydrahd(film)] : [];
		const files = uploadsLast(withDub([...known.filter(f => !unanswered(f)), ...confirmed, ...known.filter(unanswered).map(f => ({ ...f, pendingLink: true }))]), Number(year));
		if (!files.length) return null;
		const available = files.filter(f => febboxToken || f.source);
		const own = available.length ? available : files;
		const cut = requestedCut
			? savedMovieCut(available, requestedCut, url.searchParams.get('cut_key') ?? undefined)
			: savedMovieCut(available, movieResume?.fid, movieResume?.shareKey);
		const rule = how(own);
		return { files, cut, measure: cut ? [] : toMeasure(own, rule), sharpness: keptSharpness(files.map(movieCopyKey)), defaultFile: cut ?? bestCopy(own, rule) ?? files[0] };
	}

	let choice = movieChoice();
	if (wanted() && !playing) {
		const sampled = new Set<string>();
		const sample = (current: ReturnType<typeof movieChoice>) => {
			if (!current || !wanted()) return;
			getReady(current.defaultFile, shareKey, here, true);
			measureAhead(current.measure, shareKey, sampled, () => {
				if (wanted()) getReady(movieChoice()?.defaultFile ?? null, shareKey, here, true);
			});
		};
		refreshMovie = () => sample(movieChoice());
		sample(choice);
	}
	if (!choice) return json({ error: 'no_file' });
	if (type === 'movie' && filmId) {
		const runtimeAsk = tmdbGet<{ runtime?: number }>(`/movie/${filmId}`)
			.then((film) => film?.runtime ?? 0)
			.catch(() => 0);
		if (preview && !pressed.aborted) {
			// The title page's preview is where the cut picker learns each copy's length. A slow
			// source must not hold the whole preview hostage: answers that land later are cached
			// for the next look. (Usually these are playlist reads, a second or two.)
			const left = choice.files
				.filter((f) => !f.pendingLink && !f.unverifiedAudio && f.fid)
				.slice(0, 10);
			// A few at once, and no more of them once Watch is pressed: the film's own link comes first.
			const ask = async () => {
				for (let f = left.shift(); f && !pressed.aborted; f = left.shift()) await ensureMinutes(movieCopyKey(f), f.shareKey ?? shareKey, f.fid);
			};
			await Promise.race([
				Promise.all([ask(), ask(), ask(), ask(), ask()]),
				new Promise<void>((done) => setTimeout(done, 12000)),
				new Promise<void>((done) => pressed.addEventListener('abort', () => done(), { once: true }))
			]);
		}
		// Watch is waiting: the copies found so far are in the resolve cache above; no runtime or release
		// wait for the page's answer, so Watch starts its own lookup at once.
		// Watch is waiting: leave the preview's files as they are (it is no longer looked at; marking
		// cuts without a runtime would call unlabelled copies "Theatrical" on the shared source objects).
		// (A player already starting on Showbox's copy doesn't wait on runtime metadata: the
		// title page's preview labels cuts, and the full list finishes behind the playing video.)
		if (!pressed.aborted && !completingMovie) {
			const runtimeMinutes = await Promise.race([
				runtimeAsk,
				new Promise<number>((done) => setTimeout(() => done(0), 800)),
				new Promise<number>((done) => pressed.addEventListener('abort', () => done(0), { once: true }))
			]);
			if (!pressed.aborted) {
				applyLengthCuts(choice.files, runtimeMinutes);
				const refreshed = movieChoice();
				if (refreshed) {
					// Source confirmations made while the lengths were read are new file objects: give
					// them the cuts their newly cached lengths imply too (Vixsrc's 178.2-minute copy).
					applyLengthCuts(refreshed.files, runtimeMinutes);
					choice = refreshed;
				}
			}
		}
	}
	const { files, sharpness, defaultFile } = choice;
	if (playing && warm) measureAhead(choice.measure, shareKey);
	let streamUrl = '';
	let streamDebug: string | undefined;
	const aniwave = parseAniwaveShareKey(defaultFile.shareKey ?? '');
	if (aniwave && !preview) {
		// Another source's film plays through Catalog's relay, like its episodes.
		const stream = await aniwaveStream(aniwave.id, aniwave.episode, aniwave.kind);
		if (stream) streamUrl = `/api/watch/relay?u=${encodeURIComponent(stream.url)}`;
	} else if (febboxToken && !defaultFile.source && !preview) {
		// (For the computer's own player, through the relay: downloaded as it's watched, like an
		// episode. It was Febbox's own address here, so no Showbox film ever was, 2026-12-14.)
		const result = await streamLink(shareKey, defaultFile.fid, false, here);
		streamUrl = result.url;
		streamDebug = result.debug;
	}

	// Allow a short grace period for metadata without delaying video startup on a TMDB outage.
	const homeRelease = pressed.aborted || completingMovie ? null : await Promise.race([
		cinemaCheck,
		new Promise<null>(resolve => setTimeout(() => resolve(null), 750)),
		new Promise<null>((resolve) => pressed.addEventListener('abort', () => resolve(null), { once: true }))
	]);
	const inCinemas = homeRelease !== null;
	return json({
		title: progressTitle,
		tmdbId: filmId,
		inCinemas,
		showboxId: matchId,
		type: matchType,
		shareKey,
		streamUrl,
		fid: defaultFile.fid,
		cutFid: choice.cut?.fid,
		cutKey: choice.cut?.shareKey,
		warning: movieWarning(files.filter(f => febboxToken || f.source), inCinemas),
		sharpness,
		// The other sources are still being listed: the player asks again with resume_finish=1.
		sourcesPartial: Boolean(completingMovie),
		hasToken: Boolean(febboxToken),
		febboxAccount: febboxAccountsName(),
		files,
		audioLanguage: audioLanguageName(dubLanguage()),
		subtitleLanguage: subtitleLanguageName(),
		subtitlesWhenForeign: languagePrefs().subtitlesWhenForeign,
		subtitlesEnglishToo: languagePrefs().subtitlesEnglishToo,
		debug: streamDebug,
		posterUrl,
		libraryEntry,
		showboxBusy
	});
}
