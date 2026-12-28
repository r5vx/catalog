<script lang="ts">
	import { page } from '$app/state';
	import { ANIME_GAME_NAME } from './gameNames';
	import BackBar from './BackBar.svelte';

	let { current }: { current: 'catasong' | 'anisong' | 'freeze' } = $props();
	const games = [
		{ id: 'catasong', href: '/catasong', label: 'Catasong' },
		{ id: 'anisong', href: '/catasong/anime', label: ANIME_GAME_NAME },
		{ id: 'freeze', href: '/games/movie', label: 'Freeze Frame' }
	];
</script>

<div class="game-navigation">
	<BackBar href="/games" label="Games" />
	<nav aria-label="Games" class:two={page.data.hideAnime}>
	{#each games.filter((game) => !(page.data.hideAnime && game.id === 'anisong')) as game (game.id)}
		{#if game.id === current}
			<span aria-current="page">{game.label}</span>
		{:else}
			<a href={game.href}>{game.label}</a>
		{/if}
	{/each}
	</nav>
</div>

<style>
	.game-navigation {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 6px 16px;
		padding-inline-end: max(0px, (100% - var(--arcade-content-width)) / 2);
	}
	.game-navigation > :global(.bar) { margin: 0; }
	nav { display: grid; grid-template-columns: repeat(3, auto); gap: 6px; width: min(100%, 370px); }
	nav.two { grid-template-columns: repeat(2, auto); }
	a, span { display: grid; place-items: center; text-align: center; padding: 8px 4px; border: 1px solid var(--rule-firm); border-radius: 8px; background: var(--surface); color: var(--ink); text-decoration: none; font-size: var(--text-sm); font-weight: 700; }
	span { background: #222225; color: #b5afb6; border-color: #3d393f; }
	a:hover { border-color: var(--arcade-tone); }
	@media (max-width: 600px) {
		/* Under the way back, the whole width: beside it, "Guess the Anime" broke over two lines. */
		nav { width: 100%; }
		.game-navigation > :global(.bar) { font-size: var(--text-sm); }
	}
</style>
