/**
 * Settings → Library: how much Catalog keeps on this computer to load things faster, and a
 * limit on it.
 *
 * What counts towards the limit is only what can be had again: preview pictures for the
 * progress bar, subtitle files, answers from TMDB and the rest (details, scores, which file is
 * which episode), and the app's own cache of pictures and video. Your library, notes and
 * backups never do. Over the limit, the oldest go first; anything cleared is fetched again the
 * next time it's wanted.
 *
 * The app's own cache is the desktop app's to manage (electron/main.cjs): it's told its share
 * through storage.json, read as it starts, and asked to empty it by message.
 *
 * Video kept while it's watched has a limit of its own (tidyVideos): episodes, YouTube's, torrents'.
 */
import { existsSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { readdir, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { db, dataDir, dbPath } from './db';
import { readSettings } from './settings';
import { downloadsAheadBytes, downloadsAheadLimitGb } from './episodeDownloads';
import { youtubeDir } from './youtube';

export const LIMITS = [
	{ mb: 100, label: '100 MB' },
	{ mb: 250, label: '250 MB' },
	{ mb: 500, label: '500 MB' },
	{ mb: 1000, label: '1 GB' },
	{ mb: 2000, label: '2 GB' },
	{ mb: 5000, label: '5 GB' },
	{ mb: 10000, label: '10 GB' }
] as const;
const DEFAULT_MB = 500;
const MB = 1024 * 1024;

/**
 * Each kind's own share of the limit, so one can't crowd out the rest: pictures and video
 * pieces are by far the biggest, looked-up answers the smallest and most useful.
 */
export const SHARES = { appCache: 0.5, previews: 0.2, subtitles: 0.15, lookups: 0.15 } as const;

/**
 * Kept in the same table as the lookups, but not one: what someone picked or typed in, what Catalog
 * learned here, and what can't be had again. Never trimmed or cleared, whole keys first, then kinds (the part
 * of a key before its "|"). Until 2026-12-14 only the first two were left alone: Clear, or an old
 * row going over the limit, put a profile's language back to English, let friends try a look its owner had
 * closed, and lost video links added by hand. **A new choice kept with saveOrderCache goes here.**
 */
const NOT_LOOKUPS = [
	'slow-requests', 'playback-log', 'nyaa-wishes', 'live-channel-picks', 'live-caption-lags', 'replays-new',
	'channel-links-changed', 'anisong-daily1', 'anisong-daily-used1',
	'movie-game-recent1', 'movie-game-dayskip1'
];
const NOT_LOOKUP_KINDS = [
	'language-prefs', 'audio-language', 'look-private', 'channel-links', 'glitchy', 'show-audio', 'show-subs',
	'notifications-cleared', 'game-cycle1', 'catasong-used1', 'catasong-recent1', 'debrid-getting', 'nyaa-pick', 'nyaa-bad', 'nyaa-picture-text',
	// (The games' picks of the day, and the debrid/Nyaa picks' leftovers: gone by age, below.)
	'catasong-day2', 'catasong-day3', 'catasong-choices2', 'movie-game-day3'
];
const A_LOOKUP = `key NOT IN (${NOT_LOOKUPS.map((key) => `'${key}'`).join(', ')}) AND ${NOT_LOOKUP_KINDS.map((kind) => `key NOT GLOB '${kind}|*'`).join(' AND ')}`;

/** What a kept lookup takes up: its key is in the table and again in its index. (octet_length doesn't read the value.) */
const LOOKUP_SIZE = 'octet_length(value) + 2 * octet_length(key) + 40';

/**
 * Days after which nothing reads a kind's rows any more: each reader asks again long before. Left in, they
 * only made the library bigger: 62,000 answers from 7Movies and Movy that count for two days, on a library of
 * 471 titles (2026-12-14).
 */
const USEFUL_DAYS: Record<string, number> = {
	'source-answer': 3, available12: 2, 'available-sources4': 2, 'tosho-search': 2, 'yt-listing-v1': 2, 'aniwave-search': 2,
	'week-film-dates': 2, 'live-try': 1, 'tosho-tracks2': 8, 'tmdb-profile': 31, 'tmdb-profile2': 31, 'tmdb-count': 31, recs5: 31,
	'febbox-list': 31, 'aniwave-episodes2': 31, 'catasong-day2': 60, 'catasong-day3': 60, 'catasong-choices2': 60, 'movie-game-day3': 60,
	'debrid-getting': 21, 'nyaa-pick': 21, 'nyaa-bad': 2, 'nyaa-picture-text': 7, 'nyaa-search': 1, 'nyaa-show': 2
};
/** Any other lookup: half a year, then it's asked for again. (Titles' details stay: Wrapped reads old ones.) */
const OLDEST_DAYS = 180;
const NO_AGE = ['details'];

/** Kinds (or whole keys) that earlier versions of Catalog kept under these names, read by nothing now. */
const RETIRED = [
	'recs', 'recs2', 'recs3', 'recs4', 'tubi-index2', 'tv-episodes', 'tv-season', 'tv-season2', 'tmdb-airdates', 'tmdb-card',
	'week-films-first', 'week-films-dates', 'week-shows', 'week-anime-complete', 'copy-sharpness', 'knownfor', 'knownfor2', 'show-films1',
	'catasong-wide1', 'catasong-wide2', 'catasong-pool2', 'catasong-anime1', 'catasong-anime-match1', 'catasong-day1',
	'manga-chtitles-v1', 'manga-chtitles-v2', 'manga-meta-v2', 'manga-meta-v3', 'anime-manga-v1', 'manga-discovery-v1', 'manga-browse-page-v1',
	'tosho-tracks', 'tosho-english', 'tosho-english2', 'tosho-english3', 'people-role', 'people-role2', 'people-role3',
	'available', 'available2', 'available3', 'available5', 'available7', 'available-sources', 'available-sources2', 'available-sources3',
	'publisher-match-v2', 'publisher-match-v4', 'publisher-match-v5', 'kaa-placed', 'kaa-placed-v2', 'animesuge-placed',
	'animesuge-placed-v2', 'animesuge-placed-v3', 'anipm-placed-v3', 'anipm-placed-v4', 'home-backdrop-v1', 'home-backdrop-v2',
	'home-backdrop-v3', 'home-backdrop-v4', 'movie-game-film1', 'movie-game-credits1', 'movie-game-caps-id1', 'movie-game-day1', 'channel-tmdb-names',
	'allanime-placed', 'allanime-search', 'allanime-show', 'animesuge-placed-v4', 'anipm-placed-v5', 'available9', 'browse-manga', 'is-anime',
	'kaa-placed-v3', 'nexus-placed', 'show-films2', 'verified-free-film-v1', 'verified-free-film-v2', 'espn-teams3',
	'official-native-playback-v1'
];

export function storageLimitMb(): number {
	const saved = Number(readSettings().storageLimitMb);
	return LIMITS.some((l) => l.mb === saved) ? saved : DEFAULT_MB;
}

function fileSize(path: string): number {
	try {
		return statSync(path).size;
	} catch {
		return 0;
	}
}

const previewsDir = () => join(dataDir, 'previews');
// Where the desktop app keeps its cache: beside the library (both live in %APPDATA%\Catalog).
const appCacheDirs = () => [join(dataDir, 'Cache'), join(dataDir, 'Code Cache')];

export type StorageReport = {
	library: number;
	backups: number;
	previews: number;
	subtitles: number;
	lookups: number;
	appCache: number;
	/** Video kept while it's watched: their own limit, not this one. */
	downloadsAhead: number;
	youtube: number;
	torrents: number;
	limitMb: number;
};

/** A table's kept size; 0 when it can't be read, so a damaged cache never stops Settings → Library opening. */
function keptBytes(sql: string): number {
	try {
		return (db.prepare(sql).get() as { n: number }).n;
	} catch (e) {
		console.error('[storage]', e);
		return 0;
	}
}

const subtitleBytes = () => keptBytes('SELECT COALESCE(sum(octet_length(content)), 0) AS n FROM saved_subtitles');
const lookupBytes = (which = '1') => keptBytes(`SELECT COALESCE(sum(${LOOKUP_SIZE}), 0) AS n FROM watch_order_cache WHERE ${which}`);

async function folderSizeAsync(path: string): Promise<number> {
	let entries;
	try {
		entries = await readdir(path, { withFileTypes: true });
	} catch {
		return 0;
	}
	let total = 0;
	for (let i = 0; i < entries.length; i += 64) {
		const chunk = entries.slice(i, i + 64);
		const sizes = await Promise.all(
			chunk.map(async (e) => {
				const file = join(path, e.name);
				try {
					if (e.isDirectory()) return await folderSizeAsync(file);
					return (await stat(file)).size;
				} catch {
					return 0;
				}
			})
		);
		for (const s of sizes) total += s;
	}
	return total;
}

export async function storageReportAsync(): Promise<StorageReport> {
	const subtitles = subtitleBytes();
	const lookups = lookupBytes();
	const libraryFile = fileSize(dbPath) + fileSize(`${dbPath}-wal`);
	const [backups, previews, youtube, torrents, ...cacheSizes] = await Promise.all([
		folderSizeAsync(join(dataDir, 'backups')),
		folderSizeAsync(previewsDir()),
		folderSizeAsync(youtubeDir),
		folderSizeAsync(torrentsDir),
		...appCacheDirs().map((dir) => folderSizeAsync(dir))
	]);
	return {
		// The library file holds the kept subtitles and lookups too; they're shown on their own.
		library: Math.max(0, libraryFile - subtitles - lookups),
		backups,
		previews,
		subtitles,
		lookups,
		appCache: cacheSizes.reduce((a, b) => a + b, 0),
		downloadsAhead: downloadsAheadBytes(),
		youtube,
		torrents,
		limitMb: storageLimitMb()
	};
}

/** The desktop app's share of the limit, written where it reads it on starting. */
export function tellAppItsShare(): void {
	try {
		writeFileSync(join(dataDir, 'storage.json'), JSON.stringify({ appCacheBytes: Math.round(storageLimitMb() * MB * SHARES.appCache) }));
	} catch {}
}

type Kept = { size: number; at: number; drop: () => void };

/** Newest first while they fit in `budget`; the rest goes. */
function trim(items: Kept[], budget: number): void {
	for (const one of [...items].sort((a, b) => b.at - a.at)) {
		budget -= one.size;
		if (budget >= 0) continue;
		try {
			one.drop();
		} catch {}
	}
}

/**
 * Lookups nothing reads any more go, whatever the limit (RETIRED, USEFUL_DAYS, OLDEST_DAYS), a thousand at a
 * time so nobody waits on it. A few minutes after Catalog opens, then once a day (hooks.server.ts).
 */
export async function dropOldLookups(): Promise<number> {
	const breathe = () => new Promise<void>((done) => setImmediate(done));
	let gone = 0;
	const drop = async (which: string, ...args: number[]) => {
		const some = db.prepare(`DELETE FROM watch_order_cache WHERE rowid IN (SELECT rowid FROM watch_order_cache WHERE ${which} LIMIT 1000)`);
		for (let n = 1000; n === 1000; await breathe()) gone += n = Number(some.run(...args).changes);
	};
	const before = (days: number) => Date.now() - days * 86_400_000;
	try {
		// (Some kinds have ":" after their name, and some are a whole key.)
		for (const kind of RETIRED) await drop(`key = '${kind}' OR key GLOB '${kind}|*' OR key GLOB '${kind}:*'`);
		for (const [kind, days] of Object.entries(USEFUL_DAYS)) await drop(`key GLOB '${kind}|*' AND saved_at < ?`, before(days));
		// A name only one title has is asked about again after a week; one that several have stays so.
		await drop("key GLOB 'same-name|*' AND value = 'false' AND saved_at < ?", before(8));
		await drop(`saved_at < ? AND ${A_LOOKUP} AND ${NO_AGE.map((kind) => `key NOT GLOB '${kind}|*'`).join(' AND ')}`, before(OLDEST_DAYS));
		if (!gone) return 0;
		// The room they took given back, a few MB at a time.
		for (let left = Infinity; left; await breathe()) {
			const free = (db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count;
			if (free >= left) break;
			left = free;
			db.exec('PRAGMA incremental_vacuum(1000)');
		}
		db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	} catch (e) {
		console.error('[storage] old lookups', e);
	}
	return gone;
}

/** Each kind kept within its own share of the limit, oldest first. */
export function keepWithinLimit(): void {
	try {
		const limit = storageLimitMb() * MB;
		const dir = previewsDir();
		const pictures: Kept[] = existsSync(dir)
			? readdirSync(dir).flatMap((name) => {
					const file = join(dir, name);
					try {
						const info = statSync(file);
						return [{ size: info.size, at: info.mtimeMs, drop: () => unlinkSync(file) }];
					} catch {
						return [];
					}
				})
			: [];
		trim(pictures, limit * SHARES.previews);

		// Only listed when they're over their share, and dropped in one go: each on its own, picking a
		// smaller limit held the whole of Catalog up for half a minute (2026-12-14).
		const dropSubtitle = db.prepare('DELETE FROM saved_subtitles WHERE url = ?');
		const subtitles: Kept[] = subtitleBytes() <= limit * SHARES.subtitles ? [] : (
			db.prepare('SELECT url, octet_length(content) AS size, saved_at AS at FROM saved_subtitles').all() as { url: string; size: number; at: string }[]
		).map((s) => ({ size: s.size, at: Date.parse(`${s.at.replace(' ', 'T')}Z`) || 0, drop: () => dropSubtitle.run(s.url) }));
		const dropLookup = db.prepare('DELETE FROM watch_order_cache WHERE key = ?');
		const lookups: Kept[] = lookupBytes(A_LOOKUP) <= limit * SHARES.lookups ? [] : (
			db.prepare(`SELECT key, ${LOOKUP_SIZE} AS size, saved_at AS at FROM watch_order_cache WHERE ${A_LOOKUP}`).all() as { key: string; size: number; at: number }[]
		).map((l) => ({ size: l.size, at: Number(l.at) || 0, drop: () => dropLookup.run(l.key) }));
		if (!subtitles.length && !lookups.length) return;
		db.exec('BEGIN');
		try {
			trim(subtitles, limit * SHARES.subtitles);
			trim(lookups, limit * SHARES.lookups);
			db.exec('COMMIT');
		} catch (e) {
			db.exec('ROLLBACK');
			throw e;
		}
		db.exec('PRAGMA incremental_vacuum');
		db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	} catch (e) {
		console.error('[storage]', e);
	}
}

const torrentsDir = join(dataDir, 'torrents');
/** As the episodes downloaded ahead: gone this long after it was last watched, sooner to leave this much of the disk free. */
const VIDEO_KEPT_MS = 6 * 60 * 60_000;
const MIN_FREE = 5 * 1024 ** 3;

/**
 * YouTube's kept videos (electron/youtubeHelper.cjs): the ones nobody has watched for six hours go, then the oldest
 * while there's no room for them beside the episodes and torrents. The one opened last stays: it may be playing.
 * (Eight whole games used to stay for good.) And torrents' files, which are only looked after once one is played.
 */
export async function tidyVideos(): Promise<void> {
	try {
		if (existsSync(torrentsDir)) (await import('./torrents')).tidyTorrents();
		if (!existsSync(youtubeDir)) return;
		const videos = await Promise.all((await readdir(youtubeDir)).map(async (id) => {
			const dir = join(youtubeDir, id);
			return { dir, at: (await stat(dir)).mtimeMs, size: await folderSizeAsync(dir) };
		}));
		videos.sort((a, b) => b.at - a.at);
		const disk = await statfs(youtubeDir);
		let room = Math.min(
			downloadsAheadLimitGb() * 1024 ** 3 - downloadsAheadBytes() - (await folderSizeAsync(torrentsDir)),
			videos.reduce((all, video) => all + video.size, disk.bavail * disk.bsize - MIN_FREE)
		);
		for (const { dir, at, size } of videos) {
			room -= size;
			if (Date.now() - at > VIDEO_KEPT_MS || (room < 0 && dir !== videos[0].dir)) await rm(dir, { recursive: true, force: true });
		}
	} catch (e) {
		console.error('[storage] videos', e);
	}
}

/** Everything that can be had again, gone now (Settings → Library → Clear). */
export function clearKept(): void {
	const dir = previewsDir();
	if (existsSync(dir)) for (const name of readdirSync(dir)) {
		try {
			unlinkSync(join(dir, name));
		} catch {}
	}
	db.exec('DELETE FROM saved_subtitles');
	db.exec(`DELETE FROM watch_order_cache WHERE ${A_LOOKUP}`);
	db.exec('PRAGMA incremental_vacuum');
	db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	if (typeof process.send === 'function') process.send({ type: 'clear-app-cache' });
}
