<!--
	Compact Top-3 leaderboard strip for the currently selected game & mode
	(e.g. "anisong|easy|choice", "catasong|rap|typed", "freeze|hard").
	Only you and your accepted Catalog friends: the meeting point's /v1/games list is
	friends-only, and gameScores.ts filters it against /v1/friends as well.
	Display-only (no adding users from leaderboards), with profanity-masked names.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import Avatar from './Avatar.svelte';
	import StyledName from './StyledName.svelte';
	import { scoresCache, type LeaderboardAnswer } from './gamesCache';
	import { isShared, streakUnit } from './gameHighScores';
	import { shownName } from './profanity';

	/** `best`: your own best on this board right now, so a record you just made counts at once. */
	let { board, best = 0 }: { board: string; best?: number } = $props();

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
		if (!isShared(board)) return [];
		const scored = (answer?.friends ?? []).map((person) => ({ person, safeName: shownName(person), best: person.bests[board] ?? 0, me: false }));
		// You aren't in the meeting point's list: your own best comes from this computer.
		if (answer?.me) scored.push({ person: answer.me, safeName: answer.me.name, best: Math.max(answer.mine?.[board] ?? 0, best), me: true });
		const sorted = scored
			.filter((row) => row.best > 0)
			.sort((a, b) => b.best - a.best || Number(b.me) - Number(a.me) || a.safeName.localeCompare(b.safeName));
		// The same streak shares a place, as on the Games page.
		return sorted.slice(0, 3).map((row) => ({ ...row, place: sorted.findIndex((other) => other.best === row.best) + 1 }));
	});
	const isDaily = $derived(board.startsWith('anisong-day|') || board.startsWith('catasong-day|') || board === 'freeze-day');
</script>

{#if topThree.length}
	<div class="global-top tabular" role="group" aria-label="Friends · Leaderboard">
		<span class="top-label" title="Friends · Top 3">Friends · Top 3</span>
		{#each topThree as entry, idx (entry.person.id)}
			<span class="rank-pill rank-{entry.place}" class:me={entry.me}>
				<span class="rank-num">#{entry.place}</span>
				<Avatar id={entry.person.id} name={entry.safeName} rev={entry.person.avatar} size={18} />
				<span class="who">
					{#if entry.safeName === '***'}
						***
					{:else}
						<StyledName name={entry.safeName} look={entry.person.nameStyle} />
					{/if}
				</span>
				{#if entry.me}<span class="you">You</span>{/if}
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
		font-size: var(--text-xs);
		line-height: 1.2;
		color: var(--ink);
	}
	.top-label {
		color: var(--ink-faint);
		font-weight: 600;
		font-size: var(--text-2xs);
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
	.rank-pill.me {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.you {
		padding: 1px 6px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-2xs);
		font-weight: 700;
	}
	.rank-num {
		font-weight: 800;
		font-size: var(--text-2xs);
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
		font-size: var(--text-2xs);
	}
	.score {
		color: var(--accent);
		font-weight: 700;
	}
</style>
