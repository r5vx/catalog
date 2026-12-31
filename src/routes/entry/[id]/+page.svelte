<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import MoreLikeThis from '$lib/MoreLikeThis.svelte';
	import CommentsSection from '$lib/CommentsSection.svelte';
	import RecommendButton from '$lib/RecommendButton.svelte';
	import AddToList from '$lib/AddToList.svelte';
	import SourceChecks from '$lib/SourceChecks.svelte';
	import TitleMasthead from '$lib/TitleMasthead.svelte';
	import { TitleCheck } from '$lib/titleCheck.svelte';
	import { watchTypeOf } from '$lib/watchType';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import BackBar from '$lib/BackBar.svelte';
	import EntryForm from '$lib/EntryForm.svelte';
	import QuickEdit from '$lib/QuickEdit.svelte';
	import TitleSearch from '$lib/TitleSearch.svelte';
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
	import { isWatched } from '$lib/constants';
	import { whenText } from '$lib/airs';
	import { money } from '$lib/format';
	import { fullDate, shortDate } from '$lib/dates';
	import { p } from '$lib/altText';
	import { mangaHref } from '$lib/manga';
	import { withBack } from '$lib/back';
	import { confirmAction } from '$lib/confirm.svelte';
	import type { SearchResult } from '$lib/server/metadata/types';
	import type { PageData, ActionData } from './$types';
	import { warmUpTitle, warmWhenResting } from '$lib/watch';
	import MovieOptions from '$lib/MovieOptions.svelte';
	import { awardsLine } from '$lib/awards';
	import { hideFromFriends, save } from '$lib/save.svelte';

	// The lookup and the video link start half a second after the check says it can be
	// watched (flicking straight past a page starts nothing), or when the pointer rests on Watch.
	const watchWarm = warmWhenResting(250);

	let { data, form }: { data: PageData; form: ActionData } = $props();

	/** Set once the remove question has been answered yes, so the resubmitted form goes through. */
	let confirmedDelete = false;
	const pm = $derived(page.data.altMode);

	let busyKey = $state<string | null>(null);

	// The saved details show first; when the check meanwhile finds the entry pointed at the wrong
	// title and fixes it, the page reloads its details once (the check isn't repeated).
	$effect(() => {
		const id = data.entry.id;
		data.rechecked.then((fixed) => {
			if (fixed && data.entry.id === id) invalidateAll();
		});
	});

	/** What's been changed at the top of the page since it loaded (QuickEdit saves it at once). */
	let changed = $state<Partial<typeof data.entry>>({});
	/** The editor, further down the page: Edit entry opens it, and Edit in a card's menu (?edit=1). */
	let editingEntry = $state(false);
	let editor = $state<HTMLElement>();
	let changedFor = 0;
	let seenEntry: typeof data.entry | null = null;
	$effect.pre(() => {
		// Another title's page: nothing changed on it yet.
		if (data.entry.id !== changedFor) {
			changedFor = data.entry.id;
			changed = {};
			editingEntry = untrack(() => page.url.searchParams.get('edit') === '1');
		} else if (seenEntry && data.entry !== seenEntry) {
			// The page's own copy was asked for again (after a save or another action): its dates and
			// progress are newer than what was changed here, so stop overriding them with old values.
			changed = {};
		}
		seenEntry = data.entry;
	});
	$effect(() => {
		const card = editor;
		if (!card) return;
		// (A frame later: a page just opened is put back at its top first. And in one step there, as what's
		// above it is still coming in.)
		requestAnimationFrame(() => card.scrollIntoView({ behavior: page.url.searchParams.get('edit') === '1' ? 'instant' : 'smooth' }));
	});
	const entry = $derived({ ...data.entry, ...changed });
	/** Its page on anyone's Catalog: there, this entry's own number is another title's. One typed in by hand is looked for by name. */
	const forFriends = $derived(entry.source && entry.sourceId ? `/title/${entry.source}/${entry.sourceId}` : `/browse?q=${encodeURIComponent(entry.title)}`);

	/** "Not finished", said beside the episodes: the status at the top is drawn again as Watching. */
	let quickAgain = $state(0);
	async function notFinished() {
		const saved = await save<{ startedOn?: string | null; finishedOn?: string | null }>('/api/entries', { id: data.entry.id, action: 'set', fields: { status: 'watching' } }, 'PATCH');
		if (!saved) return;
		changed = { ...changed, status: 'watching', startedOn: saved.startedOn ?? null, finishedOn: saved.finishedOn ?? null };
		quickAgain++;
	}

	/** An episode further on than "reached" was ticked in the episode list. */
	function reached(lastSeason: number, lastEpisode: number) {
		changed = { ...changed, lastSeason, lastEpisode };
		quickAgain++;
	}

	const category = $derived(
		data.categories.find((one) => one.id === entry.categoryId) ?? null
	);

	const watchType = $derived(watchTypeOf({ categorySlug: category?.slug, sourceId: entry.sourceId, episodesTotal: entry.episodesTotal }));
	const watchTmdb = $derived(entry.source === 'tmdb' && entry.sourceId ? entry.sourceId : undefined);
	const watchHref = $derived(
		`/watch?title=${encodeURIComponent(entry.title)}&type=${watchType}${entry.year ? `&year=${entry.year}` : ''}${watchTmdb ? `&tmdb=${encodeURIComponent(watchTmdb)}` : ''}&auto=1`
	);
	// What the checks below need, as plain values: `entry` is made again by every click in
	// QuickEdit, and an effect reading it would run again each time (the Watch and Download
	// buttons flashed back to "Checking availability…"). A value that's the same wakes nothing.
	const entryTitle = $derived(entry.title);
	const entryYear = $derived(entry.year);

	const check = new TitleCheck(() => ({ title: entryTitle, type: watchType, year: entryYear, tmdb: watchTmdb }));
	$effect(() => {
		if (check.available !== true) return;
		const item = { title: entryTitle, type: watchType, year: entryYear, tmdb: watchTmdb };
		if (item.type === 'movie') return;
		const timer = setTimeout(() => warmUpTitle(item), 100);
		return () => clearTimeout(timer);
	});

	const added = $derived(fullDate(entry.createdAt));
	const formatDay = (iso: string) => shortDate(iso.slice(0, 10));

	const rewatches = $derived(entry.rewatchDates ?? []);
	const watchDates = $derived(
		[
			entry.startedOn ? `Started ${formatDay(entry.startedOn)}` : null,
			entry.finishedOn ? `${rewatches.length && watchType === 'movie' ? 'First watched' : 'Finished'} ${formatDay(entry.finishedOn)}` : null,
			...rewatches.slice(-1).map((day) => `Rewatched ${formatDay(day)}`)
		]
			.filter(Boolean)
			.join(' · ')
	);

	/* ------------------------------------- things fetched after the page loads */

	/**
	 * The synopsis, the outside scores, and — for entries added before the app
	 * kept them — the tags and cast.
	 *
	 * Fetched after the page has rendered rather than during the load, so a
	 * slow API never keeps you staring at a blank screen. Everything is saved,
	 * so it only happens once per title.
	 */
	let overview = $state<string | null>(null);
	/** The description in the profile's language, when it came after the page. */
	let lateOverview = $state<string | null>(null);
	$effect(() => {
		const page = data;
		lateOverview = null;
		page.lateOverview?.then((text) => { if (data === page) lateOverview = text; }).catch(() => {});
	});
	let tags = $state<{ id?: number; name: string; kind: string }[]>([]);
	let cast = $state<{ id: number | null; sourceId?: string | null; name: string; photo: string | null; character: string | null }[]>(
		[]
	);

	/**
	 * No cast kept for it (an anime added while AniList wasn't answering, say): TMDB's, as the
	 * player's Cast shows it, so it's on the page without opening an episode (owner, 2026-11-15).
	 * Shown only; nothing is saved from here (Refresh keeps a cast).
	 */
	async function castFromTmdb({ id, title, year, source, sourceId }: typeof data.entry) {
		const tmdb = source === 'tmdb' ? (sourceId?.split(':')[1] ?? '') : '';
		const found: { id: number; name: string; character: string; photo: string | null }[] | null = await fetch(
			`/api/watch/cast?${new URLSearchParams({ title, type: watchType, year: String(year ?? ''), tmdb })}`
		)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (!Array.isArray(found) || !found.length || data.entry.id !== id || cast.length) return;
		cast = found.slice(0, 20).map((person) => ({ id: null, sourceId: `tmdb:${person.id}`, name: person.name, photo: person.photo, character: person.character || null }));
	}
	let scores = $state<{
		imdbRating: number | null;
		imdbVotes: number | null;
		rtScore: number | null;
		metascore: number | null;
		contentRating: string | null;
		awards: string | null;
		boxOffice: number | null;
	} | null>(null);

	let looking = $state(false);
	/** Entries with no TMDB number that were looked for once this visit (linkEntry.ts). */
	const linkTried = new Set<number>();
	/** Scores are as complete as they'll get (looked up, or nothing to look up): "why none" may show. */
	const awards = $derived(awardsLine(scores?.awards));
	let scoresSettled = $state(false);

	/** A film's release day (owner, 2026-11-16: "the exact date a movie was released"). */
	let released = $state<{ id: number; day: string | null; trailers: string[] } | null>(null);
	$effect(() => {
		const { id, source, sourceId } = data.entry;
		if (!sourceId || (source !== 'tmdb' && source !== 'anilist')) return;
		let current = true;
		fetch(`/api/release-date?${new URLSearchParams({ source, id: sourceId })}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				if (current && answer) released = { id, day: answer.releaseDate, trailers: answer.trailerKeys ?? (answer.trailerKey ? [answer.trailerKey] : []) };
			})
			.catch(() => {});
		return () => (current = false);
	});

	// Declared after `scores` because box office only arrives with them.
	let sourcePosition = $state<{ season: number; episode: number }>();
	let playerSeasons = $state<{ id: number; list: { number: number }[] } | null>(null);
	const facts = $derived(
		[
			released?.id === entry.id && released.day ? fullDate(released.day) : entry.year ? String(entry.year) : null,
			category?.name ?? null,
			playerSeasons?.id === entry.id ? seasonsWord(null, playerSeasons.list) : null,
			(entry.episodesTotal ?? 0) > 1 ? `${entry.episodesTotal} episodes` : null,
			entry.runtimeMinutes ? `${entry.runtimeMinutes} min` : null,
			money(scores?.boxOffice)
		].filter(Boolean)
	);

	$effect(() => {
		const current = data.entry;

		// Seed from what's stored, then go and get whatever's missing.
		overview = current.overview;
		tags = data.tags;
		cast = data.cast;
		scores = {
			imdbRating: current.imdbRating,
			imdbVotes: current.imdbVotes,
			rtScore: current.rtScore,
			metascore: current.metascore,
			contentRating: current.contentRating,
			awards: current.awards,
			boxOffice: current.boxOffice
		};

		if (!data.cast.length) void castFromTmdb(current);

		const wantScores = data.scoresAvailable && !current.scoresCheckedAt;
		const wantDetails = !current.overview;

		looking = scoresSettled = false;
		if (!wantScores && !wantDetails) {
			scoresSettled = true;
			return;
		}
		// No TMDB number (added with only a name): the server looks for it by name, once.
		if (!current.sourceId) {
			if (linkTried.has(current.id)) {
				scoresSettled = true;
				return;
			}
			linkTried.add(current.id);
		}

		enrich(current.id);
	});

	async function enrich(id: number) {
		looking = true;

		try {
			const response = await fetch('/api/scores', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id })
			});

			if (!response.ok) return;

			const payload = await response.json();
			// (Another title's page by now.)
			if (data.entry.id !== id) return;
			// Just found on TMDB: its name, year and poster changed (the form holds its own copies).
			if (payload.linked) {
				location.reload();
				return;
			}
			scores = payload.scores;
			if (payload.overview) overview = payload.overview;
			if (payload.tags?.length) tags = payload.tags;
			if (payload.cast?.length) cast = payload.cast;
		} catch {
			// Offline. What's stored is already on screen.
		} finally {
			if (data.entry.id === id) {
				looking = false;
				scoresSettled = true;
			}
		}
	}

	/* --------------------------------------------------------- the wrong match */

	async function useInstead(result: SearchResult) {
		busyKey = result.key;
		try {
			if (!(await save('/api/rematch', { id: entry.id, result }))) return;

			// A full reload, not invalidateAll(): the form holds its own copies of
			// every field, so it has to be rebuilt from the new data. Without this
			// the old poster sits in the form and saving would write it back.
			location.reload();
		} finally {
			busyKey = null;
		}
	}
	let hiddenFromFriends = $state(false);
	let hidingBusy = $state(false);
	$effect(() => {
		hiddenFromFriends = Boolean(data.hiddenFromFriends);
	});
	async function toggleHiddenFromFriends() {
		if (hidingBusy) return;
		const next = !hiddenFromFriends;
		hiddenFromFriends = next;
		hidingBusy = true;
		try {
			if (!(await hideFromFriends(data.entry.title, data.entry.sourceId ? `${data.entry.source}:${data.entry.sourceId}` : null, next))) hiddenFromFriends = !next;
		} finally {
			hidingBusy = false;
		}
	}
	/** Goes up each time "up to S2E3" marks episodes watched (redraws the episode list). */
	let episodesMarked = $state(0);
	let streamedArt = $state<{ url: string | null; logo: string | null } | null>(null);
	$effect(() => {
		streamedArt = null;
		let stale = false;
		data.heroArt?.then((art) => {
			if (!stale && art) streamedArt = art;
		});
		return () => { stale = true; };
	});
	const heroBackdrop = $derived(streamedArt?.url ?? data.heroBackdrop);
	const heroLogo = $derived((streamedArt?.logo ?? data.titleLogo)?.replace('/t/p/original/', '/t/p/w500/') ?? null);
</script>

<svelte:head><title>{entry.title} · {pm ? p('alt:Catalog') : 'Catalog'}</title></svelte:head>

<BackBar href={data.back} />

{#if form?.error}
	<p class="notice error" role="alert">{form.error}</p>
{:else if form?.saved}
	<p class="notice saved" role="status">{pm ? p('Saved.') : 'Saved.'}</p>
{:else if form?.refreshed}
	<p class="notice saved" role="status">
		Refreshed — {form.refreshed} cast {form.refreshed === 1 ? 'member' : 'members'}, tags and
		synopsis are up to date.
	</p>
{/if}

<article>
	<TitleMasthead title={entry.title} logo={heroLogo} backdrop={heroBackdrop} cover={entry.posterUrl}>
			<p class="facts-line tabular">{facts.join(' · ')}</p>

			<ScoreStrip
				mine={entry.rating}
				site={entry.externalRating}
				siteName={entry.source === 'anilist' ? 'AniList' : 'TMDB'}
				{...entry.source === 'anilist' ? {} : { siteVotes: entry.externalVotes }}
				imdb={scores?.imdbRating ?? null}
				imdbVotes={scores?.imdbVotes ?? null}
				rt={scores?.rtScore ?? null}
				metascore={scores?.metascore ?? null}
				contentRating={scores?.contentRating ?? null}
				loading={looking}
			/>

			<!-- Where a title's page from Browse has them, so they're in the same place everywhere. -->
			<div class="title-actions">
				{#if check.available === true}
					<a
						href={watchHref}
						class="btn-hero-watch"
						onpointerenter={() => watchWarm.start({ title: entry.title, type: watchType, year: entry.year, tmdb: watchTmdb })}
						onpointerleave={watchWarm.stop}
						onfocus={() => watchWarm.start({ title: entry.title, type: watchType, year: entry.year, tmdb: watchTmdb })}
						onblur={watchWarm.stop}
					>
						<Icon name="play" size={16} filled />
						<span>{pm ? p('Watch') : 'Watch'}</span>
					</a>
				{:else if check.available === false}
					<span class="btn action-chip btn-watch unavailable">Not available</span>
				{:else}
					<span class="btn action-chip btn-watch checking">Checking availability…</span>
				{/if}
				{#if check.available === true}
					<DownloadTitle title={entry.title} type={watchType} year={entry.year} tmdb={watchTmdb} poster={entry.posterUrl} />
				{/if}
				<AddToList title={{ key: `${entry.source}:${entry.sourceId ?? ''}`, title: entry.title, year: entry.year, type: watchType, poster: entry.posterUrl }} />
				{#if data.mangaSource}
					{#await data.mangaSource then linkedManga}
						{#if linkedManga}
							<a
								class="title-action"
								href={withBack(
									mangaHref(linkedManga.title, linkedManga.year, undefined, undefined, undefined, linkedManga.id),
									`${page.url.pathname}${page.url.search}`
								)}
								title={`Read ${linkedManga.title} manga`}
							>
								Read manga
							</a>
						{/if}
					{/await}
				{/if}
				<button type="button" class="title-action" class:active={editingEntry} onclick={() => (editingEntry = !editingEntry)}>
					{editingEntry ? 'Done editing' : pm ? p('Edit entry') : 'Edit entry'}
				</button>
				{#if data.showHideButton}
					<button
						type="button"
						class="title-action"
						class:active={hiddenFromFriends}
						onclick={toggleHiddenFromFriends}
						disabled={hidingBusy}
						title={hiddenFromFriends ? "Friends can't see this title in your library or activity. Click to show again." : "Hide this title from friends so they can't see you watched or are watching it."}
					>
						{hiddenFromFriends ? 'Hidden from friends' : 'Hide from friends'}
					</button>
				{/if}
				<RecommendButton
					tkey={entry.source && entry.sourceId ? `${entry.source}:${entry.sourceId}` : `title:${entry.title.toLowerCase()}`}
					title={entry.title}
					href={forFriends}
					poster={entry.posterUrl ?? null}
				/>
			</div>

			<!-- Your rating, status and progress shown directly by default (no dropdown). -->
			<div class="quick-edit-card">
				{#key `${data.entry.id}:${quickAgain}`}
					<QuickEdit
						{entry}
						series={watchType === 'tv' && category?.slug !== 'movies'}
						onsaved={({ marked, ...fields }) => {
							changed = { ...changed, ...fields };
							if (marked) episodesMarked++;
						}}
					/>
				{/key}
			</div>

			<!-- Below your rating, not above it: these come in a moment after the page opens, and above it they
			     pushed the rating down while you went to click it (owner, 2026-11-16). -->
			{#if watchType === 'movie' && check.available === true}
				<MovieOptions item={{ title: entry.title, type: watchType, year: entry.year, tmdb: watchTmdb }} sources={check.sources} inCinemas={check.inCinemas} />
			{/if}
			<SourceChecks sources={check.sources} series={watchType === 'tv'} anime={category?.slug === 'anime'} title={entry.title} type={watchType} year={entry.year ? String(entry.year) : ''} season={sourcePosition?.season} episode={sourcePosition?.episode} tmdb={entry.source === 'tmdb' ? (entry.sourceId ?? '') : ''} onretry={check.again} />
			{#if scoresSettled && !looking && !entry.sourceId}
				<p class="faint hint why-none">Not matched to a title on TMDB, so there are no ratings or details. Pick it under More details → Wrong match?</p>
			{:else if scoresSettled && !looking && entry.externalRating == null && entry.rating == null && scores?.imdbRating == null && scores?.rtScore == null && scores?.metascore == null}
				<p class="faint hint why-none">No ratings yet: TMDB, IMDb, Rotten Tomatoes and Metacritic have none for it.</p>
			{/if}
			{#if entry.sourceId && entry.source !== 'manual'}
				<FriendsSeen source={entry.source} sourceId={entry.sourceId} title={entry.title} year={entry.year} watched={isWatched(entry.status)} />
			{/if}

			{#if data.nextAir && entry.status === 'caught_up'}
				<p class="airing muted">You're caught up. Next episode {whenText(data.nextAir)}.</p>
			{/if}

			{#if watchDates}
				<p class="airing faint tabular">{watchDates}</p>
				{#if rewatches.length > 1}
					<details class="earlier-watches airing faint tabular">
						<summary>Earlier rewatches ({rewatches.length - 1})</summary>
						{#each rewatches.slice(0, -1).reverse() as day}
							<div><time datetime={day}>{formatDay(day)}</time></div>
						{/each}
					</details>
				{/if}
			{/if}

			{#if entry.notes}
				<blockquote class="yours">{entry.notes}</blockquote>
			{/if}
	</TitleMasthead>

	{#if watchType === 'tv' && entry.sourceId && (entry.source === 'tmdb' || entry.source === 'anilist')}
		<!-- Drawn again when "up to S2E3" marked episodes watched, so their ticks show. -->
		{#key episodesMarked}
			<EpisodePicker source={entry.source} sourceId={entry.sourceId} title={entry.title} year={entry.year} onposition={(at) => (sourcePosition = at)} onseasons={(list) => (playerSeasons = { id: entry.id, list })}
				entryId={entry.id} onreached={reached}
				finishedEntry={!data.extrasAnswered && (entry.status === 'completed' || entry.status === 'caught_up') ? entry.id : null} onnotfinished={notFinished} />
		{/key}
	{/if}

	<Synopsis trailer={released?.id === entry.id ? released.trailers : null} title={entry.title} text={data.localOverview ?? lateOverview ?? overview} pending={looking} />

	<CastRow
		{cast}
		back={page.url.pathname + page.url.search}
		anime={category?.slug === 'anime' ? { title: entry.title, anilist: entry.source === 'anilist' ? (entry.sourceId ?? '') : '' } : null}
	/>

	{#if watchType === 'tv' && entry.sourceId && (entry.source === 'tmdb' || entry.source === 'anilist')}
		<EpisodeRatings source={entry.source} sourceId={entry.sourceId} title={entry.title} year={entry.year} />
	{/if}

	{#if editingEntry}
		<section class="editor-card" bind:this={editor}>
			<div class="editor-head">
				<div>
					<h2 class="editor-title">{pm ? p('Edit entry') : 'Edit entry'}</h2>
					<p class="faint small">Update title details, dates, notes, poster, or match.</p>
				</div>
				<button type="button" class="title-action" onclick={() => (editingEntry = false)}>Close</button>
			</div>

			<div class="editor-body">
				<!-- Made again when a click above dates it (Watching / Completed), or saving this would undo the date. -->
				{#key `${entry.startedOn ?? ''}|${entry.finishedOn ?? ''}`}
					<form method="POST" action="?/details">
						<EntryForm categories={data.categories} {entry} mode="details" submitLabel="Save" />
					</form>
				{/key}

				<form method="POST" action="?/refresh" class="sub-tool">
					<div>
						<p class="tool-title">Out of date?</p>
						<p class="faint hint">Fetch the synopsis, tags, cast and scores again.</p>
					</div>
					<button type="submit" class="btn action-chip">Refresh from the database</button>
				</form>

				<div class="sub-tool">
					<div>
						<p class="tool-title">Wrong match?</p>
						<p class="faint hint">Your rating and notes are kept.</p>
					</div>
					<TitleSearch
						initial={entry.title}
						label="Find the right title"
						placeholder="Search for the right one…"
						{busyKey}
						onpick={useInstead}
					/>
				</div>

				<form
					method="POST"
					action="?/delete"
					class="sub-tool danger"
					onsubmit={async (event) => {
						if (confirmedDelete) return;
						event.preventDefault();
						const form = event.currentTarget;
						if (await confirmAction({ title: `Remove "${entry.title}" from your library?`, confirmLabel: 'Remove' })) {
							confirmedDelete = true;
							form.requestSubmit();
						}
					}}
				>
					<div>
						<p class="tool-title">Remove it</p>
						<p class="faint hint">Added {added}.</p>
					</div>
					<button type="submit" class="btn action-chip btn-danger">{pm ? p('Delete this entry') : 'Delete this entry'}</button>
				</form>
			</div>
		</section>
	{/if}

	{#if entry.sourceId || awards || tags.length}
		<section class="about-card">
			<h2 class="label">Details &amp; streaming</h2>
			{#if entry.sourceId}
				<WhereToWatch entryId={entry.id} title={entry.title} />
			{/if}
			{#if awards}
				<div>
					<h3 class="label">Awards</h3>
					<p class="awards muted">{awards}</p>
				</div>
			{/if}
			<TagChips {tags} />
		</section>
	{/if}
	<CommentsSection
		tkey={entry.source && entry.sourceId ? `${entry.source}:${entry.sourceId}` : `title:${entry.title.toLowerCase()}`}
		title={entry.title}
		href={forFriends}
		poster={entry.posterUrl ?? null}
		externalKind={entry.source === 'tmdb' ? (watchType === 'tv' ? 'tv' : 'movie') : entry.source === 'anilist' ? 'anime' : ''}
		externalId={entry.source === 'tmdb' || entry.source === 'anilist' ? String(entry.sourceId ?? '').replace(/^(?:movie|tv):/, '') : ''}
		userRating={entry.rating ?? null}
	/>
	{#if entry.sourceId && (entry.source === 'tmdb' || entry.source === 'anilist')}
		<MoreLikeThis source={entry.source} sourceId={entry.sourceId} title={entry.title} />
	{/if}
</article>


<style>
	/* A film still in cinemas: what plays is likely a recording made in one. */
	.notice {
		border-radius: var(--radius-sm);
		padding: 10px 14px;
		margin: 0 0 18px;
		font-size: var(--text-md);
	}

	.error {
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
	}

	.saved {
		background: var(--good-bg);
		border: 1px solid var(--good);
		color: var(--good);
	}

	article {
		display: flex;
		flex-direction: column;
		gap: 30px;
	}

	/* Watch and Download side by side: Download comes in once Watch is known, and stacked under it, it
	   pushed everything below down. */
	/* On a phone they go on to the next line: in one line, Edit entry was cut off at the screen's edge and
	   Recommend was past it, where nothing scrolls. */
	.title-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		/* As tall as with Download in it (its icon makes it a little taller than Watch). */
		min-height: 41px;
		margin-top: 4px;
	}

	.btn-watch {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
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

	.btn-watch.checking {
		background: var(--ink-faint);
		cursor: default;
		opacity: 0.6;
	}

	.btn-watch.unavailable:hover,
	.btn-watch.checking:hover {
		filter: none;
	}

	.earlier-watches summary {
		cursor: pointer;
		color: var(--ink-soft);
	}
	.airing {
		font-size: var(--text-md);
		margin: 2px 0 0;
		padding-left: 11px;
		border-left: 2px solid var(--good);
	}

	/* Your own words about it, which outrank anything a database says. */
	.yours {
		margin: 2px 0 0;
		padding-left: 13px;
		border-left: 2px solid var(--accent);
		font-size: var(--text-md);
		line-height: 1.6;
		color: var(--ink-soft);
		white-space: pre-wrap;
		max-width: 62ch;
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

	.awards {
		margin: 0;
		font-size: var(--text-md);
		max-width: 68ch;
	}

	/* ------------------------------------------------------------- editing */

	.facts-line {
		margin: 0;
		font-size: var(--text-md);
		color: var(--ink-soft);
		letter-spacing: 0.01em;
	}

	.btn-hero-watch {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 42px;
		box-sizing: border-box;
		padding: 0 22px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-md);
		font-weight: 700;
		text-decoration: none;
		box-shadow: 0 6px 20px color-mix(in srgb, var(--accent) 32%, transparent);
		transition: transform 0.15s ease, filter 0.15s ease;
	}
	.btn-hero-watch:hover {
		filter: brightness(1.08);
		transform: translateY(-1px);
	}

	.quick-edit-card {
		width: fit-content;
		max-width: 100%;
		padding: 12px 16px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: color-mix(in srgb, var(--surface) 74%, transparent);
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
	}

	.about-card,
	.editor-card {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: color-mix(in srgb, var(--surface) 82%, transparent);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
	}

	/* (Clear of the bar at the top when it's scrolled to.) */
	.editor-card {
		scroll-margin-top: calc(var(--titlebar-h, 0px) + 76px);
	}

	.editor-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--rule);
	}

	.editor-title {
		margin: 0 0 2px;
		font-family: var(--display);
		font-size: var(--text-lg);
		font-weight: 600;
	}

	.editor-head .small {
		margin: 0;
		font-size: var(--text-sm);
	}

	.editor-body {
		padding: 0;
		border: 0;
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	.editor-body {
		padding: 4px 18px 20px;
		display: flex;
		flex-direction: column;
		gap: 26px;
	}

	.sub-tool {
		border-top: 1px solid var(--rule);
		padding-top: 18px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.sub-tool.danger,
	form.sub-tool {
		align-items: flex-start;
	}

	.tool-title {
		font-weight: 600;
		margin: 0;
		font-size: var(--text-md);
	}

	.why-none {
		margin: 0.5rem 0 0;
	}

	.hint {
		font-size: var(--text-xs);
		margin: 2px 0 0;
	}

	@media (max-width: 620px) {
		.editor-body {
			padding-inline: 14px;
		}
	}
</style>
