<script lang="ts">
	import Caret from '$lib/Caret.svelte';
	import { dropdownKeys } from '$lib/menuKeys';
	import type { Snippet } from 'svelte';
	let { count, children, clear }: { count: number; children: Snippet; clear: () => void } = $props();
	let open = $state(false);
	let panel = $state<HTMLDivElement>();
</script>

<svelte:window onmousedown={event => { if (panel && !panel.contains(event.target as Node)) open = false; }}
/>
<div class="browse-filter-wrap" bind:this={panel} use:dropdownKeys={{ open, set: (on) => (open = on) }}>
	<button type="button" class="dropdown-trigger" class:on={count > 0} aria-expanded={open}
		onclick={() => open = !open}>
		{count ? `${count} filter${count === 1 ? '' : 's'}` : 'Filter'} <span class="caret" aria-hidden="true"><Caret /></span>
	</button>
	{#if open}
		<div class="browse-filter-panel">
			{@render children()}
			{#if count}<button type="button" class="browse-filter-clear" onclick={clear}>Clear all</button>{/if}
		</div>
	{/if}
</div>

<style>
	.browse-filter-wrap {
		position: relative;
	}

	.browse-filter-panel {
		position: absolute;
		top: calc(100% + 6px);
		inset-inline-start: 0;
		z-index: 20;
		width: 390px;
		max-width: calc(100vw - 32px);
		max-height: min(76vh, 600px);
		overflow-y: auto;
		scrollbar-width: thin;
		scrollbar-color: var(--rule-firm) transparent;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.browse-filter-panel::-webkit-scrollbar { width: 6px; }
	.browse-filter-panel::-webkit-scrollbar-track { background: transparent; }
	.browse-filter-panel::-webkit-scrollbar-thumb { background: var(--rule-firm); border-radius: 999px; }

	.browse-filter-clear {
		background: none;
		border: none;
		border-top: 1px solid var(--rule);
		padding: 8px 0 0;
		color: var(--accent);
font-size: var(--text-sm);
		text-align: start;
		cursor: pointer;
	}
	@media (max-width: 560px) {
		.browse-filter-wrap {
			position: static;
		}
	}
</style>
