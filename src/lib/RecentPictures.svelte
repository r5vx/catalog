<script lang="ts">
	/**
	 * The last pictures picked for a spot (src/lib/server/recentPictures.ts), under its Choose picture button: a click
	 * uses one again, its × takes it off the list. Nothing shows while there are none.
	 */
	import Icon from '$lib/Icon.svelte';
	import { isVideoBackground } from '$lib/background';
	import type { PictureKind } from '$lib/keepPicture';
	import { save } from '$lib/save.svelte';

	let { kind, current = '', again = 0, disabled = false, onpick }: {
		kind: PictureKind;
		/** The one in use: it isn't offered. */
		current?: string;
		/** Changed when there may be a new one. */
		again?: number;
		disabled?: boolean;
		onpick: (url: string) => void;
	} = $props();

	let pictures = $state<string[]>([]);
	const offered = $derived(pictures.filter((url) => url !== current));

	$effect(() => {
		void [current, again];
		let left = false;
		void fetch(`/api/media/recent?kind=${kind}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((said) => { if (said && !left) pictures = said.pictures; })
			.catch(() => {});
		return () => (left = true);
	});

	async function forget(url: string) {
		const said = await save<{ pictures: string[] }>('/api/media/recent', { kind, url }, 'DELETE');
		if (said) pictures = said.pictures;
	}
</script>

{#if offered.length}
	<div class="recent" role="group" aria-label="Recently used">
		<span class="recent-title">Recently used</span>
		<ul>
			{#each offered as url (url)}
				<li class={kind}>
					<button type="button" class="use" aria-label="Use this picture" title="Use this picture" {disabled} onclick={() => onpick(url)}>
						{#if isVideoBackground(url)}
							<video src="{url}#t=0.5" muted playsinline preload="metadata"></video>
						{:else}
							<img src={url} alt="" loading="lazy" decoding="async" />
						{/if}
					</button>
					<button type="button" class="forget" aria-label="Remove from recently used" title="Remove from recently used" {disabled} onclick={() => forget(url)}><Icon name="x" size={12} /></button>
				</li>
			{/each}
		</ul>
	</div>
{/if}

<style>
	.recent { display: flex; flex-direction: column; gap: 6px; }
	.recent-title { font-size: var(--text-xs); color: var(--ink-soft); }
	ul { display: flex; flex-wrap: wrap; gap: 10px; margin: 0; padding: 0; list-style: none; }
	li { position: relative; width: 84px; height: 48px; }
	li.avatar, li.icon { width: 48px; }
	li.banner { width: 112px; height: 40px; }
	.use {
		width: 100%;
		height: 100%;
		padding: 0;
		overflow: hidden;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		background: var(--surface-2);
		cursor: pointer;
	}
	.avatar .use { border-radius: 50%; }
	.use:hover:not(:disabled), .use:focus-visible { border-color: var(--accent); }
	.use:disabled { opacity: 0.6; cursor: default; }
	img, video { display: block; width: 100%; height: 100%; object-fit: cover; }
	/* A logo is wide and see-through: all of it shows. */
	.logo img { padding: 4px; object-fit: contain; }
	.forget {
		position: absolute;
		top: -7px;
		right: -7px;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 1px solid var(--rule-firm);
		border-radius: 50%;
		background: var(--surface);
		color: var(--ink);
		cursor: pointer;
		opacity: 0;
	}
	li:hover .forget, .forget:focus-visible { opacity: 1; }
	/* A phone has no mouse to bring it out: it's there. */
	@media (hover: none) { .forget { opacity: 1; } }
</style>
