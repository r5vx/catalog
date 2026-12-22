<script lang="ts">
	import EntryForm from '$lib/EntryForm.svelte';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

<svelte:head><title>Add by hand · Catalog</title></svelte:head>

<header>
	<div class="heading">
		<h1>Add by hand</h1>
		<a href="/entry/new" class="search-instead">Search instead</a>
	</div>
	<p class="sub">Only the title is needed.</p>
</header>

{#if form?.error}
	<p class="error" role="alert">{form.error}</p>
{/if}

<form method="POST">
	<EntryForm categories={data.categories} entry={data.defaults} submitLabel="Add to library" />
</form>

<style>
	header {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-bottom: 22px;
	}

	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px 16px;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(1.8rem, 4vw, 2.3rem);
		font-weight: 700;
	}

	.search-instead {
		display: inline-flex;
		align-items: center;
		height: 36px;
		padding: 0 16px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		color: var(--ink-soft);
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
	}

	.search-instead:hover {
		color: var(--ink);
		border-color: var(--ink-soft);
	}

	.sub {
		margin: 0;
		font-size: var(--text-md);
		color: var(--ink-faint);
	}

	.error {
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
		border-radius: var(--radius-sm);
		padding: 10px 14px;
		margin: 0 0 20px;
		font-size: var(--text-md);
	}
</style>
