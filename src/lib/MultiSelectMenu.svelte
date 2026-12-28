<!--
	A dropdown for turning several things on or off at once ("7 of 9 shown"): the button says how many
	are on, and the list has a tick for each. `group` on an option puts a small heading above it.
-->
<script lang="ts">
	import Caret from '$lib/Caret.svelte';
	import { dropdownKeys } from '$lib/menuKeys';

	export type MultiOption = { value: string; label: string; group?: string };

	let {
		options,
		isOn,
		onchange,
		ariaLabel = '',
		noun = 'shown'
	}: {
		options: readonly MultiOption[];
		isOn: (value: string) => boolean;
		onchange: (value: string, on: boolean) => void;
		ariaLabel?: string;
		noun?: string;
	} = $props();

	const countId = $props.id();
	let open = $state(false);
	let wrap: HTMLDivElement | undefined = $state();
	let up = $state(false);
	let flip = $state(false);

	/** Opens upwards when there's no room under it, and left-aligned if a right-aligned list would leave the screen. */
	function settle(list: HTMLElement) {
		const box = list.getBoundingClientRect();
		const button = wrap?.getBoundingClientRect();
		if (!button) return;
		if (box.bottom > window.innerHeight - 8 && button.top > Math.min(box.height, window.innerHeight - 24) + 12) up = true;
		if (box.left < 8) flip = true;
		const room = up ? button.top - 14 : window.innerHeight - button.bottom - 14;
		list.style.maxHeight = `${Math.max(120, Math.min(360, room))}px`;
	}

	const count = $derived(options.filter((o) => isOn(o.value)).length);
	const groups = $derived(
		options.reduce<{ title: string; items: MultiOption[] }[]>((all, o) => {
			const title = o.group ?? '';
			const into = all.find((g) => g.title === title);
			if (into) into.items.push(o);
			else all.push({ title, items: [o] });
			return all;
		}, [])
	);

	$effect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (wrap && !wrap.contains(e.target as Node)) open = false;
		};
		window.addEventListener('pointerdown', onDown, true);
		return () => window.removeEventListener('pointerdown', onDown, true);
	});
</script>

<div class="multi" bind:this={wrap} use:dropdownKeys={{ open, set: (on) => (open = on) }}>
	<button type="button" class="dropdown-trigger" aria-label={ariaLabel || undefined} aria-describedby={countId} aria-haspopup="true" aria-expanded={open} onclick={() => { up = false; flip = false; open = !open; }}>
		<span id={countId}>{count} of {options.length} {noun}</span>
		<span class="caret" aria-hidden="true"><Caret /></span>
	</button>

	{#if open}
		<div class="list" class:up class:flip role="group" aria-label={ariaLabel} use:settle>
			{#each groups as group (group.title)}
				{#if group.title}<p class="group-title">{group.title}</p>{/if}
				{#each group.items as option (option.value)}
					<label class="opt">
						<input type="checkbox" checked={isOn(option.value)} onchange={(e) => onchange(option.value, e.currentTarget.checked)} />
						<span>{option.label}</span>
					</label>
				{/each}
			{/each}
		</div>
	{/if}
</div>

<style>
	.multi {
		position: relative;
		display: inline-block;
	}

	.list {
		position: absolute;
		top: calc(100% + 4px);
		inset-inline-end: 0;
		min-width: 100%;
		max-width: min(320px, 85vw);
		max-height: min(360px, 55vh);
		overflow-y: auto;
		padding: 4px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
		z-index: 60;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.list.up {
		top: auto;
		bottom: calc(100% + 4px);
	}
	.list.flip {
		inset-inline-end: auto;
		inset-inline-start: 0;
	}

	.group-title {
		margin: 6px 10px 2px;
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.group-title:first-child {
		margin-top: 2px;
	}

	.opt {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 10px;
		border-radius: 6px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		white-space: nowrap;
		cursor: pointer;
	}

	.opt:hover {
		background: var(--hover);
		color: var(--ink);
	}

	.opt input {
		margin: 0;
		accent-color: var(--accent);
	}
</style>
