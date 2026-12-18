<script lang="ts">
	import Icon, { type IconName } from '$lib/Icon.svelte';

	/**
	 * The little picture on each library tab, drawn in the tab's own text colour (the emoji that
	 * were there before came in their own colours and looked out of place). A category made by
	 * hand gets the folder.
	 */
	let { name }: { name: string } = $props();

	const PICTURE: Record<string, IconName> = {
		watching: 'play',
		movies: 'film',
		tv: 'tv',
		anime: 'sparkles',
		manga: 'book-open',
		friends: 'users',
		add: 'plus',
		profile: 'user',
		orders: 'list',
		notes: 'file-text',
		all: 'layout-grid',
		browse: 'compass',
		new: 'calendar',
		live: 'tv',
		twitch: 'video',
		youtube: 'square-play',
		games: 'gamepad',
		catasong: 'music',
		downloads: 'download',
		settings: 'sliders-horizontal'
	};
</script>

<Icon name={PICTURE[name] ?? 'folder'} size={15} filled={name === 'watching'} class="tab-icon" />

<style>
	:global(.tab-icon) {
		flex: none;
		opacity: 0.75;
	}
</style>
