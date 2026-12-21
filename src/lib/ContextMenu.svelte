<script lang="ts" module>
	/**
	 * One line of a right-click menu: a button, or '-' for a rule between groups. `checked`: a switch,
	 * with a box that's ticked when it's on. `picked`: one of several to choose from, ticked when it's the one.
	 * `heading`: a small heading over the lines after it.
	 */
	export type MenuItem = { label: string; run: () => void; danger?: boolean; checked?: boolean; picked?: boolean } | { heading: string } | '-';

	/** Where a right-click (or a ⋯ button) opens the menu, kept inside the window. */
	export function menuAt(event: MouseEvent, items: number): { x: number; y: number } {
		event.preventDefault();
		return { x: Math.min(event.clientX, window.innerWidth - 220), y: Math.min(event.clientY, window.innerHeight - (items * 36 + 16)) };
	}
</script>

<script lang="ts">
	import { fitOnScreen } from '$lib/fitOnScreen';
	/**
	 * A right-click menu: friends' cards, a friend's titles, the room's "started" box. Its look is
	 * .ctx-menu in src/app.css, shared with the pages that write their own. Closes on a pick, a click outside or Escape.
	 */
	let { at, items, close }: { at: { x: number; y: number }; items: MenuItem[]; close: () => void } = $props();

	function pick(item: Extract<MenuItem, { run: () => void }>) {
		close();
		item.run();
	}
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} />

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="ctx-backdrop" onclick={close} oncontextmenu={(e) => { e.preventDefault(); close(); }}></div>
<div class="ctx-menu" use:fitOnScreen role="menu" style="left: {at.x}px; top: {at.y}px;">
	{#each items as item, index (index)}
		{#if item === '-'}
			<hr />
		{:else if 'heading' in item}
			<div class="ctx-label">{item.heading}</div>
		{:else}
			<button
				type="button"
				role={item.checked !== undefined ? 'menuitemcheckbox' : item.picked !== undefined ? 'menuitemradio' : 'menuitem'}
				aria-checked={item.checked ?? item.picked}
				class:ctx-danger={item.danger}
				onclick={() => pick(item)}
			>
				{item.label}{#if item.checked !== undefined}<span class="ctx-box" aria-hidden="true"></span>{:else if item.picked}<span class="ctx-tick" aria-hidden="true"></span>{/if}
			</button>
		{/if}
	{/each}
</div>
