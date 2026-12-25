<script lang="ts">
	import Profile from './Profile.svelte';

	/** Someone's profile. Everyone's starts afresh: nothing typed, opened or playing goes along to the next one's. */
	let { data } = $props();
</script>

{#key data.profile.id}<Profile {data} />{/key}
