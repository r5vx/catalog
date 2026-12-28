<script lang="ts">
	/*
	 * Games (sidebar): the three games, each a card with its own pictures. Catasong was hidden
	 * behind a phrase typed in Browse until 2026-12-03, when the owner asked for it to be a normal
	 * part of the sidebar with the others.
	 */
	import type { PageData } from './$types';
	import BackBar from '$lib/BackBar.svelte';
	import GamesLeaderboard from '$lib/GamesLeaderboard.svelte';
	import { ANIME_GAME_NAME } from '$lib/gameNames';
	import { framePreviews, rememberFramePreviews } from '$lib/framePreviews.svelte';
	import { isTv } from '$lib/tv';
	import { onMount } from 'svelte';
	import { artCache } from '$lib/gamesCache';

	let { data }: { data: PageData } = $props();
	let tv = $state(false);
	let covers = $state<string[]>([]);
	let posters = $state<string[]>([]);
	onMount(() => { tv = isTv(); });
	$effect(() => {
		const freshCovers = data.covers;
		const freshPosters = data.posters;
		let active = true;
		covers = artCache.read('catasong') ?? [];
		posters = freshPosters.length ? freshPosters : artCache.read('anime') ?? [];
		artCache.write('anime', freshPosters);
		void freshCovers.then((images) => {
			if (!active || !images.length) return;
			artCache.write('catasong', images);
			covers = images;
		});
		return () => { active = false; };
	});
	const cachedFrames = $derived(framePreviews(data.frameKey));
	$effect(() => {
		const { frameKey, frames } = data;
		void frames.then((addresses) => rememberFramePreviews({ key: frameKey, addresses }));
	});

	const games = $derived([
		{
			href: '/catasong',
			name: 'Catasong',
			line: 'Guess today’s song in All, Rap, Rock, or Pop from a split second.',
			pictures: covers,
			shape: 'square',
			hot: '#3fb8e6',
			deep: '#8a6bff'
		},
		{
			href: '/catasong/anime',
			name: ANIME_GAME_NAME,
			line: '15 seconds of an anime opening or ending. Which show is it?',
			pictures: posters.length ? posters : data.posters,
			shape: 'tall',
			hot: '#ff7ad9',
			deep: '#6a5bff'
		},
		{
			href: '/games/movie',
			name: 'Freeze Frame',
			line: 'Six frames from one movie. Each miss shows another.',
			pictures: cachedFrames,
			shape: 'wide',
			hot: '#ffb547',
			deep: '#ff5e3a'
		}
	].filter((game) => !(data.hideAnime && game.href === '/catasong/anime')));
</script>

<svelte:head>
	<title>Games · Catalog</title>
</svelte:head>

{#if !tv}<BackBar />{/if}
<h1>Games</h1>
{#if tv}<a class="btn action-chip tv-home" href="/tv">Back to TV Home</a>{/if}

<div class="games">
	{#each games as game (game.href)}
		<a class="game" href={game.href} style="--hot: {game.hot}; --deep: {game.deep}">
			{#snippet artwork(pictures: string[])}
				<span class="wash" aria-hidden="true" style={pictures[0] ? `background-image: url('${pictures[0]}')` : ''}></span>
				<span class="pictures {game.shape}" aria-hidden="true">
					{#each pictures.slice(0, game.shape === 'wide' ? 3 : 5) as src, i (i)}
						<img {src} alt="" style="--i: {i}" loading={game.shape === 'wide' ? 'eager' : 'lazy'} />
					{/each}
				</span>
			{/snippet}
			{@render artwork(game.pictures)}
			<span class="words">
				<span class="name">{game.name}</span>
				<span class="line">{game.line}</span>
			</span>
		</a>
	{/each}
</div>

{#key data.leaderboard.profile}
	<GamesLeaderboard {...data.leaderboard} hideAnime={data.hideAnime} />
{/key}


<style>
	.tv-home {
		display: inline-flex;
		margin-bottom: 18px;
	}

	h1 {
		margin: 0 0 18px;
	}
	.games {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
		gap: 16px;
		max-width: 1100px;
	}
	.game {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		gap: 14px;
		min-height: 260px;
		padding: 18px;
		border-radius: 18px;
		overflow: hidden;
		isolation: isolate;
		color: var(--ink);
		text-decoration: none;
		background:
			linear-gradient(var(--surface), var(--surface)) padding-box,
			linear-gradient(135deg, var(--hot), var(--deep)) border-box;
		border: 1.5px solid transparent;
		box-shadow: 0 14px 34px -22px var(--deep);
		transition:
			transform 0.15s ease,
			box-shadow 0.2s ease;
	}
	@media (prefers-reduced-motion: no-preference) {
		.game:hover {
			transform: translateY(-3px);
			box-shadow: 0 20px 40px -18px var(--deep);
		}
	}
	/* The first picture, blurred, gives each card its color. */
	.wash {
		position: absolute;
		inset: -30px;
		z-index: -2;
		background-size: cover;
		background-position: center;
		filter: blur(30px) saturate(1.4);
		opacity: 0.3;
	}
	.pictures {
		position: relative;
		flex: 1;
		min-height: 140px;
		overflow: hidden;
	}
	.pictures img {
		position: absolute;
		top: 50%;
		left: 50%;
		object-fit: cover;
		border-radius: 8px;
		box-shadow: 0 10px 24px -8px rgb(0 0 0 / 0.6);
		transition: transform 0.3s ease;
	}
	/* Album covers and posters fanned out; film frames stacked. */
	.square img,
	.tall img {
		--spread: calc((var(--i) - 2) * 1);
		width: 84px;
		transform: translate(calc(-50% + var(--spread) * 46px), -50%) rotate(calc(var(--spread) * 7deg));
		z-index: calc(5 - (var(--i) - 2) * (var(--i) - 2));
	}
	.square img {
		aspect-ratio: 1;
	}
	.tall img {
		aspect-ratio: 2 / 3;
		width: 76px;
	}
	.wide img {
		width: 70%;
		max-height: 76%;
		aspect-ratio: 16 / 9;
		transform: translate(calc(-50% + (var(--i) - 1) * 22px), calc(-50% + (var(--i) - 1) * -10px));
		z-index: calc(3 - var(--i));
	}
	@media (prefers-reduced-motion: no-preference) {
		.game:hover .square img,
		.game:hover .tall img {
			transform: translate(calc(-50% + var(--spread) * 56px), calc(-50% - 4px)) rotate(calc(var(--spread) * 9deg));
		}
		.game:hover .wide img {
			transform: translate(calc(-50% + (var(--i) - 1) * 30px), calc(-50% + (var(--i) - 1) * -14px));
		}
	}
	.words {
		position: relative;
		z-index: 6;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.name {
		font-family: var(--display);
		font-size: 1.6rem;
		line-height: 1.22;
		padding-bottom: .07em;
		background: linear-gradient(100deg, var(--hot), var(--ink) 55%, var(--deep));
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.line {
		font-size: 0.9rem;
		color: var(--ink-soft);
	}
	@media (prefers-reduced-motion: reduce) {
		.pictures img {
			transition: none;
		}
	}
</style>
