<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import BackBar from '$lib/BackBar.svelte';
	import BackToTop from '$lib/BackToTop.svelte';
	import { safeBack } from '$lib/back';
	import ListHead from '$lib/ListHead.svelte';
	import ListTitles from '$lib/ListTitles.svelte';

	/** A friend's list they made public: what's in it, what you've watched of it, and a copy of your own. */
	let { data } = $props();

	const watched = $derived(data.titles.filter((t) => t.watched).length);
	const numbers = $derived(data.list.ranked ? new Map(data.titles.map((t, i) => [t.key, i + 1])) : null);
	const back = $derived(safeBack(page.url.searchParams.get('back')) ?? `/friends/${page.params.id}`);

	let hideWatched = $state(false);
	const shown = $derived(hideWatched ? data.titles.filter((t) => !t.watched) : data.titles);

	let copying = $state(false);
	let note = $state('');

	async function copy() {
		copying = true;
		note = '';
		const response = await fetch('/api/lists', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ copy: { account: page.params.id, list: data.list.id } })
		}).catch(() => null);
		const answer = await response?.json().catch(() => null);
		copying = false;
		if (response?.ok && answer?.id) return goto(`/lists/${answer.id}`);
		note = answer?.error ?? "That couldn't be saved. Try again in a moment.";
	}
</script>

<svelte:head><title>{data.list.name} · Catalog</title></svelte:head>

<BackToTop />
<BackBar href={back} />

<ListHead list={data.list} {watched} count={data.titles.length}>
	{#snippet actions()}
		<button type="button" class="btn btn-primary" disabled={copying} onclick={copy}>{copying ? 'Copying…' : 'Copy to my lists'}</button>
	{/snippet}
</ListHead>

{#if note}<p class="note bad" role="alert">{note}</p>{/if}

<label class="toggle"><input type="checkbox" bind:checked={hideWatched} /> Hide watched</label>

{#if shown.length}
	<ListTitles items={shown} {numbers} onadded={() => void invalidateAll()} />
{:else if data.hiddenTitles}
	<p class="muted">The titles in this list are hidden by your settings.</p>
{:else}
	<p class="muted">You've watched everything in this list.</p>
{/if}

<style>
	.note {
		margin: 0 0 14px;
		font-size: var(--text-sm);
	}
	.note.bad {
		color: var(--warn);
	}

	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 18px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		cursor: pointer;
	}
</style>
