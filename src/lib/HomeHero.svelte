<script lang="ts">
	import Chevron from '$lib/Chevron.svelte';
	import { readableLogo, readLogosAhead } from '$lib/readableLogo';
	import { onMount, untrack } from 'svelte';
	import { largeHomeBackdrop } from '$lib/homeBackdrop';
	import type { HomeHeroSize } from '$lib/homeSections';

	type Slide = { key: string; href: string; infoHref?: string; title: string; year?: number | string | null;
		tag: string; backdrop?: string | null; overview?: string | null;
		/** When it came out ("3 days ago"), instead of the slideshow's own `context`. */
		when?: string };
	let { hero, heroBackdrops = {}, heroLogos = {}, homeHeroSize = 'large', homeLogos = true,
		pending = false, heading = 'Home', context = '', action = 'Watch', loadingMessage = 'Loading releases…',
		emptyMessage = 'No featured releases this week.', onmenu }: {
		hero: Slide[]; heroBackdrops?: Record<string, string | undefined>; heroLogos?: Record<string, string | undefined>;
		homeHeroSize?: HomeHeroSize; homeLogos?: boolean; pending?: boolean; heading?: string; context?: string; action?: string;
		loadingMessage?: string; emptyMessage?: string; onmenu?: (event: MouseEvent, featured?: Slide) => void;
	} = $props();
	let shown = $state(0);
	let hovered = $state(false);
	let focused = $state(false);
	let reducedMotion = $state(true);
	let manualMove = $state(0);
	const current = $derived(shown % (hero.length || 1));
	const featured = $derived(hero[current]);

	/*
	 * What each slide is drawn with. The better picture and the logo can come seconds after the page: the
	 * slide being looked at keeps what it opened with, and has them the next time round (it changed under
	 * the owner's eyes, 2026-12-16). Slides out of sight take them at once.
	 */
	type Art = { backdrop?: string; logo?: string };
	let art = $state.raw<Record<string, Art>>({});
	let lastSeen: string | undefined;
	let seenSince = 0;
	$effect.pre(() => {
		const inSight = featured?.key;
		if (inSight !== lastSeen) seenSince = performance.now();
		// (Still fading in, or the only slide there is: changed at once.)
		const settled = performance.now() - seenSince > 500 && (hero.length > 1 || pending);
		const next: Record<string, Art> = {};
		const had = untrack(() => art);
		for (const item of hero) {
			const latest = { backdrop: heroBackdrops[item.key] ?? item.backdrop ?? undefined, logo: heroLogos[item.key] };
			// (The one just left is still fading out: it waits for the next turn too.)
			next[item.key] = had[item.key] && ((item.key === inSight && settled) || (item.key === lastSeen && item.key !== inSight)) ? had[item.key] : latest;
		}
		art = next;
		lastSeen = inSight;
	});

	// The lists come in one by one and are mixed in a fixed order, so a slide can change places: the one in
	// sight stays in sight.
	let inPlace: string | undefined;
	$effect.pre(() => {
		const slides = hero;
		untrack(() => {
			const at = inPlace ? slides.findIndex((item) => item.key === inPlace) : -1;
			if (at >= 0 && at !== current) shown = at;
		});
	});
	$effect(() => {
		inPlace = featured?.key;
	});
	let failedLogo = $state<string>();
	function moveTo(index: number) {
		shown = (index + hero.length) % hero.length;
		manualMove += 1;
	}
	onMount(() => {
		const motion = matchMedia('(prefers-reduced-motion: reduce)');
		const update = () => (reducedMotion = motion.matches);
		update();
		motion.addEventListener('change', update);
		return () => motion.removeEventListener('change', update);
	});
	$effect(() => {
		manualMove;
		if (hero.length < 2 || hovered || focused || reducedMotion) return;
		const timer = setInterval(() => {
			if (!document.hidden) shown = (shown + 1) % hero.length;
		}, 8000);
		return () => clearInterval(timer);
	});
	$effect(() => {
		if (homeLogos) readLogosAhead(Object.values(heroLogos));
	});
</script>

<section class="hero" data-size={homeHeroSize} class:empty={!featured && !pending} aria-label={heading}
	oncontextmenu={event => onmenu?.(event, featured)}
	onmouseenter={() => (hovered = true)} onmouseleave={() => (hovered = false)}
	onfocusin={() => (focused = true)} onfocusout={(event) => { focused = event.currentTarget.contains(event.relatedTarget as Node | null); }}>
	<div class="backdrops" aria-hidden="true">
		{#each hero as item, i (item.key)}
			{#if item.backdrop}
				{@const backdrop = art[item.key]?.backdrop ?? item.backdrop}
				{@const large = largeHomeBackdrop(backdrop)}
				<picture class:on={i === current}>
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
				{@const logo = art[featured.key]?.logo}
				<div class="featured">
					<a class="hero-title-link" href={featured.infoHref ?? featured.href}>
						{#if homeLogos && logo && logo !== failedLogo}
							<img class="hero-logo" src={logo} alt={featured.title} data-logo-wait use:readableLogo={{ src: logo, over: 'dark' }} onerror={() => failedLogo = logo} />
						{:else}
							<h1 data-no-translate>{featured.title}</h1>
						{/if}
					</a>
					<div class="hero-meta">
						{#if featured.year}<span class="meta-pill">{featured.year}</span>{/if}
						<span class="meta-pill">{featured.tag}</span>
						{#if featured.when || context}<span class="meta-pill meta-muted">{featured.when || context}</span>{/if}
					</div>
					{#if featured.overview}<p class="blurb" data-no-translate>{featured.overview}</p>{/if}
					<div class="hero-actions">
						<a class="hero-cta" href={featured.href}>
							<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
							<span>{action}</span>
						</a>
						<a class="hero-info-btn" href={featured.infoHref ?? featured.href} title="Details for {featured.title}">
							<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
							<span>Info</span>
						</a>
					</div>
				</div>
			{/key}
		{:else if pending}
			{#if context}<p class="eyebrow">{context}</p>{/if}
			<h1>{heading}</h1>
			<p>{loadingMessage}</p>
		{:else}
			{#if context}<p class="eyebrow">{context}</p>{/if}
			<h1>{heading}</h1>
			<p>{emptyMessage}</p>
		{/if}
	</div>
	{#if featured && hero.length > 1}
		<div class="slide-arrows">
			<button type="button" aria-label="Previous release" onclick={() => moveTo(current - 1)}><Chevron dir="left" size={22} /></button>
			<button type="button" aria-label="Next release" onclick={() => moveTo(current + 1)}><Chevron dir="right" size={22} /></button>
		</div>
		<div class="slide-dots">
			{#each hero as item, i (item.key)}
				<button type="button" class:on={i === current} aria-current={i === current ? 'true' : undefined} aria-label="Show {item.title}" onclick={() => moveTo(i)}></button>
			{/each}
		</div>
	{/if}
</section>

<style>
	.hero { grid-area: 2 / 1 / 3 / -1; }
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

	/* Over a theme's moving background or your own picture, the banner melts into it instead of
	   fading to the page's plain color, which left a hard edge where the picture began. */
	:global(html:is(.has-scene, .has-background)) .hero {
		background: transparent;
	}
	:global(html:is(.has-scene, .has-background)) .hero:not([data-size='fade']) .backdrops {
		position: absolute;
		inset: 0;
	}
	:global(html:is(.has-scene, .has-background)) .hero:not([data-size='fade']) .backdrops,
	:global(html:is(.has-scene, .has-background)) .hero:not([data-size='fade']) .hero-shade {
		-webkit-mask-image: linear-gradient(to bottom, #000 58%, transparent 100%);
		mask-image: linear-gradient(to bottom, #000 58%, transparent 100%);
	}
	:global(html:is(.has-scene, .has-background)) .hero .hero-shade {
		background: linear-gradient(90deg, rgb(0 0 0 / 48%) 0%, rgb(0 0 0 / 18%) 28%, transparent 52%);
	}
	:global(html:is(.has-scene, .has-background)) .hero[data-size='fade'] .hero-shade {
		-webkit-mask-image: linear-gradient(to bottom, #000 40%, transparent 90%);
		mask-image: linear-gradient(to bottom, #000 40%, transparent 90%);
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
		font-size: var(--text-xs);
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
		font-size: var(--text-xs);
		font-weight: 600;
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
		line-height: 1.2;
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
		font-size: var(--text-md);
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
		font-size: var(--text-md);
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
		font-size: var(--text-md);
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
			font-size: var(--text-xl);
		}
		.backdrops img { object-position: 55% 28%; width: 100%; -webkit-mask-image: none; mask-image: none; }
		/* (The words are over the picture here: dark behind them.) */
		.hero-shade { background: linear-gradient(to top, var(--paper) 0%, rgb(10 12 18 / 65%) 48%, transparent 86%); }
	}
	@media (prefers-reduced-motion: reduce) {
		.backdrops picture { transition: none; }
		.featured {
			animation: none;
		}
	}
</style>
