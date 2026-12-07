<script lang="ts">
	import { page } from '$app/state';
	import ServerUse from '$lib/ServerUse.svelte';
	import SourceHealth from './SourceHealth.svelte';
	import Inventory from './Inventory.svelte';
	import Reports from './Reports.svelte';

	/*
	 * Owner tools, one tab at a time (owner, 2026-12-06: the inventory's long list pushed the problem
	 * reports far down the page). The tab is in the address (?tab=), so a link or Settings search
	 * can open it.
	 */
	const TABS = [
		{ id: 'reports', label: 'Problem reports' },
		{ id: 'inventory', label: 'Inventory' },
		{ id: 'sources', label: 'Sources' },
		{ id: 'server', label: 'Server use' }
	] as const;
	type Tab = (typeof TABS)[number]['id'];

	const tab = $derived<Tab>((TABS.find((t) => t.id === page.url.searchParams.get('tab'))?.id ?? 'reports') as Tab);
	let unreviewed = $state(0);
</script>

<svelte:head><title>Owner · Catalog</title></svelte:head>

<nav class="tabs" aria-label="Owner">
	{#each TABS as t (t.id)}
		<a
			href="?tab={t.id}"
			data-tab-link
			data-sveltekit-noscroll
			data-sveltekit-replacestate
			class:active={tab === t.id}
			aria-current={tab === t.id ? 'page' : undefined}
		>
			{t.label}
			{#if t.id === 'reports' && unreviewed}<span class="count">{unreviewed}</span>{/if}
		</a>
	{/each}
</nav>

<div class="tab">
	{#if tab === 'reports'}
		<Reports onCount={(n) => (unreviewed = n)} />
	{:else if tab === 'inventory'}
		<Inventory />
	{:else if tab === 'sources'}
		<SourceHealth />
	{:else}
		<ServerUse />
	{/if}
</div>

<style>
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px;
		margin-bottom: 1.5rem;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		width: fit-content;
		max-width: 100%;
	}

	.tabs a {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 14px;
		border-radius: var(--radius-sm);
		color: var(--ink-soft);
		font-size: 0.92rem;
	}

	.tabs a:hover {
		color: var(--ink);
	}

	.tabs a.active {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.count {
		min-width: 1.3rem;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 0.75rem;
		line-height: 1.3rem;
		text-align: center;
	}

	.tab :global(section) {
		margin-block: 0;
	}
</style>
