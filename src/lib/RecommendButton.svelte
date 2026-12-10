<script lang="ts">
	import Avatar from '$lib/Avatar.svelte';

	let {
		tkey,
		title,
		href,
		poster = null
	}: {
		tkey: string;
		title: string;
		href: string;
		poster?: string | null;
	} = $props();

	interface FriendRow {
		id: string;
		name: string;
		avatar?: number;
	}

	let open = $state(false);
	let wrapEl = $state<HTMLSpanElement | undefined>(undefined);
	let friends = $state<FriendRow[]>([]);
	let loading = $state(false);
	let loaded = $state(false);
	let note = $state('');
	let sentTo = $state<Record<string, boolean>>({});
	let status = $state('');

	$effect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (wrapEl && !wrapEl.contains(e.target as Node)) open = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') open = false;
		};
		window.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey);
		};
	});

	async function toggle() {
		open = !open;
		status = '';
		if (open && !loaded) {
			loading = true;
			try {
				const res = await fetch('/api/recommendations');
				if (res.ok) {
					const data = (await res.json()) as { friends?: FriendRow[] };
					friends = data.friends ?? [];
				}
			} catch {}
			loaded = true;
			loading = false;
		}
	}

	async function send(friend: FriendRow) {
		status = '';
		try {
			const res = await fetch('/api/recommendations', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ to: friend.id, tkey, title, poster, href, note: note.trim() })
			});
			if (res.ok) {
				sentTo = { ...sentTo, [friend.id]: true };
				status = `Sent to ${friend.name}!`;
			} else {
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				status = err.error || 'Could not send recommendation';
			}
		} catch {
			status = 'Could not send recommendation';
		}
	}
</script>

<span class="rec-wrap" bind:this={wrapEl}>
	<button type="button" class="rec-btn" onclick={() => void toggle()} title="Recommend to a friend" aria-label="Recommend to a friend">
		<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M22 2 11 13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
		</svg>
		<span>Recommend</span>
	</button>

	{#if open}
		<div class="rec-pop" role="dialog" aria-label="Recommend to a friend">
			<div class="rec-head">
				<strong>Recommend to a friend</strong>
				<button type="button" class="rec-x" onclick={() => (open = false)} aria-label="Close">×</button>
			</div>
			<input type="text" class="rec-note" maxlength="200" placeholder="Add a short note (optional)…" bind:value={note} />
			{#if loading}
				<p class="rec-msg">Loading friends…</p>
			{:else if !friends.length}
				<p class="rec-msg">Connect Catalog Online & add friends to send recommendations.</p>
			{:else}
				<ul class="rec-list">
					{#each friends as f (f.id)}
						<li>
							<span class="rec-who">
								<Avatar id={f.id} name={f.name} rev={f.avatar ?? 0} size={24} />
								<span>{f.name}</span>
							</span>
							<button type="button" class="rec-send" disabled={Boolean(sentTo[f.id])} onclick={() => void send(f)}>
								{sentTo[f.id] ? 'Sent ✓' : 'Send'}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			{#if status}<p class="rec-status">{status}</p>{/if}
		</div>
	{/if}
</span>

<style>
	.rec-wrap { position: relative; display: inline-flex; align-items: center; }
	.rec-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 5px 10px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
		opacity: 0.84;
		transition: opacity 0.14s, color 0.14s, border-color 0.14s;
	}
	.rec-btn:hover {
		opacity: 1;
		color: var(--ink);
		border-color: var(--line-strong, var(--accent));
	}
	.rec-pop {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		z-index: 40;
		width: 280px;
		padding: 12px;
		border-radius: 12px;
		background: var(--surface);
		border: 1px solid var(--rule);
		box-shadow: 0 14px 36px rgba(0, 0, 0, 0.4);
		color: var(--ink);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.rec-head { display: flex; justify-content: space-between; align-items: center; font-size: 0.88rem; }
	.rec-x { border: 0; background: none; color: var(--ink-soft); font-size: 1.2rem; cursor: pointer; }
	.rec-note {
		width: 100%;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid var(--rule);
		background: var(--paper);
		color: var(--ink);
		font: inherit;
		font-size: 0.82rem;
	}
	.rec-list { list-style: none; margin: 0; padding: 0; max-height: 200px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
	.rec-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 0.85rem; }
	.rec-who { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
	.rec-send {
		border: 1px solid var(--rule);
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
		padding: 4px 10px;
		border-radius: 999px;
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
	}
	.rec-send:disabled { opacity: 0.6; cursor: default; }
	.rec-msg, .rec-status { margin: 0; font-size: 0.8rem; color: var(--ink-soft); }
	.rec-status { color: var(--accent); }
</style>
