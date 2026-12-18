<!--
	The titles of a list (yours, or a friend's), as posters, ticked when you've watched them. In your own
	list, in your own order, a poster can be dragged to another place; the ⋯ menu (or right-click) does
	the same on a phone or with a controller.
-->
<script lang="ts">
	import { flip } from 'svelte/animate';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { withBack } from '$lib/back';
	import { statusLabel } from '$lib/constants';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { itemHref, wantToWatch, watchHref } from '$lib/friendLinks';
	import { addToListItem } from '$lib/listBox.svelte';
	import MoreButton from '$lib/MoreButton.svelte';
	import { posterSrcset, POSTER_SIZES } from '$lib/poster';
	import { mangaHref } from '$lib/manga';
	import type { ListedTitle } from '$lib/lists';

	let {
		items,
		numbers = null,
		onorder,
		onremove,
		onadded
	}: {
		items: ListedTitle[];
		/** Each title's number in the list by its key, when the list is numbered. */
		numbers?: Map<string, number> | null;
		/** Your own list, in your own order: its titles' keys in the new one. Left out, nothing can be moved. */
		onorder?: (keys: string[]) => void;
		/** Your own list: takes a title out. */
		onremove?: (item: ListedTitle) => void;
		/** A title went to Want to watch (or couldn't). */
		onadded?: (item: ListedTitle, ok: boolean) => void;
	} = $props();

	const here = $derived(page.url.pathname + page.url.search);
	const manga = (item: ListedTitle) => item.type === 'manga';
	/** A manga by its AniList id, which finds it whatever name a site uses. */
	const mangaPage = (item: ListedTitle) => mangaHref(item.title, Number(item.year) || undefined, undefined, undefined, undefined, Number(item.key.match(/^manga:al:(\d+)$/)?.[1]) || undefined);
	const pageOf = (item: ListedTitle) => withBack(item.entryId ? `/entry/${item.entryId}` : manga(item) ? mangaPage(item) : itemHref(item), here);
	/** "Want to watch", "Reading": the status said on the card (a watched title has its tick). */
	const said = (item: ListedTitle) =>
		!item.status || item.watched ? '' : statusLabel(item.status, manga(item));

	/* ------------------------------------------------ dragging */

	/** The keys as they stand while one is being dragged; null the rest of the time. */
	let moving = $state<string[] | null>(null);
	let dragged = $state<string | null>(null);
	const shown = $derived(moving ? moving.map((key) => items.find((i) => i.key === key)).filter((i) => i !== undefined) : items);

	function start(event: DragEvent, item: ListedTitle) {
		if (!onorder) return;
		dragged = item.key;
		moving = items.map((i) => i.key);
		event.dataTransfer!.effectAllowed = 'move';
		event.dataTransfer!.setData('text/plain', item.title);
	}
	function over(event: DragEvent, item: ListedTitle) {
		if (!moving || !dragged) return;
		event.preventDefault();
		if (item.key === dragged) return;
		const from = moving.indexOf(dragged);
		const to = moving.indexOf(item.key);
		// (Only once the pointer is past the middle of the next poster: otherwise two of them trade places back and forth.)
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const past = event.clientX > box.left + box.width / 2;
		if (Math.abs(to - from) === 1 && past !== to > from) return;
		const next = moving.filter((key) => key !== dragged);
		next.splice(to, 0, dragged);
		moving = next;
	}
	function drop(event: DragEvent) {
		if (!moving) return;
		event.preventDefault();
		if (moving.some((key, i) => key !== items[i]?.key)) onorder?.(moving);
		end();
	}
	function end() {
		moving = null;
		dragged = null;
	}

	function move(item: ListedTitle, to: number) {
		const keys = items.map((i) => i.key).filter((key) => key !== item.key);
		keys.splice(Math.max(0, Math.min(keys.length, to)), 0, item.key);
		onorder?.(keys);
	}

	/* ------------------------------------------------ the menu */

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);

	function open(event: MouseEvent, item: ListedTitle) {
		const at = items.indexOf(item);
		const spot = { x: event.clientX, y: event.clientY };
		const list: MenuItem[] = [
			manga(item)
				? { label: '▶ Read', run: () => goto(withBack(`${mangaPage(item)}${mangaPage(item).includes('?') ? '&' : '?'}read=1`, here)) }
				: { label: '▶ Watch', run: () => goto(watchHref(item)) },
			{ label: 'View details', run: () => goto(pageOf(item)) },
			...(item.status ? [] : [{ label: manga(item) ? 'Add to Want to read' : 'Add to Want to watch', run: () => void wantToWatch(item).then((ok) => onadded?.(item, ok)) }]),
			...addToListItem(item, spot)
		];
		if (onorder && items.length > 1) {
			list.push('-');
			if (at > 0) list.push({ label: 'Move to the start', run: () => move(item, 0) }, { label: 'Move earlier', run: () => move(item, at - 1) });
			if (at < items.length - 1) list.push({ label: 'Move later', run: () => move(item, at + 1) }, { label: 'Move to the end', run: () => move(item, items.length) });
		}
		if (onremove) list.push('-', { label: 'Remove from this list', danger: true, run: () => onremove(item) });
		menu = { at: menuAt(event, list.length), items: list };
	}
</script>

<!-- (Let go between two posters, it counts as well: the list itself takes the drop.) -->
<ol class="titles" class:can-move={onorder} ondragover={(e) => moving && e.preventDefault()} ondrop={drop}>
	{#each shown as item (item.key)}
		<li
			class="has-more"
			class:lifted={dragged === item.key}
			class:seen={item.watched}
			draggable={onorder ? 'true' : undefined}
			animate:flip={{ duration: moving ? 160 : 0 }}
			ondragstart={(e) => start(e, item)}
			ondragover={(e) => over(e, item)}
			ondragend={end}
			oncontextmenu={(e) => open(e, item)}
		>
			<a href={pageOf(item)} draggable="false" title={item.title}>
				<span class="cover">
					{#if item.poster}
						<img src={item.poster} srcset={posterSrcset(item.poster)} sizes={POSTER_SIZES} alt="" loading="lazy" draggable="false" referrerpolicy={manga(item) ? 'no-referrer' : undefined} />
					{:else}
						<span class="no-cover" data-no-translate>{item.title}</span>
					{/if}
					{#if numbers?.has(item.key)}<span class="number tabular">{numbers.get(item.key)}</span>{/if}
					{#if item.watched}
						<span class="seen-mark" role="img" aria-label={manga(item) ? 'Read' : 'Watched'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
					{/if}
				</span>
				<span class="name" data-no-translate>{item.title}</span>
				<span class="meta faint">{[item.year, said(item)].filter(Boolean).join(' · ')}</span>
			</a>
			<MoreButton onopen={(e) => open(e, item)} />
		</li>
	{/each}
</ol>

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.titles {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(140px * var(--poster-scale, 1)), 1fr));
		gap: 20px 14px;
	}

	li {
		position: relative;
		min-width: 0;
	}
	.lifted {
		opacity: 0.35;
	}

	a {
		display: flex;
		flex-direction: column;
		gap: 3px;
		color: inherit;
		text-decoration: none;
	}
	.can-move a {
		cursor: grab;
	}

	.cover {
		position: relative;
		display: block;
		aspect-ratio: 2 / 3;
		margin-bottom: 4px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--sunk);
		transition: border-color 0.14s ease;
	}
	a:hover .cover {
		border-color: var(--accent);
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.seen img {
		filter: brightness(0.62);
	}
	.no-cover {
		display: grid;
		place-items: center;
		height: 100%;
		padding: 10px;
		text-align: center;
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}

	.number {
		position: absolute;
		left: 6px;
		bottom: 6px;
		min-width: 26px;
		padding: 2px 7px;
		box-sizing: border-box;
		border-radius: 999px;
		background: rgb(0 0 0 / 75%);
		color: #fff;
		font-size: var(--text-xs);
		font-weight: 700;
		text-align: center;
	}

	.seen-mark {
		position: absolute;
		right: 6px;
		bottom: 6px;
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--good);
	}
	.seen-mark svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: var(--paper);
		stroke-width: 3;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.name {
		font-weight: 600;
		font-size: var(--text-sm);
		line-height: 1.28;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.meta {
		font-size: var(--text-xs);
	}

	@media (max-width: 560px) {
		.titles {
			grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
			gap: 16px 10px;
		}
	}
</style>
