<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import Wordmark from '$lib/Wordmark.svelte';
	import PosterWall from '$lib/PosterWall.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { LANGUAGES, languageByCode, readPrefs, type LanguageCode } from '$lib/i18n/languages';
	import { switchLanguage } from '$lib/i18n/translate';
	import { save } from '$lib/save.svelte';
	import TmdbGuide from '$lib/TmdbGuide.svelte';
	import type { ActionData, PageData } from './$types';

	let { form, data }: { form: ActionData; data: PageData } = $props();

	// Catalog's language, picked here before anything else (also in Settings → Language).
	const prefs = $derived(readPrefs(page.data.language));
	const languageOptions = LANGUAGES.map((l) => ({ value: l.code, label: l.native === l.name ? l.native : `${l.native} · ${l.name}` }));
	async function pickLanguage(code: string) {
		const next = languageByCode(code);
		if (!next || next.code === prefs.app) return;
		if (!(await save('/api/profile-language', { app: next.code }))) return;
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
		<Icon name="globe" size={16} />
		<SelectMenu options={languageOptions} value={prefs.app} ariaLabel="Language" onchange={(code) => void pickLanguage(code)} />
	</div>
	<div class="column">
		<h1 class="brand"><Wordmark height="2.8rem" /></h1>
		<p class="lead">Every movie, show and anime you've watched, in one place.</p>

		<section class="setup">
			<div class="setup-head">
				<h2>Get your free TMDB key</h2>
				<span class="aside">Anime works without it</span>
			</div>
			<p class="intro">Movies and TV Shows need a free key from TMDB. It takes about a minute, and no real information is needed.</p>

			<ol class="steps">
				<li>
					<span class="num">1</span>
					<div class="step-body">
						<p>Create a free account on themoviedb.org.</p>
						<a class="step-link" href="https://www.themoviedb.org/signup" target="_blank" rel="noreferrer">Open themoviedb.org <Icon name="arrow-right" size="1em" inline /></a>
					</div>
				</li>
				<li>
					<span class="num">2</span>
					<div class="step-body">
						<p>Open the API page, click + Create, choose Yes for personal use, and pick Desktop Application. No real information is needed: any name and a summary of 8 or more characters will do. Then submit.</p>
						<a class="step-link" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">Open TMDB API settings <Icon name="arrow-right" size="1em" inline /></a>
					</div>
				</li>
				<li>
					<span class="num">3</span>
					<div class="step-body">
						<p>Copy the API Key (or API Read Access Token) and paste it here.</p>
					</div>
				</li>
			</ol>

			{#if form?.keyError}
				<p class="msg" role="alert">{form.keyError}</p>
			{/if}

			<form method="POST" action="?/saveKey" class="key-row">
				<label class="key-box">
					<Icon name="key" size={18} />
					<input type="password" name="tmdbApiKey" placeholder="Paste your key" autocomplete="off" aria-label="TMDB key" />
				</label>
				<button type="submit" class="start">Start</button>
			</form>
			<p class="key-note">Either key it shows works.</p>
		</section>

		<TmdbGuide startOpen />

		<form method="POST" action="?/skip">
			<button type="submit" class="skip">Skip for now <Icon name="arrow-right" size="1em" inline /></button>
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
		padding: 44px clamp(20px, 7vw, 120px);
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
		width: min(940px, 100%);
		display: flex;
		flex-direction: column;
		gap: 22px;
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
		background: color-mix(in srgb, var(--surface) 92%, transparent);
		border: 1px solid var(--rule-firm);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		display: flex;
		flex-direction: column;
		gap: 14px;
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

	.intro {
		margin: 0;
		color: var(--ink-soft);
		font-size: var(--text-md);
		line-height: 1.45;
	}

	.steps {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.steps li {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--sunk);
		border: 1px solid var(--rule);
	}

	.step-body {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		min-width: 0;
	}

	.step-body p {
		margin: 0;
		font-size: var(--text-md);
		line-height: 1.42;
		color: var(--ink);
	}

	.step-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 14px;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		font-weight: 700;
		font-size: var(--text-sm);
		text-decoration: none;
		line-height: 1.2;
	}
	.step-link:hover {
		filter: brightness(1.08);
	}

	.num {
		flex: none;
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
		margin-top: 2px;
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

	.key-note {
		margin: -6px 0 0;
		font-size: var(--text-xs);
		color: var(--ink-faint);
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
		align-self: flex-start;
		border: 0;
		background: none;
		padding: 4px 2px;
		color: var(--ink-faint);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.skip:hover {
		color: var(--ink);
	}

	@media (max-width: 640px) {
		.setup {
			padding: 16px;
		}
		.steps li {
			padding: 11px 12px;
		}
		.key-row {
			flex-direction: column;
		}
		.key-box {
			flex: none;
		}
	}
</style>
