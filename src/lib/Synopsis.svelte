<script lang="ts">
	import TitleTrailer from './TitleTrailer.svelte';
	/**
	 * What it's about.
	 *
	 * Long descriptions are clamped to a few lines with a "more" toggle, so a
	 * five-paragraph anime synopsis doesn't push the cast and the scores off
	 * the bottom of the page.
	 */
	let {
		text,
		tagline = null,
		heading = 'What it’s about',
		trailer = null, title = 'Title',
		pending = false,
		original = null
	}: {
		text: string | null;
		/** The English/original wording, shown by the Original toggle when a translation is available. */
		original?: string | null;
		tagline?: string | null;
		heading?: string;
		/** A trailer, or several to try in turn (YouTube refuses some inside Catalog). */
		trailer?: string | string[] | null;
		title?: string;
		pending?: boolean;
	} = $props();

	let open = $state(false);
	let showOriginal = $state(false);
	const alternate = $derived(original && original.trim() !== (text ?? '').trim() ? original.trim() : null);
	const shown = $derived(showOriginal && alternate ? alternate : text);

	/** Roughly where four lines of text ends — worth a toggle beyond that. */
	const LONG = 340;
	const long = $derived((shown?.length ?? 0) > LONG);

	const trailers = $derived(Array.isArray(trailer) ? trailer : trailer ? [trailer] : []);
	const showTrailer = $derived(trailers.length > 0);
</script>

{#if text || pending || showTrailer}
<div class="overview" class:withTrailer={showTrailer}>
{#if text}
	<section class="synopsis">
		<h2 class="label">{heading}</h2>
		{#if tagline}<p class="tagline" data-no-translate>{tagline}</p>{/if}
		<p class="body" data-no-translate class:clamped={long && !open}>{shown}</p>
		<div class="text-actions">
			{#if long}
				<button type="button" class="more" onclick={() => (open = !open)}>
					{open ? 'Show less' : 'Read more'}
				</button>
			{/if}
			{#if alternate}
				<button type="button" class="more" aria-pressed={showOriginal} onclick={() => (showOriginal = !showOriginal)}>Original</button>
			{/if}
		</div>
	</section>
{:else if pending}
	<section class="synopsis">
		<h2 class="label">{heading}</h2>
		<p class="body faint">Fetching it…</p>
	</section>
{/if}

{#if showTrailer}<TitleTrailer videoIds={trailers} {title} />{/if}
</div>
{/if}

<style>
	.overview.withTrailer { display: grid; gap: 1.25rem; align-items: start; padding: clamp(1rem, 2vw, 1.5rem); background: var(--surface); border: 1px solid var(--rule); border-radius: var(--radius); }
	@media (min-width: 760px) { .withTrailer:has(.synopsis) { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); } }
	.label {
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 0 8px;
	}

	.tagline {
		font-family: var(--display);
		font-size: var(--text-lg);
		color: var(--ink-soft);
		font-style: italic;
		margin: 0 0 8px;
	}

	.body {
		margin: 0;
		line-height: 1.65;
		max-width: 68ch;
	}

	.clamped {
		display: -webkit-box;
		-webkit-line-clamp: 4;
		line-clamp: 4;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.more {
		background: none;
		border: none;
		padding: 4px 0 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--accent);
		cursor: pointer;
	}
	.text-actions { display: flex; align-items: flex-start; gap: 14px; flex-wrap: wrap; }

	.more:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
