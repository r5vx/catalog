<script lang="ts">
	import { onMount } from 'svelte';
	import Wordmark from '$lib/Wordmark.svelte';

	type InstallEvent = Event & {
		prompt: () => Promise<void>;
		userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
	};

	let installEvent = $state<InstallEvent | null>(null);
	let android = $state(false);
	let secure = $state(true);
	let installed = $state(false);

	onMount(() => {
		android = /Android/i.test(navigator.userAgent);
		secure = window.isSecureContext;
		installed = window.matchMedia('(display-mode: standalone)').matches
			|| Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
		const onPrompt = (event: Event) => {
			event.preventDefault();
			installEvent = event as InstallEvent;
		};
		const onInstalled = () => { installed = true; installEvent = null; };
		window.addEventListener('beforeinstallprompt', onPrompt);
		window.addEventListener('appinstalled', onInstalled);
		return () => {
			window.removeEventListener('beforeinstallprompt', onPrompt);
			window.removeEventListener('appinstalled', onInstalled);
		};
	});

	async function install() {
		if (!installEvent) return;
		const prompt = installEvent;
		installEvent = null;
		await prompt.prompt();
		const choice = await prompt.userChoice.catch(() => null);
		if (choice?.outcome === 'accepted') installed = true;
	}
</script>

<svelte:head><title>Install Catalog on Android · Catalog</title></svelte:head>

<main class="phone-install">
	<div class="column">
		<div class="brand"><Wordmark height="2.4rem" /></div>
		<h1>Install Catalog on Android</h1>
		<p class="lead">Catalog is a web app that installs from Chrome. There is no Play Store download.</p>

		{#if !android}
			<p class="note">Open this page in Chrome on an Android phone to install Catalog.</p>
		{/if}

		{#if installed}
			<p class="done" role="status">Catalog is installed. Open it from your Home screen.</p>
			<a class="btn btn-primary big" href="/">Open Catalog</a>
		{:else if android && installEvent}
			<button class="btn btn-primary big" type="button" onclick={install}>Install Catalog</button>
			<p class="hint">Tap the button, then choose Install.</p>
		{:else if android}
			<section class="step-card">
				<h2>Install from Chrome</h2>
				<ol>
					<li>Open Chrome's three-dot menu at the top right.</li>
					<li>Choose Add to Home screen, then Install app.</li>
				</ol>
			</section>
		{/if}

		{#if !secure}
			<p class="warn">To install the app, open this page on the secure https:// Tailscale address. The plain Wi-Fi address only opens Catalog in Chrome.</p>
		{/if}

		<section class="step-card">
			<h2>Before you install</h2>
			<ol>
				<li>Install Tailscale on your phone and sign in with the same account as the computer. It gives Catalog a secure address that works at home and away.</li>
				<li>On the computer, open Catalog, then Settings, then TV and phones. Scan the phone QR code with your phone's camera, or type the phone address shown there into Chrome.</li>
				<li>Keep Tailscale connected on both devices and keep Catalog open on the computer.</li>
			</ol>
		</section>

		<section class="step-card">
			<h2>Still stuck in portrait?</h2>
			<p>Remove the old Catalog icon from your Home screen, then open this page in Chrome and install again. Also turn on Auto-rotate in your phone's Quick Settings.</p>
		</section>
	</div>
</main>

<style>
	.phone-install {
		min-height: 100vh;
		min-height: 100dvh;
		display: flex;
		justify-content: center;
		box-sizing: border-box;
		padding: 32px 18px 64px;
	}

	.column {
		width: min(620px, 100%);
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.brand { margin: 4px 0 12px; }

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(2rem, 10vw, 3rem);
		line-height: 1.08;
	}

	h2 { margin: 0 0 10px; font-size: 1.15rem; }
	p { margin: 0; line-height: 1.55; }
	.lead { font-size: 1.06rem; color: var(--ink-soft); }
	.hint { color: var(--ink-soft); font-size: 0.9rem; text-align: center; }
	.note { color: var(--warn); }
	.warn { color: var(--warn); background: var(--surface-2); border-radius: 12px; padding: 12px 14px; }
	.done { color: var(--good); font-weight: 650; }

	.step-card {
		border: 1px solid var(--rule);
		border-radius: 16px;
		background: var(--surface);
		padding: 18px 20px;
	}

	ol { margin: 0; padding-left: 1.35em; display: grid; gap: 9px; line-height: 1.5; }
	.big { align-self: stretch; min-height: 52px; font-size: 1.05rem; font-weight: 700; }
</style>
