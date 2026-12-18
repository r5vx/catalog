<script lang="ts">
	import { movieWarning, warmUpTitle, type MovieCopy, type WarmTitle } from './watch';
	import type { SourceCheck } from './watchCheck';

	let { item, sources, inCinemas = false, delay = 100 }: {
		item: WarmTitle;
		sources: SourceCheck[];
		inCinemas?: boolean;
		delay?: number;
	} = $props();

	let files = $state<MovieCopy[]>([]);
	$effect(() => {
		const movie = item;
		let current = true;
		files = [];
		const timer = setTimeout(async () => {
			const preview = await warmUpTitle(movie);
			if (current) files = preview;
		}, delay);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});

	// A relay can finish after the preview. Its release format is unknown until listed.
	const anotherCopy = $derived(sources.some(s => s.state === 'yes' && s.name !== 'Showbox' &&
		!files.some(f => f.source === s.name && !f.pendingLink && !f.unverifiedAudio)));
	const warning = $derived(movieWarning(files, inCinemas, anotherCopy));
</script>

{#if warning}
	<p role="status">{warning}</p>
{/if}

<style>
	p { margin: 8px 0 0; font-size: 0.85rem; color: var(--warn); }
</style>
