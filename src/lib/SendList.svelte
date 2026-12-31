<!--
	Sending one of your lists to friends: pick who, add a note, and it's on their Home (and in the
	corner of their screen) a moment later. Only they can open it, unless every friend can see it,
	which is the switch at the bottom. They always see the list as it is now.
-->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { onMount } from 'svelte';
	import Avatar from '$lib/Avatar.svelte';
	import Switch from '$lib/Switch.svelte';

	let {
		list,
		onclose,
		onshare
	}: {
		list: { id: string; name: string; count: number; shared?: boolean };
		onclose: () => void;
		/** Every friend can see it, or not any more. */
		onshare: (shared: boolean) => void;
	} = $props();

	type Friend = { id: string; name: string; avatar: number; sentAt: number | null };

	let friends = $state<Friend[] | null>(null);
	let online = $state(true);
	/** The online server can send lists. */
	let ready = $state(true);
	let picked = $state<string[]>([]);
	let note = $state('');
	let sending = $state(false);
	/** The friend whose "Take back" is still on its way. */
	let taking = $state<string | null>(null);
	let said = $state('');
	let problem = $state('');
	let box = $state<HTMLElement | null>(null);

	const FAILED = "That couldn't be sent. Try again in a moment.";

	onMount(async () => {
		const response = await fetch(`/api/lists/${list.id}/send`).catch(() => null);
		const answer = await response?.json().catch(() => null);
		if (!response?.ok || !answer) {
			problem = answer?.error ?? "The server couldn't be reached";
			friends = [];
			return;
		}
		online = answer.online;
		ready = answer.ready;
		friends = answer.friends;
	});

	const call = (method: string, body: unknown) =>
		fetch(`/api/lists/${list.id}/send`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
			.then(async (r) => ({ ok: r.ok, answer: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, answer: null }));

	function pick(friend: Friend) {
		said = '';
		picked = picked.includes(friend.id) ? picked.filter((id) => id !== friend.id) : [...picked, friend.id];
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (!picked.length || sending) return;
		sending = true;
		said = problem = '';
		const { ok, answer } = await call('POST', { to: picked, note });
		sending = false;
		if (!ok) {
			problem = answer?.error ?? FAILED;
			return;
		}
		const reached = new Set<string>(answer.sent);
		friends = (friends ?? []).map((f) => (reached.has(f.id) ? { ...f, sentAt: Date.now() } : f));
		const missed = picked.filter((id) => !reached.has(id));
		// (The day's limit can stop it halfway: who's left stays picked.)
		if (missed.length) problem = "That's enough for today";
		else said = 'Sent';
		picked = missed;
		note = '';
	}

	async function takeBack(friend: Friend) {
		if (taking) return;
		said = problem = '';
		taking = friend.id;
		const { ok, answer } = await call('DELETE', { friend: friend.id });
		taking = null;
		if (ok) friends = (friends ?? []).map((f) => (f.id === friend.id ? { ...f, sentAt: null } : f));
		else problem = answer?.error ?? FAILED;
	}

	// The box takes the keyboard while it's open, and gives it back after.
	function holdFocus(node: HTMLElement) {
		const before = document.activeElement;
		node.focus();
		return {
			destroy() {
				if (before instanceof HTMLElement && before.isConnected) before.focus();
			}
		};
	}

	function onKey(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			onclose();
		}
		if (event.key !== 'Tab' || !box) return;
		// Tab stays inside the box.
		const all = [...box.querySelectorAll<HTMLElement>('input, a[href], button:not(:disabled)')];
		const active = document.activeElement as HTMLElement;
		const last = event.shiftKey ? all[0] : all[all.length - 1];
		if (active === last || active === box || !box.contains(active)) {
			event.preventDefault();
			(event.shiftKey ? all[all.length - 1] : all[0])?.focus();
		}
	}
</script>

<svelte:window onkeydown={onKey} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="send-backdrop" onclick={onclose}></div>
<div class="send" role="dialog" aria-modal="true" aria-label="Send to friends" tabindex="-1" bind:this={box} use:holdFocus>
	<header>
		<div>
			<h2>Send to friends</h2>
			<p class="send-what" data-no-translate>{list.name}</p>
		</div>
		<button type="button" class="send-close" aria-label="Close" onclick={onclose}>
			<Icon name="x" size={16} strokeWidth={2.6} />
		</button>
	</header>

	{#if !online}
		<p class="send-note">Friends see it once this Catalog is online: <a href="/settings/online">Settings → Online</a>.</p>
	{:else if !list.count}
		<p class="send-note">Add a title to it first.</p>
	{:else if !ready}
		<p class="send-note">Catalog Online can't send lists yet.</p>
	{:else if friends === null}
		<ul class="send-friends" aria-hidden="true">
			{#each Array(3) as _, i (i)}<li class="send-ghost"></li>{/each}
		</ul>
	{:else if !friends.length && !problem}
		<p class="send-note">Add a friend first: <a href="/?cat=friends">Friends</a>.</p>
	{:else if friends.length}
		<form onsubmit={send}>
			<ul class="send-friends">
				{#each friends as friend (friend.id)}
					{@const on = picked.includes(friend.id)}
					<li>
						<button type="button" class="send-friend" class:on aria-pressed={on} onclick={() => pick(friend)}>
							<Avatar id={friend.id} name={friend.name} rev={friend.avatar} size={34} />
							<span class="send-name" data-no-translate>{friend.name}</span>
							<span class="send-tick" aria-hidden="true">{#if on}<Icon name="check" size={12} strokeWidth={3.4} />{/if}</span>
						</button>
						{#if friend.sentAt}
							<span class="send-has">Has it</span>
							<button type="button" class="send-back" disabled={taking !== null} onclick={() => takeBack(friend)}>Take back</button>
						{/if}
					</li>
				{/each}
			</ul>
			<div class="send-row">
				<input type="text" maxlength="200" placeholder="Add a short note (optional)…" aria-label="Add a short note (optional)…" bind:value={note} />
				<button type="submit" class="btn btn-primary" disabled={!picked.length || sending}>
					{sending ? 'Sending…' : 'Send'}{#if picked.length > 1 && !sending}<span class="tabular">{picked.length}</span>{/if}
				</button>
			</div>
		</form>
	{/if}
	{#if problem}<p class="send-note bad" role="alert">{problem}</p>{/if}
	{#if said}<p class="send-note good" role="status"><Icon name="check" size="1em" inline /> {said}</p>{/if}

	{#if online}
		<div class="send-all">
			<Switch on={list.shared ?? false} text="Every friend can see it" hint="On your profile and their Watch list page" onchange={onshare} />
		</div>
	{/if}
</div>

<style>
	.send-backdrop {
		position: fixed;
		inset: 0;
		z-index: 1000;
		background: rgb(0 0 0 / 55%);
	}

	.send {
		position: fixed;
		z-index: 1001;
		left: 50%;
		top: 50%;
		translate: -50% -50%;
		box-sizing: border-box;
		width: min(460px, calc(100vw - 32px));
		max-height: calc(100vh - 32px);
		overflow-y: auto;
		padding: 22px 24px 20px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: calc(var(--radius) + 6px);
		box-shadow: var(--shadow), 0 20px 50px -20px rgb(0 0 0 / 60%);
	}
	.send:focus {
		outline: none;
	}

	header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 14px;
	}
	header > div {
		min-width: 0;
	}
	h2 {
		font-size: var(--text-xl);
	}
	p {
		margin: 0;
	}
	.send-what {
		margin-top: 3px;
		font-size: var(--text-md);
		color: var(--ink-soft);
		overflow-wrap: anywhere;
	}

	.send-close {
		flex: none;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		margin: -4px -8px 0 0;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--ink-soft);
		cursor: pointer;
	}
	.send-close:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.send-friends {
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-height: min(336px, 42vh);
		margin: 0 -10px;
		padding: 0;
		overflow-y: auto;
	}
	.send-friends li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding-right: 10px;
		border-radius: var(--radius);
	}
	.send-friends li:hover {
		background: var(--surface-2);
	}
	.send-ghost {
		height: 50px;
		background: var(--surface-2);
		opacity: 0.5;
	}

	.send-friend {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 0 8px 10px;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.send-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.send-tick {
		order: -1;
		flex: none;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		box-sizing: border-box;
		border: 2px solid var(--rule-firm);
		border-radius: 50%;
	}
	.on .send-tick {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	.send-tick :global(svg) {
		width: 12px;
		height: 12px;
		stroke-width: 3.4;
	}

	.send-has {
		font-size: var(--text-xs);
		color: var(--good);
		font-weight: 600;
	}
	.send-back {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: var(--text-xs);
		color: var(--ink-faint);
		cursor: pointer;
	}
	.send-back:hover {
		color: var(--ink);
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.send-row {
		display: flex;
		gap: 8px;
		margin-top: 12px;
	}
	.send-row input {
		flex: 1;
		min-width: 0;
	}
	.send-row .btn:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.send-note {
		font-size: var(--text-md);
		color: var(--ink-soft);
	}
	form + .send-note {
		margin-top: 10px;
	}
	.send-note a {
		color: var(--accent);
	}
	.send-note.bad {
		color: var(--warn);
	}
	.send-note.good {
		color: var(--good);
		font-weight: 600;
	}

	.send-all {
		margin-top: 16px;
		padding-top: 16px;
		border-top: 1px solid var(--rule);
	}
</style>
