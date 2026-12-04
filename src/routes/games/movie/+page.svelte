<script lang="ts">
	/*
	 * Freeze Frame (Games → guess the movie): six frames from one film. The first is seen, and
	 * each miss or skip shows the next; six tries. Another film of the same series shows yellow.
	 * A film a day for everyone, or Endless with a streak. Everything about the round is on the
	 * server (src/lib/server/catasong/movie.ts): this page only gets the frames it may show.
	 */
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { withBack } from '$lib/back';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Level = (typeof data.levels)[number]['value'];
	type Try = { id?: number; text: string; verdict: 'wrong' | 'series' | 'skip' };
	type Play = { tries: Try[]; done: boolean; won: boolean };
	type Answer = { id: number; title: string; year: number | null; poster: string | null; director: string | null };
	type Stats = { played: number; won: number; streak: number; best: number; last: string | null; byFrame: number[] };
	type Round = { token: string | null; frames: string[]; play: Play; answer: Answer | null; streak: number; best: number; stats?: Stats; msToNext?: number };
	type Film = { id: number; title: string; year: number | null; poster: string | null };

	const endless = $derived(data.mode === 'endless');
	let level = $state<Level>('easy');
	let best = $state<Partial<Record<Level, number>>>(untrack(() => ({ ...data.best })));

	let round = $state<Round | null>(null);
	let loading = $state(false);
	let empty = $state(false);
	let problem = $state('');
	/** Which of the frames seen is on screen. */
	let shown = $state(0);
	let sending = $state(false);

	let typed = $state('');
	let suggestions = $state<Film[]>([]);
	let highlighted = $state(0);
	let guessEl = $state<HTMLInputElement | null>(null);
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let searchSeq = 0;

	/** Endless: the next round, asked for while this one is played, so Next is instant. */
	let ahead: { level: Level; round: Promise<Round | null> } | null = null;
	let started = $state(false);

	const play = $derived(round?.play ?? { tries: [], done: false, won: false });
	const frame = $derived(round?.frames[shown] ?? null);

	async function getJson<T>(url: string, init?: RequestInit): Promise<T | null> {
		try {
			const response = await fetch(url, init);
			if (!response.ok) return null;
			return (await response.json()) as T;
		} catch {
			return null;
		}
	}

	function take(next: Round | { empty: true } | null) {
		if (!next) {
			problem = 'Couldn’t reach TMDB. Try again in a moment.';
			return;
		}
		if ('empty' in next) {
			empty = true;
			round = null;
			return;
		}
		problem = '';
		empty = false;
		round = next;
		shown = next.frames.length - 1;
		if (next.msToNext) nextAt = Date.now() + next.msToNext;
		if (endless && next.best > (best[level] ?? 0)) best[level] = next.best;
	}

	async function loadToday() {
		loading = true;
		take(await getJson<Round | { empty: true }>('/api/games/movie?do=today'));
		loading = false;
	}

	/** The next round's first frame fetched by the browser too, so it shows at once. */
	function preload(next: Promise<Round | null>) {
		void next.then((r) => {
			if (r?.frames[0]) new Image().src = r.frames[0];
		});
	}

	function askRound(forLevel: Level): Promise<Round | null> {
		return getJson<Round | { empty: true }>(`/api/games/movie?do=round&level=${forLevel}`).then((r) => (r && !('empty' in r) ? r : null));
	}

	async function nextRound() {
		started = true;
		loading = true;
		typed = '';
		suggestions = [];
		const ready = ahead?.level === level ? ahead.round : null;
		ahead = null;
		const next = (await ready) ?? (await getJson<Round | { empty: true }>(`/api/games/movie?do=round&level=${level}`));
		take(next);
		loading = false;
		if (round) {
			ahead = { level, round: askRound(level) };
			preload(ahead.round);
			queueMicrotask(() => guessEl?.focus());
		}
	}

	function changeLevel(next: Level) {
		if (next === level) return;
		level = next;
		ahead = null;
		void fetch(`/api/games/movie?do=warm&level=${next}`);
		if (started) void nextRound();
	}

	function changeMode(next: 'daily' | 'endless') {
		if ((next === 'endless') === endless) return;
		void goto(next === 'endless' ? '?m=endless' : '?', { replaceState: true, noScroll: true });
	}

	// The day's game straight away; Endless once Start is pressed.
	$effect(() => {
		const mode = data.mode;
		untrack(() => {
			round = null;
			empty = false;
			started = false;
			if (mode === 'daily') void loadToday();
		});
	});

	async function send(guess: Film | null) {
		if (!round || play.done || sending) return;
		sending = true;
		typed = '';
		suggestions = [];
		const body = JSON.stringify({ token: round.token ?? undefined, guess: guess ? { id: guess.id, title: guess.title, year: guess.year } : null });
		const next = await getJson<Round | { empty: true }>('/api/games/movie', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
		sending = false;
		if (!next) {
			problem = endless ? 'That round is over. Press Next for another.' : 'Couldn’t send that guess.';
			return;
		}
		take(next);
		if (!play.done) queueMicrotask(() => guessEl?.focus());
	}

	function onInput() {
		highlighted = 0;
		clearTimeout(searchTimer);
		const query = typed.trim();
		if (query.length < 2) {
			suggestions = [];
			return;
		}
		const mine = ++searchSeq;
		searchTimer = setTimeout(async () => {
			const found = await getJson<Film[]>(`/api/games/movie?do=search&q=${encodeURIComponent(query)}`);
			if (mine === searchSeq) suggestions = found ?? [];
		}, 200);
	}

	function onGuessKey(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' && suggestions.length) {
			event.preventDefault();
			highlighted = (highlighted + 1) % suggestions.length;
		} else if (event.key === 'ArrowUp' && suggestions.length) {
			event.preventDefault();
			highlighted = (highlighted - 1 + suggestions.length) % suggestions.length;
		} else if (event.key === 'Enter' && suggestions[highlighted]) {
			event.preventDefault();
			void send(suggestions[highlighted]);
		} else if (event.key === 'Escape') suggestions = [];
	}

	/** Left and right go through the frames seen (not while typing a guess). */
	function onPageKey(event: KeyboardEvent) {
		if (!round || event.target instanceof HTMLInputElement) return;
		if (event.key === 'ArrowLeft') shown = Math.max(0, shown - 1);
		else if (event.key === 'ArrowRight') shown = Math.min(round.frames.length - 1, shown + 1);
		else if (event.key === 'Enter' && endless && play.done) void nextRound();
	}

	/** What the frame button says about that try. */
	function frameState(i: number): string {
		if (!round) return 'locked';
		if (play.won && i === play.tries.length) return 'right';
		// The try made while frame i was the newest.
		const tried = play.tries[i];
		if (tried) return tried.verdict;
		return i < round.frames.length ? 'open' : 'locked';
	}

	// The day's countdown, once it's over.
	let nextAt = $state(0);
	let now = $state(Date.now());
	$effect(() => {
		if (endless || !play.done || !nextAt) return;
		const timer = setInterval(() => {
			now = Date.now();
			if (now >= nextAt) void loadToday();
		}, 1000);
		return () => clearInterval(timer);
	});
	const nextText = $derived.by(() => {
		const left = Math.max(0, Math.round((nextAt - now) / 1000));
		const h = Math.floor(left / 3600);
		const m = Math.floor((left % 3600) / 60);
		const s = left % 60;
		return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
	});

	const pageOf = (id: number) => withBack(`/title/tmdb/movie:${id}`, endless ? '/games/movie?m=endless' : '/games/movie');
	const verdictText = $derived(play.won ? (play.tries.length ? `Got it on frame ${play.tries.length + 1}` : 'First frame') : 'The film was');
	const mostByFrame = $derived(Math.max(1, ...(round?.stats?.byFrame ?? [])));
</script>

<svelte:head>
	<title>Freeze Frame</title>
</svelte:head>

<svelte:window onkeydown={onPageKey} />

<div class="page">
	{#if frame}<div class="ambient" style:background-image="url('{frame}')" aria-hidden="true"></div>{/if}

	<div class="content">
		<a class="back" href="/games">← Games</a>

		<header class="top">
			<h1 class="title">Freeze Frame</h1>
			<p class="lede">Six frames from one film. Each miss shows another.</p>
		</header>

		<div class="pickers">
			<div class="seg" role="group" aria-label="Mode">
				<button type="button" class:active={!endless} onclick={() => changeMode('daily')}>Today’s film</button>
				<button type="button" class:active={endless} onclick={() => changeMode('endless')}>Endless</button>
			</div>
			{#if endless}
				<div class="seg" role="group" aria-label="Films">
					{#each data.levels as option (option.value)}
						<button type="button" class:active={level === option.value} onclick={() => changeLevel(option.value)}>{option.label}</button>
					{/each}
				</div>
			{/if}
		</div>

		<section class="stage">
			{#if endless}
				<div class="stats tabular">
					<span class="stat"><strong>{round?.streak ?? 0}</strong> streak</span>
					{#if best[level]}<span class="stat faint">best {best[level]}</span>{/if}
				</div>
			{:else if !endless && round?.stats?.played}
				<div class="stats tabular">
					<span class="stat"><strong>{round.stats.streak}</strong> day streak</span>
					<span class="stat faint">best {round.stats.best}</span>
				</div>
			{/if}

			{#if endless && !started}
				<div class="intro">
					<button type="button" class="start" onclick={nextRound}>Start</button>
				</div>
			{:else if empty}
				<p class="note">{level === 'mine' && endless ? 'None of the films in your library have six frames on TMDB.' : 'No film right now. TMDB may be down.'}</p>
			{:else if !round}
				<div class="screen loading-screen" aria-busy="true"><span class="spinner"></span></div>
			{:else}
				<div class="screen">
					{#key frame}
						{#if frame}<img class="frame" src={frame} alt="Frame {shown + 1} of the film" />{/if}
					{/key}
					{#if loading}<span class="spinner over"></span>{/if}
					<span class="frame-count tabular">{shown + 1} / {data.frames}</span>
				</div>

				<div class="frame-buttons" role="group" aria-label="Frames">
					{#each Array(data.frames) as _, i (i)}
						{@const look = frameState(i)}
						<button
							type="button"
							class="frame-btn {look}"
							class:current={i === shown}
							disabled={look === 'locked'}
							aria-label="Frame {i + 1}"
							aria-pressed={i === shown}
							onclick={() => (shown = i)}>{i + 1}</button>
					{/each}
				</div>

				{#if !play.done}
					<div class="guess-row">
						<div class="guess">
							<input
								bind:this={guessEl}
								bind:value={typed}
								oninput={onInput}
								onkeydown={onGuessKey}
								type="text"
								placeholder="Which film is this?"
								aria-label="Your guess"
								autocomplete="off"
								spellcheck="false"
								disabled={sending}
							/>
							{#if suggestions.length}
								<ul class="suggestions" role="listbox">
									{#each suggestions as film, i (film.id)}
										<li role="option" aria-selected={i === highlighted}>
											<button type="button" class:highlighted={i === highlighted} onmouseenter={() => (highlighted = i)} onclick={() => send(film)}>
												{#if film.poster}<img src={film.poster} alt="" width="28" height="42" />{:else}<span class="no-thumb"></span>{/if}
												<span class="film-name">{film.title}</span>
												{#if film.year}<span class="film-year tabular">{film.year}</span>{/if}
											</button>
										</li>
									{/each}
								</ul>
							{/if}
						</div>
						<button type="button" class="ghost" disabled={sending} onclick={() => send(null)}>
							{play.tries.length === data.frames - 1 ? 'Give up' : 'Skip'}
						</button>
					</div>
				{/if}

				{#if play.tries.length}
					<ol class="tries">
						{#each play.tries as tried, i (i)}
							<li class={tried.verdict}>
								<span class="slot">{i + 1}</span>
								<span class="text">{tried.text}</span>
								{#if tried.verdict === 'series'}<span class="hint">Same series</span>{/if}
							</li>
						{/each}
					</ol>
				{/if}

				{#if round.answer}
					<div class="answer" class:won={play.won} style={round.answer.poster ? `--art: url(${round.answer.poster})` : ''}>
						<div class="answer-glow" aria-hidden="true"></div>
						{#if round.answer.poster}<img src={round.answer.poster} alt="" width="100" height="150" />{/if}
						<div class="answer-words">
							<p class="verdict">{verdictText}</p>
							<h2>{round.answer.title}</h2>
							<p class="facts">{[round.answer.year, round.answer.director ? `Directed by ${round.answer.director}` : ''].filter(Boolean).join(' · ')}</p>
							<div class="answer-actions">
								{#if endless}
									<button type="button" class="next" onclick={nextRound}>Next</button>
								{:else}
									<button type="button" class="next" onclick={() => changeMode('endless')}>Play Endless</button>
								{/if}
								<a class="open" href={pageOf(round.answer.id)}>Open</a>
							</div>
							{#if !endless && nextAt}<p class="reset tabular">Next film in {nextText} <span>· midnight ET</span></p>{/if}
						</div>
					</div>

					{#if !endless && round.stats?.played}
						<div class="history">
							<div class="history-top tabular">
								<span><strong>{round.stats.played}</strong> played</span>
								<span><strong>{Math.round((round.stats.won / round.stats.played) * 100)}%</strong> won</span>
							</div>
							<ol class="bars">
								{#each round.stats.byFrame as count, i (i)}
									<li class:today={play.won && play.tries.length === i}>
										<span class="bar-label tabular">{i + 1}</span>
										<span class="bar" style="width: {Math.max(6, (count / mostByFrame) * 100)}%"><span class="tabular">{count}</span></span>
									</li>
								{/each}
							</ol>
						</div>
					{/if}
				{/if}
			{/if}

			{#if problem}<p class="note bad" role="alert">{problem}</p>{/if}
		</section>

		<p class="credit">Frames from Film Grab. Films from TMDB.</p>
	</div>
</div>

<style>
	.page {
		--ff-hot: #ffb547;
		--ff-deep: #ff5e3a;
		position: relative;
		min-height: 100%;
		isolation: isolate;
	}
	/* The frame on screen, blurred and faint behind everything. */
	.ambient {
		position: fixed;
		inset: -60px;
		z-index: -1;
		background-size: cover;
		background-position: center;
		filter: blur(60px) saturate(1.4);
		opacity: 0.28;
		transition: background-image 0.6s ease;
		pointer-events: none;
	}
	.content {
		position: relative;
		max-width: 860px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding-bottom: 40px;
	}
	.back {
		align-self: flex-start;
		font-size: 0.85rem;
		color: var(--ink-soft);
		text-decoration: none;
		padding: 6px 12px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--surface) 65%, transparent);
		backdrop-filter: blur(8px);
	}
	.back:hover {
		color: var(--ink);
	}
	.title {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(2.4rem, 6.5vw, 3.6rem);
		line-height: 1.12;
		padding-bottom: 0.12em;
		letter-spacing: -0.02em;
		background: linear-gradient(100deg, var(--ff-hot), #fff 45%, var(--ff-hot) 60%, var(--ff-deep));
		background-size: 250% 100%;
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		animation: shimmer 7s ease-in-out infinite; animation-play-state: var(--decor-play, running);
	}
	@keyframes shimmer {
		0%,
		100% {
			background-position: 100% 0;
		}
		50% {
			background-position: 0 0;
		}
	}
	.lede {
		margin: 8px 0 0;
		color: var(--ink-soft);
	}
	.pickers {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.seg {
		display: inline-flex;
		flex-wrap: wrap;
		padding: 3px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent);
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		backdrop-filter: blur(8px);
	}
	.seg button {
		font: inherit;
		font-size: 0.88rem;
		font-weight: 600;
		padding: 7px 16px;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--ink-soft);
		cursor: pointer;
	}
	.seg button.active {
		color: #1a1206;
		background: linear-gradient(135deg, var(--ff-hot), var(--ff-deep));
	}
	.stage {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.stats {
		display: flex;
		gap: 16px;
		font-size: 0.9rem;
		color: var(--ink-soft);
	}
	.stat strong {
		color: var(--ink);
		font-size: 1.15rem;
	}
	.faint {
		color: var(--ink-faint);
	}
	.intro {
		display: grid;
		place-items: center;
		min-height: 240px;
	}
	.start,
	.next {
		font: inherit;
		font-weight: 700;
		border: 0;
		border-radius: 999px;
		color: #1a1206;
		background: linear-gradient(135deg, var(--ff-hot), var(--ff-deep));
		box-shadow: 0 12px 30px -14px var(--ff-deep);
		cursor: pointer;
	}
	.start {
		font-size: 1.2rem;
		padding: 16px 48px;
	}
	.next {
		padding: 9px 26px;
	}

	/* The frame, letterboxed like a cinema screen. */
	.screen {
		position: relative;
		aspect-ratio: 16 / 9;
		border-radius: 14px;
		overflow: hidden;
		background: #000;
		box-shadow:
			0 30px 70px -30px rgb(0 0 0 / 0.8),
			0 0 0 1px color-mix(in srgb, var(--ink) 10%, transparent);
	}
	.frame {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		/* Each film's own shape, letterboxed (Film Grab's frames are 2.39:1, 1.85:1, 4:3…). */
		object-fit: contain;
		animation: develop 0.45s ease both;
	}
	@keyframes develop {
		from {
			opacity: 0;
			filter: brightness(1.6) blur(6px);
		}
	}
	.frame-count {
		position: absolute;
		right: 12px;
		bottom: 10px;
		font-size: 0.78rem;
		padding: 3px 9px;
		border-radius: 999px;
		color: #fff;
		background: rgb(0 0 0 / 0.55);
	}
	.loading-screen {
		display: grid;
		place-items: center;
	}
	.spinner {
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: 3px solid rgb(255 255 255 / 0.2);
		border-top-color: var(--ff-hot);
		animation: spin 0.8s linear infinite;
	}
	.spinner.over {
		position: absolute;
		top: calc(50% - 15px);
		left: calc(50% - 15px);
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.frame-buttons {
		display: flex;
		gap: 8px;
		justify-content: center;
	}
	.frame-btn {
		width: 44px;
		height: 36px;
		font: inherit;
		font-weight: 700;
		border-radius: 10px;
		border: 1.5px solid color-mix(in srgb, var(--ink) 16%, transparent);
		background: color-mix(in srgb, var(--surface) 75%, transparent);
		color: var(--ink);
		cursor: pointer;
		transition: transform 0.12s ease;
	}
	.frame-btn:not(:disabled):hover {
		transform: translateY(-2px);
	}
	.frame-btn.locked {
		opacity: 0.35;
		cursor: default;
	}
	.frame-btn.wrong {
		background: color-mix(in srgb, #e5484d 35%, var(--surface));
		border-color: #e5484d;
	}
	.frame-btn.series {
		background: color-mix(in srgb, #f5c542 35%, var(--surface));
		border-color: #f5c542;
	}
	.frame-btn.skip {
		color: var(--ink-faint);
	}
	.frame-btn.right {
		background: color-mix(in srgb, #3fbf6f 40%, var(--surface));
		border-color: #3fbf6f;
	}
	.frame-btn.current {
		outline: 2px solid var(--ff-hot);
		outline-offset: 2px;
	}

	.guess-row {
		display: flex;
		gap: 8px;
	}
	.guess {
		position: relative;
		flex: 1;
	}
	.guess input {
		width: 100%;
		box-sizing: border-box;
		font: inherit;
		font-size: 1rem;
		padding: 12px 16px;
		border-radius: 12px;
		border: 1.5px solid color-mix(in srgb, var(--ink) 16%, transparent);
		background: color-mix(in srgb, var(--surface) 85%, transparent);
		color: var(--ink);
	}
	.guess input:focus {
		outline: none;
		border-color: var(--ff-hot);
	}
	.suggestions {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(100% + 6px);
		z-index: 5;
		list-style: none;
		margin: 0;
		padding: 6px;
		border-radius: 12px;
		background: var(--surface);
		border: 1px solid var(--rule);
		box-shadow: 0 18px 40px -16px rgb(0 0 0 / 0.6);
		max-height: 340px;
		overflow-y: auto;
	}
	.suggestions button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		font: inherit;
		text-align: left;
		padding: 6px 8px;
		border: 0;
		border-radius: 8px;
		background: none;
		color: var(--ink);
		cursor: pointer;
	}
	.suggestions button.highlighted {
		background: var(--surface-2);
	}
	.suggestions img,
	.no-thumb {
		width: 28px;
		height: 42px;
		border-radius: 4px;
		object-fit: cover;
		flex: none;
		background: var(--surface-2);
	}
	.film-name {
		flex: 1;
		min-width: 0;
	}
	.film-year {
		color: var(--ink-faint);
		font-size: 0.85rem;
	}
	.ghost {
		font: inherit;
		font-weight: 600;
		padding: 0 18px;
		border-radius: 12px;
		border: 1.5px solid color-mix(in srgb, var(--ink) 16%, transparent);
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		color: var(--ink-soft);
		cursor: pointer;
	}
	.ghost:hover {
		color: var(--ink);
	}

	.tries {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.tries li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 12px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--surface) 75%, transparent);
		border-left: 4px solid #e5484d;
	}
	.tries li.series {
		border-left-color: #f5c542;
	}
	.tries li.skip {
		border-left-color: color-mix(in srgb, var(--ink) 25%, transparent);
		color: var(--ink-faint);
	}
	.slot {
		font-weight: 700;
		color: var(--ink-faint);
		width: 1.2em;
	}
	.text {
		flex: 1;
	}
	.hint {
		font-size: 0.8rem;
		color: #f5c542;
	}

	.answer {
		position: relative;
		display: flex;
		gap: 18px;
		padding: 18px;
		border-radius: 16px;
		overflow: hidden;
		isolation: isolate;
		background: color-mix(in srgb, var(--surface) 80%, transparent);
		border: 1px solid var(--rule);
	}
	.answer.won {
		border-color: color-mix(in srgb, #3fbf6f 60%, transparent);
	}
	.answer-glow {
		position: absolute;
		inset: -30px;
		z-index: -1;
		background-image: var(--art);
		background-size: cover;
		background-position: center;
		filter: blur(36px) saturate(1.3);
		opacity: 0.3;
	}
	.answer img {
		width: 100px;
		height: 150px;
		object-fit: cover;
		border-radius: 8px;
		flex: none;
		box-shadow: 0 10px 24px -10px rgb(0 0 0 / 0.6);
	}
	.answer-words {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.verdict {
		margin: 0;
		font-size: 0.8rem;
		color: var(--ink-soft);
	}
	.won .verdict {
		color: #3fbf6f;
		font-weight: 600;
	}
	.answer h2 {
		margin: 0;
		font-family: var(--display);
		font-size: 1.6rem;
		line-height: 1.15;
	}
	.facts {
		margin: 0;
		color: var(--ink-soft);
		font-size: 0.9rem;
	}
	.answer-actions {
		display: flex;
		gap: 8px;
		align-items: center;
		margin-top: 8px;
	}
	.open {
		padding: 9px 20px;
		border-radius: 999px;
		color: var(--ink);
		text-decoration: none;
		font-weight: 600;
		border: 1.5px solid color-mix(in srgb, var(--ink) 16%, transparent);
	}
	.reset {
		margin: 8px 0 0;
		font-size: 0.85rem;
		color: var(--ink-soft);
	}
	.reset span {
		color: var(--ink-faint);
	}

	.history {
		padding: 14px 18px;
		border-radius: 14px;
		background: color-mix(in srgb, var(--surface) 75%, transparent);
		border: 1px solid var(--rule);
	}
	.history-top {
		display: flex;
		gap: 18px;
		font-size: 0.88rem;
		color: var(--ink-soft);
		margin-bottom: 10px;
	}
	.history-top strong {
		color: var(--ink);
	}
	.bars {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.bars li {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.bar-label {
		width: 1em;
		font-size: 0.82rem;
		color: var(--ink-faint);
	}
	.bar {
		display: flex;
		justify-content: flex-end;
		padding: 2px 7px;
		border-radius: 5px;
		font-size: 0.75rem;
		background: color-mix(in srgb, var(--ink) 14%, transparent);
	}
	.today .bar {
		color: #1a1206;
		background: linear-gradient(90deg, var(--ff-hot), var(--ff-deep));
	}
	.note {
		color: var(--ink-soft);
	}
	.note.bad {
		color: var(--bad, #e5484d);
	}
	.credit {
		font-size: 0.78rem;
		color: var(--ink-faint);
		text-align: center;
	}
	@media (max-width: 560px) {
		.frame-btn {
			width: 38px;
		}
		.answer img {
			width: 76px;
			height: 114px;
		}
		.answer h2 {
			font-size: 1.3rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.title,
		.frame {
			animation: none;
		}
	}
</style>
