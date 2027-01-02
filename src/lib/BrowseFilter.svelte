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
			<div class="browse-filter-scroll">
				{@render children()}
			</div>
			<div class="browse-filter-foot">
				{#if count}<button type="button" class="browse-filter-clear" onclick={clear}>Clear all</button>{/if}
				<button type="button" class="browse-filter-done" onclick={() => (open = false)}>Done</button>
			</div>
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
		top: calc(100% + 8px);
		inset-inline-start: 0;
		z-index: 20;
		width: 480px;
		max-width: calc(100vw - 32px);
		max-height: min(760px, calc(100vh - 380px));
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 16px;
		box-shadow: 0 18px 50px rgb(0 0 0 / 35%), var(--shadow);
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.browse-filter-scroll {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 16px 18px 14px;
		display: flex;
		flex-direction: column;
		gap: 16px;
		scrollbar-width: thin;
		scrollbar-color: var(--rule-firm) transparent;
	}
	.browse-filter-scroll::-webkit-scrollbar { width: 7px; }
	.browse-filter-scroll::-webkit-scrollbar-track { background: transparent; }
	.browse-filter-scroll::-webkit-scrollbar-thumb { background: var(--rule-firm); border-radius: 999px; }

	.browse-filter-foot {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 18px;
		border-top: 1px solid var(--rule);
		background: color-mix(in srgb, var(--surface) 92%, var(--sunk));
	}
	.browse-filter-clear {
		background: none;
		border: none;
		padding: 6px 2px;
		color: var(--accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.browse-filter-clear:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.browse-filter-done {
		margin-inline-start: auto;
		padding: 7px 18px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.browse-filter-done:hover {
		border-color: var(--accent);
		color: var(--accent);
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
			left: 10px;
			right: 10px;
			top: auto;
			bottom: calc(10px + env(safe-area-inset-bottom, 0px));
			z-index: 81;
			width: auto;
			max-width: none;
			max-height: min(84dvh, calc(100dvh - 20px));
			border-radius: 18px;
		}
		.browse-filter-scroll {
			padding: 16px 14px 12px;
		}
		.browse-filter-foot {
			padding: 10px 14px;
		}
	}
</style>
