<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import NetworkBanner from '$lib/NetworkBanner.svelte';
	import RokuInstall from '$lib/RokuInstall.svelte';
	import SettingToggle from '$lib/SettingToggle.svelte';
	import FireTvInstall from '$lib/FireTvInstall.svelte';
	import { FIRE_TV_CODE } from '$lib/tvInstall';
	import { save } from '$lib/save.svelte';
	import type { PageData } from './$types';
	import { Copier } from '$lib/copyText.svelte';

	/**
	 * Watch on TV: this computer's address and the TV code in one big card, then a card each for
	 * the Fire TV and the Roku (set-up steps as numbered tiles, the install button under them),
	 * then the TV layout switch.
	 */
	let { data }: { data: PageData } = $props();

	const home = $derived(data.addresses.find((a) => !a.tailscale) ?? data.addresses[0] ?? null);
	const where = $derived(home ? `${home.address}:${data.port}` : null);

	/** Opened on the TV itself: offer switching to another computer instead of the setup steps. */
	let onTv = $state(false);
	onMount(() => {
		onTv = typeof (window as unknown as { CatalogTV?: unknown }).CatalogTV !== 'undefined';
	});

	function changeComputer() {
		(window as unknown as { CatalogTV: { forget: () => void } }).CatalogTV.forget();
	}

	/** The TV app's layout: big rows made for the remote (on), or the same screens as here. */
	let tvLayout = $state(true);
	$effect(() => {
		tvLayout = data.tvLayout;
	});

	/** A six-digit code the TV can type instead of the address (when this Catalog is online: Settings → Online). */
	let pairCode = $state('');
	onMount(() => {
		fetch('/api/online/pair')
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => (pairCode = answer?.code ?? ''))
			.catch(() => {});
	});

	async function setTvLayout(on: boolean) {
		tvLayout = on;
		if (!(await save('/api/tv-layout', { layout: on ? 'tv' : 'full' }))) {
			tvLayout = !on;
			return;
		}
		// On the TV itself, switch straight away.
		if (onTv && on) window.location.href = '/tv';
	}

	const copier = new Copier();
	const codeCopier = new Copier();

	let showSteps = $state(false);
	let fixingNetwork = $state(false);
	let networkResult = $state<'' | 'ok' | 'no'>('');

	async function fixNetwork() {
		fixingNetwork = true;
		networkResult = '';
		try {
			const r = await fetch('/api/desktop/network', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'fix-tv' })
			});
			const answer = await r.json().catch(() => ({}));
			networkResult = answer.ok ? 'ok' : 'no';
			if (answer.ok) await invalidateAll();
		} catch {
			networkResult = 'no';
		} finally {
			fixingNetwork = false;
		}
	}
</script>

{#await data.publicNetwork then network}<NetworkBanner {network} />{/await}

{#if onTv}
	<section class="card">
		<h2>This TV</h2>
		<p class="muted">It's showing Catalog from <strong data-no-translate>{data.name}</strong>.</p>
		<button type="button" class="pill-btn" onclick={changeComputer}>Use a different computer</button>
	</section>
{:else}
	<section class="connect">
		{#if where}
			<div class="connect-part">
				<span class="kicker">If the TV asks, enter this address</span>
				<div class="address-row">
					<strong class="address tabular">{where}</strong>
					<button type="button" class="copy" onclick={() => copier.copy(where)} aria-label="Copy the address">
						{#if copier.done}
							<Icon name="check" size={16} />
						{:else}
							<Icon name="copy" size={16} />
						{/if}
					</button>
				</div>
				<span class="faint">{data.name} · Keep Catalog open here. Both on the same Wi-Fi.</span>
			</div>
			{#if pairCode}
				<div class="connect-part code-part">
					<span class="kicker">Or type this code on the TV</span>
					<div class="code tabular" aria-label="Code {pairCode}">
						{#each pairCode.split('') as digit, i (i)}
							<span class="digit" class:gap={i === 3}>{digit}</span>
						{/each}
					</div>
					<span class="faint">For 15 minutes · the TV needs the internet</span>
				</div>
			{/if}
		{:else}
			<p class="msg bad">This computer doesn't seem to be on a network right now.</p>
		{/if}
	</section>

	{#if data.canRepairNetwork}
		<section class="card slim fix-network">
			<div>
				<h2>TV still can't find this computer?</h2>
				<p class="muted">Allow Catalog through Windows Firewall and set this Wi-Fi to Private.</p>
			</div>
			<button type="button" class="btn btn-primary" disabled={fixingNetwork} onclick={fixNetwork}>
				{fixingNetwork ? 'Waiting for Windows…' : 'Fix TV connection'}
			</button>
			{#if networkResult === 'ok'}
				<p class="good small">Fixed. Try the TV again.</p>
			{:else if networkResult === 'no'}
				<p class="warn small">Windows didn't allow the change.</p>
			{/if}
		</section>
	{/if}

	<div class="tvs">
		<section class="card">
			<div class="card-head">
				<span class="logo" aria-hidden="true">
					<Icon name="monitor" />
				</span>
				<div>
					<h2>Fire TV</h2>
					<p class="muted">Install or update the Fire TV app from this computer.</p>
				</div>
			</div>
			<div class="downloader-box">
				<div class="downloader-head">
					<span class="kicker">Downloader code</span>
					<p class="muted">On the Fire TV, open Downloader and type this code.</p>
				</div>
				<div class="downloader-row">
					<strong class="downloader-code tabular" data-no-translate>{FIRE_TV_CODE}</strong>
					<button type="button" class="btn copy-code" onclick={() => codeCopier.copy(FIRE_TV_CODE)}>
						{codeCopier.done ? 'Copied' : 'Copy code'}
					</button>
				</div>
			</div>
			<FireTvInstall />
			<button type="button" class="link" aria-expanded={showSteps} onclick={() => (showSteps = !showSteps)}>
				{showSteps ? 'Hide steps' : 'How to use Downloader'}
			</button>
			{#if showSteps}
				<ol class="steps">
					<li>
						<span class="num">1</span>
						<span>Install <strong data-no-translate>Downloader</strong> from the Amazon Appstore.</span>
					</li>
					<li>
						<span class="num">2</span>
						<span>
							Open <strong>Settings → My Fire TV → Developer options → Install unknown apps</strong> and turn it on for Downloader.
							No Developer options? Press OK on the TV's name in <em>About</em> seven times.
						</span>
					</li>
					<li>
						<span class="num">3</span>
						<span>In Downloader, type <strong class="tabular" data-no-translate>{FIRE_TV_CODE}</strong>, choose Go, then Install.</span>
					</li>
					<li>
						<span class="num">4</span>
						<span>Open <strong data-no-translate>Catalog</strong>. It finds this computer by itself, or type the address above.</span>
					</li>
				</ol>
			{/if}
		</section>

		<section class="card">
			<div class="card-head">
				<span class="logo" aria-hidden="true">
					<Icon name="tv-minimal" />
				</span>
				<div>
					<h2>Roku</h2>
					<p class="muted">Install or update the Roku app from this computer.</p>
				</div>
			</div>
			<RokuInstall />
		</section>
	</div>

	{#if data.addresses.length > 1}
		<section class="card slim">
			<h2>Other addresses</h2>
			<div class="chips">
				{#each data.addresses as a (a.address)}
					<span class="chip tabular">{a.address}:{data.port}{#if a.tailscale}<span class="faint">&nbsp;· Tailscale</span>{/if}</span>
				{/each}
			</div>
			<p class="faint small">The Tailscale one only helps a TV that has Tailscale too.</p>
		</section>
	{/if}
{/if}

<section class="card slim">
	<h2>TV layout on the Fire TV</h2>
	<div class="setting-list">
		<SettingToggle title="Use the TV layout on the TV app" hint="Big rows made for the remote. Off, the TV shows the same screens as this computer." checked={tvLayout} onchange={setTvLayout} />
	</div>
	{#if !onTv}<a class="link" href="/tv">Try the TV layout here</a>{/if}
</section>

<style>
	h2 {
		margin: 0;
		font-size: var(--text-lg);
	}

	p {
		margin: 0;
		max-width: 62ch;
	}

	.muted {
		color: var(--ink-soft);
		font-size: var(--text-md);
	}

	.faint {
		color: var(--ink-faint);
		font-size: var(--text-xs);
	}

	.small {
		font-size: var(--text-xs);
	}

	.card {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: 16px;
		background: var(--surface);
		margin-bottom: 14px;
	}

	.card.slim {
		gap: 10px;
	}

	/* The big card: where the TV finds this computer. */
	.connect {
		display: flex;
		flex-wrap: wrap;
		gap: 14px;
		margin-bottom: 14px;
	}

	.connect-part {
		container-type: inline-size;
		flex: 1 1 300px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 20px 22px;
		border-radius: 16px;
		border: 1px solid var(--rule);
		background: linear-gradient(135deg, color-mix(in srgb, var(--accent-bg) 70%, var(--surface)), var(--surface) 70%);
	}

	.code-part {
		background: var(--surface);
	}

	.kicker {
		color: var(--ink-soft);
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.address-row {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.address {
		/* (In one piece, however narrow its box: it's typed over from here.) */
		font-size: clamp(1.05rem, 6.5cqi, 2.1rem);
		letter-spacing: 0.01em;
		white-space: nowrap;
	}

	.copy {
		flex: none;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink-soft);
		cursor: pointer;
	}

	.copy:hover {
		color: var(--ink);
	}

	.code {
		display: flex;
		gap: 6px;
	}

	.digit {
		display: grid;
		place-items: center;
		width: 40px;
		height: 50px;
		border-radius: 10px;
		background: var(--sunk);
		border: 1px solid var(--rule);
		font-size: 1.5rem;
		font-weight: 700;
	}

	.digit.gap {
		margin-left: 10px;
	}

	.tvs {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
		gap: 14px;
		margin-bottom: 14px;
	}

	.tvs .card {
		margin-bottom: 0;
	}

	.card-head {
		display: flex;
		align-items: flex-start;
		gap: 14px;
	}

	.card-head > div {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.logo {
		flex: none;
		display: grid;
		place-items: center;
		width: 42px;
		height: 42px;
		border-radius: 12px;
		background: var(--accent-bg);
		color: var(--accent);
	}

	.logo :global(svg) {
		width: 22px;
		height: 22px;
	}

	.downloader-box {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 18px;
		padding: 14px 16px;
		border-radius: 14px;
		border: 1px solid var(--rule);
		background: var(--sunk);
	}

	.downloader-head {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.downloader-head .muted {
		font-size: var(--text-sm);
	}

	.downloader-row {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.downloader-code {
		font-family: var(--mono);
		font-size: clamp(1.45rem, 4vw, 1.9rem);
		font-weight: 700;
		letter-spacing: 0.09em;
		line-height: 1;
	}

	.copy-code {
		min-height: 40px;
	}

	.steps {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.steps li {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 10px 12px;
		border-radius: 12px;
		background: var(--sunk);
		font-size: var(--text-sm);
		line-height: 1.45;
		color: var(--ink-soft);
	}

	.steps strong {
		color: var(--ink);
	}

	.num {
		flex: none;
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 700;
		font-size: var(--text-xs);
	}

	.link {
		align-self: flex-start;
		border: 0;
		background: none;
		padding: 0;
		color: var(--accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
		text-decoration: none;
	}

	.link:hover {
		text-decoration: underline;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		height: 32px;
		padding: 0 12px;
		border-radius: 999px;
		background: var(--sunk);
		border: 1px solid var(--rule);
		font-size: var(--text-sm);
	}

	.fix-network {
		flex-direction: row;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}

	.fix-network > div {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.fix-network .good {
		flex-basis: 100%;
		color: var(--good);
	}

	.fix-network .warn {
		flex-basis: 100%;
		color: var(--warn);
	}

	.pill-btn {
		align-self: flex-start;
		height: 40px;
		padding: 0 18px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: none;
		color: var(--ink);
		font: 600 var(--text-md) var(--body);
		cursor: pointer;
	}

	.msg.bad {
		margin: 0;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
	}
</style>
