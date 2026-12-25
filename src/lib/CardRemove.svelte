<!--
	The × in a card's corner while the mouse is over it: takes the title out of the library. The card needs the class
	"has-more", as for MoreButton. A touch screen can't hover, so it has none: the button used to be there unseen, and
	a tap on a poster's corner removed the title (found 2026-12-23). The ⋯ menu has "Remove from library".
-->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';

	let { onremove }: { onremove: () => void } = $props();

	function remove(event: MouseEvent) {
		// It's on top of the card's link: remove it, don't open it.
		event.preventDefault();
		event.stopPropagation();
		onremove();
	}
</script>

<button type="button" title="Remove from library" aria-label="Remove from library" onclick={remove}>
	<Icon name="x" size={15} />
</button>

<style>
	button {
		position: absolute;
		top: 6px;
		left: 6px;
		z-index: 2;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: none;
		border-radius: 50%;
		background: rgb(0 0 0 / 65%);
		color: #fff;
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.12s ease;
	}

	:global(.has-more:hover) button,
	button:focus-visible {
		opacity: 1;
	}

	button:hover {
		background: var(--danger);
	}

	@media (hover: none) {
		button {
			display: none;
		}
	}
</style>
