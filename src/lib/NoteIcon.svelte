<script lang="ts">
	import Icon, { type IconName } from '$lib/Icon.svelte';

	/**
	 * The small pictures on the Notes pages (pinned, locked, version history, recently deleted, the
	 * editor's quote and clear buttons), drawn in the text's own color like the sidebar's TabIcon.
	 * They replaced emoji, which came in their own colors and looked out of place.
	 */
	let {
		name,
		size = 15
	}: {
		name: 'pin' | 'lock' | 'history' | 'trash' | 'quote' | 'clear' | 'check' | 'bullets' | 'numbers' | 'divider' | 'checks' | 'link' | 'table' | 'left' | 'center' | 'right' | 'undo' | 'redo' | 'indent' | 'outdent' | 'marker' | 'code' | 'down';
		size?: number;
	} = $props();

	const PICTURE: Record<typeof name, IconName> = {
		pin: 'pin',
		lock: 'lock',
		history: 'history',
		trash: 'trash',
		quote: 'quote',
		clear: 'clear-format',
		check: 'check',
		bullets: 'list',
		numbers: 'list-ordered',
		divider: 'minus',
		checks: 'checklist',
		link: 'link',
		table: 'table',
		left: 'align-left',
		center: 'align-center',
		right: 'align-right',
		undo: 'undo',
		redo: 'redo',
		indent: 'indent',
		outdent: 'outdent',
		marker: 'highlighter',
		code: 'code',
		down: 'chevron-down'
	};
</script>

<Icon name={PICTURE[name]} {size} class="note-icon" />

<style>
	:global(.note-icon) {
		flex: none;
		vertical-align: -0.15em;
	}
</style>
