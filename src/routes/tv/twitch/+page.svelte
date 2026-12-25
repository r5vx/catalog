<script lang="ts">
	import Twitch from '$lib/Twitch.svelte';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
</script>
<div class="screen">{#key data.profile}<Twitch profile={data.profile} tv />{/key}</div>

<style>
	/* Clear of the edges, which some TVs cut off. */
	.screen { position: absolute; inset: 0; padding: 5vh 3vw 5vh 1vw; }
	.screen :global(.stage), .screen :global(.workspace) { height: 100%; min-height: 0; box-sizing: border-box; }
</style>
