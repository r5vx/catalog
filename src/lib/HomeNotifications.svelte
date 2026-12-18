<!-- What friends sent you (src/lib/notices.svelte.ts): titles they recommend, their lists, and replies to your comments. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { lookForNotices, noticeRead, notices, noticeSays } from '$lib/notices.svelte';

	// (Quiet: they show right here, so not in the corner as well.)
	onMount(() => void lookForNotices(true));
</script>

{#if notices.items.length}
	<section class="notif-strip" aria-label="Friend recommendations and replies">
		<div class="notif-head">
			<h2>
				From friends & replies
				{#if notices.unread > 0}<span class="badge">{notices.unread}</span>{/if}
			</h2>
			{#if notices.unread > 0}
				<button type="button" class="clear-btn" onclick={() => void noticeRead()}>Mark all read</button>
			{/if}
		</div>
		<div class="notif-row">
			{#each notices.items as item (item.id)}
				<a class="notif-card" class:unread={!item.seen} href={item.href || '/browse'} onclick={() => void noticeRead(item.id)}>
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
			{/each}
		</div>
	</section>
{/if}

<style>
	.notif-strip { margin: 0 0 24px; }
	.notif-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
	.notif-head h2 { margin: 0; font-size: var(--text-lg); display: inline-flex; align-items: center; gap: 8px; }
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
		color: var(--ink-soft);
		font-size: var(--text-xs);
		cursor: pointer;
	}
	.clear-btn:hover { color: var(--accent); }
	.notif-row {
		display: flex;
		gap: 12px;
		overflow-x: auto;
		padding-bottom: 4px;
		scrollbar-width: thin;
	}
	.notif-card {
		flex: 0 0 270px;
		display: flex;
		gap: 10px;
		padding: 10px;
		border-radius: 12px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		text-decoration: none;
		transition: border-color 0.15s ease;
	}
	.notif-card.unread { border-color: color-mix(in srgb, var(--accent) 55%, var(--rule)); }
	.notif-card:hover { border-color: var(--accent); }
	.notif-card img { width: 42px; height: 62px; object-fit: cover; border-radius: 6px; flex: 0 0 42px; }
	.notif-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.notif-who { font-size: var(--text-xs); color: var(--ink-soft); }
	.notif-title { font-weight: 600; font-size: var(--text-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.notif-note { font-size: var(--text-xs); color: var(--ink-faint); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
