<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import TvKeyboard from '$lib/tv/TvKeyboard.svelte';
	import { tvFocus } from '$lib/tvNav';

	/**
	 * This TV profile joined to someone's Catalog on their own computer, by the code that computer
	 * shows (Settings → Online → Show a code for another computer): the same person online after,
	 * with their friends, messages and library. Only the profile that's watching: the meeting
	 * point's link/join changes this one profile's place in the house and no other.
	 */
	const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
	const LENGTH = 8;

	let code = $state('');
	let stage = $state<'typing' | 'joining' | 'done'>('typing');
	let problem = $state('');
	let name = $state('');
	let connected = $state<boolean | null>(null);
	let doneButton: HTMLAnchorElement | undefined = $state();

	const profileName = $derived((page.data as { profile?: { name?: string } }).profile?.name ?? '');

	onMount(async () => {
		const status = await fetch('/api/online')
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		// Only a real answer saying "not connected" is offline; a failed check is unknown, not false.
		connected = status === null ? null : Boolean(status.connected);
		name = status?.account?.name ?? '';
	});

	// Typed in full: joined straight away (no button to find after eight letters).
	$effect(() => {
		if (code.length > LENGTH) code = code.slice(0, LENGTH);
		if (code.replace(/\s/g, '').length === LENGTH && stage === 'typing') void join();
	});

	async function join() {
		const typed = code.replace(/\s/g, '').toUpperCase();
		if (typed.length !== LENGTH || stage === 'joining') return;
		stage = 'joining';
		problem = '';
		const answer = await fetch('/api/online/c/link/join', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ code: typed })
		})
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, data: null }));
		if (!answer.ok) {
			problem = answer.data?.error ?? "That code didn't work.";
			code = '';
			stage = 'typing';
			return;
		}
		name = answer.data?.account?.name ?? name;
		stage = 'done';
		// Friends and messages are asked again as the joined person.
		await fetch('/api/online?me=1').catch(() => {});
		requestAnimationFrame(() => tvFocus(doneButton ?? null));
	}

</script>

<svelte:head><title>Connect your computer · Catalog</title></svelte:head>

<div class="connect">
	<h1>Connect your computer</h1>
	{#if connected === false}
		<p class="lead">This computer isn't online. Turn it on under Settings → Online on the computer first.</p>
	{:else if stage === 'done'}
		<p class="lead">
			{profileName ? `${profileName} on this TV` : 'This profile'} is now {name ? name : 'you'}: the same friends, messages and library as on your computer.
		</p>
		<div class="actions" data-tv-row>
			<a href="/tv/settings" class="button" data-tv-item bind:this={doneButton}>Done</a>
		</div>
	{:else}
		<div class="body">
			<div class="steps">
				<p class="lead">On your computer, open <strong>Settings → Online</strong> and pick <strong>Show a code for another computer or TV</strong>. Type the code here.</p>
				<p class="only">Only {profileName ? `${profileName}'s profile` : 'this profile'} is connected. The others on this TV stay as they are.</p>
				<p class="typed" class:placeholder={!code} aria-live="polite">
					{#each Array.from({ length: LENGTH }) as _, i}
						<span class="slot" class:filled={i < code.length}>{code[i]?.toUpperCase() ?? ''}</span>
					{/each}
				</p>
				{#if stage === 'joining'}<p class="note">Connecting…</p>{/if}
				{#if problem}<p class="note bad">{problem}</p>{/if}
			</div>
			<TvKeyboard bind:value={code} keys={LETTERS} columns={8} />
		</div>
	{/if}
</div>

<style>
	.connect {
		position: absolute;
		inset: 0;
		padding: 8vh 3vw 0 1vw;
		display: flex;
		flex-direction: column;
		gap: 2vw;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: 3.2vw;
	}

	.body {
		display: flex;
		gap: 4vw;
		align-items: flex-start;
	}

	.steps {
		flex: 1;
		max-width: 38vw;
		display: flex;
		flex-direction: column;
		gap: 1.2vw;
	}

	.lead {
		margin: 0;
		max-width: 60vw;
		font-size: 1.6vw;
		line-height: 1.45;
	}

	.only,
	.note {
		margin: 0;
		font-size: 1.3vw;
		color: var(--ink-soft);
	}

	.note.bad {
		color: var(--accent);
	}

	.typed {
		display: flex;
		gap: 0.6vw;
		margin: 1vw 0 0;
	}

	.slot {
		display: grid;
		place-items: center;
		width: 3.4vw;
		height: 4.4vw;
		border-radius: 0.6vw;
		background: rgb(255 255 255 / 8%);
		font-size: 2.4vw;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.slot.filled {
		background: rgb(255 255 255 / 16%);
	}

	.actions {
		display: flex;
		gap: 1vw;
	}

	.button {
		padding: 1vw 2.4vw;
		border-radius: 100vw;
		background: rgb(255 255 255 / 10%);
		color: var(--ink);
		font-size: 1.5vw;
		font-weight: 700;
		text-decoration: none;
		outline: none;
	}

	.button:focus,
	.button:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
	}
</style>
