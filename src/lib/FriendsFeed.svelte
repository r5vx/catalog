<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import { wording } from '$lib/altText';
	import { withBack } from '$lib/back';
	import { itemHref, placeTag, watchedDay } from '$lib/friendLinks';
	import { save } from '$lib/save.svelte';

	/**
	 * What friends watched and read lately, newest first, with the rating they gave (the library's
	 * Friends, under Friends online). Each Catalog sends its own list (online.ts `shareActivity`), the
	 * newest 20 of each come here. With everyone on show, each friend has at most PER_FRIEND, from the
	 * last DAYS days, so one person adding a pile of titles at once can't fill it. With people picked,
	 * theirs show whole. The size and the people picked are kept (/api/tabs).
	 */
	type Item = { key: string; title: string; year: string; type: 'tv' | 'movie' | 'manga' | 'anime'; poster: string; rating: number | null; at: number; season?: number; episode?: number; fromSeason?: number; fromEpisode?: number; anime?: boolean };
	type FromFriend = { id: string; name: string; avatar: number; items: Item[] };

	const PER_FRIEND = 3;
	const MOST = 18;
	const DAYS = 60;

	const SIZES = [
		{ value: 'small', label: 'Small' },
		{ value: 'medium', label: 'Medium' },
		{ value: 'large', label: 'Large' }
	];

	let { start = null, startSize = 'large', startPeople = [] }: { start?: unknown; startSize?: string; startPeople?: string[] } = $props();
	let friends = $state<FromFriend[]>(untrack(() => ((start as { friends?: FromFriend[] } | null)?.friends ?? [])));

	const t = (text: string) => wording(page.data.altMode, text);

	let size = $state(untrack(() => startSize));
	let people = $state<string[]>(untrack(() => startPeople));

	/** Friends with something to show, by name; the ones picked that are still among them. */
	const hideManga = $derived(Boolean(page.data.hideManga));
	const hideAnime = $derived(Boolean(page.data.hideAnime));
	const visibleItems = (items: Item[]) => items.filter((item) => {
		if (item.type === 'manga' || item.key.startsWith('manga:')) return !hideManga;
		if (!hideAnime) return true;
		return item.type !== 'anime' && !item.key.startsWith('anilist:') && !item.anime;
	});
	const withItems = $derived(friends.map((friend) => ({ ...friend, items: visibleItems(friend.items) })).filter((friend) => friend.items.length).sort((a, b) => a.name.localeCompare(b.name)));
	const picked = $derived(people.filter((id) => withItems.some((friend) => friend.id === id)));

	function setSize(next: string) {
		size = next;
		void save('/api/tabs', { friendsFeedSize: next });
	}
	/** From everyone, a click shows only that friend; more clicks add others or take them out again. */
	function pick(id: string | null) {
		people = id === null ? [] : picked.includes(id) ? picked.filter((one) => one !== id) : [...picked, id];
		void save('/api/tabs', { friendsFeedPeople: people });
	}

	const feed = $derived.by(() => {
		if (picked.length) {
			return withItems
				.filter((friend) => picked.includes(friend.id))
				.flatMap((friend) => friend.items.map((item) => ({ ...item, friend })))
				.sort((a, b) => b.at - a.at);
		}
		const since = Date.now() - DAYS * 86_400_000;
		return withItems
			.flatMap((friend) =>
				friend.items
					.filter((item) => item.at >= since)
					.sort((a, b) => b.at - a.at)
					.slice(0, PER_FRIEND)
					.map((item) => ({ ...item, friend }))
			)
			.sort((a, b) => b.at - a.at)
			.slice(0, MOST);
	});

	/** The title's own page, with the way back, so its Back returns to Friends rather than the library. */
	const href = (item: Item) => withBack(itemHref(item), page.url.pathname + page.url.search);

	/** Today, Yesterday, then the date itself (src/lib/friendLinks.ts). */
	const ago = (at: number) => watchedDay(at, t);

	onMount(() => {
		// The server proxy removes hidden kinds too; the client filter above also covers what came
		// with the page from a cache made before the switch was turned on.
		fetch('/api/online/c/activity?manga=1')
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				if (answer?.friends) friends = answer.friends;
			})
			.catch(() => {});
	});
</script>

{#if feed.length || picked.length}
	<section class="feed">
		<header>
			<h2>{t('Friends watched lately')}</h2>
			<div class="sizes" role="group" aria-label="Poster size">
				{#each SIZES as one (one.value)}
					<button type="button" class:on={size === one.value} aria-pressed={size === one.value} onclick={() => setSize(one.value)}>{one.label}</button>
				{/each}
			</div>
		</header>
		{#if withItems.length > 1}
			<div class="people" role="group" aria-label="Show only these friends">
				<button type="button" class="person all" class:on={!picked.length} aria-pressed={!picked.length} onclick={() => pick(null)}>Everyone</button>
				{#each withItems as friend (friend.id)}
					{@const on = picked.includes(friend.id)}
					<button type="button" class="person" class:on aria-pressed={on} onclick={() => pick(friend.id)}>
						<Avatar id={friend.id} name={friend.name} rev={friend.avatar} size={22} />
						<span class="person-name" data-no-translate>{friend.name}</span>
					</button>
				{/each}
			</div>
		{/if}
		<ul class={size}>
			{#each feed as item (`${item.friend.id}|${item.key}`)}
				<li>
					<a class="poster" href={href(item)} aria-label={item.title}>
						{#if item.poster}<img src={item.poster} alt="" loading="lazy" referrerpolicy={item.type === 'manga' ? 'no-referrer' : undefined} />{:else}<span class="empty" aria-hidden="true"></span>{/if}
					</a>
					<div class="about">
						<a class="title" href={href(item)} title={item.title} data-no-translate>{item.title}</a>
						{#if item.episode}<span class="episode tabular">{placeTag(item)}</span>{/if}
						{#if item.year}<span class="faint small">{item.year}</span>{/if}
						<a class="who" href={`/friends/${item.friend.id}`}>
							<Avatar id={item.friend.id} name={item.friend.name} rev={item.friend.avatar} size={20} />
							<span class="person-name" data-no-translate>{item.friend.name}</span>
						</a>
						<span class="small">
							{#if item.rating != null}<span class="rating tabular"><Icon name="star" size="1em" filled inline /> {item.rating}/10</span>{' · '}{/if}<span class="faint">{ago(item.at)}</span>
						</span>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.feed {
		margin-bottom: 22px;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		margin-bottom: 12px;
	}

	h2 {
		margin: 0;
	}

	.sizes {
		display: inline-flex;
		padding: 3px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--sunk);
	}

	.sizes button {
		padding: 6px 12px;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--ink-soft);
		font: 600 var(--text-xs)/1 var(--body);
		cursor: pointer;
	}

	.sizes button:hover {
		color: var(--ink);
	}

	.sizes button.on {
		background: var(--accent);
		color: var(--accent-ink);
	}

	.people {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-bottom: 14px;
	}

	.person {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		max-width: 200px;
		min-height: 34px;
		padding: 5px 13px 5px 6px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink-soft);
		font: 500 var(--text-sm)/1.2 var(--body);
		cursor: pointer;
	}

	.person.all {
		padding-left: 13px;
	}

	.person:hover {
		border-color: var(--rule-firm);
		color: var(--ink);
	}

	.person.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, var(--surface));
		color: var(--ink);
	}

	.person-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 12px;
	}

	li {
		display: flex;
		gap: 10px;
		min-width: 0;
	}

	.poster img,
	.poster .empty {
		display: block;
		width: 48px;
		height: 72px;
		border-radius: var(--radius-sm);
		object-fit: cover;
		background: var(--rule);
	}

	/* Medium: the same rows with a bigger poster. */
	ul.medium {
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
		gap: 16px;
	}

	.medium .poster img,
	.medium .poster .empty {
		width: 92px;
		height: 138px;
	}

	/* Large: posters side by side, the words under them. */
	ul.large {
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 20px 16px;
	}

	.large li {
		flex-direction: column;
	}

	.large .poster img,
	.large .poster .empty {
		width: 100%;
		height: auto;
		aspect-ratio: 2 / 3;
	}

	.about {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.title {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* The episode watched last, for a show or anime. */
	.episode {
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--ink-soft);
	}

	.title:hover {
		color: var(--accent);
	}

	.who {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		text-decoration: none;
		align-self: flex-start;
	}
	.who:hover {
		color: var(--accent);
	}
	.who:hover .person-name {
		text-decoration: underline;
	}

	.rating {
		color: var(--accent);
	}

	.small {
		font-size: var(--text-xs);
	}
</style>
