<!-- A previous / next arrow. -->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';

	let { dir = 'right', size = 20 }: { dir?: 'left' | 'right'; size?: number } = $props();
</script>

<Icon name={dir === 'left' ? 'chevron-left' : 'chevron-right'} {size} class="chevron-glyph" />

<style>
	:global(.chevron-glyph) {
		display: block;
		flex: none;
	}
</style>
