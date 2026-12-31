import { chapterNumber, mangaChapterLabel, type MangaChapter, type MangaTitle, type MangaPage } from '../manga';

const origin = 'https://atsu.moe';
const cdn = 'https://cdn.atsu.moe';
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{1,32}$/i.test(value);
const positive = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

function asset(value: unknown, path: RegExp, output = origin) {
	if (typeof value !== 'string') return '';
	try {
		const url = new URL(value, origin);
		return (url.origin === origin || url.origin === cdn) && !url.username && !url.password &&
			!url.search && !url.hash && path.test(url.pathname) ? output + url.pathname : '';
	} catch { return ''; }
}

type SearchRow = { id?: string; title?: string; isAdult?: boolean; poster?: string; year?: number; type?: string };
export function atsuTitles(data: { hits?: { document?: SearchRow }[] } | null): MangaTitle[] {
	if (!Array.isArray(data?.hits)) return [];
	return data.hits.flatMap(({ document: row }) =>
		row && id(row.id) && typeof row.title === 'string' && row.title.trim() && row.isAdult === false ? [{
			source: 'atsumaru', id: row.id, title: row.title.trim(), year: positive(row.year),
			cover: asset(row.poster, /^\/static\/posters\/[\w-]+\.(?:jpe?g|png|webp|avif)$/i, cdn),
			longStrip: /manhwa|manhua/i.test(row.type ?? '')
		}] : []);
}

type ChapterRow = { id?: string; title?: string; number?: number; pageCount?: number };
export function atsuChapters(data: { chapters?: ChapterRow[] } | null): MangaChapter[] {
	const groups = new Map<number, { chapter: MangaChapter; pages: number }>();
	for (const row of Array.isArray(data?.chapters) ? data.chapters : []) {
		if (!row || !id(row.id) || typeof row.number !== 'number' || !Number.isFinite(row.number) || !positive(row.pageCount)) continue;
		const number = chapterNumber(row.number);
		if ((groups.get(number)?.pages ?? 0) >= row.pageCount!) continue;
		groups.set(number, { chapter: { id: row.id, number, pages: row.pageCount,
			label: mangaChapterLabel(number, typeof row.title === 'string' ? row.title : undefined) }, pages: row.pageCount! });
	}
	return [...groups.values()].map(row => row.chapter).sort((a, b) => a.number! - b.number!);
}

type PageRow = { image?: string; number?: number; width?: number; height?: number };
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const pageAsset = new RegExp('^(?:[a-z0-9]{1,32}/[a-z0-9]{1,32}/[0-9]+\\.(?:jpe?g|png|webp|avif)|' +
	'[a-z0-9]{1,32}/[0-9a-f]{8,64}\\.(?:jpe?g|png|webp|avif)|' +
	uuid + '/' + uuid + '/[0-9a-f]{16}\\.(?:jpe?g|png|webp|avif))$', 'i');

export function atsuPageAsset(path: string) {
	return pageAsset.test(path) ? cdn + '/static/pages/' + path : null;
}

export function atsuPages(data: { readChapter?: { id?: string; scanlationMangaId?: string; pages?: PageRow[] } } | null, series: string, chapter: string): MangaPage[] {
	const result = data?.readChapter;
	if (!id(series) || !id(chapter) || result?.id !== chapter || !Array.isArray(result.pages)) return [];
	const path = new RegExp('^/static/pages/' + series + '/' + chapter + '/(\\d+)\\.(?:jpe?g|png|webp|avif)$', 'i');
	const chapterHashPath = new RegExp('^/static/pages/' + chapter + '/[0-9a-f]{8,64}\\.(?:jpe?g|png|webp|avif)$', 'i');
	const scan = result.scanlationMangaId;
	const scanPath = typeof scan === 'string' && new RegExp('^' + uuid + '$', 'i').test(scan)
		? new RegExp('^/static/pages/' + scan + '/' + uuid + '/[0-9a-f]{16}\\.(?:jpe?g|png|webp|avif)$', 'i') : null;
	const pages = new Map<number, MangaPage>();
	let repeated = 0;
	for (const row of result.pages) {
		const number = row?.number;
		if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) continue;
		// Numbered files ("…/9.webp") are in order by their number. Since 2026-12 Atsumaru sends the
		// rows shuffled (row 0 is 9.webp, which is printed page 10), so the row's number isn't the
		// page's; requiring them to match dropped every page and Start reading failed.
		const numbered = asset(row.image, path, cdn);
		const order = numbered ? Number(path.exec(new URL(numbered).pathname)?.[1]) : number;
		const url = numbered || asset(row.image, chapterHashPath, cdn) || (scanPath ? asset(row.image, scanPath, cdn) : '');
		if (!url) continue;
		const seen = pages.get(order);
		// The same page listed twice (a duplicate row) is not a missing or broken page.
		if (seen) {
			if (seen.url === url) repeated++;
			continue;
		}
		pages.set(order, { url, width: positive(row.width), height: positive(row.height) });
	}
	const sorted = [...pages].sort(([a], [b]) => a - b);
	return sorted.length + repeated === result.pages.length ? sorted.map(([, page]) => page) : [];
}
