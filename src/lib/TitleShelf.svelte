<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { withBack } from '$lib/back';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { titleHref, watchHref, wantToWatch } from '$lib/friendLinks';

	/**
	 * A row (or grid) of posters from a friend's profile or library: each opens the title's page,
	 * and right-click offers Open, Watch and Add to Want to watch.
	 */
	/** `href`: where it opens instead of the title's page (its library page, on your own profile). */
	type Item = { key: string; title: string; year?: string; type?: string; poster?: string; rating?: number | null; status?: string; season?: number; episode?: number; fromSeason?: number; fromEpisode?: number; href?: string };

	let { items, grid = false, onadded }: { items: Item[]; grid?: boolean; onadded?: (title: string, ok: boolean) => void } = $props();

	function episodeTag(item: Item): string {
		if (!item.episode) return '';
		if (item.fromEpisode && (item.fromSeason !== item.season || item.fromEpisode !== item.episode)) {
			return item.fromSeason === item.season
				? `S${item.season}E${item.fromEpisode}–E${item.episode}`
				: `S${item.fromSeason}E${item.fromEpisode}–S${item.season}E${item.episode}`;
		}
		return `S${item.season}E${item.episode}`;
	}

	/** Every poster carries the way back here, so the next page's Back returns to this profile. */
	const here = $derived(page.url.pathname + page.url.search);
	const link = (item: Item) => withBack(item.href ?? titleHref(item.key), here);

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);

	function open(event: MouseEvent, item: Item) {
		const list: MenuItem[] = [
			...(item.href ? [{ label: 'Open in library', run: () => goto(withBack(item.href!, here)) }] : []),
			{ label: item.href ? 'Open title page' : 'Open', run: () => goto(withBack(titleHref(item.key), here)) },
			...(item.type ? [{ label: 'Watch', run: () => goto(watchHref({ title: item.title, type: item.type!, year: item.year, season: item.season, episode: item.episode })) }] : []),
			{ label: 'Add to Want to watch', run: () => void wantToWatch(item).then((ok) => onadded?.(item.title, ok)) }
		];
		menu = { at: menuAt(event, list.length), items: list };
	}
</script>

<ul class:grid>
	{#each items as item (item.key)}
		<li>
			<a href={link(item)} oncontextmenu={(e) => open(e, item)} title={item.title}>
				{#if item.poster}<img src={item.poster} alt="" loading="lazy" />{:else}<span class="empty">{item.title}</span>{/if}
				<span class="name">{item.title}</span>
				<span class="faint small">
					{#if item.episode}<span class="episode tabular">{episodeTag(item)}</span> · {/if}{item.year ?? ''}{#if item.rating != null}<span class="rating tabular"> · ★ {item.rating}/10</span>{/if}
				</span>
			</a>
		</li>
	{/each}
</ul>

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

	li {
		flex: 0 0 130px;
		min-width: 0;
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
		font-size: 0.8rem;
		color: var(--ink-faint);
	}

	a:hover img,
	a:hover .empty {
		border-color: var(--accent);
	}

	.name {
		font-size: 0.85rem;
		font-weight: 600;
		line-height: 1.25;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.small {
		font-size: 0.78rem;
	}

	.rating {
		color: var(--ink-soft);
	}

	.episode {
		color: var(--ink);
		font-weight: 600;
	}
</style>
