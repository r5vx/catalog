<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import Avatar from '$lib/Avatar.svelte';
	import PictureCropDialog from '$lib/PictureCropDialog.svelte';
	import { squarePicture, type Fit } from '$lib/pictureFit';
	import { keepPicture, pictureFile } from '$lib/keepPicture';
	import RecentPictures from '$lib/RecentPictures.svelte';
	import { settingsCache } from '$lib/settingsCache';

	/**
	 * Settings → Online's name and picture (its own page, Profile, until 2026-11-14): what friends see, for the profile using this page
	 * (each profile is its own person online: src/lib/server/online.ts). The picture is cut to a
	 * small square here, in the page, before it is sent; the meeting point keeps only that.
	 */
	type Account = { id: string; name: string; google: boolean; email: string | null; avatar: number };

	const cachedOnline = settingsCache.onlineStatus as { connected?: boolean; account?: Account | null; problem?: string } | null;
	let loaded = $state(Boolean(cachedOnline));
	let connected = $state(Boolean(cachedOnline?.connected));
	let account = $state<Account | null>(cachedOnline?.account ?? null);
	let name = $state(cachedOnline?.account?.name ?? '');
	let problem = $state(cachedOnline?.problem ?? '');
	let saved = $state('');
	let busy = $state(false);
	let fileBox = $state<HTMLInputElement | null>(null);

	async function load() {
		const status = await fetch('/api/online')
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (status) settingsCache.onlineStatus = status;
		connected = Boolean(status?.connected);
		account = status?.account ?? null;
		if (account && !name) name = account.name;
		problem = status?.problem ?? '';
		loaded = true;
	}
	onMount(load);

	async function send(body: { name?: string; avatar?: string }, done: string) {
		busy = true;
		problem = '';
		saved = '';
		const answer = await fetch('/api/online/c/me', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, data: null }));
		busy = false;
		if (!answer.ok) {
			problem = answer.data?.error ?? "The server couldn't be reached";
			return;
		}
		if (answer.data?.account) account = answer.data.account;
		saved = done;
		// The sidebar and top bar picture and name come from the page's data, which isn't asked
		// again on its own: the old picture stayed there until Catalog was opened again (2026-11-26).
		await invalidateAll();
	}

	function saveName(event: SubmitEvent) {
		event.preventDefault();
		const clean = name.trim();
		if (clean && clean !== account?.name) send({ name: clean }, 'Name saved.');
	}

	/** A picture just chosen: moved and zoomed in a round frame before it's sent (as Discord does). */
	let adjusting = $state<{ file: File; url: string } | null>(null);

	function pickPicture(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (fileBox) fileBox.value = '';
		adjust(file);
	}
	function adjust(file?: File | null) {
		if (file) adjusting = { file, url: URL.createObjectURL(file) };
	}
	let recentAgain = $state(0);

	function stopAdjusting() {
		if (adjusting) URL.revokeObjectURL(adjusting.url);
		adjusting = null;
	}

	async function applyPicture(fit: Fit) {
		const file = adjusting?.file;
		stopAdjusting();
		if (!file) return;
		try {
			await send({ avatar: await squarePicture(file, fit) }, 'Picture saved.');
			await keepPicture(file, 'avatar');
			recentAgain++;
		} catch {
			problem = "That file isn't a picture Catalog can read.";
		}
	}
</script>



{#if !loaded}
	<p class="muted">Loading…</p>
{:else if !connected}
	<p class="muted">The name and picture friends see. This Catalog isn't online yet: <a href="/settings/online">Settings → Online</a>.</p>
{:else if !account}
	<p class="msg bad">{problem || "The server couldn't be reached"}</p>
{:else}
	<div class="who">
		<Avatar id={account.id} name={name || account.name} rev={account.avatar} size={84} />
		<div class="details">
			<form onsubmit={saveName}>
				<label for="name">Name</label>
				<div class="row name-row">
					<input id="name" type="text" bind:value={name} maxlength="30" autocomplete="off" />
					<button type="submit" class="btn btn-primary" disabled={busy || !name.trim() || name.trim() === account.name}>Save</button>
				</div>
			</form>
			<div class="row">
				<button type="button" class="btn" onclick={() => fileBox?.click()} disabled={busy}>{account.avatar ? 'Change picture' : 'Choose a picture'}</button>
				{#if account.avatar}<button type="button" class="btn" onclick={() => send({ avatar: '' }, 'Picture removed.')} disabled={busy}>Remove</button>{/if}
			</div>
			<RecentPictures kind="avatar" again={recentAgain} disabled={busy} onpick={async (url) => adjust(await pictureFile(url))} />
		</div>
	</div>
	<input bind:this={fileBox} type="file" accept="image/*" hidden onchange={pickPicture} />
	{#if adjusting}
		<PictureCropDialog src={adjusting.url} title="Adjust your picture" round onapply={applyPicture} oncancel={stopAdjusting} />
	{/if}

	<div class="row">
		<a class="btn" href="/friends/{account.id}">Open my profile</a>
		<a class="btn" href="/friends/{account.id}?edit=1">Edit profile</a>
	</div>

	{#if problem}<p class="msg bad">{problem}</p>{/if}
	{#if saved}<p class="faint small">{saved}</p>{/if}
{/if}

<style>
	p {
		margin: 0;
		max-width: 62ch;
	}

	.who {
		display: flex;
		align-items: flex-start;
		gap: 18px;
	}

	.details {
		display: flex;
		flex-direction: column;
		gap: 10px;
		min-width: 0;
		flex: 1;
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
		width: min(100%, 18rem);
	}

	/* The name and its Save button stay on one line, however narrow the card is. */
	.name-row {
		flex-wrap: nowrap;
	}

	.name-row input {
		flex: 1;
		width: auto;
		min-width: 0;
	}

	.small {
		font-size: var(--text-sm);
	}

	@media (max-width: 480px) {
		.who {
			flex-direction: column;
		}
	}
</style>
