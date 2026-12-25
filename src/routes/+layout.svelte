<script lang="ts">
	import '../app.css';
	import UpdateBanner from '$lib/UpdateBanner.svelte';
	import UpdatingNotice from '$lib/UpdatingNotice.svelte';
	import WhatsNewCard from '$lib/WhatsNewCard.svelte';
	import TvUpdated from '$lib/tv/TvUpdated.svelte';
	import SigninBanner from '$lib/SigninBanner.svelte';
	import TmdbBanner from '$lib/TmdbBanner.svelte';
	import TailscaleBanner from '$lib/TailscaleBanner.svelte';
	import ConfirmDialog from '$lib/ConfirmDialog.svelte';
	import ListPicker from '$lib/ListPicker.svelte';
	import RatePrompt from '$lib/RatePrompt.svelte';
	import Notice from '$lib/Notice.svelte';
	import SideNav from '$lib/SideNav.svelte';
	import TopNav from '$lib/TopNav.svelte';
	import NowPlaying from '$lib/NowPlaying.svelte';
	import ChatOverlay from '$lib/ChatOverlay.svelte';
	import { keptPlayer, followRoute } from '$lib/keptPlayer.svelte';
	import { discordLocal, discordPlayback, gameActivity, reportDiscord } from '$lib/discordPresence.svelte';
	import { navigating, page } from '$app/state';
	import { afterNavigate, beforeNavigate, preloadCode, replaceState } from '$app/navigation';
	import { isHelperPage } from '$lib/helperPages';
	import { brokenLogos } from '$lib/readableLogo';
	import { rememberBeforeSettings } from '$lib/nav';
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
	import { themePack } from '$lib/themePacks';
	import ThemeScene from '$lib/ThemeScene.svelte';
	import { isVideoBackground } from '$lib/background';
	import { closeScenePreview, scenePreview } from '$lib/scenePreview.svelte';
	import { backgroundsStill, gameSceneFor, hasScene } from '$lib/themeScenes';
	import ContextMenu, { menuAt } from '$lib/ContextMenu.svelte';
	import { applyCustomTheme } from '$lib/customTheme';
	import { colorOf, isBarColor, titleBarBridge, titleBarInk, titleBarState } from '$lib/titleBar.svelte';
	import { backgroundPreview } from '$lib/backgroundPreview.svelte';
	import { profileBackdrop } from '$lib/profileBackdrop.svelte';
	import { lookPreview } from '$lib/lookPreview.svelte';
	import { shrinkForSharing } from '$lib/lookPictures';
	import { invalidateAll } from '$app/navigation';
	import { sendKeptPlaces } from '$lib/phoneKeep.svelte';
	import { peekSwaps, startSwaps, stopSwaps } from '$lib/altSwap';
	import { startTranslating, switchLanguage, translatingTo } from '$lib/i18n/translate';
	import { teachOutsidePages } from '$lib/i18n/outsidePages';
	import { listenForPeek, peek } from '$lib/altPeek.svelte';
	import { save } from '$lib/save.svelte';
	import type { Snippet } from 'svelte';
	import type { LayoutData } from './$types';

	let { children, data }: { children: Snippet; data: LayoutData } = $props();

	const preview = $derived(lookPreview.current);
	// A Catalog theme brings its own accent (src/lib/themePacks.ts); otherwise the one picked.
	const accent = $derived(themePack(preview ? preview.theme : data?.theme)?.accent || preview?.accent || data?.accent || DEFAULT_ACCENT);
	let keepingLook = $state(false);
	async function keepPreviewedLook() {
		if (!preview || keepingLook) return;
		keepingLook = true;
		try {
			const kept = await save('/api/personalization/apply-look', {
				theme: preview.theme ?? '',
				accent: preview.accent,
				customTheme: preview.customTheme,
				look: preview.look,
				titleBar: preview.titleBar,
				titleBarColor: preview.titleBarColor,
				// Their background and logo, copied onto this computer (left out when their Catalog doesn't send them).
				...(preview.ownerId && preview.background !== undefined ? { ownerId: preview.ownerId, background: preview.background } : {}),
				...(preview.ownerId && preview.logo !== undefined ? { ownerId: preview.ownerId, logo: preview.logo } : {})
			});
			if (!kept) return;
			lookPreview.clear();
			await invalidateAll();
		} finally {
			keepingLook = false;
		}
	}

	// The player is drawn here, not by /watch, so it can stay loaded (hidden, paused) while another
	// page is open: src/lib/keptPlayer.svelte.ts. Before the first address is followed (the page
	// drawn on the server, and its first moment in the browser) it's the first player, id 0.
	const onWatch = $derived(page.url.pathname === '/watch');
	// Its code comes with /watch (routes/watch/+page.ts) and stays once it's here.
	let playerCode: typeof import('$lib/WatchPlayer.svelte').default | undefined;
	const WatchPlayer = $derived((playerCode = page.data.WatchPlayer ?? playerCode));
	$effect.pre(() => {
		const url = page.url;
		const { watching } = page.state;
		const profile = data.playbackProfile;
		untrack(() => followRoute(url, watching, profile));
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

	/** A page the computer opens for itself, seen by nobody. */
	const helper = $derived(isHelperPage(page.url.pathname));

	// The sidebar, when turned on: not over the player, the TV's own layout, or the pages before
	// signing in.
	const sideNav = $derived(
		Boolean(data?.sideNav) && !helper && !/^\/(watch|wrapped|tv|login|welcome|profiles|phone)(\/|$)/.test(page.url.pathname)
	);
	// The PIN lock, the first start, "Who's watching?" and Wrapped are whole screens of their own: no menus.
	const bare = $derived(helper || /^\/(login|welcome|profiles|wrapped|phone)(\/|$)/.test(page.url.pathname));

	// The picture behind the pages, if one is picked (Settings → Personalization): not behind the
	// player or the TV's own layout, which have their own pictures.
	// While trying a friend's look, theirs (or none) instead of yours.
	// A profile page with its own picture shows that one instead (src/lib/profileBackdrop.svelte.ts).
	const ownOrPreviewed = $derived(
		profileBackdrop.current ?? (preview && preview.background !== undefined ? preview.background : data?.background)
	);
	const background = $derived(
		ownOrPreviewed && !helper && !/^\/(watch|wrapped|tv)(\/|$)/.test(page.url.pathname) ? ownOrPreviewed : null
	);

	// Your background or picture logo, made smaller and sent up once, for friends' "Try their look"
	// (src/lib/lookPictures.ts). Once per picture a session, so a server that refuses isn't asked on every page.
	$effect(() => {
		const wanted = data?.lookShare ?? [];
		for (const { kind, file } of wanted) {
			const tried = `catalog:look-share:${kind}:${file}`;
			try {
				if (sessionStorage.getItem(tried)) continue;
				sessionStorage.setItem(tried, '1');
			} catch {}
			void (async () => {
				const image = await shrinkForSharing(file, kind);
				if (!image) return;
				await fetch('/api/online/look-picture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, file, image }) }).catch(() => null);
			})();
		}
	});
	const backdrop = $derived(profileBackdrop.current);
	const backgroundDim = $derived(backdrop ? backdrop.dim : (backgroundPreview.dim ?? background?.dim ?? 0));
	const backgroundBlur = $derived(backdrop ? backdrop.blur : (backgroundPreview.blur ?? background?.blur ?? 0));
	// Moved or zoomed in Settings → Personalization (src/lib/pictureFit.ts).
	const backgroundFit = $derived(backdrop ? backdrop.fit : (backgroundPreview.fit ?? background?.fit ?? null));
	$effect(() => {
		document.documentElement.classList.toggle('has-background', Boolean(background));
	});

	/**
	 * A background video plays only while it can be seen and Less movement is off
	 * (src/lib/themeScenes.ts `backgroundsStill`): paused, it shows its current picture.
	 */
	function pauseWhenStill(video: HTMLVideoElement) {
		const update = () => {
			if (document.hidden || backgroundsStill()) video.pause();
			else void video.play().catch(() => {});
		};
		update();
		document.addEventListener('visibilitychange', update);
		const watcher = new MutationObserver(update);
		watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
		return () => {
			document.removeEventListener('visibilitychange', update);
			watcher.disconnect();
		};
	}

	// A Catalog theme's moving background (src/lib/themeScenes.ts): only in the browser, not on a
	// TV (the Fire TV's page is slow to draw), and not where the picture behind the pages goes
	// either (behind the player, the TV's own layout), nor over a picked background picture.
	let sceneReady = $state(false);
	// The theme the page shows right now: Settings switches it on the page at once, before saving
	// (it took about 2 s to reach the saved data, owner 2026-12-11), so the scene follows the page.
	let shownTheme = $state('');
	onMount(() => {
		sceneReady = !isTv();
		const root = document.documentElement;
		const follow = () => (shownTheme = root.dataset.theme ?? '');
		follow();
		const watcher = new MutationObserver(follow);
		watcher.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
		return () => watcher.disconnect();
	});
	// The games' own moving backgrounds (src/lib/themeScenes.ts), over the theme's or your picture;
	// right-click an empty part of a game's page to stop or start them (kept on this device).
	const GAME_SCENES_KEY = 'catalog:game-scenes';
	let gameScenesOff = $state(false);
	let gameMenu = $state<{ x: number; y: number } | null>(null);
	onMount(() => {
		try {
			gameScenesOff = localStorage.getItem(GAME_SCENES_KEY) === 'off';
		} catch {}
		const onMenu = (event: MouseEvent) => {
			if (event.defaultPrevented || !gameSceneFor(location.pathname) || !sceneReady) return;
			const target = event.target as Element | null;
			if (target?.closest('a, button, input, textarea, select, img, video, [contenteditable], [role="menu"], .ctx-backdrop')) return;
			gameMenu = menuAt(event, 1);
		};
		window.addEventListener('contextmenu', onMenu);
		return () => window.removeEventListener('contextmenu', onMenu);
	});
	function setGameScenes(on: boolean) {
		gameScenesOff = !on;
		try {
			if (on) localStorage.removeItem(GAME_SCENES_KEY);
			else localStorage.setItem(GAME_SCENES_KEY, 'off');
		} catch {}
	}
	const gameScene = $derived(sceneReady && !gameScenesOff && !scenePreview.active ? gameSceneFor(page.url.pathname) : null);
	const sceneTheme = $derived.by(() => {
		if (gameScene) return gameScene;
		const t = shownTheme;
		// Previewing a theme from Settings: its scene, even over your own background picture.
		if (sceneReady && scenePreview.active && scenePreview.theme && hasScene(t)) return t;
		if (!sceneReady || ownOrPreviewed || helper || !hasScene(t)) return null;
		return /^\/(watch|wrapped|tv)(\/|$)/.test(page.url.pathname) ? null : t;
	});
	// Settings' Preview (src/lib/scenePreview.svelte.ts): the theme put on the page for a moment,
	// everything but the background hidden, and the page's own theme back afterwards.
	$effect(() => {
		if (!scenePreview.active) return;
		const root = document.documentElement;
		const before = root.dataset.theme;
		if (scenePreview.theme) root.dataset.theme = scenePreview.theme;
		root.classList.add('scene-preview');
		root.classList.toggle('scene-preview-theme', Boolean(scenePreview.theme));
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') closeScenePreview();
		};
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('keydown', onKey);
			root.classList.remove('scene-preview', 'scene-preview-theme');
			if (before) root.dataset.theme = before;
			else delete root.dataset.theme;
		};
	});
	$effect(() => {
		document.documentElement.classList.toggle('has-scene', Boolean(sceneTheme));
		document.documentElement.classList.toggle('has-game-scene', Boolean(gameScene));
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

	// The profile's language (Settings → Language): every line of every page in it (src/lib/i18n/translate.ts).
	$effect(() => {
		const words = page.data.language;
		if (!words) return;
		const app = words.app;
		const dates = words.dates;
		// Another language than the one on the page (a profile with its own): changed in place.
		untrack(() => void (translatingTo() === app ? startTranslating(app, { dates }) : switchLanguage(app, { dates })));
		teachOutsidePages(app).catch(() => {});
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

	// The player's code (870 KB) once the page has settled, so opening a film doesn't wait for it.
	onMount(() => {
		if (bare || onWatch) return;
		const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 30));
		const t = setTimeout(() => idle(() => void preloadCode('/watch').catch(() => {})), 2500);
		return () => clearTimeout(t);
	});

	// A picture that can't be fetched leaves its place empty (app.css), instead of the browser's broken-picture sign.
	onMount(() => {
		const mark = (picture: HTMLImageElement, broken: boolean) => picture.toggleAttribute('data-broken', broken);
		const heard = (event: Event) => { if (event.target instanceof HTMLImageElement) mark(event.target, event.type === 'error'); };
		document.addEventListener('error', heard, true);
		document.addEventListener('load', heard, true);
		// Those that failed before this ran.
		for (const picture of document.images) if (picture.complete && picture.src && !picture.naturalWidth) picture.decode().catch(() => mark(picture, true));
		return () => { document.removeEventListener('error', heard, true); document.removeEventListener('load', heard, true); };
	});

	// Settings is small and opened often, so it's still fetched ahead for everyone. Live TV is not:
	// its guide alone is 227 KB and over a second of the server's time, and fetching it on every
	// page meant paying that while looking at the library, a title or Settings (2026-12-19). It's
	// fetched when the Live TV tab is pointed at or tabbed to instead (src/lib/SectionNav.svelte).
	onMount(() => {
		const t = setTimeout(() => void preloadSettings(false), 400);
		return () => clearTimeout(t);
	});

	// Opening Settings from anywhere: remember the page and scroll position to go back to.
	// Pages slow to come up on a TV, reported with how long the computer itself took (problemReport.ts).
	const slowPages = watchSlowPages();
	/** The page being left, to go back to. The player's says what it had gone on to. */
	let leaving = '';
	beforeNavigate(({ from, to }) => {
		if (from) leaving = from.url.pathname + (page.state.watching ?? from.url.search);
		if (isTv() && to?.url.origin === location.origin) slowPages.before();
		const into = to?.url.pathname.startsWith('/settings');
		const outOf = from?.url.pathname.startsWith('/settings');
		if (from && into && !outOf) rememberBeforeSettings(leaving, window.scrollY);
	});
	afterNavigate(({ from, to, type }) => {
		if (isTv() && to) slowPages.after(to.url.pathname);
		brokenLogos.clear();
		if (type !== 'popstate' && from && to && from.url.href !== to.url.href) {
			replaceState('', { ...page.state, returnTo: leaving + from.url.hash });
		}
	});

	$effect(() => {
		const t = preview ? (preview.theme ?? '') : data?.theme;
		if (t) document.documentElement.dataset.theme = t;
		else delete document.documentElement.dataset.theme;
		// The Custom theme's own colours (Settings → Personalization → Theme), or none.
		const custom = preview ? (preview.customTheme ?? null) : (data?.customTheme ?? null);
		applyCustomTheme(t === 'custom' ? custom : null);
	});
	// The desktop window's title bar in the theme's colors, when asked to (Settings → Personalization → Layout):
	// the window says whether it was opened with one, and gets the colors again whenever the theme changes.
	let bar = $state<{ height: number } | null>(null);
	let barTitle = $state('Catalog');
	/** A custom #rrggbb bar colour (a previewed friend's, or yours), or empty to follow the theme's --paper / --ink. */
	const barColor = $derived(
		preview
			? (isBarColor(preview.titleBarColor) ? preview.titleBarColor : '')
			: (isBarColor(data?.titleBarColor) ? data.titleBarColor : '')
	);
	$effect(() => {
		const bridge = titleBarBridge();
		if (!bridge) return;
		// (The window puts has-titlebar on the page as it loads, so nothing jumps; this makes it certain.)
		bridge
			.titleBarInfo()
			.then((info) => {
				bar = info.drawn ? { height: info.height } : null;
				document.documentElement.classList.toggle('has-titlebar', info.drawn);
			})
			.catch(() => {});
	});
	$effect(() => {
		if (!bar) return;
		const follow = () => (barTitle = document.title || 'Catalog');
		follow();
		const watcher = new MutationObserver(follow);
		watcher.observe(document.head, { childList: true, subtree: true, characterData: true });
		return () => watcher.disconnect();
	});
	$effect(() => {
		const bridge = titleBarBridge();
		if (!bridge) return;
		void (preview ? preview.theme : data?.theme);
		void (preview ? preview.customTheme : data?.customTheme);
		void (preview ? preview.titleBar : data?.titleBar);
		const on = Boolean(preview ? preview.titleBar ?? data?.titleBar : data?.titleBar);
		const custom = barColor;
		// (After the effect above has put the theme on the page.)
		queueMicrotask(() => {
			bridge
				.titleBar(on ? { on, color: custom || colorOf('--paper'), symbol: custom ? titleBarInk(custom) : colorOf('--ink') } : { on: false })
				.then((answer) => (titleBarState.restart = answer.restart))
				.catch(() => {});
		});
	});
	// Fonts, text size, corners, poster size and motion (Settings → Personalization, look.ts).
	$effect(() => {
		const effective = preview?.look && data?.look ? { ...data.look, ...preview.look } : data?.look;
		if (effective) applyLook(effective);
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
	<!-- The query asks Chrome to read the updated manifest (orientation: any) on installed phones. -->
	<link rel="manifest" href="/manifest.webmanifest?v=3" />
	<link rel="apple-touch-icon" href="/icon-phone.png" />
	<meta name="mobile-web-app-capable" content="yes" />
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
		style:background-image={isVideoBackground(background.image) ? null : `url('${background.image}')`}
		style:filter={backgroundBlur > 0 ? `blur(${backgroundBlur}px)` : null}
		style:--dim={backgroundDim / 100}
		style:background-position={backgroundFit ? `${backgroundFit.x}% ${backgroundFit.y}%` : null}
		style:transform={backgroundFit && backgroundFit.zoom !== 1 ? `scale(${backgroundFit.zoom})` : null}
		style:transform-origin={backgroundFit ? `${backgroundFit.x}% ${backgroundFit.y}%` : null}
	>
		{#if isVideoBackground(background.image)}
			<video
				class="page-background-video"
				src={background.image}
				muted
				loop
				autoplay
				playsinline
				disablepictureinpicture
				style:object-position={backgroundFit ? `${backgroundFit.x}% ${backgroundFit.y}%` : null}
				{@attach pauseWhenStill}
			></video>
		{/if}
	</div>
{/if}
{#if sceneTheme}
	<ThemeScene theme={sceneTheme} />
{/if}
{#if bar}
	<!-- The window's title bar, drawn here (the buttons at its right are Windows'): drag it to move the window. -->
	<div class="titlebar" aria-hidden="true" style:background={barColor || undefined} style:color={barColor ? titleBarInk(barColor) : undefined}>
		<img src="/icon.png" alt="" width="16" height="16" />
		<span>{barTitle}</span>
	</div>
{/if}
{#if sideNav}
	<div style={accentCss}><SideNav /></div>
{:else if !onWatch && !bare && !/^\/tv(\/|$)/.test(page.url.pathname)}
	<div style={accentCss}><TopNav wide={!!data?.wideLayout} /></div>
{/if}
<div class="app" class:wide={data?.wideLayout} class:beside-nav={sideNav} class:bare class:has-top-nav={!sideNav && !onWatch && !bare && !/^\/tv(\/|$)/.test(page.url.pathname)} style={accentCss}>
	<!-- Shows a click was heard while the next page loads; hidden for quick ones. -->
	{#if navigating.to}
		<div class="nav-progress" aria-hidden="true"></div>
	{/if}
	{#if page.url.pathname !== '/phone'}
		<UpdateBanner />
		<UpdatingNotice />
		<WhatsNewCard />
		<TvUpdated />
		<SigninBanner signin={data?.showboxSignin} />
		<TmdbBanner missing={data?.tmdbMissing} />
		{#if data?.checkTailscale}<TailscaleBanner />{/if}
	{/if}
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
	<!-- "Add to a list", from a title's page or any card's menu (lib/listBox.svelte.ts). -->
	<ListPicker />
	{#if gameMenu}
		<ContextMenu
			at={gameMenu}
			items={[gameScenesOff ? { label: 'Play the moving background', run: () => setGameScenes(true) } : { label: 'Stop the moving background', run: () => setGameScenes(false) }]}
			close={() => (gameMenu = null)}
		/>
	{/if}
	{#if scenePreview.active}
		<!-- Settings' Preview: a click anywhere, Esc or Close puts the pages back. -->
		<button type="button" class="scene-preview-cover" aria-label="Close the preview" onclick={closeScenePreview}></button>
		<div class="scene-preview-bar" role="status">
			<span>{scenePreview.label}</span>
			<button type="button" class="btn" onclick={closeScenePreview}>Close</button>
		</div>
	{/if}
	<!-- "Rate it" after leaving the player (not over it, nor on a TV's screens). -->
	{#if !/^\/(watch|tv)(\/|$)/.test(page.url.pathname)}<RatePrompt />{/if}
	<Notice />
	{#if preview}
		<div class="look-preview-bar" role="status">
			<span>Previewing <strong>{preview.ownerName}</strong>'s look{#if preview.note}&nbsp;<em>({preview.note})</em>{/if}</span>
			<button type="button" class="lp-keep" disabled={keepingLook} onclick={keepPreviewedLook}>
				{keepingLook ? 'Saving…' : 'Keep this look'}
			</button>
			<button type="button" class="lp-exit" onclick={() => lookPreview.clear()}>Exit preview</button>
		</div>
	{/if}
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

	/* Settings' Preview: only the background shows (the cover catches the click that closes it). */
	:global(:root.scene-preview .app > :not(.scene-preview-cover):not(.scene-preview-bar)),
	:global(:root.scene-preview nav.side),
	:global(:root.scene-preview header.topnav) {
		visibility: hidden;
	}
	:global(:root.scene-preview-theme .page-background) {
		display: none;
	}
	.scene-preview-cover {
		position: fixed;
		inset: 0;
		z-index: 900;
		border: 0;
		background: transparent;
		cursor: zoom-out;
	}
	.scene-preview-bar {
		position: fixed;
		left: 50%;
		bottom: 24px;
		transform: translateX(-50%);
		z-index: 901;
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 8px 8px 8px 18px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--surface) 82%, transparent);
		backdrop-filter: blur(10px);
		border: 1px solid var(--rule);
		box-shadow: var(--shadow);
		color: var(--ink);
		font-weight: 600;
	}

	.page-background-video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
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
		padding-inline: clamp(14px, 2.5vw, 40px);
	}

	/* The PIN lock, first start and "Who's watching?": the whole window, edge to edge. */
	.app.bare,
	.app.bare.wide {
		max-width: none;
		padding: 0;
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
		inset: var(--titlebar-h, 0px) 0 0 0;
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
		top: var(--titlebar-h, 0px);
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

	.look-preview-bar {
		position: fixed;
		left: 50%;
		bottom: 18px;
		transform: translateX(-50%);
		z-index: 90;
		display: inline-flex;
		align-items: center;
		gap: 10px;
		padding: 8px 14px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--surface) 92%, black);
		border: 1px solid var(--accent);
		box-shadow: 0 10px 28px rgb(0 0 0 / 45%);
		backdrop-filter: blur(12px);
		font-size: var(--text-sm);
		color: var(--ink);
		white-space: nowrap;
	}
	.look-preview-bar .lp-keep {
		padding: 5px 12px;
		border: 0;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font: 600 var(--text-xs)/1 var(--body);
		cursor: pointer;
	}
	.look-preview-bar .lp-exit {
		padding: 5px 10px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: transparent;
		color: var(--ink-soft);
		font: 500 var(--text-xs)/1 var(--body);
		cursor: pointer;
	}
	.look-preview-bar .lp-exit:hover { color: var(--ink); border-color: var(--ink-soft); }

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
