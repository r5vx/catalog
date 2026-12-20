<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { inPhoneApp, tellPhoneApp } from '$lib/phoneApp';
	import qrcode from 'qrcode-generator';
	import Switch from '$lib/Switch.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const wifi = $derived(data.addresses.find((a) => !a.tailscale)?.address);
	let inApp = $state(false);
	onMount(() => { inApp = inPhoneApp(); });

	type Action = 'install' | 'connect' | 'withCatalog' | 'serve';
	let working = $state<Action | 'refresh' | ''>('');
	let problem = $state('');
	let waitingFor = $state<'' | 'install' | 'signIn'>('');
	let signInLink = $state('');
	let enableLink = $state('');
	let phone = $derived(data.phone);
	const address = $derived(phone.on ? phone.address : null);
	const picture = $derived.by(() => {
		if (!address) return '';
		const code = qrcode(0, 'M');
		code.addData(`${address}/phone`);
		code.make();
		return code.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
	});

	function stopWaiting() {
		waitingFor = '';
		signInLink = '';
	}

	// Poll only Tailscale while setup is open. Refresh the other device cards
	// once on a transition, without reloading the whole page every few seconds.
	let polling = false;
	let revision = 0;
	async function refresh(manual = false) {
		if (working || polling) return;
		polling = true;
		const current = revision;
		if (manual) working = 'refresh';
		try {
			const response = await fetch('/api/phone-address');
			if (!response.ok) throw new Error();
			const next: PageData['phone'] = await response.json();
			if (current !== revision) return;
			const changed = next.state !== phone.state || next.on !== phone.on || next.tailscale !== phone.tailscale;
			phone = next;
			if (changed || manual || problem === "Tailscale didn't answer.") problem = '';
			if (changed) await invalidateAll();
		} catch {
			if (current === revision) problem = "Tailscale didn't answer.";
		} finally {
			polling = false;
			if (manual) working = '';
		}
	}

	async function run(action: Action, on?: boolean) {
		if (working) return;
		revision++;
		working = action;
		problem = '';
		try {
			const response = await fetch('/api/phone-address', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action, on })
			});
			const answer = await response.json();
			if (answer.signIn) {
				signInLink = answer.signIn;
				waitingFor = 'signIn';
			} else if (answer.enable) enableLink = answer.enable;
			else if (!answer.ok) problem = answer.message ?? "Tailscale didn't answer.";
			else if (action === 'install') waitingFor = 'install';
			await invalidateAll();
		} catch {
			problem = "Tailscale didn't answer.";
		} finally {
			working = '';
		}
	}

	$effect(() => {
		if (phone.tailscale || phone.state === 'approval' || (waitingFor === 'install' && phone.state !== 'missing')) stopWaiting();
		if (phone.on || !phone.tailscale) enableLink = '';
	});
	// (Tailscale is waited for ten minutes: src/lib/server/tailscale.ts.)
	$effect(() => {
		if (!waitingFor && !enableLink) return;
		const timeout = setTimeout(() => { stopWaiting(); enableLink = ''; }, 10 * 60_000);
		return () => clearTimeout(timeout);
	});
	$effect(() => {
		if (!data.onComputer) return;
		const pending = waitingFor || enableLink || phone.state === 'approval';
		const timer = setInterval(() => {
			if (!document.hidden) void refresh();
		}, pending ? 4000 : 20000);
		return () => clearInterval(timer);
	});
</script>

<section class="card home">
	<h2>Catalog on a phone</h2>
	{#if wifi}
		<p>On the same Wi-Fi, open this address on your phone.</p>
		<strong>http://{wifi}:{data.port}</strong>
	{/if}
	<p>Away from home: use Tailscale. Offline downloads: turn on HTTPS.</p>
	{#if inApp}
		<button type="button" class="btn" onclick={() => tellPhoneApp('setup')}>Connect to another computer</button>
	{/if}
</section>

<section class="card">
	<div class="row">
		<h3>Tailscale</h3>
		<span class="state" class:good={phone.tailscale} class:warn={!phone.tailscale && phone.state !== 'missing'} role="status">
			{#if phone.tailscale}Connected
			{:else if phone.state === 'missing'}Optional
			{:else if phone.state === 'approval'}Waiting for approval
			{:else if phone.state === 'signedOut'}Signed out
			{:else if phone.state === 'offline'}Offline
			{:else}Off{/if}
		</span>
		{#if data.onComputer}
			<button type="button" class="btn refresh" onclick={() => refresh(true)} disabled={!!working}>{working === 'refresh' ? 'Checking…' : 'Refresh'}</button>
		{/if}
	</div>
	{#if phone.state === 'missing'}
		<p>Install Tailscale on this computer and your phone. Sign in with the same account on both.</p>
		{#if data.onComputer && data.canInstallTailscale}
			<button type="button" class="btn btn-primary" onclick={() => run('install')} disabled={!!working || !!waitingFor}>
				{working === 'install' ? 'Downloading…' : waitingFor === 'install' ? 'Waiting for the installer…' : 'Install Tailscale'}
			</button>
		{:else}
			<a href="https://tailscale.com/download" target="_blank" rel="noreferrer">tailscale.com/download</a>
		{/if}
	{:else if phone.state === 'approval'}
		<p>Approve this computer in Tailscale first.</p>
		{#if data.onComputer}<a href="https://login.tailscale.com/admin/machines" target="_blank" rel="noreferrer">Review devices</a>{/if}
	{:else if phone.state === 'offline'}
		<p>Check your Tailscale connection.</p>
	{:else if !phone.tailscale}
		<p>{phone.state === 'signedOut' ? 'Sign in to Tailscale' : 'Tailscale is off on this computer'}</p>
		{#if signInLink}
			<a class="btn btn-primary" href={signInLink} target="_blank" rel="noreferrer">Open the sign-in page</a>
		{:else if data.onComputer}
			<button type="button" class="btn btn-primary" onclick={() => run('connect')} disabled={!!working}>
				{working === 'connect' ? 'Connecting…' : phone.state === 'signedOut' ? 'Sign in' : 'Turn Tailscale on'}
			</button>
		{/if}
	{:else}
		<strong>{data.name} · {phone.plain ?? phone.address}</strong>
		<p>Keep Catalog open on this computer. On your phone, <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">install Tailscale</a> and sign in with the same account.</p>
		<p>Keep Tailscale connected on both devices. Turn on the HTTPS address below for offline downloads.</p>
	{/if}
	{#if waitingFor}<button type="button" class="btn" onclick={stopWaiting}>Stop waiting</button>{/if}
	{#if data.onComputer}
		{#if phone.health}<p class="problem" role="status">{phone.health}</p>{/if}
		{#if phone.state !== 'missing' || data.tailscaleWithCatalog}
			<Switch on={data.tailscaleWithCatalog} text="Turn Tailscale on when Catalog opens" hint="Check the connection at startup and tell me if it needs attention." onchange={(on) => run('withCatalog', on)} />
		{/if}
	{/if}
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
</section>

{#if address}
	<section class="card scan">
		<div class="qr" aria-hidden="true">{@html picture}</div>
		<div class="instructions">
			<h3>The phone's address</h3>
			<strong>{address}/phone</strong>
			<ol>
				<li>Connect your phone to Tailscale.</li>
				<li>Scan the QR code or open the address in Safari or Chrome.</li>
				<li>On Android, tap Install Catalog in Chrome. On iPhone, choose Share, then Add to Home Screen.</li>
			</ol>
		</div>
	</section>
{:else if phone.tailscale}
	<section class="card">
		<h3>The phone's address · HTTPS</h3>
		{#if phone.serveUnknown}
			<p class="problem">Couldn't check the HTTPS address. Refresh and try again.</p>
		{:else if phone.busy}
			<p class="problem">The HTTPS address is already in use. Check Tailscale Serve and Funnel.</p>
		{:else if !phone.address}
			<p class="problem">Check the connection and MagicDNS in Tailscale.</p>
		{:else if data.onComputer}
			<p>Needed for offline downloads. Only your Tailscale devices can use this address.</p>
			{#if !enableLink}
				<button type="button" class="btn btn-primary" onclick={() => run('serve')} disabled={!!working}>{working === 'serve' ? 'Turning it on…' : 'Turn on the phone address'}</button>
			{:else}
				<p>Turn on HTTPS for your Tailscale network first (once).</p>
				<a class="btn btn-primary" href={enableLink} target="_blank" rel="noreferrer">Open the Tailscale page</a>
				<p>Sign in with the same account and click Enable. This address turns on by itself.</p>
			{/if}
		{:else}
			<p>Turn it on in Settings → TV and phones on the computer Catalog runs on.</p>
		{/if}
	</section>
{/if}

<style>
	.card, .instructions {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.card {
		margin-bottom: 14px;
		padding: 18px 20px;
		border-radius: 16px;
		border: 1px solid var(--rule);
		background: var(--surface);
	}
	.home { background: linear-gradient(135deg, color-mix(in srgb, var(--accent-bg) 70%, var(--surface)), var(--surface) 70%); }
	h2, h3, p, ol { margin: 0; }
	h2 { font-size: 1.2rem; }
	h3 { font-size: 1.02rem; }
	p, ol { color: var(--ink-soft); font-size: 0.9rem; line-height: 1.5; }
	ol { padding-inline-start: 1.3em; }
	li + li { margin-top: 8px; }
	strong { font-size: 1.05rem; }
	a:not(.btn) { color: var(--accent); }
	.row, .scan { display: flex; flex-direction: row; align-items: center; flex-wrap: wrap; gap: 12px; }
	.row { width: 100%; }
	.refresh { margin-inline-start: auto; }
	.state { padding: 5px 10px; border-radius: 999px; background: var(--surface-2); font-size: 0.8rem; font-weight: 700; }
	.good { color: var(--good); background: color-mix(in srgb, var(--good) 14%, transparent); }
	.warn, .problem { color: var(--warn); }
	.instructions { flex: 1 1 300px; }
	.qr { width: min(200px, 100%); padding: 8px; box-sizing: border-box; border-radius: 16px; background: white; }
	.qr :global(svg) { width: 100%; height: auto; display: block; }
</style>
