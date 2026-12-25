<!--
	The top of every title's page (a library title's, one from Browse, a manga's): the wide picture,
	the poster, the name (its logo where there is one) and whatever the page puts beside it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Copier } from '$lib/copyText.svelte';
		import { page } from '$app/state';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { TITLE_BACKDROP_SIZES } from '$lib/homeSections';
	import Icon from '$lib/Icon.svelte';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { brokenLogos, readableLogo } from '$lib/readableLogo';
	import { saveAndShow } from '$lib/save.svelte';
	let { title, logo, backdrop, cover, fallback, children }: {
		title: string; logo?: string | null; backdrop?: string | null; cover?: string | null; fallback?: string; children: Snippet;
	} = $props();

	/** How big the backdrop is, and whether names are drawn as their logo: the same on every title's page, and changed from the header's right-click menu. */
	let backdropSize = $derived<string>(page.data.titleBackdropSize ?? 'medium');
	let logos = $derived<boolean>(page.data.homeLogos !== false);
	async function change(what: { titleBackdropSize: string } | { homeLogos: boolean }) {
		if (!(await saveAndShow('/api/tabs', what))) [backdropSize, logos] = [page.data.titleBackdropSize ?? 'medium', page.data.homeLogos !== false];
	}
	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	function openMenu(event: MouseEvent) {
		// Something on the header (a source, an open menu) already took this right-click.
		if (event.defaultPrevented) return;
		const items: MenuItem[] = [
			{ label: 'Copy title', run: () => void copier.copy(title) },
			'-',
			{ heading: 'Backdrop' },
			...TITLE_BACKDROP_SIZES.map(({ key, label }) => ({ label, picked: backdropSize === key, run: () => void change({ titleBackdropSize: (backdropSize = key) }) })),
			'-',
			{ label: 'Custom title logos', checked: logos, run: () => void change({ homeLogos: (logos = !logos) }) }
		];
		menu = { at: menuAt(event, items.length), items };
	}
	const copier = new Copier();
</script>
<div class="title-top" class:has-backdrop={Boolean(backdrop)} data-backdrop-size={backdropSize}>
	{#if backdrop}
		<div class="hero-backdrop" aria-hidden="true" oncontextmenu={openMenu}><img src={backdrop} alt="" /></div>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<header oncontextmenu={openMenu}>
		<div class="poster">
			{#if cover}
				<img src={cover} alt="" onerror={event => { if (fallback && event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.setAttribute('src', fallback); }} />
			{:else}
				<PosterPlaceholder {title} />
			{/if}
		</div>
		<div class="meta">
			{#if logos && logo && !brokenLogos.has(logo)}
				<div class="logo-title-row">
					<h1 class="as-logo" data-no-translate><img class="title-logo" src={logo.replace('/t/p/original/', '/t/p/w500/')} alt={title} data-logo-wait use:readableLogo={{ src: logo }} /></h1>
					<button type="button" class="copy-title-btn" onclick={() => copier.copy(title)} title="Copy title: {title}" aria-label="Copy title">
						{#if copier.done}Copied{:else}<span data-no-translate>{title}</span>{/if}
						<Icon name="copy" size={12} />
					</button>
				</div>
			{:else}<h1 data-no-translate>{title}</h1>{/if}
			{@render children()}
		</div>
	</header>
</div>
{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	@media (min-width:621px) and (max-width:800px) { header { flex-wrap:wrap; } }
	header {
		display: flex;
		gap: 24px;
		align-items: flex-start;
	}

	.poster {
		flex: 0 0 190px;
		aspect-ratio: 2 / 3;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		display: grid;
		place-items: center;
	}

	.poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.meta {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	h1 {
		font-size: clamp(1.6rem, 4.5vw, 2.3rem);
		margin: -6px 0 0;
	}

	.meta :global(.title-actions) { display:flex; align-items:center; flex-wrap:wrap; gap:10px 12px; margin-top: 4px; }
	@media (max-width: 620px) {
		header {
			flex-direction: column;
			gap: 18px;
		}

		.poster {
			flex: none;
			width: 128px;
		}
	}

	.title-top.has-backdrop {
		position: relative;
	}

	/* From one edge of the window to the other, however wide the page's own column is. */
	.hero-backdrop {
		position: relative;
		width: 100vw;
		margin: 0 0 var(--under, -170px) calc(50% - 50vw);
		height: var(--tall, clamp(320px, 52vh, 540px));
		overflow: hidden;
		z-index: 0;
	}
	/* It runs under the scrollbar: no sideways scrolling for it (as on Home). */
	:global(body:has(.title-top.has-backdrop)) {
		overflow-x: clip;
	}
	/* With the sidebar, it starts at the sidebar's edge instead of under it (it showed through the
	   sidebar when a background picture makes that see-through). The page's left edge here is worked
	   out the same way as .app.beside-nav in src/routes/+layout.svelte. */
	@media (min-width: 901px) {
		:global(html:not(.tv) .app.beside-nav) .hero-backdrop {
			width: calc(100vw - 236px);
			margin-left: calc(216px - max(256px, (100vw - 944px) / 2));
		}
		:global(html:not(.tv) .app.beside-nav.wide) .hero-backdrop {
			margin-left: calc(-1 * clamp(14px, 2.5vw, 40px));
		}
	}

	/* How tall it is (its right-click menu), and how far the poster and the name reach up into it. */
	.title-top[data-backdrop-size='compact'] { --tall: clamp(220px, 34vh, 360px); --under: -120px; }
	.title-top[data-backdrop-size='large'] { --tall: clamp(460px, 70vh, 740px); --under: -210px; }
	.title-top[data-backdrop-size='full'] { --tall: clamp(600px, 90vh, 960px); --under: -240px; }
	/* Lower on a phone, where a screenful of picture left Watch below the first screen. */
	@media (max-width: 620px) {
		.title-top { --tall: clamp(200px, 33vh, 300px); --under: -120px; }
		.title-top[data-backdrop-size='compact'] { --tall: clamp(160px, 25vh, 220px); --under: -100px; }
		.title-top[data-backdrop-size='large'] { --tall: clamp(260px, 46vh, 420px); --under: -140px; }
		.title-top[data-backdrop-size='full'] { --tall: clamp(340px, 66vh, 620px); --under: -160px; }
	}

	.hero-backdrop img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: center 20%;
		opacity: 1;
	}

	.hero-backdrop::after {
		content: '';
		position: absolute;
		inset: 0;
		background:
			linear-gradient(to top, var(--paper) 0%, color-mix(in srgb, var(--paper) 55%, transparent) 16%, transparent 42%);
	}

	/* Over a theme's moving background or your own picture: melts into it, no hard edge. */
	:global(html:is(.has-scene, .has-background)) .hero-backdrop {
		-webkit-mask-image: linear-gradient(to bottom, #000 50%, transparent 100%);
		mask-image: linear-gradient(to bottom, #000 50%, transparent 100%);
	}

	.title-logo {
		display: block;
		max-width: min(460px, 90%);
		max-height: clamp(100px, 16vw, 190px);
		width: auto;
		height: auto;
		object-fit: contain;
		object-position: left center;
		filter: drop-shadow(0 4px 18px rgba(0, 0, 0, 0.7));
		margin: 0 0 4px;
	}
	.as-logo {
		display: contents;
	}
	.logo-title-row {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
	}
	.copy-title-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 2px 7px;
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
		background: transparent;
		color: var(--ink-faint);
		font: inherit;
		font-size: var(--text-xs);
		cursor: pointer;
		transition: color 0.14s ease, border-color 0.14s ease, background 0.14s ease;
	}
	.copy-title-btn:hover {
		color: var(--ink);
		border-color: var(--rule);
		background: color-mix(in srgb, var(--surface) 75%, transparent);
	}

	.title-top.has-backdrop > header {
		position: relative;
		z-index: 1;
	}

	.title-top.has-backdrop .poster {
		box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55);
	}
</style>
