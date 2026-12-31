<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { brokenLogos, readableLogo } from '$lib/readableLogo';
	import SourceChecks from '$lib/SourceChecks.svelte';
	import { TitleCheck } from '$lib/titleCheck.svelte';
	import { airsText } from '$lib/airs';
	import { playHref, bigPicture } from '$lib/tv/tiles';
	import { tvFocus } from '$lib/tvNav';
	import TvRow from '$lib/tv/TvRow.svelte';
	import TvCard from '$lib/tv/TvCard.svelte';
	import FriendsSeen from '$lib/FriendsSeen.svelte';
	import { isWatched } from '$lib/constants';
	import type { PageData } from './$types';
	import { warmWhenResting } from '$lib/watch';
	import { EpisodeList, type Film } from '$lib/episodeList.svelte';
	import { numbered, type SeasonEpisode } from '$lib/seasonEpisodes';
	import { tvMenu, type TvAction } from '$lib/tv/ownMenu';
	import MovieOptions from '$lib/MovieOptions.svelte';
	import { seasonsWord } from '$lib/seasonsWord';
	import { page } from '$app/state';
	import { addTitle } from '$lib/save.svelte';

	// The highlight resting on Play (or an episode) for a moment starts the lookup and the video
	// link, so OK opens it sooner. Longer than on a computer: Play is highlighted by itself when
	// the page opens, and only a pause there means it's likely to be watched.
	const watchWarm = warmWhenResting(1500);

let { data }: { data: PageData } = $props();

const d = $derived(data.details);
let showOriginalOverview = $state(false);
const originalOverview = $derived(
	data.originalOverview && data.originalOverview.trim() !== (d.overview ?? '').trim() ? data.originalOverview.trim() : null
);
	// The library's name for it plays (it's what Showbox was matched by); else this page's.
	const playTitle = $derived(data.entry?.title ?? d.title ?? '');
	const tmdb = $derived(data.source === 'tmdb' ? data.id : undefined);
	const check = new TitleCheck(() => (d.unreleased ? null : { title: playTitle, type: data.type, year: d.year, tmdb }));
	const sources = $derived(check.sources.filter((c) => c.state === 'yes' || c.state === 'listed'));
	/** Where it goes on. (Seen to the end, with nothing noted after it: just Play, and the computer picks the next one.) */
	const resumes = $derived(data.continuing?.done ? null : data.continuing);
	const resumeLabel = $derived(
		resumes
			? data.type === 'tv' && resumes.season
				? resumes.newEpisode
					? `Play new episode S${resumes.season}E${resumes.episode}`
					: `Resume S${resumes.season}E${resumes.episode}`
				: 'Resume'
			: 'Play'
	);
	/** This title from here, for the buttons: the link, and what's warmed up while the highlight rests on it. */
	const from = (place: { season: number; episode: number } | null | undefined, over = false) => ({
		href: playHref(playTitle, data.type, d.year, place?.season, place?.episode, over, tmdb),
		onfocus: () => watchWarm.start({ title: playTitle, type: data.type, year: d.year, season: place?.season, episode: place?.episode, tmdb }),
		onblur: watchWarm.stop
	});
	let inList = $state(false);
	let adding = $state(false);
	$effect(() => {
		inList = Boolean(data.entry);
	});

	async function addToList() {
		if (inList || adding) return;
		adding = true;
		inList = (await addTitle(data.source, data.id, 'planned')) !== null;
		adding = false;
	}

	/*
	 * A show's episodes, under the buttons as on Netflix: down from the buttons goes to the
	 * seasons, then the episodes (the page slides up to show them). OK on one plays it, ☰ ticks it off.
	 */
	const list = new EpisodeList(() => data.episodes);
	let down = $state(false);

	function episodeMenu(ep: SeasonEpisode): TvAction[] {
		const { season } = list;
		return [
			ep.progress >= 0.9
				? { label: 'Mark as not watched', run: () => list.mark([{ season, episode: ep.episode }], false) }
				: { label: 'Mark as watched', run: () => list.mark([{ season, episode: ep.episode }], true, data.entry?.id) },
			{ label: 'Mark watched up to here', run: () => list.mark(list.upTo(ep.episode), true, data.entry?.id) }
		];
	}
	const filmMenu = (film: Film): TvAction[] => [{ label: film.watched ? 'Mark as not watched' : 'Mark as watched', run: () => list.markFilm(film, !film.watched) }];

	/*
	 * More like this, under everything else (src/lib/server/recommendations.ts): asked for once
	 * the page is up. Moving down to it slides the page up until it shows.
	 */
	type Suggestion = { source: string; sourceId: string; title: string; posterUrl: string | null; watched?: boolean; watching?: boolean; more?: boolean };
	let more = $state<Suggestion[]>([]);
	// "Show more" adds the looser matches ten at a time; watched ones can be hidden (remembered
	// on this TV).
	let moreExtra = $state(0);
	let showWatched = $state(true);
	try {
		showWatched = localStorage.getItem('catalog:recsShowWatched') !== '0';
	} catch {}
	function toggleWatched() {
		showWatched = !showWatched;
		try {
			localStorage.setItem('catalog:recsShowWatched', showWatched ? '1' : '0');
		} catch {}
	}
	const moreKept = $derived(more.filter((s) => showWatched || !(s.watched || s.watching)));
	const moreShown = $derived(moreKept.slice(0, more.filter((s) => !s.more).length + moreExtra));
	let moreEl: HTMLElement | undefined = $state();
	let lift = $state<number | null>(null);
	const alike = $derived(new URLSearchParams({ source: data.source, id: data.id, title: d.title ?? '' }).toString());
	$effect(() => {
		let stale = false;
		more = [];
		moreExtra = 0;
		fetch(`/api/recommendations?${alike}`)
			.then((r) => (r.ok ? r.json() : []))
			.then((list: Suggestion[]) => {
				if (!stale) more = list;
			})
			.catch(() => {});
		return () => (stale = true);
	});

	// The line under the name: "2001 · Anime · 18 seasons · ★ 8.0" (the seasons as the buttons show them).
	const facts = $derived(
		[
			d.year,
			d.kind,
			seasonsWord(d.seasons, list.playerList?.seasons),
			d.runtimeMinutes && data.type === 'movie' ? `${Math.floor(d.runtimeMinutes / 60)}h ${d.runtimeMinutes % 60}m`.replace(/^0h /, '') : null
		].filter(Boolean)
	);

	let playButton: HTMLElement | undefined = $state();
	$effect(() => {
		if (playButton) requestAnimationFrame(() => tvFocus(playButton!));
	});
</script>

<svelte:head><title>{d.title} · Catalog</title></svelte:head>

<div class="title-screen" class:down={down && lift === null}>
	{#if d.backdropUrl || d.posterUrl}
		<img class="art" class:poster-art={!d.backdropUrl} src={d.backdropUrl ?? bigPicture(d.posterUrl)} alt="" />
	{/if}
	<div class="shade"></div>

	<div class="slide" style:transform={lift !== null ? `translateY(-${lift}px)` : undefined}>
	<div class="about" onfocusin={() => { down = false; lift = null; }}>
		{#if page.data.homeLogos !== false && data.titleLogo && !brokenLogos.has(data.titleLogo)}
			<h1 class="as-logo" data-no-translate><img class="title-logo" src={data.titleLogo} alt={d.title} data-logo-wait use:readableLogo={{ src: data.titleLogo }} /></h1>
		{:else}
			<h1 data-no-translate>{d.title}</h1>
		{/if}
		{#if facts.length || d.externalRating}
			<p class="facts">{facts.join(' · ')}{#if d.externalRating}{facts.length ? ' · ' : ''}<Icon name="star" size="1em" filled inline /> {d.externalRating.toFixed(1)}{/if}</p>
		{/if}
		<FriendsSeen source={data.source} sourceId={data.id} title={d.title ?? ''} year={d.year} tv watched={isWatched(data.entry?.status)} />
		{#if resumes?.progress}
			<p class="progress">
				<span class="bar"><span class="fill" style:width="{Math.max(3, resumes.progress * 100)}%"></span></span>
				{#if resumes.left}<span>{resumes.left} min left</span>{/if}
			</p>
		{/if}
		{#if data.type === 'movie' && playTitle && !d.unreleased}
			<MovieOptions item={{ title: playTitle, type: data.type, year: d.year, tmdb }} {sources} inCinemas={check.inCinemas && check.available === true} delay={1500} />
		{/if}
		<SourceChecks {sources} series={data.type === 'tv'} />
		{#if d.overview}
			<p class="overview" data-no-translate>{showOriginalOverview && originalOverview ? originalOverview : d.overview}</p>
			{#if originalOverview}<button type="button" class="overview-original" aria-pressed={showOriginalOverview} onclick={() => (showOriginalOverview = !showOriginalOverview)}>Original</button>{/if}
		{/if}

		<div class="buttons" data-tv-row>
			{#if d.unreleased}
				<span class="soon">Not out yet</span>
			{:else}
				<a bind:this={playButton} class="button primary" data-tv-item data-tv-autofocus {...from(resumes?.guess ? null : resumes)}>
					<Icon name="play" filled />
					{resumeLabel}
				</a>
				<!-- Part-way through: this episode (or film) again from its start. Before, the only way was to drag the bar back once it had loaded. -->
				{#if resumes && !resumes.newEpisode && resumes.progress > 0}
					<a class="button" data-tv-item {...from(resumes, true)}>Start over</a>
				{/if}
				{#if data.continuing && data.type === 'tv'}
					<a class="button" data-tv-item {...from({ season: 1, episode: 1 }, true)}>From S1E1</a>
				{/if}
			{/if}
			<button type="button" class="button" data-tv-item onclick={addToList} disabled={adding}>
				{#if adding}Adding…{:else}<Icon name={inList ? 'check' : 'plus'} /> Want to watch{/if}
			</button>
		</div>
	</div>

	{#if list.show && !d.unreleased}
		<section class="episodes" onfocusin={() => { down = true; lift = null; }}>
			{#if list.seasons.length > 1}
				<div class="seasons" data-tv-row data-tv-strip>
					{#each list.seasons as one (one.number)}
						<button type="button" class="chip" class:on={list.season === one.number} data-tv-item onclick={() => list.pick(one.number)}>
							{one.number === 0 ? (list.films.length ? 'Specials and Movies' : 'Specials') : `Season ${one.number}`}
						</button>
					{/each}
				</div>
			{:else}
				<h2>Episodes</h2>
			{/if}
			{#if list.episodes.length || (list.season === 0 && list.films.length)}
				<!-- Specials: the show's films first, then its own specials, in one row (a new one each tab). -->
				{#key list.season}
				<div class="eps" data-tv-row data-tv-strip>
					{#each list.season === 0 ? list.films : [] as film (film.id)}
						<a
							class="ep"
							data-tv-item
							data-tv-menu={film.completed ? undefined : ''}
							data-tv-title={film.title}
							{@attach tvMenu(() => filmMenu(film))}
							href={playHref(film.title, 'movie', film.year, undefined, undefined, false, `movie:${film.id}`)}
						>
							<span class="still">
								{#if film.backdrop ?? film.poster}<img class:poster={!film.backdrop} src={film.backdrop ?? film.poster} alt="" loading="lazy" />{/if}
								{#if film.watched}<span class="ep-bar"><span class="ep-fill" style:width="100%"></span></span>{/if}
							</span>
							<span class="ep-name" data-no-translate>{film.title}</span>
							<span class="ep-meta">{film.year ? `Movie · ${film.year}` : 'Movie'}</span>
						</a>
					{/each}
					{#each list.episodes as ep (ep.episode)}
						{#if list.canPlay(ep)}
							<a
								class="ep"
								data-tv-item
								data-tv-menu=""
								data-tv-title={numbered(ep)}
								{@attach tvMenu(() => episodeMenu(ep))}
								href={playHref(list.title, 'tv', d.year, list.season, ep.episode, false, list.tmdb)}
								onfocus={() => watchWarm.start({ title: list.title, type: 'tv', year: d.year, season: list.season, episode: ep.episode, tmdb: list.tmdb })}
								onblur={watchWarm.stop}
							>
								<span class="still">
									{#if ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									{#if list.marks.has(ep.episode)}<span class="mark">{list.marks.get(ep.episode) === 'filler' ? 'Filler' : 'Recap'}</span>{/if}
									{#if ep.progress > 0}
										<span class="ep-bar"><span class="ep-fill" style:width="{Math.max(4, ep.progress * 100)}%"></span></span>
									{/if}
								</span>
								<span class="ep-name">{numbered(ep)}</span>
								{#if ep.runtime}<span class="ep-meta">{ep.runtime}m</span>{/if}
							</a>
						{:else}
							<span class="ep later">
								<span class="still">
									{#if ep.missing && ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									<span class="airs">{ep.airDate && !list.aired(ep) ? airsText(ep.airDate) : 'Not available'}</span>
								</span>
								<span class="ep-name">{numbered(ep)}</span>
							</span>
						{/if}
					{/each}
				</div>
				{/key}
			{:else if list.loading && !(list.season === 0 && list.films.length)}
				<p class="eps-note">Loading episodes…</p>
			{/if}
		</section>
	{/if}

	{#if more.length}
		<section
			class="more-like"
			bind:this={moreEl}
			onfocusin={() => {
				if (moreEl) lift = Math.max(0, moreEl.offsetTop - window.innerHeight * 0.12);
			}}
		>
			<TvRow label="More like this">
				{#each moreShown as item (`${item.source}:${item.sourceId}`)}
					<TvCard href="/tv/title/{item.source}/{item.sourceId}" title={item.title} poster={item.posterUrl} note={item.watched ? 'Watched' : item.watching ? 'Watching' : null} showTitle />
				{/each}
				{#if moreKept.length > moreShown.length}
					<button type="button" class="more-tile" data-tv-item onclick={() => (moreExtra += 10)}><span class="tile-face"><Icon name="plus" size="1em" /></span><span>Show more</span></button>
				{/if}
				{#if more.length}
					<button type="button" class="more-tile" data-tv-item onclick={toggleWatched}>
						<span class="tile-face"><Icon name={showWatched ? 'check' : 'minus'} size="1em" /></span><span>{showWatched ? 'Hide watched' : 'Show watched'}</span>
					</button>
				{/if}
			</TvRow>
		</section>
	{/if}
	</div>
</div>

<style>
	.title-screen {
		position: absolute;
		inset: 0;
	}

	.art {
		position: absolute;
		inset: 0 0 0 auto;
		width: 75%;
		height: 100%;
		object-fit: cover;
		opacity: 0.85;
	}

	/* Only a poster: smaller, on the right, not stretched across. */
	.art.poster-art {
		width: 38%;
		object-position: center 20%;
		opacity: 0.5;
	}

	/* Whole until just past the picture's left edge (25%, a poster's 62%), or the edge shows as a line; dark enough under the words. */
	.shade {
		position: absolute;
		inset: 0;
		background:
			linear-gradient(90deg, var(--paper) var(--from, 26%), color-mix(in srgb, var(--paper) 78%, transparent) var(--middle, 52%), transparent 88%),
			linear-gradient(0deg, var(--paper) 0%, color-mix(in srgb, var(--paper) 45%, transparent) 22%, transparent 50%);
	}
	.poster-art + .shade {
		--from: 63%;
		--middle: 68%;
	}

	.as-logo {
		display: contents;
	}
	.title-logo {
		display: block;
		max-width: min(36vw, 520px);
		max-height: 20vh;
		width: auto;
		height: auto;
		object-fit: contain;
		object-position: left center;
		filter: drop-shadow(0 4px 18px rgba(0, 0, 0, 0.75));
		margin-bottom: 0.4vw;
	}

	/* Everything on the page; it slides up to show the episodes while they're highlighted. */
	.slide {
		position: relative;
		transition: transform 0.25s ease;
	}

	.title-screen.down .slide {
		transform: translateY(-52vh);
	}

	.about {
		position: relative;
		min-height: 80vh;
		box-sizing: border-box;
		max-width: 55%;
		padding: 12vh 0 0 1vw;
		display: flex;
		flex-direction: column;
		gap: 1.3vw;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: 4vw;
		line-height: 1.05;
	}

	.facts {
		margin: 0;
		font-size: 1.5vw;
		font-weight: 600;
		color: var(--ink-soft);
	}

	.progress {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 1vw;
		font-size: 1.3vw;
		color: var(--ink-soft);
	}

	.bar {
		width: 16vw;
		height: 0.45vw;
		border-radius: 1vw;
		background: rgb(255 255 255 / 20%);
		overflow: hidden;
	}

	.fill {
		display: block;
		height: 100%;
		background: var(--accent);
	}

	.overview {
		margin: 0;
		font-size: 1.45vw;
		line-height: 1.5;
		color: var(--ink-soft);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 5;
		line-clamp: 5;
		overflow: hidden;
	}
	.overview-original {
		margin-top: 0.5rem;
		padding: 0.3rem 0.8rem;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: transparent;
		color: var(--accent);
		font: inherit;
		font-size: 0.95vw;
		cursor: pointer;
	}
	.overview-original[aria-pressed="true"] {
		background: var(--accent-bg);
		border-color: var(--accent);
	}

	.buttons {
		display: flex;
		gap: 1.2vw;
		margin-top: 1vw;
	}

	.button {
		display: inline-flex;
		align-items: center;
		gap: 0.8vw;
		padding: 1vw 2vw;
		border: none;
		border-radius: 0.6vw;
		background: rgb(255 255 255 / 14%);
		color: var(--ink);
		font: inherit;
		font-size: 1.6vw;
		font-weight: 700;
		text-decoration: none;
		cursor: pointer;
		outline: none;
		transition: transform 0.12s ease;
	}

	.button :global(svg) {
		width: 1.8vw;
		height: 1.8vw;
	}

	/* Highlighted: white with dark text, like Netflix's. */
	.button:focus,
	.button:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
		transform: scale(1.06);
	}

	.more-tile {
		flex: none;
		width: 12.5vw;
		display: flex;
		flex-direction: column;
		gap: 0.7vw;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: 1.2vw;
		font-weight: 600;
		color: var(--ink);
		text-align: left;
		outline: none;
	}

	.tile-face {
		aspect-ratio: 2 / 3;
		display: grid;
		place-items: center;
		border-radius: 0.6vw;
		border: 0.2vw dashed var(--ink-soft);
		font-size: 4vw;
		color: var(--ink-soft);
		transition: transform 0.15s ease, box-shadow 0.15s ease;
		transform-origin: center bottom;
	}

	.more-tile:focus .tile-face,
	.more-tile:global(.tv-focused) .tile-face {
		transform: scale(1.08);
		border-style: solid;
		border-color: var(--ink);
		color: var(--ink);
	}

	.more-like {
		position: relative;
		padding: 2vw 0 6vw 1vw;
	}

	.episodes {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 1vw;
		padding: 0 0 0 1vw;
	}

	.episodes h2 {
		margin: 0;
		font-size: 1.7vw;
	}

	/* A long-running show's many seasons scroll along, like the episodes. */
	.seasons {
		display: flex;
		gap: 1vw;
		overflow: hidden;
		padding: 0.4vw 3vw 0.4vw 0.8vw;
		margin-left: -0.8vw;
	}

	.chip {
		padding: 0.6vw 1.5vw;
		border: none;
		border-radius: 100vw;
		background: rgb(255 255 255 / 10%);
		color: var(--ink-soft);
		font: inherit;
		font-size: 1.35vw;
		font-weight: 700;
		white-space: nowrap;
		flex: none;
		cursor: pointer;
		outline: none;
	}

	.chip.on {
		color: var(--accent);
		box-shadow: inset 0 0 0 0.15vw var(--accent);
	}

	.chip:focus,
	.chip:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
	}

	/* Room around for a highlighted episode to grow into; it scrolls by itself. */
	.eps {
		display: flex;
		gap: 1.4vw;
		overflow: hidden;
		overflow-anchor: none;
		padding: 1.2vw 3vw 1.5vw 0.8vw;
		margin-left: -0.8vw;
	}

	.ep {
		flex: none;
		width: 18vw;
		display: flex;
		flex-direction: column;
		gap: 0.5vw;
		color: var(--ink);
		text-decoration: none;
		outline: none;
	}

	.still {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 16 / 9;
		border-radius: 0.5vw;
		overflow: hidden;
		background: var(--surface-2);
		transition: transform 0.15s ease, box-shadow 0.15s ease;
		transform-origin: center bottom;
	}

	.still img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	/* A film with only a poster: the upper part of it, where the faces are. */
	.still img.poster {
		object-position: center 22%;
	}

	.ep:focus .still,
	.ep:global(.tv-focused) .still {
		transform: scale(1.06);
		box-shadow: 0 0 0 0.3vw var(--ink);
	}

	.ep:focus .ep-name,
	.ep:global(.tv-focused) .ep-name {
		color: var(--accent);
	}

	/* An anime's filler and recaps (as on the computer's title page). */
	.mark {
		position: absolute;
		top: 0.5vw;
		left: 0.5vw;
		padding: 0.15vw 0.6vw;
		border-radius: 0.4vw;
		background: rgb(0 0 0 / 74%);
		color: #fff;
		font-size: 1vw;
		font-weight: 700;
	}

	.ep-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 0.4vw;
		background: rgb(255 255 255 / 25%);
	}

	.ep-fill {
		display: block;
		height: 100%;
		background: var(--accent);
	}

	.ep-name {
		font-size: 1.25vw;
		font-weight: 600;
		line-height: 1.25;
		overflow: hidden;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}

	.ep-meta,
	.eps-note {
		margin: 0;
		font-size: 1.1vw;
		color: var(--ink-soft);
	}

	/* Not out yet: shown, but nothing to pick. */
	.ep.later {
		opacity: 0.45;
	}

	.airs {
		font-size: 1.3vw;
		font-weight: 700;
		color: var(--ink-soft);
	}
	/* Over its picture, when there is one. */
	.ep.later .still > * {
		grid-area: 1 / 1;
	}
	.still img ~ .airs {
		padding: 0.3vw 1vw;
		border-radius: 999px;
		background: rgb(0 0 0 / 72%);
		color: #fff;
	}

	.soon {
		font-size: 1.5vw;
		color: var(--ink-faint);
	}
</style>
