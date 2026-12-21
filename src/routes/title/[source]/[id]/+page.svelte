<script lang="ts">
	import MoreLikeThis from '$lib/MoreLikeThis.svelte';
	import CommentsSection from '$lib/CommentsSection.svelte';
	import RecommendButton from '$lib/RecommendButton.svelte';
	import AddToList from '$lib/AddToList.svelte';
	import SourceChecks from '$lib/SourceChecks.svelte';
	import { checkWatchable, type SourceCheck } from '$lib/watchCheck';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { TITLE_BACKDROP_SIZES } from '$lib/homeSections';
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
	import { mangaHref } from '$lib/manga';
	import { withBack } from '$lib/back';
	import TitleMasthead from '$lib/TitleMasthead.svelte';
	import TitlePrimaryAction from '$lib/TitlePrimaryAction.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import { money } from '$lib/format';
	import { fullDate } from '$lib/airs';
	import { untrack } from 'svelte';
	import type { PageData } from './$types';
	import { warmUpTitle, warmWhenResting } from '$lib/watch';
	import MovieOptions from '$lib/MovieOptions.svelte';

	// The lookup and the video link start half a second after the check says it can be
	// watched (flicking straight past a page starts nothing), or when the pointer rests on Watch.
	const watchWarm = warmWhenResting(250);

	let { data }: { data: PageData } = $props();
	const watchTmdb = $derived(data.source === 'tmdb' ? data.sourceId : undefined);

	// Scores and the profile's language can come after the page shows (+page.server.ts).
	let lateScores = $state<PageData['scores']>(null);
	let lateLocal = $state<{ title?: string | null; overview?: string | null } | null>(null);
	$effect(() => {
		const page = data;
		lateScores = null;
		lateLocal = null;
		page.lateScores?.then((s) => { if (data === page) lateScores = s; }).catch(() => {});
		page.lateLocal?.then((l) => { if (data === page) lateLocal = l ?? null; }).catch(() => {});
	});
	const scores = $derived(data.scores ?? lateScores);
	const details = $derived(lateLocal ? {
		...data.details,
		...(lateLocal.overview ? { overview: lateLocal.overview } : {}),
		...(lateLocal.title && lateLocal.title !== data.details.title ? { altTitle: lateLocal.title } : {})
	} : data.details);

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
		const tmdb = !details.unreleased ? watchTmdb : undefined;
		if (!tmdb && watchAvailable !== true) return;
		const item = { title: details.title ?? '', type: data.watchType, year: details.year, tmdb };
		if (item.type === 'movie') return;
		const timer = setTimeout(() => warmUpTitle(item), watchAvailable === true ? 100 : 250);
		return () => clearTimeout(timer);
	});

	/** What's inside "More about it", said on its closed line. */
	const aboutSub = $derived(
		['where to watch', scores?.awards ? 'awards' : null, details.tags?.length ? 'tags' : null, details.homepage ? 'official site' : null]
			.filter(Boolean)
			.join(', ')
	);

	// The player's own seasons once the episode picker knows them (Bleach's 18, not TMDB's 2).
	let sourcePosition = $state<{ season: number; episode: number }>();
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
			money(scores?.boxOffice)
		].filter(Boolean)
	);
	let backdropSize = $state<string>(page.data.titleBackdropSize ?? 'medium');
	let homeLogos = $state<boolean>(page.data.homeLogos !== false);
	let backdropAt = $state<{ x: number; y: number } | null>(null);
	let backdropItems = $state<MenuItem[]>([]);
	async function saveBackdropSize(size: string) {
		backdropSize = size;
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titleBackdropSize: size }) });
		await invalidateAll();
	}
	async function saveHomeLogos(on: boolean) {
		homeLogos = on;
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeLogos: on }) });
		await invalidateAll();
	}
	function openBackdropMenu(event: MouseEvent) {
		backdropItems = [
			{ heading: 'Backdrop' },
			...TITLE_BACKDROP_SIZES.map((s) => ({
				label: s.label,
				picked: backdropSize === s.key,
				run: () => void saveBackdropSize(s.key)
			})),
			'-' as const,
			{ label: 'Custom title logos', checked: homeLogos, run: () => void saveHomeLogos(!homeLogos) }
		];
		backdropAt = menuAt(event, backdropItems.length);
	}
	let streamedArt = $state<{ url: string | null; logo: string | null } | null>(null);
	$effect(() => {
		streamedArt = null;
		let stale = false;
		data.heroArt?.then((art) => {
			if (!stale && art) streamedArt = art;
		});
		return () => { stale = true; };
	});
	const heroBackdrop = $derived(streamedArt?.url ?? details.backdropUrl);
	const heroLogo = $derived((streamedArt?.logo ?? data.titleLogo)?.replace('/t/p/original/', '/t/p/w500/') ?? null);
</script>


<svelte:head><title>{details.title} · Catalog</title></svelte:head>

<BackBar href={data.back} />

<article>
	<TitleMasthead title={details.title ?? 'Untitled'} logo={page.data.homeLogos !== false ? heroLogo : null}
		backdrop={heroBackdrop} {backdropSize} cover={details.posterUrl} year={details.year} kind={details.kind} onartmenu={openBackdropMenu}>
			{#if details.altTitle && details.altTitle !== details.title}
				<p class="alt muted">{details.altTitle}</p>
			{/if}

			<div class="facts-row">
				{#if data.ownList && listStatus}
					<span class="in-lib-tag">✓ {listLabel}</span>
				{:else if data.ownedEntryId}
					<span class="in-lib-tag">✓ In library</span>
				{/if}
				<span class="facts-line tabular">{facts.join(' · ')}</span>
			</div>

			<ScoreStrip
				site={details.externalRating}
				siteName={data.source === 'anilist' ? 'AniList' : 'TMDB'}
				{...data.source === 'tmdb' ? { siteVotes: details.externalVotes } : {}}
				imdb={scores?.imdbRating ?? null}
				imdbVotes={scores?.imdbVotes ?? null}
				rt={scores?.rtScore ?? null}
				metascore={scores?.metascore ?? null}
				contentRating={scores?.contentRating ?? null}
			/>
			<FriendsSeen source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} />

			<div class="title-actions">
				{#if details.inCinemas && watchAvailable === false}
					<span class="btn action-chip btn-watch unavailable">
						In cinemas{details.homeFrom ? ` · to watch from ${new Date(`${details.homeFrom}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
					</span>
				{:else if !details.unreleased}
					{#if watchAvailable === true}
						<TitlePrimaryAction
							href="/watch?title={encodeURIComponent(details.title ?? '')}&type={data.watchType}{details.year ? `&year=${details.year}` : ''}{watchTmdb ? `&tmdb=${encodeURIComponent(watchTmdb)}` : ''}&auto=1"
							onpointerenter={() => watchWarm.start({ title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb })}
							onpointerleave={watchWarm.stop}
							onfocus={() => watchWarm.start({ title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb })}
							onblur={watchWarm.stop} label="Watch" />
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
					<a class="btn-glass-pill" href="/entry/{data.ownedEntryId}{data.back ? `?back=${encodeURIComponent(data.back)}` : ''}">Open in library &rarr;</a>
				{:else if addedId}
					<span class="add-done">
						✓ Added · <a href="/entry/{addedId}{data.back ? `?back=${encodeURIComponent(data.back)}` : ''}">Open in library &rarr;</a>
					</span>
				{:else}
					<details class="library-menu" bind:open={libraryMenu}>
						<summary class="btn-glass-pill">{listStatus ? `Status · ${listLabel}` : data.ownList ? '+ Add to my list' : '+ Add to library'} <span class="caret" aria-hidden="true">▾</span></summary>
						<div class="choices" aria-label="Library status">
							{#each STATUSES as option (option.value)}
								<button type="button" disabled={addBusy} onclick={async () => { await addToLibrary(option.value); if (!addError) libraryMenu = false; }}>{option.label}</button>
							{/each}
						</div>
					</details>
				{/if}
				<AddToList title={{ key: `${data.source}:${data.sourceId}`, title: details.title ?? '', year: details.year, type: data.watchType, poster: details.posterUrl }} />
				{#if data.mangaSource}
					{#await data.mangaSource then linkedManga}
						{#if linkedManga}
							<a
								class="btn-glass-pill"
								href={withBack(mangaHref(linkedManga.title, linkedManga.year, undefined, undefined, undefined, linkedManga.id), `${page.url.pathname}${page.url.search}`)}
								title={`Read ${linkedManga.title} manga`}
							>
								Read manga
							</a>
						{/if}
					{/await}
				{/if}
				{#if addError}<p class="add-error">{addError}</p>{/if}
			</div>
			{#if data.watchType === 'movie' && !details.unreleased && (watchTmdb || watchAvailable === true)}
				<MovieOptions item={{ title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb }} sources={watchSources} inCinemas={details.inCinemas && watchAvailable === true} delay={watchAvailable === true ? 100 : 250} />
			{/if}
			{#if !details.unreleased}<SourceChecks sources={watchSources} season={sourcePosition?.season} episode={sourcePosition?.episode} series={data.watchType === 'tv'} anime={details.categorySlug === 'anime'} title={details.title ?? ''} type={data.watchType} year={details.year ? String(details.year) : ''} tmdb={data.source === 'tmdb' ? data.sourceId : ''} onretry={() => recheck++} />{/if}
	</TitleMasthead>

	{#if data.watchType === 'tv' && !details.unreleased}
		<EpisodePicker source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} alt={details.altTitle} onposition={(at) => (sourcePosition = at)} onseasons={(list) => (playerSeasons = list)} />
	{/if}

	<Synopsis trailer={details.trailerKeys?.length ? details.trailerKeys : details.trailerKey} title={details.title ?? "Title"} text={details.overview} original={data.originalOverview} tagline={details.tagline} />

	<!-- Everyone is clickable: ours by id, the rest by the provider's. -->
	<CastRow
		cast={data.cast.map((person) => ({ ...person, id: person.entryPersonId }))}
		back={page.url.pathname + page.url.search}
		animeTitle={details.categorySlug === 'anime' ? (details.title ?? null) : null}
	/>

	{#if data.watchType === 'tv' && !details.unreleased}
		<EpisodeRatings source={data.source} sourceId={data.sourceId} title={details.title ?? ''} />
	{/if}

	<section class="about-card">
		<div class="about-head">
			<h2 class="label">Details &amp; streaming</h2>
			{#if details.homepage}
				<a class="about-link" href={details.homepage} target="_blank" rel="noreferrer">
					{data.source === 'anilist' ? 'AniList' : 'Official site'} &rarr;
				</a>
			{/if}
		</div>

		<WhereToWatch
			source={data.source}
			sourceId={data.sourceId}
			title={details.title}
			year={details.year}
		/>

		{#if scores?.awards}
			<div class="awards">
				<h3 class="label">Awards</h3>
				<p class="muted">{scores.awards}</p>
			</div>
		{/if}

		<TagChips tags={details.tags} />
		<div style="margin-top: 14px;">
			<RecommendButton
				tkey={`${data.source}:${data.sourceId}`}
				title={details.title ?? ''}
				href={`/title/${data.source}/${data.sourceId}`}
				poster={details.posterUrl ?? null}
			/>
		</div>
	</section>
	<CommentsSection
		tkey={`${data.source}:${data.sourceId}`}
		title={details.title ?? ''}
		href={`/title/${data.source}/${data.sourceId}`}
		poster={details.posterUrl ?? null}
		externalKind={data.source === 'tmdb' ? (details.kind === 'movie' ? 'movie' : 'tv') : data.source === 'anilist' ? 'anime' : ''}
		externalId={data.source === 'tmdb' || data.source === 'anilist' ? String(data.sourceId).replace(/^(?:movie|tv):/, '') : ''}
	/>
	<MoreLikeThis source={data.source} sourceId={data.sourceId} title={details.title ?? ''} />
</article>

{#if backdropAt}<ContextMenu at={backdropAt} items={backdropItems} close={() => (backdropAt = null)} />{/if}

<style>
	/* A film still in cinemas: what plays is likely a recording made in one. */
	article {
		display: flex;
		flex-direction: column;
		gap: 30px;
	}

	.alt,
	.facts {
		margin: -6px 0 0;
		font-size: 0.87rem;
	}

	.facts-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.facts-line {
		font-size: 0.9rem;
		color: var(--ink-soft);
	}

	.in-lib-tag {
		padding: 2px 10px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--good) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--good) 40%, transparent);
		color: var(--good);
		font-size: 0.76rem;
		font-weight: 600;
	}


	.btn-glass-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 42px;
		box-sizing: border-box;
		padding: 0 18px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
		background: color-mix(in srgb, var(--surface) 82%, transparent);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		border: 1px solid var(--rule-firm);
		color: var(--ink);
		font: inherit;
		font-size: 0.92rem;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
		list-style: none;
		transition: border-color 0.14s ease, background 0.14s ease, transform 0.14s ease;
	}
	.btn-glass-pill .caret { font-size: 0.78em; opacity: 0.7; margin-left: 2px; }
	.btn-glass-pill::-webkit-details-marker { display: none; }
	.btn-glass-pill:hover {
		border-color: var(--accent);
		background: var(--surface-2);
		transform: translateY(-1px);
	}

	.about-card {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: color-mix(in srgb, var(--surface) 80%, transparent);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
	}

	.about-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.about-head .label { margin: 0; }

	.about-link {
		font-size: 0.84rem;
		font-weight: 600;
		color: var(--accent);
		text-decoration: none;
	}
	.about-link:hover { text-decoration: underline; text-underline-offset: 2px; }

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
	.choices { position:absolute; z-index:4; top:calc(100% + 6px); left:0; min-width:11rem; display:grid; gap:2px; padding:6px; border:1px solid var(--rule-firm); border-radius:12px; background:var(--surface); box-shadow:var(--shadow); }
	.choices button { text-align:left; padding:8px 12px; border-radius:8px; color:inherit; font:inherit; font-size:0.86rem; background:none; border:0; cursor:pointer; }
	.choices button:hover, .choices button:focus-visible { background:var(--accent-bg); color:var(--accent); }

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


</style>
