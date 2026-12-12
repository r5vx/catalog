import { db } from './db';
import { currentProfile } from './profile';
import { mangaChapterLabel, mangaHref, mangaTitleKey, type MangaSource } from '../manga';
import { mangaCopyLookups, mangaCover } from './mangaCatalog';
import { mangaMetadata, cachedMangaMetadata } from './mangaMetadata';

db.exec(`
	CREATE TABLE IF NOT EXISTS manga_progress (
		profile INTEGER NOT NULL,
		series TEXT NOT NULL,
		chapter TEXT NOT NULL,
		source TEXT NOT NULL,
		edition TEXT NOT NULL,
		page INTEGER NOT NULL,
		finished INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		PRIMARY KEY (profile, series, chapter)
	);
	CREATE TABLE IF NOT EXISTS manga_progress_art (
		profile INTEGER NOT NULL, series TEXT NOT NULL, chapter TEXT NOT NULL,
		title TEXT NOT NULL, cover TEXT, label TEXT, page_count INTEGER, metadata INTEGER,
		PRIMARY KEY (profile, series, chapter)
	);
	-- Manga added from the Add page before any chapter was read here (2026-12-10: Add only knew
	-- films, shows and anime). Once a chapter is read, its progress row shows instead.
	CREATE TABLE IF NOT EXISTS manga_added (
		profile INTEGER NOT NULL, series TEXT NOT NULL, title TEXT NOT NULL,
		cover TEXT, metadata INTEGER, status TEXT NOT NULL, added_at INTEGER NOT NULL,
		PRIMARY KEY (profile, series)
	);
`);

/*
 * Manga kept off Home's Continue reading since `off_at` (by title key, as statuses are): removed from
 * the row there, or given a status that says it isn't being read now. Reading a page after that
 * brings it back. (2026-12-11: On hold manga stayed in the row, and Remove deleted it from the library.)
 */
const NOT_READING = ['paused', 'dropped', 'completed', 'planned'];
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manga_reading_off'").get()) {
	db.exec('CREATE TABLE manga_reading_off (profile INTEGER NOT NULL, name TEXT NOT NULL, off_at INTEGER NOT NULL, PRIMARY KEY (profile, name))');
	// Statuses picked before this table existed.
	db.prepare(`
		INSERT OR IGNORE INTO manga_reading_off (profile, name, off_at)
		SELECT profile, json_extract(series, '$[0]'), ? FROM manga_added WHERE status IN (${NOT_READING.map(() => '?').join(', ')})
	`).run(Date.now(), ...NOT_READING);
}

function keepOffContinueReading(name: string) {
	db.prepare('INSERT INTO manga_reading_off (profile, name, off_at) VALUES (?, ?, ?) ON CONFLICT(profile, name) DO UPDATE SET off_at=excluded.off_at')
		.run(currentProfile(), name, Date.now());
}
function allowInContinueReading(name: string) {
	db.prepare('DELETE FROM manga_reading_off WHERE profile=? AND name=?').run(currentProfile(), name);
}

/** Home's "Remove from Continue reading": `series` is the row's key. The library isn't touched. */
export function hideFromContinueReading(series: string): boolean {
	let name: unknown;
	try {
		name = (JSON.parse(series) as unknown[])[0];
	} catch {}
	if (typeof name !== 'string' || !name) return false;
	keepOffContinueReading(name);
	return true;
}

type Progress = { chapter: string; source: MangaSource; edition: string; page: number; finished: number };
type MangaProgressArt = { cover?: string; label?: string; pageCount?: number; metadata?: number };
const seriesKey = (title: string, year: number | undefined, edition: string | undefined) =>
	JSON.stringify([mangaTitleKey(title), year ?? null, edition ?? '']);

/**
 * The keys a manga's read chapters are kept under, newest first. The same series opens with its year
 * from Browse and without it from a friend's card, which made two keys, so what was read under one
 * wasn't marked under the other (2026-12-11). A missing year fits any; two different years don't.
 */
function storedSeries(title: string, year: number | undefined, edition: string | undefined): string[] {
	const rows = db.prepare(`
		SELECT series FROM manga_progress
		WHERE profile=? AND json_extract(series, '$[0]')=? AND json_extract(series, '$[2]')=?
		GROUP BY series ORDER BY MAX(updated_at) DESC
	`).all(currentProfile(), mangaTitleKey(title), edition ?? '') as { series: string }[];
	return rows.map((row) => row.series).filter((series) => {
		const stored = (JSON.parse(series) as [string, number | null, string])[1];
		return stored === null || year === undefined || stored === year;
	});
}
/** The key new marks go under: the one already in use for it, or its own. */
function seriesToSave(title: string, year: number | undefined, edition: string | undefined): string {
	const own = seriesKey(title, year, edition);
	const stored = storedSeries(title, year, edition);
	return stored.includes(own) ? own : (stored[0] ?? own);
}

export function mangaReadingCount(): number {
	const row = db
		.prepare('SELECT COUNT(*) AS n FROM (SELECT series FROM manga_progress WHERE profile=? UNION SELECT series FROM manga_added WHERE profile=?)')
		.get(currentProfile(), currentProfile()) as { n?: number } | undefined;
	return Number(row?.n ?? 0);
}

/** Statuses a manga can have in the library (the library's own words; the page says Reading for watching). */
export const MANGA_ADD_STATUSES = ['watching', 'caught_up', 'completed', 'planned', 'paused', 'dropped'] as const;
export type MangaAddStatus = (typeof MANGA_ADD_STATUSES)[number];
export const isMangaAddStatus = (value: unknown): value is MangaAddStatus => (MANGA_ADD_STATUSES as readonly unknown[]).includes(value);

/** The status picked for a manga (Add page or its series page), by title; null when none was picked. */
export function mangaLibraryStatus(title: string): MangaAddStatus | null {
	return mangaStatusByKey().get(mangaTitleKey(title)) ?? null;
}

function mangaStatusByKey(): Map<string, MangaAddStatus> {
	const rows = db.prepare('SELECT series, status FROM manga_added WHERE profile=?').all(currentProfile()) as { series: string; status: string }[];
	const found = new Map<string, MangaAddStatus>();
	for (const row of rows) {
		try {
			if (isMangaAddStatus(row.status)) found.set((JSON.parse(row.series) as [string])[0], row.status);
		} catch {}
	}
	return found;
}

/**
 * "Read up to chapter 40" (owner, 2026-12-10): every chapter in `read` is marked read, in order, so
 * the last one is the newest (Continue reading picks up after it); `unread` loses its marks, for
 * when the number goes down. A chapter's page already reached is kept.
 */
export function markMangaReadUpTo(
	title: string, year: number | undefined, edition: string | undefined,
	where: { source: MangaSource; edition: string },
	read: { chapter: string; label?: string }[], unread: string[],
	art?: { cover?: string; metadata?: number }
) {
	const profile = currentProfile();
	const series = seriesToSave(title, year, edition);
	const everywhere = new Set([series, ...storedSeries(title, year, edition)]);
	const mark = db.prepare(`
		INSERT INTO manga_progress (profile, series, chapter, source, edition, page, finished, updated_at)
		VALUES (?, ?, ?, ?, ?, 0, 1, ?)
		ON CONFLICT(profile, series, chapter) DO UPDATE SET finished=1, updated_at=excluded.updated_at
	`);
	const label = db.prepare(`
		INSERT INTO manga_progress_art (profile, series, chapter, title, cover, label, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(profile, series, chapter) DO UPDATE SET title=excluded.title, cover=COALESCE(excluded.cover, cover),
			label=COALESCE(excluded.label, label), metadata=COALESCE(excluded.metadata, metadata)
	`);
	const unmark = db.prepare('DELETE FROM manga_progress WHERE profile=? AND series=? AND chapter=?');
	const now = Date.now();
	db.exec('BEGIN');
	try {
		for (const chapter of unread) for (const key of everywhere) unmark.run(profile, key, chapter);
		read.forEach((one, i) => {
			mark.run(profile, series, one.chapter, where.source, where.edition, now - (read.length - i));
			label.run(profile, series, one.chapter, title, art?.cover ?? null, one.label ?? null, art?.metadata ?? null);
		});
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
	// Marking chapters isn't reading: one that's on hold stays off Continue reading.
	if (NOT_READING.includes(mangaLibraryStatus(title) ?? '')) keepOffContinueReading(mangaTitleKey(title));
}

/** Adds a manga to the library without reading it here (Add page). */
export function addManga(title: string, year: number | undefined, cover: string | undefined, metadata: number | undefined, status: MangaAddStatus) {
	db.prepare(`
		INSERT INTO manga_added (profile, series, title, cover, metadata, status, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(profile, series) DO UPDATE SET title=excluded.title, cover=COALESCE(excluded.cover, cover),
			metadata=COALESCE(excluded.metadata, metadata), status=excluded.status
	`).run(currentProfile(), seriesKey(title, year, undefined), title, cover ?? null, metadata ?? null, status, Date.now());
	if (NOT_READING.includes(status)) keepOffContinueReading(mangaTitleKey(title));
	else allowInContinueReading(mangaTitleKey(title));
}

/** Title keys (mangaTitleKey) of every manga in the library, read or only added: for "In your library". */
export function mangaInLibraryKeys(): Set<string> {
	const rows = db
		.prepare('SELECT series FROM manga_progress WHERE profile=? UNION SELECT series FROM manga_added WHERE profile=?')
		.all(currentProfile(), currentProfile()) as { series: string }[];
	const keys = new Set<string>();
	for (const row of rows) {
		try {
			keys.add((JSON.parse(row.series) as [string])[0]);
		} catch {}
	}
	return keys;
}

/** List of the current profile's manga/webtoons for the Library grid (All + Manga & Webtoons tab). */
export async function mangaLibraryEntries() {
	const rows = db.prepare(`
		WITH ranked AS (
			SELECT profile, series, chapter, page, finished, source, edition, updated_at,
				ROW_NUMBER() OVER (PARTITION BY series ORDER BY updated_at DESC, rowid DESC) AS rank
			FROM manga_progress WHERE profile=?
		)
		SELECT r.series, r.chapter, r.page, r.finished, r.source, r.edition, r.updated_at, a.title, a.cover, a.label, a.metadata
		FROM ranked r LEFT JOIN manga_progress_art a USING (profile, series, chapter)
		WHERE r.rank=1 ORDER BY r.updated_at DESC
	`).all(currentProfile()) as (ContinueRow & { updated_at?: number | string })[];
	const picked = mangaStatusByKey();
	const read = await Promise.all(rows.map(async (row, idx) => {
		const [name, year, edition] = JSON.parse(row.series) as [string, number | null, string];
		const baseTitle = row.title || name.replace(/(^| )\p{L}/gu, char => char.toUpperCase());
		const cached = cachedMangaMetadata(baseTitle, year ?? undefined, row.metadata);
		const item = cached ?? await Promise.race([
			mangaMetadata(baseTitle, year ?? undefined, row.metadata).catch(() => null),
			new Promise<null>((r) => setTimeout(() => r(null), 450))
		]);
		const title = item?.title ?? baseTitle;
		const resolvedYear = year ?? item?.year ?? null;
		const cover = item?.cover || item?.fallbackCover || row.cover || null;
		const kind = item?.kind || 'Manga';
		const num = row.chapter.startsWith('number:') ? Number(row.chapter.slice(7)) : NaN;
		const chapterLabel = Number.isFinite(num)
			? `Ch. ${num}`
			: row.label
				? row.label
				: row.chapter.replace(/^label:/, '');
		const iso = row.updated_at ? new Date(Number(row.updated_at)).toISOString() : '';
		// By the name and year it was read under, so its page finds the chapters already read.
		const href = mangaHref(baseTitle, year ?? undefined, row.source, undefined, edition || undefined, row.metadata ?? item?.id);
		return {
			id: -(idx + 1),
			title,
			year: resolvedYear,
			posterUrl: cover,
			categoryId: -1,
			categoryName: kind,
			categorySlug: 'manga',
			categoryEmoji: '',
			status: picked.get(JSON.parse(row.series)[0]) ?? (row.finished ? 'completed' : 'watching'),
			rating: null,
			favorite: false,
			lastSeason: null,
			lastEpisode: null,
			chapterLabel,
			updatedAt: iso,
			createdAt: iso,
			link: href
		};
	}));
	return [...read, ...addedMangaEntries(read.length, new Set(read.map((m) => mangaTitleKey(m.title))))];
}

/** Manga added but not read here yet, as library cards (after the ones being read). */
function addedMangaEntries(after: number, readKeys: Set<string>) {
	const rows = db
		.prepare('SELECT series, title, cover, metadata, status, added_at FROM manga_added WHERE profile=? ORDER BY added_at DESC')
		.all(currentProfile()) as { series: string; title: string; cover: string | null; metadata: number | null; status: string; added_at: number }[];
	const read = new Set(
		(db.prepare('SELECT DISTINCT series FROM manga_progress WHERE profile=?').all(currentProfile()) as { series: string }[]).map((r) => r.series)
	);
	return rows
		.filter((row) => !read.has(row.series) && !readKeys.has(mangaTitleKey(row.title)))
		.map((row, idx) => {
			const [, year] = JSON.parse(row.series) as [string, number | null, string];
			const cached = cachedMangaMetadata(row.title, year ?? undefined, row.metadata ?? undefined);
			const iso = new Date(Number(row.added_at)).toISOString();
			return {
				id: -(after + idx + 1),
				title: row.title,
				year: year ?? cached?.year ?? null,
				posterUrl: row.cover || cached?.cover || cached?.fallbackCover || null,
				categoryId: -1,
				categoryName: cached?.kind || 'Manga',
				categorySlug: 'manga',
				categoryEmoji: '',
				status: row.status,
				rating: null,
				favorite: false,
				lastSeason: null,
				lastEpisode: null,
				chapterLabel: '',
				updatedAt: iso,
				createdAt: iso,
				link: mangaHref(row.title, year ?? undefined, undefined, undefined, undefined, row.metadata ?? cached?.id)
			};
		});
}

export function mangaProgress(title: string, year?: number, edition?: string) {
	const keys = storedSeries(title, year, edition);
	if (!keys.length) return [];
	const rows = db.prepare(`
		SELECT chapter, source, edition, page, finished FROM manga_progress
		WHERE profile=? AND series IN (${keys.map(() => '?').join(', ')}) ORDER BY updated_at DESC, rowid DESC
	`).all(currentProfile(), ...keys) as Progress[];
	if (keys.length === 1) return rows;
	// Kept under two keys: each chapter once, its newest place, finished if it ever was.
	const byChapter = new Map<string, Progress>();
	for (const row of rows) {
		const newer = byChapter.get(row.chapter);
		if (newer) newer.finished = Math.max(newer.finished, row.finished);
		else byChapter.set(row.chapter, { ...row });
	}
	return [...byChapter.values()];
}

/** Chapters read in one sitting (or marked together): this long between two at most, as shows' episodes. */
const SAME_SITTING = 4 * 3_600_000;

/**
 * Manga a profile read lately, newest first, for friends' Watched lately (online.ts): the last chapter
 * finished, and the first one of that sitting. One marked Completed or Caught up with no chapter
 * marked (no site has it) goes in by the day it was added.
 */
export type MangaRead = { title: string; year: number | null; metadata: number | null; cover: string | null; at: number; chapter: number; fromChapter: number };
export function mangaReadLately(profile: number, most: number): MangaRead[] {
	const rows = db.prepare(`
		SELECT p.series, p.chapter, p.updated_at AS at, a.title, a.cover, a.metadata
		FROM manga_progress p LEFT JOIN manga_progress_art a USING (profile, series, chapter)
		WHERE p.profile=? AND p.finished=1 ORDER BY p.updated_at DESC, p.rowid DESC
	`).all(profile) as { series: string; chapter: string; at: number; title: string | null; cover: string | null; metadata: number | null }[];
	const found = new Map<string, MangaRead & { last: number; done: boolean }>();
	for (const row of rows) {
		const [name, year] = JSON.parse(row.series) as [string, number | null, string];
		const number = row.chapter.startsWith('number:') ? Math.floor(Number(row.chapter.slice(7))) || 0 : 0;
		const one = found.get(name);
		if (!one) {
			found.set(name, {
				title: row.title || name.replace(/(^| )\p{L}/gu, (char) => char.toUpperCase()), year,
				metadata: row.metadata, cover: row.cover, at: row.at, chapter: number, fromChapter: number, last: row.at, done: false
			});
			continue;
		}
		one.year ??= year;
		one.metadata ??= row.metadata;
		one.cover ??= row.cover;
		if (one.done) continue;
		if (one.last - row.at > SAME_SITTING) {
			one.done = true;
			continue;
		}
		one.last = row.at;
		if (number && number > one.chapter) one.chapter = number;
		if (number && (!one.fromChapter || number < one.fromChapter)) one.fromChapter = number;
	}
	const added = db.prepare("SELECT series, title, cover, metadata, added_at AS at FROM manga_added WHERE profile=? AND status IN ('completed', 'caught_up')")
		.all(profile) as { series: string; title: string; cover: string | null; metadata: number | null; at: number }[];
	for (const row of added) {
		const [name, year] = JSON.parse(row.series) as [string, number | null, string];
		const one = found.get(name);
		if (one) {
			one.year ??= year;
			one.metadata ??= row.metadata;
			one.cover ??= row.cover;
		} else found.set(name, { title: row.title, year, metadata: row.metadata, cover: row.cover, at: row.at, chapter: 0, fromChapter: 0, last: row.at, done: true });
	}
	return [...found.values()]
		.sort((a, b) => b.at - a.at)
		.slice(0, most)
		.map(({ last: _last, done: _done, ...one }) => one);
}

/** Out of the library: its status and every read chapter. (Off Home's row only: hideFromContinueReading.) */
export function removeMangaProgress(title: string) {
	const profile = currentProfile();
	const key = mangaTitleKey(title);
	if (!key) return;
	allowInContinueReading(key);
	const rows = db.prepare('SELECT DISTINCT series FROM manga_progress WHERE profile=?').all(profile) as { series: string }[];
	const del = db.prepare('DELETE FROM manga_progress WHERE profile=? AND series=?');
	for (const row of rows) {
		try {
			const [storedKey] = JSON.parse(row.series) as [string];
			if (storedKey === key) del.run(profile, row.series);
		} catch {}
	}
	const added = db.prepare('SELECT series FROM manga_added WHERE profile=?').all(profile) as { series: string }[];
	const delAdded = db.prepare('DELETE FROM manga_added WHERE profile=? AND series=?');
	for (const row of added) {
		try {
			const [storedKey] = JSON.parse(row.series) as [string];
			if (storedKey === key) delAdded.run(profile, row.series);
		} catch {}
	}
}

export function saveMangaProgress(title: string, year: number | undefined, edition: string | undefined, progress: Progress, art?: MangaProgressArt) {
	const profile = currentProfile();
	const series = seriesToSave(title, year, edition);
	db.prepare(`
		INSERT INTO manga_progress (profile, series, chapter, source, edition, page, finished, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(profile, series, chapter) DO UPDATE SET source=excluded.source, edition=excluded.edition, page=excluded.page,
			finished=MAX(manga_progress.finished, excluded.finished), updated_at=excluded.updated_at
	`).run(profile, series, progress.chapter, progress.source, progress.edition, progress.page, progress.finished, Date.now());
	if (art) db.prepare(`
		INSERT INTO manga_progress_art (profile, series, chapter, title, cover, label, page_count, metadata)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(profile, series, chapter) DO UPDATE SET title=excluded.title,
			cover=COALESCE(excluded.cover, cover), label=COALESCE(excluded.label, label),
			page_count=COALESCE(excluded.page_count, page_count), metadata=COALESCE(excluded.metadata, metadata)
	`).run(profile, series, progress.chapter, title, art.cover ?? null, art.label ?? null, art.pageCount ?? null, art.metadata ?? null);
}

type ContinueRow = Progress & { series: string; title?: string; cover?: string; label?: string; page_count?: number; metadata?: number };
export function continueReading() {
	const latest = db.prepare(`
		WITH ranked AS (
			SELECT p.*, ROW_NUMBER() OVER (PARTITION BY p.series ORDER BY p.updated_at DESC, p.rowid DESC) AS rank
			FROM manga_progress p WHERE p.profile=?
		)
		SELECT r.series, r.chapter, r.page, r.finished, r.source, r.edition, a.title, a.cover, a.label, a.page_count, a.metadata
		FROM ranked r LEFT JOIN manga_progress_art a USING (profile, series, chapter)
		LEFT JOIN manga_reading_off o ON o.profile=r.profile AND o.name=json_extract(r.series, '$[0]')
		WHERE r.rank=1 AND (o.off_at IS NULL OR r.updated_at > o.off_at) ORDER BY r.updated_at DESC LIMIT 16
	`).all(currentProfile()) as ContinueRow[];
	return Promise.all(latest.map(async row => {
		const [name, year, edition] = JSON.parse(row.series) as [string, number | null, string];
		const title = row.title || name.replace(/(^| )\p{L}/gu, char => char.toUpperCase());
		const link = mangaHref(title, year ?? undefined, row.source, undefined, edition || undefined, row.metadata);
		const number = row.chapter.startsWith('number:') ? Number(row.chapter.slice(7)) : NaN;
		const chapter = Number.isFinite(number) ? mangaChapterLabel(number, row.label || undefined) : row.label || row.chapter.replace(/^label:/, '');
		const metadata = mangaMetadata(title, year ?? undefined, row.metadata);
		const item = await metadata;
		const cover = item?.cover ?? await mangaCover(metadata, mangaCopyLookups(title, year ?? undefined, edition || undefined, metadata)) ?? row.cover ?? undefined;
		return { key: row.series, title: item?.title ?? title, cover, fallbackCover: item?.fallbackCover, href: link + '&resume=1',
			subtitle: row.finished ? 'Up next' : `${chapter} · Page ${row.page + 1}`,
			progress: row.finished ? 100 : 100 * (row.page + 1) / (row.page_count || 100) };
	}));
}

/** A cover address from the page, kept only when it's one of the manga sites' own (as /api/manga POST checks). */
export function safeMangaCover(cover: unknown): string | undefined {
	return typeof cover === 'string' && cover.length <= 500 &&
		/^(?:\/api\/manga\/toonkotsu\/cover\/|https:\/\/(?:s4\.anilist\.co\/file\/|temp\.compsci88\.com\/cover\/|mangadot\.net\/uploads\/|uploads\.mangadex\.org\/covers\/|cdn\.atsu\.moe\/static\/posters\/))/.test(cover)
		? cover
		: undefined;
}
