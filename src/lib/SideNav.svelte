<script lang="ts">
	/**
	 * The sidebar (Settings → Personalization → Layout): every part of the library, Browse and
	 * Settings, one click away from anywhere, so getting back from deep in Browse isn't "back to
	 * top", then Library, then the tab. The library part is the library's own tabs, stacked:
	 * drag one to move it, right-click to hide it (or the "…" to bring hidden ones back).
	 * Not on narrow screens, where there's no room beside the page.
	 */
	import CategoryTabs from '$lib/CategoryTabs.svelte';
	import SectionNav from '$lib/SectionNav.svelte';
	import Wordmark from '$lib/Wordmark.svelte';
	import NowPlaying from '$lib/NowPlaying.svelte';
	import MyProfileButton from '$lib/MyProfileButton.svelte';
	import { p } from '$lib/altText';
	import { themePack } from '$lib/themePacks';
	import { page } from '$app/state';

	const tabs = $derived(page.data.sideTabs);

	/** Which library tab is the page you're on ('' is All; none off the library's pages). */
	const active = $derived.by(() => {
		const path = page.url.pathname;
		if (path === '/') return page.url.searchParams.get('cat') ?? '';
		if (path.startsWith('/orders') || path.startsWith('/lists/')) return 'orders';
		if (path.startsWith('/notes')) return 'notes';
		return '-';
	});

</script>

<nav class="side" aria-label="Sections">
	{#if page.data.altMode && themePack(page.data.theme)}
		<!-- The Code's words in the Catalog theme's letters (Tactical: drawn, like the word behind the page). -->
		<a href="/?library=1" class="brand"><Wordmark height="1.75rem" text={p('Catalog')} /></a>
	{:else if page.data.altMode}
		<a href="/?library=1" class="brand-words">{p('Catalog')}</a>
	{:else}
		<a href="/?library=1" class="brand" aria-label="Catalog, the library"><Wordmark height="1.75rem" /></a>
	{/if}
	<NowPlaying />
	<p class="label">Library</p>
	{#if tabs}
		<CategoryTabs {...tabs} {active} vertical altMode={page.data.altMode} />
	{/if}
	<div class="gap" aria-hidden="true"></div>
	<SectionNav vertical />
	<MyProfileButton wide />
</nav>

<style>
	.side {
		position: fixed;
		top: var(--titlebar-h, 0px);
		left: 0;
		bottom: 0;
		width: 236px;
		padding: 28px 12px;
		display: flex;
		flex-direction: column;
		gap: 2px;
		border-right: 1px solid var(--rule);
		background: var(--paper);
		overflow-y: auto;
		/* Only while the mouse is over it, and only where the menu doesn't fit. */
		scrollbar-width: thin;
		scrollbar-color: transparent transparent;
		z-index: 50;
		/* Above and below each line: less on a low window (a laptop's), so the whole menu still fits. */
		--nav-pad: clamp(4px, calc((100vh - 640px) / 35), 8px);
	}

	.side:hover {
		scrollbar-color: var(--rule-firm) transparent;
	}

	/* With a background picture (Settings → Personalization), it shows through a little. */
	:global(html.has-background) .side {
		background: color-mix(in srgb, var(--paper) 78%, transparent);
	}

	/* The logo at the top, a link back to the library. */
	.brand,
	.brand-words {
		margin: -6px 0 18px;
		padding: 4px 10px;
		color: var(--ink);
	}

	.brand-words {
		font-family: var(--display);
		font-size: var(--text-xl);
		font-weight: 600;
	}

	.label {
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 10px 8px;
	}

	/* Space between the library's tabs and Browse (it was a line that shrank to a dot). */
	.gap {
		flex: none;
		height: 18px;
	}

	a {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: var(--radius-sm);
		color: var(--ink-soft);
		font-size: var(--text-sm);
		text-decoration: none;
	}

	a:hover {
		background: var(--hover);
		color: var(--ink);
	}

	@media (max-width: 900px) {
		.side {
			display: none;
		}
	}

	:global(html.tv) .side {
		display: none;
	}
</style>
