<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import Caret from '$lib/Caret.svelte';
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { withBack } from '$lib/back';
	import { MANGA_STATUSES, statusLabel } from '$lib/constants';
	import { hideFromFriends, removeManga, save } from '$lib/save.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import CommentsSection from '$lib/CommentsSection.svelte';
	import RecommendButton from '$lib/RecommendButton.svelte';
	import AddToList from '$lib/AddToList.svelte';
	import { mangaListKey } from '$lib/lists';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import TitleMasthead from '$lib/TitleMasthead.svelte';
	import TitlePrimaryAction from '$lib/TitlePrimaryAction.svelte';
	import Synopsis from '$lib/Synopsis.svelte';
	import MangaReader from '$lib/MangaReader.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { chapterToResume, mangaChapterKey, mangaDexLanguageName, mangaHref, mangaSources, mangaTagName, readToTheEnd, type MangaChapter, type MangaMetadata, type MangaRelatedCard, type MangaSource } from '$lib/manga';
	import type { PageProps } from './$types';
	import WholeMangaDownload from '$lib/WholeMangaDownload.svelte';
	import { wholeManga } from '$lib/wholeManga.svelte';
	import { copyText } from '$lib/copyText.svelte';
	import { fitOnScreen } from '$lib/fitOnScreen';

	const SOURCE_DOMAINS: Record<MangaSource, string> = {
		weebcentral: 'https://weebcentral.com',
		mangadot: 'https://mangadot.net',
		toonkotsu: 'https://toonkotsu.com',
		atsumaru: 'https://atsu.moe',
		mangadex: 'https://mangadex.org'
	};

	let { data }: PageProps = $props();
	let activeTab = $state<'chapters' | 'details' | 'related'>('chapters');
	let newestFirst = $state(true);
	let showUnavailable = $state(false);
	let chapterTitles = $state<Record<string, string>>({});
	let hiddenFromFriends = $state(false);
	let hidingBusy = $state(false);
	$effect(() => {
		hiddenFromFriends = Boolean(data.hiddenFromFriends);
	});
	async function toggleHiddenFromFriends() {
		if (hidingBusy) return;
		const next = !hiddenFromFriends;
		hiddenFromFriends = next;
		hidingBusy = true;
		try {
			if (!(await hideFromFriends(data.title, data.metaId ? `anilist:${data.metaId}` : null, next))) hiddenFromFriends = !next;
		} finally {
			hidingBusy = false;
		}
	}
	$effect(() => {
		const p = data.chapterTitles;
		chapterTitles = {};
		if (p) void p.then(t => { if (p === data.chapterTitles) chapterTitles = t ?? {}; });
	});
	/** The one open above the chapters. */
	let panel = $state<'pick' | 'upTo' | 'all' | null>(null);
	let pickerQuery = $state('');
	let pickerInput = $state<HTMLInputElement>();
	let sourceMenuAt = $state<{ x: number; y: number } | null>(null);
	let sourceMenuItems = $state<MenuItem[]>([]);
	let showAllSeriesTags = $state(false);
	let inLibrary = $state(false);
	let libraryBusy = $state(false);
	let libraryMenu = $state(false);
	let libraryEl: HTMLDetailsElement | undefined = $state();
	let choicesEl: HTMLDivElement | undefined = $state();
	let libraryMenuUp = $state(false);
	let libraryMenuRight = $state(false);
	// Keep the status menu on screen (opens upwards near the bottom, and closes on a tap outside).
	$effect(() => {
		if (!libraryMenu) {
			libraryMenuUp = libraryMenuRight = false;
			return;
		}
		const onDown = (event: PointerEvent) => {
			if (libraryEl && !libraryEl.contains(event.target as Node)) libraryMenu = false;
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			libraryMenu = false;
			(libraryEl?.querySelector('summary') as HTMLElement | null)?.focus();
		};
		window.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey);
		void tick().then(() => {
			if (!libraryMenu || !choicesEl || !libraryEl) return;
			libraryMenuUp = libraryMenuRight = false;
			const box = choicesEl.getBoundingClientRect();
			const button = libraryEl.querySelector('summary')?.getBoundingClientRect();
			if (!button) return;
			libraryMenuUp = box.bottom > window.innerHeight - 8 && button.top > Math.min(box.height, window.innerHeight - 24) + 12;
			libraryMenuRight = button.left + box.width > window.innerWidth - 8;
			const room = libraryMenuUp ? button.top - 14 : window.innerHeight - button.bottom - 14;
			choicesEl.style.maxHeight = `${Math.max(100, Math.min(320, room))}px`;
		});
		return () => {
			window.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey);
		};
	});
	/** The status picked for it (Reading, Completed…); null: none picked. */
	let libraryStatus = $state<string | null>(null);
	$effect(() => {
		libraryStatus = data.libraryStatus;
		inLibrary = data.history.length > 0 || Boolean(data.libraryStatus);
		showAllSeriesTags = false;
	});

	const shownStatus = (item: MangaMetadata | null) => libraryStatus ? statusLabel(libraryStatus, true) : readToTheEnd(data.history[0], item?.chapters) ? 'Completed' : 'Reading';

	// Silently warm the first/resume chapter's page list + first 4 images while viewing the series page
	// so clicking "Start reading" or "Continue reading" opens Page 1 immediately.
	$effect(() => {
		if (data.reader) return;
		const controller = new AbortController();
		const latest = data.history[0];
		const chaptersPromise = data.chapters;
		const titleVal = data.title;
		const yearVal = data.year;
		const scopeVal = data.edition;
		const metaIdVal = data.metaId;
		const timerId = setTimeout(async () => {
			try {
				const detail = await chaptersPromise;
				if (controller.signal.aborted || !detail?.chapters?.length) return;
				const matched = latest ? [...detail.chapters, ...detail.pieces].find((c) => mangaChapterKey(c) === latest.chapter) : undefined;
				const targetSource = matched ? detail.title.source : (latest?.source || detail.title.source);
				const targetChapter = (matched ?? detail.chapters[0]).id;
				const args = new URLSearchParams({ title: titleVal, source: targetSource, chapter: targetChapter });
				if (yearVal) args.set('year', String(yearVal));
				if (scopeVal) args.set('edition', scopeVal);
				if (metaIdVal) args.set('meta', String(metaIdVal));
				if (data.lang) args.set('lang', data.lang);
				const res = await fetch('/api/manga?' + args, { signal: controller.signal }).catch(() => null);
				if (!res?.ok || controller.signal.aborted) return;
				const payload = (await res.json()) as { firstPage?: string; pages?: string[] };
				const urls = (payload.pages?.length ? payload.pages : payload.firstPage ? [payload.firstPage] : []).slice(0, 4);
				for (const u of urls) {
					const img = new Image();
					img.referrerPolicy = 'no-referrer';
					img.src = u;
				}
			} catch {
				// background warm-up is best-effort
			}
		}, 250);
		return () => {
			clearTimeout(timerId);
			controller.abort();
		};
	});

	function displayChapterCount(chapters: MangaChapter[]): { count: number; totalEntries: number } {
		let maxNum = 0;
		for (const c of chapters) {
			if (c.number !== null && Number.isFinite(c.number) && c.number > maxNum) maxNum = c.number;
		}
		const floored = Math.floor(maxNum);
		const count = floored > 0 && chapters.length > floored ? floored : chapters.length;
		return { count, totalEntries: chapters.length };
	}

	/** Add to library with a status, or change it (owner, 2026-12-10: the same choices as shows and anime). */
	async function setLibraryStatus(status: string, item: MangaMetadata | null, cover?: string) {
		if (libraryBusy) return;
		libraryBusy = true;
		const saved = await save<{ marked?: number | null }>('/api/manga/library', { title: data.title, year: item?.year ?? data.year, scope: data.edition, cover: cover ?? item?.cover, metaId: item?.id ?? data.metaId, status, wait: true });
		if (saved) {
			libraryStatus = status;
			inLibrary = true;
			libraryMenu = false;
			await invalidateAll();
			// Completed marks every chapter read; a slow site's are still on the way, so look again.
			if (saved.marked === null) setTimeout(() => void invalidateAll(), 8000);
		}
		libraryBusy = false;
	}

	/** Out of the library: its status and what was read here. */
	async function removeFromLibrary() {
		if (libraryBusy) return;
		libraryBusy = true;
		try {
			const before = libraryStatus;
			if (!(await removeManga(data.title, undefined, () => ([inLibrary, libraryStatus] = [true, before])))) return;
			inLibrary = false;
			libraryStatus = null;
			libraryMenu = false;
			await invalidateAll();
		} finally {
			libraryBusy = false;
		}
	}

	/**
	 * "Read up to chapter N": every numbered chapter up to N marked read, the ones after it that were
	 * marked lose it (owner, 2026-12-10: "you should be able to change what chapter you have read up to").
	 */
	let upToValue = $state('');
	let upToBusy = $state(false);
	let upToSaid = $state('');
	async function readUpTo(detail: { title: { source: MangaSource; id: string }; chapters: MangaChapter[]; pieces: MangaChapter[] }, upTo: number, item: MangaMetadata | null, cover?: string) {
		if (upToBusy || !Number.isFinite(upTo) || upTo < 0) return;
		upToBusy = true;
		upToSaid = '';
		try {
			const numbered = detail.chapters
				.filter((c) => c.number !== null && Number.isFinite(c.number))
				.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
			const read = numbered.filter((c) => (c.number ?? 0) <= upTo).map((c) => ({ chapter: mangaChapterKey(c), label: c.label }));
			const readKeys = new Set(read.map((r) => r.chapter));
			// (Pieces read before, too: a whole chapter counts as read when all of them are.)
			const unread = [...numbered, ...detail.pieces.filter((c) => (c.number ?? 0) > upTo)].map((c) => mangaChapterKey(c)).filter((key) => !readKeys.has(key) && readState.has(key));
			const saved = await save('/api/manga/read-up-to', {
				title: data.title, year: item?.year ?? data.year, scope: data.edition,
				source: detail.title.source, edition: detail.title.id || data.edition || data.title,
				read, unread, cover: cover ?? item?.cover, metaId: item?.id ?? data.metaId
			});
			if (!saved) return;
			// In the library from now on, as Reading unless a status was picked.
			if (!libraryStatus && read.length) await setLibraryStatus('watching', item, cover);
			upToSaid = read.length ? `Read up to ${read[read.length - 1].label}` : 'Marks cleared';
			panel = null;
			await invalidateAll();
		} finally {
			upToBusy = false;
		}
	}

	let chapterMenu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	function openChapterMenu(event: MouseEvent, chapter: MangaChapter, detail: { title: { source: MangaSource; id: string }; chapters: MangaChapter[]; pieces: MangaChapter[] }) {
		if (chapter.number === null || !Number.isFinite(chapter.number)) return;
		event.preventDefault();
		const items: MenuItem[] = [{ label: `Read up to ${chapter.label}`, run: () => void readUpTo(detail, chapter.number ?? 0, null) }];
		chapterMenu = { at: menuAt(event, items.length), items };
	}

	const readState = $derived(new Map(data.history.map(row => [row.chapter, row])));
	/**
	 * What's been read of each chapter. One listed whole that was read in pieces before (12.1, 12.2, no
	 * longer listed: mangaCatalog.ts) is read once all of them are.
	 */
	function readMarks(detail: { chapters: MangaChapter[]; pieces: MangaChapter[] }) {
		const marks = new Map(readState);
		const inPieces = new Map<number, (typeof data.history)[number][]>();
		for (const piece of detail.pieces) {
			const whole = Math.floor(piece.number ?? 0);
			const mark = readState.get(mangaChapterKey(piece));
			inPieces.set(whole, [...(inPieces.get(whole) ?? []), ...(mark ? [mark] : [])]);
		}
		for (const [whole, read] of inPieces) {
			const key = `number:${whole}`;
			if (marks.has(key) || !read.length) continue;
			const all = detail.pieces.filter((piece) => Math.floor(piece.number ?? 0) === whole).length;
			marks.set(key, { ...read[0], finished: Number(read.length === all && read.every((mark) => mark.finished)) });
		}
		return marks;
	}
	const link = (source?: MangaSource, chapter?: string, language?: string) =>
		withBack(mangaHref(data.title, data.year, source, chapter, data.edition, data.metaId, language ?? data.lang), data.back);
	const downloadUrl = (source: MangaSource, chapterId: string) =>
		'/api/manga/download?' + new URLSearchParams({
			title: data.title,
			source,
			chapter: chapterId,
			...(data.year ? { year: String(data.year) } : {}),
			...(data.edition ? { edition: data.edition } : {}),
			...(data.metaId ? { meta: String(data.metaId) } : {}),
			...(data.lang ? { lang: data.lang } : {})
		}).toString();
	const resume = $derived(data.history.length ? link(data.history[0].source) + (link(data.history[0].source).includes('?') ? '&' : '?') + 'resume=1' : null);
	/** Every chapter there is has been read: the button opens the newest one again, and says so. */
	let allRead = $state(false);
	$effect(() => {
		const [list, places] = [data.chapters, data.history];
		allRead = false;
		if (data.reader || !places[0]?.finished) return;
		void list.then((detail) => {
			if (list !== data.chapters || !detail) return;
			const next = chapterToResume(detail.chapters, places, { source: detail.title.source, edition: detail.title.id });
			allRead = Boolean(next) && mangaChapterKey(next!) === places[0].chapter;
		}).catch(() => {});
	});
	const here = $derived(page.url.pathname + page.url.search);

	// Another manga, or another site's chapters. (A text of its own: the page's data is new after every change saved
	// here, and a status picked under Details went back to Chapters.)
	const shown = $derived(`${data.title}|${data.source}`);
	$effect(() => {
		void shown;
		activeTab = 'chapters';
		panel = null;
		pickerQuery = '';
		upToSaid = '';
	});

	const reading = $derived(Boolean(data.reader));
	$effect(() => {
		if (!reading) return;
		// Out of the reader, not on to its next chapter: out of full screen too.
		return () => {
			if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
		};
	});

	function ordered(all: MangaChapter[]) {
		return newestFirst ? [...all].reverse() : [...all];
	}

	function cleanChapterToken(ch: MangaChapter): string {
		if (ch.number !== null) return String(ch.number);
		const m = ch.label.match(/(?:episode|ep\.?|chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i);
		return m ? m[1] : ch.label;
	}

	function shortNumber(chapter: MangaChapter): string {
		if (chapter.number !== null) return `Ch. ${chapter.number}`;
		const m = chapter.label.match(/^(episode|ep\.?|chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i);
		if (m) return `${/^ep/i.test(m[1]) ? 'Ep.' : 'Ch.'} ${m[2]}`;
		return chapter.label;
	}

	function chapterSubtitle(chapter: MangaChapter): string | null {
		const idx = chapter.label.indexOf('·');
		if (idx !== -1) return chapter.label.slice(idx + 1).trim() || null;
		const dash = chapter.label.match(/^(?:episode|ep\.?|chapter|ch\.?)\s*\d+(?:\.\d+)?\s*[-–:]\s*(.+)$/i);
		if (dash) return dash[1].trim() || null;
		if (chapter.number !== null && chapterTitles[String(chapter.number)]) {
			return chapterTitles[String(chapter.number)];
		}
		return chapter.volume ? `Vol. ${chapter.volume}` : null;
	}

	function matchingPickerChapters(list: MangaChapter[], q: string) {
		const trimmed = q.trim().toLowerCase();
		if (!trimmed) return list;
		return list.filter(ch =>
			ch.label.toLowerCase().includes(trimmed)
			|| cleanChapterToken(ch).toLowerCase().includes(trimmed)
			|| (ch.volume !== undefined && `vol ${ch.volume}`.includes(trimmed))
		);
	}

	async function togglePicker() {
		panel = panel === 'pick' ? null : 'pick';
		if (panel) {
			pickerQuery = '';
			await tick();
			pickerInput?.focus();
		}
	}

	function openSourceMenu(event: MouseEvent, source: MangaSource) {
		const href = SOURCE_DOMAINS[source];
		sourceMenuItems = [
			{ label: `Open ${mangaSources[source]}`, run: () => window.open(href, '_blank', 'noopener,noreferrer') },
			{ label: 'Copy link', run: () => void copyText(href) }
		];
		sourceMenuAt = menuAt(event, sourceMenuItems.length);
	}

	function yearSpan(item: MangaMetadata | null) {
		const start = item?.year ?? data.year;
		if (!start) return null;
		if (item?.endYear && item.endYear !== start) return `${start}–${item.endYear}`;
		if (item?.status === 'Ongoing') return `${start}–present`;
		return String(start);
	}

	function summary(item: MangaMetadata | null) {
		return [
			item?.kind,
			yearSpan(item),
			item?.status,
			item?.chapters ? `${item.chapters} chapters` : null
		].filter(Boolean).join(' · ');
	}

	function creditsLine(item: MangaMetadata | null): string | null {
		if (!item) return null;
		const story = item.authors ?? [];
		const art = (item.artists ?? []).filter(a => !story.includes(a));
		if (story.length && art.length) return `Story ${story.join(', ')} · Art ${art.join(', ')}`;
		if (story.length) return `By ${story.join(', ')}`;
		if (art.length) return `Art ${art.join(', ')}`;
		return null;
	}

	function relatedHref(card: MangaRelatedCard) {
		return withBack(mangaHref(card.title, card.year, undefined, undefined, undefined, card.id), here);
	}

	/** Its spin-offs, which come a moment later (AniList is asked for them by themselves). */
	let franchise = $state<MangaRelatedCard[]>([]);
	$effect(() => {
		const waiting = data.franchise;
		franchise = [];
		void waiting.then((cards) => {
			if (data.franchise === waiting) franchise = cards;
		});
	});
	const relatedTo = (item: MangaMetadata | null) => [...(item?.related ?? []), ...franchise];

	/**
	 * The picture and logo at the top, once they've come. Kept here, not in an {#await} around the
	 * heading: with the heading drawn twice (before and after) inside the page's own {#await}, Svelte
	 * 5.57 never started anything in it, so "Add to a list" did nothing (2026-12-12).
	 */
	let heroArt = $state<Awaited<typeof data.heroArt>>(null);
	$effect(() => {
		const waiting = data.heroArt;
		heroArt = null;
		waiting?.then((art) => {
			if (data.heroArt === waiting) heroArt = art;
		}).catch(() => {});
	});
</script>

<svelte:window
	onmousedown={event => { if (panel && !(event.target as Element).closest?.('.picker-wrap')) panel = null; }}
	onkeydown={event => { if (event.key === 'Escape') panel = null; }}
/>
<svelte:head><title>{data.reader ? data.reader.chapter.label + ' · ' : ''}{data.title} · Catalog</title></svelte:head>

{#if data.reader}
	{#key data.source + ':' + data.reader.chapter.id}
		<MangaReader title={data.title} year={data.year} scope={data.edition} metaId={data.metaId} lang={data.lang} back={data.back} directReturn={data.directReturn} cover={data.cover}
			copyId={data.copyId} source={data.source} longStrip={data.longStrip} {chapterTitles} reader={data.reader} />
	{/key}
{:else}
	<BackBar href={data.back} />
	<main class="series">
		{#await data.metadata}
			{@render masthead(null)}
			{@render body(null)}
		{:then item}
			{@render masthead(item)}
			{@render body(item)}
			<div style="margin-top: 14px;">
				<RecommendButton
					tkey={data.metaId ? `manga:al:${data.metaId}` : `manga:${data.title.toLowerCase()}`}
					title={data.title}
					href={mangaHref(data.title, data.year, undefined, undefined, data.edition, data.metaId, data.lang || undefined)}
					poster={item?.cover ?? null}
				/>
			</div>
			<CommentsSection
				tkey={data.metaId ? `manga:al:${data.metaId}` : `manga:${data.title.toLowerCase()}`}
				title={data.title}
				href={mangaHref(data.title, data.year, undefined, undefined, data.edition, data.metaId)}
				poster={item?.cover ?? null}
				externalKind="manga"
				externalId={data.metaId ? String(data.metaId) : ''}
				externalMore={{ year: data.year ? String(data.year) : undefined, edition: data.edition }}
			/>
		{/await}
	</main>
{/if}

{#if chapterMenu}
	<ContextMenu at={chapterMenu.at} items={chapterMenu.items} close={() => (chapterMenu = null)} />
{/if}
{#if sourceMenuAt}
	<ContextMenu at={sourceMenuAt} items={sourceMenuItems} close={() => (sourceMenuAt = null)} />
{/if}

<!-- " · ★ 8.4" after the other facts (`before`: there are some). -->
{#snippet score(value: number | null | undefined, before: unknown = true)}
	{#if value}{before ? ' · ' : ''}<Icon name="star" size="1em" filled inline /> {(value / 10).toFixed(1)}{/if}
{/snippet}

{#snippet body(item: MangaMetadata | null)}
	{#if item?.description}
		<Synopsis title={item.title} text={item.description} />
	{:else}
		{#await data.chapters then detail}
			{#if detail?.title.description}<Synopsis title={data.title} text={detail.title.description} />{/if}
		{/await}
	{/if}

	<nav class="section-tabs" aria-label="Series sections">
		<button type="button" class="tab" class:on={activeTab === 'chapters'} aria-current={activeTab === 'chapters' ? 'page' : undefined}
			onclick={() => (activeTab = 'chapters')}>
			Chapters
			{#await data.chapters then detail}
				{#if detail?.chapters.length}
					{@const chCount = displayChapterCount(detail.chapters)}
					<span class="tab-count" title={chCount.totalEntries !== chCount.count ? `${chCount.count} chapters, ${chCount.totalEntries} with extras` : undefined}>{chCount.count}</span>
				{/if}
			{/await}
		</button>
		{#if item}
			<button type="button" class="tab" class:on={activeTab === 'details'} aria-current={activeTab === 'details' ? 'page' : undefined}
				onclick={() => (activeTab = 'details')}>
				Details
			</button>
			{#if relatedTo(item).length || item.recommendations?.length}
				<button type="button" class="tab" class:on={activeTab === 'related'} aria-current={activeTab === 'related' ? 'page' : undefined}
					onclick={() => (activeTab = 'related')}>
					Related
				</button>
			{/if}
		{/if}
	</nav>

	{#if activeTab === 'chapters'}
		{@render chaptersTab()}
	{:else if activeTab === 'details' && item}
		{@render detailsTab(item)}
	{:else if activeTab === 'related' && item}
		{@render relatedTab(item)}
	{/if}
{/snippet}

{#snippet chaptersTab()}
	{#await data.chapters}
		<section class="chapter-section" aria-labelledby="chapters">
			<div class="chapter-heading">
				<h2 id="chapters">Chapters</h2>
			</div>
			<p class="faint" role="status">Loading chapters…</p>
		</section>
	{:then detail}
		{@const source = detail?.title.source ?? data.source}
		<section class="chapter-section" aria-labelledby="chapters">
			{#if detail && source && detail.chapters.length}
				{@const all = ordered(detail.chapters)}
				{@const marks = readMarks(detail)}
				{@const pickerResults = matchingPickerChapters(all, pickerQuery)}
				{@const chCount = displayChapterCount(detail.chapters)}
				<div class="chapter-heading">
					<h2 id="chapters" title={chCount.totalEntries !== chCount.count ? `${chCount.count} chapters, ${chCount.totalEntries} with extras` : undefined}>Chapters <span>{chCount.count}</span></h2>
					<div class="tools">
						{#if source === 'mangadex' && detail.title.languages && detail.title.languages.length > 1}
							<div class="picker-wrap manga-lang">
								<SelectMenu
									options={detail.title.languages.map((code) => ({ value: code, label: mangaDexLanguageName(code) }))}
									value={detail.title.lang ?? data.lang ?? 'en'}
									ariaLabel="Language"
									align="right"
									onchange={(code) => void goto(link('mangadex', undefined, code))}
								/>
							</div>
						{/if}
						<div class="picker-wrap">
							<button type="button" class="btn action-chip picker-trigger" class:on={panel === 'pick'} aria-expanded={panel === 'pick'} onclick={togglePicker}>
								<Icon name="search" size={14} />
								<span>Pick chapter</span>
								<span class="caret" aria-hidden="true"><Caret /></span>
							</button>
							{#if panel === 'pick'}
								<div class="picker-panel" role="dialog" aria-label="Pick a chapter" use:fitOnScreen={0.62}>
									<input
										bind:this={pickerInput}
										bind:value={pickerQuery}
										type="search"
										placeholder="Jump to chapter # or title…"
										aria-label="Search chapters"
										onkeydown={event => {
											if (event.key === 'Enter' && pickerResults.length) {
												panel = null;
												void goto(link(source, pickerResults[0].id));
											}
										}}
									/>
									<ul class="picker-list">
										{#each pickerResults as chapter (chapter.id)}
											{@const progress = marks.get(mangaChapterKey(chapter))}
											{@const sub = chapterSubtitle(chapter)}
											<li>
												<a href={link(source, chapter.id)} onclick={() => (panel = null)}>
													<span class="picker-ch-label">{sub && !chapter.label.includes(sub) ? `${chapter.label} — ${sub}` : chapter.label}</span>
													{#if progress?.finished}
														<span class="badge read">Read</span>
													{:else if progress}
														<span class="badge reading">Reading</span>
													{/if}
												</a>
											</li>
										{:else}
											<li class="picker-empty">No matching chapters.</li>
										{/each}
									</ul>
								</div>
							{/if}
						</div>
						<div class="picker-wrap">
							<button type="button" class="dropdown-trigger" class:on={panel === 'upTo'} aria-expanded={panel === 'upTo'}
								onclick={() => {
									panel = panel === 'upTo' ? null : 'upTo';
									const last = [...data.history].filter((h) => h.finished && h.chapter.startsWith('number:')).map((h) => Number(h.chapter.slice(7))).filter(Number.isFinite);
									upToValue = last.length ? String(Math.max(...last)) : '';
								}}>
								<Icon name="check" size={14} />
								<span>Read up to</span>
							</button>
							{#if panel === 'upTo'}
								<form class="picker-panel upto-panel" aria-label="Read up to a chapter" use:fitOnScreen={0.62}
									onsubmit={(event) => { event.preventDefault(); void readUpTo(detail, Number(upToValue), null); }}>
									<label>
										<span>Chapter</span>
										<input type="number" min="0" step="any" bind:value={upToValue} placeholder="0" />
									</label>
									<button type="submit" class="btn btn-primary" disabled={upToBusy || upToValue === ''}>{upToBusy ? 'Saving…' : 'Save'}</button>
									<p class="faint">Every chapter up to it is marked read. 0 clears them.</p>
								</form>
							{/if}
						</div>
						<div class="picker-wrap">
							<button type="button" class="dropdown-trigger" class:on={panel === 'all'} aria-expanded={panel === 'all'} onclick={() => (panel = panel === 'all' ? null : 'all')}>
								<Icon name="download" size={14} />
								{#if wholeManga.busy && wholeManga.title === data.title}<span>{wholeManga.done} of {wholeManga.total}</span>{:else}<span>Download all</span>{/if}
							</button>
							{#if panel === 'all'}
								<div class="picker-panel" role="dialog" aria-label="Download all chapters" use:fitOnScreen={0.62}>
									<WholeMangaDownload manga={{ title: data.title, year: data.year, edition: data.edition, metaId: data.metaId, lang: detail.title.lang ?? (data.lang || undefined), source, chapters: detail.chapters.map(({ id, label }) => ({ id, label })) }} />
								</div>
							{/if}
						</div>
						{#if upToSaid}<span class="faint upto-said" role="status">{upToSaid}</span>{/if}
						<button type="button" class="dropdown-trigger" aria-label="Reverse chapter order"
							onclick={() => { newestFirst = !newestFirst; }}>
							<Icon name={newestFirst ? 'arrow-down' : 'arrow-up'} size={14} />
							<span>{newestFirst ? 'Newest first' : 'Oldest first'}</span>
						</button>
					</div>
				</div>

				<div class="chapter-scroll">
					<ol class="chapter-grid">
						{#each all as chapter (chapter.id)}
							{@const progress = marks.get(mangaChapterKey(chapter))}
							{@const sub = chapterSubtitle(chapter)}
							<li class="ch-item">
								<a class="ch-tile" class:read={progress?.finished} class:in-progress={progress && !progress.finished}
									oncontextmenu={(event) => openChapterMenu(event, chapter, detail)}
									href={link(source, chapter.id)} title={sub && !chapter.label.includes(sub) ? `${chapter.label} — ${sub}` : chapter.label}>
									<span class="ch-top">
										<span class="ch-num">{shortNumber(chapter)}</span>
										{#if progress?.finished}
											<span class="ch-state read" title="Finished reading">Read</span>
										{:else if progress}
											<span class="ch-state reading" title="Currently reading">Reading</span>
										{/if}
									</span>
									{#if sub}
										<span class="ch-sub">{sub}</span>
									{/if}
								</a>
								<a class="ch-dl" href={downloadUrl(source, chapter.id)} download title={`Download ${chapter.label} (.cbz)`} aria-label={`Download ${chapter.label} (.cbz)`}>
									<Icon name="download" size={13} />
								</a>
							</li>
						{/each}
					</ol>
				</div>
			{:else}
				<div class="chapter-heading"><h2 id="chapters">Chapters</h2></div>
				<p class="faint">{source ? `No chapters available from ${mangaSources[source]}.` : 'No chapters available.'}</p>
			{/if}
		</section>
	{/await}
{/snippet}

{#snippet detailsTab(item: MangaMetadata)}
	<section class="details-grid" aria-label="Series details">
		<div class="detail-card">
			<h3>Publication</h3>
			<dl class="detail-rows">
				{#if item.status}<div><dt>Status</dt><dd>{item.status}</dd></div>{/if}
				{#if item.startDate}<div><dt>First published</dt><dd>{item.startDate}</dd></div>{/if}
				{#if item.endDate}<div><dt>Ended</dt><dd>{item.endDate}</dd></div>{/if}
				{#if item.chapters}<div><dt>Chapters</dt><dd>{item.chapters}</dd></div>{/if}
				{#if item.volumes}<div><dt>Volumes</dt><dd>{item.volumes}</dd></div>{/if}
				{#if item.sourceMaterial}<div><dt>Source material</dt><dd>{item.sourceMaterial}</dd></div>{/if}
			</dl>
		</div>

		<div class="detail-card">
			<h3>Origin &amp; Credits</h3>
			<dl class="detail-rows">
				{#if item.kind}<div><dt>Format</dt><dd>{item.kind}</dd></div>{/if}
				{#if item.country}<div><dt>Country</dt><dd>{item.country}</dd></div>{/if}
				{#if item.authors.length}<div><dt>Story</dt><dd>{item.authors.join(', ')}</dd></div>{/if}
				{#if item.artists?.length}<div><dt>Art</dt><dd>{item.artists.join(', ')}</dd></div>{/if}
				{#if item.nativeTitle}<div><dt>Original title</dt><dd>{item.nativeTitle}</dd></div>{/if}
				{#if item.score}<div><dt>Score</dt><dd><Icon name="star" size="1em" filled inline /> {(item.score / 10).toFixed(1)} / 10</dd></div>{/if}
			</dl>
		</div>

		{#if item.genres.length || item.tags?.length}
			<div class="detail-card">
				<h3>Genres &amp; Themes</h3>
				{#if item.genres.length}
					<div class="tag-group">
						<span class="tag-heading">Genres</span>
						<div class="tag-pills">
							{#each item.genres as genre (genre)}
								<a class="tag-pill" href={`/browse?cat=comics&genre=${encodeURIComponent(genre)}`}>{genre}</a>
							{/each}
						</div>
					</div>
				{/if}
				{#if item.tags?.length}
					<div class="tag-group">
						<span class="tag-heading">Themes &amp; Tags</span>
						<div class="tag-pills">
							{#each item.tags as tag (tag)}
								<a class="tag-pill subtle" href={`/browse?cat=comics&tags=${encodeURIComponent(tag)}`}>{mangaTagName(tag)}</a>
							{/each}
						</div>
					</div>
				{/if}
			</div>
		{/if}

		{#if item.links?.length}
			<div class="detail-card">
				<h3>On other sites</h3>
				<ul class="ext-links">
					{#each item.links as ext (ext.site)}
						<li>
							<a href={ext.url} target="_blank" rel="noopener noreferrer">
								<span>{ext.site}</span>
								<span class="ext-arrow" aria-hidden="true"><Icon name="external-link" size="1em" inline /></span>
							</a>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</section>
{/snippet}

{#snippet relatedTab(item: MangaMetadata)}
	{@const related = relatedTo(item)}
	<section class="related-section" aria-label="Related and recommended titles">
		{#if related.length}
			<div class="related-block">
				<h3>Related works</h3>
				<ul class="poster-grid">
					{#each related as card (card.id)}
						<li>
							<a class="poster-card" href={relatedHref(card)}>
								<div class="poster-frame">
									{#if card.cover}
										<img src={card.cover} alt={card.title} loading="lazy" />
									{:else}
										<div class="poster-blank">{card.title.slice(0, 1)}</div>
									{/if}
									{#if card.relation}<span class="poster-badge">{card.relation}</span>{/if}
								</div>
								<span class="poster-title" data-no-translate>{card.title}</span>
								<span class="poster-meta">
									{[card.kind, card.year].filter(Boolean).join(' · ')}{@render score(card.score, card.kind || card.year)}
								</span>
							</a>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if item.recommendations?.length}
			<div class="related-block">
				<h3>Recommendations</h3>
				<ul class="poster-grid">
					{#each item.recommendations as card (card.id)}
						<li>
							<a class="poster-card" href={relatedHref(card)}>
								<div class="poster-frame">
									{#if card.cover}
										<img src={card.cover} alt={card.title} loading="lazy" />
									{:else}
										<div class="poster-blank">{card.title.slice(0, 1)}</div>
									{/if}
									{#if card.kind}<span class="poster-badge">{card.kind}</span>{/if}
								</div>
								<span class="poster-title" data-no-translate>{card.title}</span>
								<span class="poster-meta">
									{[card.year, card.chapters ? `${card.chapters} ch.` : null].filter(Boolean).join(' · ')}{@render score(card.score, card.year || card.chapters)}
								</span>
							</a>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</section>
{/snippet}

{#snippet masthead(item: MangaMetadata | null)}
	{#await data.cover then cover}
		{@render heading(item, cover, heroArt?.logo ?? null, heroArt?.backdrop ?? null)}
	{/await}
{/snippet}

{#snippet heading(item: MangaMetadata | null, cover?: string, logo?: string | null, tmdbBackdrop?: string | null)}
	{@const credits = creditsLine(item)}
	<TitleMasthead title={item?.title ?? data.title} {logo} backdrop={tmdbBackdrop ?? item?.banner} {cover} fallback={item?.fallbackCover}>
		<span class="facts tabular">{summary(item) || 'Manga'}{@render score(item?.score)}</span>
		{#if credits}<span class="facts">{credits}</span>{/if}
		{#if item?.nativeTitle && item.nativeTitle !== item.title}
			{@const latinAlt = item.names.find((n) => n && n !== item.nativeTitle && /[A-Za-z]/.test(n) && n.toLowerCase() !== item.title.toLowerCase()) ?? item.title}
			<span class="facts native-title">{latinAlt} · {item.nativeTitle}</span>
		{/if}
		<div class="title-actions">
			{#if resume}<TitlePrimaryAction href={resume} label={allRead ? 'Read the newest chapter again' : 'Continue reading'} />
			{:else}
				{#await data.chapters}
					<span class="btn action-chip btn-watch checking">Checking sources…</span>
				{:then detail}
					{#if detail?.chapters[0]}
						<TitlePrimaryAction href={link(detail.title.source, detail.chapters[0].id)} label="Start reading" />
					{:else}
						<span class="btn action-chip btn-watch unavailable">Not available</span>
					{/if}
				{/await}
			{/if}
			<details class="library-menu" bind:this={libraryEl} bind:open={libraryMenu}>
				<summary class="btn action-chip anime-link" class:is-hidden={inLibrary}>
					{#if inLibrary}<Icon name="check" size="1em" /> <span>{shownStatus(item)}</span>{:else}<Icon name="plus" size={15} /> <span>Add to library</span>{/if}
					<span class="caret" aria-hidden="true"><Caret /></span>
				</summary>
				<div class="choices" class:up={libraryMenuUp} class:right={libraryMenuRight} bind:this={choicesEl} aria-label="Library status">
					{#each MANGA_STATUSES as option (option.value)}
						<button type="button" class:on={inLibrary && libraryStatus === option.value} disabled={libraryBusy} onclick={() => setLibraryStatus(option.value, item, cover)}>{option.label}</button>
					{/each}
					{#if inLibrary}
						<hr />
						<button type="button" class="remove" disabled={libraryBusy} onclick={removeFromLibrary}>Remove from library</button>
					{/if}
				</div>
			</details>
			<AddToList title={{ key: mangaListKey(data.metaId ?? item?.id) ?? '', title: item?.title ?? data.title, year: data.year ?? item?.year, type: 'manga', poster: item?.cover ?? cover }} />
			{#if item?.anime?.id}
				<a class="btn action-chip anime-link" href={withBack(`/title/anilist/${item.anime.id}`, here)}>
					<Icon name="play" size={14} filled />
					<span>Watch anime</span>
				</a>
			{/if}
			{#if data.showHideButton}
				<button
					type="button"
					class="btn action-chip anime-link"
					class:is-hidden={hiddenFromFriends}
					onclick={toggleHiddenFromFriends}
					disabled={hidingBusy}
					title={hiddenFromFriends ? "Friends can't see this title in your library or reading activity. Click to show again." : "Hide this title from friends so they can't see you read or are reading it."}
				>
					<span>{hiddenFromFriends ? 'Hidden from friends' : 'Hide from friends'}</span>
				</button>
			{/if}
		</div>

		{#await data.chapters}
			<ul class="source-checks" aria-label="Sources">
				<li class="checking"><span class="spin" aria-hidden="true"></span> Checking sources…</li>
			</ul>
		{:then detail}
			{@const activeSource = detail?.title.source ?? data.source}
			{#await data.sourceChecks}
				{#if activeSource}
					<ul class="source-checks" aria-label="Sources">
						<li class="yes active pending"><span aria-hidden="true"><Icon name="check" size="1em" inline /></span> {mangaSources[activeSource]}</li>
						<li class="quiet"><span class="spin" aria-hidden="true"></span> Checking more…</li>
					</ul>
				{/if}
			{:then checks}
				{@const available = checks.filter(s => s.state === 'yes')}
				{@const unavailable = checks.filter(s => s.state === 'no')}
				{@const visible = showUnavailable || !available.length ? checks : available}
				{#if visible.length || unavailable.length}
					<ul class="source-checks" aria-label="Sources">
						{#each visible as s (s.source)}
							{#if s.state === 'yes'}
								<li class="yes" class:active={activeSource === s.source} oncontextmenu={e => openSourceMenu(e, s.source)}>
									<button type="button" class="source-btn" aria-current={activeSource === s.source ? 'true' : undefined}
										title="{activeSource === s.source ? s.name : `Switch to ${s.name}`}{s.chapters ? ` · ${s.chapters} ${s.chapters === 1 ? 'chapter' : 'chapters'}` : ''}"
										onclick={() => { if (activeSource !== s.source) void goto(link(s.source), { noScroll: true, keepFocus: true }); }}>
										<span aria-hidden="true"><Icon name="check" size="1em" inline /></span>{s.name}{#if s.chapters}<small class="ch-count">{s.chapters}</small>{/if}
									</button>
								</li>
							{:else}
								<li class="no" oncontextmenu={e => openSourceMenu(e, s.source)}>
									<span aria-hidden="true"><Icon name="x" size="1em" inline /></span> {s.name}
								</li>
							{/if}
						{/each}
						{#if available.length && unavailable.length}
							<li class="toggle">
								<button type="button" class="toggle-btn" onclick={() => (showUnavailable = !showUnavailable)}>
									{showUnavailable ? 'Hide unavailable' : `+${unavailable.length} unavailable`}
								</button>
							</li>
						{/if}
					</ul>
				{/if}
			{/await}
		{/await}

		{#if item?.genres.length || item?.tags?.length}
			{@const extraTags = (item.tags ?? []).filter(t => !item.genres.includes(t))}
			{@const shownTags = showAllSeriesTags ? extraTags : extraTags.slice(0, 8)}
			<ul class="genre-pills" aria-label="Genres and tags">
				{#each (item.genres ?? []).slice(0, 6) as genre (genre)}
					<li><a href={`/browse?cat=comics&genre=${encodeURIComponent(genre)}`}>{genre}</a></li>
				{/each}
				{#each shownTags as tag (tag)}
					<li class="tag-chip"><a href={`/browse?cat=comics&tags=${encodeURIComponent(tag)}`}>{mangaTagName(tag)}</a></li>
				{/each}
				{#if extraTags.length > 8}
					<li>
						<button type="button" class="tags-toggle-chip" onclick={() => (showAllSeriesTags = !showAllSeriesTags)}>
							{showAllSeriesTags ? 'Show fewer' : `+${extraTags.length - 8} more`}
						</button>
					</li>
				{/if}
			</ul>
		{/if}
	</TitleMasthead>
{/snippet}

<style>
	.series { margin: 0 auto 4rem; }
	.facts { display: block; color: var(--ink-soft); font-size: var(--text-md); line-height: 1.5; }
	.native-title { font-size: var(--text-sm); color: var(--ink-faint); max-width: 52ch; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.genre-pills { list-style: none; padding: 0; margin: 12px 0 0; display: flex; flex-wrap: wrap; gap: 6px; max-width: 66ch; }
	.tags-toggle-chip {
		display: inline-block;
		font: inherit;
		font-size: var(--text-xs);
		color: var(--ink-soft);
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: transparent;
		cursor: pointer;
	}
	.tags-toggle-chip:hover { color: var(--ink); border-color: var(--accent); }
	.genre-pills a {
		display: inline-block;
		font-size: var(--text-xs);
		color: var(--ink-soft);
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		text-decoration: none;
		transition: border-color 0.12s, color 0.12s;
	}
	.genre-pills a:hover { border-color: var(--accent); color: var(--ink); }
	.genre-pills li.tag-chip a { background: transparent; color: var(--ink-faint); }
	.genre-pills li.tag-chip a:hover { color: var(--ink); }
	.anime-link {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 10px 18px;
		font-size: var(--text-md);
		font-weight: 600;
		text-decoration: none;
	}
	.anime-link.is-hidden {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent);
	}
	.title-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 16px; }
	.title-actions :global(.btn) { border-radius: var(--radius-sm); }
	.btn-watch { display: inline-flex; align-items: center; gap: 8px; padding: 11px 22px; font-weight: 600; font-size: var(--text-md); }
	.btn-watch.checking, .btn-watch.unavailable {
		background: var(--surface);
		border: 1px solid var(--rule);
		color: var(--ink-soft);
		cursor: default;
	}

	/* Sources strip under Start reading — matches SourceChecks.svelte */
	.source-checks {
		list-style: none;
		padding: 0;
		margin: 12px 0 0;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		font-size: var(--text-sm);
	}
	.source-checks li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 11px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
	}
	.source-checks li.yes {
		color: var(--good);
		border-color: color-mix(in srgb, var(--good) 40%, var(--rule));
		background: color-mix(in srgb, var(--good) 8%, var(--surface));
		padding: 0;
	}
	.source-checks li.yes.active {
		border-color: color-mix(in srgb, var(--good) 75%, var(--rule));
		background: color-mix(in srgb, var(--good) 16%, var(--surface));
		font-weight: 600;
	}
	/* The source being shown while the others are still checked: a pill like the rest (not the button inside one). */
	.source-checks li.yes.pending { padding: 4px 11px; white-space: nowrap; }
	.source-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 11px;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
		border-radius: 999px;
	}
	.source-btn:hover { background: color-mix(in srgb, var(--good) 10%, transparent); }
	.ch-count {
		font-size: var(--text-2xs);
		font-variant-numeric: tabular-nums;
		opacity: 0.78;
		font-weight: 500;
	}
	.source-checks li.no { color: var(--ink-faint); opacity: 0.7; }
	.source-checks li.checking, .source-checks li.quiet { color: var(--ink-faint); }
	.source-checks li.toggle { padding: 0; border-style: dashed; background: transparent; }
	.toggle-btn {
		background: none;
		border: 0;
		color: var(--ink-faint);
		font: inherit;
		padding: 4px 10px;
		cursor: pointer;
		border-radius: 999px;
	}
	.toggle-btn:hover { color: var(--ink); }
	.spin {
		width: 11px;
		height: 11px;
		border: 1.5px solid var(--rule-firm);
		border-top-color: var(--accent);
		border-radius: 50%;
		animation: spin 0.75s linear infinite;
	}
	@keyframes spin { to { transform: rotate(360deg); } }

	/* Section tabs (Chapters | Details | Related) */
	.section-tabs {
		display: flex;
		gap: 4px;
		margin: 26px 0 20px;
		border-bottom: 1px solid var(--rule);
	}
	.section-tabs .tab {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 10px 16px;
		border: 0;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		font-weight: 500;
		cursor: pointer;
		transition: color 0.12s;
	}
	.section-tabs .tab:hover { color: var(--ink); }
	.section-tabs .tab.on { color: var(--ink); font-weight: 600; }
	.section-tabs .tab.on::after {
		content: '';
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: -1px;
		height: 2px;
		border-radius: 2px;
		background: var(--accent);
	}
	.tab-count {
		font-size: var(--text-2xs);
		font-variant-numeric: tabular-nums;
		padding: 1px 7px;
		border-radius: 999px;
		background: var(--surface-2, var(--surface));
		color: var(--ink-soft);
		font-weight: 500;
	}

	/* Chapters section */
	.chapter-section { margin: 0 0 36px; }
	.chapter-heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 14px;
	}
	.chapter-heading h2 { margin: 0; font-family: var(--display); font-size: var(--text-xl); font-weight: 600; }
	.chapter-heading h2 span { font-family: var(--body); font-size: var(--text-sm); color: var(--ink-faint); font-weight: 400; margin-left: 6px; }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.caret { font-size: var(--text-2xs); opacity: 0.7; }

	/* Pick chapter popover — single clean scroll list, no nested range scrollbox */
	.picker-wrap { position: relative; }
	.picker-panel {
		position: absolute;
		right: 0;
		top: calc(100% + 8px);
		z-index: 40;
		width: min(320px, calc(100vw - 2rem));
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 12px;
		box-shadow: 0 18px 42px rgb(0 0 0 / 0.45);
		padding: 10px;
		display: grid;
		gap: 8px;
	}
	.picker-panel input {
		width: 100%;
		padding: 9px 12px;
		border-radius: 8px;
		border: 1px solid var(--rule-firm);
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		box-sizing: border-box;
	}
	.picker-panel input:focus { outline: none; border-color: var(--accent); }
	.picker-list {
		list-style: none;
		padding: 0;
		margin: 0;
		max-height: 290px;
		overflow-y: auto;
		display: grid;
		gap: 2px;
	}
	.picker-list a {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 7px;
		color: var(--ink);
		text-decoration: none;
		font-size: var(--text-sm);
	}
	.picker-list a:hover { background: var(--accent-bg); color: var(--accent); }
	.picker-ch-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.badge { font-size: var(--text-2xs); font-weight: 600; flex-shrink: 0; }
	.badge.read { color: var(--good); }
	.badge.reading { color: var(--accent); }
	.picker-empty { padding: 12px 8px; text-align: center; color: var(--ink-soft); font-size: var(--text-sm); }

	/* Scrollable chapter tile grid */
	.chapter-scroll {
		max-height: 460px;
		overflow-y: auto;
		padding: 2px 6px 4px 2px;
		border-radius: 12px;
		scrollbar-gutter: stable;
	}
	.chapter-grid {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		align-items: stretch;
		gap: 8px;
	}
	.ch-item { position: relative; }
	.ch-dl {
		position: absolute;
		right: 6px;
		bottom: 6px;
		width: 24px;
		height: 24px;
		border-radius: 6px;
		display: grid;
		place-items: center;
		color: var(--ink-faint);
		background: color-mix(in srgb, var(--surface) 88%, transparent);
		border: 1px solid transparent;
		text-decoration: none;
		opacity: 0;
		transition: opacity 0.14s ease, color 0.14s ease, border-color 0.14s ease;
	}
	.ch-item:hover .ch-dl, .ch-dl:focus-visible { opacity: 1; }
	/* (A touch screen can't hover: it was there to be pressed, but not to be seen.) */
	@media (hover: none) { .ch-dl { opacity: 1; } }
	.ch-dl:hover { color: var(--accent); border-color: var(--accent); }
	.ch-tile {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 3px;
		height: 100%;
		min-height: 58px;
		box-sizing: border-box;
		padding: 9px 12px;
		border-radius: 10px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		text-decoration: none;
		transition: border-color 0.12s, background 0.12s, transform 0.12s;
	}
	.ch-tile:hover {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, var(--surface));
		transform: translateY(-1px);
	}
	.ch-tile.read { opacity: 0.62; }
	.ch-tile.read:hover { opacity: 1; }
	.ch-tile.in-progress {
		border-color: color-mix(in srgb, var(--accent) 60%, var(--rule));
		background: color-mix(in srgb, var(--accent) 10%, var(--surface));
	}
	.ch-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
	.ch-num {
		font-size: var(--text-sm);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.ch-sub {
		font-size: var(--text-2xs);
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.ch-state {
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.02em;
		padding: 1px 6px;
		border-radius: 4px;
		flex-shrink: 0;
		line-height: 1.35;
	}
	.ch-state.read {
		color: var(--good);
		background: color-mix(in srgb, var(--good) 14%, transparent);
	}
	.ch-state.reading {
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 16%, transparent);
	}

	/* Details tab */
	.details-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
		gap: 14px;
		margin-bottom: 36px;
	}
	.detail-card {
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: 12px;
		padding: 16px 18px;
	}
	.detail-card h3 {
		margin: 0 0 12px;
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--ink);
	}
	.detail-rows { margin: 0; display: grid; gap: 0; }
	.detail-rows > div {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
		padding: 8px 0;
		border-top: 1px solid var(--rule);
		font-size: var(--text-sm);
	}
	.detail-rows > div:first-child { border-top: 0; padding-top: 0; }
	.detail-rows dt { color: var(--ink-faint); flex-shrink: 0; }
	.detail-rows dd { margin: 0; color: var(--ink); font-weight: 500; text-align: right; }
	.tag-group { margin-bottom: 12px; }
	.tag-group:last-child { margin-bottom: 0; }
	.tag-heading { display: block; font-size: var(--text-xs); color: var(--ink-faint); margin-bottom: 7px; }
	.tag-pills { display: flex; flex-wrap: wrap; gap: 6px; }
	.tag-pill {
		display: inline-block;
		font-size: var(--text-xs);
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--sunk);
		color: var(--ink);
		text-decoration: none;
		transition: border-color 0.12s, color 0.12s;
	}
	.tag-pill:hover { border-color: var(--accent); color: var(--accent); }
	.tag-pill.subtle { color: var(--ink-soft); border-color: var(--rule); }
	.tag-pill.subtle:hover { color: var(--ink); border-color: var(--accent); }
	.ext-links { list-style: none; padding: 0; margin: 0; }
	.ext-links li { border-top: 1px solid var(--rule); }
	.ext-links li:first-child { border-top: 0; }
	.ext-links a {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 9px 2px;
		color: var(--ink);
		text-decoration: none;
		font-size: var(--text-sm);
		font-weight: 500;
	}
	.ext-links a:hover { color: var(--accent); }
	.ext-arrow { color: var(--accent); font-size: var(--text-sm); }

	/* Related & Recommendations tab */
	.related-section { display: grid; gap: 28px; margin-bottom: 36px; }
	.related-block h3 {
		margin: 0 0 14px;
		font-family: var(--display);
		font-size: var(--text-lg);
		font-weight: 600;
	}
	.poster-grid {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 16px;
	}
	.poster-card {
		display: flex;
		flex-direction: column;
		gap: 7px;
		color: var(--ink);
		text-decoration: none;
	}
	.poster-frame {
		position: relative;
		aspect-ratio: 2 / 3;
		border-radius: 10px;
		overflow: hidden;
		background: var(--surface);
		border: 1px solid var(--rule);
	}
	.poster-frame img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		transition: transform 0.2s ease;
	}
	.poster-card:hover .poster-frame img { transform: scale(1.03); }
	.poster-card:hover .poster-frame { border-color: var(--accent); }
	.poster-blank {
		width: 100%;
		height: 100%;
		display: grid;
		place-items: center;
		font-family: var(--display);
		font-size: 2rem;
		color: var(--ink-faint);
	}
	.poster-badge {
		position: absolute;
		top: 7px;
		left: 7px;
		padding: 2px 7px;
		border-radius: 5px;
		background: rgb(0 0 0 / 0.72);
		backdrop-filter: blur(6px);
		color: #fff;
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.03em;
		text-transform: uppercase;
	}
	.poster-title {
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.poster-card:hover .poster-title { color: var(--accent); }
	.poster-meta { font-size: var(--text-xs); color: var(--ink-faint); }

	@media (max-width: 720px) {
		.chapter-grid { grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); }
		.poster-grid { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 12px; }
		.picker-panel { left: 0; right: auto; }
	}

	/* Add to library: a status menu, like shows and anime. */
	.library-menu { position: relative; }
	.library-menu summary { list-style: none; cursor: pointer; }
	.library-menu summary::-webkit-details-marker { display: none; }
	.library-menu .caret { font-size: 0.7em; opacity: 0.7; margin-left: 2px; }
	.choices { position: absolute; z-index: 6; top: calc(100% + 6px); left: 0; min-width: 11rem; max-height: min(320px, calc(100dvh - 24px)); overflow-y: auto; display: grid; gap: 2px; padding: 6px; border: 1px solid var(--rule-firm); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow); }
	.choices.up { top: auto; bottom: calc(100% + 6px); }
	.choices.right { left: auto; right: 0; }
	.choices button { text-align: left; padding: 8px 12px; border-radius: 8px; color: inherit; font: inherit; font-size: var(--text-sm); background: none; border: 0; cursor: pointer; }
	.choices button:hover, .choices button:focus-visible { background: var(--accent-bg); color: var(--accent); }
	.choices button.on { color: var(--accent); font-weight: 600; }
	.choices hr { border: 0; border-top: 1px solid var(--rule); margin: 4px 6px; }
	.choices button.remove { color: var(--ink-soft); }

	/* Read up to. */
	.upto-panel { display: grid; gap: 10px; padding: 12px; width: 240px; }
	.upto-panel label { display: flex; align-items: center; gap: 10px; font-size: var(--text-sm); }
	.upto-panel input { flex: 1; min-width: 0; }
	.upto-panel p { margin: 0; font-size: var(--text-xs); line-height: 1.4; }
	.upto-said { font-size: var(--text-xs); align-self: center; }
</style>
