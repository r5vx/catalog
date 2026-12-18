<script lang="ts">
	import Wordmark from '$lib/Wordmark.svelte';
	import PosterWall from '$lib/PosterWall.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { LANGUAGES, languageByCode, readPrefs, type LanguageCode } from '$lib/i18n/languages';
	import { switchLanguage } from '$lib/i18n/translate';
	import type { ActionData, PageData } from './$types';

	let { form, data }: { form: ActionData; data: PageData } = $props();

	// Catalog's language, picked here before anything else (also in Settings → Language).
	const prefs = $derived(readPrefs(page.data.language));
	const languageOptions = LANGUAGES.map((l) => ({ value: l.code, label: l.native === l.name ? l.native : `${l.native} · ${l.name}` }));
	async function pickLanguage(code: string) {
		const next = languageByCode(code);
		if (!next || next.code === prefs.app) return;
		const answer = await fetch('/api/profile-language', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ app: next.code })
		}).catch(() => null);
		if (!answer?.ok) return;
		// Right to left on or off needs a fresh layout; anything else changes in place.
		if (Boolean(languageByCode(prefs.app)?.rtl) !== Boolean(next.rtl)) return location.reload();
		await switchLanguage(next.code as LanguageCode, { dates: prefs.dates });
		void invalidateAll();
	}
</script>

<svelte:head><title>Welcome · Catalog</title></svelte:head>

{#await data.posters then posters}<PosterWall {posters} fade="left" />{/await}

<main class="welcome">
	<div class="language" data-no-translate>
		<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" /></svg>
		<SelectMenu options={languageOptions} value={prefs.app} ariaLabel="Language" onchange={(code) => void pickLanguage(code)} />
	</div>
	<div class="column">
		<h1 class="brand"><Wordmark height="2.8rem" /></h1>
		<p class="lead">Every film, show and anime you've watched, in one place.</p>

		<section class="setup">
			<div class="setup-head">
				<h2>One thing to set up</h2>
				<span class="aside">Anime works without it</span>
			</div>

			<ol class="steps">
				<li>
					<span class="num">1</span>
					<span>Make a free account at <a href="https://www.themoviedb.org/signup" target="_blank" rel="noreferrer">themoviedb.org</a></span>
				</li>
				<li>
					<span class="num">2</span>
					<span>Open <strong>Settings → API</strong> and ask for a key</span>
				</li>
				<li>
					<span class="num">3</span>
					<span>Paste it here</span>
				</li>
			</ol>

			{#if form?.keyError}
				<p class="msg" role="alert">{form.keyError}</p>
			{/if}

			<form method="POST" action="?/saveKey" class="key-row">
				<label class="key-box">
					<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9m-3 3 3 3m-6 0 2 2" /></svg>
					<input type="password" name="tmdbApiKey" placeholder="Paste your key" autocomplete="off" aria-label="TMDB key" />
				</label>
				<button type="submit" class="start">Start</button>
			</form>
		</section>

		<form method="POST" action="?/skip">
			<button type="submit" class="skip">Skip for now →</button>
		</form>
	</div>
</main>

<style>
	.welcome {
		position: relative;
		z-index: 1;
		min-height: 100vh;
		min-height: 100dvh;
		display: flex;
		align-items: center;
		padding: 40px clamp(20px, 9vw, 140px);
		box-sizing: border-box;
	}

	/* Catalog's language, top right (top left in a right-to-left language). */
	.language {
		position: absolute;
		top: 18px;
		inset-inline-end: 20px;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--ink-soft);
	}

	.column {
		width: min(580px, 100%);
		display: flex;
		flex-direction: column;
		gap: 24px;
	}

	.brand {
		margin: 0;
		line-height: 0;
		color: var(--ink);
	}

	.lead {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(2rem, 4.4vw, 3.2rem);
		line-height: 1.06;
		font-weight: 700;
		color: var(--ink);
	}

	.setup {
		padding: 22px;
		border-radius: 18px;
		background: color-mix(in srgb, var(--surface) 82%, transparent);
		border: 1px solid var(--rule);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.setup-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 6px 12px;
	}

	h2 {
		margin: 0;
		font-size: var(--text-lg);
	}

	.aside {
		color: var(--ink-faint);
		font-size: var(--text-sm);
	}

	.steps {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
	}

	.steps li {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px;
		border-radius: 12px;
		background: var(--sunk);
		font-size: var(--text-sm);
		line-height: 1.4;
		color: var(--ink-soft);
	}

	.steps strong {
		color: var(--ink);
	}

	.steps a {
		color: var(--accent);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.num {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 700;
		font-size: var(--text-sm);
	}

	.key-row {
		display: flex;
		gap: 10px;
	}

	.key-box {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 50px;
		padding: 0 18px;
		border-radius: 999px;
		background: var(--sunk);
		border: 1px solid var(--rule-firm);
		color: var(--ink-faint);
	}

	.key-box:focus-within {
		border-color: var(--accent);
	}

	.key-box input {
		flex: 1;
		min-width: 0;
		border: 0;
		outline: 0;
		background: none;
		padding: 0;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-md);
		box-shadow: none;
	}

	.start {
		height: 50px;
		padding: 0 28px;
		border: 0;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		font: 700 var(--text-md) var(--body);
		cursor: pointer;
	}

	.msg {
		margin: 0;
		border-radius: 12px;
		padding: 9px 13px;
		font-size: var(--text-sm);
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
	}

	.skip {
		border: 0;
		background: none;
		padding: 0;
		color: var(--ink-faint);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.skip:hover {
		color: var(--ink);
	}

	@media (max-width: 640px) {
		.steps {
			grid-template-columns: 1fr;
		}
		.steps li {
			flex-direction: row;
			align-items: center;
		}
		.num {
			flex: none;
		}
		.key-row {
			flex-direction: column;
		}
	}
</style>
