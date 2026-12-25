<!-- The green tick in a poster's corner: this one is in your library. -->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';
</script>

<span title="In your library" role="img" aria-label="In your library"><Icon name="check" size={13} strokeWidth={3} /></span>

<style>
	span {
		position: absolute;
		top: 6px;
		right: 6px;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--good);
		color: var(--paper);
	}
</style>
