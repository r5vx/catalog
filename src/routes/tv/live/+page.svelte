<script lang="ts">
	/**
	 * Live TV on the TV (see /live). Along the top: On now, Your teams, Saved, each sport picked,
	 * Channels, Replays and Search. OK on a game plays it on its best channel (one click); the
	 * remote's menu button opens a box with its other channels, Save and its teams as favorites
	 * (on Recently watched: Remove, or Clear all).
	 * A channel plays straight away. Saving a channel is the star in the player. Back closes the
	 * box first.
	 */
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import GameArt from '$lib/GameArt.svelte';
	import Icon from '$lib/Icon.svelte';
	import LiveReplays from '$lib/LiveReplays.svelte';
	import TvKeyboard from '$lib/tv/TvKeyboard.svelte';
	import { countryByName } from '$lib/i18n/places';
	import {
		SPORTS,
		ESPORTS_GAMES,
		bestChannel,
		channelsBestFirst,
		countryRank,
		hasFavorite,
		inOrder,
		isOnNow,
		joinParts,
		replayHref,
		scoreText,
		sportLabel,
		watchHref,
		whenText,
		type LiveChannel,
		type LiveGame,
		type Sport
	} from '$lib/live';
	import { LiveTv, channelHas, gameHas } from '$lib/liveGuide.svelte';
	import { tvMenu, type TvAction } from '$lib/tv/ownMenu';
	import { startTvNav, tvFocus, tvSpot, type TvSpot } from '$lib/tvNav';

	type View = 'now' | 'recent' | 'teams' | 'saved' | 'channels' | 'replays' | 'search' | Sport;
	/** One in the list, or one saved or watched lately that isn't listed any more. */
	type Shown = { id: number; name: string } & Partial<LiveChannel>;

	const KEPT = 'catalog:tvLive';
	const MOST = 90;

	const live = new LiveTv();
	const guide = $derived(live.guide);
	const now = $derived(live.now);
	let view = $state<View>('now');
	let query = $state('');
	const typed = $derived(query.trim().length < 2 ? '' : query.trim());
	let open = $state<{ game: LiveGame; from: HTMLElement; spot: TvSpot | null } | null>(null);
	let sheet: HTMLDivElement | undefined = $state();

	// Where you were, kept for coming back from a channel (once it's been read back).
	let restored = false;
	$effect(() => {
		const at = JSON.stringify({ view, query });
		if (!restored) return;
		try {
			sessionStorage.setItem(KEPT, at);
		} catch {}
	});

	onMount(() => {
		try {
			const before: { view?: View; query?: string } = JSON.parse(sessionStorage.getItem(KEPT) ?? '{}');
			if (before.view) view = before.view;
			if (before.query) query = before.query;
		} catch {}
		restored = true;
		window.addEventListener('catalog:tv-menu-close', closeGame);
		window.addEventListener('catalog:tv-menu-close', closeSports);
		window.addEventListener('catalog:tv-menu', menuOnGame);
		void start();
		return () => {
			window.removeEventListener('catalog:tv-menu-close', closeGame);
			window.removeEventListener('catalog:tv-menu-close', closeSports);
			window.removeEventListener('catalog:tv-menu', menuOnGame);
		};
	});

	async function start() {
		const asked = live.load();
		// (What Live TV had last time shows at once: no wait for the highlight.)
		if (!guide) await asked;
		// The first time: which sports to show.
		if (guide?.sports === null) return openSports();
		// The chip that's picked (it moves once the sports are known). Back from a game, the highlight goes on
		// to the card it was played from (tvNav.ts).
		await tick();
		const chip = document.querySelector<HTMLElement>(`[data-view="${view}"]`);
		if (chip && !document.activeElement?.closest('.content')) tvFocus(chip);
	}

	/** A chip picked: it shows as picked, and the highlight goes to it (a mouse click left it on the last one). */
	function pick(next: View, event?: MouseEvent) {
		view = next;
		if (event?.currentTarget) tvFocus(event.currentTarget as HTMLElement);
	}

	// --- What each chip shows ---

	const isMine = (s: Sport) => !live.picked || live.picked.has(s);
	const fav = (g: LiveGame) => Number(hasFavorite(g, live.favorites));
	const sportOrder = (s: Sport) => SPORTS.findIndex((x) => x.key === s);
	const sportsWithGames = $derived(SPORTS.filter((s) => isMine(s.key) && guide?.games.some((g) => g.sport === s.key && live.isLocal(g))));

	const games = $derived.by((): LiveGame[] => {
		const all = guide?.games ?? [];
		if (view === 'now') return all.filter((g) => isOnNow(g, now) && ((isMine(g.sport) && live.isLocal(g)) || fav(g))).sort((a, b) => fav(b) - fav(a) || sportOrder(a.sport) - sportOrder(b.sport) || a.start - b.start);
		if (view === 'teams') return inOrder(all.filter(fav), live.favorites, now);
		if (view === 'saved') return guide?.savedGames ?? [];
		if (view === 'search') return typed ? all.filter((g) => gameHas(g, typed)).slice(0, 30) : [];
		return inOrder(all.filter((g) => g.sport === view && live.isLocal(g)), live.favorites, now);
	});

	const channels = $derived.by((): Shown[] => {
		const all = guide?.channels ?? [];
		if (view === 'saved') return [...(guide?.savedChannels ?? []), ...(guide?.recent ?? []).filter((c) => !live.isSavedChannel(c))].map(live.listed);
		if (view === 'search') return typed ? all.filter((c) => channelHas(c, typed)).slice(0, 30) : [];
		if (view !== 'channels') return [];
		return all
			.filter((c) => c.sports.length || live.showing.has(c.id))
			.sort(
				(a, b) =>
					Number(live.showing.has(b.id)) - Number(live.showing.has(a.id)) ||
					countryRank(a.country, guide?.homeCountry) - countryRank(b.country, guide?.homeCountry) ||
					a.name.localeCompare(b.name)
			);
	});

	// A view whose chip has gone (nothing watched lately, no favorite team any more, a sport's last game over): back to On now.
	$effect(() => {
		if (!guide) return;
		const gone =
			view === 'recent' ? !guide.recent.length && !guide.recentReplays.length
			: view === 'teams' ? !live.favorites.size
			: SPORTS.some((s) => s.key === view) && !sportsWithGames.some((s) => s.key === view);
		if (gone) view = 'now';
	});

	const heading = $derived(
		view === 'now' ? 'On now' : view === 'recent' ? 'Recently watched' : view === 'teams' ? 'Your teams' : view === 'saved' ? 'Saved for later' : view === 'channels' ? 'Channels' : view === 'replays' ? 'Replays' : view === 'search' ? 'Search' : sportLabel(view)
	);

	// --- A game's box, and ☰ ---

	/** One click: a game plays on its best channel. */
	function play(game: LiveGame) {
		const channel = bestChannel(game);
		if (channel) goto(watchHref(channel, game));
	}

	function watch(channel: { id: number; name: string }, game: LiveGame) {
		open = null;
		goto(watchHref(channel, game));
	}

	/** The remote's menu button on a game: its box (other channels, Save, its teams). */
	function menuOnGame() {
		const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-game]');
		const game = card ? games.find((g) => g.id === card.dataset.game) : null;
		if (card && game) openGame(game, card);
	}

	async function openGame(game: LiveGame, from: HTMLElement) {
		open = { game, from, spot: tvSpot(from) };
		await tick();
		tvFocus(sheet?.querySelector<HTMLElement>('[data-tv-item]') ?? null);
	}

	async function closeGame() {
		if (!open) return;
		const { from, spot } = open;
		open = null;
		await tick();
		if (from.isConnected) tvFocus(from);
		else startTvNav(document.querySelector<HTMLElement>('[data-tv-app]'), spot);
	}

	/** ☰ on something in Recently watched. */
	const recentMenu = (href: string, one: { id: number } | { replay: string }): TvAction[] => [
		{ label: 'Play', run: () => goto(href) },
		{ label: 'Remove from Recently watched', run: () => forget(one) },
		{ label: 'Clear Recently watched', run: () => forget('all') }
	];
	/** (null: not saved, so it stays.) */
	const forget = async (what: Parameters<typeof live.forget>[0]) => (await live.forget(what)) || null;
	function openRecentMenu(event: MouseEvent) {
		event.preventDefault();
		(event.currentTarget as HTMLElement).focus();
		window.dispatchEvent(new Event('catalog:tv-menu'));
	}

	// --- Which sports to show (asked the first time; "+" changes them; Search covers all) ---

	let pickingSports = $state(false);
	let choice = $state<Sport[]>([]);
	let sportsBox: HTMLDivElement | undefined = $state();
	const toggleSport = (key: Sport) => (choice = choice.includes(key) ? choice.filter((k) => k !== key) : [...choice, key]);

	async function openSports() {
		choice = [...(guide?.sports ?? [])];
		pickingSports = true;
		await tick();
		tvFocus(sportsBox?.querySelector<HTMLElement>('[data-tv-item]') ?? null);
	}

	async function closeSports() {
		if (!pickingSports) return;
		pickingSports = false;
		await tick();
		tvFocus(document.querySelector<HTMLElement>('[data-view="sports"]') ?? document.querySelector<HTMLElement>(`[data-view="${view}"]`));
	}

	function pickSports(list: Sport[]) {
		void live.pickSports(list);
		void closeSports();
	}

	// --- Replays ---

	let replaySport = $state<Sport | 'all'>('all');
	let replayGame = $state('');
	let replayCounts = $state.raw<Record<string, number>>({});
	let replayGames = $state.raw<Record<string, number>>({});
	const replayFilters = $derived(new URLSearchParams({
		sports: query.trim() ? '' : [...(live.picked ?? [])].join(','),
		sport: replaySport,
		game: replaySport === 'esports' ? replayGame : '',
		q: query.trim()
	}).toString());
	/** The Search view's replays: the whole archive, every sport, newest first. */
	const searchReplayFilters = $derived(new URLSearchParams({ sports: '', sport: 'all', game: '', q: typed }).toString());
	const replaySports = $derived(SPORTS.filter((s) => (isMine(s.key) && replayCounts[s.key]) || replaySport === s.key));
</script>

<svelte:head><title>Live TV · Catalog</title></svelte:head>

{#snippet gameCard(game: LiveGame)}
	{@const on = isOnNow(game, now)}
	<button type="button" class="game" class:on data-tv-item data-game={game.id} onclick={() => play(game)}>
		<span class="art"><GameArt art={game.art} sport={game.sport} poster={game.poster} score={game.score} /></span>
		<span class="when">
			{#if on}<span class="dot"></span>{/if}
			{#if game.score && game.score.state !== 'pre'}{scoreText(game.score)} · {game.score.detail}{:else}{whenText(game, now)}{/if}
			{#if fav(game) || live.isSaved(game)}<span class="saved-mark"><Icon name="star" size="1em" filled /></span>{/if}
		</span>
		<span class="title" data-no-translate={game.sport === 'tv' ? '' : undefined}>{game.title}</span>
		<span class="league">{joinParts([(view === 'now' || view === 'saved' || view === 'search') && sportLabel(game.sport), game.league])}</span>
	</button>
{/snippet}

{#snippet channelCard(channel: Shown, recent = false)}
	{@const showing = live.showing.get(channel.id)}
	<a class="channel" href={watchHref(channel, showing)} data-tv-item data-tv-menu={recent ? '' : undefined} {@attach recent && tvMenu(() => recentMenu(watchHref(channel, showing), { id: channel.id }))} data-tv-title={recent ? channel.name : undefined} oncontextmenu={recent ? openRecentMenu : undefined}>
		<span class="name" data-no-translate>{channel.name}</span>
		{#if showing}<span class="now" data-no-translate={showing.sport === 'tv' ? '' : undefined}><span class="dot"></span>{showing.title}</span>{:else if channel.country}<span class="country" data-no-translate>{countryByName(channel.country)}</span>{/if}
	</a>
{/snippet}

<div class="live" inert={!!open || pickingSports}>
	<div class="chips" data-tv-row data-tv-grid>
		<button type="button" class="chip" class:on={view === 'now'} data-view="now" data-tv-item data-tv-autofocus onclick={(e) => pick('now', e)}>On now</button>
		{#if guide?.recentReplays.length || guide?.recent.length}
			<button type="button" class="chip" class:on={view === 'recent'} data-view="recent" data-tv-item onclick={(e) => pick('recent', e)}>Recently watched</button>
		{/if}
		{#if live.favorites.size}
			<button type="button" class="chip" class:on={view === 'teams'} data-view="teams" data-tv-item onclick={(e) => pick('teams', e)}>Your teams</button>
		{/if}
		<button type="button" class="chip" class:on={view === 'saved'} data-view="saved" data-tv-item onclick={(e) => pick('saved', e)}>Saved for later</button>
		{#each sportsWithGames as s (s.key)}
			<button type="button" class="chip" class:on={view === s.key} data-view={s.key} data-tv-item onclick={(e) => pick(s.key, e)}>{s.label}</button>
		{/each}
		<button type="button" class="chip add" data-view="sports" data-tv-item aria-label="Change which sports show" onclick={openSports}><Icon name="plus" size="1em" inline /></button>
		{#if guide?.homeCountry}
			<button type="button" class="chip" class:on={live.allCountries} aria-pressed={live.allCountries} data-tv-item onclick={live.switchCountries}>Other countries</button>
		{/if}
		<button type="button" class="chip" class:on={view === 'channels'} data-view="channels" data-tv-item onclick={(e) => pick('channels', e)}>Channels</button>
		<button type="button" class="chip" class:on={view === 'replays'} data-view="replays" data-tv-item onclick={(e) => pick('replays', e)}>Replays</button>
		<button type="button" class="chip" class:on={view === 'search'} data-view="search" data-tv-item onclick={(e) => pick('search', e)}>Search</button>
	</div>

	<div class="content">
		{#if view === 'replays'}
			<h2>Replays</h2>
			<div class="chips strip" role="group" aria-label="Sport" data-tv-row data-tv-strip>
				<button type="button" class="chip" class:on={replaySport === 'all'} data-tv-item aria-pressed={replaySport === 'all'} onclick={() => { replaySport = 'all'; replayGame = ''; }}>All</button>
				{#each replaySports as s (s.key)}
					<button type="button" class="chip" class:on={replaySport === s.key} data-tv-item aria-pressed={replaySport === s.key} onclick={() => { replaySport = s.key; replayGame = ''; }}>
						{s.label}<span class="count">{replayCounts[s.key] ?? 0}</span>
					</button>
				{/each}
				<button type="button" class="chip add" data-tv-item aria-label="Change which sports show" onclick={openSports}><Icon name="plus" size="1em" inline /></button>
			</div>
			{#if replaySport === 'esports'}
				<div class="chips strip" role="group" aria-label="Esports game" data-tv-row data-tv-strip>
					<button type="button" class="chip" class:on={!replayGame} data-tv-item aria-pressed={!replayGame} onclick={() => (replayGame = '')}>All games</button>
					{#each ESPORTS_GAMES.filter((game) => replayGames[game] || replayGame === game) as game (game)}
						<button type="button" class="chip" class:on={replayGame === game} data-tv-item aria-pressed={replayGame === game} onclick={() => (replayGame = game)}>
							{game}<span class="count">{replayGames[game] ?? 0}</span>
						</button>
					{/each}
				</div>
			{/if}
			{#key replayFilters}
				<LiveReplays
					filters={replayFilters}
					counts={(counts) => (replayCounts = counts)}
					games={(games) => (replayGames = games)}
					search={(value) => (query = value)}
				/>
			{/key}
		{:else if !guide}
			<p class="empty">{live.failed ? "Live TV can't be reached right now." : 'Loading the schedule…'}</p>
		{:else if view === 'recent'}
			<h2>Recently watched</h2>
			{#if guide.recentReplays.length}
				<div class="grid" data-tv-row data-tv-grid>
					{#each guide.recentReplays as replay (replay.id)}
						<a class="game" href={replayHref(replay)} data-tv-item data-tv-menu="" {@attach tvMenu(() => recentMenu(replayHref(replay), { replay: replay.id }))} data-tv-title={replay.title} oncontextmenu={openRecentMenu}>
							<span class="art">
								<GameArt sport={replay.sport} poster={replay.poster} />
								{#if replay.duration > 0 && replay.currentTime > 0}
									<span class="watched-bar"><span style:width="{Math.min(100, (replay.currentTime / replay.duration) * 100)}%"></span></span>
								{/if}
							</span>
							<span class="title" data-no-translate>{replay.title}</span>
							<span class="league">{replay.duration > 0 && replay.currentTime / replay.duration < 0.95 ? `${Math.max(1, Math.round((replay.duration - replay.currentTime) / 60))} min left` : 'Watched'} · Replay</span>
						</a>
					{/each}
				</div>
			{/if}
			{#if guide.recent.length}
				<div class="grid" data-tv-row data-tv-grid>
					{#each guide.recent.map(live.listed) as channel (channel.id)}{@render channelCard(channel, true)}{/each}
				</div>
			{/if}
		{:else if view === 'search'}
			<div class="search">
				<div class="keys">
					<p class="typed" class:placeholder={!query}>{query || 'Teams, leagues, channels'}</p>
					<TvKeyboard bind:value={query} />
				</div>
				<div class="results">
					{#if !typed}
						<p class="empty">Type a team, a league or a channel.</p>
					{:else}
						{#if games.length}
							<div class="grid two" data-tv-row data-tv-grid>
								{#each games as game (game.id)}{@render gameCard(game)}{/each}
							</div>
						{/if}
						{#if channels.length}
							<div class="grid two" data-tv-row data-tv-grid>
								{#each channels as channel (channel.id)}{@render channelCard(channel)}{/each}
							</div>
						{/if}
						<h2>Replays</h2>
						{#key searchReplayFilters}
							<LiveReplays filters={searchReplayFilters} />
						{/key}
					{/if}
				</div>
			</div>
		{:else}
			<h2>{heading}</h2>
			{#if games.length}
				<div class="grid" data-tv-row data-tv-grid>
					{#each games.slice(0, MOST) as game (game.id)}{@render gameCard(game)}{/each}
				</div>
			{/if}
			{#if channels.length}
				{#if view === 'saved'}<h2>Channels</h2>{/if}
				<div class="grid" data-tv-row data-tv-grid>
					{#each channels.slice(0, MOST * 2) as channel (channel.id)}{@render channelCard(channel)}{/each}
				</div>
			{/if}
			{#if !games.length && !channels.length}
				<p class="empty">
					{view === 'saved'
						? "Nothing saved yet. Press the remote's menu button on a game and pick Save, or use the star in the player."
						: guide.more && !guide.games.length
							? 'Loading the schedule…'
							: view === 'now'
								? 'Nothing on right now.'
								: 'None right now.'}
				</p>
			{/if}
		{/if}
	</div>
</div>

{#if open}
	{@const game = open.game}
	<div class="sheet" data-tv-sheet>
		<div class="box">
			<p class="sheet-title" data-no-translate={game.sport === 'tv' ? '' : undefined}>{game.title}</p>
			<p class="sheet-sub">{joinParts([sportLabel(game.sport), game.league, whenText(game, now)])}</p>
			<div class="actions" bind:this={sheet} data-tv-row data-tv-grid>
				{#each channelsBestFirst(game).slice(0, 8) as channel (channel.id)}
					<button type="button" class="action" data-tv-item onclick={() => watch(channel, game)}>Watch on {channel.name}</button>
				{/each}
				<button type="button" class="action save" data-tv-item onclick={() => live.saveGame(game)}>
					<Icon name="star" size="1em" filled={live.isSaved(game)} inline /> {live.isSaved(game) ? 'Saved' : 'Save'}
				</button>
				{#each game.art?.teams ?? [] as team (team.name)}
					<button type="button" class="action save" data-tv-item onclick={() => live.toggleTeam(team)}>
						<Icon name="star" size="1em" filled={live.favorites.has(team.name)} inline /> {live.favorites.has(team.name) ? team.name : `Favorite ${team.name}`}
					</button>
				{/each}
			</div>
		</div>
	</div>
{/if}

{#if pickingSports}
	<div class="sheet" data-tv-sheet>
		<div class="box wide">
			<p class="sheet-title">Pick what Live TV shows</p>
			<p class="sheet-sub">Only those show here. Change them any time with +.</p>
			<div class="pick-list" bind:this={sportsBox} data-tv-row data-tv-grid>
				{#each SPORTS as s (s.key)}
					<button type="button" class="pick" class:on={choice.includes(s.key)} aria-pressed={choice.includes(s.key)} data-tv-item onclick={() => toggleSport(s.key)}>
						<span class="pick-art"><GameArt sport={s.key} /></span>
						<span class="pick-name">{#if choice.includes(s.key)}<Icon name="check" size="1em" inline />&nbsp;{/if}{s.label}</span>
					</button>
				{/each}
			</div>
			<div class="pick-actions" data-tv-row>
				<!-- Nothing picked: Done is the same as Every sport (a disabled Done looked highlighted while OK ticked the sport above). -->
				<button type="button" class="action" data-tv-item onclick={() => pickSports(choice)}>Done</button>
				<button type="button" class="action" data-tv-item onclick={() => pickSports([])}>Every sport</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.box.wide {
		max-width: 80vw;
	}

	/* Every sport fits on the screen at once, with Done in sight under it. */
	.pick-list {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		gap: 0.7vw;
		max-height: 70vh;
		overflow-y: auto;
		scrollbar-width: none;
	}

	.pick-name {
		padding: 0 0.5vw;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pick {
		display: flex;
		flex-direction: column;
		gap: 0.4vw;
		padding: 0 0 0.6vw;
		border: 0.2vw solid transparent;
		border-radius: 0.8vw;
		background: var(--paper);
		color: var(--ink-soft);
		font: inherit;
		font-size: 1.15vw;
		font-weight: 600;
		overflow: hidden;
		opacity: 0.55;
		cursor: pointer;
		outline: none;
	}

	.pick.on {
		color: var(--ink);
		opacity: 1;
	}

	.pick:focus,
	.pick:global(.tv-focused) {
		border-color: var(--ink);
		box-shadow: 0 0 0 0.25vw var(--ink);
		opacity: 1;
	}

	.pick-art {
		display: block;
	}

	.pick-actions {
		display: flex;
		gap: 0.8vw;
		margin-top: 0.6vw;
	}

	.live {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		gap: 1.6vw;
		padding: 6vh 3vw 0 1vw;
		overflow-y: auto;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.8vw;
	}

	.chip {
		padding: 0.6vw 1.5vw;
		border: 2px solid var(--rule-firm);
		border-radius: 999px;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 1.35vw;
		cursor: pointer;
		outline: none;
	}

	/* The one picked: in the accent color, as on the TV's library. */
	.chip.on {
		border-color: var(--accent);
		color: var(--accent);
	}

	/* How many replays, a little apart from the name and quieter. */
	.count {
		margin-left: 0.6vw;
		font-size: 1.1vw;
		opacity: 0.6;
	}

	/* Replays' sports and esports games: one line each that slides along with the highlight,
	   instead of rows of buttons filling the screen. */
	.chips.strip {
		flex-wrap: nowrap;
		overflow-x: auto;
		scrollbar-width: none;
		padding: 0.3vw 0.2vw;
	}

	.chips.strip::-webkit-scrollbar {
		display: none;
	}

	.chips.strip .chip {
		flex: none;
		white-space: nowrap;
	}

	.chip:focus,
	.chip:global(.tv-focused) {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--paper);
	}

	h2 {
		margin: 0.6vw 0 0;
		font-size: 2vw;
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: 1.4vw;
		padding-bottom: 6vh;
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 1vw;
	}

	.grid.two {
		grid-template-columns: repeat(2, 1fr);
	}

	.game,
	.channel {
		display: flex;
		flex-direction: column;
		gap: 0.3vw;
		min-width: 0;
		padding: 1.1vw 1.3vw;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
		outline: none;
	}

	.game:focus,
	.game:global(.tv-focused),
	.channel:focus,
	.channel:global(.tv-focused) {
		border-color: var(--ink);
		box-shadow: 0 0 0 0.25vw var(--ink);
	}

	.when {
		display: flex;
		align-items: center;
		gap: 0.6vw;
		font-size: 1.15vw;
		color: var(--ink-soft);
	}

	.game.on .when {
		color: var(--accent);
		font-weight: 600;
	}

	/* How far a replay got, along the bottom of its picture. */
	.watched-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 0.35vw;
		background: rgb(0 0 0 / 0.5);
	}

	.watched-bar span {
		display: block;
		height: 100%;
		background: var(--accent);
	}

	/* The game's picture across the top of its box. */
	.game .art {
		position: relative;
		display: block;
		margin: -1.1vw -1.3vw 0.5vw;
		border-radius: calc(var(--radius) - 2px) calc(var(--radius) - 2px) 0 0;
		overflow: hidden;
	}

	.saved-mark {
		margin-left: auto;
		color: var(--star);
	}

	.dot {
		flex: none;
		width: 0.6vw;
		height: 0.6vw;
		border-radius: 50%;
		background: var(--accent);
	}

	.title {
		font-size: 1.45vw;
		font-weight: 600;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.league,
	.country {
		font-size: 1.1vw;
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.name {
		font-size: 1.4vw;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.now {
		display: flex;
		align-items: center;
		gap: 0.6vw;
		font-size: 1.1vw;
		color: var(--accent);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.empty {
		font-size: 1.5vw;
		color: var(--ink-faint);
	}

	.search {
		display: flex;
		gap: 3vw;
	}

	.keys {
		flex: none;
		width: 34vw;
	}

	.typed {
		margin: 0 0 1vw;
		font-size: 2vw;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.typed.placeholder {
		color: var(--ink-faint);
	}

	.results {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1vw;
	}

	.sheet {
		position: absolute;
		inset: 0;
		z-index: 20;
		display: grid;
		place-items: center;
		background: rgb(0 0 0 / 55%);
	}

	.box {
		display: flex;
		flex-direction: column;
		gap: 0.8vw;
		min-width: 34vw;
		max-width: 50vw;
		padding: 2vw;
		border-radius: 1vw;
		background: var(--surface);
		box-shadow: 0 1vw 4vw rgb(0 0 0 / 60%);
	}

	.sheet-title {
		margin: 0;
		font-family: var(--display);
		font-size: 2vw;
		font-weight: 600;
	}

	.sheet-sub {
		margin: 0 0 0.6vw;
		font-size: 1.2vw;
		color: var(--ink-faint);
	}

	.actions {
		display: flex;
		flex-direction: column;
		gap: 0.6vw;
	}

	.action {
		padding: 1vw 1.4vw;
		border: none;
		border-radius: 0.6vw;
		background: rgb(255 255 255 / 8%);
		color: var(--ink);
		font: inherit;
		font-size: 1.5vw;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
		outline: none;
	}

	.action:focus,
	.action:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
	}

	.action.save {
		margin-top: 0.6vw;
	}
</style>
