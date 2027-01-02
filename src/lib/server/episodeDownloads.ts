/**
 * Videos downloaded ahead, as they're watched: 7Movies' and Movy's, Showbox's on the computer
 * itself (streamLink.ts), and every other source whose video comes through the relay.
 *
 * Their servers are slow over pieces they haven't got yet (2026-10-24, AHS S13E9 and SVU): most
 * pieces come in a second or two, but some take 20 s to 4 minutes, trickling all the while, and
 * asking again only joins the same slow fetch. The relay asked a few pieces ahead of the player,
 * so one slow piece held up everything behind it and the TV ran dry ("slowest 222 s").
 *
 * Measured on stretches nobody had played: a pool of downloads that keeps going past slow pieces
 * gets 7Movies at 2.4–5.2x real time (10 at once) and Movy at 1.6–1.9x (4–5 at once; it refuses
 * a sixth). So once an episode plays from either, the computer keeps downloading the rest of it,
 * in order from where it's being watched, onto its disk; the player and the TVs are handed the
 * pieces from there. The next episode can be downloaded the same way while this one plays
 * (`downloadAhead`), so it starts with nothing to wait for.
 *
 * Pieces are kept by copy and number ("vidrift:tv:2734:28:3:avc~v0", piece 41), not by address:
 * the sources' addresses change every time a link is fetched. The relay puts both in the
 * addresses it hands the player (`copy=`, `n=`).
 *
 * It's most of what Catalog ever downloads, so past the next few pieces it gives way to whatever
 * else is on the line (lineRoom.ts).
 *
 * In what order (2026-12-14, Wonder Man S1E5: 14 s to start and 14 s more after Skip Recap):
 *   - a piece the video is waiting for, or will be within SOON_SECONDS: at once, and from Showbox in
 *     parts (pieceDownload.ts), with nothing else starting until it's here;
 *   - the picture and the sound of a video together, whichever runs out first. The sound was a
 *     copy of its own, with half the downloads, so it was whole in a minute while the picture waited;
 *   - where a Skip button lands (`landingsOf`), once the next half minute is here;
 *   - then the rest in order, as far past the spot as its kind goes (`reachOf`), and the next episode.
 *
 * Disk: in %APPDATA%\Catalog\downloads-ahead, an episode's pieces deleted 6 hours after they were
 * last used, at most what Settings → Library allows (20 GB unless changed), and never leaving
 * under 5 GB free on the disk.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, statfsSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './db';
import { readSettings } from './settings';
import { downloadPiece, type PieceDownload } from './pieceDownload';
import { showboxAheadAllowed } from './showboxDownloadRoom';
import { beforeDownloads, giveWay } from './lineRoom';

export type DownloadKind = 'vidrift' | 'movy' | 'showbox' | 'vidfast' | 'other';

/** Downloads at once, for all viewers together. Movy refuses a sixth; one is left for the rest. */
// (Febbox gives each download 2-5 Mbps and about 13 together, so six fill it: a 1080p copy needs ~3.4.
// Vidfast sends each connection about 1.2 Mbps (report #401): four came to 4.8 Mbps and its 6.1 Mbps
// 1080p copy ran dry, so it gets six of its own. Other sources' servers send each one fast, and how
// many at once they put up with isn't known: they keep four.)
// Showbox: one picture piece at a time (pieceDownload splits it over up to 20 connections so a
// 4K piece can keep up with ~9 Mbps) plus the sound piece. Six picture pieces at once over one
// connection each competed for Febbox's ~13 Mbps total and starved the piece being watched
// (Doomsday's 4K file loaded for ~20 s, then buffered; 2027-01-01).
const AT_ONCE: Record<DownloadKind, number> = { vidrift: 10, movy: 4, showbox: 2, vidfast: 6, other: 4 };
/** Servers that send part of a piece when asked, so one can come over several connections. */
const IN_PARTS: Record<DownloadKind, boolean> = { vidrift: false, movy: false, showbox: true, vidfast: false, other: false };
/** The next pieces after the one the player asked for last never wait for anything else on the line. */
const SOON = 8;
/** A piece the video gets to within this many seconds is hurried. */
const SOON_SECONDS = 20;
/** Where a Skip button lands is fetched once this much past the spot is here. */
const LANDINGS_AFTER = 30;
/** Pieces this small (sound) are never stopped to make room: they're here in a moment. */
const SMALL = 400_000;
/** How long a piece is when its playlist didn't say. */
const USUAL_PIECE = 6;
const KEEP_MS = 6 * 60 * 60 * 1000;
/** How much the episodes downloaded ahead may take (Settings → Library), in GB. */
export const DOWNLOAD_LIMITS_GB = [5, 10, 20, 50, 100] as const;
const DEFAULT_GB = 20;
export function downloadsAheadLimitGb(): number {
	const saved = Number(readSettings().downloadsAheadGb);
	return (DOWNLOAD_LIMITS_GB as readonly number[]).includes(saved) ? saved : DEFAULT_GB;
}
const MIN_FREE = 5 * 1024 ** 3;
/** Nobody has asked for a piece of it for this long: it's no longer being watched. */
const WATCHED_MS = 15 * 60 * 1000;
/** A next episode downloaded ahead and never started: given up after this long. */
const AHEAD_MS = 2 * 60 * 60 * 1000;

type Job = {
	copy: string;
	kind: DownloadKind;
	dir: string;
	urls: string[];
	/** When each piece starts in the video, in seconds, and the end of the last one. */
	starts: number[];
	/** About how big each piece is, in bytes, where the playlist says (Showbox's does). */
	sizes: number[];
	headers: Record<string, string>;
	/** Where it's being watched: downloading goes on in order from here. */
	from: number;
	askedAt: number;
	/** Downloaded for later (the next episode), not being watched yet: comes after the others. */
	later: boolean;
	done: Set<number>;
	going: Map<number, PieceDownload>;
	failures: Map<number, number>;
	/** Pieces the relay is fetching itself, to hand on in parts (watching). */
	apart: Set<number>;
	/** Pieces where a Skip button lands (landingsOf). */
	landings: number[];
	/** How big its pieces are, as a rule, in bytes. */
	usualBytes: number;
	/** Watched to the end (finishedWith): its pieces go once nobody's asked for one for a while. */
	finishedAt?: number;
	/** A new episode fetched before anyone plays it: not deleted for being unused until then. */
	keepUntil?: number;
	/** Only this many pieces from the start, while nobody's playing it (a show's page was opened). */
	most?: number;
};

const jobs = new Map<string, Job>();
/** Which copy and number each piece address is (for the relay's long-piece parts). */
const addresses = new Map<string, { copy: string; n: number }>();
const running: Record<DownloadKind, number> = { vidrift: 0, movy: 0, showbox: 0, vidfast: 0, other: 0 };

/** The video a copy is of: its picture and its sound ("…~v0", "…~a0") are downloaded as copies of their own. */
const videoOf = (copy: string) => copy.split('~')[0];

const root = () => join(dataDir, 'downloads-ahead');
const dirOf = (copy: string) => join(root(), createHash('sha1').update(copy).digest('hex').slice(0, 16));

/** Until when a folder's pieces are kept though unused (the file "keep-until" in it), or 0. */
function keptUntil(dir: string): number {
	try {
		return Number(readFileSync(join(dir, 'keep-until'), 'utf8')) || 0;
	} catch {
		return 0;
	}
}

/** The source a copy name belongs to, if it's one downloaded ahead (all relayed HLS sources, incl. future ones). */
export function downloadKindOf(copy: string): DownloadKind | null {
	if (copy.startsWith('vidrift:')) return 'vidrift';
	if (copy.startsWith('movy:')) return 'movy';
	if (copy.startsWith('showbox:')) return 'showbox';
	if (copy.startsWith('vidfast:')) return 'vidfast';
	if (/^[a-z0-9_-]+:/i.test(copy) && !copy.startsWith('debrid:')) return 'other';
	return null;
}

/**
 * A playlist of an episode's pieces, as the relay hands it on: its pieces' addresses now (they
 * change with each fresh link), how to ask for them, and how long and how big each one is.
 */
export function noteEpisode(copy: string, urls: string[], headers: Record<string, string>, pieces: { seconds: number; bytes: number }[] = []): void {
	const kind = downloadKindOf(copy);
	if (!kind || !urls.length) return;
	let job = jobs.get(copy);
	if (!job) {
		const dir = dirOf(copy);
		const done = new Set<number>();
		if (existsSync(dir)) {
			for (const name of readdirSync(dir)) if (/^\d+$/.test(name)) done.add(Number(name));
		}
		job = { copy, kind, dir, urls, starts: [], sizes: [], headers, from: 0, askedAt: 0, later: false, done, going: new Map(), failures: new Map(), apart: new Set(), landings: [], usualBytes: 0, keepUntil: keptUntil(dir) || undefined };
		jobs.set(copy, job);
		beforeDownloads();
		try {
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, 'copy.txt'), copy);
		} catch {}
	}
	job.urls = urls;
	job.headers = headers;
	let at = 0;
	job.starts = [0, ...urls.map((_, n) => (at += pieces[n]?.seconds > 0 ? pieces[n].seconds : USUAL_PIECE))];
	job.sizes = urls.map((_, n) => pieces[n]?.bytes || 0);
	// (How many pieces it has in all, for Downloads' list after a restart.)
	if (totals.get(job.dir) !== urls.length) {
		totals.set(job.dir, urls.length);
		try {
			writeFileSync(join(job.dir, 'total'), String(urls.length));
		} catch {}
	}
	urls.forEach((url, n) => addresses.set(url, { copy, n }));
	if (addresses.size > 20_000) for (const key of [...addresses.keys()].slice(0, 5_000)) addresses.delete(key);
}

/** Each folder's piece count as last written to its "total" file. */
const totals = new Map<string, number>();

export type AheadCopy = {
	/** The copy's name, as the relay names it ("vidrift:tv:2734:28:5:avc", "…~v0" for one quality of several). */
	copy: string;
	here: number;
	/** How many pieces it has in all; 0 when not known. */
	total: number;
	bytes: number;
	/** When it goes if nobody plays it again. */
	until: number;
	/** Being played, or downloaded, right now. */
	busy: boolean;
};

/** Every copy downloaded ahead that's on the disk now (for Downloads: "on this computer for now"). */
export function downloadsAheadList(): AheadCopy[] {
	if (!existsSync(root())) return [];
	const now = Date.now();
	const list: AheadCopy[] = [];
	for (const name of readdirSync(root())) {
		const dir = join(root(), name);
		try {
			const copy = readFileSync(join(dir, 'copy.txt'), 'utf8').trim();
			let here = 0;
			let bytes = 0;
			for (const piece of readdirSync(dir)) {
				if (!/^\d+$/.test(piece)) continue;
				here++;
				bytes += statSync(join(dir, piece)).size;
			}
			if (!here) continue;
			const job = jobs.get(copy);
			let total = job?.urls.length ?? 0;
			if (!total) {
				try {
					total = Number(readFileSync(join(dir, 'total'), 'utf8')) || 0;
				} catch {}
			}
			const busy = Boolean(job && (job.going.size > 0 || (job.askedAt && !job.later && now - job.askedAt < WATCHED_MS)));
			list.push({ copy, here, total, bytes, until: Math.max(statSync(dir).mtimeMs + KEEP_MS, keptUntil(dir)), busy });
		} catch {}
	}
	return list;
}

/** A copy downloaded ahead, deleted from Downloads. False while it's being played. */
export function removeAhead(copy: string): boolean {
	const job = jobs.get(copy);
	const now = Date.now();
	if (job && job.askedAt && !job.later && now - job.askedAt < WATCHED_MS) return false;
	if (job) {
		for (const going of job.going.values()) going.stop();
		job.going.clear();
		jobs.delete(copy);
	}
	forget(dirOf(copy));
	return true;
}

/** The copy and number of a piece address noted with `noteEpisode`. */
export const pieceKeyOf = (url: string) => addresses.get(url) ?? null;

/** Whether a copy is being downloaded ahead (its playlist came through the relay). */
export function hasDownloadJob(copy: string): boolean {
	return jobs.has(copy);
}

/** A piece already on disk, or null. */
export function storedPiece(copy: string, n: number): Buffer | null {
	const job = jobs.get(copy);
	if (!job?.done.has(n)) return null;
	try {
		return readFileSync(join(job.dir, String(n)));
	} catch {
		job.done.delete(n);
		return null;
	}
}

/**
 * Being watched at piece `n`: downloading carries on in order from there. `apart`: the relay is
 * fetching that piece itself (a long one, handed on as it comes: relayPieces.ts), so it isn't
 * fetched here as well: 7Movies' 28 MB pieces were downloaded twice over.
 */
export function watching(copy: string, n: number, apart = false): void {
	const job = jobs.get(copy);
	if (!job) return;
	if (apart) job.apart.add(n);
	job.from = n;
	job.askedAt = Date.now();
	job.later = false;
	touch(job);
	pump();
}

/**
 * A piece the player is asking for: from disk, or as soon as it's downloaded (it goes first).
 * Null when it couldn't be had (the relay then asks the plain way). `neededIn`: seconds until the
 * video gets to it (0: it's waiting for it now). Only then is it where the viewer is (watching):
 * a piece fetched ahead for a phone is left to the job's own order, so one ahead request doesn't
 * move the download point past the pieces before it.
 */
export async function wantedPiece(copy: string, n: number, neededIn = 0): Promise<Buffer | null> {
	const stored = storedPiece(copy, n);
	const job = jobs.get(copy);
	const current = neededIn <= 1;
	if (stored || !job || n >= job.urls.length) {
		if (job && current) watching(copy, n);
		return stored;
	}
	const soon = neededIn < SOON_SECONDS;
	if (soon) makeWay(job, n);
	const going = job.going.get(n);
	if (!going) start(job, n, current, soon);
	else if (soon) going.hurry();
	const coming = job.going.get(n);
	if (soon && coming) {
		// (Nothing else starts until it's here.)
		hurrying[job.kind]++;
		void coming.bytes.finally(() => {
			hurrying[job.kind]--;
			pump();
		});
	}
	if (current) watching(copy, n);
	return (await coming?.bytes) ?? storedPiece(copy, n);
}

/**
 * A piece something other than the player wants (its sound, to time subtitles by): from disk, or when
 * its turn comes. It isn't what the video is waiting for, so nothing makes way for it.
 */
export async function pieceInTurn(copy: string, n: number): Promise<Buffer | null> {
	// (Stopped to make way for the video, it waits for another turn.)
	for (let tries = 0; tries < 5; tries++) {
		const stored = storedPiece(copy, n);
		const job = jobs.get(copy);
		if (stored || !job || n >= job.urls.length) return stored;
		const failed = job.failures.get(n) ?? 0;
		if (!job.going.has(n)) {
			await new Promise<void>((begun) => {
				inTurn.push({ job, n, begun });
				pump();
			});
		}
		const bytes = await job.going.get(n)?.bytes;
		if (bytes || (job.failures.get(n) ?? 0) > failed) return bytes ?? null;
	}
	return null;
}
/** Pieces waiting for their turn, oldest first. */
const inTurn: { job: Job; n: number; begun: () => void }[] = [];
/** A piece requested through pieceInTurn has started downloading: wake its waiter. */
function beganPiece(job: Job, n: number): void {
	for (let i = inTurn.length - 1; i >= 0; i--) {
		const asked = inTurn[i];
		if (asked.job === job && asked.n === n) {
			inTurn.splice(i, 1);
			asked.begun();
		}
	}
}

/**
 * Where a Skip button would land in the video being watched, in seconds. The piece there (and the
 * next, when it lands at the end of one) is fetched before the rest, so skipping doesn't wait.
 */
export function landingsOf(copy: string, seconds: number[]): void {
	const video = videoOf(copy);
	for (const job of jobs.values()) {
		if (videoOf(job.copy) !== video) continue;
		const pieces = seconds
			.filter((at) => at > 0 && at < job.starts[job.starts.length - 1])
			.flatMap((at) => {
				const n = pieceAt(job, at);
				return job.starts[n + 1] - at < 5 ? [n, n + 1] : [n];
			});
		job.landings = [...new Set(pieces)].filter((n) => n < job.urls.length);
	}
	pump();
}

/** The piece a moment of the video is in. */
function pieceAt(job: Job, seconds: number): number {
	let n = 0;
	while (n + 1 < job.urls.length && job.starts[n + 1] <= seconds) n++;
	return n;
}

/**
 * A copy's pieces on disk (for the player's progress bar and its stats): their numbers, how
 * many it has altogether, and how many are downloading right now. Null if it isn't being downloaded.
 */
export function piecesHeld(copy: string): { held: number[]; total: number; going: number } | null {
	const job = jobs.get(copy);
	return job ? { held: [...job.done], total: job.urls.length, going: job.going.size } : null;
}

/** A finished episode's pieces stay this long after the last one was asked for (another TV may still be partway). */
const FINISHED_MS = 3 * 60 * 1000;

/** Whether a download job is this copy (or a quality/sound-track part of it, or its server-qualified Movy name). */
function sameDownload(jobCopy: string, copy: string): boolean {
	return jobCopy === copy || jobCopy.startsWith(`${copy}~`) || jobCopy.startsWith(`${copy}:@`);
}

/**
 * An episode or film watched to the end (`copy`: its share key; each of its qualities and sound
 * tracks goes): deleted a few minutes after nobody's asking for its pieces any more, so what's
 * kept is what's playing and what's next. (Past the space allowed, the oldest go first anyway.)
 */
export function finishedWith(copy: string): void {
	if (!copy) return;
	for (const job of jobs.values()) if (sameDownload(job.copy, copy)) job.finishedAt = Date.now();
}

/** Left for another copy or episode (each of its qualities and sound tracks): no more of it is fetched, unless it's played again. */
export function leftCopy(copy: string): void {
	for (const job of jobs.values()) {
		if (!copy || !sameDownload(job.copy, copy)) continue;
		// (A new episode being kept for later still comes, after what's being watched.)
		if ((job.keepUntil ?? 0) > Date.now()) {
			job.later = true;
			continue;
		}
		job.askedAt = 0;
		for (const going of job.going.values()) going.stop();
	}
	pump();
}

/** Whether a piece is here, or on its way. */
export function pieceComing(copy: string, n: number): boolean {
	const job = jobs.get(copy);
	return Boolean(job && (job.done.has(n) || job.going.has(n)));
}

/** The relay's own download of a piece came to nothing (watching's `apart`). */
export function pieceFailedApart(copy: string, n: number): void {
	jobs.get(copy)?.apart.delete(n);
}

/** A piece downloaded some other way (the relay's long-piece parts): kept like the rest. */
export function keepPiece(copy: string, n: number, bytes: Buffer): void {
	const job = jobs.get(copy);
	job?.apart.delete(n);
	if (!job || job.done.has(n) || bytes.length < 1000 || !roomFor(bytes.length)) return;
	try {
		writeFileSync(join(job.dir, String(n)), bytes);
		job.done.add(n);
		if (knownBytes !== null) knownBytes += bytes.length;
	} catch {}
}

/**
 * An episode nobody is playing yet, downloaded after what's being watched: the next episode while
 * this one plays, or a new episode the moment it's out (`keepUntil`: kept until then if nobody
 * plays it, where the others go after six hours unused). `most`: only that many pieces from the
 * start (a show's page was opened: enough that Play starts at once, the rest comes as it plays).
 */
export function downloadAhead(copy: string, keepUntil = 0, most = 0): void {
	const job = jobs.get(copy);
	if (!job) return;
	// (All of it once asked for whole; only its start when that's all anyone has asked for.)
	if (!most) job.most = undefined;
	else if (!job.askedAt) job.most = most;
	// (Asked again while still waiting to be played: downloading carries on for another while.)
	if (!job.askedAt || job.later) {
		job.later = true;
		job.askedAt = Date.now();
		// (Pieces that failed before get another go: the addresses are fresh ones.)
		job.failures.clear();
	}
	if (keepUntil > (job.keepUntil ?? 0)) {
		job.keepUntil = keepUntil;
		try {
			writeFileSync(join(job.dir, 'keep-until'), String(keepUntil));
		} catch {}
	}
	touch(job);
	pump();
}

/**
 * An episode started on because its show was being looked at, and then another was: its
 * downloading stops (what it has stays the usual while). Not one being watched, nor a new episode
 * being kept.
 */
export function stopAhead(copy: string): void {
	const job = jobs.get(copy);
	if (!job || !job.later || (job.keepUntil ?? 0) > Date.now()) return;
	job.askedAt = 0;
	for (const going of job.going.values()) going.stop();
}

/** How much is downloaded ahead, for Settings → Library. */
export function downloadsAheadBytes(): number {
	knownBytes ??= folderBytes(root());
	return knownBytes;
}
/** Counted once, then kept up to date as pieces come and episodes go. */
let knownBytes: number | null = null;

/* ------------------------------------------------ the pool */

/** Pieces the video is waiting for, or nearly: while there are any, nothing else of that kind starts. */
const hurrying: Record<DownloadKind, number> = { vidrift: 0, movy: 0, showbox: 0, vidfast: 0, other: 0 };

function pump(): void {
	cleanUp();
	askForRoom();
	// With less than the 5 GB disk reserve free (or at the downloads limit) no piece can be kept:
	// don't fetch ahead, or every piece would be downloaded over and over and thrown away, taking
	// the line from the piece the video is waiting for (a nearly full disk, 2027-01-02).
	const keep = keepRoom();
	for (const kind of Object.keys(AT_ONCE) as DownloadKind[]) {
		if (kind === 'showbox') {
			if (!keep) {
				// Only pieces a player or the relay is waiting for, in request order.
				for (const asked of inTurn.filter((a) => a.job.kind === 'showbox')) {
					if (running[kind] >= AT_ONCE[kind]) break;
					const at = inTurn.indexOf(asked);
					if (at < 0) continue;
					inTurn.splice(at, 1);
					if (!asked.job.done.has(asked.n) && !asked.job.going.has(asked.n)) start(asked.job, asked.n, false, !asked.job.later && !isShowboxSound(asked.job.copy));
					asked.begun();
				}
				continue;
			}
			// One picture piece at a time over many connections (pieceDownload.ts); its sound piece
			// runs alongside, but only as far as the video's timeline: choosing the earliest missing
			// piece of either keeps sound from racing minutes ahead (171 audio pieces while 21 video
			// pieces came in the first 90 s, 2027-01-02) and taking the line from the picture.
			while (running[kind] < AT_ONCE[kind]) {
				let pictureGoing = false;
				let soundGoing = false;
				for (const job of jobs.values()) {
					if (job.kind !== 'showbox' || job.later || !job.going.size) continue;
					if (isShowboxSound(job.copy)) soundGoing = true;
					else pictureGoing = true;
				}
				const next = nextPiece('showbox');
				if (!next) break;
				const sound = isShowboxSound(next.job.copy);
				if (sound ? soundGoing : pictureGoing) break;
				// The watched video's pieces come over many connections; sound and for-later pieces stay small.
				start(next.job, next.n, false, !next.job.later && !sound);
			}
			continue;
		}
		// A piece over several connections takes about all its server gives: only the one after it starts
		// meanwhile, so it's under way when the video gets to it. (Others are sent whole, and don't
		// come any sooner for keeping the rest waiting.)
		if (IN_PARTS[kind] && hurrying[kind]) {
			const next = keep && running[kind] <= hurrying[kind] ? nextPiece(kind) : null;
			if (next && !next.job.later) start(next.job, next.n, false);
			continue;
		}
		// (Pieces of sound are small: a few more at once where the server doesn't mind.)
		const most = IN_PARTS[kind] ? AT_ONCE[kind] * 2 : AT_ONCE[kind];
		for (const asked of inTurn.filter((a) => a.job.kind === kind)) {
			if (running[kind] >= most) break;
			const at = inTurn.indexOf(asked);
			if (at < 0) continue;
			inTurn.splice(at, 1);
			if (!asked.job.done.has(asked.n) && !asked.job.going.has(asked.n)) start(asked.job, asked.n, false);
			asked.begun();
		}
		while (keep && running[kind] < AT_ONCE[kind]) {
			const next = nextPiece(kind);
			if (!next) break;
			start(next.job, next.n, false);
		}
	}
}

/**
 * Whether Febbox's daily allowance has room for a whole video and the next one (showboxDownloadRoom.ts).
 * Not known, or not much left: what's being watched still comes a good way ahead (it would be
 * downloaded anyway), and of the next one only its start.
 */
let showboxRoom = false;
function askForRoom(): void {
	if (![...jobs.values()].some((j) => j.kind === 'showbox' && j.askedAt && Date.now() - j.askedAt < WATCHED_MS)) return;
	void showboxAheadAllowed().then((room) => {
		if (room === showboxRoom) return;
		showboxRoom = room;
		pump();
	});
}

/** How far past the spot a video is downloaded, in seconds. */
function reachOf(job: Job): number {
	if (job.kind === 'showbox') return showboxRoom ? Infinity : job.later ? 100 : 10 * 60;
	// (Far enough for any slow moment; a whole film in 4K would be 15 GB.)
	if (job.kind === 'other' || job.kind === 'vidfast') return 15 * 60;
	return Infinity;
}

/**
 * The next piece to fetch: of what's being watched before what's for later. With several videos
 * watched at once (one computer can serve several TVs), each gets an equal share of the
 * downloads first, the one with the least on its way going first; what's left over goes to
 * whichever can use it. Of one video's picture and sound, the one that runs out first.
 */
const isShowboxSound = (copy: string) => copy.startsWith('showbox:') && /~audio_/i.test(copy);

function nextPiece(kind: DownloadKind): { job: Job; n: number } | null {
	const now = Date.now();
	const videos = new Map<string, { jobs: Job[]; later: boolean; going: number; askedAt: number }>();
	for (const job of jobs.values()) {
		if (job.kind !== kind || !job.askedAt || now - job.askedAt >= (job.later ? AHEAD_MS : WATCHED_MS)) continue;
		const video = videos.get(videoOf(job.copy)) ?? { jobs: [], later: true, going: 0, askedAt: 0 };
		videos.set(videoOf(job.copy), video);
		video.jobs.push(job);
		video.later &&= job.later;
		video.going += job.going.size;
		video.askedAt = Math.max(video.askedAt, job.askedAt);
	}
	const wanted = [...videos.values()].sort((a, b) => Number(a.later) - Number(b.later) || a.going - b.going || b.askedAt - a.askedAt);
	const share = Math.max(1, Math.ceil(AT_ONCE[kind] / Math.max(1, wanted.filter((v) => !v.later).length)));
	const here = (job: Job, n: number) => job.done.has(n) || job.going.has(n) || job.apart.has(n) || (job.failures.get(n) ?? 0) >= 3;
	const missing = (job: Job): { job: Job; n: number; at: number } | null => {
		const until = job.starts[job.from] + reachOf(job);
		const end = job.later && job.most ? Math.min(job.urls.length, job.most) : job.urls.length;
		for (let n = job.from; n < end && job.starts[n] < until; n++) {
			if (here(job, n)) continue;
			// Where a Skip lands, before what's further than the next half minute.
			const landing = job.later || job.starts[n] < job.starts[job.from] + LANDINGS_AFTER ? undefined : job.landings.find((m) => m > n && !here(job, m));
			return { job, n: landing ?? n, at: landing === undefined ? job.starts[n] : job.starts[job.from] + LANDINGS_AFTER };
		}
		return null;
	};
	for (const fair of [true, false]) {
		for (const video of wanted) {
			if (fair && (video.later || video.going >= share)) continue;
			const next = video.jobs.map(missing).filter((m) => m !== null).sort((a, b) => a.at - b.at)[0];
			if (next) return next;
		}
	}
	return null;
}

/**
 * The video is waiting for piece `n`: what's on its way for somewhere else in it (it jumped), or for
 * the next episode, leaves the line to it, unless most of it is here.
 */
function makeWay(job: Job, n: number): void {
	if (!IN_PARTS[job.kind]) return;
	for (const other of jobs.values()) {
		if (other.kind !== job.kind) continue;
		const near = (m: number) => videoOf(other.copy) === videoOf(job.copy) && other.starts[m + 1] > job.starts[n] && other.starts[m] < job.starts[n] + 60;
		for (const [m, going] of other.going) if (!near(m) && (other.sizes[m] || other.usualBytes) > SMALL && going.share() < 0.5) going.stop();
	}
}

function start(job: Job, n: number, urgent: boolean, hurried = false): void {
	// Asked for by the player with every download in use (Movy): the one furthest ahead makes way.
	if (urgent && !IN_PARTS[job.kind] && running[job.kind] >= AT_ONCE[job.kind]) {
		let furthest: { job: Job; n: number; far: number } | null = null;
		for (const other of jobs.values()) {
			if (other.kind !== job.kind) continue;
			for (const m of other.going.keys()) {
				const far = (other.later ? 1e6 : 0) + (m - other.from);
				if (other === job && m === n) continue;
				if (!furthest || far > furthest.far) furthest = { job: other, n: m, far };
			}
		}
		furthest?.job.going.get(furthest.n)?.stop();
	}
	let wasStopped = false;
	running[job.kind]++;
	const sound = isShowboxSound(job.copy);
	beganPiece(job, n);
	const going = downloadPiece(job.urls[n], job.headers, {
		parts: IN_PARTS[job.kind] && !sound,
		hurried: hurried && !sound,
		likely: job.sizes[n] || job.usualBytes,
		holdUp: (bytes, hurriedNow) => giveWay(bytes, () => hurriedNow() || (!job.later && n < job.from + SOON))
	});
	job.going.set(n, {
		...going,
		stop: () => {
			wasStopped = true;
			going.stop();
		}
	});
	going.bytes.then((got) => {
		running[job.kind]--;
		job.going.delete(n);
		if (got) job.usualBytes = job.usualBytes ? Math.round(job.usualBytes * 0.7 + got.length * 0.3) : got.length;
		if (got) {
			let kept = false;
			if (roomFor(got.length)) {
				try {
					writeFileSync(join(job.dir, String(n)), got);
					job.done.add(n);
					if (knownBytes !== null) knownBytes += got.length;
					kept = true;
				} catch {}
			}
			if (!kept) {
				keepPossible = false;
				keepCheckedAt = Date.now();
			}
		} else if (!wasStopped) {
			job.failures.set(n, (job.failures.get(n) ?? 0) + 1);
		}
		pump();
	});
}

/* ------------------------------------------------ the disk */

function touch(job: Job): void {
	try {
		const now = new Date();
		utimesSync(job.dir, now, now);
	} catch {}
}

function folderBytes(dir: string): number {
	if (!existsSync(dir)) return 0;
	let total = 0;
	for (const name of readdirSync(dir)) {
		try {
			const info = statSync(join(dir, name));
			total += info.isDirectory() ? folderBytes(join(dir, name)) : info.size;
		} catch {}
	}
	return total;
}

/** Checked for pump every few seconds: is there room to keep another piece? (Same limits as roomFor, without deleting.) */
let keepCheckedAt = 0;
let keepPossible = true;
function keepRoom(): boolean {
	const now = Date.now();
	if (now - keepCheckedAt < 3000) return keepPossible;
	keepCheckedAt = now;
	let ok = true;
	try {
		const disk = statfsSync(root());
		if (disk.bavail * disk.bsize < MIN_FREE) ok = false;
	} catch {}
	if (ok) ok = downloadsAheadBytes() < downloadsAheadLimitGb() * 1024 ** 3;
	return (keepPossible = ok);
}

/** Room for this many more bytes: within the limit altogether and 5 GB left free (old episodes go first). */
function roomFor(bytes: number): boolean {
	try {
		const disk = statfsSync(root());
		if (disk.bavail * disk.bsize - bytes < MIN_FREE && !dropOldest()) return false;
	} catch {}
	let total = downloadsAheadBytes();
	const most = downloadsAheadLimitGb() * 1024 ** 3;
	while (total + bytes > most) {
		if (!dropOldest()) return false;
		total = downloadsAheadBytes();
	}
	return true;
}

/** Deletes the least recently used episode that isn't being watched or waiting. False if none. */
function dropOldest(): boolean {
	const now = Date.now();
	const busy = new Set([...jobs.values()].filter((j) => j.askedAt && now - j.askedAt < (j.later ? AHEAD_MS : WATCHED_MS)).map((j) => j.dir));
	const dirs = existsSync(root())
		? readdirSync(root())
				.map((name) => join(root(), name))
				.filter((dir) => !busy.has(dir))
				.map((dir) => ({ dir, at: statSync(dir).mtimeMs }))
				.sort((a, b) => a.at - b.at)
		: [];
	const oldest = dirs[0];
	if (!oldest) return false;
	forget(oldest.dir);
	return true;
}

function forget(dir: string): void {
	try {
		rmSync(dir, { recursive: true, force: true });
	} catch {}
	knownBytes = null;
	for (const [copy, job] of jobs) if (job.dir === dir && !job.going.size) jobs.delete(copy);
}

let cleanedAt = 0;
/** Finished episodes go, and any not used for 6 hours (checked at most once a minute). */
function cleanUp(): void {
	const now = Date.now();
	if (now - cleanedAt < 60_000) return;
	cleanedAt = now;
	for (const job of [...jobs.values()]) {
		if (!job.finishedAt || now - Math.max(job.finishedAt, job.askedAt) < FINISHED_MS) continue;
		for (const going of job.going.values()) going.stop();
		job.going.clear();
		forget(job.dir);
		jobs.delete(job.copy);
	}
	if (!existsSync(root())) return;
	for (const name of readdirSync(root())) {
		const dir = join(root(), name);
		try {
			if (now - statSync(dir).mtimeMs > KEEP_MS && keptUntil(dir) < now) forget(dir);
		} catch {}
	}
}

// (Finished episodes are looked for even while nothing new is downloading.)
setInterval(cleanUp, 60_000).unref?.();
