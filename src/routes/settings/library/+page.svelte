<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { STATUSES, SORTS } from '$lib/constants';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import SettingToggle from '$lib/SettingToggle.svelte';
	import Storage from './Storage.svelte';
	import RestoreBackup from './RestoreBackup.svelte';
	import ProfileTransfer from './ProfileTransfer.svelte';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const TABS = [
		{ id: 'backup', label: 'Backup & Export' },
		{ id: 'storage', label: 'Storage & Cache' },
		{ id: 'files', label: 'Files & Maintenance' }
	] as const;
	type Tab = (typeof TABS)[number]['id'];
	const TAB_KEY = 'catalog.settings.tab:library';
	const savedTab = () => (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_KEY) : null);
	const urlTab = () => (TABS.find((t) => t.id === page.url.searchParams.get('tab'))?.id ?? TABS.find((t) => t.id === savedTab())?.id ?? 'backup') as Tab;
	let tab = $state<Tab>(untrack(urlTab));
	$effect(() => {
		const next = page.url.searchParams.get('tab');
		if (next && TABS.some((t) => t.id === next)) {
			tab = next as Tab;
			try { sessionStorage.setItem(TAB_KEY, next); } catch {}
		}
	});
	function pickTab(id: Tab) {
		tab = id;
		try { sessionStorage.setItem(TAB_KEY, id); } catch {}
		if (typeof window !== 'undefined') {
			const url = new URL(window.location.href);
			url.searchParams.set('tab', id);
			window.history.replaceState(window.history.state, '', url);
		}
	}

	let exportCat = $state('');
	let exportStatus = $state('');
	let exportSort = $state('title');

	// Same parameter names the library uses, so an export is described the
	// same way a view of the library is.
	const exportQuery = $derived(
		new URLSearchParams(
			Object.entries({ cat: exportCat, status: exportStatus, sort: exportSort }).filter(
				([, value]) => value
			)
		).toString()
	);

	const fileHref = (format: string) => `/api/export?format=${format}&${exportQuery}`;
	const BACKUP = '/api/export?format=json';

	/* ------------------------------------------------------- filling it in */

	type Backfill = {
		status: 'idle' | 'working' | 'done';
		done: number;
		total: number;
		label: string;
		message?: string;
	};

	let fill = $state<Backfill>({ status: 'idle', done: 0, total: 0, label: '' });
	// Seeded once; from then on the count comes from the job's own polling.
	let missing = $state(untrack(() => data.missing));

	const filling = $derived(fill.status === 'working');

	const percent = $derived(fill.total > 0 ? Math.round((fill.done / fill.total) * 100) : 0);

	async function read() {
		try {
			const response = await fetch('/api/backfill');
			if (!response.ok) return;

			const payload = await response.json();
			fill = payload.state;
			missing = payload.missing;
		} catch {
			// Offline. What's on screen stays.
		}
	}

	let polling = false;

	async function poll() {
		if (polling) return;
		polling = true;

		try {
			while (true) {
				await new Promise((resolve) => setTimeout(resolve, 900));
				await read();
				if (fill.status !== 'working') break;
			}
		} finally {
			polling = false;
		}
	}

	async function startFilling() {
		fill = { status: 'working', done: 0, total: missing, label: 'Starting…' };
		const response = await fetch('/api/backfill', { method: 'POST' }).catch(() => null);
		if (!response?.ok) {
			await read();
			return;
		}
		poll();
	}

	/* ------------------------------------------------------------- sharing */

	let shareRatings = $state(true);
	let shareNotes = $state(false);
	let shareName = $state('');

	const shareHref = $derived(
		'/api/export?' +
			new URLSearchParams({
				format: 'share',
				ratings: shareRatings ? '1' : '0',
				notes: shareNotes ? '1' : '0',
				...(shareName.trim() ? { from: shareName.trim() } : {})
			}).toString()
	);
</script>

<svelte:head><title>Library · Catalog</title></svelte:head>

<nav class="tabs" aria-label="Library">
	{#each TABS as t (t.id)}
		<button
			type="button"
			data-tab-link
			class:active={tab === t.id}
			aria-current={tab === t.id ? 'page' : undefined}
			onclick={() => pickTab(t.id)}
		>
			{t.label}
		</button>
	{/each}
</nav>

{#if tab === 'backup'}
<div class="sections">
	<section class="card">
		<div class="head"><h2>Export</h2></div>

		<div class="picks">
			<div class="field">
				<span>Include</span>
				<SelectMenu fullWidth ariaLabel="Include" value={exportCat} onchange={(next) => (exportCat = next)} options={[{ value: '', label: 'Everything' }, ...data.categories.map((one) => ({ value: one.slug, label: one.name }))]} />
			</div>

			<div class="field">
				<span>Status</span>
				<SelectMenu fullWidth ariaLabel="Status" value={exportStatus} onchange={(next) => (exportStatus = next)} options={[{ value: '', label: 'Any' }, ...STATUSES]} />
			</div>

			<div class="field">
				<span>Order</span>
				<SelectMenu fullWidth ariaLabel="Order" value={exportSort} onchange={(next) => (exportSort = next)} options={SORTS} />
			</div>
		</div>

		<div class="export-actions">
			{#if data.canMakePdf}
				<a class="btn btn-primary" href={fileHref('pdf')} download>PDF</a>
			{/if}
			<a class="btn" href="/export?{exportQuery}">Printable page</a>
			<a class="btn" href={fileHref('csv')} download>Spreadsheet</a>
			<a class="btn" href={fileHref('txt')} download>Plain list</a>
		</div>

		{#if data.canBackup}
		<div class="saved-row">
			<span class="muted">Full backup</span>
			{#if data.backupNeedsPin}
				<form
					class="pin"
					method="POST"
					action="?/backup"
					use:enhance={() => async ({ result, update }) => {
						await update();
						if (result.type === 'success') location.assign(BACKUP);
					}}
				>
					<input type="password" name="pin" placeholder="PIN" aria-label="PIN" autocomplete="off" />
					<button type="submit" class="btn">Download</button>
				</form>
			{:else}
				<a class="btn" href={BACKUP} download>Download</a>
			{/if}
		</div>
		{#if data.backupNeedsPin}
			<p class="faint">Your locked pages are in the backup, so it needs your PIN.</p>
			{#if form && 'pinError' in form}<p class="msg bad" role="alert">{form.pinError}</p>{/if}
		{/if}
		{/if}
		{#if data.canRestore}<RestoreBackup />{/if}
	</section>

	<ProfileTransfer transfer={data.transfer} />

	<section class="card">
		<div class="head"><h2>Share with someone</h2></div>

		<p class="muted">
			{data.keepsRatings
				? "A copy of your list for someone else's Catalog. Your ratings and reviews only if you tick them."
				: "A copy of your list for someone else's Catalog."}
		</p>

		<label class="field">
			<span>Your name, if you want it on there</span>
			<input type="text" bind:value={shareName} placeholder="Optional" maxlength="40" />
		</label>

		{#if data.keepsRatings}
			<div class="setting-list">
				<SettingToggle title="Include my ratings" checked={shareRatings} onchange={(on) => (shareRatings = on)} />
				<SettingToggle title="Include my reviews" checked={shareNotes} onchange={(on) => (shareNotes = on)} />
			</div>
		{/if}

		<div class="export-actions">
			<a class="btn btn-primary" href={shareHref} download>Make a share file</a>
			<a class="btn" href="/?cat=friends">Open someone else's</a>
		</div>
	</section>
</div>
{:else if tab === 'storage'}
<!-- Storage: what's kept to load faster, and the video kept while you watch (was its own page until 2026-11-14). -->
<div class="part"><Storage {data} {form} /></div>
{:else}
<div class="sections">
	<section class="card">
		<div class="head"><h2>Your files</h2></div>
		<dl class="paths">
			<dt>Library</dt>
			<dd><code>{data.dbPath}</code></dd>
			<dt>Folder</dt>
			<dd><code>{data.dataDir}</code></dd>
		</dl>
		{#if data.canMoveData}
			<form method="POST" action="?/moveData" use:enhance>
				<button type="submit" class="btn">Move Catalog data</button>
			</form>
			<p class="faint">Catalog restarts to copy and verify your library, downloads and caches. The original files are kept.</p>
		{/if}
	</section>

	<section class="card">
		<div class="head"><h2>Missing information</h2></div>

		<p class="muted">
			Runtimes, box office and IMDb scores fill in on their own shortly after Catalog opens.
		</p>

		{#if filling}
			<div class="progress" role="status" aria-live="polite">
				<div class="bar"><div class="fill" style="width: {Math.max(3, percent)}%"></div></div>
				<p class="step">
					<span>{fill.label}</span>
					<span class="faint tabular">{fill.done} of {fill.total}</span>
				</p>
			</div>
		{:else if fill.status === 'done'}
			<p class="msg good" role="status">{fill.message}</p>
		{:else if missing === 0}
			<p class="msg good" role="status">Everything is filled in.</p>
		{:else}
			<div class="saved-row">
				<span class="muted tabular">
					{missing}
					{missing === 1 ? 'title' : 'titles'} still to go.
				</span>
				<button type="button" class="btn" onclick={startFilling}>Do it now</button>
			</div>
		{/if}
	</section>
</div>
{/if}

<style>
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px;
		margin-bottom: 1.5rem;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		width: fit-content;
		max-width: 100%;
	}

	.tabs button {
		display: inline-flex;
		align-items: center;
		padding: 7px 14px;
		border: 0;
		background: none;
		border-radius: var(--radius-sm);
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.tabs button:hover {
		color: var(--ink);
	}

	.tabs button.active {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.sections {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.part {
		margin-top: 0;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.head {
		border-bottom: 1px solid var(--rule);
		padding-bottom: 8px;
	}

	h2 {
		font-size: var(--text-lg);
	}

	.muted {
		font-size: var(--text-md);
		margin: 0;
	}

	.picks {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
		gap: 12px;
	}

	.export-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	/* ---------------------------------------------------------- progress */

	.progress {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.bar {
		width: 100%;
		height: 8px;
		background: var(--sunk);
		border-radius: 100px;
		overflow: hidden;
	}

	.fill {
		height: 100%;
		background: var(--accent);
		border-radius: 100px;
		transition: width 0.4s ease;
	}

	.step {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		margin: 0;
		font-size: var(--text-md);
		font-weight: 600;
	}

	.msg {
		border-radius: var(--radius-sm);
		padding: 9px 13px;
		margin: 0;
		font-size: var(--text-sm);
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

	.pin {
		display: flex;
		gap: 8px;
	}

	.pin input {
		width: 9ch;
	}

	.saved-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		padding: 10px 14px;
	}

	.saved-row .muted {
		font-size: var(--text-md);
	}

	.paths {
		margin: 0;
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 6px 16px;
		align-items: baseline;
	}

	.paths dt {
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.paths dd {
		margin: 0;
		min-width: 0;
	}

	.paths code {
		font-family: var(--mono);
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
	}

	@media (max-width: 520px) {
		.paths {
			grid-template-columns: 1fr;
			gap: 2px;
		}
		.paths dd {
			margin-bottom: 8px;
		}
	}
</style>
