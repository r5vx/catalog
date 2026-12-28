<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '$lib/Icon.svelte';
	import Caret from '$lib/Caret.svelte';
	import { dropdownKeys } from '$lib/menuKeys';
	import { SORTS, SORT_GROUPS, sortLabel } from '$lib/constants';

	/**
	 * Sorting, grouped behind a disclosure.
	 *
	 * There are fifteen orders now — your own ratings, four outside scores, and
	 * facts about the title. A flat dropdown made the useful ones hard to find,
	 * so each group opens on its own.
	 */
	let {
		value,
		hidden = [],
		onchange
	}: {
		value: string;
		/** Sort options turned off in Personalization. */
		hidden?: string[];
		onchange: (next: string) => void;
	} = $props();

	// The one in use stays listed even if it's hidden, so an active sort is
	// never something you can see the effect of but not the name of.
	const shown = $derived(SORTS.filter((one) => !hidden.includes(one.value) || one.value === value));

	const groups = $derived(
		SORT_GROUPS.filter((group) => shown.some((one) => one.group === group.key))
	);

	let open = $state(false);
	let panel = $state<HTMLDivElement | null>(null);
	let optionsEl = $state<HTMLDivElement | null>(null);
	let up = $state(false);

	// Keep the whole list in view: opens upwards near the bottom, with only the room it has.
	$effect(() => {
		if (!open) {
			up = false;
			return;
		}
		void tick().then(() => {
			if (!open || !optionsEl || !panel) return;
			up = false;
			const box = optionsEl.getBoundingClientRect();
			const button = panel.querySelector('.dropdown-trigger')?.getBoundingClientRect();
			if (!button) return;
			if (box.bottom > window.innerHeight - 8 && button.top > Math.min(box.height, window.innerHeight - 24) + 12) up = true;
			const room = up ? button.top - 14 : window.innerHeight - button.bottom - 14;
			optionsEl.style.maxHeight = `${Math.max(120, Math.min(window.innerHeight * 0.7, room))}px`;
		});
	});

	/** The group holding the current choice starts open. */
	const currentGroup = $derived(SORTS.find((one) => one.value === value)?.group ?? 'yours');

	let expanded = $state<Record<string, boolean>>({});

	const isOpen = (key: string) => expanded[key] ?? key === currentGroup;

	function pick(next: string) {
		onchange(next);
		open = false;
	}

	function onWindowClick(event: MouseEvent) {
		if (!open) return;
		if (panel && !panel.contains(event.target as Node)) open = false;
	}
</script>

<svelte:window onclick={onWindowClick} />

<div class="wrap" bind:this={panel} use:dropdownKeys={{ open, set: (on) => (open = on) }}>
	<button
		type="button"
		class="dropdown-trigger"
		aria-expanded={open}
		onclick={(e) => {
			e.stopPropagation();
			open = !open;
		}}
	>
		<span class="what">{sortLabel(value)}</span>
		<span class="caret" aria-hidden="true"><Caret /></span>
	</button>

	{#if open}
		<div class="panel" class:up bind:this={optionsEl}>
			{#each groups as group (group.key)}
				{@const showing = isOpen(group.key)}
				<button
					type="button"
					class="group"
					aria-expanded={showing}
					onclick={() => (expanded[group.key] = !showing)}
				>
					<span class="arrow" class:down={showing} aria-hidden="true"><Caret /></span>
					{group.label}
				</button>

				{#if showing}
					<ul>
						{#each shown.filter((one) => one.group === group.key) as option (option.value)}
							<li>
								<button
									type="button"
									class="option"
									class:picked={option.value === value}
									onclick={() => pick(option.value)}
								>
									{option.label}
									{#if option.value === value}<span class="tick" aria-hidden="true"><Icon name="check" size={14} /></span>{/if}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			{/each}
		</div>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
	}

	.what {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.panel {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 20;
		min-width: 232px;
		max-height: 70vh;
		overflow-y: auto;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		padding: 6px;
	}
	.panel.up {
		top: auto;
		bottom: calc(100% + 6px);
	}

	.group {
		display: flex;
		align-items: center;
		gap: 7px;
		width: 100%;
		background: none;
		border: none;
		padding: 7px 8px;
		cursor: pointer;
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--ink-faint);
		text-align: left;
	}

	.group:hover {
		color: var(--ink);
	}

	.arrow {
		display: inline-flex;
		transform: rotate(-90deg);
		transition: transform 0.14s ease;
	}

	.arrow.down {
		transform: none;
	}

	ul {
		list-style: none;
		margin: 0 0 4px;
		padding: 0;
	}

	.option {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		width: 100%;
		background: none;
		border: none;
		border-radius: var(--radius-sm);
		padding: 7px 10px 7px 24px;
		cursor: pointer;
		font-size: var(--text-sm);
		text-align: left;
		color: var(--ink-soft);
	}

	.option:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.option.picked {
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
	}

	.tick {
		font-size: 0.8em;
	}

	@media (max-width: 560px) {
		.panel {
			left: auto;
			right: 0;
		}
	}
</style>
