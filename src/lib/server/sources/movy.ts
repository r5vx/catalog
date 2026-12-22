/**
 * Movy (www.movy.sc; moved from movy.sx in December 2026): films and TV that Showbox and 7Movies
 * may not have — old films especially (The She Beast, 2026-10-17). Asked by TMDB id, season and
 * episode, like 7Movies.
 *
 * Its lookups only answer its own page, so the desktop app opens that page out of sight and
 * notes the video playlist its player asks for (electron/main.cjs, `findOnMovy`). It tries its
 * servers in turn: a "yes" in 5–25 s, a "no" once all 13 with the original audio have failed
 * (the other 5 only have dubs). Two at once at most. Answers are kept (a "yes" 40 minutes, the
 * video server's links being short-lived; a "no" 6 hours), and a lookup under way is shared —
 * two TVs starting the same thing, or the Watch button and the player, wait on the one.
 *
 * Its servers' copies of one film can be very different, and the first to answer isn't always the best
 * one (see "its servers" below).
 *
 * Its video server (sun.paleoak.top at the time) wants movy's address as Referer, so the video
 * comes through Catalog's relay (/api/watch/relay). Ordinary H.264 up to 1080p, 5 s pieces.
 * Only in the desktop app: elsewhere (npm run dev) Movy never has anything.
 */
import type { FileOption } from '../showbox';
import { getOrderCache, saveOrderCache } from '../db/queries';
import { electronMovyFind } from '../electron-fetch';
import { tmdbGet } from '../metadata/tmdb';
import { playlistFacts, type PlaylistFacts } from '../playlistFacts';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';
import { noteNoAnswer } from '../noAnswer';

const SITE = 'https://www.movy.sc';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;

/** What movy's video server expects to be asked with. */
export const MOVY_HEADERS = { 'User-Agent': UA, Referer: `${SITE}/` };

/** A dubbed copy's language (its dub servers: Munich/Berlin German, Paris French, Delhi Hindi, Cancun Spanish). */
export type MovyDub = 'es' | 'fr' | 'de' | 'hi';
export const MOVY_DUB_NAMES: Record<MovyDub, string> = { es: 'Spanish', fr: 'French', de: 'German', hi: 'Hindi' };

/** `server`: that one of its servers' copy ("oakland"). Without it, the best one known, else the first to answer. */
type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number; dub?: MovyDub; server?: string };

/** A Movy copy's share key: `movy:<tv|movie>:<TMDB id>:<season>:<episode>[:<dub language>|:@<server>]`. */
export function movyShareKey(what: What): string {
	return `movy:${what.type}:${what.id}:${what.season}:${what.episode}${what.dub ? `:${what.dub}` : what.server ? `:@${what.server}` : ''}`;
}

export function parseMovyShareKey(shareKey: string): What | null {
	const m = shareKey.match(/^movy:(tv|movie):(\d+):(\d+):(\d+)(?::(es|fr|de|hi)|:@([a-z]{2,20}))?$/);
	if (!m) return null;
	return { type: m[1] as 'tv' | 'movie', id: Number(m[2]), season: Number(m[3]), episode: Number(m[4]), ...(m[5] ? { dub: m[5] as MovyDub } : {}), ...(m[6] ? { server: m[6] } : {}) };
}

/** Movy's copy of a film or episode (fid -5). Listed after the other sources' copies. */
export function movyCopy(what: What): FileOption {
	return { fid: -5, quality: 'HD', name: 'Movy', size: '', source: 'Movy', shareKey: movyShareKey(what) };
}

/** Movy's dubbed copy in a profile's audio language (fid -9): listed first for that profile (audioLanguage.ts). */
export function movyDubCopy(what: What, dub: MovyDub): FileOption {
	const language = MOVY_DUB_NAMES[dub];
	return { fid: -9, quality: 'HD', name: `Movy · ${language}`, size: '', source: 'Movy', audio: language, shareKey: movyShareKey({ ...what, dub }) };
}

const pageFor = (what: What) =>
	what.type === 'tv' ? `${SITE}/tv/${what.id}/${what.season}/${what.episode}?play=true` : `${SITE}/movie/${what.id}?play=true`;

const known = new Map<string, { at: number; url: string | null; server?: string }>();

/* ------------------------------------------------ its servers */

/*
 * Movy has thirteen servers with the original sound, and its player stays on the first that answers.
 * Wildwood's first two had a copy 123 minutes long, the film being 130, while four others had the whole
 * one, three in 1080p (a friend's report, 2026-12-13). So once the first has answered, and is playing, the rest
 * are looked at in the same hidden page (electron/main.cjs, lookAtTheRest), and how long and how sharp
 * each copy is, is read from its playlist. The best is what Movy plays from then on: here, kept for a few
 * days, and in the player, which moves to it when the one playing is clearly worse (/api/watch/movy-servers).
 *
 * Only for something played, or about to be (a film's page open that only Movy has): a Watch button's
 * check stops at the first answer, as most titles have another source.
 */
type Found = { server: string; url: string };
type Served = PlaylistFacts & { server: string };
const SERVERS_KEPT = 3 * 24 * 60 * MINUTE;
const serversKey = (shareKey: string) => `movy-servers|${shareKey}`;
/** Those being looked at now, by the copy's share key. */
const looking = new Map<string, Promise<Served[]>>();
/** Which server's copy was last handed out for a share key without one. */
const handedOut = new Map<string, string>();

function keptServers(shareKey: string): Served[] | null {
	const kept = getOrderCache(serversKey(shareKey));
	return kept && Date.now() - kept.at < SERVERS_KEPT ? (kept.value as Served[]) : null;
}

/** How good a copy is, in Mbps: a smaller picture counts for less, one whose size isn't known for a little less. */
const worth = (copy: Served) => Math.min(copy.mbps, 10) * (copy.height >= 1000 ? 1 : copy.height >= 700 ? 0.6 : copy.height ? 0.25 : 0.85);

/**
 * The copies that are the whole thing: as long as TMDB says it is, or when none is (another cut, or TMDB
 * doesn't know), as long as most of them are. One minutes short is cut, or filmed in a cinema.
 */
function wholeOnes(copies: Served[], runtime: number): Served[] {
	const near = (length: number) => copies.filter((copy) => Math.abs(copy.minutes - length) <= Math.max(2, length * 0.035));
	const byTmdb = runtime ? near(runtime) : [];
	if (byTmdb.length) return byTmdb;
	const lengths = copies.map((copy) => copy.minutes).sort((a, b) => a - b);
	return near(lengths[Math.floor(lengths.length / 2)]);
}

/** The best measured copy: full-length first, then height/bitrate. The fastest server is not preferred. HEVC only when there's nothing else. */
function bestOf(copies: Served[], first: string, runtime: number): Served | undefined {
	const plain = copies.filter((copy) => !copy.hevc);
	const whole = wholeOnes(plain.length ? plain : copies, runtime);
	const best = [...whole].sort((a, b) => worth(b) - worth(a))[0];
	const started = whole.find((copy) => copy.server === first);
	return best ?? started;
}

async function runtimeOf(what: What): Promise<number> {
	if (what.type !== 'movie') return 0;
	return (await tmdbGet<{ runtime?: number | null }>(`/movie/${what.id}`))?.runtime || 0;
}

/** A server's copy that had to be asked for again at once isn't playing: the next best goes before it. */
function putLast(shareKey: string, server: string): void {
	const copies = keptServers(shareKey);
	if (!copies || copies.length < 2 || copies[0].server !== server) return;
	saveOrderCache(serversKey(shareKey), [...copies.slice(1), copies[0]], Date.now());
}

/** Notes that the rest are being looked at, for `movyServers` to wait on. */
function lookingAt(shareKey: string, what: What, rest: Promise<Found[]>): Promise<Served[]> {
	const late = new Promise<Found[]>((done) => setTimeout(() => done([]), 45_000).unref?.());
	const work = Promise.race([rest, late]).then((all) => (all.length ? noteServers(shareKey, what, all) : [])).catch((): Served[] => []);
	looking.set(shareKey, work);
	void work.finally(() => setTimeout(() => looking.get(shareKey) === work && looking.delete(shareKey), 5000).unref?.());
	return work;
}

/** Looks at what each server that has it gave, keeps that, and makes the best the one Movy plays next time. */
async function noteServers(shareKey: string, what: What, found: Found[]): Promise<Served[]> {
	// (A server named twice counts once.)
	const each = [...new Map(found.map((one) => [one.server, one])).values()];
	const copies = (await Promise.all(each.map(async ({ server, url }): Promise<Served[]> => {
		trustVideoHost(url, 'movy');
		known.set(movyShareKey({ ...what, server }), { at: Date.now(), url, server });
		const facts = await playlistFacts(url, MOVY_HEADERS).catch(() => null);
		return facts?.minutes ? [{ server, ...facts }] : [];
	}))).flat();
	if (!copies.length) return [];
	const best = bestOf(copies, found[0].server, await runtimeOf(what));
	const sorted = [...copies].sort((a, b) => Number(b === best) - Number(a === best) || worth(b) - worth(a));
	saveOrderCache(serversKey(shareKey), sorted, Date.now());
	const url = best && found.find((one) => one.server === best.server)?.url;
	if (best && url) known.set(shareKey, { at: Date.now(), url, server: best.server });
	return sorted;
}

export type MovyServers = {
	/** The server whose copy was started, and the best measured one (always chosen when different). */
	playing: string;
	better: string;
	/** The copies are of one length: moving between them keeps the place. */
	sameLength: boolean;
	copies: (FileOption & { mbps: number; minutes: number; height: number })[];
};

/**
 * Movy's copies of something, one a server, best first; waits for them to be looked at, when that's going
 * on. `address`: the playlist being played, to tell whose it is. `look`: they're looked at now if they
 * haven't been (its link came from a Watch button's check).
 */
export async function movyServers(shareKey: string, address = '', look = Boolean(address)): Promise<MovyServers | null> {
	const what = parseMovyShareKey(shareKey);
	if (!what || what.dub || what.server) return null;
	let copies = (await looking.get(shareKey)) ?? keptServers(shareKey);
	if (!copies && look) {
		const rest = new Promise<Found[]>((done) => {
			void electronMovyFind(pageFor(what), undefined, 'movy', undefined, { onServers: done }).then(({ url }) => !url && done([]));
		});
		copies = await lookingAt(shareKey, what, rest);
	}
	if (!copies?.length) return null;
	const its = copies.find((copy) => known.get(movyShareKey({ ...what, server: copy.server }))?.url === address)?.server;
	const playing = its ?? handedOut.get(shareKey) ?? copies[0].server;
	const now = copies.find((copy) => copy.server === playing);
	// (Servers with the very same file: one of them is enough to pick from.)
	const seen = new Set<string>();
	const different = copies.filter((copy) => {
		const file = `${copy.height}|${copy.mbps}|${Math.round(copy.minutes)}`;
		return !seen.has(file) && seen.add(file);
	});
	return {
		playing,
		better: copies[0].server === playing ? '' : copies[0].server,
		sameLength: !now || Math.abs(now.minutes - copies[0].minutes) < 1,
		copies: different.map((copy) => ({
			fid: -500 - [...copy.server].reduce((n, letter) => (n * 31 + letter.charCodeAt(0)) % 9000, 7),
			quality: copy.height >= 1000 ? '1080p' : copy.height >= 700 ? '720p' : copy.height ? '480p' : 'HD',
			name: copy.server.replace(/^./, (letter) => letter.toUpperCase()), size: '', source: 'Movy', ...(copy.hevc ? { hevc: true } : {}),
			shareKey: movyShareKey({ ...what, server: copy.server }),
			mbps: copy.mbps, minutes: copy.minutes, height: copy.height
		}))
	};
}

/**
 * Lookups take turns, two at a time (each is a page open on the computer for up to 50 s).
 *
 * Something about to play is "urgent": it goes to the front, and if both places are taken by
 * Watch-button checks, one of those makes way at once (it goes back in line, so its title is
 * still checked). Before, a film picked to play waited minutes behind the checks of every
 * title looked at on the way (The Narrow Margin, 2026-10-17: movy itself found it in 5 s).
 *
 * A Watch-button check also has a say (`Wanted`): `start` — still worth starting when its turn
 * comes (no other source has it yet, and its page is still open); `keep` — still worth
 * finishing (its page is still open). Called off otherwise, and nothing is kept about it.
 */
export type Wanted = { start: () => boolean; keep: () => boolean };
type Lookup = { urgent: boolean; wanted: Wanted; result: Promise<string | null>; controller?: AbortController };
type Turn = { lookup: Lookup; go: () => void };

const ALWAYS: Wanted = { start: () => true, keep: () => true };
const AT_ONCE = 2;
const asking = new Map<string, Lookup>();
const waiting: Turn[] = [];
const running = new Set<Lookup>();
const MADE_WAY = 'made way';

function nextTurns() {
	while (running.size < AT_ONCE && waiting.length) {
		const turn = waiting.shift()!;
		running.add(turn.lookup);
		turn.lookup.controller = new AbortController();
		turn.go();
	}
	// Something about to play is waiting: a running check makes way for each one.
	let urgentWaiting = waiting.filter((t) => t.lookup.urgent).length;
	for (const lookup of running) {
		if (!urgentWaiting) break;
		if (lookup.urgent || lookup.controller!.signal.aborted) continue;
		lookup.controller!.abort(MADE_WAY);
		urgentWaiting--;
	}
}

function takeTurn(lookup: Lookup): Promise<void> {
	return new Promise((go) => {
		if (lookup.urgent) waiting.unshift({ lookup, go });
		else waiting.push({ lookup, go });
		nextTurns();
	});
}

function done(lookup: Lookup) {
	running.delete(lookup);
	nextTurns();
}

/**
 * The video playlist for a Movy copy, or null when Movy hasn't got it (or didn't answer in
 * time — not kept then, so it's asked again next time). `wanted`: only for the Watch button's
 * check; without it, the lookup is for something about to play, and Movy's other servers are looked at
 * too, after the answer.
 */
export async function movyStream(shareKey: string, fresh = false, wanted?: Wanted): Promise<string | null> {
	const url = await found(shareKey, fresh, wanted);
	const server = known.get(shareKey)?.server;
	if (url && server) {
		if (handedOut.size > 300) handedOut.delete(handedOut.keys().next().value!);
		handedOut.set(shareKey, server);
	}
	return url;
}

/**
 * What a Movy copy's pieces are kept under on this computer (episodeDownloads.ts): with the server they
 * came from. Under Movy's name alone, one server's pieces were played into another's playlist.
 */
export function movyCopyName(shareKey: string): string {
	const what = parseMovyShareKey(shareKey);
	const server = handedOut.get(shareKey);
	return what && !what.dub && !what.server && server ? movyShareKey({ ...what, server }) : shareKey;
}

function found(shareKey: string, fresh: boolean, wanted: Wanted | undefined): Promise<string | null> {
	const what = parseMovyShareKey(shareKey);
	if (!what) return Promise.resolve(null);
	const kept = known.get(shareKey);
	if (kept && !fresh) {
		const age = Date.now() - kept.at;
		if (kept.url ? age < 40 * MINUTE : age < 6 * 60 * MINUTE) return Promise.resolve(kept.url);
	}
	if (kept?.server && fresh && Date.now() - kept.at < 30 * MINUTE) putLast(shareKey, kept.server);
	const under = asking.get(shareKey);
	if (under) {
		// About to play, and a check of the same thing is already on it: it becomes urgent.
		if (!wanted && !under.urgent) {
			under.urgent = true;
			under.wanted = ALWAYS;
			const at = waiting.findIndex((t) => t.lookup === under);
			if (at > 0) waiting.unshift(...waiting.splice(at, 1));
			nextTurns();
		}
		return under.result;
	}

	const lookup: Lookup = { urgent: !wanted, wanted: wanted ?? ALWAYS, result: Promise.resolve(null) };
	lookup.result = (async () => {
		try {
			for (;;) {
				await takeTurn(lookup);
				const controller = lookup.controller!;
				if (controller.signal.aborted || !lookup.wanted.start()) {
					done(lookup);
					if (controller.signal.reason === MADE_WAY) continue;
					return null;
				}
				const watch = setInterval(() => {
					if (!lookup.wanted.keep()) controller.abort('not wanted');
				}, 1000);
				const answer = await lookUp(shareKey, what, controller.signal, lookup.urgent);
				clearInterval(watch);
				done(lookup);
				// Made way for something about to play: back in line.
				if (controller.signal.aborted && controller.signal.reason === MADE_WAY) continue;
				return answer;
			}
		} finally {
			asking.delete(shareKey);
		}
	})();
	asking.set(shareKey, lookup);
	return lookup.result;
}

async function lookUp(shareKey: string, what: What, signal: AbortSignal, look: boolean): Promise<string | null> {
	const any = !what.dub && !what.server;
	const best = any ? keptServers(shareKey)?.[0]?.server : undefined;
	/** Every server that has it, some seconds after the first. */
	let heard: ((found: Found[]) => void) | undefined;
	const rest = any && look && !best ? new Promise<Found[]>((done) => (heard = done)) : null;
	let { url, error, server } = await electronMovyFind(pageFor(what), signal, 'movy', what.dub, { server: what.server ?? best, onServers: heard });
	// (The best one the other day hasn't got it now: whichever has.)
	if (!url && best && error !== 'cancelled') {
		saveOrderCache(serversKey(shareKey), [], 0);
		({ url, error, server } = await electronMovyFind(pageFor(what), signal, 'movy'));
	}
	if (url) {
		// Its server (and those its playlists name) may now be fetched through the relay.
		trustVideoHost(url, 'movy');
		known.set(shareKey, { at: Date.now(), url, server });
		if (!what.dub) noteSourceAnswer('Movy', what, true);
		if (rest) void lookingAt(shareKey, what, rest);
		return url;
	}
	// Every one of its servers said no: kept 6 hours, and its copies aren't listed for it for a
	// while (sourceAnswers.ts). Too slow to answer: tried again after 10 minutes. Anything else
	// (called off, not in the desktop app): not kept. (One server's "no" says nothing of the others'.)
	if (error === 'none') {
		known.set(shareKey, { at: Date.now(), url: null });
		if (any) noteSourceAnswer('Movy', what, false);
	}
	if (error === 'timeout' && any) {
		noteSourceAnswer('Movy', what, 'unsure');
		// The title page reads this: a timed-out lookup is "no answer", not "unavailable".
		noteNoAnswer('Movy');
	}
	if (error === 'timeout') known.set(shareKey, { at: Date.now() - 6 * 60 * MINUTE + 10 * MINUTE, url: null });
	return null;
}

/** Whether Movy has a film or episode (the Watch button's check). */
export async function onMovy(what: Omit<What, 'season' | 'episode'> & { season?: number; episode?: number }, wanted: Wanted): Promise<boolean> {
	return Boolean(await movyStream(movyShareKey({ season: 0, episode: 0, ...what }), false, wanted));
}
