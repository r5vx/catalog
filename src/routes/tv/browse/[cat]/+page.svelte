<script lang="ts">
	import { isWatched } from '$lib/constants';
import TvScreen from '$lib/tv/TvScreen.svelte';
	import { fromLibrary, fromResult, type TileRow } from '$lib/tv/tiles';
	import { page } from '$app/state';

	const KINDS = [
		{ cat: 'movies', label: 'Movies' },
		{ cat: 'tv', label: 'TV Shows' },
		{ cat: 'anime', label: 'Anime' },
		{ cat: 'manga', label: 'Manga & Webtoons' }
	];
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const kinds = $derived(KINDS.filter((kind) => data.kinds.includes(kind.cat)));

	const rows = $derived<TileRow[]>(
		data.isManga
			? (data.mangaReading.length ? [{ label: 'Reading', tiles: data.mangaReading }] : [])
			: [
				{ label: 'Watching', tiles: data.library.filter((item) => item.status === 'watching').map(fromLibrary) },
				{ label: 'Want to watch', tiles: data.library.filter((item) => item.status === 'planned').map(fromLibrary) },
				{ label: 'Watched', tiles: data.library.filter((item) => isWatched(item.status)).map(fromLibrary) }
			]
	);

	const later = $derived(
		data.isManga
			? data.mangaShelves
			: data.shelves.then((shelves) => shelves.map((shelf) => ({ label: shelf.label, tiles: shelf.results.map(fromResult) })))
	);
</script>

<svelte:head><title>{data.name} · Catalog</title></svelte:head>

{#key data.name}
	<TvScreen {rows} {later}>
		{#snippet top()}
			<!-- One Browse in the menu, the three kinds here (owner, 2026-12-03: the TV's menu was too long). -->
			<div class="kinds" data-tv-row>
				{#each kinds as kind (kind.cat)}
					<a href="/tv/browse/{kind.cat}" class="kind" data-tv-item aria-current={page.params.cat === kind.cat ? 'page' : undefined}>{kind.label}</a>
				{/each}
			</div>
		{/snippet}
	</TvScreen>
{/key}

<style>
	.kinds {
		display: flex;
		gap: 1vw;
		padding: 0.8vw 0 0.4vw;
	}

	.kind {
		padding: 0.6vw 1.6vw;
		border-radius: 999px;
		font-size: 1.3vw;
		font-weight: 600;
		color: var(--ink-soft);
		text-decoration: none;
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		outline: none;
	}

	.kind[aria-current='page'] {
		color: var(--ink);
		background: color-mix(in srgb, var(--ink) 18%, transparent);
	}

	.kind:focus,
	.kind:focus-visible {
		color: #111;
		background: var(--ink);
	}
</style>
