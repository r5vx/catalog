<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import ServerUse from '$lib/ServerUse.svelte';
	import SourceHealth from './SourceHealth.svelte';
	import Inventory from './Inventory.svelte';
	import Reports from './Reports.svelte';
	import Users from './Users.svelte';

	const TABS = [
		{ id: 'reports', label: 'Problem reports' },
		{ id: 'users', label: 'Users' },
		{ id: 'inventory', label: 'Inventory' },
		{ id: 'sources', label: 'Sources' },
		{ id: 'server', label: 'Server use' }
	] as const;
	type Tab = (typeof TABS)[number]['id'];

	const TAB_KEY = 'catalog.settings.tab:owner';
	const savedTab = () => (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_KEY) : null);
	const asked = () => (page.url.searchParams.get('tab') === 'whitelist' ? 'users' : page.url.searchParams.get('tab'));
	const urlTab = () => (TABS.find((t) => t.id === asked())?.id ?? TABS.find((t) => t.id === savedTab())?.id ?? 'reports') as Tab;
	let tab = $state<Tab>(untrack(urlTab));
	$effect(() => {
		const next = page.url.searchParams.get('tab');
		if (next && TABS.some((t) => t.id === next)) {
			tab = next as Tab;
			try { sessionStorage.setItem(TAB_KEY, next); } catch {}
		}
	});
	function pickTab(id: Tab) {
		tab = id;
		try { sessionStorage.setItem(TAB_KEY, id); } catch {}
		if (typeof window !== 'undefined') {
			const url = new URL(window.location.href);
			url.searchParams.set('tab', id);
			window.history.replaceState(window.history.state, '', url);
		}
	}

	let unreviewed = $state(0);
</script>

<svelte:head><title>Owner · Catalog</title></svelte:head>

<nav class="tabs" aria-label="Owner">
	{#each TABS as t (t.id)}
		<button
			type="button"
			data-tab-link
			class:active={tab === t.id}
			aria-current={tab === t.id ? 'page' : undefined}
			onclick={() => pickTab(t.id)}
		>
			{t.label}
			{#if t.id === 'reports' && unreviewed}<span class="count">{unreviewed}</span>{/if}
		</button>
	{/each}
</nav>

<div class="tab card">
	{#if tab === 'reports'}
		<Reports onCount={(n) => (unreviewed = n)} />
	{:else if tab === 'inventory'}
		<Inventory />
	{:else if tab === 'sources'}
		<SourceHealth />
	{:else if tab === 'users'}
		<Users />
	{:else}
		<ServerUse />
	{/if}
</div>

<style>
	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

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

	.tabs button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 14px;
		border: 0;
		background: none;
		border-radius: var(--radius-sm);
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.tabs button:hover {
		color: var(--ink);
	}

	.tabs button.active {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.count {
		min-width: 1.3rem;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-xs);
		font-weight: 600;
		text-align: center;
	}
</style>
