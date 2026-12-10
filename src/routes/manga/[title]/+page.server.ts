import { error, redirect } from '@sveltejs/kit';
import { withBack } from '$lib/back';
import { mangaChapterKey, mangaHref, mangaSources, matchingChapter, type MangaChapter, type MangaSource, type MangaTitle } from '$lib/manga';
import { isMangaSource, mangaCopyLookups, mangaCover, mangaPages, mangaSeries } from '$lib/server/mangaCatalog';
import { mangaChapterTitles, mangaHeroArt, mangaMetadata } from '$lib/server/mangaMetadata';
import { mangaProgress } from '$lib/server/mangaProgress';
import { isHiddenFromFriends, onlineSwitches } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import type { PageServerLoad } from './$types';

const sourcePriority: Record<MangaSource, number> = { weebcentral: 4, atsumaru: 3, mangadot: 2, toonkotsu: 1 };
type SeriesDetail = { title: MangaTitle; chapters: MangaChapter[] };

function pickBestSeries(results: SeriesDetail[]): SeriesDetail | null {
	if (!results.length) return null;
	return [...results].sort((a, b) => {
		const diff = b.chapters.length - a.chapters.length;
		const max = Math.max(a.chapters.length, b.chapters.length, 1);
		if (Math.abs(diff) / max > 0.05) return diff;
		return sourcePriority[b.title.source] - sourcePriority[a.title.source] || diff;
	})[0];
}

export const load: PageServerLoad = async ({ params, url, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	const title = params.title;
	if (!title.trim() || title.length > 180) error(400, 'Invalid manga title');
	const year = Number(url.searchParams.get('year')) || undefined;
	const edition = url.searchParams.get('edition') || undefined;
	const metaId = Number(url.searchParams.get('meta')) || undefined;
	const selectedSource = url.searchParams.get('source');
	const chapterId = url.searchParams.get('chapter');
	const resuming = url.searchParams.get('resume') === '1';
	const reading = !chapterId && url.searchParams.get('read') === '1';
	const returnTo = url.searchParams.get('back') ?? '';
	const safeBack = returnTo.startsWith('/') && !returnTo.startsWith('//') && !returnTo.includes('\n') && !returnTo.includes('\r')
		&& (returnTo === '/' || returnTo.startsWith('/?') || returnTo === '/new' || returnTo.startsWith('/new?')
			|| returnTo === '/browse' || returnTo.startsWith('/browse?')
			|| returnTo.startsWith('/manga/') || returnTo.startsWith('/manga?')
			|| returnTo.startsWith('/title/') || returnTo.startsWith('/entry/')
			|| returnTo.startsWith('/person/') || returnTo.startsWith('/tv/'));
	const back = safeBack ? returnTo : '/browse?cat=comics';
	const directReturn = url.searchParams.get('direct') === '1';
	const href = (source?: MangaSource, chapter?: string) => {
		const baseUrl = withBack(mangaHref(title, year, source, chapter, edition, metaId), back);
		return directReturn && chapter ? baseUrl + (baseUrl.includes('?') ? '&' : '?') + 'direct=1' : baseUrl;
	};
	const metadata = mangaMetadata(title, year, metaId);
	const heroArt = chapterId || resuming ? Promise.resolve(null) : metadata.then(mangaHeroArt).catch(() => null);
	const logo = heroArt.then(art => art?.logo ?? null);
	const lookups = mangaCopyLookups(title, year, edition, metadata);
	const history = mangaProgress(title, year, edition);
	const latest = history[0];
	const copyFor = (source: string | null | undefined) => lookups.find(item => item.source === source)?.copy;
	const detailCache = new Map<MangaSource, Promise<SeriesDetail | null>>();
	const detail = (source: MangaSource) => {
		let job = detailCache.get(source);
		if (!job) {
			job = (async () => {
				const copy = await copyFor(source);
				if (!copy) return null;
				return mangaSeries(copy).catch(() => null);
			})();
			detailCache.set(source, job);
		}
		return job;
	};
	const allDetails = lookups.map(({ source }) => detail(source).then(result => ({ source, result })));
	const sourceChecks = Promise.all(allDetails).then(entries => entries.map(({ source, result }) => ({
		source,
		name: mangaSources[source],
		state: (result?.chapters.length ? 'yes' : 'no') as 'yes' | 'no',
		chapters: result?.chapters.length ?? 0
	})));
	const sources = sourceChecks.then(items => items.filter(item => item.state === 'yes').map(item => item.source));

	// Wait for the first working source. If it's already our top-priority source (Weeb Central),
	// show chapters immediately; otherwise give fast peers up to 250ms to finish so we pick
	// the most complete chapter list without delaying the page.
	const available = async (): Promise<SeriesDetail | null> => {
		const settled: SeriesDetail[] = [];
		let firstHit: (() => void) | null = null;
		const gotFirst = new Promise<void>(resolve => { firstHit = resolve; });
		const tracked = allDetails.map(job => job.then(({ result }) => {
			if (result?.chapters.length) {
				settled.push(result);
				firstHit?.();
				firstHit = null;
			}
		}));
		const allDone = Promise.all(tracked).then(() => {});
		await Promise.race([gotFirst, allDone]);
		if (settled.length && !settled.some(s => s.title.source === 'weebcentral')) {
			await Promise.race([allDone, new Promise<void>(resolve => setTimeout(resolve, 250).unref?.())]);
		}
		return pickBestSeries(settled);
	};

	const cover = mangaCover(metadata, lookups);
	const chapterTitles = mangaChapterTitles(title, year);
	const hiddenFromFriends = isHiddenFromFriends(currentProfile(), { title, key: metaId ? `anilist:${metaId}` : undefined });
	const showHideButton = onlineSwitches().hideButton;
	const base = { title, year, edition, metaId, back, directReturn, metadata, heroArt, logo, cover, sources, sourceChecks, history, chapterTitles, hiddenFromFriends, showHideButton };
	if (reading) {
		if (latest) redirect(303, href(latest.source) + '&resume=1&direct=1');
		const first = await available();
		redirect(303, first ? href(first.title.source, first.chapters[0].id) + '&direct=1' : href());
	}
	if (!chapterId && !resuming) {
		const chapters = isMangaSource(selectedSource) ? detail(selectedSource) : available();
		return { ...base, chapters, source: isMangaSource(selectedSource) ? selectedSource : null, reader: null };
	}
	const source = isMangaSource(selectedSource) ? selectedSource : latest?.source;
	if (!source) redirect(303, href());
	const selected = await detail(source);
	if (!selected) error(502, 'This manga source is unavailable');
	const index = selected.chapters.findIndex(chapter => resuming
		? mangaChapterKey(chapter) === latest?.chapter && selected.title.id === latest.edition
		: chapter.id === chapterId);
	if (resuming) {
		const next = index < 0 ? undefined : selected.chapters[index + Number(!!latest?.finished)];
		redirect(303, href(source, next?.id));
	}
	if (index < 0) error(404, 'Chapter not found');
	const chapter = selected.chapters[index];
	const pages = await mangaPages((await copyFor(source))!, chapter.id).catch(() => null);
	if (!pages?.length) {
		for (const alt of lookups.filter(item => item.source !== source)) {
			const altCopy = await detail(alt.source);
			const match = altCopy && matchingChapter(altCopy.chapters, chapter);
			if (!match) continue;
			const altPages = await mangaPages((await copyFor(alt.source))!, match.id).catch(() => null);
			if (altPages?.length) redirect(303, href(alt.source, match.id));
		}
		error(502, 'Chapter pages are unavailable');
	}
	const key = mangaChapterKey(chapter);
	const saved = history.find(row => row.chapter === key && row.source === source && row.edition === selected.title.id);
	const alternatives = Promise.all(lookups.filter(item => item.source !== source).map(async item => {
		const copy = await detail(item.source);
		const match = copy && matchingChapter(copy.chapters, chapter);
		return match ? [{ source: item.source, chapter: match.id }] : [];
	})).then(items => items.flat());
	return {
		...base, chapters: Promise.resolve(selected), source, copyId: selected.title.id, longStrip: !!selected.title.longStrip,
		reader: {
			chapter, key, pages, start: saved && !saved.finished ? Math.min(pages.length - 1, saved.page) : 0,
			previous: selected.chapters[index - 1]?.id, next: selected.chapters[index + 1]?.id,
			chapters: selected.chapters.map(({ id, label }) => ({ id, label })), alternatives
		}
	};
};
