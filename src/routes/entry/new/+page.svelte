<script lang="ts">
	/**
	 * Adding to the library: search, with results as posters, and the other ways in below it (a list
	 * from another site, a pasted list, by hand). Rebuilt 2026-11-20 (owner: "revamp the add page
	 * cause its really old"), and again 2026-12-10 (owner: "the ui here looks terrible", and no
	 * manga showed up): posters with one Add button that opens a menu (where it goes and its
	 * status, as on title pages), kind filters, and manga, manhwa and manhua from AniList.
	 */
	import { page } from '$app/state';
	import { onDestroy, onMount } from 'svelte';
	import { p } from '$lib/altText';
	import type { SearchResult } from '$lib/server/metadata/types';
	import type { InLibrary } from '$lib/server/db/queries';
	import { STATUSES, WATCHED_STATUSES } from '$lib/constants';
	import { mangaHref } from '$lib/manga';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const pm = $derived(page.data.altMode);
	// ("alt:…" and "#2" only pick the wording when the code is on: src/lib/altText.ts.)
	const t = (text: string) => (pm ? p(text) : text.replace(/^alt:/, '').replace(/#\d+$/, ''));

	/** A manga from /api/manga/search. */
	type MangaResult = { key: string; metaId: number; title: string; year: number | null; kind: string; posterUrl: string | null; chapters: number | null; inLibrary: boolean };

	let query = $state('');
	let results = $state<SearchResult[]>([]);
	let manga = $state<MangaResult[]>([]);
	let loading = $state(false);
	let searched = $state(false);
	let problem = $state('');

	/** Which kind of result shows: all of them, or one kind. */
	type Kind = 'all' | 'movies' | 'tv' | 'anime' | 'manga';
	let kind = $state<Kind>('all');

	/**
	 * key -> the library's entry for a result that's in it already: shown as In your library, with
	 * "+1 rewatch" (or Mark watched) instead of Add (owner, 2026-12-03: adding from a phone, films
	 * already in the library still said Add).
	 */
	let owned = $state<Record<string, InLibrary>>({});
	/** key -> what was just done to an owned one ("Rewatch added", "Marked watched"). */
	let ownedNote = $state<Record<string, string>>({});
	/** key -> the id of the entry made (films, shows, anime), or 0 for a manga added. */
	let added = $state<Record<string, number>>({});
	/** key -> the status it was added with, to say so on the card. */
	let addedAs = $state<Record<string, string>>({});
	/** key -> a category picked instead of the guessed one. */
	let chosen = $state<Record<string, number>>({});
	let busy = $state<string | null>(null);
	/** The card whose Add menu is open. */
	let menuFor = $state<string | null>(null);

	let timer: ReturnType<typeof setTimeout>;
	let sequence = 0;
	let box = $state<HTMLInputElement | null>(null);

	onMount(() => {
		const q = page.url.searchParams.get('q');
		if (q && q.trim().length >= 2) {
			query = q;
			loading = true;
			runSearch();
		}
		box?.focus();
	});
	onDestroy(() => {
		sequence++;
		clearTimeout(timer);
	});

	// An open Add menu closes on a click elsewhere or Escape.
	$effect(() => {
		if (!menuFor) return;
		const onDown = (event: PointerEvent) => {
			if (!(event.target as Element | null)?.closest?.('.add-wrap')) menuFor = null;
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') menuFor = null;
		};
		window.addEventListener('pointerdown', onDown, true);
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('pointerdown', onDown, true);
			window.removeEventListener('keydown', onKey);
		};
	});

	function clear() {
		query = '';
		onInput();
		box?.focus();
	}

	function onInput() {
		sequence++;
		clearTimeout(timer);
		menuFor = null;
		if (query.trim().length < 2) {
			results = [];
			manga = [];
			searched = false;
			loading = false;
			problem = '';
			return;
		}
		loading = true;
		timer = setTimeout(runSearch, 280);
	}

	async function runSearch() {
		const mine = ++sequence;
		const q = encodeURIComponent(query);
		// Manga come from AniList on their own: a slow answer never holds up films and shows.
		void fetch(`/api/manga/search?q=${q}`, { headers: { Accept: 'application/json' } })
			.then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null))
			.then((payload) => {
				if (mine === sequence) manga = payload?.results ?? [];
			})
			.catch(() => {
				if (mine === sequence) manga = [];
			});
		try {
			const response = await fetch(`/api/search?q=${q}`, { headers: { Accept: 'application/json' } });
			// A PIN-locked app answers an expired session with the sign-in page, not results.
			if (response.redirected || !response.headers.get('content-type')?.includes('json')) {
				if (mine === sequence) {
					results = [];
					problem = 'Your session expired. Reload this page and enter your PIN again.';
				}
				return;
			}
			const payload = await response.json();
			if (mine !== sequence) return;
			results = payload.results ?? [];
			owned = payload.inLibrary ?? {};
			problem = '';
		} catch {
			if (mine === sequence) {
				results = [];
				problem = 'Could not reach the search service. Check your internet connection.';
			}
		} finally {
			if (mine === sequence) {
				loading = false;
				searched = true;
			}
		}
	}

	function categoryIdFor(result: SearchResult): number {
		if (chosen[result.key]) return chosen[result.key];
		return data.categories.find((c) => c.slug === result.categorySlug)?.id ?? data.categories[0]?.id;
	}
	const slugOf = (result: SearchResult) => data.categories.find((c) => c.id === categoryIdFor(result))?.slug ?? result.categorySlug;

	async function add(result: SearchResult, status: string) {
		busy = result.key;
		menuFor = null;
		try {
			const response = await fetch('/api/entries', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ result, categoryId: categoryIdFor(result), status, markWatchedToday: status === 'completed' })
			});
			if (!response.ok) throw new Error();
			const payload = await response.json();
			added[result.key] = payload.id;
			addedAs[result.key] = status;
		} catch {
			ownedNote[result.key] = 'Couldn’t add that';
		} finally {
			busy = null;
		}
	}

	/** Manga go to the library with a status (src/routes/api/manga/library). */
	async function addManga(item: MangaResult, status: string) {
		busy = item.key;
		menuFor = null;
		try {
			const response = await fetch('/api/manga/library', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ title: item.title, year: item.year ?? undefined, cover: item.posterUrl ?? undefined, metaId: item.metaId, status })
			});
			if (!response.ok) throw new Error();
			added[item.key] = 0;
			addedAs[item.key] = status;
		} catch {
			ownedNote[item.key] = 'Couldn’t add that';
		} finally {
			busy = null;
		}
	}

	const addedCount = $derived(Object.keys(added).length);

	const statusLabel = (status: string) => STATUSES.find((s) => s.value === status)?.label ?? status;
	const watched = (status: string) => (WATCHED_STATUSES as readonly string[]).includes(status);

	/** Manga statuses in reading words (the library keeps its own values). */
	const MANGA_STATUSES = [
		{ value: 'watching', label: 'Reading' },
		{ value: 'caught_up', label: 'Caught up' },
		{ value: 'completed', label: 'Completed' },
		{ value: 'planned', label: 'Want to read' },
		{ value: 'paused', label: 'On hold' },
		{ value: 'dropped', label: 'Dropped' }
	];
	const mangaStatusLabel = (status: string) => MANGA_STATUSES.find((s) => s.value === status)?.label ?? status;
	/** Statuses for a film: no "Caught up" (a film has no episodes still to come). */
	const statusesFor = (slug: string) => (slug === 'movies' ? STATUSES.filter((s) => s.value !== 'caught_up' && s.value !== 'rewatching') : STATUSES.filter((s) => s.value !== 'rewatching'));

	/** One more rewatch, or Completed today for one not watched yet. */
	async function watchedAgain(result: SearchResult) {
		const entry = owned[result.key];
		if (!entry) return;
		const again = watched(entry.status);
		busy = result.key;
		try {
			const response = await fetch('/api/entries', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id: entry.id, action: again ? 'rewatch' : 'complete' })
			});
			if (!response.ok) throw new Error();
			owned[result.key] = again ? { ...entry, rewatches: entry.rewatches + 1 } : { ...entry, status: 'completed' };
			ownedNote[result.key] = again ? 'Rewatch added' : 'Marked watched';
		} catch {
			ownedNote[result.key] = 'Couldn’t save that';
		} finally {
			busy = null;
		}
	}

	const counts = $derived({
		all: results.length + manga.length,
		movies: results.filter((r) => r.categorySlug === 'movies').length,
		tv: results.filter((r) => r.categorySlug === 'tv').length,
		anime: results.filter((r) => r.categorySlug === 'anime').length,
		manga: manga.length
	});
	const KINDS: { value: Kind; label: string }[] = [
		{ value: 'all', label: 'All' },
		{ value: 'movies', label: 'Films' },
		{ value: 'tv', label: 'Shows' },
		{ value: 'anime', label: 'Anime' },
		{ value: 'manga', label: 'Manga & Webtoons' }
	];
	const shownResults = $derived(kind === 'all' ? results : kind === 'manga' ? [] : results.filter((r) => r.categorySlug === kind));
	const shownManga = $derived(kind === 'all' || kind === 'manga' ? manga : []);
	const nothing = $derived(searched && !loading && !results.length && !manga.length && !problem);
</script>

<svelte:head><title>{t('alt:Add to your library')} · {t('alt:Catalog#2')}</title></svelte:head>

<a href="/?library=1" class="back faint">&larr; {t('Library')}</a>

<section class="hero">
	<h1>{t('alt:Add to your library')}</h1>
	<label class="search">
		<svg class="glass" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
			<circle cx="11" cy="11" r="7" />
			<path d="M20 20l-3.5-3.5" />
		</svg>
		<input
			bind:this={box}
			type="text"
			placeholder={t('alt:Start typing a title…')}
			autocomplete="off"
			spellcheck="false"
			bind:value={query}
			oninput={onInput}
			aria-label="Search for something to add"
		/>
		{#if loading}
			<span class="spinner" aria-hidden="true"></span>
		{:else if query}
			<button type="button" class="clear" aria-label="Clear the search" onclick={clear}>
				<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
			</button>
		{/if}
	</label>

	{#if results.length || manga.length}
		<div class="kinds" role="tablist" aria-label="Show">
			{#each KINDS as option (option.value)}
				{#if option.value === 'all' || counts[option.value]}
					<button type="button" role="tab" class="kind" class:on={kind === option.value} aria-selected={kind === option.value} onclick={() => (kind = option.value)}>
						{option.label}
						<span class="count tabular">{counts[option.value]}</span>
					</button>
				{/if}
			{/each}
			{#if addedCount > 0}
				<a href="/?library=1" class="added-count">{addedCount} added · Back to the library</a>
			{/if}
		</div>
	{:else}
		<p class="faint hint" aria-live="polite">
			{#if nothing}Nothing found for that.{:else}Films, shows, anime and manga.{/if}
		</p>
	{/if}
</section>

{#if !data.tmdbEnabled}
	<p class="notice">Films and shows need a free TMDB key: <a href="/settings/services">Settings → Services</a>.</p>
{/if}
{#if problem}
	<p class="notice problem" role="alert">{problem}</p>
{/if}

{#if shownResults.length}
	{#if kind === 'all' && shownManga.length}<h2 class="group-title">Films, shows and anime</h2>{/if}
	<ul class="results">
		{#each shownResults as result (result.key)}
			{@const isAdded = added[result.key] !== undefined}
			{@const mine = isAdded ? undefined : owned[result.key]}
			{@const slug = slugOf(result)}
			<li class="card" class:menu-open={menuFor === result.key}>
				<div class="poster">
					{#if result.posterUrl}
						<img src={result.posterUrl} alt="" loading="lazy" />
					{:else}
						<span class="no-poster" data-no-translate>{result.title}</span>
					{/if}
					{#if mine}<span class="tag">In library</span>{/if}
					{#if isAdded}
						<span class="added-mark" aria-hidden="true">
							<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
						</span>
					{/if}
				</div>
				<h3 title={result.title} data-no-translate>{result.title}</h3>
				<p class="facts tabular">{result.year ?? '—'} · {result.kind}{result.episodesTotal ? ` · ${result.episodesTotal} eps` : ''}</p>

				{#if isAdded}
					<p class="state good">Added · {statusLabel(addedAs[result.key])}</p>
					<a href="/entry/{added[result.key]}" class="card-btn">{t('Open')}</a>
				{:else if mine}
					<p class="state">{statusLabel(mine.status)}{mine.rewatches ? ` · rewatched ${mine.rewatches}×` : ''}</p>
					<div class="pair">
						<button type="button" class="card-btn accent" disabled={busy === result.key} onclick={() => watchedAgain(result)}>
							{busy === result.key ? 'Saving…' : watched(mine.status) ? '+1 rewatch' : 'Mark watched'}
						</button>
						<a href="/entry/{mine.id}" class="card-btn">{t('Open')}</a>
					</div>
					{#if ownedNote[result.key]}<p class="state good" role="status">{ownedNote[result.key]}</p>{/if}
				{:else}
					<div class="add-wrap">
						<button type="button" class="card-btn accent add" aria-expanded={menuFor === result.key} disabled={busy === result.key}
							onclick={() => (menuFor = menuFor === result.key ? null : result.key)}>
							{#if busy === result.key}{t('alt:Adding…')}{:else}
								<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
								{t('alt:Add')}
							{/if}
						</button>
						{#if menuFor === result.key}
							<div class="add-menu" role="menu">
								<div class="where" role="radiogroup" aria-label="Where {result.title} goes">
									{#each data.categories as category (category.id)}
										<button type="button" role="radio" aria-checked={categoryIdFor(result) === category.id} class:on={categoryIdFor(result) === category.id}
											onclick={() => (chosen[result.key] = category.id)}>{category.name}</button>
									{/each}
								</div>
								{#if !result.confident}<p class="guess">A guess: worth checking</p>{/if}
								{#each statusesFor(slug) as option (option.value)}
									<button type="button" role="menuitem" class="status" onclick={() => add(result, option.value)}>{option.label}</button>
								{/each}
							</div>
						{/if}
					</div>
					{#if ownedNote[result.key]}<p class="state bad" role="status">{ownedNote[result.key]}</p>{/if}
				{/if}
			</li>
		{/each}
	</ul>
{/if}

{#if shownManga.length}
	{#if kind === 'all' && shownResults.length}<h2 class="group-title">Manga & Webtoons</h2>{/if}
	<ul class="results">
		{#each shownManga as item (item.key)}
			{@const isAdded = added[item.key] !== undefined}
			<li class="card" class:menu-open={menuFor === item.key}>
				<div class="poster">
					{#if item.posterUrl}
						<img src={item.posterUrl} alt="" loading="lazy" referrerpolicy="no-referrer" />
					{:else}
						<span class="no-poster" data-no-translate>{item.title}</span>
					{/if}
					{#if item.inLibrary && !isAdded}<span class="tag">In library</span>{/if}
					{#if isAdded}
						<span class="added-mark" aria-hidden="true">
							<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
						</span>
					{/if}
				</div>
				<h3 title={item.title} data-no-translate>{item.title}</h3>
				<p class="facts tabular">{item.year ?? '—'} · {item.kind}{item.chapters ? ` · ${item.chapters} ch.` : ''}</p>
				{#if isAdded}
					<p class="state good">Added · {mangaStatusLabel(addedAs[item.key])}</p>
					<a href={mangaHref(item.title, item.year ?? undefined, undefined, undefined, undefined, item.metaId)} class="card-btn">{t('Open')}</a>
				{:else}
					<div class="add-wrap">
						<button type="button" class="card-btn accent add" aria-expanded={menuFor === item.key} disabled={busy === item.key}
							onclick={() => (menuFor = menuFor === item.key ? null : item.key)}>
							{#if busy === item.key}{t('alt:Adding…')}{:else}
								<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
								{item.inLibrary ? 'Change status' : t('alt:Add')}
							{/if}
						</button>
						{#if menuFor === item.key}
							<div class="add-menu" role="menu">
								{#each MANGA_STATUSES as option (option.value)}
									<button type="button" role="menuitem" class="status" onclick={() => addManga(item, option.value)}>{option.label}</button>
								{/each}
							</div>
						{/if}
					</div>
					{#if ownedNote[item.key]}<p class="state bad" role="status">{ownedNote[item.key]}</p>{/if}
				{/if}
			</li>
		{/each}
	</ul>
{/if}

{#if !results.length && !manga.length}
	<section class="ways">
		<h2 class="group-title">Other ways to add</h2>
		<div class="way-grid">
			<a class="way" href="/import/list">
				<span class="way-icon" aria-hidden="true">
					<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 19h16" /></svg>
				</span>
				<strong>Import from another site</strong>
				<span class="faint">Everything you've watched, from MyAnimeList, AniList, Kitsu, Letterboxd or IMDb</span>
			</a>
			<a class="way" href="/import">
				<span class="way-icon" aria-hidden="true">
					<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" /></svg>
				</span>
				<strong>Paste a list</strong>
				<span class="faint">One title a line, from notes or anywhere else</span>
			</a>
			<a class="way" href="/entry/manual">
				<span class="way-icon" aria-hidden="true">
					<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>
				</span>
				<strong>Add by hand</strong>
				<span class="faint">For something no database has</span>
			</a>
		</div>
	</section>
{/if}

<style>
	.back {
		display: inline-block;
		font-size: var(--text-sm);
		margin-bottom: 14px;
	}

	.back:hover {
		color: var(--accent);
	}

	.hero {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-bottom: 26px;
	}

	h1 {
		font-size: clamp(1.6rem, 4vw, 2.2rem);
	}

	/* The search box: one calm field, the accent only on focus. */
	.search {
		position: relative;
		display: flex;
		align-items: center;
		max-width: 680px;
		color: var(--ink-faint);
	}

	.search .glass {
		position: absolute;
		left: 18px;
		pointer-events: none;
	}

	.search input {
		width: 100%;
		padding: 16px 52px;
		font-size: var(--text-lg);
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow);
		transition: border-color 0.15s, box-shadow 0.15s;
	}

	.search input:focus {
		outline: none;
		border-color: var(--accent);
		box-shadow: 0 0 0 3px var(--accent-bg), var(--shadow);
	}

	.clear {
		position: absolute;
		right: 12px;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		border: 0;
		background: transparent;
		color: var(--ink-faint);
		cursor: pointer;
	}

	.clear:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.spinner {
		position: absolute;
		right: 20px;
		width: 18px;
		height: 18px;
		border: 2px solid var(--rule);
		border-top-color: var(--accent);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.hint {
		margin: 0;
		font-size: var(--text-sm);
	}

	/* Kind filters, as pills. */
	.kinds {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.kind {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 7px 14px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
		transition: border-color 0.15s, color 0.15s, background 0.15s;
	}

	.kind:hover {
		border-color: var(--rule-firm);
		color: var(--ink);
	}

	.kind.on {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
	}

	.kind .count {
		font-size: var(--text-xs);
		opacity: 0.75;
	}

	.added-count {
		margin-left: auto;
		font-size: var(--text-sm);
		color: var(--accent);
	}

	.notice {
		max-width: 680px;
		background: var(--warn-bg);
		border: 1px solid var(--warn);
		color: var(--warn);
		border-radius: var(--radius);
		padding: 10px 14px;
		margin: 0 0 16px;
		font-size: var(--text-sm);
	}

	.notice a {
		color: inherit;
		text-decoration: underline;
	}

	.problem {
		background: var(--accent-bg);
		border-color: var(--accent);
		color: var(--ink);
	}

	.group-title {
		font-family: var(--body);
		font-size: var(--text-xs);
		font-weight: 700;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 0 12px;
	}

	/* Results: posters with the title under them, as on Browse; no boxes round them. */
	.results {
		list-style: none;
		margin: 0 0 30px;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(calc(150px * var(--poster-scale, 1)), 1fr));
		gap: 26px 18px;
	}

	.card {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}

	.card.menu-open {
		z-index: 5;
	}

	.poster {
		position: relative;
		aspect-ratio: 2 / 3;
		border-radius: var(--radius-sm, 8px);
		overflow: hidden;
		background: var(--surface-2);
		border: 1px solid var(--rule);
		margin-bottom: 4px;
	}

	.poster img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	.no-poster {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		padding: 12px;
		text-align: center;
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}

	.tag {
		position: absolute;
		left: 8px;
		top: 8px;
		padding: 3px 9px;
		border-radius: 999px;
		font-size: var(--text-2xs);
		font-weight: 600;
		color: #fff;
		background: rgb(0 0 0 / 0.62);
		backdrop-filter: blur(6px);
		-webkit-backdrop-filter: blur(6px);
	}

	.added-mark {
		position: absolute;
		top: 8px;
		right: 8px;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		background: var(--good);
		color: var(--paper);
		box-shadow: 0 2px 10px rgb(0 0 0 / 0.35);
	}

	.card h3 {
		margin: 0;
		font-family: var(--body);
		font-size: var(--text-md);
		font-weight: 600;
		line-height: 1.25;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.facts {
		margin: 0 0 6px;
		font-size: var(--text-xs);
		color: var(--ink-faint);
	}

	.state {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--ink-soft);
	}

	.state.good {
		color: var(--good);
	}

	.state.bad {
		color: var(--warn);
	}

	/* Buttons: small pills, the accent one filled. */
	.card-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 7px 14px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
		transition: border-color 0.15s, background 0.15s, color 0.15s;
	}

	.card-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
	}

	.card-btn.accent {
		border-color: transparent;
		background: var(--accent-bg);
		color: var(--accent);
	}

	.card-btn.accent:hover,
	.card-btn.accent[aria-expanded='true'] {
		background: var(--accent);
		color: var(--accent-ink, var(--paper));
	}

	.card-btn:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.pair {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}

	.add-wrap {
		position: relative;
	}

	.add {
		width: 100%;
	}

	/* The Add menu: where it goes, then the status (clicking one adds it). */
	.add-menu {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		width: 100%;
		min-width: 160px;
		display: grid;
		gap: 2px;
		padding: 6px;
		border: 1px solid var(--rule-firm);
		border-radius: 12px;
		background: var(--surface);
		box-shadow: 0 18px 42px rgb(0 0 0 / 0.4);
	}

	.where {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 2px 2px 8px;
		margin-bottom: 4px;
		border-bottom: 1px solid var(--rule);
	}

	.where button {
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid var(--rule);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-xs);
		cursor: pointer;
	}

	.where button.on {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
	}

	.guess {
		margin: 0 0 4px;
		padding: 0 6px;
		font-size: var(--text-2xs);
		color: var(--warn);
	}

	.status {
		text-align: left;
		padding: 8px 10px;
		border-radius: 8px;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.status:hover,
	.status:focus-visible {
		background: var(--accent-bg);
		color: var(--accent);
	}

	/* The other ways in. */
	.ways {
		margin-top: 8px;
	}

	.way-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: 14px;
		max-width: 900px;
	}

	.way {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 18px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		color: inherit;
		text-decoration: none;
		transition: border-color 0.15s, transform 0.15s;
	}

	.way:hover {
		border-color: var(--accent);
		transform: translateY(-2px);
	}

	.way-icon {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		margin-bottom: 4px;
		border-radius: 10px;
		background: var(--accent-bg);
		color: var(--accent);
	}

	.way .faint {
		font-size: var(--text-sm);
		line-height: 1.4;
	}

	@media (max-width: 520px) {
		.results {
			grid-template-columns: repeat(2, 1fr);
			gap: 20px 12px;
		}

		.added-count {
			margin-left: 0;
			width: 100%;
		}
	}
</style>
