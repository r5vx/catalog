<!--
	The top of a list's page: its posters, its name, what it's about, whose it is and how much you've
	watched. `edit` takes the place of the name and the words while yours is being changed.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Avatar from '$lib/Avatar.svelte';
	import type { ListCardInfo } from '$lib/lists';

	let {
		list,
		watched,
		count,
		posters = list.posters,
		who,
		edit,
		actions
	}: {
		list: ListCardInfo;
		watched: number;
		count: number;
		/** The first few of its posters as they are now. */
		posters?: string[];
		/** Who else can see it, after the number of titles. */
		who?: Snippet;
		edit?: Snippet;
		actions?: Snippet;
	} = $props();

	const percent = $derived(count ? Math.round((watched / count) * 100) : 0);
	const fan = $derived(posters.slice(0, 5));
</script>

<section class="head" class:pictured={fan.length > 0}>
	{#if fan.length}
		<div class="behind" aria-hidden="true">
			{#each fan as poster, i (i)}<img src={poster} alt="" referrerpolicy="no-referrer" />{/each}
		</div>
	{/if}
	<div class="inner">
		<div class="text">
			{#if list.owner}
				<a class="by" href="/friends/{list.owner.id}"><Avatar id={list.owner.id} name={list.owner.name} rev={list.owner.avatar} size={26} /><span data-no-translate>{list.owner.name}</span></a>
			{:else}
				<p class="by">Your list</p>
			{/if}
			{#if edit}
				{@render edit()}
			{:else}
				<h1 data-no-translate>{list.name}</h1>
				{#if list.about}<p class="about" data-no-translate>{list.about}</p>{/if}
			{/if}
			{#if count || !edit}
				<p class="size tabular">
					<span>{count === 1 ? '1 title' : `${count} titles`}{#if count}{' · '}{watched} watched{/if}</span>
					{@render who?.()}
				</p>
			{/if}
			{#if count}<div class="done" role="img" aria-label="{percent}% watched"><i style:width="{percent}%"></i></div>{/if}
			{#if actions}<div class="actions">{@render actions()}</div>{/if}
		</div>
		{#if fan.length}
			<div class="fan" style:--n={fan.length} aria-hidden="true">
				{#each fan as poster, i (i)}<img src={poster} alt="" style:--i={i} referrerpolicy="no-referrer" />{/each}
			</div>
		{/if}
	</div>
</section>

<style>
	.head {
		position: relative;
		/* (clip, not hidden: a hidden one can still be scrolled by a button in it taking the focus, which
		   cut the top off and left a bright strip under it.) */
		overflow: clip;
		margin-bottom: 18px;
		border: 1px solid var(--rule);
		border-radius: calc(var(--radius) + 4px);
		background: var(--surface);
	}

	.behind {
		position: absolute;
		inset: -30px;
		display: flex;
		filter: blur(26px) saturate(1.2);
	}
	.behind img {
		flex: 1;
		min-width: 0;
		height: 100%;
		object-fit: cover;
	}
	/* Dark enough for white words over any posters. */
	.pictured::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(90deg, rgb(0 0 0 / 84%), rgb(0 0 0 / 70%) 55%, rgb(0 0 0 / 45%));
	}

	.inner {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px 40px;
		min-height: 210px;
		box-sizing: border-box;
		padding: 28px 34px 28px 30px;
	}
	.text {
		flex: 1;
		min-width: 0;
	}

	.pictured .inner {
		color: #fff;
	}

	p {
		margin: 0;
	}

	.by {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--ink-soft);
		text-decoration: none;
	}
	a.by:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	h1 {
		margin: 6px 0 6px;
		font-size: clamp(1.8rem, 4.6vw, 2.9rem);
		line-height: 1.12;
		overflow-wrap: anywhere;
	}

	.about {
		max-width: 68ch;
		margin-bottom: 8px;
		line-height: 1.5;
		color: var(--ink-soft);
		white-space: pre-line;
	}

	.size {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 14px;
		font-size: var(--text-md);
		color: var(--ink-soft);
	}

	.pictured :is(.by, .about, .size) {
		color: rgb(255 255 255 / 82%);
	}

	.done {
		width: min(260px, 100%);
		height: 4px;
		margin-top: 10px;
		border-radius: 2px;
		background: color-mix(in srgb, currentColor 22%, transparent);
		overflow: hidden;
	}
	.done i {
		display: block;
		height: 100%;
		background: var(--accent);
		transition: width 0.4s ease;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 18px;
		/* (The buttons keep the theme's own words, not the white ones over the posters.) */
		color: var(--ink);
	}

	/* The first few posters, spread like a hand of cards. */
	.fan {
		flex: none;
		display: flex;
		padding-right: 10px;
	}
	.fan img {
		--turn: calc((var(--i) - (var(--n) - 1) / 2) * 4deg);
		width: 104px;
		aspect-ratio: 2 / 3;
		object-fit: cover;
		border-radius: var(--radius);
		box-shadow: 0 8px 22px rgb(0 0 0 / 50%);
		transform-origin: 50% 130%;
		rotate: var(--turn);
		transition: translate 0.2s ease;
	}
	.fan img + img {
		margin-left: -42px;
	}
	.fan img:hover {
		translate: 0 -8px;
	}

	@media (max-width: 900px) {
		.fan img {
			width: 84px;
		}
		.fan img + img {
			margin-left: -48px;
		}
	}
	@media (max-width: 620px) {
		.inner {
			flex-direction: column;
			align-items: stretch;
			min-height: 0;
			padding: 20px 16px 18px;
		}
		.fan {
			display: none;
		}
	}
</style>
