<script lang="ts">
	import SelectMenu from '$lib/SelectMenu.svelte';

	/**
	 * Season and episode reached, as dropdowns that fit the show: as many seasons as it has, and
	 * as many episodes as the chosen season has (src/lib/server/metadata/seasons.ts). A show with
	 * one season shows only the episode. Without counts (not found yet, or added by hand), plain
	 * number boxes. `seasonName`/`episodeName` put them in a form.
	 */
	type SeasonCount = { season: number; episodes: number };
	type Props = {
		seasons: SeasonCount[] | null;
		season: number | null;
		episode: number | null;
		onchange?: (season: number | null, episode: number | null) => void;
		seasonName?: string;
		episodeName?: string;
	};

	let { seasons, season = $bindable(null), episode = $bindable(null), onchange, seasonName, episodeName }: Props = $props();

	/** None yet, then 1 up to what there is. */
	const upTo = (to: number) => [{ value: '', label: '—' }, ...Array.from({ length: Math.max(0, to) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))];

	// What's already saved stays choosable even past what's listed (a season TMDB lacks yet).
	const seasonOptions = $derived(upTo(Math.max(...(seasons ?? []).map((s) => s.season), season ?? 0)));
	const oneSeason = $derived(Boolean(seasons && seasons.length === 1 && (season ?? 1) === 1));
	const episodeCount = $derived(seasons?.find((s) => s.season === (oneSeason ? 1 : season))?.episodes ?? 0);
	const episodeOptions = $derived(upTo(Math.max(episodeCount, episode ?? 0)));

	function changeSeason(value: string) {
		season = value ? Number(value) : null;
		// A new season starts at its first episode; none picked, none either.
		episode = season ? 1 : null;
		onchange?.(season, episode);
	}

	function changeEpisode(value: string) {
		episode = value ? Number(value) : null;
		// One season: the episode is enough.
		if (oneSeason && episode && !season) season = 1;
		onchange?.(season, episode);
	}

	const asNumber = (value: string) => (value.trim() === '' ? null : Math.max(0, Number(value) || 0));
</script>

<div class="progress">
	{#if seasons}
		{#if !oneSeason}
			<div class="pick">
				<span>Season</span>
				<SelectMenu ariaLabel="Season" value={String(season ?? '')} options={seasonOptions} onchange={changeSeason} />
			</div>
		{/if}
		<div class="pick">
			<span>Episode</span>
			<SelectMenu ariaLabel="Episode" value={String(episode ?? '')} options={episodeOptions} onchange={changeEpisode} disabled={!oneSeason && !season} />
			{#if episodeCount}<span class="of faint">of {episodeCount}</span>{/if}
		</div>
	{:else}
		<label class="pick">
			<span>Season</span>
			<input type="number" min="0" max="999" placeholder="—" value={season ?? ''}
				onchange={(e) => { season = asNumber(e.currentTarget.value); onchange?.(season, episode); }} />
		</label>
		<label class="pick">
			<span>Episode</span>
			<input type="number" min="0" max="9999" placeholder="—" value={episode ?? ''}
				onchange={(e) => { episode = asNumber(e.currentTarget.value); onchange?.(season, episode); }} />
		</label>
	{/if}
	{#if seasonName}<input type="hidden" name={seasonName} value={season ?? ''} />{/if}
	{#if episodeName}<input type="hidden" name={episodeName} value={episode ?? ''} />{/if}
</div>

<style>
	.progress {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 16px;
	}

	.pick {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.pick :global(.select-trigger) {
		min-width: 72px;
		padding: 5px 10px;
	}

	.pick input {
		width: 84px;
		padding: 5px 8px;
	}

	.of {
		font-size: var(--text-xs);
	}
</style>
