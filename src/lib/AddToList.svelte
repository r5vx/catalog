<!--
	"Add to a list" on a title's own page, beside its other buttons: opens the box (ListPicker) under
	it, and says how many of your lists the title is in. Nothing for a title typed in by hand, which
	has no id to keep it by.
-->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { canList, listPicker, pickLists } from '$lib/listBox.svelte';
	import type { ListPick } from '$lib/lists';

	let { title }: { title: ListPick } = $props();

	let inLists = $state(0);
	let button = $state<HTMLButtonElement | null>(null);
	const key = $derived(title.key);
	/** Counts the asks, so an older answer can't replace the count after a newer change. */
	let askCount = 0;

	$effect(() => {
		void listPicker.changes;
		const asked = key;
		if (!canList(asked)) return;
		const mine = ++askCount;
		fetch(`/api/lists?key=${encodeURIComponent(asked)}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				if (mine === askCount && asked === key) inLists = (answer?.lists ?? []).filter((l: { has: boolean }) => l.has).length;
			})
			.catch(() => {});
	});

	function open() {
		const at = button!.getBoundingClientRect();
		pickLists(title, { x: at.left, y: at.bottom + 8 });
	}
</script>

{#if canList(key)}
	<button type="button" class="title-action" class:has={inLists > 0} bind:this={button} onclick={open} aria-haspopup="dialog">
		<Icon name={inLists ? 'list-checks' : 'list-plus'} />
		<span>{inLists ? (inLists === 1 ? 'In 1 list' : `In ${inLists} lists`) : 'Add to a list'}</span>
	</button>
{/if}

<style>
	.has {
		color: var(--accent);
	}
</style>
