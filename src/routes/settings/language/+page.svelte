<script lang="ts">
	import { page } from '$app/state';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import SettingRow from '$lib/SettingRow.svelte';
	import SettingToggle from '$lib/SettingToggle.svelte';
	import { LANGUAGES, languageByCode, readPrefs, type LanguageCode, type LanguagePrefs } from '$lib/i18n/languages';
	import { dictionaryFor, switchLanguage } from '$lib/i18n/translate';
	import { save } from '$lib/save.svelte';
	import { invalidateAll } from '$app/navigation';

	// This profile's choices (Settings → Language), from the root layout's data.
	let prefs = $state<LanguagePrefs>(readPrefs(page.data.language));
	let saving = $state(false);

	const appLanguage = $derived(languageByCode(prefs.app) ?? LANGUAGES[0]);
	const subLanguage = $derived(languageByCode(prefs.subtitles || prefs.app) ?? LANGUAGES[0]);

	async function change(part: Partial<LanguagePrefs>, reload = false): Promise<boolean> {
		const before = prefs;
		prefs = { ...prefs, ...part };
		saving = true;
		const saved = await save('/api/profile-language', part);
		saving = false;
		prefs = saved ? readPrefs(saved) : before;
		// The whole page in the new language (and right to left or not) comes with a fresh load.
		if (saved && reload) location.reload();
		return saved !== null;
	}

	async function pickApp(code: LanguageCode) {
		const before = prefs.app;
		if (code === before) return;
		// Right to left on or off needs the page laid out again; any other change happens in place.
		const rightToLeft = (one: LanguageCode) => Boolean(languageByCode(one)?.rtl) && prefs.rtlLayout;
		if (rightToLeft(before) !== rightToLeft(code)) return change({ app: code }, true);
		const [saved] = await Promise.all([change({ app: code }), switchLanguage(code, { dates: prefs.dates })]);
		// The server's own parts (dates, titles in the language) come with fresh data.
		if (saved) void invalidateAll();
		else await switchLanguage(before, { dates: prefs.dates });
	}
	/** A language's words are fetched as soon as it's pointed at, so picking it is quick. */
	const warm = (code: LanguageCode) => {
		if (code !== 'en') void dictionaryFor(code).catch(() => {});
	};

	const subOptions = $derived([
		{ value: '', label: `Same as Catalog (${appLanguage.name})` },
		...LANGUAGES.map((l) => ({ value: l.code, label: l.name }))
	]);
	const audioOptions = $derived([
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
	<div class="setting-list">
		<SettingRow title="Audio" hint="The language you want to hear first.">
			<SelectMenu align="right" options={audioOptions} value={prefs.audio} ariaLabel="Audio" onchange={(v) => change({ audio: v as LanguageCode | '' })} />
		</SettingRow>
		<SettingRow title="Subtitles" hint="{subLanguage.name} subtitles come first in the player.">
			<SelectMenu align="right" options={subOptions} value={prefs.subtitles} ariaLabel="Subtitle language" onchange={(v) => change({ subtitles: v as LanguageCode | '' })} />
		</SettingRow>
		<SettingToggle title="Turn subtitles on when the audio isn't {subLanguage.name}" hint="A movie in another language starts with {subLanguage.name} subtitles." checked={prefs.subtitlesWhenForeign} onchange={(on) => change({ subtitlesWhenForeign: on })} />
		{#if subLanguage.code !== 'en'}
			<SettingToggle title="English subtitles when there are none in {subLanguage.name}" checked={prefs.subtitlesEnglishToo} onchange={(on) => change({ subtitlesEnglishToo: on })} />
		{/if}
	</div>
</section>

{#if appLanguage.code !== 'en'}
<section class="card">
	<h2>Titles and dates</h2>
	<div class="setting-list">
		<SettingToggle title="Titles and descriptions in {appLanguage.name}" hint="On title pages, where the movie database has them. Your library keeps its own titles." checked={prefs.titles} onchange={(on) => change({ titles: on })} />
		<SettingToggle title="Dates and times the {appLanguage.name} way" checked={prefs.dates} onchange={(on) => change({ dates: on }, true)}>
			{#snippet sub()}<span data-no-translate>{sampleDate}</span>{/snippet}
		</SettingToggle>
		{#if appLanguage.rtl}
			<SettingToggle title="Right to left" hint="Off keeps the usual layout with {appLanguage.name} words." checked={prefs.rtlLayout} onchange={(on) => change({ rtlLayout: on }, true)} />
		{/if}
	</div>
</section>
{/if}

<style>
	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		margin-bottom: 18px;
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
</style>
