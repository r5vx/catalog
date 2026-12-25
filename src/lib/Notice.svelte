<!-- The line at the bottom of the window, for ten seconds: a change that didn't get through, or a title just taken out of the library and its Undo (save.svelte.ts). -->
<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Icon from '$lib/Icon.svelte';
	import { notice } from '$lib/save.svelte';

	const last = $derived(notice.last);
	/** The mouse is over it: it waits. */
	let held = $state(false);
	/** Undo didn't work: it says so, and can be pressed again. */
	let failed = $state(false);

	$effect(() => {
		if (!last || held) return;
		failed = false;
		const timer = setTimeout(close, 10_000);
		return () => clearTimeout(timer);
	});

	function close() {
		held = false;
		notice.last = null;
	}

	async function undo() {
		if (!last || !('undo' in last)) return;
		const { undo: key, back } = last;
		const response = await fetch('/api/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }).catch(() => null);
		if (!response?.ok) {
			failed = true;
			return;
		}
		close();
		back?.();
		await invalidateAll();
	}
</script>

{#if last}
	<div class="notice-line" role="status" onpointerenter={(e) => (held = e.pointerType === 'mouse')} onpointerleave={() => (held = false)}>
		{#if 'problem' in last}
			<p>{last.problem}</p>
		{:else}
			{#if failed}
				<p>That didn't work. Try again.</p>
			{:else}
				<p><span data-no-translate>{last.removed}</span>{' '}is out of your library.</p>
			{/if}
			<button type="button" class="undo" onclick={undo}>Undo</button>
		{/if}
		<button type="button" class="close" onclick={close} aria-label="Close"><Icon name="x" size={16} /></button>
	</div>
{/if}

<style>
	.notice-line {
		position: fixed;
		left: 50%;
		bottom: calc(24px + env(safe-area-inset-bottom, 0px));
		/* Over the dialogs too: what couldn't be saved is often one of theirs. */
		z-index: 4000;
		display: flex;
		align-items: center;
		gap: 10px;
		width: max-content;
		max-width: min(520px, calc(100vw - 32px));
		padding: 10px 10px 10px 16px;
		box-sizing: border-box;
		border: 1px solid var(--rule-firm);
		border-radius: 10px;
		background: var(--surface);
		color: var(--ink);
		box-shadow: 0 8px 28px rgb(0 0 0 / 0.35);
		transform: translateX(-50%);
		animation: rise 0.25s ease;
	}

	p {
		margin: 0;
		font-size: var(--text-md);
		overflow-wrap: anywhere;
	}

	.undo {
		flex: none;
		padding: 4px 8px;
		border: none;
		background: none;
		color: var(--accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.close {
		display: flex;
		flex: none;
		padding: 6px;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}

	/* A TV's remote goes from button to button: there it only goes by itself. */
	:global(html.tv) .close {
		display: none;
	}

	.undo:hover,
	.close:hover {
		background: var(--rule);
		border-radius: 6px;
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translate(-50%, 12px);
		}
	}
</style>
