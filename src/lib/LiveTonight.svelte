<script lang="ts">
	/**
	 * The top of Live TV's schedule (the "Tonight" look the owner picked, 2026-12-09): the best game
	 * on now big on the left with its score, and down the right what else is on and what's coming up
	 * (2026-12-09: no half-empty rows of cards). Everything below it (each sport's list) is unchanged.
	 */
	import GameArt from '$lib/GameArt.svelte';
	import { bestChannel, channelsBestFirst, hasFavorite, isOnNow, sportLabel, watchHref, whenText, type LiveGame } from '$lib/live';

	let {
		games,
		now,
		favorites,
		onMenu
	}: {
		games: LiveGame[];
		now: number;
		favorites: Set<string>;
		onMenu: (event: MouseEvent, game: LiveGame) => void;
	} = $props();

	/** Rows beside the big game: what's on now, then what's coming up, so the side is always full. */
	const SIDE_ROWS = 7;

	/** What makes a game worth the top: a favorite team, then a score going, then team logos, then a picture. */
	function rank(g: LiveGame): number {
		return (
			(hasFavorite(g, favorites) ? 8 : 0) +
			(g.score?.state === 'in' ? 4 : 0) +
			(g.art?.teams.length === 2 ? 2 : 0) +
			(g.poster ? 1 : 0)
		);
	}
	const onNow = $derived(games.filter((g) => isOnNow(g, now)).sort((a, b) => rank(b) - rank(a)));
	const pictured = (g: LiveGame) => g.art?.teams.length === 2 || Boolean(g.poster);
	/** Nothing with a picture on now: the next one coming up, so the top is never empty. */
	const top = $derived(
		onNow.find(pictured) ??
			games
				.filter((g) => !isOnNow(g, now) && g.start > now && pictured(g))
				.sort((a, b) => rank(b) - rank(a) || a.start - b.start)
				.find((g) => g.start - now < 36 * 3_600_000) ??
			null
	);
	const topLive = $derived(Boolean(top && isOnNow(top, now)));
	const soon = $derived(games.filter((g) => g !== top && !isOnNow(g, now) && g.start > now).sort((a, b) => a.start - b.start));
	const onRows = $derived(onNow.filter((g) => g !== top).slice(0, soon.length ? SIDE_ROWS - 2 : SIDE_ROWS));
	const soonRows = $derived(soon.slice(0, SIDE_ROWS - onRows.length));

	const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
	const playOf = (g: LiveGame) => watchHref(bestChannel(g), g);
	/** The two sides' names, from the team logos when known, else from the title ("A vs B", "A at B"). */
	function sides(g: LiveGame): [string, string] | null {
		if (g.art?.teams.length === 2) return [g.art.teams[0].name, g.art.teams[1].name];
		const m = g.title.match(/^(.+?)\s+(?:vs\.?|v|at|@|-)\s+(.+)$/i);
		return m ? [m[1], m[2]] : null;
	}
	const scoring = (g: LiveGame) => Boolean(g.score && g.score.state !== 'pre');
	const sameDay = (at: number) => new Date(at).toDateString() === new Date(now).toDateString();
</script>

{#snippet row(game: LiveGame, live: boolean)}
	{@const teams = game.art?.teams.length === 2 ? game.art.teams : null}
	<li>
		<a class="row" href={playOf(game)} oncontextmenu={(e) => onMenu(e, game)}>
			{#if teams}
				<span class="row-logos" aria-hidden="true"><img src={teams[0].logo} alt="" /><img src={teams[1].logo} alt="" /></span>
			{:else}
				<span class="row-art" aria-hidden="true"><GameArt art={game.art} sport={game.sport} poster={game.poster} /></span>
			{/if}
			<span class="row-text">
				<span class="row-title">{game.title}</span>
				<span class="row-league">{game.league || sportLabel(game.sport)}{#if live && scoring(game) && game.score?.detail}{' · '}{game.score.detail}{/if}</span>
			</span>
			{#if live && scoring(game)}
				<b class="row-score">{game.score?.a}–{game.score?.b}</b>
			{:else if live}
				<span class="row-live"><i></i>Live</span>
			{:else}
				<span class="row-time">{sameDay(game.start) ? time(game.start) : whenText(game, now)}</span>
			{/if}
		</a>
	</li>
{/snippet}

{#if top || onRows.length || soonRows.length}
	<div class="tonight" class:solo={!top}>
		{#if top}
			{@const teams = top.art?.teams.length === 2 ? top.art.teams : null}
			<a
				class="hero"
				href={playOf(top)}
				oncontextmenu={(e) => onMenu(e, top)}
				style:--a={teams?.[0].color || '#3a3f4a'}
				style:--b={teams?.[1].color || '#23262d'}
			>
				{#if !teams && top.poster}<img class="hero-poster" src={top.poster} alt="" />{/if}
				<span class="hero-shade" aria-hidden="true"></span>
				<span class="hero-top">
					{#if topLive}
						<span class="live-tag"><i></i>LIVE</span>
					{:else}
						<span class="live-tag soon">{whenText(top, now)}</span>
					{/if}
					<span class="hero-league">{[sportLabel(top.sport), top.league, scoring(top) ? top.score?.detail : ''].filter(Boolean).join(' · ')}</span>
				</span>
				{#if teams}
					<span class="hero-match">
						<span class="hero-team">
							<img src={teams[0].logo} alt="" />
							<b>{teams[0].name}</b>
						</span>
						<span class="hero-score">
							{#if scoring(top)}
								<span>{top.score?.a}</span><i>–</i><span>{top.score?.b}</span>
							{:else}
								<span class="hero-vs">vs</span>
							{/if}
						</span>
						<span class="hero-team">
							<img src={teams[1].logo} alt="" />
							<b>{teams[1].name}</b>
						</span>
					</span>
				{:else}
					<span class="hero-title">{top.title}</span>
				{/if}
				<span class="hero-watch">
					<span class="watch-btn">
						<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
						Watch
					</span>
					<span class="hero-channels">
						{channelsBestFirst(top).slice(0, 2).map((c) => c.name).join(' · ')}{top.channels.length > 2 ? ` · +${top.channels.length - 2} more` : ''}
					</span>
				</span>
			</a>
		{/if}

		{#if onRows.length || soonRows.length}
			<aside class="side">
				{#if onRows.length}
					<div class="head"><h2>On now</h2><span class="faint">{onNow.length}</span></div>
					<ul class="rows">{#each onRows as game (game.id)}{@render row(game, true)}{/each}</ul>
				{/if}
				{#if soonRows.length}
					<div class="head"><h2>Coming up</h2></div>
					<ul class="rows">{#each soonRows as game (game.id)}{@render row(game, false)}{/each}</ul>
				{/if}
			</aside>
		{/if}
	</div>
{/if}

<style>
	/* The big game on the left, what's on and coming up down the right. */
	.tonight {
		display: grid;
		grid-template-columns: minmax(0, 1.6fr) minmax(300px, 1fr);
		gap: 14px;
		align-items: stretch;
	}
	.tonight.solo { grid-template-columns: minmax(0, 1fr); }
	.head { display: flex; align-items: baseline; gap: 8px; margin: 2px 4px 4px; }
	.head h2 { margin: 0; font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-soft); }
	.rows + .head { margin-top: 10px; }

	/* The best game on now, in its teams' colors. */
	.hero {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 20px 24px;
		min-height: 240px;
		border-radius: 18px;
		overflow: hidden;
		isolation: isolate;
		color: #fff;
		text-decoration: none;
		background:
			radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--a) 70%, transparent), transparent 60%),
			radial-gradient(120% 140% at 100% 100%, color-mix(in srgb, var(--b) 70%, transparent), transparent 60%),
			#121419;
		border: 1px solid rgb(255 255 255 / 8%);
		box-shadow: 0 18px 40px -22px rgb(0 0 0 / 80%);
		transition: transform 0.15s ease, box-shadow 0.15s ease;
	}
	.hero:hover { transform: translateY(-2px); box-shadow: 0 22px 46px -22px rgb(0 0 0 / 90%); }
	.hero-poster { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; z-index: -2; }
	.hero-shade {
		position: absolute;
		inset: 0;
		z-index: -1;
		background: linear-gradient(180deg, rgb(0 0 0 / 10%), rgb(0 0 0 / 55%));
	}
	.hero-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
	.live-tag {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 9px;
		border-radius: 6px;
		background: #e5383b;
		font: 800 var(--text-2xs)/1 var(--body);
		letter-spacing: 0.1em;
	}
	.live-tag.soon { background: rgb(255 255 255 / 16%); letter-spacing: 0.02em; }
	.live-tag i { width: 7px; height: 7px; border-radius: 50%; background: #fff; animation: pulse 1.6s ease-in-out infinite; }
	@keyframes pulse { 50% { opacity: 0.35; } }
	.hero-league { font: 600 var(--text-sm)/1.2 var(--body); color: rgb(255 255 255 / 85%); }
	.hero-match {
		flex: 1;
		width: 100%;
		max-width: 560px;
		margin: 0 auto;
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: 18px;
	}
	.hero-team { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; min-width: 0; }
	.hero-team img { width: 72px; height: 72px; object-fit: contain; filter: drop-shadow(0 6px 14px rgb(0 0 0 / 55%)); }
	.hero-team b { font: 700 var(--text-lg)/1.2 var(--body); overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
	.hero-score {
		display: flex;
		align-items: center;
		gap: 12px;
		font: 800 3rem/1 var(--display);
		font-variant-numeric: tabular-nums;
		text-shadow: 0 4px 18px rgb(0 0 0 / 50%);
	}
	.hero-score i { font-style: normal; opacity: 0.5; }
	.hero-vs { font-size: var(--text-xl); opacity: 0.7; }
	.hero-title { flex: 1; display: flex; align-items: flex-end; font: 700 1.8rem/1.15 var(--display); text-shadow: 0 2px 12px rgb(0 0 0 / 60%); }
	.hero-watch { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
	.watch-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 9px 18px;
		border-radius: 999px;
		background: #fff;
		color: #111;
		font: 700 var(--text-md)/1 var(--body);
	}
	.hero-channels { font-size: var(--text-sm); color: rgb(255 255 255 / 80%); }

	.side {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 12px 10px;
		border-radius: 18px;
		background: var(--surface);
		border: 1px solid var(--rule);
		min-width: 0;
	}
	.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
	.tonight.solo .rows { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 2px 12px; }
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px;
		border-radius: 10px;
		color: var(--ink);
		text-decoration: none;
		min-width: 0;
	}
	.row:hover { background: var(--surface-2); }
	.row-logos { display: flex; flex: none; width: 56px; }
	.row-logos img { width: 30px; height: 30px; object-fit: contain; }
	.row-logos img + img { margin-left: -4px; }
	.row-art { flex: none; width: 56px; aspect-ratio: 16 / 9; border-radius: 6px; overflow: hidden; }
	.row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
	.row-title { font-weight: 600; font-size: var(--text-md); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.row-league { font-size: var(--text-xs); color: var(--ink-faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.row-score { font: 800 var(--text-md)/1 var(--body); font-variant-numeric: tabular-nums; white-space: nowrap; }
	.row-time { font-size: var(--text-xs); font-weight: 600; color: var(--ink-soft); white-space: nowrap; font-variant-numeric: tabular-nums; }
	.row-live { display: inline-flex; align-items: center; gap: 5px; font-size: var(--text-2xs); font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #ff5a5f; }
	.row-live i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }

	@media (max-width: 900px) {
		.tonight { grid-template-columns: minmax(0, 1fr); }
	}
	@media (max-width: 640px) {
		.hero { padding: 16px; min-height: 0; }
		.hero-team img { width: 48px; height: 48px; }
		.hero-score { font-size: 2.1rem; }
	}
</style>
