<!--
	Compact Top-3 global leaderboard strip for the currently selected game & mode
	(e.g. "anisong|easy|choice", "catasong|rap|typed", "freeze|hard").
	Display-only (no adding users from leaderboards), with profanity-masked names.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import Avatar from './Avatar.svelte';
	import StyledName from './StyledName.svelte';
	import { scoresCache, type LeaderboardAnswer } from './gamesCache';
	import { streakUnit } from './gameHighScores';
	import { shownName } from './profanity';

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

	const topThree = $derived.by(() => {
		const people = answer?.friends ?? [];
		const scored = people
			.map((person) => ({
				person,
				safeName: shownName(person),
				best: person.bests[board] ?? 0
			}))
			.filter((row) => row.best > 0)
			.sort((a, b) => b.best - a.best || a.safeName.localeCompare(b.safeName));
		return scored.slice(0, 3);
	});
	const isDaily = $derived(board.startsWith('anisong-day|') || board.startsWith('catasong-day|') || board === 'freeze-day');
	const MEDALS = ['1', '2', '3'];
</script>

{#if topThree.length}
	<div class="global-top tabular" aria-label="Top 3 global leaderboard">
		<span class="label">Top 3</span>
		{#each topThree as entry, idx (entry.person.id)}
			<span class="rank-pill rank-{idx + 1}">
				<span class="rank-num">#{MEDALS[idx]}</span>
				<Avatar id={entry.person.id} name={entry.safeName} rev={entry.person.avatar} size={18} />
				<span class="who">
					{#if entry.safeName === '***'}
						***
					{:else}
						<StyledName name={entry.safeName} look={entry.person.nameStyle} />
					{/if}
				</span>
				<strong class="score">{entry.best}</strong>
				{#if idx === 0}<span class="unit">{streakUnit(isDaily)}</span>{/if}
			</span>
		{/each}
	</div>
{/if}

<style>
	.global-top {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		font-size: 0.78rem;
		line-height: 1.2;
		color: var(--ink);
	}
	.label {
		color: var(--ink-faint);
		font-weight: 600;
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		margin-right: 2px;
	}
	.rank-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 9px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--surface) 88%, transparent);
		border: 1px solid var(--rule);
		white-space: nowrap;
	}
	.rank-pill.rank-1 {
		background: color-mix(in srgb, #f5c542 14%, var(--surface));
		border-color: color-mix(in srgb, #f5c542 42%, var(--rule));
	}
	.rank-pill.rank-2 {
		border-color: color-mix(in srgb, #c0c8d4 40%, var(--rule));
	}
	.rank-pill.rank-3 {
		border-color: color-mix(in srgb, #cd7f32 40%, var(--rule));
	}
	.rank-num {
		font-weight: 800;
		font-size: 0.72rem;
		color: var(--ink-faint);
	}
	.rank-1 .rank-num { color: #f5c542; }
	.rank-2 .rank-num { color: #c0c8d4; }
	.rank-3 .rank-num { color: #cd7f32; }
	.who {
		font-weight: 600;
		max-width: 110px;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.unit {
		color: var(--ink-faint);
		font-size: 0.72rem;
	}
	.score {
		color: var(--accent);
		font-weight: 700;
	}
</style>
