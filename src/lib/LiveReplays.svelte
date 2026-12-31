<script lang="ts" module>
	import type { ReplayCard } from './live';

	type Page = { items: ReplayCard[]; next: number | null; counts: Record<string, number>; games: Record<string, number> };
	/**
	 * What was shown for each filter (kept while Catalog is open, 10 minutes), so coming back to
	 * Replays or to a sport shows it at once instead of loading again.
	 */
	const shownBefore = new Map<string, Page & { at: number }>();
	const KEEP_MS = 10 * 60_000;
	function remember(filters: string, page: Page) {
		shownBefore.delete(filters);
		shownBefore.set(filters, { ...page, at: Date.now() });
		if (shownBefore.size > 12) shownBefore.delete(shownBefore.keys().next().value!);
	}
	/** The next page, asked for while the one before is looked at (scrolling never waits long). */
	let ahead: { key: string; page: Promise<Page | null> } | null = null;
	function askPage(filters: string, offset: number, signal?: AbortSignal): Promise<Page> {
		return fetch(`/api/live/replays?${filters}&offset=${offset}`, { signal }).then(async (response) => {
			if (!response.ok) throw new Error();
			return response.json();
		});
	}
	function fetchAhead(filters: string, offset: number | null) {
		if (offset === null) return;
		const key = `${filters}|${offset}`;
		if (ahead?.key === key) return;
		ahead = { key, page: askPage(filters, offset).catch(() => null) };
	}
</script>

<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { tvFocus } from './tvNav';
	import { goto } from '$app/navigation';
	import channels from './sportsChannels.json';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import GameArt from './GameArt.svelte';
	import MoreButton from './MoreButton.svelte';
	import PublisherLink from './PublisherLink.svelte';
	import { copyText } from './copyText.svelte';
	import { onReachBottom } from './infiniteScroll';
	import { replayHref } from './live';
	import { opensYouTube, videoFromShare, youtubePage } from './youtubeDevice';

	let { filters, counts, games, search }: {
		filters: string;
		counts?: (counts: Record<string, number>) => void;
		games?: (games: Record<string, number>) => void;
		search?: (query: string) => void;
	} = $props();

	let items = $state.raw<ReplayCard[]>([]);
	let next = $state<number | null>(null);
	let failed = $state(false);
	let busy = $state(false);
	let retry = $state(0);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	/** On Catalog's TV screens (src/routes/tv), moved with the remote. */
	let onTvScreen = $state(false);
	onMount(() => {
		onTvScreen = Boolean(document.querySelector('[data-tv-app]'));
	});

	$effect(() => {
		const controller = new AbortController();
		const query = filters;
		void retry;
		failed = false;
		const kept = untrack(() => shownBefore.get(query));
		if (kept && Date.now() - kept.at < KEEP_MS) {
			items = kept.items;
			next = kept.next;
			busy = false;
			counts?.(kept.counts);
			games?.(kept.games);
			fetchAhead(query, kept.next);
			return;
		}
		items = [];
		next = 0;
		busy = true;
		askPage(query, 0, controller.signal)
			.then((page) => {
				if (controller.signal.aborted) return;
				items = page.items;
				next = page.next;
				counts?.(page.counts);
				games?.(page.games);
				remember(query, page);
				fetchAhead(query, page.next);
			})
			.catch(() => {
				if (!controller.signal.aborted) failed = true;
			})
			.finally(() => {
				if (!controller.signal.aborted) busy = false;
			});
		return () => controller.abort();
	});

	function more() {
		if (busy || failed || next === null) return;
		const offset = next;
		const query = filters;
		busy = true;
		failed = false;
		const key = `${query}|${offset}`;
		// The TV's highlight on More (an arrow held down): it goes on to the first of the new ones.
		const onMore = Boolean(document.activeElement?.classList.contains('more') && document.querySelector('[data-tv-app]'));
		const before = items.length;
		const early = ahead?.key === key ? ahead.page : null;
		(early ? early.then((page) => page ?? askPage(query, offset)) : askPage(query, offset))
			.then((page) => {
				// Another sport picked meanwhile: that one's list is showing.
				if (query !== filters) return;
				items = [...items, ...page.items];
				next = page.next;
				counts?.(page.counts);
				games?.(page.games);
				remember(query, { items, next, counts: page.counts, games: page.games });
				fetchAhead(query, page.next);
				if (onMore && page.items.length && document.activeElement?.classList.contains('more')) {
					void tick().then(() => tvFocus(document.querySelectorAll<HTMLElement>('.replays [data-tv-item]')[before] ?? null));
				}
			})
			.catch(() => {
				if (query === filters) failed = true;
			})
			.finally(() => {
				if (query === filters) busy = false;
			});
	}

	/** Where a replay plays: in Catalog's player, except an official channel's on a phone or in a browser (in YouTube). */
	const hrefFor = (item: ReplayCard) => {
		const video = videoFromShare(item.id);
		return video && opensYouTube(navigator.userAgent) ? youtubePage(video) : replayHref(item);
	};

	function openMenu(event: MouseEvent, item: ReplayCard) {
		const video = videoFromShare(item.id);
		const href = hrefFor(item);
		menuItems = [
			...(href.startsWith('/') ? [{ label: 'Play', run: () => void goto(href) }] : []),
			...(video ? [{ label: 'Open on YouTube', run: () => void window.open(youtubePage(video), '_blank', 'noopener,noreferrer') }] : []),
			...(search && item.channel ? [{ label: `More from ${item.channel}`, run: () => search(item.channel) }] : []),
			{ label: 'Copy link', run: () => void copyText(video ? youtubePage(video) : new URL(href, location.origin).href) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>

<section aria-label="Replays">
	{#if items.length}
		<ul class="replays" data-tv-row data-tv-grid>
			{#each items as item (item.id)}
				<li class="has-more">
					<a class="replay" href={hrefFor(item)} data-tv-item oncontextmenu={(event) => openMenu(event, item)}>
						<span class="art"><GameArt sport={item.sport} poster={item.poster} /></span>
						<span class="kind">{item.kind}</span>
						<strong title={item.title} data-no-translate>{item.title}</strong>
						{#if item.line}<small>{item.line}</small>{/if}
					</a>
					{#if !onTvScreen}<MoreButton onopen={(event) => openMenu(event, item)} />{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if failed}
		<p class="faint">Couldn’t load replays. <button type="button" data-tv-item onclick={() => retry++}>Retry</button></p>
	{:else if busy && !items.length}
		<p class="faint">Loading replays…</p>
	{:else if !items.length}
		<p class="faint">No matching replays.</p>
	{/if}
	<!-- Stays while the next page loads: a TV's highlight on it was lost, and the next arrow jumped to the top. -->
	{#if next !== null && !failed && (items.length || !busy)}
		<div data-tv-row><button class="more" type="button" data-tv-item use:onReachBottom={busy ? null : more} onclick={more}>{busy ? 'Loading…' : 'More replays'}</button></div>
	{/if}

	<!-- On a TV, only at the very end: below an endless list, an arrow held down went past More
	     onto it while the next page loaded, instead of on into the new games. -->
	{#if !onTvScreen || next === null}
	<details data-tv-row data-tv-grid>
		<summary data-tv-item>Browse all {channels.length} sports and esports channels</summary>
		<div class="publishers">
			{#each channels as channel (channel.path)}<PublisherLink path={channel.path} label={channel.name} />{/each}
		</div>
	</details>
	{/if}
</section>

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	section { display: grid; gap: 1rem; }
	.replays { padding: 0; margin: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); gap: 1rem; }
	li { position: relative; }
	.replay { display: grid; align-content: start; gap: .35rem; color: inherit; text-decoration: none; border-radius: .5rem; }
	.replay:hover strong { text-decoration: underline; }
	.art { display: block; }
	.kind { justify-self: start; font-size: var(--text-2xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; padding: .15rem .5rem; border-radius: 999px; background: var(--accent-bg, #2c1a1d); color: var(--accent, #e994c2); }
	small, .faint { color: var(--ink-faint); }
	details { margin-top: .5rem; }
	summary { cursor: pointer; }
	.publishers { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .5rem; padding: .75rem 0; }
	button { padding: .45rem .8rem; }
	/* On a phone, two compact cards a row: more games in view while browsing or searching. */
	@media (max-width: 620px) {
		.replays { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .8rem; }
		.replay { gap: .2rem; }
		.kind { font-size: .62rem; padding: .1rem .4rem; }
		.replay strong { font-size: .9rem; line-height: 1.25; }
		.replay small { font-size: .72rem; line-height: 1.25; }
	}
</style>
