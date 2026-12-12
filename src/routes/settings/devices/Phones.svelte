<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { inPhoneApp, tellPhoneApp } from '$lib/phoneApp';
	import qrcode from 'qrcode-generator';
	import type { PageData } from './$types';

	/**
	 * Catalog on a phone as an app (src/lib/server/tailscale.ts, static/offline.html): the secure
	 * address to open, as a picture the phone's camera can read, and the button that turns it on.
	 */
	let { data }: { data: PageData } = $props();

	let working = $state(false);
	let enableLink = $state('');
	let problem = $state('');
	let inApp = $state(false);
	onMount(() => { inApp = inPhoneApp(); });

	const address = $derived(data.phone.on ? data.phone.address : null);
	const picture = $derived.by(() => {
		if (!address) return '';
		const code = qrcode(0, 'M');
		code.addData(`${address}/`);
		code.make();
		return code.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
	});

	async function turnOn() {
		working = true;
		problem = '';
		enableLink = '';
		try {
			const answer = await fetch('/api/phone-address', { method: 'POST' }).then((r) => r.json());
			if (answer.enable) enableLink = answer.enable;
			else if (!answer.ok) problem = answer.message ?? "Tailscale didn't turn it on.";
			await invalidateAll();
		} catch {
			problem = "Tailscale didn't answer.";
		} finally {
			working = false;
		}
	}
</script>


<section class="hero">
	<span class="phone" aria-hidden="true">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M11 18.5h2" /></svg>
	</span>
	<div class="hero-words">
		<h2>Catalog on a phone</h2>
		<p class="muted">Through Tailscale, at home or away. On the secure address it goes on the Home Screen as an app, with downloads that play offline.</p>
		<div class="facts">
			<span class="fact">Home Screen app</span>
			<span class="fact">Offline downloads</span>
			<span class="fact">Works away from home</span>
		</div>
	</div>
	{#if inApp}
		<button type="button" class="pill-btn" onclick={() => tellPhoneApp('setup')}>Connect to another computer</button>
	{/if}
</section>

{#if !data.phone.tailscale}
	<section class="card">
		<div class="state-row"><span class="state warn">Needs Tailscale</span></div>
		<h3>Tailscale first</h3>
		<ol class="steps">
			<li><span class="num">1</span><span>Install Tailscale on this computer from <strong>tailscale.com/download</strong></span></li>
			<li><span class="num">2</span><span>Sign in, and sign in on the phone with the same account</span></li>
			<li><span class="num">3</span><span>Come back here</span></li>
		</ol>
	</section>
{:else if address}
	<section class="card scan">
		<div class="qr" aria-hidden="true">{@html picture}</div>
		<div class="scan-words">
			<div class="state-row"><span class="state good">On</span></div>
			<h3>The phone's address</h3>
			<p class="big">{address}</p>
			<ol class="steps">
				<li><span class="num">1</span><span>Turn Tailscale on on the phone</span></li>
				<li><span class="num">2</span><span>Point the camera at the picture, or type the address in Safari</span></li>
				<li><span class="num">3</span><span>Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong></span></li>
			</ol>
		</div>
	</section>
{:else}
	<section class="card">
		<div class="state-row"><span class="state">Not turned on</span></div>
		<h3>The phone's address</h3>
		{#if data.onComputer}
			<p class="muted">Only reachable on your Tailscale network.</p>
			<button type="button" class="primary" onclick={turnOn} disabled={working}>{working ? 'Turning it on…' : 'Turn on the phone address'}</button>
			{#if enableLink}
				<p class="muted">
					Tailscale wants HTTPS turned on for your network first (once). Open
					<a href={enableLink} target="_blank" rel="noreferrer">this Tailscale page</a>, sign in with the Tailscale
					account, click Enable, then press the button again.
				</p>
			{/if}
			{#if problem}<p class="problem">{problem}</p>{/if}
		{:else}
			<p class="muted">Turn it on in Settings → TV and phones on the computer Catalog runs on.</p>
		{/if}
		{#if data.phone.plain}
			<p class="muted">Meanwhile phones can open <strong>{data.phone.plain}</strong> (no offline downloads there).</p>
		{/if}
	</section>
{/if}

<style>
	h2 {
		margin: 0;
		font-size: 1.2rem;
	}

	h3 {
		margin: 0;
		font-size: 1.02rem;
	}

	p {
		margin: 0;
	}

	.muted {
		color: var(--ink-soft);
		font-size: 0.9rem;
		max-width: 62ch;
	}

	.hero {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 18px;
		padding: 20px 22px;
		margin-bottom: 14px;
		border-radius: 16px;
		border: 1px solid var(--rule);
		background: linear-gradient(135deg, color-mix(in srgb, var(--accent-bg) 70%, var(--surface)), var(--surface) 70%);
	}

	.phone {
		flex: none;
		display: grid;
		place-items: center;
		width: 64px;
		height: 64px;
		border-radius: 18px;
		background: var(--accent-bg);
		color: var(--accent);
	}

	.phone svg {
		width: 32px;
		height: 32px;
	}

	.hero-words {
		flex: 1 1 320px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.facts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.fact {
		display: inline-flex;
		align-items: center;
		height: 28px;
		padding: 0 12px;
		border-radius: 999px;
		background: var(--surface);
		border: 1px solid var(--rule);
		color: var(--ink-soft);
		font-size: 0.78rem;
		font-weight: 600;
	}

	.card {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 18px 20px;
		border-radius: 16px;
		border: 1px solid var(--rule);
		background: var(--surface);
	}

	.scan {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
		gap: 22px;
	}

	.scan-words {
		flex: 1 1 300px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.qr {
		width: 200px;
		height: 200px;
		flex: none;
		padding: 8px;
		box-sizing: border-box;
		border-radius: 16px;
		background: #fff;
	}

	.qr :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.big {
		font-size: 1.15rem;
		font-weight: 700;
		word-break: break-all;
	}

	.state-row {
		display: flex;
	}

	.state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 24px;
		padding: 0 10px;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--ink-soft);
		font-size: 0.75rem;
		font-weight: 700;
	}

	.state::before {
		content: '';
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: currentColor;
	}

	.state.good {
		color: var(--good);
		background: color-mix(in srgb, var(--good) 14%, transparent);
	}

	.state.warn {
		color: var(--warn);
		background: color-mix(in srgb, var(--warn) 14%, transparent);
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
		align-items: center;
		gap: 12px;
		padding: 9px 12px;
		border-radius: 12px;
		background: var(--sunk);
		font-size: 0.88rem;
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
		font-size: 0.8rem;
	}

	.primary,
	.pill-btn {
		align-self: flex-start;
		height: 42px;
		padding: 0 20px;
		border-radius: 999px;
		font: 700 0.9rem var(--body);
		cursor: pointer;
	}

	.primary {
		border: 0;
		background: var(--accent);
		color: var(--accent-ink, #141414);
	}

	.primary:disabled {
		opacity: 0.6;
	}

	.pill-btn {
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
		font-weight: 600;
	}

	.problem {
		color: var(--accent);
	}

	a {
		color: var(--accent);
	}
</style>
