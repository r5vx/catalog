<script lang="ts">
	import Caret from '$lib/Caret.svelte';
	import Icon from '$lib/Icon.svelte';
	import MoreLikeThis from '$lib/MoreLikeThis.svelte';
	import CommentsSection from '$lib/CommentsSection.svelte';
	import RecommendButton from '$lib/RecommendButton.svelte';
	import AddToList from '$lib/AddToList.svelte';
	import SourceChecks from '$lib/SourceChecks.svelte';
	import { TitleCheck } from '$lib/titleCheck.svelte';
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
	import FriendsSeen from '$lib/FriendsSeen.svelte';
	import { isWatched, statusesToAdd, statusLabel } from '$lib/constants';
	import { mangaHref } from '$lib/manga';
	import { withBack } from '$lib/back';
	import { addTitle, removeTitle } from '$lib/save.svelte';
	import TitleMasthead from '$lib/TitleMasthead.svelte';
	import TitlePrimaryAction from '$lib/TitlePrimaryAction.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import { money } from '$lib/format';
	import { fullDate, shortDay } from '$lib/dates';
	import { tick, untrack } from 'svelte';
	import type { PageData } from './$types';
	import { warmUpTitle, warmWhenResting } from '$lib/watch';
	import MovieOptions from '$lib/MovieOptions.svelte';
	import { awardsLine } from '$lib/awards';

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
	const awards = $derived(awardsLine(scores?.awards));
	const details = $derived(lateLocal ? {
		...data.details,
		...(lateLocal.overview ? { overview: lateLocal.overview } : {}),
		...(lateLocal.title && lateLocal.title !== data.details.title ? { altTitle: lateLocal.title } : {})
	} : data.details);

	let addedId = $state<number | null>(null);
	let addBusy = $state(false);

	async function addToLibrary(status: string) {
		const { source, sourceId } = data;
		addBusy = true;
		const id = await addTitle(source, sourceId, status);
		addBusy = false;
		if (id === null || sourceId !== data.sourceId) return;
		libraryMenu = false;
		// Someone else's profile: on their own list (it has no entry page).
		if (data.ownList) [listStatus, listId] = [status, id];
		else {
			addedId = id;
			ownedStatus = status;
		}
	}

	/** Someone else's profile: off their own list. (The library's own titles are removed on their entry page.) */
	async function removeFromList() {
		if (!listId) return;
		addBusy = true;
		const before = [listStatus, listId] as const;
		if (await removeTitle(listId, details.title ?? '', () => ([listStatus, listId] = before))) [listStatus, listId] = [null, null];
		addBusy = false;
	}

	let libraryMenu = $state(false);
	let libraryEl: HTMLDetailsElement | undefined = $state();
	let choicesEl: HTMLDivElement | undefined = $state();
	let libraryMenuUp = $state(false);
	let libraryMenuRight = $state(false);
	// Keep the status menu on screen: a phone near the bottom opens it upwards, and a tap outside closes it.
	$effect(() => {
		if (!libraryMenu) {
			libraryMenuUp = libraryMenuRight = false;
			return;
		}
		const onDown = (event: PointerEvent) => {
			if (libraryEl && !libraryEl.contains(event.target as Node)) libraryMenu = false;
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			libraryMenu = false;
			libraryEl?.querySelector('summary')?.focus();
		};
		window.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey);
		void tick().then(() => {
			if (!libraryMenu || !choicesEl || !libraryEl) return;
			libraryMenuUp = libraryMenuRight = false;
			const box = choicesEl.getBoundingClientRect();
			const button = libraryEl.querySelector('summary')?.getBoundingClientRect();
			if (!button) return;
			libraryMenuUp = box.bottom > window.innerHeight - 8 && button.top > Math.min(box.height, window.innerHeight - 24) + 12;
			libraryMenuRight = button.left + box.width > window.innerWidth - 8;
			const room = libraryMenuUp ? button.top - 14 : window.innerHeight - button.bottom - 14;
			choicesEl.style.maxHeight = `${Math.max(100, Math.min(320, room))}px`;
		});
		return () => {
			window.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey);
		};
	});
	/** Someone else's profile: what it is on their own list (null: not on it), and its number there. */
	let listStatus = $state(untrack(() => data.listStatus));
	let listId = $state(untrack(() => data.listId));
	/** This library's status for the title, when it is in the library (for "you watched this"). */
	let ownedStatus = $state(untrack(() => data.ownedStatus));
	const listLabel = $derived(statusLabel(listStatus ?? ''));

	// (A film only in cinemas is looked for too; its button warns of cinema recordings.)
	const check = new TitleCheck(() => (details.unreleased ? null : { title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb }));
	$effect(() => {
		void data.sourceId; void data.source;
		addedId = null; libraryMenu = false; listStatus = data.listStatus; listId = data.listId; ownedStatus = data.ownedStatus;
		sourcePosition = undefined; playerSeasons = null;
	});

	$effect(() => {
		const tmdb = !details.unreleased ? watchTmdb : undefined;
		if (!tmdb && check.available !== true) return;
		const item = { title: details.title ?? '', type: data.watchType, year: details.year, tmdb };
		if (item.type === 'movie') return;
		const timer = setTimeout(() => warmUpTitle(item), check.available === true ? 100 : 250);
		return () => clearTimeout(timer);
	});

	// The player's own seasons once the episode picker knows them (Bleach's 18, not TMDB's 2).
	let sourcePosition = $state<{ season: number; episode: number }>();
	let playerSeasons = $state<{ number: number }[] | null>(null);
	const facts = $derived(
		[
			// A film: the day it came out (owner, 2026-11-16).
			details.kind === 'Movie' && details.releaseDate ? fullDate(details.releaseDate) : details.year ? String(details.year) : null,
			details.kind,
			seasonsWord(details.seasons, playerSeasons),
			(details.episodesTotal ?? 0) > 1 ? `${details.episodesTotal} episodes` : null,
			details.runtimeMinutes ? `${details.runtimeMinutes} min` : null,
			details.status,
			money(scores?.boxOffice)
		].filter(Boolean)
	);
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
	<TitleMasthead title={details.title ?? 'Untitled'} logo={heroLogo} backdrop={heroBackdrop} cover={details.posterUrl}>
			{#if details.altTitle && details.altTitle !== details.title}
				<p class="alt muted" data-no-translate>{details.altTitle}</p>
			{/if}

			<div class="facts-row">
				{#if data.ownList && listStatus}
					<span class="in-lib-tag"><Icon name="check" size="1em" inline /> {listLabel}</span>
				{:else if data.ownedEntryId}
					<span class="in-lib-tag"><Icon name="check" size="1em" inline /> In library</span>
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
			<FriendsSeen source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} watched={isWatched(data.ownList ? listStatus : ownedStatus)} />

			<div class="title-actions">
				{#if details.inCinemas && check.available === false}
					<span class="btn action-chip btn-watch unavailable">
						In cinemas{details.homeFrom ? ` · to watch from ${shortDay(details.homeFrom)}` : ''}
					</span>
				{:else if !details.unreleased}
					{#if check.available === true}
						<TitlePrimaryAction
							href="/watch?title={encodeURIComponent(details.title ?? '')}&type={data.watchType}{details.year ? `&year=${details.year}` : ''}{watchTmdb ? `&tmdb=${encodeURIComponent(watchTmdb)}` : ''}&auto=1"
							onpointerenter={() => watchWarm.start({ title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb })}
							onpointerleave={watchWarm.stop}
							onfocus={() => watchWarm.start({ title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb })}
							onblur={watchWarm.stop} label="Watch" />
					{:else if check.available === false}
						<span class="btn action-chip btn-watch unavailable">Not available</span>
					{:else}
						<span class="btn action-chip btn-watch checking">Checking availability…</span>
					{/if}
					{#if check.available === true}
						<DownloadTitle title={details.title ?? ''} type={data.watchType === 'tv' ? 'tv' : 'movie'} year={details.year} tmdb={watchTmdb} poster={details.posterUrl ?? null} />
					{/if}
				{/if}

				{#if data.ownedEntryId}
					<a class="title-action" href="/entry/{data.ownedEntryId}{data.back ? `?back=${encodeURIComponent(data.back)}` : ''}">Open in library <Icon name="arrow-right" size="1em" inline /></a>
				{:else if addedId}
					<span class="add-done">
						<Icon name="check" size="1em" inline /> Added · <a href="/entry/{addedId}{data.back ? `?back=${encodeURIComponent(data.back)}` : ''}">Open in library <Icon name="arrow-right" size="1em" inline /></a>
					</span>
				{:else}
					<details class="library-menu" bind:this={libraryEl} bind:open={libraryMenu}>
						<summary class="title-action">{#if !listStatus}<Icon name="plus" />{/if}{listStatus ? `Status · ${listLabel}` : 'Add to library'} <span class="caret" aria-hidden="true"><Caret /></span></summary>
						<div class="choices" class:up={libraryMenuUp} class:right={libraryMenuRight} bind:this={choicesEl} aria-label="Library status">
							{#each statusesToAdd(data.watchType === 'movie') as option (option.value)}
								<button type="button" disabled={addBusy} onclick={() => addToLibrary(option.value)}>{option.label}</button>
							{/each}
							{#if listId}
								<button type="button" class="off" disabled={addBusy} onclick={async () => { await removeFromList(); libraryMenu = false; }}>Remove from library</button>
							{/if}
						</div>
					</details>
				{/if}
				<AddToList title={{ key: `${data.source}:${data.sourceId}`, title: details.title ?? '', year: details.year, type: data.watchType, poster: details.posterUrl }} />
				{#if data.mangaSource}
					{#await data.mangaSource then linkedManga}
						{#if linkedManga}
							<a
								class="title-action"
								href={withBack(mangaHref(linkedManga.title, linkedManga.year, undefined, undefined, undefined, linkedManga.id), `${page.url.pathname}${page.url.search}`)}
								title={`Read ${linkedManga.title} manga`}
							>
								Read manga
							</a>
						{/if}
					{/await}
				{/if}
			</div>
			{#if data.watchType === 'movie' && !details.unreleased && (watchTmdb || check.available === true)}
				<MovieOptions item={{ title: details.title ?? '', type: data.watchType, year: details.year, tmdb: watchTmdb }} sources={check.sources} inCinemas={details.inCinemas && check.available === true} delay={check.available === true ? 100 : 250} />
			{/if}
			{#if !details.unreleased}<SourceChecks sources={check.sources} season={sourcePosition?.season} episode={sourcePosition?.episode} series={data.watchType === 'tv'} anime={details.categorySlug === 'anime'} title={details.title ?? ''} type={data.watchType} year={details.year ? String(details.year) : ''} tmdb={data.source === 'tmdb' ? data.sourceId : ''} onretry={check.again} />{/if}
	</TitleMasthead>

	{#if data.watchType === 'tv' && !details.unreleased}
		<EpisodePicker source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} alt={details.altTitle} onposition={(at) => (sourcePosition = at)} onseasons={(list) => (playerSeasons = list)} entryId={listId ?? data.ownedEntryId ?? addedId} />
	{/if}

	<Synopsis trailer={details.trailerKeys?.length ? details.trailerKeys : details.trailerKey} title={details.title ?? "Title"} text={details.overview} original={data.originalOverview} tagline={details.tagline} />

	<!-- Everyone is clickable: ours by id, the rest by the provider's. -->
	<CastRow
		cast={data.cast.map((person) => ({ ...person, id: person.entryPersonId }))}
		back={page.url.pathname + page.url.search}
		anime={details.categorySlug === 'anime' ? { title: details.title ?? '', anilist: data.source === 'anilist' ? data.sourceId : '' } : null}
	/>

	{#if data.watchType === 'tv' && !details.unreleased}
		<EpisodeRatings source={data.source} sourceId={data.sourceId} title={details.title ?? ''} year={details.year} />
	{/if}

	<section class="about-card">
		<div class="about-head">
			<h2 class="label">Details &amp; streaming</h2>
			{#if details.homepage}
				<a class="about-link" href={details.homepage} target="_blank" rel="noreferrer">
					{data.source === 'anilist' ? 'AniList' : 'Official site'} <Icon name="arrow-right" size="1em" inline />
				</a>
			{/if}
		</div>

		<WhereToWatch
			source={data.source}
			sourceId={data.sourceId}
			title={details.title}
			year={details.year}
		/>

		{#if awards}
			<div class="awards">
				<h3 class="label">Awards</h3>
				<p class="muted">{awards}</p>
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
		externalKind={data.source === 'tmdb' ? (data.watchType === 'tv' ? 'tv' : 'movie') : data.source === 'anilist' ? 'anime' : ''}
		externalId={data.source === 'tmdb' || data.source === 'anilist' ? String(data.sourceId).replace(/^(?:movie|tv):/, '') : ''}
	/>
	<MoreLikeThis source={data.source} sourceId={data.sourceId} title={details.title ?? ''} />
</article>


<style>
	/* A film still in cinemas: what plays is likely a recording made in one. */
	article {
		display: flex;
		flex-direction: column;
		gap: 30px;
	}

	.alt {
		margin: -6px 0 0;
		font-size: var(--text-sm);
	}

	.facts-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.facts-line {
		font-size: var(--text-md);
		color: var(--ink-soft);
	}

	.in-lib-tag {
		padding: 2px 10px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--good) 15%, transparent);
		border: 1px solid color-mix(in srgb, var(--good) 40%, transparent);
		color: var(--good);
		font-size: var(--text-xs);
		font-weight: 600;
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
		font-size: var(--text-sm);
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
		min-height: 42px;
		box-sizing: border-box;
		padding: 8px 20px;
		background: var(--good);
		color: var(--paper);
		border: none;
		font-size: var(--text-md);
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}

	.btn-watch:hover {
		filter: brightness(1.12);
	}

	.btn-watch.unavailable {
		background: var(--danger);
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
	.choices { position:absolute; z-index:4; top:calc(100% + 6px); left:0; min-width:11rem; max-height:min(320px, calc(100dvh - 24px)); overflow-y:auto; display:grid; gap:2px; padding:6px; border:1px solid var(--rule-firm); border-radius:12px; background:var(--surface); box-shadow:var(--shadow); }
	.choices.up { top:auto; bottom:calc(100% + 6px); }
	.choices.right { left:auto; right:0; }
	.choices button { text-align:left; padding:8px 12px; border-radius:8px; color:inherit; font:inherit; font-size:var(--text-sm); background:none; border:0; cursor:pointer; }
	.choices button:hover, .choices button:focus-visible { background:var(--accent-bg); color:var(--accent); }
	.choices button.off { color:var(--menu-danger); }
	.choices button.off:hover, .choices button.off:focus-visible { background:color-mix(in srgb, var(--menu-danger) 14%, transparent); }

	.add-done {
		font-size: var(--text-md);
		color: var(--good);
		font-weight: 600;
	}

	.add-done a {
		color: var(--accent);
		margin-left: 6px;
	}

	.label {
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 0 8px;
	}

	.awards p {
		margin: 0;
		font-size: var(--text-md);
		max-width: 68ch;
	}


</style>
