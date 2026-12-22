<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { readableLogo } from '$lib/readableLogo';
	import SourceChecks from '$lib/SourceChecks.svelte';
	import { checkWatchable, type SourceCheck } from '$lib/watchCheck';
	import { airsText } from '$lib/airs';
	import { untrack } from 'svelte';
	import { playHref, bigPicture } from '$lib/tv/tiles';
	import { tvFocus } from '$lib/tvNav';
	import TvRow from '$lib/tv/TvRow.svelte';
	import TvCard from '$lib/tv/TvCard.svelte';
	import FriendsSeen from '$lib/FriendsSeen.svelte';
	import type { PageData } from './$types';
	import { warmWhenResting } from '$lib/watch';
	import { askOnce, A_WHILE } from '$lib/askOnce';
	import { fillerIn } from '$lib/episodeMarks';
	import MovieOptions from '$lib/MovieOptions.svelte';
	import { seasonsWord } from '$lib/seasonsWord';
	import { filmsBeside, sameSeasons } from '$lib/inlineExtras';
	import { page } from '$app/state';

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
	let sources = $state<SourceCheck[]>([]);
	let inCinemas = $state(false);
	$effect(() => {
		sources = [];
		inCinemas = false;
		if (playTitle && !d.unreleased) return checkWatchable(new URLSearchParams({ title: playTitle, type: data.type, year: String(d.year ?? ''), tmdb: data.source === 'tmdb' ? data.id : '' }), (available, checks, cinema) => {
			inCinemas = cinema && available === true;
			sources = checks.filter(c => c.state === 'yes' || c.state === 'listed');
		});
	});
	const resumeLabel = $derived(
		data.continuing
			? data.type === 'tv' && data.continuing.season
				? data.continuing.newEpisode
					? `Play new episode S${data.continuing.season}E${data.continuing.episode}`
					: `Resume S${data.continuing.season}E${data.continuing.episode}`
				: 'Resume'
			: 'Play'
	);
	let inList = $state(false);
	let adding = $state(false);
	$effect(() => {
		inList = Boolean(data.entry);
	});

	async function addToList() {
		if (inList || adding) return;
		adding = true;
		try {
			const response = await fetch('/api/add', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ source: data.source, sourceId: data.id, status: 'planned' })
			});
			if (response.ok) inList = true;
		} catch {
		} finally {
			adding = false;
		}
	}

	/*
	 * A show's episodes, under the buttons as on Netflix: down from the buttons goes to the
	 * seasons, then the episodes (the page slides up to show them). OK on one plays it.
	 */
	type SeasonEpisode = {
		episode: number;
		name: string;
		still: string | null;
		airDate: string | null;
		runtime: number | null;
		overview: string | null;
		progress: number;
		/** In the player's list but no source has it (yet). */
		missing?: boolean;
	};
	/** -1 until known (0 is Specials, which "!season" left unclickable). */
	let season = $state(-1);
	let seasonEps = $state<SeasonEpisode[]>([]);
	let loadingEps = $state(false);
	let down = $state(false);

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
	$effect(() => {
		const params = new URLSearchParams({ source: data.source, id: data.id, title: d.title ?? '' });
		let stale = false;
		more = [];
		moreExtra = 0;
		fetch(`/api/recommendations?${params}`)
			.then((r) => (r.ok ? r.json() : []))
			.then((list: Suggestion[]) => {
				if (!stale) more = list;
			})
			.catch(() => {});
		return () => (stale = true);
	});
	$effect(() => {
		season = data.show?.season ?? -1;
	});

	/*
	 * When the player numbers the show its own way (Showbox's seasons: Bleach is 2 seasons on TMDB,
	 * 18 in the player), the seasons and episodes here become the player's, so picking one opens
	 * exactly that one. Asked a second after the page opens, so flicking through titles doesn't
	 * ask Showbox about each one — and asked again while the answer says it's incomplete (Febbox
	 * refusing for a moment: Bleach showed TMDB's 2 seasons until the player was opened).
	 */
	type PlayerList = NonNullable<typeof data.keptList>;
	let playerList = $state<PlayerList | null>(null);
	$effect(() => {
		const show = data.show;
		if (!show || data.type !== 'tv') return;
		const params = new URLSearchParams({ title: playTitle, year: String(d.year ?? '') });
		playerList = null;
		playable = [];
		let tries = 0;
		let timer: ReturnType<typeof setTimeout>;
		const use = (list: PlayerList | null) => {
			if (!list?.seasons?.length) return;
			playable = list.episodes.filter((e) => e.season === 0);
			if (sameSeasons(list, show.seasons)) return;
			playerList = list;
			// (-1, not 0, when nothing's being watched: 0 is Specials, which stays a tab whatever the list has.)
			const resumeSeason = data.continuing?.season ?? -1;
			if (season !== 0 && !list.seasons.some((s) => s.number === season)) {
				season = list.seasons.some((s) => s.number === resumeSeason) ? resumeSeason : list.seasons[0].number;
			}
		};
		const ask = async () => {
			const list: PlayerList | null = await fetch(`/api/tv/player-episodes?${params}`)
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null);
			if (list?.retryIn && ++tries <= 4) timer = setTimeout(ask, Math.min(60, Math.max(5, list.retryIn)) * 1000);
			use(list);
		};
		// Last time's list straight away; asked again a second later (new episodes).
		untrack(() => use(data.keptList));
		timer = setTimeout(ask, 1000);
		return () => clearTimeout(timer);
	});
	/** The show's films, at the front of Specials (as on the computer's title page, EpisodePicker). */
	type Film = { id: number; title: string; year: number | null; backdrop: string | null; poster: string | null };
	let allFilms = $state<Film[]>([]);
	let anime = $state(false);
	/** The specials there are copies of, whichever list is shown. */
	let playable = $state<PlayerList['episodes']>([]);
	const films = $derived(filmsBeside(allFilms, playable));
	$effect(() => {
		const id = data.show?.showId;
		allFilms = [];
		if (!id) return;
		let stale = false;
		fetch(`/api/tv/films?show=${id}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((found: { anime: boolean; films: Film[] } | null) => {
				if (stale || !found) return;
				allFilms = found.films;
				anime = found.anime;
			})
			.catch(() => {});
		return () => (stale = true);
	});
	/** TMDB's Specials when the player's own list has none: still there, marked Not available (as on the computer's title page, EpisodePicker). */
	const tmdbSpecials = $derived(
		playerList && !playerList.seasons.some((s) => s.number === 0) && (playerList.retryIn || !films.length) ? data.show?.seasons.find((s) => s.number === 0) : undefined
	);
	const noSpecialsToPlay = $derived(Boolean(tmdbSpecials && !playerList?.retryIn));
	const listedSeasons = $derived(playerList ? [...playerList.seasons, ...(tmdbSpecials ? [tmdbSpecials] : [])] : (data.show?.seasons ?? []));
	const seasonsShown = $derived(films.length && !listedSeasons.some((s) => s.number === 0) ? [...listedSeasons, { number: 0, count: 0 }] : listedSeasons);
	const episodeTitle = $derived(playerList?.title ?? playTitle);
	// The line under the name: "2001 · Anime · 18 seasons · ★ 8.0" (the seasons as the buttons show them).
	const facts = $derived(
		[
			d.year,
			d.kind,
			seasonsWord(d.seasons, playerList?.seasons),
			d.runtimeMinutes && data.type === 'movie' ? `${Math.floor(d.runtimeMinutes / 60)}h ${d.runtimeMinutes % 60}m`.replace(/^0h /, '') : null,
			d.externalRating ? `★ ${d.externalRating.toFixed(1)}` : null
		].filter(Boolean)
	);

	/** A season of the player's own list: its names as the player shows them, and how far through each. */
	async function playerSeason(list: PlayerList, wanted: number): Promise<SeasonEpisode[]> {
		const eps = list.episodes.filter((e) => e.season === wanted);
		let before = 0;
		// (Not the specials, season 0: every name was that many episodes out.)
		for (const s of list.seasons) if (s.number > 0 && s.number < wanted) before += s.count;
		const names: Record<number, string> = await askOnce(
			`/api/watch/episode-names?${new URLSearchParams({ title: list.title, season: String(wanted), before: String(before), count: String(eps.length), tmdb: String(untrack(() => data.show?.showId) ?? '') })}`,
			{ keepFor: A_WHILE }
		)
			.then((r) => (r.ok ? r.json() : {}))
			.catch(() => ({}));
		// How far through each episode. Kept only for a moment: loading two seasons one after the
		// other asked for the very same thing twice, but what you've just watched must still show.
		const watched: { season: number; episode: number; pct: number }[] = await askOnce(
			`/api/watch/progress?${new URLSearchParams({ title: list.title, type: 'tv', episodes: '1' })}`)
			.then((r) => (r.ok ? r.json() : []))
			.catch(() => []);
		// TMDB's pictures (as on the computer's EpisodePicker): from its season of the same number and
		// near the same length, or, where TMDB has the whole show as one long season (Re:Zero's 85),
		// counted on from the seasons before.
		// (Specials have TMDB's numbers, with the sites' own after its last: each has its own name.)
		const base = untrack(() => data.show);
		const same = base?.seasons.find((s) => s.number === wanted && (!wanted || Math.abs(s.count - eps.length) <= 2));
		// (Specials don't count: The Apothecary Diaries is TMDB's one season of 60 plus its specials.)
		const regular = base?.seasons.filter((s) => s.number > 0) ?? [];
		const whole = !same && wanted > 0 && regular.length === 1 && regular[0].count >= before + eps.length ? regular[0] : null;
		const from = same ?? whole;
		const tmdb: SeasonEpisode[] = from
			? await askOnce(`/api/tv/season?${new URLSearchParams({ show: String(base!.showId), season: String(from.number) })}`, { keepFor: A_WHILE })
					.then((r) => (r.ok ? r.json() : null))
					.then((answer: { episodes?: SeasonEpisode[] } | null) => answer?.episodes ?? [])
					.catch(() => [])
			: [];
		const offset = whole ? before : 0;
		return eps.map((e) => {
			const theirs = tmdb.find((t) => t.episode === e.episode + offset && (!e.name || t.name === e.name));
			return {
				episode: e.episode,
				name: e.name ?? names[e.episode] ?? `Episode ${e.episode}`,
				still: theirs?.still ?? e.still ?? null,
				airDate: e.airDate,
				runtime: theirs?.runtime ?? e.runtime ?? null,
				overview: theirs?.overview ?? null,
				progress: Math.min(1, watched.find((w) => w.season === wanted && w.episode === e.episode)?.pct ?? 0),
				missing: !e.available
			};
		});
	}

	/* An anime's filler and recaps (as on the computer's title page, EpisodePicker). */
	let marks = $state<Map<number, 'filler' | 'recap'>>(new Map());
	$effect(() => {
		const eps = seasonEps;
		const wanted = season;
		marks = new Map();
		if (!anime || wanted < 1 || !eps.length || loadingEps) return;
		let stale = false;
		const before = untrack(() => listedSeasons.filter((s) => s.number > 0 && s.number < wanted).reduce((sum, s) => sum + s.count, 0));
		fillerIn(untrack(() => playTitle), untrack(() => String(d.year ?? '')), before, eps.map(({ episode, airDate }) => ({ episode, airDate })))
			.then((found) => {
				if (!stale) marks = found;
			})
			.catch(() => {});
		return () => (stale = true);
	});

	$effect(() => {
		const show = data.show;
		const wanted = season;
		const list = wanted === 0 && tmdbSpecials ? null : playerList;
		const missing = wanted === 0 && noSpecialsToPlay;
		if (!show || wanted < 0) return;
		// (Specials made only for the films: no episodes to ask for.)
		if (wanted === 0 && !listedSeasons.some((s) => s.number === 0)) {
			seasonEps = [];
			loadingEps = false;
			return;
		}
		loadingEps = true;
		if (list) {
			playerSeason(list, wanted)
				.then((eps) => {
					if (season === wanted) seasonEps = eps;
				})
				.finally(() => {
					if (season === wanted) loadingEps = false;
				});
			return;
		}
		const params = new URLSearchParams({ show: String(show.showId), season: String(wanted), title: data.progressTitle });
		askOnce(`/api/tv/season?${params}`, { keepFor: A_WHILE })
			.then((response) => response.json())
			.then((result) => {
				if (season === wanted) seasonEps = ((result.episodes ?? []) as SeasonEpisode[]).map((ep) => (missing ? { ...ep, missing } : ep));
			})
			.catch(() => {
				if (season === wanted) seasonEps = [];
			})
			.finally(() => {
				if (season === wanted) loadingEps = false;
			});
	});

	// Out from 06:00 UTC the day after its US air date (hasAired on the server): one airing
	// tonight isn't offered yet.
	const aired = (ep: SeasonEpisode) => !ep.airDate || Date.now() >= Date.parse(`${ep.airDate}T00:00:00Z`) + 30 * 60 * 60 * 1000;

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
		{#if page.data.homeLogos !== false && data.titleLogo}
			<img class="title-logo" src={data.titleLogo} alt={d.title} data-logo-wait use:readableLogo={{ src: data.titleLogo }} />
		{:else}
			<h1 data-no-translate>{d.title}</h1>
		{/if}
		{#if facts.length}<p class="facts">{facts.join(' · ')}</p>{/if}
		<FriendsSeen source={data.source} sourceId={data.id} title={d.title ?? ''} year={d.year} tv />
		{#if data.continuing?.progress}
			<p class="progress">
				<span class="bar"><span class="fill" style:width="{Math.max(3, data.continuing.progress * 100)}%"></span></span>
				{#if data.continuing.left}<span>{data.continuing.left} min left</span>{/if}
			</p>
		{/if}
		{#if data.type === 'movie' && playTitle && !d.unreleased}
			<MovieOptions item={{ title: playTitle, type: data.type, year: d.year, tmdb: data.source === 'tmdb' ? data.id : undefined }} {sources} {inCinemas} delay={1500} />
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
				<a
					bind:this={playButton}
					class="button primary"
					data-tv-item
					data-tv-autofocus
					href={playHref(playTitle, data.type, d.year, data.continuing?.season, data.continuing?.episode, false, data.source === 'tmdb' ? data.id : undefined)}
					onfocus={() => watchWarm.start({ title: playTitle, type: data.type, year: d.year, season: data.continuing?.season, episode: data.continuing?.episode, tmdb: data.source === 'tmdb' ? data.id : undefined })}
					onblur={watchWarm.stop}
				>
					<Icon name="play" filled />
					{resumeLabel}
				</a>
				<!-- Part-way through: this episode (or film) again from its start. Before, the only way was to drag the bar back once it had loaded. -->
				{#if data.continuing && !data.continuing.newEpisode && data.continuing.progress > 0}
					<a
						class="button"
						data-tv-item
						href={playHref(playTitle, data.type, d.year, data.continuing.season, data.continuing.episode, true)}
						onfocus={() => watchWarm.start({ title: playTitle, type: data.type, year: d.year, season: data.continuing?.season, episode: data.continuing?.episode })}
						onblur={watchWarm.stop}>Start over</a
					>
				{/if}
				{#if data.continuing && data.type === 'tv'}
					<a
						class="button"
						data-tv-item
						href={playHref(playTitle, data.type, d.year, 1, 1)}
						onfocus={() => watchWarm.start({ title: playTitle, type: data.type, year: d.year, season: 1, episode: 1 })}
						onblur={watchWarm.stop}>From S1E1</a
					>
				{/if}
			{/if}
			<button type="button" class="button" data-tv-item onclick={addToList} disabled={adding}>
				{inList ? '✓ My List' : adding ? 'Adding…' : '+ My List'}
			</button>
		</div>
	</div>

	{#if data.show && !d.unreleased}
		<section class="episodes" onfocusin={() => { down = true; lift = null; }}>
			{#if seasonsShown.length > 1}
				<div class="seasons" data-tv-row data-tv-strip>
					{#each seasonsShown as one (one.number)}
						<button type="button" class="chip" class:on={season === one.number} data-tv-item onclick={() => (season = one.number)}>
							{one.number === 0 ? (films.length ? 'Specials and Movies' : 'Specials') : `Season ${one.number}`}
						</button>
					{/each}
				</div>
			{:else}
				<h2>Episodes</h2>
			{/if}
			{#if seasonEps.length || (season === 0 && films.length)}
				<!-- Specials: the show's films first, then its own specials, in one row (a new one each tab). -->
				{#key season}
				<div class="eps" data-tv-row data-tv-strip>
					{#each season === 0 ? films : [] as film (film.id)}
						<a class="ep" data-tv-item href={playHref(film.title, 'movie', film.year)}>
							<span class="still">{#if film.backdrop ?? film.poster}<img class:poster={!film.backdrop} src={film.backdrop ?? film.poster} alt="" loading="lazy" />{/if}</span>
							<span class="ep-name" data-no-translate>{film.title}</span>
							<span class="ep-meta">{film.year ? `Movie · ${film.year}` : 'Movie'}</span>
						</a>
					{/each}
					{#each seasonEps as ep (ep.episode)}
						{#if aired(ep) && !ep.missing}
							<a
								class="ep"
								data-tv-item
								href={playHref(episodeTitle, 'tv', d.year, season, ep.episode)}
								onfocus={() => watchWarm.start({ title: episodeTitle, type: 'tv', year: d.year, season, episode: ep.episode })}
								onblur={watchWarm.stop}
							>
								<span class="still">
									{#if ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									{#if marks.has(ep.episode)}<span class="mark">{marks.get(ep.episode) === 'filler' ? 'Filler' : 'Recap'}</span>{/if}
									{#if ep.progress > 0}
										<span class="ep-bar"><span class="ep-fill" style:width="{Math.max(4, ep.progress * 100)}%"></span></span>
									{/if}
								</span>
								<span class="ep-name">{ep.episode}. {ep.name}</span>
								{#if ep.runtime}<span class="ep-meta">{ep.runtime}m</span>{/if}
							</a>
						{:else}
							<span class="ep later">
								<span class="still">
									{#if ep.missing && ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									<span class="airs">{ep.airDate && !aired(ep) ? airsText(ep.airDate) : 'Not available'}</span>
								</span>
								<span class="ep-name">{ep.episode}. {ep.name}</span>
							</span>
						{/if}
					{/each}
				</div>
				{/key}
			{:else if loadingEps && !(season === 0 && films.length)}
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
					<button type="button" class="more-tile" data-tv-item onclick={() => (moreExtra += 10)}><span class="tile-face">+</span><span>Show more</span></button>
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

	.shade {
		position: absolute;
		inset: 0;
		background:
			linear-gradient(90deg, var(--paper) 22%, color-mix(in srgb, var(--paper) 60%, transparent) 46%, transparent 82%),
			linear-gradient(0deg, var(--paper) 0%, color-mix(in srgb, var(--paper) 45%, transparent) 22%, transparent 50%);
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
		fill: currentColor;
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
