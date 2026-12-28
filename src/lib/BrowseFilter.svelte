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
		<div class="browse-filter-panel" role="dialog" aria-label="Filter">
			{@render children()}
			{#if count}<button type="button" class="browse-filter-clear" onclick={clear}>Clear all</button>{/if}
		</div>
		<!-- (After the panel so dropdownKeys still finds the panel next to its button.) -->
		<button type="button" class="browse-filter-backdrop" aria-label="Close" tabindex="-1" onclick={() => (open = false)}></button>
	{/if}
</div>

<style>
	.browse-filter-wrap {
		position: relative;
	}
	.browse-filter-backdrop {
		display: none;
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
		.browse-filter-backdrop {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 80;
			padding: 0;
			border: 0;
			background: rgb(0 0 0 / 45%);
		}
		.browse-filter-panel {
			position: fixed;
			left: 12px;
			right: 12px;
			top: auto;
			bottom: calc(12px + env(safe-area-inset-bottom, 0px));
			z-index: 81;
			width: auto;
			max-width: none;
			max-height: min(76dvh, calc(100dvh - 24px));
			border-radius: 16px;
		}
	}
</style>
