<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { askText, confirmAction } from '$lib/confirm.svelte';
	import { page } from '$app/state';
	import { wording } from '$lib/altText';
	import { checkDisplayName } from '$lib/profanity';
	import { settingsCache } from '$lib/settingsCache';
	import Profile from './Profile.svelte';

	import { chat } from '$lib/chat.svelte';

	/** A line in the alternate wording when it's on (Settings → Personalization → Code), else as it is. */
	const t = (text: string) => wording(page.data.altMode, text);

	let profileMusicOn = $state(typeof window === 'undefined' ? true : localStorage.getItem('catalog:profile-music') !== '0');
	function toggleProfileMusic(on: boolean) {
		profileMusicOn = on;
		try { localStorage.setItem('catalog:profile-music', on ? '1' : '0'); } catch {}
	}

	/**
	 * Settings → Online (src/lib/server/online.ts): this computer joining the meeting point, who the
	 * profile looking at this page is there (and their other computers), what's shared, and, for the
	 * owner, the problem reports Catalogs sent by themselves.
	 */
	type Account = { id: string; name: string; google: boolean; email: string | null; avatar: number };
	type Status = {
		connected: boolean;
		joined: boolean;
		problem: string;
		account: Account | null;
		computers: number;
		google: boolean;
		switches: { reports: boolean; share: boolean; shared: boolean; along: boolean; autoJoin: boolean; chatButton: boolean; hideButton: boolean };
		sync: boolean;
		lastSync: { at: number; sent: number; got: number; error: string } | null;
		conflicts?: { at: number; title: string; field: string; local: string; remote: string; winner: 'local' | 'remote' }[];
		library: { on: boolean; last: LibraryRound | null; nameOnly: number };
		removals: boolean;
		computerName: string;
		owner: boolean;
	};
	type LibraryRound = { at: number; sent: number; taken: number; added: number; removed: number; skipped: number; left: number; longNotes: number; error: string };
	type LibraryPreview = { here: number; there: number; add: number; update: number; remove: number; send: number; nameOnly: number };


	let status = $state<Status | null>(settingsCache.onlineStatus as Status | null);
	let joinCode = $state('');
	let joinName = $state('');
	/** The name typed in the "pick a name" box (shown while this person is still called after the computer). */
	let newName = $state('');
	let naming = $state(false);
	let working = $state(false);
	let problem = $state('');
	let linkCode = $state('');
	let otherCode = $state('');
	let linkProblem = $state('');
	let deleting = $state(false);
	let deleteProblem = $state('');
	let deleted = $state(false);

	let waitingForGoogle = $state(false);
	/** Before the library's first round: what it would do, with Go and Cancel. */
	let libraryAsk = $state<LibraryPreview | null>(null);
	let libraryProblem = $state('');
	let libraryLooking = $state(false);
	let googleTimer: ReturnType<typeof setInterval> | undefined;

	const post = (body: unknown) => fetch('/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
	const cloud = (path: string, method: string, body?: unknown) =>
		fetch(`/api/online/c/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => ({
			ok: r.ok,
			data: await r.json().catch(() => null)
		}));

	/** What this profile keeps from its friends (on the server; null until known). */
	let privacy = $state<{ hideProfile: boolean; hideFriends: boolean } | null>(settingsCache.onlinePrivacy);

	async function load() {
		const fresh = await fetch('/api/online')
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (fresh) {
			status = fresh;
			settingsCache.onlineStatus = fresh;
		}

		if (status?.connected && status.account?.id) {
			const mine = await cloud(`people/${status.account.id}/profile`, 'GET');
			if (mine.ok) {
				privacy = mine.data?.privacy ?? { hideProfile: false, hideFriends: false };
				settingsCache.onlinePrivacy = privacy;
			}
		}
	}

	async function setPrivacy(which: 'hideProfile' | 'hideFriends', on: boolean) {
		if (!privacy) return;
		privacy = { ...privacy, [which]: on };
		settingsCache.onlinePrivacy = privacy;
		await cloud('privacy', 'PUT', privacy);
	}

	onMount(load);
	onDestroy(() => clearInterval(googleTimer));

	let nameReportSent = $state(false);
	const ownNameCheck = $derived(status?.account?.name ? checkDisplayName(status.account.name) : { flagged: false, reason: null, matched: null });
	async function reportFalsePositiveName() {
		if (!status?.account?.name || nameReportSent) return;
		nameReportSent = true;
		await fetch('/api/online/report', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				kind: 'name-filter',
				title: status.account.name,
				note: `Display name "${status.account.name}" flagged as false positive (matched "${ownNameCheck.matched ?? ''}" — ${ownNameCheck.reason ?? 'unknown'})`
			})
		}).catch(() => {});
	}

	async function connect(event: SubmitEvent) {
		event.preventDefault();
		problem = '';
		working = true;
		const answer = await post({ action: 'connect', join: joinCode, name: joinName }).catch(() => null);
		working = false;
		if (!answer?.ok) {
			const said = await answer?.json().catch(() => null);
			problem = said?.message ?? "The server couldn't be reached";
			return;
		}
		joinCode = '';
		await load();
	}

	/** A computer of someone already online: only their other computer's code, then their library. */
	let firstLink = $state('');
	let firstProblem = $state('');
	async function linkFirst(event: SubmitEvent) {
		event.preventDefault();
		working = true;
		firstProblem = '';
		const answer = await post({ action: 'connect', link: firstLink }).catch(() => null);
		working = false;
		if (!answer?.ok) {
			const said = await answer?.json().catch(() => null);
			firstProblem = said?.message ?? "The server couldn't be reached";
			return;
		}
		firstLink = '';
		await load();
		// Linking is for the library: what keeping it in step would do comes up at once.
		if (status?.connected && !status.library.on) await askLibrary(true);
	}

	/** Back from "offline for now": the same computer and people, no join code needed. */
	async function comeBack() {
		working = true;
		problem = '';
		const answer = await post({ action: 'connect', join: '' }).catch(() => null);
		working = false;
		if (!answer?.ok) problem = "Couldn't go back online";
		await load();
	}

	async function leave() {
		const yes = await confirmAction({
			title: 'Go offline?',
			message: 'This computer pauses friends and syncing. Your Online account is kept, and you can go back online anytime.',
			confirmLabel: 'Go offline'
		});
		if (!yes) return;
		await post({ action: 'disconnect' });
		await load();
	}


	async function setSwitch(which: 'reports' | 'share' | 'shared' | 'along' | 'autoJoin' | 'chatButton' | 'hideButton', on: boolean) {
		if (!status) return;
		status.switches[which] = on;
		// (The corner's button, drawn by the root layout, goes or comes at once.)
		if (which === 'chatButton') chat.button = on;
		await post({ action: 'switches', ...status.switches });
	}

	/** Whether friends can try this profile's look (its own switch, per profile). */
	let lookShared = $state(true);
	$effect(() => {
		void fetch('/api/online/look-sharing').then((r) => (r.ok ? r.json() : null)).then((a) => { if (a) lookShared = a.on !== false; }).catch(() => {});
	});
	async function setLookShared(on: boolean) {
		lookShared = on;
		await fetch('/api/online/look-sharing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => {});
	}

	async function setSync(on: boolean) {
		if (!status) return;
		status.sync = on;
		await post({ action: 'sync', on });
		setTimeout(load, 4000);
	}

	async function saveName(event: SubmitEvent) {
		event.preventDefault();
		problem = '';
		naming = true;
		const res = await cloud('me', 'PUT', { name: newName.trim() });
		naming = false;
		if (!res.ok) {
			problem = (res.data as { error?: string } | null)?.error || "Couldn't save that name.";
			return;
		}
		newName = '';
		nameReportSent = false;
		await load();
	}

	async function setRemovals(on: boolean) {
		if (!status) return;
		status.removals = on;
		await post({ action: 'removals', on });
	}

	async function syncNow() {
		working = true;
		await post({ action: 'syncNow' }).catch(() => null);
		working = false;
		await load();
	}

	/** Ticking the library switch first shows what would happen; Go turns it on. */
	async function askLibrary(on: boolean) {
		if (!status) return;
		libraryProblem = '';
		if (!on) {
			libraryAsk = null;
			status.library.on = false;
			await post({ action: 'library', on: false });
			return;
		}
		libraryLooking = true;
		const answer = await post({ action: 'libraryPreview' })
			.then((r) => r.json())
			.catch(() => null);
		libraryLooking = false;
		if (!answer?.preview) {
			libraryProblem = answer?.error || "The server couldn't be reached";
			return;
		}
		libraryAsk = answer.preview;
	}

	async function startLibrary() {
		if (!status) return;
		libraryAsk = null;
		status.library.on = true;
		working = true;
		await post({ action: 'library', on: true }).catch(() => null);
		working = false;
		await load();
	}

	async function libraryNow() {
		working = true;
		await post({ action: 'libraryNow' }).catch(() => null);
		working = false;
		await load();
	}

	async function showLinkCode() {
		const answer = await cloud('link/code', 'POST', {});
		linkCode = answer.data?.code ?? '';
		linkProblem = answer.ok ? '' : (answer.data?.error ?? "Couldn't make a code");
	}

	async function useOtherCode(event: SubmitEvent) {
		event.preventDefault();
		linkProblem = '';
		const answer = await cloud('link/join', 'POST', { code: otherCode });
		if (!answer.ok) {
			linkProblem = answer.data?.error ?? "That code didn't work";
			return;
		}
		otherCode = '';
		await load();
	}

	/** Google's page opens in the computer's own browser; this page looks for the sign-in every few seconds. */
	async function google() {
		const answer = await cloud('google/start', 'POST', {});
		if (!answer.ok || !answer.data?.url) {
			linkProblem = answer.data?.error ?? "Google sign-in couldn't start";
			return;
		}
		window.open(answer.data.url, '_blank', 'noopener');
		waitingForGoogle = true;
		let tries = 0;
		clearInterval(googleTimer);
		googleTimer = setInterval(async () => {
			await load();
			if (status?.account?.google || ++tries > 60) {
				clearInterval(googleTimer);
				waitingForGoogle = false;
			}
		}, 4000);
	}

	async function deleteAccount() {
		const account = status?.account;
		if (!account || deleting) return;
		deleteProblem = '';
		const confirmation = await askText({
			title: `Delete the Online account for ${account.name}?`,
			message: 'This permanently deletes your friends, profile look and picture, messages, and the synced copy of your library and progress on the server. All linked computers are disconnected from this account, and Online pauses on this computer. Your local library stays. Type DELETE to confirm.',
			placeholder: 'Type DELETE',
			confirmLabel: 'Delete account'
		});
		if (confirmation === null) return;
		if (confirmation !== 'DELETE') {
			deleteProblem = 'Account not deleted. Type DELETE to confirm.';
			return;
		}
		deleting = true;
		const answer = await cloud('account/delete', 'POST', { account: account.id, confirmation }).catch(() => null);
		if (answer?.ok) {
			deleted = true;
			await load();
		} else {
			deleteProblem = answer?.data?.error ?? "Couldn't delete your Online account";
		}
		deleting = false;
	}


	const when = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

</script>

<svelte:head><title>Online · Catalog</title></svelte:head>

{#if !status}
	<p class="muted">Loading…</p>
{:else if !status.connected && status.joined}
	<section>
		<h2>Offline for now</h2>
		{#if deleted}
			<p>Your Online account was deleted. Your local library is still here. Going back online starts with a new account.</p>
		{:else}
			<p class="muted">Nothing is sent from this computer while offline. Your Online account is kept.</p>
		{/if}
		<div><button type="button" class="btn btn-primary" onclick={comeBack} disabled={working}>{working ? 'Connecting…' : 'Go back online'}</button></div>
		{#if problem}<p class="msg bad">{problem}</p>{/if}
	</section>
{:else if !status.connected}
	<section>
		<h2>Catalog online</h2>
		<p class="muted">Friends, watching together, and your progress on every computer. No video or settings go online.</p>
		<form onsubmit={linkFirst}>
			<label for="firstLink">Code from your other computer</label>
			<p class="faint">On that computer: Settings → Online → Show a code for another computer or TV.</p>
			<div class="row">
				<input id="firstLink" type="text" bind:value={firstLink} autocomplete="off" spellcheck="false" maxlength="40" />
				<button type="submit" class="btn btn-primary" disabled={working || !firstLink.trim()}>{working ? 'Linking…' : 'Link'}</button>
			</div>
		</form>
		{#if firstProblem}<p class="msg bad">{firstProblem}</p>{/if}
	</section>
	<section>
		<h2>New to Catalog online</h2>
		<form onsubmit={connect}>
			<label for="joinName">{t('Your name')}</label>
			<input id="joinName" type="text" bind:value={joinName} maxlength="30" autocomplete="off" placeholder={t('What friends will call you')} />
			<label for="join">{t('Join code')}</label>
			<div class="row">
				<input id="join" type="text" bind:value={joinCode} placeholder="XXXXX-XXXXX-XXXXX" autocomplete="off" spellcheck="false" />
				<button type="submit" class="btn btn-primary" disabled={working || !joinCode.trim() || !joinName.trim()}>{working ? 'Connecting…' : 'Connect'}</button>
			</div>
		</form>
		{#if problem}<p class="msg bad">{problem}</p>{/if}
	</section>
{:else}
	{#if status.problem}<p class="msg bad">{status.problem}</p>{/if}

	{#if status.account && ownNameCheck.flagged}
		<section class="ask name-warn" role="status">
			<p>
				Your display name <strong>{status.account.name}</strong> is hidden as <code>***</code> to other people on leaderboards, in comments and in replies because it contains <code>"{ownNameCheck.matched}"</code> (<strong>{ownNameCheck.reason}</strong>). You still see your own name normally.
			</p>
			<button type="button" class="btn" disabled={nameReportSent} onclick={reportFalsePositiveName}>
				{nameReportSent ? 'Sent to Problem Reports ✓' : 'Report false positive'}
			</button>
		</section>
	{/if}

	{#if status.account && status.account.name === status.computerName}
		<!-- Still called after the computer (joined before a name was asked for): asked here. -->
		<section class="ask">
			<h2>{t('Pick a name')}</h2>
			<p class="muted">{t('Friends see this profile as')} <strong>{status.account.name}</strong>, {t("the computer's name.")}</p>
			<form onsubmit={saveName} class="row">
				<input type="text" bind:value={newName} maxlength="30" autocomplete="off" placeholder={t('What friends will call you')} aria-label="Name" />
				<button type="submit" class="btn btn-primary" disabled={naming || !newName.trim()}>{t('Save')}</button>
			</form>
		</section>
	{/if}

	<div class="sections">
	<section class="card">
		<div class="card-head">
			<div>
				<h2>Account</h2>
				<p class="muted">
					Online as <strong>{status.account?.name ?? ''}</strong>{#if status.computers > 1}{' · '}{status.computers} computers{/if}
				</p>
			</div>
			<span class="status-pill"><span class="dot"></span>Connected</span>
		</div>
		{#if status.account?.google}
			<p class="faint small">Signed in with Google as <strong>{status.account.email}</strong>.</p>
		{/if}
	</section>

	<!-- Name and picture (was its own page, Profile, until 2026-11-14). -->
	<div class="card profile-wrap"><Profile /></div>

	<section class="card">
		<h2>Devices &amp; sync</h2>
		{#if status.google && !status.account?.google}
			<div><button type="button" class="btn btn-primary" onclick={google} disabled={waitingForGoogle}>{waitingForGoogle ? 'Waiting for Google…' : 'Sign in with Google'}</button></div>
		{/if}
		<div class="row">
			<button type="button" class="btn" onclick={showLinkCode}>Show a code for another computer or TV</button>
			{#if linkCode}<strong class="code tabular">{linkCode}</strong><span class="faint">15 minutes</span>{/if}
		</div>
		<form onsubmit={useOtherCode}>
			<label for="other">Sign in with a recovery code or a code from another computer</label>
			<div class="row">
				<input id="other" type="text" bind:value={otherCode} autocomplete="off" spellcheck="false" maxlength="40" />
				<button type="submit" class="btn" disabled={!otherCode.trim()}>Sign in</button>
			</div>
		</form>
		{#if linkProblem}<p class="msg bad">{linkProblem}</p>{/if}

		<div class="switch-list">
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">{t('Sync Continue Watching across my computers')}</span>
					{#if status.sync}
						<span class="switch-sub">
							{#if status.lastSync?.error}{status.lastSync.error}
							{:else if status.lastSync}Last at {when(status.lastSync.at)}: {status.lastSync.sent} sent, {status.lastSync.got} taken.
							{:else}Syncs every two minutes.{/if}
							<button type="button" class="link" onclick={syncNow} disabled={working}>Sync now</button>
						</span>
					{:else}
						<span class="switch-sub">Pick up where you left off on any linked device.</span>
					{/if}
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.sync} onchange={(e) => setSync(e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>

			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">{t('Sync my library across my computers')}</span>
					{#if status.library.on}
						<span class="switch-sub">
							{#if status.library.last?.error}{status.library.last.error}
							{:else if status.library.last}Last at {when(status.library.last.at)}: {status.library.last.sent} sent, {status.library.last.taken} updated, {status.library.last.added} added{status.library.last.removed ? `, ${status.library.last.removed} removed` : ''}{status.library.last.left ? `, ${status.library.last.left} left` : ''}.
							{:else}Syncs every two minutes.{/if}
							<button type="button" class="link" onclick={libraryNow} disabled={working}>Sync now</button>
						</span>
					{:else}
						<span class="switch-sub">Keep titles, ratings, and reviews in sync across computers.</span>
					{/if}
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.library.on || libraryAsk !== null} disabled={libraryLooking} onchange={(e) => askLibrary(e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>

			{#if status.library.on}
				<label class="switch-row sub-row">
					<span class="switch-copy">
						<span class="switch-title">{t('Remove titles here when I remove them on another computer')}</span>
						<span class="switch-sub">Mirror deletions from your other linked computers.</span>
					</span>
					<span class="switch">
						<input type="checkbox" checked={status.removals} onchange={(e) => setRemovals(e.currentTarget.checked)} />
						<span class="track"></span>
					</span>
				</label>
			{/if}
		</div>

		{#if libraryLooking}<p class="faint small">Checking library preview…</p>{/if}
		{#if libraryProblem}<p class="msg bad">{libraryProblem}</p>{/if}
		{#if libraryAsk}
			<div class="ask">
				<p>
					<strong class="tabular">{libraryAsk.here}</strong> titles here, <strong class="tabular">{libraryAsk.there}</strong> on your other computers.
				</p>
				<ul>
					<li><span class="tabular">{libraryAsk.add}</span> added here</li>
					<li><span class="tabular">{libraryAsk.update}</span> updated here (changed there more recently)</li>
					{#if libraryAsk.remove}<li><span class="tabular">{libraryAsk.remove}</span> removed here (removed there)</li>{/if}
					<li><span class="tabular">{libraryAsk.send}</span> sent to your other computers</li>
				</ul>
				{#if libraryAsk.nameOnly}<p class="faint small">{libraryAsk.nameOnly === 1 ? '1 title typed in by name, with no TMDB or AniList match, stays' : `${libraryAsk.nameOnly} titles typed in by name, with no TMDB or AniList match, stay`} on this computer only.</p>{/if}
				<p class="faint small">A copy of this library is saved in its backups folder first.</p>
				<div class="row">
					<button type="button" class="btn btn-primary" onclick={startLibrary}>Go</button>
					<button type="button" class="btn" onclick={() => (libraryAsk = null)}>Cancel</button>
				</div>
			</div>
		{/if}
		{#if status.library.on}
			{#if status.library.last?.longNotes}<p class="faint small">{status.library.last.longNotes === 1 ? '1 review is too long to send and stays' : `${status.library.last.longNotes} reviews are too long to send and stay`} on this computer.</p>{/if}
			{#if status.library.nameOnly}<p class="faint small">{status.library.nameOnly === 1 ? '1 title typed in by name stays' : `${status.library.nameOnly} titles typed in by name stay`} on this computer only.</p>{/if}
		{/if}
		{#if status.conflicts?.length}
			<details>
				<summary>Sync conflict history</summary>
				<ul>
					{#each status.conflicts as item}
						<li><strong data-no-translate>{item.title}</strong> · {item.field} · {when(item.at)}<br />
							This computer: {item.local} · Other computer: {item.remote} · Kept {item.winner === 'local' ? 'this computer’s value' : 'the other computer’s value'}
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	</section>

	<section class="card">
		<h2>Social &amp; watch together</h2>
		<div class="switch-list">
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Show friends my library &amp; what I'm watching/reading</span>
					<span class="switch-sub">Turn off to hide your entire library, watch history, and live watching/reading status from friends. (You can also hide single titles on their page.)</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.share} onchange={(e) => setSwitch('share', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Let friends watch along</span>
					<span class="switch-sub">Allow friends to join your playback session.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.along} onchange={(e) => setSwitch('along', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Let friends try my look</span>
					<span class="switch-sub">Friends can put on your theme, colors, background and logo for a while from your profile.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={lookShared} onchange={(e) => setLookShared(e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">{t('Play what others start in a watch-together room')}</span>
					<span class="switch-sub">Automatically switch when someone in the room picks a title.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.autoJoin} onchange={(e) => setSwitch('autoJoin', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Show the chat button</span>
					<span class="switch-sub">Show the floating Whisper button in the corner (press Enter anywhere to open Whispers without it).</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.chatButton === true} onchange={(e) => setSwitch('chatButton', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Play theme songs when a profile opens</span>
					<span class="switch-sub">Off: a friend's theme song plays only when you press Play. Also in the ⋯ menu on any profile.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={profileMusicOn} onchange={(e) => toggleProfileMusic(e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
		</div>
	</section>

	<section class="card">
		<h2>Privacy &amp; contributions</h2>
		<div class="switch-list">
			{#if privacy}
				<label class="switch-row">
					<span class="switch-copy">
						<span class="switch-title">{t('Keep my profile private')}</span>
						<span class="switch-sub">Hide your profile activity and library stats from others.</span>
					</span>
					<span class="switch">
						<input type="checkbox" checked={privacy.hideProfile} onchange={(e) => setPrivacy('hideProfile', e.currentTarget.checked)} />
						<span class="track"></span>
					</span>
				</label>
				<label class="switch-row">
					<span class="switch-copy">
						<span class="switch-title">{t('Keep my friends list private')}</span>
						<span class="switch-sub">Prevent others from seeing who you're friends with.</span>
					</span>
					<span class="switch">
						<input type="checkbox" checked={privacy.hideFriends} onchange={(e) => setPrivacy('hideFriends', e.currentTarget.checked)} />
						<span class="track"></span>
					</span>
				</label>
			{/if}
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Show "Hide from friends" button on title pages</span>
					<span class="switch-sub">You can always right-click any title in Library or Continue watching to hide it. Turn this on to also show a button on each title's page.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.hideButton} onchange={(e) => setSwitch('hideButton', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Share Skip Intro and credits times</span>
					<span class="switch-sub">Help everyone skip intros by sharing timestamps you mark.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.shared} onchange={(e) => setSwitch('shared', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Send problem reports</span>
					<span class="switch-sub">Automatically report playback stalls, subtitle mismatches, and errors.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={status.switches.reports} onchange={(e) => setSwitch('reports', e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
		</div>
	</section>

	<section class="card danger-card">
		<div class="danger-row">
			<div>
				<h3>Pause Online</h3>
				<p class="faint small">Pause Online on this computer without deleting your account.</p>
			</div>
			<button type="button" class="btn" onclick={leave} disabled={deleting}>Go offline</button>
		</div>
		{#if status.account}
			<div class="danger-row sep">
				<div>
					<h3>Delete Online account</h3>
					<p class="faint small">Permanently remove your Online account from all linked computers. Your local library stays.</p>
				</div>
				<button type="button" class="btn delete-account" onclick={deleteAccount} disabled={deleting}>{deleting ? 'Deleting…' : 'Delete account'}</button>
			</div>
			{#if deleteProblem}<p class="msg bad" role="alert">{deleteProblem}</p>{/if}
		{/if}
	</section>
	</div>
{/if}

<style>
	.sections {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin-bottom: 0;
	}

	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		min-width: 0;
	}

	.profile-wrap {
		margin-bottom: 0;
	}

	.card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.status-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		border-radius: 999px;
		font-size: 0.8rem;
		font-weight: 500;
		background: color-mix(in srgb, var(--accent) 14%, transparent);
		color: var(--accent);
	}

	.status-pill .dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: currentColor;
	}

	.switch-list {
		display: flex;
		flex-direction: column;
		margin-top: 2px;
	}

	.switch-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 11px 0;
		border-top: 1px solid color-mix(in srgb, var(--rule) 65%, transparent);
		cursor: pointer;
	}

	.switch-row:first-child {
		border-top: 0;
		padding-top: 4px;
	}

	.switch-row:last-child {
		padding-bottom: 2px;
	}

	.switch-row.sub-row {
		padding-left: 14px;
	}

	.switch-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.switch-title {
		font-size: 0.94rem;
		color: var(--ink);
	}

	.switch-sub {
		font-size: 0.82rem;
		color: var(--ink-faint);
	}

	.switch {
		position: relative;
		flex-shrink: 0;
		width: 40px;
		height: 22px;
	}

	.switch input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: pointer;
	}

	.switch .track {
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 999px;
		background: var(--rule);
		transition: background 0.16s ease;
	}

	.switch .track::after {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #fff;
		transition: transform 0.16s ease;
	}

	.switch input:checked + .track {
		background: var(--accent);
	}

	.switch input:checked + .track::after {
		transform: translateX(18px);
	}

	.switch input:focus-visible + .track {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.danger-card {
		gap: 14px;
	}

	.danger-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.danger-row.sep {
		border-top: 1px solid var(--rule);
		padding-top: 14px;
	}

	.danger-row h3 {
		font-size: 0.94rem;
		margin: 0 0 2px;
	}

	.delete-account {
		color: color-mix(in srgb, var(--rating-bad) 75%, var(--ink));
		border-color: color-mix(in srgb, var(--rating-bad) 40%, var(--rule));
	}

	h2 {
		font-size: 1.1rem;
		margin: 0;
	}

	p {
		margin: 0;
		max-width: 62ch;
	}

	form {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	label {
		font-size: 0.9rem;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.row input {
		width: min(100%, 20rem);
	}

	.code {
		font-size: 1.4rem;
		letter-spacing: 0.08em;
	}

	.small {
		font-size: 0.85rem;
		margin-top: -6px;
	}

	.ask {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px 14px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		max-width: 62ch;
	}

	.ask ul {
		margin: 0;
		padding-left: 1.2rem;
		font-size: 0.92rem;
	}

	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--accent);
		font: inherit;
		cursor: pointer;
		text-decoration: underline;
	}


</style>
