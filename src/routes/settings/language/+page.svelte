<script lang="ts">
	import { page } from '$app/state';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { LANGUAGES, languageByCode, readPrefs, type LanguageCode, type LanguagePrefs } from '$lib/i18n/languages';
	import { dictionaryFor, switchLanguage } from '$lib/i18n/translate';
	import { invalidateAll } from '$app/navigation';

	// This profile's choices (Settings → Language), from the root layout's data.
	let prefs = $state<LanguagePrefs>(readPrefs(page.data.language));
	let saving = $state(false);

	const appLanguage = $derived(languageByCode(prefs.app) ?? LANGUAGES[0]);
	const dubLanguage = $derived(prefs.dub ? languageByCode(prefs.dub) : undefined);
	const subLanguage = $derived(languageByCode(prefs.subtitles || prefs.app) ?? LANGUAGES[0]);

	async function save(change: Partial<LanguagePrefs>, reload = false) {
		const before = prefs;
		prefs = { ...prefs, ...change };
		saving = true;
		const answer = await fetch('/api/profile-language', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(change)
		}).catch(() => null);
		saving = false;
		if (!answer?.ok) {
			prefs = before;
			return;
		}
		prefs = readPrefs(await answer.json());
		// The whole page in the new language (and right to left or not) comes with a fresh load.
		if (reload) location.reload();
	}

	async function pickApp(code: LanguageCode) {
		if (code === prefs.app) return;
		// Picking a language for the first time also lines up dubs' and subtitles' language with it,
		// unless they were already set to something else.
		const change: Partial<LanguagePrefs> = { app: code };
		if (prefs.dub && prefs.dub === prefs.app) change.dub = code === 'en' ? '' : code;
		// Right to left on or off needs the page laid out again; any other change happens in place.
		const rtlBefore = Boolean(languageByCode(prefs.app)?.rtl) && prefs.rtlLayout;
		const rtlAfter = Boolean(languageByCode(code)?.rtl) && prefs.rtlLayout;
		if (rtlBefore !== rtlAfter) return save(change, true);
		await Promise.all([save(change), switchLanguage(code, { dates: prefs.dates })]);
		// The server's own parts (dates, titles in the language) come with fresh data.
		void invalidateAll();
	}
	/** A language's words are fetched as soon as it's pointed at, so picking it is quick. */
	const warm = (code: LanguageCode) => {
		if (code !== 'en') void dictionaryFor(code).catch(() => {});
	};

	const dubOptions = $derived([
		{ value: '', label: 'Original audio' },
		...LANGUAGES.filter((l) => l.code !== 'en').map((l) => ({ value: l.code, label: `${l.name} dubs first` }))
	]);
	const subOptions = $derived([
		{ value: '', label: `Same as Catalog (${appLanguage.name})` },
		...LANGUAGES.map((l) => ({ value: l.code, label: l.name }))
	]);

	const sampleDate = $derived(
		new Date(2026, 11, 11, 21, 41).toLocaleString(prefs.dates ? appLanguage.locale : 'en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
	);
</script>

<svelte:head><title>Language · Catalog</title></svelte:head>

<section class="card">
	<h2>Catalog's language</h2>
	<p class="faint lead">Menus, buttons, settings and the player. Each profile has its own.</p>
	<div class="langs" role="radiogroup" aria-label="Catalog's language">
		{#each LANGUAGES as lang (lang.code)}
			<button
				type="button"
				role="radio"
				aria-checked={prefs.app === lang.code}
				class="lang"
				class:picked={prefs.app === lang.code}
				onclick={() => void pickApp(lang.code)}
				onpointerenter={() => warm(lang.code)}
				onfocus={() => warm(lang.code)}
				disabled={saving}
				data-no-translate
				lang={lang.code}
				dir={lang.rtl ? 'rtl' : 'ltr'}
			>
				<span class="code">{lang.code.toUpperCase()}</span>
				<span class="native">{lang.native}</span>
				<span class="english faint">{lang.name}</span>
			</button>
		{/each}
	</div>
</section>

<section class="card">
	<h2>Watching</h2>
	<div class="rows">
		<div class="row">
			<div class="words">
				<span class="row-title">Dubbed copies</span>
				<span class="row-sub faint">
					{#if dubLanguage}
						Copies and audio tracks in {dubLanguage.name} come first and play by default. Without one, the original plays.
					{:else}
						The original audio plays.
					{/if}
				</span>
			</div>
			<SelectMenu options={dubOptions} value={prefs.dub} ariaLabel="Dubbed copies" onchange={(v) => save({ dub: v as LanguageCode | '' })} />
		</div>
		<div class="row">
			<div class="words">
				<span class="row-title">Subtitles</span>
				<span class="row-sub faint">{subLanguage.name} subtitles come first in the player.</span>
			</div>
			<SelectMenu options={subOptions} value={prefs.subtitles} ariaLabel="Subtitle language" onchange={(v) => save({ subtitles: v as LanguageCode | '' })} />
		</div>
		<label class="row">
			<span class="words">
				<span class="row-title">Turn subtitles on when the audio isn't {subLanguage.name}</span>
				<span class="row-sub faint">A film in another language starts with {subLanguage.name} subtitles.</span>
			</span>
			<input type="checkbox" class="switch" checked={prefs.subtitlesWhenForeign} onchange={(e) => save({ subtitlesWhenForeign: e.currentTarget.checked })} />
		</label>
		{#if subLanguage.code !== 'en'}
			<label class="row">
				<span class="words">
					<span class="row-title">English subtitles when there are none in {subLanguage.name}</span>
				</span>
				<input type="checkbox" class="switch" checked={prefs.subtitlesEnglishToo} onchange={(e) => save({ subtitlesEnglishToo: e.currentTarget.checked })} />
			</label>
		{/if}
	</div>
</section>

<section class="card">
	<h2>Titles and dates</h2>
	<div class="rows">
		<label class="row">
			<span class="words">
				<span class="row-title">Titles and descriptions in {appLanguage.name}</span>
				<span class="row-sub faint">On title pages, where the movie database has them. Your library keeps its own titles.</span>
			</span>
			<input type="checkbox" class="switch" checked={prefs.titles} disabled={prefs.app === 'en'} onchange={(e) => save({ titles: e.currentTarget.checked })} />
		</label>
		<label class="row">
			<span class="words">
				<span class="row-title">Dates and times the {appLanguage.name} way</span>
				<span class="row-sub faint" data-no-translate>{sampleDate}</span>
			</span>
			<input type="checkbox" class="switch" checked={prefs.dates} disabled={prefs.app === 'en'} onchange={(e) => save({ dates: e.currentTarget.checked }, true)} />
		</label>
		{#if appLanguage.rtl}
			<label class="row">
				<span class="words">
					<span class="row-title">Right to left</span>
					<span class="row-sub faint">Off keeps the usual layout with {appLanguage.name} words.</span>
				</span>
				<input type="checkbox" class="switch" checked={prefs.rtlLayout} onchange={(e) => save({ rtlLayout: e.currentTarget.checked }, true)} />
			</label>
		{/if}
	</div>
</section>

<style>
	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		margin-bottom: 18px;
		container-type: inline-size;
	}

	h2 {
		margin: 0 0 4px;
		font-size: var(--text-lg);
	}

	.lead {
		margin: 0 0 14px;
		font-size: var(--text-md);
	}

	.langs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 10px;
	}

	.lang {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: 14px 14px 12px;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--sunk);
		color: var(--ink);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}

	.lang:hover {
		border-color: var(--rule-firm);
	}

	.lang.picked {
		border-color: var(--accent);
		background: var(--accent-bg);
	}

	.code {
		position: absolute;
		top: 10px;
		inset-inline-end: 10px;
		padding: 1px 6px;
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink-faint);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.04em;
	}

	.picked .code {
		background: var(--accent);
		color: var(--accent-ink);
	}

	.native {
		font-size: var(--text-lg);
		font-weight: 600;
	}

	.english {
		font-size: var(--text-xs);
	}

	.rows {
		display: flex;
		flex-direction: column;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 0;
		border-top: 1px solid color-mix(in srgb, var(--rule) 65%, transparent);
	}

	.row:first-child {
		border-top: 0;
	}

	.words {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.row-title {
		font-size: var(--text-md);
	}

	.row-sub {
		font-size: var(--text-sm);
	}

	.row :global(.select-menu) {
		flex: 0 0 15rem;
	}

	.switch {
		flex: none;
	}

	@container (max-width: 560px) {
		.row:has(:global(.select-menu)) {
			flex-direction: column;
			align-items: stretch;
		}
	}
</style>
