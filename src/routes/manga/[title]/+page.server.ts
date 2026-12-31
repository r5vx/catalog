import { error, redirect } from '@sveltejs/kit';
import { safeBack, withBack } from '$lib/back';
import { chapterToResume, mangaChapterKey, mangaHref, mangaSources, matchingChapter, type MangaSource } from '$lib/manga';
import { isMangaSource, mangaCopyLookups, mangaCover, mangaPages, mangaSeries, pickBestSeries, type SeriesDetail } from '$lib/server/mangaCatalog';
import { mangaChapterTitles, mangaFranchise, mangaHeroArt, mangaMetadata } from '$lib/server/mangaMetadata';
import { mangaLibraryStatus, mangaProgress } from '$lib/server/mangaProgress';
import { isHiddenFromFriends, onlineSwitches } from '$lib/server/online';
import { currentProfile } from '$lib/server/profile';
import { readSettings } from '$lib/server/settings';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, setHeaders }) => {
	if (readSettings().hideManga === '1') redirect(307, '/browse');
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
	const back = safeBack(url.searchParams.get('back')) ?? '/browse?cat=comics';
	const directReturn = url.searchParams.get('direct') === '1';
	// MangaDex chapters in the chosen language (a locale like "es-la" or "pt-br"); '' follows the profile's subtitle language.
	const rawLang = (url.searchParams.get('lang') ?? '').trim().toLowerCase();
	const urlLang = /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/.test(rawLang) ? rawLang : undefined;
	// A saved MangaDex progress row remembers the language it was read in; an address without
	// `lang` goes on in that language rather than the profile's default.
	const history = mangaProgress(title, year, edition);
	const lang = urlLang || history.find((row) => row.lang)?.lang?.trim().toLowerCase() || undefined;
	const href = (source?: MangaSource, chapter?: string) => {
		const baseUrl = withBack(mangaHref(title, year, source, chapter, edition, metaId, lang), back);
		return directReturn && chapter ? baseUrl + (baseUrl.includes('?') ? '&' : '?') + 'direct=1' : baseUrl;
	};
	const metadata = mangaMetadata(title, year, metaId);
	const heroArt = chapterId || resuming ? Promise.resolve(null) : metadata.then(mangaHeroArt).catch(() => null);
	const franchise = chapterId || resuming ? Promise.resolve([]) : metadata.then((item) => (item ? mangaFranchise(item) : [])).catch(() => []);
	const lookups = mangaCopyLookups(title, year, edition, metadata, lang);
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
	// The status picked in Add to library (null: none picked; reading it is enough to be in the library).
	const libraryStatus = mangaLibraryStatus(title, year);
	const base = { title, year, edition, metaId, lang: lang ?? '', back, directReturn, metadata, franchise, heroArt, cover, sourceChecks, history, chapterTitles, hiddenFromFriends, showHideButton, libraryStatus };
	if (reading) {
		if (latest) redirect(303, href(latest.source) + '&resume=1&direct=1');
		const first = await available();
		redirect(303, first ? href(first.title.source, first.chapters[0].id) + '&direct=1' : href());
	}
	if (!chapterId && !resuming) {
		const chapters = isMangaSource(selectedSource) ? detail(selectedSource) : available();
		return { ...base, chapters, source: isMangaSource(selectedSource) ? selectedSource : null, reader: null };
	}
	const picked = isMangaSource(selectedSource) ? selectedSource : latest?.source;
	// Continue reading goes on at another site when the one it was read on doesn't answer (soon), or lists nothing.
	const there = picked ? await (resuming
		? Promise.race([detail(picked), new Promise<null>(resolve => setTimeout(() => resolve(null), 6000).unref?.())])
		: detail(picked)) : null;
	const selected = resuming && !there?.chapters.length ? await available() : there;
	if (!selected) error(502, "This manga source can't be reached right now.");
	const source = selected.title.source;
	// A piece of a chapter that's listed whole now (a link, or a place kept, from before): read on
	// through that chapter's pieces, then what's listed after it.
	const piece = selected.pieces.find(chapter => resuming ? mangaChapterKey(chapter) === latest?.chapter : chapter.id === chapterId);
	const whole = piece && Math.floor(piece.number!);
	const list = piece
		? selected.chapters.flatMap(chapter => chapter.number === whole ? selected.pieces.filter(part => Math.floor(part.number!) === whole) : [chapter])
		: selected.chapters;
	if (resuming) redirect(303, href(source, chapterToResume(list, history, { source, edition: selected.title.id })?.id));
	const index = list.findIndex(chapter => chapter.id === chapterId);
	if (index < 0) error(404, 'Chapter not found');
	const chapter = list[index];
	const pages = await mangaPages((await copyFor(source))!, chapter.id).catch(() => null);
	if (!pages?.length) {
		for (const alt of lookups.filter(item => item.source !== source)) {
			const altCopy = await detail(alt.source);
			const match = altCopy && matchingChapter([...altCopy.chapters, ...altCopy.pieces], chapter);
			if (!match) continue;
			const altPages = await mangaPages((await copyFor(alt.source))!, match.id).catch(() => null);
			if (altPages?.length) redirect(303, href(alt.source, match.id));
		}
		error(502, "This chapter's pages can't be reached right now.");
	}
	// (Not waited for forever: AniList has usually answered by now, or the site's own word has to do.)
	const about = await Promise.race([
		metadata.catch(() => null),
		new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500).unref?.())
	]);
	const longStrip = Boolean(selected.title.longStrip || about?.tags?.includes('Long Strip'));
	const key = mangaChapterKey(chapter);
	const saved = history.find(row => row.chapter === key && row.source === source && row.edition === selected.title.id);
	const alternatives = Promise.all(lookups.filter(item => item.source !== source).map(async item => {
		const copy = await detail(item.source);
		const match = copy && matchingChapter([...copy.chapters, ...copy.pieces], chapter);
		return match ? [{ source: item.source, chapter: match.id }] : [];
	})).then(items => items.flat());
	return {
		...base, chapters: Promise.resolve(selected), source, copyId: selected.title.id, longStrip,
		reader: {
			chapter, key, pages, start: saved && !saved.finished ? Math.min(pages.length - 1, saved.page) : 0,
			previous: list[index - 1]?.id, next: list[index + 1]?.id,
			chapters: list.map(({ id, label }) => ({ id, label })), alternatives
		}
	};
};
