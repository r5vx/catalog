<script lang="ts">
	import type { Snippet } from 'svelte';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { readableLogo } from '$lib/readableLogo';
	let { title, logo, backdrop, backdropSize, cover, fallback, year, kind, onartmenu, children }: {
		title: string; logo?: string | null; backdrop?: string | null; backdropSize: string; cover?: string | null;
		fallback?: string; year?: number | null; kind: string; onartmenu?: (event: MouseEvent) => void; children: Snippet;
	} = $props();
	/** The backdrop's own menu, unless something on the header (a source, an open menu) already took the right-click. */
	const artMenu = (event: MouseEvent) => {
		if (!event.defaultPrevented) onartmenu?.(event);
	};
	let copiedTitle = $state(false);
	function copyTitle() {
		navigator.clipboard?.writeText(title).then(() => {
			copiedTitle = true;
			setTimeout(() => (copiedTitle = false), 1500);
		}).catch(() => {});
	}
</script>
<div class:has-backdrop={Boolean(backdrop)} data-backdrop-size={backdropSize}>
	{#if backdrop}
		<div class="hero-backdrop" aria-hidden="true" oncontextmenu={artMenu}><img src={backdrop} alt="" /></div>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<header oncontextmenu={artMenu}>
		<div class="poster">
			{#if cover}
				<img src={cover} alt="" onerror={event => { if (fallback && event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.setAttribute('src', fallback); }} />
			{:else}
				<PosterPlaceholder {title} year={year ?? undefined} {kind} />
			{/if}
		</div>
		<div class="meta">
			{#if logo}
				<div class="logo-title-row">
					<img class="title-logo" src={logo.replace('/t/p/original/', '/t/p/w500/')} alt={title} data-logo-wait use:readableLogo={{ src: logo }} />
					<button type="button" class="copy-title-btn" onclick={copyTitle} title="Copy title: {title}" aria-label="Copy title">
						{#if copiedTitle}Copied{:else}<span data-no-translate>{title}</span>{/if}
						<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
					</button>
				</div>
			{:else}<h1 data-no-translate>{title}</h1>{/if}
			{@render children()}
		</div>
	</header>
</div>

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
			width: 150px;
		}
	}

	div.has-backdrop {
		position: relative;
	}

	.hero-backdrop {
		position: relative;
		margin: 0 calc(-1 * var(--backdrop-gutter, 20px)) -170px;
		height: clamp(320px, 52vh, 540px);
		overflow: hidden;
		z-index: 0;
	}
	/* Same as the layout's .app.wide padding, which shrinks with the window (a fixed 40px pushed the page sideways). */
	:global(.app.wide) .hero-backdrop { --backdrop-gutter: clamp(14px, 2.5vw, 40px); }
	@media (max-width: 520px) {
		.hero-backdrop, :global(.app.wide) .hero-backdrop { --backdrop-gutter: 14px; }
	}
	div[data-backdrop-size='compact'] .hero-backdrop {
		height: clamp(220px, 34vh, 360px);
		margin-bottom: -120px;
	}
	div[data-backdrop-size='large'] .hero-backdrop {
		height: clamp(460px, 70vh, 740px);
		margin-bottom: -210px;
	}
	div[data-backdrop-size='full'] .hero-backdrop {
		height: clamp(600px, 90vh, 960px);
		margin-bottom: -240px;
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

	div.has-backdrop > header {
		position: relative;
		z-index: 1;
	}

	div.has-backdrop .poster {
		box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55);
	}
</style>
