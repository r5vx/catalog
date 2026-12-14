<script lang="ts">
	/*
	 * The Games page's global leaderboard: the person's own best streak and everyone else's on
	 * Catalog, one board at a time. Boards are split by game, level or genre, and how it was answered (multiple choice or
	 * typed), so an easy streak never sits beside a hard one (owner, 2026-12-04). Board names are
	 * gameScores.ts's: "anisong|easy|choice", "catasong|rap|typed", "catasong-day|rap|choice",
	 * "freeze|hard", "freeze-day". The others' bests come from the meeting point (worker /v1/games),
	 * which calls them `friends` though it's everyone.
	 */
	import { onMount, tick } from 'svelte';
	import Avatar from './Avatar.svelte';
	import StyledName from './StyledName.svelte';
	import { shownName } from './profanity';
	import SelectMenu from './SelectMenu.svelte';
	import { ANIME_GAME_NAME } from './gameNames';
	import { recentHighScores, streakUnit, type Player } from './gameHighScores';
	import { scoresCache, type LeaderboardAnswer } from './gamesCache';

	type Option = { value: string; label: string };

	let {
		anisongLevels,
		genres,
		freezeLevels,
		mine,
		myName,
		profile
	}: { anisongLevels: Option[]; genres: { key: string; label: string }[]; freezeLevels: Option[]; mine: Record<string, number>; myName: string; profile: number } = $props();

	let game = $state<'anisong' | 'catasong' | 'freeze'>('anisong');
	let answerMode = $state<'choice' | 'typed'>('choice');
	let daily = $state(false);
	let anisongLevel = $state('easy');
	let freezeLevel = $state('easy');
	let genre = $state('rap');

	let answer = $state<LeaderboardAnswer | null>(null);
	let loading = $state(true);

	onMount(() => {
		const scope = String(profile);
		answer = scoresCache.read(scope);
		loading = answer === null;
		const request = new AbortController();
		fetch('/api/games/leaderboard', { signal: request.signal })
			.then((r) => (r.ok ? r.json() : null))
			.then((data: LeaderboardAnswer | null) => {
				if (request.signal.aborted || !data || (data.error && answer)) return;
				scoresCache.write(scope, data);
				answer = data;
			})
			.catch(() => null)
			.finally(() => { if (!request.signal.aborted) loading = false; });
		return () => request.abort();
	});

	/** The board on show. */
	const board = $derived(
		game === 'anisong'
			? `${daily ? 'anisong-day|easy' : `anisong|${anisongLevel}`}|${answerMode}`
			: game === 'catasong'
				? `${daily ? 'catasong-day' : 'catasong'}|${genre}|${answerMode}`
				: daily
					? 'freeze-day'
					: `freeze|${freezeLevel}`
	);

	/** The person's own bests: from this computer, which is always up to date. */
	const own = $derived(mine);
	const me = $derived<Player>({ id: answer?.me?.id ?? '', name: answer?.me?.name ?? myName, avatar: answer?.me?.avatar ?? 0, bests: own, me: true });

	/** Everyone with a streak on this board, best first; the person themself always. Ties share a place. */
	const rows = $derived.by(() => {
		const people = [me, ...(answer?.friends ?? []).filter((friend) => (friend.bests[board] ?? 0) > 0)];
		const sorted = people
			.map((person) => ({ person, best: person.bests[board] ?? 0 }))
			.sort((a, b) => b.best - a.best || Number(Boolean(b.person.me)) - Number(Boolean(a.person.me)) || a.person.name.localeCompare(b.person.name));
		let place = 0;
		let last = -1;
		return sorted.map((row, i) => {
			if (row.best !== last) place = i + 1;
			last = row.best;
			return { ...row, place };
		});
	});

	/** Catasong genres: the featured ones, plus any genre someone here has a streak in. */
	const genreOptions = $derived.by(() => {
		const list = [...genres];
		const seen = new Set(list.map((g) => g.key));
		for (const person of [me, ...(answer?.friends ?? [])]) {
			for (const key of Object.keys(person.bests)) {
				const parts = key.split('|');
				if ((parts[0] === 'catasong' || parts[0] === 'catasong-day') && parts[1] && !seen.has(parts[1]) && !parts[1].startsWith('q:')) {
					seen.add(parts[1]);
					list.push({ key: parts[1], label: parts[1] });
				}
			}
		}
		return list;
	});

	const hasModes = $derived(game !== 'freeze');
	const highScores = $derived(recentHighScores(answer?.friends ?? [], anisongLevels, freezeLevels, genreOptions));
	let feedWidth = $state(0);
	let feedRows = $state(2);
	const feedColumns = $derived(Math.max(1, Math.min(5, Math.floor((feedWidth + 10) / 164))));
	const feedSlots = $derived(feedRows * feedColumns);
	const scoreDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	let controls: HTMLDivElement;

	async function showBoard(board: (typeof highScores)[number]['board']) {
		game = board.game;
		daily = board.daily;
		if (board.game === 'anisong') {
			anisongLevel = board.level;
			answerMode = board.mode;
		} else if (board.game === 'catasong') {
			genre = board.genre;
			answerMode = board.mode;
		} else if (!board.daily) {
			freezeLevel = board.level;
		}
		await tick();
		controls.focus();
	}
</script>

<section class="leaderboard" aria-labelledby="leaderboard-title">
	<h2 id="leaderboard-title">Global leaderboard</h2>

		<h3 id="friend-scores-title">Recent high scores</h3>
		<ul class="high-scores" aria-labelledby="friend-scores-title" aria-busy={loading} style:--columns={feedColumns} bind:clientWidth={feedWidth}>
			{#each highScores.slice(0, feedSlots) as item (`${item.friend.id}|${item.key}`)}
				<li data-game={item.board.game}>
					<button type="button" onclick={() => showBoard(item.board)}>
						<svg class="score-art" width="78" height="78" viewBox="0 0 80 80" fill="none" aria-hidden="true">
							{#if item.board.game === 'freeze'}
								<rect x="9" y="16" width="62" height="48" rx="6" />
								<path d="M18 16v48m44-48v48M9 28h9m-9 12h9m-9 12h9m44-24h9m-9 12h9m-9 12h9M24 52l11-15 9 9 6-6 6 12" />
								<circle cx="49" cy="32" r="4" />
							{:else if item.board.game === 'anisong'}
								<rect x="9" y="20" width="62" height="39" rx="6" />
								<path d="m29 20 11-10 11 10M27 66h26M16 51l12-7v-8h9v15h8v-8h10v4h8" />
								<circle cx="53" cy="33" r="4" />
							{:else}
								<circle cx="40" cy="40" r="30" />
								<circle cx="40" cy="40" r="12" />
								<circle cx="40" cy="40" r="2" />
								<path d="M40 17a23 23 0 0 1 23 23M40 63a23 23 0 0 1-23-23" />
							{/if}
						</svg>
						<span class="score-person">
							<Avatar id={item.friend.id} name={shownName(item.friend)} rev={item.friend.avatar} size={40} />
							<strong><StyledName name={shownName(item.friend)} look={item.friend.nameStyle} /></strong>
						</span>
						<span class="score-summary">
							<strong>{item.game}</strong>
							<span class="score-settings">{item.settings}</span>
						</span>
						<span class="score-value tabular">
							<strong>{item.score}</strong> <span class="unit">{streakUnit(item.board.daily)}</span>
						</span>
						<time datetime={new Date(item.at).toISOString()}>{scoreDate.format(item.at)}</time>
					</button>
				</li>
			{/each}
			<!-- Placeholders while loading, or to fill out a row; none when there's nothing to show. -->
			{#each Array(!loading && !highScores.length ? 0 : Math.max(0, (feedRows === 2 ? feedSlots : Math.min(feedSlots, highScores.length)) - highScores.length)) as _, i (i)}
				<li class="empty-card" aria-hidden="true"></li>
			{/each}
		</ul>
		<div class="feed-footer">
			{#if highScores.length > feedSlots}
				<button type="button" class="btn action-chip feed-more" onclick={() => (feedRows += 2)}>Show more</button>
			{:else if !loading && !highScores.length}
				<span>No recent high scores.</span>
			{/if}
		</div>

	<div class="controls" role="group" aria-label="Leaderboard settings" tabindex="-1" bind:this={controls}>
		<div class="seg" role="group" aria-label="Game">
			<button type="button" class:active={game === 'anisong'} onclick={() => (game = 'anisong')}>{ANIME_GAME_NAME}</button>
			<button type="button" class:active={game === 'catasong'} onclick={() => (game = 'catasong')}>Catasong</button>
			<button type="button" class:active={game === 'freeze'} onclick={() => (game = 'freeze')}>Freeze Frame</button>
		</div>
		<div class="seg" role="group" aria-label="Daily or Endless">
			<button type="button" class:active={!daily} onclick={() => (daily = false)}>Endless</button>
			<button type="button" class:active={daily} onclick={() => (daily = true)}>Daily</button>
		</div>
		{#if hasModes}
			<div class="seg" role="group" aria-label="How you answer">
				<button type="button" class:active={answerMode === 'choice'} onclick={() => (answerMode = 'choice')}>Multiple choice</button>
				<button type="button" class:active={answerMode === 'typed'} onclick={() => (answerMode = 'typed')}>Type it</button>
			</div>
		{/if}
		{#if game === 'anisong' && !daily}
			<div class="seg" role="group" aria-label="Level">
				{#each anisongLevels as option (option.value)}
					<button type="button" class:active={anisongLevel === option.value} onclick={() => (anisongLevel = option.value)}>{option.label}</button>
				{/each}
			</div>
		{:else if game === 'catasong'}
			<SelectMenu
				ariaLabel="Genre"
				value={genre}
				options={genreOptions.map((option) => ({ value: option.key, label: option.label }))}
				onchange={(next) => (genre = next)}
			/>
		{:else if game === 'freeze' && !daily}
			<div class="seg" role="group" aria-label="Level">
				{#each freezeLevels as option (option.value)}
					<button type="button" class:active={freezeLevel === option.value} onclick={() => (freezeLevel = option.value)}>{option.label}</button>
				{/each}
			</div>
		{/if}
	</div>

	<ol class="rows" aria-busy={loading}>
		{#each rows as row (row.person.id || 'me')}
			<li class:me={row.person.me}>
				<span class="place tabular">{row.best ? row.place : '–'}</span>
				<Avatar id={row.person.id} name={shownName(row.person)} rev={row.person.avatar} size={30} />
				<span class="who"><StyledName name={shownName(row.person)} look={row.person.nameStyle} />{#if row.person.me}<span class="you">You</span>{/if}</span>
				<span class="best tabular">{#if row.best}<strong>{row.best}</strong> <span class="unit">{streakUnit(daily)}</span>{:else}<span class="unit">No streak yet</span>{/if}</span>
			</li>
		{/each}
		{#if loading}
			<li class="empty-row" aria-hidden="true"></li>
			<li class="empty-row" aria-hidden="true"></li>
		{/if}
	</ol>

	{#if !loading && answer && !answer.online}
		<p class="note">Everyone's streaks show here once Catalog is online (Settings → Online).</p>
	{:else if !loading && answer?.error}
		<p class="note">{answer.error === 'old-server' ? "The leaderboard isn't available yet." : "The leaderboard couldn't be loaded."}</p>
	{:else if !loading && answer?.online && rows.length === 1}
		<p class="note">Nobody else has a streak here yet.</p>
	{/if}
</section>

<style>
	.leaderboard {
		max-width: 1100px;
		margin-top: 32px;
		padding: 20px;
		border-radius: 18px;
		background: var(--surface);
		border: 1px solid var(--rule);
	}
	h2 {
		margin: 0 0 14px;
		font-family: var(--display);
		font-size: 1.4rem;
	}
	h3 {
		margin: 0 0 6px;
		font-size: 0.9rem;
	}
	.high-scores {
		display: grid;
		grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
		grid-auto-rows: 174px;
		gap: 10px;
		list-style: none;
		margin: 0 0 16px;
		padding: 0;
	}
	.high-scores li { min-width: 0; }
	.empty-card, .empty-row {
		border-radius: 12px;
		background: var(--surface-2);
	}
	.high-scores[aria-busy='true'] .empty-card, .empty-row {
		background: linear-gradient(var(--rule), var(--rule)) 13px 15px / 44% 12px no-repeat,
			linear-gradient(var(--rule), var(--rule)) 13px 40px / 66% 9px no-repeat, var(--surface-2);
	}
	.feed-footer { min-height: 44px; font-size: .86rem; color: var(--ink-faint); }
	.high-scores button {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		display: grid;
		grid-template-rows: auto 1fr auto auto;
		gap: 6px;
		width: 100%;
		height: 100%;
		padding: 10px;
		border: 1px solid color-mix(in srgb, var(--game-color) 36%, var(--game-paper));
		border-radius: 12px;
		background: radial-gradient(ellipse at top right, color-mix(in srgb, var(--game-color) 22%, var(--game-paper)), var(--game-paper) 70%);
		color: #f8f5ff;
		text-align: left;
		line-height: 1.3;
		cursor: pointer;
	}
	.high-scores button:hover {
		border-color: var(--game-color);
	}
	.high-scores li[data-game='anisong'] { --game-color: #98e9ff; --game-paper: #16192e; }
	.high-scores li[data-game='catasong'] { --game-color: #87e9b0; --game-paper: #12251e; }
	.high-scores li[data-game='freeze'] { --game-color: #ffc38d; --game-paper: #261b1a; }
	.score-art { position: absolute; top: -4px; right: -6px; z-index: -1; stroke: var(--game-color); stroke-width: 2.5; opacity: .24; }
	.score-person { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
	.score-person strong { min-width: 0; filter: drop-shadow(0 1px 2px #000c); line-height: 1.15; }
	.score-settings,
	.high-scores time {
		display: block;
		color: #c7c3d0;
		font-size: 0.8rem;
	}
	.high-scores time { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.score-value {
		color: var(--game-color);
	}
	.score-value strong { font-size: 1.6rem; line-height: 1; }
	.score-value .unit {
		color: inherit;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 14px;
	}
	.seg {
		display: inline-flex;
		flex-wrap: wrap;
		padding: 3px;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--rule);
	}
	.seg button {
		padding: 6px 13px;
		border: none;
		border-radius: 999px;
		background: none;
		color: var(--ink-soft);
		font-weight: 600;
		font-size: 0.86rem;
		cursor: pointer;
		transition:
			background 0.2s ease,
			color 0.2s ease;
	}
	.seg button.active {
		color: var(--ink);
		background: var(--accent-bg);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.genre {
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--surface-2);
		color: var(--ink);
		font-weight: 600;
		font-size: 0.86rem;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-height: 146px;
	}
	.empty-row { height: 46px; }
	.rows li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 12px;
		border-radius: 12px;
	}
	.rows li:nth-child(odd) {
		background: var(--surface-2);
	}
	.rows li.me {
		box-shadow: inset 0 0 0 1px var(--accent);
		background: var(--accent-bg);
	}
	.place {
		width: 1.8em;
		text-align: right;
		color: var(--ink-faint);
		font-weight: 700;
	}
	.rows li:first-child .place {
		color: var(--accent);
	}
	.who {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
	}
	.you {
		margin-left: 8px;
		padding: 1px 7px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 0.72rem;
		font-weight: 700;
	}
	.best strong {
		font-size: 1.1rem;
	}
	.unit {
		color: var(--ink-faint);
		font-size: 0.82rem;
	}
	.note {
		margin: 12px 0 0;
		color: var(--ink-faint);
		font-size: 0.86rem;
	}
	@media (max-width: 520px) {
		.leaderboard {
			padding: 14px;
		}
		.seg button {
			padding: 6px 10px;
		}
	}
</style>
