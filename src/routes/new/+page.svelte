<script lang="ts">
	import { mixWeekly } from '$lib/mixWeekly';
	import { largeHomeBackdrop } from '$lib/homeBackdrop';
	import BackBar from '$lib/BackBar.svelte';
	import ContinueCard from '$lib/ContinueCard.svelte';
	import { playHref } from '$lib/tv/tiles';
	import { withBack } from '$lib/back';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { fitOnScreen } from '$lib/fitOnScreen';
	import TabIcon from '$lib/TabIcon.svelte';
	import { wording } from '$lib/altText';
	import type { ContinueItem } from '$lib/server/db/queries';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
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
	function heroMenu(event: MouseEvent) {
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

	type List = Awaited<PageData['lists']['streaming']>;
	type Item = List['items'][number];

	/* ------------------------------------------------------------ dates */

	const asDate = (d: string) => {
		const [y, m, day] = d.split('-').map(Number);
		return new Date(y, m - 1, day);
	};
	const short = (d: string) => asDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	const daysFrom = (d: string) => Math.round((asDate(d).getTime() - asDate(data.week.today).getTime()) / 86_400_000);
	/** "Today", "Yesterday", "Tomorrow", else the weekday ("Tuesday"). */
	function dayName(d: string): string {
		const n = daysFrom(d);
		if (n === 0) return 'Today';
		if (n === -1) return 'Yesterday';
		if (n === 1) return 'Tomorrow';
		return asDate(d).toLocaleDateString('en-US', { weekday: 'long' });
	}

	/** The seven days of the week strip, oldest first, ending today. */
	const days = $derived.by(() => {
		const out: string[] = [];
		const start = asDate(data.week.start);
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

	/** The week's biggest releases with a wide picture, taken in turn from each list. */
	let hero = $state<(Item & { tag: string })[]>([]);
	let heroBackdrops = $state<Record<string, string | undefined>>(data.initialHeroBackdrops ?? {});
	let heroLogos = $state<Record<string, string | undefined>>(data.initialHeroLogos ?? {});
	let shown = $state(0);
	let pending = $state(4);
	let hovered = $state(false);
	let focused = $state(false);
	let reducedMotion = $state(true);
	let manualMove = $state(0);
	function moveTo(index: number) {
		shown = (index + hero.length) % hero.length;
		manualMove += 1;
	}
	onMount(() => {
		try {
			const savedHidden = JSON.parse(localStorage.getItem(HIDDEN_HERO_STORAGE) ?? '[]');
			if (Array.isArray(savedHidden)) hiddenHeroKeys = savedHidden.filter((k): k is string => typeof k === 'string');
		} catch {}
		try {
			localStorage.setItem('catalog:thisWeekOpened', String(Date.now()));
			window.dispatchEvent(new Event('catalog:thisWeekSeen'));
		} catch {}
		const motion = matchMedia('(prefers-reduced-motion: reduce)');
		const update = () => (reducedMotion = motion.matches);
		update();
		motion.addEventListener('change', update);
		return () => motion.removeEventListener('change', update);
	});
	$effect(() => {
		const mode = homeHero;
		const allLists = {
			cinemas: data.lists.cinemas.then((l) => l.items.map((i) => ({ ...i, tag: 'In cinemas' }))),
			streaming: data.lists.streaming.then((l) => l.items.map((i) => ({ ...i, tag: 'New to stream' }))),
			shows: data.lists.shows.then((l) => l.items.map((i) => ({ ...i, tag: 'New show' }))),
			anime: data.lists.anime.then((l) => l.items.map((i) => ({ ...i, tag: i.what })))
		};
		const lists =
			mode === 'anime' ? [allLists.anime]
			: mode === 'movies' ? [allLists.cinemas, allLists.streaming]
			: mode === 'shows' ? [allLists.shows]
			: mode === 'cinemas' ? [allLists.cinemas]
			: mode === 'streaming' ? [allLists.streaming]
			: [allLists.cinemas, allLists.streaming, allLists.shows, allLists.anime];
		hero = [];
		shown = 0;
		pending = lists.length;
		let gone = false;
		const buckets: (Item & { tag: string })[][] = lists.map(() => []);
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
	$effect(() => {
		manualMove;
		if (hero.length < 2 || hovered || focused || reducedMotion) return;
		const timer = setInterval(() => {
			if (!document.hidden) shown = (shown + 1) % hero.length;
		}, 8000);
		return () => clearInterval(timer);
	});
	const featured = $derived(hero[shown]);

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

<section class="hero" data-size={homeHeroSize} class:empty={!featured && !pending} aria-label="Home"
	oncontextmenu={heroMenu}
	onmouseenter={() => (hovered = true)} onmouseleave={() => (hovered = false)}
	onfocusin={() => (focused = true)} onfocusout={(event) => { focused = event.currentTarget.contains(event.relatedTarget as Node | null); }}>
	<div class="backdrops" aria-hidden="true">
		{#each hero as item, i (item.key)}
			{#if item.backdrop}
				{@const backdrop = heroBackdrops[item.key] ?? item.backdrop}
				{@const large = largeHomeBackdrop(backdrop)}
				<picture class:on={i === shown}>
					<!-- The picture sits on the right close to its own shape, so a wide banner doesn't show only
					     its middle (owner, 2026-12-06: "still are a bit weirdly zoomed in"); the words are on the
					     banner's own dark colour beside it. (A blurred copy behind the words was dropped: "get
					     rid of that massive blur … it still covers maomao".) -->
					{#if large}
						<source media="(min-width: 900px), (min-resolution: 1.5dppx)" srcset={large} />
					{/if}
					<img src={large ?? backdrop} alt="" loading={i < 2 ? 'eager' : 'lazy'} />
				</picture>
			{/if}
		{/each}
	</div>
	<div class="hero-shade" aria-hidden="true"></div>
	<div class="hero-words">
		{#if featured}
			{#key featured.key}
				<div class="featured">
					<a class="hero-title-link" href={featured.href}>
						{#if homeLogos && heroLogos[featured.key]}
							<img class="hero-logo" src={heroLogos[featured.key]} alt={featured.title} />
						{:else}
							<h1>{featured.title}</h1>
						{/if}
					</a>
					<div class="hero-meta">
						{#if featured.year}<span class="meta-pill">{featured.year}</span>{/if}
						<span class="meta-pill">{featured.tag}</span>
						<span class="meta-pill meta-muted">{short(data.week.start)} – {short(data.week.today)}</span>
					</div>
					{#if featured.overview}<p class="blurb">{featured.overview}</p>{/if}
					<div class="hero-actions">
						<a class="hero-cta" href={featured.href}>
							<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
							<span>Watch</span>
						</a>
						<a class="hero-info-btn" href={featured.href} title="Details for {featured.title}">
							<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
							<span>Info</span>
						</a>
					</div>
				</div>
			{/key}
		{:else if pending}
			<p class="eyebrow">{short(data.week.start)} – {short(data.week.today)}</p>
			<h1>Home</h1>
			<p>Loading releases…</p>
		{:else}
			<p class="eyebrow">{short(data.week.start)} – {short(data.week.today)}</p>
			<h1>Home</h1>
			<p>No featured releases this week.</p>
		{/if}
	</div>
	{#if featured && hero.length > 1}
		<div class="slide-arrows">
			<button type="button" aria-label="Previous release" onclick={() => moveTo(shown - 1)}>‹</button>
			<button type="button" aria-label="Next release" onclick={() => moveTo(shown + 1)}>›</button>
		</div>
		<div class="slide-dots">
			{#each hero as item, i (item.key)}
				<button type="button" class:on={i === shown} aria-current={i === shown ? 'true' : undefined} aria-label="Show {item.title}" onclick={() => moveTo(i)}></button>
			{/each}
		</div>
	{/if}
</section>
</div>

{#await data.continueWatching then items}
	{@const visibleCw = items.filter((item) => !dismissedCw.has(`${item.title}:${item.type}`))}
	{#if visibleCw.length && !hiddenHome.includes('continue')}
		<section class="block"><h2 oncontextmenu={(e) => sectionMenu(e, 'continue')}>Continue watching</h2><div class="continue-list">
			{#each visibleCw as item (`${item.title}:${item.type}`)}
				{@const href = withBack(item.href ?? playHref(item.title, item.type, item.releaseYear, item.season, item.episode), '/new')}
				<ContinueCard {item} {href} oncontextmenu={(e) => openCwCtx(e, item, href)} />
			{/each}
		</div></section>
	{/if}
{/await}

{#if cwCtx}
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
		<hr />
		<button type="button" class="cw-ctx-danger" onclick={() => { removeContinue(cwCtx!.item); closeCwCtx(); }}>Remove from Continue watching</button>
	</div>
{/if}

{#if !hiddenHome.includes('watchlist')}{@render row('watchlist', 'From your watch list', data.watchList, true)}{/if}

{#snippet failure()}
	<p class="failure" role="status">Couldn't load. <button type="button" onclick={() => invalidateAll()}>Try again</button></p>
{/snippet}

{#if !hiddenHome.includes('yours')}
{#await data.yours}
	<section class="block"><h2>New episodes of your shows</h2><div class="posters loading"></div></section>
{:then yours}
	{#if yours.out.length || yours.soon.length || yours.failed}
		<section class="block">
			<h2 oncontextmenu={(e) => sectionMenu(e, 'yours')}>New episodes of your shows</h2>
			{#if yours.failed}{@render failure()}{/if}
			{#if yours.out.length}
				<div class="stills">
					{#each yours.out as item (item.key)}
						<a class="still" href={item.href}>
							<span class="still-pic">
								{#if item.backdrop}<img src={item.backdrop} alt="" loading="lazy" />{/if}
								<span class="when">{dayName(item.date)}</span>
							</span>
							<strong>{item.title}</strong>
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
								<span class="soon-words"><strong>{item.title}</strong><span class="muted">{item.what}</span></span>
								<span class="soon-day">{dayName(item.date)}</span>
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}
{/await}
{/if}

{#if !hiddenHome.includes('streaming')}{@render row('streaming', 'New movies to stream', data.lists.streaming)}{/if}
{#if !hiddenHome.includes('shows')}{@render row('shows', 'New TV shows', data.lists.shows)}{/if}
{#if !hiddenHome.includes('cinemas')}{@render row('cinemas', 'Movies in cinemas', data.lists.cinemas)}{/if}

{#if !hiddenHome.includes('anime')}
{#await data.lists.anime}
	<section class="block"><h2>Anime this week</h2><div class="week loading"></div></section>
{:then result}
	{@const anime = result.items}
	{#if anime.length || result.failed}
		<section class="block">
			<h2 oncontextmenu={(e) => sectionMenu(e, 'anime')}>Anime this week</h2>
			{#if result.failed}{@render failure()}{/if}
			{#if anime.length}
			<div class="week" {@attach toToday}>
				{#each days as d (d)}
					{@const that = anime.filter((a) => a.date === d)}
					<div class="day" class:today={d === data.week.today}>
						<p class="day-name">{dayName(d)}<span>{short(d)}</span></p>
						{#each openDays.includes(d) ? that : that.slice(0, 6) as item (item.key)}
							<a class="ep" href={item.href} title={item.title}>
								{#if item.poster}<img src={item.poster} alt="" loading="lazy" />{/if}
								<span class="ep-words"><strong>{item.title}</strong><span>{item.what}</span></span>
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
		</section>
	{/if}
{/await}
{/if}

{#if sectionAt}<ContextMenu at={sectionAt} items={sectionItems} close={() => (sectionAt = null)} />{/if}

{#snippet row(key: string, title: string, list: Promise<List>, details = false)}
	{#await list}
		<section class="block"><h2>{title}</h2><div class="posters loading"></div></section>
	{:then result}
		{@const items = result.items}
		{#if items.length || result.failed}
			<section class="block">
				<h2 oncontextmenu={(e) => sectionMenu(e, key)}>{title}</h2>
				{#if result.failed}{@render failure()}{/if}
				<div class="posters">
					{#each items as item (item.key)}
						<a class="poster" href={item.href}>
							<span class="poster-pic">
								{#if item.poster}<img src={item.poster} alt="" loading="lazy" />{/if}
								<span class="when">{details ? short(item.date) : dayName(item.date)}</span>
								{#if item.owned}<span class="owned">In your library</span>{/if}
							</span>
							<strong>{item.title}</strong>
							{#if details}<span class="muted">{item.what}</span>{/if}
						</a>
					{/each}
				</div>
			</section>
		{/if}
	{/await}
{/snippet}



<style>
	:global(.has-top-nav) .home-back,
	:global(.has-top-nav) .home-shortcuts,
	:global(.app.beside-nav) .home-back,
	:global(.app.beside-nav) .home-shortcuts {
		display: none;
	}
	.home-top {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		margin-top: -28px;
		margin-inline: calc(50% - 50vw);
	}
	:global(.app.beside-nav) .home-top {
		margin-inline: -20px;
	}
	:global(.app.beside-nav.wide) .home-top {
		margin-inline: -40px;
	}
	:global(body) {
		overflow-x: clip;
	}
	@media (max-width: 640px) {
		.home-top { margin-top: -16px; }
	}
	.home-back { grid-area: 1 / 1 / 2 / -1; }
	.hero { grid-area: 2 / 1 / 3 / -1; }
	.home-shortcuts {
		grid-area: 2 / 1 / 3 / -1;
		position: absolute;
		inset: 12px 12px auto auto;
		z-index: 1;
		display: flex;
		gap: 5px;
	}
	.home-shortcuts .btn { min-height: 36px; padding: 5px 10px; font-size: 0.85rem; }
	@media (max-width: 900px) {
		.home-back { grid-column: 1; }
		.home-shortcuts { grid-area: 1 / 2; position: relative; inset: auto; align-self: start; margin-block: -5px; }
		.home-shortcuts .btn { width: 38px; min-height: 38px; padding: 0; }
		.home-shortcuts .btn span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	}
	.continue-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(155px, 1fr)); gap: 20px 16px; }
	@media (max-width: 560px) { .continue-list { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 10px; } }
	.slide-arrows {
		position: absolute;
		right: clamp(24px, 3.2vw, 48px);
		bottom: clamp(84px, 16vh, 156px);
		z-index: 2;
		display: flex;
		gap: 10px;
	}
	.slide-arrows button {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		padding: 0;
		border: 1px solid rgb(255 255 255 / 18%);
		border-radius: 50%;
		background: rgb(10 12 18 / 68%);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
		color: #fff;
		font-size: 1.55rem;
		line-height: 1;
		cursor: pointer;
		transition: background 0.2s, border-color 0.2s, transform 0.15s;
	}
	.slide-arrows button:hover {
		background: rgb(255 255 255 / 22%);
		border-color: rgb(255 255 255 / 50%);
		transform: scale(1.06);
	}
	.slide-dots {
		position: absolute;
		left: 50%;
		bottom: 22px;
		transform: translateX(-50%);
		z-index: 2;
		display: flex;
		gap: 7px;
	}
	.slide-dots button {
		width: 8px;
		height: 8px;
		padding: 0;
		border: 0;
		border-radius: 999px;
		background: rgb(255 255 255 / 36%);
		cursor: pointer;
		transition: background 0.3s, width 0.3s;
	}
	.slide-dots button.on {
		width: 28px;
		background: #fff;
	}
	.hero.empty { min-height: 180px; }
	.failure { color: var(--ink-soft); }
	.failure button { font: inherit; color: inherit; text-decoration: underline; cursor: pointer; background: none; border: 0; padding: 0 4px; }
	/* ------------------------------------------------------------ the hero */
	.hero {
		position: relative;
		min-height: clamp(520px, 76vh, 760px);
		border-radius: 0;
		overflow: hidden;
		background: var(--paper);
		isolation: isolate;
		display: flex;
		align-items: center;
		transition: min-height 0.25s ease;
	}
	.hero[data-size='compact'] {
		min-height: clamp(320px, 42vh, 440px);
	}
	.hero[data-size='compact'] .hero-logo {
		max-height: clamp(64px, 11vh, 112px);
	}
	.hero[data-size='compact'] .hero-words {
		padding-block: clamp(28px, 3.6vw, 44px);
	}
	.hero[data-size='compact'] .slide-arrows {
		bottom: clamp(32px, 6vh, 64px);
	}
	.hero[data-size='medium'] {
		min-height: clamp(420px, 58vh, 580px);
	}
	.hero[data-size='medium'] .hero-logo {
		max-height: clamp(78px, 14vh, 142px);
	}
	.hero[data-size='medium'] .slide-arrows {
		bottom: clamp(52px, 10vh, 96px);
	}
	.hero[data-size='full'] {
		min-height: clamp(600px, 90vh, 960px);
	}
	.hero[data-size='fade'] {
		min-height: clamp(540px, 78vh, 820px);
		overflow: visible;
	}
	.hero[data-size='fade'] .backdrops {
		position: absolute;
		inset: 0 0 -520px 0;
		overflow: hidden;
		pointer-events: none;
		-webkit-mask-image: linear-gradient(
			to bottom,
			#000 0%,
			#000 32%,
			rgb(0 0 0 / 70%) 48%,
			rgb(0 0 0 / 35%) 66%,
			rgb(0 0 0 / 12%) 84%,
			transparent 100%
		);
		mask-image: linear-gradient(
			to bottom,
			#000 0%,
			#000 32%,
			rgb(0 0 0 / 70%) 48%,
			rgb(0 0 0 / 35%) 66%,
			rgb(0 0 0 / 12%) 84%,
			transparent 100%
		);
	}
	.hero[data-size='fade'] .backdrops::after {
		content: '';
		position: absolute;
		inset: 42% 0 0 0;
		backdrop-filter: blur(28px);
		-webkit-backdrop-filter: blur(28px);
		-webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 35%, #000 100%);
		mask-image: linear-gradient(to bottom, transparent 0%, #000 35%, #000 100%);
		pointer-events: none;
	}
	.hero[data-size='fade'] .hero-shade {
		inset: 0 0 -520px 0;
		background:
			linear-gradient(90deg, rgb(0 0 0 / 48%) 0%, rgb(0 0 0 / 14%) 28%, transparent 52%),
			linear-gradient(
				to bottom,
				transparent 0%,
				transparent 40%,
				color-mix(in srgb, var(--paper) 38%, transparent) 62%,
				color-mix(in srgb, var(--paper) 78%, transparent) 82%,
				var(--paper) 100%
			);
	}
	.hero[data-size='fade'] .slide-dots {
		bottom: 24px;
	}
	.hero[data-size='fade'] .slide-arrows {
		bottom: clamp(72px, 14vh, 140px);
	}
	.home-top ~ :global(section) {
		position: relative;
		z-index: 2;
	}

	.backdrops picture {
		position: absolute;
		inset: 0;
		opacity: 0;
		transform: scale(1.03);
		transition: opacity 1.1s ease, transform 1.4s cubic-bezier(0.22, 1, 0.36, 1);
	}
	.backdrops picture.on {
		opacity: 1;
		transform: scale(1);
	}
	.backdrops img {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: 62% 20%;
	}

	.hero-shade {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			linear-gradient(90deg, rgb(0 0 0 / 48%) 0%, rgb(0 0 0 / 18%) 28%, transparent 52%),
			linear-gradient(to top, var(--paper) 0%, color-mix(in srgb, var(--paper) 75%, transparent) 12%, transparent 36%);
	}

	.hero-words {
		position: relative;
		z-index: 1;
		padding: clamp(52px, 6vw, 84px) clamp(32px, 4.8vw, 72px) clamp(36px, 5vw, 56px);
		max-width: 620px;
		color: #fff;
		text-shadow: 0 2px 14px rgb(0 0 0 / 65%);
	}

	.eyebrow {
		display: inline-block;
		margin: 0 0 8px;
		padding: 3px 10px;
		border-radius: 999px;
		background: rgb(0 0 0 / 50%);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
		border: 1px solid rgb(255 255 255 / 16%);
		font-size: 0.76rem;
		font-weight: 600;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #fff;
	}

	.hero-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-bottom: 14px;
	}

	.meta-pill {
		padding: 5px 12px;
		border-radius: 999px;
		background: rgb(12 14 20 / 72%);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		border: 1px solid rgb(255 255 255 / 14%);
		color: #fff;
		font-size: 0.78rem;
		font-weight: 650;
		letter-spacing: 0.02em;
	}

	.meta-muted {
		background: rgb(12 14 20 / 56%);
		color: rgb(255 255 255 / 82%);
		font-weight: 500;
	}

	.hero-title-link {
		display: block;
		color: inherit;
		text-decoration: none;
		margin-bottom: 16px;
	}
	.hero-title-link:hover h1 {
		text-decoration: underline;
		text-underline-offset: 6px;
		text-decoration-thickness: 2px;
	}

	.hero-logo {
		display: block;
		max-height: clamp(92px, 17vh, 178px);
		max-width: min(460px, 44vw);
		width: auto;
		height: auto;
		object-fit: contain;
		object-position: left center;
		filter: drop-shadow(0 8px 28px rgb(0 0 0 / 62%));
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(2.1rem, 4.2vw, 3.5rem);
		font-weight: 800;
		line-height: 1.04;
		letter-spacing: -0.025em;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		text-shadow: 0 4px 24px rgb(0 0 0 / 62%);
	}

	.featured {
		display: grid;
		gap: 0;
		animation: rise 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(10px);
		}
	}

	.blurb {
		margin: 0 0 22px;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		color: rgb(255 255 255 / 90%);
		font-size: 0.96rem;
		line-height: 1.54;
		max-width: 52ch;
		text-shadow: 0 1px 10px rgb(0 0 0 / 75%);
	}

	.hero-actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.hero-cta {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 12px 30px;
		border-radius: 999px;
		background: #fff;
		color: #0b0d12;
		font-size: 0.98rem;
		font-weight: 700;
		text-decoration: none;
		text-shadow: none;
		box-shadow: 0 8px 24px rgb(0 0 0 / 38%);
		transition: transform 0.15s, background 0.15s;
	}
	.hero-cta:hover {
		background: rgb(255 255 255 / 90%);
		transform: translateY(-1px);
	}

	.hero-info-btn {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 12px 22px;
		border-radius: 999px;
		background: rgb(12 14 20 / 68%);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
		border: 1px solid rgb(255 255 255 / 22%);
		color: #fff;
		font-size: 0.96rem;
		font-weight: 600;
		text-decoration: none;
		text-shadow: none;
		transition: background 0.15s, border-color 0.15s, transform 0.15s;
	}
	.hero-info-btn:hover {
		background: rgb(255 255 255 / 22%);
		border-color: rgb(255 255 255 / 50%);
		transform: translateY(-1px);
	}

	/* ------------------------------------------------------------ sections */
	.block {
		margin-top: 34px;
	}

	h2 {
		margin: 0 0 12px;
		font-family: var(--display);
		font-size: 1.5rem;
	}

	h3 {
		margin: 22px 0 8px;
		font-size: 1rem;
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
		font-size: 0.75rem;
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
		font-weight: 650;
		display: flex;
		justify-content: space-between;
		gap: 6px;
	}

	.day-name span {
		font-weight: 400;
		color: var(--ink-faint);
		font-size: 0.85rem;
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
		font-size: 0.85rem;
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
		font-size: 0.85rem;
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
		font-size: 0.9rem;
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
		font-size: 0.7rem;
		font-weight: 600;
	}

	@media (max-width: 640px) {
		.hero {
			min-height: 400px;
			padding-bottom: 36px;
		}
		.hero-logo {
			max-height: 68px;
			max-width: 72vw;
		}
		.slide-arrows {
			right: 16px;
			bottom: 16px;
		}
		.slide-arrows button {
			width: 36px;
			height: 36px;
			font-size: 1.3rem;
		}
		.backdrops img { object-position: 55% 28%; width: 100%; -webkit-mask-image: none; mask-image: none; }
		/* (The words are over the picture here: dark behind them.) */
		.hero-shade { background: linear-gradient(to top, var(--paper) 0%, rgb(10 12 18 / 65%) 48%, transparent 86%); }

		.update {
			grid-template-columns: 1fr;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.backdrops picture { transition: none; }
		.featured {
			animation: none;
		}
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
		font-size: 0.85rem;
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
		color: var(--bad, #f87171) !important;
	}
</style>
