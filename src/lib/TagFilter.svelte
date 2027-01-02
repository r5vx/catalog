<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import Caret from '$lib/Caret.svelte';
	import { dropdownKeys } from '$lib/menuKeys';
	import { nameMatches } from './searchKey';

	type Tag = { id: number; name: string; kind: string; count: number };

	type Props = {
		/** The tags currently applied, for their names. The rest are asked for when the menu opens. */
		tags: Tag[];
		/** Tag ids currently applied. */
		selected: number[];
		onchange: (ids: number[]) => void;
		yearFrom?: number | null;
		yearTo?: number | null;
		onyearchange?: (from: string, to: string) => void;
		/** Clears tags and years together, in one address change (falls back to calling both handlers). */
		onclear?: () => void;
	};

	let { tags: applied, selected, onchange, yearFrom = null, yearTo = null, onyearchange, onclear }: Props = $props();

	let all = $state<Tag[] | null>(null);
	let failed = $state(false);
	let asking: Promise<void> | null = null;
	let askedAt = 0;
	/** Asked as soon as the button is pointed at, so the list is mostly there when the menu opens. */
	function askForTags(refresh = false) {
		if (asking || (all && !refresh)) return;
		failed = false;
		asking = fetch('/api/tags')
			.then(async (r) => {
				if (!r.ok) throw new Error(String(r.status));
				all = await r.json();
				askedAt = Date.now();
			})
			.catch(() => {
				if (!all) failed = true;
			})
			.finally(() => (asking = null));
	}
	const tags = $derived(all ?? applied);

	const KIND_LABELS: Record<string, string> = {
		genre: 'Genres',
		tag: 'Tags',
		studio: 'Studios',
		director: 'Directors & creators',
		franchise: 'Franchises',
		other: 'Other'
	};

	let open = $state(false);
	let filter = $state('');
	let panel = $state<HTMLDivElement | null>(null);
	/** Groups start closed — you pick a category first, then a tag in it. */
	let expanded = $state<Record<string, boolean>>({});

	const chosen = $derived(tags.filter((t) => selected.includes(t.id)));
	const hasYears = $derived(Boolean(yearFrom || yearTo));
	const activeCount = $derived(chosen.length + (hasYears ? 1 : 0));

	/**
	 * Typing narrows the list, which is the point — there are hundreds of tags
	 * and scrolling one enormous dropdown was unusable.
	 */
	const groups = $derived.by(() => {
		const matching = tags.filter((t) => nameMatches(t.name, filter));

		return ['genre', 'tag', 'studio', 'director', 'franchise', 'other']
			.map((kind) => ({
				kind,
				label: KIND_LABELS[kind],
				items: matching.filter((t) => t.kind === kind)
			}))
			.filter((group) => group.items.length > 0);
	});

	function toggle(id: number) {
		onchange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
	}

	function onWindowMousedown(event: MouseEvent) {
		if (!open) return;
		if (panel && !panel.contains(event.target as Node)) open = false;
	}
</script>

<svelte:window onmousedown={onWindowMousedown} />

<div class="wrap" bind:this={panel} use:dropdownKeys={{ open, set: (on) => (open = on) }}>
	<button
		type="button"
		class="dropdown-trigger"
		class:on={activeCount > 0}
		aria-expanded={open}
		onpointerenter={() => askForTags()}
		onfocus={() => askForTags()}
		onclick={(e) => {
			e.stopPropagation();
			// Tags are filled in quietly in the background, so a list fetched minutes ago may be behind.
			askForTags(Boolean(all) && Date.now() - askedAt > 10_000);
			open = !open;
			filter = '';
		}}
	>
		{activeCount > 0 ? `${activeCount} filter${activeCount === 1 ? '' : 's'}` : 'Filter'}
		<span class="caret" aria-hidden="true"><Caret /></span>
	</button>

	{#if open}
		<div class="panel" role="dialog" aria-label="Filter">
			{#if onyearchange}
				<div class="year-row">
					<input
						type="number"
						min="1900"
						max="2030"
						placeholder="From year"
						aria-label="From year"
						value={yearFrom ?? ''}
						onchange={(e) => onyearchange(e.currentTarget.value, String(yearTo ?? ''))}
						class="year-field"
					/>
					<span class="year-dash">–</span>
					<input
						type="number"
						min="1900"
						max="2030"
						placeholder="To year"
						aria-label="To year"
						value={yearTo ?? ''}
						onchange={(e) => onyearchange(String(yearFrom ?? ''), e.currentTarget.value)}
						class="year-field"
					/>
				</div>
			{/if}

			<input
				type="search"
				class="find"
				placeholder="Find a tag…"
				bind:value={filter}
				aria-label="Find a tag"
			/>

			<div class="list">
				{#each all ? groups : [] as group (group.kind)}
					{@const isOpen = expanded[group.kind] || filter.trim().length > 0}
					<button
						type="button"
						class="group"
						aria-expanded={isOpen}
						onclick={() => (expanded[group.kind] = !expanded[group.kind])}
					>
						<span class="arrow" class:down={isOpen} aria-hidden="true"><Caret /></span>
						{group.label}
						<span class="count faint tabular">{group.items.length}</span>
					</button>

					{#if isOpen}
						{#each group.items as tag (tag.id)}
							<label class="row">
								<input
									type="checkbox"
									checked={selected.includes(tag.id)}
									onchange={() => toggle(tag.id)}
								/>
								<span class="name">{tag.name}</span>
								<span class="count faint tabular">{tag.count}</span>
							</label>
						{/each}
					{/if}
				{/each}

				{#if !all}
					<p class="empty faint">{failed ? "The tags couldn't be loaded." : 'Loading…'}</p>
				{:else if groups.length === 0}
					<p class="empty faint">Nothing matches.</p>
				{/if}
			</div>

			{#if activeCount > 0}
				<button
					type="button"
					class="clear"
					onclick={() => {
						if (onclear) onclear();
						else {
							onchange([]);
							if (onyearchange) onyearchange('', '');
						}
					}}
				>
					Clear all filters
				</button>
			{/if}
		</div>
		<!-- (After the panel so dropdownKeys still finds the panel next to its button.) -->
		<button type="button" class="filter-backdrop" aria-label="Close" tabindex="-1" onclick={() => (open = false)}></button>
	{/if}
</div>

{#if activeCount > 0}
	<ul class="chips">
		{#if hasYears}
			<li>
				<button type="button" onclick={() => onyearchange?.('', '')} title="Remove year filter">
					{yearFrom && yearTo ? `${yearFrom}–${yearTo}` : yearFrom ? `From ${yearFrom}` : `To ${yearTo}`}
					<span aria-hidden="true"><Icon name="x" size="1em" inline /></span>
				</button>
			</li>
		{/if}
		{#each chosen as tag (tag.id)}
			<li>
				<button type="button" onclick={() => toggle(tag.id)} title="Remove this filter">
					{tag.name}
					<span aria-hidden="true"><Icon name="x" size="1em" inline /></span>
				</button>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.wrap {
		position: relative;
	}
	.filter-backdrop {
		display: none;
	}

	.panel {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 20;
		width: 290px;
		max-width: calc(100vw - 32px);
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		padding: 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.year-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.year-field {
		flex: 1;
		font-size: var(--text-sm);
		padding: 6px 8px;
		min-width: 0;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
	}

	.year-dash {
		color: var(--ink-soft);
		font-size: var(--text-sm);
	}

	.find {
		font-size: var(--text-sm);
		padding: 7px 10px;
	}

	.list {
		max-height: 320px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
	}

	.group {
		display: flex;
		align-items: center;
		gap: 7px;
		width: 100%;
		background: none;
		border: none;
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--ink-soft);
		padding: 7px 4px;
		margin: 0;
		cursor: pointer;
		text-align: left;
		border-radius: 3px;
	}

	.group:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.group .count {
		margin-left: auto;
	}

	.arrow {
		display: inline-flex;
		transform: rotate(-90deg);
		transition: transform 0.12s ease;
	}

	.arrow.down {
		transform: none;
	}
	@media (max-width: 560px) {
		.filter-backdrop {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 80;
			padding: 0;
			border: 0;
			background: rgb(0 0 0 / 45%);
		}
		.panel {
			position: fixed;
			left: 12px;
			right: 12px;
			top: auto;
			bottom: calc(12px + env(safe-area-inset-bottom, 0px));
			z-index: 81;
			width: auto;
			max-width: none;
			max-height: min(78dvh, calc(100dvh - 24px));
			overflow-y: auto;
		}
		.list {
			max-height: min(320px, 46dvh);
		}
	}

	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 5px 4px 5px 20px;
		border-radius: 3px;
		cursor: pointer;
		font-size: var(--text-sm);
	}

	.row:hover {
		background: var(--surface-2);
	}

	.row input {
		width: 15px;
		height: 15px;
		accent-color: var(--accent);
		cursor: pointer;
		flex-shrink: 0;
	}

	.row .name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.count {
		font-size: var(--text-xs);
	}

	.empty {
		font-size: var(--text-sm);
		padding: 10px 4px;
		margin: 0;
	}

	.clear {
		background: none;
		border: none;
		border-top: 1px solid var(--rule);
		padding: 8px 4px 2px;
		color: var(--accent);
		font-size: var(--text-sm);
		text-align: left;
		cursor: pointer;
	}

	.chips {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0 0 14px;
		padding: 0;
		width: 100%;
	}

	.chips button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: var(--accent-bg);
		color: var(--accent);
		border: 1px solid var(--accent);
		border-radius: 100px;
		padding: 3px 10px;
		font-size: var(--text-xs);
		cursor: pointer;
	}

	.chips button:hover {
		background: var(--accent);
		color: var(--accent-ink);
	}
</style>
