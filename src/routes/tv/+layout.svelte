<script lang="ts">
	import Icon, { type IconName } from '$lib/Icon.svelte';
	import { page } from '$app/state';
	import { afterNavigate, goto, pushState } from '$app/navigation';
	import { startTvNav, tvBack, tvFocus, tvSpot, MENU_SCREENS, type TvSpot } from '$lib/tvNav';
	import { together, type RoomState } from '$lib/watchTogether.svelte';
	import { watchHref } from '$lib/friendLinks';
	import TvMenu from '$lib/tv/TvMenu.svelte';
	import Wordmark from '$lib/Wordmark.svelte';
	import { themePack } from '$lib/themePacks';
	import ThisWeekDot from '$lib/ThisWeekDot.svelte';
	import { p } from '$lib/altText';
	import { onMount, tick, type Snippet } from 'svelte';
	import type { LayoutData } from './$types';

	/**
	 * Catalog on a TV, made for the remote (the TV app opens here; see src/lib/tvNav.ts for how
	 * the arrows move). A menu down the left like Netflix's, and the screen beside it. Everything
	 * is sized from the screen's width, so it reads the same from the sofa on any TV, and kept in
	 * from the edges, which some TVs cut off.
	 */
	let { data, children }: { data: LayoutData; children: Snippet } = $props();
	let app: HTMLElement | undefined = $state();
	/** A poster's menu is open: everything else is out of reach until it closes. */
	let menuOpen = $state(false);

	/** The picture for each menu entry (src/lib/Icon.svelte). */
	const TV_ICON: Record<string, IconName> = {
		search: 'search',
		library: 'library',
		home: 'home',
		movie: 'film',
		all: 'layout-grid',
		friends: 'users',
		live: 'tv',
		twitch: 'video',
		games: 'gamepad',
		youtube: 'square-play'
	};
	const MENU = [
		{ href: '/tv/search', label: 'Search', icon: 'search' },
		{ href: '/tv', label: 'Library', icon: 'library' },
		{ href: '/tv/new', label: 'Home', icon: 'home' },
		// Movies, TV Shows and Anime are one entry; the three are along the top of its screen
		// (owner, 2026-12-03: the TV's menu was too long).
		{ href: '/tv/browse/movies', label: 'Browse', icon: 'movie' },
		{ href: '/tv/library', label: 'All titles', icon: 'all' },
		{ href: '/tv/friends', label: 'Friends', icon: 'friends' },
		{ href: '/tv/live', label: 'Live TV', icon: 'live' },
		{ href: '/games', label: 'Games', icon: 'games' },
		{ href: '/tv/twitch', label: 'Twitch', icon: 'twitch' },
		{ href: '/tv/youtube', label: 'YouTube', icon: 'youtube' },
		{ href: '/tv/settings', label: 'Settings', icon: 'settings' }
	] as const;

	// "Who's watching?" fills the screen, with no menu.
	const picking = $derived(page.url.pathname.startsWith('/tv/profiles'));

	const here = (href: string) =>
		href === '/tv' ? page.url.pathname === '/tv' : page.url.pathname.startsWith(href.startsWith('/tv/browse') ? '/tv/browse' : href);

	/*
	 * The TV app before 1.2 handles Back itself: back a page, or out of the app when there's none —
	 * so Back on Home closed Catalog. A spare step in the history (same page, marked tvGuard) is
	 * what Back takes off there instead, and Catalog then does what Back should (opens the menu,
	 * then goes Home) and puts the step back. With that app Back never leaves; the remote's Home
	 * button does. (TV app 1.2 asks Catalog first, so the spare step is never used there.)
	 */
	let guardedPath = '';
	async function guard() {
		const path = page.url.pathname;
		if (!MENU_SCREENS.test(path) || page.state.tvGuard) return;
		await tick();
		pushState('', { tvGuard: true });
		guardedPath = path;
	}
	onMount(() => {
		const onPop = () =>
			setTimeout(() => {
				// Only the spare step coming off: still the same page, now without the mark.
				if (location.pathname !== guardedPath || page.state.tvGuard) return;
				tvBack();
				guard();
			}, 0);
		window.addEventListener('popstate', onPop);
		return () => window.removeEventListener('popstate', onPop);
	});

	/*
	 * Someone in the watch-together room started something (Friends → Watch along put this TV in
	 * it): Join or Not now, highlighted as it comes up. The computer's corner box can't be reached
	 * with the remote on these screens (lib/ChatOverlay.svelte); in the player it can.
	 */
	let joinButton = $state<HTMLButtonElement | null>(null);
	let beforeOffer: TvSpot | null = null;
	const offer = $derived(together.offer);
	$effect(() => {
		if (!offer || !joinButton) return;
		beforeOffer ??= tvSpot();
		tvFocus(joinButton);
	});
	const offerLabel = (state: RoomState) => (state.type === 'tv' && state.season ? `${state.title} S${state.season}E${state.episode}` : state.title);
	async function joinOffer(state: RoomState) {
		together.offer = beforeOffer = null;
		await goto(watchHref(state));
	}
	function skipOffer() {
		startTvNav(app ?? null, beforeOffer);
		together.offer = beforeOffer = null;
	}

	// Each screen starts with something highlighted; Back, on what was highlighted there before (restored after this).
	afterNavigate(() => {
		startTvNav(app ?? null, null);
		guard();
	});
	export const snapshot = {
		capture: () => tvSpot(),
		restore: (spot: TvSpot | null) => {
			if (spot) startTvNav(app ?? null, spot);
		}
	};
</script>

<div class="tv-app" data-tv-app bind:this={app}>
	{#if !picking}
	<nav class="tv-nav" data-tv-nav aria-label="Menu" inert={menuOpen}>
		<!-- The logo: the pink dot while the menu is shut, the whole name once it opens. Not a stop for the remote. -->
		<div class="brand" aria-hidden="true">
			<span class="brand-dot" style:--logo-dot={page.data.logo?.dot || null}></span>
			{#if page.data.altMode && themePack(page.data.theme)}
				<span class="brand-full"><Wordmark height="2.1vw" text={p('Catalog')} /></span>
			{:else if page.data.altMode}
				<span class="brand-full brand-words">{p('Catalog')}</span>
			{:else}
				<span class="brand-full"><Wordmark height="2.1vw" /></span>
			{/if}
		</div>
		<!-- Who's watching: their picture, and OK goes to pick someone else. -->
		<a href="/tv/profiles" class="tv-nav-item" data-tv-item>
			<span class="avatar" style:background={data.profile.color}>{data.profile.name.slice(0, 1).toUpperCase()}</span>
			<span class="label" data-no-translate>{data.profile.name}</span>
		</a>
		{#each MENU as item (item.href)}
			<a href={item.href} class="tv-nav-item" data-tv-item aria-current={here(item.href) ? 'page' : undefined}>
				<Icon name={TV_ICON[item.icon] ?? 'settings'} class="icon" />
				<span class="label">{item.label}{#if item.href === '/tv/new'} <ThisWeekDot />{/if}</span>
			</a>
		{/each}
	</nav>
	{/if}

	<main class="tv-main" class:full={picking} data-tv-main>
		<div class="screen" inert={menuOpen}>
			{@render children()}
		</div>
		<TvMenu bind:showing={menuOpen} />
		{#if offer && !menuOpen}
			<div class="room-offer" role="dialog" aria-label="Someone in the room started something" data-tv-row>
				<p><strong data-no-translate>{offer.by}</strong> started <strong data-no-translate>{offerLabel(offer)}</strong></p>
				<button type="button" class="offer-button" data-tv-item bind:this={joinButton} onclick={() => joinOffer(offer)}>Join</button>
				<button type="button" class="offer-button" data-tv-item onclick={skipOffer}>Not now</button>
			</div>
		{/if}
	</main>
</div>

<style>
	/* The whole TV screen. 1vw is a hundredth of the screen's width. */
	.tv-app {
		position: fixed;
		inset: var(--titlebar-h, 0px) 0 0 0;
		z-index: 50;
		overflow: hidden;
		background: var(--paper);
		color: var(--ink);
		font-size: 1.45vw;
	}

	/* A room's "started" box, bottom right. */
	.room-offer {
		position: absolute;
		right: 3vw;
		bottom: 5vh;
		z-index: 6;
		display: flex;
		align-items: center;
		gap: 1vw;
		padding: 1.2vw 1.6vw;
		border-radius: 0.9vw;
		background: var(--surface-2, #222);
		box-shadow: 0 0.6vw 2vw rgb(0 0 0 / 50%);
	}

	.room-offer p {
		margin: 0 0.6vw 0 0;
		font-size: 1.4vw;
	}

	.offer-button {
		padding: 0.7vw 1.5vw;
		border: none;
		border-radius: 100vw;
		background: rgb(255 255 255 / 12%);
		color: var(--ink);
		font: inherit;
		font-size: 1.3vw;
		font-weight: 700;
		outline: none;
	}

	.offer-button:focus,
	.offer-button:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
	}

	/* ------------------------------------------------------------ the menu */

	.tv-nav {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		z-index: 5;
		width: 7vw;
		padding: 10vh 0 0 1.6vw;
		display: flex;
		flex-direction: column;
		gap: 0.35vw;
		background: linear-gradient(90deg, var(--paper) 55%, transparent);
		/* The rest of the screen, darkened while the menu's open (a shadow spread over all of it). */
		box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0%);
		transition: width 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
	}

	/* Open while it's highlighted: wider, with its names, over a darkened screen. */
	:global(.tv-app.nav-open) .tv-nav {
		width: 24vw;
		/* Fades into the same darkening as the rest of the screen, so there's no seam. */
		background: linear-gradient(90deg, var(--paper) 70%, rgb(0 0 0 / 45%));
		box-shadow: 0 0 0 100vmax rgb(0 0 0 / 45%);
	}

	/* The logo at the top, lined up with the icons below it. */
	.brand {
		position: absolute;
		top: 3.6vh;
		left: 2.5vw;
		height: 2.1vw;
		display: flex;
		align-items: center;
	}

	/* Shut: the dot alone, the icon's circle, centered over the icons. */
	.brand-dot {
		position: absolute;
		left: 0.45vw;
		width: 1.4vw;
		height: 1.4vw;
		border-radius: 50%;
		background: var(--logo-dot, #e994c2);
		transition: opacity 0.15s ease;
	}

	.brand-full {
		opacity: 0;
		color: var(--ink);
		transition: opacity 0.15s ease;
	}

	.brand-words {
		font-family: var(--display);
		font-size: 2vw;
		font-weight: 800;
		white-space: nowrap;
	}

	:global(.tv-app.nav-open) .brand-dot {
		opacity: 0;
	}

	:global(.tv-app.nav-open) .brand-full {
		opacity: 1;
	}

	.tv-nav-item {
		display: flex;
		align-items: center;
		gap: 1.4vw;
		width: fit-content;
		padding: 0.55vw 1.2vw 0.55vw 0.9vw;
		border-radius: 100vw;
		color: var(--ink-soft);
		text-decoration: none;
		font-size: 1.6vw;
		font-weight: 600;
		outline: none;
		white-space: nowrap;
	}

	.tv-nav-item :global(.icon) {
		width: 2.3vw;
		height: 2.3vw;
		flex: none;
	}

	.avatar {
		display: grid;
		place-items: center;
		width: 2.6vw;
		height: 2.6vw;
		margin: -0.15vw;
		flex: none;
		border-radius: 0.5vw;
		color: #1a1a1a;
		font-size: 1.4vw;
		font-weight: 800;
	}

	.label {
		opacity: 0;
		transition: opacity 0.15s ease;
	}

	:global(.tv-app.nav-open) .label {
		opacity: 1;
	}

	/* The page you're on, then what's highlighted (white, unmistakable). */
	.tv-nav-item[aria-current='page'] {
		color: var(--accent);
	}

	.tv-nav-item:focus,
	.tv-nav-item:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
	}

	/* ------------------------------------------------------------ the screen */

	.tv-main {
		position: absolute;
		inset: 0 0 0 8vw;
		overflow: hidden;
	}

	.tv-main.full {
		left: 0;
	}

	.screen {
		position: absolute;
		inset: 0;
	}
</style>
