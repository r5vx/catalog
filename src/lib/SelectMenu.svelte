<script lang="ts">
	export interface SelectOption {
		value: string;
		label: string;
	}

	let {
		options,
		value = '',
		ariaLabel = '',
		id = undefined,
		fullWidth = false,
		direction = 'down',
		onchange
	}: {
		options: readonly SelectOption[];
		value?: string;
		ariaLabel?: string;
		id?: string;
		fullWidth?: boolean;
		direction?: 'down' | 'up';
		onchange: (next: string) => void;
	} = $props();

	let open = $state(false);
	let wrap: HTMLDivElement | undefined = $state();

	const currentLabel = $derived(
		options.find((o) => o.value === value)?.label ?? options[0]?.label ?? ''
	);

	function pick(next: string) {
		open = false;
		if (next !== value) onchange(next);
	}

	$effect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (wrap && !wrap.contains(e.target as Node)) open = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') open = false;
		};
		window.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey);
		};
	});
</script>

<div class="select-menu" class:full={fullWidth} bind:this={wrap}>
	<button
		{id}
		type="button"
		class="select-trigger"
		aria-label={ariaLabel}
		aria-haspopup="listbox"
		aria-expanded={open}
		onclick={(e) => {
			e.stopPropagation();
			open = !open;
		}}
	>
		<span class="select-label">{currentLabel}</span>
		<span class="select-caret" class:open aria-hidden="true">▾</span>
	</button>

	{#if open}
		<div class="select-list" class:up={direction === 'up'} role="listbox" aria-label={ariaLabel}>
			{#each options as opt (opt.value)}
				<button
					type="button"
					role="option"
					class="select-opt"
					class:active={opt.value === value}
					aria-selected={opt.value === value}
					onclick={(e) => {
						e.stopPropagation();
						pick(opt.value);
					}}
				>
					<span>{opt.label}</span>
					{#if opt.value === value}<span class="select-check" aria-hidden="true">✓</span>{/if}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.select-menu {
		position: relative;
		display: inline-block;
	}
	.select-menu.full {
		display: block;
		width: 100%;
	}
	.select-trigger {
		display: inline-flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		height: 38px;
		box-sizing: border-box;
		padding: 0 12px;
		border-radius: var(--radius-sm, 8px);
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: 0.9rem;
		cursor: pointer;
		white-space: nowrap;
		transition: border-color 140ms, background 140ms;
	}
	.select-menu.full .select-trigger {
		width: 100%;
	}
	.select-trigger:hover {
		border-color: var(--line-strong);
		background: var(--surface-2, var(--surface));
	}
	.select-label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.select-caret {
		font-size: 0.78em;
		color: var(--ink-faint);
		transition: transform 140ms;
		flex: 0 0 auto;
	}
	.select-caret.open {
		transform: rotate(180deg);
	}
	.select-list {
	position: absolute;
	top: calc(100% + 4px);
	inset-inline-start: 0;
		min-width: 100%;
		max-width: min(320px, 85vw);
		max-height: min(320px, 55vh);
		overflow-y: auto;
		padding: 4px;
		border-radius: var(--radius-sm, 10px);
		border: 1px solid var(--line-strong);
		background: var(--surface);
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
		z-index: 60;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.select-list.up {
		top: auto;
		bottom: calc(100% + 6px);
	}
	.select-opt {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		padding: 7px 10px;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.88rem;
	text-align: start;
		cursor: pointer;
		white-space: nowrap;
	}
	.select-opt:hover {
		background: color-mix(in srgb, var(--ink) 8%, transparent);
		color: var(--ink);
	}
	.select-opt.active {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--ink);
		font-weight: 600;
	}
	.select-check {
		color: var(--accent);
		font-size: 0.85em;
		flex: 0 0 auto;
	}
</style>
