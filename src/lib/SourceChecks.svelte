<script lang="ts">
	import type { SourceCheck } from './watchCheck';
	import { ALL_SOURCES } from './sourceList';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';

	/** Each source being looked through for the Watch button, and how it went. */
	let {
		sources,
		anime = true,
		series = false,
		title = '',
		type = '',
		year = '',
		episode = 1,
		tmdb = '',
		onretry
	}: {
		sources: SourceCheck[];
		anime?: boolean;
		series?: boolean;
		title?: string;
		type?: string;
		year?: string;
		episode?: number;
		tmdb?: string;
		onretry?: () => void;
	} = $props();

	/** Sources with a Cloudflare check Catalog can get past (siteRefusals.ts CHECK_PAGES). */
	const AUTO_SOLVED = ['Showbox'];

	const ANIME_ONLY = new Set(['HiAnime', 'AllAnime', 'KickAssAnime', 'AniPM', 'AnimeSuge']);

	/** Hide anime-only sources on non-anime titles (unless they actually matched). */
	const applicable = $derived(
		sources.filter((s) => anime || !ANIME_ONLY.has(s.name) || s.state === 'yes')
	);

	/*
	 * Settings → Playback → "Solve Cloudflare checks automatically". Off: nothing solves Showbox's
	 * check for the person, so on the computer they get a Pass button that shows the check in a
	 * window (passSiteCheck in main.cjs); a phone or TV is told to pass it on the computer.
	 */
	let solver = $state<{ on: boolean; here: boolean } | null>(null);
	let passing = $state(false);
	let passFailed = $state(false);
	const anySolvable = $derived(applicable.some((s) => s.state === 'refused' && AUTO_SOLVED.includes(s.name)));
	$effect(() => {
		if (!anySolvable || solver) return;
		fetch('/api/auto-solve')
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => (solver = answer ?? { on: true, here: false }))
			.catch(() => (solver = { on: true, here: false }));
	});

	async function pass(source: string) {
		if (passing) return;
		passing = true;
		passFailed = false;
		const answer = await fetch('/api/sources/pass', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ source, title, type, year })
		})
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		passing = false;
		if (answer?.passed) onretry?.();
		else passFailed = true;
	}

	const pilotCheck = (s: SourceCheck) => ['Movy', 'Vidfast', 'Rive', 'Vixsrc', '7Movies', 'HiAnime'].includes(s.name);
	const listing = (s: SourceCheck) => s.state === 'listed';
	const found = $derived(applicable.some((source) => source.state === 'yes' || source.state === 'listed'));
	const allDone = $derived(applicable.every((s) => s.state !== 'checking'));
	let showUnavailable = $state(false);

	function sourceTip(source: SourceCheck): string | undefined {
		if (source.name === 'YouTube') {
			return series ? 'YouTube has a matched upload for one or more episodes' : 'YouTube has a matched upload for this movie';
		}
		if (source.state === 'listed') return 'Listed on this source — verified when you press Watch';
		if (series && source.state === 'yes') {
			if (source.pilotListed === false) return 'Available on this source (later episodes)';
			if (pilotCheck(source)) return 'Confirmed available on this source (checked via Episode 1; episode coverage can vary)';
			return 'Confirmed in this source\'s catalog (episode coverage can vary)';
		}
		return undefined;
	}

	const stateRank = (s: SourceCheck['state']) =>
		s === 'yes' ? 0 : s === 'listed' ? 1 : s === 'refused' ? 2 : s === 'checking' ? 3 : 4;
	const visible = $derived(
		(showUnavailable || !found || !allDone
			? applicable.filter((s) => s.state !== 'skipped')
			: applicable.filter((s) => s.state === 'yes' || s.state === 'listed' || s.state === 'refused')
		).slice().sort((a, b) => stateRank(a.state) - stateRank(b.state))
	);
	const hiddenCount = $derived(
		found && allDone ? applicable.filter((s) => s.state === 'no').length : 0
	);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	function openHref(source: SourceCheck): string {
		const params = new URLSearchParams({ source: source.name, title, type: type || (series ? 'tv' : 'movie') });
		if (year) params.set('year', year);
		if (series && episode > 0) params.set('episode', String(episode));
		if (tmdb) params.set('tmdb', tmdb);
		return `/api/sources/open?${params}`;
	}

	function sourceMenu(event: MouseEvent, source: SourceCheck) {
		const info = ALL_SOURCES.find((one) => one.name.toLowerCase() === source.name.toLowerCase());
		if (!info) return;
		const href = title ? openHref(source) : `https://${info.domain}`;
		menuItems = [
			{ label: `Open on ${source.name}`, run: () => window.open(href, '_blank', 'noopener,noreferrer') },
			{ label: 'Copy site link', run: () => void navigator.clipboard.writeText(`https://${info.domain}`).catch(() => {}) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>

{#if visible.length || hiddenCount > 0}
	{#if applicable.some((s) => s.state === 'refused')}
		{@const refused = applicable.filter((s) => s.state === 'refused')}
		{@const solving = refused.filter((s) => AUTO_SOLVED.includes(s.name))}
		{@const blocks = refused.filter((s) => !AUTO_SOLVED.includes(s.name))}
		{#if solving.length}
			{@const names = solving.map((s) => s.name).join(' and ')}
			{#if !solver}
				<p class="scope-note">{names} {solving.length > 1 ? 'have' : 'has'} a Cloudflare security check. Solving automatically…</p>
			{:else if solver.here}
				<p class="scope-note pass-row">
					{names} {solving.length > 1 ? 'have' : 'has'} a Cloudflare security check{solver.on ? " — auto-solve couldn't clear it yet." : '.'}
					{#each solving as source (source.name)}
						<button type="button" class="pass" disabled={passing} onclick={() => pass(source.name)}>{passing ? 'Waiting for the check…' : `Pass ${source.name}'s check`}</button>
					{/each}
					{#if onretry}<button type="button" class="pass" disabled={passing} onclick={() => onretry?.()}>Try again</button>{/if}
					{#if passFailed}<span class="pass-failed">Not passed.</span>{/if}
				</p>
			{:else if solver.on}
				<p class="scope-note">{names} {solving.length > 1 ? 'have' : 'has'} a Cloudflare security check. Solving automatically — or pass it on Catalog on the computer.</p>
			{:else}
				<p class="scope-note">{names} {solving.length > 1 ? 'have' : 'has'} a Cloudflare security check. Pass it on a title page in Catalog on the computer.</p>
			{/if}
		{/if}
		{#if blocks.length}
			<p class="scope-note">{blocks.map((s) => s.name).join(' and ')} {blocks.length > 1 ? 'are' : 'is'} blocking Catalog's lookups right now.</p>
		{/if}
	{/if}
	<ul class="source-checks" aria-label="Sources">
		{#each visible as source (source.name)}
			{@const canOpen = Boolean(title) && (source.state === 'yes' || source.state === 'listed')}
			<li title={canOpen ? `Open on ${source.name}` : sourceTip(source)} class={listing(source) ? 'listed' : source.state} class:quiet={found && source.state === 'checking'} class:clickable={canOpen} oncontextmenu={(event) => sourceMenu(event, source)}>
				{#if canOpen}
					<a class="src-link" href={openHref(source)} target="_blank" rel="noopener noreferrer">
						{#if listing(source)}
							<span class="dot" aria-hidden="true"></span>
						{:else}
							<span aria-hidden="true">✓</span>
						{/if}
						{source.name}
					</a>
				{:else}
					{#if source.state === 'checking'}
						<span class="spin" aria-hidden="true"></span>
					{:else if source.state === 'refused'}
						<span aria-hidden="true">?</span>
					{:else if listing(source)}
						<span class="dot" aria-hidden="true"></span>
					{:else}
						<span aria-hidden="true">{source.state === 'yes' ? '✓' : '✕'}</span>
					{/if}
					{source.name}{source.state === 'refused' ? ' · refused' : ''}
				{/if}
			</li>
		{/each}
		{#if hiddenCount > 0}
			<li class="toggle-wrap">
				<button type="button" class="toggle-unavail" onclick={() => (showUnavailable = !showUnavailable)}>
					{showUnavailable ? 'Hide unavailable' : `+${hiddenCount} unavailable`}
				</button>
			</li>
		{/if}
	</ul>
{/if}

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.scope-note { margin: 10px 0 0; color: var(--ink-muted); font-size: .85rem; }
	.pass-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.pass {
		padding: 4px 12px;
		border: 1px solid var(--warn);
		border-radius: 999px;
		background: transparent;
		color: var(--warn);
		font-size: .82rem;
		cursor: pointer;
	}
	.pass:hover:not(:disabled) { background: var(--surface); }
	.pass:disabled { opacity: .7; cursor: default; }
	.pass-failed { color: var(--ink-faint); }
	.source-checks {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		max-width: 660px;
		margin: 10px 0 0;
		padding: 0;
		list-style: none;
		font-size: 0.88rem;
		font-weight: 500;
	}

	.source-checks li {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 5px 12px;
		border: 1px solid var(--rule-firm);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink);
		transition: border-color 0.3s, background 0.3s, color 0.3s, opacity 0.3s;
	}

	.source-checks .yes {
		border-color: var(--good);
		background: var(--good-bg);
		color: var(--good);
	}

	.source-checks .no {
		color: var(--ink-faint);
		border-color: var(--rule);
		background: transparent;
		text-decoration: line-through;
	}

	/* The site answered with Cloudflare's check instead: not known either way. */
	.source-checks .refused {
		color: var(--warn);
		border-color: var(--warn);
		border-style: dashed;
		background: transparent;
	}

	/* Still looking, but another source has it already. */
	.source-checks .quiet {
		color: var(--ink-faint);
		border-style: dashed;
		border-color: var(--rule);
		background: transparent;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--ink-faint);
	}

	.spin {
		width: 12px;
		height: 12px;
		border: 2px solid var(--accent);
		border-right-color: transparent;
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}

	.source-checks li.clickable { padding: 0; }
	.src-link {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 10px;
		color: inherit;
		text-decoration: none;
		border-radius: inherit;
	}
	.src-link:hover { filter: brightness(1.15); }
	.toggle-wrap {
		border: none !important;
		background: transparent !important;
		padding: 0 !important;
	}

	.toggle-unavail {
		padding: 4px 10px;
		border: 1px dashed var(--rule);
		border-radius: 999px;
		background: transparent;
		color: var(--ink-faint);
		font-size: 0.78rem;
		cursor: pointer;
	}

	.toggle-unavail:hover {
		color: var(--ink);
		border-color: var(--rule-firm);
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
