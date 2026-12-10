<script lang="ts">
	/**
	 * The little picture on each library tab, drawn in the tab's own text colour (the emoji that
	 * were there before came in their own colours and looked out of place). A category made by
	 * hand gets the folder.
	 */
	let { name }: { name: string } = $props();
</script>

<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	{#if name === 'watching'}
		<!-- play -->
		<path d="M7 5v14l11-7z" fill="currentColor" stroke="none" />
	{:else if name === 'movies'}
		<!-- film strip -->
		<rect x="3" y="4" width="18" height="16" rx="2" />
		<path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
	{:else if name === 'tv'}
		<!-- television -->
		<rect x="3" y="6" width="18" height="12" rx="2" />
		<path d="M8 21h8M9 2l3 4 3-4" />
	{:else if name === 'anime'}
		<!-- sparkle -->
		<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
		<path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z" />
	{:else if name === 'manga'}
		<!-- open book -->
		<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a2 2 0 0 1 2 2v14a1.5 1.5 0 0 0-1.5-1.5H4.5A2.5 2.5 0 0 0 2 20V5.5Z" />
		<path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H14a2 2 0 0 0-2 2v14a1.5 1.5 0 0 1 1.5-1.5h6A2.5 2.5 0 0 1 22 20V5.5Z" />
	{:else if name === 'friends'}
		<!-- two people -->
		<circle cx="9" cy="8" r="3.5" />
		<path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" />
		<path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.6 2.5 3 5.2" />
	{:else if name === 'add'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'profile'}
		<circle cx="12" cy="8" r="3.5" />
		<path d="M4.5 20c.8-3.5 3.6-5.6 7.5-5.6s6.7 2.1 7.5 5.6" />
	{:else if name === 'orders'}
		<!-- list -->
		<path d="M9 6h11M9 12h11M9 18h11" />
		<circle cx="4.5" cy="6" r="1" fill="currentColor" />
		<circle cx="4.5" cy="12" r="1" fill="currentColor" />
		<circle cx="4.5" cy="18" r="1" fill="currentColor" />
	{:else if name === 'notes'}
		<!-- page with a fold -->
		<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
		<path d="M14 3v6h6M8 13h8M8 17h5" />
	{:else if name === 'all'}
		<!-- four squares -->
		<rect x="4" y="4" width="7" height="7" rx="1.5" />
		<rect x="13" y="4" width="7" height="7" rx="1.5" />
		<rect x="4" y="13" width="7" height="7" rx="1.5" />
		<rect x="13" y="13" width="7" height="7" rx="1.5" />
	{:else if name === 'browse'}
		<!-- compass -->
		<circle cx="12" cy="12" r="9" />
		<path d="M15.5 8.5l-2 5-5 2 2-5z" />
	{:else if name === 'new'}
		<!-- A calendar page with this week marked. -->
		<rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M7 15h10" />
	{:else if name === 'live'}
		<!-- An aerial on a screen. -->
		<rect x="3" y="8" width="18" height="12" rx="2" /><path d="M8 3l4 5 4-5" />
	{:else if name === 'twitch'}
		<path d="M4 3h17v12l-5 4h-5l-4 3v-3H4z M11 7v6 M16 7v6" />
	{:else if name === 'youtube'}
		<!-- a play button -->
		<rect x="2.5" y="5.5" width="19" height="13" rx="4" /><path d="M10 9.2v5.6l4.8-2.8Z" />
	{:else if name === 'games'}
		<!-- a game controller -->
		<path d="M7.5 7h9a5 5 0 0 1 4.9 6l-.7 3.4a2.4 2.4 0 0 1-4.2 1L14.6 15H9.4l-1.9 2.4a2.4 2.4 0 0 1-4.2-1L2.6 13a5 5 0 0 1 4.9-6Z" /><path d="M8 9.5v3M6.5 11h3M15.5 10.5h.01M17.5 12h.01" />
	{:else if name === 'catasong'}
		<!-- a music note -->
		<path d="M9 18V5l11-2v13" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" />
	{:else if name === 'downloads'}
		<!-- an arrow down onto a line -->
		<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
	{:else if name === 'settings'}
		<!-- sliders -->
		<path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
		<circle cx="16" cy="7" r="2" />
		<circle cx="10" cy="17" r="2" />
	{:else}
		<!-- folder -->
		<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
	{/if}
</svg>

<style>
	svg {
		flex: none;
		opacity: 0.75;
	}
</style>
