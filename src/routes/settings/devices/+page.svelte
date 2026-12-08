<script lang="ts">
	/**
	 * Settings → TV and phones: Catalog on other screens, and the PIN they're asked for.
	 * Three pages until 2026-11-14 (Watch on TV, Phones, Privacy); organized into instant client tabs.
	 */
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import WatchOnTv from './WatchOnTv.svelte';
	import Phones from './Phones.svelte';
	import Privacy from './Privacy.svelte';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const TABS = [
		{ id: 'tv', label: 'Watch on TV' },
		{ id: 'phones', label: 'Phones' },
		{ id: 'pin', label: 'PIN lock' }
	] as const;
	type Tab = (typeof TABS)[number]['id'];
	const TAB_KEY = 'catalog.settings.tab:devices';
	const savedTab = () => (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_KEY) : null);
	const urlTab = () => (TABS.find((t) => t.id === page.url.searchParams.get('tab'))?.id ?? TABS.find((t) => t.id === savedTab())?.id ?? 'tv') as Tab;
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
</script>

<svelte:head><title>TV and phones · Catalog</title></svelte:head>

<nav class="tabs" aria-label="TV and phones">
	{#each TABS as t (t.id)}
		<button
			type="button"
			data-tab-link
			class:active={tab === t.id}
			aria-current={tab === t.id ? 'page' : undefined}
			onclick={() => pickTab(t.id)}
		>
			{t.label}
		</button>
	{/each}
</nav>

<div class="card">
	{#if tab === 'tv'}
		<WatchOnTv {data} />
	{:else if tab === 'phones'}
		<Phones {data} />
	{:else}
		<Privacy {data} {form} />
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

	.tabs button {
		display: inline-flex;
		align-items: center;
		padding: 7px 14px;
		border: 0;
		background: none;
		border-radius: var(--radius-sm);
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.92rem;
		cursor: pointer;
	}

	.tabs button:hover {
		color: var(--ink);
	}

	.tabs button.active {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}
</style>
