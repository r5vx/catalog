<!-- What friends sent you (src/lib/notices.svelte.ts): titles they recommend, their lists, and replies or likes on your comments. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Icon from '$lib/Icon.svelte';
	import ScrollArrows from '$lib/ScrollArrows.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { lookForNotices, noticeClear, noticeDelete, noticeRead, notices, noticeSays, type Notice } from '$lib/notices.svelte';

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	let problem = $state('');

	// (Quiet: they show right here, so not in the corner as well.)
	onMount(() => void lookForNotices(true));

	function open(item: Notice) {
		if (!item.seen) void noticeRead(item.id);
		void goto(item.href || '/browse');
	}

	async function deleteForever(item: Notice) {
		problem = '';
		if (!(await noticeDelete(item.id))) problem = "Couldn't delete it. Try again.";
	}

	function cardMenu(event: MouseEvent, item: Notice) {
		const items: MenuItem[] = [
			{ label: 'Open', run: () => open(item) },
			{ label: 'Clear', run: () => void noticeClear(item.id) },
			{ label: 'Delete permanently', run: () => void deleteForever(item), danger: true }
		];
		menu = { at: menuAt(event, items.length), items };
	}
</script>

{#if notices.items.length}
	<section class="notif-strip" aria-label="Friend recommendations and replies">
		<div class="notif-head">
			<h2>
				From friends &amp; replies
				{#if notices.unread > 0}<span class="badge">{notices.unread}</span>{/if}
			</h2>
			<div class="notif-actions">
				{#if notices.unread > 0}
					<button type="button" class="clear-btn" onclick={() => void noticeRead()}>Mark all read</button>
				{/if}
				<button type="button" class="clear-btn" onclick={() => void noticeClear()}>Clear all</button>
			</div>
		</div>
		{#if problem}<p class="notif-problem" role="alert">{problem}</p>{/if}
		<ScrollArrows label="From friends & replies" arrowTop="50%">
			<div class="notif-row">
				{#each notices.items as item (item.id)}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div class="notif-card" class:unread={!item.seen} oncontextmenu={(event) => cardMenu(event, item)}>
						<a class="notif-link" href={item.href || '/browse'} onclick={() => void noticeRead(item.id)}>
							{#if item.poster}
								<img src={item.poster} alt="" loading="lazy" />
							{/if}
							<div class="notif-info">
								<span class="notif-who">
									<strong data-no-translate>{item.from.name}</strong>
									{noticeSays(item)}
								</span>
								{#if item.kind === 'friend'}
									<span class="notif-title">Accept or decline</span>
								{:else}
									<span class="notif-title" data-no-translate={item.title ? '' : undefined}>{item.title || 'a title'}</span>
								{/if}
								{#if item.note}
									<span class="notif-note" data-no-translate>“{item.note}”</span>
								{/if}
							</div>
						</a>
						<button type="button" class="notif-x" aria-label="Clear" title="Clear" onclick={() => void noticeClear(item.id)}>
							<Icon name="x" size={14} />
						</button>
					</div>
				{/each}
			</div>
		</ScrollArrows>
	</section>
{/if}

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.notif-strip { margin: 28px 0 0; }
	.notif-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
	.notif-head h2 { margin: 0; font-family: var(--display); font-size: 1.5rem; display: inline-flex; align-items: center; gap: 8px; }
	.notif-actions { display: flex; align-items: center; gap: 14px; }
	.notif-problem { margin: 0 0 8px; color: var(--danger); font-size: var(--text-xs); }
	.badge {
		font-size: var(--text-2xs);
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
	}
	.clear-btn {
		border: 0;
		background: none;
		padding: 0;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.clear-btn:hover { color: var(--accent); }
	.notif-row {
		display: flex;
		gap: 12px;
		overflow-x: auto;
		padding-bottom: 4px;
		scrollbar-width: none;
	}
	.notif-row::-webkit-scrollbar { display: none; }
	.notif-card {
		position: relative;
		flex: 0 0 270px;
		border-radius: 12px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		transition: border-color 0.15s ease;
	}
	.notif-card.unread { border-color: color-mix(in srgb, var(--accent) 55%, var(--rule)); }
	.notif-card:hover { border-color: var(--accent); }
	.notif-link {
		display: flex;
		gap: 10px;
		padding: 10px 30px 10px 10px;
		color: inherit;
		text-decoration: none;
	}
	.notif-link img { width: 42px; height: 62px; object-fit: cover; border-radius: 6px; flex: 0 0 42px; }
	.notif-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.notif-who { font-size: var(--text-xs); color: var(--ink-soft); }
	.notif-title { font-weight: 600; font-size: var(--text-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.notif-note { font-size: var(--text-xs); color: var(--ink-faint); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.notif-x {
		position: absolute;
		top: 5px;
		right: 5px;
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}
	.notif-x:hover { color: var(--ink); background: var(--surface-2); }
</style>
