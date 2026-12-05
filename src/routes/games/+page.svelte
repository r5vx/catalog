<script lang="ts">
	/*
	 * Games (sidebar): the three games, each a card with its own pictures. Catasong was hidden
	 * behind a phrase typed in Browse until 2026-12-03, when the owner asked for it to be a normal
	 * part of the sidebar with the others.
	 */
	import type { PageData } from './$types';
	import GamesLeaderboard from '$lib/GamesLeaderboard.svelte';

	let { data }: { data: PageData } = $props();

	const games = $derived([
		{
			href: '/catasong',
			name: 'Catasong',
			line: 'A song a day in each genre. Name it from a split second.',
			pictures: data.covers,
			shape: 'square',
			hot: '#3fb8e6',
			deep: '#8a6bff'
		},
		{
			href: '/catasong/anime',
			name: 'Anisong',
			line: '15 seconds of an anime opening or ending. Which show is it?',
			pictures: data.posters,
			shape: 'tall',
			hot: '#ff7ad9',
			deep: '#6a5bff'
		},
		{
			href: '/games/movie',
			name: 'Freeze Frame',
			line: 'Six frames from one film. Each miss shows another.',
			pictures: data.frames,
			shape: 'wide',
			hot: '#ffb547',
			deep: '#ff5e3a'
		}
	]);
</script>

<svelte:head>
	<title>Games</title>
</svelte:head>

<h1>Games</h1>

<div class="games">
	{#each games as game (game.href)}
		<a class="game" href={game.href} style="--hot: {game.hot}; --deep: {game.deep}">
			{#await game.pictures}
				<span class="pictures {game.shape}" aria-hidden="true"></span>
			{:then pictures}
				<span class="wash" aria-hidden="true" style={pictures[0] ? `background-image: url('${pictures[0]}')` : ''}></span>
				<span class="pictures {game.shape}" aria-hidden="true">
					{#each pictures.slice(0, game.shape === 'wide' ? 3 : 5) as src, i (i)}
						<img {src} alt="" style="--i: {i}" loading="lazy" />
					{/each}
				</span>
			{/await}
			<span class="words">
				<span class="name">{game.name}</span>
				<span class="line">{game.line}</span>
			</span>
		</a>
	{/each}
</div>

<GamesLeaderboard {...data.leaderboard} />

<style>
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
	.game:hover {
		transform: translateY(-3px);
		box-shadow: 0 20px 40px -18px var(--deep);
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
		width: 78%;
		aspect-ratio: 16 / 9;
		transform: translate(calc(-50% + (var(--i) - 1) * 26px), calc(-50% + (var(--i) - 1) * -14px));
		z-index: calc(3 - var(--i));
	}
	.game:hover .square img,
	.game:hover .tall img {
		transform: translate(calc(-50% + var(--spread) * 56px), calc(-50% - 4px)) rotate(calc(var(--spread) * 9deg));
	}
	.game:hover .wide img {
		transform: translate(calc(-50% + (var(--i) - 1) * 36px), calc(-50% + (var(--i) - 1) * -20px));
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.name {
		font-family: var(--display);
		font-size: 1.6rem;
		line-height: 1.1;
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
