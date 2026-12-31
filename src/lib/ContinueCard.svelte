<script lang="ts">
	import { onDestroy } from 'svelte';
	import { posterSrcset, POSTER_SIZES } from '$lib/poster';
	import { warmUpTitle } from '$lib/watch';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import type { ContinueItem } from '$lib/server/db/queries';

	let { item, href }: { item: ContinueItem; href: string } = $props();
	let timer: ReturnType<typeof setTimeout> | null = null;
	function cancelWarm() { if (timer) clearTimeout(timer); }
	function scheduleWarm() {
		cancelWarm();
		// (A sports replay or a live channel has no copies to look up or previews to preload.)
		if (!item.needsRelease && item.type !== 'replay' && item.type !== 'live') timer = setTimeout(() => warmUpTitle({ ...item, episode: item.done ? 0 : item.episode, year: item.releaseYear }), 250);
	}
	onDestroy(cancelWarm);
	function progress({ type, newEpisode, done, currentTime, duration }: ContinueItem) {
		if (type === 'live') return 'Live TV';
		if (newEpisode) return 'New episode';
		if (done) return 'Watched';
		if (duration <= 0) return 'Up next';
		return `${Math.round(currentTime / duration * 100)}% · ${Math.max(0, Math.floor((duration - currentTime) / 60))}m left`;
	}
</script>

<a {href} class="card" onpointerenter={scheduleWarm} onpointerleave={cancelWarm} onfocus={scheduleWarm} onblur={cancelWarm}>
	<div class="poster" class:live={item.type === 'live'}>
		{#if item.posterUrl}
			<img src={item.posterUrl} srcset={posterSrcset(item.posterUrl)} sizes={POSTER_SIZES} alt="" loading="lazy" />
		{:else}<PosterPlaceholder title={item.title} />{/if}
		{#if item.type === 'live'}<span class="live-badge"><span class="live-dot"></span>Live</span>{/if}
		{#if item.type !== 'live'}<span class="watching-progress-overlay"><span class="watching-fill" style:width={`${item.duration > 0 ? Math.min(100, Math.round(item.currentTime / item.duration * 100)) : 0}%`}></span></span>{/if}
	</div>
	<div class="meta">
		<h3 class="card-title" data-no-translate>{item.title}</h3>
		<p class="sub faint tabular" class:fresh={item.newEpisode}>{item.type === 'tv' ? `S${item.season}E${item.episode} · ` : ''}{item.needsRelease ? 'Choose release' : progress(item)}</p>
	</div>
</a>

<style>
	.card { display: flex; flex-direction: column; gap: 9px; min-width: 0; }
	.poster { position: relative; aspect-ratio: 2 / 3; max-width: 100%; background: var(--surface-2); border: 1px solid var(--rule); border-radius: var(--radius); overflow: hidden; display: grid; place-items: center; transition: border-color 0.14s ease; }
	.card:hover .poster { border-color: var(--accent); }
	.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.poster.live { border-color: rgb(229 72 77 / 0.55); }
	.live-badge { position: absolute; top: 8px; left: 8px; display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px 2px 6px; border-radius: 4px; background: #c92a2f; color: #fff; font-size: 0.64rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; box-shadow: 0 1px 4px rgb(0 0 0 / 0.4); }
	.live-dot { width: 6px; height: 6px; border-radius: 50%; background: #fff; animation: livePulse 1.6s ease-in-out infinite; }
	@keyframes livePulse { 50% { opacity: 0.35; } }
	.watching-progress-overlay { position: absolute; bottom: 0; left: 0; right: 0; height: 4px; background: rgb(0 0 0 / 40%); }
	.watching-fill { display: block; height: 100%; background: var(--accent); }
	.meta { display: flex; flex-direction: column; gap: 4px; container-type: inline-size; }
	.card-title { font-family: var(--body); font-size: var(--text-md); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
	.sub { font-size: var(--text-xs); margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.sub.fresh { color: var(--accent); }
	@media (max-width: 560px) { .card-title { font-size: var(--text-sm); } .meta, .sub { font-size: var(--text-2xs); } }
</style>
