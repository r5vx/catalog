<script lang="ts">
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import MoreButton from './MoreButton.svelte';
	import TabIcon from './TabIcon.svelte';
	import { p } from './altText';

	let { vertical = false }: { vertical?: boolean } = $props();
	const links = $derived([
		['browse', !vertical && page.data.altMode ? p('Browse') : 'Browse'], ['live', 'Live TV'], ['twitch', 'Twitch'], ['youtube', 'YouTube'],
		...(page.data.catasongPinned ? [['catasong', 'Catasong']] : []),
		['downloads', 'Downloads'], ['settings', 'Settings']
	]);
	const order = $derived([...new Set([...page.data.sectionOrder, ...links.map(([key]) => key)])]);
	const hidden = $derived<string[]>(page.data.hiddenSections);
	const visible = $derived(order.filter(key => !hidden.includes(key) && links.some(([id]) => id === key)));
	const name = (id: string) => links.find(([key]) => key === id)?.[1] ?? id;
	let menu = $state<{x:number; y:number} | null>(null);
	let items = $state<MenuItem[]>([]);
	let moving = $state('');
	let problem = $state('');

	async function save(layout: { hidden?: string[]; order?: string[] }) {
		problem = '';
		try {
			const response = await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type':'application/json' }, body:JSON.stringify({ sectionLinks:true, ...layout }) });
			if (!response.ok) throw Error();
			await invalidateAll();
		} catch { problem = 'Couldn’t save the section layout.'; }
	}
	function move(key: string, other: string) {
		if (!key || !other || key === other) return;
		const keys = order.filter(k => k !== key);
		keys.splice(order.indexOf(other), 0, key);
		void save({ order:keys });
	}
	function options(event: MouseEvent, key?: string) {
		const index = key ? visible.indexOf(key) : -1;
		items = [];
		if (key) {
			if (index > 0) items.push({ label:'Move earlier', run:() => move(key, visible[index - 1]) });
			if (index + 1 < visible.length) items.push({ label:'Move later', run:() => move(key, visible[index + 1]) });
			items.push({ label:'Hide “' + name(key) + '”', run:() => save({ hidden:[...hidden, key] }) });
		}
		if (!key) for (const id of visible) {
			items.push({ label:'Customize ' + name(id), run:() => options(event, id) });
		}
		for (const [id, label] of links) if (hidden.includes(id))
			items.push({ label:'Show “' + label + '”', run:() => save({ hidden:hidden.filter(k => k !== id) }) });
		items.push({ label:'Restore default sections', run:() => save({ order:[], hidden:[] }) });
		menu = menuAt(event, items.length);
	}
</script>
<nav class="sections has-more" class:vertical aria-label="Section shortcuts">
	{#each visible as key (key)}
		<a href={'/' + key} class:here={page.url.pathname.split('/')[1] === key}
			class:side-link={key !== 'browse' && key !== 'settings'}
			aria-current={page.url.pathname.split('/')[1] === key ? 'page' : undefined}
			draggable="true" ondragstart={() => moving = key} ondragend={() => moving = ''}
			ondragover={e => moving && e.preventDefault()} ondrop={e => { e.preventDefault(); move(moving, key); moving = ''; }}
			oncontextmenu={e => options(e, key)}>
			{#if vertical}<TabIcon name={key} />{/if}{name(key)}
		</a>
	{/each}
	<MoreButton variant="inline" label="Section options" onopen={e => options(e)} />
</nav>
{#if problem}<small role="status">{problem}</small>{/if}
{#if menu}<ContextMenu at={menu} {items} close={() => menu = null} />{/if}
<style>
	.sections { display:flex; gap:4px; flex-wrap:wrap; align-items:center; }
	.vertical { flex-direction:column; flex-wrap:nowrap; align-items:stretch; }
	a { display:inline-flex; align-items:center; gap:10px; padding:7px 10px; border-radius:var(--radius-sm); text-decoration:none; color:var(--ink-soft); font-size:.86rem; }
	a:hover { background:var(--hover); } a.here { color:var(--accent); background:var(--accent-bg); }
	@media(min-width:901px) { :global(.beside-nav) .sections:not(.vertical) .side-link { display:none; } }
</style>
