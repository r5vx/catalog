<script lang="ts">
	import Icon from '$lib/Icon.svelte';

	/**
	 * The annotated pictures of getting a free TMDB key (static/guide/): the focused crop shown
	 * inline so each step reads at a glance, and the whole screenshot in the lightbox.
	 */
	type Step = {
		src: string;
		width: number;
		height: number;
		full: string;
		fullWidth: number;
		fullHeight: number;
		title: string;
		text: string;
	};
	const steps: Step[] = [
		{
			src: '/guide/tmdb-key-1-focus.png',
			width: 453,
			height: 430,
			full: '/guide/tmdb-key-1.png',
			fullWidth: 1313,
			fullHeight: 430,
			title: 'Open Settings',
			text: 'Open your profile menu at the top right, then choose Settings.'
		},
		{
			src: '/guide/tmdb-key-2-focus.png',
			width: 760,
			height: 540,
			full: '/guide/tmdb-key-2.png',
			fullWidth: 1393,
			fullHeight: 675,
			title: 'Open API',
			text: 'Go to API, then click + Create.'
		},
		{
			src: '/guide/tmdb-key-3-focus.png',
			width: 1096,
			height: 405,
			full: '/guide/tmdb-key-3.png',
			fullWidth: 1416,
			fullHeight: 405,
			title: 'Personal use',
			text: 'Choose Yes for personal use.'
		},
		{
			// (The whole screenshot: its example words are what the owner tells people to copy.)
			src: '/guide/tmdb-key-4.png',
			width: 1045,
			height: 875,
			full: '/guide/tmdb-key-4.png',
			fullWidth: 1045,
			fullHeight: 875,
			title: 'Application details',
			text: 'Choose Desktop Application. No real information is needed: copy the example words in the picture (any name and a summary of 8 or more characters works). Then submit.'
		},
		{
			src: '/guide/tmdb-key-5-focus.png',
			width: 1117,
			height: 480,
			full: '/guide/tmdb-key-5.png',
			fullWidth: 1117,
			fullHeight: 755,
			title: 'Copy your key',
			text: 'Copy the API Key (or the API Read Access Token) and paste it into Catalog.'
		}
	];

	let { startOpen = false }: { startOpen?: boolean } = $props();
	let zoom = $state<Step | null>(null);

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && zoom) {
			event.preventDefault();
			zoom = null;
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

<details class="guide" open={startOpen}>
	<summary>
		<span class="summary-icon" aria-hidden="true"><Icon name="key" size={18} /></span>
		<span class="summary-text">Show me how to get a free key</span>
		<span class="chev" aria-hidden="true"></span>
	</summary>
	<div class="body">
		<p class="hint">Free and quick. Click any picture to enlarge it.</p>
		<p class="no-real">No real information needed. You can copy the example words in the pictures.</p>
		<ol class="steps">
			{#each steps as step, index (step.src)}
				<li class="step">
					<div class="words">
						<span class="num" aria-hidden="true">{index + 1}</span>
						<div>
							<strong>{step.title}</strong>
							<p>{step.text}</p>
						</div>
					</div>
					<button type="button" class="shot" aria-label={step.title} onclick={() => (zoom = step)}>
						<img src={step.src} alt={step.title} width={step.width} height={step.height} decoding="async" />
					</button>
				</li>
			{/each}
		</ol>
	</div>
</details>

{#if zoom}
	<div
		class="zoom-backdrop"
		role="dialog"
		aria-modal="true"
		aria-label={zoom.title}
		tabindex="-1"
		onclick={(event) => {
			if (event.target === event.currentTarget) zoom = null;
		}}
		onkeydown={(event) => {
			if (event.key === 'Escape') zoom = null;
		}}
	>
		<div class="zoom-box">
			<div class="zoom-head">
				<div class="zoom-title">
					<strong>{zoom.title}</strong>
					<span>{zoom.text}</span>
				</div>
				<button type="button" class="close" aria-label="Close" onclick={() => (zoom = null)}>
					<Icon name="x" size={18} />
				</button>
			</div>
			<img src={zoom.full} alt={zoom.title} width={zoom.fullWidth} height={zoom.fullHeight} />
		</div>
	</div>
{/if}

<style>
	.guide {
		border: 1px solid var(--rule-firm);
		border-radius: 16px;
		background: var(--surface);
		overflow: hidden;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 13px 16px;
		cursor: pointer;
		font-size: var(--text-md);
		font-weight: 700;
		color: var(--ink);
		list-style: none;
		background: color-mix(in srgb, var(--accent) 10%, var(--surface));
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.guide[open] summary {
		border-bottom: 1px solid var(--rule);
	}
	.summary-icon {
		flex: none;
		display: inline-flex;
		color: var(--accent);
	}
	.summary-text {
		flex: 1;
		min-width: 0;
	}
	.chev {
		width: 0;
		height: 0;
		border-left: 5px solid transparent;
		border-right: 5px solid transparent;
		border-top: 6px solid var(--ink-soft);
		transition: transform 0.12s ease;
		flex: none;
	}
	.guide[open] .chev {
		transform: rotate(180deg);
	}
	.body {
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}
	.no-real {
		margin: 0;
		padding: 10px 12px;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--rule));
		background: color-mix(in srgb, var(--accent) 12%, var(--surface));
		color: var(--ink);
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.4;
	}
	.steps {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.step {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
		padding: 14px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: var(--sunk);
	}
	.words {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		font-size: var(--text-sm);
	}
	.words strong {
		display: block;
		font-size: var(--text-md);
		color: var(--ink);
		margin-bottom: 2px;
	}
	.words p {
		margin: 0;
		color: var(--ink-soft);
		line-height: 1.45;
	}
	.num {
		flex: none;
		width: 26px;
		height: 26px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		display: inline-grid;
		place-items: center;
		font-weight: 700;
		font-size: var(--text-sm);
	}
	.shot {
		display: block;
		align-self: center;
		width: fit-content;
		max-width: 100%;
		padding: 0;
		border: 1px solid var(--rule-firm);
		border-radius: 10px;
		overflow: hidden;
		background: #0b1622;
		cursor: zoom-in;
		line-height: 0;
	}
	.shot:hover,
	.shot:focus-visible {
		border-color: var(--accent);
		outline: none;
	}
	.shot img {
		display: block;
		width: auto;
		height: auto;
		max-width: 100%;
	}

	.zoom-backdrop {
		position: fixed;
		inset: 0;
		z-index: 6000;
		background: rgb(0 0 0 / 78%);
		display: grid;
		place-items: center;
		padding: 18px;
		box-sizing: border-box;
	}
	.zoom-box {
		max-width: min(1500px, 96vw);
		max-height: 94vh;
		max-height: 94dvh;
		overflow: auto;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 12px;
		box-shadow: var(--shadow);
		padding: 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.zoom-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 2px 4px;
	}
	.zoom-title {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.zoom-title strong {
		font-size: var(--text-md);
	}
	.zoom-title span {
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}
	.close {
		flex: none;
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: 8px;
		background: var(--surface-2);
		color: var(--ink);
		display: inline-grid;
		place-items: center;
		cursor: pointer;
	}
	.close:hover {
		background: var(--accent);
		color: var(--accent-ink);
	}
	.zoom-box img {
		display: block;
		width: 100%;
		height: auto;
		border-radius: 6px;
	}
</style>
