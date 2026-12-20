<script lang="ts">
	import { browser } from '$app/environment';
	import { onDestroy, onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { withBack } from '$lib/back';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import CommentsSection from '$lib/CommentsSection.svelte';
	import { canKeep, keepMangaChapter } from '$lib/phoneKeep.svelte';
	import { mangaHref, mangaSources, type MangaChapter, type MangaPage, type MangaSource } from '$lib/manga';

	let { title, year, scope, metaId, back, directReturn = false, cover, copyId, source, longStrip, chapterTitles = {}, reader }: {
		title: string; year?: number; scope?: string; metaId?: number; back: string; directReturn?: boolean; cover: Promise<string | undefined>; copyId: string; source: MangaSource; longStrip: boolean;
		chapterTitles?: Record<string, string>;
		reader: { chapter: MangaChapter; key: string; pages: MangaPage[]; start: number; previous?: string; next?: string;
			chapters: { id: string; label: string }[];
			alternatives: Promise<{ source: MangaSource; chapter: string }[]> };
	} = $props();

	let mode = $state<'strip' | 'paged' | 'double'>('paged');
	let rtl = $state(false);
	let fit = $state<'height' | 'width' | 'original'>('height');
	let bg = $state<'ink' | 'gray' | 'white'>('ink');
	let pageGap = $state(0);
	const preloadAhead = 6;
	let clickNav = $state<'click' | 'sides' | 'off'>('sides');
	let zoom = $state(100);
	let warmTint = $state(0);
	let autoScroll = $state(false);
	/** Auto-scroll's own time, in seconds: how long a page stays, and how long a long strip takes to move one screen. */
	const SECONDS = { least: 2, most: 90, usual: 12 };
	let pageSeconds = $state(SECONDS.usual);
	let stripSeconds = $state(SECONDS.usual);
	const autoSeconds = $derived(mode === 'strip' ? stripSeconds : pageSeconds);
	/** Where the side arrows go: beside the page, or nowhere when the page leaves no room (the bottom ones stay). */
	let arrows = $state<{ left: number | null; right: number | null }>({ left: null, right: null });
	let isFullscreen = $state(false);
	let panel = $state<'none' | 'settings' | 'controls' | 'chapters' | 'comments' | 'download' | 'report'>('none');
	let dlFormat = $state<'cbz' | 'zip' | 'longpng'>('cbz');
	let dlScope = $state<'current' | 'next5' | 'pick'>('current');
	let dlSelected = $state<string[]>([]);
	let dlMode = $state<'folder' | 'browser'>('folder');
	/** Phones: the tool rail folded away until asked for. */
	let railOpen = $state(false);
	let dlDir = $state('');
	let dlBusy = $state(false);
	let dlStatus = $state('');
	let dragging = $state(false);
	let dragMoved = false;
	let dragStart = { x: 0, y: 0, left: 0, top: 0 };
	let reportStatus = $state('');
	let chapterFilter = $state('');
	let current = $state(0);
	let ready = $state(false);
	let failed = $state<number[]>([]);
	let retries = $state<Record<number, number>>({});
	let scroller = $state<HTMLElement>();
	let content = $state<HTMLElement>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let done = false;
	let observing = false;
	let touch: { x: number; y: number } | undefined;
	let swiped = 0;
	let savedCover = $state<string>();
	let savedNote = $state(false);

	const href = (s?: MangaSource, chapter?: string) => withBack(mangaHref(title, year, s, chapter, scope, metaId), back);
	const exitHref = $derived(directReturn ? back : href(source));
	const autoScrollLabel = $derived(mode === 'strip' ? `One screen every ${stripSeconds} s` : `Next page every ${pageSeconds} s`);
	async function openDownloadPanel() {
		if (panel === 'download') { panel = 'none'; return; }
		panel = 'download';
		dlStatus = '';
		if (!dlSelected.length) dlSelected = [reader.chapter.id];
		if (!dlDir) {
			try {
				const r = await fetch('/api/manga/download?defaultDir=1');
				if (r.ok) dlDir = ((await r.json()) as { dir?: string }).dir ?? '';
			} catch {}
		}
	}
	function resolvedDownloadChapters(): string[] {
		if (dlScope === 'current') return [reader.chapter.id];
		if (dlScope === 'next5') {
			const idx = reader.chapters.findIndex((c) => c.id === reader.chapter.id);
			if (idx < 0) return [reader.chapter.id];
			return reader.chapters.slice(idx, idx + 5).map((c) => c.id);
		}
		return dlSelected.length ? dlSelected : [reader.chapter.id];
	}
	async function stitchChapterToPng(): Promise<Blob | null> {
		const imgs: HTMLImageElement[] = [];
		for (const p of reader.pages) {
			const im = await new Promise<HTMLImageElement | null>((resolve) => {
				const el = new Image();
				el.crossOrigin = 'anonymous';
				el.onload = () => resolve(el);
				el.onerror = () => resolve(null);
				el.src = p.url;
			});
			if (im && im.naturalWidth > 0 && im.naturalHeight > 0) imgs.push(im);
		}
		if (!imgs.length) return null;
		const maxW = Math.min(1200, Math.max(...imgs.map((i) => i.naturalWidth)));
		const heights = imgs.map((i) => Math.round((i.naturalHeight * maxW) / i.naturalWidth));
		const totalH = heights.reduce((a, b) => a + b, 0);
		// Canvas max height safety (~32000px in Chromium)
		const scale = totalH > 30000 ? 30000 / totalH : 1;
		const cw = Math.max(1, Math.round(maxW * scale));
		const ch = Math.max(1, Math.round(totalH * scale));
		const canvas = document.createElement('canvas');
		canvas.width = cw;
		canvas.height = ch;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		let y = 0;
		for (let i = 0; i < imgs.length; i++) {
			const h = Math.round(heights[i] * scale);
			ctx.drawImage(imgs[i], 0, y, cw, h);
			y += h;
		}
		return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
	}
	async function runDownload() {
		if (dlBusy) return;
		const chapters = resolvedDownloadChapters();
		dlBusy = true;
		dlStatus = dlFormat === 'longpng'
			? `Stitching ${reader.pages.length} pages into one image…`
			: `Preparing ${chapters.length === 1 ? 'chapter' : `${chapters.length} chapters`}…`;
		try {
			if (dlFormat === 'longpng') {
				const blob = await stitchChapterToPng();
				if (!blob) { dlStatus = 'Could not stitch chapter images.'; return; }
				const safeName = `${title} - ${reader.chapter.label}`.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim() + '.png';
				if (dlMode === 'folder') {
					const buf = await blob.arrayBuffer();
					const bytes = new Uint8Array(buf);
					let bin = '';
					for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
					const res = await fetch('/api/manga/download', {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ rawFilename: safeName, rawBase64: btoa(bin), saveDir: dlDir })
					});
					if (!res.ok) { dlStatus = 'Could not save image to folder.'; return; }
					const out = (await res.json()) as { savedPath?: string };
					dlStatus = `Saved long image to ${out.savedPath ?? dlDir}`;
				} else {
					const url = URL.createObjectURL(blob);
					const a = document.createElement('a');
					a.href = url;
					a.download = safeName;
					document.body.appendChild(a);
					a.click();
					a.remove();
					setTimeout(() => URL.revokeObjectURL(url), 10_000);
					dlStatus = `Downloaded ${safeName}`;
				}
				return;
			}
			if (dlMode === 'folder') {
				const res = await fetch('/api/manga/download', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ title, source, chapters, format: dlFormat, saveDir: dlDir, year, edition: scope, metaId })
				});
				if (!res.ok) { dlStatus = 'Download failed — pages unavailable.'; return; }
				const out = (await res.json()) as { savedPath?: string; pageCount?: number };
				dlStatus = `Saved ${out.pageCount ?? 0} pages to ${out.savedPath ?? dlDir}`;
			} else {
				const qs = new URLSearchParams({
					title,
					source,
					chapters: chapters.join(','),
					format: dlFormat,
					...(year ? { year: String(year) } : {}),
					...(scope ? { edition: scope } : {}),
					...(metaId ? { meta: String(metaId) } : {})
				});
				const res = await fetch(`/api/manga/download?${qs}`);
				if (!res.ok) { dlStatus = 'Download failed — pages unavailable.'; return; }
				const blob = await res.blob();
				const cd = res.headers.get('content-disposition') || '';
				const m = cd.match(/filename="([^"]+)"/i);
				const filename = m?.[1] || `${title} - ${reader.chapter.label}.${dlFormat}`;
				const url = URL.createObjectURL(blob);
				const a = document.createElement('a');
				a.href = url;
				a.download = filename;
				document.body.appendChild(a);
				a.click();
				a.remove();
				setTimeout(() => URL.revokeObjectURL(url), 10_000);
				dlStatus = `Downloaded ${filename}`;
			}
		} catch {
			dlStatus = 'Download failed.';
		} finally {
			dlBusy = false;
		}
	}
	function toggleFullscreen() {
		if (typeof document === 'undefined') return;
		if (document.fullscreenElement) {
			void document.exitFullscreen().catch(() => {});
			isFullscreen = false;
		} else {
			void document.documentElement.requestFullscreen().catch(() => {});
			isFullscreen = true;
		}
	}
	function onWheelStage(event: WheelEvent) {
		if (panel !== 'none') return;
		// Plain scroll wheel always scrolls cleanly; Ctrl + scroll zooms smoothly at the cursor up to 500%.
		if (!event.ctrlKey) return;
		if (!scroller) return;
		event.preventDefault();
		const oldZoom = zoom;
		const step = oldZoom >= 250 ? 25 : 15;
		const delta = event.deltaY < 0 ? step : -step;
		const nextZoom = Math.max(100, Math.min(500, Math.round((oldZoom + delta) / 5) * 5));
		if (nextZoom === oldZoom) return;
		const rect = scroller.getBoundingClientRect();
		const cx = event.clientX - rect.left;
		const cy = event.clientY - rect.top;
		const ratio = nextZoom / oldZoom;
		const targetLeft = (scroller.scrollLeft + cx) * ratio - cx;
		const targetTop = (scroller.scrollTop + cy) * ratio - cy;
		setZoom(nextZoom);
		void tick().then(() => {
			if (!scroller) return;
			scroller.scrollLeft = Math.max(0, targetLeft);
			scroller.scrollTop = Math.max(0, targetTop);
		});
	}
	$effect(() => {
		const el = scroller;
		if (!el) return;
		el.addEventListener('wheel', onWheelStage, { passive: false });
		return () => el.removeEventListener('wheel', onWheelStage);
	});
	function onStagePointerDown(event: PointerEvent) {
		if (zoom <= 100 || event.button !== 0 || !scroller) return;
		event.preventDefault();
		dragging = true;
		dragMoved = false;
		dragStart = { x: event.clientX, y: event.clientY, left: scroller.scrollLeft, top: scroller.scrollTop };
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
	}
	function onStagePointerMove(event: PointerEvent) {
		if (!dragging || !scroller) return;
		const dx = event.clientX - dragStart.x;
		const dy = event.clientY - dragStart.y;
		if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragMoved = true;
		scroller.scrollLeft = dragStart.left - dx;
		scroller.scrollTop = dragStart.top - dy;
	}
	function onStagePointerUp() {
		if (!dragging) return;
		dragging = false;
		if (dragMoved) setTimeout(() => { dragMoved = false; }, 60);
	}
	$effect(() => { void cover.then(value => savedCover = value); });

	const chapterSub = $derived(
		reader.chapter.number !== null && chapterTitles[String(reader.chapter.number)]
			? chapterTitles[String(reader.chapter.number)]
			: ''
	);

	const filteredChapters = $derived.by(() => {
		const q = chapterFilter.trim().toLowerCase();
		const list = [...reader.chapters].reverse();
		if (!q) return list.slice(0, 200);
		return list.filter(c => c.label.toLowerCase().includes(q)).slice(0, 200);
	});

	function save() {
		clearTimeout(timer);
		timer = undefined;
		void fetch('/api/manga', {
			method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ title, year, scope, metaId, cover: savedCover, label: reader.chapter.label, pageCount: reader.pages.length,
				chapter: reader.key, source, edition: copyId, page: current, finished: done })
		}).then(r => { if (r.ok) savedNote = true; }).catch(() => {});
	}

	function update(index: number) {
		if (current === index) return;
		current = index;
		clearTimeout(timer);
		timer = setTimeout(save, 350);
	}

	function stripPosition(index: number) {
		const page = content?.querySelector('[data-page="' + index + '"]');
		if (page && scroller) {
			const top = (page as HTMLElement).offsetTop - 56;
			scroller.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
		}
	}

	async function switchMode(next: 'strip' | 'paged' | 'double') {
		if (mode === next) return;
		observing = false;
		mode = next;
		try { localStorage.setItem('catalog-manga-mode', mode); } catch {}
		await tick();
		if (mode === 'strip') stripPosition(current);
		else scroller?.scrollTo({ top: 0, behavior: 'instant' });
		observing = true;
	}

	function setDirection(direction: string) {
		rtl = direction === 'rtl';
		try { localStorage.setItem('catalog-manga-rtl', rtl ? '1' : '0'); } catch {}
	}

	function setFit(value: 'height' | 'width' | 'original') {
		fit = value;
		try { localStorage.setItem('catalog-manga-fit', fit); } catch {}
	}

	function setBg(value: 'ink' | 'gray' | 'white') {
		bg = value;
		try { localStorage.setItem('catalog-manga-bg', bg); } catch {}
	}

	function setPageGap(value: number) {
		pageGap = Math.max(0, Math.min(48, Math.round(value)));
		try { localStorage.setItem('catalog-manga-gap', String(pageGap)); } catch {}
	}

	function setClickNav(value: 'click' | 'sides' | 'off') {
		clickNav = value;
		try { localStorage.setItem('catalog-manga-click-nav', clickNav); } catch {}
	}

	function setZoom(value: number) {
		zoom = Math.max(100, Math.min(500, Math.round(value / 5) * 5));
		try { localStorage.setItem('catalog-manga-zoom', String(zoom)); } catch {}
	}

	function setWarmTint(value: number) {
		warmTint = Math.max(0, Math.min(60, Math.round(value)));
		try { localStorage.setItem('catalog-manga-warm', String(warmTint)); } catch {}
	}

	function setAutoSeconds(value: number) {
		if (!Number.isFinite(value)) return;
		const seconds = Math.max(SECONDS.least, Math.min(SECONDS.most, Math.round(value)));
		if (mode === 'strip') stripSeconds = seconds;
		else pageSeconds = seconds;
		try { localStorage.setItem(mode === 'strip' ? 'catalog-manga-strip-seconds' : 'catalog-manga-page-seconds', String(seconds)); } catch {}
	}
	/** One press of − or +: a second at a time, five once it's long. */
	const nudgeSeconds = (way: 1 | -1) => setAutoSeconds(autoSeconds + way * (autoSeconds + way > 20 ? 5 : 1));

	function resetReaderSettings() {
		void switchMode('paged');
		setDirection('ltr');
		setFit('height');
		setBg('ink');
		setPageGap(0);
		setClickNav('sides');
		setZoom(100);
		setWarmTint(0);
		autoScroll = false;
		pageSeconds = stripSeconds = SECONDS.usual;
		try {
			localStorage.removeItem('catalog-manga-strip-seconds');
			localStorage.removeItem('catalog-manga-page-seconds');
		} catch {}
	}

	async function sendReport(scopeKind: 'page' | 'chapter') {
		reportStatus = 'Sending…';
		try {
			const res = await fetch('/api/online/report', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					explicit: true,
					kind: 'error',
					title: `${title} — ${reader.chapter.label}`,
					details: {
						page: '/manga',
						error: scopeKind === 'page'
							? `Manga page ${current + 1} issue (${reader.chapter.label})`
							: `Manga chapter issue (${reader.chapter.label})`,
						source: mangaSources[source],
						chapter: reader.chapter.label,
						pageNumber: current + 1,
						pageCount: reader.pages.length
					}
				})
			});
			const data = await res.json().catch(() => null);
			reportStatus = res.ok && data?.ok ? 'Report sent — thank you.' : (data?.error || 'Could not send report right now.');
		} catch {
			reportStatus = 'Could not send report right now.';
		}
	}

	function jump(index: number) {
		const clamped = Math.max(0, Math.min(reader.pages.length - 1, index));
		update(clamped);
		if (mode === 'strip') stripPosition(clamped);
		else scroller?.scrollTo({ top: 0, behavior: 'instant' });
	}

	function nextChapter() {
		done = true;
		save();
		void goto(href(source, reader.next));
	}

	function move(offset: number) {
		const step = mode === 'double' ? offset * 2 : offset;
		const target = current + step;
		if (target >= reader.pages.length) return nextChapter();
		if (target < 0) {
			if (current > 0) return jump(0);
			if (reader.previous) void goto(href(source, reader.previous));
			return;
		}
		jump(target);
	}

	function keyboard(event: KeyboardEvent) {
		if (event.key === 'F11') {
			event.preventDefault();
			toggleFullscreen();
			return;
		}
		if (event.key === 'Escape' || (event.key === 'Backspace' && !(event.target instanceof HTMLElement && event.target.closest('input,textarea,[contenteditable]')))) {
			if (panel !== 'none') { panel = 'none'; return; }
			if (isFullscreen) { toggleFullscreen(); return; }
			if (autoScroll) { autoScroll = false; return; }
			void goto(exitHref);
			return;
		}
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
			(event.target instanceof HTMLElement && event.target.closest('input,select,textarea,button:not(.sheet),a,[contenteditable]'))) return;
		const k = event.key;
		// A TV remote has no wheel: up and down scroll a long strip most of a screen at a time.
		if (mode === 'strip' && scroller && (k === 'ArrowDown' || k === 'ArrowUp') && document.documentElement.classList.contains('tv')) {
			event.preventDefault();
			scroller.scrollBy({ top: (k === 'ArrowDown' ? 1 : -1) * scroller.clientHeight * 0.8, behavior: 'smooth' });
			return;
		}
		if (k === 'f' || k === 'F') { event.preventDefault(); toggleFullscreen(); return; }
		if (k === '+' || k === '=') { event.preventDefault(); setZoom(zoom + 15); return; }
		if (k === '-' || k === '_') { event.preventDefault(); setZoom(zoom - 10); return; }
		if (k === '0') { event.preventDefault(); setZoom(100); return; }
		if (k === 's' || k === 'S') { event.preventDefault(); autoScroll = !autoScroll; return; }
		const offset =
			k === 'ArrowLeft' || k === 'a' || k === 'A' ? (rtl ? 1 : -1)
			: k === 'ArrowRight' || k === 'd' || k === 'D' ? (rtl ? -1 : 1)
			: k === ' ' ? (event.shiftKey ? -1 : 1)
			: mode !== 'strip' && k === 'PageDown' ? 1
			: mode !== 'strip' && k === 'PageUp' ? -1
			: 0;
		if (offset) { event.preventDefault(); move(offset); }
	}

	function clickedPage(event: MouseEvent) {
		const missing = (event.target as HTMLElement | null)?.closest?.('.missing');
		if (missing) {
			const at = Number(missing.getAttribute('data-retry-index'));
			if (Number.isInteger(at)) retryPage(at);
			return;
		}
		if (panel !== 'none') { panel = 'none'; return; }
		if (dragMoved || zoom > 100) return;
		if (Date.now() - swiped < 450) return;
		if (clickNav === 'off') return;
		if (event.detail === 0 || clickNav === 'click') return move(1);
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const left = event.clientX < box.left + box.width * 0.42;
		const right = event.clientX > box.left + box.width * 0.58;
		if (left) move(rtl ? 1 : -1);
		else if (right) move(rtl ? -1 : 1);
	}

	function rightClickedPage(event: MouseEvent) {
		if (clickNav !== 'click') return;
		event.preventDefault();
		if (panel !== 'none') { panel = 'none'; return; }
		move(-1);
	}

	function touchStart(event: TouchEvent) {
		const first = event.touches[0];
		touch = first ? { x: first.clientX, y: first.clientY } : undefined;
	}

	function touchEnd(event: TouchEvent) {
		const first = event.changedTouches[0];
		if (!touch || !first) return;
		const dx = first.clientX - touch.x;
		const dy = first.clientY - touch.y;
		touch = undefined;
		if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
		swiped = Date.now();
		move(dx < 0 ? (rtl ? -1 : 1) : (rtl ? 1 : -1));
	}

	function visiblePage() {
		if (mode !== 'strip' || !observing || !content) return;
		const line = window.innerHeight * 0.35;
		for (const element of content.querySelectorAll<HTMLElement>('[data-page]')) {
			const box = element.getBoundingClientRect();
			if (box.bottom >= line) {
				update(Number(element.dataset.page));
				break;
			}
		}
	}

	function lost(index: number) {
		if (!failed.includes(index)) failed.push(index);
	}
	function retryPage(index: number) {
		retries[index] = (retries[index] ?? 0) + 1;
		failed = failed.filter((i) => i !== index);
	}
	const pageUrl = (url: string, index: number) => retries[index] ? `${url}${url.includes('?') ? '&' : '?'}retry=${retries[index]}` : url;

	onMount(() => {
		current = reader.start;
		mode = 'paged';
		try {
			const saved = localStorage.getItem('catalog-manga-mode');
			if (saved === 'strip' || saved === 'paged' || saved === 'double') mode = saved;
			rtl = localStorage.getItem('catalog-manga-rtl') === '1';
			const savedFit = localStorage.getItem('catalog-manga-fit');
			if (savedFit === 'width' || savedFit === 'height' || savedFit === 'original') fit = savedFit;
			const savedBg = localStorage.getItem('catalog-manga-bg');
			if (savedBg === 'ink' || savedBg === 'gray' || savedBg === 'white') bg = savedBg;
			const savedGap = Number(localStorage.getItem('catalog-manga-gap'));
			if (Number.isFinite(savedGap) && savedGap >= 0 && savedGap <= 48) pageGap = savedGap;
			const savedClickNav = localStorage.getItem('catalog-manga-click-nav');
			if (savedClickNav === 'click' || savedClickNav === 'sides' || savedClickNav === 'off') clickNav = savedClickNav;
			const savedWarm = Number(localStorage.getItem('catalog-manga-warm'));
			if (Number.isFinite(savedWarm) && savedWarm >= 0 && savedWarm <= 60) warmTint = savedWarm;
			const savedSeconds = (key: string) => {
				const seconds = Number(localStorage.getItem(key));
				return seconds >= SECONDS.least && seconds <= SECONDS.most ? seconds : SECONDS.usual;
			};
			pageSeconds = savedSeconds('catalog-manga-page-seconds');
			stripSeconds = savedSeconds('catalog-manga-strip-seconds');
		} catch {}
		void longStrip;
		ready = true;
		void tick().then(() => {
			if (mode === 'strip' && current) stripPosition(current);
			observing = true;
		});
		save();
		const flush = () => { if (timer) save(); };
		window.addEventListener('pagehide', flush);
		return () => { flush(); window.removeEventListener('pagehide', flush); };
	});

	onDestroy(() => {
		// onDestroy also runs when the page is first built on the server, where this can't be sent:
		// until 2026-12-10 opening a chapter's link straight (refresh, phone, TV) was a 500 error.
		if (!browser) return;
		void fetch('/api/online', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'stopped' }),
			keepalive: true
		}).catch(() => {});
	});

	function preloadUrls(urls: string[], signal: AbortSignal) {
		const seen = new Set<string>();
		const queue = urls.filter((u) => u && !seen.has(u) && Boolean(seen.add(u)));
		let idx = 0;
		const pump = () => {
			if (signal.aborted || idx >= queue.length) return;
			const url = queue[idx++];
			const img = new Image();
			img.referrerPolicy = 'no-referrer';
			img.onload = img.onerror = pump;
			img.src = url;
		};
		for (let i = 0; i < Math.min(6, queue.length); i++) pump();
	}

	// Preload the entire current chapter (prioritizing pages immediately ahead of the current page).
	$effect(() => {
		if (!ready) return;
		const controller = new AbortController();
		const ahead = reader.pages.slice(current + 1, current + 1 + preloadAhead).map((p) => p.url);
		for (const url of ahead) {
			const image = new Image();
			image.referrerPolicy = 'no-referrer';
			image.src = url;
		}
		const rest = [
			...reader.pages.slice(current + 1 + preloadAhead).map((p) => p.url),
			...reader.pages.slice(0, current).reverse().map((p) => p.url)
		];
		const timerId = setTimeout(() => {
			if (!controller.signal.aborted) preloadUrls(rest, controller.signal);
		}, 50);
		return () => {
			clearTimeout(timerId);
			controller.abort();
		};
	});

	// Preload BOTH next and previous chapters (server-side page list + full chapter images) so chapter flips are instant.
	$effect(() => {
		if (!ready || (!reader.next && !reader.previous)) return;
		const controller = new AbortController();
		const fetchChapter = async (chapId: string, limit?: number) => {
			const args = new URLSearchParams({ title, source, chapter: chapId });
			if (year) args.set('year', String(year));
			if (scope) args.set('edition', scope);
			if (metaId) args.set('meta', String(metaId));
			const result = await fetch('/api/manga?' + args, { signal: controller.signal }).catch(() => null);
			if (!result?.ok || controller.signal.aborted) return;
			const data = (await result.json()) as { firstPage?: string; pages?: string[] };
			const list = data.pages?.length ? data.pages : data.firstPage ? [data.firstPage] : [];
			preloadUrls(limit ? list.slice(0, limit) : list, controller.signal);
		};
		const timerId = setTimeout(() => {
			if (controller.signal.aborted) return;
			if (reader.next) void fetchChapter(reader.next);
			if (reader.previous) void fetchChapter(reader.previous, 8);
		}, 350);
		return () => {
			clearTimeout(timerId);
			controller.abort();
		};
	});
	// Comix-style auto-scroll: smooth scroll in strip mode, timed page turns in single/double page mode.
	$effect(() => {
		if (!ready || !autoScroll || panel !== 'none') return;
		if (mode === 'strip') {
			let raf = 0;
			let last = performance.now();
			const seconds = stripSeconds;
			// (Kept here in fractions: the strip itself only moves in whole pixels, so a slow one stood still.)
			let at = scroller?.scrollTop ?? 0;
			const step = (now: number) => {
				const dt = Math.min(0.1, (now - last) / 1000);
				last = now;
				if (scroller) {
					// Scrolled by hand meanwhile: on from there.
					if (Math.abs(scroller.scrollTop - at) > 3) at = scroller.scrollTop;
					const maxScroll = scroller.scrollHeight - scroller.clientHeight;
					if (scroller.scrollTop >= maxScroll - 2) {
						autoScroll = false;
						return;
					}
					at += (scroller.clientHeight / seconds) * dt;
					scroller.scrollTop = at;
				}
				raf = requestAnimationFrame(step);
			};
			raf = requestAnimationFrame(step);
			return () => cancelAnimationFrame(raf);
		} else {
			// (From each page on its own, so one turned by hand gets its full time too.)
			const page = current;
			const id = setTimeout(() => {
				if (page >= reader.pages.length - 1) autoScroll = false;
				else move(1);
			}, pageSeconds * 1000);
			return () => clearTimeout(id);
		}
	});

	/** The side arrows stand beside the page, never on it (a wide spread had them over its panels). */
	$effect(() => {
		if (!ready || !content || clickNav !== 'sides' || zoom > 100) {
			arrows = { left: null, right: null };
			return;
		}
		void [mode, fit, zoom];
		const page = content.querySelector(mode === 'strip' ? `[data-page="${current}"]` : '.sheet');
		const WIDE = 46;
		const GAP = 14;
		const place = () => {
			const shown = [...(page?.querySelectorAll('img') ?? [])].map((img) => img.getBoundingClientRect()).filter((box) => box.width > 1);
			if (!shown.length) return;
			const left = Math.min(...shown.map((box) => box.left)) - GAP - WIDE;
			// (The tools are down the right side of the window.)
			const right = window.innerWidth - Math.max(...shown.map((box) => box.right)) - GAP - WIDE;
			arrows = { left: left >= 8 ? left : null, right: right >= 60 ? right : null };
		};
		const sizes = new ResizeObserver(place);
		for (const img of page?.querySelectorAll('img') ?? []) sizes.observe(img);
		window.addEventListener('resize', place);
		place();
		return () => {
			sizes.disconnect();
			window.removeEventListener('resize', place);
		};
	});
</script>

<svelte:window onkeydown={keyboard} />

{#snippet art(page: MangaPage, index: number, loading: 'eager' | 'lazy')}
	{#if failed.includes(index)}
		<span class="missing" data-retry-index={index}>
			<span>Page {index + 1} unavailable</span>
			<span class="missing-try">Try again</span>
		</span>
	{:else}
		<img src={pageUrl(page.url, index)} alt={'Page ' + (index + 1)} width={page.width} height={page.height}
			draggable="false"
			class:unmeasured={!page.width} {loading}
			decoding={index <= current + 3 ? 'sync' : 'async'}
			fetchpriority={index === current ? 'high' : index <= current + 2 ? 'auto' : 'low'}
			referrerpolicy="no-referrer"
			onload={(event) => event.currentTarget.classList.remove('unmeasured')} onerror={() => lost(index)} />
	{/if}
{/snippet}

<!-- data-tv-reader: on a TV the remote's left/right turn pages, up/down scroll a long strip (src/lib/tv.ts). -->
<div data-tv-reader={panel === 'none' ? (mode === 'strip' ? 'strip' : 'pages') : 'panel'} class="immersive bg-{bg}" class:fullscreen={isFullscreen} class:paged-lock={mode !== 'strip' && fit === 'height' && zoom <= 100} class:fit-width={fit === 'width'} class:fit-original={fit === 'original'} class:zoomed={zoom > 100} class:dragging={dragging} style:--page-gap="{pageGap}px" style:--reader-zoom="{zoom}%" style:--reader-zoom-scale={zoom / 100}>
	<!-- Floating minimal top bar (OniSaga-inspired) -->
	<header class="top-bar">
		<a class="back-link" href={exitHref} title={directReturn ? 'Back' : 'Back to series'}>
			<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
			<span class="series-name" data-no-translate>{title}</span>
			{#if chapterSub}<span class="ch-sub">· {chapterSub}</span>{/if}
		</a>

		<div class="chapter-pill">
			{#if reader.previous}
				<a href={href(source, reader.previous)} class="pill-step" aria-label="Previous chapter" title="Previous chapter">‹</a>
			{:else}
				<span class="pill-step disabled" aria-hidden="true">‹</span>
			{/if}
			<button type="button" class="pill-center" aria-expanded={panel === 'chapters'} onclick={() => (panel = panel === 'chapters' ? 'none' : 'chapters')}>
				<span>{reader.chapter.label}</span>
				<span class="caret" aria-hidden="true">▾</span>
			</button>
			{#if reader.next}
				<a href={href(source, reader.next)} class="pill-step" aria-label="Next chapter" title="Next chapter">›</a>
			{:else}
				<span class="pill-step disabled" aria-hidden="true">›</span>
			{/if}
		</div>

		<div class="top-status">
			{#if savedNote}<span class="saved-dot" aria-hidden="true"></span><span>Saved</span>{/if}
		</div>
	</header>

	<!-- Floating vertical icon rail on the right edge -->
	<aside class="side-rail" class:open={railOpen} aria-label="Reader tools">
		<!-- Phones: the tools fold into this one button, so they don't cover the page. -->
		<button type="button" class="rail-btn rail-toggle" aria-expanded={railOpen} aria-label={railOpen ? 'Hide reader tools' : 'Reader tools'} title="Reader tools" onclick={() => (railOpen = !railOpen)}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
				{#if railOpen}<path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z"/>{:else}<circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/>{/if}
			</svg>
		</button>
		<button type="button" class="rail-btn" class:active={panel === 'chapters'} title="Chapters" aria-label="Chapters"
			onclick={() => (panel = panel === 'chapters' ? 'none' : 'chapters')}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>
			</svg>
		</button>
		<button type="button" class="rail-btn" class:active={panel === 'settings'} title="Reader settings" aria-label="Reader settings"
			onclick={() => (panel = panel === 'settings' ? 'none' : 'settings')}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/>
				<line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/>
				<line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/>
				<line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>
			</svg>
		</button>
		<button type="button" class="rail-btn" class:active={panel === 'controls'} title="Controls" aria-label="Reader controls"
			onclick={() => (panel = panel === 'controls' ? 'none' : 'controls')}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<rect x="6" y="2" width="12" height="20" rx="6"/><line x1="12" y1="6" x2="12" y2="10"/>
			</svg>
		</button>
		<button type="button" class="rail-btn" title={mode === 'strip' ? 'Switch to single page' : 'Switch to long strip'} aria-label="Toggle layout"
			onclick={() => void switchMode(mode === 'strip' ? 'paged' : 'strip')}>
			{#if mode === 'strip'}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/></svg>
			{:else}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="8" rx="1.5"/><rect x="6" y="14" width="12" height="8" rx="1.5"/></svg>
			{/if}
		</button>
		<button type="button" class="rail-btn" class:active={autoScroll} title={autoScroll ? 'Pause auto-scroll (S)' : 'Auto-scroll (S)'} aria-label="Toggle auto-scroll"
			onclick={() => (autoScroll = !autoScroll)}>
			{#if autoScroll}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
			{:else}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>
			{/if}
		</button>
		<button type="button" class="rail-btn" class:active={isFullscreen} title={isFullscreen ? 'Exit fullscreen (F11)' : 'Fullscreen (F11)'} aria-label="Toggle fullscreen"
			onclick={toggleFullscreen}>
			{#if isFullscreen}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
			{:else}
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
			{/if}
		</button>
		<button type="button" class="rail-btn" class:active={panel === 'download'} title="Download chapters" aria-label="Download chapters"
			onclick={openDownloadPanel}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
		</button>
		<button type="button" class="rail-btn" class:active={panel === 'comments'} title="Chapter comments" aria-label="Chapter comments"
			onclick={() => (panel = panel === 'comments' ? 'none' : 'comments')}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
		</button>
		<button type="button" class="rail-btn" class:active={panel === 'report'} title="Report a problem" aria-label="Report a problem"
			onclick={() => { reportStatus = ''; panel = panel === 'report' ? 'none' : 'report'; }}>
			<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
			</svg>
		</button>
	</aside>

	<!-- Floating side drawers for Contents, Settings, or Report -->
	{#if panel === 'chapters'}
		<div class="drawer" role="dialog" aria-label="Contents">
			<div class="drawer-head">
				<strong>Contents</strong>
				<button type="button" class="drawer-close" aria-label="Close" onclick={() => (panel = 'none')}>×</button>
			</div>
			<div class="setting-row">
				<span>Source</span>
				{#await reader.alternatives}
					<span class="source-status" role="status">{mangaSources[source]} · Checking…</span>
				{:then alternatives}
					<SelectMenu value={source} ariaLabel="Reading source" fullWidth options={[{ value: source, label: mangaSources[source] },
						...alternatives.map(copy => ({ value: copy.source, label: mangaSources[copy.source] }))]} onchange={(value) => {
						const picked = alternatives.find(copy => copy.source === value);
						if (picked) void goto(href(picked.source, picked.chapter));
					}} />
				{/await}
			</div>
			<span class="drawer-subhead">Chapters · {reader.chapters.length}</span>
			<input type="search" class="drawer-search" bind:value={chapterFilter} placeholder="Search chapters…" aria-label="Search chapters" />
			<ul class="drawer-list">
				{#each filteredChapters as ch (ch.id)}
					<li>
						<a href={href(source, ch.id)} class:current={ch.id === reader.chapter.id} onclick={() => (panel = 'none')}>
							<span>{ch.label}</span>
							{#if ch.id === reader.chapter.id}
								<small class="ch-progress">page {current + 1} of {reader.pages.length}</small>
							{/if}
						</a>
					</li>
				{/each}
			</ul>
		</div>
	{:else if panel === 'settings'}
		<div class="drawer settings-drawer" role="dialog" aria-label="Reader settings">
			<div class="drawer-head">
				<strong>Reader settings</strong>
				<button type="button" class="drawer-close" aria-label="Close" onclick={() => (panel = 'none')}>×</button>
			</div>
			<div class="setting-row">
				<span>Layout</span>
				<div class="seg-btns">
					<button type="button" class:on={mode === 'strip'} onclick={() => void switchMode('strip')}>Long strip</button>
					<button type="button" class:on={mode === 'paged'} onclick={() => void switchMode('paged')}>Single page</button>
					<button type="button" class:on={mode === 'double'} onclick={() => void switchMode('double')}>Double page</button>
				</div>
			</div>
			<div class="setting-row">
				<span>Reading direction</span>
				<div class="seg-btns two">
					<button type="button" class:on={!rtl} onclick={() => setDirection('ltr')}>Left to right</button>
					<button type="button" class:on={rtl} onclick={() => setDirection('rtl')}>Right to left</button>
				</div>
			</div>
			<div class="setting-row">
				<span>Fit</span>
				<div class="seg-btns">
					<button type="button" class:on={fit === 'width'} onclick={() => setFit('width')}>Width</button>
					<button type="button" class:on={fit === 'height'} onclick={() => setFit('height')}>Height</button>
					<button type="button" class:on={fit === 'original'} onclick={() => setFit('original')}>Original</button>
				</div>
			</div>
			<div class="setting-row">
				<span>Background</span>
				<div class="seg-btns">
					<button type="button" class:on={bg === 'ink'} onclick={() => setBg('ink')}>Ink</button>
					<button type="button" class:on={bg === 'gray'} onclick={() => setBg('gray')}>Gray</button>
					<button type="button" class="bg-light-btn" class:on={bg === 'white'} onclick={() => setBg('white')}>White</button>
				</div>
			</div>
			<div class="setting-row">
				<div class="slider-head"><span>Eye-care warm filter</span><strong>{warmTint === 0 ? 'Off' : `${warmTint}%`}</strong></div>
				<input type="range" min="0" max="60" step="5" value={warmTint} oninput={(e) => setWarmTint(Number(e.currentTarget.value))} />
				<div class="seg-btns">
					<button type="button" class:on={warmTint === 0} onclick={() => setWarmTint(0)}>Off</button>
					<button type="button" class:on={warmTint === 20} onclick={() => setWarmTint(20)}>Light</button>
					<button type="button" class:on={warmTint === 40} onclick={() => setWarmTint(40)}>Warm</button>
				</div>
			</div>
			<div class="setting-row">
				<div class="slider-head"><span>Auto-scroll</span><strong>{autoScrollLabel}</strong></div>
				<div class="seconds-row">
					<input type="range" min={SECONDS.least} max="60" step="1" value={Math.min(60, autoSeconds)} aria-label="Auto-scroll" oninput={(e) => setAutoSeconds(Number(e.currentTarget.value))} />
					<input type="number" min={SECONDS.least} max={SECONDS.most} value={autoSeconds} aria-label="Seconds" onchange={(e) => { setAutoSeconds(Number(e.currentTarget.value) || autoSeconds); e.currentTarget.value = String(autoSeconds); }} />
				</div>
			</div>
			<div class="setting-row">
				<div class="slider-head"><span>Zoom</span><strong>{zoom}%</strong></div>
				<div class="seg-btns">
					<button type="button" onclick={() => setZoom(zoom - 15)}>−</button>
					<button type="button" class:on={zoom === 100} onclick={() => setZoom(100)}>100%</button>
					<button type="button" onclick={() => setZoom(zoom + 15)}>+</button>
				</div>
			</div>
			{#if mode === 'strip'}
				<div class="setting-row">
					<div class="slider-head"><span>Gap between pages</span><strong>{pageGap}px</strong></div>
					<input type="range" min="0" max="48" step="2" value={pageGap} oninput={(e) => setPageGap(Number(e.currentTarget.value))} />
				</div>
			{/if}
			<button type="button" class="reset-btn" onclick={resetReaderSettings}>Reset to defaults</button>
		</div>
	{:else if panel === 'controls'}
		<div class="drawer controls-drawer" role="dialog" aria-label="Reader controls">
			<div class="drawer-head">
				<strong>Controls</strong>
				<button type="button" class="drawer-close" aria-label="Close" onclick={() => (panel = 'none')}>×</button>
			</div>
			<div class="setting-row">
				<span>Page click mode</span>
				<div class="seg-btns">
					<button type="button" class:on={clickNav === 'sides'} onclick={() => setClickNav('sides')}>Page sides</button>
					<button type="button" class:on={clickNav === 'click'} onclick={() => setClickNav('click')}>Click / Right</button>
					<button type="button" class:on={clickNav === 'off'} onclick={() => setClickNav('off')}>Off</button>
				</div>
				<p class="report-hint">
					{#if clickNav === 'sides'}
						Click the left or right side of the page (or side arrows) to turn pages.
					{:else if clickNav === 'click'}
						Left-click anywhere for next page, right-click for previous page.
					{:else}
						Page clicks off — use keyboard, side arrows, or bottom bar.
					{/if}
				</p>
			</div>
			<div class="setting-row">
				<span>Mouse &amp; keyboard</span>
				<ul class="shortcut-list">
					<li><span>Next page</span><span class="keys"><kbd>→</kbd><kbd>D</kbd><kbd>Space</kbd></span></li>
					<li><span>Previous page</span><span class="keys"><kbd>←</kbd><kbd>A</kbd><kbd>Shift+Space</kbd></span></li>
					<li><span>Scroll page</span><span class="keys"><kbd>Scroll</kbd></span></li>
					<li><span>Zoom at cursor (up to 500%)</span><span class="keys"><kbd>Ctrl + Scroll</kbd><kbd>+</kbd><kbd>−</kbd><kbd>0</kbd></span></li>
					<li><span>Pan when zoomed</span><span class="keys"><kbd>Click + Drag</kbd></span></li>
					<li><span>Auto-scroll</span><span class="keys"><kbd>S</kbd></span></li>
					<li><span>Fullscreen</span><span class="keys"><kbd>F11</kbd><kbd>F</kbd></span></li>
					<li><span>Leave reader</span><span class="keys"><kbd>Esc</kbd></span></li>
				</ul>
			</div>
		</div>
	{:else if panel === 'download'}
		<div class="drawer download-drawer" role="dialog" aria-label="Download chapters">
			<div class="drawer-head">
				<strong>Download chapters</strong>
				<button type="button" class="drawer-close" aria-label="Close" onclick={() => (panel = 'none')}>×</button>
			</div>
			<div class="setting-row">
				<span>Format</span>
				<div class="seg-btns dl-format-btns">
					<button type="button" class:on={dlFormat === 'cbz'} onclick={() => (dlFormat = 'cbz')}>.cbz Comic</button>
					<button type="button" class:on={dlFormat === 'zip'} onclick={() => (dlFormat = 'zip')}>.zip Images</button>
					<button type="button" class:on={dlFormat === 'longpng'} onclick={() => { dlFormat = 'longpng'; dlScope = 'current'; }}>1 Long Image</button>
				</div>
			</div>
			{#if dlFormat !== 'longpng'}
				<div class="setting-row">
					<span>Chapters</span>
					<div class="dl-scope-btns">
						<button type="button" class:on={dlScope === 'current'} onclick={() => (dlScope = 'current')}>Current chapter</button>
						<button type="button" class:on={dlScope === 'next5'} onclick={() => (dlScope = 'next5')}>Next 5 chapters</button>
						<button type="button" class:on={dlScope === 'pick'} onclick={() => (dlScope = 'pick')}>Choose chapters</button>
					</div>
					{#if dlScope === 'pick'}
						<div class="dl-chapter-list">
							{#each [...reader.chapters].reverse().slice(0, 60) as c (c.id)}
								<label class="dl-ch-item">
									<input type="checkbox" checked={dlSelected.includes(c.id)} onchange={(e) => {
										if (e.currentTarget.checked) dlSelected = [...dlSelected, c.id];
										else dlSelected = dlSelected.filter((id) => id !== c.id);
									}} />
									<span>{c.label}</span>
								</label>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
			<div class="setting-row">
				<span>Save to</span>
				<div class="seg-btns two">
					<button type="button" class:on={dlMode === 'folder'} onclick={() => (dlMode = 'folder')}>PC folder</button>
					<button type="button" class:on={dlMode === 'browser'} onclick={() => (dlMode = 'browser')}>Browser</button>
				</div>
				{#if dlMode === 'folder'}
					<input type="text" class="dl-path-input" bind:value={dlDir} placeholder="Folder path on PC…" aria-label="Save folder" />
				{/if}
			</div>
			<button type="button" class="report-btn dl-go-btn" disabled={dlBusy} onclick={runDownload}>
				{dlBusy ? 'Downloading…' : dlFormat === 'longpng' ? 'Download 1 Long Image (.png)' : `Download (${dlFormat.toUpperCase()})`}
			</button>
			{#if canKeep()}
				<button type="button" class="report-btn" disabled={dlBusy} onclick={async () => {
					dlBusy = true;
					dlStatus = 'Saving chapter to this device for offline reading…';
					const ok = await keepMangaChapter({
						key: `${title}-${reader.chapter.id}`,
						title,
						chapterLabel: reader.chapter.label,
						cover: savedCover,
						pages: reader.pages,
						onProgress: (done, total) => { dlStatus = `Saving offline… ${done}/${total} pages`; }
					}).catch(() => false);
					dlStatus = ok ? 'Saved on this device for offline reading ✓' : 'Could not save offline on this device.';
					dlBusy = false;
				}}>
					Keep on this phone (offline)
				</button>
			{/if}
			{#if dlStatus}<p class="report-status">{dlStatus}</p>{/if}
		</div>
	{:else if panel === 'comments'}
		<div class="drawer comments-drawer" role="dialog" aria-label="Chapter comments">
			<div class="drawer-head">
				<strong>{reader.chapter.label} comments</strong>
				<button type="button" class="drawer-close" aria-label="Close" onclick={() => (panel = 'none')}>×</button>
			</div>
			<CommentsSection
				tkey={`manga:${metaId ? `al:${metaId}` : title.toLowerCase()}:ch:${reader.key}`}
				title={title}
				href={href(source, reader.chapter.id)}
				poster={savedCover ?? null}
				externalKind="manga"
				externalMeta={metaId ?? 0}
				compact={true}
			/>
		</div>
	{:else if panel === 'report'}
		<div class="drawer report-drawer" role="dialog" aria-label="Report a problem">
			<div class="drawer-head">
				<strong>Report a problem</strong>
				<button type="button" class="drawer-close" aria-label="Close" onclick={() => (panel = 'none')}>×</button>
			</div>
			<button type="button" class="report-btn" onclick={() => void sendReport('page')}>
				Report page {current + 1}
			</button>
			<p class="report-hint">For a missing, broken, wrong or out-of-order page.</p>
			<button type="button" class="report-btn secondary" onclick={() => void sendReport('chapter')}>
				Report this chapter
			</button>
			{#if reportStatus}<p class="report-status">{reportStatus}</p>{/if}
		</div>
	{/if}

	{#if autoScroll && ready && panel === 'none'}
		<div class="auto-pill" role="group" aria-label="Auto-scroll">
			<button type="button" title="Faster" aria-label="Faster" disabled={autoSeconds <= SECONDS.least} onclick={() => nudgeSeconds(-1)}>−</button>
			<span>{autoScrollLabel}</span>
			<button type="button" title="Slower" aria-label="Slower" disabled={autoSeconds >= SECONDS.most} onclick={() => nudgeSeconds(1)}>+</button>
		</div>
	{/if}

{#if clickNav === 'sides' && ready && zoom === 100}
		{#if arrows.left !== null}<button type="button" class="side-arrow" style:left="{arrows.left}px" aria-label={rtl ? 'Next page' : 'Previous page'} title={rtl ? 'Next page' : 'Previous page'}
			onclick={() => move(rtl ? 1 : -1)}>‹</button>{/if}
		{#if arrows.right !== null}<button type="button" class="side-arrow" style:right="{arrows.right}px" aria-label={rtl ? 'Previous page' : 'Next page'} title={rtl ? 'Previous page' : 'Next page'}
			onclick={() => move(rtl ? -1 : 1)}>›</button>{/if}
	{/if}

	{#if warmTint > 0}
		<div class="warm-filter-overlay" aria-hidden="true" style:opacity={warmTint / 100}></div>
	{/if}

	<!-- Main reading viewport -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="stage" bind:this={scroller} onscroll={visiblePage} onpointerdown={onStagePointerDown} onpointermove={onStagePointerMove} onpointerup={onStagePointerUp} onpointercancel={onStagePointerUp}>
		{#if ready}
			<div bind:this={content} class="content" class:strip={mode === 'strip'}>
				{#if mode === 'strip'}
					{#each reader.pages as page, index}
						<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
						<div data-page={index} class="strip-page" class:clickable={clickNav !== 'off'} onclick={clickedPage} oncontextmenu={rightClickedPage}>{@render art(page, index, index <= current + Math.max(preloadAhead, 6) ? 'eager' : 'lazy')}</div>
					{/each}
					<div class="strip-end">
						<p class="strip-end-note">End of chapter</p>
						{#if reader.previous}<a href={href(source, reader.previous)} class="end-btn">← Previous chapter</a>{/if}
						<button type="button" class="end-btn primary" onclick={nextChapter}>{reader.next ? 'Next chapter →' : 'Finish chapter'}</button>
					</div>
				{:else if mode === 'double'}
					{#key current}
						{@const second = current + 1 < reader.pages.length ? current + 1 : null}
						<button class="sheet double" class:rtl aria-label="Turn page" onclick={clickedPage} oncontextmenu={rightClickedPage}
							ontouchstart={touchStart} ontouchend={touchEnd} ontouchcancel={() => { touch = undefined; }}>
							{@render art(reader.pages[current], current, 'eager')}
							{#if second !== null}{@render art(reader.pages[second], second, 'eager')}{/if}
						</button>
					{/key}
				{:else}
					{#key current}
						<button class="sheet" aria-label="Turn page" onclick={clickedPage} oncontextmenu={rightClickedPage}
							ontouchstart={touchStart} ontouchend={touchEnd} ontouchcancel={() => { touch = undefined; }}>
							{@render art(reader.pages[current], current, 'eager')}
						</button>
					{/key}
				{/if}
			</div>
		{/if}
	</div>


	<!-- Bottom corner page indicator, zoom pill & nav arrows -->
	{#if ready}
		<div class="bottom-left">
			<div class="page-badge" aria-live="polite">{current + 1} / {reader.pages.length}</div>
			<div class="zoom-corner" role="group" aria-label="Zoom">
				<button type="button" onclick={() => setZoom(zoom - (zoom > 250 ? 25 : 15))} disabled={zoom <= 100} title="Zoom out (−)" aria-label="Zoom out">−</button>
				<button type="button" class="zoom-pct" onclick={() => setZoom(100)} title="Reset zoom to 100% (Ctrl + Scroll to zoom)">{zoom}%</button>
				<button type="button" onclick={() => setZoom(zoom + (zoom >= 250 ? 25 : 15))} disabled={zoom >= 500} title="Zoom in (+)" aria-label="Zoom in">+</button>
			</div>
		</div>
		<div class="nav-corners">
			<button type="button" class="corner-btn" aria-label="Previous page" onclick={() => move(rtl ? 1 : -1)} disabled={!rtl && !current && !reader.previous}>‹</button>
			<button type="button" class="corner-btn" aria-label="Next page" onclick={() => move(rtl ? -1 : 1)}>›</button>
		</div>

		<!-- Full-width segmented bottom scrubber bar (OniSaga-style) -->
		<div class="seg-bar" role="navigation" aria-label="Page progress">
			{#each reader.pages as _, idx}
				<button
					type="button"
					class="seg"
					class:passed={idx < current}
					class:active={idx === current}
					title={`Page ${idx + 1} of ${reader.pages.length}`}
					aria-label={`Jump to page ${idx + 1}`}
					onclick={() => jump(idx)}
				></button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.immersive {
		position: fixed;
		inset: 0;
		z-index: 60;
		background: #0b0b0e;
		color: #f3f3f6;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	/* Floating minimal top bar */
	.top-bar {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		z-index: 15;
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: 12px;
		padding: 10px 18px;
		background: linear-gradient(to bottom, rgba(11, 11, 14, 0.88), rgba(11, 11, 14, 0));
		pointer-events: none;
	}
	.top-bar > * { pointer-events: auto; }

	.back-link {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		justify-self: start;
		color: rgba(243, 243, 246, 0.88);
		text-decoration: none;
		font-size: 0.88rem;
		font-weight: 500;
		padding: 6px 10px;
		border-radius: 999px;
		transition: background 0.15s, color 0.15s;
	}
	.back-link:hover { background: rgba(255, 255, 255, 0.09); color: #fff; }
	.series-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 28vw; }
	.ch-sub { color: rgba(243, 243, 246, 0.55); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 20vw; }

	.chapter-pill {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		background: rgba(24, 24, 30, 0.86);
		backdrop-filter: blur(12px);
		border: 1px solid rgba(255, 255, 255, 0.12);
		border-radius: 999px;
		padding: 3px 6px;
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.4);
	}
	.pill-step {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 999px;
		color: rgba(243, 243, 246, 0.85);
		text-decoration: none;
		font-size: 1.15rem;
		line-height: 1;
	}
	.pill-step:hover:not(.disabled) { background: rgba(255, 255, 255, 0.12); color: #fff; }
	.pill-step.disabled { opacity: 0.3; pointer-events: none; }
	.pill-center {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: none;
		border: 0;
		color: #fff;
		font: inherit;
		font-size: 0.86rem;
		font-weight: 600;
		padding: 4px 10px;
		border-radius: 999px;
		cursor: pointer;
	}
	.pill-center:hover { background: rgba(255, 255, 255, 0.1); }
	.caret { font-size: 0.72rem; opacity: 0.7; }

	.top-status {
		justify-self: end;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.76rem;
		color: rgba(243, 243, 246, 0.65);
		padding-right: 4px;
	}
	.saved-dot { width: 6px; height: 6px; border-radius: 999px; background: #4ade80; }

	/* Floating right vertical icon rail */
	.side-rail {
		position: fixed;
		top: 66px;
		right: 16px;
		z-index: 16;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 5px;
		background: rgba(24, 24, 30, 0.84);
		backdrop-filter: blur(12px);
		border: 1px solid rgba(255, 255, 255, 0.11);
		border-radius: 14px;
		box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
	}
	.rail-btn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 10px;
		border: 0;
		background: transparent;
		color: rgba(243, 243, 246, 0.78);
		text-decoration: none;
		cursor: pointer;
		transition: background 0.12s, color 0.12s;
	}
	.rail-btn:hover, .rail-btn.active { background: rgba(255, 255, 255, 0.14); color: #fff; }
	.rail-toggle { display: none; }

	/* Floating drawers */
	.drawer {
		position: fixed;
		top: 66px;
		right: 68px;
		z-index: 20;
		width: 280px;
		max-height: min(76vh, 560px);
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px;
		background: rgba(22, 22, 28, 0.96);
		backdrop-filter: blur(16px);
		border: 1px solid rgba(255, 255, 255, 0.14);
		border-radius: 14px;
		box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
	}
	.drawer-head { display: flex; align-items: center; justify-content: space-between; font-size: 0.9rem; }
	.drawer-close { background: none; border: 0; color: rgba(243, 243, 246, 0.7); font-size: 1.25rem; cursor: pointer; padding: 0 4px; }
	.drawer-close:hover { color: #fff; }
	.drawer-search {
		width: 100%;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: rgba(255, 255, 255, 0.06);
		color: #fff;
		font: inherit;
		font-size: 0.84rem;
	}
	.drawer-list {
		list-style: none;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 2px;
		scrollbar-width: thin;
		scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
	}
	.drawer-list a {
		display: block;
		padding: 7px 10px;
		border-radius: 8px;
		color: rgba(243, 243, 246, 0.85);
		text-decoration: none;
		font-size: 0.84rem;
	}
	.drawer-list a:hover { background: rgba(255, 255, 255, 0.09); color: #fff; }
	.drawer-list a.current { background: color-mix(in srgb, var(--accent) 26%, transparent); color: #fff; font-weight: 600; }

	.setting-row { display: flex; flex-direction: column; gap: 5px; }
	.setting-row > span { font-size: 0.76rem; color: rgba(243, 243, 246, 0.65); text-transform: uppercase; letter-spacing: 0.04em; }
	.source-status { font-size: 0.82rem; color: rgba(243, 243, 246, 0.75); }

	/* Main viewport stage */
	.stage {
		flex: 1;
		width: 100%;
		overflow-y: auto;
		overflow-x: hidden;
		display: flex;
		justify-content: center;
		align-items: flex-start;
		scrollbar-width: thin;
		scrollbar-color: rgba(255, 255, 255, 0.18) transparent;
	}
	.paged-lock .stage {
		overflow: hidden;
		align-items: center;
	}

	.content { width: 100%; display: flex; flex-direction: column; align-items: center; }
	.content.strip { max-width: 820px; padding: 56px 0 72px; }
	.sheet {
		border: 0;
		background: none;
		width: 100%;
		height: 100%;
		padding: 52px 16px 20px;
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		touch-action: pan-y pinch-zoom;
	}
	.sheet img {
		display: block;
		max-width: 100%;
		max-height: calc(100dvh - 76px);
		width: auto;
		height: auto;
		object-fit: contain;
		box-shadow: 0 8px 40px rgba(0, 0, 0, 0.65);
	}
	.strip img { display: block; width: auto; max-width: 100%; height: auto; margin: 0 auto; }
	.strip img.unmeasured { min-height: 120px; }
	.fit-width .sheet { padding: 56px 0 36px; height: auto; }
	.fit-width .sheet img, .fit-width .strip img { width: min(100%, 1080px); max-height: none; }
	.bottom-left {
		position: fixed;
		left: 16px;
		bottom: 16px;
		z-index: 20;
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.zoom-corner {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 3px 4px;
		border-radius: 999px;
		background: rgb(16 18 22 / 78%);
		border: 1px solid rgb(255 255 255 / 14%);
		backdrop-filter: blur(10px);
		box-shadow: 0 4px 14px rgb(0 0 0 / 35%);
		opacity: 0.7;
		transition: opacity 150ms ease;
	}
	.zoom-corner:hover, .zoomed .zoom-corner { opacity: 1; }
	.zoom-corner button {
		min-width: 26px;
		height: 24px;
		padding: 0 6px;
		border: 0;
		border-radius: 999px;
		background: transparent;
		color: #f4f4f6;
		font: 600 0.76rem/1 var(--font-ui);
		cursor: pointer;
	}
	.zoom-corner button:hover:not(:disabled) { background: rgb(255 255 255 / 14%); }
	.zoom-corner button:disabled { opacity: 0.35; cursor: default; }
	.zoom-corner .zoom-pct { min-width: 42px; font-variant-numeric: tabular-nums; }
	.fullscreen .bottom-left { opacity: 0; pointer-events: auto; }
	.fullscreen .bottom-left:hover { opacity: 1; pointer-events: auto; }

	.zoomed .stage { overflow: auto; align-items: flex-start; justify-content: flex-start; }
	.zoomed .content, .zoomed .content.strip {
		max-width: none;
		width: max-content;
		min-width: 100%;
		align-items: center;
		padding-left: 35vw;
		padding-right: 35vw;
		box-sizing: content-box;
	}
	.zoomed .strip-page { width: max-content; }
	.zoomed .sheet {
		width: max-content;
		min-width: 100%;
		height: auto;
		min-height: 100%;
		justify-content: center;
		align-items: flex-start;
		padding: 52px 35vw 24px;
		box-sizing: content-box;
	}
	.zoomed .sheet img, .zoomed .strip img {
		max-width: none;
		max-height: none;
		width: calc(min(100vw - 32px, 900px) * var(--reader-zoom-scale, 1));
		height: auto;
		margin: 0 auto;
	}
	.side-arrow {
		position: fixed;
		top: 50%;
		transform: translateY(-50%);
		z-index: 12;
		width: 46px;
		height: 80px;
		border-radius: 14px;
		border: 1px solid rgba(255, 255, 255, 0.28);
		background: rgba(24, 24, 34, 0.72);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
		color: rgba(255, 255, 255, 0.94);
		font-size: 2.1rem;
		line-height: 1;
		display: grid;
		place-items: center;
		cursor: pointer;
		opacity: 0.85;
		transition: opacity 0.16s ease, background 0.16s ease, color 0.16s ease, border-color 0.16s ease;
	}
	.side-arrow:hover {
		opacity: 1;
		background: rgba(34, 34, 48, 0.94);
		color: #fff;
		border-color: var(--accent);
	}
	.stage img {
		-webkit-user-drag: none;
		user-select: none;
	}
	.download-drawer { width: min(340px, calc(100vw - 76px)); }
	.dl-scope-btns {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.dl-scope-btns button {
		width: 100%;
		text-align: left;
		padding: 8px 11px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: rgba(255, 255, 255, 0.04);
		color: rgba(243, 243, 246, 0.88);
		font: inherit;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}
	.dl-scope-btns button.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: #fff;
	}
	.dl-ch-item span { white-space: normal; word-break: break-word; line-height: 1.3; }
	.seconds-row { display: flex; align-items: center; gap: 10px; }
	.seconds-row input[type='range'] { flex: 1; min-width: 0; }
	.seconds-row input[type='number'] {
		width: 62px;
		padding: 5px 8px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.18);
		background: rgba(255, 255, 255, 0.06);
		color: #fff;
		font: inherit;
		font-size: 0.84rem;
		text-align: center;
	}
	.auto-pill {
		position: fixed;
		bottom: 24px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 21;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 4px 6px;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.2);
		background: rgba(16, 16, 22, 0.88);
		backdrop-filter: blur(10px);
		color: #fff;
		font-size: 0.78rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.auto-pill button {
		width: 28px;
		height: 28px;
		border: 0;
		border-radius: 50%;
		background: rgba(255, 255, 255, 0.1);
		color: inherit;
		font: inherit;
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}
	.auto-pill button:hover:not(:disabled) { background: var(--accent); color: var(--accent-ink, #14151a); }
	.auto-pill button:disabled { opacity: 0.35; cursor: default; }
	.zoomed .stage { cursor: grab; }
	.dragging .stage { cursor: grabbing; user-select: none; }
	.immersive.fullscreen .top-bar,
	.immersive.fullscreen .side-rail,
	.immersive.fullscreen .page-badge,
	.immersive.fullscreen .nav-corners,
	.immersive.fullscreen .seg-bar {
		opacity: 0;
		pointer-events: none;
		transition: opacity 0.2s ease;
	}
	.immersive.fullscreen .top-bar:hover,
	.immersive.fullscreen .side-rail:hover {
		opacity: 1;
		pointer-events: auto;
	}
	/* The hover rule above can only reveal these if they still receive pointer events while
	   transparent. Without this the fullscreen toolbar and Settings gear are unreachable. */
	.immersive.fullscreen .top-bar,
	.immersive.fullscreen .side-rail {
		pointer-events: auto;
	}
	.immersive.fullscreen .bottom-left:hover .page-badge { opacity: 1; pointer-events: auto; }
	.dl-chapter-list {
		max-height: 150px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 6px;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid rgba(255, 255, 255, 0.08);
	}
	.dl-ch-item {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.78rem;
		color: rgba(243, 243, 246, 0.88);
		cursor: pointer;
	}
	.dl-path-input {
		width: 100%;
		box-sizing: border-box;
		padding: 7px 10px;
		border-radius: 7px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		background: rgba(0, 0, 0, 0.35);
		color: #fff;
		font-size: 0.76rem;
	}
	.dl-go-btn {
		background: var(--accent);
		border-color: var(--accent);
		color: #0b0b0e;
	}
	.shortcut-list .keys {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}
	.warm-filter-overlay {
		position: fixed;
		inset: 0;
		z-index: 40;
		pointer-events: none;
		background: #ffbe4f;
		mix-blend-mode: multiply;
	}
	.missing { display: grid; place-items: center; gap: 10px; min-height: 50vh; color: rgba(243, 243, 246, 0.6); }
	.missing-try {
		padding: 8px 18px;
		border: 1px solid rgba(255, 255, 255, 0.2);
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
		font: inherit;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}
	.missing:hover .missing-try { background: rgba(255, 255, 255, 0.16); }

	.strip-end { display: flex; gap: 10px; justify-content: center; padding: 28px 16px 12px; flex-wrap: wrap; }
	.strip-end-note { flex: 1 0 100%; margin: 0 0 4px; text-align: center; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.11em; text-transform: uppercase; color: rgba(243, 243, 246, 0.55); }
	.end-btn {
		padding: 9px 18px;
		border-radius: 999px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
		text-decoration: none;
		font: inherit;
		font-size: 0.88rem;
		font-weight: 600;
		cursor: pointer;
	}
	.end-btn.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink, #fff); }

	/* Bottom corners */
	.page-badge {
		padding: 5px 12px;
		border-radius: 999px;
		background: rgba(24, 24, 30, 0.84);
		backdrop-filter: blur(10px);
		border: 1px solid rgba(255, 255, 255, 0.11);
		font-size: 0.78rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: rgba(243, 243, 246, 0.9);
	}
	.nav-corners {
		position: fixed;
		right: 16px;
		bottom: 16px;
		z-index: 15;
		display: flex;
		gap: 6px;
	}
	.corner-btn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 10px;
		background: rgba(24, 24, 30, 0.84);
		backdrop-filter: blur(10px);
		border: 1px solid rgba(255, 255, 255, 0.12);
		color: rgba(243, 243, 246, 0.9);
		font-size: 1.2rem;
		line-height: 1;
		cursor: pointer;
	}
	.corner-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); color: #fff; }
	.corner-btn:disabled { opacity: 0.3; cursor: default; }

	/* Segmented bottom progress bar */
	.seg-bar {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 16;
		display: flex;
		gap: 2px;
		padding: 6px 4px 3px;
		background: linear-gradient(to top, rgba(11, 11, 14, 0.85), transparent);
	}
	.seg {
		flex: 1;
		height: 3px;
		padding: 0;
		border: 0;
		border-radius: 2px;
		background: rgba(255, 255, 255, 0.18);
		cursor: pointer;
		transition: height 0.12s, background 0.12s;
	}
	.seg:hover { height: 6px; background: rgba(255, 255, 255, 0.55); }
	.seg.passed { background: color-mix(in srgb, var(--accent) 55%, rgba(255, 255, 255, 0.25)); }
	.seg.active { background: var(--accent); height: 4px; }

	/* OniSaga-inspired backgrounds, double-page spread, gap & settings controls */
	.immersive.bg-ink { background: #08090c; }
	.immersive.bg-gray { background: #26282e; }
	.immersive.bg-white { background: #f3f3f5; }
	.content.strip { display: flex; flex-direction: column; align-items: center; gap: var(--page-gap, 0px); }
	.sheet.double { display: flex; flex-direction: row; align-items: center; justify-content: center; gap: var(--page-gap, 0px); }
	.sheet.double.rtl { flex-direction: row-reverse; }
	.sheet.double img { max-width: 49vw; }
	.immersive.fit-original .content img { width: auto; height: auto; max-width: none; max-height: none; }
	.drawer-subhead { font-size: 0.78rem; font-weight: 600; color: rgba(243, 243, 246, 0.7); margin-top: 2px; }
	.drawer-list a { display: flex; flex-direction: column; gap: 2px; }
	.ch-progress { font-size: 0.72rem; color: rgba(243, 243, 246, 0.62); font-weight: 400; }
	.seg-btns { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
	.seg-btns.two { grid-template-columns: repeat(2, 1fr); }
	.seg-btns button {
		padding: 7px 6px;
		border-radius: 7px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: rgba(255, 255, 255, 0.04);
		color: rgba(243, 243, 246, 0.82);
		font-size: 0.76rem;
		font-weight: 500;
		cursor: pointer;
		transition: border-color 0.12s, background 0.12s, color 0.12s;
	}
	.seg-btns button:hover { border-color: rgba(255, 255, 255, 0.35); color: #fff; }
	.seg-btns button.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 18%, rgba(255, 255, 255, 0.04));
		color: #fff;
		font-weight: 600;
	}
	.seg-btns button.bg-light-btn { background: #f3f3f5; color: #14151a; }
	.seg-btns button.bg-light-btn.on { background: #ffffff; color: #14151a; box-shadow: 0 0 0 1px var(--accent); }
	.slider-head { display: flex; justify-content: space-between; align-items: center; font-size: 0.76rem; color: rgba(243, 243, 246, 0.78); }
	.slider-head strong { font-variant-numeric: tabular-nums; color: #fff; }
	.setting-row input[type='range'] { width: 100%; accent-color: var(--accent); cursor: pointer; }
	.reset-btn {
		margin-top: 4px;
		padding: 8px 12px;
		border-radius: 7px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		background: rgba(255, 255, 255, 0.04);
		color: rgba(243, 243, 246, 0.85);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}
	.reset-btn:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
	.report-btn {
		padding: 10px 14px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.18);
		background: rgba(255, 255, 255, 0.06);
		color: #fff;
		font-size: 0.86rem;
		font-weight: 600;
		cursor: pointer;
		text-align: center;
	}
	.report-btn:hover { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 16%, rgba(255, 255, 255, 0.06)); }
	.report-btn.secondary { background: transparent; border-color: rgba(255, 255, 255, 0.12); color: rgba(243, 243, 246, 0.85); }
	.report-hint { margin: 0; font-size: 0.76rem; color: rgba(243, 243, 246, 0.6); line-height: 1.4; }
	.report-status { margin: 2px 0 0; font-size: 0.78rem; color: var(--good); }
	.strip-page.clickable { cursor: pointer; }
	.shortcut-list {
		list-style: none;
		margin: 4px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 0.78rem;
		color: rgba(243, 243, 246, 0.85);
	}
	.shortcut-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.shortcut-list kbd {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 0.7rem;
		padding: 2px 6px;
		border-radius: 4px;
		border: 1px solid rgba(255, 255, 255, 0.2);
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}

	@media (max-width: 640px) {
		.top-bar { padding: 8px 10px; grid-template-columns: auto 1fr auto; }
		.ch-sub, .top-status { display: none; }
		.series-name { max-width: 34vw; }
		.side-rail { top: auto; bottom: 60px; right: 10px; }
		.rail-toggle { display: grid; }
		.side-rail:not(.open) > :not(.rail-toggle) { display: none; }
		.drawer { right: 10px; left: 10px; width: auto; top: 56px; }
		.bottom-left { left: 10px; bottom: 14px; gap: 6px; }
		.zoom-corner { display: none; }
		.nav-corners { right: 10px; bottom: 14px; }
	}
</style>
