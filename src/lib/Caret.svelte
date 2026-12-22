<!-- The little arrow on a dropdown or a section heading. Points down; turn its wrapper with CSS. -->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';
</script>

<Icon name="chevron-down" size={12} strokeWidth={2.5} class="caret-glyph" />

<style>
	:global(.caret-glyph) {
		flex: none;
		vertical-align: middle;
	}
</style>
