<script lang="ts">
	/**
	 * Home's way into Wrapped (routes/wrapped), from December 1 to January 15: the year's digits with
	 * what was watched showing through them, as on Wrapped's first slide. The × takes it off Home for
	 * this year; Settings → Personalization → Home brings it back. `tv`: the TV screens' tile.
	 */
	import { invalidateAll } from '$app/navigation';
	import Icon from '$lib/Icon.svelte';
	import { spread, type WrappedOffer } from '$lib/wrapped';

	let { offer, tv = false }: { offer: WrappedOffer; tv?: boolean } = $props();
	/** Enough to reach across, however few there are. */
	const posters = $derived.by(() => {
		const apart = spread(offer.posters);
		return apart.length ? Array.from({ length: 30 }, (_, i) => apart[i % apart.length]) : [];
	});
	let gone = $state(false);

	async function hide() {
		gone = true;
		const saved = await fetch('/api/wrapped', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: offer.year, hide: true }) }).then((r) => r.ok).catch(() => false);
		if (!saved) { gone = false; return; }
		await invalidateAll();
	}
</script>

{#if !gone}
	<section class="wrapped-card" class:tv>
		<a href="/wrapped?year={offer.year}" aria-label="{offer.year} Wrapped" data-tv-item={tv || undefined}>
			<span class="posters" aria-hidden="true">{#each posters as src, i (i)}<img {src} alt="" loading="lazy" />{/each}</span>
			<!-- White on black, multiplied with the posters: they show through the digits only. -->
			<span class="cut" aria-hidden="true">{offer.year}</span>
			<span class="words"><strong>Wrapped</strong>{#if !tv}<span class="view">View</span>{/if}</span>
		</a>
		{#if !tv}<button type="button" class="off" title="Hide" aria-label="Hide" onclick={hide}><Icon name="x" size={18} /></button>{/if}
	</section>
{/if}

<style>
	.wrapped-card {
		--high: clamp(112px, 12vw, 172px);
		position: relative;
		margin-top: 26px;
	}
	a {
		position: relative;
		display: flex;
		align-items: center;
		height: var(--high);
		overflow: hidden;
		isolation: isolate;
		border-radius: var(--radius);
		background: #0a0b0f;
		color: #fff;
		text-decoration: none;
	}
	/* Two rows of them, the second half a poster along. */
	.posters {
		position: absolute;
		inset: -40% -3%;
		display: grid;
		grid-template-columns: repeat(15, 1fr);
		align-content: center;
		gap: 6px;
		transform: rotate(-4deg);
	}
	.posters img {
		width: 100%;
		min-width: calc(var(--high) * 0.5);
		aspect-ratio: 2 / 3;
		object-fit: cover;
		border-radius: 5px;
		transition: scale 0.5s cubic-bezier(0.22, 1, 0.36, 1);
	}
	.posters img:nth-child(n + 16) { translate: -50% 0; }
	a:hover .posters img { scale: 1.04; }
	.cut {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		padding-left: 0.1em;
		background: #0a0b0f;
		color: #fff;
		font: 800 calc(var(--high) * 1.12) / 1 'Bricolage Grotesque', 'Segoe UI Black', var(--body);
		letter-spacing: -0.055em;
		mix-blend-mode: multiply;
		/* Past the words, the posters themselves. */
		-webkit-mask-image: linear-gradient(90deg, #000 58%, rgb(0 0 0 / 30%));
		mask-image: linear-gradient(90deg, #000 58%, rgb(0 0 0 / 30%));
	}
	.words {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 22px;
		margin-left: calc(var(--high) * 2.85);
	}
	/* (The digits are on the left in every language.) */
	a { direction: ltr; }
	.words strong {
		font: 800 calc(var(--high) * 0.27) / 1 'Bricolage Grotesque', 'Segoe UI', var(--body);
		letter-spacing: -0.03em;
	}
	.view {
		padding: 9px 22px;
		border-radius: 999px;
		background: #fff;
		color: #0a0b0f;
		font-weight: 700;
		font-size: var(--text-md);
	}
	.off {
		position: absolute;
		top: 8px;
		right: 8px;
		z-index: 2;
		width: 34px;
		height: 34px;
		border: 0;
		border-radius: 50%;
		background: rgb(10 11 15 / 62%);
		color: rgb(255 255 255 / 80%);
		display: grid;
		place-items: center;
		padding: 0;
		cursor: pointer;
	}
	.off:hover { background: rgb(10 11 15 / 90%); color: #fff; }

	/* A phone: the digits as wide as the card, the words under them. */
	@media (max-width: 640px) {
		.wrapped-card:not(.tv) { --high: 32vw; }
		.wrapped-card:not(.tv) a { height: calc(var(--high) + 58px); align-items: flex-end; }
		.wrapped-card:not(.tv) .cut { align-items: flex-start; padding-left: 0.05em; -webkit-mask-image: none; mask-image: none; }
		.wrapped-card:not(.tv) .words { width: 100%; margin: 0; padding: 0 14px 14px; justify-content: space-between; }
		.wrapped-card:not(.tv) .words strong { font-size: 1.5rem; }
		.wrapped-card:not(.tv) .posters { inset: -22% -8%; grid-template-columns: repeat(7, 1fr); }
		.wrapped-card:not(.tv) .posters img { translate: none; }
		.off { top: auto; bottom: 18px; right: 102px; background: none; }
	}

	/* The TV's: a wide tile in a row, with the highlight the posters have. */
	.tv { --high: 11vw; width: 46vw; margin: 0; flex: none; }
	.tv a { border-radius: 0.6vw; outline: none; transition: transform 0.15s ease, box-shadow 0.15s ease; }
	.tv .posters { grid-template-columns: repeat(9, 1fr); }
	.tv .cut { -webkit-mask-image: none; mask-image: none; }
	/* (Longer in other languages: "Retrospectiva".) */
	.tv .words { margin-left: 29.5vw; }
	.tv .words strong { font-size: 2.15vw; }
	.tv .posters img { translate: none; }
	.tv a:focus, .tv a:global(.tv-focused) { transform: scale(1.012); box-shadow: 0 0 0 0.3vw var(--ink), 0 1vw 2.5vw rgb(0 0 0 / 60%); outline: none; }
</style>
