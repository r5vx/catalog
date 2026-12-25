<script lang="ts">
	import { untrack } from 'svelte';
	import Icon from '$lib/Icon.svelte';
	import type { PageData, ActionData } from './$types';

	/** PIN lock: one card with its state, and the PIN box (to set, change or remove it). */
	let { data, form }: { data: PageData; form: ActionData } = $props();
	/** Which box is open. */
	let open = $state<'' | 'change' | 'remove'>(untrack(() => form?.open ?? ''));
	const toggle = (which: 'change' | 'remove') => (open = open === which ? '' : which);
</script>

<section class="card">
	<div class="head">
		<span class="lock" class:on={data.pinSet} aria-hidden="true">
			<Icon name={data.pinSet ? 'lock' : 'lock-open'} />
		</span>
		<div class="words">
			<h2>PIN lock <span class="state" class:good={data.pinSet}>{data.pinSet ? 'On' : 'Off'}</span></h2>
			<p class="muted">Asks for a PIN before another device can open Catalog.</p>
		</div>
	</div>

	{#if form?.pinError}
		<p class="msg bad" role="alert">{form.pinError}</p>
	{:else if form?.pinOk}
		<p class="msg good" role="status">{form.pinOk}</p>
	{/if}

	{#if data.pinSet}
		<div class="row">
			<button type="button" class="ghost" aria-expanded={open === 'change'} onclick={() => toggle('change')}>Change PIN</button>
			{#if data.onComputer}
				<form method="POST" action="?/removePin">
					<button type="submit" class="danger">Remove PIN</button>
				</form>
			{:else}
				<button type="button" class="danger" aria-expanded={open === 'remove'} onclick={() => toggle('remove')}>Remove PIN</button>
			{/if}
		</div>
		{#if open}
			<form method="POST" action={open === 'change' ? '?/savePin' : '?/removePin'} class="pin-form">
				{#if !data.onComputer}
					<input type="password" name="current" placeholder="Current PIN" autocomplete="off" aria-label="Current PIN" />
				{/if}
				{#if open === 'change'}
					<input type="password" name="pin" placeholder="New PIN" autocomplete="off" aria-label="New PIN" />
				{/if}
				<button type="submit" class="primary">{open === 'change' ? 'Save' : 'Remove'}</button>
			</form>
		{/if}
	{:else}
		<form method="POST" action="?/savePin" class="pin-form">
			<input type="password" name="pin" placeholder="Choose a PIN (4+ characters)" autocomplete="off" aria-label="New PIN" />
			<button type="submit" class="primary">Set PIN</button>
		</form>
	{/if}
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 20px 22px;
		border-radius: 16px;
		border: 1px solid var(--rule);
		background: var(--surface);
	}

	.head {
		display: flex;
		align-items: center;
		gap: 16px;
	}

	.lock {
		flex: none;
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		border-radius: 16px;
		background: var(--surface-2);
		color: var(--ink-soft);
	}

	.lock.on {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.lock :global(svg) {
		width: 28px;
		height: 28px;
	}

	.words {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	h2 {
		margin: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: var(--text-lg);
	}

	.state {
		display: inline-flex;
		align-items: center;
		height: 22px;
		padding: 0 10px;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--ink-soft);
		font-size: var(--text-2xs);
		font-weight: 700;
	}

	.state.good {
		color: var(--good);
		background: color-mix(in srgb, var(--good) 14%, transparent);
	}

	.muted {
		margin: 0;
		color: var(--ink-soft);
		font-size: var(--text-md);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}

	.pin-form {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		max-width: 480px;
	}

	.pin-form input {
		flex: 1 1 150px;
		min-width: 0;
		height: 44px;
		padding: 0 18px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
	}

	.primary,
	.ghost,
	.danger {
		height: 44px;
		padding: 0 20px;
		border-radius: 999px;
		font: 600 var(--text-md) var(--body);
		cursor: pointer;
	}

	.primary {
		border: 0;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		font-weight: 700;
	}

	.ghost {
		border: 1px solid var(--rule-firm);
		background: none;
		color: var(--ink);
	}

	.danger {
		border: 1px solid color-mix(in srgb, var(--danger) 60%, transparent);
		background: none;
		color: var(--danger);
	}

	.msg {
		margin: 0;
		border-radius: 12px;
		padding: 9px 13px;
		font-size: var(--text-sm);
	}

	.bad {
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
	}

	.good {
		background: var(--good-bg);
		border: 1px solid var(--good);
		color: var(--good);
	}

	.state.good {
		border: 0;
	}
</style>
