<script lang="ts">
	import { onMount } from 'svelte';

	type Entry = { name: string; added: number };
	let names = $state<Entry[]>([]);
	let input = $state('');
	let loading = $state(true);
	let saving = $state(false);
	let error = $state('');
	let syncedOnline = $state(true);

	async function load() {
		loading = true;
		error = '';
		const res = await fetch('/api/online/name-whitelist')
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		loading = false;
		if (res?.ok && res.data) {
			names = res.data.names ?? [];
			syncedOnline = !!res.data.online;
		} else {
			error = res?.data?.error ?? 'Could not load whitelist.';
		}
	}

	async function addName(event: Event) {
		event.preventDefault();
		const clean = input.trim();
		if (!clean || saving) return;
		saving = true;
		error = '';
		const res = await fetch('/api/online/name-whitelist', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ name: clean })
		})
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		saving = false;
		if (res?.ok && res.data) {
			names = res.data.names ?? names;
			syncedOnline = !!res.data.online;
			input = '';
		} else {
			error = res?.data?.error ?? 'Could not add name.';
		}
	}

	async function removeName(name: string) {
		const res = await fetch(`/api/online/name-whitelist?name=${encodeURIComponent(name)}`, { method: 'DELETE' })
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		if (res?.ok && res.data) {
			names = res.data.names ?? names.filter((n) => n.name !== name);
			syncedOnline = !!res.data.online;
		}
	}

	onMount(load);
</script>

<section class="wl">
	<header class="wl-head">
		<div>
			<h2>Name whitelist</h2>
			<p class="muted">Approved display names that will never be masked as <code>***</code> on global leaderboards or friends lists.</p>
		</div>
	</header>

	<form class="wl-form" onsubmit={addName}>
		<input type="text" bind:value={input} placeholder="Display name to whitelist…" maxlength="60" />
		<button type="submit" class="btn-add" disabled={saving || !input.trim()}>{saving ? 'Adding…' : 'Whitelist name'}</button>
	</form>

	{#if error}
		<p class="err">{error}</p>
	{/if}
	{#if !syncedOnline && !loading}
		<p class="note muted">Saved locally — will sync to Catalog Online once the updated Worker is deployed.</p>
	{/if}

	{#if loading}
		<p class="muted">Loading…</p>
	{:else if !names.length}
		<p class="muted">No whitelisted names yet.</p>
	{:else}
		<ul class="wl-list">
			{#each names as entry (entry.name)}
				<li>
					<span class="wl-name">{entry.name}</span>
					<button type="button" class="btn-rm" onclick={() => removeName(entry.name)}>Remove</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.wl { display: flex; flex-direction: column; gap: 14px; }
	.wl-head h2 { margin: 0 0 4px; font-size: 1.05rem; }
	.wl-head p { margin: 0; font-size: 0.88rem; }
	.wl-form { display: flex; gap: 8px; flex-wrap: wrap; }
	.wl-form input {
		flex: 1 1 220px;
		padding: 8px 12px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		background: var(--bg);
		color: var(--ink);
		font: inherit;
	}
	.btn-add {
		padding: 8px 14px;
		border: 0;
		border-radius: var(--radius-sm);
		background: var(--accent);
		color: var(--accent-ink);
		font: 600 0.88rem/1 var(--font-ui);
		cursor: pointer;
	}
	.btn-add:disabled { opacity: 0.45; cursor: default; }
	.wl-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
	.wl-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 12px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		background: var(--bg);
	}
	.wl-name { font-weight: 600; font-family: var(--font-mono, monospace); font-size: 0.9rem; }
	.btn-rm {
		padding: 4px 10px;
		border: 1px solid var(--rule);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.82rem;
		cursor: pointer;
	}
	.btn-rm:hover { color: var(--danger, #f87171); border-color: var(--danger, #f87171); }
	.err { color: var(--danger, #f87171); margin: 0; font-size: 0.88rem; }
	.note { margin: 0; font-size: 0.82rem; }
</style>
