<script lang="ts">
	import '../app.css';
	import UpdateBanner from '$lib/UpdateBanner.svelte';
	import UpdatingNotice from '$lib/UpdatingNotice.svelte';
	import WhatsNewCard from '$lib/WhatsNewCard.svelte';
	import TvUpdated from '$lib/tv/TvUpdated.svelte';
	import SigninBanner from '$lib/SigninBanner.svelte';
	import TmdbBanner from '$lib/TmdbBanner.svelte';
	import ConfirmDialog from '$lib/ConfirmDialog.svelte';
	import RatePrompt from '$lib/RatePrompt.svelte';
	import SideNav from '$lib/SideNav.svelte';
	import TopNav from '$lib/TopNav.svelte';
	import WatchPlayer from '$lib/WatchPlayer.svelte';
	import NowPlaying from '$lib/NowPlaying.svelte';
	import ChatOverlay from '$lib/ChatOverlay.svelte';
	import { keptPlayer, followRoute } from '$lib/keptPlayer.svelte';
	import { discordLocal, discordPlayback, gameActivity, reportDiscord } from '$lib/discordPresence.svelte';
	import { navigating, page } from '$app/state';
	import { afterNavigate, beforeNavigate, replaceState } from '$app/navigation';
	import { rememberBeforeSettings } from '$lib/nav';
	import { preloadLive } from '$lib/live';
	import { preloadSettings } from '$lib/settingsCache';
	import { onMount, untrack } from 'svelte';
	import { isTv, startTv } from '$lib/tv';
	import { startGamepad } from '$lib/gamepad';
	import { startPhoneApp } from '$lib/phoneApp';
	import { preloadFramePreviews } from '$lib/framePreviews.svelte';
	import { applyLook } from '$lib/look';
	import { reportPageErrors, sendProblemReport, watchSlowPages } from '$lib/problemReport';
	import { noteTvReopened } from '$lib/tvPlayback';
	import { inkFor, DEFAULT_ACCENT } from '$lib/accent';
	import { applyCustomTheme } from '$lib/customTheme';
	import { backgroundPreview } from '$lib/backgroundPreview.svelte';
	import { sendKeptPlaces } from '$lib/phoneKeep.svelte';
	import { peekSwaps, startSwaps, stopSwaps } from '$lib/altSwap';
	import { listenForPeek, peek } from '$lib/altPeek.svelte';
	import type { Snippet } from 'svelte';
	import type { LayoutData } from './$types';

	let { children, data }: { children: Snippet; data: LayoutData } = $props();

	const accent = $derived(data?.accent ?? DEFAULT_ACCENT);

	// The player is drawn here, not by /watch, so it can stay loaded (hidden, paused) while another
	// page is open: src/lib/keptPlayer.svelte.ts. Before the first address is followed (the page
	// drawn on the server, and its first moment in the browser) it's the first player, id 0.
	const onWatch = $derived(page.url.pathname === '/watch');
	$effect.pre(() => {
		const url = page.url;
		const profile = data.playbackProfile;
		untrack(() => followRoute(url, profile));
	});
	const hostedId = $derived(keptPlayer.current?.id ?? (onWatch ? 0 : null));
	$effect(() => {
		const saved = data.discordPresence;
		const profile = data.playbackProfile;
		if (!saved) {
			reportDiscord({ profile, enabled: false, hideTitle: true, activity: null });
			return;
		}
		const local = discordLocal.override;
		const preference = local?.profile === profile ? local.preference : saved;
		const activity = preference.enabled ? (onWatch ? discordPlayback.activity : preference.hideGames ? null : gameActivity(page.url.pathname)) : null;
		reportDiscord({ ...preference, profile, activity });
	});

	// The sidebar, when turned on: not over the player, the TV's own layout, or the pages before
	// signing in.
	const sideNav = $derived(
		Boolean(data?.sideNav) && !/^\/(watch|tv|strip-maker|skip-maker|speech-maker|login|welcome)(\/|$)/.test(page.url.pathname)
	);

	// The picture behind the pages, if one is picked (Settings → Personalization): not behind the
	// player or the TV's own layout, which have their own pictures.
	const background = $derived(
		data?.background && !/^\/(watch|tv|strip-maker|skip-maker|speech-maker)(\/|$)/.test(page.url.pathname) ? data.background : null
	);
	const backgroundDim = $derived(backgroundPreview.dim ?? background?.dim ?? 0);
	const backgroundBlur = $derived(backgroundPreview.blur ?? background?.blur ?? 0);
	// Moved or zoomed in Settings → Personalization (src/lib/pictureFit.ts).
	const backgroundFit = $derived(backgroundPreview.fit ?? background?.fit ?? null);
	$effect(() => {
		document.documentElement.classList.toggle('has-background', Boolean(background));
	});

	/** Written to the stop log (Settings → Playback) and sent as a problem report, to be looked into. */
	function playerCrashed(error: unknown) {
		const err = error instanceof Error ? error : new Error(String(error));
		console.error('Player crashed', err);
		fetch('/api/watch/playback-log', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title: document.title.replace(/ · .*$/, ''), what: `Player crashed: ${err.message}`.slice(0, 300), stack: String(err.stack ?? '').slice(0, 2000), page: page.url.pathname + page.url.search })
		}).catch(() => {});
	}

	// The code's wording on every line, not only the ones a page asks for (src/lib/altSwap.ts).
	$effect(() => {
		if (page.data.altMode) startSwaps();
		else stopSwaps();
	});
	onMount(() => stopSwaps);
	// Holding Ctrl shows the usual words while the code is on (src/lib/altPeek.svelte.ts).
	$effect(() => {
		if (page.data.altMode) return listenForPeek();
	});
	$effect(() => {
		const held = peek.held;
		untrack(() => peekSwaps(held));
	});

	// On a TV (the Fire TV app), the remote's arrows move around the page.
	onMount(startTv);
	onMount(startGamepad);
	onMount(() => {
		const update = () => {
			const idle = document.hidden || !document.hasFocus();
			document.documentElement.classList.toggle('window-away', idle);
		};
		update();
		window.addEventListener('blur', update);
		window.addEventListener('focus', update);
		document.addEventListener('visibilitychange', update);
		return () => {
			window.removeEventListener('blur', update);
			window.removeEventListener('focus', update);
			document.removeEventListener('visibilitychange', update);
			document.documentElement.classList.remove('window-away');
		};
	});
	// In the iPhone app, YouTube links open the app's own YouTube (src/lib/phoneApp.ts).
	onMount(startPhoneApp);
	$effect(() => {
		if (!/^\/(login|welcome)(\/|$)/.test(page.url.pathname)) preloadFramePreviews();
	});
	// Errors on any page, on any screen, go to the owner as problem reports (src/lib/problemReport.ts).
	onMount(reportPageErrors);
	// The Fire TV app reopened the page after Android stopped it: told to the owner (tvPlayback.ts).
	onMount(() => noteTvReopened(sendProblemReport));

	// The phone app (the secure Tailscale address, Settings → TV and phones): its offline page is made
	// ready (static/sw.js), and places from watching with no connection are handed back. Never
	// on the computer Catalog runs on, nor on a plain http:// address.
	onMount(() => {
		const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
		if (!window.isSecureContext || local || location.protocol !== 'https:' || !('serviceWorker' in navigator)) return;
		navigator.serviceWorker.register('/sw.js').catch(() => {});
		sendKeptPlaces().catch(() => {});
	});

	// Whether this browser keeps what pages remember from one start to the next (/api/diagnostics →
	// storage): the owner's desktop app kept nothing after 2026-10-10. Once per start.
	onMount(() => {
		let since: string | null = null;
		let works = true;
		try {
			since = localStorage.getItem('catalog:storageSince');
			if (!since) localStorage.setItem('catalog:storageSince', String(Date.now()));
		} catch {
			works = false;
		}
		fetch('/api/storage-health', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ since: since ? Number(since) : null, works })
		}).catch(() => {});
	});

	onMount(() => {
		const t1 = setTimeout(() => void preloadLive(), 800);
		const t2 = setTimeout(() => void preloadSettings(false), 400);
		return () => {
			clearTimeout(t1);
			clearTimeout(t2);
		};
	});

	// Opening Settings from anywhere: remember the page and scroll position to go back to.
	// Pages slow to come up on a TV, reported with how long the computer itself took (problemReport.ts).
	const slowPages = watchSlowPages();
	beforeNavigate(({ from, to }) => {
		if (isTv() && to?.url.origin === location.origin) slowPages.before();
		const into = to?.url.pathname.startsWith('/settings');
		const outOf = from?.url.pathname.startsWith('/settings');
		if (from && into && !outOf) rememberBeforeSettings(from.url.pathname + from.url.search, window.scrollY);
	});
	afterNavigate(({ from, to, type }) => {
		if (isTv() && to) slowPages.after(to.url.pathname);
		if (type !== 'popstate' && from && to && from.url.href !== to.url.href) {
			replaceState('', { ...page.state, returnTo: from.url.pathname + from.url.search + from.url.hash });
		}
	});

	$effect(() => {
		const t = data?.theme;
		if (t) document.documentElement.dataset.theme = t;
		else delete document.documentElement.dataset.theme;
		// The Custom theme's own colours (Settings → Personalization → Theme), or none.
		applyCustomTheme(t === 'custom' ? (data?.customTheme ?? null) : null);
	});
	// Fonts, text size, corners, poster size and motion (Settings → Personalization, look.ts).
	$effect(() => {
		if (data?.look) applyLook(data.look);
	});

	/**
	 * Only the accent is stored; the shades around it are derived so one colour
	 * choice stays coherent in both themes. color-mix keeps the tint relative to
	 * the current background rather than a fixed light or dark value.
	 */
	const accentCss = $derived(
		`--accent: ${accent};` +
			`--accent-ink: ${inkFor(accent)};` +
			`--accent-bg: color-mix(in srgb, ${accent} 14%, var(--surface));`
	);
</script>

<svelte:head>
	<title>Catalog</title>
	<link rel="icon" href="/icon.png" />

	<!-- "Add to Home Screen" on your phone uses these. -->
	<link rel="manifest" href="/manifest.webmanifest" />
	<link rel="apple-touch-icon" href="/icon-phone.png" />
	<meta name="apple-mobile-web-app-capable" content="yes" />
	<meta name="apple-mobile-web-app-title" content="Catalog" />
	<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
	<meta name="theme-color" content={accent} />
</svelte:head>

{#if background}
	<div
		class="page-background"
		class:blurred={backgroundBlur > 0}
		aria-hidden="true"
		style:background-image="url('{background.image}')"
		style:filter={backgroundBlur > 0 ? `blur(${backgroundBlur}px)` : null}
		style:--dim={backgroundDim / 100}
		style:background-position={backgroundFit ? `${backgroundFit.x}% ${backgroundFit.y}%` : null}
		style:transform={backgroundFit && backgroundFit.zoom !== 1 ? `scale(${backgroundFit.zoom})` : null}
		style:transform-origin={backgroundFit ? `${backgroundFit.x}% ${backgroundFit.y}%` : null}
	></div>
{/if}
{#if sideNav}
	<div style={accentCss}><SideNav /></div>
{:else if !onWatch && !/^\/tv(\/|$)/.test(page.url.pathname)}
	<div style={accentCss}><TopNav wide={!!data?.wideLayout} /></div>
{/if}
<div class="app" class:wide={data?.wideLayout} class:beside-nav={sideNav} class:has-top-nav={!sideNav && !onWatch && !/^\/tv(\/|$)/.test(page.url.pathname)} style={accentCss}>
	<!-- Shows a click was heard while the next page loads; hidden for quick ones. -->
	{#if navigating.to}
		<div class="nav-progress" aria-hidden="true"></div>
	{/if}
	<UpdateBanner />
	<UpdatingNotice />
	<WhatsNewCard />
	<TvUpdated />
	<SigninBanner signin={data?.showboxSignin} />
	<TmdbBanner missing={data?.tmdbMissing} />
	{@render children()}
	{#if hostedId !== null}
		{#key hostedId}
			<div class="kept-player" class:away={!onWatch} inert={!onWatch}>
				<!-- A crash inside the player stays inside it: a friend's Catalog stopped answering every
				     click while switching Digger's copies (2026-11-16), and needed a restart. -->
				<svelte:boundary onerror={playerCrashed}>
					<WatchPlayer away={!onWatch} />
					{#snippet failed(_error, reset)}
						{#if onWatch}
							<div class="player-crashed">
								<p>The player ran into a problem.</p>
								<div>
									<button type="button" class="btn btn-primary" onclick={reset}>Reload the player</button>
									<a class="btn" href="/?library=1">Back to the library</a>
								</div>
							</div>
						{/if}
					{/snippet}
				</svelte:boundary>
			</div>
		{/key}
	{/if}
	{#if !onWatch}<NowPlaying floating besideNav={sideNav} />{/if}
	<!-- Messages from friends and the room, bottom right, and "Ann started …: Join?" (lib/ChatOverlay.svelte). -->
	<ChatOverlay />
	<ConfirmDialog />
	<!-- "Rate it" after leaving the player (not over it, nor on a TV's screens). -->
	{#if !/^\/(watch|tv)(\/|$)/.test(page.url.pathname)}<RatePrompt />{/if}
</div>

<style>
	/*
	 * The picture behind the pages. It fades toward the theme's own background by --dim (the
	 * Dim slider), so text stays readable in light and dark themes alike. Cards stay solid.
	 */
	.page-background {
		position: fixed;
		inset: 0;
		z-index: -1;
		background-position: center;
		background-size: cover;
		background-repeat: no-repeat;
		pointer-events: none;
	}

	/* Blurring softens the edges too: drawn a little bigger so they stay off screen. */
	.page-background.blurred {
		inset: -48px;
	}

	.page-background::after {
		content: '';
		position: absolute;
		inset: 0;
		background: var(--paper);
		opacity: var(--dim);
	}

	.app {
		max-width: 1180px;
		margin: 0 auto;
		padding-inline: 20px;
		padding-block: 28px 80px;
	}

	.app.wide {
		max-width: none;
		padding-inline: 40px;
	}

	/* Room for the sidebar, and the page centred in what's left. */
	@media (min-width: 901px) {
		.app.beside-nav {
			margin-left: max(256px, calc((100vw - 1180px + 236px) / 2));
			margin-right: auto;
		}

		.app.beside-nav.wide {
			margin-left: 236px;
		}

		:global(html.tv) .app.beside-nav {
			margin-left: auto;
		}
	}

	/* On /watch the player is part of the page as before; elsewhere it's kept, out of sight. */
	.kept-player {
		display: contents;
	}

.player-crashed {
		position: fixed;
		inset: 0;
		z-index: 100;
		display: grid;
		place-content: center;
		gap: 14px;
		text-align: center;
		background: #000;
		color: #fff;
	}

	.player-crashed div {
		display: flex;
		gap: 10px;
		justify-content: center;
	}

	.kept-player.away {
		display: block;
		position: fixed;
		inset: 0;
		z-index: -2;
		overflow: hidden;
		visibility: hidden;
		pointer-events: none;
	}

	.nav-progress {
		position: fixed;
		top: 0;
		left: 0;
		height: 3px;
		width: 100%;
		z-index: 1000;
		background: var(--accent);
		transform-origin: left;
		opacity: 0;
		animation:
			nav-appear 0s linear 150ms forwards,
			nav-grow 8s cubic-bezier(0.1, 0.7, 0.2, 1) 150ms forwards;
	}

	@keyframes nav-appear {
		to { opacity: 1; }
	}

	@keyframes nav-grow {
		from { transform: scaleX(0.05); }
		to { transform: scaleX(0.92); }
	}

	@media (max-width: 520px) {
		.app {
			padding-inline: 14px;
			padding-block: 18px 60px;
		}

		.app.wide {
			padding-inline: 14px;
		}
	}
</style>
