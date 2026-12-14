<!--
	"Add to a list" on a title's own page, beside its other buttons: opens the box (ListPicker) under
	it, and says how many of your lists the title is in. Nothing for a title typed in by hand, which
	has no id to keep it by.
-->
<script lang="ts">
	import { canList, listPicker, pickLists } from '$lib/listBox.svelte';
	import type { ListPick } from '$lib/lists';

	let { title }: { title: ListPick } = $props();

	let inLists = $state(0);
	let button = $state<HTMLButtonElement | null>(null);
	const key = $derived(title.key);

	$effect(() => {
		void listPicker.changes;
		const asked = key;
		if (!canList(asked)) return;
		fetch(`/api/lists?key=${encodeURIComponent(asked)}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				if (asked === key) inLists = (answer?.lists ?? []).filter((l: { has: boolean }) => l.has).length;
			})
			.catch(() => {});
	});

	function open() {
		const at = button!.getBoundingClientRect();
		pickLists(title, { x: at.left, y: at.bottom + 8 });
	}
</script>

{#if canList(key)}
	<button type="button" class="to-list" class:has={inLists > 0} bind:this={button} onclick={open} aria-haspopup="dialog">
		<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h11M4 12h11M4 18h7" />{#if inLists}<path d="M15 18l2.2 2.2L21.5 16" />{:else}<path d="M18.5 14v7M15 17.5h7" />{/if}</svg>
		<span>{inLists ? (inLists === 1 ? 'In 1 list' : `In ${inLists} lists`) : 'Add to a list'}</span>
	</button>
{/if}

<style>
	/* The same shape as the glass buttons beside it on title and library pages. */
	.to-list {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 42px;
		box-sizing: border-box;
		padding: 0 16px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
		background: color-mix(in srgb, var(--surface) 82%, transparent);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		border: 1px solid var(--rule-firm);
		color: var(--ink);
		font: inherit;
		font-size: 0.92rem;
		font-weight: 600;
		cursor: pointer;
		transition: border-color 0.14s ease, background 0.14s ease, transform 0.14s ease;
	}
	.to-list:hover {
		border-color: var(--accent);
		background: var(--surface-2);
		transform: translateY(-1px);
	}
	.to-list.has {
		color: var(--accent);
	}

	svg {
		width: 17px;
		height: 17px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
