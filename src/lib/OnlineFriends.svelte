<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { onDestroy, onMount, untrack, tick } from 'svelte';
	import { askOnce } from '$lib/askOnce';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import StyledName from '$lib/StyledName.svelte';
	import Switch from '$lib/Switch.svelte';
	import { nameIsDark, readNameStyle, type NameStyle } from '$lib/nameStyle';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { wording } from '$lib/altText';
	import { together, startRoom, joinRoom, leaveRoom, rejoinKeptRoom, alongChanged } from '$lib/watchTogether.svelte';
	import { chat, sendMessage, openChat, roomInviteText, inviteWaitLeft } from '$lib/chat.svelte';
	import { watchHref, wantToWatch } from '$lib/friendLinks';
	import { lookForNotices, notices } from '$lib/notices.svelte';

	/**
	 * Friends online (src/lib/server/online.ts), at the top of the library's Friends: each friend as
	 * a card (picture, name, what they're watching), with View profile (/friends/<id>) and, when
	 * they're watching, Watch along (falls in step with them, like listening along on Spotify),
	 * Start it myself, or Want to watch. Right-click a card for all of it. Above them: adding a friend
	 * by code (they're asked, and say yes or no), and who asked you. Below: people friends know, and
	 * watching together by room code with the room's chat
	 * (src/lib/watchTogether.svelte.ts, src/lib/chat.svelte.ts).
	 * Nothing shows until this Catalog is online (Settings → Online).
	 */
	type Watching = { title: string; type: 'tv' | 'movie' | 'manga'; year: string; season: number; episode: number; poster: string; room?: string };
	type Friend = { id: string; name: string; avatar: number; watching: Watching | null; nameStyle?: NameStyle | null; state?: FriendState | null; banner?: number; code?: string | null };
	/** The status they picked beside My profile, as the meeting point works it out (null: an older Catalog). */
	type FriendState = 'online' | 'away' | 'dnd' | 'offline';
	const STATE_WORDS: Record<FriendState, string> = { online: 'Online', away: 'Away', dnd: 'Do not disturb', offline: 'Offline' };
	type Switches = { reports: boolean; share: boolean; shared: boolean; along: boolean; autoJoin?: boolean };
	/** Someone a friend knows ("Bob, a friend of Ann's"). */
	type Known = { id: string; name: string; avatar: number; via?: string; mutual?: number; requested?: boolean };
	type FriendsAnswer = { me?: { id?: string; name: string; avatar?: number }; friends?: Friend[]; requests?: Known[]; sent?: Known[]; suggestions?: Known[] };

	/**
	 * What the page had to hand (src/routes/+page.server.ts `friendsStart`): whether this Catalog is
	 * online and the last answer about friends, shown at once and then asked for afresh.
	 */
	let { initial = null }: { initial?: { online: boolean; friends: unknown } | null } = $props();
	const kept = untrack(() => (initial?.friends ?? null) as FriendsAnswer | null);

	let connected = $state<boolean | null>(untrack(() => (initial ? (initial.online ? true : false) : null)));
	let me = $state(kept?.me ?? null);
	let friends = $state<Friend[]>(kept?.friends ?? []);
	let requests = $state<Known[]>(kept?.requests ?? []);
	/** People asked from here who haven't answered yet (none from an older meeting point). */
	let sent = $state<Known[]>(kept?.sent ?? []);
	let suggestions = $state<Known[]>((kept?.suggestions ?? []).filter((s) => (s.mutual ?? 0) >= 2));
	let switches = $state<Switches | null>(null);
	let adding = $state(false);
	let myCode = $state('');
	let copied = $state(false);
	let theirCode = $state('');
	/** The owner's key was typed in the friend's-code box and was right. */
	let ownerSaved = $state(false);
	let roomCode = $state('');
	let problem = $state('');
	let note = $state('');
	let busy = $state(false);
	let inviteTick = $state(0);
	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	let groupLine = $state('');
	let groupList = $state<HTMLUListElement | null>(null);
	let timer: ReturnType<typeof setInterval> | undefined;

	/** A line in the alternate wording when it's on (Settings → Personalization → Code), else as it is. */
	const t = (text: string) => wording(page.data.altMode, text);
	/** True for five minutes after an invite to this friend was sent from here. */
	const inviteLocked = (friendId: string) => {
		void inviteTick;
		return inviteWaitLeft(friendId) > 0;
	};

	/** Watching now first, then everyone else, by name. */
	// Watching first, then the ones around (online, away, do not disturb), then the rest.
	const around = (f: Friend) => (f.watching ? 2 : f.state && f.state !== 'offline' ? 1 : 0);
	const ordered = $derived([...friends].sort((a, b) => around(b) - around(a) || a.name.localeCompare(b.name)));
	const online = $derived(ordered.filter((f) => around(f)));
	/** Two groups when there are friends in both; a heading over one group says nothing new. */
	const groups = $derived(
		online.length && online.length < ordered.length
			? [{ name: 'Online', list: online }, { name: 'Offline', list: ordered.slice(online.length) }]
			: [{ name: '', list: ordered }]
	);

	const cloud = (path: string, method = 'GET', body?: unknown) =>
		fetch(`/api/online/c/${path}`, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
			.then(async (r) => ({ ok: r.ok, status: r.status, data: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, status: 0, data: null }));

	/** When the list was last asked for (the timer above asks again only when it's due). */
	let lastLoad = 0;

	async function load() {
		lastLoad = Date.now();
		const answer = await cloud('friends');
		// (Not online: this Catalog hasn't joined, which the server side answers as "not yet".)
		connected = answer.ok ? true : answer.status === 0 || /isn't online/.test(answer.data?.error ?? '') ? false : connected;
		if (!answer.ok) return;
		me = answer.data.me ?? null;
		friends = answer.data.friends ?? [];
		requests = answer.data.requests ?? [];
		sent = answer.data.sent ?? [];
		suggestions = ((answer.data.suggestions ?? []) as Known[]).filter((s) => (s.mutual ?? 0) >= 2);
		fetchSongsAhead();
	}

	/**
	 * Every friend's profile song to the computer, which fetches the missing ones while Catalog is
	 * quiet and deletes ones nobody uses any more (src/lib/server/profileSongs.ts), so opening a
	 * friend's profile plays their song at once. Sent again only when someone's song changes.
	 */
	let songsSent = '';
	function fetchSongsAhead() {
		const songs = friends
			.map((f) => ({ owner: f.id, videoId: f.nameStyle?.profileSong?.youtubeId ?? '' }))
			.filter((s) => s.videoId);
		let mine: string | null = null;
		try {
			const raw = me?.id ? localStorage.getItem(`catalog:profile-extras:${me.id}`) : null;
			if (raw) mine = (JSON.parse(raw)?.profileSong?.youtubeId as string | undefined) ?? '';
		} catch {}
		const key = JSON.stringify([songs, mine]);
		if (key === songsSent) return;
		songsSent = key;
		void fetch('/api/profile-song/prefetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ songs, mine }) }).catch(() => {});
	}

	/** Asks someone a friend knows to be friends (friends at once when they'd asked you already). */
	async function ask(person: Known) {
		busy = true;
		const answer = await cloud('friends/request', 'POST', { to: person.id });
		busy = false;
		problem = answer.ok ? '' : (answer.data?.error ?? "Couldn't ask");
		await load();
	}

	async function unask(person: Known) {
		await cloud('friends/unrequest', 'POST', { to: person.id });
		await load();
	}

	/** Yes or no to someone who asked. */
	async function answerRequest(person: Known, yes: boolean) {
		busy = true;
		const answer = await cloud('friends/answer', 'POST', { from: person.id, yes });
		busy = false;
		problem = answer.ok ? '' : (answer.data?.error ?? "Couldn't save");
		note = answer.ok && yes ? `${person.name} ${t('is your friend now')}` : '';
		await load();
		// (The card on Home about it is gone too.)
		void lookForNotices(true);
	}

	onMount(() => {
		load();
		rejoinKeptRoom();
		// The chat overlay opens with the same question at the same moment: one of them asks.
		askOnce('/api/online?light=1')
			.then((r) => (r.ok ? r.json() : null))
			.then((status) => (switches = status?.switches ?? null))
			.catch(() => {});
		// Asked again every 30 s while it's on screen (every 2 minutes while Catalog is behind other
		// windows), and as soon as it's looked at again: "watching now" stayed after a friend had
		// stopped (owner, 2026-11-15). It was every 15 s, a fifth of all the server was asked that day.
		timer = setInterval(() => {
			inviteTick++;
			const due = document.hasFocus() ? 30_000 : 120_000;
			if (!document.hidden && connected && Date.now() - lastLoad >= due - 1000) load();
		}, 5000);
		document.addEventListener('visibilitychange', lookAgain);
		window.addEventListener('focus', lookAgain);
		// (Undone here, not in onDestroy: that also runs while the page is drawn on the server,
		// where there's no document, and the Friends page failed to open, 2026-11-15.)
		return () => {
			document.removeEventListener('visibilitychange', lookAgain);
			window.removeEventListener('focus', lookAgain);
		};
	});
	onDestroy(() => clearInterval(timer));

	/** Back on the page (another tab or window was in front): asked again now. */
	function lookAgain() {
		// (Not again within 10 s: clicking back and forth between windows asked every time.)
		if (!document.hidden && connected && Date.now() - lastLoad > 10_000) void load();
	}

	// Someone asked to be friends while this page is open: they show up here at once.
	const asks = $derived(notices.items.filter((one) => one.kind === 'friend' && !one.seen).length);
	let asksBefore = 0;
	$effect(() => {
		const now = asks;
		if (now > asksBefore && untrack(() => connected)) void untrack(load);
		asksBefore = now;
	});

	let refreshing = $state(false);
	/** The Refresh button: friends asked again now. */
	async function refresh() {
		refreshing = true;
		await load();
		refreshing = false;
	}

	/** Opens the add-a-friend part, with a code of your own to give out. */
	async function openAdding() {
		adding = !adding;
		if (adding && !myCode) await newCode();
	}

	/** Your own friend code: the same one every time (`fresh`: a new one, and the old one stops working). */
	async function newCode(fresh = false) {
		const answer = await cloud('friends/code', 'POST', fresh ? { fresh: true } : {});
		myCode = answer.data?.code ?? '';
		copied = false;
		problem = answer.ok ? '' : (answer.data?.error ?? "Couldn't make a code");
	}

	async function copyCode() {
		try {
			await navigator.clipboard.writeText(myCode);
			copied = true;
		} catch {}
	}

	/** A friend's code onto the clipboard, to send to someone else who wants to add them. */
	async function copyTheirCode(friend: Friend) {
		try {
			await navigator.clipboard.writeText(friend.code ?? '');
			note = `${friend.name}${t("'s friend code copied")}: ${friend.code}`;
		} catch {}
	}

	async function addFriend(event: SubmitEvent) {
		event.preventDefault();
		problem = '';
		// Longer than any friend's code: the owner's key, which has no box of its own. A wrong one
		// gets the same answer as a wrong friend's code.
		if (theirCode.trim().length > 12) {
			const owner = await fetch('/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'owner', key: theirCode }) })
				.then((r) => r.json())
				.catch(() => null);
			if (!owner?.ok) {
				problem = "That code isn't right, or it ran out";
				return;
			}
			theirCode = '';
			adding = false;
			ownerSaved = true;
			await invalidateAll();
			return;
		}
		busy = true;
		const answer = await cloud('friends/add', 'POST', { code: theirCode });
		busy = false;
		if (!answer.ok) {
			problem = answer.data?.error ?? "That code didn't work";
			return;
		}
		theirCode = '';
		// Friends at once only when they'd asked you already (or the meeting point is an older one).
		note = answer.data?.name
			? `${answer.data.name} ${t('is your friend now')}`
			: answer.data?.asked
				? `${t('Request sent to')} ${answer.data.asked}`
				: '';
		// (The add-a-friend part stays open, for the next friend, and your code stays the same.)
		await load();
	}

	async function removeFriend(friend: Friend) {
		await cloud(`friends/${friend.id}`, 'DELETE');
		await load();
	}

	/** Friends may watch along with what plays here (or not, from now on). */
	async function setAlong(on: boolean) {
		if (!switches) return;
		switches.along = on;
		await fetch('/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'switches', ...switches }) }).catch(() => null);
		alongChanged();
	}

	/** Watching along with a friend: into their room, then their film or episode opens here at their place and follows their player. */
	async function watchAlong(watching: Watching, name: string) {
		busy = true;
		if (watching.room && together.code !== watching.room) await joinRoom(watching.room, name);
		busy = false;
		await goto(watchHref(watching));
	}

	/** The same film or episode, on its own here: from your own place, not in step with them. */
	async function startMyself(watching: Watching) {
		// (Still in their room, the player would fall in step with them.)
		if (together.code && together.code === watching.room) leaveRoom();
		await goto(watchHref(watching));
	}

	/** A click on a friend's card, not on one of its buttons or links: their profile. */
	function openProfile(event: MouseEvent, friend: Friend) {
		if ((event.target as HTMLElement).closest('a, button')) return;
		void goto(`/friends/${friend.id}`);
	}

	/**
	 * Asks a friend to watch together: into a room first (a new one, unless already in one), then a
	 * whisper with its code. Their Catalog shows Join beside it (src/lib/chat.svelte.ts inviteRoom).
	 */
	async function invite(friend: Friend) {
		if (inviteLocked(friend.id)) {
			problem = '';
			note = `${t('Invited')} ${friend.name}`;
			return;
		}
		busy = true;
		problem = '';
		note = '';
		try {
			if (!together.code && !(await startRoom())) {
				problem = t("Couldn't start a room");
				return;
			}
			const sent = await sendMessage(roomInviteText(together.code), { friend: friend.id });
			if (sent) {
				inviteTick++;
				note = `${t('Invited')} ${friend.name} · ${t('room')} ${together.code}`;
			}
			else problem = t("The invite couldn't be sent");
		} finally {
			busy = false;
		}
	}

	async function addWanted(watching: Watching) {
		note = (await wantToWatch(watching)) ? `${watching.title}: ${t('added to Want to watch')}` : '';
		problem = note ? '' : t("Couldn't add it");
	}

	function friendMenu(event: MouseEvent, friend: Friend) {
		const w = friend.watching;
		const items: MenuItem[] = [
			{ label: t('View profile'), run: () => goto(`/friends/${friend.id}`) },
			{ label: t('View their library'), run: () => goto(`/friends/${friend.id}/library`) },
			{ label: `${t('Whisper to')} ${friend.name}`, run: () => openChat(friend) },
			{ label: t('Invite to watch together'), run: () => invite(friend) },
			...(friend.code ? [{ label: `${t('Copy friend code')} · ${friend.code}`, run: () => copyTheirCode(friend) }] : []),
			{ label: t('Messages'), run: () => goto(`/messages?with=${friend.id}`) }
		];
		if (w) {
			items.push('-');
			if (w.room) items.push({ label: t('Watch along'), run: () => watchAlong(w, friend.name) });
			items.push({ label: t('Start it myself'), run: () => startMyself(w) }, { label: t('Add to Want to watch'), run: () => addWanted(w) });
		}
		items.push('-', { label: t('Remove friend'), run: () => removeFriend(friend), danger: true });
		menu = { at: menuAt(event, items.length), items };
	}

	/** The ⋯ button beside Watch along: the other ways to watch it. */
	function watchMenu(event: MouseEvent, friend: Friend) {
		const w = friend.watching!;
		const items: MenuItem[] = [
			...(w.room ? [{ label: t('Watch along'), run: () => watchAlong(w, friend.name) }] : []),
			{ label: t('Start it myself'), run: () => startMyself(w) },
			{ label: t('Add to Want to watch'), run: () => addWanted(w) }
		];
		menu = { at: menuAt(event, items.length), items };
	}

	async function start() {
		busy = true;
		await startRoom();
		busy = false;
	}

	async function join(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		if (await joinRoom(roomCode)) roomCode = '';
		busy = false;
	}

	async function sendGroup(event: SubmitEvent) {
		event.preventDefault();
		if (!groupLine.trim() || !together.code) return;
		const sent = await sendMessage(groupLine, { room: together.code });
		if (sent) groupLine = '';
		else problem = t("Couldn't send it");
	}

	// The group chat stays scrolled to its newest line.
	$effect(() => {
		void chat.room.length;
		void tick().then(() => groupList && (groupList.scrollTop = groupList.scrollHeight));
	});

	const label = (w: { title: string; type: string; season: number; episode: number }) =>
		w.type === 'manga'
			? (w.episode ? `${w.title} · Ch. ${w.episode}` : w.title)
			: (w.type === 'tv' && w.season ? `${w.title} S${w.season}E${w.episode}` : w.title);
	/** The same in two parts: a card shortens a long title but always shows the chapter or episode. */
	const place = (w: { type: string; season: number; episode: number }) =>
		w.type === 'manga' ? (w.episode ? `Ch. ${w.episode}` : '') : w.type === 'tv' && w.season ? `S${w.season}E${w.episode}` : '';
	const clock = (at: number) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
</script>

{#if connected === false}
	<p class="off faint">{t('Friends online, watching together and synced progress:')} <a href="/settings/online">{t('Settings')} → Online</a>.</p>
{:else if connected}
	<section class="friends">
		<div class="head">
			<div class="titleline">
				<h2>{t('Friends')}</h2>
				{#if ordered.length}
					<span class="summary">
						{#if online.length}<span class="online-dot" aria-hidden="true"></span><span>{online.length} online</span>{/if}
						{#if ordered.length > online.length}<span class="sep" aria-hidden="true">·</span><span class="quiet">{ordered.length - online.length} offline</span>{/if}
					</span>
				{/if}
			</div>
			<div class="tools">
				<a class="tool secondary" href="/messages">
					<Icon name="message-square" />
					<span>{t('Messages')}</span>
					{#if chat.unread}<span class="badge">{chat.unread}</span>{/if}
				</a>
				<button type="button" class="tool icon" class:turning={refreshing} onclick={refresh} disabled={refreshing} title={t('Refresh')} aria-label={t('Refresh')}>
					<Icon name="rotate-cw" />
				</button>
				<button type="button" class="tool primary" class:open={adding} onclick={openAdding} aria-expanded={adding}>
					<Icon name="plus" />
					<span>{t('Add a friend')}</span>
				</button>
			</div>
		</div>

		{#if requests.length}
			<div class="asked">
				<h3 class="group-name">{t('Friend requests')} <span class="badge">{requests.length}</span></h3>
				<ul>
					{#each requests as person (person.id)}
						<li>
							<Avatar id={person.id} name={person.name} rev={person.avatar} size={44} />
							<span class="who-asks">
								<strong data-no-translate>{person.name}</strong>
								<span class="faint small">{t('wants to be friends')}</span>
							</span>
							<span class="answers">
								<button type="button" class="friend-btn main" onclick={() => answerRequest(person, true)} disabled={busy}>{t('Accept')}</button>
								<button type="button" class="friend-btn" onclick={() => answerRequest(person, false)} disabled={busy}>{t('Decline')}</button>
							</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if adding}
			<div class="adding">
				<div class="half">
					<h3 class="group-name">{t('Your code')}</h3>
					<div class="own-code">
						<strong class="code tabular" data-no-translate>{myCode || '…'}</strong>
						<button type="button" class="friend-btn" onclick={copyCode} disabled={!myCode}>{copied ? t('Copied') : t('Copy')}</button>
					</div>
					<p class="faint small">
						{t('Give it to a friend. It stays the same.')}
						<button type="button" class="link" onclick={() => newCode(true)} title={t('The old code stops working')}>{t('New code')}</button>
					</p>
				</div>
				<form class="half" onsubmit={addFriend}>
					<h3 class="group-name">{t("A friend's code")}</h3>
					<div class="own-code">
						<input type="text" bind:value={theirCode} autocomplete="off" spellcheck="false" maxlength="200" aria-label="A friend's code" />
						<button type="submit" class="friend-btn main" disabled={busy || !theirCode.trim()}>{t('Send request')}</button>
					</div>
					<p class="faint small">{t("You're friends once they accept.")}</p>
				</form>
			</div>
		{/if}
		{#if sent.length}
			<ul class="waiting" aria-label={t('Waiting for an answer')}>
				<li class="faint small">{t('Waiting for an answer')}</li>
				{#each sent as person (person.id)}
					<li class="waits">
						<Avatar id={person.id} name={person.name} rev={person.avatar} size={24} />
						<span data-no-translate>{person.name}</span>
						<button type="button" class="link" onclick={() => unask(person)}>{t('Take back')}</button>
					</li>
				{/each}
			</ul>
		{/if}
		{#if problem}<p class="msg bad">{problem}</p>{/if}
		{#if note}<p class="msg">{note}</p>{/if}
		{#if ownerSaved}<p class="msg">{t('Problem reports are in')} <a href="/settings/owner">{t('Settings')} → Owner</a>.</p>{/if}

		{#if ordered.length}
			{#each groups as group (group.name)}
			{#if group.name}<h3 class="group-name friend-group">{t(group.name)} <span class="group-num tabular">{group.list.length}</span></h3>{/if}
			<ul class="cards">
				{#each group.list as friend (friend.id)}
					{@const watching = friend.watching}
					{@const nameLook = readNameStyle(friend.nameStyle)}
					{@const nameLifts = nameIsDark(nameLook) && !nameLook.outline}
					<!-- Watching counts as online; no word from them (an older Catalog) counts as offline. -->
					{@const dot = watching ? (friend.state && friend.state !== 'offline' ? friend.state : 'online') : (friend.state ?? 'offline')}
					<!-- A click anywhere on the card (but its buttons) opens their profile; the picture and name are links too. -->
					<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
					<!-- Their banner (set on their profile) fills the card, darkened so the words stay readable. -->
					<li
						class="card"
						class:live={Boolean(watching)}
						class:has-banner={Boolean(friend.banner)}
						style:background-image={friend.banner ? `url('/api/online/banner/${friend.id}?v=${friend.banner}')` : null}
						oncontextmenu={(e) => friendMenu(e, friend)}
						onclick={(e) => openProfile(e, friend)}
					>
						<div class="cardbody">
							<div class="cardtop">
								<a class="face" href="/friends/{friend.id}" aria-label="{friend.name}'s profile">
									<Avatar id={friend.id} name={friend.name} rev={friend.avatar} size={48} />
									<span class="state-dot {dot}" title={t(STATE_WORDS[dot])}></span>
								</a>
								<div class="identity">
									<a class="name" class:name-lifted={nameLifts} href="/friends/{friend.id}"><StyledName name={friend.name} look={nameLook} /></a>
									<span class="state">{t(STATE_WORDS[dot])}</span>
								</div>
								<div class="card-actions">
									{#if around(friend)}
										{#if watching}
											{#if watching.type === 'manga'}
												<button type="button" class="friend-btn main" onclick={() => startMyself(watching)}>{t('Read it too')}</button>
											{:else if watching.room}
												<button type="button" class="friend-btn main" onclick={() => watchAlong(watching, friend.name)} disabled={busy}>{t('Watch along')}</button>
											{:else}
												<button type="button" class="friend-btn main" onclick={() => startMyself(watching)}>{t('Watch it too')}</button>
											{/if}
										{:else}
											<button type="button" class="friend-btn quiet" onclick={() => openChat(friend)}>{t('Messages')}</button>
										{/if}
									{/if}
									<button type="button" class="icon-action" onclick={(event) => { event.stopPropagation(); friendMenu(event, friend); }} title={t('More')} aria-label={t('More')} aria-haspopup="menu"><Icon name="more" size={16} /></button>
								</div>
							</div>
							{#if around(friend) && watching}
								<div class="now" title={label(watching)}>
									<span class="dot" aria-hidden="true"></span>
									<span class="doing">{watching.type === 'manga' ? t('Reading') : t('Watching')}</span>
									<strong class="now-title">{watching.title}</strong>
									{#if place(watching)}<strong class="now-place">{place(watching)}</strong>{/if}
								</div>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{/each}
		{:else}
			<div class="nobody">
				<p>{t('Nobody yet.')}</p>
				{#if !adding}<button type="button" class="friend-btn main" onclick={openAdding}>{t('Add a friend')}</button>{/if}
			</div>
		{/if}

		{#if suggestions.length}
			<h3 class="group-name">{t('People your friends know')}</h3>
			<ul class="rest">
				{#each suggestions as person (person.id)}
					<li>
						<Avatar id={person.id} name={person.name} rev={person.avatar} size={36} />
						<span class="who-asks">
							<strong data-no-translate>{person.name}</strong>
							<span class="faint small">{person.mutual && person.mutual > 1 ? `${t('Knows')} ${person.via} +${person.mutual - 1}` : `${t('Knows')} ${person.via}`}</span>
						</span>
						{#if person.requested}
							<button type="button" class="friend-btn" onclick={() => unask(person)}>{t('Take back')}</button>
						{:else}
							<button type="button" class="friend-btn" onclick={() => ask(person)} disabled={busy}>{t('Ask to be friends')}</button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if switches}
			<div class="toggle"><Switch on={switches.along} text={t('Let friends watch along with me')} onchange={setAlong} /></div>
		{/if}
	</section>

	<section class="together">
		<h2>{t('Watch together')}</h2>
		{#if together.code}
			<div class="room">
				<div class="room-side">
					{#if together.following}
						<p>{t('Watching along with')} <strong>{together.following}</strong>. {t('Their player leads; yours follows.')}</p>
					{:else}
						<p>{t('Room')} <strong class="code tabular">{together.code}</strong></p>
						<p class="faint small">{t("Everyone in the room controls it: anyone's play, pause and skips happen for all.")}</p>
					{/if}
					<p class="people">
						{#each together.people as person (person.id)}
							<span class="person"><Avatar id={person.id} name={person.name} rev={person.avatar} size={26} />{person.me ? `${person.name} ${t('(you)')}` : person.name}</span>
						{:else}
							<span class="faint">{me?.name ?? ''}</span>
						{/each}
					</p>
					{#if together.notice}<p class="faint small" role="status">{together.notice}</p>{/if}
					{#if together.state?.title}
						<p class="what">
							{together.state.playing ? t('Playing') : together.state.waiting ? t('Loading') : t('Paused')}: {label(together.state)}
							<a class="friend-btn main" href={watchHref(together.state)}>{t('Join in')}</a>
						</p>
					{:else}
						<p class="faint">{t('Nothing playing yet. When someone starts something, everyone in the room is asked to join.')}</p>
					{/if}
					<div><button type="button" class="friend-btn" onclick={() => leaveRoom()}>{together.following ? t('Stop watching along') : t('Leave the room')}</button></div>
				</div>
				<div class="group">
					<h3 class="group-name">{t('Group chat')}</h3>
					<ul class="lines" bind:this={groupList}>
						{#each chat.room as message (message.id)}
							<li class:mine={message.mine}>
								<span class="faint small">{clock(message.at)}</span>
								<strong>{message.mine ? t('You') : message.name}</strong>
								<span data-plain>{message.text}</span>
							</li>
						{:else}
							<li class="faint small">{t('Nothing said yet. Press Enter anywhere, even in the player, to say something.')}</li>
						{/each}
					</ul>
					<form class="row" onsubmit={sendGroup}>
						<input type="text" bind:value={groupLine} maxlength="500" autocomplete="off" placeholder={t('Message the group')} aria-label="Message the group" />
						<button type="submit" class="friend-btn" disabled={!groupLine.trim()}>{t('Send')}</button>
					</form>
				</div>
			</div>
		{:else}
			<p class="faint">{t('Play, pause and skips happen for everyone at once. Each person watches on their own Catalog.')}</p>
			<div class="row">
				<button type="button" class="friend-btn main" onclick={start} disabled={busy}>{t('Start a room')}</button>
				<form class="join" onsubmit={join}>
					<input type="text" bind:value={roomCode} placeholder={t('Room code')} autocomplete="off" spellcheck="false" maxlength="8" aria-label="Room code" />
					<button type="submit" class="friend-btn" disabled={busy || !roomCode.trim()}>{t('Join')}</button>
				</form>
			</div>
		{/if}
		{#if together.problem}<p class="msg bad">{together.problem}</p>{/if}
	</section>
{/if}

{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.off {
		margin: 0 0 16px;
		font-size: var(--text-md);
	}

	.friends,
	.together {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-bottom: 22px;
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: 16px;
		background: var(--surface);
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
	}

	h2 {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		margin: 0;
		font-size: var(--text-xl);
	}

	.together h2 {
		font-size: var(--text-lg);
	}

	h3 {
		margin: 4px 0 0;
	}

	p {
		margin: 0;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.count {
		display: inline-flex;
		align-items: center;
		padding: 3px 10px;
		border-radius: 999px;
		background: var(--sunk);
		color: var(--ink-soft);
		font: 600 0.78rem/1.3 var(--body);
	}

	/* The small heading over a group of people. */
	.group-name {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 0;
		font: 600 0.86rem/1.3 var(--body);
		color: var(--ink-soft);
	}

	.badge {
		display: inline-block;
		min-width: 18px;
		padding: 0 5px;
		border-radius: 9px;
		background: var(--accent);
		color: var(--accent-ink);
		font-size: var(--text-2xs);
		font-weight: 700;
		line-height: 18px;
		text-align: center;
	}

	/* The buttons at the top, and the rounded ones everywhere on this page. */
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.tool,
	.friend-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 38px;
		padding: 0 15px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--ink);
		font: 600 0.88rem/1 var(--body);
		text-decoration: none;
		white-space: nowrap;
		cursor: pointer;
		transition: background 0.14s ease, border-color 0.14s ease, filter 0.14s ease;
	}
	.friend-btn {
		min-height: 34px;
		padding: 0 14px;
		font-size: 0.84rem;
	}
	.tool:hover,
	.friend-btn:hover:not(:disabled) {
		border-color: var(--accent);
	}
	.friend-btn.main {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
	}
	.friend-btn.main:hover:not(:disabled) {
		filter: brightness(1.08);
	}
	.friend-btn:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.tool :global(svg) {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.tool.turning :global(svg) {
		animation: turn 0.8s linear infinite;
	}
	@keyframes turn {
		to {
			transform: rotate(360deg);
		}
	}

	/* Someone who wants to be friends: first on the page, until it's answered. */
	.asked {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 14px 16px;
		border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--rule));
		border-radius: 14px;
		background: var(--accent-bg);
	}
	.asked ul,
	.rest {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
		gap: 10px;
	}
	.asked li,
	.rest li {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
		padding: 10px 12px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
	}
	.rest li {
		background: var(--sunk);
	}
	.who-asks {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.who-asks > * {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.answers {
		display: flex;
		gap: 6px;
	}

	/* Adding a friend: your code on one side, theirs on the other. */
	.adding {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
		gap: 18px 28px;
		padding: 16px 18px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: var(--sunk);
	}
	.half {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
	}
	.own-code,
	.join {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.own-code .code {
		flex: 1;
		min-width: 0;
		padding: 7px 14px;
		border: 1px dashed var(--rule-firm);
		border-radius: 10px;
		font-size: 1.3rem;
		letter-spacing: 0.14em;
		user-select: all;
	}
	.own-code input {
		flex: 1;
		min-width: 0;
		padding: 9px 14px;
		border-radius: 10px;
		letter-spacing: 0.08em;
	}
	.join input {
		width: 9rem;
		padding: 7px 14px;
		border-radius: 999px;
	}

	/* Asked, and not answered yet. */
	.waiting {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.waits {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 4px 12px 4px 5px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--sunk);
		font-size: 0.88rem;
	}

	.nobody {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		padding: 30px 16px;
		border: 1px dashed var(--rule-firm);
		border-radius: 14px;
		color: var(--ink-soft);
	}

	/* Each friend: a big picture, their name, what they're watching, and the buttons. */
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
		/* Every card the same height, whatever somebody is watching (owner, 2026-12-11: a friend
		   reading something with a long title made their whole row nearly twice as tall). */
		grid-auto-rows: 1fr;
		gap: 12px;
	}

	.card {
		position: relative;
		display: flex;
		align-items: center;
		gap: 16px;
		min-height: 124px;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: var(--sunk);
		overflow: hidden;
		cursor: pointer;
		transition: border-color 0.14s ease, box-shadow 0.14s ease;
	}

	.card:hover {
		border-color: var(--accent);
		box-shadow: var(--shadow);
	}

	.card.live {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--rule));
	}

	.face {
		position: relative;
		flex: none;
		border-radius: 50%;
	}

	/* Their status, on the corner of their picture (colors: top of app.css). */
	.state-dot {
		position: absolute;
		right: 2px;
		bottom: 2px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		border: 3px solid var(--sunk);
		background: var(--status-online);
	}
	.state-dot.away { background: var(--status-away); }
	.state-dot.dnd { background: var(--status-dnd); }
	.state-dot.offline { background: var(--status-offline); }

	.about {
		position: relative;
		z-index: 1;
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
		flex: 1;
	}

	.name {
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--ink);
		text-decoration: none;
	}

	.name:hover {
		color: var(--accent);
	}

	/* On a card the name keeps clear of the round buttons, and what they're watching is one line. */
	.card .name {
		padding-right: 78px;
	}
	.state {
		font-size: 0.86rem;
		color: var(--ink-faint);
	}
	/* (Cut only at the sides, so a name's glow still shows above and below it.) */
	.card .name :global(.styled-name) {
		margin-inline: -6px;
		padding-inline: 6px;
		max-width: calc(100% + 12px);
		white-space: nowrap;
		overflow-x: clip;
		text-overflow: ellipsis;
		vertical-align: bottom;
	}

	.now {
		display: flex;
		align-items: baseline;
		gap: 5px;
		min-width: 0;
		font-size: var(--text-md);
		white-space: nowrap;
	}
	.now > * {
		flex: none;
	}
	.now .now-title {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.now .now-place::before {
		content: '· ';
	}

	.dot {
		display: inline-block;
		width: 8px;
		height: 8px;
		margin-right: 6px;
		border-radius: 50%;
		background: var(--good, #3c9);
		vertical-align: 1px;
	}

	/* What they're watching, faded in behind the right side of the card. */
	.poster {
		position: absolute;
		top: 0;
		right: 0;
		height: 100%;
		width: 34%;
		object-fit: cover;
		opacity: 0.28;
		mask-image: linear-gradient(to left, #000 30%, transparent);
		-webkit-mask-image: linear-gradient(to left, #000 30%, transparent);
		pointer-events: none;
	}

	.more {
		padding-inline: 11px;
	}

	/* The room: who and what on one side, its chat on the other (one under the other on a phone). */
	.room {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
		gap: 18px;
	}

	.room-side,
	.group {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-height: 240px;
		min-height: 80px;
		overflow-y: auto;
		padding: 10px;
		border-radius: var(--radius-sm);
		background: var(--sunk);
		font-size: var(--text-md);
	}

	.lines li {
		display: flex;
		gap: 8px;
		align-items: baseline;
		overflow-wrap: anywhere;
	}

	.lines li.mine strong {
		color: var(--accent);
	}

	.group form input {
		flex: 1;
		width: auto;
		min-width: 0;
	}

	.group form {
		flex-wrap: nowrap;
	}

	/* Who's in the room: a picture and a name each. */
	.people {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 14px;
		font-size: var(--text-md);
	}

	.person {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.what {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.code {
		font-size: var(--text-lg);
		letter-spacing: 0.08em;
	}

	.toggle {
		padding-top: 12px;
		border-top: 1px solid var(--rule);
	}

	.small {
		font-size: var(--text-sm);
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

	/* Friends page refresh: one quiet action hierarchy and banner strips that never sit behind text. */
	.friends {
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		gap: 16px;
		margin-bottom: 24px;
	}
	.head {
		align-items: flex-start;
		gap: 16px 20px;
		margin-bottom: 2px;
	}
	.titleline {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 8px 14px;
		min-width: 0;
	}
	.head h2 {
		margin: 0;
		font-size: clamp(1.8rem, 3vw, 2.05rem);
		line-height: 1.1;
		letter-spacing: -0.025em;
	}
	.summary {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		color: var(--ink-soft);
		font-size: 0.78rem;
		line-height: 1.3;
	}
	.online-dot {
		display: inline-block;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--status-online);
	}
	.summary .sep { color: var(--ink-faint); }
	.summary .quiet { color: var(--ink-faint); }
	.tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
	.tool {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		height: 36px;
		min-height: 36px;
		box-sizing: border-box;
		padding: 0 13px;
		border: 1px solid var(--rule-firm);
		border-radius: min(9px, calc(var(--radius-sm) + 6px));
		background: transparent;
		color: var(--ink);
		font: 550 0.84rem/1 var(--body);
		text-decoration: none;
		white-space: nowrap;
		cursor: pointer;
		transition: background 0.14s ease, border-color 0.14s ease;
	}
	.tool :global(svg) { width: 16px; height: 16px; }
	.tool:hover { border-color: var(--rule-firm); background: var(--surface-2); color: var(--ink); }
	.tool.icon { width: 36px; padding: 0; color: var(--ink-soft); }
	.tool.icon:hover { color: var(--ink); }
	.tool.primary { border-color: var(--accent); background: var(--accent); color: var(--accent-ink); font-weight: 650; }
	.tool.primary:hover { border-color: var(--accent); background: var(--accent); filter: brightness(1.06); }
	.tool:disabled { opacity: 0.55; cursor: default; }
	.tool.turning :global(svg) { animation: turn 0.8s linear infinite; }

	.friend-btn {
		min-height: 34px;
		padding: 0 12px;
		gap: 6px;
		border: 1px solid var(--rule-firm);
		border-radius: min(9px, calc(var(--radius-sm) + 6px));
		background: transparent;
		color: var(--ink);
		font-size: 0.8rem;
		font-weight: 550;
	}
	.friend-btn:hover:not(:disabled) { border-color: var(--rule-firm); background: var(--surface-2); color: var(--ink); }
	.friend-btn.main { border-color: var(--accent); background: var(--accent); color: var(--accent-ink); font-weight: 650; }
	.friend-btn.main:hover:not(:disabled) { border-color: var(--accent); background: var(--accent); filter: brightness(1.06); }
	.friend-btn.quiet { padding: 0 9px; border-color: transparent; background: transparent; color: var(--ink-soft); font-weight: 500; }
	.friend-btn.quiet:hover:not(:disabled) { border-color: transparent; background: var(--surface-2); color: var(--ink); }
	.friend-btn:disabled { opacity: 0.55; cursor: default; }

	.group-name.friend-group {
		margin: 5px 0 0;
		color: var(--ink-faint);
		font: 650 0.68rem/1.3 var(--body);
		letter-spacing: 0.09em;
		text-transform: uppercase;
		gap: 7px;
	}
	.group-num { color: var(--ink-faint); font-size: 0.72rem; font-weight: 500; letter-spacing: 0; }

	.cards { grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap: 12px; grid-auto-rows: 1fr; }
	.card {
		display: block;
		min-height: 0;
		padding: 0;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		color: var(--ink);
		overflow: hidden;
		cursor: pointer;
		transition: border-color 0.14s ease, box-shadow 0.14s ease;
	}
	.card:hover { border-color: var(--rule-firm); box-shadow: var(--shadow); }
	.card.live { border-color: var(--rule); }
	.cardbody { padding: 0 14px 14px; }
	.cardtop {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: flex-end;
		gap: 11px;
		min-width: 0;
		margin-top: -22px;
	}
	.face { position: relative; flex: none; display: inline-grid; border-radius: 50%; text-decoration: none; }
	.state-dot {
		position: absolute;
		right: -2px;
		bottom: -2px;
		width: 13px;
		height: 13px;
		border: 2.5px solid var(--surface);
		border-radius: 50%;
		background: var(--status-online);
	}
	.state-dot.away { background: var(--status-away); }
	.state-dot.dnd { background: var(--status-dnd); }
	.state-dot.offline { background: var(--status-offline); }
	.identity { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; padding-bottom: 2px; }
	.card .name { padding-right: 0; color: var(--ink); font-size: 0.98rem; font-weight: 650; line-height: 1.2; letter-spacing: -0.008em; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.card .name:hover { color: var(--accent); }
	.card .name :global(.styled-name) { margin-inline: 0; padding-inline: 0; max-width: 100%; }
	.card .state { color: var(--ink-soft); font-size: 0.72rem; line-height: 1.35; }
	.card-actions { display: flex; align-items: center; flex: none; gap: 6px; margin-left: auto; padding-bottom: 1px; }
	.icon-action {
		display: inline-grid;
		place-items: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: 8px;
		background: transparent;
		color: var(--ink-soft);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}
	.icon-action:hover { border-color: var(--rule); background: var(--surface-2); color: var(--ink); }
	.card .friend-btn { min-height: 30px; padding: 0 10px; border-radius: 8px; font-size: 0.75rem; }
	.card .now { margin-top: 10px; gap: 6px; color: var(--ink-soft); font-size: 0.76rem; line-height: 1.35; }
	.card .now .dot { display: none; }
	.now .doing { color: var(--ink-faint); }
	.now .now-title { color: var(--ink); font-weight: 600; }
	.now .now-place { color: var(--ink-soft); }

	/* Every friend's banner fills the whole card again (offline too), with a dark reading
	   gradient behind the picture, name and actions. */
	.card {
		display: flex;
		align-items: center;
		gap: 16px;
		min-height: 124px;
		padding: 12px 16px;
		border-radius: var(--radius);
		background: var(--sunk);
	}
	.card.has-banner {
		background-size: cover;
		background-position: center;
		background-repeat: no-repeat;
	}
	.card.has-banner::before {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(90deg, rgb(0 0 0 / 86%) 0%, rgb(0 0 0 / 68%) 55%, rgb(0 0 0 / 48%) 100%);
		pointer-events: none;
	}
	.cardbody {
		position: relative;
		z-index: 1;
		flex: 1;
		min-width: 0;
		padding: 0;
	}
	.cardtop { align-items: center; margin-top: 0; }
	.card .name { font-size: 1.05rem; }
	.card.has-banner .name,
	.card.has-banner .now,
	.card.has-banner .now .now-title { color: #fff; }
	.card.has-banner .state { color: rgb(255 255 255 / 82%); }
	.card.has-banner .now .doing,
	.card.has-banner .now .now-place { color: rgb(255 255 255 / 84%); }
	.card.has-banner .name {
		filter: drop-shadow(0 1px 1px rgb(0 0 0 / 95%)) drop-shadow(0 0 5px rgb(0 0 0 / 80%));
	}
	/* A dark custom name colour is turned into its light version on a banner (same hue, so its
	   letters stay whole and readable over any picture) instead of a tight white halo, which
	   hollowed out dark names. Names with an Outline picked keep exactly that edge. */
	.card.has-banner .name.name-lifted {
		filter: invert(1) hue-rotate(180deg) brightness(0.94) saturate(0.9)
			drop-shadow(0 1px 1px rgb(0 0 0 / 95%)) drop-shadow(0 0 5px rgb(0 0 0 / 80%));
	}
	.card.has-banner .now {
		text-shadow: 0 1px 2px rgb(0 0 0 / 95%), 0 0 6px rgb(0 0 0 / 70%);
	}
	.card.has-banner .state-dot { border-color: #222; }
	.card.has-banner .friend-btn.quiet,
	.card.has-banner .icon-action {
		border-color: rgb(255 255 255 / 24%);
		background: rgb(0 0 0 / 38%);
		color: #fff;
		backdrop-filter: blur(6px);
	}
	.card.has-banner .friend-btn.quiet:hover,
	.card.has-banner .icon-action:hover {
		border-color: rgb(255 255 255 / 45%);
		background: rgb(0 0 0 / 55%);
		color: #fff;
	}

</style>
