<script lang="ts">
	import { onMount } from 'svelte';

	type User = {
		id: string;
		name: string;
		joined: number;
		google: boolean;
		avatar: number;
		status: string;
		seen: number;
		active: number;
		watching: { title: string; season: number; episode: number; at: number } | null;
		computers: number;
		houses: string;
		firstComputer: number | null;
		friends: number;
		flagged: boolean;
		whitelisted: boolean;
	};
	type Listed = { name: string; added: number };

	let users = $state<User[]>([]);
	let serverNow = $state(Date.now());
	let loading = $state(true);
	let problem = $state('');
	let oldServer = $state(false);
	let search = $state('');
	let show = $state<'all' | 'online' | 'masked'>('all');

	let whitelist = $state<Listed[]>([]);
	let whitelistOnline = $state(true);
	let typedName = $state('');
	let adding = $state(false);
	let whitelistProblem = $state('');

	let editing = $state<string | null>(null);
	let editDay = $state('');
	let savingDay = $state(false);
	let dayProblem = $state('');

	/** Seen in the last 6 minutes (Catalog says it's in use every couple of minutes). */
	const ONLINE_FOR = 6 * 60 * 1000;
	const isOnline = (u: User) => u.status !== 'invisible' && serverNow - (u.active ?? 0) < ONLINE_FOR;
	const listedNames = $derived(new Set(whitelist.map((w) => w.name)));
	const isListed = (u: User) => u.whitelisted || listedNames.has(u.name.trim().toLowerCase());

	async function load() {
		loading = true;
		problem = '';
		const answer = await fetch('/api/online/users')
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		loading = false;
		if (answer?.ok && answer.data?.users) {
			users = answer.data.users;
			serverNow = answer.data.now ?? Date.now();
			oldServer = false;
		} else if (answer?.data?.error === 'old-server') {
			oldServer = true;
		} else {
			problem = answer?.data?.error ?? "The server couldn't be reached";
		}
	}

	async function loadWhitelist() {
		const answer = await fetch('/api/online/name-whitelist')
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		if (answer?.ok && answer.data) {
			whitelist = answer.data.names ?? [];
			whitelistOnline = !!answer.data.online;
		}
	}

	async function addToWhitelist(name: string) {
		const clean = name.trim();
		if (!clean || adding) return;
		adding = true;
		whitelistProblem = '';
		const answer = await fetch('/api/online/name-whitelist', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ name: clean })
		})
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		adding = false;
		if (answer?.ok && answer.data) {
			whitelist = answer.data.names ?? whitelist;
			whitelistOnline = !!answer.data.online;
			typedName = '';
		} else {
			whitelistProblem = answer?.data?.error ?? "Couldn't add that name";
		}
	}

	async function removeFromWhitelist(name: string) {
		const clean = name.trim().toLowerCase();
		const answer = await fetch(`/api/online/name-whitelist?name=${encodeURIComponent(clean)}`, { method: 'DELETE' })
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		if (answer?.ok && answer.data) {
			whitelist = answer.data.names ?? whitelist.filter((w) => w.name !== clean);
			whitelistOnline = !!answer.data.online;
			users = users.map((u) => (u.name.trim().toLowerCase() === clean ? { ...u, whitelisted: false } : u));
		}
	}

	/** A date box's value (yyyy-mm-dd, in this computer's time) from milliseconds, and back (noon, so no time zone moves the day). */
	const dayOf = (ms: number) => {
		const d = new Date(ms);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	};
	const msOf = (day: string) => {
		const [y, m, d] = day.split('-').map(Number);
		return new Date(y, m - 1, d, 12).getTime();
	};

	function startEdit(u: User) {
		editing = u.id;
		editDay = dayOf(u.joined);
		dayProblem = '';
	}

	async function saveDay(u: User) {
		if (!editDay || savingDay) return;
		savingDay = true;
		dayProblem = '';
		const joined = msOf(editDay);
		const answer = await fetch('/api/online/users', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ id: u.id, joined })
		})
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		savingDay = false;
		if (answer?.ok) {
			users = users.map((x) => (x.id === u.id ? { ...x, joined: answer.data?.joined ?? joined } : x));
			editing = null;
		} else {
			dayProblem = answer?.data?.error ?? "Couldn't save the date";
		}
	}

	const longDay = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

	function ago(ms: number) {
		if (!ms) return 'Never';
		const minutes = Math.round((serverNow - ms) / 60_000);
		if (minutes < 1) return 'Just now';
		if (minutes < 60) return `${minutes} min ago`;
		const hours = Math.round(minutes / 60);
		if (hours < 24) return `${hours} h ago`;
		const days = Math.round(hours / 24);
		if (days < 30) return days === 1 ? 'Yesterday' : `${days} days ago`;
		return longDay(ms);
	}

	const episodeOf = (w: NonNullable<User['watching']>) => (w.season || w.episode ? ` · S${w.season}E${w.episode}` : '');

	const shown = $derived.by(() => {
		const needle = search.trim().toLowerCase();
		return users.filter((u) => {
			if (show === 'online' && !isOnline(u)) return false;
			if (show === 'masked' && !u.flagged) return false;
			if (needle && !u.name.toLowerCase().includes(needle) && !u.houses.toLowerCase().includes(needle)) return false;
			return true;
		});
	});
	const onlineCount = $derived(users.filter(isOnline).length);
	const maskedCount = $derived(users.filter((u) => u.flagged).length);

	onMount(() => {
		void load();
		void loadWhitelist();
	});
</script>

<section class="users">
	<header class="top">
		<div>
			<h2>Users</h2>
			{#if users.length}
				<p class="faint small">{users.length} on Catalog Online · {onlineCount} online now</p>
			{/if}
		</div>
		<button type="button" class="btn" onclick={load} disabled={loading}>{loading ? 'Looking…' : 'Look again'}</button>
	</header>

	{#if oldServer}
		<p class="msg">The online server doesn't list users yet. It gets this with the next release's server update.</p>
	{:else if problem}
		<p class="msg bad">{problem}</p>
	{/if}

	{#if users.length}
		<div class="filters">
			<input class="find" type="search" bind:value={search} placeholder="Find a name or computer" aria-label="Find a user" />
			<div class="chips" role="group" aria-label="Show">
				<button type="button" class:on={show === 'all'} onclick={() => (show = 'all')}>All <span>{users.length}</span></button>
				<button type="button" class:on={show === 'online'} onclick={() => (show = 'online')}>Online now <span>{onlineCount}</span></button>
				<button type="button" class:on={show === 'masked'} onclick={() => (show = 'masked')}>Masked names <span>{maskedCount}</span></button>
			</div>
		</div>

		<ul class="list">
			{#each shown as u (u.id)}
				<li>
					<span class="face">
						{#if u.avatar}
							<img src={`/api/online/avatar/${u.id}?v=${u.avatar}`} alt="" loading="lazy" />
						{:else}
							<span class="letter">{(u.name || '?').slice(0, 1).toUpperCase()}</span>
						{/if}
						<span class="dot {isOnline(u) ? (u.status === 'away' || u.status === 'dnd' ? u.status : 'online') : 'off'}" title={isOnline(u) ? u.status || 'online' : 'offline'}></span>
					</span>

					<div class="who">
						<div class="name-line">
							<strong>{u.name || 'No name'}</strong>
							{#if u.flagged && isListed(u)}
								<span class="tag ok">Whitelisted</span>
							{:else if u.flagged}
								<span class="tag warn">Shown as ***</span>
							{/if}
							{#if u.google}<span class="tag">Google</span>{/if}
						</div>
						<div class="faint small">
							{#if u.watching && isOnline(u)}
								Watching {u.watching.title}{episodeOf(u.watching)}
							{:else if isOnline(u)}
								Online now
							{:else}
								Last seen {ago(u.seen)}
							{/if}
							· {u.computers} {u.computers === 1 ? 'computer' : 'computers'}{#if u.houses}{' '}({u.houses}){/if}
							· {u.friends} {u.friends === 1 ? 'friend' : 'friends'}
						</div>
					</div>

					<div class="joined">
						{#if editing === u.id}
							<form class="day-edit" onsubmit={(e) => { e.preventDefault(); void saveDay(u); }}>
								<input type="date" bind:value={editDay} min="2025-01-01" max={dayOf(Date.now())} aria-label="Joined on" />
								<button type="submit" class="btn small-btn" disabled={savingDay || !editDay}>{savingDay ? 'Saving…' : 'Save'}</button>
								<button type="button" class="link" onclick={() => (editing = null)}>Cancel</button>
							</form>
							{#if u.firstComputer && dayOf(u.firstComputer) !== dayOf(u.joined)}
								<button type="button" class="link small" onclick={() => (editDay = dayOf(u.firstComputer!))}>First computer joined {longDay(u.firstComputer)}</button>
							{/if}
							{#if dayProblem}<span class="bad small">{dayProblem}</span>{/if}
						{:else}
							<span class="joined-line"><span class="faint small">Joined</span>
							<button type="button" class="day" onclick={() => startEdit(u)} title="Change the join date">{longDay(u.joined)}</button></span>
						{/if}
						{#if u.flagged && !isListed(u)}
							<button type="button" class="link" onclick={() => addToWhitelist(u.name)}>Whitelist name</button>
						{:else if isListed(u)}
							<button type="button" class="link quiet" onclick={() => removeFromWhitelist(u.name)}>Remove from whitelist</button>
						{/if}
					</div>

				</li>
			{:else}
				<li class="empty faint">Nobody matches.</li>
			{/each}
		</ul>
	{:else if loading}
		<p class="faint">Looking…</p>
	{/if}

	<section class="wl">
		<h3>Name whitelist</h3>
		<p class="faint small">Names here are never shown as *** on leaderboards, comments or friends lists.</p>
		<form class="wl-form" onsubmit={(e) => { e.preventDefault(); void addToWhitelist(typedName); }}>
			<input type="text" bind:value={typedName} placeholder="A display name" maxlength="60" aria-label="Display name to whitelist" />
			<button type="submit" class="btn" disabled={adding || !typedName.trim()}>{adding ? 'Adding…' : 'Whitelist'}</button>
		</form>
		{#if whitelistProblem}<p class="msg bad">{whitelistProblem}</p>{/if}
		{#if !whitelistOnline}<p class="faint small">Kept on this computer until the online server is updated with the next release.</p>{/if}
		{#if whitelist.length}
			<ul class="wl-list">
				{#each whitelist as entry (entry.name)}
					<li>
						<span>{entry.name}</span>
						<button type="button" aria-label={`Remove ${entry.name}`} onclick={() => removeFromWhitelist(entry.name)}>
							<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</section>

<style>
	.users {
		display: grid;
		gap: 0.9rem;
		container-type: inline-size;
	}

	h2 {
		margin: 0 0 2px;
	}

	h3 {
		margin: 0;
		font-size: var(--text-md);
	}

	.top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.top p {
		margin: 0;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}

	.find,
	.wl-form input {
		flex: 1 1 220px;
		min-width: 0;
		padding: 8px 14px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-md);
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.chips button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.chips button span {
		color: var(--ink-faint);
		font-size: var(--text-xs);
	}

	.chips button.on {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent);
	}

	.chips button.on span {
		color: inherit;
	}

	.list,
	.wl-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.list {
		display: grid;
		gap: 6px;
	}

	.list li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 14px;
		padding: 10px 14px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.list li.empty {
		display: block;
		text-align: center;
	}

	.face {
		position: relative;
		width: 40px;
		height: 40px;
	}

	.face img,
	.letter {
		width: 40px;
		height: 40px;
		border-radius: 50%;
		object-fit: cover;
	}

	.letter {
		display: grid;
		place-items: center;
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
	}

	.dot {
		position: absolute;
		right: -1px;
		bottom: -1px;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		border: 2px solid var(--surface);
		background: var(--ink-faint);
	}

	.dot.online {
		background: var(--good);
	}

	.dot.away {
		background: var(--warn);
	}

	.dot.dnd {
		background: #e5484d;
	}

	.who {
		min-width: 0;
	}

	.name-line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}

	.name-line strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.who .small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tag {
		white-space: nowrap;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--sunk);
		color: var(--ink-soft);
		font-size: var(--text-2xs);
	}

	.tag.warn {
		background: color-mix(in srgb, var(--warn) 18%, transparent);
		color: var(--warn);
	}

	.tag.ok {
		background: color-mix(in srgb, var(--good) 18%, transparent);
		color: var(--good);
	}

	.joined {
		display: grid;
		justify-items: end;
		gap: 4px;
	}

	.joined-line {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
		white-space: nowrap;
	}

	.day {
		border: 0;
		border-bottom: 1px dashed var(--rule-firm);
		background: none;
		padding: 0;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.day:hover {
		color: var(--accent);
		border-bottom-color: var(--accent);
	}

	.day-edit {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.day-edit input {
		padding: 5px 8px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		color-scheme: light dark;
	}

	.small-btn {
		padding: 5px 12px;
	}

	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--accent);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.link.quiet {
		color: var(--ink-faint);
	}

	.bad {
		color: #e5484d;
	}

	.wl {
		display: grid;
		gap: 8px;
		margin-top: 0.6rem;
		padding-top: 1rem;
		border-top: 1px solid var(--rule);
	}

	.wl p {
		margin: 0;
	}

	.wl-form {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.wl-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.wl-list li {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px 6px 4px 12px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--sunk);
		font-size: var(--text-sm);
	}

	.wl-list button {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--ink-faint);
		cursor: pointer;
	}

	.wl-list button:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	@container (max-width: 620px) {
		.list li {
			grid-template-columns: auto minmax(0, 1fr);
		}

		.joined {
			grid-column: 2;
			justify-items: start;
		}

		.who .small {
			white-space: normal;
		}
	}
</style>
