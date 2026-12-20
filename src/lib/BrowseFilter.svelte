<script lang="ts">
	import type { Snippet } from 'svelte';
	let { count, children, clear }: { count: number; children: Snippet; clear: () => void } = $props();
	let open = $state(false);
	let panel = $state<HTMLDivElement>();
</script>

<svelte:window onmousedown={event => { if (panel && !panel.contains(event.target as Node)) open = false; }}
	onkeydown={event => { if (event.key === 'Escape') open = false; }} />
<div class="browse-filter-wrap" bind:this={panel}>
	<button type="button" class="btn action-chip browse-filter-trigger" class:on={count > 0} aria-expanded={open}
		onclick={() => open = !open}>
		{count ? `${count} filter${count === 1 ? '' : 's'}` : 'Filter'} <span class="caret" aria-hidden="true">▾</span>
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

	.browse-filter-trigger {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 38px;
		box-sizing: border-box;
		padding: 0 12px;
		border-radius: var(--radius-sm, 8px);
		font-size: 0.9rem;
		white-space: nowrap;
	}

	.browse-filter-trigger.on {
		border-color: var(--accent);
		color: var(--accent);
	}

	.caret {
		font-size: 0.7rem;
		opacity: 0.7;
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
		font-size: 0.83rem;
		text-align: start;
		cursor: pointer;
	}
	@media (max-width: 560px) {
		.browse-filter-wrap {
			position: static;
		}
	}
</style>
