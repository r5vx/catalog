/** The manga reader's "Download chapters" panel: what's picked there, and getting it (src/routes/api/manga/download). */
import { longPictures } from './longPicture';
import type { MangaPage, MangaSource } from './manga';
import { saveFile } from './saveFile';

type Chapter = { id: string; label: string };
type Reading = {
	title: string; year?: number; edition?: string; metaId?: number; lang?: string; source: MangaSource;
	/** The one open, and all there are in reading order. */
	chapter: Chapter; chapters: Chapter[]; pages: MangaPage[];
};

const ADDRESS = '/api/manga/download';
/** Chapters in one file; more come as several. */
const PER_FILE = 25;
const NO_PAGES = "Couldn't download the chapter's pages. Try again.";

/** Something to tell instead of "Couldn't download it". */
class Problem extends Error {}

/** The answer, or what went wrong: the server knows when it's the folder. */
async function worked(answer: Response, otherwise: string): Promise<Response> {
	if (answer.ok) return answer;
	throw new Problem((answer.status === 400 && ((await answer.json().catch(() => null)) as { message?: string } | null)?.message) || otherwise);
}

export class ChapterDownload {
	format = $state<'cbz' | 'zip' | 'picture'>('cbz');
	/** `all`: the whole manga, which src/lib/wholeManga.svelte.ts gets. */
	which = $state<'current' | 'next5' | 'pick' | 'all'>('current');
	picked = $state<string[]>([]);
	to = $state<'folder' | 'browser'>('folder');
	folder = $state('');
	/** On the computer itself, where another folder can be picked. */
	here = $state(true);
	busy = $state(false);
	/** How it's going, or went. */
	said = $state('');
	/** Pages that couldn't be loaded. */
	missing = $state(0);

	#reading: () => Reading;
	/** What's asked for, in reading order. */
	readonly chosen: Chapter[] = $derived.by(() => {
		const { chapter, chapters } = this.#reading();
		if (this.format === 'picture' || this.which === 'current') return [chapter];
		if (this.which === 'pick') return chapters.filter((one) => this.picked.includes(one.id));
		const from = chapters.findIndex((one) => one.id === chapter.id);
		return from < 0 ? [chapter] : chapters.slice(from, from + 5);
	});

	constructor(reading: () => Reading) {
		this.#reading = reading;
	}

	/** The panel opened. */
	open = async () => {
		if (this.busy) return;
		this.said = '';
		this.missing = 0;
		if (!this.picked.length) this.picked = [this.#reading().chapter.id];
		if (this.folder) return;
		const usual = await fetch(`${ADDRESS}?defaultDir=1`).then((answer) => (answer.ok ? answer.json() : null), () => null) as { dir?: string; here?: boolean } | null;
		if (!usual) return;
		this.folder = usual.dir ?? '';
		this.here = Boolean(usual.here);
		// (A phone or tablet saves on itself unless told otherwise.)
		if (!this.here) this.to = 'browser';
	};

	pick = (chapter: string, wanted: boolean) => {
		this.picked = wanted ? [...this.picked, chapter] : this.picked.filter((one) => one !== chapter);
	};

	/** A page's picture by Catalog's own address: a browser shows another site's pictures, but doesn't hand them over. */
	address = (page: MangaPage, index: number) =>
		page.url.startsWith('/') ? page.url : `${ADDRESS}?${this.#asked({ chapter: this.#reading().chapter.id, page: String(index) })}`;

	#asked(more: Record<string, string>) {
		const { title, source, year, edition, metaId, lang } = this.#reading();
		return new URLSearchParams({ title, source, ...(year && { year: String(year) }), ...(edition && { edition }), ...(metaId && { meta: String(metaId) }), ...(lang && { lang }), ...more });
	}

	get = async () => {
		if (this.busy || !this.chosen.length) return;
		this.busy = true;
		this.missing = 0;
		try {
			await (this.format === 'picture' ? this.#asPicture() : this.#asFiles(this.format));
		} catch (problem) {
			this.said = problem instanceof Problem ? problem.message : "Couldn't download it. Try again.";
		} finally {
			this.busy = false;
		}
	};

	async #asFiles(format: 'cbz' | 'zip') {
		const { title, source, year, edition, metaId, lang } = this.#reading();
		const all = this.chosen.map((chapter) => chapter.id);
		this.said = all.length === 1 ? 'Preparing the chapter…' : `Preparing ${all.length} chapters…`;
		let said = '';
		let pages = 0;
		for (let from = 0; from < all.length; from += PER_FILE) {
			const chapters = all.slice(from, from + PER_FILE);
			if (this.to === 'folder') {
				const answer = await worked(await fetch(ADDRESS, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ title, source, chapters, format, saveDir: this.folder, year, edition, metaId, lang })
				}), NO_PAGES);
				const file = (await answer.json()) as { savedPath: string; pageCount: number; missing: number };
				pages += file.pageCount;
				this.missing += file.missing;
				said = `Saved ${pages} pages to ${all.length > PER_FILE ? this.folder : file.savedPath}`;
			} else {
				const answer = await worked(await fetch(`${ADDRESS}?${this.#asked({ chapters: chapters.join(','), format })}`), NO_PAGES);
				const name = decodeURIComponent(answer.headers.get('content-disposition')?.match(/filename\*=UTF-8''(.+)$/)?.[1] ?? `${title}.${format}`);
				this.missing += Number(answer.headers.get('x-missing-pages'));
				saveFile(await answer.blob(), name);
				said = `Downloaded ${name}`;
			}
		}
		this.said = said;
	}

	async #asPicture() {
		const { title, chapter, pages } = this.#reading();
		this.said = `Stitching ${pages.length} pages into one image…`;
		const { pictures, missing } = await longPictures(pages.map(this.address));
		if (!pictures.length) throw new Problem("Couldn't put the pages together.");
		let said = '';
		for (const [n, picture] of pictures.entries()) {
			const label = chapter.label.slice(0, 90) + (pictures.length > 1 ? ` (${n + 1} of ${pictures.length})` : '');
			if (this.to === 'folder') {
				const form = new FormData();
				form.set('picture', picture);
				form.set('title', title);
				form.set('label', label);
				form.set('saveDir', this.folder);
				const answer = await worked(await fetch(ADDRESS, { method: 'POST', body: form }), "Couldn't save the picture there.");
				said = `Saved to ${pictures.length > 1 ? this.folder : ((await answer.json()) as { savedPath: string }).savedPath}`;
			} else {
				const name = `${title} - ${label}`.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim() + '.jpg';
				saveFile(picture, name);
				said = `Downloaded ${name}`;
			}
		}
		this.missing = missing;
		this.said = said;
	}
}
