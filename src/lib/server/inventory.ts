/**
 * Inventory (Settings → Owner): which TMDB films and shows each source has, kept by date, so
 * Catalog's size and each source's can be counted, and looked through, for any day.
 *
 * The title list is TMDB's daily ID export (developer.themoviedb.org/docs/daily-id-exports): every
 * film and show on TMDB with its popularity, taken in again once a newer day is out, so new TMDB
 * titles join the queue by themselves. Most popular first: films and shows woven together by their
 * place in their own list (TMDB's popularity runs far higher for shows: ranked together, the top
 * 300 was 291 shows).
 *
 * Each source is asked by the Watch button's own check (`inventoryCheck`, availability.ts), on a
 * second Catalog server this one starts (`CATALOG_INVENTORY=1`, its own small library with only
 * the TMDB and OMDb keys, on 127.0.0.1). That server has no IPC channel, on purpose: with one it
 * takes itself for the desktop app's and waits on hidden windows (Showbox, 7Movies) that never
 * come; without, Showbox and 7Movies are asked plainly and, while their sites turn automated
 * lookups away, rest and ask again later. Each source has its own pace, so a slow one never holds
 * up the others, and one that keeps refusing is rested.
 *
 * Kept in inventory/inventory.db beside the library: `presence` (each source's latest answer per
 * title, first and last day it had it), `changes` (every flip, so any past day can be counted),
 * `daily` (each day's counts), `extras` (live channels and replays). Never playback links.
 */
import { DatabaseSync } from 'node:sqlite';
import { spawn, type ChildProcess } from 'node:child_process';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createServer } from 'node:net';
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { dbPath } from './db';
import { readSettings, updateSettings } from './settings';
import { inventoryCheck } from './availability';
import { rateLimitedFor } from './siteRefusals';
import type { OwnTitle } from './inventoryOwn';
import { works } from './sources/official';

const DIR = path.join(path.dirname(dbPath), 'inventory');
const SERVER_DB = path.join(DIR, 'server.db');

/**
 * Sources checked on the main server instead of the child: Showbox needs the desktop browser session
 * (Cloudflare bypass), and 7Movies works best with the main server's network context. Their checks
 * call inventoryCheck() directly, which uses the same code as the Watch button.
 */
const MAIN_SERVER_SOURCES = new Set(['Showbox', '7Movies', 'Movy', 'Vidfast', 'Rive', 'Vixsrc', 'HydraHD']);

/** How hard each source is asked: at most `at` questions at once, `gap` ms between starts. */
const PACE: Record<string, { at: number; gap: number }> = {
	details: { at: 16, gap: 0 },
	Showbox: { at: 2, gap: 400 },
	'7Movies': { at: 2, gap: 300 },
	Movy: { at: 1, gap: 200 },
	Vidfast: { at: 2, gap: 300 },
	Rive: { at: 2, gap: 300 },
	Vixsrc: { at: 10, gap: 5 },
	HydraHD: { at: 2, gap: 300 },
	Tubi: { at: 6, gap: 80 },
	'Xumo Play': { at: 10, gap: 5 },
	Plex: { at: 10, gap: 20 },
	'Pluto TV': { at: 10, gap: 20 },
	'Internet Archive': { at: 3, gap: 350 },
	// (OWN_LIST below: only what their lists may have is asked about, TMDB for its length and director, and ARTE's own pages.)
	'Library of Congress': { at: 10, gap: 5 },
	NFB: { at: 10, gap: 5 },
	ARTE: { at: 4, gap: 25 },
	YouTube: { at: 10, gap: 20 },
	// Aniwave disabled while aniwaves.ru is down/parked — uncomment if it returns.
	// Aniwave: { at: 2, gap: 1000 },
	HiAnime: { at: 6, gap: 150 },
	KickAssAnime: { at: 6, gap: 150 },
	AniPM: { at: 1, gap: 1200 },
	AniDream: { at: 1, gap: 400 },
	Fanyme: { at: 1, gap: 3500 },
	Animegg: { at: 1, gap: 1200 },
	AnimeSuge: { at: 1, gap: 3500 }
};
/**
 * Sources Catalog no longer plays from. Their old answers stay in inventory.db (in case one comes
 * back), but every count and list leaves them out, for past days too. To bring one back: take it
 * out of here and give it a pace above.
 */
const GONE = ['Aniwave', 'AllAnime'];
const isGone = (source: string) => GONE.includes(source);
/** For SQL: `source NOT IN ${GONE_SQL}`. */
const GONE_SQL = `(${GONE.map((name) => `'${name}'`).join(', ')})`;
const ANIME_ONLY = new Set(['HiAnime', 'KickAssAnime', 'AniPM', 'AniDream', 'Fanyme', 'Animegg', 'AnimeSuge']);
/**
 * Sources that publish everything they have. Their lists are gone through instead of TMDB's
 * (inventoryOwn.ts), whichever titles were picked, and only what may be in them is asked about: their
 * old and little-known films are far down TMDB's list (27 of the Library of Congress's 862 are among
 * the 200,000 most popular), and going through all 1.4 million titles for them took hours each.
 */
const OWN_LIST = new Set(['Library of Congress', 'NFB', 'ARTE']);
/** Asked about what it's known to have first, then about the rest like any other: YouTube's videos already placed on a title. */
const OWN_FIRST = new Set([...OWN_LIST, 'YouTube']);
const OWN_EVERY_MS = 24 * 60 * 60_000;
const RECHECK_DAYS = 30;
/**
 * The longest one question may take. Showbox's last two answers never came back on 2026-12-10 (its
 * site waiting on a check by hand), which held its lane, silently, from 1:54 AM to the end of the
 * run. Past this the question counts as a problem and the lane goes on.
 */
const CHECK_LIMIT_MS = 120_000;
function inTime<T>(work: Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, fail) => {
		timer = setTimeout(() => fail(new Error('took over 2 minutes')), CHECK_LIMIT_MS);
	});
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
export const SCOPES = { top: 200_000, all: 1e12 } as const;
export type Scope = keyof typeof SCOPES;

/* ------------------------------------------------------------------ the database */

let opened: DatabaseSync | null = null;
function db(): DatabaseSync {
	if (opened) return opened;
	fs.mkdirSync(DIR, { recursive: true });
	opened = new DatabaseSync(path.join(DIR, 'inventory.db'));
	opened.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA synchronous = NORMAL;
		PRAGMA busy_timeout = 10000;
		PRAGMA cache_size = -32000;
		PRAGMA temp_store = MEMORY;
		CREATE TABLE IF NOT EXISTS titles (
			kind TEXT NOT NULL, id INTEGER NOT NULL,
			original_title TEXT, popularity REAL, adult INTEGER, video INTEGER,
			first_listed TEXT, last_listed TEXT, rank INTEGER,
			title TEXT, date TEXT, votes INTEGER, anime INTEGER, imdb TEXT, details TEXT, details_at TEXT,
			PRIMARY KEY (kind, id)
		) WITHOUT ROWID;
		CREATE INDEX IF NOT EXISTS titles_rank ON titles(rank);
		CREATE INDEX IF NOT EXISTS titles_ready ON titles(rank) WHERE details = 'ok';
		CREATE INDEX IF NOT EXISTS titles_need_details ON titles(rank) WHERE details IS NULL;
		CREATE TABLE IF NOT EXISTS presence (
			source TEXT NOT NULL, kind TEXT NOT NULL, id INTEGER NOT NULL,
			state TEXT NOT NULL, first_yes TEXT, last_yes TEXT, checked_at TEXT NOT NULL,
			PRIMARY KEY (source, kind, id)
		) WITHOUT ROWID;
		CREATE INDEX IF NOT EXISTS presence_yes ON presence(state, source);
		CREATE INDEX IF NOT EXISTS presence_state_kind_id ON presence(state, kind, id);
		CREATE TABLE IF NOT EXISTS changes (source TEXT NOT NULL, kind TEXT NOT NULL, id INTEGER NOT NULL, day TEXT NOT NULL, state TEXT NOT NULL);
		CREATE INDEX IF NOT EXISTS changes_by_day ON changes(source, day);
		CREATE TABLE IF NOT EXISTS daily (day TEXT NOT NULL, source TEXT NOT NULL, has INTEGER NOT NULL, checked INTEGER NOT NULL, PRIMARY KEY (day, source));
		CREATE TABLE IF NOT EXISTS extras (source TEXT NOT NULL, key TEXT NOT NULL, label TEXT, grp TEXT, first_seen TEXT, last_seen TEXT, PRIMARY KEY (source, key)) WITHOUT ROWID;
		CREATE TABLE IF NOT EXISTS catalog_sizes (day TEXT NOT NULL, source TEXT NOT NULL, what TEXT NOT NULL, n INTEGER, PRIMARY KEY (day, source, what));
		CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
	`);
	return opened;
}

function meta(key: string): string | undefined;
function meta(key: string, value: string): void;
function meta(key: string, value?: string) {
	if (value === undefined) return (db().prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value?: string } | undefined)?.value;
	db().prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** Undoes a change left half made (a download that broke off), or nothing more could be saved until Catalog closed. */
function undoHalf() {
	try {
		db().exec('ROLLBACK');
	} catch {}
}

/** This computer's own date (TMDB's export days are UTC, handled apart). */
export const today = () => new Date().toLocaleDateString('en-CA');

/* ------------------------------------------------------------------ TMDB's daily export */

const exportName = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}_${String(d.getUTCDate()).padStart(2, '0')}_${d.getUTCFullYear()}`;
const RANK_WAY = 'share-of-kind';

/** Takes in the newest export, if newer than the one already in. True when one was taken in. */
export async function takeInExport(): Promise<boolean> {
	if (meta('export_day') && meta('rank_way') !== RANK_WAY) rerank();
	for (let back = 0; back < 4; back++) {
		if (status.stopping) return false;
		const d = new Date(Date.now() - back * 86_400_000);
		const day = d.toISOString().slice(0, 10);
		const had = meta('export_day');
		if (had && had >= day) return false;
		const files = { movie: `movie_ids_${exportName(d)}.json.gz`, tv: `tv_series_ids_${exportName(d)}.json.gz` };
		status.note = "Downloading TMDB's list";
		const answers: Partial<Record<'movie' | 'tv', Response>> = {};
		const cancel = () => {
			for (const r of Object.values(answers)) r?.body?.cancel().catch(() => {});
		};
		try {
			for (const [kind, file] of Object.entries(files) as ['movie' | 'tv', string][]) {
				if (status.stopping) break;
				const signals = [AbortSignal.timeout(120_000)];
				if (stopController) signals.push(stopController.signal);
				const res = await fetch(`https://files.tmdb.org/p/exports/${file}`, { signal: AbortSignal.any(signals) }).catch(() => null);
				if (!res?.ok) {
					await res?.body?.cancel().catch(() => {});
					break;
				}
				answers[kind] = res;
			}
			if (!answers.movie || !answers.tv) {
				cancel();
				status.note = '';
				if (status.stopping) return false;
				continue;
			}
			status.note = `Taking in TMDB's list of ${day}`;
			const upsert = db().prepare(`INSERT INTO titles (kind, id, original_title, popularity, adult, video, first_listed, last_listed)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(kind, id) DO UPDATE SET original_title = excluded.original_title, popularity = excluded.popularity,
					adult = excluded.adult, video = excluded.video, last_listed = excluded.last_listed`);
			const counts: Partial<Record<'movie' | 'tv', number>> = {};
			for (const kind of ['movie', 'tv'] as const) {
				const res = answers[kind]!;
				const body = Readable.fromWeb(res.body as never);
				const plain = createGunzip();
				const lines = createInterface({ input: body.pipe(plain), crlfDelay: Infinity });
				// Neither the pipe nor the lines pass an error on: the line dropping halfway was nobody's to catch, and
				// that closes the whole server.
				let broke: Error | null = null;
				for (const part of [body, plain]) {
					part.on('error', (e) => {
						broke ??= e;
						lines.close();
					});
				}
				let n = 0;
				let batch: (string | number)[][] = [];
				let stopped = false;
				// Two thousand at a time, each lot saved whole, with the rest of Catalog (and the scan's own
				// answers) going on in between. One change held open across the download took those answers
				// into it: the line dropping halfway lost them too.
				const takeIn = async () => {
					if (!batch.length) return;
					db().exec('BEGIN');
					try {
						for (const row of batch) upsert.run(...row);
						db().exec('COMMIT');
					} catch (e) {
						undoHalf();
						throw e;
					}
					batch = [];
					await new Promise((r) => setTimeout(r, 0));
				};
				try {
					for await (const line of lines) {
						if (status.stopping) {
							stopped = true;
							break;
						}
						if (!line.trim()) continue;
						let row: { id: number; original_title?: string; original_name?: string; popularity?: number; adult?: boolean; video?: boolean };
						try {
							row = JSON.parse(line);
						} catch {
							continue;
						}
						n++;
						batch.push([kind, row.id, row.original_title ?? row.original_name ?? '', Number(row.popularity ?? 0), row.adult ? 1 : 0, row.video ? 1 : 0, day, day]);
						if (batch.length >= 2000) await takeIn();
					}
					if (!stopped && broke) throw broke;
					if (!stopped) await takeIn();
				} finally {
					lines.close();
					body.destroy();
					plain.destroy();
				}
				if (stopped || status.stopping) {
					// (Stopped meanwhile: the other file's download is let go too; nothing becomes the day's list.)
					cancel();
					status.note = '';
					return false;
				}
				// (An empty file from TMDB is not taken as the day's list: it would empty every rank.)
				if (!n) throw new Error("TMDB's daily list couldn't be downloaded.");
				counts[kind] = n;
			}
			// Both lists in and ranked in one change: a half-taken list never becomes the export day, and a
			// rerank that fails leaves the previous ranks as they were.
			rerank(day, { movie: counts.movie ?? 0, tv: counts.tv ?? 0 });
			status.note = '';
			return true;
		} catch (e) {
			cancel();
			throw e;
		}
	}
	if (!meta('export_day')) throw new Error("TMDB's daily list couldn't be downloaded.");
	return false;
}

/** Ranks every title of the export day in one change; `counts` also writes the day's export metadata. */
function rerank(day = meta('export_day') ?? '', counts?: { movie: number; tv: number }) {
	const conn = db();
	conn.exec('BEGIN');
	try {
		conn.exec('UPDATE titles SET rank = NULL');
		conn.prepare(`WITH k AS (
				SELECT kind, id, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY popularity DESC, id) AS place, COUNT(*) OVER (PARTITION BY kind) AS size
				FROM titles WHERE adult = 0 AND video = 0 AND last_listed = ?),
			r AS (SELECT kind, id, ROW_NUMBER() OVER (ORDER BY CAST(place AS REAL) / size, kind, id) AS n FROM k)
			UPDATE titles SET rank = r.n FROM r WHERE titles.kind = r.kind AND titles.id = r.id`).run(day);
		meta('rank_way', RANK_WAY);
		if (counts) {
			meta('export_movie', String(counts.movie));
			meta('export_tv', String(counts.tv));
			meta('export_day', day);
		}
		conn.exec('COMMIT');
	} catch (e) {
		undoHalf();
		throw e;
	}
}

/* ------------------------------------------------------------------ the scan's own server */

let child: ChildProcess | null = null;
let base = '';
let stopController: AbortController | null = null;

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.unref();
		probe.on('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const port = (probe.address() as { port: number }).port;
			probe.close(() => resolve(port));
		});
	});
}

function prepareServerLibrary() {
	fs.mkdirSync(DIR, { recursive: true });
	const own = new DatabaseSync(SERVER_DB);
	own.exec('PRAGMA busy_timeout = 5000');
	own.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
	const { tmdbApiKey, omdbApiKey } = readSettings();
	if (!tmdbApiKey) {
		own.close();
		throw new Error('Catalog has no TMDB key (Settings → Services).');
	}
	const put = own.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
	// (Keys removed from Settings don't stay behind in the scan's own library.)
	own.exec("DELETE FROM settings WHERE key IN ('tmdbApiKey', 'omdbApiKey')");
	put.run('tmdbApiKey', tmdbApiKey);
	if (omdbApiKey) put.run('omdbApiKey', omdbApiKey);
	put.run('setupDone', '1');
	own.close();
}

async function startChild() {
	if (child && base) return;
	// The built server this one runs from (Catalog.exe as node in the desktop app, node otherwise).
	const entry = process.argv[1];
	if (!entry || !/index\.js$/.test(entry)) throw new Error('Inventory needs the built Catalog (the desktop app).');
	prepareServerLibrary();
	const port = await freePort();
	const log = fs.openSync(path.join(DIR, 'server.log'), 'a');
	const env: Record<string, string | undefined> = {
		...process.env,
		CATALOG_DB: SERVER_DB,
		CATALOG_INVENTORY: '1',
		CATALOG_INVENTORY_PARENT: String(process.pid),
		PORT: String(port),
		HOST: '127.0.0.1',
		ORIGIN: `http://127.0.0.1:${port}`
	};
	// Not the desktop app's server: none of its jobs (updates, Discord, moving data).
	for (const key of ['CATALOG_DESKTOP', 'CATALOG_DISCORD_PRESENCE', 'CATALOG_UPDATE_MODE', 'CATALOG_MOVE_DATA']) delete env[key];
	const started = spawn(process.execPath, [entry], { cwd: process.cwd(), stdio: ['ignore', log, log], env, windowsHide: true });
	child = started;
	started.on('exit', () => {
		fs.closeSync(log);
		if (child === started) {
			child = null;
			base = '';
		}
	});
	const address = `http://127.0.0.1:${port}`;
	for (let i = 0; i < 120; i++) {
		await new Promise((r) => setTimeout(r, 400));
		if (status.stopping) {
			started.kill();
			return;
		}
		if (child !== started) throw new Error("The inventory's server stopped as it started (inventory/server.log).");
		if (await fetch(`${address}/api/diagnostics`).then((r) => r.ok).catch(() => false)) {
			base = address;
			return;
		}
	}
	started.kill();
	throw new Error("The inventory's server didn't start (inventory/server.log).");
}

function stopChild() {
	child?.kill();
	child = null;
	base = '';
}
process.on('exit', () => child?.kill());

async function ask<T>(body: Record<string, unknown>, timeout = 400_000): Promise<T> {
	if (!base || status.stopping) throw new Error('no server');
	const signal = stopController ? AbortSignal.any([AbortSignal.timeout(timeout), stopController.signal]) : AbortSignal.timeout(timeout);
	const res = await fetch(`${base}/api/inventory`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal
	});
	if (!res.ok) throw new Error(`answered ${res.status}`);
	return res.json() as Promise<T>;
}

/* ------------------------------------------------------------------ keeping answers */

type Title = { kind: 'movie' | 'tv'; id: number; title: string; original?: string; date: string; anime: number; imdb: string | null; rank: number };

type KeepStmts = {
	getPresence: ReturnType<DatabaseSync['prepare']>;
	upsertPresence: ReturnType<DatabaseSync['prepare']>;
	insertChange: ReturnType<DatabaseSync['prepare']>;
	updateDetails: ReturnType<DatabaseSync['prepare']>;
};
let cachedStmts: KeepStmts | null = null;
function stmts(): KeepStmts {
	if (cachedStmts) return cachedStmts;
	const conn = db();
	cachedStmts = {
		getPresence: conn.prepare('SELECT state, first_yes, last_yes FROM presence WHERE source = ? AND kind = ? AND id = ?'),
		upsertPresence: conn.prepare(`INSERT INTO presence (source, kind, id, state, first_yes, last_yes, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(source, kind, id) DO UPDATE SET state = excluded.state, first_yes = excluded.first_yes, last_yes = excluded.last_yes, checked_at = excluded.checked_at`),
		insertChange: conn.prepare('INSERT INTO changes (source, kind, id, day, state) VALUES (?, ?, ?, ?, ?)'),
		updateDetails: conn.prepare('UPDATE titles SET title = ?, date = ?, votes = ?, anime = ?, imdb = ?, details = ?, details_at = ? WHERE kind = ? AND id = ?')
	};
	return cachedStmts;
}

export function keep(source: string, t: { kind: string; id: number }, answer: 'yes' | 'no' | 'listed' | 'skip') {
	const day = today();
	const s = stmts();
	const before = s.getPresence.get(source, t.kind, t.id) as
		| { state: string; first_yes: string | null; last_yes: string | null }
		| undefined;
	const yes = answer === 'yes';
	s.upsertPresence.run(source, t.kind, t.id, answer, before?.first_yes ?? (yes ? day : null), yes ? day : (before?.last_yes ?? null), new Date().toISOString());
	// A flip between has and hasn't (for Catalog: a copy-protected one it can't play is a "no"); a
	// first "no" isn't one (not known already counts as no).
	const now = yes ? 'yes' : 'no';
	const was = before?.state === 'yes' ? 'yes' : before?.state === 'no' || before?.state === 'listed' ? 'no' : null;
	// (A skipped answer ends an earlier yes, so past days after it don't still count that source.)
	if ((answer !== 'skip' || before?.state === 'yes') && (was ? was !== now : yes)) s.insertChange.run(source, t.kind, t.id, day, now);
}

function snapshotToday() {
	const day = today();
	const put = db().prepare('INSERT INTO daily (day, source, has, checked) VALUES (?, ?, ?, ?) ON CONFLICT(day, source) DO UPDATE SET has = excluded.has, checked = excluded.checked');
	for (const r of db().prepare(`SELECT source, SUM(state = 'yes') AS has, SUM(state IN ('yes', 'no', 'listed')) AS checked FROM presence WHERE source NOT IN ${GONE_SQL} GROUP BY source`).all() as { source: string; has: number; checked: number }[]) {
		put.run(day, r.source, r.has ?? 0, r.checked ?? 0);
	}
	const any = db().prepare(`SELECT COUNT(DISTINCT kind || ':' || id) AS n FROM presence WHERE state = 'yes' AND source NOT IN ${GONE_SQL}`).get() as { n: number };
	const asked = db().prepare(`SELECT COUNT(DISTINCT kind || ':' || id) AS n FROM presence WHERE state IN ('yes', 'no', 'listed') AND source NOT IN ${GONE_SQL}`).get() as { n: number };
	put.run(day, 'Any source', any.n, asked.n);
}

type Extras = { items: Record<string, { key: string; label: string; group: string }[] | null>; catalogs: Record<string, Record<string, unknown> | null> };
async function takeExtras() {
	const answer = await ask<Extras>({ do: 'extras' }, 180_000).catch(() => null);
	if (!answer) return;
	const day = today();
	const put = db().prepare(`INSERT INTO extras (source, key, label, grp, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(source, key) DO UPDATE SET label = excluded.label, grp = excluded.grp, last_seen = excluded.last_seen`);
	const size = db().prepare('INSERT OR REPLACE INTO catalog_sizes (day, source, what, n) VALUES (?, ?, ?, ?)');
	db().exec('BEGIN');
	try {
		for (const [source, items] of Object.entries(answer.items)) for (const item of items ?? []) put.run(source, item.key, item.label ?? '', item.group ?? '', day, day);
		for (const [source, sizes] of Object.entries(answer.catalogs)) {
			for (const [what, n] of Object.entries(sizes ?? {})) if (typeof n === 'number') size.run(day, source, what, n);
		}
		db().exec('COMMIT');
	} catch (e) {
		undoHalf();
		throw e;
	}
}

/* ------------------------------------------------------------------ the scan */

type Lane = { asked: number; has: number; problems: number; restUntil: number; limitedUntil: number; waiting: boolean; done: boolean; problem: string; recent: number[] };
const status = {
	running: false,
	stopping: false,
	scope: 'top' as Scope,
	startedAt: 0,
	note: '',
	error: '',
	lanes: {} as Record<string, Lane>
};
const inFlight = new Set<string>();

/** Records an answer toward the lane's recent speed (the last three minutes). */
function noteAsked(stat: Lane) {
	const now = Date.now();
	stat.recent.push(now);
	const cutoff = now - 3 * 60_000;
	while (stat.recent.length && stat.recent[0] < cutoff) stat.recent.shift();
}

// Smaller chunks, yielded with a timer rather than setImmediate: a whole-catalog
// source (Vixsrc has 1.4M answers) scanning for due rows in setImmediate chunks
// kept the event loop in the check phase, starving timers and fetch replies for
// the other lanes and the server's own requests (Movy's seed fetch timed out at
// 15 s, 7Movies' checks hit the 2-minute limit).
const NEXT_RANK_CHUNK = 5_000;
const yieldLoop = () => new Promise<void>((r) => setTimeout(r, 0));

async function nextForAsync(source: string, after: number, limit: number): Promise<{ rows: Title[]; cursor: number }> {
	const stale = new Date(Date.now() - RECHECK_DAYS * 86_400_000).toISOString();
	const anime = ANIME_ONLY.has(source) ? 'AND t.anime = 1' : '';
	const isVixsrc = source === 'Vixsrc';
	const maxCap = isVixsrc ? SCOPES.all : SCOPES[status.scope];
	const maxRow = isVixsrc
		? (db().prepare('SELECT MAX(rank) AS r FROM titles WHERE rank IS NOT NULL').get() as { r: number | null } | undefined)
		: (db().prepare("SELECT MAX(rank) AS r FROM titles WHERE details = 'ok' AND rank <= ?").get(maxCap) as { r: number | null } | undefined);
	const ceiling = maxRow?.r ?? 0;
	if (!ceiling || after >= ceiling) return { rows: [], cursor: ceiling || after };

	const stmt = isVixsrc
		? db().prepare(`SELECT t.kind, t.id, COALESCE(t.title, t.original_title, '') AS title, COALESCE(t.date, '') AS date, COALESCE(t.anime, 0) AS anime, COALESCE(t.imdb, '') AS imdb, t.rank FROM titles t
			LEFT JOIN presence p ON p.source = ? AND p.kind = t.kind AND p.id = t.id
			WHERE t.rank > ? AND t.rank <= ? AND (t.date IS NULL OR t.date = '' OR t.date <= ?)
				AND (p.checked_at IS NULL OR p.checked_at < ?)
			ORDER BY t.rank LIMIT ?`)
		: db().prepare(`SELECT t.kind, t.id, COALESCE(t.title, t.original_title, '') AS title, COALESCE(t.original_title, '') AS original, t.date, t.anime, t.imdb, t.rank FROM titles t
			LEFT JOIN presence p ON p.source = ? AND p.kind = t.kind AND p.id = t.id
			WHERE t.rank > ? AND t.rank <= ? AND t.details = 'ok' AND t.date != '' AND t.date <= ? ${anime}
				AND (p.checked_at IS NULL OR p.checked_at < ?)
			ORDER BY t.rank LIMIT ?`);

	const rows: Title[] = [];
	const day = today();
	let cursor = after;
	while (cursor < ceiling && rows.length < limit && !status.stopping) {
		const hi = Math.min(ceiling, cursor + NEXT_RANK_CHUNK);
		const batch = stmt.all(source, cursor, hi, day, stale, limit - rows.length) as Title[];
		if (batch.length) {
			rows.push(...batch);
			cursor = batch[batch.length - 1].rank;
		} else {
			cursor = hi;
		}
		// Yield back to the Node event loop between small chunks so UI page loads stay instant.
		await yieldLoop();
	}
	return { rows, cursor };
}

/** Sources whose own list is to be gone through again now ("Check again"). */
const goThroughAgain = new Set<string>();

/** Of a source's own titles, the ones it's time to ask about; and what it had before, in case it's gone. Null while its list is still being made. */
async function ownDue(source: string): Promise<Title[] | null> {
	const { titles } = await ask<{ titles: OwnTitle[] | null }>({ do: 'own', source }, 900_000);
	if (!titles) return null;
	const stale = new Date(Date.now() - RECHECK_DAYS * 86_400_000).toISOString();
	const asked = new Map((db().prepare('SELECT kind, id, checked_at AS at FROM presence WHERE source = ?').all(source) as { kind: string; id: number; at: string }[]).map((p) => [`${p.kind}|${p.id}`, p.at]));
	const due = titles.filter((t) => (asked.get(`${t.kind}|${t.id}`) ?? '') < stale);
	if (!OWN_LIST.has(source)) return due;
	const listed = new Set(titles.map((t) => `${t.kind}|${t.id}`));
	// A title that dropped off the source's own list is asked again within a day (not left counted for a month).
	const since = new Date(Date.now() - OWN_EVERY_MS).toISOString();
	const had = db().prepare(`SELECT p.kind, p.id, COALESCE(t.title, t.original_title, '') AS title, COALESCE(t.original_title, '') AS original, COALESCE(t.date, '') AS date, COALESCE(t.anime, 0) AS anime, COALESCE(t.imdb, '') AS imdb, COALESCE(t.rank, 0) AS rank
		FROM presence p LEFT JOIN titles t ON t.kind = p.kind AND t.id = p.id WHERE p.source = ? AND p.state = 'yes' AND p.checked_at < ?`).all(source, since) as Title[];
	return [...due, ...had.filter((t) => !listed.has(`${t.kind}|${t.id}`))];
}

/** Titles still needing their TMDB details: never asked, or asked before they had a release date (an announced title waits for its date). */
export function nextDetails(limit: number) {
	const again = new Date(Date.now() - 7 * 86_400_000).toISOString();
	return db()
		.prepare(`SELECT kind, id, rank FROM titles WHERE rank IS NOT NULL AND rank <= ?
			AND (details IS NULL OR (details = 'ok' AND COALESCE(date, '') = '' AND (details_at IS NULL OR details_at < ?)))
			ORDER BY rank LIMIT ?`)
		.all(SCOPES[status.scope], again, limit) as Title[];
}

const stopWakeups = new Set<() => void>();
let lastUserActivity = 0;
const USER_YIELD_MS = 400;
/** Called by hooks.server.ts on real user page navigations so Inventory yields briefly without throttling lanes. */
export function noteUserActivity() {
	lastUserActivity = Date.now();
}
const userActive = () => Date.now() - lastUserActivity < USER_YIELD_MS;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => {
		if (status.stopping) return resolve();
		const wake = () => {
			clearTimeout(timer);
			stopWakeups.delete(wake);
			resolve();
		};
		const timer = setTimeout(wake, ms);
		stopWakeups.add(wake);
	});
function wakeAllSleeps() {
	for (const wake of [...stopWakeups]) wake();
}

async function lane(name: string) {
	const pace = PACE[name] ?? { at: 1, gap: 1000 };
	const mainServer = MAIN_SERVER_SOURCES.has(name);
	const stat: Lane = (status.lanes[name] = { asked: 0, has: 0, problems: 0, restUntil: 0, limitedUntil: 0, waiting: false, done: false, problem: meta(`problem|${name}`) ?? '', recent: [] });
	let after = 0;
	let lastFullReset = Date.now();
	/** Titles it gave no real answer for (a "no answer" isn't a "no"): left until the next time round. */
	const unanswered = new Set<string>();
	let queue: Title[] = [];
	/** When its own list was last gone through (OWN_FIRST). */
	let ownAt = 0;
	let streak = 0;
	let rests = 0;
	let lastStart = 0;
	const running = new Set<Promise<void>>();

	const rest = (minutes: number) => {
		stat.restUntil = Date.now() + minutes * 60_000;
		streak = 0;
		after = 0;
		ownAt = 0;
		queue = [];
	};

	const one = async (t: Title) => {
		const key = `${name}|${t.kind}|${t.id}`;
		inFlight.add(key);
		try {
			if (name === 'details') {
				const d = await ask<{ title?: string; date?: string; votes?: number; anime?: boolean; imdb?: string; missing?: boolean }>({ do: 'details', kind: t.kind, id: t.id });
				stmts().updateDetails.run(d.title ?? '', d.date ?? '', d.votes ?? 0, d.anime ? 1 : 0, d.imdb ?? '', d.missing ? 'missing' : 'ok', new Date().toISOString(), t.kind, t.id);
				stat.asked++;
				noteAsked(stat);
				streak = 0;
				return;
			}
			let r: { answer: string; why?: string };
			if (mainServer) {
				const answer = await inTime(inventoryCheck(name, t.kind as 'movie' | 'tv', t.id, t.title, (t.date ?? '').slice(0, 4), Boolean(t.anime), t.imdb ?? '', t.original ?? ''));
				r = { answer };
			} else {
				r = await inTime(ask<{ answer: string; why?: string }>({
					do: 'check', source: name, kind: t.kind, id: t.id, title: t.title, original: t.original ?? '', year: (t.date ?? '').slice(0, 4), anime: Boolean(t.anime), imdb: t.imdb ?? ''
				}));
			}
			// Stopped meanwhile: an answer cut short isn't the source's fault (it showed "Not answering").
			if (status.stopping) return;
			// (Only "not ready" means the source is still making its list; any other answer ends that state.)
			if (r.answer !== 'not ready') stat.waiting = false;
			if (r.answer === 'yes' || r.answer === 'no' || r.answer === 'listed' || r.answer === 'skip') {
				keep(name, t, r.answer);
				// (A skipped title (this source never has its kind) isn't a lookup in the counts.)
				if (r.answer !== 'skip') {
					stat.asked++;
					noteAsked(stat);
				}
				if (r.answer === 'yes') stat.has++;
				streak = 0;
				rests = 0;
				if (stat.problem) {
					stat.problem = '';
					meta(`problem|${name}`, '');
				}
			} else if (r.answer === 'no answer') {
				unanswered.add(`${t.kind}|${t.id}`);
				stat.problems++;
				// (One title failing says nothing about the site; a long run of them does.)
				if (++streak >= 20) rest(5);
			} else if (r.answer === 'not ready') {
				// Its whole list is still being made on the scan's server: look again in a minute.
				stat.waiting = true;
				rest(1);
			} else if (r.answer === 'rate limited') {
				// The site asked us to wait (429 / Retry-After): pause its lane, retry this title after.
				stat.limitedUntil = Math.max(stat.limitedUntil, Date.now() + Math.max(1000, rateLimitedFor(name)));
				if (stat.problem) {
					stat.problem = '';
					meta(`problem|${name}`, '');
				}
				queue.unshift(t);
			} else if (r.answer === 'unconfirmed') {
				// The site answered its first question but a secondary route wasn't usable (502/503):
				// neither a "no" nor a site failure. Leave it unanswered for the next pass without
				// keeping every title in memory (the cursor already moves past this rank).
			} else {
				stat.problems++;
				stat.problem = `${today()} ${r.answer === 'refused' ? 'the site turned the lookups away' : (r.why ?? r.answer)}`;
				meta(`problem|${name}`, stat.problem);
				// Rests of 2, 4, 8, then 10 minutes at most; after a rest one more refusal is enough for the
				// next (only one title is asked to see if it's back). Rests of up to an hour stopped
				// Showbox from 1:15 to 4 AM overnight, though it was back long before (2026-12-11).
				if (++streak >= (rests ? 1 : 8)) rest(Math.min(10, 2 * 2 ** rests++));
			}
		} catch (e) {
			if (status.stopping) return;
			stat.waiting = false;
			console.warn(`[inventory] ${name} check failed:`, e instanceof Error ? e.message : e);
			// (TMDB didn't answer: the next ones meanwhile, this one again once those are done.)
			if (name === 'details') unanswered.add(`${t.kind}|${t.id}`);
			stat.problems++;
			if (e instanceof Error && e.message === 'took over 2 minutes') {
				stat.problem = `${today()} a lookup took over 2 minutes`;
				meta(`problem|${name}`, stat.problem);
			}
			if (++streak >= 8) rest(3);
		} finally {
			inFlight.delete(key);
		}
	};

	while (!status.stopping) {
		if (userActive()) {
			await sleep(250);
			continue;
		}
		if (Date.now() < stat.restUntil || Date.now() < stat.limitedUntil || (!mainServer && !base)) {
			await sleep(2000);
			continue;
		}
		if (!queue.length) {
			if (name === 'details') {
				queue = nextDetails(300 + unanswered.size).filter((t) => !inFlight.has(`${name}|${t.kind}|${t.id}`) && !unanswered.has(`${t.kind}|${t.id}`));
				if (!queue.length) {
					stat.done = !unanswered.size;
					await sleep(30_000);
					unanswered.clear();
					continue;
				}
			} else if (OWN_FIRST.has(name) && (goThroughAgain.delete(name) || Date.now() - ownAt > OWN_EVERY_MS)) {
				const due = await ownDue(name).catch(() => null);
				stat.waiting = !due;
				if (!due) {
					rest(1);
					continue;
				}
				ownAt = Date.now();
				queue = due.filter((t) => !unanswered.has(`${t.kind}|${t.id}`));
				if (!queue.length) continue;
			} else if (OWN_LIST.has(name)) {
				// (All of its list gone through: again tomorrow.)
				stat.done = true;
				await sleep(30_000);
				continue;
			} else {
				// ("Check again": its rows were back-dated, so start this lane from the top now rather than at the old cursor.)
				if (goThroughAgain.delete(name)) {
					after = 0;
					unanswered.clear();
					lastFullReset = Date.now();
				}
				const found = await nextForAsync(name, after, 300);
				queue = found.rows.filter((t) => !inFlight.has(`${name}|${t.kind}|${t.id}`) && !unanswered.has(`${t.kind}|${t.id}`));
				after = found.cursor;
				// (A page of nothing but those: on to the next.)
				if (!queue.length && found.rows.length && unanswered.size) continue;
				if (!queue.length) {
					stat.done = status.lanes.details?.done === true;
					// Only reset back to rank 0 every 6 hours to pick up 30-day stale rechecks;
					// otherwise stay at `after` so newly detailed titles are picked up in < 1 ms.
					if (Date.now() - lastFullReset > 6 * 3_600_000) {
						after = 0;
						unanswered.clear();
						lastFullReset = Date.now();
					}
					await sleep(30_000);
					continue;
				}
			}
		}
		stat.done = false;
		if (running.size >= pace.at) {
			await Promise.race(running);
			continue;
		}
		const wait = lastStart + pace.gap - Date.now();
		if (wait > 0) await sleep(wait);
		if (!queue.length || Date.now() < stat.restUntil || Date.now() < stat.limitedUntil || status.stopping) continue;
		lastStart = Date.now();
		const t = queue.shift()!;
		const p: Promise<void> = one(t).finally(() => running.delete(p));
		running.add(p);
	}
	await Promise.race([Promise.allSettled(running), new Promise((r) => setTimeout(r, 3000))]);
}

let runAll: Promise<void> | null = null;
let pendingRestartScope: Scope | null = null;

/** Starts taking inventory (or carries on), until stopped. */
export function startInventory(scope: Scope = 'top') {
	if (runAll) {
		// (Already running: a repeated Start doesn't change the scan's scope. One during stopping waits for it.)
		if (status.stopping) {
			pendingRestartScope = scope;
			updateSettings({ inventoryOn: scope, inventoryScope: scope });
		}
		return;
	}
	status.scope = scope;
	updateSettings({ inventoryOn: scope, inventoryScope: scope });
	pendingRestartScope = null;
	status.running = true;
	status.stopping = false;
	status.error = '';
	status.startedAt = Date.now();
	status.lanes = {};
	// (A new run's lanes start from 0: the last count's lane snapshot no longer applies.)
	if (heavy) heavy = { ...heavy, laneSnap: {} };
	runAll = (async () => {
		const timers: ReturnType<typeof setInterval>[] = [];
		try {
			// Clear stale problem notices from previous runs so sources start clean.
			stopController = new AbortController();
			db().prepare("DELETE FROM meta WHERE key LIKE 'problem|%'").run();
			// Always check TMDB's newest daily list (takeInExport does nothing when today's is in):
			// an existing database must not keep a stale list forever.
			await takeInExport();
			if (status.stopping) return;
			// Tubi's copy-protected films used to come back "no": its film answers asked again once,
			// so they're kept as on Tubi but not playable (2026-12-06).
			if (meta('tubi_listed_v1') !== '1') {
				db().prepare("UPDATE presence SET checked_at = '1970-01-01T00:00:00.000Z' WHERE source = 'Tubi' AND kind = 'movie' AND state = 'no'").run();
				meta('tubi_listed_v1', '1');
			}
			// KickAssAnime never found a film (asked from episode 1; films are its episode 0), and the
			// three name-searching anime sites missed films named differently there ("A Silent Voice:
			// The Movie"): their film answers asked again once (2026-12-11).
			if (meta('anime_films_v1') !== '1') {
				db().prepare("UPDATE presence SET checked_at = '1970-01-01T00:00:00.000Z' WHERE source IN ('KickAssAnime', 'AniPM', 'AnimeSuge') AND kind = 'movie' AND state = 'no'").run();
				meta('anime_films_v1', '1');
			}
			// Rive used to count a verification page or timeout as a miss. Queue those answers for recheck.
			if (meta('rive_refusals_v1') !== '1') {
				db().prepare("UPDATE presence SET state = 'skip', checked_at = '1970-01-01T00:00:00.000Z' WHERE source = 'Rive' AND state = 'no'").run();
				meta('rive_refusals_v1', '1');
			}
			// Ask again after the 7Movies and Movy timeout fixes.
			if (meta('real_no_v1') !== '1') {
				db().prepare("UPDATE presence SET checked_at = '1970-01-01T00:00:00.000Z' WHERE source IN ('7Movies', 'Movy') AND state = 'no'").run();
				meta('real_no_v1', '1');
			}
			// Old false "no" answers from the broken 7Movies/Movy checks were only back-dated
			// before, so they still counted as checked misses in every report and list while
			// waiting to be asked again. Park them as skipped (not counted) until rechecked.
			if (meta('stale_no_parked_v1') !== '1') {
				db().prepare("UPDATE presence SET state = 'skip' WHERE source IN ('7Movies', 'Movy') AND state = 'no' AND checked_at = '1970-01-01T00:00:00.000Z'").run();
				meta('stale_no_parked_v1', '1');
			}
			// A title was put down as gone from TMDB whenever TMDB didn't answer in time: those are looked up
			// again once (2026-12-14).
			if (meta('missing_again_v1') !== '1') {
				db().prepare("UPDATE titles SET details = NULL WHERE details = 'missing'").run();
				meta('missing_again_v1', '1');
			}
			// More YouTube videos came with this version: the titles they belong to are asked again now,
			// not when their month is up.
			if (meta('youtube_works') !== String(works.length)) {
				const again = db().prepare("UPDATE presence SET checked_at = '1970-01-01T00:00:00.000Z' WHERE source = 'YouTube' AND kind = ? AND id = ? AND state = 'no'");
				for (const one of new Set(works.filter((w) => w.tmdbId).map((w) => `${w.type === 'episode' ? 'tv' : 'movie'}|${w.tmdbId}`))) {
					const [kind, id] = one.split('|');
					again.run(kind, Number(id));
				}
				meta('youtube_works', String(works.length));
			}
			status.note = 'Starting its server';
			await startChild();
			if (status.stopping) return;
			status.note = '';
			// Fetch extras (live channels, replays, manga catalog sizes) in the background instead of blocking lane startup.
			void takeExtras().catch(() => {});
			const { sources } = await ask<{ sources: string[] }>({ do: 'sources' });
			timers.push(setInterval(() => {
				// The server stopped by itself (rare): started again. (Once it's back, an earlier restart error is cleared.)
				if (!child && !status.stopping) {
					startChild()
						.then(() => {
							status.error = '';
						})
						.catch((e) => (status.error = e instanceof Error ? e.message : String(e)));
				}
			}, 60_000));
			timers.push(setInterval(() => {
				try { snapshotToday(); } catch {}
			}, 10 * 60_000));
			timers.push(setInterval(() => {
				takeInExport()
					.then((fresh) => (fresh ? takeExtras() : undefined))
					.catch((e) => console.warn('[inventory] export refresh failed:', e instanceof Error ? e.message : e))
					.finally(() => {
						status.note = '';
					});
			}, 6 * 3_600_000));
			await Promise.all([lane('details'), ...sources.map((s) => lane(s))]);
		} catch (e) {
			status.error = e instanceof Error ? e.message : String(e);
		} finally {
			for (const t of timers) clearInterval(t);
			try { snapshotToday(); } catch {}
			stopChild();
			status.running = false;
			status.stopping = false;
			status.note = '';
			runAll = null;
			if (pendingRestartScope) {
				const next = pendingRestartScope;
				pendingRestartScope = null;
				startInventory(next);
			} else {
				// (Counts made during the last answers catch up behind the page after the scan stops.)
				void refreshHeavy();
			}
		}
	})();
}

/** Stops immediately, aborting any in-flight checks. */
export function stopInventory() {
	pendingRestartScope = null;
	updateSettings({ inventoryOn: undefined });
	if (!runAll) return;
	status.stopping = true;
	status.note = '';
	stopController?.abort();
	wakeAllSleeps();
	stopChild();
}

/**
 * Catalog is closing: `inventory.db` closed with it. (No `snapshotToday`: it reads the whole inventory, which
 * held closing up for five seconds and more, and a scan writes it every 10 minutes. Nor is a count going on in
 * its thread waited for.)
 */
export function closeInventory() {
	status.stopping = true;
	stopChild();
	cachedStmts = null;
	if (!opened) return;
	try { opened.exec('PRAGMA busy_timeout = 0; PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
	try { opened.close(); } catch {}
	opened = null;
}

/**
 * One source asked again about everything it was asked before (its check was fixed, say), so
 * nothing else has to be done over. What it was found to have so far stays until it says otherwise,
 * and every change is kept with its day as usual.
 */
export function recheckSource(source: string): number {
	goThroughAgain.add(source);
	return Number(db().prepare("UPDATE presence SET checked_at = '1970-01-01T00:00:00.000Z' WHERE source = ?").run(source).changes);
}

/**
 * Never starts by itself as Catalog opens, only when the owner presses Start or Carry on. But when the server
 * stopped by an error and the desktop app started it again, it was on: it carries on in a minute.
 */
export function resumeInventory() {
	const on = readSettings().inventoryOn;
	if (!on) return;
	if (process.env.CATALOG_RESTARTED === '1') setTimeout(() => startInventory(on === 'all' ? 'all' : 'top'), 60_000).unref?.();
	else updateSettings({ inventoryOn: undefined });
}

/* ------------------------------------------------------------------ looking at it */

const n = (v: unknown) => Number(v ?? 0);

/** Each title's answer per source as of a day: the latest flip on or before it. */
function yesOn(day: string): { source: string; kind: string; id: number }[] {
	return db().prepare(`SELECT source, kind, id FROM (
			SELECT source, kind, id, state, ROW_NUMBER() OVER (PARTITION BY source, kind, id ORDER BY day DESC, rowid DESC) AS n
			FROM changes WHERE day <= ? AND source NOT IN ${GONE_SQL}) WHERE n = 1 AND state = 'yes'`).all(day) as { source: string; kind: string; id: number }[];
}

type YesOnData = {
	source: string;
	kind: string;
	id: number;
	title: string | null;
	date: string | null;
	votes: number | null;
	rank: number | null;
	first_yes: string | null;
	last_yes: string | null;
};

/** `yesOn`, with each title's name and its first/last seen dates, for the titles list (one query instead of one per title). */
function yesOnData(day: string): YesOnData[] {
	return db()
		.prepare(
			`SELECT k.source, k.kind, k.id, COALESCE(t.title, t.original_title, '') AS title, COALESCE(t.date, '') AS date,
				COALESCE(t.votes, 0) AS votes, t.rank, p.first_yes, p.last_yes
			FROM (
				SELECT source, kind, id, state, ROW_NUMBER() OVER (PARTITION BY source, kind, id ORDER BY day DESC, rowid DESC) AS n
				FROM changes WHERE day <= ? AND source NOT IN ${GONE_SQL}
			) k
			LEFT JOIN titles t ON t.kind = k.kind AND t.id = k.id
			LEFT JOIN presence p ON p.source = k.source AND p.kind = k.kind AND p.id = k.id
			WHERE k.n = 1 AND k.state = 'yes'`
		)
		.all(day) as YesOnData[];
}

let cachedDetailsLeft: { at: number; scope: Scope; value: number; askedBase: number } | null = null;

export function inventoryStatus() {
	const now = Date.now();
	const savedScope: Scope = readSettings().inventoryScope === 'all' ? 'all' : 'top';
	const activeScope: Scope = status.running ? status.scope : savedScope;
	let left: number | null = null;
	if (status.running) {
		const now = Date.now();
		const detailsAsked = status.lanes.details?.asked ?? 0;
		if (!cachedDetailsLeft || cachedDetailsLeft.scope !== activeScope || now - cachedDetailsLeft.at > 60_000) {
			const val = n((db().prepare('SELECT COUNT(*) AS n FROM titles WHERE rank <= ? AND details IS NULL').get(SCOPES[activeScope]) as { n: number }).n);
			cachedDetailsLeft = { at: now, scope: activeScope, value: val, askedBase: detailsAsked };
		}
		left = Math.max(0, cachedDetailsLeft.value - Math.max(0, detailsAsked - cachedDetailsLeft.askedBase));
	}
	return {
		running: status.running,
		stopping: status.stopping,
		scope: activeScope,
		on: readSettings().inventoryOn ?? null,
		note: status.note || (status.running && !status.stopping && userActive() ? 'Yielding while you browse — full speed when idle' : ''),
		error: status.error,
		detailsLeft: left,
		lastReportMs,
		lanes: Object.entries(status.lanes).map(([name, s]) => {
			// Recent speed over the last three minutes (or the whole run when shorter): a slow
			// start or a rest no longer drags the shown rate down for hours.
			const since = Math.max(status.startedAt, now - 3 * 60_000);
			const span = (now - since) / 3_600_000;
			const recent = s.recent.filter((at) => at >= since).length;
			return {
				name,
				asked: s.asked,
				has: s.has,
				perHour: recent > 0 && span > 10 / 3600 ? Math.round(recent / span) : null,
				limitedUntil: s.limitedUntil > now && !s.waiting ? s.limitedUntil : null,
				restingUntil: now < s.restUntil && !s.waiting ? s.restUntil : null,
				makingList: s.waiting && now < s.restUntil,
				problem: s.problem,
				done: s.done
			};
		})
	};
}

/** `listed`: on the source but only copy-protected, so not playable in Catalog (Tubi). */
export type SourceCount = { source: string; has: number; asked: number | null; films: number; shows: number; listed: number; problem: string };
/** The sources whose own whole list is gone through, so every title is covered though few were asked about. */
const coversAll = [...OWN_LIST];

/*
 * The counts that read the whole inventory (each source's totals, "Any source", the popularity
 * bands, how many titles are out): ~20 s of reading a 1.4 GB database, which froze Catalog's server
 * and made the Inventory page take 30 s+ to open (2026-12-11). They're worked out in a thread of
 * their own on a read-only connection, the last answer is kept (memory, and the `meta` table so it
 * survives a restart), and the page is answered from it at once while a fresh one is made.
 */
type Heavy = {
	at: number;
	scope: Scope;
	/** The day its eligible-title counts were worked out for (a count from before midnight is made again). */
	day: string;
	rows: Record<string, number | string>[];
	any: { has: number; films: number; shows: number };
	asked: number;
	bandRows: { band: number; asked: number; has: number }[];
	ranked: number;
	lookedUp: number;
	elig: { all_n: number; anime_n: number | null; anime_tv_n: number | null };
	/** Each lane's own count when these were made, so progress since shows on top of them. */
	laneSnap: Record<string, { asked: number; has: number }>;
};
const HEAVY_WORK = `
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(workerData.file, { readOnly: true });
db.exec('PRAGMA busy_timeout = 10000');
const one = (sql, ...a) => db.prepare(sql).get(...a);
const rows = db.prepare(\`SELECT source, SUM(state = 'yes') AS has, SUM(state IN ('yes', 'no', 'listed')) AS asked, SUM(state = 'listed') AS listed,
		SUM(state = 'yes' AND kind = 'movie') AS films, SUM(state = 'yes' AND kind = 'tv') AS shows
	FROM presence WHERE source NOT IN ${GONE_SQL} GROUP BY source ORDER BY has DESC\`).all();
const any = one(\`SELECT COUNT(*) AS has, SUM(kind = 'movie') AS films, SUM(kind = 'tv') AS shows FROM (SELECT DISTINCT kind, id FROM presence WHERE state = 'yes' AND source NOT IN ${GONE_SQL})\`);
const asked = one(\`SELECT COUNT(*) AS n FROM (SELECT DISTINCT kind, id FROM presence WHERE state IN ('yes', 'no', 'listed') AND source NOT IN ${GONE_SQL})\`).n;
const bandRows = db.prepare(\`SELECT band, COUNT(*) AS asked, SUM(has) AS has FROM (
		SELECT CASE WHEN t.rank <= 1000 THEN 0 WHEN t.rank <= 10000 THEN 1 WHEN t.rank <= 50000 THEN 2 WHEN t.rank <= 100000 THEN 3
			WHEN t.rank <= 200000 THEN 4 WHEN t.rank <= 500000 THEN 5 ELSE 6 END AS band,
			MAX(p.state = 'yes') AS has
		FROM presence p JOIN titles t ON t.kind = p.kind AND t.id = p.id
		WHERE p.state IN ('yes', 'no', 'listed') AND p.source NOT IN ${GONE_SQL} AND t.rank IS NOT NULL
		GROUP BY p.kind, p.id
	) GROUP BY band\`).all();
const ranked = one('SELECT MAX(rank) AS r FROM titles').r ?? 0;
const lookedUp = one("SELECT COUNT(*) AS n FROM titles WHERE details = 'ok'").n;
const elig = one(\`SELECT COUNT(*) AS all_n, SUM(anime = 1) AS anime_n, SUM(anime = 1 AND kind = 'tv') AS anime_tv_n
	FROM titles NOT INDEXED WHERE rank <= ? AND details = 'ok' AND date != '' AND date <= ?\`, workerData.maxRank, workerData.day);
db.close();
parentPort.postMessage({ rows, any, asked, bandRows, ranked, lookedUp, elig, day: workerData.day });
`;

let heavy: Heavy | null = null;
let heavyWork: Promise<void> | null = null;
let lastReportMs = 0;

function activeScopeNow(): Scope {
	return status.running ? status.scope : readSettings().inventoryScope === 'all' ? 'all' : 'top';
}

const laneCounts = () => {
	const laneSnap: Record<string, { asked: number; has: number }> = {};
	for (const [name, l] of Object.entries(status.lanes)) laneSnap[name] = { asked: l.asked, has: l.has };
	return laneSnap;
};

/** Makes the counts again in their own thread (one at a time). */
function refreshHeavy(): Promise<void> {
	if (heavyWork) return heavyWork;
	const scope = activeScopeNow();
	// The lane counters are taken when the count starts (its rows are read right after): what the lanes
	// answer while the count runs is added on top as the report's live part.
	const laneSnap = laneCounts();
	const t0 = Date.now();
	heavyWork = new Promise<void>((resolve) => {
		const worker = new Worker(HEAVY_WORK, { eval: true, workerData: { file: path.join(DIR, 'inventory.db'), maxRank: SCOPES[scope], day: today() } });
		worker.once('message', (answer: Omit<Heavy, 'at' | 'scope' | 'laneSnap'>) => {
			heavy = { ...answer, at: Date.now(), scope, laneSnap };
			lastReportMs = Date.now() - t0;
			try {
				meta('report-counts', JSON.stringify(heavy));
			} catch {}
			resolve();
		});
		worker.once('error', (e) => {
			console.warn('[inventory] counts failed:', e);
			resolve();
		});
		worker.once('exit', () => resolve());
	}).finally(() => {
		heavyWork = null;
	});
	return heavyWork;
}

/** The kept counts: fresh enough to show (made again behind them when older than a few minutes). */
async function heavyCounts(): Promise<Heavy | null> {
	if (!heavy) {
		try {
			const kept = JSON.parse(meta('report-counts') ?? 'null') as Heavy | null;
			// A restart's lanes start again from 0: the kept snapshot's own lane counts don't apply.
			if (kept?.rows) heavy = { ...kept, laneSnap: {} };
		} catch {}
	}
	const scope = activeScopeNow();
	const day = today();
	// A kept count from before this feature has no day; and a count from before midnight is made again.
	if (!heavy || heavy.scope !== scope || heavy.day !== day) {
		// The first count (~30 s) isn't waited for long: the page shows what it can and asks again.
		await Promise.race([refreshHeavy(), new Promise((r) => setTimeout(r, 2000))]);
		return heavy && heavy.scope === scope && heavy.day === day ? heavy : null;
	}
	if (Date.now() - heavy.at > (status.running ? 10 * 60_000 : 2 * 60_000)) void refreshHeavy();
	return heavy;
}

/** Counts per source (and "Any source": Catalog) as of a day, with the extras seen that day. */
export async function inventoryReport(day = today()) {
	return computeInventoryReport(day, day === today() ? await heavyCounts() : null);
}

function computeInventoryReport(day: string, counts: Heavy | null) {
	const isToday = day === today();
	const sources: SourceCount[] = [];
	const todayPrefix = `${today()} `;
	const problems = new Map(
		(db().prepare("SELECT substr(key, 9) AS source, value FROM meta WHERE key LIKE 'problem|%' AND value != ''").all() as { source: string; value: string }[])
			.filter((p) => p.value.startsWith(todayPrefix))
			.map((p) => [p.source, p.value])
	);
	if (isToday && counts) {
		const delta = (source: string) => {
			const laneNow = status.running ? status.lanes[source] : undefined;
			const snap = counts.laneSnap[source] ?? { asked: 0, has: 0 };
			return {
				asked: laneNow ? Math.max(0, laneNow.asked - snap.asked) : 0,
				has: laneNow ? Math.max(0, laneNow.has - snap.has) : 0
			};
		};
		const added = new Set<string>(['Any source']);
		for (const r of counts.rows) {
			const source = String(r.source);
			if (isGone(source) || added.has(source)) continue;
			added.add(source);
			// What each lane found since the counts were made.
			const more = delta(source);
			sources.push({ source, has: n(r.has) + more.has, asked: n(r.asked) + more.asked, films: n(r.films), shows: n(r.shows), listed: n(r.listed), problem: problems.get(source) ?? '' });
		}
		sources.unshift({ source: 'Any source', has: n(counts.any?.has), asked: n(counts.asked), films: n(counts.any?.films), shows: n(counts.any?.shows), listed: 0, problem: '' });
		// Sources that haven't answered anything yet, but are being asked (or have a saved problem).
		for (const [source, problem] of problems) {
			if (isGone(source) || source === 'details' || added.has(source)) continue;
			added.add(source);
			const more = delta(source);
			sources.push({ source, has: more.has, asked: more.asked, films: 0, shows: 0, listed: 0, problem });
		}
		if (status.running) {
			for (const name of Object.keys(status.lanes)) {
				if (name === 'details' || added.has(name)) continue;
				added.add(name);
				// (A source whose first answers came after the count was made: its lane's counters are all since it.)
				const more = delta(name);
				sources.push({ source: name, has: more.has, asked: more.asked, films: 0, shows: 0, listed: 0, problem: problems.get(name) ?? '' });
			}
		}
	} else {
		const by = new Map<string, { has: number; films: number; shows: number }>();
		const all = new Set<string>();
		let films = 0;
		for (const r of yesOn(day)) {
			const one = by.get(r.source) ?? { has: 0, films: 0, shows: 0 };
			one.has++;
			if (r.kind === 'movie') one.films++;
			else one.shows++;
			by.set(r.source, one);
			const key = `${r.kind}:${r.id}`;
			if (!all.has(key)) {
				all.add(key);
				if (r.kind === 'movie') films++;
			}
		}
		const keptList = db().prepare('SELECT source, checked FROM daily WHERE day = (SELECT MAX(day) FROM daily WHERE day <= ?)').all(day) as { source: string; checked: number }[];
		const kept = new Map(keptList.map((r) => [r.source, r.checked]));
		sources.push({ source: 'Any source', has: all.size, asked: kept.get('Any source') ?? null, films, shows: all.size - films, listed: 0, problem: '' });
		const ordered = [...by].sort((a, b) => b[1].has - a[1].has || a[0].localeCompare(b[0]));
		for (const [source, c] of ordered) sources.push({ source, ...c, asked: kept.get(source) ?? null, listed: 0, problem: '' });
		// (Sources that were looked for that day but found nothing still belong here.)
		for (const { source, checked } of [...keptList].sort((a, b) => a.source.localeCompare(b.source))) {
			if (source === 'Any source' || by.has(source) || isGone(source) || !checked) continue;
			sources.push({ source, has: 0, films: 0, shows: 0, asked: checked, listed: 0, problem: '' });
		}
	}

	const bands: [number, number][] = [[1, 1000], [1001, 10_000], [10_001, 50_000], [50_001, 100_000], [100_001, 200_000], [200_001, 500_000], [500_001, 1e12]];
	let byBand: { from: number; to: number | null; asked: number; has: number }[] = [];
	if (isToday && counts) {
		const bandMap = new Map(counts.bandRows.map((r) => [r.band, r]));
		byBand = bands
			.map(([from, to], idx) => {
				const r = bandMap.get(idx);
				return { from, to: to >= 1e12 ? null : to, asked: n(r?.asked), has: n(r?.has) };
			})
			.filter((b) => b.asked > 0);
	}
	const titles = {
		ranked: n(counts?.ranked),
		listed: n(meta('export_movie')) + n(meta('export_tv')) || n(counts?.ranked),
		lookedUp: n(counts?.lookedUp),
		eligible: n(counts?.elig?.all_n),
		eligibleAnime: n(counts?.elig?.anime_n),
		eligibleAnimeTv: n(counts?.elig?.anime_tv_n)
	};
	const extras = (db().prepare('SELECT source, COUNT(*) AS n FROM extras WHERE first_seen <= ? AND last_seen >= ? GROUP BY source').all(day, day) as { source: string; n: number }[]).map((r) => ({ source: r.source, count: n(r.n) }));
	// Each size keeps its own latest day: one catalog that didn't answer today still shows what it last reported.
	const sizes = (
		db()
			.prepare(
				`SELECT c.source, c.what, c.n FROM catalog_sizes c
				JOIN (SELECT source, what, MAX(day) AS day FROM catalog_sizes WHERE day <= ? GROUP BY source, what) m
					ON m.source = c.source AND m.what = c.what AND m.day = c.day`
			)
			.all(day) as { source: string; what: string; n: number }[]
	).map((r) => ({ ...r, n: n(r.n) }));
	const firstDay = (db().prepare('SELECT MIN(day) AS d FROM daily').get() as { d: string | null }).d;
	return {
		day,
		firstDay,
		exportDay: meta('export_day') ?? null,
		titles: {
			listed: titles.listed,
			ranked: titles.ranked,
			lookedUp: titles.lookedUp,
			films: n(meta('export_movie')),
			shows: n(meta('export_tv')),
			eligible: titles.eligible,
			eligibleAnime: titles.eligibleAnime,
			eligibleAnimeTv: titles.eligibleAnimeTv
		},
		sources,
		coversAll,
		bands: byBand,
		extras,
		sizes,
		/** When the counts were made (they're made again in the background every few minutes). */
		countedAt: counts?.at ?? null,
		/** Still counting for the first time: ask again shortly. */
		counting: isToday && !counts
	};
}

export type ListRow = { kind: string; id: number; title: string; year: string; votes: number; rank: number | null; sources: string; firstSeen: string | null; lastSeen: string | null };

/**
 * The titles a source had on a day (`any`: every source, i.e. Catalog), most popular first,
 * optionally only films or shows and only titles whose name has `search`.
 */
export function inventoryList(options: { source: string; day?: string; kind?: string; search?: string; offset?: number; limit?: number }) {
	const day = options.day ?? today();
	const source = options.source || 'any';
	const limit = Math.min(Math.max(options.limit ?? 100, 1), 2_000_000);
	const offset = Math.max(options.offset ?? 0, 0);
	const kind = options.kind === 'movie' || options.kind === 'tv' ? options.kind : '';
	const search = (options.search ?? '').trim().toLowerCase();
	type One = ListRow & { sourceList: string[] };
	let rows: ListRow[];
	if (day === today()) {
		const where = ["p.state = 'yes'", `p.source NOT IN ${GONE_SQL}`];
		const params: (string | number)[] = [];
		if (source !== 'any') {
			where.push('p.source = ?');
			params.push(source);
		}
		if (kind) {
			where.push('p.kind = ?');
			params.push(kind);
		}
		const raw = db()
			.prepare(
				`SELECT p.kind, p.id, p.source, p.first_yes, p.last_yes,
					COALESCE(t.title, t.original_title, '') AS title, COALESCE(t.date, '') AS date, COALESCE(t.votes, 0) AS votes, t.rank
				FROM presence p LEFT JOIN titles t ON t.kind = p.kind AND t.id = p.id
				WHERE ${where.join(' AND ')}`
			)
			.all(...params) as { kind: string; id: number; source: string; first_yes: string | null; last_yes: string | null; title: string; date: string; votes: number; rank: number | null }[];
		const keys = new Map<string, One>();
		for (const r of raw) {
			const key = `${r.kind}:${r.id}`;
			let one = keys.get(key);
			if (!one) {
				one = { kind: r.kind, id: Number(r.id), title: r.title ?? '', year: (r.date ?? '').slice(0, 4), votes: n(r.votes), rank: r.rank ?? null, sources: '', firstSeen: r.first_yes, lastSeen: r.last_yes, sourceList: [] };
				keys.set(key, one);
			}
			one.sourceList.push(r.source);
			if (r.first_yes && (!one.firstSeen || r.first_yes < one.firstSeen)) one.firstSeen = r.first_yes;
			if (r.last_yes && (!one.lastSeen || r.last_yes > one.lastSeen)) one.lastSeen = r.last_yes;
		}
		rows = [...keys.values()].map(({ sourceList, ...one }) => ({ ...one, sources: sourceList.sort().join(', ') }));
		// (Filtered here in JavaScript, so letters with accents match either case and % or _ are literal.)
		rows = search ? rows.filter((r) => r.title.toLowerCase().includes(search)) : rows;
	} else {
		const keys = new Map<string, One>();
		for (const r of yesOnData(day)) {
			if (source !== 'any' && r.source !== source) continue;
			if (kind && r.kind !== kind) continue;
			const title = r.title ?? '';
			if (search && !title.toLowerCase().includes(search)) continue;
			const key = `${r.kind}:${r.id}`;
			let one = keys.get(key);
			if (!one) {
				one = { kind: r.kind, id: Number(r.id), title, year: (r.date ?? '').slice(0, 4), votes: n(r.votes), rank: r.rank ?? null, sources: '', firstSeen: r.first_yes, lastSeen: r.last_yes, sourceList: [] };
				keys.set(key, one);
			}
			one.sourceList.push(r.source);
			if (r.first_yes && (!one.firstSeen || r.first_yes < one.firstSeen)) one.firstSeen = r.first_yes;
			if (r.last_yes && (!one.lastSeen || r.last_yes > one.lastSeen)) one.lastSeen = r.last_yes;
		}
		rows = [...keys.values()].map(({ sourceList, ...one }) => ({ ...one, sources: sourceList.sort().join(', ') }));
	}
	rows.sort((a, b) => (a.rank ?? 1e12) - (b.rank ?? 1e12) || a.kind.localeCompare(b.kind) || a.id - b.id);
	const total = rows.length;
	rows = rows.slice(offset, offset + limit);
	return { day, source, total, rows };
}

/** The same list as a CSV file (opens in Excel). */
export function inventoryCsv(options: { source: string; day?: string; kind?: string; search?: string }) {
	const { rows } = inventoryList({ ...options, limit: 2_000_000 });
	const q = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
	// (The UTF-8 mark lets Excel read accented and other non-English titles correctly.)
	return '\uFEFF' + ['kind,tmdb_id,title,year,votes,popularity_rank,sources,first_seen,last_seen', ...rows.map((r) => [r.kind, r.id, q(r.title), r.year, r.votes, r.rank ?? '', q(r.sources), r.firstSeen ?? '', r.lastSeen ?? ''].join(','))].join('\n') + '\n';
}

export type MissingRow = {
	kind: string;
	id: number;
	title: string;
	year: string;
	votes: number;
	rank: number;
	checkedCount: number;
	checkedSources: string;
};

/**
 * Titles in the top `maxRank` that no source has found yet (`state = 'yes'` count is 0).
 * When `checked === 'major'`, only includes titles already checked by all 5 major VOD sources
 * (Showbox, 7Movies, Movy, Vidfast, Vixsrc). Rive can confirm a video but never a miss.
 * A positive result from any source still excludes the title.
 */
export function inventoryMissing(options: {
	maxRank?: number;
	kind?: string;
	search?: string;
	checked?: 'major' | 'any';
	offset?: number;
	limit?: number;
}) {
	const maxRank = Math.min(Math.max(Number(options.maxRank) || 1000, 1), 1_000_000);
	const limit = Math.min(Math.max(options.limit ?? 100, 1), 2_000_000);
	const offset = Math.max(options.offset ?? 0, 0);
	const kind = options.kind === 'movie' || options.kind === 'tv' ? options.kind : '';
	const search = (options.search ?? '').trim().toLowerCase();
	const checked = options.checked === 'any' ? 'any' : 'major';

	const where: string[] = ['t.rank IS NOT NULL', 't.rank <= ?', `p.source NOT IN ${GONE_SQL}`];
	const params: (string | number)[] = [maxRank];
	if (kind) {
		where.push('t.kind = ?');
		params.push(kind);
	}
	if (search) {
		where.push("instr(lower(COALESCE(t.title, t.original_title, '')), ?) > 0");
		params.push(search);
	}

	const having =
		checked === 'major'
			? `SUM(CASE WHEN p.state = 'yes' THEN 1 ELSE 0 END) = 0 AND SUM(CASE WHEN p.source IN ('Showbox', '7Movies', 'Movy', 'Vidfast', 'Vixsrc') AND p.state IN ('no', 'listed') THEN 1 ELSE 0 END) = 5`
			: `SUM(CASE WHEN p.state = 'yes' THEN 1 ELSE 0 END) = 0 AND SUM(CASE WHEN p.state IN ('no', 'listed') THEN 1 ELSE 0 END) > 0`;

	const baseSql = `
		FROM titles t
		JOIN presence p ON p.kind = t.kind AND p.id = t.id
		WHERE ${where.join(' AND ')}
		GROUP BY t.kind, t.id
		HAVING ${having}
	`;

	const total = n((db().prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 ${baseSql})`).get(...params) as { n: number } | undefined)?.n);
	const raw = db()
		.prepare(
			`SELECT t.kind, t.id, COALESCE(t.title, t.original_title, '') AS title, t.date, t.votes, t.rank,
				SUM(CASE WHEN p.state IN ('no', 'listed') THEN 1 ELSE 0 END) AS checkedCount,
				GROUP_CONCAT(CASE WHEN p.state IN ('no', 'listed') THEN p.source END, ', ') AS checkedSources
			${baseSql}
			ORDER BY t.rank ASC
			LIMIT ? OFFSET ?`
		)
		.all(...params, limit, offset) as {
		kind: string;
		id: number;
		title: string;
		date: string;
		votes: number;
		rank: number;
		checkedCount: number;
		checkedSources: string | null;
	}[];

	const rows: MissingRow[] = raw.map((r) => ({
		kind: r.kind,
		id: Number(r.id),
		title: r.title ?? '',
		year: (r.date ?? '').slice(0, 4),
		votes: n(r.votes),
		rank: Number(r.rank),
		checkedCount: n(r.checkedCount),
		checkedSources: (r.checkedSources ?? '')
			.split(', ')
			.filter(Boolean)
			.sort()
			.join(', ')
	}));

	return { maxRank, checked, total, rows };
}

/** Missing titles as a CSV file (opens in Excel). */
export function inventoryMissingCsv(options: { maxRank?: number; kind?: string; search?: string; checked?: 'major' | 'any' }) {
	const { rows } = inventoryMissing({ ...options, limit: 2_000_000 });
	const q = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
	return (
		'\uFEFF' +
		['popularity_rank,kind,tmdb_id,title,year,votes,sources_checked_count,sources_checked', ...rows.map((r) => [r.rank, r.kind, r.id, q(r.title), r.year, r.votes, r.checkedCount, q(r.checkedSources)].join(','))].join('\n') +
		'\n'
	);
}
