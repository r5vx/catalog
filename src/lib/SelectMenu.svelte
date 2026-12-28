<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import Caret from '$lib/Caret.svelte';
	import { dropdownKeys } from '$lib/menuKeys';
	export interface SelectOption {
		value: string;
		label: string;
		/** A name (someone's, a title's, a file's): never translated. */
		plain?: boolean;
		/** The heading it comes under, in a list with parts. */
		group?: string;
	}

	let {
		options,
		value = '',
		ariaLabel = '',
		id = undefined,
		fullWidth = false,
		direction = 'down',
		align = 'left',
		disabled = false,
		name = undefined,
		onchange = () => {}
	}: {
		options: readonly SelectOption[];
		value?: string;
		ariaLabel?: string;
		id?: string;
		fullWidth?: boolean;
		direction?: 'down' | 'up';
		/** Which edge of the button the list lines up with: `right` for a button at the right of a row. */
		align?: 'left' | 'right';
		disabled?: boolean;
		/** Sends the picked value with the form it's in, under this name. */
		name?: string;
		onchange?: (next: string) => void;
	} = $props();

	const listId = $props.id();
	let open = $state(false);
	let wrap: HTMLDivElement | undefined = $state();

	/** What the form sends: the pick just made, before the page's own value has caught up. */
	let sent = $state<string | null>(null);
	$effect(() => {
		void value;
		sent = null;
	});

	const current = $derived(options.find((o) => o.value === value) ?? options[0]);

	function pick(next: string) {
		open = false;
		if (next === value) return;
		sent = next;
		onchange(next);
	}

	$effect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (wrap && !wrap.contains(e.target as Node)) open = false;
		};
		window.addEventListener('pointerdown', onDown, true);
		return () => window.removeEventListener('pointerdown', onDown, true);
	});

	/** Opens upwards/clamped sideways when there's no room, and starts at the picked one in a long list. */
	let up = $state(false);
	let flip = $state(false);
	function settle(list: HTMLElement) {
		const button = wrap?.getBoundingClientRect();
		if (!button) return;
		const width = list.getBoundingClientRect().width;
		const alignRight = align === 'right';
		let useRight = alignRight;
		if (useRight && button.right - width < 8 && button.left + width <= window.innerWidth - 8) useRight = false;
		else if (!useRight && button.left + width > window.innerWidth - 8 && button.right - width >= 8) useRight = true;
		flip = useRight !== alignRight;
		const aboveRoom = button.top - 12;
		const belowRoom = window.innerHeight - button.bottom - 12;
		const full = Math.min(list.scrollHeight, 320, Math.round(window.innerHeight * 0.55));
		if (direction !== 'up' && full > belowRoom && aboveRoom > belowRoom) up = true;
		const room = direction === 'up' || up ? aboveRoom : belowRoom;
		list.style.maxHeight = `${Math.max(80, Math.min(320, Math.round(window.innerHeight * 0.55), room))}px`;
		const picked = list.querySelector<HTMLElement>('[aria-selected="true"]');
		if (picked) list.scrollTop = picked.offsetTop - list.clientHeight / 2 + picked.offsetHeight / 2;
	}
</script>

<div class="select-menu" class:full={fullWidth} bind:this={wrap} use:dropdownKeys={{ open, set: (on) => (open = on) }}>
	{#if name}<input type="hidden" {name} value={sent ?? value} />{/if}
	<button
		{id}
		type="button"
		class="dropdown-trigger select-trigger"
		{disabled}
		role="combobox"
		aria-label={ariaLabel || undefined}
		aria-controls={listId}
		aria-haspopup="listbox"
		aria-expanded={open}
		onclick={(e) => {
			e.stopPropagation();
			up = false;
			flip = false;
			open = !open;
		}}
	>
		<span class="select-label" data-no-translate={current?.plain || undefined}>{current?.label ?? ''}</span>
		<span class="caret" aria-hidden="true"><Caret /></span>
	</button>

	{#if open}
		<div class="select-list" class:up={direction === 'up' || up} class:right={(align === 'right') !== flip} role="listbox" id={listId} aria-label={ariaLabel || undefined} use:settle>
			{#each options as opt, i}
				{#if opt.group && opt.group !== options[i - 1]?.group}<span class="select-group" role="presentation">{opt.group}</span>{/if}
				<button
					type="button"
					role="option"
					tabindex="-1"
					class="select-opt"
					class:active={opt.value === value}
					aria-selected={opt.value === value}
					onclick={(e) => {
						e.stopPropagation();
						pick(opt.value);
					}}
				>
					<span data-no-translate={opt.plain || undefined}>{opt.label}</span>
					{#if opt.value === value}<span class="select-check" aria-hidden="true"><Icon name="check" size={14} /></span>{/if}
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
	.select-menu.full .select-trigger {
		width: 100%;
	}
	.select-label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.select-list {
		position: absolute;
		top: calc(100% + 4px);
		inset-inline-start: 0;
		width: max-content;
		min-width: 100%;
		max-width: min(320px, 85vw);
		max-height: min(320px, 55vh);
		overflow-y: auto;
		padding: 4px;
		border-radius: var(--radius-sm, 10px);
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
		z-index: 60;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.select-list.right {
		inset-inline-start: auto;
		inset-inline-end: 0;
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
		font-size: var(--text-sm);
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.select-group {
		padding: 8px 10px 2px;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink-faint);
	}
	.select-opt:hover {
		background: var(--hover);
		color: var(--ink);
	}
	.select-opt.active {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--ink);
		font-weight: 600;
	}
	.select-check {
		color: var(--accent);
		flex: 0 0 auto;
	}
</style>
