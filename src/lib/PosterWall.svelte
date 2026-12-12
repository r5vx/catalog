<script lang="ts">
	/**
	 * A tilted wall of posters drifting slowly behind the PIN lock and the first-start page,
	 * darkened toward `fade` so the words on top stay easy to read. Nothing shows until the
	 * posters arrive (they come after the page), so a slow connection just leaves the plain page.
	 */
	let { posters = [], fade = 'center' }: { posters?: string[]; fade?: 'center' | 'left' } = $props();

	/** Enough tiles to fill the wall, repeating the list as needed. */
	const tiles = $derived(posters.length ? Array.from({ length: 54 }, (_, i) => posters[i % posters.length]) : []);
	let shown = $state(0);
</script>

{#if tiles.length}
	<div class="wall-wrap" class:ready={shown >= Math.min(9, tiles.length)} aria-hidden="true">
		<div class="wall">
			{#each tiles as src, i (i)}
				<img {src} alt="" loading={i < 27 ? 'eager' : 'lazy'} decoding="async" onload={() => shown++} />
			{/each}
		</div>
		<div class="shade" class:left={fade === 'left'}></div>
	</div>
{/if}

<style>
	.wall-wrap {
		position: fixed;
		inset: 0;
		z-index: 0;
		overflow: hidden;
		pointer-events: none;
		opacity: 0;
		transition: opacity 1.2s ease;
	}

	.wall-wrap.ready {
		opacity: 1;
	}

	.wall {
		position: absolute;
		left: -12vw;
		top: -30vh;
		width: 124vw;
		display: grid;
		grid-template-columns: repeat(9, minmax(0, 1fr));
		gap: clamp(8px, 1.2vw, 18px);
		transform: rotate(-8deg);
		opacity: 0.55;
		animation: rise 140s linear infinite alternate;
	}

	.wall img {
		width: 100%;
		aspect-ratio: 2 / 3;
		object-fit: cover;
		border-radius: 8px;
		display: block;
		background: var(--surface-2);
	}

	@keyframes rise {
		from { transform: rotate(-8deg) translateY(0); }
		to { transform: rotate(-8deg) translateY(-22vh); }
	}

	@media (prefers-reduced-motion: reduce) {
		.wall { animation: none; }
	}

	.shade {
		position: absolute;
		inset: 0;
		background: radial-gradient(ellipse at center, color-mix(in srgb, var(--paper) 45%, transparent) 0%, color-mix(in srgb, var(--paper) 78%, transparent) 65%, color-mix(in srgb, var(--paper) 94%, transparent) 100%);
	}

	.shade.left {
		background: linear-gradient(90deg, var(--paper) 0%, color-mix(in srgb, var(--paper) 90%, transparent) 42%, color-mix(in srgb, var(--paper) 35%, transparent) 100%);
	}

	@media (max-width: 700px) {
		.wall { grid-template-columns: repeat(5, minmax(0, 1fr)); width: 150vw; left: -25vw; }
		.shade.left {
			background: radial-gradient(ellipse at center, color-mix(in srgb, var(--paper) 70%, transparent) 0%, var(--paper) 85%);
		}
	}
</style>
