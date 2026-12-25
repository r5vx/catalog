<script lang="ts">
	import { showUpdating, updating } from '$lib/updatingState.svelte';
	import { askOnce } from '$lib/askOnce';
	import { save } from '$lib/save.svelte';
	import { page } from '$app/state';

	/**
	 * Offers an update when one is waiting.
	 *
	 * Appears once per launch rather than nagging: dismissing it hides it for
	 * this session, and "Don't ask again" turns it off for good (Settings →
	 * Updates can turn it back on).
	 */
	type Offer = { kind: 'release' | 'source'; version: string | null };

	let offer = $state<Offer | null>(null);
	/** A version that was installed but didn't take (Catalog is still the old one). */
	let failed = $state<string | null>(null);

	// The installer, for putting it on by hand.
	const RELEASES = 'https://github.com/r5vx/catalog/releases/latest';
	let dismissed = $state(false);
	let starting = $state(false);
	type TvAppUpdate = { kind: 'Roku' | 'Fire TV'; name: string; address: string; version: number; newest: number };
	let tvUpdates = $state<TvAppUpdate[]>([]);
	let tvChecked = false;
	// Plain variables, not state: when the effect below read them, every finished check (no
	// update) set them back and started another straight away — hundreds a second, forever.
	let polling = false;
	let started = false;

	const SESSION_KEY = 'catalog.updateDismissed';

	// Asked once a launch, from the first page that isn't the PIN screen.
	$effect(() => {
		try {
			if (sessionStorage.getItem(SESSION_KEY)) dismissed = true;
		} catch {}

		const path = page.url.pathname;
		if (path === '/login' || started) return;
		started = true;
		startPolling();
	});

	async function startPolling() {
		if (polling) return;
		polling = true;

		try {
			const until = Date.now() + 10 * 60_000;
			while (Date.now() < until) {
				const result = await look();
				if (result === 'found' || result === 'none') break;
				await new Promise((r) => setTimeout(r, 5000));
			}
		} finally {
			polling = false;
		}
	}

	async function look(): Promise<'found' | 'none' | 'wait'> {
		try {
			// Settings preloads the same thing as the app opens. Nothing is kept: this is also what
			// follows a download's progress, which has to be the real state every time.
			const response = await askOnce('/api/update');
			if (!response.ok) return 'wait';

			if (!response.headers.get('content-type')?.includes('application/json')) return 'wait';

			const payload = await response.json();
			const state = payload.state;
			offer = payload.offer ?? null;
			failed = payload.failed ?? null;
			if ((offer || failed) && !tvChecked) {
				tvChecked = true;
				void fetch('/api/tv-app-updates')
					.then((answer) => (answer.ok ? answer.json() : null))
					.then((answer: { updates?: TvAppUpdate[] } | null) => { tvUpdates = answer?.updates ?? []; })
					.catch(() => {});
			}

			if (offer || failed) return 'found';
			if (state?.status === 'none' || state?.status === 'error') return 'none';
			if (state?.status === 'downloading' || state?.status === 'checking') return 'wait';
			// The updater has not reported its first check yet (for example right after page load):
			// wait for it instead of treating idle as "no update" and stopping the poll.
			if (state?.status === 'idle') return 'wait';
			return 'none';
		} catch {
			return 'wait';
		}
	}

	function notNow() {
		dismissed = true;
		try {
			sessionStorage.setItem(SESSION_KEY, '1');
		} catch {
			// Then it asks again next time, which is the safe way to fail.
		}
	}

	async function never() {
		dismissed = true;
		await save('/api/update?action=mute');
	}

	async function updateNow() {
		starting = true;

		// A source build rebuilds; an installed one restarts into what it
		// already downloaded.
		const action = offer?.kind === 'release' ? '?action=install' : '';
		if (offer?.kind === 'release') showUpdating(offer.version);
		const answer = await fetch(`/api/update${action}`, { method: 'POST' }).catch(() => null);
		if (offer?.kind === 'release' && !answer?.ok) {
			updating.version = null;
			// Let the button be pressed again after a failed request.
			starting = false;
		}

		if (offer?.kind === 'source') window.location.href = '/settings/updates';
	}

	const showing = $derived((Boolean(offer) || Boolean(failed)) && !dismissed);
</script>

{#if showing}
	<div class="banner" role="status">
		<span class="what">
			{#if failed}
				<strong>Catalog {failed} didn't install.</strong> Close Catalog and run the installer from the download page.
			{:else if offer?.kind === 'release'}
				<strong>Catalog {offer.version} is ready.</strong> Restart to install it.
			{:else}
				<strong>An update is ready.</strong> There are changes that aren't in your app yet.
			{/if}
		</span>

		<span class="actions">
			{#if failed}
				<a class="btn btn-primary" href={RELEASES} target="_blank" rel="noopener">Download page</a>
			{:else}
				<button type="button" class="btn btn-primary" disabled={starting} onclick={updateNow}>
					{starting ? 'Starting…' : 'Update'}
				</button>
			{/if}
			<button type="button" class="btn" onclick={notNow}>Not now</button>
			<button type="button" class="btn quiet" onclick={never}>Don't ask again</button>
		</span>
		{#if tvUpdates.length}
			<div class="tv-update">
				<a class="tv-link" href="/settings/devices?tab=tv">Update the TV app too: <span data-no-translate>{tvUpdates.map((tv) => `${tv.name}${tv.name.toLowerCase().includes(tv.kind.toLowerCase()) ? '' : ` (${tv.kind})`}`).join(', ')}</span></a>
			</div>
		{/if}
	</div>
{/if}

<style>
	.banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		background: color-mix(in srgb, var(--surface) 82%, var(--accent) 18%);
		backdrop-filter: blur(12px);
		border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
		border-radius: 12px;
		padding: 8px 14px;
		margin-bottom: 14px;
		font-size: var(--text-sm);
		box-shadow: 0 4px 18px -6px rgb(0 0 0 / 28%);
	}

	.what {
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.actions .btn {
		padding: 4px 10px;
		font-size: var(--text-xs);
		border-radius: 8px;
	}

	.quiet {
		border-color: transparent;
		background: transparent;
		color: var(--ink-faint);
	}

	.quiet:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.tv-update {
		flex-basis: 100%;
		border-top: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
		padding-top: 8px;
		font-size: 0.82rem;
	}

	.tv-link {
		color: var(--accent);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
