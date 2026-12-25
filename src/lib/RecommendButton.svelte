<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import Avatar from '$lib/Avatar.svelte';
	import { fitOnScreen } from '$lib/fitOnScreen';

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

	/** Begins again when the page goes on to another title: this button stays ("Sent" did too, and that friend couldn't be sent this one). */
	const anew = <T,>(start: T): T => (void tkey, start);
	let open = $derived(anew(false));
	let note = $derived(anew(''));
	let sentTo = $derived(anew<Record<string, boolean>>({}));
	let status = $derived(anew(''));
	let wrapEl = $state<HTMLSpanElement | undefined>(undefined);
	/** Null until they've been asked for. */
	let friends = $state<FriendRow[] | null>(null);
	/** Why there's nobody to send it to. */
	let problem = $state('');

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
		if (!open) return;
		const answer = await fetch('/api/recommend')
			.then((response) => (response.ok ? (response.json() as Promise<{ friends: FriendRow[] | null; problem?: string }>) : null))
			.catch(() => null);
		// (Those from the last time stay when they can't be asked for now.)
		friends = answer?.friends ?? friends;
		problem = answer ? (answer.problem ?? '') : "Couldn't load.";
	}

	async function send(friend: FriendRow) {
		const about = tkey;
		status = '';
		try {
			const res = await fetch('/api/recommend', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ to: friend.id, tkey, title, poster, href, note: note.trim() })
			});
			if (about !== tkey) return;
			if (res.ok) {
				sentTo = { ...sentTo, [friend.id]: true };
				status = `Sent to ${friend.name}!`;
			} else {
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				status = err.error || "Couldn't send the recommendation.";
			}
		} catch {
			status = "Couldn't send the recommendation.";
		}
	}
</script>

<span class="rec-wrap" bind:this={wrapEl}>
	<button type="button" class="title-action" class:active={open} onclick={() => void toggle()} title="Recommend to a friend" aria-label="Recommend to a friend">
		<Icon name="send" />
		<span>Recommend</span>
	</button>

	{#if open}
		<div class="rec-pop" role="dialog" aria-label="Recommend to a friend" use:fitOnScreen>
			<div class="rec-head">
				<strong>Recommend to a friend</strong>
				<button type="button" class="rec-x" onclick={() => (open = false)} aria-label="Close"><Icon name="x" size={14} /></button>
			</div>
			<input type="text" class="rec-note" maxlength="200" placeholder="Add a short note (optional)…" bind:value={note} />
			{#if !friends?.length}
				{#if /isn't online/.test(problem)}
					<p class="rec-msg"><a href="/settings/online">Connect Catalog Online & add friends to send recommendations.</a></p>
				{:else if problem}
					<p class="rec-msg">{problem}</p>
				{:else if friends}
					<p class="rec-msg"><a href="/?cat=friends">No friends yet. Add one from the Friends page.</a></p>
				{:else}
					<p class="rec-msg">Loading friends…</p>
				{/if}
			{:else}
				<ul class="rec-list">
					{#each friends as f (f.id)}
						<li>
							<span class="rec-who">
								<Avatar id={f.id} name={f.name} rev={f.avatar ?? 0} size={24} />
								<span data-no-translate>{f.name}</span>
							</span>
							<button type="button" class="rec-send" disabled={Boolean(sentTo[f.id])} onclick={() => void send(f)}>
								{#if sentTo[f.id]}<Icon name="check" size="1em" inline /> Sent{:else}Send{/if}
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
	.rec-head { display: flex; justify-content: space-between; align-items: center; font-size: var(--text-sm); }
	.rec-x { border: 0; background: none; color: var(--ink-soft); font-size: var(--text-lg); cursor: pointer; }
	.rec-note {
		width: 100%;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid var(--rule);
		background: var(--paper);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
	}
	.rec-list { list-style: none; margin: 0; padding: 0; max-height: 200px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
	.rec-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--text-sm); }
	.rec-who { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
	.rec-send {
		border: 1px solid var(--rule);
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
		padding: 4px 10px;
		border-radius: 999px;
		font-size: var(--text-xs);
		font-weight: 600;
		cursor: pointer;
	}
	.rec-send:disabled { opacity: 0.6; cursor: default; }
	.rec-msg, .rec-status { margin: 0; font-size: var(--text-xs); color: var(--ink-soft); }
	.rec-status { color: var(--accent); }
</style>
