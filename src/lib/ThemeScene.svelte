<script lang="ts">
	/**
	 * A Catalog theme's moving background (src/lib/themeScenes.ts), behind every page. The root
	 * layout leaves it out behind the player, on the TV's own pages and when a background picture
	 * is picked (the picture wins).
	 */
	import { runScene } from '$lib/themeScenes';

	let { theme }: { theme: string } = $props();
	let still: HTMLCanvasElement | undefined = $state();
	let moving: HTMLCanvasElement | undefined = $state();

	$effect(() => {
		if (!still || !moving) return;
		return runScene(theme, still, moving);
	});
</script>

<div class="theme-scene" aria-hidden="true">
	<canvas bind:this={still}></canvas>
	<canvas bind:this={moving}></canvas>
	<!-- The page's color over the scene, so words on it stay easy to read (--scene-veil in app.css; not in Preview). -->
	<span class="veil"></span>
</div>

<style>
	.theme-scene {
		position: fixed;
		inset: 0;
		z-index: -1;
		pointer-events: none;
	}

	.veil {
		position: absolute;
		inset: 0;
		background: var(--scene-veil, none);
	}
	:global(:root.scene-preview) .veil {
		display: none;
	}

	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
</style>
