import { filmHit } from '../release';
import { nativeCopy } from '../sourceFallback';
import { ambiguousRelease } from './seriesIdentity';
import { publisherMatches } from './sources/official';
import { youtubeMoviesSoon } from './sources/youtubeMovies';
import { archiveMovies, archiveSeriesFiles, hasArchiveSeries } from './sources/archive';
import { discoveredFilmCopies } from './sources/freeFilms';
import { cachedListing } from './sources/videoListing';
import { channelFiles } from './sources/channels';
/**
 * Whether something can be watched: on Showbox, on 7Movies, on Movy, or (anime) on Aniwave or
 * HiAnime, or on Vidfast/Rive (asked by playing its copy in a hidden window, only for the title
 * being looked at). A source's "no" leaves its copies out of the title's list (sourceAnswers.ts).
 *
 * All are asked at once and the first "yes" answers, so the Watch button doesn't wait on the
 * slower one. Answers are kept (a "yes" for a day, a "no" for an hour), and a check already
 * under way is shared — the title page starts it while the page loads, and the button's own
 * request just picks it up.
 */
import { searchShowbox, bestMatch, resolveSlugId, getFebboxLink, extractShareKey, listMovieFiles, hurryShowboxSearch, type ShowboxResult, type ShowboxAsk } from './showbox';
import { fetchAlternativeTitles } from './metadata/tmdb';
import { fetchRomajiTitle } from './metadata/anilist';
import { tmdbShow } from './combinedEpisodes';
import { aniwaveFiles, aniwaveFilm, hianimeFilm, hianimeFiles, episodesBefore, allanimeCheckFiles, kaaFiles, kaaFilm, anipmFiles, anipmFilm, animesugeFiles, animesugeFilm, fanymeFiles, fanymeFilm, anidreamFiles, anidreamFilm } from './sources';
import { checkVidrift, vidriftCopies } from './sources/vidrift';
import { measureAhead } from './copySharpness';
import { expandedSeriesName } from '../release';
import { animeggFilm, animeggSeriesFiles } from './sources/animegg';
import { movyCopy, movyInventoryCheck, movyServers, movyShareKey, onMovy, type Wanted } from './sources/movy';
import { confirmedVidfast, vidfastShareKey, vidfastStream } from './sources/vidfast';
import { confirmedRive, checkRive } from './sources/rive';
import { confirmedVixsrc, vixsrcCatalogHas, vixsrcShareKey, vixsrcStream } from './sources/vixsrc';
import { checkHydrahd, confirmedHydrahd } from './sources/hydrahd';
import { onXumo, xumoCatalogCounts } from './sources/xumo';
import { onTubi, tubiFilm, tubiCatalogCounts } from './sources/tubi';
import { onPlex } from './sources/plex';
import { onPluto } from './sources/pluto';
import { locFilm, warmLoc } from './sources/libraryOfCongress';
import { nfbCatalogCounts, nfbFilm, nfbFiles } from './sources/nfb';
import { arteCatalogCounts, arteFilm, arteFiles } from './sources/arte';
import { filmFacts, type FilmFacts } from './filmFacts';
import { tmdbGet } from './metadata/tmdb';
import { filmOnlyInCinemas } from './metadata/cinemas';
import { getOrderCache, saveOrderCache } from './db/queries';
import { refusedLately, urgently } from './siteRefusals';
import { sourceUnsure } from './sourceAnswers';
import { noAnswerSince, noteNoAnswer, waitForListing } from './noAnswer';

const HOUR = 60 * 60 * 1000;
const underWay = new Map<string, Promise<boolean>>();

/**
 * Where each source's check is at, for the Watch button to show while it waits. `skipped`: never
 * asked, or called off, because another source had it (Movy and Vidfast, the slow hidden windows).
 */
export type { SourceCheck } from '../watchCheck';
import { watchableSource, type SourceCheck } from '../watchCheck';
import { checkAllanime } from './sources/allanime';
const progress = new Map<string, SourceCheck[]>();

/**
 * Each source's answer, kept with the title's answer, so its page shows which sources have it
 * when it opens again (owner, 2026-11-23: with the answer already known, the row under the button
 * was empty). Asked afresh, live, once these are an hour old.
 */
const sourcesKey = (key: string) => `available-sources4|${key}`;
const SOURCES_FRESH = 5 * 60_000;

/** A source's check, noted in `list` as it goes. */
function noted(list: SourceCheck[], name: string, check: Promise<boolean>, skipped: () => boolean = () => false): Promise<boolean> {
	const entry: SourceCheck = { name, state: 'checking' };
	const since = Date.now();
	list.push(entry);
	return check
		.catch(() => { noteNoAnswer(name); return false; })
		.then((yes) => {
			// A site that answered with Cloudflare's check isn't saying it hasn't got it (siteRefusals.ts).
			if (yes) entry.state = 'yes';
			else if (skipped()) entry.state = 'skipped';
			else if (refusedLately(name)) entry.state = 'refused';
			else if (noAnswerSince(name, since) || noAnswerSince('TMDB', since) || noAnswerSince('AniList', since)) entry.state = 'unanswered';
			else entry.state = 'no';
			return yes;
		});
}

/**
 * The film page and Febbox link Watch will ask Showbox for, read in the background while the
 * title page is open (showbox.ts keeps them). While Showbox's site is behind its check each is a
 * page read in a hidden window, so Watch otherwise spent ~5 s on them after the click.
 *
 * Only for the title on screen (its page asks availabilityNow every second), never for a card
 * that was only hovered: hovering loads the title's page data too, and reading two more pages for
 * every card the mouse crossed queued a dozen films ahead of the one opened (owner, 2026-12-03).
 */
const showboxFound = new Map<string, ShowboxResult>();
const onScreenAt = new Map<string, number>();
const readiedAt = new Map<string, number>();
const onScreen = (key: string) => Date.now() - (onScreenAt.get(key) ?? 0) < 6000;

function readyForWatch(key: string): void {
	const match = showboxFound.get(key);
	if (!match || Date.now() - (readiedAt.get(key) ?? 0) < 10 * 60_000) return;
	readiedAt.set(key, Date.now());
	void urgently(async () => {
		const id = match.id || (match.slug ? await resolveSlugId(match.slug, match.type) : 0);
		const link = id ? await getFebboxLink(id, match.type) : null;
		// A film's folder is only a few files: listing it now lets Watch start on Showbox's copy
		// without waiting for Febbox's folder list after the click (already cached for 20 minutes).
		const key = link && match.type === 'movie' ? extractShareKey(link) : '';
		if (key) await listMovieFiles(`https://www.febcloud.com/share/${key}`);
	}).catch(() => {});
}

/** The title on screen: its Showbox search, started maybe by a hover, goes before the others'. */
const hurriedAt = new Map<string, number>();
function hurryShowbox(key: string, title: string): void {
	if (showboxFound.has(key) || Date.now() - (hurriedAt.get(key) ?? 0) < 20_000) return;
	hurriedAt.set(key, Date.now());
	hurryShowboxSearch(title);
}

async function onShowbox(title: string, type: string, year: string, key = availabilityKey(title, type, year)): Promise<boolean> {
	// Side by side: the search no longer waits on TMDB's answer about the title's release.
	const asked: ShowboxAsk = { silent: false };
	const [strict, results] = await Promise.all([ambiguousRelease(title, type, year), searchShowbox(title, asked)]);
	const match = results.length ? bestMatch(results, title, type, year, strict) : null;
	if (match) {
		showboxFound.set(key, match);
		if (onScreen(key)) readyForWatch(key);
		return true;
	}
	if (asked.silent) {
		noteNoAnswer('Showbox');
		return false;
	}

	if (strict) return false;
	// Its other names, all searched at once (one after another took most of a slow check).
	const tmdbType = type === 'movie' ? ('movie' as const) : ('tv' as const);
	const [alternatives, romaji] = await Promise.all([
		fetchAlternativeTitles(title, tmdbType),
		type === 'tv' || !type ? fetchRomajiTitle(title) : Promise.resolve(null)
	]);
	const altTitles = [...new Set([...alternatives, ...(romaji ? [romaji] : [])])];
	const wordsOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter((w) => w.length > 1);
	const origWords = new Set(wordsOf(title));
	const altAsked: ShowboxAsk = { silent: false };
	const yes = await firstYes(
		altTitles.map(async (alt) => {
			const candidate = await searchShowbox(alt, altAsked);
			const best = candidate.length > 0 ? bestMatch(candidate, alt, type, year, strict) : null;
			if (!best || (best.type === 'tv' && expandedSeriesName(title, best.title))) return false;
			return wordsOf(best.title).some((w) => origWords.has(w)) || wordsOf(alt).some((w) => origWords.has(w));
		})
	);
	if (!yes && altAsked.silent) noteNoAnswer('Showbox');
	return yes;
}

/** Use Watch's alias and season mapping. A missing pilot can still leave later seasons. */
async function onHianime(title: string, type: string, year: string, selectedId: number, pilot?: (listed: boolean) => void): Promise<boolean> {
	if (type === 'movie') return Boolean(await hianimeFilm(title, year));
	const show = await seriesFor(title, year, selectedId);
	if (!show?.anime) return false;
	const today = new Date().toISOString().slice(0, 10);
	const starts = show.seasons.filter(s => s.number > 0 && s.count > 0 && (!s.airDate || s.airDate <= today))
		.map(s => ({ season: s.number, episode: 1, overall: episodesBefore(show, s.number) + 1 }));
	const files = await hianimeFiles(show, title, starts, 8000, () => noteNoAnswer('HiAnime'));
	pilot?.(files.has('1-1'));
	return files.size > 0;
}

async function onAniwave(title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	if (type === 'movie') return Boolean(await aniwaveFilm(title, year));
	const show = await seriesFor(title, year, selectedId);
	if (!show?.anime) return false;
	return (await aniwaveFiles(show, title)).size > 0;
}

async function onKaa(title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	if (type === 'movie') return Boolean(await kaaFilm(title, year));
	const show = await seriesFor(title, year, selectedId);
	if (!show?.anime) return false;
	// A cold show (search + details + several episode pages) easily takes longer than
	// 8 s; timing out there turned real titles into "no answer" (and rested the lane).
	return (await kaaFiles(show, title, 25_000, () => noteNoAnswer('KickAssAnime'))).size > 0;
}

async function onAnipm(title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	if (type === 'movie') return (await anipmFilm(title, year))?.some(nativeCopy) ?? false;
	const show = await seriesFor(title, year, selectedId);
	if (!show?.anime) return false;
	const episodes = await anipmFiles(show, title, 8000, () => noteNoAnswer('AniPM'), true);
	return [...episodes.values()].some(row => row.files.some(nativeCopy));
}

async function onAllanime(list: SourceCheck[], title: string, year: string, selectedId: number): Promise<boolean> {
	const entry: SourceCheck = { name: 'AllAnime', state: 'checking' };
	const since = Date.now();
	list.push(entry);
	try {
		const show = await seriesFor(title, year, selectedId);
		if (!show?.anime) {
			entry.state = noAnswerSince('TMDB', since) ? 'unanswered' : 'skipped';
			return false;
		}
		entry.tmdb = 'tv:' + show.id;
		const episodes = await allanimeCheckFiles(show, title, 8000, () => noteNoAnswer('AllAnime'));
		const pilot = episodes.get('1-1');
		entry.pilotListed = !!pilot;
		const sample = pilot ?? episodes.values().next().value;
		if (!sample) {
			entry.state = refusedLately('AllAnime') ? 'refused' : noAnswerSince('AllAnime', since) ? 'unanswered' : 'no';
			return false;
		}
		const state = await waitForListing('AllAnime', checkAllanime(sample.files), 55000);
		if (state === 'yes') {
			entry.state = 'yes';
			return true;
		}
		entry.reason = state ?? 'timeout';
	} catch {
		noteNoAnswer('AllAnime');
	}
	entry.state = 'unanswered';
	return false;
}

async function onFanyme(list: SourceCheck[], title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	const entry: SourceCheck = { name: 'Fanyme', state: 'checking' };
	list.push(entry);
	const since = Date.now();
	try {
		if (type === 'movie') {
			const copies = await waitForListing('Fanyme', fanymeFilm(title, year, false, selectedId), 50_000);
			if (copies?.length) {
				entry.state = 'yes';
				if (selectedId) entry.tmdb = `movie:${selectedId}`;
				return true;
			}
		} else {
			const show = await seriesFor(title, year, selectedId);
			if (show?.anime) {
				const copies = await fanymeFiles(show, title, 50_000, () => noteNoAnswer('Fanyme'));
				if (copies.size) {
					Object.assign(entry, { state: 'yes', tmdb: `tv:${show.id}`, pilotListed: copies.has('1-1') });
					return true;
				}
			}
		}
	} catch { noteNoAnswer('Fanyme'); }
	entry.state = refusedLately('Fanyme') ? 'refused' : noAnswerSince('Fanyme', since) || noAnswerSince('TMDB', since) ? 'unanswered' : 'no';
	return false;
}

async function onAnimegg(list: SourceCheck[], title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	const entry: SourceCheck = { name: 'Animegg', state: 'checking' };
	list.push(entry);
	const since = Date.now();
	try {
		if (type === 'movie') {
			const copies = await waitForListing('Animegg', animeggFilm(title, year), 50_000);
			if (copies?.length) {
				entry.state = 'yes';
				if (selectedId) entry.tmdb = `movie:${selectedId}`;
				return true;
			}
		} else {
			const show = await seriesFor(title, year, selectedId);
			if (show?.anime) {
				const copies = await animeggSeriesFiles(show, title, 50_000, () => noteNoAnswer('Animegg'));
				if (copies.size) {
					Object.assign(entry, { state: 'yes', tmdb: `tv:${show.id}`, pilotListed: copies.has('1-1') });
					return true;
				}
			}
		}
	} catch { noteNoAnswer('Animegg'); }
	entry.state = refusedLately('Animegg') ? 'refused' : noAnswerSince('Animegg', since) || noAnswerSince('TMDB', since) ? 'unanswered' : 'no';
	return false;
}

async function onAnimesuge(title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	if (type === 'movie') return Boolean(await animesugeFilm(title, year));
	const show = await seriesFor(title, year, selectedId);
	if (!show?.anime) return false;
	return (await animesugeFiles(show, title, 8000, () => noteNoAnswer('AnimeSuge'))).size > 0;
}

async function onAnidream(title: string, type: string, year: string, selectedId: number): Promise<boolean> {
	if (type === 'movie') return Boolean(await anidreamFilm(title, year));
	const show = await seriesFor(title, year, selectedId);
	if (!show?.anime) return false;
	return (await anidreamFiles(show, title, 12_000, () => noteNoAnswer('AniDream'))).size > 0;
}

function seriesFor(title: string, year: string, selectedId = 0) {
	const base = title.replace(/\s+(season|s)\s*\d+\s*$/i, '').trim();
	return tmdbShow(base, base === title ? year : '', selectedId);
}

/** What 7Movies and Movy are asked about: by TMDB's id, a film or a show's first episode. */
async function byTmdbId(title: string, type: string, year: string, selectedId = 0) {
	if (selectedId && type === 'movie') return { type: 'movie' as const, id: selectedId };
	if (selectedId && type === 'tv') return { type: 'tv' as const, id: selectedId, season: 1, episode: 1 };
	if (type === 'movie') {
		type Found = { results: { id: number; title?: string; release_date?: string }[] };
		const found = await tmdbGet<Found>('/search/movie', { query: title, ...(year ? { year } : {}) });
		const film = filmHit(found?.results ?? [], title, year);
		return film ? { type: 'movie' as const, id: film.id } : null;
	}
	const show = await seriesFor(title, year, selectedId);
	return show ? { type: 'tv' as const, id: show.id, season: 1, episode: 1 } : null;
}

/** How long the Watch button's check waits for NFB's and ARTE's lists the first time they're made. */
const FIRST_LIST = 60_000;

/** The Library of Congress, NFB and ARTE (films matched by name, year, length and director; the last two have series too). */
async function onLoc({ lookup }: ReleaseCheck): Promise<boolean> {
	const what = await lookup;
	if (!what || !locFilm(what.id).length) return false;
	warmLoc(what.id);
	return true;
}

async function onNfb(title: string, type: string, year: string, selectedId: number, film?: Promise<FilmFacts | null>, pilot?: (listed: boolean) => void): Promise<boolean> {
	if (type === 'movie') {
		const facts = await film;
		return Boolean(facts && (await nfbFilm(facts, FIRST_LIST)).length);
	}
	const show = await seriesFor(title, year, selectedId);
	const files = show ? await nfbFiles(show, FIRST_LIST) : null;
	if (files?.size) pilot?.(files.has('1-1'));
	return Boolean(files?.size);
}

async function onArte(title: string, type: string, year: string, selectedId: number, film?: Promise<FilmFacts | null>, pilot?: (listed: boolean) => void): Promise<boolean> {
	if (type === 'movie') {
		const facts = await film;
		return Boolean(facts && (await arteFilm(facts, FIRST_LIST)).length);
	}
	const show = await seriesFor(title, year, selectedId);
	const files = show ? await arteFiles(show, FIRST_LIST) : null;
	if (files?.size) pilot?.(files.has('1-1'));
	return Boolean(files?.size);
}

type ReleaseCheck = { key: string; lookup: ReturnType<typeof byTmdbId> };

// Use the result of this title's request. Another movie's refusal, or a slow
// response after a successful lookup, says nothing about this title.
async function on7Movies(list: SourceCheck[], { key, lookup }: ReleaseCheck): Promise<boolean> {
	const entry: SourceCheck = { name: '7Movies', state: 'checking' };
	list.push(entry);
	try {
		const what = await lookup;
		const answer = what ? await checkVidrift(what) : 'skipped';
		entry.state = answer === 'no answer' || answer === 'rate limited' || answer === 'unconfirmed' ? 'unanswered' : answer;
		if (answer === 'yes' && what && onScreen(key)) {
			measureAhead(vidriftCopies(what.type === 'tv' ? what : { ...what, season: 0, episode: 0 }));
		}
		return answer === 'yes';
	} catch {
		entry.state = 'unanswered';
		return false;
	}
}

/** `alone`: no other source has it, and its page is still open. A film's best copy on Movy is then found ahead of Watch. */
async function onMovyToo({ key, lookup }: ReleaseCheck, wanted: Wanted, alone: () => boolean): Promise<boolean> {
	const what = await lookup;
	const has = what ? await onMovy(what, wanted) : false;
	// A recent timeout is kept as "unsure" for ten minutes: the next check comes straight back
	// empty. Say "no answer" during that hold, not "unavailable" (the site may well play; its
	// DASH-only copy can't be read by the HLS check yet).
	if (!has && what && sourceUnsure('Movy', what)) noteNoAnswer('Movy');
	if (has && what && onScreen(key)) {
		const full = what.type === 'tv' ? what : { ...what, season: 0, episode: 0 };
		measureAhead([movyCopy(full)]);
		if (alone()) void movyServers(movyShareKey(full), '', true).catch(() => {});
	}
	return has;
}

/**
 * Vidfast, by the film or the show's first episode. It has no lookup of its own, only playing
 * (a hidden window, sources/vidfast.ts), so it was never asked here and its copy was listed for
 * everything; now its "no" leaves the copy out (sourceAnswers.ts), and a "yes" is kept for playing.
 * Asked only while `wanted` (the title is being looked at).
 */
const checkedEpisode = new Map<string, Parameters<typeof confirmedVidfast>[0]>();
function staleVidfast(key: string, sources: SourceCheck[]) {
	if (!sources.some(s => s.name === 'Vidfast' && s.state === 'yes')) return false;
	const episode = checkedEpisode.get(key);
	return !episode || !confirmedVidfast(episode).length;
}

async function onVidfastToo({ key, lookup }: ReleaseCheck, wanted: () => boolean): Promise<boolean> {
	const what = await lookup;
	if (!what || !wanted()) return false;
	const full = { type: what.type, id: what.id, season: what.type === 'tv' ? 1 : 0, episode: what.type === 'tv' ? 1 : 0 };
	checkedEpisode.set(key, full);
	const found = await vidfastStream(vidfastShareKey(full));
	if (found && onScreen(key)) measureAhead(confirmedVidfast(full));
	return Boolean(found);
}

const checkedEpisodeRive = new Map<string, Parameters<typeof confirmedRive>[0]>();
function staleRive(key: string, sources: SourceCheck[]) {
	if (!sources.some(s => s.name === 'Rive' && s.state === 'yes')) return false;
	const episode = checkedEpisodeRive.get(key);
	return !episode || !confirmedRive(episode).length;
}

async function onRiveToo(list: SourceCheck[], { key, lookup }: ReleaseCheck): Promise<boolean> {
	const entry: SourceCheck = { name: 'Rive', state: 'checking' };
	list.push(entry);
	try {
		const what = await lookup;
		if (!what || !stillOpen(key)) {
			entry.state = what ? 'skipped' : 'unanswered';
			return false;
		}
		const full = { ...what, season: what.type === 'tv' ? 1 : 0, episode: what.type === 'tv' ? 1 : 0 };
		entry.tmdb = `${what.type}:${what.id}`;
		checkedEpisodeRive.set(key, full);
		const { state, reason } = await checkRive(full);
		entry.state = state === 'no answer' ? 'unanswered' : state;
		entry.reason = reason;
		if (state === 'yes' && onScreen(key)) measureAhead(confirmedRive(full));
		return state === 'yes';
	} catch {
		entry.state = 'unanswered';
		return false;
	}
}

const checkedEpisodeVixsrc = new Map<string, Parameters<typeof confirmedVixsrc>[0]>();
function staleVixsrc(key: string, sources: SourceCheck[]) {
	if (!sources.some(s => s.name === 'Vixsrc' && s.state === 'yes')) return false;
	const episode = checkedEpisodeVixsrc.get(key);
	return !episode || !confirmedVixsrc(episode).length;
}

async function onVixsrcToo({ key, lookup }: ReleaseCheck, wanted: () => boolean): Promise<boolean> {
	const what = await lookup;
	if (!what || !wanted()) return false;
	const full = { type: what.type, id: what.id, season: what.type === 'tv' ? 1 : 0, episode: what.type === 'tv' ? 1 : 0 };
	checkedEpisodeVixsrc.set(key, full);
	const found = await vixsrcStream(vixsrcShareKey(full));
	if (found && onScreen(key)) measureAhead(confirmedVixsrc(full));
	return Boolean(found);
}

const checkedEpisodeHydrahd = new Map<string, Parameters<typeof confirmedHydrahd>[0]>();
function staleHydrahd(key: string, sources: SourceCheck[]) {
	if (!sources.some(s => s.name === 'HydraHD' && s.state === 'yes')) return false;
	const episode = checkedEpisodeHydrahd.get(key);
	return !episode || !confirmedHydrahd(episode).length;
}

async function onHydrahdToo(list: SourceCheck[], { key, lookup }: ReleaseCheck): Promise<boolean> {
	const entry: SourceCheck = { name: 'HydraHD', state: 'checking' };
	list.push(entry);
	try {
		const what = await lookup;
		if (!what || !stillOpen(key)) {
			entry.state = what ? 'skipped' : 'unanswered';
			return false;
		}
		const full = { ...what, season: what.type === 'tv' ? 1 : 0, episode: what.type === 'tv' ? 1 : 0 };
		entry.tmdb = `${what.type}:${what.id}`;
		checkedEpisodeHydrahd.set(key, full);
		const { url, reason, alfaMaintenance } = await checkHydrahd(full);
		if (alfaMaintenance) entry.alfaMaintenance = true;
		entry.state = url ? 'yes' : 'unanswered';
		entry.reason = reason;
		if (url && onScreen(key)) measureAhead(confirmedHydrahd(full));
		return Boolean(url);
	} catch {
		entry.state = 'unanswered';
		return false;
	}
}

/**
 * Which title's page asked last, and when each was last asked about: Movy's slow check carries
 * on for the title being looked at (so switching to Movy later is quick), and is called off once
 * another title is looked at — it used to hold its place for up to 75 s per title looked through.
 */
let latest = '';
const lastAsked = new Map<string, number>();
function asked(key: string) {
	latest = key;
	lastAsked.set(key, Date.now());
}
const stillOpen = (key: string) => key === latest || Date.now() - (lastAsked.get(key) ?? 0) < 6000;

/** True as soon as one says yes; false once all have said no. */
function firstYes(checks: Promise<boolean>[]): Promise<boolean> {
	if (!checks.length) return Promise.resolve(false);
	return new Promise((resolve) => {
		let left = checks.length;
		for (const check of checks) {
			check
				.catch(() => false)
				.then((yes) => {
					if (yes) resolve(true);
					else if (--left === 0) resolve(false);
				});
		}
	});
}

/**
 * Where a title's answer is kept. ("available2": answers kept before films only in cinemas were
 * left out had Clayface down as watchable for a day.)
 */
const availabilityKey = (title: string, type: string, year: string, id = 0) =>
	`available12|${title.toLowerCase()}|${type}|${year}|${id}`;

/** Forgets what's known about a title's sources, so its page asks every source again (a site's check just passed). */
export function forgetAvailability(title: string, type: string, year: string, selectedId = 0) {
	for (const id of new Set([0, selectedId])) {
		const key = availabilityKey(title, type, year, id);
		saveOrderCache(key, null, 0);
		saveOrderCache(sourcesKey(key), null, 0);
		progress.delete(key);
		underWay.delete(key);
	}
}

/** How long the Watch button's check waits before saying "not available" for now. */
const LIMIT = 12_000;

/**
 * Whether it can be watched; `unsure` when no source had said yes within 12 seconds. The check
 * carries on then and keeps its real answer, so asking again a little later gets it — a slow
 * 7Movies lookup kept "Checking availability…" up for 20 seconds or more (She-Beast).
 */
export async function isAvailable(title: string, type: string, year: string, selectedId = 0): Promise<{ available: boolean; unsure?: boolean }> {
	const key = availabilityKey(title, type, year, selectedId);
	const known = getOrderCache(key);
	if (known && Date.now() - known.at < SOURCES_FRESH) {
		const kept = getOrderCache(sourcesKey(key));
		const sources = progress.get(key) ?? (kept && Date.now() - kept.at < SOURCES_FRESH ? kept.value as SourceCheck[] : undefined);
		if (sources && !staleVidfast(key, sources) && !staleRive(key, sources) && !staleVixsrc(key, sources) && !staleHydrahd(key, sources)) return { available: Boolean(known.value) };
	}

	asked(key);
	const check = startCheck(key, title, type, year, selectedId);
	const late = Symbol('late');
	const answer = await Promise.race([check, new Promise<typeof late>((r) => setTimeout(() => r(late), LIMIT))]);
	return answer === late ? { available: false, unsure: true } : { available: answer };
}

/** The check for a title: the one under way, or a new one with every source asked at once. */
function startCheck(key: string, title: string, type: string, year: string, selectedId = 0): Promise<boolean> {
	const check = underWay.get(key);
	if (check) return check;
	const list: SourceCheck[] = [];
	const since = Date.now();
	// A film still only in cinemas is looked for too (the owner's call, 2026-10-26): a copy is
	// likely a recording made in a cinema, which the page warns about (inCinemasFor), but it plays.
	// Movy and Vidfast note when they weren't asked (or were called off), so that isn't shown as a "no".
	let movyHeldBack = false;
	let vidfastHeldBack = false;
	let vixsrcHeldBack = false;
	const publisher: SourceCheck = { name: 'YouTube', state: 'checking' };
	list.push(publisher);
	function vod(name: string, check: typeof onXumo) {
		let pilot: boolean | undefined;
		return noted(list, name, check(title, type, year, () => seriesFor(title, year, selectedId), has => { pilot = has; })).then(ok => {
			if (pilot !== undefined) list.find(s => s.name === name)!.pilotListed = pilot;
			return ok;
		});
	}
	/** What NFB and ARTE tell the film apart by, asked of TMDB once for both. */
	const release = { key, lookup: byTmdbId(title, type, year, selectedId) };
	const film = type === 'movie' ? release.lookup.then(what => what ? filmFacts(what.id, title, year) : null) : undefined;
	film?.catch(() => null);
	function official(name: string, check: typeof onNfb) {
		let pilot: boolean | undefined;
		return noted(list, name, check(title, type, year, selectedId, film, (has) => (pilot = has))).then((ok) => {
			if (pilot !== undefined) list.find((s) => s.name === name)!.pilotListed = pilot;
			return ok;
		});
	}
	const checks = [
		onFanyme(list, title, type, year, selectedId),
		onAnimegg(list, title, type, year, selectedId),
		(async () => {
			const exact = await publisherMatches(title, year, type, selectedId ? `${type}:${selectedId}` : undefined);
			const linked = exact.find(w => cachedListing(w.videoId) !== 'unavailable');
			if (linked) publisher.tmdb = linked.tmdb;
			else if (type === 'movie') {
				const what = await release.lookup;
				if (what) {
					const found = (await youtubeMoviesSoon(title, year, what.id)).filter(w => cachedListing(w.videoId) !== 'unavailable');
					if (found.some(w => !w.drm)) publisher.tmdb = `movie:${what.id}`;
					else if (found.some(w => w.drm)) {
						// Listed on YouTube Movies, but copy-protected: openable on YouTube, not playable by Catalog.
						publisher.tmdb = `movie:${what.id}`;
						publisher.externalOnly = true;
					}
				}
			} else {
				const show = await seriesFor(title, year, selectedId);
				if (show && (await channelFiles(show, 15_000)).size) publisher.tmdb = `tv:${show.id}`;
			}
			return Boolean(publisher.tmdb);
		})().catch(() => false).then(found => {
			publisher.state = found ? 'listed' : noAnswerSince('YouTube', since) ? 'unanswered' : 'skipped';
			return found;
		}),
		noted(list, 'Showbox', onShowbox(title, type, year, key)),
		...(type === 'movie' && year ? (() => {
			const reviewed = archiveMovies(title, year).length > 0;
			const discovered = release.lookup.then(what => what ? discoveredFilmCopies(what.id, title, year) : []).catch(() => []);
			return [
				noted(list, 'Internet Archive', reviewed ? Promise.resolve(true) : discovered.then(copies => copies.some(copy => copy.source === 'Internet Archive'))),
				...(process.env.YOUTUBE_API_KEY ? [noted(list, 'YouTube (free)', discovered.then(copies => copies.some(copy => copy.source === 'YouTube (free)')))] : [])
			];
		})() : type === 'tv' ? [
			noted(list, 'Internet Archive', hasArchiveSeries(title, year) ? Promise.resolve(true) : seriesFor(title, year, selectedId).then(async (show) => Boolean(show && (await archiveSeriesFiles(show, title, year, 18000)).size)).catch(() => false))
		] : []),
		on7Movies(list, release),
		// Aniwave (aniwaves.ru) disabled while domain is down/parked — keep aniwave.ts for later if it returns.
		// noted(list, 'Aniwave', onAniwave(title, type, year, selectedId)),
		noted(list, 'HiAnime', onHianime(title, type, year, selectedId, has => {
			const entry = list.find(s => s.name === 'HiAnime');
			if (entry) entry.pilotListed = has;
		})),
		noted(list, 'KickAssAnime', onKaa(title, type, year, selectedId)),
		noted(list, 'AniPM', onAnipm(title, type, year, selectedId)),
		noted(list, 'AnimeSuge', onAnimesuge(title, type, year, selectedId)),
		noted(list, 'AniDream', onAnidream(title, type, year, selectedId)),
		// Xumo Play, Tubi, Plex, and Pluto TV: free VOD sources (no account needed).
		vod('Xumo Play', onXumo),
		vod('Tubi', onTubi),
		vod('Plex', onPlex),
		vod('Pluto TV', onPluto),
		// Public ones, played where they allow it: the Library's own videos, NFB's and ARTE's in their players.
		...(type === 'movie' ? [noted(list, 'Library of Congress', onLoc(release))] : []),
		official('NFB', onNfb),
		official('ARTE', onArte),
		noted(list, 'Movy', onMovyToo(release, {
			// Not started once another source has it, unless it's the title being looked at.
			start: () => {
				const go = key === latest || (stillOpen(key) && !list.some((s) => s.state === 'yes'));
				if (!go) movyHeldBack = true;
				return go;
			},
			keep: () => {
				const go = stillOpen(key);
				if (!go) movyHeldBack = true;
				return go;
			}
		}, () => key === latest && !list.some((s) => s.state === 'yes')), () => movyHeldBack),
		// Only while the title is being looked at: it's a hidden window, like Movy's.
		noted(list, 'Vidfast', onVidfastToo(release, () => {
			const go = key === latest || stillOpen(key);
			if (!go) vidfastHeldBack = true;
			return go;
		}), () => vidfastHeldBack),
		onRiveToo(list, release),
		noted(list, 'Vixsrc', onVixsrcToo(release, () => {
			const go = key === latest || stillOpen(key);
			if (!go) vixsrcHeldBack = true;
			return go;
		}), () => vixsrcHeldBack),
		onHydrahdToo(list, release)
	];
	// AllAnime disabled while allmanga.to is down (origin 522) and its API refuses requests.
	// Keep onAllanime and sources/allanime.ts for later if the provider returns.
	return trackChecks(key, list, checks, since);
}

/** Only a new visit retries a failed lookup. Ordinary progress polls share its result. */
function retryUnanswered(key: string, title: string, type: string, year: string, selectedId: number, sources: SourceCheck[], cachedAt: number) {
	if (sources.some(s => s.state === 'checking')) return sources;
	const retry = sources.filter(s => s.state === 'unanswered' && ['AniPM', 'Fanyme', 'Rive', 'HydraHD'].includes(s.name));
	if (!retry.length) return sources;
	const since = Date.now();
	const list = sources.filter(s => !retry.includes(s));
	const checks = [Promise.resolve(list.some(watchableSource))];
	if (retry.some(s => s.name === 'AniPM')) checks.push(noted(list, 'AniPM', onAnipm(title, type, year, selectedId)));
	if (retry.some(s => s.name === 'Fanyme')) checks.push(onFanyme(list, title, type, year, selectedId));
	if (retry.some(s => s.name === 'Rive' || s.name === 'HydraHD')) {
		const release = { key, lookup: byTmdbId(title, type, year, selectedId) };
		if (retry.some(s => s.name === 'Rive')) checks.push(onRiveToo(list, release));
		if (retry.some(s => s.name === 'HydraHD')) checks.push(onHydrahdToo(list, release));
	}
	void trackChecks(key, list, checks, since, cachedAt);
	return list;
}

function trackChecks(key: string, list: SourceCheck[], checks: Promise<boolean>[], since: number, cachedAt = Infinity) {
	progress.set(key, list);
	// Retrying a subset must not extend the lifetime of the other sources.
	const answeredAt = (yes: boolean) => {
		const at = Math.min(Date.now(), cachedAt);
		if (yes) return at;
		if (noAnswerSince('TMDB', since) || noAnswerSince('AniList', since)) return Math.min(at, Date.now() - SOURCES_FRESH + 20_000);
		if (list.some(s => s.state === 'unanswered' || s.state === 'refused')) return Math.min(at, Date.now() - SOURCES_FRESH + 60_000);
		return at;
	};
	// The sources' progress stays until every one has answered, and a minute more for the page;
	// their answers are kept with the title's (see sourcesKey).
	Promise.allSettled(checks).then(() => {
		if (progress.get(key) !== list) return;
		const retrySoon = list.some(s => s.state === 'unanswered' || ((s.name === '7Movies' || s.name === 'Rive') && s.state === 'refused'));
		const at = answeredAt(list.some(watchableSource));
		saveOrderCache(sourcesKey(key), list.map((s) => ({ ...s })), retrySoon ? Math.min(at, Date.now() - SOURCES_FRESH + 60_000) : at);
		setTimeout(() => {
			if (progress.get(key) === list) progress.delete(key);
		}, 60_000);
	});
	const check = firstYes(checks).then((yes) => {
		if (underWay.get(key) !== check) return yes;
		saveOrderCache(key, yes, answeredAt(yes));
		underWay.delete(key);
		return yes;
	});
	underWay.set(key, check);
	return check;
}

/**
 * Where the check is at, straight away (the page asks every second while it waits):
 * `available` is null until a source says yes or all have said no; `sources` is each source's
 * progress meanwhile (empty when the answer was already known).
 */
export function availabilityNow(title: string, type: string, year: string, selectedId = 0, opening = false): { available: boolean | null; sources: SourceCheck[]; inCinemas?: boolean } {
	const key = availabilityKey(title, type, year, selectedId);
	asked(key);
	onScreenAt.set(key, Date.now());
	hurryShowbox(key, title);
	readyForWatch(key);
	const inCinemas = inCinemasFor(key, title, type, year, selectedId);
	const known = getOrderCache(key);
	if (known && Date.now() - known.at < SOURCES_FRESH && !underWay.has(key)) {
		const live = progress.get(key);
		const kept = live ? undefined : getOrderCache(sourcesKey(key));
		const cached = live ?? (kept && Date.now() - kept.at < SOURCES_FRESH ? kept.value as SourceCheck[] : undefined);
		if (cached && !staleVidfast(key, cached) && !staleRive(key, cached) && !staleVixsrc(key, cached) && !staleHydrahd(key, cached)) {
			const sources = opening ? retryUnanswered(key, title, type, year, selectedId, cached, known.at) : cached;
			const checking = sources.some(s => s.state === 'checking');
			return { available: known.value === true ? true : checking ? null : false, sources, inCinemas };
		}
		// Known, but which sources have it isn't (or is old): asked again, each shown as it goes,
		// while the button keeps the answer it had.
	}
	startCheck(key, title, type, year, selectedId);
	const sources = progress.get(key) ?? [];
	const checking = sources.some(s => s.state === 'checking');
	const available = sources.some(watchableSource) ? true : !sources.length || checking ? null : false;
	return { available, sources, inCinemas };
}

/**
 * Whether a film is still only in cinemas (cinemas.ts), for the warning by its Watch button:
 * undefined until TMDB has answered (asked once, kept 6 hours). Never for a series.
 */
const cinemaKnown = new Map<string, { at: number; only: boolean }>();
const cinemaAsking = new Set<string>();
function inCinemasFor(key: string, title: string, type: string, year: string, selectedId: number): boolean | undefined {
	if (type !== 'movie') return false;
	const known = cinemaKnown.get(key);
	if (known && Date.now() - known.at < 6 * HOUR) return known.only;
	if (!cinemaAsking.has(key)) {
		cinemaAsking.add(key);
		byTmdbId(title, type, year, selectedId)
			.then(async (what) => Boolean(what && (await filmOnlyInCinemas(what.id)) !== null))
			.catch(() => false)
			.then((only) => {
				cinemaKnown.set(key, { at: Date.now(), only });
				cinemaAsking.delete(key);
			});
	}
	return known?.only;
}

/**
 * Inventory (scripts/inventory/): one source's answer for one TMDB title, by the same checks the
 * Watch button uses. `refused`: the site turned the question away (its Cloudflare check, a limit),
 * so it isn't a "no"; `skip`: the source never has this kind of title (anime sites and non-anime).
 * Movy, Vidfast, Rive and HydraHD answer by playing in a desktop window (electronMovyFind): slow but counted.
 */
// Aniwave temporarily omitted while aniwaves.ru is down/parked (keep aniwave.ts for later).
export const INVENTORY_SOURCES = ['Showbox', '7Movies', 'Movy', 'Vidfast', 'Rive', 'Vixsrc', 'HydraHD', 'Tubi', 'Xumo Play', 'Plex', 'Pluto TV', 'Internet Archive', 'Library of Congress', 'NFB', 'ARTE', 'YouTube', 'HiAnime', 'KickAssAnime', 'AniPM', 'AniDream', 'Fanyme', 'Animegg', 'AnimeSuge'] as const;
export type InventoryAnswer = 'yes' | 'no' | 'listed' | 'refused' | 'skip' | 'not ready' | 'no answer' | 'rate limited' | 'unconfirmed';

export async function inventoryCheck(source: string, kind: 'movie' | 'tv', id: number, title: string, year: string, anime: boolean, imdb = '', original = ''): Promise<InventoryAnswer> {
	const show = () => seriesFor(title, year, id);
	let locked = false;
	if (source === 'Rive') {
		const slot = kind === 'tv' ? 1 : 0;
		return (await checkRive({ type: kind, id, season: slot, episode: slot })).state;
	}
	if (source === 'Movy') {
		return movyInventoryCheck(kind === 'movie' ? { type: 'movie', id, season: 0, episode: 0 } : { type: 'tv', id, season: 1, episode: 1 }, title, year, imdb, original);
	}
	const animeOnly = source === 'Aniwave' || source === 'HiAnime' || source === 'KickAssAnime' || source === 'AniPM' || source === 'AnimeSuge' || source === 'Fanyme' || source === 'AniDream' || source === 'Animegg';
	if (animeOnly && !anime) return 'skip';
	// Tubi and Xumo answer from their whole list, which takes minutes to make the first time: a
	// "no" said before it's ready would be wrong, so the scan asks again later.
	if (source === 'Tubi' && !(await tubiCatalogCounts())) return 'not ready';
	if (source === 'Xumo Play' && !(await xumoCatalogCounts())) return 'not ready';
	if (source === 'NFB' && !(await nfbCatalogCounts())) return 'not ready';
	if (source === 'ARTE' && !(await arteCatalogCounts())) return 'not ready';
	if (source === 'Library of Congress' && kind === 'tv') return 'skip';
	if (source === '7Movies') return checkVidrift(kind === 'movie' ? { type: 'movie', id } : { type: 'tv', id, season: 1, episode: 1 });
	/** With its original name from TMDB's list, TMDB is only asked about the few films a name matches. */
	const facts = () => filmFacts(id, title, year, original || title);
	if (source === 'Vixsrc') {
		const fast = await vixsrcCatalogHas(kind, id);
		if (fast === null) return 'not ready';
		return fast ? 'yes' : 'no';
	}
	const ask = async (): Promise<boolean> => {
		switch (source) {
			case 'Showbox': return onShowbox(title, kind, year);
			case 'Movy': return onMovy(
				kind === 'movie' ? { type: 'movie', id } : { type: 'tv', id, season: 1, episode: 1 },
				{ start: () => true, keep: () => true }
			);
			case 'Vidfast': {
				const full = { type: kind, id, season: kind === 'tv' ? 1 : 0, episode: kind === 'tv' ? 1 : 0 };
				return Boolean(await vidfastStream(vidfastShareKey(full)));
			}
			case 'HydraHD': {
				const full = { type: kind, id, season: kind === 'tv' ? 1 : 0, episode: kind === 'tv' ? 1 : 0 };
				const result = await checkHydrahd(full);
				return Boolean(result.url);
			}
			case 'Vixsrc': {
				const fast = await vixsrcCatalogHas(kind, id);
				if (fast !== null) return fast;
				const full = { type: kind, id, season: kind === 'tv' ? 1 : 0, episode: kind === 'tv' ? 1 : 0 };
				return Boolean(await vixsrcStream(vixsrcShareKey(full)));
			}
			// Films by IMDb id too, when TMDB has one (a same-named film of that year isn't counted).
			case 'Tubi': return kind === 'movie' ? (await tubiFilm(title, year, 5 * 60_000, imdb || undefined, () => (locked = true))).length > 0 : onTubi(title, kind, year, show, undefined, () => (locked = true));
			case 'Xumo Play': return onXumo(title, kind, year, show);
			case 'Plex': return onPlex(title, kind, year, show);
			case 'Pluto TV': return onPluto(title, kind, year, show);
			case 'Library of Congress': return locFilm(id).length > 0;
			case 'NFB': return onNfb(title, kind, year, id, kind === 'movie' ? facts() : undefined);
			case 'ARTE': return onArte(title, kind, year, id, kind === 'movie' ? facts() : undefined);
			case 'Internet Archive':
				if (kind === 'tv') {
					if (hasArchiveSeries(title, year)) return true;
					const series = await show();
					return Boolean(series && (await archiveSeriesFiles(series, title, year, 18000)).size);
				}
				return archiveMovies(title, year).length > 0 ||
					(await discoveredFilmCopies(id, title, year)).some((copy) => copy.source === 'Internet Archive');
			case 'YouTube': {
				const exact = await publisherMatches(title, year, kind, `${kind}:${id}`);
				if (exact.some((w) => cachedListing(w.videoId) !== 'unavailable')) return true;
				if (kind === 'movie') {
					const found = (await youtubeMoviesSoon(title, year, id).catch(() => [])).filter((w) => cachedListing(w.videoId) !== 'unavailable');
					if (found.some((w) => !w.drm)) return true;
					if (found.some((w) => w.drm)) {
						locked = true;
						return false;
					}
					return false;
				}
				const found = await show();
				return Boolean(found && (await channelFiles(found, 15_000)).size);
			}
			case 'Aniwave': return onAniwave(title, kind, year, id);
			case 'HiAnime': return onHianime(title, kind, year, id);
			case 'KickAssAnime': return onKaa(title, kind, year, id);
	case 'AniPM': return onAnipm(title, kind, year, id);
	case 'AniDream': return onAnidream(title, kind, year, id);
			case 'AnimeSuge': return onAnimesuge(title, kind, year, id);
			case 'Fanyme': {
				if (kind === 'movie') return Boolean(await waitForListing('Fanyme', fanymeFilm(title, year, true, id), 50_000));
				const series = await tmdbShow(title, year, id);
				return Boolean(series && (await fanymeFiles(series, title, 50_000, () => noteNoAnswer('Fanyme'))).size);
			}
			case 'Animegg': {
				if (kind === 'movie') return Boolean((await waitForListing('Animegg', animeggFilm(title, year), 50_000))?.length);
				const series = await tmdbShow(title, year, id);
				return Boolean(series && (await animeggSeriesFiles(series, title, 50_000, () => noteNoAnswer('Animegg'))).size);
			}
		}
		throw new Error(`unknown source ${source}`);
	};
	const began = Date.now();
	let yes = false;
	try {
		yes = await ask();
	} catch {
		// A failed lookup (rate limit, broken page, timeout) is not a "no".
		noteNoAnswer(source);
		return 'no answer';
	}
	if (yes) return 'yes';
	// On the source, but only copy-protected: counted for the source, not for Catalog.
	if (locked) return 'listed';
	if (refusedLately(source)) return 'refused';
	// Its site, or the metadata lookups nearly every check leans on (TMDB's names and disambiguation, AniList's
	// anime film entries for anime sites), didn't answer meanwhile: that's no "no" either.
	if (noAnswerSince(source, began) || noAnswerSince('TMDB', began) || noAnswerSince('AniList', began)) return 'no answer';
	// Failed on the way, or too slow: not a "no", so it's asked again later (Home Alone, 2026-12-13).
	return sourceUnsure(source, { type: kind, id, season: 1, episode: 1 }) ? 'no answer' : 'no';
}
