<script lang="ts">
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { clock } from '$lib/dates';
	type Result = { id: string; name: string; status: string; level?: 'ok' | 'warn' | 'bad'; detail?: string; code: number; ms: number };
	let results = $state<Result[]>([]);
	let at = $state(0);
	let busy = $state(false);
	let problem = $state('');
	let menuAtPoint = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);
	let broken = $derived(results.filter((r) => r.level === 'bad'));
	let warned = $derived(results.filter((r) => r.level === 'warn'));
	async function check() {
		if (busy) return;
		busy = true;
		problem = '';
		try {
			const response = await fetch('/api/online/source-health', { method: 'POST' });
			if (!response.ok) throw Error();
			const data = await response.json();
			results = data.results;
			at = data.at;
		} catch { problem = 'Could not check sources. Make sure this profile still has owner access.'; }
		finally { busy = false; }
	}
	function checkMenu(event: MouseEvent) {
		menuItems = [{ label: 'Re-check sources', run: () => void check() }];
		menuAtPoint = menuAt(event, menuItems.length);
	}
</script>
<section>
	<h2>Source health</h2>
	<p>Tests each source's live API or site from this computer, flagging downed, TLS-broken, parked/hijacked, and Cloudflare-blocked domains.</p>
	<button class="btn" onclick={check} oncontextmenu={checkMenu} disabled={busy}>{busy ? 'Checking sources…' : 'Check sources'}</button>
	<div role="status">{problem || (at ? `Last checked ${clock(at)}` : '')}</div>
	{#if results.length}
		{#if broken.length || warned.length}
			<div class="summary" class:bad={broken.length > 0}>
				{#if broken.length}<strong>{broken.length} broken/unreachable:</strong> {broken.map((r) => `${r.name} (${r.status})`).join(', ')}.{/if}
				{#if warned.length}<span>{broken.length ? ' · ' : ''}{warned.length} limited/challenge: {warned.map((r) => r.name).join(', ')}.</span>{/if}
			</div>
		{:else}
			<div class="summary ok">All {results.length} sources healthy.</div>
		{/if}
		<table><thead><tr><th>Source</th><th>Status</th><th>Details</th><th>Time</th></tr></thead><tbody>
		{#each results as item (item.id)}
			<tr>
				<th scope="row">{item.name}</th>
				<td><span class="pill {item.level ?? 'ok'}">{item.status}{item.code ? ` (${item.code})` : ''}</span></td>
				<td class="detail">{item.detail ?? ''}</td>
				<td>{item.ms} ms</td>
			</tr>
		{/each}
		</tbody></table>
	{/if}
</section>
{#if menuAtPoint}<ContextMenu at={menuAtPoint} items={menuItems} close={() => (menuAtPoint = null)} />{/if}
<style>
	section { margin-block: 1.5rem; }
	p, [role="status"] { color: var(--ink-soft); margin-block: .65rem; }
	.summary { padding: .6rem .8rem; border-radius: 8px; margin-bottom: .75rem; font-size: var(--text-sm); background: color-mix(in srgb, var(--warn, #e6a23c) 12%, transparent); border: 1px solid color-mix(in srgb, var(--warn, #e6a23c) 35%, transparent); }
	.summary.bad { background: color-mix(in srgb, var(--danger) 12%, transparent); border-color: color-mix(in srgb, var(--danger) 40%, transparent); }
	.summary.ok { background: color-mix(in srgb, var(--good) 12%, transparent); border-color: color-mix(in srgb, var(--good) 35%, transparent); }
	table { width:100%; border-collapse: collapse; }
	th, td { text-align: start; padding: .45rem .3rem; border-bottom: 1px solid var(--rule); font-size: var(--text-md); }
	.detail { color: var(--ink-soft); font-size: var(--text-sm); }
	.pill { display: inline-block; padding: .12rem .48rem; border-radius: 999px; font-size: var(--text-xs); font-weight: 600; }
	.pill.ok { background: color-mix(in srgb, var(--good) 18%, transparent); color: var(--good); }
	.pill.warn { background: color-mix(in srgb, var(--warn) 18%, transparent); color: var(--warn); }
	.pill.bad { background: color-mix(in srgb, var(--danger) 20%, transparent); color: var(--danger); }
</style>
