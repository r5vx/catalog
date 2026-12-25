<script lang="ts">
	import '$lib/arcade-game.css';
	import GameSwitcher from '$lib/GameSwitcher.svelte';
	import Icon from '$lib/Icon.svelte';
	import TitleFire from '$lib/catasong/TitleFire.svelte';
	import TitleNeon from '$lib/catasong/TitleNeon.svelte';
	/*
	 * Catasong: a song a day for each genre. Heard for 0.1 s, then 0.5, 2, 8 and 16 s after each
	 * miss or skip. Red: wrong. Yellow: right artist, wrong song. The day's song, the guesses and
	 * the streaks are all on the server (src/lib/server/catasong/daily.ts); this page plays the
	 * sound it's given (lib/catasong/player.svelte.ts) and sends guesses.
	 */
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { gameLookup } from '$lib/gameLookup';
	import PlayButton from '$lib/catasong/PlayButton.svelte';
	import SongLinks from '$lib/catasong/SongLinks.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import Visualizer from '$lib/catasong/Visualizer.svelte';
	import VolumeSlider from '$lib/catasong/VolumeSlider.svelte';
	import FriendTopScore from '$lib/FriendTopScore.svelte';
	import { SongPlayer } from '$lib/catasong/player.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Try = { text: string; verdict: 'wrong' | 'artist' | 'skip' };
	type Song = { id: number; title: string; artist: string; artistId: number; cover: string | null; album: string | null };
	type Stats = { played: number; won: number; streak: number; best: number; last: string | null; bests?: Record<'choice' | 'typed', number> };
	type Found = { id: number; title: string; artist: string; artistId: number; cover?: string | null };
	type Today = { genre: string; label: string; play: { tries: Try[]; done: boolean; won: boolean }; stats: Stats; answer: Song | null; msToNext: number; choices?: Found[] };
	/** `streak` is in `mode` (how its rounds were answered); `bests` the best each way. */
	type Endless = { token: string; play: { tries: Try[]; done: boolean; won: boolean }; answer: Song | null; streak: number; mode?: 'choice' | 'typed'; best: number; bests?: Record<'choice' | 'typed', number>; choices?: Found[] };

	const steps = untrack(() => data.steps);

	const player = new SongPlayer();
	player.volume = untrack(() => data.volume);

	let today = $state<Today | null>(null);
	/** Endless: the round being played, and the next one (asked for and its song fetched meanwhile). */
	let endless = $state<Endless | null>(null);
	let empty = $state(false);
	let loading = $state(true);
	/** Multiple choice: four songs to pick from instead of typing (as in Guess the Anime). */
	let pickFromFour = $state(false);
	let showGenres = $state(false);
	let showAllGenres = $state(false);
	let typedGenre = $state('');
	let genreHighlight = $state(0);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	const genrePool = $derived(data.allGenres ?? data.genres);
	const filteredGenres = $derived.by(() => {
		const q = typedGenre.trim().toLowerCase();
		if (!q) {
			const base = showAllGenres ? genrePool : data.genres;
			return base.filter((g) => !data.main.includes(g.key));
		}
		const starts = genrePool.filter((g) => g.label.toLowerCase().startsWith(q) || g.key.toLowerCase().startsWith(q));
		const contains = genrePool.filter((g) => !starts.includes(g) && (g.label.toLowerCase().includes(q) || g.key.toLowerCase().includes(q)));
		return [...starts, ...contains].slice(0, 14);
	});

	const endlessMode = $derived(data.mode === 'endless');
	/** Endless's streak and best for the way of answering picked (a round the other way starts a new streak). */
	const answerMode = $derived<'choice' | 'typed'>(pickFromFour ? 'choice' : 'typed');
	const endlessStreak = $derived(endless && (endless.mode ?? 'typed') === answerMode ? endless.streak : 0);
	const endlessBest = $derived(endless?.bests?.[answerMode] ?? endless?.best ?? 0);
	/** Your best on the board shown beside the global top 3 (the daily song keeps one each way too). */
	const boardBest = $derived(endlessMode ? endlessBest : today?.stats.bests?.[answerMode] ?? 0);
	const game = $derived(endlessMode ? endless : today);
	/**
	 * The round whose four choices were on screen: answered after that, it counts as multiple choice
	 * (owner, 2026-12-05: switching to see the four and back to type one kept a typed streak).
	 */
	const roundKey = $derived(endlessMode && endless ? endless.token : `day|${data.genre}`);
	let sawChoicesFor = $state<string | null>(null);
	$effect(() => {
		if (pickFromFour && game?.choices?.length && !done && !loading) sawChoicesFor = roundKey;
	});
	const tries = $derived(game?.play.tries ?? []);
	const done = $derived(game?.play.done ?? false);
	const step = $derived(Math.min(tries.length, steps.length - 1));
	const isMain = $derived(data.main.includes(data.genre));
	const phonk = $derived(data.genre === 'phonk');
	let pulse = $state(0);

	/* ------------------------------------------------------------ colors per genre */

	const COLORS: Record<string, [string, string]> = {
		rap: ['#b581ff', '#6440df'],
		rock: ['#ff5a3c', '#7a1fa2'],
		all: ['#e994c2', '#3fb8e6'],
		phonk: ['#ff1f3d', '#6b0012'],
		metal: ['#c9ced6', '#5b1a1a'],
		pop: ['#ff7ad9', '#7b6bff'],
		country: ['#e8a85a', '#4f7a3a'],
		jazz: ['#f2c879', '#1f4e79'],
		kpop: ['#ff8fc7', '#52e0ff'],
		lofi: ['#c8a2ff', '#3c5a7a'],
		edm: ['#3dffd0', '#7a3dff'],
		latin: ['#ffb03d', '#e0335a'],
		reggaeton: ['#ffd23d', '#e0335a'],
		classical: ['#e9dcc2', '#5a4a3a']
	};
	const SPARES: [string, string][] = [
		['#4ce0a0', '#3a5bd9'],
		['#ffa24c', '#c2186b'],
		['#7ad0ff', '#6a3dd9'],
		['#f06d6d', '#3a3dd9'],
		['#d9f05a', '#2a8a6a']
	];
	const colors = $derived.by(() => {
		if (COLORS[data.genre]) return COLORS[data.genre];
		let n = 0;
		for (const letter of data.genre) n = (n * 31 + letter.charCodeAt(0)) >>> 0;
		return SPARES[n % SPARES.length];
	});

	/* ------------------------------------------------------------ the day */

	/** The song now being guessed: today's for the genre, or the Endless round's. */
	const audioUrl = () =>
		endlessMode && endless ? `/api/catasong/audio?token=${endless.token}` : `/api/catasong/audio?genre=${encodeURIComponent(data.genre)}`;

	async function askEndless(genre: string): Promise<Endless | null> {
		const response = await fetch(`/api/catasong?do=endless&genre=${encodeURIComponent(genre)}`).catch(() => null);
		const answer = response?.ok ? await response.json() : null;
		return answer && !('empty' in answer) ? answer : null;
	}

	let gameRequest = 0;
	let sending = false;
	async function loadGame(genre: string, mode: string) {
		const request = ++gameRequest;
		loading = true;
		sending = false;
		typed = '';
		clearSuggestions();
		empty = false;
		showGenres = false;
		player.clear();
		const fetchOnce = () =>
			mode === 'endless'
				? askEndless(genre)
				: fetch(`/api/catasong?do=today&genre=${encodeURIComponent(genre)}`)
						.then((r) => (r.ok ? r.json() : null))
						.catch(() => null);
		let answer = await fetchOnce();
		if ((!answer || 'empty' in answer) && request === gameRequest) {
			// Auto-retry once on cold start / Deezer transient hiccup (e.g. Video Game Music Daily)
			await new Promise((r) => setTimeout(r, 450));
			if (request === gameRequest) answer = await fetchOnce();
		}
		if (request !== gameRequest || genre !== data.genre || mode !== data.mode) return;
		loading = false;
		if (!answer || 'empty' in answer) {
			if (mode === 'endless') endless = null;
			else today = null;
			empty = true;
			return;
		}
		if (mode === 'endless') {
			endless = answer;
		} else {
			today = answer;
			resetAt = Date.now() + answer.msToNext;
		}
		// The song comes now, before Play is pressed, so Play starts at once (retry once on transient audio failure).
		const ok = await player.load(audioUrl());
		if (!ok && request === gameRequest) {
			await new Promise((r) => setTimeout(r, 350));
			if (request === gameRequest) return player.load(audioUrl());
		}
		return ok;
	}

	$effect(() => {
		const genre = data.genre;
		const mode = data.mode;
		untrack(() => void loadGame(genre, mode));
	});

	async function pressPlay(seconds: number) {
		if (player.playing) {
			player.stop();
			return;
		}
		if (!player.ready) await player.load(audioUrl());
		player.play(seconds);
	}

	/** Endless: load and play the next song. */
	async function nextSong() {
		const loaded = await loadGame(data.genre, data.mode);
		if (loaded && endless) player.play(steps[0]);
	}

	const hrefFor = (genre: string, mode: string) =>
		`?g=${encodeURIComponent(genre)}${mode === 'endless' ? '&m=endless' : ''}`;

	function pickGenre(key: string) {
		showGenres = false;
		if (key === data.genre) return;
		const nextMode = (data.dailyGenres ?? data.main).includes(key) ? data.mode : 'endless';
		void goto(hrefFor(key, nextMode), { replaceState: true, noScroll: true, keepFocus: true });
	}

	function pickMode(mode: string) {
		if (mode === data.mode) return;
		if (mode === 'daily') pickFromFour = false;
		void goto(hrefFor(data.genre, mode), { replaceState: true, noScroll: true, keepFocus: true });
	}

	function chooseAnswerMode(toChoice: boolean) {
		if (pickFromFour === toChoice) return;
		if (!toChoice && endlessMode && !done && sawChoicesFor === roundKey) {
			if (endlessStreak >= 3 && !window.confirm(`Switching to Type it will end your current streak of ${endlessStreak} and start a new song. Switch anyway?`)) {
				return;
			}
			pickFromFour = false;
			sawChoicesFor = null;
			void nextSong();
			return;
		}
		pickFromFour = toChoice;
	}

	function pickTyped(event: SubmitEvent) {
		event.preventDefault();
		const q = typedGenre.trim().toLowerCase();
		if (!q || !filteredGenres.length) return;
		const chosen = filteredGenres[genreHighlight] ?? filteredGenres[0];
		typedGenre = '';
		genreHighlight = 0;
		pickGenre(chosen.key);
	}
	function onGenreKey(event: KeyboardEvent) {
		if (!typedGenre.trim() || !filteredGenres.length) return;
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			genreHighlight = (genreHighlight + 1) % filteredGenres.length;
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			genreHighlight = (genreHighlight - 1 + filteredGenres.length) % filteredGenres.length;
		}
	}

	async function send(guess: Found | null, multiple = false) {
		if (!game || done || loading || sending) return;
		const request = gameRequest;
		sending = true;
		clearSuggestions();
		if (guess && sawChoicesFor === roundKey) multiple = true;
		try {
			const answer = await fetch('/api/catasong', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(endlessMode && endless ? { token: endless.token, guess, multiple } : { genre: data.genre, guess, multiple })
			}).then((r) => r.ok ? r.json() : null).catch(() => null);
			if (!answer || 'empty' in answer || request !== gameRequest) return;
			if (endlessMode) endless = answer;
			else today = answer;
			typed = '';
			clearSuggestions();
			if (!player.ready) await player.load(audioUrl());
			if (request === gameRequest) player.play(answer.play.done ? 30 : steps[Math.min(answer.play.tries.length, steps.length - 1)]);
		} finally {
			if (request === gameRequest) sending = false;
		}
	}

	/* ------------------------------------------------------------ the guess box */

	let typed = $state('');
	let found = $state<Found[]>([]);
	let highlighted = $state(0);
	let searchUnavailable = $state(false);
	const lookup = gameLookup(
		(query, signal) => fetch(`/api/catasong?do=search&q=${encodeURIComponent(query)}`, { signal })
			.then((r): Promise<Found[]> => {
				if (!r.ok) throw new Error('Song search unavailable');
				return r.json();
			}),
		(results) => {
			found = results ?? [];
			searchUnavailable = results === null;
		},
		250
	);

	function clearSuggestions() {
		lookup.cancel();
		highlighted = 0;
		found = [];
		searchUnavailable = false;
	}

	function onType(event: Event & { currentTarget: HTMLInputElement }) {
		clearSuggestions();
		lookup.search(event.currentTarget.value);
	}

	function onGuessKey(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' && found.length) {
			event.preventDefault();
			highlighted = Math.min(highlighted + 1, found.length - 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			highlighted = Math.max(highlighted - 1, 0);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			if (found[highlighted]) void send(found[highlighted]);
		} else if (event.key === 'Escape') {
			clearSuggestions();
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			const guess = (event.currentTarget as HTMLElement).parentElement;
			requestAnimationFrame(() => guess?.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' }));
		}
	}

	function songMenu(event: MouseEvent, song: Found, multiple = false) {
		menuItems = [{ label: `Guess ${song.title}`, run: () => void send(song, multiple) }];
		at = menuAt(event, menuItems.length);
	}

	/* ------------------------------------------------------------ what moves with the music */

	let elapsed = $state(0);
	$effect(() => {
		if (!player.playing) {
			elapsed = 0;
			return;
		}
		let frame = 0;
		const tick = () => {
			elapsed = player.elapsed();
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	});

	/** When the daily songs change (midnight Eastern, from the server), and the clock it's counted on. */
	let resetAt = $state(0);
	let clockNow = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => {
			clockNow = Date.now();
			// Past midnight Eastern: today's new song is asked for (only on the daily game).
			if (resetAt && clockNow >= resetAt && !endlessMode) {
				resetAt = 0;
				void loadGame(data.genre, 'daily');
			}
		}, 1000);
		return () => clearInterval(timer);
	});
	const nextIn = $derived(Math.max(0, resetAt - clockNow));
	const two = (n: number) => String(n).padStart(2, '0');
	const nextText = $derived(`${Math.floor(nextIn / 3_600_000)}h ${two(Math.floor((nextIn % 3_600_000) / 60_000))}m ${two(Math.floor((nextIn % 60_000) / 1000))}s`);

	$effect(() => () => {
		gameRequest++;
		lookup.cancel();
		player.close();
	});

	function onPageKey(event: KeyboardEvent) {
		if (event.key === 'Enter' && endlessMode && done && document.activeElement?.tagName !== 'INPUT') {
			event.preventDefault();
			void nextSong();
		}
	}

	const clipLength = $derived(done ? 30 : steps[step]);
	const progress = $derived(Math.min(100, elapsed / clipLength * 100));
	const verdictWord = { wrong: 'Wrong', artist: 'Right artist', skip: 'Skipped' } as const;
</script>

<svelte:head>
	<title>Catasong · Catalog</title>
</svelte:head>

<svelte:window onkeydown={onPageKey} />

<div class="page arcade-game airwaves" style="--genre-hot: {colors[0]}; --genre-deep: {colors[1]}" style:--pulse={player.playing ? pulse : 0}>

	<div class="content">
		<GameSwitcher current="catasong" />

		<header class="top">
			<div>
				<h1 class="title">
					{#if phonk}
						<span class="title-mark"><TitleFire /><span class="title-text">Phonkdle</span></span>
					{:else}
						<TitleNeon --neon={colors[0]} />
					{/if}
					{#if phonk}<span class="bloodlust-tag" data-text="Bloodlust">Bloodlust</span>{/if}
				</h1>
				{#if resetAt && !endlessMode}<p class="reset tabular">New songs in {nextText} <span>· midnight ET</span></p>{/if}
			</div>
		</header>

		<div class="genres">
			{#each data.main as key (key)}
				<button type="button" class="chip" class:active={data.genre === key} onclick={() => pickGenre(key)}>
					{data.genres.find((g) => g.key === key)?.label}
				</button>
			{/each}
			{#if !isMain}
				<button type="button" class="chip active">{data.label}</button>
			{/if}
			<button type="button" class="chip more" class:open={showGenres} onclick={() => (showGenres = !showGenres)} aria-expanded={showGenres}>
				More genres
			</button>
		</div>

		{#if showGenres}
			<div class="genre-panel">
				<div class="genre-autocomplete">
					<form class="any-genre" onsubmit={pickTyped}>
						<input
							bind:value={typedGenre}
							oninput={() => (genreHighlight = 0)}
							onkeydown={onGenreKey}
							placeholder="Search genres (e.g. Drill, Phonk, Synthwave, Jazz…)"
							aria-label="Search genres"
							autocomplete="off"
							maxlength="30"
						/>
						<button type="submit" disabled={!typedGenre.trim() || filteredGenres.length === 0}>Start</button>
					</form>
					{#if typedGenre.trim()}
						{#if filteredGenres.length}
							<ul class="genre-suggest" role="listbox" aria-label="Matching genres">
								{#each filteredGenres as g, i (g.key)}
									<li>
										<button
											type="button"
											class:hi={i === genreHighlight}
											onmouseenter={() => (genreHighlight = i)}
											onclick={() => { typedGenre = ''; genreHighlight = 0; pickGenre(g.key); }}
										>
											{g.label}
										</button>
									</li>
								{/each}
							</ul>
						{:else}
							<p class="hint">No matching genres found.</p>
						{/if}
					{/if}
				</div>
				{#if !typedGenre.trim()}
					<div class="genre-grid">
						{#each filteredGenres as genre (genre.key)}
							<button type="button" class="chip small" class:active={data.genre === genre.key} class:phonk={genre.key === 'phonk'} onclick={() => { typedGenre = ''; pickGenre(genre.key); }}>
								{genre.label}
							</button>
						{/each}
					</div>
					{#if genrePool.length > data.genres.length}
						<button type="button" class="show-more-genres" onclick={() => (showAllGenres = !showAllGenres)}>
							{showAllGenres ? 'Show fewer genres' : `Show all genres (${genrePool.length})`}
						</button>
					{/if}
				{/if}
			</div>
		{/if}

		<section class="stage music-glow" class:waiting={loading}>
			<div class="stage-top">
				{#if data.supportsDaily}
					<div class="modes" role="group" aria-label="Mode">
						<button type="button" class:active={!endlessMode} onclick={() => pickMode('daily')}>Daily</button>
						<button type="button" class:active={endlessMode} onclick={() => pickMode('endless')}>Endless</button>
					</div>
				{:else}
					<span class="endless-only-pill">Endless</span>
				{/if}
				<div class="modes" role="group" aria-label="How you answer">
					<button type="button" class:active={pickFromFour} onclick={() => chooseAnswerMode(true)}>Multiple choice</button>
					<button type="button" class:active={!pickFromFour} disabled={!endlessMode && !done && sawChoicesFor === roundKey} title={!endlessMode && !done && sawChoicesFor === roundKey ? 'You already switched to multiple choice for today’s song' : undefined} onclick={() => chooseAnswerMode(false)}>Type it</button>
				</div>
				{#if endlessMode && endless}<span class="streak tabular">Streak {endlessStreak} · Best {endlessBest}</span>{/if}
				<FriendTopScore board={`${endlessMode ? 'catasong' : 'catasong-day'}|${data.genre}|${pickFromFour ? 'choice' : 'typed'}`} best={boardBest} />
				<div class="volume"><VolumeSlider {player} /></div>
			</div>

			{#if empty && !loading}
				<p class="note">No {data.label} songs could be found right now.</p>
			{:else}
				{#snippet attempts()}
				<ol class="tries">
					{#each tries as tried, i (i)}
						<li class={tried.verdict} style="--i: {i}">
							<span class="slot tabular">{steps[i]}s</span>
							<span class="text">{tried.text}</span>
							{#if tried.verdict !== 'skip'}<span class="tag">{verdictWord[tried.verdict]}</span>{/if}
						</li>
					{/each}
				</ol>
				{/snippet}

				<div class="arcade-desk">
				<div class="arcade-panel arcade-media">

				<div class="player-row">
					<PlayButton
						{player}
						label={loading ? '…' : player.playing ? 'Stop' : done ? 'Hear it' : 'Play clip'}
						sub={loading ? 'Picking the song' : player.loading ? 'Loading the song' : player.failed ? "Didn't load. Press to try again." : ''}
						disabled={loading || !game}
						onclick={() => pressPlay(done ? 30 : steps[step])}
					/>
					<div class="viz">{#key data.genre}<Visualizer {player} centered onlevel={(level) => (pulse = level)} />{/key}</div>
				</div>
				<div class="bar" role="progressbar" aria-label="Clip playback" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
					{#if player.playing}<span class="fill" style="width: {progress}%"></span>{/if}
				</div>
					<ol class="arcade-ladder" aria-label="Clip lengths">
						{#each steps as seconds, i (seconds)}<li class:active={step === i} aria-current={step === i ? 'step' : undefined}>{seconds}s</li>{/each}
					</ol>
					{#if !loading && tries.length}{@render attempts()}{/if}
				</div>

				<div class="arcade-panel arcade-console">
				{#if !done && !loading && game && pickFromFour && game.choices?.length}
					<div class="choices">
						{#each game.choices as song (song.id)}
							<button type="button" class="choice-btn" onclick={() => send(song, true)} oncontextmenu={(event) => songMenu(event, song, true)}>
								{#if song.cover}<img class="choice-art" src={song.cover} alt="" loading="lazy" />{/if}
								<span data-no-translate>{song.title}</span>
								<span class="choice-alt">{song.artist}</span>
							</button>
						{/each}
					</div>
					<p class="choice-rule">One guess per round.</p>
					<div class="choice-skip">
						<button type="button" class="skip" onclick={() => send(null)}>
							{step + 1 < steps.length ? `Skip +${+(steps[step + 1] - steps[step]).toFixed(1)}s` : 'Give up'}
						</button>
					</div>
				{:else if !done && !loading && game}
					<div class="guess-row">
						<div class="guess">
							<label class="arcade-field" for="song-guess">Song or artist</label>
							<input
								id="song-guess"
								bind:value={typed}
								oninput={onType}
								onkeydown={onGuessKey}
								type="text"
								placeholder="Search for the song or artist"
								aria-label="Your guess"
								autocomplete="off"
								spellcheck="false"
							/>
							{#if found.length}
								<ul class="suggestions" role="listbox">
									{#each found as song, i (song.id)}
										<li role="option" aria-selected={i === highlighted} oncontextmenu={(event) => songMenu(event, song)}>
											<button type="button" class:highlighted={i === highlighted} onmouseenter={() => (highlighted = i)} onclick={() => send(song)}>
												<span data-no-translate>{song.title}</span>
												<span class="by">{song.artist}</span>
											</button>
										</li>
									{/each}
								</ul>
							{:else if searchUnavailable}
								<div class="suggestions" role="status">Song search unavailable. Try again.</div>
							{/if}
						</div>
						<button type="button" class="arcade-submit" disabled={!found[highlighted]} onclick={() => send(found[highlighted])}>Submit guess <span>↵</span></button>
						<button type="button" class="skip" onclick={() => send(null)}>
							{step + 1 < steps.length ? `Skip +${+(steps[step + 1] - steps[step]).toFixed(1)}s` : 'Give up'}
							<Icon name="arrow-right" size="1em" />
						</button>
					</div>
				{:else if done && game?.answer}
					<div class="answer" class:won={game.play.won} style={game.answer.cover ? `--art: url(${game.answer.cover})` : ''}>
						<div class="answer-glow" aria-hidden="true"></div>
						{#if game.answer.cover}<img src={game.answer.cover} alt="" width="120" height="120" />{/if}
						<div class="answer-words">
							<p class="verdict">{game.play.won ? `Got it in ${steps[step]}s` : endlessMode ? 'The song' : "Today's song"}</p>
							<h2>{game.answer.title}</h2>
							<p class="artist">{game.answer.artist}</p>
							{#if game.answer.album}<p class="album">{game.answer.album}</p>{/if}
							<div class="answer-links"><SongLinks song={game.answer.title} artist={game.answer.artist} /></div>
						</div>
					</div>
				{/if}
				{#if done && endlessMode && endless?.answer}
					<button type="button" class="next-song" onclick={nextSong}>Next song</button>
				{:else if done && today?.answer}
					<div class="stats tabular">
						<div><strong>{today.stats.played}</strong><span>Played</span></div>
						<div><strong>{today.stats.played ? Math.round((today.stats.won / today.stats.played) * 100) : 0}%</strong><span>Won</span></div>
						<div><strong>{today.stats.streak}</strong><span>Streak</span></div>
						<div><strong>{today.stats.best}</strong><span>Best</span></div>
					</div>
					<p class="next">Next {today.label.toLowerCase()} song in {nextText}</p>
				{/if}
				</div>
				</div>
			{/if}
		</section>

		{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}
		<p class="credit">Songs from Deezer</p>
	</div>
</div>

<style>
	.airwaves {
		--paper: #101c17;
		--surface: color-mix(in srgb, var(--cs-hot) 8%, var(--paper));
		--surface-2: color-mix(in srgb, var(--cs-hot) 13%, var(--paper));
		--sunk: color-mix(in srgb, var(--paper) 70%, black);
		--ink: #f2f5f4;
		--ink-soft: #becac6;
		--ink-faint: #a8b7b2;
		--rule: color-mix(in srgb, var(--cs-hot) 28%, var(--paper));
		--rule-firm: color-mix(in srgb, var(--cs-hot) 40%, var(--paper));
		--airwaves-signal: #61efa5;
		--airwaves-font: system-ui, sans-serif;
		--cs-hot: var(--genre-hot, var(--airwaves-signal));
		--cs-deep: var(--genre-deep, #319869);
		--arcade-tone: var(--cs-hot);
		--accent: var(--cs-hot);
		--accent-ink: var(--arcade-tone-ink);
		--arcade-tone-ink: #101212;
		--arcade-well: color-mix(in srgb, var(--cs-hot) 4%, #101817);
		--arcade-radius: 22px;
		--arcade-slot: 999px;
	}
	.choice-art { width: min(104px, 100%); max-width: 100%; height: auto; aspect-ratio: 1; object-fit: cover; border-radius: 10px; flex: none; box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35); }
	.show-more-genres {
		align-self: flex-start;
		margin-top: 4px;
		padding: 5px 12px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}
	.show-more-genres:hover { border-color: var(--cs-hot); color: var(--cs-hot); }
	.endless-only-pill {
		padding: 5px 12px;
		border-radius: 999px;
		font-size: 0.8rem;
		font-weight: 700;
		background: color-mix(in srgb, var(--cs-hot) 16%, transparent);
		color: var(--cs-hot);
	}
	.genre-autocomplete { position: relative; display: flex; flex-direction: column; gap: 6px; }
	.genre-suggest {
		list-style: none;
		margin: 0;
		padding: 6px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		box-shadow: 0 14px 30px rgba(0, 0, 0, 0.35);
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-height: 240px;
		overflow-y: auto;
	}
	.genre-suggest button {
		width: 100%;
		text-align: left;
		border: 0;
		background: transparent;
		color: var(--ink);
		padding: 8px 12px;
		border-radius: 8px;
		font: inherit;
		font-size: 0.9rem;
		cursor: pointer;
	}
	.genre-suggest button.hi,
	.genre-suggest button:hover {
		background: color-mix(in srgb, var(--cs-hot) 18%, transparent);
		color: var(--cs-hot);
	}
	.choice-rule { font-size: .85rem; }
	.page {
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

	/* ---------------------------------------------------------- header */
	.title {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
	.title-text {
		font-family: var(--display);
		font-size: clamp(2.6rem, 7vw, 4rem);
		line-height: 1.12;
		/* Room for g, y and p: text cut out of a gradient is clipped at its line box. */
		padding-bottom: 0.12em;
		letter-spacing: -0.02em;
		background: linear-gradient(100deg, var(--cs-hot), #fff 45%, var(--cs-hot) 60%, var(--cs-deep));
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
	.reset {
		margin: 4px 0 0;
		font-size: 0.85rem;
		color: var(--ink-soft);
	}
	.reset span {
		color: var(--ink-faint);
	}

	/* ---------------------------------------------------------- genre chips */
	.genres,
	.genre-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		position: relative;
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
			background 0.2s ease,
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
	.chip.more {
		border-style: dashed;
	}
	.chip.more.open {
		border-style: solid;
		color: var(--ink);
	}
	.chip.small {
		padding: 5px 13px;
		font-size: 0.88rem;
		font-weight: 500;
	}
	.chip.phonk:not(.active) {
		color: #ff4d64;
		border-color: color-mix(in srgb, #ff1f3d 45%, transparent);
	}
	.genre-panel {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 16px;
		border-radius: 16px;
		background: color-mix(in srgb, var(--surface) 80%, transparent);
		backdrop-filter: blur(14px);
		border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent);
		animation: drop 0.18s ease-out;
	}
	@keyframes drop {
		from {
			opacity: 0;
			transform: translateY(-6px);
		}
	}
	.hint {
		margin: 0;
		font-size: 0.85rem;
		color: var(--ink-faint);
	}
	.any-genre {
		display: flex;
		gap: 8px;
	}
	.any-genre input {
		flex: 1;
		min-width: 0;
		padding: 9px 14px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--paper);
		color: var(--ink);
	}
	.any-genre button {
		padding: 9px 18px;
		border-radius: 999px;
		border: none;
		background: linear-gradient(135deg, var(--cs-hot), var(--cs-deep));
		color: #fff;
		font-weight: 600;
		cursor: pointer;
	}
	.any-genre button:disabled {
		opacity: 0.45;
		cursor: default;
	}

	/* ---------------------------------------------------------- the game */
	.stage {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 22px;
		border-radius: 20px;
		background: color-mix(in srgb, var(--surface) 78%, transparent);
		backdrop-filter: blur(18px) saturate(1.2);
		border: 1px solid color-mix(in srgb, var(--ink) 10%, transparent);
		box-shadow:
			0 30px 80px -40px color-mix(in srgb, var(--cs-deep) 80%, transparent),
			inset 0 1px 0 rgb(255 255 255 / 6%);
		transition: opacity 0.2s ease;
	}
	.stage.waiting .tries,
	.stage.waiting .bar {
		opacity: 0.45;
	}
	.stage-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.choices {
		display: grid;
		/* The console can be a narrow right column (691–900 px windows) while the choices themselves stay two-up; let the tile width decide. */
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
		gap: 10px;
	}
	.choice-btn {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		min-width: 0;
		width: 100%;
		box-sizing: border-box;
		gap: 2px;
		padding: 14px 16px;
		border-radius: 14px;
		border: 1px solid color-mix(in srgb, var(--ink) 14%, transparent);
		background: color-mix(in srgb, var(--surface) 80%, transparent);
		backdrop-filter: blur(8px);
		color: var(--ink);
		font-weight: 600;
		font-size: 0.95rem;
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
		transition: transform 0.12s ease, border-color 0.2s ease, background 0.2s ease;
	}
	.choice-btn:hover:not(:disabled) {
		transform: translateY(-1px);
		border-color: color-mix(in srgb, var(--cs-hot) 60%, transparent);
	}
	.choice-btn:active:not(:disabled) {
		transform: scale(0.97);
	}
	.choice-btn:disabled {
		cursor: default;
	}
	.choice-alt {
		font-weight: 500;
		font-size: 0.82rem;
		color: var(--ink-soft);
	}
	.choice-skip {
		display: flex;
		justify-content: flex-end;
	}
	@media (max-width: 640px) {
		.choices {
			grid-template-columns: 1fr;
		}
	}
	.modes {
		display: inline-flex;
		padding: 3px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--ink) 7%, transparent);
	}
	.modes button {
		padding: 5px 14px;
		border: none;
		border-radius: 999px;
		background: none;
		color: var(--ink-soft);
		font-weight: 700;
		font-size: 0.82rem;
		cursor: pointer;
		transition:
			background 0.2s ease,
			color 0.2s ease;
	}
	.modes button.active {
		color: #fff;
		background: linear-gradient(135deg, var(--cs-hot), var(--cs-deep));
		text-shadow: 0 1px 2px rgb(0 0 0 / 30%);
	}
	.streak {
		margin-left: 8px;
		color: var(--ink-soft);
		letter-spacing: 0.06em;
	}
	.next-song {
		align-self: center;
		padding: 13px 40px;
		border: none;
		border-radius: 999px;
		color: #fff;
		font-weight: 700;
		font-size: 1.05rem;
		background: linear-gradient(135deg, var(--cs-hot), var(--cs-deep));
		box-shadow: 0 14px 34px -14px var(--cs-hot);
		cursor: pointer;
		transition: filter 0.14s ease, box-shadow 0.14s ease;
		animation: reveal 0.4s ease-out;
	}
	.next-song:hover {
		filter: brightness(1.08);
		box-shadow: 0 18px 38px -12px var(--cs-hot);
	}
	.bloodlust-tag {
		position: relative;
		padding: 5px 12px;
		border-radius: 6px;
		font-family: var(--body);
		font-size: .8rem;
		font-weight: 800;
		letter-spacing: .3em;
		text-transform: uppercase;
		color: #fff;
		background: linear-gradient(135deg, #ff1f3d, #6b0012);
		box-shadow: 0 0 22px rgb(255 20 50 / 60%);
	}
	.title-mark { position: relative; isolation: isolate; }
	.bloodlust-tag::before, .bloodlust-tag::after {
		content: attr(data-text) / '';
		position: absolute;
		inset: 0;
		padding: inherit;
		border-radius: inherit;
		pointer-events: none;
		background: inherit;
		color: #6dfaff;
		opacity: 0;
		animation: badge-glitch 8.7s steps(1, end) infinite;
	}
	.bloodlust-tag::after { color: #ff9fb5; animation-duration: 11.3s; animation-delay: -3.7s; }
	@keyframes badge-glitch {
		0%, 45%, 49%, 86%, 89%, 100% { opacity: 0; }
		46%, 87% { opacity: .9; transform: translateX(-4px); clip-path: inset(20% 0 52%); }
		47%, 88% { opacity: .9; transform: translateX(4px); clip-path: inset(57% 0 17%); }
	}
	@media (prefers-reduced-motion: reduce) {
		.bloodlust-tag::before, .bloodlust-tag::after { animation: none; }
	}
	.volume { margin-inline-start: auto; }
	.arcade-media .tries { margin-top: 12px; }
	@media (min-width: 1001px) {
		.arcade-media .tries { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.tries .text { min-width: 0; overflow-wrap: anywhere; }
	}
	.note {
		margin: 0;
		color: var(--ink-soft);
	}
	.tries {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}
	.tries li {
		min-height: 42px;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 6px 12px 6px 6px;
		border-radius: 12px;
		border: 1px solid color-mix(in srgb, var(--ink) 9%, transparent);
		background: color-mix(in srgb, var(--sunk) 75%, transparent);
		font-size: 0.93rem;
		transition:
			background 0.25s ease,
			border-color 0.25s ease;
	}
	.slot {
		flex: none;
		min-width: 46px;
		padding: 5px 0;
		text-align: center;
		border-radius: 8px;
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--ink-faint);
		background: color-mix(in srgb, var(--ink) 6%, transparent);
	}
	.text {
		flex: 1;
		min-width: 0;
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tag {
		flex: none;
		font-size: 0.7rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		padding: 3px 8px;
		border-radius: 999px;
	}
	.tries li.wrong,
	.tries li.artist,
	.tries li.skip {
		animation: land 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.3);
	}
	@keyframes land {
		from {
			transform: translateX(-10px) scale(0.98);
			opacity: 0;
		}
	}
	.tries li.wrong {
		border-color: color-mix(in srgb, #e5484d 50%, transparent);
		background: color-mix(in srgb, #e5484d 13%, var(--sunk));
	}
	.tries li.wrong .tag {
		background: #e5484d;
		color: #fff;
	}
	.tries li.wrong .slot {
		color: #fff;
		background: #e5484d;
	}
	.tries li.artist {
		border-color: #f2b51e;
		background: color-mix(in srgb, #f2b51e 24%, var(--sunk));
	}
	.tries li.artist .tag,
	.tries li.artist .slot {
		background: #f2b51e;
		color: #241a00;
	}
	.tries li.skip .text {
		color: var(--ink-faint);
	}

	.bar {
		position: relative;
		height: 10px;
		border-radius: 5px;
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		overflow: hidden;
	}
	.fill {
		position: absolute;
		inset: 0 auto 0 0;
		background: linear-gradient(90deg, var(--cs-deep), var(--cs-hot));
		box-shadow: 0 0 12px var(--cs-hot);
	}
	.airwaves .title-text {
		color: var(--ink);
		background: none;
		animation: none;
		font-family: var(--airwaves-font);
		font-style: italic;
	}
	.airwaves .stage {
		background: none;
		border: 0;
		padding: 0;
		box-shadow: none;
		backdrop-filter: none;
	}
	.airwaves .player-row {
		background: radial-gradient(ellipse at center, color-mix(in srgb, var(--cs-hot) 18%, var(--arcade-well)), var(--arcade-well) 70%);
	}
	.airwaves .bar { height: 9px; margin: 10px 0 0; background: color-mix(in srgb, var(--cs-hot) 27%, var(--arcade-well)); }
	.airwaves .bar .fill { background: var(--cs-hot); min-width: 3px; }
	.airwaves .title-text { font-weight: 900; letter-spacing: -.07em; }

	.player-row {
		display: flex;
		align-items: center;
		gap: 22px;
		padding: 6px 0 2px 5px;
	}
	.viz {
		flex: 1;
		min-width: 0;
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
	.skip {
		flex: none;
		padding: 13px 16px;
		border-radius: 12px;
		border: 1px solid var(--rule-firm);
		background: color-mix(in srgb, var(--surface-2) 80%, transparent);
		color: var(--ink);
		font-weight: 600;
		cursor: pointer;
		transition: transform 0.12s ease;
	}
	.skip:hover {
		border-color: var(--cs-hot);
	}
	.skip:active {
		transform: scale(0.96);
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

	.answer {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: flex-start;
		padding: 16px;
		border-radius: 16px;
		overflow: hidden;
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
		opacity: 0.55;
	}
	.answer img {
		flex: none;
		width: 116px;
		height: 116px;
		border-radius: 12px;
		object-fit: cover;
		box-shadow: 0 16px 34px -12px rgb(0 0 0 / 70%);
	}
	.answer-words {
		flex: 1 1 8rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.answer-links {
		margin-top: 10px;
	}
	.answer h2 {
		margin: 2px 0;
		font-family: var(--display);
		font-size: 1.7rem;
		line-height: 1.1;
	}
	.answer p {
		margin: 2px 0;
	}
	.artist {
		font-weight: 600;
	}
	.album {
		font-size: 0.85rem;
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
	.stats {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 8px;
	}
	.stats div {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: 10px 4px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--ink) 5%, transparent);
	}
	.stats strong {
		font-family: var(--display);
		font-size: 1.5rem;
	}
	.stats span {
		font-size: 0.72rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}
	.next {
		margin: 0;
		text-align: center;
		font-size: 0.85rem;
		color: var(--ink-faint);
	}
	.credit {
		margin: 0;
		font-size: 0.75rem;
		color: var(--ink-faint);
	}

	@media (max-width: 560px) {
		.player-row {
			gap: 14px;
		}
		.guess-row {
			flex-direction: column;
			align-items: stretch;
		}
		.stats strong {
			font-size: 1.2rem;
		}
	}
</style>
