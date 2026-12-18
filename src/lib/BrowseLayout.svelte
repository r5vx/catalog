<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import type { Snippet } from 'svelte';
	import { untrack } from 'svelte';
	let {
		title,
		accent,
		headingStyle = 'neon',
		headingColor = 'accent',
		tabKey = 'all',
		search,
		toolbar,
		children
	}: {
		title: string;
		accent?: string;
		headingStyle?: string;
		headingColor?: string;
		tabKey?: string;
		search: Snippet;
		toolbar?: Snippet;
		children: Snippet;
	} = $props();

	let currentStyle = $state(untrack(() => headingStyle));
	let currentColor = $state(untrack(() => headingColor));
	$effect(() => { currentStyle = headingStyle; });
	$effect(() => { currentColor = headingColor; });

	const STYLES = [
		{ id: 'neon', label: 'Neon glow' },
		{ id: 'bespoke', label: 'Per-tab' },
		{ id: 'chrome', label: 'Chrome' },
		{ id: 'editorial', label: 'Editorial' },
		{ id: 'slash', label: 'Slash' },
		{ id: 'plain', label: 'Plain (off)' }
	] as const;

	const COLOR_SWATCHES = ['#a855f7', '#38bdf8', '#f59e0b', '#fb7185', '#34d399', '#ef4444'] as const;

	const resolvedNeon = $derived(
		currentColor === 'tab'
			? (accent ?? 'var(--accent)')
			: /^#[0-9a-f]{6}$/i.test(currentColor)
				? currentColor
				: 'var(--accent)'
	);

	let menu = $state<{ x: number; y: number } | null>(null);

	function openHeadingMenu(e: MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		const x = Math.min(e.clientX, window.innerWidth - 230);
		const y = Math.min(e.clientY, window.innerHeight - 340);
		menu = { x: Math.max(8, x), y: Math.max(8, y) };
	}

	function closeMenu() {
		menu = null;
	}

	async function saveHeadingPref(patch: { style?: string; color?: string }) {
		if (patch.style !== undefined) currentStyle = patch.style;
		if (patch.color !== undefined) currentColor = patch.color;
		const body = new FormData();
		if (patch.style !== undefined) body.set('style', patch.style);
		if (patch.color !== undefined) body.set('color', patch.color);
		await fetch('/settings/personalization?/browseHeadingStyle', { method: 'POST', body }).catch(() => {});
	}

	const BADGES: Record<string, string> = {
		all: 'ALL',
		movies: 'CINEMA',
		tv: 'SHOWS',
		anime: 'JP',
		comics: 'READ',
		actors: 'PEOPLE'
	};
	const GHOSTS: Record<string, string> = {
		all: 'CATALOG',
		movies: 'FILMS',
		tv: 'SERIES',
		anime: 'ANIME',
		comics: 'MANGA',
		actors: 'ACTORS'
	};
</script>
<svelte:window onclick={closeMenu} onkeydown={(e) => { if (e.key === 'Escape') closeMenu(); }} />
<div class="browse-layout">
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<header class="masthead style-{currentStyle} tab-{tabKey}" style:--neon={resolvedNeon} oncontextmenu={openHeadingMenu} title="Right-click to change heading style or color">
		{#if currentStyle === 'slash'}
			<span class="masthead-ghost" aria-hidden="true">{GHOSTS[tabKey] ?? 'BROWSE'}</span>
		{/if}
		<span class="masthead-eyebrow">Discover</span>
		{#if currentStyle === 'editorial'}
			<div class="editorial-row">
				<h1 class="masthead-title">{title}</h1>
				<span class="masthead-badge">{BADGES[tabKey] ?? 'ALL'}</span>
			</div>
		{:else if currentStyle === 'slash'}
			<h1 class="masthead-title"><span class="masthead-slash" aria-hidden="true"></span>{title}</h1>
		{:else if currentStyle === 'neon'}
			<h1 class="masthead-title">{title}<span class="neon-pulse" aria-hidden="true">{title}</span></h1>
		{:else}
			<h1 class="masthead-title">{title}</h1>
		{/if}
		{#if currentStyle === 'neon'}
			<span class="masthead-bar" aria-hidden="true"></span>
		{/if}
	</header>
	{#if menu}
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
		<div class="heading-ctx" style="left:{menu.x}px;top:{menu.y}px" role="menu" tabindex="-1" onclick={(e) => e.stopPropagation()}>
			<div class="ctx-label">Heading style</div>
			{#each STYLES as opt}
				<button type="button" class="ctx-item" class:active={currentStyle === opt.id} onclick={() => { saveHeadingPref({ style: opt.id }); closeMenu(); }}>
					<span>{opt.label}</span>
					{#if currentStyle === opt.id}<span class="ctx-check"><Icon name="check" size="1em" /></span>{/if}
				</button>
			{/each}
			<hr />
			<div class="ctx-label">Heading color</div>
			<button type="button" class="ctx-item" class:active={currentColor === 'accent'} onclick={() => { saveHeadingPref({ color: 'accent' }); closeMenu(); }}>
				<span>Highlight color</span>
				{#if currentColor === 'accent'}<span class="ctx-check"><Icon name="check" size="1em" /></span>{/if}
			</button>
			<button type="button" class="ctx-item" class:active={currentColor === 'tab'} onclick={() => { saveHeadingPref({ color: 'tab' }); closeMenu(); }}>
				<span>Per-tab color</span>
				{#if currentColor === 'tab'}<span class="ctx-check"><Icon name="check" size="1em" /></span>{/if}
			</button>
			<div class="ctx-swatches">
				{#each COLOR_SWATCHES as hex}
					<button type="button" class="ctx-swatch" class:active={currentColor.toLowerCase() === hex} style="background:{hex}" aria-label="Color {hex}" onclick={() => { saveHeadingPref({ color: hex }); closeMenu(); }}></button>
				{/each}
				<label class="ctx-custom" title="Custom color">
					<input type="color" value={/^#[0-9a-f]{6}$/i.test(currentColor) ? currentColor : '#a855f7'} onchange={(e) => { saveHeadingPref({ color: (e.currentTarget as HTMLInputElement).value }); closeMenu(); }} />
					<span>+</span>
				</label>
			</div>
		</div>
	{/if}
	<div class="toolbar"><div class="search-wrap">{@render search()}</div></div>
	{@render toolbar?.()}
	{@render children()}
</div>
<style>
	.masthead {
		position: relative;
		margin-bottom: 22px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		overflow: visible;
	}

	.masthead-eyebrow {
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--neon) 72%, var(--ink-soft));
	}

	.masthead-title {
		margin: -0.04em 0 -0.12em -0.02em;
		padding: 0.04em 0.18em 0.12em 0.02em;
		font-family: var(--display);
		font-size: clamp(2rem, 4.6vw, 2.7rem);
		font-weight: 800;
		letter-spacing: -0.03em;
		line-height: 1.18;
		width: fit-content;
		max-width: 100%;
		color: var(--ink);
	}

	/* 1. Neon Sign Glow (works cleanly on dark & light themes via var(--ink) + theme-aware shadow) */
	.style-neon .masthead-title {
		position: relative;
		text-shadow:
			0 0 6px color-mix(in srgb, var(--neon) 75%, transparent),
			0 0 18px color-mix(in srgb, var(--neon) 48%, transparent);
	}
	/*
	 * The glow's pulse: a brighter one over it, fading in and out. Changing the glow itself made the
	 * page lay itself out again on every frame, for as long as Browse was open (15% of a processor
	 * core, 2026-12-12); a fade is the graphics card's work alone.
	 */
	.neon-pulse {
		position: absolute;
		inset: 0;
		padding: inherit;
		color: transparent;
		text-shadow:
			0 0 10px color-mix(in srgb, var(--neon) 70%, transparent),
			0 0 26px color-mix(in srgb, var(--neon) 60%, transparent),
			0 0 40px color-mix(in srgb, var(--neon) 30%, transparent);
		opacity: 0;
		pointer-events: none;
		user-select: none;
		animation: browseNeonPulse 3.4s ease-in-out infinite alternate;
	}
	.masthead-bar {
		display: block;
		height: 2.5px;
		width: 56px;
		margin-top: 6px;
		border-radius: 2px;
		background: var(--neon);
		box-shadow: 0 0 10px color-mix(in srgb, var(--neon) 80%, transparent);
	}
	:global([data-theme='light']) .style-neon .masthead-title,
	:global([data-theme='sepia']) .style-neon .masthead-title {
		color: color-mix(in srgb, var(--ink) 86%, var(--neon));
		text-shadow:
			0 0 10px color-mix(in srgb, var(--neon) 38%, transparent),
			0 1px 0 color-mix(in srgb, var(--paper) 80%, transparent);
	}
	:global([data-theme='light']) .neon-pulse,
	:global([data-theme='sepia']) .neon-pulse {
		display: none;
	}
	:global([data-theme='light']) .style-neon .masthead-eyebrow,
	:global([data-theme='sepia']) .style-neon .masthead-eyebrow {
		color: color-mix(in srgb, var(--neon) 68%, var(--ink));
	}
	@media (prefers-color-scheme: light) {
		:global(:root:not([data-theme])) .style-neon .masthead-title {
			color: color-mix(in srgb, var(--ink) 86%, var(--neon));
			text-shadow: 0 0 10px color-mix(in srgb, var(--neon) 38%, transparent);
		}
		:global(:root:not([data-theme])) .neon-pulse {
			display: none;
		}
		:global(:root:not([data-theme])) .style-neon .masthead-eyebrow {
			color: color-mix(in srgb, var(--neon) 68%, var(--ink));
		}
	}

	/* 2. Bespoke Per-Tab Personality */
	.style-bespoke.tab-all .masthead-title {
		background: linear-gradient(95deg, var(--ink) 0%, var(--accent) 58%, color-mix(in srgb, var(--accent) 65%, #a855f7) 100%);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.style-bespoke.tab-movies .masthead-title {
		text-transform: uppercase;
		letter-spacing: 0.1em;
		background: linear-gradient(180deg, color-mix(in srgb, #f59e0b 65%, var(--ink)) 0%, #d97706 70%, #92400e 100%);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.style-bespoke.tab-tv .masthead-title {
		text-shadow: -2px 0 color-mix(in srgb, #f472b6 50%, transparent), 2px 0 color-mix(in srgb, #38bdf8 55%, transparent);
	}
	.style-bespoke.tab-anime .masthead-title {
		font-style: italic;
		text-transform: uppercase;
		background: linear-gradient(100deg, #e11d48 0%, #ec4899 50%, #0284c7 100%);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.style-bespoke.tab-comics .masthead-title {
		font-weight: 900;
		text-transform: uppercase;
		letter-spacing: -0.04em;
		text-shadow: 2.5px 2.5px 0 color-mix(in srgb, #a855f7 65%, transparent);
	}
	.style-bespoke.tab-actors .masthead-title {
		font-family: Georgia, 'Times New Roman', serif;
		font-style: italic;
		font-weight: 700;
	}

	/* 3. Liquid Chrome Shimmer */
	.style-chrome .masthead-title {
		background: linear-gradient(
			110deg,
			var(--ink) 15%,
			color-mix(in srgb, var(--neon) 85%, var(--ink)) 38%,
			var(--ink) 50%,
			color-mix(in srgb, var(--neon) 75%, #6366f1) 75%,
			var(--ink) 95%
		);
		background-size: 220% 100%;
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		animation: browseChromeShift 5s linear infinite;
	}

	/* 4. Editorial Serif + Mono Tag */
	.editorial-row {
		display: flex;
		align-items: baseline;
		gap: 10px;
		flex-wrap: wrap;
	}
	.style-editorial .masthead-title {
		font-family: Georgia, 'Times New Roman', serif;
		font-weight: 700;
		letter-spacing: -0.02em;
	}
	.masthead-badge {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		padding: 3px 8px;
		border-radius: 4px;
		border: 1px solid color-mix(in srgb, var(--neon) 50%, transparent);
		color: color-mix(in srgb, var(--neon) 75%, var(--ink));
		background: color-mix(in srgb, var(--neon) 12%, transparent);
	}

	/* 5. Kinetic Slash + Outline Watermark */
	.style-slash .masthead-title {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}
	.masthead-slash {
		display: inline-block;
		flex-shrink: 0;
		width: 6px;
		height: 1.55rem;
		margin-left: 4px;
		border-radius: 2px;
		background: linear-gradient(180deg, var(--neon), color-mix(in srgb, var(--neon) 55%, #a855f7));
		transform: skewX(-14deg);
		box-shadow: 0 0 10px color-mix(in srgb, var(--neon) 50%, transparent);
	}
	.masthead-ghost {
		position: absolute;
		right: 6px;
		bottom: 0;
		font-family: var(--display);
		font-size: 3.6rem;
		font-weight: 900;
		line-height: 0.92;
		color: transparent;
		-webkit-text-stroke: 1px color-mix(in srgb, var(--neon) 24%, transparent);
		pointer-events: none;
		user-select: none;
		overflow: hidden;
		max-width: 60%;
		white-space: nowrap;
	}

	/* 6. Plain (off) */
	.style-plain .masthead-eyebrow {
		color: var(--ink-faint);
	}
	.style-plain .masthead-title {
		color: var(--ink);
		text-shadow: none;
		animation: none;
	}

	@keyframes browseNeonPulse {
		to { opacity: 1; }
	}

	@keyframes browseChromeShift {
		from { background-position: 0% 50%; }
		to { background-position: 220% 50%; }
	}

	@media (prefers-reduced-motion: reduce) {
		.neon-pulse,
		.style-chrome .masthead-title {
			animation: none;
		}
	}

	.toolbar {
		margin-bottom: 14px;
	}

	.search-wrap {
		position: relative;
		width: 100%;
		display: flex;
		align-items: center;
	}

	.search-wrap :global(input) {
		width: 100%;
		padding-right: 92px;
	}
	.browse-layout :global(.browse-toolbar) {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-bottom: 18px;
	}
	.browse-layout :global(.browse-filter-label) {
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--ink-soft);
		margin: 0;
	}
	.browse-layout :global(.shelf) {
		margin-bottom: 34px;
	}

	.browse-layout :global(.shelf h2) {
		font-size: var(--text-lg);
		margin: 0 0 14px;
	}

	.browse-layout :global(.grid) {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(150px * var(--poster-scale, 1)), 1fr));
		gap: 24px 16px;
	}

	@media (max-width: 560px) {
		.browse-layout :global(.browse-toolbar) {
			position: relative;
		}
		.browse-layout :global(.grid) {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 14px 10px;
		}
	}

	.heading-ctx {
		position: fixed;
		z-index: 200;
		min-width: 205px;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: calc(var(--radius) + 2px);
		box-shadow: 0 12px 32px rgb(0 0 0 / 0.38);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.heading-ctx hr {
		border: none;
		border-top: 1px solid var(--rule);
		margin: 5px 4px;
	}
	.ctx-label {
		font-size: var(--text-2xs);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--ink-faint);
		padding: 4px 8px 2px;
	}
	.ctx-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		padding: 6px 9px;
		border: none;
		border-radius: calc(var(--radius) - 2px);
		background: transparent;
		color: var(--ink);
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
	}
	.ctx-item:hover {
		background: var(--surface-2);
	}
	.ctx-item.active {
		color: var(--accent);
		font-weight: 600;
	}
	.ctx-check {
		font-size: var(--text-xs);
	}
	.ctx-swatches {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 5px 8px 4px;
	}
	.ctx-swatch {
		width: 20px;
		height: 20px;
		border-radius: 999px;
		border: 2px solid transparent;
		cursor: pointer;
		padding: 0;
		transition: transform 0.12s ease, border-color 0.12s ease;
	}
	.ctx-swatch:hover {
		transform: scale(1.12);
	}
	.ctx-swatch.active {
		border-color: var(--ink);
	}
	.ctx-custom {
		position: relative;
		width: 20px;
		height: 20px;
		border-radius: 999px;
		border: 1px dashed var(--rule-firm);
		display: grid;
		place-items: center;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--ink-soft);
		cursor: pointer;
		overflow: hidden;
	}
	.ctx-custom input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
		width: 100%;
		height: 100%;
		padding: 0;
		border: none;
	}
</style>
