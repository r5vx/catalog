<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { confirmAction } from '$lib/confirm.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';

	type Person = { id: number; name: string };
	type Transfer = { me: number; canPickAny: boolean; canImport: boolean; profiles: Person[] };
	type Summary = { mode: 'owner' | 'family'; profile: string; titles: number; progress: number; lists: number; manga: number };
	type Found = { pass: string; summary: Summary };
	type Done = Summary & { id: number; color: string };

	let { transfer }: { transfer: Transfer } = $props();

	let picked = $state<number>(untrack(() => transfer.me));
	let picker = $state<HTMLInputElement>();
	let busy = $state<'' | 'reading' | 'importing'>('');
	let problem = $state('');
	let fileName = $state('');
	let found = $state<Found | null>(null);
	let done = $state<Done | null>(null);

	const previewText = $derived.by(() => {
		if (!found) return '';
		const one = found.summary;
		return one.mode === 'owner'
			? `This Catalog is empty, so ${one.profile} becomes its main (owner) profile with the whole library.`
			: `This Catalog already has a library, so ${one.profile} is added as a new family profile. You can switch to it from Who's watching?. Ratings and reviews from an owner profile stay behind.`;
	});
	const doneText = $derived.by(() => {
		if (!done) return '';
		return done.mode === 'owner'
			? `Imported as the main profile for ${done.profile} with ${done.titles} titles.`
			: `Added ${done.profile} as a new profile with ${done.titles} titles.`;
	});

	const options = $derived(transfer.profiles.map((one) => ({ value: String(one.id), label: one.id === 0 ? (one.name === 'Me' ? 'Me (owner)' : one.name) : one.name })));
	const pickedName = $derived(transfer.profiles.find((one) => one.id === picked)?.name ?? '');
	const exportHref = $derived('/api/profile-transfer?profile=' + encodeURIComponent(String(picked)));

	async function pick(file: File | undefined) {
		if (picker) picker.value = '';
		if (!file || busy) return;
		problem = '';
		done = null;
		found = null;
		fileName = file.name;
		busy = 'reading';
		const text = await file.text().catch(() => '');
		const response = text ? await fetch('/api/profile-transfer', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text }).catch(() => null) : null;
		const answer = await response?.json().catch(() => null);
		busy = '';
		if (!response?.ok || !answer?.pass || !answer?.summary) {
			problem = answer?.error ?? "Couldn't read this file.";
			return;
		}
		found = { pass: answer.pass, summary: answer.summary };
	}

	async function bringIn() {
		if (!found || busy) return;
		const summary = found.summary;
		const yes = await confirmAction({
			title: summary.mode === 'owner' ? 'Make this the owner profile?' : 'Add this as a new profile?',
			message:
				summary.mode === 'owner'
					? `This Catalog has no library yet, so ${summary.profile} becomes its main profile with ${summary.titles} titles.`
					: `This Catalog already has a library, so ${summary.profile} is added as a new family profile with ${summary.titles} titles.`,
			confirmLabel: 'Bring it in'
		});
		if (!yes || !found) return;
		problem = '';
		busy = 'importing';
		const response = await fetch('/api/profile-transfer', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ pass: found.pass })
		}).catch(() => null);
		const answer = await response?.json().catch(() => null);
		busy = '';
		if (!response?.ok || !answer?.ok) {
			problem = answer?.error ?? "Couldn't bring in that profile.";
			found = null;
			return;
		}
		done = { ...summary, ...answer };
		found = null;
		fileName = '';
		await invalidateAll();
	}
</script>

<section class="card">
	<div class="head"><h2>Move to your own Catalog</h2></div>
	<p class="muted">Save one profile with its library, watch history, lists and manga. On your own computer, install Catalog, then bring in the file here. Settings, notes and downloads stay on this computer.</p>

	{#if transfer.canPickAny && options.length > 1}
		<label class="field">
			<span>Profile to save</span>
			<SelectMenu fullWidth ariaLabel="Profile to save" value={String(picked)} {options} onchange={(next) => (picked = Number(next))} />
		</label>
	{:else if pickedName}
		<p class="saving">Saving <strong data-no-translate>{pickedName}</strong></p>
	{/if}

	<div class="actions">
		<a class="btn btn-primary" href={exportHref} download>Save profile file</a>
		{#if transfer.canImport}
			<button type="button" class="btn" disabled={busy !== ''} onclick={() => picker?.click()}>
				{busy === 'reading' ? 'Checking…' : 'Bring in a profile file'}
			</button>
			<input bind:this={picker} type="file" accept=".json,application/json" hidden onchange={(event) => pick(picker?.files?.[0])} />
		{/if}
	</div>
	<p class="faint small">Using Catalog Online? Save a recovery code in Settings → Online before you go, to keep your friends and profile there too.</p>

	{#if problem}<p class="msg bad" role="alert">{problem}</p>{/if}

	{#if found}
		{@const summary = found.summary}
		<div class="found">
			<p class="file"><b data-no-translate>{fileName}</b></p>
			<ul class="facts">
				<li><strong class="tabular">{summary.titles}</strong> titles</li>
				<li><strong class="tabular">{summary.progress}</strong> with progress</li>
				<li><strong class="tabular">{summary.lists}</strong> lists</li>
				<li><strong class="tabular">{summary.manga}</strong> manga</li>
			</ul>
			<p class="muted">{previewText}</p>
			<div class="actions">
				<button type="button" class="btn btn-primary" disabled={busy !== ''} onclick={bringIn}>{busy === 'importing' ? 'Bringing it in…' : 'Bring it in'}</button>
				<button type="button" class="btn" disabled={busy !== ''} onclick={() => { found = null; problem = ''; }}>Cancel</button>
			</div>
		</div>
	{/if}

	{#if done}
		<p class="msg good" role="status">
			{doneText}
			{#if done.mode === 'owner'}<a href="/">Open the library</a>{:else}<a href="/profiles">Choose it in Who's watching?</a>{/if}
		</p>
	{/if}
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 12px;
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
		margin: 0;
		font-size: var(--text-lg);
	}

	.muted {
		margin: 0;
		font-size: var(--text-md);
		line-height: 1.5;
	}

	.small {
		font-size: var(--text-sm);
	}

	.faint {
		color: var(--ink-faint);
	}

	.saving {
		margin: 0;
		font-size: var(--text-md);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		max-width: 320px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.found {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
	}

	.file {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 18px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.facts strong {
		color: var(--ink);
	}

	.msg {
		margin: 0;
		padding: 9px 13px;
		border-radius: var(--radius-sm);
		font-size: var(--text-sm);
		line-height: 1.5;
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
</style>
