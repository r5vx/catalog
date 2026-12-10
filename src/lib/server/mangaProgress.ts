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
`);

type Progress = { chapter: string; source: MangaSource; edition: string; page: number; finished: number };
type MangaProgressArt = { cover?: string; label?: string; pageCount?: number; metadata?: number };
const seriesKey = (title: string, year: number | undefined, edition: string | undefined) =>
	JSON.stringify([mangaTitleKey(title), year ?? null, edition ?? '']);

export function mangaReadingCount(): number {
	const row = db.prepare('SELECT COUNT(DISTINCT series) AS n FROM manga_progress WHERE profile=?').get(currentProfile()) as { n?: number } | undefined;
	return Number(row?.n ?? 0);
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
	return Promise.all(rows.map(async (row, idx) => {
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
		const href = mangaHref(title, resolvedYear ?? undefined, row.source, undefined, edition || undefined, row.metadata ?? item?.id);
		return {
			id: -(idx + 1),
			title,
			year: resolvedYear,
			posterUrl: cover,
			categoryId: -1,
			categoryName: kind,
			categorySlug: 'manga',
			categoryEmoji: '',
			status: row.finished ? 'completed' : 'watching',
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
}

export function mangaProgress(title: string, year?: number, edition?: string) {
	return db.prepare('SELECT chapter, source, edition, page, finished FROM manga_progress WHERE profile=? AND series=? ORDER BY updated_at DESC, rowid DESC')
		.all(currentProfile(), seriesKey(title, year, edition)) as Progress[];
}

export function removeMangaProgress(title: string) {
	const profile = currentProfile();
	const key = mangaTitleKey(title);
	if (!key) return;
	const rows = db.prepare('SELECT DISTINCT series FROM manga_progress WHERE profile=?').all(profile) as { series: string }[];
	const del = db.prepare('DELETE FROM manga_progress WHERE profile=? AND series=?');
	for (const row of rows) {
		try {
			const [storedKey] = JSON.parse(row.series) as [string];
			if (storedKey === key) del.run(profile, row.series);
		} catch {}
	}
}

export function saveMangaProgress(title: string, year: number | undefined, edition: string | undefined, progress: Progress, art?: MangaProgressArt) {
	const profile = currentProfile();
	const series = seriesKey(title, year, edition);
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
		WHERE r.rank=1 ORDER BY r.updated_at DESC LIMIT 16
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
