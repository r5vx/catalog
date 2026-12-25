<script lang="ts">
	import { saveAndShow } from '$lib/save.svelte';
	import { page } from '$app/state';
		import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import MoreButton from './MoreButton.svelte';
	import Icon from './Icon.svelte';
	import TabIcon from './TabIcon.svelte';
	import { p } from './altText';
	import { preloadLive } from './live';

	let { vertical = false, manage = false }: { vertical?: boolean; manage?: boolean } = $props();
	const links = $derived([
		['browse', !vertical && page.data.altMode ? p('Browse') : 'Browse'], ['live', 'Live TV'], ['twitch', 'Twitch'], ['youtube', 'YouTube'],
		['games', 'Games'], ['downloads', 'Downloads'], ['settings', 'Settings']
	]);
	/**
	 * The order saved, with Games (added 2026-12-03) where Catasong was when it was pinned, or
	 * before Downloads, rather than last after Settings.
	 */
	const saved = $derived.by(() => {
		const list: string[] = page.data.sectionOrder.filter((key: string) => key !== 'manga');
		if (list.length && !list.includes('games')) {
			const at = list.includes('catasong') ? list.indexOf('catasong') : list.indexOf('downloads');
			list.splice(at >= 0 ? at : list.length, 0, 'games');
		}
		return list;
	});
	const order = $derived([...new Set([...saved, ...links.map(([key]) => key)])]);
	/** The section of this page (the games themselves are under Games). */
	const pathSection = $derived(page.url.pathname.split('/')[1]);
	const section = $derived(pathSection === 'catasong' ? 'games' : pathSection === 'manga' ? 'browse' : pathSection);
	const hidden = $derived<string[]>(page.data.hiddenSections.filter((key: string) => key !== 'manga'));
	const visible = $derived(order.filter(key => !hidden.includes(key) && links.some(([id]) => id === key)));
	const name = (id: string) => links.find(([key]) => key === id)?.[1] ?? id;
	let menu = $state<{x:number; y:number} | null>(null);
	let items = $state<MenuItem[]>([]);
	let moving = $state('');
	/** The section the dragged one would land in front of; '' means at the end. */
	let dropBefore = $state<string | null>(null);
	let saving = $state(false);

	/**
	 * Live TV's guide fetched when this tab is pointed at or tabbed to, not on every page.
	 *
	 * The guide alone is 227 KB and takes the server over a second to put together, and it used to
	 * be fetched on every page a second after it opened — while you were looking at your library,
	 * a title, Settings (2026-12-19). Here it still arrives before the click lands, and only for
	 * someone on their way to it. (preloadLive keeps what it has for five minutes, so passing over
	 * the tab again costs nothing.)
	 */
	function reachingFor(key: string) {
		if (key === 'live') void preloadLive();
	}

	async function save(layout: { hidden?: string[]; order?: string[] }) {
		saving = true;
		await saveAndShow('/api/tabs', { sectionLinks: true, ...layout });
		saving = false;
	}
	function move(key: string, before: string) {
		if (!key || before === key) return;
		const keys = order.filter(k => k !== key);
		const at = before ? keys.indexOf(before) : -1;
		keys.splice(at === -1 ? keys.length : at, 0, key);
		void save({ order:keys });
	}
	function onDragStart(e: DragEvent, key: string) {
		moving = key;
		e.dataTransfer?.setData('text/plain', key);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}
	function onDragOver(e: DragEvent, key: string) {
		if (!moving) return;
		e.preventDefault();
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const after = vertical ? e.clientY > box.top + box.height / 2 : e.clientX > box.left + box.width / 2;
		const i = visible.indexOf(key);
		dropBefore = after ? (visible[i + 1] ?? '') : key;
	}
	function onDrop(e: DragEvent) {
		e.preventDefault();
		const key = moving;
		const before = dropBefore;
		moving = '';
		dropBefore = null;
		if (!key || before === null || before === key) return;
		move(key, before);
	}
	function onDragEnd() {
		moving = '';
		dropBefore = null;
	}
	function options(event: MouseEvent, key?: string) {
		const index = key ? visible.indexOf(key) : -1;
		items = [];
		if (key) {
			if (index > 0) items.push({ label: 'Move earlier', run: () => move(key, visible[index - 1]) });
			if (index + 1 < visible.length) items.push({ label: 'Move later', run: () => move(key, visible[index + 2] ?? '') });
			items.push({ label: 'Hide “' + name(key) + '”', run: () => save({ hidden: [...hidden, key] }) });
			if (hidden.length) {
				items.push('-');
				for (const [id, label] of links) if (hidden.includes(id))
					items.push({ label: 'Show “' + label + '”', run: () => save({ hidden: hidden.filter((k) => k !== id) }) });
			}
		} else {
			for (const [id, label] of links) {
				const isHidden = hidden.includes(id);
				items.push({
					label,
					checked: !isHidden,
					run: () => save({ hidden: isHidden ? hidden.filter((k) => k !== id) : [...hidden, id] })
				});
			}
		}
		items.push('-');
		items.push({ label: 'Restore defaults', run: () => save({ order: [], hidden: [] }) });
		menu = menuAt(event, items.length);
	}
</script>
{#if manage}
	<details class="shortcut-settings">
		<summary>Section shortcuts</summary>
		<ul>
			{#each visible as key, index (key)}
				<li>
					<span>{name(key)}</span>
					<div class="shortcut-actions">
						<button type="button" class="btn" aria-label={'Move ' + name(key) + ' earlier'} disabled={saving || index === 0} onclick={() => move(key, visible[index - 1])}><Icon name="arrow-up" size="1em" /></button>
						<button type="button" class="btn" aria-label={'Move ' + name(key) + ' later'} disabled={saving || index === visible.length - 1} onclick={() => move(key, visible[index + 1])}><Icon name="arrow-down" size="1em" /></button>
						<button type="button" class="btn" aria-label={'Hide ' + name(key)} disabled={saving} onclick={() => save({ hidden: [...hidden, key] })}>Hide</button>
					</div>
				</li>
			{/each}
			{#each links as [key, label] (key)}
				{#if hidden.includes(key)}
					<li>
						<span>{label}</span>
						<button type="button" class="btn" aria-label={'Show ' + label} disabled={saving} onclick={() => save({ hidden: hidden.filter(id => id !== key) })}>Show</button>
					</li>
				{/if}
			{/each}
		</ul>
		<button type="button" class="btn" disabled={saving} onclick={() => save({ order: [], hidden: [] })}>Restore default sections</button>
	</details>
{:else}
	<nav class="sections" class:vertical class:has-more={vertical} aria-label="Section shortcuts">
		{#each visible as key (key)}
			<a href={'/' + key} class:here={section === key}
				class={vertical ? undefined : 'btn action-chip'}
				class:side-link={key !== 'browse' && key !== 'settings'}
				class:dragging={moving === key}
				class:drop-before={dropBefore === key && moving !== key}
				aria-current={section === key ? 'page' : undefined}
				draggable="true"
				ondragstart={e => onDragStart(e, key)}
				ondragend={onDragEnd}
				ondragover={e => onDragOver(e, key)}
				ondrop={onDrop}
				onpointerenter={() => reachingFor(key)}
				onfocus={() => reachingFor(key)}
				oncontextmenu={e => options(e, key)}>
				<TabIcon name={key} /><span>{name(key)}</span>
			</a>
		{/each}
		{#if moving}
			<span
				class="end-drop"
				class:drop-before={dropBefore === ''}
				ondragover={e => { e.preventDefault(); dropBefore = ''; }}
				ondrop={onDrop}
				role="presentation"
			></span>
		{/if}
		{#if vertical}<MoreButton variant="inline" label="Section options" onopen={e => options(e)} />{/if}
	</nav>
{/if}
{#if menu}<ContextMenu at={menu} {items} close={() => menu = null} />{/if}
<style>
	.sections { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
	.shortcut-settings { margin-top: 16px; }
	.shortcut-settings summary { cursor: pointer; font-weight: 600; }
	.shortcut-settings ul { list-style: none; padding: 0; max-width: 26rem; }
	.shortcut-settings li, .shortcut-actions { display: flex; align-items: center; gap: 6px; }
	.shortcut-settings li { justify-content: space-between; flex-wrap: wrap; padding: 5px 0; }
	.shortcut-settings button:disabled { opacity: 0.5; cursor: default; }
	.vertical { flex-direction:column; flex-wrap:nowrap; align-items:stretch; gap:2px; }
	a { display:inline-flex; align-items:center; gap:10px; text-decoration:none; color:var(--ink-soft); }
	.sections:not(.vertical) a { height: 38px; box-sizing: border-box; padding: 0 14px; gap: 7px; font-size: var(--text-md); font-weight: 500; color: var(--ink); }
	.vertical a { padding:var(--nav-pad, 8px) 10px; font-size:var(--text-sm); border-radius:var(--radius-sm); }
	a.here { color:var(--accent); background:var(--accent-bg); }
	a.dragging { opacity:0.4; }
	.drop-before { box-shadow: -4px 0 0 -1px var(--accent); }
	.vertical .drop-before { box-shadow: 0 -3px 0 -1px var(--accent); }
	.end-drop { flex:1; min-width:24px; align-self:stretch; }
	.vertical .end-drop { min-height:20px; flex:none; }
	@media (hover: hover) and (pointer: fine) {
		:global(html:not(.tv)) a:not(.here):hover { background:var(--surface-2); color:var(--ink); }
	}
	@media(min-width:901px) { :global(.beside-nav) .sections:not(.vertical) .side-link { display:none; } }
	/* All in one row where there's no sidebar: closer together on a tablet, and on a phone each name small
	   under its picture (they took up three rows there). */
	@media (max-width: 900px) {
		.sections:not(.vertical) { gap: 6px; }
		.sections:not(.vertical) a { padding: 0 11px; font-size: var(--text-sm); }
	}
	@media (max-width: 640px) {
		.sections:not(.vertical) { flex-wrap: nowrap; gap: 0; }
		.sections:not(.vertical) a { flex: 1 1 auto; min-width: 0; height: 50px; flex-direction: column; justify-content: center; gap: 5px; padding: 0 2px; border: 0; background: none; font-size: 0.66rem; color: var(--ink-soft); }
		.sections:not(.vertical) a.here { color: var(--accent); background: var(--accent-bg); }
		.sections:not(.vertical) a span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.sections:not(.vertical) a :global(svg) { width: 20px; height: 20px; }
	}
</style>
