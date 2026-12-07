<script lang="ts">
	import '$lib/arcade-game.css';
	import GameSwitcher from '$lib/GameSwitcher.svelte';
	import BroadcastCity from '$lib/catasong/BroadcastCity.svelte';
	import { ANIME_GAME_NAME } from '$lib/gameNames';
	/*
	 * Guess the Anime: 15 s of an anime opening or ending, played as often as wanted.
	 * Everything about the round is on the server (src/lib/server/catasong/anime.ts); this page
	 * plays the sound it's given (lib/catasong/player.svelte.ts) and sends guesses.
	 *
	 * While a round is played, the next one is already asked for and its song fetched, so Next
	 * starts at once.
	 */
	import { untrack } from 'svelte';
	import PlayButton from '$lib/catasong/PlayButton.svelte';
	import SongLinks from '$lib/catasong/SongLinks.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { goto } from '$app/navigation';
	import { withBack } from '$lib/back';
	import { rankAnimeNames, searchWords } from '$lib/gameSearch';
	import Visualizer from '$lib/catasong/Visualizer.svelte';
	import VolumeSlider from '$lib/catasong/VolumeSlider.svelte';
	import FriendTopScore from '$lib/FriendTopScore.svelte';
	import { SongPlayer } from '$lib/catasong/player.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Level = (typeof data.levels)[number]['value'];
	type Kinds = 'op' | 'ed' | 'both';
	type Choice = { id: number; name: string; other: string | null; cover: string | null };
	type Name = { id: number; name: string; other: string | null };
	type Answer = {
		id: number;
		title: string;
		other: string | null;
		cover: string | null;
		year: number | null;
		theme: string;
		song: string | null;
		artist: string | null;
	};
	type Daily = { mode?: 'choice' | 'typed'; wrong: string[]; won: boolean; answer: Answer | null; streak: number; best: number };
	type RoundStart = { token: string; type: 'OP' | 'ED'; choices: Choice[]; daily?: Daily };
	type Waiting = { waiting: true; have: number; progress: { done: number; of: number } | null };

	const SNIPPET = 15;
	const GUESSES = 3;

	const player = new SongPlayer();
	player.volume = untrack(() => data.volume);

	let level = $state<Level>('easy');
	let kinds = $state<Kinds>('both');
	const difficulties = $derived(data.levels.filter((option) => option.value !== 'mine'));
	let difficulty = $state(0);
	let easyMode = $state(false);
	/** Best streak by level and way of answering: {"easy|choice": 7}. */
	let best = $state<Record<string, number>>(untrack(() => ({ ...data.best })));

	let daily = $state(true);
	let dailyPlay = $state<Daily | null>(null);
	let opened = false;
	let pulse = $state(0);
	let token = $state<string | null>(null);
	let waiting = $state<Waiting | null>(null);
	let empty = $state(false);
	let roundRequest = 0;

	let wrong = $state<string[]>([]);
	let answer = $state<Answer | null>(null);
	let won = $state(false);
	let streak = $state(0);
	/** How the streak's rounds were answered: a round answered the other way starts a new streak. */
	let streakMode = $state<'choice' | 'typed'>('choice');
	let score = $state(0);

	/*
	 * The moon's train (easter egg): seven clicks on the moon in Endless and the train goes by with
	 * the answer on its flag, once per streak. The computer keeps which streaks have had theirs
	 * (catasong/anime.ts flagFor); a streak gets a new id only when it starts again from nothing.
	 */
	const newStreakId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
	let streakId = $state(newStreakId());
	let flag = $state<string | null>(null);
	/** The streak that used the train: the moon stays a mango until it ends. */
	let flagStreak = $state<string | null>(null);
	let moonClicks: number[] = [];
	/** Taps just now, as cracks in the moon (BroadcastCity); they heal 4 s after the last. */
	let moonCracks = $state(0);
	let healMoon: ReturnType<typeof setTimeout> | undefined;
	async function moonClicked() {
		const now = Date.now();
		moonClicks = [...moonClicks.filter((at) => now - at < 4000), now];
		clearTimeout(healMoon);
		const canBreak = !daily && token && !answer && !flag && flagStreak !== streakId;
		moonCracks = canBreak ? Math.min(6, moonClicks.length) : 0;
		healMoon = setTimeout(() => (moonCracks = 0), 4000);
		if (moonClicks.length < 7) return;
		moonClicks = [];
		if (daily || !token || answer || flag) {
			moonCracks = 0;
			return;
		}
		const forToken = token;
		const said = await fetch(`/api/catasong/anime?do=flag&token=${encodeURIComponent(forToken)}&streak=${streakId}`)
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);
		if (said?.name && token === forToken && !answer) {
			flag = said.name;
			flagStreak = streakId;
		}
		moonCracks = 0;
	}
	/** The streak ends (lost, or a new level or way of answering): the next one may have the train once. */
	function endStreak() {
		streak = 0;
		streakId = newStreakId();
	}

	let choices = $state<Choice[]>([]);
	let choicePicked = $state<number | null>(null);
	/** Answering by picking one of four (one pick), not by typing (three guesses). */
	const multipleChoice = $derived(easyMode && choices.length > 0);
	/** The way of answering picked above, for the streak and best shown. */
	const mode = $derived<'choice' | 'typed'>(easyMode ? 'choice' : 'typed');
	const shownStreak = $derived(streakMode === mode ? streak : 0);
	const shownBest = $derived(best[`${level}|${mode}`] ?? 0);
	const displayStreak = $derived(daily ? dailyPlay?.streak ?? 0 : shownStreak);
	const displayBest = $derived(daily ? dailyPlay?.best ?? 0 : shownBest);

	/** An anime's page, with the way back to the game. */
	const pageOf = (id: number) => withBack(`/title/anilist/${id}`, '/catasong/anime');
	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	/** Right-click (or long-press) on a choice once the round is over: open that anime's page. */
	function openMenu(event: MouseEvent, choice: Choice) {
		const items: MenuItem[] = [{ label: `Open ${choice.name}`, run: () => goto(pageOf(choice.id)) }];
		menu = { at: menuAt(event, items.length), items };
	}

	let names = $state<Name[]>([]);
	let namesUnavailable = $state(false);
	let typed = $state('');
	/**
	 * The round whose four choices were on screen: answered after that, it counts as multiple choice
	 * (owner, 2026-12-05: switching to see the four and back to type one kept a typed streak).
	 */
	let sawChoicesFor = $state<string | null>(null);
	$effect(() => {
		if (easyMode && choices.length && token && !answer) sawChoicesFor = token;
	});
	let highlighted = $state(0);
	let guessEl = $state<HTMLInputElement | null>(null);

	const audioUrl = (forToken: string) => `/api/catasong/anime/audio/${forToken}`;

	/* ------------------------------------------------------------ warm-up */

	// Rounds for every kind of song (and the levels either side) get ready on the computer, so
	// changing either plays at once.
	$effect(() => {
		const forLevel = level;
		const forKinds = kinds;
		untrack(() => void fetch(`/api/catasong/anime?do=warm&level=${forLevel}&kinds=${forKinds}`).catch(() => null));
	});

	/* ------------------------------------------------------------ rounds */

	let pollTimer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * The next Endless round, asked for and its song downloaded and decoded while this one is still
	 * being played, so Next starts at once (owner, 2026-12-06: a second's wait after every right answer).
	 */
	let ahead: { key: string; round: Promise<RoundStart | Waiting | { empty: true } | null> } | null = null;
	function askAhead() {
		if (daily || ahead || gone) return;
		const key = `${level}|${kinds}`;
		// (Asked for the streak the next round will be played at, if this one's guessed.)
		const round = fetch(`/api/catasong/anime?do=round&level=${level}&kinds=${kinds}&streak=${streak + 1}`)
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null)
			.then((next: RoundStart | Waiting | { empty: true } | null) => {
				if (next && 'token' in next && !gone) player.prefetch(audioUrl(next.token));
				return next;
			});
		ahead = { key, round };
	}

	async function askRound(): Promise<RoundStart | Waiting | { empty: true }> {
		const response = await fetch(daily ? `/api/catasong/anime?do=daily&mode=${mode}` : `/api/catasong/anime?do=round&level=${level}&kinds=${kinds}&streak=${streak}`).catch(() => null);
		return response?.ok ? response.json() : { waiting: true, have: 0, progress: null };
	}

	/*
	 * A song that doesn't come: AnimeThemes was slow for a while (owner, 2026-11-26: "taking forever
	 * to load"), and the page waited on it with no way on but Give up. Now a song gets 10 s, then
	 * another round is tried, twice, before "Didn't load"; and after 4 s, Another song is offered.
	 */
	// Longer than the computer's own two tries at AnimeThemes (12 s each): giving up sooner skipped
	// to another song it was still downloading too, three times over (owner, 2026-12-06).
	const SONG_WAIT = 27_000;
	let missed = 0;
	let slow = $state(false);
	let slowTimer: ReturnType<typeof setTimeout> | undefined;
	/** The page was left: nothing still coming may start a round or a song. */
	let gone = false;

	async function nextRound(autoplay = true) {
		if (gone) return;
		const request = ++roundRequest;
		clearTimeout(pollTimer);
		clearTimeout(slowTimer);
		slow = false;
		player.clear();
		token = null;
		answer = null;
		won = false;
		wrong = [];
		typed = '';
		empty = false;
		choices = [];
		menu = null;
		choicePicked = null;
		flag = null;
		const askedFor = `${level}|${kinds}`;
		const early = !daily && ahead?.key === askedFor ? ahead.round : null;
		ahead = null;
		const made = early ? await early : null;
		const round = made && 'token' in made ? made : await askRound();
		if (gone || request !== roundRequest || `${level}|${kinds}` !== askedFor) return;
		if ('waiting' in round) {
			waiting = round;
			pollTimer = setTimeout(nextRound, 2000);
			return;
		}
		waiting = null;
		if ('empty' in round) {
			empty = true;
			return;
		}
		token = round.token;
		// (Left out when the server no longer had the round: a page error in 4.10.0, report #77.)
		choices = round.choices ?? [];
		if (round.daily) {
			applyDaily(round.daily);
			if (!choices.length) easyMode = false;
		}
		void refreshNames();
		slowTimer = setTimeout(() => (slow = true), 4000);
		const loaded = await Promise.race([player.load(audioUrl(round.token)), new Promise<false>((done) => setTimeout(() => done(false), SONG_WAIT))]);
		if (gone || token !== round.token) return;
		clearTimeout(slowTimer);
		slow = false;
		if (!loaded || !player.buffer) {
			if (!daily && ++missed < 3) {
				void nextRound(autoplay);
				return;
			}
			missed = 0;
			player.clear();
			player.failed = true;
			return;
		}
		missed = 0;
		if (autoplay && player.context?.state === 'running') player.play(answer ? player.buffer.duration : SNIPPET);
		askAhead();
	}

	async function pickChoice(choice: Choice) {
		if (!token || answer || choicePicked !== null || wrong.includes(choice.name)) return;
		const forToken = token;
		choicePicked = choice.id;
		try {
			await send(choice.id, choice.name);
		} finally {
			if (token === forToken) choicePicked = null;
		}
	}

	async function refreshNames() {
		try {
			const response = await fetch('/api/catasong/anime?do=names');
			if (!response.ok) throw new Error('Anime search unavailable');
			names = await response.json();
			namesUnavailable = false;
		} catch {
			namesUnavailable = !names.length;
		}
	}

	$effect(() => {
		if (!opened) {
			opened = true;
			untrack(() => void nextRound(false));
		}
	});

	function selectDaily(value: boolean) {
		if (daily === value) return;
		daily = value;
		dailyPlay = null;
		waiting = null;
		if (value) easyMode = false;
		void nextRound(false);
	}

	function chooseAnswerMode(toChoice: boolean) {
		if (easyMode === toChoice) return;
		if (!toChoice && !daily && !answer && token !== null && sawChoicesFor === token) {
			if (shownStreak >= 3 && !window.confirm(`Switching to Type it will end your current streak of ${shownStreak} and start a new song. Switch anyway?`)) {
				return;
			}
			endStreak();
			easyMode = false;
			void nextRound();
			return;
		}
		easyMode = toChoice;
		if (daily) void nextRound(false);
	}

	function applyDaily(play: Daily) {
		dailyPlay = play;
		wrong = play.wrong;
		won = play.won;
		answer = play.answer;
		if (play.mode) easyMode = play.mode === 'choice';
	}

	function changeLevel(to: Level) {
		if (to === level) return;
		endStreak();
		level = to;
		void nextRound();
	}

	function changeKinds(to: Kinds) {
		if (to === kinds) return;
		kinds = to;
		if (!answer) void nextRound();
	}

	function pressPlay() {
		if (player.playing) player.stop();
		else if (answer) player.play(player.buffer ? player.buffer.duration : 90);
		else player.play(SNIPPET);
	}

	async function noteBest() {
		const board = `${level}|${streakMode}`;
		if (streak <= (best[board] ?? 0)) return;
		best = { ...best, [board]: streak };
		await fetch('/api/catasong/anime', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ level, mode: streakMode, streak })
		}).catch(() => null);
	}

	let guessing: string | null = null;
	async function send(id: number | null, text: string) {
		if (!token || answer || guessing === token) return;
		const forToken = token;
		const answeredAs = multipleChoice || (sawChoicesFor !== null && sawChoicesFor === token) ? 'choice' : 'typed';
		guessing = forToken;
		try {
			await sendGuess(forToken, id, text, answeredAs);
		} finally {
			if (guessing === forToken) guessing = null;
		}
	}

	async function sendGuess(forToken: string, id: number | null, text: string, answeredAs: 'choice' | 'typed') {
		const response = await fetch('/api/catasong/anime', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ token: forToken, id, mode: answeredAs })
		}).catch(() => null);
		if (!response?.ok) return;
		const result = (await response.json()) as { right: boolean; answer?: Answer } | Daily;
		if (gone || forToken !== token) return;
		typed = '';
		highlighted = 0;
		if ('wrong' in result) {
			applyDaily(result);
			if (result.answer && player.buffer && !player.playing) player.play(player.buffer.duration);
			else guessEl?.focus();
			return;
		}
		if (result.right && result.answer) {
			answer = result.answer;
			won = true;
			score += GUESSES - wrong.length;
			if (streakMode !== answeredAs) endStreak();
			streakMode = answeredAs;
			streak++;
			void noteBest();
			if (player.buffer && !player.playing) player.play(player.buffer.duration);
			return;
		}
		if (id !== null) wrong = [...wrong, text];
		// Multiple choice has one pick: a wrong one ends the round and the streak, as in Catasong.
		if (id === null || answeredAs === 'choice' || wrong.length >= GUESSES) {
			const revealed = result.answer ?? (await reveal(forToken));
			if (gone || forToken !== token) return;
			answer = revealed;
			won = false;
			endStreak();
			streakMode = answeredAs;
			if (player.buffer && !player.playing) player.play(player.buffer.duration);
		} else guessEl?.focus();
	}

	async function reveal(forToken: string): Promise<Answer | null> {
		const response = await fetch('/api/catasong/anime', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ token: forToken, id: null })
		}).catch(() => null);
		return response?.ok ? (((await response.json()) as { answer?: Answer }).answer ?? null) : null;
	}

	/* ------------------------------------------------------------ the guess box */

	const nameIndex = $derived(names.map((entry) => ({ entry, title: searchWords(entry.name), alias: searchWords(entry.other ?? '') })));
	const suggestions = $derived(rankAnimeNames(nameIndex, typed));

	function onGuessKey(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' && suggestions.length) {
			event.preventDefault();
			highlighted = Math.min(highlighted + 1, suggestions.length - 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			highlighted = Math.max(highlighted - 1, 0);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			const pick = suggestions[highlighted];
			if (pick) void send(pick.id, pick.name);
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			requestAnimationFrame(() => guessEl?.parentElement?.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' }));
		}
	}

	function onPageKey(event: KeyboardEvent) {
		if (event.key === 'Enter' && !daily && answer && (document.activeElement === document.body || document.activeElement === null)) {
			event.preventDefault();
			void nextRound();
		}
	}

	$effect(() => () => {
		gone = true;
		clearTimeout(pollTimer);
		clearTimeout(slowTimer);
		player.close();
	});

	const waitingLine = $derived.by(() => {
		if (!waiting) return '';
		if (waiting.progress && waiting.progress.of) return `Matching your anime · ${waiting.progress.done} of ${waiting.progress.of}`;
		return waiting.have ? `Getting the songs ready · ${waiting.have} anime so far` : 'Getting the songs ready';
	});
</script>

<svelte:head>
	<title>{ANIME_GAME_NAME}</title>
</svelte:head>

<svelte:window onkeydown={onPageKey} />

<div class="page arcade-game broadcast">
	<div class="content">
		<GameSwitcher current="anisong" />

		<header class="top">
			<h1 class="title"><span data-text={ANIME_GAME_NAME}>{ANIME_GAME_NAME}</span></h1>
		</header>

		<div class="pickers">
			<div class="seg" role="group" aria-label="Mode">
				<button type="button" class:active={daily} onclick={() => selectDaily(true)}>Daily</button>
				<button type="button" class:active={!daily} onclick={() => selectDaily(false)}>Endless</button>
			</div>
			{#if !daily}
			<div class="choice-row">
				<label class="difficulty" style:--glow={`${2 + difficulty * 4}px`}>
					<span>Difficulty · {difficulties[difficulty].label}</span>
					<input type="range" min="0" max={difficulties.length - 1} step="1" value={difficulty}
						disabled={level === 'mine'} aria-valuetext={difficulties[difficulty].label}
						oninput={(event) => (difficulty = event.currentTarget.valueAsNumber)}
						onchange={() => changeLevel(difficulties[difficulty].value)} />
				</label>
				<button type="button" class="chip" class:active={level === 'mine'} aria-pressed={level === 'mine'}
					onclick={() => changeLevel(level === 'mine' ? difficulties[difficulty].value : 'mine')}>My anime</button>
			</div>
			{/if}
			<div class="choice-row">
				<div class="seg" role="group" aria-label="How you answer">
					<button type="button" class:active={easyMode} disabled={daily && (!!dailyPlay?.mode || (!!token && !choices.length))} onclick={() => chooseAnswerMode(true)}>Multiple choice</button>
					<button type="button" class:active={!easyMode} disabled={daily && (Boolean(dailyPlay?.mode) || (!answer && token !== null && sawChoicesFor === token))} title={daily && !answer && token !== null && sawChoicesFor === token ? 'You already switched to multiple choice for today’s song' : undefined} onclick={() => chooseAnswerMode(false)}>Type it</button>
				</div>
				{#if !daily}
				<div class="seg" role="group" aria-label="Songs">
					<button type="button" class:active={kinds === 'both'} onclick={() => changeKinds('both')}>Both</button>
					<button type="button" class:active={kinds === 'op'} onclick={() => changeKinds('op')}>Openings</button>
					<button type="button" class:active={kinds === 'ed'} onclick={() => changeKinds('ed')}>Endings</button>
				</div>
				{/if}

			</div>
		</div>

		<section class="stage music-glow" style:--pulse={player.playing ? pulse : 0}>
			<div class="stage-top">
				<div class="stats tabular">
					<span class="stat"><strong>{displayStreak}</strong> {daily ? 'day streak' : 'streak'}</span>
					{#if !daily && !multipleChoice}<span class="stat" title="3 for the first guess, 2 for the second, 1 for the third"><strong>{score}</strong> score</span>{/if}
					{#if displayBest}<span class="stat faint">best {displayBest}</span>{/if}
					<FriendTopScore board={`${daily ? 'anisong-day|easy' : `anisong|${level}`}|${mode}`} />
				</div>
				<VolumeSlider {player} />
			</div>

			{#if waiting}
				<div class="intro">
					<p class="waiting-line">{waitingLine}</p>
					{#if waiting.progress && waiting.progress.of}
						<div class="progress"><span style="width: {(waiting.progress.done / waiting.progress.of) * 100}%"></span></div>
					{:else}
						<div class="progress indeterminate"><span></span></div>
					{/if}
				</div>
			{:else if empty}
				<p class="note">{level === 'mine' ? 'No songs for the anime in your library yet.' : 'No songs for this level right now.'}</p>
			{:else}
				<div class="arcade-desk">
				<div class="arcade-panel arcade-media">
				<div class="player-row">
					<BroadcastCity flag={answer ? null : flag} mango={!daily && flagStreak === streakId} cracks={moonCracks} onmoon={daily ? undefined : moonClicked} onflagdone={() => (flag = null)} />
					<PlayButton
						{player}
						label={!token || player.loading ? '…' : player.playing ? 'Stop' : answer ? 'Hear it all' : 'Play clip'}
						sub={player.loading || !token ? 'Loading the song' : player.failed ? "Didn't load" : ''}
						disabled={!token || player.loading}
						onclick={pressPlay}
					/>
					<div class="viz"><Visualizer {player} onlevel={(level) => (pulse = level)} /></div>
				</div>

				{#if player.failed || (slow && player.loading)}
					<button type="button" class="ghost" onclick={() => nextRound()}>{daily ? 'Retry audio' : 'Another song'}</button>
				{/if}
				</div>

				<div class="arcade-panel arcade-console">
				{#if easyMode && choices.length && token}
					<div class="choices" class:revealed={Boolean(answer)}>
						{#each choices as choice (choice.id)}
							{#snippet face()}
								{#if choice.cover}
									<span class="choice-glow" aria-hidden="true"></span>
									<img class="choice-art" src={choice.cover} alt="" width="76" height="108" decoding="async" />
								{/if}
								<span class="choice-words">
									<span class="choice-name">{choice.name}</span>
									{#if choice.other}<span class="choice-alt">{choice.other}</span>{/if}
								</span>
							{/snippet}
							{#if answer}
								<!-- The round is over: every choice opens its anime's page (click, or right-click for the menu). -->
								<a
									class="choice-btn done"
									class:wrong={wrong.includes(choice.name)}
									class:right={choice.id === answer.id}
									class:faded={choice.id !== answer.id && !wrong.includes(choice.name)}
									style={choice.cover ? `--art: url(${choice.cover})` : ''}
									href={pageOf(choice.id)}
									title="Open {choice.name}"
									oncontextmenu={(event) => openMenu(event, choice)}
								>{@render face()}</a>
							{:else}
								<button
									type="button"
									class="choice-btn"
									class:wrong={wrong.includes(choice.name)}
									style={choice.cover ? `--art: url(${choice.cover})` : ''}
									disabled={choicePicked !== null || wrong.includes(choice.name)}
									onclick={() => pickChoice(choice)}
								>{@render face()}</button>
							{/if}
						{/each}
					</div>
					{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}
				{/if}
				{#if !answer && token}
					{#if !easyMode || !choices.length}
						<div class="guess-row">
							<div class="guess">
								<label class="arcade-field" for="anime-guess">Anime title</label>
								<input
									id="anime-guess"
									bind:this={guessEl}
									bind:value={typed}
									oninput={() => (highlighted = 0)}
									onkeydown={onGuessKey}
									type="text"
									placeholder="Search for an anime"
									aria-label="Your guess"
									autocomplete="off"
									spellcheck="false"
								/>
								{#if suggestions.length}
									<ul class="suggestions" role="listbox">
										{#each suggestions as name, i (name.id)}
											<li role="option" aria-selected={i === highlighted}>
												<button type="button" class:highlighted={i === highlighted} onmouseenter={() => (highlighted = i)} onclick={() => send(name.id, name.name)}>
													<span>{name.name}</span>
													{#if name.other}<span class="by">{name.other}</span>{/if}
												</button>
											</li>
										{/each}
									</ul>
								{:else if namesUnavailable && typed.trim().length >= 2}
									<div class="suggestions" role="status">Anime search unavailable. <button type="button" onclick={refreshNames}>Retry</button></div>
								{/if}
							</div>
							<button type="button" class="arcade-submit" disabled={!suggestions[highlighted]} onclick={() => { const pick = suggestions[highlighted]; if (pick) void send(pick.id, pick.name); }}>Submit guess <span>↵</span></button>
							<button type="button" class="ghost" onclick={() => send(null, '')}>Give up</button>
						</div>
					{/if}
					{#if !multipleChoice}
						<div class="lives" aria-label="{GUESSES - wrong.length} guesses left">
							{#each Array(GUESSES) as _, i (i)}
								<span class="life" class:lost={i < wrong.length}></span>
							{/each}
						</div>
					{/if}
				{/if}

				{#if wrong.length && !multipleChoice}
					<ol class="tries">
						{#each wrong as tried, i (i)}
							<li><span class="slot">{i + 1}</span><span class="text">{tried}</span></li>
						{/each}
					</ol>
				{/if}

				{#if answer}
					<div class="answer" class:won style={answer.cover ? `--art: url(${answer.cover})` : ''}>
						<div class="answer-glow" aria-hidden="true"></div>
						{#if answer.cover}<img src={answer.cover} alt="" width="100" height="142" />{/if}
						<div class="answer-words">
							<p class="verdict">{won ? (wrong.length ? `Got it on guess ${wrong.length + 1}` : 'First guess') : 'The answer'}</p>
							<h2>{answer.title}</h2>
							{#if answer.other}<p class="other">{answer.other}</p>{/if}
							<p class="theme">
								{answer.theme}{answer.song ? ` · ${answer.song}` : ''}{answer.artist ? ` · ${answer.artist}` : ''}{answer.year ? ` · ${answer.year}` : ''}
							</p>
							<div class="answer-actions">
								{#if !daily}<button type="button" class="next" onclick={() => nextRound()}>Next</button>{/if}
								<a class="open" href={pageOf(answer.id)}>Open</a>
							</div>
							{#if answer.song}
								<div class="answer-links"><SongLinks song={answer.song} artist={answer.artist} extra={answer.artist ? '' : answer.title} /></div>
							{/if}
						</div>
					</div>
				{/if}
				</div>
				</div>
			{/if}
		</section>

		<p class="credit">Songs from AnimeThemes</p>
	</div>
</div>

<style>
	.page {
		--paper: #101027;
		--surface: #191a33;
		--surface-2: #222644;
		--sunk: #101127;
		--ink: #e3f7fc;
		--ink-soft: #b2c8db;
		--ink-faint: #a6b7cc;
		--rule: #415477;
		--rule-firm: #506286;
		--cs-hot: #87ebff;
		--cs-deep: #7554b8;
		--broadcast-font: "Arial Narrow", "Roboto Condensed", Impact, ui-monospace, monospace;
		--arcade-tone: var(--cs-hot);
		--arcade-tone-ink: #0d2336;
		--arcade-well: #101127;
		--arcade-radius: 6px;
		--arcade-slot: 2px;
		position: relative;
		min-height: 100%;
		isolation: isolate;
	}
	.content {
		position: relative;
		z-index: 1;
		max-width: var(--arcade-content-width);
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding-bottom: 40px;
	}
	.title {
		margin: 0;
		font-family: var(--broadcast-font);
		font-size: clamp(2rem, 6.5vw, 3.6rem);
		line-height: 1.12;
		/* Room for g, y and p: text cut out of a gradient is clipped at its line box. */
		padding-bottom: 0.12em;
		letter-spacing: -0.02em;
		color: var(--ink);
		text-transform: uppercase;
	}
	.title span {
		position: relative;
		display: inline-block;
		color: #edf7ff;
		text-shadow: -.063em .017em #ed4169, .063em -.017em #2cd5e8, 0 3px 9px #79c7ff65;
	}
	.title span::before, .title span::after {
		content: attr(data-text) / '';
		position: absolute;
		inset: 0;
		color: #edf7ff;
		text-shadow: -.11em 0 #fa3f71, .11em 0 #31eaff;
		opacity: 0;
		pointer-events: none;
		animation: broadcast-glitch 6.8s steps(1, end) infinite;
		animation-play-state: var(--decor-play, running);
	}
	.title span::after {
		background: repeating-linear-gradient(transparent 0 2px, #10102794 2px 3px);
		animation-name: broadcast-scan;
	}
	@keyframes broadcast-glitch {
		0%, 32.6%, 33.9%, 100% { opacity: 0; }
		32%, 85% { opacity: .92; transform: translateX(-.20em); clip-path: inset(27% -.35em 59%); }
		33%, 85.6% { opacity: .83; transform: translateX(.17em); clip-path: inset(55% -.35em 28%); }
		33.5%, 86.1% { opacity: .75; transform: translateX(-.1em); clip-path: inset(41% -.35em 50%); }
		86.6% { opacity: 0; }
	}
	@keyframes broadcast-scan {
		0%, 34%, 86.6%, 100% { opacity: 0; }
		32%, 85% { opacity: .7; clip-path: inset(22% -.3em 53%); }
		33%, 85.6% { opacity: .5; clip-path: inset(48% -.3em 21%); }
	}
	.pickers {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.choice-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 8px 18px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--ink) 14%, transparent);
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		backdrop-filter: blur(8px);
		color: var(--ink-soft);
		font-weight: 600;
		cursor: pointer;
		transition:
			transform 0.12s ease,
			color 0.2s ease,
			box-shadow 0.2s ease;
	}
	.chip:hover {
		transform: translateY(-1px);
		color: var(--ink);
		border-color: color-mix(in srgb, var(--cs-hot) 60%, transparent);
	}
	.chip:active {
		transform: scale(0.96);
	}
	.chip.active {
		color: #fff;
		border-color: transparent;
		background: linear-gradient(135deg, var(--cs-hot), var(--cs-deep));
		box-shadow: 0 8px 24px -10px var(--cs-hot);
		text-shadow: 0 1px 2px rgb(0 0 0 / 35%);
	}
	.difficulty { display: grid; gap: 6px; min-width: 11rem; font-weight: 600; }
	.difficulty input { accent-color: var(--cs-hot); filter: drop-shadow(0 0 var(--glow) var(--cs-hot)); }
	.seg {
		display: inline-flex;
		padding: 3px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent);
		backdrop-filter: blur(8px);
	}
	.seg button {
		padding: 6px 14px;
		border: none;
		border-radius: 999px;
		background: none;
		color: var(--ink-soft);
		font-weight: 600;
		font-size: 0.88rem;
		cursor: pointer;
		transition:
			background 0.2s ease,
			color 0.2s ease;
	}
	.seg button.active {
		color: var(--ink);
		background: color-mix(in srgb, var(--cs-hot) 28%, var(--surface-2));
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--cs-hot) 50%, transparent);
	}

	.stage {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 22px;
		border-radius: 6px;
		background: var(--surface);
		backdrop-filter: blur(18px) saturate(1.2);
		border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent);
		box-shadow:
			0 30px 80px -40px color-mix(in srgb, var(--cs-deep) 80%, transparent),
			inset 0 1px 0 rgb(255 255 255 / 6%);
	}
	.stage-top {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
	}
	.stats {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 14px;
		font-size: 0.85rem;
		color: var(--ink-faint);
	}
	.stat {
		display: inline-flex;
		align-items: baseline;
		gap: 4px;
		line-height: 1.2;
	}
	.stat strong {
		font-family: var(--display);
		font-size: 1.25rem;
		line-height: 1;
		color: var(--ink);
		margin-right: 0;
	}
	.intro {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		padding: 34px 0;
	}
	.waiting-line {
		margin: 0;
		color: var(--ink-soft);
	}
	.progress {
		width: min(320px, 80%);
		height: 6px;
		border-radius: 3px;
		background: color-mix(in srgb, var(--ink) 10%, transparent);
		overflow: hidden;
	}
	.progress span {
		display: block;
		height: 100%;
		background: linear-gradient(90deg, var(--cs-deep), var(--cs-hot));
		transition: width 0.5s ease;
	}
	.progress.indeterminate span {
		width: 35%;
		animation: slide 1.2s ease-in-out infinite;
	}
	@keyframes slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(300%);
		}
	}
	.note {
		margin: 0;
		color: var(--ink-soft);
	}
	.player-row {
		display: flex;
		align-items: center;
		gap: 22px;
		padding: clamp(10px, 3vw, 20px);
		border: 1px solid var(--rule-firm);
		border-radius: 5px;
		background: repeating-linear-gradient(0deg, transparent 0 3px, rgb(0 0 0 / 10%) 3px 4px), var(--surface);
	}
	.stage:has(.arcade-desk) { padding: 0; border: 0; background: none; box-shadow: none; backdrop-filter: none; }
	.arcade-media .player-row::after {
		content: '';
		position: absolute;
		inset: 0;
		background: repeating-linear-gradient(0deg, transparent 0 3px, rgb(0 0 0 / 16%) 3px 4px);
		pointer-events: none;
		border-radius: inherit;
	}
	.broadcast .arcade-media .player-row {
		aspect-ratio: 2 / 1;
	}
	.broadcast .arcade-media .player-row .viz {
		inset: auto 0 0;
		z-index: 1;
		padding: 4px 12px 9px;
		background: linear-gradient(transparent, rgb(9 13 30 / 88%));
		pointer-events: none;
		--visualizer-height: clamp(34px, 6vw, 65px);
	}
	.guess-row {
		display: flex;
		gap: 8px;
		align-items: flex-start;
	}
	.guess {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.guess input {
		width: 100%;
		box-sizing: border-box;
		padding: 13px 16px;
		font-size: 1rem;
		border-radius: 12px;
		border: 1px solid var(--rule-firm);
		background: color-mix(in srgb, var(--paper) 85%, transparent);
		color: var(--ink);
		transition:
			border-color 0.2s ease,
			box-shadow 0.2s ease;
	}
	.guess input:focus {
		outline: none;
		border-color: var(--cs-hot);
		box-shadow: 0 0 0 4px color-mix(in srgb, var(--cs-hot) 20%, transparent);
	}
	.ghost {
		flex: none;
		align-self: flex-start;
		padding: 13px 16px;
		border-radius: 12px;
		border: 1px solid var(--rule-firm);
		background: color-mix(in srgb, var(--surface-2) 80%, transparent);
		color: var(--ink-soft);
		font-weight: 600;
		cursor: pointer;
	}
	.ghost:hover {
		color: var(--ink);
		border-color: var(--cs-hot);
	}
	.suggestions {
		position: absolute;
		left: 0;
		right: 0;
		top: calc(100% + 6px);
		z-index: 5;
		margin: 0;
		padding: 6px;
		max-height: min(45vh, 28rem);
		overflow-y: auto;
		list-style: none;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: 14px;
		box-shadow: 0 24px 50px -20px rgb(0 0 0 / 60%);
	}
	.suggestions button {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1px;
		padding: 8px 10px;
		border: none;
		border-radius: 9px;
		background: none;
		color: var(--ink);
		text-align: left;
		cursor: pointer;
	}
	.suggestions button.highlighted {
		background: linear-gradient(90deg, color-mix(in srgb, var(--cs-hot) 25%, transparent), transparent);
	}
	.by {
		font-size: 0.82rem;
		color: var(--ink-faint);
	}
	.lives {
		display: flex;
		gap: 6px;
	}
	.life {
		width: 34px;
		height: 6px;
		border-radius: 3px;
		background: linear-gradient(90deg, var(--cs-hot), var(--cs-deep));
		transition:
			opacity 0.3s ease,
			transform 0.3s ease;
	}
	.life.lost {
		opacity: 0.18;
		transform: scaleX(0.6);
	}
	.tries {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.tries li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 12px 6px 6px;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, #e5484d 50%, transparent);
		background: color-mix(in srgb, #e5484d 13%, var(--sunk));
		font-size: 0.92rem;
		animation: land 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.3);
	}
	@keyframes land {
		from {
			transform: translateX(-10px);
			opacity: 0;
		}
	}
	.slot {
		flex: none;
		width: 26px;
		padding: 3px 0;
		text-align: center;
		border-radius: 7px;
		font-size: 0.78rem;
		font-weight: 700;
		color: #fff;
		background: #e5484d;
	}
	.tries .text {
		text-decoration: line-through;
		color: var(--ink-soft);
	}
	.answer {
		position: relative;
		display: flex;
		gap: 18px;
		align-items: center;
		padding: 16px;
		border-radius: 16px;
		overflow: hidden;
		isolation: isolate;
		animation: reveal 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2);
	}
	@keyframes reveal {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
	}
	.answer-glow {
		position: absolute;
		inset: -40px;
		z-index: -1;
		background: var(--art, linear-gradient(135deg, var(--cs-hot), var(--cs-deep))) center / cover;
		filter: blur(40px) saturate(1.4);
		opacity: 0.5;
	}
	.answer img {
		flex: none;
		width: min(100px, 30%);
		height: auto;
		aspect-ratio: 100 / 142;
		border-radius: 10px;
		object-fit: cover;
		box-shadow: 0 16px 34px -12px rgb(0 0 0 / 70%);
	}
	.answer-words {
		min-width: 0;
	}
	.answer h2 {
		margin: 2px 0;
		font-family: var(--display);
		font-size: 1.6rem;
		line-height: 1.1;
	}
	.answer p {
		margin: 2px 0;
	}
	.other {
		color: var(--ink-soft);
		font-size: 0.9rem;
	}
	.theme {
		font-size: 0.88rem;
		color: var(--ink-soft);
	}
	.verdict {
		font-size: 0.75rem;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
	.answer.won .verdict {
		color: #3ddc84;
	}
	.answer-actions {
		display: flex;
		gap: 8px;
		margin-top: 10px;
	}
	.answer-links {
		margin-top: 8px;
	}
	.next {
		padding: 9px 22px;
		border: none;
		border-radius: 999px;
		color: #fff;
		font-weight: 700;
		background: linear-gradient(135deg, var(--cs-hot), var(--cs-deep));
		box-shadow: 0 10px 26px -12px var(--cs-hot);
		cursor: pointer;
		transition: transform 0.12s ease;
	}
	.next:hover {
		transform: translateY(-1px);
	}
	.open {
		padding: 9px 18px;
		border-radius: 999px;
		color: var(--ink);
		text-decoration: none;
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		border: 1px solid color-mix(in srgb, var(--ink) 15%, transparent);
	}
	.choices {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
	.choice-btn {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 7px;
		min-width: 0;
		min-height: 54px;
		padding: 7px;
		border-radius: 8px;
		border: 1px solid color-mix(in srgb, var(--ink) 14%, transparent);
		background: color-mix(in srgb, var(--surface) 80%, transparent);
		backdrop-filter: blur(8px);
		color: var(--ink);
		font-weight: 600;
		font-size: 0.95rem;
		text-align: left;
		cursor: pointer;
		transition: transform 0.15s ease, border-color 0.2s ease, background 0.2s ease, opacity 0.3s ease, box-shadow 0.2s ease;
	}
	.choice-glow {
		position: absolute;
		inset: -30px;
		z-index: -1;
		background: var(--art) center / cover;
		filter: blur(28px) saturate(1.5);
		opacity: 0.32;
		transition: opacity 0.25s ease;
	}
	.choice-art {
		flex: none;
		width: 100%;
		height: clamp(96px, 10vw, 138px);
		object-fit: cover;
		border-radius: 10px;
		box-shadow: 0 10px 24px -10px rgb(0 0 0 / 70%);
		transition: transform 0.2s ease;
	}
	.revealed .choice-btn { flex-direction: row; align-items: center; }
	.revealed .choice-art { width: 32px; height: 44px; }
	.revealed .choice-name { font-size: .82rem; }
	.choice-words {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}
	.choice-name {
		overflow-wrap: anywhere;
		font-size: .91rem;
		line-height: 1.25;
		text-shadow: 0 1px 2px rgb(0 0 0 / 30%);
	}
	.choice-btn:hover:not(:disabled) {
		transform: translateY(-2px);
		border-color: color-mix(in srgb, var(--cs-hot) 60%, transparent);
		box-shadow: 0 14px 30px -18px var(--cs-hot);
	}
	.choice-btn:hover:not(:disabled) .choice-glow {
		opacity: 0.5;
	}
	.choice-btn:hover:not(:disabled) .choice-art {
		transform: scale(1.04) rotate(-1deg);
	}
	a.choice-btn {
		text-decoration: none;
	}
	a.choice-btn:hover {
		transform: translateY(-2px);
		border-color: color-mix(in srgb, var(--cs-hot) 60%, transparent);
		opacity: 1;
	}
	.choice-btn.faded {
		opacity: 0.45;
	}
	.choice-btn:active:not(:disabled) {
		transform: scale(0.97);
	}
	.choice-btn:disabled {
		cursor: default;
	}
	.choice-btn.wrong {
		border-color: color-mix(in srgb, #e5484d 60%, transparent);
		background: color-mix(in srgb, #e5484d 15%, var(--sunk));
		color: var(--ink-faint);
		text-decoration: line-through;
		animation: shake-choice 0.35s ease;
	}
	.choice-btn.right {
		border-color: #3ddc84;
		background: color-mix(in srgb, #3ddc84 20%, var(--sunk));
	}
	.choice-alt {
		font-size: 0.78rem;
		font-weight: 400;
		color: var(--ink-faint);
	}
	@keyframes shake-choice {
		0%, 100% { transform: none; }
		25% { transform: translateX(-4px); }
		75% { transform: translateX(4px); }
	}
	.credit {
		margin: 0;
		font-size: 0.75rem;
		color: var(--ink-faint);
	}
	@media (prefers-reduced-motion: reduce) {
		.title span::before, .title span::after { animation: none; }
	}
	@media (max-width: 560px) {
		.player-row {
			gap: 14px;
		}
		.guess-row {
			flex-direction: column;
			align-items: stretch;
		}
	}
</style>
