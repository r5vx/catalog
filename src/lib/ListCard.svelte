<!--
	A list on the Watch list page or a profile: its first posters, its name and how long it is. Yours
	say how much you've watched, and which ones friends see; a friend's says whose it is. The same shape
	as the franchises' cards beside it.
-->
<script lang="ts">
	import Avatar from '$lib/Avatar.svelte';
	import MoreButton from '$lib/MoreButton.svelte';
	import type { ListCardInfo } from '$lib/lists';

	let { list, href, onmenu }: { list: ListCardInfo; href: string; onmenu?: (event: MouseEvent) => void } = $props();

	const watched = $derived(list.watched ?? 0);
	const percent = $derived(list.count ? Math.round((watched / list.count) * 100) : 0);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="list-card-wrap has-more" oncontextmenu={onmenu}>
	<a {href} class="list-card">
		<div class="art" class:bare={!list.posters.length}>
			{#if list.posters.length}
				<img class="art-behind" src={list.posters[0]} alt="" loading="lazy" referrerpolicy="no-referrer" />
				<div class="art-row">
					{#each list.posters as poster, i (i)}<img src={poster} alt="" loading="lazy" referrerpolicy="no-referrer" />{/each}
				</div>
			{:else}
				<span>Nothing in it yet</span>
			{/if}
			{#if list.watched !== undefined && list.count > 0}
				<span class="art-share tabular" class:all={watched === list.count}>{watched === list.count ? 'All watched' : `${percent}%`}</span>
			{/if}
		</div>
		<div class="words">
			<h3 data-no-translate>{list.name}</h3>
			{#if list.owner}
				<p class="from"><Avatar id={list.owner.id} name={list.owner.name} rev={list.owner.avatar} size={20} /><span data-no-translate>{list.owner.name}</span>{#if list.sent}<span class="to-you">Sent to you</span>{/if}</p>
			{/if}
			<p class="size tabular">
				{#if list.watched !== undefined && list.count > 0}<strong>{watched}</strong> of {list.count} watched{:else}{list.count === 1 ? '1 title' : `${list.count} titles`}{/if}
				{#if list.shared}
					<span class="seen-by" title="Friends can see it">
						<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.9c2 .8 3.2 2.5 3.5 5.1" /></svg>
						Friends
					</span>
				{/if}
			</p>
			{#if list.watched !== undefined}<div class="done"><i style:width="{percent}%"></i></div>{/if}
			{#if list.about}<p class="about" data-no-translate>{list.about}</p>{/if}
		</div>
	</a>
	{#if onmenu}<MoreButton onopen={onmenu} />{/if}
</div>

<style>
	.list-card-wrap {
		position: relative;
		height: 100%;
	}

	.list-card {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		color: inherit;
		text-decoration: none;
		transition: border-color 0.15s, translate 0.15s, box-shadow 0.15s;
	}
	.list-card:hover {
		border-color: var(--rule-firm);
		translate: 0 -2px;
		box-shadow: var(--shadow);
	}

	.art {
		position: relative;
		aspect-ratio: 16 / 7;
		overflow: hidden;
		background: var(--sunk);
	}
	.art.bare {
		display: grid;
		place-items: center;
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}
	/* The first poster, large and soft behind the row, so one or two posters don't sit on bare grey. */
	.art-behind {
		position: absolute;
		inset: -20px;
		width: calc(100% + 40px);
		height: calc(100% + 40px);
		object-fit: cover;
		filter: blur(16px) brightness(0.55);
	}
	.art-row {
		position: absolute;
		inset: 10px 12px;
		display: flex;
		justify-content: center;
		gap: 8px;
	}
	.art-row img {
		height: 100%;
		aspect-ratio: 2 / 3;
		object-fit: cover;
		border-radius: var(--radius-sm);
		box-shadow: 0 4px 14px rgb(0 0 0 / 45%);
		min-width: 0;
	}
	.art-share {
		position: absolute;
		right: 8px;
		bottom: 8px;
		padding: 2px 8px;
		border-radius: 999px;
		background: rgb(0 0 0 / 72%);
		color: #fff;
		font-size: var(--text-xs);
		font-weight: 700;
	}
	.art-share.all {
		background: var(--good);
		color: var(--paper);
	}

	.words {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 12px 14px 14px;
	}

	h3 {
		font-size: var(--text-lg);
		overflow-wrap: anywhere;
	}

	p {
		margin: 0;
	}

	.from {
		display: flex;
		align-items: center;
		gap: 7px;
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.to-you {
		margin-left: auto;
		font-size: var(--text-xs);
		color: var(--accent);
	}

	.size {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}
	.size strong {
		color: var(--ink);
	}

	.seen-by {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		margin-left: auto;
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}
	.seen-by svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
	}

	.done {
		height: 5px;
		border-radius: 3px;
		background: var(--sunk);
		overflow: hidden;
	}
	.done i {
		display: block;
		height: 100%;
		background: var(--accent);
	}

	.about {
		font-size: var(--text-sm);
		color: var(--ink-soft);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
</style>
