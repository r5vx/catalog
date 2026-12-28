<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { brokenLogos, readableLogo } from '$lib/readableLogo';
	/**
	 * Catalog Wrapped ($lib/wrapped.ts): the year as a show of full-screen slides, made of the posters
	 * and wide pictures of what was watched. It moves on by itself: a click, tap or arrow goes on or
	 * back, holding or Space pauses, Esc or the remote's Back leaves. A slide with nothing to show is
	 * left out. Sizes are in --u, about a hundredth of the screen's width, so a TV, a computer and a
	 * phone held upright show the same slides.
	 */
	import { browser } from '$app/environment';
	import { afterNavigate, goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import Wordmark from '$lib/Wordmark.svelte';
	import { runtime } from '$lib/constants';
	import { largeHomeBackdrop } from '$lib/homeBackdrop';
	import { posterSrcset } from '$lib/poster';
	import { backgroundsStill } from '$lib/themeScenes';
	import { isTv, tvPlayer } from '$lib/tv';
	import { drawCard, saveCard } from '$lib/wrapped/card';
	import { appear, countUp, drift, grow, loop, rise, yearOpens } from '$lib/wrapped/motion';
	import { shortDay, weekday } from '$lib/dates';
	import { hourName, monthName, spread, weekdayAt, type WrappedArt, type WrappedTitle } from '$lib/wrapped';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const w = $derived(data.wrapped);

	let art = $state<WrappedArt>({});
	$effect(() => {
		let gone = false;
		void data.art.then((found) => !gone && (art = found));
		return () => (gone = true);
	});

	/* ------------------------------------------------------------ the slides */

	type Name = 'cover' | 'time' | 'count' | 'show' | 'session' | 'binge' | 'rated' | 'genres' | 'people' | 'months' | 'day' | 'comfort' | 'hours' | 'wait' | 'persona' | 'marks' | 'manga' | 'end';
	/** Seconds each stays up by itself (the last one stays). */
	const SECONDS: Record<Name, number> = { cover: 6.5, time: 7, count: 7, show: 8, session: 8, binge: 8, rated: 8, genres: 7, people: 8, months: 9, day: 8, comfort: 8, hours: 7, wait: 8, persona: 9, marks: 8, manga: 7, end: Infinity };
	const sameBinge = $derived(Boolean(w?.binge && w.session && w.binge.title.key === w.session.title.key && w.binge.day >= w.session.from && w.binge.day <= w.session.to));
	const slides = $derived.by((): Name[] => {
		if (!w) return [];
		const has: Record<Name, boolean> = {
			cover: true,
			time: w.minutes.all >= 60,
			count: true,
			show: w.mostWatched.length > 0,
			session: Boolean(w.session),
			binge: Boolean(w.binge) && !sameBinge,
			rated: w.rated.length >= 3,
			genres: w.genres.length >= 3,
			people: w.people.length >= 3,
			months: w.months.length > 1,
			day: Boolean(w.biggest?.titles.length),
			comfort: Boolean(w.comfort),
			hours: w.hours.reduce((all, n) => all + n, 0) >= 300,
			wait: Boolean(w.wait),
			persona: true,
			marks: w.marks.length >= 3,
			manga: Boolean(w.manga),
			end: true
		};
		return (Object.keys(has) as Name[]).filter((name) => has[name]);
	});

	let at = $state(0);
	const slide = $derived(slides[at]);
	/** How far through the slide's time, 0 to 1. */
	let gone = $state(0);
	let paused = $state(false);
	/** Held down with a finger or the mouse. */
	let held = $state(false);

	function show(index: number) {
		if (index < 0 || index >= slides.length) return;
		at = index;
		gone = 0;
	}

	onMount(() => {
		let frame = 0;
		let before = performance.now();
		const tick = (now: number) => {
			// (A window brought back after a while doesn't jump ahead.)
			const step = Math.min(200, now - before);
			before = now;
			if (!paused && !held && slide && slide !== 'end') {
				gone += step / 1000 / SECONDS[slide];
				if (gone >= 1) show(at + 1);
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		const still = tvPlayer.playPause;
		tvPlayer.playPause = () => (paused = !paused);
		return () => {
			cancelAnimationFrame(frame);
			tvPlayer.playPause = still;
		};
	});

	// The next slide's wide picture, asked for while this one is up.
	const backdropOf = (title: WrappedTitle | undefined) => {
		const found = title ? art[title.key]?.backdrop : null;
		return found ? { small: found, large: largeHomeBackdrop(found) ?? found } : null;
	};
	const pictureFor = (name: Name | undefined) =>
		backdropOf(name === 'show' ? w?.mostWatched[0]
			: name === 'genres' ? (w?.mostWatched[1] ?? w?.rated[0])
				: name === 'day' ? w?.biggest?.titles[0]
					: name === 'hours' ? (w?.marks.find((one) => one.mark === 'Latest watched') ?? w?.rated[0])
						: name === 'session' ? w?.session?.title
							: name === 'binge' ? w?.binge?.title
							: name === 'comfort' ? w?.comfort?.title
								: name === 'wait' ? w?.wait?.title
									: name === 'persona' ? (w?.mostWatched[0] ?? w?.comfort?.title)
										: undefined);
	$effect(() => {
		const next = pictureFor(slides[at + 1]);
		if (next) new Image().src = matchMedia('(min-width: 900px)').matches && !isTv() ? next.large : next.small;
	});

	/* ------------------------------------------------------------ moving through them */

	let root: HTMLElement | undefined = $state();
	let cameFrom = false;
	afterNavigate(({ from }) => (cameFrom = Boolean(from)));
	function leave() {
		if (cameFrom) history.back();
		else void goto(isTv() ? '/tv/new' : '/new');
	}

	/** Arabic's layout runs from the right: on is to the left. */
	const forward = () => (document.documentElement.dir === 'rtl' ? -1 : 1);
	const buttons = () => [...(root?.querySelectorAll<HTMLButtonElement>('.end-buttons button') ?? [])];
	function onkeydown(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const focused = document.activeElement;
		const step = (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0) * forward();
		if (step) {
			// On the last slide the arrows reach its buttons first.
			const list = slide === 'end' ? buttons() : [];
			const next = list[list.indexOf(focused as HTMLButtonElement) + step];
			if (next && (step > 0 || list.includes(focused as HTMLButtonElement))) next.focus();
			else show(at + step);
		} else if (event.key === 'Escape') leave();
		else if ((event.key === ' ' || event.key === 'Enter') && !(focused instanceof HTMLButtonElement)) paused = !paused;
		else if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		event.preventDefault();
		event.stopPropagation();
	}
	onMount(() => {
		window.addEventListener('keydown', onkeydown, true);
		return () => window.removeEventListener('keydown', onkeydown, true);
	});
	// The last slide: the remote starts on its buttons.
	$effect(() => {
		if (slide === 'end' && isTv()) buttons().at(-1)?.focus();
		else if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.end-buttons')) document.activeElement.blur();
	});

	/* A tap goes on (the first third: back), a swipe either way, and holding pauses. */
	let pressed: { x: number; at: number } | null = null;
	function ondown(event: PointerEvent) {
		if (event.button || (event.target as Element).closest('button')) return;
		pressed = { x: event.clientX, at: performance.now() };
		held = true;
	}
	function onup(event: PointerEvent) {
		held = false;
		if (!pressed) return;
		const moved = event.clientX - pressed.x;
		const quick = performance.now() - pressed.at < 400;
		pressed = null;
		const along = forward() > 0 ? event.clientX : window.innerWidth - event.clientX;
		const back = along < window.innerWidth / 3;
		if (Math.abs(moved) > 50) show(at + (moved < 0 ? 1 : -1) * forward());
		else if (quick && (back || slide !== 'end')) show(at + (back ? -1 : 1));
	}
	const letGo = () => {
		held = false;
		pressed = null;
	};

	/* ------------------------------------------------------------ what's on them */

	const quick = { duration: browser && backgroundsStill() ? 0 : 450 };
	const digits = $derived(String(data.year));
	/** The wall behind the first slides: the posters dealt into columns, each running twice so it can go round. */
	const COLUMNS = 8;
	const wall = $derived.by(() => {
		// (A TV has little memory to spare: smaller ones.)
		const posters = spread(w?.posters ?? []).map((src) => (browser && isTv() ? src.replace('/t/p/w342/', '/t/p/w185/') : src));
		if (!posters.length) return [];
		const tall = Math.max(5, Math.ceil(posters.length / COLUMNS));
		return Array.from({ length: COLUMNS }, (_, c) => {
			const column = Array.from({ length: tall }, (_, r) => posters[(c + r * COLUMNS) % posters.length]);
			return [...column, ...column];
		});
	});
	/** A strip of posters, twice over, long enough to fill the width. */
	const strip = (posters: string[]) => {
		const apart = spread(posters);
		const once = apart.length ? Array.from({ length: Math.max(apart.length, 10) }, (_, i) => apart[i % apart.length]) : [];
		return [...once, ...once];
	};

	const hours = $derived(w ? Math.round(w.minutes.all / 60) : 0);
	const split = $derived(
		w
			? [
					{ label: 'Movies', minutes: w.minutes.movie },
					{ label: 'TV Shows', minutes: w.minutes.tv },
					{ label: 'Anime', minutes: w.minutes.anime },
					{ label: 'Sports', minutes: w.minutes.sports }
				]
					.filter((part) => part.minutes > 0)
					.sort((a, b) => b.minutes - a.minutes)
			: []
	);
	/** The last slide's picture of it all. */
	let card: HTMLCanvasElement | undefined = $state();
	const draw = (canvas: HTMLCanvasElement) => {
		if (w) void drawCard(canvas, w, getComputedStyle(canvas).getPropertyValue('--accent').trim() || '#e994c2');
	};

	const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
	const busiestHour = $derived(w ? w.hours.indexOf(Math.max(...w.hours)) : 0);
	const busiestWeekday = $derived(w ? w.weekdays.indexOf(Math.max(...w.weekdays)) : 0);

	/*
	 * Month by month: every title is a poster, stacked in its month's column. As many side by side in a
	 * column as lets the tallest one fit: `box` is the room there is, in --u.
	 */
	let upright = $state(false);
	onMount(() => {
		const query = matchMedia('(max-aspect-ratio: 1/1)');
		const turn = () => (upright = query.matches);
		turn();
		query.addEventListener('change', turn);
		return () => query.removeEventListener('change', turn);
	});
	const stack = $derived.by(() => {
		const months = w?.months ?? [];
		const most = Math.max(1, ...months.map((month) => month.titles.length));
		const box = upright ? { width: 38, height: 48 } : { width: 88, height: 33 };
		const space = upright ? 1 : 1.6;
		const column = Math.min((box.width - space * (months.length - 1)) / Math.max(1, months.length), upright ? 12 : 22);
		let best = { across: 1, width: 0 };
		for (let across = 1; across <= 8; across++) {
			const width = Math.min(column / across, box.height / Math.ceil(most / across) / 1.5);
			if (width > best.width) best = { across, width };
		}
		return { ...best, space };
	});
</script>

<svelte:head><title>{data.year} Wrapped · Catalog</title></svelte:head>

{#snippet poster(title: WrappedTitle, size: string)}
	<span class="poster">
		{#if title.poster}
			<img src={title.poster} srcset={posterSrcset(title.poster)} sizes={size} alt="" draggable="false" />
		{:else}
			<span class="no-poster" data-no-translate>{title.title}</span>
		{/if}
	</span>
{/snippet}

{#snippet backdrop(name: Name)}
	{@const picture = pictureFor(name)}
	{#if picture}
		{#key picture.small}
			<div class="backdrop" {@attach appear(0, 1100)}>
				<picture {@attach drift}>
					{#if !isTv()}<source media="(min-width: 900px)" srcset={picture.large} />{/if}
					<img src={picture.small} alt="" draggable="false" />
				</picture>
			</div>
		{/key}
	{/if}
{/snippet}

{#snippet posterWall()}
	<div class="wall" aria-hidden="true">
		{#each wall as column, c (c)}
			<div class="wall-column" {@attach loop('y', 90 + (c % 3) * 24, c % 2 === 1)}>
				{#each column as src, i (i)}<img {src} alt="" draggable="false" />{/each}
			</div>
		{/each}
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="wrapped" bind:this={root} onpointerdown={ondown} onpointerup={onup} onpointercancel={letGo} onpointerleave={letGo}>
	{#if !w}
		<div class="nothing">
			<p>Not enough watched yet.</p>
			<button type="button" class="press" onclick={leave}>Close</button>
		</div>
	{:else}
		{#key at}
			<section class="slide is-{slide}" in:fade={quick} out:fade={quick}>
				{#if slide === 'cover'}
					{@render posterWall()}
					<!-- White letters on black, multiplied with what's under them: the posters show through the digits. -->
					<div class="cut" class:plain={!wall.length} aria-hidden="true" {@attach yearOpens}>
						{#each [digits.slice(0, 2), digits.slice(2)] as line, l (l)}<span>{#each line as digit, d (d)}<b>{digit}</b>{/each}</span>{/each}
					</div>
					<div class="cover-words">
						<h1 aria-label="Catalog Wrapped {data.year}" {@attach rise(2100)}><Wordmark height="1em" /> <span>Wrapped</span></h1>
						<p {@attach rise(2400)}>{#if w.name && w.name !== 'Me'}<span data-no-translate>{w.name}</span><i></i>{/if}<span>{shortDay(w.from)}</span> – <span>{shortDay(w.to)}</span></p>
					</div>
				{:else if slide === 'time'}
					{@render posterWall()}
					<div class="veil"></div>
					<div class="words">
						<p class="over" {@attach rise(100)}>Time watched</p>
						<p class="huge" {@attach rise(200)}><span {@attach countUp(hours, 300)}>{hours.toLocaleString('en-US')}</span> <small>{plural(hours, 'hour', 'hours')}</small></p>
						{#if hours >= 48}<p class="sub" {@attach rise(500)}><span>{Math.floor(hours / 24)} days</span>{#if hours % 24}<span>{hours % 24} {plural(hours % 24, 'hour', 'hours')}</span>{/if}</p>{/if}
						<ul class="split">
							{#each split as part, i (part.label)}
								<li {@attach rise(700 + i * 130)}>
									<span class="split-name">{part.label}</span>
									<span class="split-bar"><b style:width="{Math.max(1.5, (part.minutes / split[0].minutes) * 100)}%" {@attach grow('x', 800 + i * 130)}></b></span>
									<span class="split-time">{runtime(part.minutes)}</span>
								</li>
							{/each}
						</ul>
					</div>
				{:else if slide === 'count'}
					<div class="rows">
						{#if w.counts.movies}
							<div class="count-row" {@attach rise(100)}>
								<p class="huge"><span {@attach countUp(w.counts.movies, 200)}>{w.counts.movies}</span> <small>{plural(w.counts.movies, 'movie', 'movies')}</small></p>
								<div class="strip" aria-hidden="true"><div class="strip-run" {@attach loop('x', 110)}>{#each strip(w.moviePosters) as src, i (i)}<img {src} alt="" draggable="false" />{/each}</div></div>
							</div>
						{/if}
						{#if w.counts.shows}
							<div class="count-row" {@attach rise(350)}>
								<p class="huge">
									<span {@attach countUp(w.counts.shows, 450)}>{w.counts.shows}</span> <small>{plural(w.counts.shows, 'show', 'shows')}</small>
									{#if w.counts.episodes}<em><span {@attach countUp(w.counts.episodes, 600)}>{w.counts.episodes}</span> <small>{plural(w.counts.episodes, 'episode', 'episodes')}</small></em>{/if}
								</p>
								<div class="strip" aria-hidden="true"><div class="strip-run" {@attach loop('x', 110, true)}>{#each strip(w.showPosters) as src, i (i)}<img {src} alt="" draggable="false" />{/each}</div></div>
							</div>
						{/if}
					</div>
				{:else if slide === 'show'}
					{@const [first, ...others] = w.mostWatched}
					{@const logo = art[first.key]?.logo}
					{@render backdrop('show')}
					<div class="veil side"></div>
					<div class="words">
						<p class="over" {@attach rise(150)}>Most watched</p>
						{#if logo && !brokenLogos.has(logo)}
							<img class="logo" src={logo} alt={first.title} draggable="false" data-logo-wait use:readableLogo={{ src: logo, over: 'dark' }} {@attach rise(300)} />
						{:else}
							<h2 class="big-title" data-no-translate {@attach rise(300)}>{first.title}</h2>
						{/if}
						<p class="sub" {@attach rise(500)}><span class="strong">{runtime(first.minutes)}</span>{#if first.episodes}<span>{first.episodes} {plural(first.episodes, 'episode', 'episodes')}</span>{/if}</p>
						{#if others.length}
							<ol class="others">
								{#each others as title, i (title.key)}
									<li {@attach rise(900 + i * 130)}>
										{@render poster(title, '8vw')}
										<span class="other-words"><strong data-no-translate>{title.title}</strong><span>{runtime(title.minutes)}</span></span>
									</li>
								{/each}
							</ol>
						{/if}
					</div>
				{:else if slide === 'session' && w.session}
					{@render backdrop('session')}
					<div class="veil side"></div>
					<div class="words">
						<p class="over" {@attach rise(150)}>Longest sitting of {data.year}</p>
						<div class="feature">
							<span class="feature-poster" {@attach rise(250, '6vh')}>{@render poster(w.session.title, '20vw')}</span>
							<div class="feature-words">
								<h2 class="big-title" data-no-translate {@attach rise(350)}>{w.session.title.title}</h2>
								<p class="huge feature-number" {@attach rise(450)}>{runtime(w.session.minutes)}</p>
								<p class="sub" {@attach rise(600)}>
									{#if w.session.episodes}<span>{w.session.episodes} {plural(w.session.episodes, 'episode', 'episodes')} in one sitting</span>{/if}
									<span>{w.session.from === w.session.to ? shortDay(w.session.from) : `${shortDay(w.session.from)} – ${shortDay(w.session.to)}`}</span>
								</p>
							</div>
						</div>
					</div>
				{:else if slide === 'binge' && w.binge}
					{@render backdrop('binge')}
					<div class="veil side"></div>
					<div class="words">
						<p class="over" {@attach rise(150)}>Biggest binge</p>
						<div class="feature">
							<span class="feature-poster" {@attach rise(250, '6vh')}>{@render poster(w.binge.title, '20vw')}</span>
							<div class="feature-words">
								<h2 class="big-title" data-no-translate {@attach rise(350)}>{w.binge.title.title}</h2>
								<p class="huge feature-number" {@attach rise(450)}><span {@attach countUp(w.binge.episodes, 450)}>{w.binge.episodes}</span> <small>{plural(w.binge.episodes, 'episode', 'episodes')}</small></p>
								<p class="sub" {@attach rise(600)}><span>in one day</span><span>{shortDay(w.binge.day)}</span></p>
							</div>
						</div>
					</div>
				{:else if slide === 'rated'}
					<div class="words centered">
						<p class="over" {@attach rise(100)}>Highest rated</p>
						<ol class="podium">
							{#each w.rated as title, i (title.key)}
								<li style:--place={i} {@attach rise(250 + i * 140, '8vh')}>
									<span class="score" data-no-translate><Icon name="star" size="1em" filled inline /> {title.rating.toFixed(1)}</span>
									{@render poster(title, '30vw')}
									<strong data-no-translate>{title.title}</strong>
								</li>
							{/each}
						</ol>
						{#if w.average !== null}<p class="sub" {@attach rise(1200)}><span>Average rating</span><span class="strong" data-no-translate><Icon name="star" size="1em" filled inline /> {w.average.toFixed(1)}</span></p>{/if}
					</div>
				{:else if slide === 'genres'}
					{@render backdrop('genres')}
					<div class="veil heavy"></div>
					<div class="words">
						<p class="over" {@attach rise(100)}>Top genres</p>
						<ol class="genres">
							{#each w.genres as genre, i (genre.name)}
								<li style:--place={i} {@attach rise(250 + i * 150)}>
									<strong>{genre.name}</strong>
									<span>{genre.count} {plural(genre.count, 'title', 'titles')}</span>
									<b style:width="{(genre.count / w.genres[0].count) * 100}%" {@attach grow('x', 400 + i * 150)}></b>
								</li>
							{/each}
						</ol>
					</div>
				{:else if slide === 'people'}
					{@const [first, ...others] = w.people}
					<div class="words centered">
						<p class="over" {@attach rise(100)}>Seen most</p>
						<div class="faces">
							<figure class="face first" {@attach rise(250, '8vh')}>
								{#if first.photo}<img src={first.photo.replace('/w185/', '/h632/')} alt="" draggable="false" />{:else}<span class="no-face" data-no-translate>{first.name.slice(0, 1)}</span>{/if}
								<figcaption>
									<strong data-no-translate>{first.name}</strong>
									<span class="accent">{first.titles.length} titles</span>
								</figcaption>
							</figure>
							{#each others as person, i (person.name)}
								<figure class="face" {@attach rise(450 + i * 130, '8vh')}>
									{#if person.photo}<img src={person.photo.replace('/w185/', '/h632/')} alt="" draggable="false" />{:else}<span class="no-face" data-no-translate>{person.name.slice(0, 1)}</span>{/if}
									<figcaption><strong data-no-translate>{person.name}</strong><span class="accent">{person.titles.length} titles</span></figcaption>
								</figure>
							{/each}
						</div>
					</div>
				{:else if slide === 'months'}
					<div class="words centered">
						<p class="over" {@attach rise(100)}>Month by month</p>
						<div class="months" style:--across={stack.across} style:--poster={stack.width} style:--space={stack.space}>
							{#each w.months as month, m (month.month)}
								<div class="month">
									<strong {@attach appear(500 + m * 120)}>{month.titles.length}</strong>
									<div class="stack">
										{#each month.titles as title, i (title.key)}
											<span class="stacked" title={title.title} {@attach rise(300 + m * 120 + i * 45, '-6vh')}>{@render poster(title, '8vw')}</span>
										{/each}
									</div>
									<span class="month-name">{monthName(month.month, w.months.length > 6 || upright ? 'short' : 'long')}</span>
								</div>
							{/each}
						</div>
					</div>
				{:else if slide === 'day' && w.biggest}
					{@render backdrop('day')}
					<div class="veil side"></div>
					<div class="words">
						<p class="over" {@attach rise(150)}>Biggest day</p>
						<h2 class="big-title" {@attach rise(300)}>{shortDay(w.biggest.day)}</h2>
						<p class="sub" {@attach rise(450)}><span class="strong">{runtime(w.biggest.minutes)}</span><span>{weekday(w.biggest.day)}</span></p>
						<ul class="day-titles">
							{#each w.biggest.titles as title, i (title.key)}
								<li {@attach rise(650 + i * 130)}>
									{@render poster(title, '12vw')}
									{#if title.episodes}<span>{title.episodes} {plural(title.episodes, 'episode', 'episodes')}</span>{/if}
								</li>
							{/each}
						</ul>
						{#if w.run && w.run.days > 2}
							<p class="run" {@attach rise(1300)}><span class="over">Longest run</span> <strong>{w.run.days} days in a row</strong> <span>{shortDay(w.run.from)} – {shortDay(w.run.to)}</span></p>
						{/if}
					</div>
				{:else if slide === 'comfort' && w.comfort}
					<div class="words centered">
						<p class="over" {@attach rise(120)}>You kept coming back</p>
						<div class="single">
							<span class="single-poster" {@attach rise(250, '6vh')}>{@render poster(w.comfort.title, '22vw')}</span>
							<h2 class="big-title" data-no-translate {@attach rise(400)}>{w.comfort.title.title}</h2>
							<p class="sub" {@attach rise(550)}><span class="strong">{w.comfort.note}</span></p>
						</div>
					</div>
				{:else if slide === 'hours'}
					{@render backdrop('hours')}
					<div class="veil heavy"></div>
					<div class="words centered">
						<p class="over" {@attach rise(100)}>When you watch</p>
						<p class="pair" {@attach rise(250)}><strong>{hourName(busiestHour)}</strong><strong>{weekdayAt(busiestWeekday)}</strong></p>
						<div class="hours" aria-hidden="true">
							{#each w.hours as n, hour (hour)}
								<i class:most={hour === busiestHour} style:height="{Math.max(1.5, (n / w.hours[busiestHour]) * 100)}%" {@attach grow('y', 500 + hour * 30)}></i>
							{/each}
						</div>
						<div class="hour-names">{#each [0, 6, 12, 18] as hour (hour)}<span>{hourName(hour)}</span>{/each}</div>
					</div>
				{:else if slide === 'wait' && w.wait}
					<div class="words centered">
						<p class="over" {@attach rise(120)}>Worth the wait</p>
						<div class="single">
							<span class="single-poster" {@attach rise(250, '6vh')}>{@render poster(w.wait.title, '22vw')}</span>
							<h2 class="big-title" data-no-translate {@attach rise(400)}>{w.wait.title.title}</h2>
							<p class="huge wait-number" {@attach rise(500)}><span {@attach countUp(w.wait.days, 450)}>{w.wait.days}</span> <small>days later</small></p>
							<p class="sub" {@attach rise(650)}><span>In your library since {w.wait.since.slice(0, 4)}</span></p>
						</div>
					</div>
				{:else if slide === 'persona'}
					{@render backdrop('persona')}
					<div class="veil heavy"></div>
					<div class="words centered">
						<p class="over" {@attach rise(100)}>Your viewing personality</p>
						<ul class="persona">
							{#each [w.persona.time, w.persona.habit, w.persona.taste] as part, i (i)}
								<li {@attach rise(220 + i * 220, '6vh')}>
									<strong>{part.label}</strong>
									<span>{part.note}</span>
								</li>
							{/each}
						</ul>
					</div>
				{:else if slide === 'marks'}
					<div class="words centered">
						<ul class="marks">
							{#each w.marks as title, i (title.mark)}
								<li {@attach rise(150 + i * 170, '8vh')}>
									<span class="over">{title.mark}</span>
									{@render poster(title, '24vw')}
									<strong data-no-translate>{title.title}</strong>
									<span class="accent">{title.note}</span>
								</li>
							{/each}
						</ul>
					</div>
				{:else if slide === 'manga' && w.manga}
					<div class="words centered">
						<p class="over" {@attach rise(100)}>Manga</p>
						<p class="huge" {@attach rise(200)}><span {@attach countUp(w.manga.chapters, 300)}>{w.manga.chapters.toLocaleString('en-US')}</span> <small>{plural(w.manga.chapters, 'chapter', 'chapters')}</small></p>
						<ul class="covers">
							{#each w.manga.series as one, i (one.title)}
								<li {@attach rise(500 + i * 140, '8vh')}>
									<span class="poster">{#if one.cover}<img src={one.cover} alt="" draggable="false" referrerpolicy="no-referrer" />{:else}<span class="no-poster" data-no-translate>{one.title}</span>{/if}</span>
									<strong data-no-translate>{one.title}</strong>
									<span class="accent">{one.chapters} {plural(one.chapters, 'chapter', 'chapters')}</span>
								</li>
							{/each}
						</ul>
					</div>
				{:else}
					{@render posterWall()}
					<div class="veil heavy"></div>
					<div class="words end-words">
						<canvas class="card" width="1080" height="1350" aria-label="Catalog Wrapped {data.year}" bind:this={card} {@attach draw} {@attach rise(150, '6vh')}></canvas>
						<div class="end-buttons" {@attach rise(500)}>
							{#if !isTv()}<button type="button" class="press" onclick={() => card && saveCard(card, `Catalog Wrapped ${data.year}.png`)}>Save picture</button>{/if}
							<button type="button" class="press" onclick={() => show(0)}>Watch again</button>
							<button type="button" class="press strong" onclick={leave}>Done</button>
						</div>
					</div>
				{/if}
			</section>
		{/key}

		<div class="bars" aria-hidden="true">
			{#each slides as name, i (name)}<span><b style:transform="scaleX({i < at ? 1 : i > at ? 0 : name === 'end' ? 1 : Math.min(1, gone)})"></b></span>{/each}
		</div>
		<div class="year-tag" aria-hidden="true">{data.year} Wrapped</div>
		<div class="corner">
			{#if slide !== 'end'}
				<button type="button" aria-label={paused ? 'Play' : 'Pause'} onclick={() => (paused = !paused)}>
					<Icon name={paused ? 'play' : 'pause'} filled />
				</button>
			{/if}
			<button type="button" aria-label="Close" onclick={leave}><Icon name="x" /></button>
		</div>
	{/if}
</main>

<style>
	/* The numbers' letters: heavy, so the posters show through the digits on the first slide. */
	.wrapped {
		--digits: 'Bricolage Grotesque', var(--display), sans-serif;
		--night: #0a0b0f;
		--u: min(1vw, 1.78vh);
		--edge: calc(var(--u) * 6);
		position: fixed;
		inset: var(--titlebar-h, 0px) 0 0 0;
		z-index: 70;
		overflow: hidden;
		background: var(--night);
		color: #fff;
		font-family: var(--body);
		font-size: calc(var(--u) * 1.5);
		line-height: 1.35;
		user-select: none;
		-webkit-user-select: none;
		touch-action: none;
		cursor: default;
	}
	@media (max-aspect-ratio: 1/1) {
		.wrapped { --u: min(2.35vw, 1.2vh); --edge: calc(var(--u) * 2.4); font-size: calc(var(--u) * 1.75); }
	}
	p, h1, h2, ul, ol, figure { margin: 0; padding: 0; }
	ul, ol { list-style: none; }
	img { display: block; }

	.nothing { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: calc(var(--u) * 2); }

	.slide { position: absolute; inset: 0; overflow: hidden; }

	/* ------------------------------------------------------------ the bars and buttons on top */
	.bars {
		position: absolute;
		inset: calc(var(--u) * 1.4) calc(var(--u) * 1.6) auto;
		display: flex;
		gap: calc(var(--u) * 0.4);
		pointer-events: none;
	}
	.bars span { flex: 1; height: max(3px, calc(var(--u) * 0.22)); border-radius: 9px; overflow: hidden; background: rgb(255 255 255 / 26%); }
	.bars b { display: block; height: 100%; background: #fff; transform-origin: left; }
	.year-tag {
		position: absolute;
		top: calc(var(--u) * 3.1);
		inset-inline-start: var(--edge);
		font-size: calc(var(--u) * 1.35);
		font-weight: 600;
		letter-spacing: 0.04em;
		color: rgb(255 255 255 / 58%);
		pointer-events: none;
	}
	.corner { position: absolute; top: calc(var(--u) * 2.4); right: calc(var(--u) * 1.4); display: flex; gap: calc(var(--u) * 0.4); }
	.corner button { display: grid; place-items: center; width: max(40px, calc(var(--u) * 3)); aspect-ratio: 1; padding: 0; border: 0; border-radius: 50%; background: none; color: rgb(255 255 255 / 75%); cursor: pointer; }
	.corner button:hover, .corner button:focus-visible { background: rgb(255 255 255 / 16%); color: #fff; }
	.corner :global(svg) { width: 60%; fill: currentColor; }
	:global(html.tv) .corner { display: none; }
	/* (Some TVs cut the edges off.) */
	:global(html.tv) .bars { inset: calc(var(--u) * 2.6) calc(var(--u) * 3) auto; }

	/* ------------------------------------------------------------ behind the words */
	.backdrop, .backdrop picture, .backdrop img { position: absolute; inset: 0; width: 100%; height: 100%; }
	.backdrop img { object-fit: cover; object-position: 60% 25%; }
	.veil { position: absolute; inset: 0; background: rgb(10 11 15 / 84%); }
	.veil.side { background: linear-gradient(90deg, rgb(10 11 15 / 94%) 0%, rgb(10 11 15 / 78%) 34%, rgb(10 11 15 / 15%) 70%, transparent), linear-gradient(0deg, rgb(10 11 15 / 94%) 8%, rgb(10 11 15 / 70%) 34%, transparent 58%); }
	.veil.heavy { background: rgb(10 11 15 / 82%); }

	.wall { position: absolute; inset: -12%; display: grid; grid-template-columns: repeat(8, 1fr); gap: calc(var(--u) * 0.8); transform: rotate(-5deg); overflow: hidden; }
	/* (The year, the strips and the wall run from the left whatever way the words do.) */
	.cut, .wall, .strip { direction: ltr; }
	.wall-column { align-self: start; }
	.wall-column img { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; margin-bottom: calc(var(--u) * 0.8); border-radius: calc(var(--u) * 0.4); background: #1a1c23; }

	/* ------------------------------------------------------------ the words */
	.words { position: absolute; inset: calc(var(--u) * 6) var(--edge) calc(var(--u) * 3.5); display: flex; flex-direction: column; justify-content: center; align-items: flex-start; }
	.words.centered { align-items: center; text-align: center; }
	.over { font-size: calc(var(--u) * 1.9); font-weight: 700; letter-spacing: 0.01em; color: rgb(255 255 255 / 82%); }
	.huge { font-family: var(--digits); font-size: calc(var(--u) * 15); font-weight: 800; line-height: 1; letter-spacing: -0.045em; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.huge small { font-size: 0.32em; letter-spacing: -0.02em; color: rgb(255 255 255 / 88%); }
	.big-title { max-width: 16em; font-family: var(--digits); font-size: calc(var(--u) * 6.4); font-weight: 800; line-height: 1.04; letter-spacing: -0.03em; text-wrap: balance; }
	.sub { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 calc(var(--u) * 1.4); margin-top: calc(var(--u) * 1.2); font-size: calc(var(--u) * 2.1); color: rgb(255 255 255 / 80%); }
	.sub .strong, .accent { color: color-mix(in oklab, var(--accent) 82%, white); font-weight: 700; }
	.logo { max-width: calc(var(--u) * 44); max-height: calc(var(--u) * 15); margin-top: calc(var(--u) * 1); object-fit: contain; object-position: left center; filter: drop-shadow(0 4px 24px rgb(0 0 0 / 55%)); }

	.poster { display: block; aspect-ratio: 2 / 3; overflow: hidden; border-radius: calc(var(--u) * 0.6); background: #1a1c23; box-shadow: 0 calc(var(--u) * 0.6) calc(var(--u) * 2.4) rgb(0 0 0 / 50%); }
	.poster img { width: 100%; height: 100%; object-fit: cover; }
	.no-poster { display: grid; place-items: center; height: 100%; padding: 8%; font-size: 0.8em; font-weight: 700; text-align: center; overflow: hidden; }

	/* ------------------------------------------------------------ cover */
	.cut { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding-bottom: calc(var(--u) * 7); background: var(--night); color: #fff; font-family: var(--digits); font-size: calc(var(--u) * 40); line-height: 0.8; letter-spacing: -0.055em; mix-blend-mode: multiply; }
	.cut b { font-weight: 800; }
	.cut.plain { mix-blend-mode: normal; }
	.cover-words { position: absolute; inset: auto 0 calc(var(--u) * 5); display: grid; justify-items: center; gap: calc(var(--u) * 0.8); }
	.cover-words h1 { display: flex; align-items: center; gap: 0.3em; font-family: var(--digits); font-size: calc(var(--u) * 4.6); font-weight: 800; line-height: 1; letter-spacing: -0.03em; }
	.cover-words p { font-size: calc(var(--u) * 1.8); color: rgb(255 255 255 / 75%); }
	.cover-words i { display: inline-block; width: 0.28em; height: 0.28em; margin: 0 0.6em; border-radius: 50%; background: currentColor; vertical-align: 0.2em; }

	/* ------------------------------------------------------------ time */
	.split { display: grid; gap: calc(var(--u) * 1.1); width: min(100%, calc(var(--u) * 62)); margin-top: calc(var(--u) * 3.2); font-size: calc(var(--u) * 1.8); }
	.split li { display: grid; grid-template-columns: calc(var(--u) * 12) 1fr calc(var(--u) * 10); align-items: center; gap: calc(var(--u) * 1.2); }
	.split-name { font-weight: 600; }
	.split-bar { height: calc(var(--u) * 1.1); border-radius: 99px; background: rgb(255 255 255 / 12%); overflow: hidden; }
	.split-bar b { display: block; height: 100%; border-radius: inherit; background: var(--accent); transform-origin: left; }
	.split-time { font-variant-numeric: tabular-nums; color: rgb(255 255 255 / 80%); }

	/* ------------------------------------------------------------ how many */
	.rows { position: absolute; inset: calc(var(--u) * 5) 0 0; display: grid; align-content: center; gap: calc(var(--u) * 4); }
	.count-row { display: grid; gap: calc(var(--u) * 1.4); }
	.count-row .huge { display: flex; align-items: baseline; gap: 0.12em; padding-inline: var(--edge); font-size: calc(var(--u) * 9); }
	.count-row em { display: flex; align-items: baseline; gap: 0.12em; margin-left: 0.5em; font-style: normal; }
	.strip { overflow: hidden; }
	.strip-run { display: flex; width: max-content; }
	.strip-run img { width: calc(var(--u) * 8.4); aspect-ratio: 2 / 3; margin-right: calc(var(--u) * 1); object-fit: cover; border-radius: calc(var(--u) * 0.5); background: #1a1c23; }

	/* ------------------------------------------------------------ most watched */
	.others { display: flex; gap: calc(var(--u) * 2.4); margin-top: calc(var(--u) * 5); }
	.others li { display: flex; align-items: center; gap: calc(var(--u) * 1); width: calc(var(--u) * 19); }
	.others .poster { flex: none; width: calc(var(--u) * 5.4); }
	.other-words { display: grid; gap: 0.2em; min-width: 0; font-size: calc(var(--u) * 1.45); color: rgb(255 255 255 / 78%); }
	.other-words strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; color: #fff; line-height: 1.2; }

	/* ------------------------------------------------------------ biggest binge */
	.feature { display: flex; align-items: center; gap: calc(var(--u) * 3.4); width: 100%; margin-top: calc(var(--u) * 2.2); }
	.feature-poster { flex: none; width: calc(var(--u) * 18); }
	.feature-words { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
	.feature .big-title { max-width: 12em; }
	.feature-number { margin-top: calc(var(--u) * 1.4); font-size: calc(var(--u) * 10); }
	.feature .sub { margin-top: calc(var(--u) * 0.8); }

	/* ------------------------------------------------------------ one title, kept close */
	.single { display: grid; justify-items: center; gap: calc(var(--u) * 1.2); margin-top: calc(var(--u) * 2.2); max-width: 100%; }
	.single-poster { width: calc(var(--u) * 13.5); }
	.single .big-title { font-size: calc(var(--u) * 4.2); max-width: 15em; }
	.single .sub { margin-top: 0; justify-content: center; }
	.wait-number { font-size: calc(var(--u) * 7.2); margin-top: calc(var(--u) * 0.6); }
	.wait-number small { font-family: var(--body); font-size: calc(var(--u) * 2.1); letter-spacing: 0; font-weight: 700; color: rgb(255 255 255 / 82%); }

	/* ------------------------------------------------------------ viewing personality */
	.persona { display: grid; gap: calc(var(--u) * 1.8); width: min(100%, calc(var(--u) * 72)); margin-top: calc(var(--u) * 2.6); text-align: left; }
	.persona li { display: grid; grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.25fr); align-items: baseline; gap: calc(var(--u) * 2); padding-bottom: calc(var(--u) * 1.4); border-bottom: 1px solid rgb(255 255 255 / 16%); }
	.persona li:last-child { border-bottom: 0; padding-bottom: 0; }
	.persona strong { font-family: var(--digits); font-size: calc(var(--u) * 4.4); font-weight: 800; line-height: 1; letter-spacing: -0.03em; }
	.persona span { font-size: calc(var(--u) * 1.8); color: rgb(255 255 255 / 76%); }

	/* ------------------------------------------------------------ highest rated */
	.podium { display: flex; align-items: flex-end; justify-content: center; gap: calc(var(--u) * 2); margin-top: calc(var(--u) * 1.6); }
	.podium li { display: grid; gap: calc(var(--u) * 0.8); width: calc(var(--u) * (22 - var(--place) * 2.6)); }
	.score { font-family: var(--digits); font-size: calc(var(--u) * (3.4 - var(--place) * 0.28)); font-weight: 800; color: color-mix(in oklab, var(--star) 88%, white); }
	.podium strong { font-size: calc(var(--u) * (1.6 - var(--place) * 0.09)); }
	.podium strong, .marks strong, .covers strong { min-height: 2.4em; line-height: 1.2; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }

	/* ------------------------------------------------------------ genres */
	.genres { display: grid; gap: calc(var(--u) * 1.3); width: 100%; margin-top: calc(var(--u) * 1.4); }
	.genres li { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: calc(var(--u) * 0.7) calc(var(--u) * 2); }
	.genres strong { font-family: var(--digits); font-size: calc(var(--u) * (7 - var(--place) * 1)); font-weight: 800; line-height: 1; letter-spacing: -0.03em; }
	.genres span { font-size: calc(var(--u) * 1.7); color: rgb(255 255 255 / 78%); font-variant-numeric: tabular-nums; }
	.genres b { grid-column: 1 / -1; height: calc(var(--u) * 0.45); border-radius: 99px; background: var(--accent); transform-origin: left; opacity: calc(1 - var(--place) * 0.13); }

	/* ------------------------------------------------------------ people */
	.faces { display: flex; align-items: flex-end; gap: calc(var(--u) * 2); margin-top: calc(var(--u) * 2); }
	.face { display: grid; gap: calc(var(--u) * 1); width: calc(var(--u) * 14.5); text-align: left; }
	.face img, .no-face { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; object-position: center 20%; border-radius: calc(var(--u) * 0.8); background: #1a1c23; }
	.no-face { display: grid; place-items: center; font-family: var(--digits); font-size: 4em; font-weight: 800; }
	.face figcaption { display: grid; gap: 0.15em; min-height: calc(var(--u) * 6.4); align-content: start; }
	.face strong { font-size: calc(var(--u) * 1.6); line-height: 1.2; }
	.face.first { width: calc(var(--u) * 22); }
	.face.first strong { font-family: var(--digits); font-size: calc(var(--u) * 2.5); font-weight: 800; letter-spacing: -0.02em; }

	/* ------------------------------------------------------------ months */
	.months { display: flex; align-items: flex-end; justify-content: center; gap: calc(var(--u) * var(--space)); margin-top: calc(var(--u) * 1.4); }
	.month { display: grid; justify-items: center; gap: calc(var(--u) * 0.7); }
	.month strong { font-family: var(--digits); font-size: calc(var(--u) * 2.8); font-weight: 800; line-height: 1; }
	.stack { display: flex; flex-wrap: wrap-reverse; justify-content: center; width: calc(var(--u) * var(--poster) * var(--across)); }
	.stacked { width: calc(var(--u) * var(--poster)); padding: calc(var(--u) * 0.16); }
	.stacked .poster { border-radius: calc(var(--u) * 0.3); box-shadow: none; }
	.month-name { font-size: calc(var(--u) * 1.7); font-weight: 600; color: rgb(255 255 255 / 80%); }

	/* ------------------------------------------------------------ biggest day */
	.is-day .big-title { font-size: calc(var(--u) * 11); line-height: 1; }
	.day-titles { display: flex; gap: calc(var(--u) * 1.4); margin-top: calc(var(--u) * 2.6); }
	.day-titles li { flex: 0 1 calc(var(--u) * 9); display: grid; gap: calc(var(--u) * 0.6); align-content: start; min-width: 0; font-size: calc(var(--u) * 1.4); color: rgb(255 255 255 / 80%); }
	.run { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 calc(var(--u) * 1.2); margin-top: calc(var(--u) * 2.6); font-size: calc(var(--u) * 1.7); color: rgb(255 255 255 / 78%); }
	.run .over { font-size: inherit; }
	.run strong { color: #fff; }

	/* ------------------------------------------------------------ time of day */
	.pair { display: flex; gap: 0.5em; font-family: var(--digits); font-size: calc(var(--u) * 8); font-weight: 800; line-height: 1.1; letter-spacing: -0.04em; }
	.pair strong + strong { color: color-mix(in oklab, var(--accent) 82%, white); }
	.hours { display: flex; align-items: flex-end; gap: calc(var(--u) * 0.5); width: calc(var(--u) * 74); height: calc(var(--u) * 20); margin-top: calc(var(--u) * 3); }
	.hours i { flex: 1; border-radius: calc(var(--u) * 0.4) calc(var(--u) * 0.4) 0 0; background: rgb(255 255 255 / 30%); transform-origin: bottom; }
	.hours i.most { background: var(--accent); }
	.hour-names { display: grid; grid-template-columns: repeat(4, 1fr); width: calc(var(--u) * 74); margin-top: calc(var(--u) * 0.8); text-align: left; font-size: calc(var(--u) * 1.4); color: rgb(255 255 255 / 70%); }

	/* ------------------------------------------------------------ first, latest, oldest… and manga */
	.marks, .covers { display: flex; justify-content: center; gap: calc(var(--u) * 2.2); }
	.covers { margin-top: calc(var(--u) * 2.4); }
	.marks li, .covers li { display: grid; gap: calc(var(--u) * 0.8); align-content: start; width: calc(var(--u) * 15); }
	.covers li { width: calc(var(--u) * 12); }

	/* ------------------------------------------------------------ the end */
	.end-words { flex-direction: row; align-items: center; justify-content: center; gap: calc(var(--u) * 5); inset-block: calc(var(--u) * 4.4) calc(var(--u) * 2); }
	.card { height: 100%; aspect-ratio: 4 / 5; border-radius: calc(var(--u) * 1); background: var(--night); box-shadow: 0 calc(var(--u) * 1) calc(var(--u) * 5) rgb(0 0 0 / 70%); }
	.end-buttons { display: grid; gap: calc(var(--u) * 1); }
	.press { padding: calc(var(--u) * 0.9) calc(var(--u) * 2.2); border: 0; border-radius: 99px; background: rgb(255 255 255 / 16%); color: #fff; font: 700 calc(var(--u) * 1.6) / 1.2 var(--body); cursor: pointer; }
	.press.strong { background: #fff; color: var(--night); }
	.press:hover { filter: brightness(1.12); }
	.press:focus-visible, :global(html.tv) .press:focus { outline: calc(var(--u) * 0.3) solid var(--accent); outline-offset: calc(var(--u) * 0.35); }

	/* ------------------------------------------------------------ written right to left: Arabic */
	:global([dir='rtl']) .bars b, :global([dir='rtl']) .split-bar b, :global([dir='rtl']) .genres b { transform-origin: right; }
	:global([dir='rtl']) .veil.side { scale: -1 1; }
	:global([dir='rtl']) .logo { object-position: right center; }
	:global([dir='rtl']) .face { text-align: start; }

	/* ------------------------------------------------------------ held upright: a phone */
	@media (max-aspect-ratio: 1/1) {
		.words { inset: calc(var(--u) * 8) var(--edge) calc(var(--u) * 4); }
		.year-tag { top: calc(var(--u) * 4.6); font-size: calc(var(--u) * 1.5); }
		.veil.side { background: linear-gradient(0deg, rgb(10 11 15 / 97%) 0%, rgb(10 11 15 / 88%) 46%, rgb(10 11 15 / 25%) 78%, rgb(10 11 15 / 45%)); }
		.is-show .words, .is-day .words { justify-content: flex-end; }
		.wall { inset: -8% -60%; }
		.cut { flex-direction: column; padding-bottom: calc(var(--u) * 12); line-height: 0.74; }
		.cover-words { bottom: calc(var(--u) * 8); }
		.huge { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 0.1em; font-size: calc(var(--u) * 14.5); }
		.over { font-size: calc(var(--u) * 2.2); }
		.split { width: 100%; }
		.split li { grid-template-columns: calc(var(--u) * 10) 1fr calc(var(--u) * 8.5); }
		.count-row .huge { flex-wrap: wrap; font-size: calc(var(--u) * 10); }
		.count-row em { margin-left: 0; }
		.strip-run img { width: calc(var(--u) * 9.5); }
		.logo { max-width: 100%; max-height: calc(var(--u) * 14); }
		.others { flex-direction: column; gap: calc(var(--u) * 1.2); width: 100%; margin-top: calc(var(--u) * 3); }
		.others li { width: 100%; }
		.others .poster { width: calc(var(--u) * 4.6); }
		.other-words { font-size: calc(var(--u) * 1.8); }
		.podium { flex-wrap: wrap; gap: calc(var(--u) * 1.6); }
		.podium li { width: calc(var(--u) * 11); }
		.podium li:first-child { width: calc(var(--u) * 21); margin-inline: calc(var(--u) * 6); }
		.podium li:nth-child(n + 4) { display: none; }
		.podium li:nth-child(-n + 3):not(:first-child) { width: calc(var(--u) * 13.5); }
		.genres strong { font-size: calc(var(--u) * (5.6 - var(--place) * 0.6)); }
		.faces { display: grid; grid-template-columns: repeat(4, 1fr); gap: calc(var(--u) * 2) calc(var(--u) * 1); width: 100%; }
		.face { width: auto; }
		.face.first { grid-column: 1 / -1; justify-self: center; width: calc(var(--u) * 22); text-align: center; }
		.face strong { font-size: calc(var(--u) * 1.5); }
		.feature { flex-direction: column; align-items: flex-start; gap: calc(var(--u) * 2); margin-top: calc(var(--u) * 1.8); }
		.feature-poster { width: calc(var(--u) * 14); }
		.feature .big-title { max-width: 100%; font-size: calc(var(--u) * 5.2); }
		.feature-number { margin-top: calc(var(--u) * 1); font-size: calc(var(--u) * 8.5); }
		.single { margin-top: calc(var(--u) * 1.4); gap: calc(var(--u) * 0.8); }
		.single-poster { width: calc(var(--u) * 14); }
		.single .big-title { font-size: calc(var(--u) * 4); }
		.wait-number { font-size: calc(var(--u) * 6.6); }
		.wait-number small { font-size: calc(var(--u) * 2); }
		.persona { gap: calc(var(--u) * 1.4); margin-top: calc(var(--u) * 2); }
		.persona li { grid-template-columns: 1fr; gap: calc(var(--u) * 0.5); padding-bottom: calc(var(--u) * 1); }
		.persona strong { font-size: calc(var(--u) * 3.6); }
		.persona span { font-size: calc(var(--u) * 1.9); }
		.is-day .big-title { font-size: calc(var(--u) * 9.5); }
		.day-titles { gap: calc(var(--u) * 1); width: 100%; }
		.day-titles li { font-size: calc(var(--u) * 1.3); }
		.pair { flex-direction: column; gap: 0; font-size: calc(var(--u) * 7); }
		.hours, .hour-names { width: 100%; }
		.hours { gap: calc(var(--u) * 0.3); }
		.marks { flex-wrap: wrap; gap: calc(var(--u) * 1.6); }
		.marks .over { font-size: calc(var(--u) * 1.65); }
		.marks li { width: calc(var(--u) * 11.5); }
		.marks li:nth-child(-n + 2) { width: calc(var(--u) * 15); }
		.end-words { flex-direction: column; gap: calc(var(--u) * 2.2); inset-block: calc(var(--u) * 7.5) calc(var(--u) * 3); }
		.card { width: 100%; height: auto; }
		.end-buttons { display: flex; flex-wrap: wrap; justify-content: center; }
		.covers { flex-wrap: wrap; gap: calc(var(--u) * 1.6); }
		.covers li { width: calc(var(--u) * 11); }
	}
</style>
