<script lang="ts">
	import { page } from '$app/state';
	import type { PhoneAddress } from '$lib/server/tailscale';

	let message = $state('');
	let dismissed = $state(false);
	const settings = '/settings/devices';
	const hidden = $derived(page.url.pathname === settings || /^\/(watch|tv|welcome|login)(\/|$)/.test(page.url.pathname));

	// Only mounted on the host with automatic connection enabled. Wait for the
	// startup attempt, then recheck outstanding problems until resolved or dismissed.
	$effect(() => {
		if (hidden || dismissed) return;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
		async function check() {
			try {
				const result = await fetch('/api/phone-address?startup', { signal: controller.signal });
				if (!result.ok) throw new Error();
				const phone: PhoneAddress = await result.json();
				if (controller.signal.aborted) return;
				if (phone.state === 'missing') message = "Tailscale isn't installed on this computer.";
				else if (phone.state === 'signedOut') message = 'Sign in to Tailscale';
				else if (phone.state === 'approval') message = 'Approve this computer in Tailscale first.';
				else if (phone.state === 'offline') message = 'Check your Tailscale connection.';
				else if (!phone.tailscale) message = 'Tailscale is off on this computer';
				else if (phone.serveUnknown) message = "Couldn't check the HTTPS address. Refresh and try again.";
				else if (phone.busy) message = 'The HTTPS address is already in use. Check Tailscale Serve and Funnel.';
				// (Connected: what Tailscale has to say besides is in Settings.)
				else message = '';
			} catch {
				if (controller.signal.aborted) return;
				message = "Tailscale didn't answer.";
			}
			if (message) timer = setTimeout(check, 30000);
		}
		timer = setTimeout(check, 3000);
		return () => {
			controller.abort();
			clearTimeout(timer);
			message = '';
		};
	});
</script>

{#if message && !hidden && !dismissed}
	<!-- class="banner" is what Home's .home-top looks for so its -28px pull-up doesn't cover this message. -->
	<div class="banner" role="status">
		<span>{message}</span>
		<a class="btn" href="/settings/devices?tab=phones">Open Tailscale settings</a>
		<button type="button" class="btn" onclick={() => dismissed = true}>Not now</button>
	</div>
{/if}

<style>
	.banner {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		border-radius: var(--radius);
		background: var(--warn-bg);
		padding: 10px 14px;
		margin-bottom: 14px;
		font-size: 0.9rem;
	}
	span { flex: 1 1 220px; }
</style>
