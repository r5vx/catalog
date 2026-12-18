<script lang="ts">
	import Caret from '$lib/Caret.svelte';
	import { mixWeekly } from '$lib/mixWeekly';
	import HomeHero from '$lib/HomeHero.svelte';
	import HomeNotifications from '$lib/HomeNotifications.svelte';
	import WrappedCard from '$lib/WrappedCard.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import ContinueCard from '$lib/ContinueCard.svelte';
	import { playHref } from '$lib/tv/tiles';
	import { withBack } from '$lib/back';
	import { hiddenMarks } from '$lib/hiddenTitles';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { fitOnScreen } from '$lib/fitOnScreen';
	import TabIcon from '$lib/TabIcon.svelte';
	import MangaCard from '$lib/MangaCard.svelte';
	import { wording } from '$lib/altText';
	import type { ContinueItem } from '$lib/server/db/queries';
	import { onMount, type ComponentProps } from 'svelte';
	import type { PageData } from './$types';
	import { relativeDay } from '$lib/relativeDay';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { HOME_HERO_MODES, HOME_HERO_SIZES, homeSectionName, isHomeHeroMode, isHomeHeroSize, type HomeHeroMode, type HomeHeroSize } from '$lib/homeSections';

	let { data }: { data: PageData } = $props();

	/* Sections hidden by right-clicking their heading (or in Settings → Personalization → Home). */
	const hiddenHome = $derived<string[]>(page.data.hiddenHome ?? []);
	const homeHero = $derived<HomeHeroMode>(isHomeHeroMode(page.data.homeHero) ? page.data.homeHero : 'all');
	const homeHeroSize = $derived<HomeHeroSize>(isHomeHeroSize(page.data.homeHeroSize) ? page.data.homeHeroSize : 'large');
	const homeLogos = $derived<boolean>(page.data.homeLogos !== false);
	let sectionAt = $state<{ x: number; y: number } | null>(null);
	let sectionItems = $state<MenuItem[]>([]);
	async function saveHidden(hidden: string[]) {
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden, home: true }) }).catch(() => {});
		await invalidateAll();
	}
	async function saveHeroMode(mode: HomeHeroMode) {
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeHero: mode }) }).catch(() => {});
		await invalidateAll();
	}
	async function saveHeroSize(size: HomeHeroSize) {
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeHeroSize: size }) }).catch(() => {});
		await invalidateAll();
	}
	async function saveHomeLogos(show: boolean) {
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeLogos: show }) }).catch(() => {});
		await invalidateAll();
	}
	function heroMenu(event: MouseEvent, featured?: { key: string; title: string }) {
		event.preventDefault();
		sectionItems = [
			...HOME_HERO_MODES.map((m) => ({
				label: `${homeHero === m.key ? '✓ ' : ''}Slideshow: ${m.label}`,
				run: () => void saveHeroMode(m.key)
			})),
			'-' as const,
			...HOME_HERO_SIZES.map((s) => ({
				label: `${homeHeroSize === s.key ? '✓ ' : ''}Size: ${s.label}`,
				run: () => void saveHeroSize(s.key)
			})),
			'-' as const,
			{ label: `${homeLogos ? '✓ ' : ''}Custom title logos`, run: () => void saveHomeLogos(!homeLogos) },
			...(featured ? ['-' as const, { label: `Hide "${featured.title}" from Home`, run: () => hideHeroTitle(featured.key) }] : []),
			...(hiddenHeroKeys.length ? [{ label: `Restore hidden Home titles (${hiddenHeroKeys.length})`, run: restoreHiddenHero }] : []),
			'-' as const,
			{ label: 'Personalization settings', run: () => void goto('/settings/personalization') }
		];
		sectionAt = menuAt(event, sectionItems.length);
	}
	function sectionMenu(event: MouseEvent, key: string) {
		sectionItems = [
			{ label: `Hide ${homeSectionName(key)}`, run: () => void saveHidden([...hiddenHome, key]) },
			...(hiddenHome.length ? ['-' as const, ...hiddenHome.map((one) => ({ label: `Show ${homeSectionName(one)} again`, run: () => void saveHidden(hiddenHome.filter((k) => k !== one)) }))] : [])
		];
		sectionAt = menuAt(event, sectionItems.length);
	}
	const t = (text: string) => wording(page.data.altMode, text);

	/* Each section can be folded, and shows its first few titles until "See all" (remembered between visits). */
	const FOLDED_KEY = 'catalog:homeFolded';
	const SHOWN = 8;
	let folded = $state<string[]>([]);
	let opened = $state<string[]>([]);
	const isFolded = (key: string) => folded.includes(key);
	const isOpen = (key: string) => opened.includes(key);
	const some = <T,>(key: string, items: T[]) => (isOpen(key) ? items : items.slice(0, SHOWN));
	function toggleFold(key: string) {
		folded = isFolded(key) ? folded.filter((k) => k !== key) : [...folded, key];
		try { localStorage.setItem(FOLDED_KEY, JSON.stringify(folded)); } catch {}
	}
	function toggleOpen(key: string) {
		opened = isOpen(key) ? opened.filter((k) => k !== key) : [...opened, key];
	}

	let dismissedCw = $state<Set<string>>(new Set());
	let cwCtx = $state<{ x: number; y: number; item: ContinueItem; href: string } | null>(null);
	function openCwCtx(e: MouseEvent, item: ContinueItem, href: string) {
		e.preventDefault();
		e.stopPropagation();
		cwCtx = { x: e.clientX, y: e.clientY, item, href };
	}
	function closeCwCtx() { cwCtx = null; }
	async function removeContinue(item: ContinueItem) {
		dismissedCw = new Set([...dismissedCw, `${item.title}:${item.type}`]);
		await fetch(`/api/watch/progress?title=${encodeURIComponent(item.title)}&type=${item.type}&hide=1`, { method: 'DELETE' });
		invalidateAll();
	}

	/* ------------------------------------------------------------ dates */

	const asDate = (d: string) => {
		const [y, m, day] = d.split('-').map(Number);
		return new Date(y, m - 1, day);
	};
	const short = (d: string) => asDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	const daysFrom = (d: string) => Math.round((asDate(d).getTime() - asDate((data.week?.today ?? '')).getTime()) / 86_400_000);
	/** On a poster or a list: "Today", "Yesterday", "3 days ago", "In 3 days", "Dec 4" (src/lib/relativeDay.ts). */
	const dayName = (d: string) => relativeDay(d, (data.week?.today ?? ''));
	/** A day of the anime week strip, which shows its date beside it: "Today", "Yesterday", else the weekday. */
	function stripDay(d: string): string {
		const n = daysFrom(d);
		if (n === 0) return 'Today';
		if (n === -1) return 'Yesterday';
		return asDate(d).toLocaleDateString('en-US', { weekday: 'long' });
	}

	/** The seven days of the week strip, oldest first, ending today. */
	const days = $derived.by(() => {
		const out: string[] = [];
		const startText = data.week?.start ?? data.week?.today ?? '';
		if (!startText) return out;
		const start = asDate(startText);
		for (let i = 0; i < 7; i++) {
			const d = new Date(start);
			d.setDate(start.getDate() + i);
			out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
		}
		return out;
	});

	/* ------------------------------------------------------------ the hero */

	const HIDDEN_HERO_STORAGE = 'catalog:hiddenHeroKeys';
	let hiddenHeroKeys = $state<string[]>([]);
	function hideHeroTitle(key: string) {
		if (hiddenHeroKeys.includes(key)) return;
		hiddenHeroKeys = [...hiddenHeroKeys, key];
		try { localStorage.setItem(HIDDEN_HERO_STORAGE, JSON.stringify(hiddenHeroKeys)); } catch {}
	}
	function restoreHiddenHero() {
		hiddenHeroKeys = [];
		try { localStorage.removeItem(HIDDEN_HERO_STORAGE); } catch {}
	}

	/** The best known of what's new, with a wide picture, taken in turn from each list. */
	type Slide = ComponentProps<typeof HomeHero>['hero'][number];
	let hero = $state<Slide[]>([]);
	// (Seeded from the page's data, then filled in as each shelf's backdrops and logos come in.)
	// svelte-ignore state_referenced_locally
	let heroBackdrops = $state<Record<string, string | undefined>>(data.initialHeroBackdrops ?? {});
	// svelte-ignore state_referenced_locally
	let heroLogos = $state<Record<string, string | undefined>>(data.initialHeroLogos ?? {});
	let pending = $state(4);
	onMount(() => {
		try {
			const savedFolded = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
			if (Array.isArray(savedFolded)) folded = savedFolded.filter((k): k is string => typeof k === 'string');
		} catch {}
		try {
			const savedHidden = JSON.parse(localStorage.getItem(HIDDEN_HERO_STORAGE) ?? '[]');
			if (Array.isArray(savedHidden)) hiddenHeroKeys = savedHidden.filter((k): k is string => typeof k === 'string');
		} catch {}
		try {
			localStorage.setItem('catalog:thisWeekOpened', String(Date.now()));
			window.dispatchEvent(new Event('catalog:thisWeekSeen'));
		} catch {}
	});
	$effect(() => {
		const mode = homeHero;
		const allLists = {
			cinemas: data.lists.cinemas.then((l) => l.items.map((i) => ({ ...i, tag: 'In cinemas', when: dayName(i.date) }))),
			streaming: data.lists.streaming.then((l) => l.items.map((i) => ({ ...i, tag: 'New to stream', when: dayName(i.date) }))),
			shows: data.lists.shows.then((l) => l.items.map((i) => ({ ...i, tag: i.what, when: dayName(i.date) }))),
			anime: data.lists.anime.then((l) => l.items.map((i) => ({ ...i, tag: i.what, when: dayName(i.date) })))
		};
		const lists =
			mode === 'anime' ? [allLists.anime]
			: mode === 'movies' ? [allLists.cinemas, allLists.streaming]
			: mode === 'shows' ? [allLists.shows]
			: mode === 'cinemas' ? [allLists.cinemas]
			: mode === 'streaming' ? [allLists.streaming]
			: mode === 'comics' ? [data.mangaHeroItems.then(items => items.map(item => ({ ...item, href: item.readHref })))]
			: [allLists.cinemas, allLists.streaming, allLists.shows, allLists.anime];
		hero = [];
		pending = lists.length;
		let gone = false;
		const buckets: Slide[][] = lists.map(() => []);
		const hiddenSet = new Set(hiddenHeroKeys);
		lists.forEach((list, i) => list.then((items) => {
			if (gone) return;
			buckets[i] = items.filter((item) => item.backdrop && !hiddenSet.has(item.key));
			hero = mixWeekly(buckets, 8);
			pending -= 1;
		}));
		return () => (gone = true);
	});
	$effect(() => {
		heroBackdrops = data.initialHeroBackdrops ?? {};
		heroLogos = data.initialHeroLogos ?? {};
		let gone = false;
		void data.heroBackdrops.then((backdrops) => { if (!gone && Object.keys(backdrops).length) heroBackdrops = backdrops; });
		void data.heroLogos.then((logos) => { if (!gone && Object.keys(logos).length) heroLogos = logos; });
		return () => (gone = true);
	});

	let hiddenTokens = $state<string[]>([]);
	$effect(() => {
		hiddenTokens = data.hiddenTokens ?? [];
	});
	const isTitleHidden = (title: string) => hiddenMarks(title).some((mark) => hiddenTokens.includes(mark));
	async function toggleHideFromFriends(title: string) {
		const hidden = !isTitleHidden(title);
		const marks = hiddenMarks(title);
		hiddenTokens = [...hiddenTokens.filter((mark) => !marks.includes(mark)), ...(hidden ? marks : [])];
		await fetch('/api/online', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'hideTitle', title, hidden })
		}).catch(() => {});
	}
	let readingCtx = $state<{ x: number; y: number; key: string; title: string; href: string } | null>(null);
	/** Off this row only: it stays in the library with its status and read chapters. */
	async function removeReading(series: string) {
		await fetch('/api/manga/reading', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ series })
		}).catch(() => {});
		invalidateAll();
	}
	function openReadingCtx(e: MouseEvent, key: string, title: string, href: string) {
		e.preventDefault();
		readingCtx = { x: e.clientX, y: e.clientY, key, title, href };
	}
	function closeReadingCtx() {
		readingCtx = null;
	}

	/** Days opened past their first six. */
	let openDays = $state<string[]>([]);
	export const snapshot = {
		capture: () => [...openDays],
		restore: (days: string[]) => { openDays = days; }
	};
	/** The week strip starts scrolled to its end, so today shows. */
	const toToday = (el: HTMLElement) => {
		let moved = false;
		const phone = matchMedia('(max-width: 640px)');
		const scroll = () => { if (!moved) el.scrollLeft = el.scrollWidth; };
		const markMoved = () => (moved = true);
		const resize = () => { if (phone.matches) scroll(); };
		scroll();
		phone.addEventListener('change', resize);
		el.addEventListener('pointerdown', markMoved);
		el.addEventListener('wheel', markMoved, { passive: true });
		el.addEventListener('keydown', markMoved);
		return () => {
			phone.removeEventListener('change', resize);
			el.removeEventListener('pointerdown', markMoved);
			el.removeEventListener('wheel', markMoved);
			el.removeEventListener('keydown', markMoved);
		};
	};
</script>

<svelte:head><title>Home · Catalog</title></svelte:head>

<div class="home-top">
<div class="home-back"><BackBar /></div>

<nav class="home-shortcuts" aria-label="Home shortcuts">
	<a href="/browse" class="btn action-chip btn-primary" title={t('Browse')}><TabIcon name="browse" /><span>{t('Browse')}</span></a>
	<a href="/settings" class="btn action-chip" title={t('Settings')}><TabIcon name="settings" /><span>{t('Settings')}</span></a>
	<a href="/entry/new" class="btn action-chip" title={t('alt:+ Add')}><TabIcon name="add" /><span>{t('alt:Add')}</span></a>
	<a href={page.data.onlineMe ? '/friends/me' : '/settings/online'} class="btn action-chip" title="My profile"><TabIcon name="profile" /><span>My profile</span></a>
</nav>

{#key homeHero + ':' + hiddenHeroKeys.join(',')}
	<HomeHero {hero} {heroBackdrops} {heroLogos} {homeHeroSize} {homeLogos}
		pending={pending > 0} action={homeHero === 'comics' ? 'Read' : 'Watch'}
		context={homeHero === 'comics' ? 'Trending now' : ''} onmenu={heroMenu} />
{/key}
</div>

<!-- (Under the banner like the other rows: inside .home-top it sat over the banner's corner, clipped.) -->
{#if data.wrapped}<WrappedCard offer={data.wrapped} />{/if}
<HomeNotifications />

{#await data.continueWatching then items}
	{@const visibleCw = items.filter((item) => !dismissedCw.has(`${item.title}:${item.type}`))}
	{#if visibleCw.length && !hiddenHome.includes('continue')}
		<section class="block">{@render head('continue', 'Continue watching', visibleCw.length)}{#if !isFolded('continue')}<div class="continue-list">
			{#each some('continue', visibleCw) as item (`${item.title}:${item.type}`)}
				{@const href = withBack(item.href ?? playHref(item.title, item.type, item.releaseYear, item.season, item.episode), '/new')}
				<ContinueCard {item} {href} oncontextmenu={(e) => openCwCtx(e, item, href)} />
			{/each}
		</div>{/if}</section>
	{/if}
{/await}

{#await data.continueReading then reading}
{#if reading.length && !hiddenHome.includes('reading')}
	<section class="block">{@render head('reading', 'Continue reading', reading.length)}{#if !isFolded('reading')}<div class="continue-list">
		{#each some('reading', reading) as item (item.key)}
			{@const href = withBack(item.href, '/new')}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div oncontextmenu={(e) => openReadingCtx(e, item.key, item.title, href)}>
				<MangaCard title={item.title} cover={item.cover} fallbackCover={item.fallbackCover} {href} subtitle={item.subtitle} progress={item.progress} />
			</div>
		{/each}
	</div>{/if}</section>
{/if}
{/await}

{#if cwCtx}
	{@const cwHidden = isTitleHidden(cwCtx.item.title)}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="cw-ctx-backdrop" onclick={closeCwCtx} oncontextmenu={(e) => { e.preventDefault(); closeCwCtx(); }}></div>
	<div class="cw-ctx-menu" use:fitOnScreen style="left: {cwCtx.x}px; top: {cwCtx.y}px;">
		<button type="button" onclick={() => { goto(cwCtx!.href); closeCwCtx(); }}>▶ Resume</button>
		{#if cwCtx.item.entryId}
			<button type="button" onclick={() => { goto(`/entry/${cwCtx!.item.entryId}`); closeCwCtx(); }}>View details</button>
		{:else}
			<button type="button" onclick={() => { goto(`/browse?q=${encodeURIComponent(cwCtx!.item.title)}`); closeCwCtx(); }}>View details</button>
		{/if}
		<button type="button" onclick={() => { goto(`/browse?q=${encodeURIComponent(cwCtx!.item.title)}`); closeCwCtx(); }}>Search in Browse</button>
		<button type="button" onclick={() => { toggleHideFromFriends(cwCtx!.item.title); closeCwCtx(); }}>
			{cwHidden ? 'Show to friends' : 'Hide from friends'}
		</button>
		<hr />
		<button type="button" class="cw-ctx-danger" onclick={() => { removeContinue(cwCtx!.item); closeCwCtx(); }}>Remove from Continue watching</button>
	</div>
{/if}

{#if readingCtx}
	{@const rHidden = isTitleHidden(readingCtx.title)}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="cw-ctx-backdrop" onclick={closeReadingCtx} oncontextmenu={(e) => { e.preventDefault(); closeReadingCtx(); }}></div>
	<div class="cw-ctx-menu" use:fitOnScreen style="left: {readingCtx.x}px; top: {readingCtx.y}px;">
		<button type="button" onclick={() => { goto(readingCtx!.href); closeReadingCtx(); }}>▶ Continue reading</button>
		<button type="button" onclick={() => { toggleHideFromFriends(readingCtx!.title); closeReadingCtx(); }}>
			{rHidden ? 'Show to friends' : 'Hide from friends'}
		</button>
		<hr />
		<button type="button" class="cw-ctx-danger" onclick={() => { void removeReading(readingCtx!.key); closeReadingCtx(); }}>
			Remove from Continue reading
		</button>
	</div>
{/if}

{#if !hiddenHome.includes('watchlist')}{@render row('watchlist', 'From your watch list', data.watchList, { what: true, exact: true })}{/if}

{#snippet failure()}
	<p class="failure" role="status">Couldn't load. <button type="button" onclick={() => invalidateAll()}>Try again</button></p>
{/snippet}

{#if !hiddenHome.includes('yours')}
{#await data.yours}
	<section class="block"><h2>Updates</h2><div class="posters loading"></div></section>
{:then yours}
	{#if yours.out.length || yours.soon.length || yours.failed}
		<section class="block">
			{@render head('yours', 'Updates', yours.out.length)}
			{#if !isFolded('yours')}
			{#if yours.failed}{@render failure()}{/if}
			{#if yours.out.length}
				<div class="stills">
					{#each some('yours', yours.out) as item (item.key)}
						<a class="still" href={item.href}>
							<span class="still-pic">
								{#if item.backdrop}<img src={item.backdrop} alt="" loading="lazy" />{/if}
								<span class="when">{dayName(item.date)}</span>
							</span>
							<strong data-no-translate>{item.title}</strong>
							<span class="muted">{item.what}</span>
						</a>
					{/each}
				</div>
			{/if}
			{#if yours.soon.length}
				<h3>Coming up</h3>
				<ul class="soon">
					{#each yours.soon as item (item.key)}
						<li>
							<a href={item.href} class:with-poster={Boolean(item.poster)}>
								{#if item.poster}<img src={item.poster} alt="" loading="lazy" />{/if}
								<span class="soon-words"><strong data-no-translate>{item.title}</strong><span class="muted">{item.what}</span></span>
								<span class="soon-day">{dayName(item.date)}</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
			{/if}
		</section>
	{/if}
{/await}
{/if}

{#if !hiddenHome.includes('popular')}{@render row('popular', 'Popular right now', data.lists.popular.then(({ items, failed }) => ({ items: items.map((item) => ({ ...item, date: '' })), failed })), { what: true })}{/if}
{#if !hiddenHome.includes('streaming')}{@render row('streaming', 'New movies to stream', data.lists.streaming)}{/if}
{#if !hiddenHome.includes('shows')}{@render row('shows', 'New shows and seasons', data.lists.shows, { what: true })}{/if}
{#if !hiddenHome.includes('cinemas')}{@render row('cinemas', 'Movies in cinemas', data.lists.cinemas)}{/if}

{#if !hiddenHome.includes('anime')}
{#await data.lists.anime}
	<section class="block"><h2>Anime this week</h2><div class="week loading"></div></section>
{:then result}
	{@const anime = result.items}
	{#if anime.length || result.failed}
		<section class="block">
			{@render head('anime', 'Anime this week')}
			{#if !isFolded('anime')}
			{#if result.failed}{@render failure()}{/if}
			{#if anime.length}
			<div class="week" {@attach toToday}>
				{#each days as d (d)}
					{@const that = anime.filter((a) => a.date === d)}
					<div class="day" class:today={d === (data.week?.today ?? '')}>
						<p class="day-name">{stripDay(d)}<span>{short(d)}</span></p>
						{#each openDays.includes(d) ? that : that.slice(0, 6) as item (item.key)}
							<a class="ep" href={item.href} title={item.title}>
								{#if item.poster}<img src={item.poster} alt="" loading="lazy" />{/if}
								<span class="ep-words"><strong data-no-translate>{item.title}</strong><span>{item.what}</span></span>
							</a>
						{/each}
						{#if that.length > 6 && !openDays.includes(d)}
							<button type="button" class="more" onclick={() => (openDays = [...openDays, d])}>+{that.length - 6} more</button>
						{/if}
						{#if !that.length}<p class="more muted">Nothing new</p>{/if}
					</div>
				{/each}
			</div>
			{/if}
			{/if}
		</section>
	{/if}
{/await}
{/if}

{#if !hiddenHome.includes('comics')}
	{@render row('comics', 'Trending Manga & Webtoons', data.mangaItems.then(items => ({ items, failed: false })))}
{/if}

{#if sectionAt}<ContextMenu at={sectionAt} items={sectionItems} close={() => (sectionAt = null)} />{/if}

{#snippet row(key: string, title: string, list: Promise<{ items: {
	key: string; title: string; href: string; poster?: string | null; fallback?: string; date?: string; what?: string; owned?: boolean
}[]; failed: boolean }>, show: { /** What it is, under the name. */ what?: boolean; /** Its date rather than "3 days ago". */ exact?: boolean } = {})}
	{#await list}
		<section class="block"><h2>{title}</h2><div class="posters loading"></div></section>
	{:then result}
		{@const items = result.items}
		{#if items.length || result.failed}
			<section class="block">
				{@render head(key, title, items.length)}
				{#if !isFolded(key)}
				{#if result.failed}{@render failure()}{/if}
				<div class="posters" class:all={isOpen(key)}>
					{#each some(key, items) as item (item.key)}
						<a class="poster" href={item.href}>
							<span class="poster-pic">
								{#if item.poster}<img src={item.poster} alt="" loading="lazy" onerror={(event) => {
									if (item.fallback && event.currentTarget.getAttribute('src') !== item.fallback) event.currentTarget.setAttribute('src', item.fallback);
								}} />{/if}
								{#if item.date}<span class="when">{show.exact ? short(item.date) : dayName(item.date)}</span>{/if}
								{#if item.owned}<span class="owned">In your library</span>{/if}
							</span>
							<strong data-no-translate>{item.title}</strong>
							{#if show.what}<span class="muted">{item.what}</span>{/if}
						</a>
					{/each}
				</div>
				{/if}
			</section>
		{/if}
	{/await}
{/snippet}

<!-- A section's heading: click it to fold the section; "See all" shows every title instead of the first few. Right-click for more. -->
{#snippet head(key: string, title: string, count = 0)}
	<div class="head">
		<h2 oncontextmenu={(e) => sectionMenu(e, key)}>
			<button type="button" class="fold" aria-expanded={!isFolded(key)} onclick={() => toggleFold(key)}>
				<span class="chev" class:shut={isFolded(key)} aria-hidden="true"><Caret /></span>{title}
			</button>
		</h2>
		{#if count > SHOWN && !isFolded(key)}
			<button type="button" class="see-all" onclick={() => toggleOpen(key)}>{isOpen(key) ? 'Show fewer' : 'See all'}</button>
		{/if}
	</div>
{/snippet}

<style>
	:global(.has-top-nav) .home-back,
	:global(.has-top-nav) .home-shortcuts {
		display: none;
	}
	/* The sidebar is only there from 901px; below that (phones, small windows) Home needs its own
	   shortcuts, or it had no way to anywhere else. */
	@media (min-width: 901px) {
		:global(.app.beside-nav) .home-back,
		:global(.app.beside-nav) .home-shortcuts {
			display: none;
		}
	}
	.home-top {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		margin-top: -28px;
		margin-inline: calc(50% - 50vw);
	}
	.home-top ~ :global(section) {
		position: relative;
		z-index: 2;
	}
	/* (A banner above it, like "Catalog needs a TMDB key", isn't covered.) */
	:global(.banner) ~ .home-top {
		margin-top: 0;
	}
	:global(.app.beside-nav) .home-top {
		margin-inline: -20px;
	}
	/* The layout's .app.wide padding, which shrinks with the window. */
	:global(.app.beside-nav.wide) .home-top {
		margin-inline: calc(-1 * clamp(14px, 2.5vw, 40px));
	}
	:global(body) {
		overflow-x: clip;
	}
	@media (max-width: 640px) {
		.home-top { margin-top: -16px; }
	}
	@media (max-width: 520px) {
		:global(.app.beside-nav.wide) .home-top { margin-inline: -14px; }
	}
	.home-back { grid-area: 1 / 1 / 2 / -1; }
	.home-shortcuts {
		grid-area: 2 / 1 / 3 / -1;
		position: absolute;
		inset: 12px 12px auto auto;
		z-index: 1;
		display: flex;
		gap: 5px;
	}
	.home-shortcuts .btn { min-height: 36px; padding: 5px 10px; font-size: var(--text-sm); }
	@media (max-width: 900px) {
		.home-back { grid-column: 1; }
		.home-shortcuts { grid-area: 1 / 2; position: relative; inset: auto; align-self: center; margin-block: 4px 0; }
		.home-shortcuts .btn { width: 38px; min-height: 38px; padding: 0; }
		.home-shortcuts .btn span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	}
	.continue-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(155px, 1fr)); gap: 20px 16px; }
	@media (max-width: 560px) { .continue-list { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 10px; } }
	.failure { color: var(--ink-soft); }
	.failure button { font: inherit; color: inherit; text-decoration: underline; cursor: pointer; background: none; border: 0; padding: 0 4px; }
	/* ------------------------------------------------------------ the hero */
	/* ------------------------------------------------------------ sections */
	.block {
		margin-top: 34px;
	}

	h2 {
		margin: 0 0 12px;
		font-family: var(--display);
		font-size: 1.5rem;
	}

	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		margin: 0 0 12px;
	}

	.head h2 {
		margin: 0;
	}

	.fold {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-align: left;
		cursor: pointer;
	}

	.chev {
		display: inline-flex;
		align-self: center;
		color: var(--ink-faint);
		transition: transform 0.14s ease;
	}

	.chev :global(svg) {
		width: 15px;
		height: 15px;
	}

	.chev.shut {
		transform: rotate(-90deg);
	}

	.fold:hover .chev {
		color: var(--ink);
	}

	.see-all {
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.see-all:hover {
		color: var(--ink);
		text-decoration: underline;
	}

	h3 {
		margin: 22px 0 8px;
		font-size: var(--text-md);
		color: var(--ink-soft);
	}

	.muted {
		color: var(--ink-faint);
	}

	.when {
		position: absolute;
		left: 8px;
		bottom: 8px;
		padding: 2px 8px;
		border-radius: 999px;
		background: rgb(0 0 0 / 70%);
		color: #fff;
		font-size: var(--text-xs);
		font-weight: 600;
	}

	/* Your shows: episode stills. */
	.stills {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
		gap: 16px;
	}

	.still {
		display: grid;
		gap: 3px;
		color: inherit;
		text-decoration: none;
	}

	.still-pic,
	.poster-pic {
		position: relative;
		display: block;
		overflow: hidden;
		border-radius: 10px;
		background: var(--surface-2);
	}

	.still-pic {
		aspect-ratio: 16 / 9;
	}

	.still-pic img,
	.poster-pic img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		transition: transform 0.4s ease;
	}

	.still:hover img,
	.poster:hover img,
	.ep:hover img {
		transform: scale(1.05);
	}

	.soon {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}

	.soon a {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 12px;
		align-items: center;
		padding: 6px 10px 6px 6px;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--rule);
		color: inherit;
		text-decoration: none;
	}

	.soon a.with-poster {
		grid-template-columns: 38px minmax(0, 1fr) auto;
	}

	.soon img {
		width: 38px;
		height: 57px;
		object-fit: cover;
		border-radius: 4px;
	}

	.soon-words {
		display: grid;
		min-width: 0;
	}

	.soon-words > * {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.soon-day {
		font-weight: 600;
		color: var(--ink-soft);
	}

	/* Anime: the week as seven columns, today last and marked. */
	.week {
		display: grid;
		grid-template-columns: repeat(7, minmax(150px, 1fr));
		gap: 10px;
		overflow-x: auto;
		padding-bottom: 6px;
		scroll-snap-type: x proximity;
	}

	.week.loading,
	.posters.loading {
		min-height: 200px;
		border-radius: 10px;
		background: linear-gradient(90deg, var(--surface-2), var(--sunk), var(--surface-2));
		background-size: 200% 100%;
		animation: shimmer 1.6s linear infinite;
	}

	@keyframes shimmer {
		to {
			background-position: -200% 0;
		}
	}

	.day {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px;
		border-radius: 10px;
		background: var(--surface);
		border: 1px solid var(--rule);
		scroll-snap-align: start;
	}

	.day.today {
		border-color: var(--accent);
		box-shadow: inset 0 3px 0 var(--accent);
	}

	.day-name {
		margin: 0 0 2px;
		font-weight: 600;
		display: flex;
		justify-content: space-between;
		gap: 6px;
	}

	.day-name span {
		font-weight: 400;
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}

	.ep {
		display: grid;
		grid-template-columns: 40px 1fr;
		gap: 8px;
		align-items: center;
		color: inherit;
		text-decoration: none;
	}

	.ep img {
		width: 40px;
		height: 58px;
		object-fit: cover;
		border-radius: 5px;
		transition: transform 0.3s ease;
	}

	.ep-words {
		display: grid;
		min-width: 0;
		font-size: var(--text-sm);
		line-height: 1.25;
	}

	.ep-words strong {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		font-weight: 600;
	}

	.ep-words span {
		color: var(--ink-faint);
	}

	.more {
		margin: 0;
		font-size: var(--text-sm);
	}

	button.more {
		align-self: start;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ink-soft);
		cursor: pointer;
	}

	button.more:hover {
		color: var(--ink);
		text-decoration: underline;
	}

	/* Films and shows: a row of posters. */
	.posters {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: calc(clamp(130px, 15vw, 170px) * var(--poster-scale, 1));
		gap: 14px;
		overflow-x: auto;
		padding-bottom: 8px;
		scroll-snap-type: x proximity;
	}

	/* "See all": every title, wrapped, instead of the first few in one row. */
	.posters.all {
		grid-auto-flow: row;
		grid-template-columns: repeat(auto-fill, calc(clamp(130px, 15vw, 170px) * var(--poster-scale, 1)));
		grid-auto-columns: auto;
		overflow-x: visible;
	}

	.poster {
		display: grid;
		gap: 6px;
		align-content: start;
		color: inherit;
		text-decoration: none;
		scroll-snap-align: start;
	}

	.poster-pic {
		aspect-ratio: 2 / 3;
	}

	.poster strong {
		font-size: var(--text-md);
		font-weight: 600;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.owned {
		position: absolute;
		top: 8px;
		left: 8px;
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--good);
		color: #fff;
		font-size: var(--text-2xs);
		font-weight: 600;
	}

	.cw-ctx-backdrop {
		position: fixed;
		inset: 0;
		z-index: 998;
	}

	.cw-ctx-menu {
		position: fixed;
		z-index: 999;
		min-width: 200px;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 10px;
		box-shadow: 0 12px 32px rgb(0 0 0 / 50%);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.cw-ctx-menu button {
		text-align: left;
		padding: 7px 10px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--ink);
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.cw-ctx-menu button:hover {
		background: var(--surface-2);
	}

	.cw-ctx-menu hr {
		border: 0;
		border-top: 1px solid var(--rule);
		margin: 4px 0;
	}

	.cw-ctx-danger {
		color: var(--danger) !important;
	}
</style>
