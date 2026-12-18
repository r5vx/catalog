<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	/** Live TV's save button: an outline star, filled once saved. */
	let { saved, label, onclick }: { saved: boolean; label: string; onclick: () => void } = $props();
</script>

<button type="button" class="star" class:saved {onclick} aria-pressed={saved} aria-label={saved ? `Unsave ${label}` : `Save ${label}`} title={saved ? 'Saved' : 'Save'}>
	<Icon name="star" size={18} filled={saved} />
</button>

<style>
	.star {
		display: grid;
		place-items: center;
		flex: none;
		width: 34px;
		height: 34px;
		padding: 0;
		border: none;
		border-radius: 50%;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}

	.star:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.star.saved {
		color: var(--star);
	}
</style>
