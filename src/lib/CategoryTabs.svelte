<script lang="ts">
	import { fitOnScreen } from '$lib/fitOnScreen';
	import MoreButton from '$lib/MoreButton.svelte';
	import TabIcon from '$lib/TabIcon.svelte';
	import ThisWeekDot from '$lib/ThisWeekDot.svelte';
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { p } from '$lib/altText';
	import type { Category } from '$lib/server/db/types';

	type Props = {
		categories: Category[];
		countByCategory: Record<number, number>;
		total: number;
		noteCount: number;
		mangaCount?: number;
		watchingCount?: number;
		friendCount?: number;
		active: string;
		altMode?: boolean;
		/** Stacked, in the sidebar (src/lib/SideNav.svelte). */
		vertical?: boolean;
	};

	let { categories, countByCategory, total, noteCount, mangaCount = 0, watchingCount = 0, friendCount = 0, active, altMode = false, vertical = false }: Props = $props();
	const pm = $derived(altMode);

	/**
	 * Keep sort, search and tag filters when switching category — they're
	 * settings, not something you should have to reapply per tab.
	 */
	function link(slug: string) {
		// From another page (the sidebar's on every page), nothing of that page's comes along.
		const params = new URLSearchParams(page.url.pathname === '/' ? page.url.search : '');
		params.delete('cat');
		if (slug) params.set('cat', slug);

		const query = params.toString();
		return query ? `/?${query}` : '/?library=1';
	}

	/* ------------------------------------------------ the tabs, in your order */

	type Tab = { key: string; href: string; emoji: string; label: string; count: number | null };

	// Sections the user explicitly chose to show even when empty (via right-click → Show "…").
	let pinned = $state<string[]>([]);
	$effect(() => {
		try {
			const raw = localStorage.getItem('catalog-pinned-tabs');
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) pinned = parsed.filter((x): x is string => typeof x === 'string');
			}
		} catch {}
	});

	function setPinned(next: string[]) {
		pinned = [...new Set(next)];
		try { localStorage.setItem('catalog-pinned-tabs', JSON.stringify(pinned)); } catch {}
	}

	const allTabs = $derived<Tab[]>([
		// Home first, at the very top, then All (owner, 2026-11-23).
		{ key: 'new', href: '/new', emoji: '', label: 'Home', count: null },
		{ key: 'all', href: link(''), emoji: '', label: pm ? p('All') : 'All', count: total + mangaCount },
		...categories
			.filter((c) => (countByCategory[c.id] ?? 0) > 0 || active === c.slug || pinned.includes(c.slug))
			.map((c) => ({ key: c.slug, href: link(c.slug), emoji: c.emoji, label: c.name, count: countByCategory[c.id] ?? 0 })),
		...(mangaCount > 0 || active === 'manga' || pinned.includes('manga')
			? [{ key: 'manga', href: link('manga'), emoji: '', label: 'Manga & Webtoons', count: mangaCount }]
			: []),
		{ key: 'friends', href: link('friends'), emoji: '👥', label: pm ? p('Friends') : 'Friends', count: friendCount || null },
		{ key: 'orders', href: '/orders', emoji: '🗂️', label: 'Watch list', count: null },
		{ key: 'notes', href: '/notes', emoji: '📝', label: pm ? p('Notes') : 'Notes', count: noteCount }
	]);

	// Sections currently not shown (either manually hidden, or auto-hidden because they are empty).
	const showableKeys = $derived.by<string[]>(() => {
		const out: string[] = [...hidden];
		for (const c of categories) {
			if ((countByCategory[c.id] ?? 0) === 0 && active !== c.slug && !pinned.includes(c.slug) && !out.includes(c.slug)) {
				out.push(c.slug);
			}
		}
		if (mangaCount === 0 && active !== 'manga' && !pinned.includes('manga') && !out.includes('manga')) {
			out.push('manga');
		}
		return out;
	});

	// Drag a tab to move it. The order is saved in settings; a tab it doesn't mention
	// (a new category, say) keeps its usual place, after the ones that were moved.
	// An order saved before Home moved to the top still calls it 'watching' (its old name): Home
	// goes first in it. One saved since names it 'new' and is kept as it is.
	const savedOrder = $derived.by<string[]>(() => {
		const saved: string[] = page.data.tabOrder ?? [];
		return saved.includes('watching') ? ['new', ...saved.filter((key) => key !== 'watching' && key !== 'new')] : saved;
	});
	let changedOrder = $state<string[] | null>(null);
	const order = $derived(changedOrder ?? savedOrder);

	const rank = (key: string) => {
		const i = order.indexOf(key);
		if (i !== -1) return i;
		if (key === 'manga') {
			for (const anchor of ['anime', 'tv', 'films', 'all']) {
				const a = order.indexOf(anchor);
				if (a !== -1) return a + 0.5;
			}
		}
		return 1000 + allTabs.findIndex((t) => t.key === key);
	};

	const tabs = $derived(
		allTabs.filter((t) => t.key === 'all' || shown(t.key)).sort((a, b) => rank(a.key) - rank(b.key))
	);

	const isActive = (key: string) => key === 'new' ? page.url.pathname === '/new' : (key === 'all' ? active === '' : active === key);

	let dragging = $state<string | null>(null);
	/** The tab the dragged one would land in front of; '' means at the end. */
	let dropBefore = $state<string | null>(null);

	function onDragStart(e: DragEvent, key: string) {
		dragging = key;
		e.dataTransfer?.setData('text/plain', key);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	function onDragOver(e: DragEvent, key: string) {
		if (!dragging) return;
		e.preventDefault();
		// Over the right half of a tab (the bottom half, stacked) means "after it", i.e. in front
		// of the next one.
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const after = vertical ? e.clientY > box.top + box.height / 2 : e.clientX > box.left + box.width / 2;
		const i = tabs.findIndex((t) => t.key === key);
		dropBefore = after ? (tabs[i + 1]?.key ?? '') : key;
	}

	async function onDrop(e: DragEvent) {
		e.preventDefault();
		const moving = dragging;
		const before = dropBefore;
		dragging = null;
		dropBefore = null;
		if (!moving || before === null || before === moving) return;

		// Every tab, hidden ones too, so hiding one later doesn't scramble the rest.
		const keys = [...allTabs]
			.sort((a, b) => rank(a.key) - rank(b.key))
			.map((t) => t.key)
			.filter((k) => k !== moving);
		const at = before ? keys.indexOf(before) : -1;
		keys.splice(at === -1 ? keys.length : at, 0, moving);

		changedOrder = keys;
		await fetch('/api/tabs', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ order: keys })
		});
		await invalidateAll(); // so other pages get the new order
		changedOrder = null;
	}

	/** Back to the original order (hidden tabs stay hidden). */
	async function resetOrder() {
		menu = null;
		changedOrder = [];
		await fetch('/api/tabs', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ order: [] })
		});
		await invalidateAll();
		changedOrder = null;
	}

	function onDragEnd() {
		dragging = null;
		dropBefore = null;
	}

	/* ------------------------------------------------ hiding tabs */

	// Right-click a tab to hide it; right-click the empty part of the row to bring tabs back.
	// Saved in settings, so they stay hidden on every device.
	const savedHidden = $derived<string[]>((page.data.hiddenTabs ?? []).filter((key: string) => key !== 'watching'));
	let changedHidden = $state<string[] | null>(null);
	const hidden = $derived(changedHidden ?? savedHidden);
	const shown = (key: string) => !hidden.includes(key);

	const FIXED_NAMES: Record<string, string> = {
		new: 'Home',
		manga: 'Manga & Webtoons',
		friends: 'Friends',
		orders: 'Watch list',
		notes: 'Notes'
	};
	const nameOf = (key: string) => FIXED_NAMES[key] ?? categories.find((c) => c.slug === key)?.name ?? key;

	async function hideTab(key: string) {
		const leavingActive = isActive(key);
		if (pinned.includes(key)) setPinned(pinned.filter((k) => k !== key));
		const isEmptyCategory =
			(key === 'manga' && mangaCount === 0) ||
			categories.some((c) => c.slug === key && (countByCategory[c.id] ?? 0) === 0);
		if (isEmptyCategory) {
			menu = null;
			if (leavingActive) await goto(link(''));
			return;
		}
		await setHidden([...hidden, key]);
		if (leavingActive) await goto(link(''));
	}

	async function showTab(key: string) {
		const isEmptyCategory =
			(key === 'manga' && mangaCount === 0) ||
			categories.some((c) => c.slug === key && (countByCategory[c.id] ?? 0) === 0);
		if (isEmptyCategory && !pinned.includes(key)) setPinned([...pinned, key]);
		if (hidden.includes(key)) {
			await setHidden(hidden.filter((k) => k !== key));
		} else {
			menu = null;
		}
	}

	async function showAllTabs() {
		const emptyKeys = showableKeys.filter(
			(key) =>
				(key === 'manga' && mangaCount === 0) ||
				categories.some((c) => c.slug === key && (countByCategory[c.id] ?? 0) === 0)
		);
		if (emptyKeys.length) setPinned([...pinned, ...emptyKeys]);
		if (hidden.length) await setHidden([]);
		else menu = null;
	}

	async function setHidden(next: string[]) {
		changedHidden = next;
		menu = null;
		await fetch('/api/tabs', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ hidden: next })
		});
		await invalidateAll(); // so the header's tiles and other pages pick it up
		changedHidden = null;
	}

	let menu = $state<{ x: number; y: number; tab: string | null } | null>(null);

	async function setStart(startPage: 'new' | 'library') {
		menu = null;
		const fd = new FormData();
		fd.set('startPage', startPage);
		await fetch('/settings/personalization?/saveStart', { method: 'POST', body: fd }).catch(() => {});
		await invalidateAll();
	}

	async function disableSidebar() {
		menu = null;
		const fd = new FormData();
		await fetch('/settings/personalization?/saveSideNav', { method: 'POST', body: fd }).catch(() => {});
		await invalidateAll();
	}

	function openMenu(e: MouseEvent, tab: string | null) {
		e.preventDefault();
		e.stopPropagation();
		menu = { x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 200), tab };
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<nav class="tabs has-more" class:vertical aria-label="Categories" oncontextmenu={(e) => openMenu(e, null)}>
	{#each tabs as tab (tab.key)}
		<a
			href={tab.href}
			class="tab"
			class:active={isActive(tab.key)}
			class:dragging={dragging === tab.key}
			class:drop-before={dragging && dragging !== tab.key && dropBefore === tab.key}
			draggable="true"
			ondragstart={(e) => onDragStart(e, tab.key)}
			ondragover={(e) => onDragOver(e, tab.key)}
			ondrop={onDrop}
			ondragend={onDragEnd}
			oncontextmenu={(e) => openMenu(e, tab.key)}
		>
			{#if tab.key !== 'all' || vertical}<TabIcon name={tab.key} />{/if}
			{tab.label}
			{#if tab.key === 'new'}<ThisWeekDot />{/if}
			{#if tab.count !== null}<span class="n tabular">{tab.count}</span>{/if}
		</a>
	{/each}
	{#if !dragging}
		<MoreButton variant="inline" label="Tab options" onopen={(e) => openMenu(e, null)} />
	{/if}
	{#if dragging}
		<!-- The space after the last tab, for moving one to the end. -->
		<span
			class="end-drop"
			class:drop-before={dropBefore === ''}
			role="presentation"
			ondragover={(e) => { e.preventDefault(); dropBefore = ''; }}
			ondrop={onDrop}
		></span>
	{/if}
</nav>

{#if menu}
	{@const tab = menu.tab}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="ctx-backdrop" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></div>
	<div class="ctx-menu" use:fitOnScreen style="left: {menu.x}px; top: {menu.y}px;">
		{#if tab === 'new' || tab === 'all'}
			<button type="button" onclick={() => setStart(tab === 'new' ? 'new' : 'library')}>
				Set {tab === 'new' ? 'Home' : 'Library'} as start page
			</button>
			{#if tab === 'new'}
				<button type="button" onclick={() => hideTab(tab)}>Hide “{nameOf(tab)}”</button>
			{/if}
			{#if vertical}
				<hr />
				<button type="button" onclick={disableSidebar}>Switch to top bar</button>
			{/if}
			<button type="button" onclick={() => { menu = null; goto('/settings/personalization'); }}>Personalization settings</button>
		{:else if tab}
			<button type="button" onclick={() => hideTab(tab)}>Hide “{nameOf(tab)}”</button>
		{:else if showableKeys.length === 0}
			{#if order.length === 0}<span class="ctx-note">Right-click a tab to hide it, or drag it to move it.</span>{/if}
		{:else}
			{#each showableKeys as key (key)}
				<button type="button" onclick={() => showTab(key)}>Show “{nameOf(key)}”</button>
			{/each}
			{#if showableKeys.length > 1}
				<hr />
				<button type="button" onclick={showAllTabs}>Show all</button>
			{/if}
		{/if}
		{#if tab && showableKeys.length > 0}
			<hr />
			{#each showableKeys as key (key)}
				<button type="button" onclick={() => showTab(key)}>Show “{nameOf(key)}”</button>
			{/each}
		{/if}
		{#if order.length > 0}
			{#if tab || showableKeys.length > 0}<hr />{/if}
			<button type="button" onclick={resetOrder}>Reset tab order</button>
		{/if}
	</div>
{/if}

<style>
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		border-bottom: 1px solid var(--rule);
		padding-bottom: 14px;
		margin-bottom: 14px;
	}

	/* The sidebar has these (src/lib/SideNav.svelte), where there's room for it. */
	@media (min-width: 901px) {
		:global(.app.beside-nav) .tabs:not(.vertical) {
			display: none;
		}
	}

	/* Stacked in the sidebar: one per line, the whole width. */
	.tabs.vertical {
		flex-direction: column;
		flex-wrap: nowrap;
		gap: 2px;
		border-bottom: none;
		padding-bottom: 0;
		margin-bottom: 0;
	}

	.tabs.vertical .tab {
		display: flex;
		gap: 10px;
		padding: 8px 10px;
		border-radius: var(--radius-sm);
		white-space: nowrap;
		font-size: var(--text-sm);
	}

	/* The count kept clear of the name, at the far end. */
	.tabs.vertical .tab .n {
		padding-left: 10px;
		margin-left: auto;
	}

	.tab {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 100px;
		border: 1px solid transparent;
		color: var(--ink-soft);
		font-size: var(--text-md);
		transition:
			background 0.12s ease,
			color 0.12s ease;
	}

	.tab:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.tab.active {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
		font-weight: 600;
	}

	.n {
		font-size: var(--text-xs);
		opacity: 0.65;
	}

	.tab.dragging {
		opacity: 0.4;
	}

	/* Where the dragged tab will land: a bar just in front of this one. */
	.drop-before {
		box-shadow: -4px 0 0 -1px var(--accent);
	}

	.tabs.vertical .drop-before {
		box-shadow: 0 -3px 0 -1px var(--accent);
	}

	.tabs.vertical .end-drop {
		min-height: 24px;
	}

	.end-drop {
		flex: 1;
		min-width: 40px;
		align-self: stretch;
	}

	.ctx-backdrop {
		position: fixed;
		inset: 0;
		z-index: 900;
	}

	.ctx-menu {
		position: fixed;
		z-index: 901;
		min-width: 190px;
		padding: 4px 0;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	.ctx-menu button {
		display: block;
		width: 100%;
		padding: 8px 14px;
		border: none;
		background: none;
		color: var(--ink);
		text-align: left;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.ctx-menu button:hover {
		background: var(--accent);
		color: var(--accent-ink, #fff);
	}

	.ctx-menu hr {
		border: none;
		border-top: 1px solid var(--rule);
		margin: 4px 0;
	}

	.ctx-note {
		display: block;
		max-width: 230px;
		padding: 8px 14px;
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}
</style>
