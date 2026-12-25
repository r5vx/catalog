<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import { askOnce } from '$lib/askOnce';
	import { isHelperPage } from '$lib/helperPages';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { chat, startChat, sendMessage, openChat, markRead, chatNoticeClick, setChatQuiet, inviteRoom, type Message } from '$lib/chat.svelte';
	import { together, inCompany, leaveRoom, rejoinKeptRoom, type RoomState } from '$lib/watchTogether.svelte';
	import { enterRoom, watchHref, wantToWatch } from '$lib/friendLinks';
	import { noticeRead, notices, noticeSays, type Notice } from '$lib/notices.svelte';
	import { isTv } from '$lib/tv';
	import { save } from '$lib/save.svelte';

	/**
	 * The corner of the screen, bottom right, over every page and the player (moved into the
	 * full-screen player when it's full screen): new messages for a few seconds on a see-through
	 * background, the box to type one (Enter or a click on a message opens it, Escape or a click anywhere
	 * else closes it; solid, not see-through, since 2026-11-15), and the room's "Ann
	 * started Inception" with Join (owner, 2026-11-15: "a popup when someone in the group starts a
	 * movie").
	 */

	type Friend = { id: string; name: string; avatar: number };
	type Thread = { id: string; name: string; avatar: number; unread: number; last: { text: string; at: number; mine: boolean } | null };

	let friends = $state<Friend[]>([]);
	let friendsAskedAt = 0;
	/** Each friend's conversation and unread count (asked as the box opens), for the row of people. */
	let threads = $state<Thread[]>([]);
	let typed = $state('');
	let sending = $state(false);
	let problem = $state('');
	let inputEl = $state<HTMLInputElement | null>(null);
	let boxEl = $state<HTMLElement | null>(null);
	let buttonEl = $state<HTMLElement | null>(null);
	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	let autoJoin = $state(false);
	let tv = $state(false);
	/** An offer already answered (by what it was), so the same start isn't asked twice. */
	let answered = $state('');

	const onPlayer = $derived(page.url.pathname === '/watch');
	/** The mini player's window: it stays on the player. */
	const mini = $derived(onPlayer && page.url.searchParams.get('mini') === '1');
	const hidden = $derived(isHelperPage(page.url.pathname) || /^\/(tv|login|welcome)(\/|$)/.test(page.url.pathname));
	const offerKey = (state: RoomState) => `${state.title}|${state.season}|${state.episode}|${state.at}`;
	const offer = $derived(together.offer && offerKey(together.offer) !== answered ? together.offer : null);

	/**
	 * The people row at the top of the box (owner, 2026-11-18: pressing Tab through every friend to
	 * find a new message was annoying): who has unread whispers first, then the latest conversations.
	 */
	const people = $derived(
		[...threads]
			.filter((one) => one.unread || one.last)
			.sort((a, b) => (b.unread ? 1 : 0) - (a.unread ? 1 : 0) || (b.last?.at ?? 0) - (a.last?.at ?? 0))
			.slice(0, 6)
	);

	/** What pops up: not what they're reading already, in the conversation on the Messages page. */
	const reading = $derived(page.url.pathname === '/messages' ? page.url.searchParams.get('with') : null);
	const popped = $derived(chat.shown.filter((one) => one.room || one.from !== reading));

	/** No chat button with nobody to talk to (owner, 2026-11-18), inside the manga reader, or when turned off (default) in Settings → Online. */
	const showButton = $derived(chat.button && !page.url.searchParams.has('chapter') && (chat.friends !== 0 || inCompany()));

	onMount(() => {
		tv = isTv();
		void startChat();
		rejoinKeptRoom();
		// (A click on a whisper's Windows notice: the box, open to them.)
		chatNoticeClick((message) => void open({ id: message.from, name: message.name, avatar: message.avatar }));
		// The friends list opens with the same question at the same moment: one of them asks.
		askOnce('/api/online?light=1')
			.then((r) => (r.ok ? r.json() : null))
			.then((status) => (autoJoin = Boolean(status?.switches?.autoJoin)))
			.catch(() => {});
	});

	// Watching along with a friend, or "open it by itself" on: what the room starts opens at once.
	$effect(() => {
		const state = offer;
		if (state && (together.following || autoJoin)) void join(state);
	});

	// Do not disturb picked beside My profile: no message pop-ups.
	$effect(() => {
		setChatQuiet(page.data.onlineStatus === 'dnd');
	});

	// Online: whether there's anyone to talk to (the chat button waits for it).
	$effect(() => {
		if (chat.online) untrack(() => void loadFriends());
	});

	// Opened from anywhere (a friend's card, a profile's Whisper): the list of friends, and the cursor in the box.
	$effect(() => {
		if (!chat.open) return;
		untrack(() => {
			void loadFriends();
			void loadThreads();
		});
		void tick().then(() => inputEl?.focus());
	});

	// Another friend picked: what they said is read.
	$effect(() => {
		if (chat.to) untrack(() => void readAll());
	});

	// A whisper while the box is open: read when it's from them, else counted beside who sent it.
	$effect(() => {
		if (chat.heard) untrack(() => chat.open && void loadThreads());
	});

	// A click anywhere but the box (or its button) closes it (owner, 2026-11-15). What was typed stays.
	$effect(() => {
		if (!chat.open) return;
		const away = (event: PointerEvent) => {
			const target = event.target as Node | null;
			if (target && (boxEl?.contains(target) || buttonEl?.contains(target))) return;
			close();
		};
		document.addEventListener('pointerdown', away, true);
		return () => document.removeEventListener('pointerdown', away, true);
	});

	/** Friends, asked again at most every 5 minutes (so a friend added since shows up). */
	async function loadFriends() {
		if (Date.now() - friendsAskedAt < 5 * 60_000) return;
		friendsAskedAt = Date.now();
		const answer = await fetch('/api/online/c/friends')
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (!answer) {
			friendsAskedAt = 0;
			return;
		}
		friends = answer.friends ?? [];
		chat.friends = friends.length;
	}

	async function loadThreads() {
		const answer = await fetch('/api/online/c/messages/threads')
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (!answer) return;
		threads = answer.threads ?? [];
		if (typeof answer.unread === 'number') chat.unread = answer.unread;
		await readAll();
	}

	/** Everything the friend the box is open to said is read. */
	async function readAll() {
		const id = chat.to;
		if (!chat.open || !threads.find((one) => one.id === id)?.unread) return;
		threads = threads.map((one) => (one.id === id ? { ...one, unread: 0 } : one));
		await markRead(id);
	}

	const sender = (message: Message): Friend | 'room' => (message.room ? 'room' : { id: message.from, name: message.name, avatar: message.avatar });

	/**
	 * The box opens: to who sent the message in the corner, else to who sent the newest unread one, else to whom
	 * it was open last; the first time to the others in the room, whoever whispered last, or the first friend.
	 */
	async function open(to?: Friend | 'room') {
		const said = popped.at(-1);
		if (!to && said) to = sender(said);
		if (!to && chat.unread && !inCompany()) {
			await loadThreads();
			to = threads.filter((one) => one.unread).sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0))[0];
		}
		if (!to && (!chat.to || (chat.to === 'room' && !inCompany()))) {
			chat.to = '';
			const last = [...chat.whispers].reverse().find((one) => !one.mine);
			if (inCompany()) to = 'room';
			else if (last) to = sender(last);
			else {
				await loadFriends();
				to = friends[0];
			}
		}
		openChat(to);
		await tick();
		inputEl?.focus();
	}

	function close() {
		chat.open = false;
		problem = '';
		inputEl?.blur();
	}

	async function send(event: SubmitEvent) {
		event.preventDefault();
		if (!typed.trim() || sending) return;
		if (chat.to === 'room' && !together.code) {
			problem = "Couldn't send it";
			return;
		}
		const to = chat.to === 'room' ? { room: together.code } : { friend: chat.to };
		if (!to.room && !to.friend) return;
		sending = true;
		const sent = await sendMessage(typed, to);
		sending = false;
		if (sent) {
			typed = '';
			problem = '';
		} else problem = "Couldn't send it";
	}

	/** Where to send: the room (when in one), then each friend. */
	function pickTo(value: string) {
		problem = '';
		if (value === 'room') openChat('room');
		else {
			const friend = friends.find((one) => one.id === value) ?? threads.find((one) => one.id === value);
			if (friend) openChat(friend);
		}
		inputEl?.focus();
	}

	const whoTo = $derived([
		...(inCompany() ? [{ value: 'room', label: 'Group' }] : []),
		...friends.map((one) => ({ value: one.id, label: one.name, plain: true })),
		...(chat.to && chat.to !== 'room' && !friends.some((one) => one.id === chat.to) ? [{ value: chat.to, label: chat.toName, plain: true }] : []),
		...(!inCompany() && !friends.length ? [{ value: '', label: 'Nobody yet' }] : [])
	]);

	/** Tab moves to the next one. */
	function nextTo() {
		const order = [...(inCompany() ? ['room'] : []), ...friends.map((one) => one.id)];
		if (!order.length) return;
		pickTo(order[(order.indexOf(chat.to) + 1) % order.length]);
	}

	function onKey(event: KeyboardEvent) {
		if (tv || hidden || !chat.online || (chat.friends === 0 && !inCompany())) return;
		if (event.key !== 'Enter' || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || chat.open) return;
		const focused = document.activeElement as HTMLElement | null;
		// (Enter in a box, on a button or a link is theirs.)
		if (focused && focused !== document.body && focused.matches('input, textarea, select, button, a[href], [contenteditable], [role="button"], [role="menuitem"]')) return;
		event.preventDefault();
		void open();
	}

	function boxKey(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			close();
		} else if (event.key === 'Enter' && !event.shiftKey && !typed.trim()) {
			event.preventDefault();
			event.stopPropagation();
			close();
		} else if (event.key === 'Tab') {
			event.preventDefault();
			nextTo();
		}
		// (The player's own keys, Space and the arrows, aren't for it while typing.)
		event.stopPropagation();
	}

	/** Into what the room started: the player opens it and falls in step with the room. */
	async function join(state: RoomState) {
		answered = offerKey(state);
		together.offer = null;
		await goto(`${watchHref(state)}${mini ? '&mini=1' : ''}`);
	}

	function notNow(state: RoomState) {
		answered = offerKey(state);
		together.offer = null;
	}

	async function alwaysJoin(on: boolean) {
		autoJoin = on;
		if (!(await save('/api/online', { action: 'switches', autoJoin: on }))) autoJoin = !on;
	}

	function offerMenu(event: MouseEvent, state: RoomState) {
		const items: MenuItem[] = [
			{ label: 'Join', run: () => join(state) },
			{ label: 'Add to Want to watch', run: () => void wantToWatch(state).then((ok) => ok && notNow(state)) },
			{ label: 'Not now', run: () => notNow(state) },
			'-',
			{ label: 'Leave the room', run: () => leaveRoom(), danger: true }
		];
		menu = { at: menuAt(event, items.length), items };
	}

	async function hideChatButton() {
		chat.button = false;
		if (chat.open) close();
		if (!(await save('/api/online', { action: 'switches', chatButton: false }))) chat.button = true;
	}

	function buttonMenu(event: MouseEvent) {
		const items: MenuItem[] = [
			{ label: chat.open ? 'Close chat' : 'Open chat', run: () => (chat.open ? close() : open()) },
			{ label: 'All messages', run: () => goto('/messages') },
			'-',
			{ label: 'Hide chat button', run: () => void hideChatButton() },
			{ label: 'Online settings', run: () => goto('/settings/online') }
		];
		menu = { at: menuAt(event, items.length), items };
	}

	function messageMenu(event: MouseEvent, message: Message) {
		const items: MenuItem[] = [
			{ label: message.room ? 'Reply in the group' : `Reply to ${message.name}`, run: () => open(sender(message)) },
			...(!message.room && !mini ? [{ label: 'Open messages', run: () => goto(`/messages?with=${message.from}`) }] : []),
			{ label: 'Hide', run: () => (chat.shown = chat.shown.filter((one) => one.id !== message.id)) }
		];
		menu = { at: menuAt(event, items.length), items };
	}

	function noticeMenu(event: MouseEvent, notice: Notice) {
		const items: MenuItem[] = [
			{ label: 'Open', run: () => (void noticeRead(notice.id), goto(notice.href)) },
			{ label: 'Hide', run: () => (notices.shown = notices.shown.filter((one) => one.id !== notice.id)) }
		];
		menu = { at: menuAt(event, items.length), items };
	}

	/**
	 * Keeps the corner inside whatever is full screen (the player), so messages show over the
	 * video there too: a full-screen element shows only what's inside it.
	 */
	function intoFullscreen(node: HTMLElement) {
		const home = node.parentElement;
		const move = () => {
			const there = document.fullscreenElement;
			if (there && node.parentElement !== there) there.appendChild(node);
			else if (!there && home && node.parentElement !== home) home.appendChild(node);
		};
		document.addEventListener('fullscreenchange', move);
		move();
		return {
			destroy() {
				document.removeEventListener('fullscreenchange', move);
				node.remove();
			}
		};
	}

	const label = (state: RoomState) => (state.type === 'tv' && state.season ? `${state.title} S${state.season}E${state.episode}` : state.title);
</script>

<svelte:window onkeydown={onKey} />

<!-- (Always here, so it can be moved into the full-screen player and back: lib/ChatOverlay.svelte intoFullscreen.) -->
<div class="chat-root" use:intoFullscreen>
{#if chat.online && !hidden}
	<div class="corner" class:on-player={onPlayer}>
		{#if offer && !together.following && !autoJoin}
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div class="offer" role="dialog" tabindex="-1" aria-label="Someone in the room started something" oncontextmenu={(e) => offerMenu(e, offer)}>
				<p><strong data-no-translate>{offer.by}</strong> started <strong data-no-translate>{label(offer)}</strong></p>
				<div class="row">
					<button type="button" class="btn btn-primary" onclick={() => join(offer)}>Join</button>
					<button type="button" class="btn" onclick={() => notNow(offer)}>Not now</button>
				</div>
				<label class="always">
					<input type="checkbox" checked={autoJoin} onchange={(e) => alwaysJoin(e.currentTarget.checked)} />
					Always join by itself
				</label>
			</div>
		{/if}

		{#if notices.shown.length && !mini}
			<ul class="shown" aria-live="polite">
				{#each notices.shown as notice (notice.id)}
					<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
					<li class="line sent" oncontextmenu={(e) => noticeMenu(e, notice)}>
						<a href={notice.href || '/new'} onclick={() => void noticeRead(notice.id)}>
							{#if notice.poster}<img src={notice.poster} alt="" referrerpolicy="no-referrer" />{/if}
							<span class="sent-words">
								<span><strong data-no-translate>{notice.from.name}</strong> {noticeSays(notice)}</span>
								<span class="sent-title" data-no-translate>{notice.title}</span>
							</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}

		{#if !chat.open}
			<ul class="shown" aria-live="polite">
				{#each popped as message (message.id)}
					{@const code = message.mine ? null : inviteRoom(message.text)}
					<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
					<li class="line" class:whisper={!message.room} oncontextmenu={(e) => messageMenu(e, message)}>
						<button type="button" class="said" onclick={() => open(sender(message))}>
							<span class="where">{message.room ? 'Group' : 'Whisper'}</span>
							<strong data-no-translate>{message.name}:</strong>
							<span class="text" data-plain>{message.text}</span>
						</button>
						{#if code && together.code !== code}<button type="button" class="join-invite" onclick={() => enterRoom(code)}>Join</button>{/if}
					</li>
				{/each}
			</ul>
			{#if popped.length && !tv}<p class="hint keys">Enter to reply</p>{/if}
		{:else}
			<div class="box" bind:this={boxEl}>
				<div class="people">
					{#each people as person (person.id)}
						<button type="button" class="person" class:on={chat.to === person.id} onclick={() => pickTo(person.id)}>
							<Avatar name={person.name} rev={person.avatar} id={person.id} size={20} />
							<span class="who" data-no-translate>{person.name}</span>
							{#if person.unread && chat.to !== person.id}<span class="count">{person.unread}</span>{/if}
						</button>
					{/each}
					{#if !mini}<a class="all" href={chat.to && chat.to !== 'room' ? `/messages?with=${chat.to}` : '/messages'} onclick={close}>All messages</a>{/if}
				</div>
				<form onsubmit={send}>
					<!-- (Escape closes the box; the player's own keys aren't for it either.) -->
					<div class="to" role="presentation" onkeydown={(e) => (e.key === 'Escape' ? boxKey(e) : e.stopPropagation())}>
						<SelectMenu ariaLabel="Send to" value={chat.to} options={whoTo} onchange={pickTo} />
					</div>
					<input
						bind:this={inputEl}
						bind:value={typed}
						type="text"
						maxlength="500"
						autocomplete="off"
						placeholder={chat.to === 'room' ? 'Message the group' : chat.toName ? `Whisper to ${chat.toName}` : 'Message'}
						aria-label="Message"
						onkeydown={boxKey}
					/>
				</form>
				<p class="hint" class:keys={!problem}>{problem || 'Enter sends · Tab changes who · Esc closes'}</p>
			</div>
		{/if}

		{#if !onPlayer && !tv && showButton}
			<button type="button" class="chat-button" bind:this={buttonEl} onclick={() => (chat.open ? close() : open())} oncontextmenu={buttonMenu} aria-label="Messages" title="Chat (Enter) · Right-click to hide">
				<Icon name="message-circle" size={20} />
				{#if chat.unread}<span class="badge">{chat.unread}</span>{/if}
			</button>
		{/if}
	</div>
{/if}
{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}
</div>

<style>
	.chat-root {
		display: contents;
	}

	/* Bottom right, above the page; over the player, above its control bar. */
	.corner {
		position: fixed;
		right: 16px;
		bottom: 16px;
		z-index: 2500;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 8px;
		max-width: min(420px, calc(100vw - 32px));
		pointer-events: none;
	}

	.corner.on-player {
		bottom: 96px;
	}

	.corner > * {
		pointer-events: auto;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
		align-items: flex-end;
	}

	/* A message: light text on a see-through dark strip, readable over any picture. */
	.line {
		max-width: 100%;
		padding: 5px 10px;
		border-radius: var(--radius-sm);
		background: rgba(0, 0, 0, 0.55);
		color: #fff;
		font-size: var(--text-sm);
		line-height: 1.35;
		text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
		overflow-wrap: anywhere;
		animation: in 0.18s ease-out;
	}

	/* Pressed, it opens the box to answer. */
	.said {
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		text-shadow: inherit;
		cursor: pointer;
	}

	/* Join, on a friend's invite to watch together. */
	.join-invite {
		margin-left: 8px;
		padding: 2px 10px;
		border: 0;
		border-radius: 100px;
		background: var(--accent);
		color: var(--accent-ink);
		font: inherit;
		font-size: var(--text-xs);
		font-weight: 600;
		text-shadow: none;
		cursor: pointer;
	}

	.shown .line {
		animation: in 0.18s ease-out, out 0.6s ease-in 6.4s forwards;
	}

	.line:is(.whisper, .sent) strong {
		color: var(--accent);
	}

	/* What a friend sent: its poster, who, and what. Pressed, it opens. */
	.sent {
		padding: 0;
	}
	.sent a {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 14px 7px 7px;
		color: inherit;
		text-decoration: none;
	}
	.sent img {
		flex: none;
		width: 34px;
		height: 51px;
		object-fit: cover;
		border-radius: var(--radius-sm);
	}
	.sent-words {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.sent-title {
		font-weight: 600;
	}

	.where {
		margin-right: 6px;
		font-size: var(--text-2xs);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		opacity: 0.7;
	}

	.text {
		margin-left: 4px;
	}

	.hint {
		margin: 0;
		padding: 2px 8px;
		border-radius: var(--radius-sm);
		background: rgba(0, 0, 0, 0.45);
		color: rgba(255, 255, 255, 0.8);
		font-size: var(--text-2xs);
	}

	@media (hover: none) {
		.keys {
			display: none;
		}
	}

	/* The box for typing: solid, in the page's own colors (the messages that pop up stay see-through). */
	.box {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 8px;
		width: min(420px, calc(100vw - 32px));
		padding: 10px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow);
		animation: in 0.18s ease-out;
	}

	.box form {
		display: flex;
		gap: 6px;
	}

	/* Who to talk to, one press each, with their new whispers counted. */
	.people {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.person {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 11rem;
		padding: 3px 8px 3px 3px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--ink);
		font-size: var(--text-xs);
		cursor: pointer;
	}

	.person:hover,
	.person.on {
		border-color: var(--accent);
	}

	.person .who {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.person .count {
		min-width: 16px;
		height: 16px;
		padding: 0 4px;
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-2xs);
		font-weight: 700;
		line-height: 16px;
		text-align: center;
	}

	.people .all {
		margin-left: auto;
		font-size: var(--text-xs);
		color: var(--accent);
	}

	.to {
		flex: none;
		max-width: 9rem;
	}

	.box input {
		flex: 1;
		min-width: 0;
	}

	.box .hint {
		padding: 0 2px;
		background: none;
		color: var(--ink-faint);
	}

	.offer {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px 14px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow);
		animation: in 0.2s ease-out;
	}

	.offer p {
		margin: 0;
	}

	.row {
		display: flex;
		gap: 8px;
	}

	.always {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		cursor: pointer;
	}

	.always input {
		width: auto;
	}

	.chat-button {
		position: relative;
		display: grid;
		place-items: center;
		width: 42px;
		height: 42px;
		border: 1px solid color-mix(in srgb, var(--rule-firm) 80%, transparent);
		border-radius: 14px;
		background: color-mix(in srgb, var(--surface) 84%, transparent);
		backdrop-filter: blur(12px);
		color: var(--ink);
		box-shadow: 0 8px 24px -6px rgb(0 0 0 / 45%);
		cursor: pointer;
		transition: transform 0.14s ease, border-color 0.14s ease, color 0.14s ease, background 0.14s ease;
	}

	.chat-button:hover {
		transform: translateY(-2px);
		border-color: var(--accent);
		color: var(--accent);
		background: var(--surface);
	}

	.badge {
		position: absolute;
		top: -4px;
		right: -4px;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: 9px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-2xs);
		font-weight: 700;
		line-height: 18px;
		text-align: center;
	}

	@keyframes in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}

	@keyframes out {
		to {
			opacity: 0;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.line,
		.offer,
		.box {
			animation: none;
		}
	}
</style>
