<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { sendProblemReport } from '$lib/problemReport';

	/*
	 * Any page that isn't there or broke: a big faint number behind, what happened in plain words,
	 * a search box (a title that moved is usually one search away) and the ways out.
	 */
	const missing = $derived(page.status === 404);
	const heading = $derived(missing ? "This page isn't here" : 'Something went wrong');
	const detail = $derived(
		missing
			? 'The link may be old, or the title was removed from your library.'
			: page.error?.message && page.error.message !== 'Internal Error'
				? page.error.message
				: 'Catalog hit a problem showing this page. Trying again usually works.'
	);

	let query = $state('');

	// (The same title as the computer's own report of it, which goes first and has more to say.)
	onMount(() => {
		if (page.status >= 500 && page.status !== 503) sendProblemReport(`Server error: ${page.route.id ?? page.url.pathname}`, { error: page.error?.message ?? '', status: page.status, where: 'error page' });
	});

	function goBack() {
		if (window.history.length > 1) window.history.back();
		else void goto('/');
	}

	function search(event: SubmitEvent) {
		event.preventDefault();
		const q = query.trim();
		void goto(q ? `/browse?q=${encodeURIComponent(q)}` : '/browse');
	}
</script>

<svelte:head><title>{missing ? 'Not found' : 'Problem'} · Catalog</title></svelte:head>

<div class="error-page">
	<div class="big" aria-hidden="true">{page.status}</div>
	<div class="body">
		<span class="mark" aria-hidden="true">
			{#if missing}
				<Icon name="clapperboard" size={30} />
			{:else}
				<Icon name="warning" size={30} />
			{/if}
		</span>
		<h1>{heading}</h1>
		<p>{detail}</p>

		<form class="find" onsubmit={search} role="search">
			<Icon name="search" size={18} />
			<input type="search" placeholder="Find a movie, show or anime" aria-label="Search" bind:value={query} />
		</form>

		<div class="ways">
			<a class="primary" href="/">Go home</a>
			<button type="button" class="ghost" onclick={goBack}>Back</button>
			{#if !missing}
				<button type="button" class="ghost" onclick={() => window.location.reload()}>Try again</button>
			{/if}
		</div>
	</div>
</div>

<style>
	.error-page {
		position: relative;
		display: grid;
		place-items: center;
		min-height: 70vh;
		padding: 40px 20px;
		overflow: hidden;
	}

	.big {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		font-family: var(--display);
		font-weight: 700;
		font-size: clamp(12rem, 34vw, 26rem);
		line-height: 1;
		letter-spacing: -0.04em;
		color: var(--surface-2);
		user-select: none;
		pointer-events: none;
	}

	.body {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		text-align: center;
		width: min(520px, 100%);
	}

	.mark {
		display: grid;
		place-items: center;
		width: 64px;
		height: 64px;
		border-radius: 18px;
		background: var(--accent-bg);
		color: var(--accent);
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(1.8rem, 4vw, 2.75rem);
		font-weight: 700;
	}

	p {
		margin: 0;
		color: var(--ink-soft);
		font-size: var(--text-md);
		line-height: 1.5;
	}

	.find {
		width: 100%;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 50px;
		padding: 0 18px;
		box-sizing: border-box;
		margin-top: 6px;
		border-radius: 999px;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		color: var(--ink-faint);
	}

	.find:focus-within {
		border-color: var(--accent);
	}

	.find input {
		flex: 1;
		min-width: 0;
		border: 0;
		outline: 0;
		background: none;
		padding: 0;
		box-shadow: none;
		color: var(--ink);
		font: inherit;
	}

	.ways {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px;
	}

	.primary,
	.ghost {
		display: inline-flex;
		align-items: center;
		height: 44px;
		padding: 0 22px;
		border-radius: 999px;
		font: 600 var(--text-md) var(--body);
		cursor: pointer;
		text-decoration: none;
	}

	.primary {
		border: 0;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		font-weight: 700;
	}

	.ghost {
		border: 1px solid var(--rule-firm);
		background: none;
		color: var(--ink);
	}

	.ghost:hover {
		background: var(--surface);
	}
</style>
