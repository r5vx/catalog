<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { watchableSource } from './watchCheck';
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
		season,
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
		season?: number;
		tmdb?: string;
		onretry?: () => void;
	} = $props();

	/** Sources with a Cloudflare check Catalog can get past automatically (siteRefusals.ts FETCH_VIA_PAGE + CHECK_PAGES). */
	const AUTO_SOLVED = ['Showbox', 'AnimeSuge', 'HiAnime', 'Fanyme', 'KickAssAnime'];

	const ANIME_ONLY = new Set(['HiAnime', 'AllAnime', 'KickAssAnime', 'AniPM', 'Fanyme', 'Animegg', 'AnimeSuge']);

	/** Hide anime-only sources on non-anime titles (unless they actually matched). */
	const applicable = $derived(
		sources.filter((s) => anime || !ANIME_ONLY.has(s.name) || s.state === 'yes' || s.state === 'listed')
	);

	/*
	 * Settings → Playback → "Solve Cloudflare checks automatically". Off: nothing solves Showbox's
	 * check for the person, so on the computer they get a Pass button that shows the check in a
	 * window (passSiteCheck in main.cjs); a phone or TV is told to pass it on the computer.
	 */
	let solver = $state<{ on: boolean; here: boolean } | null>(null);
	let passing = $state('');
	let passFailed = $state('');
	const riveCheck = $derived(applicable.find(s => s.name === 'Rive' && s.state === 'refused' && s.reason !== 'rate limited'));
	let hostTimeoutFor = $state('');
	const riveTimeout = $derived(applicable.some(s => s.name === 'Rive' && s.reason === 'host timed out (522)') ||
		Boolean(riveCheck && hostTimeoutFor === openHref(riveCheck)));
	const anySolvable = $derived(riveCheck || applicable.some((s) => s.state === 'refused' && AUTO_SOLVED.includes(s.name)));
	$effect(() => {
		if (!anySolvable || solver) return;
		fetch('/api/auto-solve')
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => (solver = answer ?? { on: true, here: false }))
			.catch(() => (solver = { on: true, here: false }));
	});

	async function pass(source: string) {
		if (passing) return;
		passing = source;
		passFailed = '';
		const checkedPage = source === 'Rive' && riveCheck ? openHref(riveCheck) : '';
		const answer = await fetch('/api/sources/pass', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ source, title, type: type || (series ? 'tv' : 'movie'), year,
				tmdb: tmdb || riveCheck?.tmdb,
				season: season ?? 1, episode: season === undefined ? 1 : episode })
		})
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		passing = '';
		if (answer?.reason === 'host timed out (522)') hostTimeoutFor = checkedPage;
		else if (answer?.passed) {
			if (checkedPage) hostTimeoutFor = '';
			onretry?.();
		} else passFailed = source;
	}

	const pilotCheck = (s: SourceCheck) => ['AllAnime', 'Movy', 'Vidfast', 'Rive', 'Vixsrc', 'HydraHD', '7Movies'].includes(s.name);
	const listing = (s: SourceCheck) => s.state === 'listed';
	const found = $derived(applicable.some(watchableSource));
	const allDone = $derived(applicable.every((s) => s.state !== 'checking'));
	let showUnavailable = $state(false);
	let pickerOpen = $state(false);
	let pickerUp = $state(false);
	let pickerEl = $state<HTMLDivElement | null>(null);
	let sourceTrigger = $state<HTMLButtonElement | null>(null);
	$effect(() => {
		if (!pickerOpen) return;
		const away = (event: PointerEvent) => {
			if (!pickerEl?.contains(event.target as Node)) pickerOpen = false;
		};
		const key = (event: KeyboardEvent) => {
			if (event.key === 'Escape') pickerOpen = false;
		};
		window.addEventListener('pointerdown', away, true);
		window.addEventListener('keydown', key);
		return () => {
			window.removeEventListener('pointerdown', away, true);
			window.removeEventListener('keydown', key);
		};
	});

	function togglePicker() {
		if (!pickerOpen) {
			const box = sourceTrigger?.getBoundingClientRect();
			if (box) {
				const needed = Math.min(460, window.innerHeight * 0.7);
				const below = window.innerHeight - box.bottom - 16;
				pickerUp = below < needed && box.top - 16 > below;
			}
		}
		pickerOpen = !pickerOpen;
	}

	function failureLabel(source: SourceCheck) {
		if (source.name === 'Rive' && riveTimeout) return 'host timed out (522)';
		if (source.reason === 'video refused') return source.alfaMaintenance
			? 'video refused · Alfa under maintenance' : 'video server refused playback';
		if (source.alfaMaintenance) return 'no playable video · Alfa under maintenance';
		if (source.reason === 'timeout') return 'timed out';
		if (source.reason === 'playlist unavailable') return 'stream failed in Catalog';
		if (source.reason) return source.reason;
		if (source.state === 'unanswered') return 'no answer';
		return source.name === 'Rive' ? 'blocked' : 'refused';
	}

	function sourceTip(source: SourceCheck): string | undefined {
		if (listing(source) && source.name !== 'YouTube') return 'Listed on the site. Catalog has no direct video for this listing.';
		if (source.reason === 'Cloudflare check failed') return 'AllAnime requires a Cloudflare check that Catalog cannot pass automatically';
		if (source.name === 'YouTube') {
			return series ? 'YouTube has a matched upload for one or more episodes' : 'YouTube has a matched upload for this movie';
		}
		if (source.reason === 'video refused') return 'The playlist opened, but the video server refused the first segment (HTTP 401 or 403).';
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
			: applicable.filter((s) => s.state === 'yes' || s.state === 'listed' || s.state === 'refused' || s.state === 'unanswered')
		).slice().sort((a, b) => stateRank(a.state) - stateRank(b.state))
	);
	const hiddenCount = $derived(
		found && allDone ? applicable.filter((s) => s.state === 'no').length : 0
	);
	const availableNow = $derived(visible.filter((s) => s.state === 'yes' || s.state === 'listed'));
	const needsCheck = $derived(visible.filter((s) => s.state === 'refused' || s.state === 'unanswered'));
	const checkingNow = $derived(visible.filter((s) => s.state === 'checking'));
	const unavailableNow = $derived(visible.filter((s) => s.state === 'no'));
	const sourceCount = $derived(applicable.filter((s) => s.state === 'yes' || s.state === 'listed').length);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	function openHref(source: SourceCheck): string {
		const params = new URLSearchParams({ source: source.name, title, type: type || (series ? 'tv' : 'movie') });
		if (year) params.set('year', year);
		if (series && episode > 0) params.set('episode', String(episode));
		if (series && season !== undefined) params.set('season', String(season));
		const id = tmdb || source.tmdb;
		if (id) params.set('tmdb', id);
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

{#snippet sourceRow(source: SourceCheck)}
	{@const failed = source.state === 'refused' || source.state === 'unanswered'}
	{@const canOpen = Boolean(title) && (source.state === 'yes' || source.state === 'listed' || (failed && (source.name === 'HydraHD' || (source.name === 'Rive' && Boolean(tmdb || source.tmdb)))))}
	<li class="source-row {listing(source) ? 'listed' : source.state}" class:clickable={canOpen} title={sourceTip(source)} oncontextmenu={(event) => sourceMenu(event, source)}>
		<a class="src-link" href={canOpen ? openHref(source) : undefined} target={canOpen ? '_blank' : undefined} rel={canOpen ? 'noopener noreferrer' : undefined} onclick={() => { if (canOpen) pickerOpen = false; }}>
			<span class="src-mark" aria-hidden="true">
				{#if source.state === 'checking'}<span class="spin"></span>
				{:else if failed}<span>?</span>
				{:else if listing(source) && source.name === 'YouTube'}<span class="dot"></span>
				{:else if source.state === 'yes'}<span><Icon name="check" size="1em" inline /></span>
				{:else if source.state === 'no'}<span><Icon name="x" size="1em" inline /></span>
				{:else}<span class="dot"></span>{/if}
			</span>
			<span class="src-name">{source.name}</span>
			{#if listing(source) && source.name !== 'YouTube'}<span class="src-tag">Site only</span>{/if}
			{#if failed}<span class="src-why">{failureLabel(source)}</span>{/if}
			{#if canOpen}<span class="src-open" aria-hidden="true"><Icon name="external-link" size="1em" inline /></span>{/if}
		</a>
	</li>
{/snippet}

{#if visible.length || hiddenCount > 0}
	{#if riveTimeout}
		<p class="scope-note">Cloudflare couldn’t reach Rive’s server (522). Try again later.</p>
	{/if}
	{#if applicable.some((s) => s.state === 'refused')}
		{@const refused = applicable.filter((s) => s.state === 'refused')}
		{@const solving = refused.filter((s) => AUTO_SOLVED.includes(s.name))}
		{@const blocks = refused.filter((s) => !AUTO_SOLVED.includes(s.name) && s.name !== 'Rive')}
		{#if riveCheck && !riveTimeout}
			<p class="scope-note pass-row">
				Rive didn’t grant access to Catalog.
				{#if solver?.here}
					<button type="button" class="pass" disabled={Boolean(passing)} onclick={() => pass('Rive')}>{passing === 'Rive' ? 'Waiting for the check…' : 'Open Rive’s check'}</button>
					{#if passFailed === 'Rive'}<span class="pass-failed">Rive didn’t confirm access.</span>{/if}
				{/if}
			</p>
		{/if}
		{#if solving.length}
			{@const names = solving.map((s) => s.name).join(' and ')}
			{#if !solver}
				<p class="scope-note">{names} {solving.length > 1 ? 'have' : 'has'} a Cloudflare security check. Solving automatically…</p>
			{:else if solver.here}
				<p class="scope-note pass-row">
					{names} {solving.length > 1 ? 'have' : 'has'} a Cloudflare security check{solver.on ? " — auto-solve couldn't clear it yet." : '.'}
					{#each solving as source (source.name)}
						<button type="button" class="pass" disabled={Boolean(passing)} onclick={() => pass(source.name)}>{passing === source.name ? 'Waiting for the check…' : `Pass ${source.name}'s check`}</button>
					{/each}
					{#if onretry}<button type="button" class="pass" disabled={Boolean(passing)} onclick={() => onretry?.()}>Try again</button>{/if}
					{#if passFailed === 'Showbox'}<span class="pass-failed">Not passed.</span>{/if}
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
<div class="source-picker" bind:this={pickerEl}>
		<button type="button" class="btn source-trigger" bind:this={sourceTrigger} aria-haspopup="true" aria-expanded={pickerOpen} onclick={togglePicker}>
			<span>Sources</span>
			{#if sourceCount}<span class="src-count">{sourceCount}</span>{/if}
			{#if checkingNow.length && !sourceCount}<span class="spin" aria-hidden="true"></span>{/if}
			<Icon name="chevron-down" size={11} />
		</button>
		{#if pickerOpen}
			<div class="source-panel" class:up={pickerUp} role="group" aria-label="Sources">
				{#if availableNow.length}
					<p class="picker-label">Available now</p>
					<ul class="source-list">{#each availableNow as source (source.name)}{@render sourceRow(source)}{/each}</ul>
				{/if}
				{#if needsCheck.length}
					<p class="picker-label">Check needed</p>
					<ul class="source-list">{#each needsCheck as source (source.name)}{@render sourceRow(source)}{/each}</ul>
				{/if}
				{#if checkingNow.length}
					<p class="picker-label">Checking</p>
					<ul class="source-list">{#each checkingNow as source (source.name)}{@render sourceRow(source)}{/each}</ul>
				{/if}
				{#if unavailableNow.length}
					<p class="picker-label">Unavailable</p>
					<ul class="source-list">{#each unavailableNow as source (source.name)}{@render sourceRow(source)}{/each}</ul>
				{/if}
				{#if hiddenCount > 0}
					<button type="button" class="show-unavailable" onclick={() => (showUnavailable = !showUnavailable)}>
						{showUnavailable ? 'Hide unavailable' : `+${hiddenCount} unavailable`}
					</button>
				{/if}
			</div>
		{/if}
	</div>
{/if}

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.scope-note { margin: 10px 0 0; color: var(--ink-soft); font-size: var(--text-sm); }
	.pass-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	.pass {
		padding: 4px 12px;
		border: 1px solid var(--warn);
		border-radius: 8px;
		background: transparent;
		color: var(--warn);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.pass:hover:not(:disabled) { background: var(--surface); }
	.pass:disabled { opacity: .7; cursor: default; }
	.pass-failed { color: var(--ink-faint); }

	.source-picker { display: inline-block; position: relative; max-width: 100%; margin-top: 10px; }
	.source-trigger { min-height: 36px; gap: 8px; }
	.source-trigger[aria-expanded='true'] { border-color: var(--accent); background: var(--surface-2); }
	.source-trigger > :global(svg) { transition: transform .14s ease; }
	.source-trigger[aria-expanded='true'] > :global(svg) { transform: rotate(180deg); }
	.src-count {
		display: inline-grid;
		place-items: center;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		border-radius: 10px;
		background: var(--accent-bg);
		color: var(--accent);
		font-size: 11px;
		font-weight: 700;
		line-height: 1;
	}

	.source-panel {
		position: absolute;
		left: 0;
		top: calc(100% + 8px);
		z-index: 40;
		width: min(360px, calc(100vw - 32px));
		max-height: min(460px, 70vh);
		overflow-y: auto;
		padding: 8px;
		border: 1px solid var(--rule-firm);
		border-radius: 12px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}
	.source-panel.up { top: auto; bottom: calc(100% + 8px); }
	.picker-label {
		margin: 8px 8px 4px;
		color: var(--ink-faint);
		font-size: 10px;
		line-height: 1.3;
		font-weight: 700;
		letter-spacing: .09em;
		text-transform: uppercase;
	}
	.picker-label:first-child { margin-top: 2px; }
	.source-list { list-style: none; margin: 0 0 4px; padding: 0; }
	.src-link {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 34px;
		padding: 5px 8px;
		border-radius: 8px;
		color: var(--ink);
		text-decoration: none;
		font-size: .84rem;
		line-height: 1.3;
		cursor: default;
	}
	.src-link[href] { cursor: pointer; }
	.src-link[href]:hover, .src-link[href]:focus-visible { background: var(--surface-2); }
	.src-mark { display: grid; place-items: center; flex: none; width: 16px; height: 16px; color: var(--good); font-size: 12px; font-weight: 700; }
	.src-name { font-weight: 550; white-space: nowrap; }
	.src-tag { padding: 1px 5px; border: 1px solid var(--rule); border-radius: 5px; color: var(--ink-faint); font-size: .68rem; font-weight: 600; letter-spacing: .04em; }
	.src-why { flex: 1; min-width: 0; overflow: hidden; color: var(--warn); font-size: .72rem; text-align: right; text-overflow: ellipsis; white-space: nowrap; }
	.src-open { flex: none; margin-left: 3px; color: var(--ink-faint); font-size: .8rem; }
	.listed .src-mark, .no .src-mark { color: var(--ink-faint); }
	.no .src-name { color: var(--ink-faint); }
	.src-count + .spin, .source-trigger .spin { margin-left: 0; }
	.show-unavailable {
		display: block;
		width: 100%;
		margin-top: 4px;
		padding: 8px 8px 4px;
		border: 0;
		border-top: 1px solid var(--rule);
		border-radius: 0;
		background: transparent;
		color: var(--ink-soft);
		font-size: .78rem;
		text-align: left;
		cursor: pointer;
	}
	.show-unavailable:hover { color: var(--ink); }

	.dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--ink-faint); }
	.spin { width: 12px; height: 12px; border: 2px solid var(--accent); border-right-color: transparent; border-radius: 50%; animation: spin .8s linear infinite; }

	@keyframes spin {
		to { transform: rotate(360deg); }
	}
</style>
