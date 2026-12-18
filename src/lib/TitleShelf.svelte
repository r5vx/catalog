<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { wording } from '$lib/altText';
	import { withBack } from '$lib/back';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { itemHref, placeTag, watchedDay, watchHref, wantToWatch } from '$lib/friendLinks';
	import { addToListItem } from '$lib/listBox.svelte';

	/**
	 * A row (or grid) of posters from a friend's profile or library: each opens the title's page,
	 * and right-click offers Open, Watch and Add to Want to watch.
	 */
	/** `href`: where it opens instead of the title's page (its library page, on your own profile). */
	type Item = { key: string; title: string; year?: string; type?: string; poster?: string; rating?: number | null; at?: number; status?: string; season?: number; episode?: number; fromSeason?: number; fromEpisode?: number; href?: string };

	let {
		items,
		grid = false,
		rows = 0,
		hasMore = false,
		onmore,
		onadded,
		when = false
	}: {
		items: Item[];
		grid?: boolean;
		/**
		 * Rows shown at first, as a grid with Show more under it (owner, 2026-12-10: no sideways
		 * scroll on profiles). 0 = the old sideways row.
		 */
		rows?: number;
		/** More can be asked for than `items` holds (a friend's list is asked for on Show more). */
		hasMore?: boolean;
		onmore?: () => void;
		onadded?: (title: string, ok: boolean) => void;
		/** Show when each was watched (Watched lately): Today, Yesterday, Nov 12. */
		when?: boolean;
	} = $props();

	/** How many posters fit across: about 140 px each with the gaps. */
	let width = $state(0);
	const columns = $derived(Math.max(2, Math.floor((width + 14) / 154)));
	let rowsShown = $state(0);
	$effect(() => {
		rowsShown = rows;
	});
	const shown = $derived(rows ? items.slice(0, columns * rowsShown) : items);
	const canShowMore = $derived(rows > 0 && (items.length > shown.length || hasMore));
	function showMore() {
		rowsShown += rows;
		if (hasMore && items.length < columns * rowsShown) onmore?.();
	}

	/** Every poster carries the way back here, so the next page's Back returns to this profile. */
	const here = $derived(page.url.pathname + page.url.search);
	const link = (item: Item) => withBack(item.href ?? itemHref(item), here);

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);

	function open(event: MouseEvent, item: Item) {
		const list: MenuItem[] = [
			...(item.href ? [{ label: 'Open in library', run: () => goto(withBack(item.href!, here)) }] : []),
			{ label: item.href ? 'Open title page' : 'Open', run: () => goto(withBack(itemHref(item), here)) },
			...(item.type && item.type !== 'manga' ? [{ label: 'Watch', run: () => goto(watchHref({ title: item.title, type: item.type!, year: item.year, season: item.season, episode: item.episode })) }] : []),
			{ label: item.type === 'manga' ? 'Add to Want to read' : 'Add to Want to watch', run: () => void wantToWatch(item).then((ok) => onadded?.(item.title, ok)) },
			...addToListItem(item, { x: event.clientX, y: event.clientY })
		];
		menu = { at: menuAt(event, list.length), items: list };
	}
</script>

<ul class:grid class:rows={rows > 0} style:--columns={columns} bind:clientWidth={width}>
	{#each shown as item (item.key)}
		<li>
			<a href={link(item)} oncontextmenu={(e) => open(e, item)} title={item.title}>
				{#if item.poster}<img src={item.poster} alt="" loading="lazy" referrerpolicy={item.type === 'manga' ? 'no-referrer' : undefined} />{:else}<span class="empty" data-no-translate>{item.title}</span>{/if}
				<span class="name" data-no-translate>{item.title}</span>
				<span class="faint small">
					{#if item.episode}<span class="episode tabular">{placeTag(item)}</span>{item.year ? ' · ' : ''}{/if}{item.year ?? ''}{#if item.rating != null}<span class="rating tabular"> · <Icon name="star" size="1em" filled inline /> {item.rating}/10</span>{/if}
				</span>
				{#if when && item.at}<span class="faint small when">{watchedDay(item.at, (words) => wording(page.data.altMode, words))}</span>{/if}
			</a>
		</li>
	{/each}
</ul>

{#if canShowMore || (rows > 0 && rowsShown > rows)}
	<div class="more">
		{#if canShowMore}<button type="button" class="more-btn" onclick={showMore}>Show more</button>{/if}
		{#if rows > 0 && rowsShown > rows}<button type="button" class="more-btn quiet" onclick={() => (rowsShown = rows)}>Show less</button>{/if}
	</div>
{/if}

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0 0 6px;
		display: flex;
		gap: 14px;
		overflow-x: auto;
	}

	ul.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(130px * var(--poster-scale, 1)), 1fr));
		overflow: visible;
	}

	ul.rows {
		display: grid;
		grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
		row-gap: 18px;
		overflow: visible;
	}

	li {
		flex: 0 0 130px;
		min-width: 0;
	}

	.more {
		display: flex;
		justify-content: center;
		gap: 8px;
		margin-top: 6px;
	}

	.more-btn {
		padding: 8px 18px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
		font: 600 var(--text-sm)/1 var(--body);
		cursor: pointer;
	}

	.more-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
	}

	.more-btn.quiet {
		border-color: transparent;
		background: none;
		color: var(--ink-soft);
	}

	a {
		display: flex;
		flex-direction: column;
		gap: 4px;
		color: var(--ink);
		text-decoration: none;
	}

	img,
	.empty {
		width: 100%;
		aspect-ratio: 2 / 3;
		border-radius: var(--radius-sm);
		object-fit: cover;
		background: var(--sunk);
		border: 1px solid var(--rule);
		transition: border-color 0.14s ease;
	}

	.empty {
		display: grid;
		place-items: center;
		padding: 8px;
		text-align: center;
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	a:hover img,
	a:hover .empty {
		border-color: var(--accent);
	}

	.name {
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.25;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.small {
		font-size: var(--text-xs);
	}

	.rating {
		color: var(--ink-soft);
	}

	.when {
		margin-top: -2px;
	}

	.episode {
		color: var(--ink);
		font-weight: 600;
	}
</style>
