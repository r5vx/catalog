<!-- "← Library" over a page's heading: the page above this one. `flush`: no room of its own under it. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$lib/Icon.svelte';

	let { href, onclick, flush = false, children }: { href: string; onclick?: (event: MouseEvent) => void; flush?: boolean; children: Snippet } = $props();
</script>

<a {href} {onclick} class="faint" class:flush><Icon name="arrow-left" size="1em" inline /> {@render children()}</a>

<style>
	a {
		display: inline-block;
		width: fit-content;
		margin-bottom: 12px;
		font-size: var(--text-sm);
		line-height: 24px;
	}

	.flush {
		margin-bottom: 0;
	}

	a:hover {
		color: var(--accent);
	}
</style>
