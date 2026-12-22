<script lang="ts">
	let { videoIds, title }: { videoIds: string[]; title: string } = $props();
	const video = $derived(videoIds.find(id => /^[\w-]{11}$/.test(id)));
</script>

{#if video}
	<aside aria-label="Trailer">
		<h2>Trailer</h2>
		<a href="https://www.youtube.com/watch?v={video}" target="_blank" rel="noopener noreferrer" aria-label="Watch {title} trailer on YouTube">
			<img src="https://i.ytimg.com/vi/{video}/hqdefault.jpg" alt="" loading="lazy" />
			<span>Watch on YouTube</span>
		</a>
	</aside>
{/if}

<style>
	aside { width:100%; max-width:34rem; min-width:0; }
	h2 { margin:0 0 .45rem; font-family:var(--body); font-size:var(--text-xs); font-weight:600; letter-spacing:.08em; text-transform:uppercase; color:var(--ink-faint); }
	a { display:grid; place-items:center; aspect-ratio:16/9; border-radius:var(--radius); overflow:hidden; background:#111; color:white; }
	img, span { grid-area:1/1; }
	img { width:100%; height:100%; object-fit:cover; min-height:0; }
	span { position:relative; padding:.5rem .8rem; border-radius:var(--radius); background:#000c; }
</style>
