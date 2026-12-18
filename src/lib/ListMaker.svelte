<!--
	Filling your list: what's in it so far as a row that stays in view, a search, and posters to pick
	from before you've typed anything (your library, what's popular, and more like the last one added).
	One click puts a title in or takes it out; Enter in the search adds the first one found.
-->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { scale } from 'svelte/transition';
	import { onReachBottom } from '$lib/infiniteScroll';
	import { mangaListKey, type ListedTitle, type ListIdea, type ListPick } from '$lib/lists';
	import { watchTypeOf } from '$lib/watchType';
	import type { SearchResult } from '$lib/server/metadata/types';

	let {
		titles,
		ranked,
		focus = false,
		ontoggle,
		onorder
	}: {
		/** What's in the list, in its order. */
		titles: ListedTitle[];
		/** Numbered 1, 2, 3. */
		ranked: boolean;
		/** Start in the search box. */
		focus?: boolean;
		ontoggle: (title: ListPick) => void;
		onorder: (keys: string[]) => void;
	} = $props();

	const inList = $derived(new Set(titles.map((t) => t.key)));

	/* ------------------------------------------------ searching */

	type MangaFound = { metaId: number; title: string; year: number | null; kind: string; posterUrl: string | null };

	let query = $state('');
	let films = $state.raw<ListIdea[]>([]);
	let manga = $state.raw<ListIdea[]>([]);
	let looking = $state(false);
	let looked = $state(false);
	let box = $state<HTMLInputElement | null>(null);
	let boxFocused = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let mangaTimer: ReturnType<typeof setTimeout> | undefined;
	/** The newest search: answers to older ones are dropped. */
	let turn = 0;

	onMount(() => {
		if (focus) box?.focus();
	});
	onDestroy(() => {
		turn++;
		clearTimeout(timer);
		clearTimeout(mangaTimer);
	});

	const typing = $derived(query.trim().length >= 2);
	const found = $derived([...films, ...manga.slice(0, 12)]);

	const ask = (path: string, q: string) =>
		fetch(`${path}?q=${encodeURIComponent(q)}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);

	function typed() {
		clearTimeout(timer);
		clearTimeout(mangaTimer);
		const mine = ++turn;
		const q = query.trim();
		if (q.length < 2) {
			films = [];
			manga = [];
			looking = looked = false;
			return;
		}
		looking = true;
		timer = setTimeout(async () => {
			const answer = await ask('/api/search', q);
			if (mine !== turn) return;
			films = ((answer?.results ?? []) as SearchResult[]).map((r) => ({ key: `${r.source}:${r.sourceId}`, title: r.title, year: r.year, type: watchTypeOf(r), poster: r.posterUrl, kind: r.kind }));
			manga = [];
			looking = false;
			looked = true;
			// (Manga after the films, once the typing has stopped: its sites are slower, and allow fewer questions.)
			mangaTimer = setTimeout(async () => {
				const more = await ask('/api/manga/search', q);
				if (mine !== turn) return;
				manga = ((more?.results ?? []) as MangaFound[]).flatMap((m) => {
					const key = mangaListKey(m.metaId);
					return key ? [{ key, title: m.title, year: m.year, type: 'manga', poster: m.posterUrl, kind: m.kind }] : [];
				});
			}, 400);
		}, 200);
	}

	function onKey(event: KeyboardEvent) {
		if (event.key === 'Escape' && query) {
			event.preventDefault();
			query = '';
			typed();
		}
		if (event.key !== 'Enter') return;
		event.preventDefault();
		const first = films.find((one) => !inList.has(one.key));
		if (!first || looking) return;
		ontoggle(first);
		// Ready for the next one: typing replaces it.
		box?.select();
	}

	/* ------------------------------------------------ ideas */

	type Source = 'library' | 'popular' | 'like';
	let source = $state<Source>('library');
	let ideas = $state.raw<ListIdea[] | null>(null);
	/** The one added last, for "More like this" (a manga has no suggestions). */
	const last = $derived([...titles].reverse().find((t) => t.type !== 'manga') ?? null);
	/** The one those on show go by: kept while you pick from them, so they don't change under the pointer. */
	let seed = $state.raw<ListedTitle | null>(null);
	const likeName = $derived(((source === 'like' && seed) || last)?.title ?? '');
	let shownIdeas = $state(48);

	function pickFrom(next: Source) {
		if (next === 'like') seed = last;
		source = next;
	}

	$effect(() => {
		const from = source;
		const like = from === 'like' ? seed : null;
		let stale = false;
		ideas = null;
		shownIdeas = 48;
		const [site, ...id] = (like?.key ?? '').split(':');
		const path = like ? `/api/recommendations?${new URLSearchParams({ source: site, id: id.join(':'), title: like.title })}` : `/api/lists/ideas?from=${from}`;
		fetch(path)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null)
			.then((answer) => {
				if (stale) return;
				type Like = { source: string; sourceId: string; title: string; year: number | null; posterUrl: string | null; kind: string };
				const titles: ListIdea[] = like
					? ((Array.isArray(answer) ? answer : []) as Like[]).map((s) => ({ key: `${s.source}:${s.sourceId}`, title: s.title, year: s.year, type: watchTypeOf(s), poster: s.posterUrl, kind: s.kind }))
					: (answer?.titles ?? []);
				// (An empty library: what's popular instead.)
				if (from === 'library' && !titles.length) source = 'popular';
				else ideas = titles;
			});
		return () => (stale = true);
	});

	/* ------------------------------------------------ what's in it: the row on top */

	let row = $state<HTMLElement | null>(null);
	let dragged = $state<string | null>(null);
	let moving = $state<string[] | null>(null);
	const inOrder = $derived(moving ? moving.map((key) => titles.find((t) => t.key === key)).filter((t) => t !== undefined) : titles);
	/** Empty places after the last one, as many as the row has room for, so a new list shows where titles go. */
	let rowWidth = $state(0);
	let placeWidth = $state(72);
	const places = $derived(Math.max(0, Math.floor((rowWidth - 4 + 8) / (placeWidth + 8)) - titles.length));

	// (Narrower on a phone: the style below.)
	$effect(() => {
		if (rowWidth) placeWidth = row?.querySelector('li')?.getBoundingClientRect().width || placeWidth;
	});

	// A title added goes at the end: the row follows it there.
	let had = -1;
	$effect(() => {
		const now = titles.length;
		if (had >= 0 && now > had) void tick().then(() => [...(row?.querySelectorAll('.kept') ?? [])].at(-1)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }));
		had = now;
	});

	function start(event: DragEvent, title: ListedTitle) {
		dragged = title.key;
		moving = titles.map((t) => t.key);
		event.dataTransfer!.effectAllowed = 'move';
		event.dataTransfer!.setData('text/plain', title.title);
	}
	function over(event: DragEvent, title: ListedTitle) {
		if (!moving || !dragged) return;
		event.preventDefault();
		if (title.key === dragged) return;
		const from = moving.indexOf(dragged);
		const to = moving.indexOf(title.key);
		// (Only once the pointer is past the middle of the next one: otherwise two trade places back and forth.)
		const spot = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const past = event.clientX > spot.left + spot.width / 2;
		if (Math.abs(to - from) === 1 && past !== to > from) return;
		const next = moving.filter((key) => key !== dragged);
		next.splice(to, 0, dragged);
		moving = next;
	}
	function end(dropped: boolean) {
		if (dropped && moving?.some((key, i) => key !== titles[i]?.key)) onorder(moving);
		moving = null;
		dragged = null;
	}
</script>

{#snippet card(item: ListIdea, first = false)}
	{@const on = inList.has(item.key)}
	<li>
		<button type="button" class="pick" class:on aria-pressed={on} title={item.title} onclick={() => ontoggle(item)}>
			<span class="pick-cover">
				{#if item.poster}
					<img src={item.poster} alt="" loading="lazy" referrerpolicy={item.type === 'manga' ? 'no-referrer' : undefined} />
				{:else}
					<span class="pick-none" data-no-translate>{item.title}</span>
				{/if}
				<span class="pick-mark" aria-hidden="true">
					<svg viewBox="0 0 24 24">{#if on}<path d="M5 12.5l4.5 4.5L19 7.5" />{:else}<path d="M12 5v14M5 12h14" />{/if}</svg>
				</span>
				{#if first && !on}<kbd class="pick-enter">Enter</kbd>{/if}
			</span>
			<span class="pick-name" data-no-translate>{item.title}</span>
			<span class="faint">{[item.year, item.kind].filter(Boolean).join(' · ')}</span>
		</button>
	</li>
{/snippet}

<section class="maker">
	<div class="stay">
		<!-- (Let go between two posters, it counts as well: the row itself takes the drop.) -->
		<ol
			class="so-far"
			bind:this={row}
			bind:clientWidth={rowWidth}
			aria-label="In the list"
			ondragover={(e) => moving && e.preventDefault()}
			ondrop={(e) => { if (!moving) return; e.preventDefault(); end(true); }}
		>
			{#each inOrder as title, i (title.key)}
				<li
					class="kept"
					class:lifted={dragged === title.key}
					draggable="true"
					animate:flip={{ duration: 180 }}
					in:scale={{ start: 0.6, duration: 180 }}
					ondragstart={(e) => start(e, title)}
					ondragover={(e) => over(e, title)}
					ondragend={() => end(false)}
					title={title.title}
				>
					{#if title.poster}
						<img src={title.poster} alt={title.title} draggable="false" referrerpolicy={title.type === 'manga' ? 'no-referrer' : undefined} />
					{:else}
						<span class="so-far-none" data-no-translate>{title.title}</span>
					{/if}
					{#if ranked}<span class="so-far-number tabular">{i + 1}</span>{/if}
					<button type="button" class="so-far-out" aria-label="Remove from this list" title="Remove from this list" onclick={() => ontoggle(title)}>
						<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
					</button>
				</li>
			{/each}
			{#each Array(places) as _, i (i)}<li class="place" aria-hidden="true"></li>{/each}
		</ol>

		<input
			type="search"
			placeholder="Search films, shows, anime and manga…"
			aria-label="Search titles to add"
			spellcheck="false"
			bind:this={box}
			bind:value={query}
			oninput={typed}
			onkeydown={onKey}
			onfocus={() => (boxFocused = true)}
			onblur={() => (boxFocused = false)}
		/>
	</div>

	{#if typing}
		{#if found.length}
			{@const first = boxFocused ? films.find((one) => !inList.has(one.key)) : undefined}
			<ul class="picks" class:old={looking}>
				{#each found as item (item.key)}{@render card(item, item === first)}{/each}
			</ul>
		{:else}
			<p class="muted">{looking || !looked ? 'Searching…' : 'Nothing found for that.'}</p>
		{/if}
	{:else}
		<div class="from" role="group" aria-label="Where to pick from">
			<button type="button" class:active={source === 'library'} aria-pressed={source === 'library'} onclick={() => pickFrom('library')}>Your library</button>
			<button type="button" class:active={source === 'popular'} aria-pressed={source === 'popular'} onclick={() => pickFrom('popular')}>Popular now</button>
			{#if likeName}
				<button type="button" class:active={source === 'like'} aria-pressed={source === 'like'} onclick={() => pickFrom('like')}>More like this: <span data-no-translate>{likeName}</span></button>
			{/if}
		</div>
		{#if ideas?.length}
			<ul class="picks">
				{#each ideas.slice(0, shownIdeas) as item (item.key)}{@render card(item)}{/each}
			</ul>
			{#if shownIdeas < ideas.length}<div use:onReachBottom={() => (shownIdeas += 48)}></div>{/if}
		{:else if ideas}
			<p class="muted">Nothing found for that.</p>
		{:else}
			<ul class="picks" aria-hidden="true">
				{#each Array(18) as _, i (i)}<li class="pick-ghost"></li>{/each}
			</ul>
		{/if}
	{/if}
</section>

<style>
	.maker {
		margin-bottom: 26px;
	}

	/* The list so far and the search stay on top while the posters scroll under them. */
	.stay {
		position: sticky;
		top: 0;
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin: 0 -6px;
		padding: 10px 6px 12px;
		background: color-mix(in srgb, var(--paper) 92%, transparent);
		backdrop-filter: blur(12px);
	}

	.so-far {
		list-style: none;
		display: flex;
		gap: 8px;
		margin: 0;
		padding: 2px 2px 6px;
		overflow-x: auto;
		scrollbar-width: thin;
	}
	.so-far li {
		position: relative;
		flex: none;
		box-sizing: border-box;
		width: 72px;
		height: 108px;
		border-radius: var(--radius-sm);
		overflow: hidden;
	}
	.kept {
		background: var(--sunk);
		cursor: grab;
	}
	.lifted {
		opacity: 0.35;
	}
	.place {
		border: 1.5px dashed var(--rule-firm);
		opacity: 0.65;
	}
	.so-far img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.so-far-none,
	.pick-none {
		display: grid;
		place-items: center;
		height: 100%;
		padding: 6px;
		font-size: var(--text-2xs);
		text-align: center;
		color: var(--ink-faint);
		overflow: hidden;
	}
	.so-far-number {
		position: absolute;
		left: 4px;
		bottom: 4px;
		min-width: 22px;
		padding: 1px 5px;
		box-sizing: border-box;
		border-radius: 999px;
		background: rgb(0 0 0 / 75%);
		color: #fff;
		font-size: var(--text-2xs);
		font-weight: 700;
		text-align: center;
	}
	.so-far-out {
		position: absolute;
		top: 4px;
		right: 4px;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: rgb(0 0 0 / 75%);
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.12s ease;
	}
	.kept:hover .so-far-out,
	.so-far-out:focus-visible {
		opacity: 1;
	}
	@media (hover: none) {
		.so-far-out {
			opacity: 1;
		}
	}
	svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: #fff;
		stroke-width: 2.6;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	/* Where to pick from: words with a line under the chosen one, as on Browse. */
	.from {
		display: flex;
		flex-wrap: wrap;
		gap: 0 4px;
		margin: 2px 0 14px;
		border-bottom: 1px solid var(--rule);
	}
	.from button {
		position: relative;
		max-width: 100%;
		padding: 9px 12px 11px;
		border: 0;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}
	.from button:hover,
	.from .active {
		color: var(--ink);
	}
	.from .active::after {
		content: '';
		position: absolute;
		left: 10px;
		right: 10px;
		bottom: 0;
		height: 2.5px;
		border-radius: 2px 2px 0 0;
		background: var(--accent);
	}

	.picks {
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
		gap: 18px 14px;
		margin: 4px 0 0;
		padding: 0;
		transition: opacity 0.12s ease;
	}
	.picks.old {
		opacity: 0.55;
	}

	.pick {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 100%;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-size: var(--text-xs);
		text-align: start;
		cursor: pointer;
	}
	.pick-cover {
		position: relative;
		display: block;
		width: 100%;
		aspect-ratio: 2 / 3;
		margin-bottom: 5px;
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--sunk);
		outline: 2px solid transparent;
		outline-offset: 2px;
		transition: outline-color 0.12s ease;
	}
	.pick:hover .pick-cover {
		outline-color: var(--rule-firm);
	}
	.pick.on .pick-cover {
		outline-color: var(--accent);
	}
	.pick:focus-visible {
		outline: none;
	}
	.pick:focus-visible .pick-cover {
		outline-color: var(--ink);
	}
	.pick-cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		transition: filter 0.12s ease;
	}
	.pick.on img {
		filter: brightness(0.6);
	}
	.pick-mark {
		position: absolute;
		top: 7px;
		right: 7px;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: rgb(0 0 0 / 68%);
		transition:
			background 0.12s ease,
			scale 0.12s ease;
	}
	.pick:hover .pick-mark {
		scale: 1.12;
	}
	.pick.on .pick-mark {
		background: var(--accent);
	}
	.pick.on .pick-mark svg {
		stroke: var(--accent-ink);
	}
	.pick-enter {
		position: absolute;
		left: 7px;
		bottom: 7px;
		padding: 2px 7px;
		border-radius: 4px;
		background: rgb(0 0 0 / 68%);
		color: #fff;
		font: inherit;
		font-size: var(--text-2xs);
		font-weight: 600;
	}
	@media (hover: none) {
		.pick-enter {
			display: none;
		}
	}
	.pick-name {
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.pick-ghost {
		aspect-ratio: 2 / 3;
		border-radius: var(--radius);
		background: var(--surface-2);
		opacity: 0.6;
	}

	p {
		margin: 6px 2px;
	}

	@media (max-width: 620px) {
		.so-far li {
			width: 56px;
			height: 84px;
		}
		.from {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
		}
		.from button {
			flex: none;
			max-width: 80vw;
		}
		.picks {
			grid-template-columns: repeat(auto-fill, minmax(98px, 1fr));
			gap: 14px 10px;
		}
	}
</style>
