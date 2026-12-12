<script lang="ts">
	/**
	 * Settings → TV and phones: Catalog on other screens, and the PIN they're asked for.
	 * Three pages until 2026-11-14 (Watch on TV, Phones, Privacy); now three device cards at the
	 * top that switch instantly, each showing whether it's set up.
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

	/** A word under each card's name: how it stands now. */
	const standing = $derived({
		tv: data.addresses.length ? 'Ready for Fire TV and Roku' : 'Not on a network',
		phones: !data.phone.tailscale ? 'Needs Tailscale' : data.phone.on ? 'Phone address on' : 'Not turned on',
		pin: data.pinSet ? 'On' : 'Off'
	} as Record<Tab, string>);
	const good = $derived({ tv: data.addresses.length > 0, phones: Boolean(data.phone.on), pin: data.pinSet } as Record<Tab, boolean>);
</script>

<svelte:head><title>TV and phones · Catalog</title></svelte:head>

<nav class="devices" aria-label="TV and phones">
	{#each TABS as t (t.id)}
		<button
			type="button"
			data-tab-link
			class="device"
			class:active={tab === t.id}
			aria-current={tab === t.id ? 'page' : undefined}
			onclick={() => pickTab(t.id)}
		>
			<span class="icon" aria-hidden="true">
				{#if t.id === 'tv'}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>
				{:else if t.id === 'phones'}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M11 18.5h2" /></svg>
				{:else}
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
				{/if}
			</span>
			<span class="words">
				<strong>{t.label}</strong>
				<span class="state" class:good={good[t.id]}><span class="dot" aria-hidden="true"></span>{standing[t.id]}</span>
			</span>
		</button>
	{/each}
</nav>

{#if tab === 'tv'}
	<WatchOnTv {data} />
{:else if tab === 'phones'}
	<Phones {data} />
{:else}
	<Privacy {data} {form} />
{/if}

<style>
	.devices {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
		margin-bottom: 20px;
	}

	.device {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: 16px;
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: border-color 0.12s ease, background 0.12s ease;
	}

	.device:hover {
		border-color: var(--rule-firm);
	}

	.device.active {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent-bg) 60%, var(--surface));
	}

	.icon {
		flex: none;
		display: grid;
		place-items: center;
		width: 46px;
		height: 46px;
		border-radius: 13px;
		background: var(--surface-2);
		color: var(--ink-soft);
	}

	.device.active .icon {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.icon svg {
		width: 24px;
		height: 24px;
	}

	.words {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.words strong {
		font-size: 1rem;
	}

	.state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.8rem;
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.state .dot {
		flex: none;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--ink-faint);
	}

	.state.good .dot {
		background: var(--good);
	}

	@container (max-width: 620px) {
		.devices { grid-template-columns: 1fr; }
	}

	@media (max-width: 620px) {
		.devices { grid-template-columns: 1fr; }
	}
</style>
