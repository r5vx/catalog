<script lang="ts">
	import { clock } from '$lib/dates';
	import { save } from '$lib/save.svelte';
	/**
	 * Settings → TV: puts Catalog on a Roku from here (src/lib/server/rokuInstall.ts). Finds the
	 * Rokus on the Wi-Fi, says which have developer mode on, and installs with the password set
	 * when it was turned on. Ticked, the password is remembered on this computer and the Roku app
	 * then updates by itself whenever it opens with an older version.
	 */
	type Roku = { address: string; name: string; model: string; developerMode: boolean; serial: string; remembered?: boolean; refused?: boolean };
	type LastUpdate = { name: string; at: number; ok: boolean; message: string } | null;

	let rokus = $state<Roku[] | null>(null);
	let looking = $state(false);
	let typed = $state('');
	let picked = $state('');
	let password = $state('');
	let remember = $state(true);
	let lastUpdate = $state<LastUpdate>(null);
	let installing = $state(false);
	let answer = $state<{ ok: boolean; message: string } | null>(null);

	const chosen = $derived(rokus?.find((r) => r.address === picked) ?? null);

	async function look(address?: string) {
		looking = true;
		answer = null;
		try {
			const r = await fetch(address ? `/api/roku-install?address=${encodeURIComponent(address)}` : '/api/roku-install');
			const said = r.ok ? ((await r.json()) as { rokus: Roku[]; lastUpdate: LastUpdate }) : { rokus: [], lastUpdate: null };
			const found = said.rokus;
			lastUpdate = said.lastUpdate;
			// One typed in joins the ones found.
			rokus = address ? [...(rokus ?? []).filter((x) => x.address !== address), ...found] : found;
			if (!rokus.some((x) => x.address === picked)) picked = rokus.find((x) => x.developerMode)?.address ?? rokus[0]?.address ?? '';
		} finally {
			looking = false;
		}
	}

	async function install() {
		if (!chosen) return;
		installing = true;
		answer = null;
		try {
			const r = await fetch('/api/roku-install', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ address: chosen.address, password, remember })
			});
			const said = r.ok ? await r.json() : { ok: false, message: (await r.json().catch(() => null))?.message ?? "Couldn't install." };
			answer = { ok: said.ok, message: said.message };
			if (said.roku && rokus) rokus = rokus.map((x) => (x.address === said.roku.address ? said.roku : x));
			if (answer?.ok) password = '';
		} finally {
			installing = false;
		}
	}

	async function forget() {
		if (!chosen?.serial) return;
		const serial = chosen.serial;
		if (!(await save(`/api/roku-install?serial=${encodeURIComponent(serial)}`, {}, 'DELETE'))) return;
		if (rokus) rokus = rokus.map((x) => (x.serial === serial ? { ...x, remembered: false, refused: false } : x));
	}
</script>

<div class="roku">
	<button type="button" class="btn" disabled={looking} onclick={() => look()}>{looking ? 'Looking…' : rokus ? 'Look again' : 'Find Rokus'}</button>

	{#if rokus && !rokus.length}
		<p class="muted">No Roku found on this Wi-Fi. Make sure it's on, or type its address (Roku Settings → Network → About).</p>
	{/if}

	{#if rokus?.length}
		<ul class="list">
			{#each rokus as roku (roku.address)}
				<li>
					<label>
						<input type="radio" name="roku" value={roku.address} bind:group={picked} />
						<span class="name">{roku.name}</span>
						<span class="faint">{[roku.model, roku.address].filter(Boolean).join(' · ')}</span>
						<span class="mode" class:off={!roku.developerMode}>{roku.developerMode ? 'Developer mode on' : 'Developer mode off'}</span>
					</label>
				</li>
			{/each}
		</ul>
	{/if}

	{#if rokus}
		<form class="typed" onsubmit={(e) => { e.preventDefault(); if (typed.trim()) look(typed.trim()); }}>
			<input type="text" placeholder="Or type its address, like 192.168.1.40" bind:value={typed} aria-label="The Roku's address" />
			<button type="submit" class="btn" disabled={looking || !typed.trim()}>Add</button>
		</form>
	{/if}

	{#if chosen && !chosen.developerMode}
		<div class="howto">
			<p><strong>Turn on developer mode on {chosen.name} (once)</strong></p>
			<p>On its Home screen, press these on the Roku remote:</p>
			<p class="keys">Home ×3, Up ×2, Right, Left, Right, Left, Right</p>
			<p class="muted">
				Choose <em data-no-translate>Enable installer and restart</em>, agree, and set a password (write it down). The Roku restarts; then press
				Look again.
			</p>
		</div>
	{/if}

	{#if chosen?.developerMode}
		{@const kept = chosen.remembered && !chosen.refused}
		<form class="install" onsubmit={(e) => { e.preventDefault(); install(); }}>
			{#if !kept}
				<input type="password" autocomplete="off" placeholder="The Roku's developer password" bind:value={password} aria-label="The Roku's developer password" />
			{/if}
			<button type="submit" class="btn btn-primary" disabled={installing || (!kept && !password)}>{installing ? 'Installing…' : `Install on ${chosen.name}`}</button>
		</form>
		{#if kept}
			<p class="faint small">
				Password remembered. {chosen.name} updates to the newest Catalog app by itself when it opens Catalog.
				<button type="button" class="link" onclick={forget}>Forget password</button>
			</p>
		{:else}
			{#if chosen.refused}
				<p class="msg bad">The remembered password stopped working. Type it again.</p>
			{/if}
			<label class="remember small">
				<input type="checkbox" bind:checked={remember} />
				Remember it, so this Roku updates by itself
			</label>
			<p class="faint small">The password is the one set when developer mode was turned on.</p>
		{/if}
	{/if}

	{#if lastUpdate}
		<p class="faint small">Last automatic update: {lastUpdate.name} at {clock(lastUpdate.at)}. {lastUpdate.message}</p>
	{/if}

	{#if answer}
		<p class="msg" class:bad={!answer.ok}>{answer.message}</p>
	{/if}
</div>

<style>
	.roku {
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-width: 62ch;
	}

	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.list label {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 8px;
		padding: 10px 12px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		cursor: pointer;
	}

	.list input {
		width: auto;
	}

	.name {
		font-weight: 600;
	}

	.mode {
		margin-left: auto;
		font-size: var(--text-sm);
		color: var(--good);
	}

	.mode.off {
		color: var(--warn);
	}

	.typed,
	.install {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.typed input,
	.install input {
		flex: 1;
		min-width: 220px;
	}

	.howto {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 12px 14px;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--rule);
	}

	.keys {
		font-weight: 600;
		letter-spacing: 0.02em;
	}

	.small {
		font-size: var(--text-sm);
	}

	button {
		align-self: flex-start;
	}

	.remember {
		display: flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
	}

	.remember input {
		width: auto;
	}

	.link {
		background: none;
		border: 0;
		padding: 0;
		color: var(--accent);
		cursor: pointer;
		font: inherit;
		text-decoration: underline;
	}
</style>
