import { error, json } from '@sveltejs/kit';
import { isMangaSource, mangaCopyLookups, mangaPages } from '$lib/server/mangaCatalog';
import { mangaMetadata } from '$lib/server/mangaMetadata';
import { saveMangaProgress, removeMangaProgress } from '$lib/server/mangaProgress';
import { noteWatching } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title');
	const source = url.searchParams.get('source');
	const chapter = url.searchParams.get('chapter');
	const year = Number(url.searchParams.get('year')) || undefined;
	const edition = url.searchParams.get('edition') || undefined;
	if (!title?.trim() || title.length > 180 || !isMangaSource(source) || !chapter || chapter.length > 80) error(400, 'Invalid chapter');
	const metadata = Number(url.searchParams.get('meta')) || undefined;
	const copy = await mangaCopyLookups(title, year, edition, mangaMetadata(title, year, metadata)).find(item => item.source === source)?.copy;
	if (!copy) error(404, 'Manga source not found');
	const pages = await mangaPages(copy, chapter).catch(() => null);
	if (!pages?.length) error(502, 'Chapter pages unavailable');
	return json({ firstPage: pages[0].url, pages: pages.map(p => p.url) });
};

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (!body || typeof body !== 'object') error(400, 'Invalid progress');
	const { title, year, scope, chapter, source, edition, page, finished, cover, label, pageCount, metaId } = body;
	if (typeof title !== 'string' || !title.trim() || title.length > 180 ||
		(year !== undefined && (!Number.isInteger(year) || year < 1 || year > 3000)) ||
		(scope !== undefined && (typeof scope !== 'string' || scope.length > 160)) ||
		typeof chapter !== 'string' || !/^(number|label):.{1,130}$/u.test(chapter) ||
		!isMangaSource(source) || typeof edition !== 'string' || !edition || edition.length > 150 ||
		!Number.isInteger(page) || page < 0 || page >= 2000 || typeof finished !== 'boolean')
		error(400, 'Invalid progress');
	const art = typeof cover === 'string' && cover.length <= 500 && /^(?:\/api\/manga\/toonkotsu\/cover\/|https:\/\/(?:s4\.anilist\.co\/file\/|temp\.compsci88\.com\/cover\/|mangadot\.net\/uploads\/|uploads\.mangadex\.org\/covers\/|cdn\.atsu\.moe\/static\/posters\/))/.test(cover) ? cover : undefined;
	saveMangaProgress(title, year, scope, { chapter, source, edition, page, finished: Number(finished) }, {
		cover: art, label: typeof label === 'string' ? label.slice(0, 180) : undefined,
		pageCount: Number.isInteger(pageCount) && pageCount > page && pageCount <= 2000 ? pageCount : undefined,
		metadata: Number.isSafeInteger(metaId) && metaId > 0 ? metaId : undefined
	});
	const chNum = chapter.startsWith('number:') ? Math.max(0, Math.floor(Number(chapter.slice(7)) || 0)) : 0;
	noteWatching(currentProfile(), { title, type: 'manga', season: 0, episode: chNum, poster: art });
	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 180) : '';
	const series = typeof body?.series === 'string' && body.series.length <= 600 ? body.series : undefined;
	if (!title && !series) error(400, 'Missing title');
	removeMangaProgress(title, series);
	return json({ ok: true });
};
