<script lang="ts">
	/** "Download all chapters": where to, how far it is, and Stop. On a manga's page and in the reader's download panel. */
	import { onMount } from 'svelte';
	import { downloadWholeManga, stopWholeManga, wholeManga, type WholeManga } from '$lib/wholeManga.svelte';

	let { manga }: { manga: WholeManga } = $props();

	let format = $state<'cbz' | 'zip'>('cbz');
	let to = $state<'folder' | 'browser'>('folder');
	let folder = $state('');
	/** On the computer itself, where another folder can be picked. */
	let here = $state(true);
	const mine = $derived(wholeManga.title === manga.title);
	const had = $derived(wholeManga.done - wholeManga.failed);
	/** Every chapter was saved: the download choices are done and give way to what came of it. */
	const complete = $derived(mine && !wholeManga.busy && wholeManga.total > 0 && wholeManga.done >= wholeManga.total && wholeManga.failed === 0 && !wholeManga.problem && !wholeManga.stopped);

	onMount(async () => {
		const usual = (await fetch('/api/manga/download?defaultDir=1').then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { dir?: string; here?: boolean } | null;
		if (!usual) return;
		folder ||= usual.dir ?? '';
		here = Boolean(usual.here);
		// (A phone or tablet saves on itself unless told otherwise.)
		if (!here) to = 'browser';
	});
</script>

<div class="whole">
	{#if mine && wholeManga.busy}
		<p role="status">{`Chapter ${Math.min(wholeManga.done + 1, wholeManga.total)} of ${wholeManga.total}`}</p>
		<progress max={wholeManga.total} value={wholeManga.done} aria-label="Downloading the manga"></progress>
		<button type="button" class="btn" onclick={stopWholeManga}>Stop</button>
	{:else if complete}
		<p role="status">
			{#if wholeManga.folder}Saved {had} of {wholeManga.total} chapters to {wholeManga.folder}{:else}Downloaded {had} of {wholeManga.total} chapters{/if}
		</p>
		{#if wholeManga.missing}<p>{wholeManga.missing === 1 ? "1 page couldn't be loaded." : `${wholeManga.missing} pages couldn't be loaded.`}</p>{/if}
	{:else}
		<div class="picks" role="group" aria-label="Format">
			<button type="button" class:on={format === 'cbz'} aria-pressed={format === 'cbz'} onclick={() => (format = 'cbz')}>Comic (.cbz)</button>
			<button type="button" class:on={format === 'zip'} aria-pressed={format === 'zip'} onclick={() => (format = 'zip')}>Pictures (.zip)</button>
		</div>
		<div class="picks" role="group" aria-label="Save to">
			<button type="button" class:on={to === 'folder'} aria-pressed={to === 'folder'} onclick={() => (to = 'folder')}>PC folder</button>
			<button type="button" class:on={to === 'browser'} aria-pressed={to === 'browser'} onclick={() => (to = 'browser')}>Browser</button>
		</div>
		{#if to === 'folder'}
			<input type="text" bind:value={folder} readonly={!here} placeholder="Folder path on PC…" aria-label="Save folder" />
		{/if}
		<button type="button" class="btn btn-primary" disabled={wholeManga.busy || !manga.chapters.length} onclick={() => void downloadWholeManga(manga, format, to, folder)}>
			Download all {manga.chapters.length} chapters
		</button>
		{#if wholeManga.busy}<p>Another manga is being downloaded.</p>{/if}
		{#if mine && !wholeManga.busy && wholeManga.total}
			<p role="status">
				{#if wholeManga.folder}Saved {had} of {wholeManga.total} chapters to {wholeManga.folder}{:else}Downloaded {had} of {wholeManga.total} chapters{/if}
			</p>
			{#if wholeManga.problem}<p>{wholeManga.problem}</p>{/if}
			{#if wholeManga.missing}<p>{wholeManga.missing === 1 ? "1 page couldn't be loaded." : `${wholeManga.missing} pages couldn't be loaded.`}</p>{/if}
		{/if}
	{/if}
</div>

<style>
	.whole { display: flex; flex-direction: column; gap: 8px; }
	p { margin: 0; font-size: var(--text-xs); overflow-wrap: anywhere; opacity: 0.85; }
	progress { width: 100%; height: 6px; accent-color: var(--accent); }
	.picks { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
	/* (Colors of whatever it's in: the reader is dark in every theme.) */
	.picks button, input {
		padding: 7px 8px;
		border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
		border-radius: 7px;
		background: color-mix(in srgb, currentColor 5%, transparent);
		color: inherit;
		font: inherit;
		font-size: var(--text-xs);
	}
	.picks button { cursor: pointer; }
	.picks button.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 24%, transparent); font-weight: 600; }
	input { width: 100%; box-sizing: border-box; }
</style>
