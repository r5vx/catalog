<!-- A sideways row with arrow buttons instead of a scrollbar. The row is the child (posters, week, notices). -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Chevron from '$lib/Chevron.svelte';

	let { children, label = '', arrowTop = '42%' }: { children: Snippet; label?: string; arrowTop?: string } = $props();
	let wrap = $state<HTMLElement | null>(null);
	let overflowing = $state(false);
	let atStart = $state(true);
	let atEnd = $state(true);
	let track: HTMLElement | null = null;

	function update() {
		const el = track;
		if (!el) {
			overflowing = false;
			return;
		}
		const max = el.scrollWidth - el.clientWidth;
		overflowing = max > 2;
		atStart = el.scrollLeft <= 2;
		atEnd = el.scrollLeft >= max - 2;
	}

	function page(direction: number) {
		if (!track) return;
		track.scrollBy({ left: direction * Math.max(240, track.clientWidth * 0.8), behavior: 'auto' });
	}

	$effect(() => {
		if (!wrap) return;
		const el = [...wrap.children].find((one): one is HTMLElement => one instanceof HTMLElement && !one.classList.contains('row-arrow')) ?? null;
		track = el;
		update();
		if (!el) return;
		const resize = new ResizeObserver(update);
		resize.observe(wrap);
		resize.observe(el);
		const watchChildren = () => {
			for (const child of el.children) if (child instanceof HTMLElement) resize.observe(child);
		};
		watchChildren();
		const changes = new MutationObserver(() => {
			watchChildren();
			update();
		});
		changes.observe(el, { childList: true, subtree: true });
		el.addEventListener('scroll', update, { passive: true });
		window.addEventListener('resize', update);
		return () => {
			resize.disconnect();
			changes.disconnect();
			el.removeEventListener('scroll', update);
			window.removeEventListener('resize', update);
			track = null;
		};
	});
</script>

<div class="scroll-row" bind:this={wrap} style:--arrow-top={arrowTop} role="region" aria-label={label}>
	{#if overflowing}
		<button type="button" class="row-arrow prev" disabled={atStart} aria-label="Previous" title="Previous" onclick={() => page(-1)}>
			<Chevron dir="left" size={20} />
		</button>
	{/if}
	{@render children()}
	{#if overflowing}
		<button type="button" class="row-arrow next" disabled={atEnd} aria-label="Next" title="Next" onclick={() => page(1)}>
			<Chevron dir="right" size={20} />
		</button>
	{/if}
</div>

<style>
	.scroll-row {
		position: relative;
		min-width: 0;
	}
	.row-arrow {
		position: absolute;
		top: var(--arrow-top, 42%);
		z-index: 3;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 1px solid var(--rule-firm);
		border-radius: 50%;
		background: color-mix(in srgb, var(--paper) 88%, transparent);
		color: var(--ink);
		box-shadow: var(--shadow);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
		cursor: pointer;
		opacity: 0.92;
		transition: opacity 0.15s ease, transform 0.15s ease, border-color 0.15s ease, color 0.15s ease;
	}
	.row-arrow:hover:not(:disabled) {
		opacity: 1;
		border-color: var(--accent);
		color: var(--accent);
		transform: translateY(-50%) scale(1.06);
	}
	.row-arrow:disabled {
		opacity: 0.25;
		cursor: default;
	}
	.row-arrow.prev {
		left: 4px;
		transform: translateY(-50%);
	}
	.row-arrow.next {
		right: 4px;
		transform: translateY(-50%);
	}
	@media (hover: none), (max-width: 640px) {
		.row-arrow {
			display: none;
		}
	}
</style>
