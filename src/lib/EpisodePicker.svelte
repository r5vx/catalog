<script lang="ts">
	/**
	 * A show's episodes on a title's page (the computer's version of the TV's): pick a season,
	 * click an episode, and it plays. The same lists as the TV: TMDB's seasons, or the player's
	 * own numbering when it has its own (Bleach is 2 seasons on TMDB, 18 in the player).
	 */
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { airsText } from '$lib/airs';
	import { goesBetweenEpisodes, inlineFilmDate } from '$lib/inlineExtras';
	import { playHref } from '$lib/tv/tiles';
	import { warmWhenResting } from '$lib/watch';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';

	let {
		source,
		sourceId,
		title,
		year = null,
		alt = null,
		onseasons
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
	} = $props();

	const watchWarm = warmWhenResting(250);

	type Episode = {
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
	type PlayerList = {
		title: string;
		retryIn?: number;
		seasons: { number: number; count: number }[];
		episodes: { season: number; episode: number; available: boolean; airDate: string | null }[];
	};
	type Show = { showId: number; seasons: { number: number; name: string; count: number }[]; season: number };

	let show = $state<Show | null>(null);
	let playTitle = $state('');
	let playYear = $state('');
	let continuing = $state<{ season: number; episode: number } | null>(null);
	let playerList = $state<PlayerList | null>(null);
	/** -1 until known (0 is Specials: "!season" left Specials unclickable, Doraemon 2026-12-06). */
	let season = $state(-1);
	/** A tab was clicked: the player's own list, arriving after, leaves it on that one. */
	let picked = false;
	let episodes = $state<Episode[]>([]);
	let loading = $state(false);
	/**
	 * TMDB has the show as one long season and the player's own list isn't known yet: its seasons
	 * are waited for (8 s at most) rather than showing 60 episodes in a row that then turn into three
	 * seasons (The Apothecary Diaries, 2026-11-16).
	 */
	let holding = $state(false);
	let row: HTMLElement | undefined = $state();
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	/*
	 * The show's films, at the front of its Specials tab (owner, 2026-12-06: "all the movies / ovas
	 * for an anime to be in the anime's specials tab"); Browse leaves them out of its anime shelves.
	 * Each plays as a film; right-click opens its own page.
	 */
	type Film = { id: number; title: string; year: number | null; date?: string; backdrop: string | null; overview: string; watched?: boolean };
	let films = $state<Film[]>([]);
	/** An anime: its OVAs go between its episodes. */
	let anime = $state(false);
	let specials = $state<Episode[]>([]);
	let nextSeasonStart = $state<string | null>(null);
	$effect(() => {
		const id = show?.showId;
		films = [];
		anime = false;
		specials = [];
		if (!id) return;
		let stale = false;
		fetch(`/api/tv/films?show=${id}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((found: { anime: boolean; films: Film[] } | null) => {
				if (stale || !found) return;
				films = found.films;
				anime = found.anime;
			})
			.catch(() => {});
		if (show?.seasons.some((s) => s.number === 0)) {
			fetch(`/api/tv/season?${new URLSearchParams({ show: String(id), season: '0', title: untrack(() => playTitle) })}`)
				.then((r) => (r.ok ? r.json() : null))
				.then((answer: { episodes?: Episode[] } | null) => {
					if (!stale) specials = answer?.episodes ?? [];
				})
				.catch(() => {});
		}
		return () => (stale = true);
	});
	$effect(() => {
		const id = show?.showId;
		const wanted = season;
		nextSeasonStart = null;
		if (!id || wanted <= 0) return;
		const nextNum = seasons.find((s) => s.number > wanted)?.number;
		if (!nextNum) return;
		let stale = false;
		fetch(`/api/tv/season?${new URLSearchParams({ show: String(id), season: String(nextNum) })}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer: { episodes?: Episode[] } | null) => {
				if (!stale) nextSeasonStart = answer?.episodes?.[0]?.airDate ?? null;
			})
			.catch(() => {});
		return () => (stale = true);
	});

	type InlineExtra =
		| { key: string; kind: 'Movie'; sortDate: string; yearLabel: string; film: Film }
		| { key: string; kind: 'OVA'; sortDate: string; yearLabel: string; ep: Episode };

	const extrasAfterMap = $derived.by((): Map<number, InlineExtra[]> => {
		const map = new Map<number, InlineExtra[]>();
		if (season <= 0 || !episodes.length) return map;
		const dated = episodes.filter((e) => e.airDate);
		if (!dated.length) return map;
		const seasonStart = dated[0].airDate!;
		const seasonEnd = dated[dated.length - 1].airDate!;
		const upperMs = nextSeasonStart
			? Date.parse(`${nextSeasonStart}T00:00:00Z`)
			: Date.parse(`${seasonEnd}T00:00:00Z`) + 3 * 365 * 86_400_000;
		const startMs = Date.parse(`${seasonStart}T00:00:00Z`);
		if (!Number.isFinite(startMs) || !Number.isFinite(upperMs)) return map;

		const lastEp = episodes[episodes.length - 1].episode;
		const placeDate = (dateStr: string): number | null => {
			const ms = Date.parse(`${dateStr}T00:00:00Z`);
			if (!Number.isFinite(ms) || ms < startMs || ms >= upperMs) return null;
			let after = dated[0].episode;
			let afterMs = startMs;
			for (const ep of dated) {
				const ems = Date.parse(`${ep.airDate!}T00:00:00Z`);
				if (ems <= ms) {
					after = ep.episode;
					afterMs = ems;
				}
			}
			// Guard against missing/gapped TMDB dates on long-running shows (e.g. Doraemon):
			// mid-season placement must sit within 120 days of that episode's air date; only
			// post-finale placement (between seasons) spans up to the next season / 3 years.
			if (after !== lastEp && ms - afterMs > 120 * 86_400_000) return null;
			return after;
		};

		const push = (after: number, item: InlineExtra) => {
			const list = map.get(after) ?? [];
			list.push(item);
			map.set(after, list);
		};

		for (const f of films) {
			const date = inlineFilmDate(f);
			if (!date) continue;
			const after = placeDate(date);
			if (after == null) continue;
			push(after, { key: `film-${f.id}`, kind: 'Movie', sortDate: date, yearLabel: date.slice(0, 4), film: f });
		}
		for (const sp of specials) {
			if (!sp.airDate || !goesBetweenEpisodes(sp, anime)) continue;
			const after = placeDate(sp.airDate);
			if (after == null) continue;
			push(after, { key: `sp-${sp.episode}`, kind: 'OVA', sortDate: sp.airDate, yearLabel: sp.airDate.slice(0, 4), ep: sp });
		}
		for (const list of map.values()) {
			list.sort((a, b) => a.sortDate.localeCompare(b.sortDate));
		}
		return map;
	});

	// The show's seasons, then (a second later, as on the TV) the player's own list.
	$effect(() => {
		const params = new URLSearchParams({ source, id: sourceId, title, year: String(year ?? ''), alt: alt ?? '' });
		let stale = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let holdTimer: ReturnType<typeof setTimeout> | undefined;
		show = null;
		playerList = null;
		untrack(() => onseasons?.([]));
		episodes = [];
		holding = false;
		picked = false;

		const useList = (list: PlayerList | null, base: Show) => {
			if (stale) return;
			if (list && !list.retryIn) holding = false;
			if (!list?.seasons?.length) return;
			holding = false;
			const same =
				list.seasons.length === base.seasons.length &&
				list.seasons.every((s, i) => s.number === base.seasons[i].number && Math.abs(s.count - base.seasons[i].count) <= 2);
			if (same) return;
			playerList = list;
			onseasons?.(list.seasons);
			// (Specials stay a tab whatever the list has: see tmdbSpecials.)
			const now = untrack(() => season);
			if (picked && (now === 0 || list.seasons.some((s) => s.number === now))) return;
			// (-1, not 0, when nothing's being watched: 0 is Specials.)
			const resumeSeason = untrack(() => continuing?.season ?? -1);
			// The season being watched, as the player numbers it (Bleach's season 6 isn't on TMDB).
			if (list.seasons.some((s) => s.number === resumeSeason)) season = resumeSeason;
			else if (now !== 0 && !list.seasons.some((s) => s.number === now)) season = list.seasons[0].number;
		};

		fetch(`/api/episodes?${params}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				if (stale || !answer?.show) return;
				const base: Show = answer.show;
				playTitle = answer.playTitle;
				playYear = answer.playYear;
				continuing = answer.continuing;
				const regular = base.seasons.filter((s) => s.number > 0);
				holding = regular.length === 1 && regular[0].count > 30 && !answer.keptList?.seasons?.length;
				if (holding) holdTimer = setTimeout(() => (holding = false), 8000);
				show = base;
				season = base.season;
				useList(answer.keptList, base);
				let tries = 0;
				const ask = async () => {
					const list: PlayerList | null = await fetch(`/api/tv/player-episodes?${new URLSearchParams({ title: answer.playTitle, year: answer.playYear })}`)
						.then((r) => (r.ok ? r.json() : null))
						.catch(() => null);
					if (stale) return;
					if (list?.retryIn && ++tries <= 4) timer = setTimeout(ask, Math.min(60, Math.max(5, list.retryIn)) * 1000);
					useList(list, base);
				};
				timer = setTimeout(ask, holding ? 0 : 1000);
			})
			.catch(() => {});
		return () => {
			stale = true;
			clearTimeout(timer);
			clearTimeout(holdTimer);
		};
	});

	/**
	 * TMDB's Specials (OVAs, extras) when the player's own list has none of them: still a tab, and
	 * marked Not available once that list is complete. The tab used to go as soon as the list
	 * arrived, a second after the page opened (Genshiken's OVAs, 2026-12-12).
	 */
	const tmdbSpecials = $derived(playerList && !playerList.seasons.some((s) => s.number === 0) ? show?.seasons.find((s) => s.number === 0) : undefined);
	const noSpecialsToPlay = $derived(Boolean(tmdbSpecials && !playerList?.retryIn));
	const listed = $derived(playerList ? [...playerList.seasons, ...(tmdbSpecials ? [tmdbSpecials] : [])] : (show?.seasons ?? []));
	/** A show with films but no specials of its own still gets a Specials tab, for them. */
	const seasons = $derived(films.length && !listed.some((s) => s.number === 0) ? [...listed, { number: 0, count: 0 }] : listed);
	const episodeTitle = $derived(playerList?.title ?? playTitle);

	/** A season of the player's own list: its names as the player shows them, and how far through each. */
	async function playerSeason(list: PlayerList, wanted: number): Promise<Episode[]> {
		const eps = list.episodes.filter((e) => e.season === wanted);
		let before = 0;
		for (const s of list.seasons) if (s.number < wanted) before += s.count;
		const names: Record<number, string> = await fetch(
			`/api/watch/episode-names?${new URLSearchParams({ title: list.title, season: String(wanted), before: String(before), count: String(eps.length) })}`
		)
			.then((r) => (r.ok ? r.json() : {}))
			.catch(() => ({}));
		const watched: { season: number; episode: number; pct: number }[] = await fetch(
			`/api/watch/progress?${new URLSearchParams({ title: list.title, type: 'tv', episodes: '1' })}`
		)
			.then((r) => (r.ok ? r.json() : []))
			.catch(() => []);
		// TMDB's pictures: from its season of the same number and near the same length, or, where
		// TMDB has the whole show as one long season (Re:Zero's 85), counted on from the seasons before.
		const base = untrack(() => show);
		const same = base?.seasons.find((s) => s.number === wanted && Math.abs(s.count - eps.length) <= 2);
		// (Specials don't count: The Apothecary Diaries is TMDB's one season of 60 plus 57 specials, and
		// had no pictures at all.)
		const regular = base?.seasons.filter((s) => s.number > 0) ?? [];
		// (Never for Specials: Doraemon's specials took the pictures, lengths and places of season 1's
		// first episodes, TMDB having the show as one season of 1,553, 2026-12-06.)
		const whole = !same && wanted > 0 && regular.length === 1 && regular[0].count >= before + eps.length ? regular[0] : null;
		const from = same ?? whole;
		const tmdb: Episode[] = from
			? await fetch(`/api/tv/season?${new URLSearchParams({ show: String(base!.showId), season: String(from.number) })}`)
					.then((r) => (r.ok ? r.json() : null))
					.then((answer: { episodes?: Episode[] } | null) => answer?.episodes ?? [])
					.catch(() => [])
			: [];
		const offset = whole ? before : 0;
		const tmdbFor = (episode: number) => tmdb.find((t) => t.episode === episode + offset);
		const out: Episode[] = eps.map((e) => ({
			episode: e.episode,
			name: names[e.episode] ?? `Episode ${e.episode}`,
			still: tmdbFor(e.episode)?.still ?? null,
			airDate: tmdbFor(e.episode)?.airDate ?? e.airDate,
			runtime: tmdbFor(e.episode)?.runtime ?? null,
			overview: tmdbFor(e.episode)?.overview ?? null,
			progress: Math.min(1, watched.find((w) => w.season === wanted && w.episode === e.episode)?.pct ?? 0),
			missing: !e.available
		}));
		// On the latest regular season, append upcoming un-aired TMDB episodes (e.g. Apothecary Diaries
		// S3 where TMDB puts everything in Season 1) so "Coming out Dec 11" cards still appear.
		const maxRegular = Math.max(0, ...list.seasons.map((s) => s.number).filter((n) => n > 0));
		if (wanted > 0 && wanted === maxRegular && tmdb.length) {
			const maxLocal = out.reduce((m, e) => Math.max(m, e.episode), 0);
			const cutoff = Date.now() - 30 * 3600 * 1000;
			for (const t of tmdb) {
				const localEp = t.episode - offset;
				if (localEp <= maxLocal) continue;
				if (!t.airDate || Date.parse(`${t.airDate}T00:00:00Z`) < cutoff) continue;
				out.push({
					episode: localEp,
					name: t.name || `Episode ${localEp}`,
					still: t.still ?? null,
					airDate: t.airDate,
					runtime: t.runtime ?? null,
					overview: t.overview ?? null,
					progress: 0,
					missing: true
				});
			}
		}
		return out;
	}

	// The picked season's episodes.
	$effect(() => {
		const base = show;
		const wanted = season;
		const list = wanted === 0 && tmdbSpecials ? null : playerList;
		const missing = wanted === 0 && noSpecialsToPlay;
		if (!base || wanted < 0 || holding) return;
		// (Specials made only for the films: no episodes to ask for.)
		if (wanted === 0 && !listed.some((s) => s.number === 0)) {
			episodes = [];
			loading = false;
			return;
		}
		let stale = false;
		loading = true;
		const got = list
			? playerSeason(list, wanted)
			: fetch(`/api/tv/season?${new URLSearchParams({ show: String(base.showId), season: String(wanted), title: untrack(() => playTitle) })}`)
					.then((r) => r.json())
					.then((answer) => ((answer.episodes ?? []) as Episode[]).map((ep) => (missing ? { ...ep, missing } : ep)));
		got
			.then((eps) => {
				if (!stale) episodes = eps;
			})
			.catch(() => {
				if (!stale) episodes = [];
			})
			.finally(() => {
				if (!stale) loading = false;
			});
		return () => (stale = true);
	});

	// The episode being watched, scrolled into view along the row.
	$effect(() => {
		const at = continuing;
		if (!row || !episodes.length || !at || at.season !== season) return;
		const card = row.querySelector<HTMLElement>(`[data-episode="${at.episode}"]`);
		if (card) row.scrollLeft = card.offsetLeft - row.offsetLeft - 8;
	});

	// Out from 06:00 UTC the day after its US air date (hasAired on the server).
	const aired = (ep: Episode) => !ep.airDate || Date.now() >= Date.parse(`${ep.airDate}T00:00:00Z`) + 30 * 60 * 60 * 1000;
	const isNext = (ep: Episode) => continuing?.season === season && continuing?.episode === ep.episode;

	function scrollBy(direction: number) {
		if (row) row.scrollBy({ left: direction * row.clientWidth * 0.8, behavior: 'smooth' });
	}

	async function toggleFilmWatched(film: Film, watched: boolean) {
		films = films.map((f) => (f.id === film.id ? { ...f, watched } : f));
		await fetch('/api/watch/progress', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				title: film.title,
				type: 'movie',
				watched,
				tmdbId: film.id,
				year: film.year ? String(film.year) : ''
			})
		}).catch(() => {});
	}

	function filmMenu(event: MouseEvent, film: Film) {
		const href = playHref(film.title, 'movie', film.year ? String(film.year) : null);
		menuItems = [
			{ label: `Play ${film.title}`, run: () => void goto(href) },
			'-',
			film.watched
				? { label: 'Mark as not watched', run: () => void toggleFilmWatched(film, false) }
				: { label: 'Mark as watched', run: () => void toggleFilmWatched(film, true) },
			'-',
			{ label: 'View details', run: () => void goto(`/title/tmdb/${encodeURIComponent(`movie:${film.id}`)}`) }
		];
		at = menuAt(event, menuItems.length);
	}

	function episodeMenu(event: MouseEvent, ep: Episode) {
		const href = playHref(episodeTitle, 'tv', playYear || null, season, ep.episode);
		menuItems = [
			{ label: `Play episode ${ep.episode}`, run: () => void goto(href) },
			'-',
			{ label: 'Copy link', run: () => void navigator.clipboard.writeText(new URL(href, location.origin).href).catch(() => {}) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>

{#if show}
	<section class="episodes">
		<div class="head">
			<h2 class="label">Episodes</h2>
			{#if episodes.length + (season === 0 ? films.length : 0) > 4}
				<span class="arrows">
					<button type="button" class="arrow" aria-label="Earlier episodes" onclick={() => scrollBy(-1)}>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
					</button>
					<button type="button" class="arrow" aria-label="Later episodes" onclick={() => scrollBy(1)}>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
					</button>
				</span>
			{/if}
		</div>

		{#if seasons.length > 1 && !holding}
			<div class="seasons">
				{#each seasons as one (one.number)}
					<button type="button" class="chip" class:on={season === one.number} onclick={() => { picked = true; season = one.number; }}>
						{one.number === 0 ? (films.length ? 'Specials and Movies' : 'Specials') : `Season ${one.number}`}
					</button>
				{/each}
			</div>
		{/if}

		{#if (episodes.length || (season === 0 && films.length)) && !holding}
			<!-- Specials: the show's films first, then its own specials, in one row. A new row for each
			     tab: scroll snapping kept the old tab's first episode in view, past all the films. -->
			{#key season}
			<ul class="row" bind:this={row}>
				{#each season === 0 ? films : [] as film (film.id)}
					<li>
						<a
							class="ep"
							href={playHref(film.title, 'movie', film.year ? String(film.year) : null)}
							title={film.overview || undefined}
							oncontextmenu={(event) => filmMenu(event, film)}
						>
							<span class="still">
								{#if film.backdrop}<img src={film.backdrop} alt="" loading="lazy" />{/if}
								<span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" /></svg></span>
							</span>
							<span class="name" data-no-translate>{film.title}</span>
							<span class="meta">{film.year ? `Movie · ${film.year}` : 'Movie'}</span>
						</a>
					</li>
				{/each}
				{#each episodes as ep (ep.episode)}
					<li data-episode={ep.episode}>
						{#if aired(ep) && !ep.missing}
							<a
								class="ep"
								class:next={isNext(ep)}
								href={playHref(episodeTitle, 'tv', playYear || null, season, ep.episode)}
								title={ep.overview ?? undefined}
								oncontextmenu={(event) => episodeMenu(event, ep)}
								onpointerenter={() => watchWarm.start({ title: episodeTitle, type: 'tv', year: playYear || null, season, episode: ep.episode })}
								onpointerleave={watchWarm.stop}
							>
								<span class="still">
									{#if ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									<span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" /></svg></span>
									{#if ep.progress > 0}
										<span class="bar"><span class="fill" style:width="{Math.max(4, ep.progress * 100)}%"></span></span>
									{/if}
								</span>
								<span class="name">{ep.episode}. {ep.name}</span>
								{#if isNext(ep)}
									<span class="meta next-label">Up next</span>
								{:else if ep.runtime}
									<span class="meta">{ep.runtime} min</span>
								{/if}
							</a>
						{:else}
							<span class="ep later">
								<span class="still">
									{#if ep.missing && ep.still}<img src={ep.still} alt="" loading="lazy" />{/if}
									<span class="airs">{ep.airDate && !aired(ep) ? airsText(ep.airDate) : 'Not available'}</span>
								</span>
								<span class="name">{ep.episode}. {ep.name}</span>
							</span>
						{/if}
					</li>
					{#each extrasAfterMap.get(ep.episode) ?? [] as extra (extra.key)}
						<li class="extra-li">
							{#if extra.kind === 'Movie'}
								<a
									class="ep extra-card"
									href={playHref(extra.film.title, 'movie', extra.film.year ? String(extra.film.year) : null)}
									title={extra.film.overview || undefined}
									oncontextmenu={(event) => filmMenu(event, extra.film)}
								>
									<span class="still extra-still">
										{#if extra.film.backdrop}<img src={extra.film.backdrop} alt="" loading="lazy" />{/if}
										<span class="extra-badge">Movie</span>
										<span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" /></svg></span>
										{#if extra.film.watched}
											<span class="bar"><span class="fill" style:width="100%"></span></span>
										{/if}
									</span>
									<span class="name" data-no-translate>{extra.film.title}</span>
									<span class="meta extra-meta">Movie · {extra.yearLabel}</span>
								</a>
							{:else if noSpecialsToPlay}
								<span class="ep later">
									<span class="still extra-still">
										{#if extra.ep.still}<img src={extra.ep.still} alt="" loading="lazy" />{/if}
										<span class="extra-badge">OVA</span>
										<span class="airs">Not available</span>
									</span>
									<span class="name" data-no-translate>{extra.ep.name}</span>
									<span class="meta extra-meta">OVA / Special · {extra.yearLabel}</span>
								</span>
							{:else}
								<a
									class="ep extra-card"
									href={playHref(episodeTitle, 'tv', playYear || null, 0, extra.ep.episode)}
									title={extra.ep.overview ?? undefined}
									oncontextmenu={(event) => episodeMenu(event, extra.ep)}
								>
									<span class="still extra-still">
										{#if extra.ep.still}<img src={extra.ep.still} alt="" loading="lazy" />{/if}
										<span class="extra-badge">OVA</span>
										<span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" /></svg></span>
									</span>
									<span class="name" data-no-translate>{extra.ep.name}</span>
									<span class="meta extra-meta">OVA / Special · {extra.yearLabel}</span>
								</a>
							{/if}
						</li>
					{/each}
				{/each}
			</ul>
			{/key}
		{:else if (loading || holding) && !(season === 0 && films.length)}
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
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0;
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
	.arrow svg {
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
		font-size: 0.66rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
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
		font-size: 0.82rem;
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
		transition: opacity 0.14s ease;
	}
	.play svg {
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
		font-size: 0.84rem;
		font-weight: 600;
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.meta {
		font-size: 0.75rem;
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
		font-size: 0.78rem;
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
		font-size: 0.85rem;
		margin: 0;
	}
</style>
