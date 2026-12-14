<script lang="ts" module>
	import type { Sport } from './live';

	type Page = { items: FeedItem[]; next: number | null; counts: Record<string, number>; games: Record<string, number> };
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
		return fetch(`/api/live/replays?feed=1&${filters}&offset=${offset}`, { signal }).then(async (response) => {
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

	type FeedItem = {
		from: 'recent' | 'channel';
		id: string;
		sport: Sport;
		game?: string;
		title: string;
		line: string;
		date: string;
		poster: string | null;
		condensed?: number | null;
		channel?: string;
	};
</script>

<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { tvFocus } from './tvNav';
	import { goto } from '$app/navigation';
	import channels from './sportsChannels.json';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import GameArt from './GameArt.svelte';
	import PublisherLink from './PublisherLink.svelte';
	import { onReachBottom } from './infiniteScroll';
	import { replayHref } from './live';
	import { appleMobile, catalogDesktop } from './youtubeDevice';

	let { filters, counts, games, search }: {
		filters: string;
		counts?: (counts: Record<string, number>) => void;
		games?: (games: Record<string, number>) => void;
		search?: (query: string) => void;
	} = $props();

	let items = $state<FeedItem[]>([]);
	let next = $state<number | null>(null);
	let failed = $state(false);
	let busy = $state(false);
	let retry = $state(0);
	let device = $state<'apple' | 'desktop' | 'other'>('other');
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	/** On Catalog's TV screens (src/routes/tv), moved with the remote. */
	let onTvScreen = $state(false);
	onMount(() => {
		onTvScreen = Boolean(document.querySelector('[data-tv-app]'));
		device = appleMobile(navigator.userAgent, navigator.maxTouchPoints) ? 'apple' : catalogDesktop(navigator.userAgent) ? 'desktop' : 'other';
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

	const hrefFor = (item: FeedItem) =>
		item.from === 'recent'
			? replayHref(item)
			: device === 'apple'
				? `/api/youtube/play?scope=replay&open=1&v=${encodeURIComponent(item.id)}`
				: device === 'desktop'
					? `/watch?publisherReplay=${encodeURIComponent(item.id)}`
					: null;
	const youtubeHref = (item: FeedItem) => `https://www.youtube.com/watch?v=${encodeURIComponent(item.id)}`;
	const copyLink = async (item: FeedItem) => {
		const url = item.from === 'channel' ? youtubeHref(item) : new URL(replayHref(item), location.origin).href;
		try {
			await navigator.clipboard.writeText(url);
		} catch {}
	};

	function openMenu(event: MouseEvent, item: FeedItem) {
		const href = hrefFor(item);
		menuItems = [
			...(href ? [{ label: 'Play', run: () => void goto(href) } as MenuItem] : []),
			{ label: `More from ${item.channel || item.line.split(' · ')[0]}`, run: () => search?.(item.channel || item.line.split(' · ')[0]) },
			'-',
			...(item.from === 'channel' ? [{ label: 'Open on YouTube', run: () => window.open(youtubeHref(item), '_blank', 'noopener,noreferrer') } as MenuItem] : []),
			{ label: 'Copy link', run: () => void copyLink(item) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>

<section aria-label="Replays">
	{#if items.length}
		<ul class="replays" data-tv-row data-tv-grid>
			{#each items as item (item.id)}
				{@const href = hrefFor(item)}
				<li>
					<a
						class="replay"
						class:unavailable={!href}
						{href}
						aria-disabled={!href}
						tabindex="0"
						data-tv-item
						oncontextmenu={(event) => openMenu(event, item)}
					>
						<span class="art"><GameArt sport={item.sport} poster={item.poster} /></span>
						<span class="kind">{item.game || item.channel || item.sport}</span>
						<strong title={item.title} data-no-translate>{item.title}</strong>
						<small>{item.line}</small>
						{#if item.from === 'recent' && item.condensed}<small>Condensed, {item.condensed} min</small>{/if}
					</a>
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
	.replay { display: grid; align-content: start; gap: .35rem; color: inherit; text-decoration: none; border-radius: .5rem; }
	.replay:hover strong { text-decoration: underline; }
	.replay.unavailable { cursor: default; }
	.art { display: block; }
	.kind { justify-self: start; font-size: .72rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; padding: .15rem .5rem; border-radius: 999px; background: var(--accent-bg, #2c1a1d); color: var(--accent, #e994c2); }
	small, .faint { color: var(--muted, var(--ink-faint, #aaa)); }
	details { margin-top: .5rem; }
	summary { cursor: pointer; }
	.publishers { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: .5rem; padding: .75rem 0; }
	button { padding: .45rem .8rem; }
</style>
