<script lang="ts">
	import MoreLikeThis from '$lib/MoreLikeThis.svelte';
	import SourceChecks from '$lib/SourceChecks.svelte';
	import PosterPlaceholder from '$lib/PosterPlaceholder.svelte';
	import { checkWatchable, type SourceCheck } from '$lib/watchCheck';
	import { page } from '$app/state';
	import ScoreStrip from '$lib/ScoreStrip.svelte';
	import Synopsis from '$lib/Synopsis.svelte';
	import TagChips from '$lib/TagChips.svelte';
	import CastRow from '$lib/CastRow.svelte';
	import WhereToWatch from '$lib/WhereToWatch.svelte';
	import DownloadTitle from '$lib/DownloadTitle.svelte';
	import EpisodePicker from '$lib/EpisodePicker.svelte';
	import { seasonsWord } from '$lib/seasonsWord';
	import EpisodeRatings from '$lib/EpisodeRatings.svelte';
	import Fold from '$lib/Fold.svelte';
	import FriendsSeen from '$lib/FriendsSeen.svelte';
	import { STATUSES } from '$lib/constants';
	import BackBar from '$lib/BackBar.svelte';
	import { money } from '$lib/format';
	import { fullDate } from '$lib/airs';
	import { untrack } from 'svelte';
	import type { PageData } from './$types';
	import { warmUpTitle, warmWhenResting } from '$lib/watch';

	// The lookup and the video link start half a second after the check says it can be
	// watched (flicking straight past a page starts nothing), or when the pointer rests on Watch.
	const watchWarm = warmWhenResting(250);

	let { data }: { data: PageData } = $props();

	const details = $derived(data.details);

	let addedId = $state<number | null>(null);
	let addBusy = $state(false);
	let addError = $state('');

	async function addToLibrary(status: string) {
		addBusy = true;
		addError = '';
		try {
			const resp = await fetch('/api/add', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ source: data.source, sourceId: data.sourceId, status })
			});
			if (!resp.ok) { addError = 'Could not add. Try again.'; return; }
			const result = await resp.json();
			// Someone else's profile: on their own list (it has no entry page).
			if (data.ownList) listStatus = status;
			else addedId = result.id;
		} catch {
			addError = 'No connection.';
		} finally {
			addBusy = false;
		}
	}

	let libraryMenu = $state(false);
	/** Someone else's profile: what it is on their own list (null: not on it). */
	let listStatus = $state(untrack(() => data.listStatus));
	const listLabel = $derived(STATUSES.find((s) => s.value === listStatus)?.label ?? '');

	let watchAvailable = $state<boolean | null>(null);
	let watchSources = $state<SourceCheck[]>([]);
	$effect(() => {
		void data.sourceId; void data.source;
		addedId = null; addError = ''; libraryMenu = false; listStatus = data.listStatus;
	});

	// Every source asked at once; each one's progress shows under the button while it waits.
	let recheck = $state(0);
	$effect(() => {
		// (A film only in cinemas is looked for too; its button warns of cinema recordings.)
		if (details.unreleased) return;
		// (Asked again after a site's security check was passed: SourceChecks.)
		void recheck;
		const params = new URLSearchParams({ title: details.title ?? '', type: data.watchType });
		if (data.source === 'tmdb') params.set('tmdb', data.sourceId);
		if (details.year) params.set('year', String(details.year));
		// (Not read as part of this effect: the answer below changed it, which started the check
		// again, endlessly, for every title no source had: thousands of asks a minute, Wednesday's
		// page, 2026-12-03.)
		untrack(() => {
			if (watchAvailable !== true) watchAvailable = null;
			watchSources = [];
		});
		return checkWatchable(params, (available, sources) => {
			watchAvailable = available;
			watchSources = sources;
		});
	});
	$effect(() => {
		const tmdb = data.source === 'tmdb' && data.watchType === 'movie' && !details.unreleased ? data.sourceId : undefined;
		if (!tmdb && watchAvailable !== true) return;
		const item = { title: details.title ?? '', type: data.watchType, year: details.year, tmdb };
		const timer = setTimeout(() => warmUpTitle(item), tmdb ? 750 : 500);
		return () => clearTimeout(timer);
	});

	/** What's inside "More about it", said on its closed line. */
	const aboutSub = $derived(
		['where to watch', data.scores?.awards ? 'awards' : null, details.tags?.length ? 'tags' : null, details.homepage ? 'official site' : null]
			.filter(Boolean)
			.join(', ')
	);

	// The player's own seasons once the episode picker knows them (Bleach's 18, not TMDB's 2).
	let playerSeasons = $state<{ number: number }[] | null>(null);
	const facts = $derived(
		[
			// A film: the day it came out (owner, 2026-11-16).
			details.kind === 'Movie' && details.releaseDate ? fullDate(details.releaseDate) : details.year ? String(details.year) : null,
			details.kind,
			seasonsWord(details.seasons, playerSeasons),
			details.episodesTotal ? `${details.episodesTotal} episodes` : null,
			details.runtimeMinutes ? `${details.runtimeMinutes} min` : null,
			details.status,
			money(data.scores?.boxOffice)
		].filter(Boolean)
	);
</script>


<svelte:head><title>{details.title} · Catalog</title></svelte:head>

<BackBar href={data.back} />

<article class:has-backdrop={Boolean(details.backdropUrl)}>
	{#if details.backdropUrl}
		<div class="hero-backdrop" aria-hidden="true">
			<img src={details.backdropUrl} alt="" />
		</div>
	{/if}
	<header>
		<div class="poster">
			{#if details.posterUrl}
				<img src={details.posterUrl} alt="" />
			{:else}
				<PosterPlaceholder title={details.title ?? 'Untitled'} year={details.year} kind={details.kind} />
			{/if}
		</div>

		<div class="meta">
			{#if data.ownList}
				<p class="eyebrow" class:faint={!listStatus}>{listStatus ? `On your list · ${listLabel}` : 'Not on your list'}</p>
			{:else if data.ownedEntryId}
				<p class="eyebrow">In your library</p>
			{:else}
				<p class="eyebrow faint">Not in your library</p>
			{/if}
			<h1>{details.title}</h1>
			{#if details.altTitle && details.altTitle !== details.title}
				<p class="alt muted">{details.altTitle}</p>
			{/if}

			<p class="facts faint tabular">{facts.join(' · ')}</p>

			<ScoreStrip
				site={details.externalRating}
				siteName={data.source === 'anilist' ? 'AniList' : 'TMDB'}
				{...data.source === 'tmdb' ? { siteVotes: details.externalVotes } : {}}
				imdb={data.scores?.imdbRating ?? null}
				imdbVotes={data.scores?.imdbVotes ?? null}
				rt={data.scores?.rtScore ?? null}
				metascore={data.scores?.metascore ?? null}
				contentRating={data.scores?.contentRating ?? null}
			/>
			<FriendsSeen source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} />

			<div class="title-actions">
				{#if details.inCinemas && watchAvailable === false}
					<span class="btn action-chip btn-watch unavailable">
						In cinemas{details.homeFrom ? ` · to watch from ${new Date(`${details.homeFrom}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
					</span>
				{:else if !details.unreleased}
					{#if watchAvailable === true}
						<a
							href="/watch?title={encodeURIComponent(details.title ?? '')}&type={data.watchType}{details.year ? `&year=${details.year}` : ''}&auto=1"
							onpointerenter={() => watchWarm.start({ title: details.title ?? '', type: data.watchType, year: details.year })}
							onpointerleave={watchWarm.stop}
							onfocus={() => watchWarm.start({ title: details.title ?? '', type: data.watchType, year: details.year })}
							onblur={watchWarm.stop}
							class="btn action-chip btn-primary"
						>▶ Watch</a>
					{:else if watchAvailable === false}
						<span class="btn action-chip btn-watch unavailable">Not available</span>
					{:else}
						<span class="btn action-chip btn-watch checking">Checking availability…</span>
					{/if}
					{#if watchAvailable === true}
						<DownloadTitle title={details.title ?? ''} type={data.watchType === 'tv' ? 'tv' : 'movie'} year={details.year} poster={details.posterUrl ?? null} />
					{/if}
				{/if}

				{#if data.ownedEntryId}
					<a class="btn action-chip library-link" href="/entry/{data.ownedEntryId}{data.back ? `?back=${encodeURIComponent(data.back)}` : ''}">View library entry →</a>
				{:else if addedId}
					<span class="add-done">
						Added! <a href="/entry/{addedId}{data.back ? `?back=${encodeURIComponent(data.back)}` : ''}">View entry</a>
					</span>
				{:else}
					<details class="library-menu" bind:open={libraryMenu}>
						<summary class="btn action-chip">{listStatus ? `Change status · ${listLabel}` : data.ownList ? '+ Save to my list' : '+ Save to library'}</summary>
						<div class="choices" aria-label="Library status">
							{#each STATUSES as option (option.value)}
								<button type="button" disabled={addBusy} onclick={async () => { await addToLibrary(option.value); if (!addError) libraryMenu = false; }}>{option.label}</button>
							{/each}
						</div>
					</details>
				{/if}
				{#if addError}<p class="add-error">{addError}</p>{/if}
			</div>
			{#if details.inCinemas && watchAvailable === true}<p class="cinema-note">In cinemas: copies online are likely recorded in a cinema</p>{/if}
			{#if !details.unreleased}<SourceChecks sources={watchSources} series={data.watchType === 'tv'} anime={details.categorySlug === 'anime'} title={details.title ?? ''} type={data.watchType} year={details.year ? String(details.year) : ''} onretry={() => recheck++} />{/if}
		</div>
	</header>

	{#if data.watchType === 'tv' && !details.unreleased}
		<EpisodePicker source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} alt={details.altTitle} onseasons={(list) => (playerSeasons = list)} />
	{/if}

	<Synopsis trailer={details.trailerKeys?.length ? details.trailerKeys : details.trailerKey} title={details.title ?? "Title"} text={details.overview} tagline={details.tagline} />

	<!-- Everyone is clickable: ours by id, the rest by the provider's. -->
	<CastRow
		cast={data.cast.map((person) => ({ ...person, id: person.entryPersonId }))}
		back={page.url.pathname + page.url.search}
	/>

	{#if data.watchType === 'tv' && !details.unreleased}
		<EpisodeRatings source={data.source} sourceId={data.sourceId} title={details.title ?? ''} />
	{/if}

	<!-- The extras, closed until wanted, so the page shows the title first. -->
	<Fold title="More about it" sub={aboutSub}>
		<WhereToWatch
			source={data.source}
			sourceId={data.sourceId}
			title={details.title}
			year={details.year}
		/>

		{#if data.scores?.awards}
			<section class="awards">
				<h2 class="label">Awards</h2>
				<p class="muted">{data.scores.awards}</p>
			</section>
		{/if}

		<TagChips tags={details.tags} />

		{#if details.homepage}
			<p class="away">
				<a href={details.homepage} target="_blank" rel="noreferrer">Open on
					{data.source === 'anilist' ? 'AniList' : 'the official site'} &rarr;</a
				>
			</p>
		{/if}
	</Fold>
	<MoreLikeThis source={data.source} sourceId={data.sourceId} title={details.title ?? ''} />
</article>

<style>
	/* A film still in cinemas: what plays is likely a recording made in one. */
	.cinema-note {
		margin: 8px 0 0;
		font-size: 0.85rem;
		color: var(--warn);
	}
	article {
		display: flex;
		flex-direction: column;
		gap: 30px;
	}

	@media (min-width:621px) and (max-width:800px) { header { flex-wrap:wrap; } }
	header {
		display: flex;
		gap: 24px;
		align-items: flex-start;
	}

	.poster {
		flex: 0 0 190px;
		aspect-ratio: 2 / 3;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		display: grid;
		place-items: center;
	}

	.poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.meta {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.eyebrow {
		font-size: 0.68rem;
		font-weight: 600;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		margin: 0;
	}

	h1 {
		font-size: clamp(1.6rem, 4.5vw, 2.3rem);
		margin: -6px 0 0;
	}

	.alt,
	.facts {
		margin: -6px 0 0;
		font-size: 0.87rem;
	}

	.title-actions { display:flex; align-items:center; flex-wrap:wrap; gap:10px 16px; }

	.btn-watch {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 8px 20px;
		background: var(--good);
		color: var(--paper);
		border: none;
		font-size: 0.9rem;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}

	.btn-watch:hover {
		filter: brightness(1.12);
	}

	.btn-watch.unavailable {
		background: var(--danger, #c33);
		cursor: default;
		opacity: 0.85;
	}

	.btn-watch.unavailable:hover {
		filter: none;
	}

	.btn-watch.checking {
		background: var(--ink-faint);
		cursor: default;
		opacity: 0.6;
	}

	.btn-watch.checking:hover {
		filter: none;
	}


	.library-menu { position:relative; }
	.library-menu summary, .library-link { font-weight:600; color:var(--ink); }
	.choices { position:absolute; z-index:3; top:100%; left:0; min-width:9rem; display:grid; padding:.3rem; border:1px solid var(--rule); border-radius:var(--radius); background:var(--surface); }
	.choices button { text-align:left; padding:.55rem; color:inherit; background:none; border:0; cursor:pointer; }
	.choices button:hover, .choices button:focus-visible { background:var(--surface-2); }

	.add-done {
		font-size: 0.9rem;
		color: var(--good);
		font-weight: 600;
	}

	.add-done a {
		color: var(--accent);
		margin-left: 6px;
	}

	.add-error {
		font-size: 0.84rem;
		color: var(--accent);
		margin: 0;
	}

	.label {
		font-family: var(--body);
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 0 8px;
	}

	.awards p {
		margin: 0;
		font-size: 0.92rem;
		max-width: 68ch;
	}

	.away {
		margin: 0;
		font-size: 0.87rem;
	}

	.away a {
		color: var(--accent);
	}

	.away a:hover {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	@media (max-width: 620px) {
		header {
			flex-direction: column;
			gap: 18px;
		}

		.poster {
			flex: none;
			width: 150px;
		}
	}

	article.has-backdrop {
		position: relative;
	}

	.hero-backdrop {
		position: relative;
		margin: -18px 0 0;
		height: clamp(104px, 17vw, 212px);
		overflow: hidden;
		border-radius: 16px 16px 0 0;
		pointer-events: none;
		z-index: 0;
	}

	.hero-backdrop img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: center 22%;
		opacity: 0.8;
		filter: saturate(1.08);
	}

	.hero-backdrop::after {
		content: '';
		position: absolute;
		inset: 0;
		background:
			linear-gradient(to bottom, transparent 45%, var(--paper) 100%),
			linear-gradient(to right, var(--paper) 0%, transparent 18%, transparent 82%, var(--paper) 100%);
	}

	article.has-backdrop .facts, article.has-backdrop .eyebrow.faint { color: var(--ink-soft); }

	article.has-backdrop > header {
		position: relative;
		z-index: 1;
	}

</style>
