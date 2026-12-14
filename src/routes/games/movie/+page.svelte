<script lang="ts">
	import '$lib/arcade-game.css';
	import GameSwitcher from '$lib/GameSwitcher.svelte';
	import FriendTopScore from '$lib/FriendTopScore.svelte';
	/*
	 * Freeze Frame (Games → guess the movie): six frames from one film. The first is seen, and
	 * each miss or skip shows the next; six tries. Another film of the same series shows yellow.
	 * A film a day for everyone, or Endless with a streak. Everything about the round is on the
	 * server (src/lib/server/catasong/movie.ts): this page only gets the frames it may show.
	 */
	import { onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { withBack } from '$lib/back';
	import { gameLookup } from '$lib/gameLookup';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Level = (typeof data.levels)[number]['value'];
	type Try = { id?: number; text: string; verdict: 'wrong' | 'series' | 'skip'; hints?: ('director' | 'studio')[] };
	type Play = { tries: Try[]; done: boolean; won: boolean };
	type Answer = { id: number; title: string; year: number | null; poster: string | null; director: string | null; collection?: string | null };
	type Stats = { played: number; won: number; streak: number; best: number; last: string | null; byFrame: number[] };
	type Round = { token: string | null; frames: string[]; frameCredit?: string; play: Play; answer: Answer | null; streak: number; best: number; stats?: Stats; msToNext?: number };
	type Film = { id: number; title: string; year: number | null; poster: string | null };

	const endless = $derived(data.mode === 'endless');
	let level = $state<Level>('easy');
	let best = $state<Partial<Record<Level, number>>>(untrack(() => ({ ...data.best })));
	let streaks = $state<Partial<Record<Level, number>>>({});

	let round = $state<Round | null>(null);
	let loading = $state(false);
	let empty = $state(false);
	let problem = $state('');
	/** Which of the frames seen is on screen. */
	let shown = $state(0);
	let sending = $state(false);
	let showLeader = $state(false);

	let typed = $state('');
	let suggestions = $state<Film[]>([]);
	let highlighted = $state(0);
	let guessEl = $state<HTMLInputElement | null>(null);
	let searchStatus = $state('');
	const lookup = gameLookup(
		(query, signal) => getJson<Film[]>(`/api/games/movie?do=search&q=${encodeURIComponent(query)}`, { signal }),
		(found) => {
			// Films already guessed wrong this round are left out: nobody guesses the same film twice.
			const guessed = new Set(play.tries.map((tried) => tried.id));
			suggestions = (found ?? []).filter((film) => !guessed.has(film.id));
			if (!found) searchStatus = 'Movie search unavailable. Check TMDB in Settings.';
			else if (suggestions.length) searchStatus = '';
			else searchStatus = found.length ? 'Already guessed.' : 'No matching films.';
		},
		200
	);
	let roundRequest = 0;
	onDestroy(() => { roundRequest++; });

	const play = $derived(round?.play ?? { tries: [], done: false, won: false });
	const frame = $derived(round?.frames[shown] ?? null);

	/**
	 * A frame picture that didn't load is asked for again twice (1 s, then 2 s later), then a
	 * Retry button shows instead of a broken picture. Kept per frame address.
	 */
	let retry = $state({ frame: '', tries: 0, broken: false, failed: false });
	const ours = $derived(retry.frame === frame);
	const frameSrc = $derived(frame && ours && retry.tries ? `${frame}&try=${retry.tries}` : frame);
	const frameBroken = $derived(ours && retry.broken);
	const frameFailed = $derived(ours && retry.failed);

	function frameError() {
		if (!frame) return;
		const which = frame;
		const tries = ours ? retry.tries : 0;
		if (tries >= 2) {
			retry = { frame: which, tries, broken: true, failed: true };
			return;
		}
		retry = { frame: which, tries, broken: true, failed: false };
		setTimeout(() => {
			if (frame === which) retry = { frame: which, tries: tries + 1, broken: false, failed: false };
		}, 1000 * (tries + 1));
	}

	function retryFrame() {
		if (frame) retry = { frame, tries: (ours ? retry.tries : 0) + 1, broken: false, failed: false };
	}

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
		if (endless) {
			streaks[level] = next.streak;
			if (next.best > (best[level] ?? 0)) best[level] = next.best;
		}
	}

	async function loadToday() {
		const request = ++roundRequest;
		loading = true;
		const next = await getJson<Round | { empty: true }>('/api/games/movie?do=today');
		if (request !== roundRequest) return;
		take(next);
		showLeader = Boolean(round && !play.done && !play.tries.length);
		loading = false;
	}

	async function nextRound(focus = false) {
		if (loading) return;
		showLeader = false;
		const request = ++roundRequest;
		const forLevel = level;
		loading = true;
		problem = '';
		sending = false;
		clearSearch();
		let next: Round | { empty: true } | { waiting: true } | null;
		const signal = AbortSignal.timeout(30_000);
		do {
			next = await getJson<Round | { empty: true } | { waiting: true }>(`/api/games/movie?do=round&level=${forLevel}`, { signal });
			if (request !== roundRequest) return;
			if (next && 'waiting' in next) await new Promise((resolve) => setTimeout(resolve, 1000));
		} while (!signal.aborted && request === roundRequest && next && 'waiting' in next);
		if (request !== roundRequest) return;
		if (signal.aborted) problem = 'Still looking for a film. Try again.';
		else {
			take(next && !('waiting' in next) ? next : null);
			showLeader = Boolean(next && !('waiting' in next) && !('empty' in next) && !next.play.done);
		}
		loading = false;
		if (round && focus) queueMicrotask(() => guessEl?.focus());
	}

	function changeLevel(next: Level) {
		if (next === level) return;
		level = next;
		void fetch(`/api/games/movie?do=warm&level=${next}`);
		loading = false;
		void nextRound();
	}

	function changeMode(next: 'daily' | 'endless') {
		if ((next === 'endless') === endless) return;
		void goto(next === 'daily' ? '?m=daily' : '?m=endless', { replaceState: true, noScroll: true });
	}

	$effect(() => {
		const mode = data.mode;
		untrack(() => {
			roundRequest++;
			loading = false;
			sending = false;
			clearSearch();
			round = null;
			empty = false;
			if (mode === 'daily') void loadToday();
			else void nextRound();
		});
	});

	async function send(guess: Film | null) {
		if (!round || play.done || sending) return;
		showLeader = false;
		sending = true;
		const request = roundRequest;
		clearSearch();
		const body = JSON.stringify({ token: round.token ?? undefined, guess: guess ? { id: guess.id, title: guess.title, year: guess.year } : null });
		const next = await getJson<Round | { empty: true }>('/api/games/movie', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
		if (request !== roundRequest) return;
		sending = false;
		if (!next) {
			problem = endless ? 'That round is over. Press Next for another.' : 'Couldn’t send that guess.';
			return;
		}
		take(next);
		if (!play.done) queueMicrotask(() => guessEl?.focus());
	}

	function clearSuggestions() {
		lookup.cancel();
		highlighted = 0;
		suggestions = [];
		searchStatus = '';
	}

	function clearSearch() {
		typed = '';
		clearSuggestions();
	}

	function onInput(event: Event & { currentTarget: HTMLInputElement }) {
		clearSuggestions();
		lookup.search(event.currentTarget.value);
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
		} else if (event.key === 'Escape') clearSuggestions();
	}

	$effect(() => () => {
		lookup.cancel();
		roundRequest++;
	});

	/** Left and right go through the frames seen (not while typing a guess). */
	function onPageKey(event: KeyboardEvent) {
		if (!round || event.target instanceof HTMLInputElement) return;
		if (event.key === 'ArrowLeft') shown = Math.max(0, shown - 1);
		else if (event.key === 'ArrowRight') shown = Math.min(round.frames.length - 1, shown + 1);
		else if (event.key === 'Enter' && endless && play.done && !(event.target instanceof Element && event.target.closest('button, a, summary'))) {
			event.preventDefault();
			void nextRound(true);
		}
	}

	/** What the frame button says about that try. */
	function frameState(i: number): string {
		if (!round) return 'locked';
		if (play.won && i === play.tries.length) return 'right';
		// The try made while frame i was the newest.
		const tried = play.tries[i];
		if (tried) return tried.hints?.length ? 'series' : tried.verdict;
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

	const pageOf = (id: number) => withBack(`/title/tmdb/movie:${id}`, endless ? '/games/movie' : '/games/movie?m=daily');
	const verdictText = $derived(play.won ? (play.tries.length ? `Got it on frame ${play.tries.length + 1}` : 'First frame') : 'The film was');
	const mostByFrame = $derived(Math.max(1, ...(round?.stats?.byFrame ?? [])));
</script>

<svelte:head>
	<title>Freeze Frame · Catalog</title>
</svelte:head>

<svelte:window onkeydown={(event) => { showLeader = false; onPageKey(event); }} onpointerdown={() => (showLeader = false)} />

<div class="page arcade-game">
	<div class="content">
		<GameSwitcher current="freeze" />

		<header class="top">
			<h1 class="title"><span>Freeze Frame</span></h1>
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
					<span class="stat"><strong>{streaks[level] ?? 0}</strong> streak</span>
					{#if best[level]}<span class="stat faint">best {best[level]}</span>{/if}
					<FriendTopScore board={`freeze|${level}`} best={best[level] ?? 0} />
				</div>
			{:else}
				<div class="stats tabular">
					{#if round?.stats?.played}
						<span class="stat"><strong>{round.stats.streak}</strong> day streak</span>
						<span class="stat faint">best {round.stats.best}</span>
					{/if}
					<FriendTopScore board="freeze-day" best={round?.stats?.best ?? 0} />
				</div>
			{/if}

			{#if empty || (!round && problem && !loading)}
				<div class="intro">
					{#if !problem}<p class="note">No film ready right now.</p>{/if}
					<button type="button" class="start" disabled={loading} onclick={() => endless ? nextRound() : loadToday()}>Try again</button>
				</div>
			{:else if !round}
				<div class="arcade-desk">
					<div class="arcade-panel arcade-media">
						<div class="screen loading-screen" aria-busy="true"><span class="spinner"></span></div>
					</div>
				</div>
			{:else}
				<div class="arcade-desk">
				<div class="arcade-panel arcade-media">
				<div class="screen">
					{#key frameSrc}
						{#if frameSrc && !frameBroken}
							<img class="frame" src={frameSrc} width="320" height="180" alt="Frame {shown + 1} of the film" onload={(event) => event.currentTarget.classList.add('projected')} onerror={frameError} />
							<div class="projector-light" aria-hidden="true"></div>
							<div class="light-leak" aria-hidden="true"></div>
							{#if showLeader}
								<div class="leader" aria-hidden="true" onanimationend={(event) => { if (event.target === event.currentTarget) showLeader = false; }}>
									<span>3</span><span>2</span><span>1</span>
								</div>
							{/if}
						{/if}
					{/key}
					{#if frameFailed}
						<div class="frame-failed">
							<p>This frame didn’t load.</p>
							<button type="button" class="retry" onclick={retryFrame}>Retry</button>
						</div>
					{:else if loading || frameBroken}<span class="spinner over"></span>{/if}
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
							onclick={() => (shown = i)}>{String(i + 1).padStart(2, '0')}</button>
					{/each}
				</div>
				<p class="credit">Frames from {round.frameCredit ?? 'Film Grab'} · Films from TMDB</p>
				</div>

				<div class="arcade-panel arcade-console">
				{#if !play.done}
					<div class="guess-row">
						<div class="guess">
							<label class="arcade-field" for="film-guess">Film title</label>
							<input
								id="film-guess"
								bind:this={guessEl}
								bind:value={typed}
								oninput={onInput}
								onkeydown={onGuessKey}
								type="text"
								placeholder="Search for a movie"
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
												<span class="film-name" data-no-translate>{film.title}</span>
												{#if film.year}<span class="film-year tabular">{film.year}</span>{/if}
											</button>
										</li>
									{/each}
								</ul>
							{:else if searchStatus}
								<p role="status">{searchStatus}</p>
							{/if}
						</div>
						<button type="button" class="arcade-submit" disabled={sending || !suggestions[highlighted]} onclick={() => send(suggestions[highlighted])}>
							Submit guess
							<svg class="projection-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16v9H4zM4 11l-1-4 16-4 1 4zM7 6l3 3m3-5 3 4M4 14h16"/></svg>
						</button>
						<button type="button" class="ghost" disabled={sending} onclick={() => send(null)}>
							{play.tries.length === data.frames - 1 ? 'Give up' : 'Reveal next frame'}
							<svg class="projection-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="8"/><circle cx="11" cy="7" r="1.4"/><circle cx="7" cy="13" r="1.4"/><circle cx="15" cy="13" r="1.4"/><path d="M11 19h10"/></svg>
						</button>
					</div>
				{/if}

				{#if play.tries.some((attempt) => attempt.verdict !== 'skip')}
					<details class="attempts" open={!play.done}>
					<summary>Guesses</summary>
					<ol class="tries">
						{#each play.tries as tried, i (i)}
							<li class={tried.verdict} class:related={Boolean(tried.hints?.length)}>
								<span class="slot">{i + 1}</span>
								<span class="text">{tried.text}</span>
								{#if tried.verdict === 'series' || tried.hints?.length}
									<span class="hints">
										{#if tried.verdict === 'series'}<span>Same series</span>{/if}
										{#each tried.hints ?? [] as hint}
											<span>{hint === 'director' ? 'Same director' : 'Same studio'}</span>
										{/each}
									</span>
								{/if}
							</li>
						{/each}
					</ol>
					</details>
				{/if}

				{#if round.answer}
					<div class="answer" class:won={play.won} style={round.answer.poster ? `--art: url(${round.answer.poster})` : ''}>
						<div class="answer-glow" aria-hidden="true"></div>
						{#if round.answer.poster}<img src={round.answer.poster} alt="" width="100" height="150" />{/if}
						<div class="answer-words">
							<p class="verdict">{verdictText}</p>
							<h2>{round.answer.title}</h2>
							<p class="facts">{[round.answer.collection, round.answer.year, round.answer.director ? `Directed by ${round.answer.director}` : ''].filter(Boolean).join(' · ')}</p>
							<div class="answer-actions">
								{#if endless}
									<button type="button" class="next" disabled={loading} onclick={() => nextRound(true)}>{loading ? 'Finding a film…' : 'Next'}</button>
								{:else}
									<button type="button" class="next" onclick={() => changeMode('endless')}>Play Endless</button>
								{/if}
								<a class="open-title" href={pageOf(round.answer.id)}>Open</a>
							</div>
							{#if !endless && nextAt}<p class="reset tabular">Next film in {nextText} <span>· midnight ET</span></p>{/if}
						</div>
					</div>

					{#if !endless && round.stats?.played}
						<details class="history">
							<summary>Daily stats</summary>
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
						</details>
					{/if}
				{/if}
				</div>
				</div>
			{/if}

			{#if problem}<p class="note bad" role="alert">{problem}</p>{/if}
		</section>
	</div>
</div>

<style>
	.page {
		--paper: #151413;
		--surface: #211e1a;
		--surface-2: #2c2620;
		--ink: #f6ece3;
		--ink-soft: #cbc0b1;
		--ink-faint: #bfb1a0;
		--rule: #473b30;
		--rule-firm: #66523d;
		--ff-hot: #ffbe81;
		--ff-deep: #da854e;
		--ff-title: Georgia, serif;
		--arcade-tone: var(--ff-hot);
		--arcade-tone-ink: #231913;
		--arcade-well: #181511;
		--arcade-radius: 5px;
		--arcade-slot: 2px;
		position: relative;
		min-height: 100%;
		isolation: isolate;
	}
	.content {
		position: relative;
		max-width: 1200px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding-bottom: 40px;
	}
	.title {
		margin: 0;
		font-family: var(--ff-title);
		font-weight: 400;
		font-size: clamp(2.4rem, 6.5vw, 3.6rem);
		line-height: 1.12;
		padding-bottom: 0.12em;
		letter-spacing: -0.02em;
		color: #ffe0b4;
	}
	.title span {
		display: inline-block;
		background: linear-gradient(112deg, #d4a773 24%, #ffe3b9 44%, #fff5df 51%, #f8c386 59%, #d4a773 76%);
		background-size: 220% 100%;
		background-position: 90% 50%;
		background-clip: text;
		color: transparent;
		filter: drop-shadow(0 2px 0 #693d24) drop-shadow(0 0 10px #ffc07f38);
		animation: marquee-sweep 9s ease-in-out infinite;
	}
	@keyframes marquee-sweep {
		0%, 13% { background-position: 95% 50%; }
		32%, 100% { background-position: 5% 50%; }
		17%, 24% { transform: translateY(.4px); }
		0%, 20%, 28%, 100% { transform: none; }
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
		padding: clamp(10px, 2.5vw, 22px);
		border: 1px solid var(--rule);
		border-top: 3px solid var(--ff-hot);
		border-radius: 6px;
		background: var(--surface);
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
	.next,
	.retry {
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
	.next,
	.retry {
		padding: 9px 26px;
	}

	/* The frame, letterboxed like a cinema screen. */
	.screen {
		position: relative;
		aspect-ratio: 16 / 9;
		border-radius: 3px;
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
	}
	.projector-light, .light-leak {
		position: absolute;
		inset: 0;
		pointer-events: none;
		opacity: 0;
	}
	.frame.projected + .projector-light {
		opacity: .25;
		background: radial-gradient(ellipse at 42% 44%, #ffdb9a10 20%, transparent 60%, #080502a6),
			url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='110' height='110'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.87' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Cpath fill='%23fff' opacity='.13' filter='url(%23g)' d='M0 0h110v110H0z'/%3E%3C/svg%3E");
		animation: projector-flicker 3.8s ease-in-out infinite;
	}
	.light-leak {
		background: linear-gradient(108deg, #ffb56966, transparent 42%);
	}
	.frame.projected ~ .light-leak { animation: light-leak .36s ease-out both; }
	@keyframes light-leak { from { opacity: .8; } to { opacity: 0; } }
	@keyframes projector-flicker {
		0%, 100% { opacity: .25; }
		21%, 68% { opacity: .31; }
		27%, 72% { opacity: .18; }
	}
	.leader {
		position: absolute;
		inset: 10px 10px auto auto;
		width: 36px;
		aspect-ratio: 1;
		visibility: hidden;
		border: 1px solid #ffe5b49c;
		border-radius: 50%;
		background: radial-gradient(circle, #24201bd9 54%, #8a6f52a8 57%, #24201bd9 61%);
		color: #ffe5b4;
		font: 600 1rem var(--arcade-mono);
		pointer-events: none;
	}
	.frame.projected ~ .leader { visibility: visible; animation: light-leak 1.05s steps(1, end) both; }
	.leader span { position: absolute; inset: 0; display: grid; place-items: center; opacity: 0; }
	.frame.projected ~ .leader span { animation: count .35s steps(1, end); }
	.leader span:nth-child(2) { animation-delay: .35s !important; }
	.leader span:nth-child(3) { animation-delay: .7s !important; }
	@keyframes count { from { opacity: 1; } to { opacity: 0; } }
	.projection-icon {
		width: 1rem;
		height: 1rem;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	/* A frame that didn't load after two more tries. */
	.frame-failed {
		position: absolute;
		inset: 0;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 12px;
		color: #fff;
	}
	.frame-failed p {
		margin: 0;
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
		/* The number sits dead centre whatever the button's width. */
		display: grid;
		place-items: center;
		padding: 0;
		line-height: 1;
		font-variant-numeric: tabular-nums;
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

	.stage:has(.arcade-desk) { padding: 0; border: 0; background: none; }
	.page .content { max-width: 1440px; }
	.arcade-desk { grid-template-columns: minmax(0, 1fr) minmax(250px, 29%); gap: clamp(14px, 2vw, 26px); }
	.arcade-media { border-top: 2px solid var(--ff-hot); padding: 8px; }
	.arcade-console { grid-template-columns: minmax(0, 1fr); }
	.arcade-console:has(.answer) .attempts { order: 1; }
	.attempts summary, .history summary { cursor: pointer; color: var(--ink-soft); font-size: .85rem; }
	.attempts[open] summary, .history[open] summary { margin-bottom: 10px; }
	@media (max-width: 1120px) {
		.arcade-desk { grid-template-columns: minmax(0, 1fr); }
	}
	.screen::before, .screen::after {
		content: '';
		position: absolute;
		z-index: 1;
		width: 18px;
		height: 18px;
		border: 1px solid var(--ff-hot);
		pointer-events: none;
	}
	.screen::before { top: 10px; left: 10px; border-width: 1px 0 0 1px; }
	.screen::after { bottom: 10px; right: 10px; border-width: 0 1px 1px 0; }
	.arcade-media .frame-buttons {
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		border: 0;
		background:
			repeating-linear-gradient(90deg, transparent 0 3px, #715b4880 3px 8px, transparent 8px 14px) left top / 100% 3px no-repeat,
			repeating-linear-gradient(90deg, transparent 0 3px, #715b4880 3px 8px, transparent 8px 14px) left bottom / 100% 3px no-repeat,
			#151210;
	}
	.arcade-media .frame-btn { width: auto; border-radius: var(--arcade-slot); font-family: var(--arcade-mono); }
	.arcade-media .frame-btn.current { background: var(--ff-hot); color: var(--arcade-tone-ink); border-color: var(--ff-hot); outline: none; }
	.arcade-media .frame-count { right: 23px; bottom: 13px; color: var(--ff-hot); font: 700 .72rem var(--arcade-mono); letter-spacing: .12em; }

	.frame-buttons {
		padding-block: 6px;
		border-block: 2px dotted var(--rule-firm);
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
		top: calc(100% + 6px);
		z-index: 20;
		list-style: none;
		margin: 0;
		padding: 6px;
		border-radius: 12px;
		background: var(--surface);
		border: 1px solid var(--rule);
		box-shadow: 0 18px 40px -16px rgb(0 0 0 / 0.6);
		max-height: min(260px, 38vh);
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
	.tries li.series,
	.tries li.related {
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
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.hints {
		display: flex;
		flex-wrap: wrap;
		justify-content: end;
		gap: 2px 8px;
		max-width: 50%;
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
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		margin-top: 8px;
	}
	.open-title {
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
		color: #e5484d;
	}
	.credit {
		margin: 5px 0 0 2px;
		font-size: 0.78rem;
		color: var(--ink-faint);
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
		.title span, .frame.projected + .projector-light { animation: none; }
		.light-leak, .leader { display: none; }
	}
</style>
