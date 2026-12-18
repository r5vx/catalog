<script lang="ts">
	/**
	 * The small pictures on the Notes pages (pinned, locked, version history, recently deleted, the
	 * editor's quote and clear buttons), drawn in the text's own color like the sidebar's TabIcon.
	 * They replaced emoji, which came in their own colors and looked out of place.
	 */
	let { name, size = 15 }: { name: 'pin' | 'lock' | 'history' | 'trash' | 'quote' | 'clear' | 'check' | 'bullets' | 'numbers' | 'divider' | 'checks' | 'link' | 'table' | 'left' | 'center' | 'right' | 'undo' | 'redo' | 'indent' | 'outdent' | 'marker' | 'code' | 'down'; size?: number } = $props();
</script>

<svg class="note-icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	{#if name === 'pin'}
		<!-- push pin -->
		<path d="M9 3h6l-1 6 4 4H6l4-4z" />
		<path d="M12 13v8" />
	{:else if name === 'lock'}
		<rect x="4.5" y="10.5" width="15" height="10.5" rx="2" />
		<path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
	{:else if name === 'history'}
		<!-- clock with a turning-back arrow -->
		<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
		<path d="M3 3.5V8h4.5" />
		<path d="M12 7.5V12l3 2" />
	{:else if name === 'trash'}
		<path d="M4 7h16M9.5 7V4.5h5V7" />
		<path d="M6 7l1 13h10l1-13" />
		<path d="M10 11v5.5M14 11v5.5" />
	{:else if name === 'quote'}
		<path d="M5 18c2.5-1 4-3.2 4-6V7H4v5h4" />
		<path d="M15 18c2.5-1 4-3.2 4-6V7h-5v5h4" />
	{:else if name === 'clear'}
		<!-- T with a line through it -->
		<path d="M5 5h11M10.5 5l-3 14" />
		<path d="M14 14l6 6M20 14l-6 6" />
	{:else if name === 'check'}
		<path d="M5 12.5l4.5 4.5L19 7.5" />
	{:else if name === 'bullets'}
		<path d="M10 6h10M10 12h10M10 18h10" />
		<circle cx="5" cy="6" r="1.2" fill="currentColor" stroke="none" />
		<circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
		<circle cx="5" cy="18" r="1.2" fill="currentColor" stroke="none" />
	{:else if name === 'numbers'}
		<path d="M10 6h10M10 12h10M10 18h10" />
		<path d="M4 4.5l1.5-1V9" stroke-width="1.6" />
		<path d="M3.8 13.2c.3-.8 1-1.2 1.7-1.2.9 0 1.5.6 1.5 1.3 0 1.2-3.2 2.5-3.2 3.7H7" stroke-width="1.6" />
	{:else if name === 'divider'}
		<path d="M3 12h18" />
		<path d="M8 6h8M8 18h8" stroke-width="1.4" opacity="0.5" />
	{:else if name === 'checks'}
		<rect x="3" y="4" width="6" height="6" rx="1.4" stroke-width="1.6" />
		<path d="M3.5 17l2 2 3.5-4M13 7h8M13 17h8" />
	{:else if name === 'link'}
		<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.3 1.3" />
		<path d="M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3" />
	{:else if name === 'table'}
		<rect x="3.5" y="4.5" width="17" height="15" rx="2" />
		<path d="M3.5 10h17M3.5 15h17M12 4.5v15" />
	{:else if name === 'left'}
		<path d="M4 6h16M4 12h10M4 18h13" />
	{:else if name === 'center'}
		<path d="M4 6h16M7 12h10M5.5 18h13" />
	{:else if name === 'right'}
		<path d="M4 6h16M10 12h10M7 18h13" />
	{:else if name === 'undo'}
		<path d="M8 5L4 9l4 4" />
		<path d="M4 9h10a5.5 5.5 0 0 1 0 11h-3" />
	{:else if name === 'redo'}
		<path d="M16 5l4 4-4 4" />
		<path d="M20 9H10a5.5 5.5 0 0 0 0 11h3" />
	{:else if name === 'indent'}
		<path d="M4 5h16M11 10h9M11 14h9M4 19h16M4 9.5l3 2.5-3 2.5" />
	{:else if name === 'outdent'}
		<path d="M4 5h16M11 10h9M11 14h9M4 19h16M7 9.5L4 12l3 2.5" />
	{:else if name === 'marker'}
		<path d="M9 14l-3 3v2h5l2-2M9 14l8-9 4 4-9 8zM9 14l3 3" />
	{:else if name === 'code'}
		<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5" />
	{:else if name === 'down'}
		<path d="M7 10l5 5 5-5" />
	{/if}
</svg>

<style>
	.note-icon {
		flex: none;
		vertical-align: -0.15em;
	}
</style>
