/**
 * Downloading a manga from its first chapter to its last: one at a time, a file each, in a folder of its own. There's
 * one for the whole app, so it goes on while you read or look at something else (src/lib/WholeMangaDownload.svelte shows
 * it). What's in the folder already is skipped, so one that was stopped goes on where it was.
 */
import type { MangaSource } from './manga';
import { saveFile } from './saveFile';

export type WholeManga = { title: string; year?: number; edition?: string; metaId?: number; lang?: string; source: MangaSource; chapters: { id: string; label: string }[] };
const ADDRESS = '/api/manga/download';
/** Chapters in one file, for a browser: it would ask about every one of them. */
const TOGETHER = 10;
/** One after the other that didn't work: the site is gone, or the folder. */
const GIVE_UP = 5;

export const wholeManga = $state({
	/** The one being downloaded, or last. */
	title: '',
	busy: false,
	done: 0,
	total: 0,
	/** Chapters that didn't come, and pages missing from those that did. */
	failed: 0,
	missing: 0,
	/** Where they are; '' in a browser. */
	folder: '',
	/** Why it ended early. */
	problem: '',
	stopped: false
});
let stopping: AbortController | null = null;
/** What the last download was for: a browser download stopped partway goes on with the next batch. */
let lastRun: { title: string; source: MangaSource; year?: number; edition?: string; metaId?: number; lang?: string; format: 'cbz' | 'zip'; folder: string } | null = null;

export function stopWholeManga() {
	wholeManga.stopped = true;
	stopping?.abort();
}

export async function downloadWholeManga(manga: WholeManga, format: 'cbz' | 'zip', to: 'folder' | 'browser', folder: string) {
	if (wholeManga.busy || !manga.chapters.length) return;
	const { title, source, year, edition, metaId, lang, chapters } = manga;
	const all = chapters.map((one) => one.id);
	// A browser download can't see files on the disk (only a PC folder is skipped by the server): go on
	// with the batches after those already saved before Stop. A PC folder starts at the first chapter
	// and skips the files that are already there.
	const goingOn = to === 'browser' && wholeManga.stopped && wholeManga.done > 0 && wholeManga.done < all.length &&
		lastRun?.title === title && lastRun.source === source && lastRun.year === year && lastRun.edition === edition &&
		lastRun.metaId === metaId && lastRun.lang === lang && lastRun.format === format && lastRun.folder === folder;
	const fromAt = goingOn ? wholeManga.done : 0;
	if (goingOn) {
		Object.assign(wholeManga, { busy: true, total: all.length, problem: '', stopped: false });
	} else {
		Object.assign(wholeManga, { title, busy: true, done: 0, total: all.length, failed: 0, missing: 0, folder: '', problem: '', stopped: false });
	}
	lastRun = { title, source, year, edition, metaId, lang, format, folder };
	const { signal } = (stopping = new AbortController());
	const step = to === 'folder' ? 1 : TOGETHER;
	let inRow = 0;
	for (let from = fromAt; from < all.length && !signal.aborted; from += step) {
		const some = all.slice(from, from + step);
		const answer = await (to === 'folder'
			? fetch(ADDRESS, {
				method: 'POST', signal, headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ title, source, chapters: some, format, saveDir: folder, year, edition, metaId, lang, whole: true })
			})
			: fetch(`${ADDRESS}?${new URLSearchParams({
				title, source, chapters: some.join(','), format, ...(year && { year: String(year) }), ...(edition && { edition }), ...(metaId && { meta: String(metaId) }), ...(lang && { lang })
			})}`, { signal })
		).catch(() => null);
		if (signal.aborted) break;
		if (answer?.ok) {
			try {
				if (to === 'folder') {
					const file = (await answer.json()) as { folder: string; missing: number };
					wholeManga.folder = file.folder;
					wholeManga.missing += file.missing;
				} else {
					saveFile(await answer.blob(), decodeURIComponent(answer.headers.get('content-disposition')?.match(/filename\*=UTF-8''(.+)$/)?.[1] ?? `${title}.${format}`));
					wholeManga.missing += Number(answer.headers.get('x-missing-pages')) || 0;
				}
				inRow = 0;
			} catch {
				if (signal.aborted) break;
				wholeManga.failed += some.length;
				inRow++;
			}
		} else {
			// (400: the folder can't be written to. The next chapter wouldn't fit there either.)
			if (answer?.status === 400) {
				wholeManga.problem = ((await answer.json().catch(() => null)) as { message?: string } | null)?.message || "Couldn't download it. Try again.";
				break;
			}
			wholeManga.failed += some.length;
			inRow++;
		}
		wholeManga.done = Math.min(all.length, from + some.length);
		if (inRow >= GIVE_UP) {
			wholeManga.problem = "The manga site stopped answering. Try again later, and it goes on from here.";
			break;
		}
	}
	wholeManga.busy = false;
}
