<script lang="ts">
	import { untrack } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import NoteEditor from '$lib/NoteEditor.svelte';
	import BackLink from '$lib/BackLink.svelte';
	import NoteView from '$lib/NoteView.svelte';
	import NoteIcon from '$lib/NoteIcon.svelte';
	import { confirmAction } from '$lib/confirm.svelte';
	import { pinCountdown } from '$lib/pinWait.svelte';
	import { save as sendChange } from '$lib/save.svelte';
	import type { PageData, ActionData } from './$types';
	import { shortDate } from '$lib/dates';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const wait = pinCountdown(() => data.pinWait);

	/*
	 * The same page on two devices: one left open on the phone used to write what it had over what was typed on the
	 * computer since. When this page last changed goes along with every save, so the server knows (updateNote).
	 */
	const id = $derived(data.note.id);
	/** Of the text the editor shows: only another page, or drawing it anew, changes that. */
	let changedAt = $derived.by(() => (void id, untrack(() => data.note.updatedAt)));
	/** Another device's text was written over: it's in the version history. */
	let clash = $derived.by(() => (void id, false));
	function saved(answer: { savedAt: string; clash: boolean }) {
		changedAt = answer.savedAt;
		if (answer.clash) clash = true;
	}

	let editor = $state<NoteEditor | null>(null);
	/** Goes up when the page has to be drawn anew. */
	let drawn = $state(0);

	/** Back at this page, with nothing unsaved in it: shown as another device has left it. */
	async function lookAgain() {
		if (document.visibilityState !== 'visible' || !editor || editor.unsaved()) return;
		const before = changedAt;
		const now = await fetch(`/api/notes?id=${id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (!now || now.updatedAt === before) return;
		await invalidateAll();
		if (!editor || editor.unsaved() || changedAt !== before) return;
		changedAt = data.note.updatedAt;
		drawn++;
	}

	async function save(title: string, body: string) {
		const response = await fetch('/api/notes', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: data.note.id, title, body, since: changedAt })
		});
		if (!response.ok) throw new Error('save failed');
		saved(await response.json());
	}

	/** False when it didn't save (always true as the window closes: there's nobody left to tell). */
	function saveNow(title: string, body: string, unloading: boolean): boolean {
		const payload = JSON.stringify({ id: data.note.id, title, body, since: changedAt });
		if (unloading) {
			// (Browsers refuse a "keepalive" of over 64 KB outright: a long page goes without.)
			const keepalive = new Blob([payload]).size < 60_000;
			fetch('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive }).catch(() => {});
			return true;
		}
		// Synchronous on purpose: the notes list loads next and has to see this save.
		const xhr = new XMLHttpRequest();
		xhr.open('POST', '/api/notes', false);
		xhr.setRequestHeader('Content-Type', 'application/json');
		try {
			xhr.send(payload);
			if (xhr.status !== 200) return false;
			saved(JSON.parse(xhr.responseText));
			return true;
		} catch {
			return false;
		}
	}

	// No "are you sure": it goes to Recently deleted, where it can be brought back for a week.
	async function remove() {
		if (await sendChange('/api/notes', { id: data.note.id }, 'DELETE')) goto('/notes', { invalidateAll: true });
	}

	async function act(action: 'restore' | 'erase') {
		if (
			action === 'erase' &&
			!(await confirmAction({ title: `Delete "${data.note.title}" for good?`, message: "This can't be undone.", confirmLabel: 'Delete forever' }))
		)
			return;
		if (!(await sendChange('/api/notes', { id: data.note.id, action }, 'PATCH'))) return;
		if (action === 'erase') goto('/notes/deleted', { invalidateAll: true });
		else goto(`/notes/${data.note.id}`, { invalidateAll: true });
	}
</script>

<svelte:head><title>{data.note.title} · Catalog</title></svelte:head>
<svelte:window onfocus={lookAgain} />
<svelte:document onvisibilitychange={lookAgain} />

<BackLink href="/notes">Notes</BackLink>

{#if data.locked}
	<div class="gate">
		<span class="padlock" aria-hidden="true"><NoteIcon name="lock" size={34} /></span>
		<h1 data-no-translate>{data.note.title}</h1>
		{#if data.pinSet}
			<p class="muted">Locked. Enter your PIN to read it.</p>
		{:else}
			<p class="muted">Locked. <a href="/settings/devices?tab=pin">Set a PIN</a> to open it.</p>
		{/if}

		{#if wait.left}
			<p class="msg bad" role="timer">{wait.text}</p>
		{:else if form?.pinError && !data.pinWait}
			<p class="msg bad" role="alert">{form.pinError}</p>
		{/if}

		{#if data.pinSet}
			<form method="POST" action="?/unlock" class="pin-form">
				<!-- svelte-ignore a11y_autofocus -->
				<input
					type="password"
					name="pin"
					placeholder="PIN"
					autocomplete="off"
					aria-label="PIN"
					autofocus
				/>
				<button type="submit" class="btn btn-primary" disabled={wait.left > 0}>Unlock</button>
			</form>
		{/if}
	</div>
{:else}
	{#if form?.lockError}
		<p class="msg bad" role="alert">{form.lockError}</p>
	{/if}

	<p class="dates faint tabular">
		Created {shortDate(data.note.createdAt)} · Last edited {shortDate(data.note.updatedAt)}
	</p>

	{#if data.note.deletedAt}
		<div class="deleted-bar">
			<span>In Recently deleted — deleted for good on {shortDate(data.erasedOn ?? data.note.deletedAt)}.</span>
			<div class="deleted-actions">
				<button type="button" class="btn btn-primary" onclick={() => act('restore')}>Restore</button>
				<button type="button" class="btn btn-danger" onclick={() => act('erase')}>Delete forever</button>
			</div>
		</div>
		<NoteView title={data.note.title} body={data.note.body} />
	{:else}
		{#if clash}
			<p class="msg" role="status">
				This page was changed on another device too. What it said there is in the <a href="/notes/{data.note.id}/history">version history</a>.
			</p>
		{/if}
		{#key `${id} ${drawn}`}
			<NoteEditor bind:this={editor} initialTitle={data.note.title} initialBody={data.note.body} onsave={save} onleave={saveNow} />
		{/key}

		<div class="tools">
			{#if data.note.locked}
				<div class="locked-row">
					<span class="muted with-icon"><NoteIcon name="lock" size={14} />Locked. The PIN is needed to open this page.</span>
					<form method="POST" action="?/unlockPermanently">
						<button type="submit" class="btn">Remove the lock</button>
					</form>
				</div>
				<form method="POST" action="?/forget">
					<button type="submit" class="btn btn-quiet">Lock again now</button>
				</form>
			{:else if data.pinSet}
				<form method="POST" action="?/lock">
					<button type="submit" class="btn with-icon"><NoteIcon name="lock" size={14} />Lock this page</button>
				</form>
			{:else}
				<p class="faint hint">
					<a href="/settings/devices?tab=pin">Set a PIN</a> if you want to lock pages.
				</p>
			{/if}

			<a href="/notes/{data.note.id}/history" class="btn action-chip">
				<NoteIcon name="history" size={14} />Version history{data.versionCount ? ` (${data.versionCount})` : ''}
			</a>

			<button type="button" class="btn action-chip btn-danger" onclick={remove}>Delete this page</button>
		</div>
	{/if}
{/if}

<style>
	.deleted-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 16px;
		margin-bottom: 14px;
		padding: 12px 14px;
		background: var(--warn-bg);
		border: 1px solid var(--warn);
		border-radius: var(--radius);
		color: var(--warn);
		font-weight: 600;
		font-size: var(--text-md);
	}

	.deleted-actions {
		display: flex;
		gap: 8px;
	}

	.dates {
		font-size: var(--text-xs);
		margin: 0 0 8px;
	}

	/* ---------------------------------------------------------- the lock */

	.gate {
		max-width: 38ch;
		margin: 10vh auto 0;
		text-align: center;
		display: flex;
		flex-direction: column;
		gap: 10px;
		align-items: center;
		padding: 24px;
		border: 1px solid var(--rule);
		border-radius: 14px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}

	.padlock {
		line-height: 1;
		color: var(--accent);
	}

	.with-icon {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.gate h1 {
		font-size: 1.5rem;
	}

	.gate .muted {
		margin: 0;
		font-size: var(--text-md);
	}

	.pin-form {
		display: flex;
		gap: 8px;
		margin-top: 6px;
		width: 100%;
	}

	.pin-form input {
		flex: 1;
		min-width: 0;
		text-align: center;
	}

	.msg {
		border-radius: var(--radius-sm);
		padding: 9px 13px;
		margin: 0;
		font-size: var(--text-sm);
		width: 100%;
	}

	.bad {
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
	}

	/* --------------------------------------------------------- the tools */

	.tools {
		margin-top: 22px;
		padding: 12px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}

	.locked-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		padding: 10px 14px;
	}

	.locked-row .muted {
		font-size: var(--text-md);
	}

	.btn-quiet {
		border-color: transparent;
		background: transparent;
		color: var(--ink-faint);
		padding-left: 0;
	}

	.btn-quiet:hover {
		background: transparent;
		color: var(--ink);
	}

	.hint {
		font-size: var(--text-sm);
		margin: 0;
	}

	.hint a {
		color: var(--accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
