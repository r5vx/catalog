<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import { wording } from '$lib/altText';
	import { chat, sendMessage, markRead, inviteRoom, type Message } from '$lib/chat.svelte';
	import { together } from '$lib/watchTogether.svelte';
	import { enterRoom } from '$lib/friendLinks';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { clock, shortDay } from '$lib/dates';

	/**
	 * Whispers with each friend (owner, 2026-11-15: "a messages page so you can view your whispers
	 * or send a message from there"): friends down the side, newest conversation first with what's
	 * unread, and the conversation with the one picked. New whispers come in by themselves
	 * (src/lib/chat.svelte.ts). The same whispers show in the corner wherever you are.
	 */
	const t = (text: string) => wording(page.data.altMode, text);

	type Thread = { id: string; name: string; avatar: number; unread: number; last: { text: string; at: number; mine: boolean } | null };

	let threads = $state<Thread[]>([]);
	let loaded = $state(false);
	let online = $state(true);
	/** The friends server didn't answer. */
	let away = $state(false);
	/** The conversation as the server had it, and whose it is. */
	let messages = $state<Message[]>([]);
	let messagesWith = $state('');
	let more = $state(false);
	let loadingOlder = $state(false);
	let typed = $state('');
	/** Each conversation keeps its own unsent text. */
	const drafts: Record<string, string> = {};
	let draftFor = '';
	let problem = $state('');
	let listEl = $state<HTMLUListElement | null>(null);
	let inputEl = $state<HTMLInputElement | null>(null);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	const withId = $derived(page.url.searchParams.get('with') ?? '');
	const picked = $derived(threads.find((one) => one.id === withId) ?? null);
	/** With what came or was sent since, here or from the corner's box. */
	const lines = $derived.by(() => {
		const since = chat.whispers.filter((one) => (one.from === withId || one.to === withId) && !messages.some((known) => known.id === one.id));
		return [...messages, ...since].sort((a, b) => a.id - b.id);
	});

	/** The friends server didn't answer (an answer below 500 is its own, "Not a friend" say). */
	const silent = (response: Response | null) => !response || response.status >= 500;

	async function loadThreads() {
		const response = await fetch('/api/online/c/messages/threads').catch(() => null);
		const answer = await response?.json().catch(() => null);
		online = !/isn't online/.test(answer?.error ?? '');
		away = online && silent(response);
		loaded = true;
		if (!response?.ok) return;
		threads = answer.threads ?? [];
		chat.unread = answer.unread ?? chat.unread;
	}

	async function loadConversation(id: string, before = 0) {
		if (!id) return;
		const response = await fetch(`/api/online/c/messages/with/${id}${before ? `?before=${before}` : ''}`).catch(() => null);
		const answer = response?.ok ? await response.json().catch(() => null) : null;
		if (id !== withId) return;
		away = online && silent(response);
		if (!answer) return;
		const below = listEl ? listEl.scrollHeight - listEl.scrollTop : 0;
		messages = before ? [...answer.messages, ...messages] : answer.messages;
		messagesWith = id;
		more = answer.more;
		await tick();
		// (Older ones go above what's being read, which stays where it is.)
		if (listEl) listEl.scrollTop = before ? listEl.scrollHeight - below : listEl.scrollHeight;
		if (!before) await readAll();
	}

	/** Everything the friend said is read. */
	async function readAll() {
		const id = withId;
		const newest = lines.findLast((one) => one.from === id);
		if (!newest) return;
		await markRead(id, newest.id);
		threads = threads.map((one) => (one.id === id ? { ...one, unread: 0 } : one));
	}

	onMount(() => {
		void loadThreads();
	});

	// Not reached: asked again until it is.
	$effect(() => {
		if (!away) return;
		const timer = setInterval(() => {
			if (document.hidden) return;
			void loadThreads();
			if (messagesWith !== withId) void loadConversation(withId);
		}, 10_000);
		return () => clearInterval(timer);
	});

	// The friend picked: their conversation.
	$effect(() => {
		const id = withId;
		untrack(() => {
			if (draftFor) drafts[draftFor] = typed;
			typed = drafts[id] ?? '';
			draftFor = id;
			problem = '';
			messages = [];
			messagesWith = '';
			more = false;
			void loadConversation(id);
		});
		void tick().then(() => inputEl?.focus());
	});

	// A whisper came (the corner heard it): the list, and it's read when it's theirs.
	let heard = chat.heard;
	$effect(() => {
		if (chat.heard === heard) return;
		heard = chat.heard;
		untrack(async () => {
			if (withId && chat.whispers.at(-1)?.from === withId) await readAll();
			await loadThreads();
		});
	});

	// The newest line stays in sight, unless older ones are being read.
	let atEnd = true;
	$effect.pre(() => {
		void lines.length;
		if (listEl) atEnd = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 60;
	});
	$effect(() => {
		void lines.length;
		if (listEl && atEnd) listEl.scrollTop = listEl.scrollHeight;
	});

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (!typed.trim() || !withId) return;
		const id = withId;
		const text = typed;
		const sent = await sendMessage(text, { friend: id });
		if (!sent) {
			if (withId === id) problem = t("Couldn't send it");
			return;
		}
		threads = threads
			.map((one) => (one.id === id ? { ...one, last: { text: sent.text, at: sent.at, mine: true } } : one))
			.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
		if (withId !== id) {
			if (drafts[id] === text) delete drafts[id];
			return;
		}
		problem = '';
		if (typed === text) typed = '';
		await tick();
		if (listEl) listEl.scrollTop = listEl.scrollHeight;
	}

	async function older() {
		if (loadingOlder || !messages[0]?.id) return;
		loadingOlder = true;
		try { await loadConversation(withId, messages[0].id); } finally { loadingOlder = false; }
	}

	function when(at: number): string {
		const date = new Date(at);
		const today = new Date().toDateString() === date.toDateString();
		return today ? clock(date) : shortDay(date);
	}

	async function markThreadRead(thread: Thread) {
		await markRead(thread.id);
		threads = threads.map((one) => (one.id === thread.id ? { ...one, unread: 0 } : one));
	}

	function threadMenu(event: MouseEvent, thread: Thread) {
		menuItems = [
			{ label: t(`Open ${thread.name}'s conversation`), run: () => void goto(`/messages?with=${thread.id}`, { replaceState: true, noScroll: true, keepFocus: true }) },
			...(thread.unread ? [{ label: t('Mark read'), run: () => void markThreadRead(thread) } as MenuItem] : [])
		];
		at = menuAt(event, menuItems.length);
	}
</script>

<svelte:head><title>Messages · Catalog</title></svelte:head>

<BackBar href="/?cat=friends" label="Friends" />

<h1>{t('Messages')}</h1>

{#if !online}
	<p class="faint">{t('Messages need Catalog online:')} <a href="/settings/online">{t('Settings')} → Online</a>.</p>
{:else if away && !threads.length}
	<p class="msg bad">{t("The server couldn't be reached")}</p>
{:else if loaded && !threads.length}
	<p><a href="/?cat=friends">{t('No friends yet. Add one from the Friends page.')}</a></p>
{:else}
	<div class="messages" class:picked={Boolean(withId)}>
		<ul class="threads">
			{#each threads as thread (thread.id)}
				<li oncontextmenu={(event) => threadMenu(event, thread)}>
					<button type="button" class:on={thread.id === withId} onclick={() => goto(`/messages?with=${thread.id}`, { replaceState: true, noScroll: true, keepFocus: true })}>
						<Avatar id={thread.id} name={thread.name} rev={thread.avatar} size={36} />
						<span class="about">
							<span class="name" data-no-translate>{thread.name}</span>
							<span class="last faint">{#if thread.last}{#if thread.last.mine}<span>{t('You')}:</span>&nbsp;{/if}<span data-no-translate>{thread.last.text}</span>{:else}{t('Say hello')}{/if}</span>
						</span>
						{#if thread.unread}<span class="badge">{thread.unread}</span>{:else if thread.last}<span class="faint small">{when(thread.last.at)}</span>{/if}
					</button>
				</li>
			{/each}
		</ul>

		<section class="talk">
			{#if picked}
				<header>
					<Avatar id={picked.id} name={picked.name} rev={picked.avatar} size={32} />
					<a class="name" href="/friends/{picked.id}" data-no-translate>{picked.name}</a>
					<button type="button" class="btn small-btn back" onclick={() => goto('/messages', { replaceState: true })}>{t('All messages')}</button>
				</header>
				<ul class="lines" bind:this={listEl}>
					{#if more}<li class="older"><button type="button" class="link" disabled={loadingOlder} onclick={older}>{t('Older messages')}</button></li>{/if}
					{#each lines as message (message.id)}
						<!-- Their invite to watch together: Join beside it. -->
						{@const code = message.from === picked.id ? inviteRoom(message.text) : null}
						<li class:mine={message.from !== picked.id}>
							<span class="bubble" data-plain>{message.text}</span>
							{#if code}
								<button type="button" class="btn small-btn" onclick={() => enterRoom(code)} disabled={together.code === code}>{together.code === code ? t('In this room') : t('Join')}</button>
							{/if}
							<span class="faint small">{when(message.at)}</span>
						</li>
					{:else}
						{#if messagesWith === withId}<li class="faint">{t('Nothing yet. Whispers also show in the corner of their screen, even while they watch.')}</li>{/if}
					{/each}
				</ul>
				<form onsubmit={send}>
					<input bind:this={inputEl} bind:value={typed} type="text" maxlength="500" autocomplete="off" placeholder="{t('Message')} {picked.name}" aria-label="Message" />
					<button type="submit" class="btn btn-primary" disabled={!typed.trim()}>{t('Send')}</button>
				</form>
				{#if problem || away}<p class="msg bad">{problem || t("The server couldn't be reached")}</p>{/if}
			{:else}
				<p class="faint pick">{t('Pick a friend to see your messages with them.')}</p>
			{/if}
		</section>
	</div>
{/if}

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	h1 {
		margin: 8px 0 16px;
	}

	.messages {
		display: grid;
		grid-template-columns: minmax(220px, 300px) 1fr;
		gap: 16px;
		min-height: 420px;
		margin-bottom: 40px;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.threads {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.threads button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 8px 10px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.threads button:hover {
		background: var(--surface);
	}

	.threads button.on {
		border-color: var(--rule);
		background: var(--surface);
	}

	.about {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}

	.name {
		font-weight: 600;
	}

	.last {
		font-size: var(--text-sm);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.badge {
		min-width: 20px;
		padding: 0 6px;
		border-radius: 10px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-2xs);
		font-weight: 700;
		line-height: 20px;
		text-align: center;
	}

	.talk {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		min-width: 0;
	}

	.talk header {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.talk header .name {
		color: var(--ink);
		text-decoration: none;
	}

	.back {
		display: none;
		margin-left: auto;
	}

	.lines {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 8px;
		max-height: 60vh;
		min-height: 260px;
		overflow-y: auto;
		padding: 6px 2px;
	}

	.lines li {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
	}

	.lines li.mine {
		align-items: flex-end;
	}

	.bubble {
		max-width: min(520px, 85%);
		padding: 7px 12px;
		border-radius: 14px;
		background: var(--sunk);
		overflow-wrap: anywhere;
	}

	.mine .bubble {
		background: var(--accent);
		color: var(--accent-ink);
	}

	.older {
		align-items: center !important;
	}

	form {
		display: flex;
		gap: 8px;
	}

	form input {
		flex: 1;
		min-width: 0;
	}

	.pick {
		margin: auto;
	}

	.small {
		font-size: var(--text-xs);
	}

	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
		text-decoration: underline;
	}

	/* A phone: the list, or one conversation, not both. */
	@media (max-width: 720px) {
		.messages {
			grid-template-columns: 1fr;
		}

		.messages.picked .threads,
		.messages:not(.picked) .talk {
			display: none;
		}

		.back {
			display: inline-flex;
		}
	}
</style>
