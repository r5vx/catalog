<!-- Everything friends sent this profile: recommendations, replies and lists, including items cleared from Home. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$lib/Icon.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { wording } from '$lib/altText';
	import { withBack } from '$lib/back';
	import { watchedDay } from '$lib/friendLinks';
	import { noticeDelete, noticeRead, noticeSays, notices, type Notice } from '$lib/notices.svelte';

	type HistoryNotice = Notice & { cleared?: boolean };

	let { online = true }: { online?: boolean } = $props();

	let items = $state<HistoryNotice[]>([]);
	let loaded = $state(false);
	/** The meeting point didn't answer the last look: what's here is from before. */
	let away = $state(false);
	let reading = $state(false);
	let deleting = $state<number | null>(null);
	let problem = $state('');
	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	let lastLoad = 0;
	let loading = false;
	/** Newest id already fetched, so a notice arriving while this page is open shows up. */
	let storeTop = 0;

	const t = (text: string) => wording(page.data.altMode, text);
	const unread = $derived(items.filter((one) => !one.seen).length);
	const here = $derived(page.url.pathname + page.url.search);

	async function load() {
		if (!online || loading) return;
		loading = true;
		lastLoad = Date.now();
		try {
			const response = await fetch('/api/notifications?all=1').catch(() => null);
			const answer = response?.ok ? await response.json().catch(() => null) : null;
			if (!answer) {
				away = true;
				return;
			}
			away = false;
			items = (Array.isArray(answer.items) ? answer.items : []) as HistoryNotice[];
			storeTop = Math.max(storeTop, ...items.map((one) => Number(one.id) || 0), 0);
		} finally {
			loading = false;
			loaded = true;
		}
	}

	onMount(() => {
		if (!online) return;
		void load();
		const again = () => {
			if (!document.hidden && Date.now() - lastLoad > 10_000) void load();
		};
		document.addEventListener('visibilitychange', again);
		window.addEventListener('focus', again);
		return () => {
			document.removeEventListener('visibilitychange', again);
			window.removeEventListener('focus', again);
		};
	});

	// A notice that arrived while this page is open (the Home strip already heard of it).
	$effect(() => {
		const top = Number(notices.items[0]?.id) || 0;
		if (!online || !loaded || top <= storeTop) return;
		storeTop = top;
		void load();
	});

	/** Read at the meeting point (the Home strip shares the same notices). */
	async function readItem(item: HistoryNotice) {
		if (item.seen) return;
		const before = items;
		items = items.map((one) => (one.id === item.id ? { ...one, seen: true } : one));
		const saved = await noticeRead(item.id, true);
		if (!saved) items = before;
	}

	async function readAll() {
		if (reading || !unread) return;
		reading = true;
		const before = items;
		items = items.map((one) => (one.seen ? one : { ...one, seen: true }));
		const saved = await noticeRead();
		if (!saved) items = before;
		reading = false;
	}

	function hrefOf(item: HistoryNotice): string {
		const target = item.href || '/browse';
		return target === '/?cat=friends' ? target : withBack(target, here);
	}

	/** Delete permanently at the meeting point too: gone from Home and Friends history. */
	async function deleteItem(item: HistoryNotice) {
		if (deleting !== null) return;
		problem = '';
		const before = items;
		deleting = item.id;
		items = items.filter((one) => one.id !== item.id);
		const saved = await noticeDelete(item.id, !item.seen);
		if (!saved) {
			items = before;
			problem = "Couldn't delete it. Try again.";
		}
		deleting = null;
	}

	function openMenu(event: MouseEvent, item: HistoryNotice) {
		const entries: MenuItem[] = [
			{ label: 'Open', run: () => { if (!item.seen) void readItem(item); void goto(hrefOf(item)); } },
			{ label: 'Delete permanently', run: () => void deleteItem(item), danger: true }
		];
		menu = { at: menuAt(event, entries.length), items: entries };
	}
</script>

{#if online && loaded}
	<section class="history" aria-label="From friends & replies">
		<header>
			<div class="titleline">
				<h2>
					From friends &amp; replies
					{#if unread > 0}<span class="badge">{unread}</span>{/if}
				</h2>
				<p class="sub faint">Everything friends sent you, including items cleared from Home.</p>
			</div>
			{#if unread > 0}
				<button type="button" class="mark-read" onclick={() => void readAll()} disabled={reading}>Mark all read</button>
			{/if}
		</header>
		{#if away}
			<p class="empty faint" role={items.length ? 'status' : undefined}>The server couldn't be reached</p>
		{/if}
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		{#if !items.length && !away}
			<p class="empty faint">Nothing from friends yet.</p>
		{:else if items.length}
			<ul class="list">
				{#each items as item (item.id)}
					<li class="card" class:unread={!item.seen} class:cleared={item.cleared} oncontextmenu={(event) => openMenu(event, item)}>
						<a class="card-link" href={hrefOf(item)} onclick={() => void readItem(item)}>
							{#if item.poster}
								<img src={item.poster} alt="" loading="lazy" referrerpolicy="no-referrer" />
							{:else}
								<span class="picked" aria-hidden="true"><Icon name="bell" size={18} /></span>
							{/if}
							<div class="info">
								<span class="who">
									<strong data-no-translate>{item.from.name}</strong>
									{noticeSays(item)}
								</span>
								{#if item.kind === 'friend'}
									<span class="title">Accept or decline</span>
								{:else}
									<span class="title" data-no-translate={item.title ? '' : undefined}>{item.title || 'a title'}</span>
								{/if}
								{#if item.note}
									<span class="note" data-no-translate>{item.note}</span>
								{/if}
								<span class="meta">
									<span class="faint">{watchedDay(item.at, t)}</span>
									{#if item.cleared}<span class="cleared-tag">Cleared from Home</span>{/if}
								</span>
							</div>
						</a>
						<button
							type="button"
							class="delete-btn"
							aria-label="Delete permanently"
							title="Delete permanently"
							disabled={deleting === item.id}
							onclick={(event) => { event.preventDefault(); event.stopPropagation(); void deleteItem(item); }}
						>
							<Icon name="trash" size={14} />
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.history {
		margin-bottom: 22px;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px 16px;
		margin-bottom: 12px;
	}

	.titleline {
		min-width: 0;
	}

	h2 {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		margin: 0;
	}

	.sub {
		margin: 4px 0 0;
		font-size: var(--text-xs);
	}

	.badge {
		font-size: var(--text-2xs);
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
	}

	.mark-read {
		border: 0;
		background: none;
		padding: 0;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-xs);
		cursor: pointer;
	}

	.mark-read:hover {
		color: var(--accent);
	}

	.empty {
		margin: 0;
		font-size: var(--text-sm);
	}

	.problem {
		margin: 0 0 10px;
		color: var(--danger);
		font-size: var(--text-xs);
	}

	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
		gap: 10px;
	}

	.card {
		position: relative;
		min-width: 0;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		transition: border-color 0.15s ease;
	}

	.card.unread {
		border-color: color-mix(in srgb, var(--accent) 55%, var(--rule));
	}

	.card.cleared {
		background: var(--sunk);
	}

	.card:hover {
		border-color: var(--accent);
	}

	.card-link {
		display: flex;
		gap: 10px;
		height: 100%;
		min-width: 0;
		padding: 10px 34px 10px 10px;
		color: inherit;
		text-decoration: none;
	}

	.delete-btn {
		position: absolute;
		top: 5px;
		right: 5px;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}

	.delete-btn:hover {
		color: var(--danger);
		background: var(--surface-2);
	}

	.delete-btn:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.card-link img,
	.picked {
		width: 42px;
		height: 62px;
		border-radius: 6px;
		flex: 0 0 42px;
		object-fit: cover;
	}

	.picked {
		display: grid;
		place-items: center;
		background: var(--surface-2);
		color: var(--ink-faint);
	}

	.info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}

	.who {
		font-size: var(--text-xs);
		color: var(--ink-soft);
	}

	.title {
		font-weight: 600;
		font-size: var(--text-sm);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.note {
		font-size: var(--text-xs);
		color: var(--ink-faint);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: auto;
		padding-top: 4px;
		font-size: var(--text-2xs);
	}

	.cleared-tag {
		padding: 1px 6px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink-faint);
		white-space: nowrap;
	}
</style>
