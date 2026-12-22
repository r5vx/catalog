<script lang="ts">
	import type { Snippet } from 'svelte';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { posterSrcset, POSTER_SIZES } from '$lib/poster';
	let { href, title, poster, fallback, year, kind, subtitle, overview, mine = false, oncontextmenu, actions, footer }: {
		href: string; title: string; poster?: string | null; fallback?: string; year?: string | number | null;
		kind: string; subtitle?: string; overview?: string | null; mine?: boolean; oncontextmenu?: (e: MouseEvent) => void;
		actions?: Snippet; footer?: Snippet;
	} = $props();
</script>

<li class="card" class:mine class:has-more={Boolean(actions)} {oncontextmenu}>
	<a {href} class="card-link" aria-label={title}></a>
	<div class="poster">
		{#if poster}
			<img src={poster} srcset={posterSrcset(poster)} sizes={POSTER_SIZES} alt="" loading="lazy" decoding="async"
				onerror={event => { if (fallback && event.currentTarget.getAttribute('src') !== fallback) {
					event.currentTarget.removeAttribute('srcset');
					event.currentTarget.setAttribute('src', fallback);
				} }} />
		{:else}
			<PosterPlaceholder {title} year={year == null ? undefined : Number(year)} {kind} />
		{/if}
		{@render actions?.()}
	</div>
	<span class="name" data-no-translate>{title}</span>
	{#if subtitle}<p class="sub faint tabular">{subtitle}</p>{/if}
	{#if overview}<p class="blurb" data-no-translate>{overview}</p>{/if}
	{@render footer?.()}
</li>

<style>
	.card {
		position: relative;
	}

	.card-link {
		position: absolute;
		inset: 0;
		z-index: 1;
	}



	.poster {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 2 / 3;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		margin-bottom: 7px;
	}

	.poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.card:hover .poster {
		border-color: var(--accent);
	}
	/* Already yours: still there, but not what you came here to find. */
	.mine .poster img {
		opacity: 0.45;
	}
	.name {
		font-size: var(--text-md);
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.card:hover .name {
		color: var(--accent);
	}

	.sub {
		font-size: var(--text-xs);
		margin: 2px 0 0;
	}

	.blurb {
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--ink-soft);
		margin: 5px 0 0;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	@media (max-width: 560px) {
		.name {
			font-size: var(--text-sm);
		}
		.sub {
			font-size: var(--text-2xs);
		}
		.blurb {
			display: none;
		}
	}
</style>
