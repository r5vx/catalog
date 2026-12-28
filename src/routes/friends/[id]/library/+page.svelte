<script lang="ts">
	import { page } from '$app/state';
	import Avatar from '$lib/Avatar.svelte';
	import BackBar from '$lib/BackBar.svelte';
	import TitleShelf from '$lib/TitleShelf.svelte';
	import { wording } from '$lib/altText';
	import { STATUSES, isWatched } from '$lib/constants';
	import { onReachBottom } from '$lib/infiniteScroll';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { untrack } from 'svelte';

	/**
	 * A friend's library (their Catalog shares it while "Friends see what's being watched" is on),
	 * 120 at a time: films, shows or anime; watched, Want to watch or another status (when their
	 * Catalog and the server are new enough to send them); by rating, name or year, and a search.
	 * Right-click a title to add it to your Want to watch.
	 */
	let { data } = $props();
	const t = (text: string) => wording(page.data.altMode, text);

	type Item = { key: string; title: string; rating: number | null; year: string; type: string; poster: string; status: string };

	let items = $state<Item[]>([]);
	let total = $state(0);
	let kind = $state<'' | 'movie' | 'tv' | 'anime'>('');
	let status = $state('watched');
	/** Whether the server keeps statuses apart (else only watched titles are there). */
	let statuses = $state(false);
	let sort = $state<'rating' | 'title' | 'year'>('rating');
	let search = $state('');
	let loading = $state(true);
	let note = $state('');
	/** The friends server didn't answer: what's there stays, with a way to ask again. */
	let away = $state(false);
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let asked = 0;

	async function load(more = false) {
		const mine = ++asked;
		loading = true;
		const params = new URLSearchParams({ sort, status, offset: String(more ? items.length : 0) });
		if (kind) params.set('kind', kind);
		if (search.trim()) params.set('q', search.trim());
		const answer = await fetch(`/friends/${data.person.id}/titles?${params}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (mine !== asked) return;
		loading = false;
		away = !answer;
		if (!answer) return;
		items = more ? [...items, ...answer.items] : answer.items;
		total = answer.total;
		statuses = Boolean(answer.statuses);
	}

	const who = $derived(data.person.id);
	$effect(() => {
		void kind;
		void sort;
		void status;
		void who;
		void untrack(load);
	});

	function lookFor(text: string) {
		search = text;
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => void load(), 300);
	}

	const added = (title: string) => (note = `${title}: ${t('added to Want to watch')}`);
</script>

<svelte:head><title>{data.person.name}'s library · Catalog</title></svelte:head>

<BackBar href="/friends/{data.person.id}" label={data.person.me ? 'My profile' : `${data.person.name}'s profile`} />

<header>
	<Avatar id={data.person.id} name={data.person.name} rev={data.person.avatar} size={48} />
	<h1>{data.person.me ? t('My library as friends see it') : `${data.person.name}${t("'s library")}`}</h1>
	<span class="faint tabular">{total}</span>
</header>

<div class="tools">
	<div class="tabs" role="tablist">
		<button type="button" role="tab" aria-selected={kind === ''} class:on={kind === ''} onclick={() => (kind = '')}>{t('All')}</button>
		<button type="button" role="tab" aria-selected={kind === 'movie'} class:on={kind === 'movie'} onclick={() => (kind = 'movie')}>{t('Movies')}</button>
		<button type="button" role="tab" aria-selected={kind === 'tv'} class:on={kind === 'tv'} onclick={() => (kind = 'tv')}>{t('Shows')}</button>
		{#if !page.data.hideAnime}<button type="button" role="tab" aria-selected={kind === 'anime'} class:on={kind === 'anime'} onclick={() => (kind = 'anime')}>{t('Anime')}</button>{/if}
	</div>
	{#if statuses}
		<SelectMenu
			ariaLabel="Status"
			value={status}
			options={[
				{ value: 'watched', label: t('alt:Watched') },
				...STATUSES.filter((s) => !isWatched(s.value)).map((option) => ({ value: option.value, label: t(option.label) })),
				{ value: 'all', label: t('Everything') }
			]}
			onchange={(next) => (status = next)}
		/>
	{/if}
	<SelectMenu
		ariaLabel="Sort"
		value={sort}
		options={[
			{ value: 'rating', label: t('Highest rated') },
			{ value: 'title', label: t('Name') },
			{ value: 'year', label: t('Newest') }
		]}
		onchange={(next) => (sort = next as typeof sort)}
	/>
	<input type="search" value={search} oninput={(e) => lookFor(e.currentTarget.value)} placeholder={t('Search their library')} aria-label="Search" />
</div>

{#if note}<p class="msg">{note}</p>{/if}

{#if items.length}
	<TitleShelf {items} grid onadded={added} />
	{#if items.length < total && !away}
		<div class="more" use:onReachBottom={() => { if (!loading) load(true); }}>
			<span class="faint small">{loading ? 'Loading more…' : ''}</span>
		</div>
	{/if}
{:else if loading}
	<p class="faint">…</p>
{:else if !away}
	<p class="faint">{search ? t('Nothing by that name.') : t("Nothing shared yet. Their Catalog sends what they've watched every few minutes.")}</p>
{/if}
{#if away && !loading}
	<p class="faint">{t("The server couldn't be reached")} <button type="button" class="btn" onclick={() => load(items.length > 0)}>{t('Try again')}</button></p>
{/if}

<style>
	header {
		display: flex;
		align-items: center;
		gap: 14px;
		margin: 8px 0 16px;
	}

	h1 {
		margin: 0;
		font-size: 1.6rem;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		margin-bottom: 18px;
	}

	.tabs {
		display: flex;
		gap: 4px;
	}

	.tabs button {
		padding: 6px 14px;
		border: 1px solid var(--rule);
		border-radius: 100px;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}

	.tabs button.on {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--ink);
	}

	.tools input {
		width: 14rem;
		max-width: 100%;
	}

	.more {
		display: flex;
		justify-content: center;
		margin: 20px 0 40px;
	}
</style>
