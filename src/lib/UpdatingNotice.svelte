<script lang="ts">
	import { updating } from '$lib/updatingState.svelte';
</script>

{#if updating.version !== null}
	<div class="updating" role="alertdialog" aria-live="assertive" aria-label="Updating Catalog">
		<div class="card">
			<h2>Updating Catalog{updating.version ? ` to ${updating.version}` : ''}</h2>
			<div class="track"><div class="fill"></div></div>
			<p>Catalog closes now and opens again by itself in about 15 seconds.</p>
		</div>
	</div>
{/if}

<style>
	.updating {
		position: fixed;
		inset: 0;
		z-index: 10000;
		display: grid;
		place-items: center;
		background: rgb(0 0 0 / 0.55);
	}
	.card {
		width: min(420px, calc(100vw - 32px));
		padding: 22px 26px 20px;
		border-radius: 16px;
		background: var(--surface);
		color: var(--ink);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
	}
	h2 {
		margin: 0 0 16px;
		font-size: var(--text-lg);
	}
	p {
		margin: 12px 0 0;
		color: var(--ink-soft);
		font-size: var(--text-md);
	}
	.track {
		height: 6px;
		border-radius: 3px;
		background: var(--sunk);
		overflow: hidden;
	}
	.fill {
		width: 25%;
		height: 100%;
		border-radius: 3px;
		background: var(--accent);
		animation: move 1.4s ease-in-out infinite;
	}
	@keyframes move {
		from { transform: translateX(-100%); }
		to { transform: translateX(400%); }
	}
	@media (prefers-reduced-motion: reduce) {
		.fill { animation: none; width: 100%; opacity: 0.6; }
	}
</style>
