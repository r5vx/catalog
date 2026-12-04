<script lang="ts">
	import { page } from '$app/state';

	/**
	 * A title's trailer. Several are given, best first: some channels let their videos play only
	 * on sites they approve, and YouTube then shows "This video is unavailable" here (Hope's
	 * dubbed trailer, 2026-12-03) even though the video plays fine on YouTube. The player says so
	 * (error 150 and similar) through YouTube's embed messages, and the next trailer is tried.
	 * When every one is refused, `onrefused` lets the page drop the box.
	 */
	let {
		videoIds,
		title,
		onrefused
	}: { videoIds: string[]; title: string; onrefused?: () => void } = $props();

	/** YouTube's "can't play here" answers: bad id, not found, not allowed inside other sites. */
	const REFUSED = new Set([2, 100, 101, 150, 152, 153]);

	let tried = $state(0);
	let frame = $state<HTMLIFrameElement | null>(null);

	// A different list (another title's page) starts from its first trailer again.
	let listKey = '';
	$effect.pre(() => {
		const key = videoIds.join(',');
		if (key !== listKey) {
			listKey = key;
			tried = 0;
		}
	});

	const current = $derived(videoIds[tried] ?? null);
	const src = $derived(
		current
			? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(current)}?rel=0&enablejsapi=1&origin=${encodeURIComponent(page.url.origin)}`
			: ''
	);

	/** Asks the player to report what happens (it only talks after hearing from the page). */
	function listen() {
		const win = frame?.contentWindow;
		if (!win) return;
		const hello = JSON.stringify({ event: 'listening', id: 'trailer', channel: 'widget' });
		for (const wait of [0, 500, 1500, 4000]) {
			setTimeout(() => {
				try {
					win.postMessage(hello, 'https://www.youtube-nocookie.com');
				} catch {
					// The frame went away (next trailer, or another page).
				}
			}, wait);
		}
	}

	$effect(() => {
		const heard = (event: MessageEvent) => {
			if (!frame || event.source !== frame.contentWindow) return;
			let data = event.data;
			try {
				if (typeof data === 'string') data = JSON.parse(data);
			} catch {
				return;
			}
			if (data?.event !== 'onError' || !REFUSED.has(Number(data.info))) return;
			tried += 1;
			if (tried >= videoIds.length) onrefused?.();
		};
		window.addEventListener('message', heard);
		return () => window.removeEventListener('message', heard);
	});
</script>

{#if current}
	<aside aria-label="Trailer">
		<h2>Trailer</h2>
		{#key src}
			<iframe bind:this={frame} {src} onload={listen} title="{title} trailer" referrerpolicy="strict-origin-when-cross-origin" loading="lazy" allow="fullscreen; picture-in-picture" allowfullscreen></iframe>
		{/key}
	</aside>
{/if}

<style>
	aside { width:100%; max-width:34rem; min-width:0; }
	h2 { margin:0 0 .45rem; font-size:.78rem; letter-spacing:.08em; text-transform:uppercase; color:var(--ink-faint); }
	iframe { display:block; width:100%; aspect-ratio:16/9; border:0; border-radius:var(--radius); background:#111; }
</style>
