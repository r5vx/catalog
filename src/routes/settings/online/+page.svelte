<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { askText, confirmAction } from '$lib/confirm.svelte';
	import { page } from '$app/state';
	import { wording } from '$lib/altText';
	import { checkDisplayName } from '$lib/profanity';
	import { settingsCache } from '$lib/settingsCache';
	import Profile from './Profile.svelte';
	import SettingToggle from '$lib/SettingToggle.svelte';

	import { chat } from '$lib/chat.svelte';
	import { dayAndTime } from '$lib/dates';
	import { save } from '$lib/save.svelte';
	import { Copier } from '$lib/copyText.svelte';

	/** A line in the alternate wording when it's on (Settings → Personalization → Code), else as it is. */
	const t = (text: string) => wording(page.data.altMode, text);

	let profileMusicOn = $state(typeof window !== 'undefined' && localStorage.getItem('catalog:profile-music') === '1');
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
	/** A lasting code to take this Online account to a computer of one's own. */
	let recoveryCode = $state('');
	let recoveryProblem = $state('');
	let recoveryCopier = new Copier();
	async function showRecovery() {
		recoveryProblem = '';
		const answer = await cloud('link/recovery', 'POST', {});
		if (answer.ok && typeof answer.data?.code === 'string') recoveryCode = answer.data.code;
		else recoveryProblem = answer.data?.error ?? "Couldn't make a recovery code";
	}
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
		fetch(`/api/online/c/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, data: null }));

	/** What this profile keeps from its friends (on the server; null until known). */
	let privacy = $state<{ hideProfile: boolean; hideFriends: boolean } | null>(settingsCache.onlinePrivacy);
	let privacyProblem = $state('');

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
		const before = privacy;
		privacyProblem = '';
		privacy = { ...privacy, [which]: on };
		// (Not saved: the switch goes back, or it would say private while friends still see everything.)
		if (!(await cloud('privacy', 'PUT', privacy)).ok) {
			privacy = before;
			privacyProblem = "Couldn't save that.";
		}
		settingsCache.onlinePrivacy = privacy;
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
		if (await save('/api/online', { action: 'disconnect' })) await load();
	}


	async function setSwitch(which: 'reports' | 'share' | 'shared' | 'along' | 'autoJoin' | 'chatButton' | 'hideButton', on: boolean) {
		if (!status) return;
		status.switches[which] = on;
		// (The corner's button, drawn by the root layout, goes or comes at once.)
		if (which === 'chatButton') chat.button = on;
		if (await save('/api/online', { action: 'switches', [which]: on })) return;
		status.switches[which] = !on;
		if (which === 'chatButton') chat.button = !on;
	}

	/** Whether friends can try this profile's look (its own switch, per profile). */
	let lookShared = $state(true);
	$effect(() => {
		void fetch('/api/online/look-sharing').then((r) => (r.ok ? r.json() : null)).then((a) => { if (a) lookShared = a.on !== false; }).catch(() => {});
	});
	async function setLookShared(on: boolean) {
		lookShared = on;
		if (!(await save('/api/online/look-sharing', { on }))) lookShared = !on;
	}

	async function setSync(on: boolean) {
		if (!status) return;
		status.sync = on;
		if (await save('/api/online', { action: 'sync', on })) setTimeout(load, 4000);
		else status.sync = !on;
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
		if (!(await save('/api/online', { action: 'removals', on }))) status.removals = !on;
	}

	async function syncNow() {
		working = true;
		await save('/api/online', { action: 'syncNow' });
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
			if (!(await save('/api/online', { action: 'library', on: false }))) status.library.on = true;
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
		if (!(await save('/api/online', { action: 'library', on: true }))) status.library.on = false;
		working = false;
		await load();
	}

	async function libraryNow() {
		working = true;
		await save('/api/online', { action: 'libraryNow' });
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
		const answer = await cloud('account/delete', 'POST', { account: account.id, confirmation });
		if (answer.ok) {
			deleted = true;
			await load();
		} else {
			deleteProblem = answer.data?.error ?? "Couldn't delete your Online account";
		}
		deleting = false;
	}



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
	{@const live = status}
	{#if status.problem || problem}<p class="msg bad">{status.problem || problem}</p>{/if}

	{#if status.account && ownNameCheck.flagged}
		<section class="ask name-warn" role="status">
			<p>
				On leaderboards, in comments and in replies, other people see <code>***</code> instead of <strong data-no-translate>{status.account.name}</strong>, because your display name contains <code>"{ownNameCheck.matched}"</code> (<strong>{ownNameCheck.reason}</strong>). You still see your own name.
			</p>
			<button type="button" class="btn" disabled={nameReportSent} onclick={reportFalsePositiveName}>
				{nameReportSent ? 'Sent to Problem Reports' : 'Report false positive'}
			</button>
		</section>
	{/if}

	{#if status.account && status.account.name === status.computerName}
		<!-- Still called after the computer (joined before a name was asked for): asked here. -->
		<section class="ask">
			<h2>{t('Pick a name')}</h2>
			<p class="muted">Friends see this profile as {status.account.name}, the computer's name.</p>
			<form onsubmit={saveName} class="row">
				<input type="text" bind:value={newName} maxlength="30" autocomplete="off" placeholder={t('What friends will call you')} aria-label="Name" />
				<button type="submit" class="btn btn-primary" disabled={naming || !newName.trim()}>{t('Save')}</button>
			</form>
		</section>
	{/if}

	<div class="online">
		<div class="col">
			<section class="card">
				<div class="card-head">
					<h2>Profile</h2>
					<span class="state"><span class="dot"></span>Connected{#if status.computers > 1}{' · '}{status.computers} computers{/if}</span>
				</div>
				<Profile />
				{#if status.account?.google}
					<p class="faint small">Signed in with Google as <strong data-no-translate>{status.account.email}</strong>.</p>
				{/if}
			</section>

			<section class="card">
				<h2>Devices &amp; sync</h2>
				{#if status.google && !status.account?.google}
					<div><button type="button" class="btn btn-primary" onclick={google} disabled={waitingForGoogle}>{waitingForGoogle ? 'Waiting for Google…' : 'Sign in with Google'}</button></div>
				{/if}

				<div class="block">
					<h3 class="label">Link a device</h3>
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
				</div>

				<div class="block">
					<h3 class="label">Moving to your own computer?</h3>
					<p class="faint small">Save a recovery code before you go. On your own computer, install Catalog and choose “Sign in with a recovery code or a code from another computer” in Settings → Online. It keeps this Online account, your friends, lists and profile without needing the family's join code.</p>
					{#if recoveryCode}
						<div class="row recovery">
							<code class="code tabular" data-no-translate>{recoveryCode}</code>
							<button type="button" class="btn" onclick={() => recoveryCopier.copy(recoveryCode)}>
								{recoveryCopier.done ? 'Copied' : 'Copy code'}
							</button>
						</div>
						<p class="faint small">Keep it private: anyone with it can sign in as you. It works more than once.</p>
					{:else}
						<div><button type="button" class="btn" onclick={showRecovery}>Show my recovery code</button></div>
					{/if}
					{#if recoveryProblem}<p class="msg bad">{recoveryProblem}</p>{/if}
				</div>

				<div class="block">
					<h3 class="label">Sync</h3>
					<div class="setting-list">
						<SettingToggle title={t('Sync Continue watching across my computers')} checked={status.sync} onchange={setSync}>
							{#snippet sub()}
								{#if live.sync}
									{#if live.lastSync?.error}{live.lastSync.error}
									{:else if live.lastSync}Last synced {dayAndTime(live.lastSync.at)} · {live.lastSync.sent} sent · {live.lastSync.got} received
									{:else}Syncs every two minutes.{/if}
									<button type="button" class="link" onclick={syncNow} disabled={working}>Sync now</button>
								{:else}
									Pick up where you left off on any linked device.
								{/if}
							{/snippet}
						</SettingToggle>

						<SettingToggle title={t('Sync my library across my computers')} checked={status.library.on || libraryAsk !== null} disabled={libraryLooking} onchange={askLibrary}>
							{#snippet sub()}
								{#if live.library.on}
									{#if live.library.last?.error}{live.library.last.error}
									{:else if live.library.last}Last synced {dayAndTime(live.library.last.at)} · {live.library.last.sent} sent · {live.library.last.taken} updated · {live.library.last.added} added{live.library.last.removed ? ` · ${live.library.last.removed} removed` : ''}{live.library.last.left ? ` · ${live.library.last.left} left` : ''}
									{:else}Syncs every two minutes.{/if}
									<button type="button" class="link" onclick={libraryNow} disabled={working}>Sync now</button>
								{:else}
									Keep titles, ratings, and reviews in sync across computers.
								{/if}
							{/snippet}
						</SettingToggle>

						{#if status.library.on}
							<SettingToggle indent title={t('Remove titles here when I remove them on another computer')} hint="When off, a title you remove there stays here." checked={status.removals} onchange={setRemovals} />
						{/if}
					</div>

					{#if libraryLooking}<p class="faint small">Checking library preview…</p>{/if}
					{#if libraryProblem}<p class="msg bad">{libraryProblem}</p>{/if}
					{#if libraryAsk}
						<div class="ask">
							<p>
								Titles: <strong class="tabular">{libraryAsk.here}</strong> here, <strong class="tabular">{libraryAsk.there}</strong> on your other computers.
							</p>
							<ul class="tabular">
								<li>{libraryAsk.add} added here</li>
								<li>{libraryAsk.update} updated here (changed there more recently)</li>
								{#if libraryAsk.remove}<li>{libraryAsk.remove} removed here (removed there)</li>{/if}
								<li>{libraryAsk.send} sent to your other computers</li>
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
									<li><strong data-no-translate>{item.title}</strong> · {item.field} · {dayAndTime(item.at)}<br />
										This computer: {item.local} · Other computer: {item.remote} · Kept {item.winner === 'local' ? 'this computer’s value' : 'the other computer’s value'}
									</li>
								{/each}
							</ul>
						</details>
					{/if}
				</div>
			</section>
		</div>

		<div class="col">
			<section class="card">
				<h2>Social &amp; watch together</h2>
				<div class="setting-list">
					<SettingToggle title="Show friends my library & what I'm watching/reading" hint="Turn off to hide your entire library, watch history, and live watching/reading status from friends. (You can also hide single titles on their page.)" checked={status.switches.share} onchange={(on) => setSwitch('share', on)} />
					<SettingToggle title="Let friends watch along" hint="Friends can join what you're watching and see it in time with you." checked={status.switches.along} onchange={(on) => setSwitch('along', on)} />
					<SettingToggle title="Let friends try my look" hint="Friends can put on your theme, colors, background and logo for a while from your profile." checked={lookShared} onchange={setLookShared} />
					<SettingToggle title={t('Play what others start in a watch-together room')} hint="Automatically switch when someone in the room picks a title." checked={status.switches.autoJoin} onchange={(on) => setSwitch('autoJoin', on)} />
					<SettingToggle title="Show the chat button" hint="Show the floating Whisper button in the corner (press Enter anywhere to open Whispers without it)." checked={status.switches.chatButton === true} onchange={(on) => setSwitch('chatButton', on)} />
					<SettingToggle title="Play theme songs when a profile opens" hint="Off: a friend's theme song plays only when you press Play. Also in the ⋯ menu on any profile." checked={profileMusicOn} onchange={toggleProfileMusic} />
				</div>
			</section>

			<section class="card">
				<h2>Privacy &amp; contributions</h2>
				<div class="setting-list">
					{#if privacy}
						<SettingToggle title={t('Keep my profile private')} hint="Hide your profile activity and library stats from others." checked={privacy.hideProfile} onchange={(on) => setPrivacy('hideProfile', on)} />
						<SettingToggle title={t('Keep my friends list private')} hint="Prevent others from seeing who you're friends with." checked={privacy.hideFriends} onchange={(on) => setPrivacy('hideFriends', on)} />
						{#if privacyProblem}<p class="msg bad">{privacyProblem}</p>{/if}
					{/if}
					<SettingToggle title={'Show "Hide from friends" button on title pages'} hint="You can always right-click any title in Library or Continue watching to hide it. Turn this on to also show a button on each title's page." checked={status.switches.hideButton} onchange={(on) => setSwitch('hideButton', on)} />
					<SettingToggle title="Share Skip Intro and credits times" hint="The skip times Catalog finds here are shared with everyone, and theirs are used here." checked={status.switches.shared} onchange={(on) => setSwitch('shared', on)} />
					<SettingToggle title="Send problem reports" hint="When a video stops, subtitles don't fit or something goes wrong, a report is sent by itself." checked={status.switches.reports} onchange={(on) => setSwitch('reports', on)} />
				</div>
			</section>
		</div>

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
					<button type="button" class="btn btn-danger" onclick={deleteAccount} disabled={deleting}>{deleting ? 'Deleting…' : 'Delete account'}</button>
				</div>
				{#if deleteProblem}<p class="msg bad" role="alert">{deleteProblem}</p>{/if}
			{/if}
		</section>
	</div>
{/if}

<style>
	/* Two columns where the page is wide (Settings → Personalization → Layout): who you are and your devices on the left, what friends can see on the right. */
	.online {
		display: grid;
		gap: 18px;
		align-items: start;
	}

	.col {
		display: flex;
		flex-direction: column;
		gap: 18px;
		min-width: 0;
	}

	@container (min-width: 900px) {
		.online {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.danger-card {
			grid-column: 1 / -1;
		}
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

	.recovery {
		align-items: center;
		flex-wrap: wrap;
	}

	.recovery .code {
		overflow-wrap: anywhere;
		font-size: var(--text-sm);
	}

	.card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.state .dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--status-online);
	}

	/* A part of a card with its own small heading. */
	.block {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.block + .block {
		padding-top: 14px;
		border-top: 1px solid var(--rule);
	}

	.block .label {
		margin: 0;
		font-family: var(--body);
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
		font-size: var(--text-md);
		margin: 0 0 2px;
	}

	h2 {
		font-size: var(--text-lg);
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
		font-size: var(--text-sm);
		color: var(--ink-soft);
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
		font-size: var(--text-xl);
		letter-spacing: 0.08em;
	}

	.small {
		font-size: var(--text-sm);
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
		font-size: var(--text-sm);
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
