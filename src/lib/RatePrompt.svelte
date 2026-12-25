<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	/**
	 * "Rate <title>" with the stars, bottom right (clear of the sidebar), after leaving the player
	 * having watched a film or a series' last episode (rateLater.svelte.ts). Out of the way: it goes
	 * by itself after half a minute, or with the cross.
	 */
	import StarRating from '$lib/StarRating.svelte';
	import { ratePrompt } from '$lib/rateLater.svelte';
	import { invalidateAll } from '$app/navigation';

	let rated = $state<number | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	const offer = $derived(ratePrompt.offer);
	$effect(() => {
		if (!offer) return;
		rated = null;
		clearTimeout(timer);
		timer = setTimeout(close, 30_000);
		return () => clearTimeout(timer);
	});

	function close() {
		ratePrompt.offer = null;
	}

	async function rate(value: number | null) {
		const entry = ratePrompt.offer;
		if (!entry || value === null) return;
		rated = value;
		clearTimeout(timer);
		const response = await fetch('/api/entries', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: entry.entryId, action: 'set', fields: { rating: value } })
		}).catch(() => null);
		// The page behind may have been holding pre-finish Continue Watching data or the old rating.
		if (response?.ok) await invalidateAll();
		timer = setTimeout(close, 1200);
	}
</script>

{#if offer}
	<div class="rate-prompt" role="dialog" aria-label="Rate {offer.title}">
		<span class="title">{rated === null ? `Rate ${offer.title}` : 'Rating saved'}</span>
		<StarRating large value={rated} label="Rate {offer.title}" onchange={rate} />
		<button type="button" class="close" onclick={close} aria-label="Not now">
			<Icon name="x" size={16} />
		</button>
	</div>
{/if}

<style>
	.rate-prompt {
		position: fixed;
		right: 24px;
		bottom: 24px;
		z-index: 900;
		display: flex;
		align-items: center;
		gap: 12px;
		max-width: calc(100vw - 48px);
		padding: 10px 10px 10px 16px;
		border: 1px solid var(--rule-firm);
		border-radius: 10px;
		background: var(--surface);
		color: var(--ink);
		box-shadow: 0 8px 28px rgb(0 0 0 / 0.35);
		animation: rise 0.35s ease;
	}

	.title {
		font-size: var(--text-md);
		font-weight: 600;
		max-width: 260px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.close {
		display: flex;
		padding: 6px;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}

	.close:hover {
		background: var(--rule);
		color: var(--ink);
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(12px);
		}
	}
</style>
