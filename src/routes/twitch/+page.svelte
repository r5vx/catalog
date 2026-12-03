<script lang="ts">
	import Twitch from '$lib/Twitch.svelte';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
</script>
{#key data.profile}<Twitch profile={data.profile} thumbs={data.thumbs} compact />{/key}
