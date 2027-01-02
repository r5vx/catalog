<script lang="ts">
	/**
	 * Live TV (server/liveGames.ts): games by sport, with the channels showing each; Pluto TV;
	 * replays; the channels; and what's saved. The star saves a game (to watch later) or a channel.
	 * Played through this computer, so it works on the phone and TVs too, but only while the desktop
	 * app runs (it reads each channel's stream out of sight).
	 *
	 * With every sport showing, each sport gets a few games (on now first) and "See all"; with one
	 * picked, its games go by On now, Later today, Tomorrow.
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import BackBar from '$lib/BackBar.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import GameArt from '$lib/GameArt.svelte';
	import Icon from '$lib/Icon.svelte';
	import LiveReplays from '$lib/LiveReplays.svelte';
	import LiveStar from '$lib/LiveStar.svelte';
	import LiveTonight from '$lib/LiveTonight.svelte';
	import MoreButton from '$lib/MoreButton.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { countryByName } from '$lib/i18n/places';
	import {
		SPORTS,
		ESPORTS_GAMES,
		TIME_GROUPS,
		bestChannel,
		channelsBestFirst,
		countryRank,
		hasFavorite,
		inOrder,
		isOnNow,
		itemWord,
		joinParts,
		liveKept,
		replayHref,
		scoreText,
		sportInSentence,
		sportLabel,
		timeGroup,
		watchHref,
		whenText,
		type LiveChannel,
		type LiveGame,
		type RecentReplay,
		type Sport
	} from '$lib/live';
	import { LiveTv, channelHas, gameHas } from '$lib/liveGuide.svelte';
	import { hasEveryWord } from '$lib/searchKey';

	type Tab = 'games' | 'pluto' | 'channels' | 'replays' | 'saved';
	/** One in the list, or one saved or watched lately that isn't listed any more. */
	type Shown = { id: number; name: string } & Partial<LiveChannel>;

	const KEPT = 'catalog:live';
	/** Games shown for each sport with every sport showing; games and channels shown before "Show all". */
	const PER_SPORT = 5;
	const PER_SECTION = 40;
	const CHANNELS_SHOWN = 120;

	const live = new LiveTv();
	const guide = $derived(live.guide);
	const now = $derived(live.now);
	/** The very first schedule is still on its way. */
	const waiting = $derived(Boolean(guide?.more && !guide.games.length));

	let tab = $state<Tab>('games');
	let sport = $state<Sport | 'all'>('all');
	let league = $state('');
	/** A country picked this visit ('' too: every country); until then Where to watch's. */
	let countryPicked = $state<string | null>(null);
	// A country with no channels in the guide (Where to watch's, or one picked before the list
	// changed) falls back to every country instead of an empty Channels tab.
	const country = $derived.by(() => {
		const wanted = countryPicked ?? guide?.homeCountry ?? '';
		if (!wanted) return '';
		return (guide?.channels ?? []).some((c) => c.country === wanted) ? wanted : '';
	});
	let search = $state('');
	const searched = $derived(search.trim());
	/** Games showing all their channels, and lists showing everything. */
	let opened = $state<string[]>([]);
	let expanded = $state<string[]>([]);
	function toggle<T>(list: T[], one: T): T[] {
		return list.includes(one) ? list.filter((k) => k !== one) : [...list, one];
	}

	// Where you were, kept for coming back from a channel (read once the page is showing).
	let restored = $state(false);
	$effect(() => {
		const keep = { tab, sport, country: countryPicked ?? undefined };
		if (!restored) return;
		try {
			sessionStorage.setItem(KEPT, JSON.stringify(keep));
		} catch {}
	});
	onMount(() => {
		try {
			const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? '{}');
			if (kept.tab) tab = kept.tab;
			if (kept.sport) sport = kept.sport;
			if (typeof kept.country === 'string') countryPicked = kept.country;
		} catch {}
		restored = true;
		void live.load();
		void loadPlutoGuide();
		const refresh = setInterval(() => {
			if (tab === 'pluto' && !document.hidden) void loadPlutoGuide();
		}, 120_000);
		return () => {
			clearInterval(refresh);
			plutoRequest?.abort();
		};
	});

	// --- The schedule ---

	const found = (game: LiveGame) => !searched || gameHas(game, searched);
	/** The sports picked. A search looks through all of them. */
	const isMine = (s: Sport) => !live.picked || live.picked.has(s) || Boolean(searched);
	const gamesFound = $derived((guide?.games ?? []).filter((g) => isMine(g.sport) && (live.isLocal(g) || Boolean(searched)) && found(g)));
	/** Favorite teams' games, other countries' too. */
	const yourTeams = $derived(inOrder((guide?.games ?? []).filter((g) => hasFavorite(g, live.favorites) && found(g)), live.favorites, now));
	/** Each sport's games, for the every-sport view. */
	const bySport = $derived(
		SPORTS.map((s) => {
			const list = inOrder(gamesFound.filter((g) => g.sport === s.key), live.favorites, now);
			return { ...s, on: list.filter((g) => isOnNow(g, now)).length, total: list.length, first: list.slice(0, PER_SPORT) };
		}).filter((s) => s.total)
	);

	const sportGames = $derived(sport === 'all' ? gamesFound : gamesFound.filter((g) => g.sport === sport));
	const leagues = $derived.by(() => {
		const tally = new Map<string, number>();
		for (const g of sportGames) tally.set(g.league, (tally.get(g.league) ?? 0) + 1);
		return [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
	});
	const games = $derived(league ? sportGames.filter((g) => g.league === league) : sportGames);
	const sections = $derived(TIME_GROUPS.map((name) => ({ name, games: games.filter((g) => timeGroup(g, now) === name) })).filter((s) => s.games.length));

	const counts = $derived.by(() => {
		const list: Record<string, number> = {};
		for (const s of tab === 'channels' ? channelsFound.flatMap((c) => c.sports) : gamesFound.map((g) => g.sport)) list[s] = (list[s] ?? 0) + 1;
		return list;
	});
	const sportsShown = $derived(SPORTS.filter((s) => (counts[s.key] && isMine(s.key)) || sport === s.key));

	function pickSport(next: Sport | 'all', toggle = true) {
		// Clicking the sport already picked takes the filter off again.
		sport = toggle && next !== 'all' && sport === next ? 'all' : next;
		replayGame = '';
		league = '';
		window.scrollTo({ top: 0 });
	}

	/** Which sports to show: asked the first time Live TV opens, and changed with "Sports". */
	let picking = $state(false);
	let choice = $state<Sport[]>([]);
	const asking = $derived(Boolean(guide && (guide.sports === null || picking)));
	// (Only as it opens: the schedule renews itself behind it, which undid what was being picked.)
	$effect(() => {
		if (asking) choice = untrack(() => [...(guide?.sports ?? [])]);
	});
	function pickSports(list: Sport[]) {
		picking = false;
		if (sport !== 'all' && list.length && !list.includes(sport)) sport = 'all';
		if (replaySport !== 'all' && list.length && !list.includes(replaySport)) replaySport = 'all';
		void live.pickSports(list);
	}

	// --- The channels ---

	const channelsFound = $derived((guide?.channels ?? []).filter((c) => !searched || channelHas(c, searched)));
	const countries = $derived.by(() => {
		const all = new Set((guide?.channels ?? []).map((c) => c.country).filter(Boolean));
		return [...all].sort((a, b) => countryRank(a, guide?.homeCountry) - countryRank(b, guide?.homeCountry) || countryByName(a).localeCompare(countryByName(b)));
	});
	/** Showing a game now (of the sport picked, if one is). */
	const onNowHere = (id: number) => {
		const game = live.showing.get(id);
		return !!game && (sport === 'all' || game.sport === sport);
	};
	/** Whether it played the last time it was tried lately: 0 it did, 1 not tried, 2 it didn't. */
	const playedRank = ({ tried }: Shown) => (tried ? (tried.ok ? 0 : 2) : 1);
	const channels = $derived(
		channelsFound
			.filter((c) => (searched || sport === 'all' || c.sports.includes(sport)) && (!country || searched || c.country === country))
			.sort(
				(a, b) =>
					playedRank(a) - playedRank(b) ||
					countryRank(a.country, guide?.homeCountry) - countryRank(b.country, guide?.homeCountry) ||
					Number(b.sports.length > 0) - Number(a.sports.length > 0) ||
					a.name.localeCompare(b.name)
			)
	);
	const channelsOnNow = $derived(channels.filter((c) => onNowHere(c.id)));
	const channelsRest = $derived(channels.filter((c) => !onNowHere(c.id)));

	function channelBadgeText(name: string): string {
		const words = name.replace(/\b(USA|UK|CA|AU|HD|SD|FHD|TV|NETWORK|CHANNEL)\b/gi, '').trim().split(/\s+/).filter(Boolean);
		if (!words.length) return name.slice(0, 4).toUpperCase();
		if (words[0].length <= 5) return words[0].toUpperCase();
		return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
	}

	function channelHue(name: string): number {
		let h = 205;
		for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
		return h;
	}

	// --- Saved, and Recently watched ---

	const savedGames = $derived((guide?.savedGames ?? []).filter(found));
	const channelsNamed = (list: { id: number; name: string }[] = []) => list.map(live.listed).filter((c) => !searched || channelHas(c, searched));
	const savedChannels = $derived(channelsNamed(guide?.savedChannels));
	const recentChannels = $derived(channelsNamed(guide?.recent));
	const savedCount = $derived((guide?.savedGames.length ?? 0) + (guide?.savedChannels.length ?? 0));

	// --- Right-click, and ⋯ on a game ---

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	const openMenu = (event: MouseEvent, items: MenuItem[]) => (menu = { at: menuAt(event, items.length), items });

	const gameMenu = (game: LiveGame): MenuItem[] => [
		...channelsBestFirst(game)
			.slice(0, 6)
			.map((channel) => ({ label: `Watch on ${channel.name}`, run: () => void goto(watchHref(channel, game)) })),
		'-',
		{ label: live.isSaved(game) ? 'Unsave' : 'Save for later', run: () => void live.saveGame(game) },
		...(game.art?.teams ?? []).map((team) => ({ label: `Favorite ${team.name}`, checked: live.favorites.has(team.name), run: () => void live.toggleTeam(team) })),
		{
			label: `More ${sportInSentence(game.sport)}`,
			run: () => {
				tab = 'games';
				pickSport(game.sport, false);
			}
		}
	];

	const clearAll: MenuItem = { label: 'Clear all', run: () => void live.forget('all') };
	const forgetLine = (what: { id: number } | { replay: string }): MenuItem => ({ label: 'Remove from Recently watched', run: () => void live.forget(what) });

	const replayMenu = (replay: RecentReplay): MenuItem[] => [{ label: 'Play', run: () => void goto(replayHref(replay)) }, forgetLine({ replay: replay.id }), clearAll];

	function channelMenu(channel: Shown): MenuItem[] {
		const showing = live.showing.get(channel.id);
		return [
			{ label: 'Watch', run: () => void goto(watchHref(channel, showing)) },
			'-',
			{ label: live.isSavedChannel(channel) ? 'Unsave' : 'Save', run: () => void live.saveChannel(channel) },
			...(guide?.recent.some((c) => c.id === channel.id) ? [forgetLine({ id: channel.id }), clearAll] : []),
			...(showing && !live.isSaved(showing) ? [{ label: `Save ${showing.title}`, run: () => void live.saveGame(showing) }] : [])
		];
	}

	// --- Replays ---

	let replayCounts = $state.raw<Record<string, number>>({});
	let replayGames = $state.raw<Record<string, number>>({});
	let replayGame = $state('');
	/** Replays have a sport filter of their own: picking badminton there didn't filter the schedule too. */
	let replaySport = $state<Sport | 'all'>('all');
	function pickReplaySport(next: Sport | 'all') {
		replaySport = next !== 'all' && replaySport === next ? 'all' : next;
		replayGame = '';
		window.scrollTo({ top: 0 });
	}
	const replayFilters = $derived(new URLSearchParams({
		sports: searched ? '' : [...(live.picked ?? [])].join(','),
		sport: replaySport,
		game: replaySport === 'esports' ? replayGame : '',
		q: searched
	}).toString());

	/* Nothing on the schedule: Replays instead of an empty page (owner, 2026-11-15), once a visit. */
	let movedToReplays = false;
	$effect(() => {
		if (movedToReplays || !guide || waiting || tab !== 'games' || searched || gamesFound.length) return;
		movedToReplays = true;
		tab = 'replays';
	});

	// --- Free TV (Pluto) ---

	type PlutoLiveChannel = {
		id: string;
		number: number;
		name: string;
		category: string;
		summary: string;
		logo: string | null;
		nowThumb: string | null;
		nowTitle: string;
		nowEpisode: string;
		nowStart: number;
		nowStop: number;
		nextTitle: string;
	};
	type PlutoLiveGuide = { categories: string[]; channels: PlutoLiveChannel[] };

	let plutoGuide = $state.raw(liveKept.pluto as PlutoLiveGuide | null);
	let plutoFailed = $state(false);
	let plutoRequest: AbortController | undefined;
	let plutoCategory = $state('All');
	const PLUTO_PAGE_SIZE = 60;
	let plutoShown = $state(PLUTO_PAGE_SIZE);
	let plutoGrid = $state<HTMLDivElement>();
	let plutoMore = $state<HTMLDivElement>();
	$effect(() => {
		void searched;
		void plutoCategory;
		plutoShown = PLUTO_PAGE_SIZE;
	});

	function showMorePluto(before = plutoShown) {
		if (before !== plutoShown || before >= plutoFiltered.length) return;
		const button = plutoMore?.querySelector('button');
		const moveFocus = button && document.activeElement === button;
		plutoShown = Math.min(before + PLUTO_PAGE_SIZE, plutoFiltered.length);
		if (moveFocus) void tick().then(() => {
			if (document.activeElement === button || (!button.isConnected && document.activeElement === document.body)) {
				(plutoGrid?.children[before] as HTMLElement | undefined)?.focus();
			}
		});
	}

	$effect(() => {
		const sentinel = plutoMore;
		const before = plutoShown;
		if (!sentinel || typeof IntersectionObserver === 'undefined') return;
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) showMorePluto(before);
		}, { rootMargin: '0px 0px 480px' });
		observer.observe(sentinel);
		return () => observer.disconnect();
	});

	async function loadPlutoGuide() {
		if (plutoRequest) return;
		const request = new AbortController();
		plutoRequest = request;
		plutoFailed = false;
		const fresh: PlutoLiveGuide | null = await fetch('/api/live/pluto', { signal: request.signal })
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		plutoRequest = undefined;
		if (request.signal.aborted) return;
		if (fresh?.channels.length) liveKept.pluto = plutoGuide = fresh;
		else plutoFailed = true;
	}

	const plutoFiltered = $derived(
		(plutoGuide?.channels ?? []).filter(
			(c) => (plutoCategory === 'All' || c.category === plutoCategory) && (!searched || hasEveryWord(`${c.name} ${c.nowTitle} ${c.nowEpisode} ${c.category}`, searched))
		)
	);

	function plutoProgress(start: number, stop: number, at: number): number {
		if (!start || at < start || at >= stop) return 0;
		return Math.round(((at - start) / (stop - start)) * 100);
	}

	function plutoLeft(stop: number, at: number): string {
		if (stop <= at) return '';
		const mins = Math.ceil((stop - at) / 60_000);
		return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m left` : `${mins}m left`;
	}

	const plutoWatchHref = (ch: PlutoLiveChannel) =>
		`/watch?${new URLSearchParams({ live: `pluto:${ch.id}`, name: ch.nowTitle ? `${ch.name} — ${ch.nowTitle}` : ch.name })}`;
</script>

{#snippet removeButton(label: string, onclick: () => void)}
	<button type="button" class="remove" aria-label="Remove {label} from Recently watched" title="Remove from Recently watched" {onclick}>
		<Icon name="x" size={16} />
	</button>
{/snippet}

<svelte:head><title>Live TV · Catalog</title></svelte:head>

{#snippet gameRow(game: LiveGame, withSport = false)}
	{@const on = isOnNow(game, now)}
	{@const play = watchHref(bestChannel(game), game)}
	{@const all = opened.includes(game.id)}
	{@const menuFor = (e: MouseEvent) => openMenu(e, gameMenu(game))}
	<li class="game has-more" class:on oncontextmenu={menuFor}>
		<a class="thumb" href={play} tabindex="-1"><GameArt art={game.art} sport={game.sport} poster={game.poster} /></a>
		<a class="when" href={play}>
			{#if game.score && game.score.state !== 'pre'}
				<span class="score-line">
					<b class="score">{#if on}<span class="dot"></span>{/if}{scoreText(game.score)}</b>
					<span class="score-detail">{game.score.detail}</span>
				</span>
			{:else}
				{#if on}<span class="dot"></span>{/if}{whenText(game, now)}
			{/if}
		</a>
		<a class="what" href={play}>
			<span class="title" data-no-translate={game.sport === 'tv' ? '' : undefined}>{game.title}</span>
			<span class="league">{joinParts([withSport && sportLabel(game.sport), game.league])}</span>
		</a>
		<div class="watch-on">
			{#each all ? channelsBestFirst(game) : channelsBestFirst(game).slice(0, 3) as channel (channel.id)}
				<a class="ch" href={watchHref(channel, game)} data-no-translate>{channel.name}</a>
			{/each}
			{#if game.channels.length > 3}
				<button type="button" class="ch more" onclick={() => (opened = toggle(opened, game.id))}>
					{all ? 'Fewer' : `+${game.channels.length - 3}`}
				</button>
			{/if}
		</div>
		<LiveStar saved={live.isSaved(game)} label={game.title} onclick={() => live.saveGame(game)} />
		<MoreButton variant="inline" onopen={menuFor} />
	</li>
{/snippet}

{#snippet channelCard(channel: Shown, recent = false)}
	{@const showing = live.showing.get(channel.id)}
	<li class="channel" class:recent oncontextmenu={(e) => openMenu(e, channelMenu(channel))}>
		<a href={watchHref(channel, showing)}>
			{#if showing}
				<span class="ch-game-thumb" aria-hidden="true">
					<GameArt art={showing.art} sport={showing.sport} poster={showing.poster} />
				</span>
			{:else}
				<span class="ch-thumb" style:--ch-hue={channelHue(channel.name)} aria-hidden="true">
					{channelBadgeText(channel.name)}
				</span>
			{/if}
			<span class="ch-body">
				<span class="name" data-no-translate>{channel.name}</span>
				<span class="ch-meta">
					{#if showing}
						<span class="now" data-no-translate={showing.sport === 'tv' ? '' : undefined}><span class="dot"></span>{showing.title}</span>
					{:else if channel.tried?.ok}
						<span class="status-pill online"><span class="dot"></span>Online</span>
					{:else if channel.tried}
						<span class="status-pill offline">Offline</span>
					{/if}
					{#if channel.country && !showing}<span class="country" data-no-translate>{countryByName(channel.country)}</span>{/if}
				</span>
			</span>
		</a>
		<LiveStar saved={live.isSavedChannel(channel)} label={channel.name} onclick={() => live.saveChannel(channel)} />
		{#if recent}{@render removeButton(channel.name, () => void live.forget({ id: channel.id }))}{/if}
	</li>
{/snippet}

{#snippet more(key: string, total: number, shown: number)}
	{#if total > shown}
		<button type="button" class="show-all btn" onclick={() => (expanded = toggle(expanded, key))}>Show all {total}</button>
	{/if}
{/snippet}

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<BackBar />

<div class="live">
	<header>
		<h1>Live TV</h1>
		<input type="search" placeholder="Search games, shows, teams, channels" aria-label="Search games, shows, teams and channels" bind:value={search} />
	</header>

	{#if guide && !guide.playable}
		<p class="note">Live TV plays through Catalog on the computer: open it there first.</p>
	{:else if guide && !guide.more && !guide.games.length && !guide.channels.length}
		<!-- Nothing ever fetched on this computer (a copy is kept once it has been): the site's out of reach. -->
		<p class="note">Live TV's listings can't be reached from this computer right now. Security software (Malwarebytes, a browser's shields) or the internet provider may be blocking the site.</p>
	{/if}

	<nav class="tabs" aria-label="Live TV">
		<button type="button" class:on={tab === 'games'} aria-pressed={tab === 'games'} onclick={() => (tab = 'games')}>
			Schedule{#if guide}<span class="count">{gamesFound.length}</span>{/if}
		</button>
		<button type="button" class:on={tab === 'replays'} aria-pressed={tab === 'replays'} onclick={() => (tab = 'replays')}>
			Replays
		</button>
		<button type="button" class:on={tab === 'pluto'} aria-pressed={tab === 'pluto'} onclick={() => (tab = 'pluto')}>
			Free TV (Pluto){#if plutoGuide}<span class="count">{plutoFiltered.length}</span>{/if}
		</button>
		<button type="button" class:on={tab === 'channels'} aria-pressed={tab === 'channels'} onclick={() => (tab = 'channels')}>
			Channels{#if guide}<span class="count">{channelsFound.length}</span>{/if}
		</button>
		<button type="button" class:on={tab === 'saved'} aria-pressed={tab === 'saved'} onclick={() => (tab = 'saved')}>
			Saved{#if savedCount}<span class="count">{savedCount}</span>{/if}
		</button>
	</nav>

	{#if guide && asking}
		<section class="picker">
			<h2>Pick what Live TV shows</h2>
			<p class="pick-hint">Only those show here. Change them any time with +.</p>
			<div class="pick-list">
				{#each SPORTS as s (s.key)}
					<button type="button" class="pick" class:on={choice.includes(s.key)} aria-pressed={choice.includes(s.key)} onclick={() => (choice = toggle(choice, s.key))}>
						<span class="pick-art"><GameArt sport={s.key} /></span>
						<span class="pick-name">{s.label}</span>
					</button>
				{/each}
			</div>
			<div class="pick-actions">
				<button type="button" class="btn btn-primary" disabled={!choice.length} onclick={() => pickSports(choice)}>Done</button>
				<button type="button" class="btn" onclick={() => pickSports([])}>Every sport</button>
				{#if guide.sports !== null}<button type="button" class="btn" onclick={() => (picking = false)}>Cancel</button>{/if}
			</div>
		</section>
	{/if}

	{#if tab === 'pluto'}
		{#if plutoFailed}
			<p class="faint">Pluto TV’s guide couldn’t refresh. <button type="button" class="btn" onclick={loadPlutoGuide}>Retry</button></p>
		{/if}
		{#if !plutoGuide}
			{#if !plutoFailed}<p class="faint">Loading Pluto TV channels and what's airing now…</p>{/if}
		{:else}
			<div class="pluto-cats" role="group" aria-label="Pluto TV categories">
				<button type="button" class="chip" class:on={plutoCategory === 'All'} onclick={() => (plutoCategory = 'All')}>
					All<span class="count">{plutoGuide.channels.length}</span>
				</button>
				{#each plutoGuide.categories as cat (cat)}
					{@const n = plutoGuide.channels.filter((c) => c.category === cat).length}
					<button type="button" class="chip" class:on={plutoCategory === cat} onclick={() => (plutoCategory = cat)}>
						{cat}<span class="count">{n}</span>
					</button>
				{/each}
			</div>

			{#if !plutoFiltered.length}
				<p class="faint">No Pluto TV channels match that right now.</p>
			{:else}
				<div class="pluto-grid" bind:this={plutoGrid}>
					{#each plutoFiltered.slice(0, plutoShown) as ch, index (ch.id)}
						{@const pct = plutoProgress(ch.nowStart, ch.nowStop, now)}
						<a class="pluto-card" href={plutoWatchHref(ch)} onfocus={() => { if (index >= plutoShown - 8) showMorePluto(); }}>
							<div class="pluto-thumb" style:--ch-hue={channelHue(ch.name)}>
								{#if ch.nowThumb}
									<img class="pluto-thumb-img" src={ch.nowThumb} alt="" loading="lazy" />
								{/if}
								<div class="pluto-thumb-top">
									<div class="pluto-logo-badge">
										{#if ch.logo}
											<img src={ch.logo} alt="" loading="lazy" />
										{:else}
											<span class="pluto-num">#{ch.number}</span>
										{/if}
									</div>
									<span class="pluto-live-pill">LIVE</span>
								</div>
								{#if pct > 0}
									<div class="pluto-thumb-bar"><span style:width={`${pct}%`}></span></div>
								{/if}
							</div>

							<div class="pluto-body">
								<div class="pluto-head-row">
									<span class="pluto-name">{ch.name}</span>
									{#if pct > 0}
										<span class="pluto-left">{plutoLeft(ch.nowStop, now)}</span>
									{/if}
								</div>
								<strong class="pluto-title">{(!ch.nowStop || now < ch.nowStop) && ch.nowTitle || 'Live broadcast'}</strong>
								{#if ch.nowEpisode && (!ch.nowStop || now < ch.nowStop)}
									<span class="pluto-ep">{ch.nowEpisode}</span>
								{/if}
								{#if ch.nextTitle}
									<p class="pluto-next">Up next: <span data-no-translate>{ch.nextTitle}</span></p>
								{/if}
							</div>
						</a>
					{/each}
				</div>

				{#if plutoFiltered.length > plutoShown}
					<div class="pluto-more" bind:this={plutoMore}>
						<button type="button" class="btn" onclick={() => showMorePluto()}>
							Show more channels ({plutoFiltered.length - plutoShown} left)
						</button>
					</div>
				{/if}
			{/if}
		{/if}
	{:else if tab === 'replays'}
		<div class="sports" role="group" aria-label="Sport">
			<button type="button" class="chip" class:on={replaySport === 'all'} onclick={() => pickReplaySport('all')}>All</button>
			{#each SPORTS.filter((s) => (isMine(s.key) && replayCounts[s.key]) || s.key === replaySport) as s (s.key)}
				<button type="button" class="chip" class:on={replaySport === s.key} onclick={() => pickReplaySport(s.key)}>
					{s.label}<span class="count">{replayCounts[s.key] ?? 0}</span>
				</button>
			{/each}
			<button type="button" class="chip add" title="Change which sports show" onclick={() => (picking = true)}>
				<Icon name="sliders-horizontal" size={14} />
				Sports
			</button>
		</div>
		{#if replaySport === 'esports'}
			<div class="sports" role="group" aria-label="Esports game">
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
				search={(query) => (search = query)}
			/>
		{/key}
	{:else if !guide}
		<p class="faint">{live.failed ? "Live TV can't be reached right now." : 'Loading the schedule…'}</p>
	{:else if tab === 'saved'}
		{#if savedGames.length}
			<section>
				<h2 class="label">Games</h2>
				<ul class="games">
					{#each savedGames as game (game.id)}{@render gameRow(game, true)}{/each}
				</ul>
			</section>
		{/if}
		{#if savedChannels.length}
			<section>
				<h2 class="label">Channels</h2>
				<ul class="channels">
					{#each savedChannels as channel (channel.id)}{@render channelCard(channel)}{/each}
				</ul>
			</section>
		{/if}
		{#if recentChannels.length}
			<section>
				<h2 class="label">Recently watched</h2>
				<ul class="channels">
					{#each recentChannels as channel (channel.id)}{@render channelCard(channel, true)}{/each}
				</ul>
			</section>
		{/if}
		{#if !savedGames.length && !savedChannels.length && !recentChannels.length}
			<p class="faint">{searched ? 'Nothing saved called that.' : 'Nothing saved yet. The star on a game or channel saves it here.'}</p>
		{/if}
	{:else}
		<div class="sports" role="group" aria-label="Sport">
			<button type="button" class="chip" class:on={sport === 'all'} onclick={() => pickSport('all')}>All</button>
			{#each sportsShown as s (s.key)}
				<button type="button" class="chip" class:on={sport === s.key} onclick={() => pickSport(s.key)}>
					{s.label}<span class="count">{counts[s.key] ?? 0}</span>
				</button>
			{/each}
			<button type="button" class="chip add" title="Change which sports show" onclick={() => (picking = true)}>
				<Icon name="sliders-horizontal" size={14} />
				Sports
			</button>
			{#if tab === 'games' && guide.homeCountry}
				<button type="button" class="country-switch" role="switch" aria-checked={live.allCountries} onclick={live.switchCountries}><span class="switch" aria-hidden="true"></span>Other countries</button>
			{/if}
		</div>

		{#if tab === 'games'}
			{#if sport === 'all'}
				{#if !searched}
					<LiveTonight games={gamesFound} {now} favorites={live.favorites} onMenu={(e, game) => openMenu(e, gameMenu(game))} />
				{/if}
				{#if !searched && (guide.recentReplays.length || guide.recent.length)}
					<section>
						<div class="section-head">
							<!-- No Clear here (owner, 2026-12-09): each one's x takes it off, and right-click has Clear all. -->
							<h2>Recently watched</h2>
						</div>
						{#if guide.recentReplays.length}
							<ul class="replays recent">
								{#each guide.recentReplays as replay (replay.id)}
									<li class="recent" oncontextmenu={(e) => openMenu(e, replayMenu(replay))}>
										{@render removeButton(replay.title, () => void live.forget({ replay: replay.id }))}
										<a class="replay" href={replayHref(replay)}>
											<span class="replay-art">
												<GameArt sport={replay.sport} poster={replay.poster} />
												{#if replay.duration > 0 && replay.currentTime > 0}
													<span class="watched-bar"><span style:width="{Math.min(100, (replay.currentTime / replay.duration) * 100)}%"></span></span>
												{/if}
											</span>
											<span class="replay-text">
												<span class="title" data-no-translate>{replay.title}</span>
												<span class="league">{replay.duration > 0 && replay.currentTime / replay.duration < 0.95 ? `${Math.max(1, Math.round((replay.duration - replay.currentTime) / 60))} min left` : 'Watched'} · Replay</span>
											</span>
										</a>
									</li>
								{/each}
							</ul>
						{/if}
						{#if guide.recent.length}
							<ul class="channels recent-channels">
								{#each recentChannels.slice(0, 6) as channel (channel.id)}{@render channelCard(channel, true)}{/each}
							</ul>
						{/if}
					</section>
				{/if}
				{#if yourTeams.length}
					<section>
						<div class="section-head"><h2>Your teams</h2></div>
						<ul class="games">
							{#each yourTeams.slice(0, PER_SECTION) as game (game.id)}{@render gameRow(game, true)}{/each}
						</ul>
					</section>
				{/if}
				{#if savedGames.length}
					<section>
						<div class="section-head"><h2>Saved for later</h2></div>
						<ul class="games">
							{#each savedGames as game (game.id)}{@render gameRow(game, true)}{/each}
						</ul>
					</section>
				{/if}
				{#each bySport as s (s.key)}
					<section>
						<div class="section-head">
							<h2>{s.label}</h2>
							<span class="faint">{s.on ? `${s.on} on now · ` : ''}{s.total} {itemWord(s.key, s.total)}</span>
							{#if s.total > s.first.length}
								<button type="button" class="see-all" onclick={() => pickSport(s.key)}>See all</button>
							{/if}
						</div>
						<ul class="games">
							{#each s.first as game (game.id)}{@render gameRow(game)}{/each}
						</ul>
					</section>
				{:else}
					<p class="faint">{searched ? 'Nothing called that.' : waiting ? 'Loading the schedule…' : 'Nothing on the schedule right now.'}</p>
					<button type="button" class="btn" onclick={() => (tab = 'replays')}>See replays</button>
				{/each}
			{:else}
				{#if leagues.length > 1}
					<div class="league-pick">
						<SelectMenu
							ariaLabel="League"
							options={[{ value: '', label: 'Every league' }, ...leagues.map(([name, count]) => ({ value: name, label: `${name} (${count})` }))]}
							value={league}
							onchange={(next) => (league = next)}
						/>
					</div>
				{/if}
				{#each sections as section (section.name)}
					{@const key = `${sport}:${league}:${section.name}`}
					{@const shown = expanded.includes(key) ? section.games : section.games.slice(0, PER_SECTION)}
					<section>
						<div class="section-head">
							<h2>{section.name}</h2>
							<span class="faint">{section.games.length}</span>
						</div>
						<ul class="games">
							{#each shown as game (game.id)}{@render gameRow(game)}{/each}
						</ul>
						{@render more(key, section.games.length, shown.length)}
					</section>
				{:else}
					<p class="faint">{searched ? 'Nothing called that.' : waiting ? 'Loading the schedule…' : 'Nothing on the schedule right now.'}</p>
					<button type="button" class="btn" onclick={() => (tab = 'replays')}>See {sportInSentence(sport)} replays</button>
				{/each}
			{/if}
		{:else}
			<div class="channel-filters">
				<SelectMenu
					ariaLabel="Country"
					options={[{ value: '', label: 'Every country' }, ...countries.map((name) => ({ value: name, label: countryByName(name), plain: true }))]}
					value={country}
					onchange={(next) => (countryPicked = next)}
				/>
			</div>
			{#if channelsOnNow.length}
				<section>
					<div class="section-head"><h2>Live games on now</h2><span class="faint">{channelsOnNow.length}</span></div>
					<ul class="channels">
						{#each channelsOnNow as channel (channel.id)}{@render channelCard(channel)}{/each}
					</ul>
				</section>
			{/if}
			{#if channelsRest.length}
				{@const key = `channels:${sport}:${country}`}
				{@const shown = expanded.includes(key) || searched ? channelsRest : channelsRest.slice(0, CHANNELS_SHOWN)}
				<section>
					<div class="section-head">
						<h2>{channelsOnNow.length ? 'Other channels' : 'Channels'}</h2>
						<span class="faint">{channelsRest.length}</span>
					</div>
					<ul class="channels">
						{#each shown as channel (channel.id)}{@render channelCard(channel)}{/each}
					</ul>
					{@render more(key, channelsRest.length, shown.length)}
				</section>
			{/if}
			{#if !channels.length}
				<p class="faint">{searched ? 'No channel called that.' : 'No channels for that.'}</p>
			{/if}
		{/if}
	{/if}
</div>

<style>
	.live {
		display: flex;
		flex-direction: column;
		gap: 22px;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 14px;
	}

	h1 {
		margin: 0;
	}

	header input {
		flex: 0 1 340px;
		min-width: 0;
	}

	@media (max-width: 640px) {
		header input {
			flex-basis: 100%;
		}
	}

	.note {
		margin: 0;
		padding: 10px 14px;
		border-radius: var(--radius);
		background: var(--warn-bg);
		color: var(--warn);
	}

	/* Plain words with a line under the one picked (owner, 2026-12-09: no boxy buttons). */
	.tabs {
		display: flex;
		gap: 26px;
		border-bottom: 1px solid var(--rule);
		/* On a phone the tabs with their counts are wider than the screen: they scroll here,
		   not the whole page sideways. */
		overflow-x: auto;
		scrollbar-width: none;
	}

	.tabs button {
		position: relative;
		flex: none;
		display: inline-flex;
		align-items: baseline;
		gap: 7px;
		padding: 10px 0 12px;
		border: 0;
		background: none;
		color: var(--ink-soft);
		font: 600 var(--text-md)/1 var(--body);
		cursor: pointer;
	}

	.tabs button:hover,
	.tabs button.on {
		color: var(--ink);
	}

	.tabs button.on::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 3px;
		border-radius: 3px 3px 0 0;
		background: var(--accent);
	}

	@media (max-width: 600px) {
		.tabs {
			gap: 18px;
		}
	}

	.tabs button:focus-visible {
		outline-color: var(--ink);
		outline-offset: 2px;
	}

	.count {
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--ink-faint);
	}

	.sports {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px;
	}

	/* On a phone the picks stay on one line and scroll sideways, not a block of words. */
	@media (max-width: 600px) {
		.sports,
		.pluto-cats {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
		}

		.sports > *,
		.pluto-cats > * {
			flex: none;
		}
	}

	.picker {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.picker h2 {
		font-size: var(--text-lg);
	}

	.pick-hint {
		margin: -8px 0 0;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.pick-list {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
		gap: 10px;
	}

	.pick {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 0 0 8px;
		border: 2px solid transparent;
		border-radius: 10px;
		background: var(--paper);
		color: var(--ink-soft);
		font: inherit;
		cursor: pointer;
		overflow: hidden;
		opacity: 0.6;
	}

	.pick.on {
		border-color: var(--ink);
		color: var(--ink);
		opacity: 1;
	}

	.pick-art {
		display: block;
	}

	.pick-name {
		font-weight: 600;
	}

	.pick-actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	/* Sport and category picks: plain words, the picked one lit in the accent color. */
	.chip {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		font-weight: 600;
		cursor: pointer;
	}

	.chip:hover {
		background: color-mix(in srgb, var(--ink) 7%, transparent);
		color: var(--ink);
	}

	.chip.on {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
	}

	.chip.on .count {
		color: inherit;
		opacity: 0.75;
	}

	.chip.add {
		color: var(--ink-faint);
		font-weight: 500;
	}

	/* Other countries: a small switch at the end of the row. */
	.country-switch {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
		padding: 6px 4px;
		border: 0;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.country-switch .switch {
		position: relative;
		width: 30px;
		height: 18px;
		border-radius: 9px;
		background: var(--rule-firm);
		transition: background 0.15s ease;
	}

	.country-switch .switch::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: #fff;
		transition: transform 0.15s ease;
	}

	.country-switch[aria-checked='true'] {
		color: var(--ink);
	}

	.country-switch[aria-checked='true'] .switch {
		background: var(--accent);
	}

	.country-switch[aria-checked='true'] .switch::after {
		transform: translateX(12px);
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.section-head {
		display: flex;
		align-items: baseline;
		gap: 10px;
	}

	.section-head h2 {
		margin: 0;
		font-size: var(--text-lg);
	}

	.see-all {
		margin-left: auto;
		padding: 0;
		border: none;
		background: none;
		color: var(--accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}

	.label {
		margin: 0;
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.games,
	.channels {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.games {
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.game {
		display: grid;
		grid-template-columns: 112px 110px minmax(240px, 1fr) minmax(0, auto) auto auto;
		align-items: center;
		gap: 14px;
		padding: 8px 8px 8px 14px;
	}

	.score-line {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.score {
		display: flex;
		align-items: center;
		gap: 7px;
		font-size: var(--text-lg);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
	}

	.score-detail {
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	.thumb {
		display: block;
		border-radius: 6px;
		overflow: hidden;
	}

	.game + .game {
		border-top: 1px solid var(--rule);
	}

	.game a {
		color: inherit;
		text-decoration: none;
	}

	.when {
		display: flex;
		align-items: center;
		gap: 7px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		white-space: nowrap;
	}

	.game.on .when {
		color: var(--accent);
		font-weight: 600;
	}

	.dot {
		flex: none;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--accent);
	}

	.what {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.what:hover .title {
		color: var(--accent);
	}

	.title {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.league {
		font-size: var(--text-xs);
		color: var(--ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.watch-on {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 4px;
		max-width: 420px;
	}

	.ch {
		padding: 3px 9px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-xs);
		white-space: nowrap;
		cursor: pointer;
	}

	.ch:hover {
		border-color: var(--accent);
		color: var(--accent);
	}

	.ch.more {
		border-style: dashed;
	}

	.league-pick,
	.channel-filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.channels {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
		gap: 8px;
	}

	.channel {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 8px 8px 8px 10px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		overflow: hidden;
		min-width: 0;
	}

	.channel:hover {
		border-color: var(--rule-firm);
	}

	.channel a {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 10px;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		padding: 0;
		color: var(--ink);
		text-decoration: none;
	}

	.channel a:hover .name {
		color: var(--accent);
	}

	.ch-game-thumb {
		flex-shrink: 0;
		width: 64px;
		height: 40px;
		border-radius: 6px;
		overflow: hidden;
		display: block;
	}

	.ch-game-thumb :global(.art),
	.ch-game-thumb :global(img) {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.name,
	.now,
	.country {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.name {
		font-size: var(--text-md);
		font-weight: 600;
	}

	.now {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-xs);
		color: var(--accent);
	}

	.country {
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	.show-all {
		align-self: flex-start;
	}

	@media (max-width: 700px) {
		.game {
			grid-template-columns: 88px minmax(0, 1fr) auto;
			gap: 4px 10px;
		}

		.thumb {
			grid-row: 1 / span 3;
		}

		.when {
			grid-column: 2 / -1;
		}

		.watch-on {
			grid-column: 2;
			justify-content: flex-start;
		}

		.game :global(.star) {
			grid-row: 2;
			grid-column: 3;
		}

		.game > :global(.more) {
			grid-row: 3;
			grid-column: 3;
			justify-self: center;
		}
	}

	/* Replays: a picture of each game and its name, in a grid. */
	.replays {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
		gap: 14px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.replay {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
		text-decoration: none;
	}

	.replay:hover {
		border-color: var(--accent);
	}

	.replay-art {
		position: relative;
		aspect-ratio: 16 / 9;
		background: var(--surface-2);
	}

	/* How far a replay got, along the bottom of its picture (as on Continue Watching). */
	.watched-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 4px;
		background: rgb(0 0 0 / 0.5);
	}

	.watched-bar span {
		display: block;
		height: 100%;
		background: var(--accent);
	}

	/* Recently watched: a small picture beside the name, so one or two don't leave a big gap. */
	.replays.recent {
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 8px;
	}

	.replays.recent .replay {
		flex-direction: row;
		align-items: center;
	}

	.replays.recent .replay-art {
		flex: none;
		width: 120px;
	}

	.replays.recent .replay-text {
		padding: 8px 12px;
	}


	.recent-channels {
		margin-top: 12px;
	}

	/* The x that takes a channel or replay off Recently watched: shows on hover (always on touch screens). */
	.remove {
		display: grid;
		place-items: center;
		flex: none;
		width: 30px;
		height: 30px;
		padding: 0;
		border: none;
		border-radius: 50%;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
		opacity: 0;
	}

	.remove:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.recent:hover .remove,
	.remove:focus-visible {
		opacity: 1;
	}

	@media (hover: none) {
		.remove {
			opacity: 1;
		}
	}

	/* On a replay it sits over the top right corner of the picture. */
	.replays .recent {
		position: relative;
	}

	.replays .recent .remove {
		position: absolute;
		top: 6px;
		right: 6px;
		z-index: 1;
		background: rgb(0 0 0 / 0.6);
		color: #fff;
	}

	.replays .recent .remove:hover {
		background: rgb(0 0 0 / 0.85);
	}

	.replay-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 10px 12px;
		min-width: 0;
	}

	.pluto-cats {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		margin: 0 0 18px;
	}

	.pluto-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
		gap: 12px;
	}

	.pluto-card {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--rule);
		border-radius: 13px;
		background: linear-gradient(180deg, color-mix(in srgb, var(--surface-2) 55%, var(--surface)) 0%, var(--surface) 100%);
		text-decoration: none;
		color: var(--ink);
		overflow: hidden;
		transition: border-color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease;
	}

	.pluto-card:hover {
		border-color: var(--accent);
		transform: translateY(-2px);
		box-shadow: 0 10px 24px -10px rgb(0 0 0 / 50%);
	}

	.pluto-thumb {
		position: relative;
		aspect-ratio: 16 / 9;
		background:
			radial-gradient(circle at 80% 20%, hsl(var(--ch-hue) 45% 32% / 0.4), transparent 60%),
			linear-gradient(155deg, hsl(var(--ch-hue) 26% 18%) 0%, hsl(var(--ch-hue) 22% 10%) 100%);
		overflow: hidden;
	}

	.pluto-thumb-img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.pluto-thumb::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(180deg, rgb(0 0 0 / 48%) 0%, transparent 45%, rgb(0 0 0 / 55%) 100%);
		pointer-events: none;
	}

	.pluto-thumb-top {
		position: absolute;
		top: 8px;
		left: 8px;
		right: 8px;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.pluto-logo-badge {
		height: 26px;
		max-width: 96px;
		padding: 3px 8px;
		border-radius: 7px;
		background: rgb(12 12 16 / 78%);
		backdrop-filter: blur(6px);
		border: 1px solid rgb(255 255 255 / 14%);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.pluto-logo-badge img {
		max-width: 100%;
		max-height: 100%;
		object-fit: contain;
	}

	.pluto-thumb-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 4px;
		z-index: 1;
		background: rgb(0 0 0 / 55%);
	}

	.pluto-thumb-bar span {
		display: block;
		height: 100%;
		background: var(--accent);
	}

	.pluto-body {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 11px 13px 13px;
	}

	.pluto-head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.pluto-num {
		font-size: var(--text-2xs);
		font-weight: 700;
		color: #e5e7eb;
	}

	.pluto-name {
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pluto-live-pill {
		font-size: 0.65rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		padding: 2px 7px;
		border-radius: 999px;
		background: rgb(220 38 38 / 88%);
		color: #fff;
		flex-shrink: 0;
	}

	.pluto-title {
		font-size: var(--text-md);
		font-weight: 600;
		line-height: 1.3;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.pluto-ep {
		font-size: var(--text-xs);
		color: var(--ink-soft);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pluto-left {
		font-size: var(--text-2xs);
		color: var(--ink-faint);
		white-space: nowrap;
		flex-shrink: 0;
	}

	.pluto-next {
		margin: 3px 0 0;
		font-size: var(--text-2xs);
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pluto-next span {
		color: var(--ink-soft);
	}

	.pluto-more {
		margin-top: 16px;
		display: flex;
		justify-content: center;
	}

	.ch-thumb {
		width: 44px;
		height: 34px;
		border-radius: 8px;
		flex-shrink: 0;
		display: grid;
		place-items: center;
		font-size: var(--text-2xs);
		font-weight: 800;
		letter-spacing: 0.03em;
		color: #f3f4f6;
		background: linear-gradient(145deg, hsl(var(--ch-hue) 44% 30%) 0%, hsl(var(--ch-hue) 34% 16%) 100%);
		border: 1px solid hsl(var(--ch-hue) 50% 45% / 0.35);
	}

	.ch-body {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
		flex: 1;
		overflow: hidden;
	}

	.ch-meta {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		overflow: hidden;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-2xs);
		font-weight: 700;
		padding: 1px 7px;
		border-radius: 999px;
	}

	.status-pill.online {
		background: color-mix(in srgb, #22c55e 16%, transparent);
		color: #4ade80;
		border: 1px solid color-mix(in srgb, #22c55e 38%, transparent);
	}

	.status-pill.offline {
		background: color-mix(in srgb, #ef4444 14%, transparent);
		color: #f87171;
		border: 1px solid color-mix(in srgb, #ef4444 35%, transparent);
	}
</style>
