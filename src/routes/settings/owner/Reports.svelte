<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { settingsCache } from '$lib/settingsCache';
	import { clock, dayAndTime } from '$lib/dates';

	/*
	 * Problem reports Catalogs sent by themselves (stops to load, errors, subtitles that didn't
	 * match), newest first; the ones not looked through yet on top.
	 */
	type Report = { id: number; houseName: string; kind: string; title: string; body: string; created: number; reviewed?: boolean };

	let { onCount }: { onCount?: (unreviewed: number) => void } = $props();

	let reports = $state<Report[]>((settingsCache.ownerReports?.reports as Report[]) ?? []);
	let problem = $state('');
	let lookedAt = $state(settingsCache.ownerReports?.lookedAt ?? 0);
	let looking = $state(false);
	let open = $state<number | null>(null);
	let openBody = $state('');

	const kindName: Record<string, string> = { stop: 'Stopped to load', subtitles: "Subtitles didn't match", error: 'Error', feedback: 'Feedback' };

	async function load(silent = false) {
		if (!silent) looking = true;
		const answer = await fetch('/api/online/reports')
			.then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => null) }))
			.catch(() => null);
		looking = false;
		problem = answer?.ok ? '' : (answer?.data?.error ?? "The reports couldn't be read");
		if (answer?.ok) {
			reports = answer.data.reports ?? [];
			lookedAt = Date.now();
			settingsCache.ownerReports = { reports, lookedAt };
		}
	}

	/** Counts report-body requests, so an answer for one opened before it isn't shown under another. */
	let bodyAsk = 0;

	async function toggle(report: Report) {
		const asked = ++bodyAsk;
		if (open === report.id) {
			open = null;
			return;
		}
		open = report.id;
		openBody = 'Loading…';
		const full = await fetch(`/api/online/reports?id=${report.id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (asked !== bodyAsk || open !== report.id) return;
		let text = full?.body ?? report.body;
		try {
			text = JSON.stringify(JSON.parse(text), null, 2);
		} catch {}
		openBody = text;
	}

	async function markReviewed(list: Report[], reviewed: boolean) {
		const ids = list.map((r) => r.id);
		reports = reports.map((r) => (ids.includes(r.id) ? { ...r, reviewed } : r));
		await fetch('/api/online/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, reviewed }) }).catch(() => null);
	}

	async function remove(report: Report) {
		await fetch(`/api/online/reports?id=${report.id}`, { method: 'DELETE' }).catch(() => null);
		reports = reports.filter((r) => r.id !== report.id);
		if (open === report.id) open = null;
	}

	async function forgetOwnerKey() {
		const response = await fetch('/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'owner', key: '' }) });
		if (response.ok) await goto('/settings', { invalidateAll: true });
	}

	const waiting = $derived(reports.filter((r) => !r.reviewed));
	const done = $derived(reports.filter((r) => r.reviewed));
	$effect(() => onCount?.(waiting.length));

	onMount(() => void load(Boolean(settingsCache.ownerReports)));
</script>

<section class="reports">
	<h2>Problem reports</h2>
	<div class="bar">
		<button type="button" class="btn" onclick={() => void load(false)} disabled={looking}>{looking ? 'Looking…' : 'Look again'}</button>
		{#if waiting.length}<button type="button" class="btn" onclick={() => markReviewed(waiting, true)}>Mark all reviewed</button>{/if}
		{#if lookedAt && !looking}<span class="faint small">Looked at {clock(lookedAt)}</span>{/if}
	</div>
	{#if problem}<p class="msg bad">{problem}</p>{/if}
	{#if !reports.length && !problem && !looking}<p class="faint">No reports.</p>{/if}

	{#snippet row(report: Report)}
		<li class:reviewed={report.reviewed}>
			<button type="button" class="head" onclick={() => toggle(report)} aria-expanded={open === report.id}>
				<span class="num tabular">#{report.id}</span>
				<span class="what">
					<strong>{report.title || 'A video'}</strong>
					<span class="faint small">{kindName[report.kind] ?? report.kind} · {report.houseName || 'a computer'} · {dayAndTime(report.created)}</span>
				</span>
			</button>
			<span class="actions">
				<button type="button" class="link" onclick={() => markReviewed([report], !report.reviewed)}>{report.reviewed ? 'Not reviewed' : 'Reviewed'}</button>
				<button type="button" class="link" onclick={() => remove(report)}>Delete</button>
			</span>
			{#if open === report.id}<pre>{openBody}</pre>{/if}
		</li>
	{/snippet}

	{#if waiting.length}
		<ul>{#each waiting as report (report.id)}{@render row(report)}{/each}</ul>
	{/if}
	{#if done.length}
		<h3 class="faint small">Reviewed</h3>
		<ul>{#each done as report (report.id)}{@render row(report)}{/each}</ul>
	{/if}

	<p class="faint small">Stops of 4 seconds or more are sent. Shorter ones stay in that computer's stop log (Settings → Playback).</p>
	<div class="bar">
		<button type="button" class="link quiet" onclick={forgetOwnerKey}>Forget the owner's key on this computer</button>
	</div>
</section>

<style>
	.reports {
		display: grid;
		gap: 0.75rem;
	}

	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 0.65rem;
		align-items: center;
	}

	h3 {
		margin: 0.5rem 0 0;
		font-weight: 500;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		padding: 10px 14px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	li.reviewed {
		opacity: 0.6;
	}

	.head {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		border: 0;
		background: none;
		padding: 0;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.num {
		min-width: 2.6rem;
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}

	.what {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.what strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.actions {
		display: flex;
		gap: 12px;
	}

	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--accent);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.link.quiet {
		color: var(--ink-faint);
	}

	pre {
		flex-basis: 100%;
		margin: 0;
		max-height: 24rem;
		overflow: auto;
		padding: 10px;
		border-radius: 8px;
		background: var(--sunk);
		font-size: var(--text-xs);
		white-space: pre-wrap;
		word-break: break-word;
	}
</style>
