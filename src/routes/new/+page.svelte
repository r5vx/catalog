<script lang="ts">
	import { mixWeekly } from '$lib/mixWeekly';
	import HomeHero from '$lib/HomeHero.svelte';
	import HomeNotifications from '$lib/HomeNotifications.svelte';
	import WrappedCard from '$lib/WrappedCard.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import MyProfileButton from '$lib/MyProfileButton.svelte';
	import SectionNav from '$lib/SectionNav.svelte';
	import ContinueCard from '$lib/ContinueCard.svelte';
	import MoreButton from '$lib/MoreButton.svelte';
	import ScrollArrows from '$lib/ScrollArrows.svelte';
	import { ContinueCards } from '$lib/continueCards.svelte';
	import { KeptFromFriends } from '$lib/keptFromFriends.svelte';
	import { resumeHref } from '$lib/tv/tiles';
	import { withBack } from '$lib/back';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import TabIcon from '$lib/TabIcon.svelte';
	import MangaCard from '$lib/MangaCard.svelte';
	import { wording } from '$lib/altText';
	import { onMount, type ComponentProps, untrack } from 'svelte';
	import type { PageData } from './$types';
	import { daysBetween, relativeDay, shortDay, weekday } from '$lib/dates';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { HOME_HERO_MODES, HOME_HERO_SIZES, homeSectionName, isHomeHeroMode, isHomeHeroSize, type HomeHeroMode, type HomeHeroSize } from '$lib/homeSections';
	import { saveAndShow } from '$lib/save.svelte';

	let { data }: { data: PageData } = $props();

	/* Sections hidden by right-clicking their heading (or in Settings → Personalization → Home). */
	const hiddenHome = $derived<string[]>(page.data.hiddenHome ?? []);
	const homeHero = $derived<HomeHeroMode>(isHomeHeroMode(page.data.homeHero) ? page.data.homeHero : 'all');
	const heroModes = $derived(HOME_HERO_MODES.filter((m) => !(m.key === 'anime' && page.data.hideAnime) && !(m.key === 'comics' && page.data.hideManga)));
	const homeHeroSize = $derived<HomeHeroSize>(isHomeHeroSize(page.data.homeHeroSize) ? page.data.homeHeroSize : 'large');
	const homeLogos = $derived<boolean>(page.data.homeLogos !== false);
	let sectionAt = $state<{ x: number; y: number } | null>(null);
	let sectionItems = $state<MenuItem[]>([]);
	const saveHidden = (hidden: string[]) => saveAndShow('/api/tabs', { hidden, home: true });
	const saveHeroMode = (homeHero: HomeHeroMode) => saveAndShow('/api/tabs', { homeHero });
	const saveHeroSize = (homeHeroSize: HomeHeroSize) => saveAndShow('/api/tabs', { homeHeroSize });
	const saveHomeLogos = (homeLogos: boolean) => saveAndShow('/api/tabs', { homeLogos });
	function heroMenu(event: MouseEvent, featured?: { key: string; title: string }) {
		event.preventDefault();
		sectionItems = [
			{ heading: 'Home slideshow' },
			...heroModes.map((m) => ({
				label: m.label,
				picked: homeHero === m.key,
				run: () => void saveHeroMode(m.key)
			})),
			'-' as const,
			{ heading: 'Size' },
			...HOME_HERO_SIZES.map((s) => ({
				label: s.label,
				picked: homeHeroSize === s.key,
				run: () => void saveHeroSize(s.key)
			})),
			'-' as const,
			{ label: 'Custom title logos', checked: homeLogos, run: () => void saveHomeLogos(!homeLogos) },
			...(featured ? ['-' as const, { label: `Hide "${featured.title}" from Home`, run: () => hideHeroTitle(featured.key) }] : []),
			...(hiddenHeroKeys.length ? [{ label: `Restore hidden Home titles (${hiddenHeroKeys.length})`, run: restoreHiddenHero }] : []),
			...(hiddenHome.length ? ['-' as const, { heading: 'Hidden Home sections' }, ...hiddenHome.map((one) => ({ label: `Show ${homeSectionName(one)} again`, run: () => void saveHidden(hiddenHome.filter((k) => k !== one)) }))] : []),
			'-' as const,
			{ label: 'Personalization settings', run: () => void goto('/settings/personalization') }
		];
		sectionAt = menuAt(event, sectionItems.length);
	}
	function sectionMenu(event: MouseEvent, key: string) {
		event.preventDefault();
		sectionItems = [
			{ label: `Hide ${homeSectionName(key)}`, run: () => void saveHidden([...new Set([...hiddenHome, key])]) },
			...(hiddenHome.length ? ['-' as const, ...hiddenHome.map((one) => ({ label: `Show ${homeSectionName(one)} again`, run: () => void saveHidden(hiddenHome.filter((k) => k !== one)) }))] : [])
		];
		sectionAt = menuAt(event, sectionItems.length);
	}
	const t = (text: string) => wording(page.data.altMode, text);

	const friends = new KeptFromFriends(() => data.hiddenTokens ?? []);
	const watching = new ContinueCards(friends);
	/** A card's own menu, not the one of its row. */
	function cardMenu(e: MouseEvent, items: MenuItem[]) {
		e.stopPropagation();
		sectionItems = items;
		sectionAt = menuAt(e, items.length);
	}
	const readingMenu = (e: MouseEvent, { key, title }: { key: string; title: string }, href: string) =>
		cardMenu(e, [
			{ label: 'Continue reading', run: () => void goto(href) },
			friends.line(title),
			'-',
			// (Off this row only: it stays in the library with its status and read chapters.)
			{ label: 'Remove from Continue reading', danger: true, run: () => void saveAndShow('/api/manga/reading', { series: key }, 'DELETE') }
		]);

	/* ------------------------------------------------------------ dates */

	/** On a poster or a list: "Today", "Yesterday", "3 days ago", "In 3 days", "Dec 4" (src/lib/dates.ts). */
	const dayName = (d: string) => relativeDay(d, (data.week?.today ?? ''));
	/** A day of the anime week strip, which shows its date beside it: "Today", "Yesterday", else the weekday. */
	function stripDay(d: string): string {
		const n = daysBetween(data.week?.today ?? '', d);
		return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : weekday(d);
	}

	/** The seven days of the week strip, oldest first, ending today. */
	const days = $derived.by(() => {
		const start = data.week?.start ?? data.week?.today;
		if (!start) return [];
		return Array.from({ length: 7 }, (_, i) => {
			const day = new Date(`${start}T12:00:00`);
			day.setDate(day.getDate() + i);
			return day.toLocaleDateString('en-CA');
		});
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
	let heroBackdrops = $state<Record<string, string | undefined>>(untrack(() => data.initialHeroBackdrops ?? {}));
	let heroLogos = $state<Record<string, string | undefined>>(untrack(() => data.initialHeroLogos ?? {}));
	let pending = $state(4);
	onMount(() => {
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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="home-top" oncontextmenu={(e) => { if (e.defaultPrevented) return; heroMenu(e); }}>
<div class="home-back"><BackBar /></div>

<!-- As at the top of the library (LibraryHeader): your picture, Add, and every section in a row. -->
<div class="home-shortcuts">
	<MyProfileButton />
	<a href="/entry/new" class="btn action-chip"><TabIcon name="add" />{t('alt:Add')}</a>
</div>
<div class="home-sections"><SectionNav /></div>

{#key homeHero + ':' + hiddenHeroKeys.join(',')}
	<HomeHero {hero} {heroBackdrops} {heroLogos} {homeHeroSize} {homeLogos}
		pending={pending > 0} action={homeHero === 'comics' ? 'Start reading' : 'Watch'}
		context={homeHero === 'comics' ? 'Trending now' : ''} onmenu={heroMenu} />
{/key}
</div>

<!-- (Under the banner like the other rows: inside .home-top it sat over the banner's corner, clipped.) -->
{#if data.wrapped}<WrappedCard offer={data.wrapped} />{/if}
<HomeNotifications />

<!-- The library's own rows share the width: with only a few of them (or a few things in them)
     they sit side by side instead of leaving the right half of Home empty. -->
{#snippet failure()}
	<p class="failure" role="status">Couldn't load. <button type="button" onclick={() => invalidateAll()}>Try again</button></p>
{/snippet}
<div class="home-library">
{#await data.continueWatching then items}
	{@const cards = watching.left(items)}
	{#if cards.length && !hiddenHome.includes('continue')}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<section class="block" oncontextmenu={(e) => sectionMenu(e, 'continue')}><h2>Continue watching</h2><div class="continue-list">
			{#each cards as item (`${item.type}:${item.liveKey ?? item.title}`)}
				{@const href = withBack(resumeHref(item), '/new')}
				{@const menuFor = (e: MouseEvent) => cardMenu(e, watching.menu(item, href))}
				<div class="has-more" oncontextmenu={menuFor}><ContinueCard {item} {href} /><MoreButton onopen={menuFor} /></div>
			{/each}
		</div></section>
	{/if}
{/await}

{#await data.continueReading then reading}
{#if reading.length && !page.data.hideManga && !hiddenHome.includes('reading')}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<section class="block" oncontextmenu={(e) => sectionMenu(e, 'reading')}><h2>Continue reading</h2><div class="continue-list">
		{#each reading as item (item.key)}
			{@const href = withBack(item.href, '/new')}
			{@const menuFor = (e: MouseEvent) => readingMenu(e, item, href)}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="has-more" oncontextmenu={menuFor}>
				<MangaCard title={item.title} cover={item.cover} fallbackCover={item.fallbackCover} {href} subtitle={item.subtitle} progress={item.progress} />
				<MoreButton onopen={menuFor} />
			</div>
		{/each}
	</div></section>
{/if}
{/await}

{#if !hiddenHome.includes('watchlist')}{@render row('watchlist', 'From your Want to watch list', data.watchList, { what: true, exact: true })}{/if}

{#if !hiddenHome.includes('yours')}
{#await data.yours}
	<section class="block"><h2>Updates</h2><div class="posters loading"></div></section>
{:then yours}
	{#if yours.out.length || yours.soon.length || yours.failed}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<section class="block" oncontextmenu={(e) => sectionMenu(e, 'yours')}>
			<h2>Updates</h2>
			{#if yours.failed}{@render failure()}{/if}
			{#if yours.out.length}
				<div class="stills">
					{#each yours.out as item (item.key)}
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
		</section>
	{/if}
{/await}
{/if}
</div>

{#if !hiddenHome.includes('popular')}{@render row('popular', 'Popular right now', data.lists.popular.then(({ items, failed }) => ({ items: items.map((item) => ({ ...item, date: '' })), failed })), { what: true })}{/if}
{#if !hiddenHome.includes('streaming')}{@render row('streaming', 'New movies to stream', data.lists.streaming)}{/if}
{#if !hiddenHome.includes('shows')}{@render row('shows', 'New shows and seasons', data.lists.shows, { what: true })}{/if}
{#if !hiddenHome.includes('cinemas')}{@render row('cinemas', 'Movies in cinemas', data.lists.cinemas)}{/if}

{#if !page.data.hideAnime && !hiddenHome.includes('anime')}
{#await data.lists.anime}
	<section class="block"><h2>Anime this week</h2><div class="week loading"></div></section>
{:then result}
	{@const anime = result.items}
	{#if anime.length || result.failed}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<section class="block" oncontextmenu={(e) => sectionMenu(e, 'anime')}>
			<h2>Anime this week</h2>
			{#if result.failed}{@render failure()}{/if}
			{#if anime.length}
			<ScrollArrows label="Anime this week">
			<div class="week" {@attach toToday}>
				{#each days as d (d)}
					{@const that = anime.filter((a) => a.date === d)}
					<div class="day" class:today={d === (data.week?.today ?? '')}>
						<p class="day-name">{stripDay(d)}<span>{shortDay(d)}</span></p>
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
			</ScrollArrows>
			{/if}
		</section>
	{/if}
{/await}
{/if}

{#if !page.data.hideManga && !hiddenHome.includes('comics')}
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
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<section class="block" oncontextmenu={(e) => sectionMenu(e, key)}>
				<h2>{title}</h2>
				{#if result.failed}{@render failure()}{/if}
				<ScrollArrows label={title}>
				<div class="posters">
					{#each items as item (item.key)}
						<a class="poster" href={item.href}>
							<span class="poster-pic">
								{#if item.poster}<img src={item.poster} alt="" loading="lazy" onerror={(event) => {
									if (item.fallback && event.currentTarget.getAttribute('src') !== item.fallback) event.currentTarget.setAttribute('src', item.fallback);
								}} />{/if}
								{#if item.date}<span class="when">{show.exact ? shortDay(item.date) : dayName(item.date)}</span>{/if}
								{#if item.owned}<span class="owned">In your library</span>{/if}
							</span>
							<strong data-no-translate>{item.title}</strong>
							{#if show.what}<span class="muted">{item.what}</span>{/if}
						</a>
					{/each}
				</div>
				</ScrollArrows>
			</section>
		{/if}
	{/await}
{/snippet}



<style>
	/* The sidebar is only there from 901px; below that (phones, small windows) Home needs its own
	   way to everywhere else. */
	.home-back,
	.home-shortcuts,
	.home-sections {
		display: none;
	}
	@media (max-width: 900px) {
		:global(.app:not(.has-top-nav)) .home-back,
		:global(.app:not(.has-top-nav)) .home-sections {
			display: block;
		}
		:global(.app:not(.has-top-nav)) .home-shortcuts {
			display: flex;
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
	/* (The banner under them goes from edge to edge; these keep the page's own margin.) */
	.home-back {
		align-self: center;
		padding-inline-start: 14px;
	}
	.home-back :global(.bar) {
		margin: 0;
	}
	.home-shortcuts {
		align-items: center;
		gap: 8px;
		padding: 10px 14px 10px 0;
	}
	.home-shortcuts .btn {
		height: 38px;
		box-sizing: border-box;
		padding: 0 14px;
		gap: 7px;
	}
	.home-sections {
		grid-area: 2 / 1 / 3 / -1;
		padding: 0 14px 12px;
	}
	.home-library {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 0;
	}
	.home-library > .block {
		flex: none;
		width: 100%;
		min-width: 0;
		max-width: none;
	}
	.continue-list .has-more { position: relative; min-width: 0; }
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
		scrollbar-width: none;
	}
	.posters::-webkit-scrollbar,
	.week::-webkit-scrollbar {
		display: none;
	}
	.week {
		scrollbar-width: none;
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
</style>
