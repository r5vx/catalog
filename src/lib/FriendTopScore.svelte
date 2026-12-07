<!--
	Compact badge showing the highest score among your friends for the currently selected
	game & mode (e.g. "anisong|easy|choice", "catasong|rap|typed", "freeze|hard").
	Reads from the shared /api/games/leaderboard cache so switching modes updates instantly.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import Avatar from './Avatar.svelte';
	import StyledName from './StyledName.svelte';
	import { scoresCache, type LeaderboardAnswer } from './gamesCache';
	import { streakUnit } from './gameHighScores';

	let { board }: { board: string } = $props();

	let answer = $state<LeaderboardAnswer | null>(null);

	onMount(() => {
		const scope = String(page.data.playbackProfile ?? 0);
		answer = scoresCache.read(scope);
		const controller = new AbortController();
		fetch('/api/games/leaderboard', { signal: controller.signal })
			.then((r) => (r.ok ? r.json() : null))
			.then((data: LeaderboardAnswer | null) => {
				if (controller.signal.aborted || !data || (data.error && answer)) return;
				scoresCache.write(scope, data);
				answer = data;
			})
			.catch(() => null);
		return () => controller.abort();
	});

	const top = $derived.by(() => {
		const friends = answer?.friends ?? [];
		const scored = friends
			.map((friend) => ({ friend, best: friend.bests[board] ?? 0 }))
			.filter((row) => row.best > 0)
			.sort((a, b) => b.best - a.best || a.friend.name.localeCompare(b.friend.name));
		if (!scored.length) return null;
		const best = scored[0].best;
		const tied = scored.filter((row) => row.best === best).length;
		return { friend: scored[0].friend, best, tied };
	});
	const isDaily = $derived(board.startsWith('anisong-day|') || board.startsWith('catasong-day|') || board === 'freeze-day');
</script>

{#if top}
	<span class="friend-top tabular" title="Highest score among your friends on this mode">
		<span class="label">Friend best</span>
		<Avatar id={top.friend.id} name={top.friend.name} rev={top.friend.avatar} size={18} />
		<span class="who"><StyledName name={top.friend.name} look={top.friend.nameStyle} /></span>
		{#if top.tied > 1}<span class="tied">+{top.tied - 1}</span>{/if}
		<strong class="score">{top.best}</strong>
		<span class="unit">{streakUnit(isDaily)}</span>
	</span>
{/if}

<style>
	.friend-top {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 3px 10px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 12%, var(--surface));
		border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--rule));
		font-size: 0.78rem;
		line-height: 1.2;
		color: var(--ink);
		white-space: nowrap;
	}

	.label {
		color: var(--ink-faint);
		font-weight: 500;
	}

	.who {
		font-weight: 600;
		max-width: 120px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.tied,
	.unit {
		color: var(--ink-faint);
		font-size: 0.74rem;
	}

	.score {
		color: var(--accent);
		font-weight: 700;
	}
</style>
