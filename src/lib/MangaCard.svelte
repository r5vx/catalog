<script lang="ts">
	import TabIcon from '$lib/TabIcon.svelte';
	import { useMangaCoverFallback } from '$lib/manga';
	let { title, href, cover, fallbackCover, subtitle, progress }: {
		title: string; href: string; cover?: string; fallbackCover?: string; subtitle?: string; progress?: number;
	} = $props();
</script>

<a {href} class="card">
	<div class="poster">
		{#if cover}<img src={cover} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={event => useMangaCoverFallback(event.currentTarget, fallbackCover)} />
		{:else}<TabIcon name="manga" />{/if}
		{#if progress !== undefined}<span class="progress"><span style:width={Math.max(3, Math.min(100, progress)) + '%'}></span></span>{/if}
	</div>
	<div class="meta"><strong data-no-translate>{title}</strong>{#if subtitle}<span class="faint">{subtitle}</span>{/if}</div>
</a>

<style>
	.card { display: flex; flex-direction: column; gap: 8px; min-width: 0; color: var(--ink); }
	.poster { display: grid; place-items: center; position: relative; overflow: hidden; aspect-ratio: 2/3; border-radius: var(--radius); border: 1px solid var(--rule); background: var(--surface-2); transition: border-color .14s, transform .14s; }
	.card:hover .poster { border-color: var(--accent); transform: translateY(-2px); }
	img { width: 100%; height: 100%; object-fit: cover; }
	.meta { display: grid; gap: 3px; padding: 0 2px; }
	strong { font-size: var(--text-md); line-height: 1.3; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
	.meta span { font-size: var(--text-xs); }
	.progress { position: absolute; inset: auto 0 0; height: 4px; background: rgb(0 0 0 / 40%); }
	.progress span { display: block; height: 100%; background: var(--accent); }
</style>
