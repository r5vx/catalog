<script lang="ts">
	import { page } from '$app/state';
	import { wording } from '$lib/altText';
	import { placeTag } from '$lib/friendLinks';

	/**
	 * What a friend is watching or reading now: "Watching The Long Show S1E4". The words and the title
	 * are one line to translate ("Watching" alone is the library's own status: "I'm watching"), the
	 * place stands apart, so a card can shorten a long title and still show it.
	 */
	let { what }: { what: { title: string; type: string; season: number; episode: number } } = $props();

	const words = $derived(wording(page.data.altMode, what.type === 'manga' ? 'Reading' : 'Watching'));
	const place = $derived(what.type === 'manga' || what.season ? placeTag(what) : '');
</script>

<span class="what">{words} <strong title={what.title} data-no-translate>{what.title}</strong></span>
{#if place}<strong class="place">{place}</strong>{/if}
