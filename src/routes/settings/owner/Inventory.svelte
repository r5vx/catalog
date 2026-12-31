<script lang="ts">
	import { onMount } from 'svelte';
	import { settingsCache } from '$lib/settingsCache';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { clock } from '$lib/dates';

	/*
	 * Inventory (src/lib/server/inventory.ts): every TMDB film and show, most popular first, checked
	 * on each source. What each source was found to have, Catalog's total (on any source), each
	 * source's own whole list where it publishes one, any past day, and the titles themselves.
	 */
	type Lane = { name: string; asked: number; has: number; perHour: number | null; limitedUntil?: number | null; restingUntil: number | null; makingList: boolean; problem: string; done: boolean };
	type Status = { running: boolean; stopping: boolean; scope: 'top' | 'all'; on: string | null; note: string; error: string; detailsLeft: number | null; lanes: Lane[] };
	type SourceCount = { source: string; has: number; asked: number | null; films: number; shows: number; listed?: number; problem: string };
	type Report = {
		day: string;
		firstDay: string | null;
		exportDay: string | null;
		titles: { listed: number; ranked: number; lookedUp: number; films: number; shows: number; eligible?: number; eligibleAnime?: number; eligibleAnimeTv?: number };
		sources: SourceCount[];
		/** Sources gone through by their own whole list: every title is covered, though few were asked about. */
		coversAll?: string[];
		bands: { from: number; to: number | null; asked: number; has: number }[];
		extras: { source: string; count: number }[];
		sizes: { source: string; what: string; n: number }[];
		counting?: boolean;
	};
	type Row = { kind: string; id: number; title: string; year: string; votes: number; rank: number | null; sources: string; firstSeen: string | null; lastSeen: string | null };
	type MissingRow = { kind: string; id: number; title: string; year: string; votes: number; rank: number; checkedCount: number; checkedSources: string };

	const today = () => new Date().toLocaleDateString('en-CA');
	const nf = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-US');
	const pct = (part: number, whole: number | null | undefined) => (whole ? `${((100 * part) / whole).toFixed(part / whole < 0.1 ? 1 : 0)}%` : '');

	const initialStatus = settingsCache.inventoryStatus as Status | null;
	const initialDay = today();
	let status = $state<Status | null>(initialStatus);
	let report = $state<Report | null>(
		settingsCache.inventoryReport?.day === initialDay ? (settingsCache.inventoryReport.data as Report) : null
	);
	let scope = $state<'top' | 'all'>(initialStatus?.scope === 'all' || initialStatus?.on === 'all' ? 'all' : 'top');
	/** The person picked the scope while the scan is stopped; the 3 s status poll must not put the saved one back. */
	let scopeTouched = $state(false);
	let day = $state(initialDay);
	let view = $state<'sources' | 'titles' | 'missing'>('sources');
	let problem = $state('');
	let reportAsked = 0;
	let statusAsked = 0;
	let reportTimer: ReturnType<typeof setTimeout> | undefined;

	async function loadStatus() {
		const asked = ++statusAsked;
		const answer = await fetch('/api/owner/inventory?view=status').then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (!answer || asked !== statusAsked) return;
		status = answer;
		settingsCache.inventoryStatus = answer;
		// (While stopped the server still knows the scope last picked, even before a scan starts;
		// once the person picks one here while it's stopped, leave their pick alone.)
		if (!scopeTouched || answer.running) scope = answer.scope === 'all' ? 'all' : 'top';
	}

	async function loadReport() {
		const asked = ++reportAsked;
		const wantedDay = day;
		const answer = await fetch(`/api/owner/inventory?view=report&day=${encodeURIComponent(wantedDay)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		// (A slower answer for another day must not overwrite the day picked since.)
		if (asked !== reportAsked) return;
		if (answer) {
			report = answer;
			settingsCache.inventoryReport = { day: wantedDay, data: answer };
			problem = '';
			// Counting for the first time (it takes ~30 s once): look again in a few seconds.
			clearTimeout(reportTimer);
			if (answer.counting) reportTimer = setTimeout(() => { if (asked === reportAsked) void loadReport(); }, 4000);
		} else if (!report) problem = "The inventory couldn't be read.";
	}

	async function act(action: 'start' | 'stop') {
		if (status) {
			status = action === 'start'
				? { ...status, running: true, stopping: false, scope, note: 'Starting…' }
				: { ...status, stopping: true };
		}
		const answer = await fetch('/api/owner/inventory', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action, scope })
		}).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		statusAsked++;
		if (answer) {
			status = answer;
			settingsCache.inventoryStatus = answer;
		} else void loadStatus();
	}

	/** Sources sent to be checked again (their check was fixed), by name. */
	let rechecking = $state<Record<string, number>>({});
	async function recheck(source: string) {
		const answer = await fetch('/api/owner/inventory', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'recheck', source })
		}).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (answer) rechecking = { ...rechecking, [source]: answer.rechecking ?? 0 };
	}

	onMount(() => {
		void loadStatus();
		void loadReport();
		const fast = setInterval(() => void loadStatus(), 3000);
		const slow = setInterval(() => {
			if (status?.running && day === today()) void loadReport();
		}, 20_000);
		return () => {
			clearInterval(fast);
			clearInterval(slow);
			clearTimeout(reportTimer);
			clearTimeout(searchTimer);
			clearTimeout(missingSearchTimer);
		};
	});

	/* ------------------------------------------------------------ the numbers */

	const catalog = $derived(report?.sources.find((s) => s.source === 'Any source'));
	const sources = $derived(report?.sources.filter((s) => s.source !== 'Any source') ?? []);
	const isToday = $derived(day === today());
	/** How many titles the check goes through: the 200,000 most popular, or everything TMDB lists. */
	const scopeTotal = $derived(scope === 'all' ? (report?.titles.ranked ?? 0) : Math.min(200_000, report?.titles.ranked || 200_000));
	const checked = $derived(catalog?.asked ?? 0);

	/** A source's own whole list (films and shows; for an anime site its entries, each season apart), where it publishes one. */
	function wholeList(source: string): number | null {
		const parts = (report?.sizes ?? []).filter((s) => s.source === source && (s.what === 'movies' || s.what === 'shows' || s.what === 'entries'));
		return parts.length ? parts.reduce((a, s) => a + s.n, 0) : null;
	}
	function eligibleLabel(source: string, asked: number | null): string {
		const t = report?.titles;
		if (!t) return '';
		if (source === 'HiAnime' || source === 'KickAssAnime' || source === 'AniPM' || source === 'AniDream' || source === 'Fanyme' || source === 'Animegg' || source === 'AnimeSuge') {
			const denom = Math.max(t.eligibleAnime ?? 0, asked ?? 0);
			return denom ? `of ${nf(denom)} anime` : '';
		}
		const denom = Math.max(t.eligible ?? 0, asked ?? 0);
		return denom ? `of ${nf(denom)} released` : '';
	}
	const lane = (source: string) => status?.lanes.find((l) => l.name === source);
	function stateOf(source: SourceCount): string {
		const l = lane(source.source);
		if (status?.running && l) {
			if (l.makingList) return 'Getting its list ready';
			if (l.limitedUntil) return `Rate limited, trying again at ${clock(l.limitedUntil)}`;
			if (l.restingUntil) return `Not answering, trying again at ${clock(l.restingUntil)}`;
			if (l.done) return 'Up to date';
			return l.perHour ? `${nf(l.perHour)} an hour` : l.asked > 0 ? `Checking (${nf(l.asked)})` : 'Checking';
		}
		return source.problem && isToday ? 'Not answering lately' : '';
	}
	const runningLine = $derived.by(() => {
		if (!status?.running) return '';
		if (status.stopping) return 'Stopping…';
		if (status.note) return status.note;
		const details = lane('details');
		if (details?.perHour) return `About ${nf(details.perHour)} titles an hour`;
		if (details?.done) return 'Checking the sources';
		return details?.asked ? `${nf(details.asked)} titles looked up so far` : 'Starting';
	});

	/* ------------------------------------------------------------ titles */

	let listSource = $state('any');
	let listKind = $state('');
	const KINDS = [{ value: '', label: 'Movies and shows' }, { value: 'movie', label: 'Movies' }, { value: 'tv', label: 'Shows' }];
	let listSearch = $state('');
	let offset = $state(0);
	let rows = $state<Row[]>([]);
	let total = $state(0);
	let listing = $state(false);
	let listAsked = 0;

	async function loadList() {
		const asked = ++listAsked;
		listing = true;
		const query = new URLSearchParams({ view: 'list', source: listSource, day, kind: listKind, search: listSearch, offset: String(offset) });
		const answer = await fetch(`/api/owner/inventory?${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (asked !== listAsked) return;
		listing = false;
		rows = answer?.rows ?? [];
		total = answer?.total ?? 0;
	}

	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (view !== 'titles') return;
		void listSource;
		void listKind;
		void day;
		void offset;
		const typed = listSearch;
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => void loadList(), typed ? 300 : 0);
	});

	function showTitles(source: string) {
		listSource = source;
		offset = 0;
		view = 'titles';
	}

	const csvHref = $derived(`/api/owner/inventory?${new URLSearchParams({ view: 'csv', source: listSource, day, kind: listKind, search: listSearch })}`);

	/* ------------------------------------------------------------ missing */

	let missingRank = $state(1000);
	let missingChecked = $state<'major' | 'any'>('major');
	let missingKind = $state('');
	let missingSearch = $state('');
	let missingOffset = $state(0);
	let missingRows = $state<MissingRow[]>([]);
	let missingTotal = $state(0);
	let missingLoading = $state(false);
	let missingAsked = 0;

	async function loadMissing() {
		const asked = ++missingAsked;
		missingLoading = true;
		const query = new URLSearchParams({
			view: 'missing',
			maxRank: String(missingRank),
			checked: missingChecked,
			kind: missingKind,
			search: missingSearch,
			offset: String(missingOffset)
		});
		const answer = await fetch(`/api/owner/inventory?${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (asked !== missingAsked) return;
		missingLoading = false;
		missingRows = answer?.rows ?? [];
		missingTotal = answer?.total ?? 0;
	}

	let missingSearchTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (view !== 'missing') return;
		void missingRank;
		void missingChecked;
		void missingKind;
		void missingOffset;
		const typed = missingSearch;
		clearTimeout(missingSearchTimer);
		missingSearchTimer = setTimeout(() => void loadMissing(), typed ? 300 : 0);
	});

	const missingCsvHref = $derived(
		`/api/owner/inventory?${new URLSearchParams({ view: 'missing-csv', maxRank: String(missingRank), checked: missingChecked, kind: missingKind, search: missingSearch })}`
	);
</script>

<section class="inventory">
	<h2>Inventory</h2>
	<p class="faint small">
		Each movie and show on TMDB is looked for on every source, most popular first. "Found" is what's been found so far: it grows as the check goes further down the list.
	</p>

	<div class="tiles">
		<div class="tile">
			<span class="tile-name">Catalog has</span>
			<strong class="tile-number">{report ? nf(catalog?.has) : '—'}</strong>
			<span class="faint small">{report ? `${nf(catalog?.films)} movies · ${nf(catalog?.shows)} shows${isToday ? '' : ` on ${day}`}` : 'Loading…'}</span>
		</div>
		<div class="tile">
			<span class="tile-name">TMDB titles checked</span>
			<strong class="tile-number">{report ? nf(scope === 'top' ? Math.min(checked, scopeTotal) : checked) : '—'}</strong>
			<span class="faint small">{report ? `of ${nf(scopeTotal)}${scope === 'top' ? ' most popular' : ''}` : 'Loading…'}</span>
			<div class="meter" aria-hidden="true"><div style:width={`${scopeTotal && report ? Math.min(100, (100 * checked) / scopeTotal) : 0}%`}></div></div>
		</div>
		<div class="tile">
			<span class="tile-name">The check</span>
			<strong class="tile-state" class:on={status?.running}>{status?.running ? 'Running' : 'Stopped'}</strong>
			<div class="controls">
				<SelectMenu
					ariaLabel="Which titles"
					value={scope}
					disabled={status?.running}
					options={[{ value: 'top', label: '200,000 most popular' }, { value: 'all', label: 'Every TMDB title' }]}
					onchange={(next) => {
						scope = next as typeof scope;
						scopeTouched = true;
					}}
				/>
				{#if status?.running}
					<button type="button" class="btn" onclick={() => act('stop')} disabled={status.stopping}>Stop</button>
				{:else}
					<button type="button" class="btn btn-primary" onclick={() => act('start')}>{checked ? 'Carry on' : 'Start'}</button>
				{/if}
			</div>
			<span class="faint small">{runningLine || 'Runs while Catalog is open'}</span>
		</div>
	</div>
	{#if status?.error}<p class="msg bad">{status.error}</p>{/if}
	{#if problem}<p class="msg bad">{problem}</p>{/if}

	<div class="views" role="tablist" aria-label="Inventory view">
		<button type="button" role="tab" aria-selected={view === 'sources'} class:active={view === 'sources'} onclick={() => (view = 'sources')}>By source</button>
		<button type="button" role="tab" aria-selected={view === 'titles'} class:active={view === 'titles'} onclick={() => (view = 'titles')}>Titles</button>
		<button type="button" role="tab" aria-selected={view === 'missing'} class:active={view === 'missing'} onclick={() => (view = 'missing')}>Missing</button>
		<span class="day">
			<span class="faint small">Counts on</span>
			<input type="date" bind:value={day} max={today()} min={report?.firstDay ?? undefined} onchange={() => { offset = 0; void loadReport(); }} aria-label="Day" />
			{#if !isToday}<button type="button" class="link" onclick={() => { day = today(); offset = 0; void loadReport(); }}>Today</button>{/if}
		</span>
	</div>

	{#if view === 'sources'}
		<div class="table-wrap">
		<table>
			<thead>
				<tr>
					<th>Source</th>
					<th class="num" title="TMDB titles found on this source so far">Found</th>
					<th class="num" title="TMDB titles looked for on this source so far">Looked for</th>
					<th class="num" title="Everything the source lists, where it publishes a list">Its whole list</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each sources as s (s.source)}
					{@const whole = wholeList(s.source)}
					<tr>
						<td><button type="button" class="link" onclick={() => showTitles(s.source)}>{s.source}</button></td>
						<td class="num">
							<strong>{nf(s.has)}</strong>
							<span class="faint small sub">{nf(s.films)} movies · {nf(s.shows)} shows</span>
							{#if s.listed}<span class="faint small sub" title="On {s.source}, but only copy-protected, which Catalog can't play">+{nf(s.listed)} protected</span>{/if}
						</td>
						<td class="num">
							{#if report?.coversAll?.includes(s.source)}
								All<span class="faint small sub">through its own list</span>
							{:else}
								{s.asked === null ? '' : nf(s.asked)}
								{#if isToday && s.asked !== null && eligibleLabel(s.source, s.asked)}<span class="faint small sub">{eligibleLabel(s.source, s.asked)}</span>{/if}
							{/if}
						</td>
						<td class="num">
							{#if whole}{nf(whole)}<span class="faint small sub">{pct(s.has + (s.listed ?? 0), whole)} {report?.coversAll?.includes(s.source) ? 'of it is on TMDB' : 'found so far'}</span>{:else}<span class="faint">—</span>{/if}
						</td>
						<td class="faint small state">
							{stateOf(s)}
							{#if isToday && s.asked}
								<span class="again">
									{#if rechecking[s.source] !== undefined}{nf(rechecking[s.source])} to check again{:else}<button type="button" class="link small" title="Ask this source about every title again (after its check was fixed). Nothing else is redone." onclick={() => recheck(s.source)}>Check again</button>{/if}
								</span>
							{/if}
						</td>
					</tr>
				{:else}
					<tr><td colspan="5" class="faint">{report?.counting ? 'Counting…' : report ? 'Nothing checked yet.' : 'Loading…'}</td></tr>
				{/each}
			</tbody>
		</table>
		</div>
		<p class="faint small">
			Showbox, 7Movies, Movy, Vidfast, Rive, Vixsrc and HydraHD are checked through Catalog's own desktop session at a slower pace so they don't get in the way of playback.
		</p>

		{#if report?.bands.length}
			<details>
				<summary>How much Catalog has, by how popular</summary>
				<ul class="plain">
					{#each report.bands as band (band.from)}
						<li>Titles {nf(band.from)}–{band.to === null ? 'end' : nf(band.to)}: <strong>{pct(band.has, band.asked)}</strong> <span class="faint">({nf(band.has)} of {nf(band.asked)} checked)</span></li>
					{/each}
				</ul>
			</details>
		{/if}

		{#if report?.extras.length || report?.sizes.some((s) => s.source === 'Manga & Webtoons' || s.source === 'Atsumaru')}
			{@const mangaTotal = report?.sizes.find((s) => s.source === 'Manga & Webtoons' && s.what === 'total')?.n ?? 0}
			{@const mangaOnly = report?.sizes.find((s) => s.source === 'Manga & Webtoons' && s.what === 'manga')?.n ?? 0}
			{@const webtoonOnly = report?.sizes.find((s) => s.source === 'Manga & Webtoons' && s.what === 'webtoons')?.n ?? 0}
			{@const atsuTitles = report?.sizes.find((s) => s.source === 'Atsumaru' && s.what === 'titles')?.n ?? 0}
			<h3>Live TV, replays &amp; Manga &amp; Webtoons</h3>
			<ul class="plain">
				{#if mangaTotal}
					<li>Manga &amp; Webtoons: <strong>{nf(mangaTotal)}</strong> ({nf(mangaOnly)} manga · {nf(webtoonOnly)} webtoons &amp; manhua · via Weeb Central, Atsumaru, MangaDot, Toonkotsu, MangaDex{#if atsuTitles}&nbsp;· Atsumaru index: {nf(atsuTitles)}{/if})</li>
				{/if}
				{#each report?.extras ?? [] as extra (extra.source)}<li>{extra.source}s: <strong>{nf(extra.count)}</strong></li>{/each}
			</ul>
		{/if}
		{#if report}
			<p class="faint small">TMDB list of {report.exportDay ?? '—'}: {nf(report.titles.films)} movies and {nf(report.titles.shows)} shows in all.</p>
		{/if}
	{:else if view === 'titles'}
		<div class="filters">
			<SelectMenu
				ariaLabel="Source"
				value={listSource}
				options={[{ value: 'any', label: 'Everything Catalog has' }, ...sources.map((s) => ({ value: s.source, label: s.source, plain: true }))]}
				onchange={(next) => {
					listSource = next;
					offset = 0;
				}}
			/>
			<SelectMenu
				ariaLabel="Movies or shows"
				value={listKind}
				options={KINDS}
				onchange={(next) => {
					listKind = next;
					offset = 0;
				}}
			/>
			<input type="search" placeholder="Title" bind:value={listSearch} oninput={() => (offset = 0)} aria-label="Search titles" />
			<a class="btn" href={csvHref} download>Download CSV</a>
		</div>
		<p class="faint small">{listing ? 'Looking…' : `${nf(total)} titles${total > 100 ? `, ${nf(offset + 1)}–${nf(Math.min(offset + 100, total))} shown` : ''}`}</p>
		{#if rows.length}
			<table>
				<thead><tr><th>Title</th><th>Year</th><th>On</th><th>Found</th></tr></thead>
				<tbody>
					{#each rows as row (row.kind + row.id)}
						<tr>
							<td>
								<a class="title-link" href="/title/tmdb/{row.kind === 'movie' ? 'movie' : 'tv'}%3A{row.id}">{row.title || `TMDB ${row.id}`}</a>
								{#if row.kind === 'tv'}<span class="faint small"> show</span>{/if}
							</td>
							<td class="tabular">{row.year}</td>
							<td class="small">{row.sources}</td>
							<td class="faint small tabular">{row.firstSeen ?? ''}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			<div class="filters">
				<button type="button" class="btn" disabled={offset === 0} onclick={() => (offset = Math.max(0, offset - 100))}>Previous</button>
				<button type="button" class="btn" disabled={offset + 100 >= total} onclick={() => (offset += 100)}>Next</button>
			</div>
		{/if}
	{:else}
		<div class="filters">
			<SelectMenu
				ariaLabel="Popularity range"
				value={String(missingRank)}
				options={[300, 500, 1000, 5000, 10_000, 50_000, 200_000].map((top) => ({ value: String(top), label: `Top ${nf(top)}` }))}
				onchange={(next) => {
					missingRank = Number(next);
					missingOffset = 0;
				}}
			/>
			<SelectMenu
				ariaLabel="How thoroughly checked"
				value={missingChecked}
				options={[{ value: 'major', label: 'Checked by all 5 major sources' }, { value: 'any', label: 'Checked by any source' }]}
				onchange={(next) => {
					missingChecked = next as typeof missingChecked;
					missingOffset = 0;
				}}
			/>
			<SelectMenu
				ariaLabel="Movies or shows"
				value={missingKind}
				options={KINDS}
				onchange={(next) => {
					missingKind = next;
					missingOffset = 0;
				}}
			/>
			<input type="search" placeholder="Title" bind:value={missingSearch} oninput={() => (missingOffset = 0)} aria-label="Search missing titles" />
			<a class="btn" href={missingCsvHref} download>Download CSV</a>
		</div>
		<p class="faint small">
			{#if missingLoading}
				Looking…
			{:else}
				{nf(missingTotal)} missing in the top {nf(missingRank)}{missingTotal > 100 ? `, ${nf(missingOffset + 1)}-${nf(Math.min(missingOffset + 100, missingTotal))} shown` : ''}
				{missingChecked === 'major' ? ' (checked on Showbox, 7Movies, Movy, Vidfast and Vixsrc)' : ' (includes titles slower sources have not reached yet)'}
				{#if !isToday}<span class="faint"> (as things stand now, not on {day})</span>{/if}
			{/if}
		</p>
		{#if missingRows.length}
			<table>
				<thead><tr><th>#</th><th>Title</th><th>Year</th><th>Checked by</th></tr></thead>
				<tbody>
					{#each missingRows as row (row.kind + row.id)}
						<tr>
							<td class="faint small tabular">{nf(row.rank)}</td>
							<td>
								<a class="title-link" href="/title/tmdb/{row.kind === 'movie' ? 'movie' : 'tv'}%3A{row.id}">{row.title || `TMDB ${row.id}`}</a>
								{#if row.kind === 'tv'}<span class="faint small"> show</span>{/if}
							</td>
							<td class="tabular">{row.year}</td>
							<td class="faint small" title={row.checkedSources}>{row.checkedCount} {row.checkedCount === 1 ? 'source' : 'sources'} ({row.checkedSources})</td>
						</tr>
					{/each}
				</tbody>
			</table>
			<div class="filters">
				<button type="button" class="btn" disabled={missingOffset === 0} onclick={() => (missingOffset = Math.max(0, missingOffset - 100))}>Previous</button>
				<button type="button" class="btn" disabled={missingOffset + 100 >= missingTotal} onclick={() => (missingOffset += 100)}>Next</button>
			</div>
		{:else if !missingLoading}
			<p class="faint small">No missing titles found for this filter.</p>
		{/if}
	{/if}
</section>

<style>
	.inventory {
		display: grid;
		gap: 0.9rem;
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: 10px;
	}

	.tile {
		display: grid;
		gap: 4px;
		align-content: start;
		padding: 14px 16px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.tile-name {
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.tile-number {
		font-size: 1.7rem;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}

	.tile-state {
		font-size: var(--text-lg);
	}

	.tile-state.on {
		color: var(--accent);
	}

	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-block: 2px;
	}

	.meter {
		height: 6px;
		margin-top: 4px;
		border-radius: 3px;
		background: var(--sunk);
		overflow: hidden;
	}

	.meter div {
		height: 100%;
		background: var(--accent);
	}

	.views {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		border-bottom: 1px solid var(--rule);
		padding-bottom: 8px;
	}

	.views button {
		border: 1px solid transparent;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		padding: 6px 12px;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.views button.active {
		background: var(--accent-bg);
		border-color: color-mix(in srgb, var(--accent) 32%, transparent);
		color: var(--accent);
	}

	.day {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}

	.filters input {
		width: auto;
		flex: 0 1 210px;
		min-width: 0;
	}

	.day > span {
		white-space: nowrap;
	}

	.day input {
		width: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-md);
	}

	th,
	td {
		padding: 8px;
		border-bottom: 1px solid var(--rule);
		text-align: left;
		vertical-align: top;
	}

	th {
		font-weight: 600;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.num {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.sub {
		display: block;
	}

	th.num {
		white-space: normal;
	}

	.state {
		min-width: 8rem;
	}

	.again {
		display: block;
	}

	.table-wrap {
		overflow-x: auto;
	}

	h3 {
		margin: 0.4rem 0 0;
		font-size: var(--text-md);
	}

	details summary {
		cursor: pointer;
		color: var(--ink-soft);
	}

	.plain {
		margin: 0.4rem 0 0;
		padding-left: 1.1rem;
		display: grid;
		gap: 2px;
	}

	.link {
		border: 0;
		background: none;
		padding: 0;
		color: var(--accent);
		font: inherit;
		cursor: pointer;
		text-align: left;
	}

	td.tabular {
		white-space: nowrap;
	}

	.title-link {
		color: inherit;
	}

	.title-link:hover {
		color: var(--accent);
	}
</style>
