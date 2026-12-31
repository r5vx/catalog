<script lang="ts">
	/**
	 * Catalog's logo: the name in Outfit ExtraBold (drawn as shapes, so it never waits on a font),
	 * with the o as a solid pink circle, the icon's circle. The letters take the text color; the
	 * circle's pink is --logo-dot at the top of src/app.css (a deeper pink on light backgrounds).
	 */
	import { page } from '$app/state';
	import { catEars, type Logo } from '$lib/logo';
	import { drawnText, themePack } from '$lib/themePacks';
	import { lookPreview } from '$lib/lookPreview.svelte';

	/**
	 * `catalog`: always Catalog's own (Settings' preview of it), with the dot in `dot` when given;
	 * `ears` adds the cat ears to that preview. `themeLogo`: a Catalog theme's logo whatever is
	 * chosen (Settings' cards). `text`: other words in the place of the logo (the Code's wording),
	 * written in the Catalog theme's letters when one is on (owner, 2026-12-11: Tactical's drawn
	 * letters, like the big word behind the page), else plain in the caller's own style.
	 */
	let { height = '1em', label = 'Catalog', catalog = false, dot = '', ears = false, themeLogo = '', text = '' }: { height?: string; label?: string; catalog?: boolean; dot?: string; ears?: boolean; themeLogo?: string; text?: string } = $props();
	/** The ears' cut-out needs its own name on each logo on a page. */
	const uid = $props.id();
	const maskId = `ears-${uid}`;
	// Cat ears on the o (the "Cut out" ears of the app icon, src/lib/logo.ts), in the dot's color.
	const earShape = catEars(253.4, -24.5, 26.2);

	// Your own logo, when one is chosen (Settings → Personalization → Logo; src/lib/logo.ts), or a
	// friend's while trying their look (null: Catalog's own).
	const previewed = $derived(lookPreview.current?.logo);
	const chosen = $derived((previewed !== undefined ? (previewed ?? undefined) : page.data?.logo) as Logo | undefined);
	const logo = $derived(catalog ? { kind: ears ? 'cat' : 'catalog', words: '', image: '', dot: dot || chosen?.dot || '', size: 100, x: 0, y: 0 } : chosen);
	// A Catalog theme's logo (src/lib/themePacks.ts), when Logo is set to Theme logo (picking a theme
	// sets it; another logo picked after wins). A friend's look from an older Catalog that doesn't
	// send a logo shows its theme's.
	const previewTheme = $derived(lookPreview.current ? (lookPreview.current.theme ?? '') : undefined);
	const pack = $derived.by(() => {
		if (themeLogo) return themePack(themeLogo);
		if (text) return themePack(previewTheme ?? page.data?.theme);
		if (catalog) return undefined;
		const theirs = themePack(previewTheme ?? page.data?.theme);
		return logo?.kind === 'theme' || (lookPreview.current && !previewed) ? theirs : undefined;
	});

</script>

{#if text}
	{@const drawn = drawnText(pack, text)}
	{#if drawn}
		<svg xmlns="http://www.w3.org/2000/svg" class="pack-drawn" data-pack={pack?.value} viewBox="-4 -4 {drawn.width + 8} 108" style:height role="img" aria-label={text}>
			{@html drawn.shapes.join('')}
		</svg>
	{:else if pack}
		<!-- In the theme's case: Arcade and Blueprint write in capitals, Ember in small letters. -->
		<span class="pack-logo" data-pack={pack.value} style:--logo-h={height} style:height>{pack.logo === pack.logo.toUpperCase() ? text.toUpperCase() : pack.logo === pack.logo.toLowerCase() ? text.toLowerCase() : text}</span>
	{:else}
		<span class="plain-words">{text}</span>
	{/if}
{:else if logo?.kind === 'picture'}
	<!-- Its size and place as picked (Settings → Personalization → Logo). -->
	<img
		class="own-picture"
		src={logo.image}
		alt={label}
		style:height={logo.size && logo.size !== 100 ? `calc(${height} * ${logo.size / 100})` : height}
		style:transform={logo.x || logo.y ? `translate(${logo.x}%, ${logo.y}%)` : null}
	/>
{:else if pack?.drawn}
	<svg xmlns="http://www.w3.org/2000/svg" class="pack-drawn" data-pack={pack.value} viewBox="-4 -4 {pack.drawn.width + 8} 108" style:height role="img" aria-label={label}>
		{@html pack.drawn.shapes.join('')}
	</svg>
{:else if pack}
	<span class="pack-logo" data-pack={pack.value} style:--logo-h={height} style:height role="img" aria-label={label}>{pack.logo}</span>
{:else if logo?.kind === 'words'}
	<span class="own-words" style:font-size="calc({height} * 0.82)" style:line-height={height}>{logo.words}</span>
{:else}
<svg xmlns="http://www.w3.org/2000/svg" class="wordmark" viewBox="1.8 -72.9 329.4 95.1" style:height style:--logo-dot={logo?.dot || null} role="img" aria-label={label}>
	<path d="M29.3 1.1L29.3 1.1Q21.5 1.1 15.3-2.2Q9-5.5 5.4-11.3Q1.8-17.1 1.8-24.4L1.8-24.4Q1.8-31.8 5.5-37.6Q9.1-43.4 15.4-46.8Q21.6-50.1 29.5-50.1L29.5-50.1Q35.2-50.1 39.9-48.2Q44.6-46.3 48.5-42.5L48.5-42.5L37.5-31.5Q36-33 34.1-33.8Q32.1-34.5 29.5-34.5L29.5-34.5Q26.7-34.5 24.5-33.3Q22.2-32 20.9-29.8Q19.5-27.6 19.5-24.5L19.5-24.5Q19.5-21.5 20.9-19.3Q22.2-17 24.5-15.7Q26.7-14.4 29.5-14.4L29.5-14.4Q32.3-14.4 34.3-15.3Q36.3-16.2 37.8-17.9L37.8-17.9L48.9-6.9Q44.8-2.9 40.1-0.9Q35.3 1.1 29.3 1.1ZM72.6 1L72.6 1Q65.8 1 60.5-2.3Q55.2-5.6 52.2-11.4Q49.2-17.1 49.2-24.4L49.2-24.4Q49.2-31.8 52.2-37.6Q55.2-43.4 60.5-46.7Q65.8-49.9 72.6-49.9L72.6-49.9Q77.2-49.9 81-48.3L81-48.3Q83.4-47.2 85.2-45.7L85.2-45.7L85.2-48.9L102.3-48.9L102.3 0L85.2 0L85.2-3.3Q83.4-1.8 81-0.7L81-0.7Q77.2 1 72.6 1ZM76.3-14.5L76.3-14.5Q80.6-14.5 83.3-17.3Q85.9-20.1 85.9-24.5L85.9-24.5Q85.9-27.4 84.7-29.6Q83.5-31.8 81.3-33.1Q79.2-34.4 76.4-34.4Q73.6-34.4 71.5-33.1Q69.3-31.8 68.1-29.6Q66.8-27.3 66.8-24.5L66.8-24.5Q66.8-21.6 68-19.4Q69.2-17.1 71.4-15.8Q73.6-14.5 76.3-14.5ZM133.6 0L116.2 0L116.2-34.4L105.4-34.4L105.4-48.9L116.2-48.9L116.2-69.1L133.6-69.1L133.6-48.9L144.4-48.9L144.4-34.4L133.6-34.4L133.6 0ZM167.9 1L167.9 1Q161.1 1 155.8-2.3Q150.5-5.6 147.5-11.4Q144.5-17.1 144.5-24.4L144.5-24.4Q144.5-31.8 147.5-37.6Q150.5-43.4 155.8-46.7Q161.1-49.9 167.9-49.9L167.9-49.9Q172.5-49.9 176.3-48.3L176.3-48.3Q178.7-47.2 180.5-45.7L180.5-45.7L180.5-48.9L197.6-48.9L197.6 0L180.5 0L180.5-3.3Q178.7-1.8 176.3-0.7L176.3-0.7Q172.5 1 167.9 1ZM171.6-14.5L171.6-14.5Q175.9-14.5 178.6-17.3Q181.2-20.1 181.2-24.5L181.2-24.5Q181.2-27.4 180-29.6Q178.8-31.8 176.7-33.1Q174.5-34.4 171.7-34.4Q168.9-34.4 166.8-33.1Q164.6-31.8 163.4-29.6Q162.1-27.3 162.1-24.5L162.1-24.5Q162.1-21.6 163.3-19.4Q164.5-17.1 166.7-15.8Q168.9-14.5 171.6-14.5ZM222.2 0L204.8 0L204.8-72.9L222.2-72.9L222.2 0ZM305.4 22.2L305.4 22.2Q297.3 22.2 291.1 19.5Q284.8 16.7 281.3 11.7L281.3 11.7L291.8 1.3Q294.3 4 297.3 5.6Q300.3 7.1 304.6 7.1L304.6 7.1Q309.8 7.1 312.9 4.5Q315.9 2 315.9-2.8L315.9-2.8L315.9-5Q314.6-4.1 313-3.5L313-3.5Q309.2-1.8 304.6-1.8L304.6-1.8Q297.8-1.8 292.6-5.0Q287.3-8.1 284.3-13.6Q281.3-19.1 281.3-25.9Q281.3-32.7 284.3-38.1Q287.3-43.5 292.6-46.7Q297.8-49.9 304.6-49.9L304.6-49.9Q309.2-49.9 313.1-48.3L313.1-48.3Q314.8-47.5 316.2-46.5L316.2-46.5L316.2-48.9L333.3-48.9L333.3-3.4Q333.3 4.4 329.6 10.2Q326 15.9 319.7 19.1Q313.4 22.2 305.4 22.2ZM307.8-16.9L307.8-16.9Q310.6-16.9 312.6-18.2Q314.7-19.4 315.8-21.5Q316.9-23.5 316.9-25.9L316.9-25.9Q316.9-28.4 315.8-30.4Q314.7-32.4 312.7-33.6Q310.7-34.9 307.9-34.9L307.9-34.9Q305.2-34.9 303.1-33.6Q301.1-32.4 300-30.4Q298.9-28.3 298.9-25.9L298.9-25.9Q298.9-23.6 300-21.6Q301.1-19.5 303.1-18.2Q305.1-16.9 307.8-16.9Z" />
	<circle cx="253.4" cy="-24.5" r="26.2" />
	{#if logo?.kind === 'cat'}
		<mask id={maskId} maskUnits="userSpaceOnUse" x="200" y="-90" width="110" height="80">
			<rect x="200" y="-90" width="110" height="80" fill="#fff" />
			<circle cx="253.4" cy="-24.5" r={earShape.gap} fill="#000" />
		</mask>
		<g class="ears" mask="url(#{maskId})" stroke-width={earShape.round}>
			<polygon points={earShape.left} />
			<polygon points={earShape.right} />
		</g>
	{/if}
</svg>
{/if}

<style>
	.wordmark {
		display: block;
		width: auto;
		aspect-ratio: 329.4 / 95.1;
		overflow: visible;
	}

	path {
		fill: currentColor;
	}

	circle {
		fill: var(--logo-dot, #e994c2);
	}

	.ears polygon {
		fill: var(--logo-dot, #e994c2);
		stroke: var(--logo-dot, #e994c2);
		stroke-linejoin: round;
	}

	mask circle {
		fill: #000;
	}

	.pack-drawn {
		display: block;
		width: auto;
		max-width: 100%;
		overflow: visible;
		fill: var(--logo-dot, currentColor);
	}
	.pack-drawn :global(path) {
		fill: inherit;
	}

	.own-picture {
		display: block;
		width: auto;
		max-width: 100%;
		object-fit: contain;
	}

	.own-words {
		display: block;
		font-weight: 800;
		letter-spacing: -0.03em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}
</style>
