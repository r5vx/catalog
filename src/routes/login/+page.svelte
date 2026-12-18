<script lang="ts">
	import { onMount } from 'svelte';
	import { isTv } from '$lib/tv';
	import Wordmark from '$lib/Wordmark.svelte';
	import PosterWall from '$lib/PosterWall.svelte';
	import { pinCountdown } from '$lib/pinWait.svelte';
	import type { ActionData, PageData } from './$types';

	let { form, data }: { form: ActionData; data: PageData } = $props();

	/*
	 * The PIN lock: a glass card over a slow wall of what's popular. The PIN is typed (the real
	 * box is there, just unseen) or pressed on the keys, which a phone or the TV's remote uses.
	 */
	let tv = $state(false);
	let pin = $state('');
	let box: HTMLInputElement | undefined = $state();
	let firstKey: HTMLButtonElement | undefined = $state();
	let shake = $state(false);
	const wait = pinCountdown(() => data.wait);

	onMount(() => {
		tv = isTv();
		if (form?.error) {
			shake = true;
			setTimeout(() => (shake = false), 450);
		}
	});
	$effect(() => {
		if (tv && firstKey) firstKey.focus();
		else if (!tv && box) box.focus();
	});

	/** As many boxes as the PIN has (four at least); the next one to fill is lit. */
	const slots = $derived(Math.max(4, pin.length + (pin.length >= 4 ? 1 : 0)));

	function press(digit: string) {
		if (pin.length < 12) pin += digit;
		if (!tv) box?.focus();
	}
	function rubOut() {
		pin = pin.slice(0, -1);
		if (!tv) box?.focus();
	}
</script>

<svelte:head><title>Catalog</title></svelte:head>

{#await data.posters then posters}<PosterWall {posters} />{/await}

<div class="gate">
	<form method="POST" class="card" class:shake onclick={() => !tv && box?.focus()} role="presentation">
		<h1 class="brand"><Wordmark height="2.6rem" /></h1>
		<p class="ask">Enter your PIN</p>

		<!-- svelte-ignore a11y_autofocus -->
		<input
			bind:this={box}
			class="real"
			type="password"
			id="pin"
			name="pin"
			autocomplete="current-password"
			inputmode="numeric"
			autofocus={!tv}
			readonly={tv}
			tabindex={tv ? -1 : undefined}
			aria-label="PIN"
			bind:value={pin}
		/>
		<div class="dots" aria-hidden="true">
			{#each Array.from({ length: slots }) as _, i (i)}
				<span class="slot" class:filled={i < pin.length} class:next={i === pin.length}><span class="dot"></span></span>
			{/each}
		</div>

		{#if wait.left}
			<p class="error" role="timer">{wait.text}</p>
		{:else if form?.error && !data.wait}
			<p class="error" role="alert">{form.error}</p>
		{/if}

		<div class="pad">
			{#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as digit, i (digit)}
				{#if i === 0}
					<button type="button" class="key" bind:this={firstKey} onclick={() => press(digit)}>{digit}</button>
				{:else}
					<button type="button" class="key" onclick={() => press(digit)}>{digit}</button>
				{/if}
			{/each}
			<span></span>
			<button type="button" class="key" onclick={() => press('0')}>0</button>
			<button type="button" class="key soft" onclick={rubOut} aria-label="Delete">
				<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H9l-6 7 6 7h12z" /><path d="m16 10-4 4m0-4 4 4" /></svg>
			</button>
		</div>

		<button type="submit" class="open" disabled={!pin || wait.left > 0}>Open</button>
	</form>
</div>

<style>
	.gate {
		position: relative;
		z-index: 1;
		min-height: 100vh;
		min-height: 100dvh;
		display: grid;
		place-items: center;
		padding: 24px 16px;
		box-sizing: border-box;
	}

	.card {
		width: min(380px, 100%);
		box-sizing: border-box;
		padding: 34px 32px 28px;
		border-radius: 22px;
		background: color-mix(in srgb, var(--surface) 76%, transparent);
		border: 1px solid var(--rule);
		backdrop-filter: blur(18px);
		-webkit-backdrop-filter: blur(18px);
		box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.55);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 18px;
	}

	.card.shake {
		animation: shake 0.42s ease;
	}

	@keyframes shake {
		20%, 60% { transform: translateX(-8px); }
		40%, 80% { transform: translateX(8px); }
	}

	.brand {
		margin: 0;
		line-height: 0;
		color: var(--ink);
	}

	.ask {
		margin: -6px 0 0;
		color: var(--ink-soft);
		font-size: var(--text-md);
	}

	/* The real box: still typed into and read by password managers, just not seen. */
	.real {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}

	.dots {
		display: flex;
		gap: 12px;
		flex-wrap: wrap;
		justify-content: center;
	}

	.slot {
		display: grid;
		place-items: center;
		width: 50px;
		height: 58px;
		border-radius: 12px;
		background: var(--sunk);
		border: 1.5px solid var(--rule-firm);
		transition: border-color 0.12s ease;
	}

	.slot.filled,
	.slot.next {
		border-color: var(--accent);
	}

	.slot .dot {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--ink);
		transform: scale(0);
		transition: transform 0.12s ease;
	}

	.slot.filled .dot {
		transform: scale(1);
	}

	.card:focus-within .slot.next {
		animation: blink 1.1s steps(1) infinite;
	}

	@keyframes blink {
		50% { border-color: var(--rule-firm); }
	}

	.pad {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
		width: 100%;
	}

	.key {
		height: 52px;
		border: 0;
		border-radius: 12px;
		background: var(--surface-2);
		color: var(--ink);
		font: 600 var(--text-xl)/1 var(--body);
		cursor: pointer;
		display: grid;
		place-items: center;
		transition: background 0.12s ease, transform 0.08s ease;
	}

	.key:hover {
		background: color-mix(in srgb, var(--surface-2) 70%, var(--ink) 12%);
	}

	.key:active {
		transform: scale(0.96);
	}

	.key.soft {
		color: var(--ink-soft);
	}

	.open {
		width: 100%;
		height: 50px;
		border: 0;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		font: 700 var(--text-md) var(--body);
		cursor: pointer;
	}

	.open:disabled {
		opacity: 0.55;
		cursor: default;
	}

	.error {
		margin: -4px 0 0;
		width: 100%;
		box-sizing: border-box;
		text-align: center;
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
		border-radius: 12px;
		padding: 8px 12px;
		font-size: var(--text-sm);
	}
</style>
