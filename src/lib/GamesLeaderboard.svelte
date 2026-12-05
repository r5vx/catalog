<script lang="ts">
	/*
	 * The Games page's leaderboard: the person's own best streak and their friends', one board at a
	 * time. Boards are split by game, level or genre, and how it was answered (multiple choice or
	 * typed), so an easy streak never sits beside a hard one (owner, 2026-12-04). Board names are
	 * gameScores.ts's: "anisong|easy|choice", "catasong|rap|typed", "catasong-day|rap|choice",
	 * "freeze|hard", "freeze-day". Friends' bests come from the meeting point (worker /v1/games).
	 */
	import { onMount, tick } from 'svelte';
	import Avatar from './Avatar.svelte';
	import { recentHighScores, type Player } from './gameHighScores';

	type Option = { value: string; label: string };
	type Answer = { online: boolean; me: Player | null; friends: Player[]; mine: Record<string, number>; error: string };

	let {
		anisongLevels,
		genres,
		freezeLevels,
		mine,
		myName
	}: { anisongLevels: Option[]; genres: { key: string; label: string }[]; freezeLevels: Option[]; mine: Record<string, number>; myName: string } = $props();

	let game = $state<'anisong' | 'catasong' | 'freeze'>('anisong');
	let answerMode = $state<'choice' | 'typed'>('choice');
	let daily = $state(false);
	let anisongLevel = $state('easy');
	let freezeLevel = $state('easy');
	let genre = $state('rap');

	let answer = $state<Answer | null>(null);
	let loading = $state(true);

	onMount(() => {
		fetch('/api/games/leaderboard')
			.then((r) => (r.ok ? r.json() : null))
			.then((data: Answer | null) => (answer = data))
			.catch(() => null)
			.finally(() => (loading = false));
	});

	/** The board on show. */
	const board = $derived(
		game === 'anisong'
			? `anisong|${anisongLevel}|${answerMode}`
			: game === 'catasong'
				? `${daily ? 'catasong-day' : 'catasong'}|${genre}|${answerMode}`
				: daily
					? 'freeze-day'
					: `freeze|${freezeLevel}`
	);

	/** The person's own bests: from this computer, which is always up to date. */
	const own = $derived(answer?.mine ?? mine);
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

	const unit = $derived(daily && game !== 'anisong' ? 'days' : 'in a row');
	const hasModes = $derived(game !== 'freeze');
	const highScores = $derived(recentHighScores(answer?.friends ?? [], anisongLevels, freezeLevels, genreOptions));
	const scoreDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	let controls: HTMLDivElement;

	async function showBoard(board: (typeof highScores)[number]['board']) {
		game = board.game;
		daily = board.game !== 'anisong' && board.daily;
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
	<h2 id="leaderboard-title">Leaderboard</h2>

	{#if highScores.length}
		<h3 id="friend-scores-title">Recent friend high scores</h3>
		<ul class="high-scores" aria-labelledby="friend-scores-title">
			{#each highScores as item (`${item.friend.id}|${item.key}`)}
				<li>
					<button type="button" onclick={() => showBoard(item.board)}>
						<span class="score-summary">
							<strong>{item.friend.name}</strong> · {item.game}
							<span class="score-settings">{item.settings}</span>
						</span>
						<span class="score-value tabular">
							<strong>{item.score}</strong> <span class="unit">{item.board.game !== 'anisong' && item.board.daily ? 'days' : 'in a row'}</span>
							<time datetime={new Date(item.at).toISOString()}>{scoreDate.format(item.at)}</time>
						</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="controls" role="group" aria-label="Leaderboard settings" tabindex="-1" bind:this={controls}>
		<div class="seg" role="group" aria-label="Game">
			<button type="button" class:active={game === 'anisong'} onclick={() => (game = 'anisong')}>Anisong</button>
			<button type="button" class:active={game === 'catasong'} onclick={() => (game = 'catasong')}>Catasong</button>
			<button type="button" class:active={game === 'freeze'} onclick={() => (game = 'freeze')}>Freeze Frame</button>
		</div>
		{#if game !== 'anisong'}
			<div class="seg" role="group" aria-label="Daily or Endless">
				<button type="button" class:active={!daily} onclick={() => (daily = false)}>Endless</button>
				<button type="button" class:active={daily} onclick={() => (daily = true)}>Daily</button>
			</div>
		{/if}
		{#if hasModes}
			<div class="seg" role="group" aria-label="How you answer">
				<button type="button" class:active={answerMode === 'choice'} onclick={() => (answerMode = 'choice')}>Multiple choice</button>
				<button type="button" class:active={answerMode === 'typed'} onclick={() => (answerMode = 'typed')}>Type it</button>
			</div>
		{/if}
		{#if game === 'anisong'}
			<div class="seg" role="group" aria-label="Level">
				{#each anisongLevels as option (option.value)}
					<button type="button" class:active={anisongLevel === option.value} onclick={() => (anisongLevel = option.value)}>{option.label}</button>
				{/each}
			</div>
		{:else if game === 'catasong'}
			<select class="genre" bind:value={genre} aria-label="Genre">
				{#each genreOptions as option (option.key)}
					<option value={option.key}>{option.label}</option>
				{/each}
			</select>
		{:else if !daily}
			<div class="seg" role="group" aria-label="Level">
				{#each freezeLevels as option (option.value)}
					<button type="button" class:active={freezeLevel === option.value} onclick={() => (freezeLevel = option.value)}>{option.label}</button>
				{/each}
			</div>
		{/if}
	</div>

	<ol class="rows">
		{#each rows as row (row.person.id || 'me')}
			<li class:me={row.person.me}>
				<span class="place tabular">{row.best ? row.place : '–'}</span>
				<Avatar id={row.person.id} name={row.person.name} rev={row.person.avatar} size={30} />
				<span class="who">{row.person.name}{#if row.person.me}<span class="you">You</span>{/if}</span>
				<span class="best tabular">{#if row.best}<strong>{row.best}</strong> <span class="unit">{unit}</span>{:else}<span class="unit">No streak yet</span>{/if}</span>
			</li>
		{/each}
	</ol>

	{#if !loading && answer && !answer.online}
		<p class="note">Friends' streaks show here once Catalog is online (Settings → Online).</p>
	{:else if !loading && answer?.error}
		<p class="note">{answer.error === 'old-server' ? "Friends' streaks aren't available yet." : "Friends' streaks couldn't be loaded."}</p>
	{:else if !loading && answer?.online && rows.length === 1}
		<p class="note">No friend has a streak here yet.</p>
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
		list-style: none;
		margin: 0 0 16px;
		padding: 0;
	}
	.high-scores button {
		display: flex;
		justify-content: space-between;
		gap: 8px 16px;
		flex-wrap: wrap;
		width: 100%;
		padding: 6px 10px;
		border: 0;
		border-radius: 8px;
		background: none;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
	}
	.high-scores button:hover {
		background: var(--surface-2);
	}
	.score-settings,
	.high-scores time {
		display: block;
		color: var(--ink-faint);
		font-size: 0.8rem;
	}
	.score-value {
		margin-left: auto;
		text-align: right;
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
	}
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
