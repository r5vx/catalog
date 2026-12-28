<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { copyText } from '$lib/copyText.svelte';
	/**
	 * A show's episodes on a title's page (the computer's version of the TV's): pick a season,
	 * click an episode, and it plays. What there is to pick is worked out in episodeList.svelte.ts.
	 */
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { airsText } from '$lib/airs';
	import { extrasAfter, goesBetweenEpisodes, isSameFilm } from '$lib/inlineExtras';
	import { playHref } from '$lib/tv/tiles';
	import { warmWhenResting } from '$lib/watch';
	import { askOnce } from '$lib/askOnce';
	import { leftOf, roughly } from '$lib/episodeMarks';
	import { EpisodeList, type Film, type ShowStart } from '$lib/episodeList.svelte';
	import type { Place } from '$lib/progress';
	import { isUnnamed, numbered, tmdbList, tmdbSeason, type SeasonEpisode as Episode } from '$lib/seasonEpisodes';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import MoreButton from './MoreButton.svelte';
	import SeenAllOfIt from './SeenAllOfIt.svelte';

	let {
		source,
		sourceId,
		title,
		year = null,
		alt = null,
		onseasons,
		onposition,
		entryId = null,
		onreached,
		finishedEntry = null,
		onnotfinished
	}: {
		source: string;
		sourceId: string;
		/** The name it plays under (the library's, where it's in the library). */
		title: string;
		year?: number | null;
		/** Its other name, so where it was left off is found under either. */
		alt?: string | null;
		/** Told the player's own seasons when it numbers the show its own way (Bleach's 18), for the line under the name. */
		onseasons?: (seasons: { number: number }[]) => void;
		onposition?: (position: { season: number; episode: number } | undefined) => void;
		/** Its number in the library, when it's in there: ticking an episode further on than "reached" moves that up. */
		entryId?: number | null;
		onreached?: (season: number, episode: number) => void;
		/** The library entry's number, when it's marked finished and hasn't been asked "Seen all of it?" yet. */
		finishedEntry?: number | null;
		/** They answered "Not finished". */
		onnotfinished?: () => void;
	} = $props();

	const watchWarm = warmWhenResting(250);

	/** Shared by an ask still on its way (a remount), but the answer is never kept: `continuing` changes as episodes are watched. */
	const question = $derived(`/api/episodes?${new URLSearchParams({ source, id: sourceId, title, year: String(year ?? ''), alt: alt ?? '' })}`);
	const askStart = (): Promise<ShowStart | null> => askOnce(question).then((r) => (r.ok ? r.json() : null)).catch(() => null);
	let start = $state.raw<ShowStart | null>(null);
	$effect(() => {
		let stale = false;
		start = null;
		void askStart().then((answer) => {
			if (!stale) start = answer;
		});
		return () => (stale = true);
	});
	const list = new EpisodeList(() => start);
	$effect(() => {
		// Source links and a manual site check should follow the season shown here.
		const episode = list.continuing?.season === list.season ? list.continuing.episode : 1;
		onposition?.(list.show && list.season >= 0 ? { season: list.season, episode } : undefined);
	});
	$effect(() => {
		const seasons = list.playerList?.seasons ?? [];
		untrack(() => onseasons?.(seasons));
	});

	let row: HTMLElement | undefined = $state();
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	/* The show's own specials, for those that go between its episodes. */
	let specials = $state<Episode[]>([]);
	let nextSeasonStart = $state<string | null>(null);
	$effect(() => {
		const { show } = list;
		specials = [];
		if (!show?.seasons.some((s) => s.number === 0)) return;
		let stale = false;
		void tmdbSeason(show.showId, 0, untrack(() => start?.playTitle ?? '')).then((eps) => {
			if (!stale) specials = eps;
		});
		return () => (stale = true);
	});
	$effect(() => {
		const id = list.show?.showId;
		const wanted = list.season;
		nextSeasonStart = null;
		if (!id || wanted <= 0) return;
		const nextNum = list.seasons.find((s) => s.number > wanted)?.number;
		if (!nextNum) return;
		let stale = false;
		void tmdbList(id, nextNum).then((eps) => {
			if (!stale) nextSeasonStart = eps[0]?.airDate ?? null;
		});
		return () => (stale = true);
	});

	const extras = $derived(
		list.season > 0
			? extrasAfter(list.episodes, list.films, specials, { anime: list.anime, nextSeason: nextSeasonStart, nameOf: (ep) => ep.name })
			: undefined
	);

	/**
	 * What's left of a show being watched: "12 episodes left · about 9 h". The season being watched
	 * is the one shown at first and the last one is asked for; both stay known when another is opened.
	 */
	let known = $state.raw<Map<number, Episode[]>>(new Map());
	$effect(() => {
		void list.show;
		void list.playerList;
		known = new Map();
	});
	$effect(() => {
		const { season, episodes } = list;
		if (list.loading || !episodes.length || season < 1) return;
		untrack(() => (known = new Map(known).set(season, episodes)));
	});
	const lastSeason = $derived(list.listed.filter((s) => s.number > 0).at(-1)?.number ?? 0);
	$effect(() => {
		const last = lastSeason;
		const at = list.continuing;
		// (Only once there's a place in it, and its own season is here.)
		if (!list.show || !at || at.season < 1 || last < 1 || !known.has(at.season) || known.has(last)) return;
		let stale = false;
		void list.seasonOf(last).then((eps) => {
			if (!stale) known = new Map(known).set(last, eps);
		});
		return () => (stale = true);
	});
	const leftNow = $derived(list.continuing && list.continuing.season > 0 && !finishedEntry ? leftOf(list.continuing, list.listed, known) : null);
	// Keep the line steady while another season's episodes load (it used to blink away on every season click), and while the
	// list is put together anew because the sources' own came.
	let heldLeft = $state<{ episodes: number; minutes: number | null } | null>(null);
	$effect(() => {
		if (leftNow) heldLeft = leftNow;
		else if (!start || (!list.loading && !list.continuing)) heldLeft = null;
	});
	const countable = $derived(!list.continuing || (known.has(list.continuing.season) && known.has(lastSeason)));
	const left = $derived(leftNow ?? (list.loading || (!countable && !finishedEntry) ? heldLeft : null));

	// The episode being watched, scrolled into view along the row (once it's there, not as episodes are ticked).
	$effect(() => {
		const at = untrack(() => list.continuing);
		if (!row || !list.episodes.length || !at || at.season !== list.season) return;
		const card = row.querySelector<HTMLElement>(`[data-episode="${at.episode}"]`);
		if (card) row.scrollLeft = card.offsetLeft - row.offsetLeft - 8;
	});

	const isNext = (ep: Episode) => list.continuing?.season === list.season && list.continuing.episode === ep.episode && !list.continuing.done;

	function scrollBy(direction: number) {
		if (row) row.scrollBy({ left: direction * row.clientWidth * 0.8, behavior: 'smooth' });
	}

	/** Ticks episodes on or off, then sees where the show goes on from now, for "Up next" and what's left. */
	async function mark(places: Place[], watched: boolean) {
		const asked = question;
		const saved = await list.mark(places, watched, entryId, specials);
		if (!saved || asked !== question) return;
		if (saved.reached) onreached?.(saved.reached.season, saved.reached.episode);
		const now = await askStart();
		if (now && asked === question) start = now;
	}

	/* "Seen all of it?": its movies and specials nobody has ticked off yet. */
	let answered = $state(false);
	const unseenFilms = $derived(finishedEntry ? list.films.filter((f) => !f.watched && (!f.date || Date.parse(f.date) < Date.now())) : []);
	const unseenSpecials = $derived(
		finishedEntry
			? specials.filter(
					(sp) =>
						sp.airDate && list.aired(sp) && sp.progress < 0.8 &&
						// (Other shows' specials are mostly about the show: only ones as long as an episode.)
						goesBetweenEpisodes(sp, true) && (list.anime || (sp.runtime ?? 0) >= 20) &&
						!list.allFilms.some((f) => isSameFilm(sp, f))
				)
			: []
	);
	async function answerSeen(seen: string[], finished: boolean): Promise<boolean> {
		const films = unseenFilms.filter((f) => seen.includes(`film-${f.id}`));
		const eps = unseenSpecials.filter((sp) => seen.includes(`sp-${sp.episode}`)).map((sp) => sp.episode);
		const ok = await fetch('/api/entries/extras', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: finishedEntry, specials: eps, films: films.map(({ id, title, year }) => ({ id, title, year })) })
		})
			.then((r) => r.ok)
			.catch(() => false);
		if (!ok) return false;
		answered = true;
		// Their ticks show at once.
		const ids = films.map((f) => f.id);
		list.allFilms = list.allFilms.map((f) => (ids.includes(f.id) ? { ...f, watched: true } : f));
		const tick = (ep: Episode) => (eps.includes(ep.episode) ? { ...ep, progress: 1 } : ep);
		specials = specials.map(tick);
		if (list.season === 0) list.episodes = list.episodes.map(tick);
		if (!finished) onnotfinished?.();
		return true;
	}

	const filmHref = (film: Film) => playHref(film.title, 'movie', film.year, undefined, undefined, false, `movie:${film.id}`);
	const playYear = $derived(start?.playYear || null);
	const episodeHref = (s: number, e: number) => playHref(list.title, 'tv', playYear, s, e, false, list.tmdb);

	function filmMenu(event: MouseEvent, film: Film) {
		const href = filmHref(film);
		menuItems = [
			{ label: `Play ${film.title}`, run: () => void goto(href) },
			'-',
			...(film.completed ? [] : [{ label: film.watched ? 'Mark as not watched' : 'Mark as watched', run: () => void list.markFilm(film, !film.watched) }, '-' as const]),
			{ label: 'View details', run: () => void goto(`/title/tmdb/${encodeURIComponent(`movie:${film.id}`)}`) }
		];
		at = menuAt(event, menuItems.length);
	}

	/** `of`: its season. A special shown between a season's episodes is one of season 0. */
	function episodeMenu(event: MouseEvent, ep: Episode, of = list.season) {
		const place = { season: of, episode: ep.episode };
		const href = episodeHref(of, ep.episode);
		menuItems = [
			{ label: of || isUnnamed(ep.name) ? `Play episode ${ep.episode}` : `Play ${ep.name}`, run: () => void goto(href) },
			'-',
			ep.progress >= 0.9 ? { label: 'Mark as not watched', run: () => void mark([place], false) } : { label: 'Mark as watched', run: () => void mark([place], true) },
			...(of === list.season ? [{ label: 'Mark watched up to here', run: () => void mark(list.upTo(ep.episode), true) }] : []),
			'-',
			{ label: 'Copy link', run: () => void copyText(new URL(href, location.origin).href) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>

{#if list.show}
	{@const { season, episodes, films } = list}
	<section class="episodes">
		<div class="head">
			<h2 class="label">Episodes</h2>
			{#if left}
				<p class="left">
					<span>{left.episodes === 1 ? '1 episode left' : `${left.episodes.toLocaleString()} episodes left`}</span>
					{#if left.minutes}<span>about {roughly(left.minutes)}</span>{/if}
				</p>
			{/if}
			{#if episodes.length + (season === 0 ? films.length : 0) > 4}
				<span class="arrows">
					<button type="button" class="arrow" aria-label="Earlier episodes" onclick={() => scrollBy(-1)}>
						<Icon name="chevron-left" />
					</button>
					<button type="button" class="arrow" aria-label="Later episodes" onclick={() => scrollBy(1)}>
						<Icon name="chevron-right" />
					</button>
				</span>
			{/if}
		</div>

		{#if finishedEntry && !answered && (unseenFilms.length || unseenSpecials.length)}
			<SeenAllOfIt
				movies={unseenFilms.map((f) => ({ key: `film-${f.id}`, name: f.title, year: String(f.year ?? '') }))}
				specials={unseenSpecials.map((sp) => ({ key: `sp-${sp.episode}`, name: sp.name, year: sp.airDate?.slice(0, 4) ?? '' }))}
				onanswer={answerSeen}
			/>
		{/if}

		{#if list.seasons.length > 1}
			<div class="seasons">
				{#each list.seasons as one (one.number)}
					<button type="button" class="chip" class:on={season === one.number} onclick={() => list.pick(one.number)}>
						{one.number === 0 ? (films.length ? 'Specials and Movies' : 'Specials') : `Season ${one.number}`}
					</button>
				{/each}
			</div>
		{/if}

		{#if episodes.length || (season === 0 && films.length)}
			<!-- Specials: the show's films first, then its own specials, in one row. A new row for each
			     tab: scroll snapping kept the old tab's first episode in view, past all the films. -->
			{#key season}
			<ul class="row" bind:this={row}>
				{#each season === 0 ? films : [] as film (film.id)}
					<li class="has-more">
						<a
							class="ep"
							href={filmHref(film)}
							title={film.overview || undefined}
							oncontextmenu={(event) => filmMenu(event, film)}
						>
							<span class="still">
								{#if film.backdrop ?? film.poster}<img class:poster={!film.backdrop} src={film.backdrop ?? film.poster} alt="" loading="lazy" />{/if}
								<span class="play" aria-hidden="true"><Icon name="play" filled /></span>
							</span>
							<span class="name" data-no-translate>{film.title}</span>
							<span class="meta">{film.year ? `Movie · ${film.year}` : 'Movie'}</span>
						</a>
						<MoreButton onopen={(event) => filmMenu(event, film)} />
					</li>
				{/each}
				{#each episodes as ep (ep.episode)}
					<li class="has-more" data-episode={ep.episode}>
						{#if list.canPlay(ep)}
							<a
								class="ep"
								class:next={isNext(ep)}
								href={episodeHref(season, ep.episode)}
								title={ep.overview ?? undefined}
								oncontextmenu={(event) => episodeMenu(event, ep)}
								onpointerenter={() => watchWarm.start({ title: list.title, type: 'tv', year: playYear, season, episode: ep.episode, tmdb: list.tmdb })}
								onpointerleave={watchWarm.stop}
							>
								<span class="still">
									{#if ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									{#if list.marks.has(ep.episode)}<span class="mark">{list.marks.get(ep.episode) === 'filler' ? 'Filler' : 'Recap'}</span>{/if}
									<span class="play" aria-hidden="true"><Icon name="play" filled /></span>
									{#if ep.progress > 0}
										<span class="bar"><span class="fill" style:width="{Math.max(4, ep.progress * 100)}%"></span></span>
									{/if}
								</span>
								<span class="name">{numbered(ep)}</span>
								{#if isNext(ep)}
									<span class="meta next-label">Up next</span>
								{:else if ep.runtime}
									<span class="meta">{ep.runtime} min</span>
								{/if}
							</a>
							<MoreButton onopen={(event) => episodeMenu(event, ep)} />
						{:else}
							<span class="ep later">
								<span class="still">
									{#if ep.missing && ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									<span class="airs">{ep.airDate && !list.aired(ep) ? airsText(ep.airDate) : 'Not available'}</span>
								</span>
								<span class="name">{numbered(ep)}</span>
							</span>
						{/if}
					</li>
					{#each extras?.get(ep.episode) ?? [] as extra (extra.key)}
						<li class="extra-li has-more">
							{#if extra.kind === 'Movie'}
								<a
									class="ep extra-card"
									href={filmHref(extra.film)}
									title={extra.film.overview || undefined}
									oncontextmenu={(event) => filmMenu(event, extra.film)}
								>
									<span class="still extra-still">
										{#if extra.film.backdrop ?? extra.film.poster}<img class:poster={!extra.film.backdrop} src={extra.film.backdrop ?? extra.film.poster} alt="" loading="lazy" />{/if}
										<span class="extra-badge">Movie</span>
										<span class="play" aria-hidden="true"><Icon name="play" filled /></span>
										{#if extra.film.watched}
											<span class="bar"><span class="fill" style:width="100%"></span></span>
										{/if}
									</span>
									<span class="name" data-no-translate>{extra.film.title}</span>
									<span class="meta extra-meta">Movie · {extra.year}</span>
								</a>
								<MoreButton onopen={(event) => filmMenu(event, extra.film)} />
							{:else if list.notThere(extra.ep)}
								<span class="ep later">
									<span class="still extra-still">
										{#if extra.ep.still}<img src={extra.ep.still} alt="" loading="lazy" />{/if}
										<span class="extra-badge">Special</span>
										<span class="airs">Not available</span>
									</span>
									<span class="name" data-no-translate>{extra.ep.name}</span>
									<span class="meta extra-meta">OVA / Special · {extra.year}</span>
								</span>
							{:else}
								<a
									class="ep extra-card"
									href={episodeHref(0, extra.ep.episode)}
									title={extra.ep.overview ?? undefined}
									oncontextmenu={(event) => episodeMenu(event, extra.ep, 0)}
								>
									<span class="still extra-still">
										{#if extra.ep.still}<img src={extra.ep.still} alt="" loading="lazy" />{/if}
										<span class="extra-badge">Special</span>
										<span class="play" aria-hidden="true"><Icon name="play" filled /></span>
										{#if extra.ep.progress > 0}
											<span class="bar"><span class="fill" style:width="{Math.max(4, extra.ep.progress * 100)}%"></span></span>
										{/if}
									</span>
									<span class="name" data-no-translate={isUnnamed(extra.ep.name) ? undefined : ''}>{extra.ep.name}</span>
									<span class="meta extra-meta">OVA / Special · {extra.year}</span>
								</a>
								<MoreButton onopen={(event) => episodeMenu(event, extra.ep, 0)} />
							{/if}
						</li>
					{/each}
				{/each}
			</ul>
			{/key}
		{:else if list.loading && !(season === 0 && films.length)}
			<p class="note faint">Loading episodes…</p>
		{/if}
	</section>
{/if}

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin: 0 0 10px;
	}
	.label {
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0;
	}
	.left {
		display: flex;
		flex-wrap: wrap;
		gap: 0 12px;
		margin: 0 auto 0 14px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}
	.arrows {
		display: flex;
		gap: 6px;
	}
	.arrow {
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
		display: grid;
		place-items: center;
		cursor: pointer;
		padding: 0;
	}
	.arrow:hover {
		border-color: var(--accent);
		color: var(--ink);
	}
	.arrow :global(svg) {
		width: 16px;
		height: 16px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* Seasons: a long-running show's many seasons wrap onto more lines. */
	.seasons {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0 0 12px;
	}
	.extra-still {
		border: 1.5px solid color-mix(in srgb, var(--accent) 68%, transparent);
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 18%, transparent);
	}
	.extra-badge {
		position: absolute;
		top: 7px;
		left: 7px;
		z-index: 2;
		padding: 2px 7px;
		border-radius: 5px;
		background: color-mix(in srgb, var(--accent) 88%, #000);
		color: #fff;
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
	}
	/* Filler or a recap: plainer than a film's badge, it's there to be passed over. */
	.mark {
		position: absolute;
		top: 7px;
		left: 7px;
		z-index: 2;
		padding: 2px 7px;
		border-radius: 5px;
		background: rgb(0 0 0 / 74%);
		color: #fff;
		font-size: var(--text-2xs);
		font-weight: 600;
	}
	.extra-meta {
		color: var(--accent);
		font-weight: 600;
	}
	.chip {
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
		border-radius: 999px;
		padding: 4px 12px;
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--rule-firm);
		color: var(--ink);
	}
	.chip.on {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
	}

	/* One row of episodes that scrolls along, so a long season doesn't make the page longer. */
	.row {
		list-style: none;
		margin: 0;
		padding: 0 0 6px;
		display: flex;
		gap: 14px;
		overflow-x: auto;
		scroll-snap-type: x proximity;
		/* (A tab's new cards put in front kept an old card in view: Specials opened scrolled to its end.) */
		overflow-anchor: none;
	}
	li {
		position: relative;
		flex: 0 0 220px;
		scroll-snap-align: start;
	}
	.ep {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.still {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 16 / 9;
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		transition: border-color 0.14s ease;
	}
	.still img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	/* A film with only a poster: the upper part of it, where the faces are. */
	.still img.poster {
		object-position: center 22%;
	}
	a.ep:hover .still,
	a.ep:focus-visible .still,
	.ep.next .still {
		border-color: var(--accent);
	}
	.play {
		position: relative;
		width: 38px;
		height: 38px;
		border-radius: 50%;
		background: rgb(0 0 0 / 55%);
		display: grid;
		place-items: center;
		opacity: 0;
		pointer-events: none;
		transition: opacity 0.14s ease;
	}
	.play :global(svg) {
		width: 18px;
		height: 18px;
		fill: #fff;
	}
	a.ep:hover .play,
	a.ep:focus-visible .play {
		opacity: 1;
	}
	.bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 4px;
		background: rgb(0 0 0 / 45%);
	}
	.fill {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	.name {
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.meta {
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}
	.next-label {
		color: var(--accent);
		font-weight: 600;
	}
	.later {
		opacity: 0.55;
	}
	.airs {
		font-size: var(--text-xs);
		color: var(--ink-soft);
		padding: 0 10px;
		text-align: center;
	}
	/* Over its picture, when there is one. */
	.still img ~ .airs {
		position: relative;
		padding: 3px 10px;
		border-radius: 999px;
		background: rgb(0 0 0 / 72%);
		color: #fff;
	}
	.note {
		font-size: var(--text-sm);
		margin: 0;
	}
</style>
