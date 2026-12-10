<script lang="ts">
	import { onMount } from 'svelte';

	interface NotificationItem {
		id: number;
		kind: 'recommend' | 'reply' | string;
		title: string;
		poster: string | null;
		href: string;
		note: string;
		at: number;
		seen: boolean;
		from: { id: string; name: string; avatar: number };
	}

	let items = $state<NotificationItem[]>([]);
	let unread = $state(0);

	onMount(async () => {
		try {
			const res = await fetch('/api/notifications');
			if (res.ok) {
				const data = (await res.json()) as { items?: NotificationItem[]; unread?: number };
				items = (data.items ?? []).slice(0, 8);
				unread = data.unread ?? 0;
			}
		} catch {}
	});

	async function markRead(id?: number) {
		if (id) {
			items = items.map((i) => (i.id === id ? { ...i, seen: true } : i));
			unread = items.filter((i) => !i.seen).length;
		} else {
			items = items.map((i) => ({ ...i, seen: true }));
			unread = 0;
		}
		await fetch('/api/notifications', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(id ? { id } : {})
		}).catch(() => {});
	}
</script>

{#if items.length}
	<section class="notif-strip" aria-label="Friend recommendations and replies">
		<div class="notif-head">
			<h2>
				From friends & replies
				{#if unread > 0}<span class="badge">{unread}</span>{/if}
			</h2>
			{#if unread > 0}
				<button type="button" class="clear-btn" onclick={() => void markRead()}>Mark all read</button>
			{/if}
		</div>
		<div class="notif-row">
			{#each items as item (item.id)}
				<a class="notif-card" class:unread={!item.seen} href={item.href || '/browse'} onclick={() => void markRead(item.id)}>
					{#if item.poster}
						<img src={item.poster} alt="" loading="lazy" />
					{/if}
					<div class="notif-info">
						<span class="notif-who">
							<strong>{item.from.name}</strong>
							{item.kind === 'recommend' ? 'recommended' : 'replied on'}
						</span>
						<span class="notif-title">{item.title || 'a title'}</span>
						{#if item.note}
							<span class="notif-note">“{item.note}”</span>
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
	.notif-head h2 { margin: 0; font-size: 1.05rem; display: inline-flex; align-items: center; gap: 8px; }
	.badge {
		font-size: 0.72rem;
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--accent);
		color: #fff;
		font-weight: 700;
	}
	.clear-btn {
		border: 0;
		background: none;
		color: var(--ink-soft);
		font-size: 0.8rem;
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
	.notif-who { font-size: 0.78rem; color: var(--ink-soft); }
	.notif-title { font-weight: 600; font-size: 0.88rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.notif-note { font-size: 0.78rem; color: var(--ink-faint); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
