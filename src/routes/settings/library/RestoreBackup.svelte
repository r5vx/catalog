<script lang="ts">
	/**
	 * Restore a backup: pick a Full backup file, see what's in it beside what's here now, then
	 * restore it (src/lib/server/restoreBackup.ts, which keeps a safety copy first). The desktop app
	 * restarts afterwards, so nothing it had in memory from the old library is used.
	 */
	import { invalidateAll } from '$app/navigation';
	import { confirmAction } from '$lib/confirm.svelte';
	import { titleBarBridge } from '$lib/titleBar.svelte';
	import type { Contents } from '$lib/server/restoreBackup';

	type Found = { pass: string; madeAt: string; inside: Contents; now: Contents };

	let picker = $state<HTMLInputElement>();
	let found = $state<Found | null>(null);
	let fileName = $state('');
	let problem = $state('');
	let busy = $state<'' | 'reading' | 'restoring'>('');
	let kept = $state('');

	const lines = $derived.by(() => {
		if (!found) return [];
		const { inside, now } = found;
		const all: [string, number, number][] = [
			['Titles', inside.titles, now.titles],
			['Notes', inside.notes, now.notes],
			['Lists', inside.lists, now.lists],
			['Other profiles', inside.profiles, now.profiles],
			['Films and episodes with progress', inside.progress, now.progress],
			['Manga being read', inside.manga, now.manga]
		];
		return all.filter(([label, there, here]) => label === 'Titles' || there || here);
	});

	const madeOn = $derived(found?.madeAt ? new Date(found.madeAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }) : '');

	async function ask(method: 'PUT' | 'POST', body: string | File) {
		const response = await fetch('/api/restore', { method, headers: { 'Content-Type': 'application/json' }, body }).catch(() => null);
		const answer = await response?.json().catch(() => null);
		if (response?.ok && answer) return answer;
		problem = answer?.error ?? answer?.message ?? "Couldn't read this file.";
		return null;
	}

	async function pick(file: File | undefined) {
		if (picker) picker.value = '';
		if (!file || busy) return;
		problem = '';
		kept = '';
		found = null;
		fileName = file.name;
		busy = 'reading';
		found = await ask('PUT', file);
		busy = '';
	}

	async function restore() {
		if (!found || busy) return;
		const yes = await confirmAction({
			title: 'Replace your library with this backup?',
			message: titleBarBridge() ? "A copy of the library as it is now is kept first. Catalog restarts when it's done." : 'A copy of the library as it is now is kept first.',
			confirmLabel: 'Restore'
		});
		if (!yes || !found) return;
		problem = '';
		busy = 'restoring';
		const done = await ask('POST', JSON.stringify({ pass: found.pass }));
		found = null;
		if (!done) {
			busy = '';
			return;
		}
		kept = done.kept;
		const app = titleBarBridge();
		if (app) {
			// (Left on "Restoring…": the window closes and opens again by itself.)
			setTimeout(() => app.relaunch(), 1500);
			return;
		}
		busy = '';
		await invalidateAll();
	}
</script>

<div class="saved-row">
	<span class="muted">Restore a backup</span>
	<button type="button" class="btn" disabled={busy !== ''} onclick={() => picker?.click()}>
		{busy === 'reading' ? 'Checking…' : busy === 'restoring' ? 'Restoring…' : 'Choose a file'}
	</button>
	<input bind:this={picker} type="file" accept=".json,application/json" hidden onchange={(e) => pick(e.currentTarget.files?.[0])} />
</div>

{#if problem}<p class="msg bad" role="alert">{problem}</p>{/if}
{#if kept}
	<div class="msg good" role="status">
		<span>Restored. To undo it, restore this file from the backups folder:</span>
		<code data-no-translate>{kept}</code>
	</div>
{/if}

{#if found}
	<div class="found">
		<p class="file"><b data-no-translate>{fileName}</b>{#if madeOn}<span class="faint">{madeOn}</span>{/if}</p>
		<table>
			<thead><tr><td></td><th scope="col">Backup</th><th scope="col">Now</th></tr></thead>
			<tbody>
				{#each lines as [label, there, here] (label)}
					<tr>
						<th scope="row">{label}</th>
						<td>{there.toLocaleString()}</td>
						<td>{here.toLocaleString()}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<p class="faint">Settings, keys and sign-ins stay as they are.</p>
		<div class="actions">
			<button type="button" class="btn btn-danger" disabled={busy !== ''} onclick={restore}>Restore this backup</button>
			<button type="button" class="btn" disabled={busy !== ''} onclick={() => (found = null)}>Cancel</button>
		</div>
	</div>
{/if}

<style>
	.saved-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		padding: 10px 14px;
	}

	.muted {
		font-size: var(--text-md);
	}

	.found {
		display: flex;
		flex-direction: column;
		gap: 12px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		padding: 14px;
	}

	.file {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 10px;
		align-items: baseline;
		margin: 0;
		overflow-wrap: anywhere;
	}

	.faint {
		margin: 0;
		font-size: var(--text-sm);
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-md);
		font-variant-numeric: tabular-nums;
	}

	th {
		font-weight: 500;
		text-align: start;
		color: var(--ink-soft);
	}

	thead th {
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}

	td,
	thead th {
		text-align: end;
	}

	tbody tr {
		border-top: 1px solid var(--rule);
	}

	th,
	td {
		padding: 6px 0;
	}

	td,
	thead th {
		width: 5.5em;
	}

	thead td {
		width: auto;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.msg {
		border-radius: var(--radius-sm);
		padding: 9px 13px;
		margin: 0;
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}

	.good {
		background: var(--good-bg);
		border: 1px solid var(--good);
		color: var(--good);
	}

	.bad {
		border: 1px solid var(--danger);
		color: var(--danger);
	}

	code {
		display: block;
		font-family: var(--mono);
	}
</style>
