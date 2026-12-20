<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { enhance } from '$app/forms';
	import { ACCENT_PRESETS } from '$lib/accent';
	import { CUSTOM_COLOURS, THEME_COLOURS, applyCustomTheme, type CustomTheme } from '$lib/customTheme';
	import { DEFAULT_DIM, MAX_DIM, MAX_BLUR, isVideoBackground, videoStill } from '$lib/background';
	import { backgroundPreview } from '$lib/backgroundPreview.svelte';
	import { codeBox } from '$lib/codeBox.svelte';
	import WordScramble from '$lib/WordScramble.svelte';
	import { SORTS, SORT_GROUPS } from '$lib/constants';
	import { LOGO_MOVE_MOST, LOGO_SIZE, LOGO_WORDS_MOST, PINK } from '$lib/logo';
	import { DEFAULT_DESIGN, ICON_EXTRAS, ICON_FILLS, ICON_MARKS, ICON_RINGS, ICON_SHAPES, ICON_TOPPERS, iconSvgUrl, randomDesign, themeIconDesign, type IconDesign, type IconExtra } from '$lib/iconMaker';
	import { THEME_PACKS, themePack, type ThemePack } from '$lib/themePacks';
	import { backgroundsStill, paintPreview } from '$lib/themeScenes';
	import { openScenePreview } from '$lib/scenePreview.svelte';
	import Wordmark from '$lib/Wordmark.svelte';
	import { p } from '$lib/altText';
	import PictureAdjust from '$lib/PictureAdjust.svelte';
	import { DEFAULT_FIT, drawFitted } from '$lib/pictureFit';
	import type { PageData, ActionData } from './$types';
	import { page } from '$app/state';
	import { FONTS, TEXT_SIZES, CORNERS, POSTER_SIZES, applyLook, customFontValue, type Look, type CustomFont } from '$lib/look';
	import { HOME_HERO_MODES, HOME_HERO_SIZES, HOME_SECTIONS, isHomeHeroMode, isHomeHeroSize, type HomeHeroMode, type HomeHeroSize } from '$lib/homeSections';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// Live preview: the page recolours as you pick, before you save.
	let accent = $state(untrack(() => data.accent));
	/** What's in the text box, which can be half-typed while you paste. */
	let typed = $state(untrack(() => data.accent));

	let theme = $state(untrack(() => data.theme));
	let wideLayout = $state(untrack(() => data.wideLayout));
	let sideNav = $state(untrack(() => data.sideNav));
	let openOn = $state<'new' | 'library'>(untrack(() => (data.openOn === 'library' ? 'library' : 'new')));
	let ratingStars = $state(untrack(() => data.ratingStars));
	let homeHero = $state<HomeHeroMode>(untrack(() => (isHomeHeroMode(page.data.homeHero) ? page.data.homeHero : 'all')));
	let homeHeroSize = $state<HomeHeroSize>(untrack(() => (isHomeHeroSize(page.data.homeHeroSize) ? page.data.homeHeroSize : 'large')));
	let homeLogos = $state<boolean>(untrack(() => page.data.homeLogos !== false));
	let allowAdultFilter = $state(untrack(() => data.allowAdultFilter));
	async function setAllowAdultFilter(on: boolean) {
		allowAdultFilter = on;
		await fetch('/api/browse-adult', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ allow: on })
		}).catch(() => {});
	}

	const HEADING_STYLES = [
		{ id: 'neon', label: 'Neon glow' },
		{ id: 'bespoke', label: 'Per-tab' },
		{ id: 'chrome', label: 'Chrome' },
		{ id: 'editorial', label: 'Editorial' },
		{ id: 'slash', label: 'Slash' },
		{ id: 'plain', label: 'Plain (off)' }
	] as const;
	let browseHeadingStyle = $state(untrack(() => data.browseHeadingStyle || 'neon'));
	async function setBrowseHeadingStyle(style: string) {
		browseHeadingStyle = style;
		const body = new FormData();
		body.set('style', style);
		await fetch('?/browseHeadingStyle', { method: 'POST', body }).catch(() => {});
	}

	let confirmResetAll = $state(false);
	let resettingAll = $state(false);
	async function resetEverything() {
		resettingAll = true;
		try {
			await fetch('?/resetAll', { method: 'POST', body: new FormData() });
			window.location.reload();
		} finally {
			resettingAll = false;
			confirmResetAll = false;
		}
	}

	async function chooseHomeHero(mode: HomeHeroMode) {
		homeHero = mode;
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeHero: mode }) }).catch(() => {});
		await invalidateAll();
	}

	async function chooseHomeHeroSize(size: HomeHeroSize) {
		homeHeroSize = size;
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeHeroSize: size }) }).catch(() => {});
		await invalidateAll();
	}

	async function chooseHomeLogos(show: boolean) {
		homeLogos = show;
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ homeLogos: show }) }).catch(() => {});
		await invalidateAll();
	}

	async function chooseOpenOn(value: 'new' | 'library') {
		openOn = value;
		const body = new FormData();
		body.set('openOn', value);
		await fetch('?/saveOpenOn', { method: 'POST', body });
		await invalidateAll();
	}

	/* ----------------------------------------------------------- fonts, sizes, corners, motion (look.ts) */
	let look = $state<Look>(untrack(() => ({ ...data.look })));
	let openFontMenu = $state<'heading' | 'body' | null>(null);
	let fontInput = $state<HTMLInputElement | null>(null);
	let fontUploading = $state(false);
	let fontError = $state('');
	const allFontsHref = `https://fonts.googleapis.com/css2?${FONTS.filter((f) => f.google).map((f) => `family=${f.google}`).join('&')}&display=swap`;
	$effect(() => {
		if (typeof document === 'undefined' || document.head.querySelector('link[data-personalization-fonts]')) return;
		const link = document.createElement('link');
		link.rel = 'stylesheet';
		link.href = allFontsHref;
		link.dataset.personalizationFonts = '1';
		document.head.appendChild(link);
	});
	async function setLook(change: Partial<Look>) {
		look = { ...look, ...change };
		applyLook(look);
		const body = new FormData();
		body.set('look', JSON.stringify(look));
		await fetch('?/saveLook', { method: 'POST', body });
		await invalidateAll();
	}
	const customFont = (value: string) => (look.customFonts ?? []).find((f) => customFontValue(f.id) === value);
	const fontOf = (value: string, heading: boolean) => {
		const known = FONTS.find((f) => f.value === value)?.stack;
		if (known) return known;
		const custom = customFont(value);
		if (custom) return `'CatalogFont${custom.id}', ${heading ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
		return heading ? "'Fraunces', Georgia, serif" : "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
	};
	const fontLabel = (value: string) => FONTS.find((f) => f.value === value)?.label ?? customFont(value)?.label ?? 'Catalog';

	async function addFont(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || fontUploading) return;
		fontError = '';
		if (file.size > 20 * 1024 * 1024) {
			fontError = "That font didn't work.";
			input.value = '';
			return;
		}
		fontUploading = true;
		try {
			const body = new FormData();
			body.set('file', file);
			const response = await fetch('/api/fonts', { method: 'POST', body });
			const answer = await response.json().catch(() => null);
			if (!response.ok || !answer?.font) {
				fontError = "That font didn't work.";
				return;
			}
			await setLook({ customFonts: [...(look.customFonts ?? []), answer.font as CustomFont] });
		} catch {
			fontError = "That font didn't work.";
		} finally {
			fontUploading = false;
			input.value = '';
		}
	}

	async function removeFont(font: CustomFont) {
		const change: Partial<Look> = { customFonts: (look.customFonts ?? []).filter((f) => f.id !== font.id) };
		if (look.heading === customFontValue(font.id)) change.heading = '';
		if (look.body === customFontValue(font.id)) change.body = '';
		await setLook(change);
		await fetch('/api/fonts', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ file: font.file })
		}).catch(() => {});
	}

	/* ----------------------------------------------------------- Home's sections and the library's cards */
	const hiddenHome = $derived<string[]>(page.data.hiddenHome ?? []);
	const hiddenTiles = $derived<string[]>(page.data.hiddenTiles ?? []);
	const tileChoices = $derived([{ key: 'watched', label: 'Watched' }, ...((data.categories ?? []) as { slug: string; name: string }[]).map((c) => ({ key: c.slug, label: c.name }))]);
	async function saveHiddenList(list: string[], kind: 'home' | 'tiles') {
		await fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: list, [kind]: true }) });
		await invalidateAll();
	}
	async function showWrapped(year: number, shown: boolean) {
		await fetch('/api/wrapped', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year, hide: !shown }) });
		await invalidateAll();
	}
	function toggleIn(list: string[], key: string, shown: boolean) {
		return shown ? list.filter((k) => k !== key) : [...list, key];
	}
	const STAR = 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z';

	async function chooseRatingStars(count: 5 | 10) {
		ratingStars = count;
		const body = new FormData();
		body.set('ratingStars', String(count));
		await fetch('?/saveRatingStars', { method: 'POST', body });
		await invalidateAll();
	}

	async function chooseSideNav(on: boolean) {
		sideNav = on;
		const body = new FormData();
		body.set('sideNav', on ? '1' : '0');
		await fetch('?/saveSideNav', { method: 'POST', body });
		await invalidateAll();
	}
	const altMode = $derived((data as any).altMode as boolean);
	let codeText = $state('');
	let codeError = $state('');
	/** Turned on or off: the words on screen jumble into their new wording (lib/WordScramble.svelte), then every page's data is fetched again. */
	let scrambling = $state<'on' | 'off' | null>(null);

	async function applyCode(off = false) {
		codeError = '';
		const body = new FormData();
		if (off) body.set('off', '1');
		else body.set('code', codeText);
		const resp = await fetch('?/saveCode', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		const answer = await resp.json().catch(() => null);
		if (answer?.type === 'success') scrambling = off ? 'off' : 'on';
		else codeError = 'That code does nothing.';
	}

	const THEMES = [
		{ value: '', label: 'System', desc: 'Follows your device', bg: '' },
		{ value: 'light', label: 'Light', desc: 'Bright background', bg: '#f1f3f1' },
		{ value: 'dark', label: 'Dark', desc: 'Easy on the eyes', bg: '#111614' },
		{ value: 'black', label: 'Black', desc: 'OLED-friendly', bg: '#000000' },
		{ value: 'midnight', label: 'Midnight', desc: 'Deep blue', bg: '#0d1220' },
		{ value: 'forest', label: 'Forest', desc: 'Dark green', bg: '#0f1a14' },
		{ value: 'grape', label: 'Grape', desc: 'Dark purple', bg: '#15111f' },
		{ value: 'sepia', label: 'Sepia', desc: 'Warm paper', bg: '#f3ead9' },
		{ value: 'custom', label: 'Custom', desc: 'Your own colors', bg: '' }
	];

	async function pickTheme(value: string) {
		if (value === 'custom') return pickCustom();
		theme = value;
		if (value) document.documentElement.dataset.theme = value;
		else delete document.documentElement.dataset.theme;
		applyCustomTheme(null);
		const body = new FormData();
		body.set('theme', value);
		await fetch('?/saveTheme', { method: 'POST', body });
		await followTheme(value);
		await invalidateAll();
	}

	/**
	 * A Catalog theme brings its logo and app icon: Logo and App icon switch to Theme logo and Theme
	 * icon (owner, 2026-12-10: "make sure that the logo and app icons settings also change"). Any
	 * other theme puts back Catalog's logo and the pink icon if the theme's were showing.
	 */
	async function followTheme(value: string) {
		const pack = themePack(value);
		if (pack) {
			logoKind = 'theme';
			await saveLogo({ kind: 'theme' }, false);
			if (data.desktopApp) {
				iconKind = 'theme';
				iconPack = pack.value;
				await saveIcon();
			}
			return;
		}
		if (logoKind === 'theme') {
			logoKind = 'catalog';
			await saveLogo({ kind: 'catalog' }, false);
		}
		if (data.desktopApp && iconKind === 'theme') {
			iconKind = 'pink';
			await saveIcon();
		}
	}
	/** The Catalog themes (src/lib/themePacks.ts). */
	const packs = THEME_PACKS;
	/** The computer's own animations are off (Windows' "Animation effects"): said under the themes, which move anyway. */
	let computerStill = $state(false);
	onMount(() => {
		const system = window.matchMedia('(prefers-reduced-motion: reduce)');
		const look = () => (computerStill = system.matches);
		look();
		system.addEventListener('change', look);
		return () => system.removeEventListener('change', look);
	});

	/* ----------------------------------------------------------- custom theme */

	// Every colour of the Custom theme, as exact hex codes; `customTyped` is what's in each text
	// box, which can be half-typed while you paste.
	let custom = $state<CustomTheme>(untrack(() => ({ ...data.customTheme })));
	let customTyped = $state<CustomTheme>(untrack(() => ({ ...data.customTheme })));
	let customSaved = untrack(() => data.customSaved);
	let copied = $state(false);
	let saveTimer: ReturnType<typeof setTimeout> | undefined;

	/** The look in use right now, as a starting point the first time Custom is picked. */
	function currentLook(): CustomTheme {
		if (theme === 'light' || theme === 'dark' || theme === 'black') return { ...THEME_COLOURS[theme] };
		return { ...THEME_COLOURS[matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'] };
	}

	function pickCustom() {
		if (!customSaved) setCustom(currentLook());
		theme = 'custom';
		document.documentElement.dataset.theme = 'custom';
		applyCustomTheme($state.snapshot(custom));
		saveCustomSoon(0);
	}

	/** All colours at once (a starting point). */
	function setCustom(colours: CustomTheme) {
		custom = { ...colours };
		customTyped = { ...colours };
	}

	/** One colour changed: shown at once, saved a moment after the last change. */
	function setColour(key: string, value: string) {
		custom[key] = value.toLowerCase();
		customTyped[key] = value.toLowerCase();
		applyCustomTheme($state.snapshot(custom));
		saveCustomSoon();
	}

	function onCustomHex(key: string, event: Event) {
		const raw = (event.target as HTMLInputElement).value.trim();
		const typedNow = raw.startsWith('#') || raw === '' ? raw : `#${raw}`;
		customTyped[key] = typedNow;
		if (isHex(typedNow)) {
			custom[key] = typedNow.toLowerCase();
			applyCustomTheme($state.snapshot(custom));
			saveCustomSoon();
		}
	}

	function startFrom(base: 'light' | 'dark' | 'black') {
		setCustom(THEME_COLOURS[base]);
		applyCustomTheme($state.snapshot(custom));
		saveCustomSoon(0);
	}

	function saveCustomSoon(wait = 400) {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(async () => {
			const body = new FormData();
			for (const { key } of CUSTOM_COLOURS) body.set(key, custom[key]);
			await fetch('?/saveCustomTheme', { method: 'POST', body });
			customSaved = true;
			await invalidateAll();
		}, wait);
	}

	/** Every code at once, one per line ("Background #111614"), to keep or to share. */
	async function copyCodes() {
		const lines = CUSTOM_COLOURS.map(({ key, label }) => `${label} ${custom[key]}`);
		lines.push(`Accent ${accent}`);
		await navigator.clipboard.writeText(lines.join('\n')).catch(() => {});
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}

	/* ------------------------------------------------------- background picture */

	let dim = $state(untrack(() => data.background?.dim ?? DEFAULT_DIM));
	let blur = $state(untrack(() => data.background?.blur ?? 0));
	// Which part of the picture shows, and how zoomed: the page behind follows as it's dragged.
	let bgFit = $state(untrack(() => data.background?.fit ?? { ...DEFAULT_FIT }));
	let screenAspect = $state(16 / 9);
	$effect(() => {
		screenAspect = window.innerWidth / Math.max(1, window.innerHeight);
	});
	$effect(() => {
		if (data.background) backgroundPreview.fit = { ...bgFit };
		return () => (backgroundPreview.fit = null);
	});
	let uploading = $state(false);
	/** A background video's first moment as a picture, for Move & zoom. */
	let bgStill = $state('');
	$effect(() => {
		const image = data.background?.image;
		bgStill = '';
		if (image && isVideoBackground(image)) void videoStill(image).then((still) => (bgStill = still));
	});
	let backgroundError = $state('');

	async function saveBackground(fields: Record<string, string>) {
		const body = new FormData();
		for (const [key, value] of Object.entries(fields)) body.set(key, value);
		await fetch('?/saveBackground', { method: 'POST', body });
		await invalidateAll();
		backgroundPreview.dim = null;
		backgroundPreview.blur = null;
	}

	/** Stored like a note's pictures (on this computer), then put behind the pages. */
	async function choosePicture(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		backgroundError = '';
		// A video makes a moving background (60 MB at most: the server takes 64 MB a request).
		const video = /\.(mp4|webm)$/i.test(file.name);
		// Checked here, so the message is about the picture's real size.
		if (!video && file.size > 20 * 1024 * 1024) {
			backgroundError = 'That picture is larger than 20 MB.';
			return;
		}
		if (video && file.size > 60 * 1024 * 1024) {
			backgroundError = 'That video is larger than 60 MB.';
			return;
		}
		uploading = true;
		try {
			const body = new FormData();
			body.set('file', file);
			if (video) body.set('video', '1');
			const resp = await fetch('/api/media', { method: 'POST', body });
			if (!resp.ok) {
				backgroundError = 'That picture could not be used.';
				return;
			}
			const { url } = await resp.json();
			// A new picture starts in the middle, not zoomed.
			bgFit = { ...DEFAULT_FIT };
			await saveBackground({ image: url, dim: String(dim), blur: String(blur), fit: JSON.stringify(bgFit) });
		} catch {
			backgroundError = 'That picture could not be used.';
		} finally {
			uploading = false;
		}
	}

	async function removeBackground() {
		await fetch('?/removeBackground', { method: 'POST', body: new FormData() });
		dim = DEFAULT_DIM;
		blur = 0;
		await invalidateAll();
	}

	/* ---------------------------------------------------------------- logo (src/lib/logo.ts) */

	let logoKind = $state(untrack(() => data.logo.kind));
	let logoWords = $state(untrack(() => data.logo.words));
	let logoDot = $state(untrack(() => data.logo.dot || PINK));
	let logoError = $state('');
	let logoUploading = $state(false);
	// A picture's size and place in the logo's spot, for one that doesn't fit well as it is.
	let logoSize = $state(untrack(() => data.logo.size));
	let logoX = $state(untrack(() => data.logo.x));
	let logoY = $state(untrack(() => data.logo.y));
	let logoDrag: { x: number; y: number; fromX: number; fromY: number; width: number; height: number } | null = null;

	/** Saves the logo with any of its parts changed, then every page shows it. */
	async function saveLogo(change: { kind?: string; words?: string; image?: string; dot?: string }, refresh = true) {
		logoError = '';
		const body = new FormData();
		body.set('kind', change.kind ?? logoKind);
		body.set('words', change.words ?? logoWords);
		body.set('image', change.image ?? data.logo.image);
		body.set('dot', change.dot ?? data.logo.dot);
		body.set('size', String(logoSize));
		body.set('x', String(logoX));
		body.set('y', String(logoY));
		const resp = await fetch('?/saveLogo', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		const answer = await resp.json().catch(() => null);
		if (answer?.type !== 'success') logoError = "That logo couldn't be saved.";
		if (refresh) await invalidateAll();
	}

	function chooseLogoKind(kind: 'catalog' | 'cat' | 'words' | 'picture' | 'theme') {
		logoKind = kind;
		// Words and a picture are saved once there are words or a picture to show.
		if (kind === 'catalog' || kind === 'cat' || kind === 'theme' || (kind === 'words' && logoWords.trim()) || (kind === 'picture' && data.logo.image)) void saveLogo({ kind });
	}

	/** A picture of your own, stored on this computer like the background. */
	async function uploadPicture(event: Event): Promise<string | null> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || file.size > 20 * 1024 * 1024) return null;
		const body = new FormData();
		body.set('file', file);
		const resp = await fetch('/api/media', { method: 'POST', body }).catch(() => null);
		if (!resp?.ok) return null;
		return ((await resp.json()) as { url: string }).url;
	}

	async function chooseLogoPicture(event: Event) {
		logoUploading = true;
		const url = await uploadPicture(event);
		logoUploading = false;
		if (url) {
			// A new picture starts at its usual size and place.
			logoSize = 100;
			logoX = 0;
			logoY = 0;
			await saveLogo({ kind: 'picture', image: url });
		}
		else logoError = 'That picture could not be used.';
	}

	/* ---------------------------------------------------------------- app icon (desktop app only) */

	let iconKind = $state(untrack(() => data.appIcon.kind));
	let iconColor = $state(untrack(() => data.appIcon.color));
	let iconImage = $state(untrack(() => data.appIcon.image));
	let iconRound = $state(untrack(() => data.appIcon.round));
	let iconFit = $state(untrack(() => data.appIcon.fit));
	let iconPack = $state(untrack(() => data.appIcon.pack ?? ''));
	/** The theme whose icon Theme icon draws: the one picked, else the one in use. */
	const iconTheme = $derived(themePack(iconPack) ?? themePack(theme));
	let iconError = $state('');
	let iconBusy = $state(false);
	let iconSaved = $state(false);

	/*
	 * The icon maker (src/lib/iconMaker.ts). Changes show at once in the preview; "Use this icon"
	 * saves it, so trying things out doesn't make Windows redraw the taskbar each time.
	 */
	let design = $state<IconDesign>(untrack(() => ({ ...(data.appIcon.design ?? DEFAULT_DESIGN), extras: [...(data.appIcon.design?.extras ?? [])] })));
	/** The design as last saved, to tell whether there's anything to use. */
	let savedDesign = $state(untrack(() => JSON.stringify(data.appIcon.kind === 'made' ? data.appIcon.design : null)));
	const designChanged = $derived(iconKind !== 'made' || JSON.stringify(design) !== savedDesign);
	function setDesign(change: Partial<IconDesign>) {
		design = { ...design, ...change };
		iconSaved = false;
	}
	function toggleExtra(extra: IconExtra) {
		setDesign({ extras: design.extras.includes(extra) ? design.extras.filter((e) => e !== extra) : [...design.extras, extra] });
	}
	/** Each option's own little picture: the icon as it is, with that one choice changed. */
	const tryIt = (change: Partial<IconDesign>) => iconSvgUrl({ ...design, ...change });
	const packsForIcons = THEME_PACKS;

	/**
	 * The Make your own card shows a new random icon every couple of seconds (like Surprise me)
	 * until it's picked; then it shows your icon. Picking it the first time starts from the one on show.
	 */
	let showcase = $state<IconDesign | null>(null);
	const ownDesign = $derived(JSON.stringify(design) !== JSON.stringify({ ...DEFAULT_DESIGN, extras: [] }));
	$effect(() => {
		if (!data.desktopApp || iconKind === 'made') return;
		showcase = randomDesign();
		if (backgroundsStill()) return;
		const timer = setInterval(() => {
			if (!document.hidden) showcase = randomDesign();
		}, 1800);
		return () => clearInterval(timer);
	});

	/** The icon drawn at 256 px: the maker's design, a theme's icon, or the picture cut to a square (round or not). */
	async function drawIcon(): Promise<string> {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 256;
		const ctx = canvas.getContext('2d')!;
		if (iconKind === 'made' || (iconKind === 'theme' && iconTheme)) {
			const img = new Image();
			img.src = iconSvgUrl(iconKind === 'made' ? design : themeIconDesign(iconTheme!.icon));
			await img.decode();
			ctx.drawImage(img, 0, 0, 256, 256);
		} else {
			const picture = new Image();
			picture.src = iconImage;
			await picture.decode();
			if (iconRound) {
				ctx.beginPath();
				ctx.arc(128, 128, 126, 0, Math.PI * 2);
				ctx.clip();
			}
			// Moved and zoomed as picked (src/lib/PictureAdjust.svelte).
			drawFitted(ctx, picture, 256, 256, iconFit);
		}
		return canvas.toDataURL('image/png');
	}

	async function saveIcon() {
		iconBusy = true;
		iconError = '';
		iconSaved = false;
		try {
			const body = new FormData();
			body.set('kind', iconKind);
			if (iconKind !== 'pink') {
				body.set('png', await drawIcon());
				body.set('color', iconColor);
				body.set('image', iconImage);
				body.set('round', iconRound ? '1' : '0');
				body.set('fit', JSON.stringify(iconFit));
				if (iconKind === 'theme' && iconTheme) body.set('pack', iconTheme.value);
				if (iconKind === 'made') body.set('design', JSON.stringify(design));
			}
			const resp = await fetch('?/saveAppIcon', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
			const answer = await resp.json().catch(() => null);
			if (answer?.type === 'success') {
				iconSaved = true;
				savedDesign = JSON.stringify(iconKind === 'made' ? design : null);
			} else iconError = "That icon couldn't be saved.";
		} catch {
			iconError = 'That picture could not be used.';
		} finally {
			iconBusy = false;
		}
	}

	/**
	 * Makes Windows show the icon again: a fresh .ico under a new name, every shortcut pointed at it,
	 * Windows' icon cache told to reload, then the taskbar restarted, since a pinned button keeps its
	 * old picture until Explorer starts again (electron/appIcon.cjs).
	 */
	let iconRefreshing = $state(false);
	let iconRefreshed = $state(false);
	async function refreshIcon() {
		iconRefreshing = true;
		iconRefreshed = false;
		iconError = '';
		try {
			const resp = await fetch('?/refreshAppIcon', { method: 'POST', body: new FormData(), headers: { 'x-sveltekit-action': 'true' } });
			const answer = await resp.json().catch(() => null);
			if (answer?.type === 'success') iconRefreshed = true;
			else iconError = "The icon couldn't be refreshed.";
		} catch {
			iconError = "The icon couldn't be refreshed.";
		} finally {
			iconRefreshing = false;
		}
	}

	/** Pink and a theme's icon are used at once; the maker waits for Use this icon, a picture for a picture. */
	function chooseIconKind(kind: 'pink' | 'picture' | 'theme' | 'made', pack = '') {
		if (kind === 'made' && iconKind !== 'made' && !ownDesign && showcase) design = { ...showcase, extras: [...showcase.extras] };
		iconKind = kind;
		if (kind === 'theme') iconPack = pack || iconTheme?.value || '';
		if (kind === 'pink' || kind === 'theme' || (kind === 'picture' && iconImage)) void saveIcon();
		else iconSaved = false;
	}

	async function chooseIconPicture(event: Event) {
		iconBusy = true;
		const url = await uploadPicture(event);
		iconBusy = false;
		if (!url) {
			iconError = 'That picture could not be used.';
			return;
		}
		iconImage = url;
		iconKind = 'picture';
		// A new picture starts in the middle, not zoomed.
		iconFit = { ...DEFAULT_FIT };
		await saveIcon();
	}

	const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v.trim());

	function pick(value: string) {
		accent = value;
		typed = value;
	}

	/** Accept a pasted hex with or without the #, and only once it's complete. */
	function onHexInput(event: Event) {
		const raw = (event.target as HTMLInputElement).value.trim();
		typed = raw.startsWith('#') || raw === '' ? raw : `#${raw}`;
		if (isHex(typed)) accent = typed.toLowerCase();
	}
</script>

<svelte:head>
	<title>Personalization · Catalog</title>
	<!-- Font previews load asynchronously via $effect so opening Personalization never waits on Google Fonts. -->
</svelte:head>

<svelte:window onclick={(e) => { if (openFontMenu && !(e.target as HTMLElement | null)?.closest('.font-picker')) openFontMenu = null; }} />

<div class="sections">
<div class="group-label">Appearance</div>
<!--
	The whole width, first in Appearance (owner, 2026-12-11: the themes squeezed beside Color, with
	the two boxes touching while everything else was spaced). Every card in a row is the same size
	and every gap the same, the basic themes in one even row, the Catalog themes three a row.
-->
<section class="wide-full theme-section">
	<div class="head"><h2>Theme</h2></div>
	<p class="muted">Pick the background style.</p>

	<div class="theme-options">
		{#each THEMES as t (t.value)}
			<button
				type="button"
				class="theme-card"
				class:picked={theme === t.value}
				onclick={() => pickTheme(t.value)}
			>
				{#if t.value === 'custom'}
					<!-- The Custom theme's own background, cards, text and accent. -->
					<span class="theme-swatch custom-swatch" style:background={custom.paper}>
						<span style:background={custom.surface}></span>
						<span style:background={custom.ink}></span>
						<span style:background={accent}></span>
					</span>
				{:else}
					<span
						class="theme-swatch"
						class:system={!t.bg}
						style={t.bg ? `background: ${t.bg}` : ''}
					></span>
				{/if}
				<span class="theme-label">{t.label}</span>
				<span class="theme-desc faint">{t.desc}</span>
			</button>
		{/each}
	</div>

	{#if theme === 'custom'}
		<div class="custom">
			<div class="custom-colours">
				{#each CUSTOM_COLOURS as colour (colour.key)}
					<div class="custom-row">
						<input
							type="color"
							aria-label="Pick the {colour.label} color"
							value={custom[colour.key]}
							oninput={(e) => setColour(colour.key, e.currentTarget.value)}
						/>
						<span class="custom-name">
							<span class="custom-label">{colour.label}</span>
							<span class="faint custom-hint">{colour.hint}</span>
						</span>
						<input
							type="text"
							class="hex"
							class:wrong={!isHex(customTyped[colour.key] ?? '')}
							value={customTyped[colour.key]}
							oninput={(e) => onCustomHex(colour.key, e)}
							spellcheck="false"
							autocomplete="off"
							maxlength="7"
							aria-label="{colour.label} hex code"
						/>
					</div>
				{/each}
			</div>
			<p class="faint hint">Buttons and links use the accent below.</p>
			<div class="custom-actions">
				<span class="faint">Start from</span>
				<button type="button" class="btn" onclick={() => startFrom('light')}>Light</button>
				<button type="button" class="btn" onclick={() => startFrom('dark')}>Dark</button>
				<button type="button" class="btn" onclick={() => startFrom('black')}>Black</button>
				<button type="button" class="btn copy" onclick={copyCodes}>{copied ? 'Copied' : 'Copy codes'}</button>
			</div>
		</div>
	{/if}

	<!-- Whole looks: colors, letters, corners, a drawn background and the logo (src/lib/themePacks.ts). -->
	<p class="pack-title">Catalog themes</p>
	<div class="pack-options">
		{#each packs as t (t.value)}
			{@render packCard(t)}
		{/each}
	</div>
	{#if themePack(theme)}
		<p class="faint pack-note">The theme brings its own highlight color, fonts, corners, logo and app icon; fonts or corners picked below, or another logo or icon, still win.</p>
		{#if data.background}
			<p class="faint pack-note">Your own background is showing instead of the theme's moving one. Remove it under Background to see the theme's.</p>
		{:else if look.motion === 'reduced'}
			<p class="faint pack-note">The theme's background is standing still because Less movement is on, under Text and shape.</p>
		{:else if computerStill}
			<p class="faint pack-note">This computer has its animations turned off. The theme's background moves anyway; Less movement, under Text and shape, stops it.</p>
		{/if}
	{/if}
</section>

{#snippet packCard(t: ThemePack)}
	<div class="pack-card-wrap">
	<button type="button" class="pack-card" class:picked={theme === t.value} onclick={() => pickTheme(t.value)}>
		<span class="pack-swatch" style:background={t.bg} style:color={t.ink} style:--ink={t.ink} style:--logo-dot={t.accent}>
			<!-- A still of the theme's moving background (src/lib/themeScenes.ts). -->
			<canvas class="pack-scene" width="320" height="184" aria-hidden="true" {@attach (c) => paintPreview(t.value, c)}></canvas>
			{#if altMode}
				<span class="pack-word"><Wordmark height="1.6rem" text={p('Catalog')} /></span>
			{:else if t.drawn}
				<span class="pack-word pack-drawn-word" style:color={t.accent}><Wordmark height="1.5rem" themeLogo={t.value} /></span>
			{:else}
				<span class="pack-word"><Wordmark height="1.6rem" themeLogo={t.value} /></span>
			{/if}
			<span class="pack-bar" style:background={t.accent}></span>
		</span>
		<span class="pack-text">
			<span class="theme-label">{t.label}</span>
			<span class="theme-desc faint">{t.desc}</span>
		</span>
	</button>
	<!-- The whole background on the whole window (src/lib/scenePreview.svelte.ts). -->
	<button type="button" class="pack-preview" onclick={() => openScenePreview(t.value, t.label)}>Preview</button>
	</div>
{/snippet}

<section style="--accent: {accent}">
	<div class="head"><h2>Color</h2></div>
	<p class="muted">Buttons, links and highlights.</p>

	{#if form?.accentError}
		<p class="msg bad" role="alert">{form.accentError}</p>
	{:else if form?.accentOk}
		<p class="msg good" role="status">{form.accentOk}</p>
	{/if}

	<form method="POST" action="?/saveAccent" class="accent-form">
		<div class="swatches">
			{#each ACCENT_PRESETS as preset (preset.value)}
				<button
					type="button"
					class="swatch"
					class:picked={accent.toLowerCase() === preset.value}
					style="background: {preset.value}"
					title={preset.name}
					aria-label={preset.name}
					onclick={() => pick(preset.value)}
				></button>
			{/each}
		</div>

		<div class="accent-row">
			<input
				type="color"
				aria-label="Pick a color"
				value={accent}
				oninput={(e) => pick(e.currentTarget.value)}
			/>

			<!-- The submitted value: type or paste a hex here, or use the picker. -->
			<input
				type="text"
				id="accentColor"
				name="accentColor"
				class="hex"
				value={typed}
				oninput={onHexInput}
				spellcheck="false"
				autocomplete="off"
				maxlength="7"
				placeholder="#e994c2"
				aria-label="Color hex code"
			/>

			<button type="submit" class="btn btn-primary" disabled={!isHex(typed)}>Save color</button>
		</div>

		{#if typed && !isHex(typed)}
			<p class="faint hint">Needs six characters, like <code>#7a5af5</code>.</p>
		{/if}
	</form>

	<form method="POST" action="?/resetAccent">
		<button type="submit" class="btn btn-danger">Back to the original</button>
	</form>
</section>

<section>
	<div class="head"><h2>Background</h2></div>
	<p class="muted">A picture, GIF or video behind every page except the player.</p>

	{#if backgroundError}<p class="msg bad" role="alert">{backgroundError}</p>{/if}

	<div class="background-row">
		{#if data.background}
			<span class="background-thumb" style:background-image={isVideoBackground(data.background.image) ? null : `url('${data.background.image}')`}>
				{#if isVideoBackground(data.background.image)}
					<video class="background-thumb-video" src={data.background.image} muted loop autoplay playsinline></video>
				{/if}
				<span class="background-thumb-dim" style:opacity={dim / 100}></span>
			</span>
		{/if}
		<div class="background-actions">
			<label class="btn" class:disabled={uploading}>
				{uploading ? 'Uploading…' : data.background ? 'Change picture' : 'Choose picture'}
				<input type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.mp4,.webm" onchange={choosePicture} disabled={uploading} hidden />
			</label>
			{#if data.background}
				<button type="button" class="btn" onclick={() => openScenePreview(null, 'Background')}>Preview</button>
				<button type="button" class="btn btn-danger" onclick={removeBackground}>Remove</button>
			{/if}
		</div>
	</div>

	{#if data.background}
		<div class="sliders">
			<label class="slider">
				<span class="label">Dim</span>
				<input
					type="range"
					min="0"
					max={MAX_DIM}
					bind:value={dim}
					oninput={() => (backgroundPreview.dim = dim)}
					onchange={() => saveBackground({ dim: String(dim) })}
				/>
				<span class="faint tabular">{dim}%</span>
			</label>
			<label class="slider">
				<span class="label">Blur</span>
				<input
					type="range"
					min="0"
					max={MAX_BLUR}
					bind:value={blur}
					oninput={() => (backgroundPreview.blur = blur)}
					onchange={() => saveBackground({ blur: String(blur) })}
				/>
				<span class="faint tabular">{blur}</span>
			</label>
		</div>
		<div class="adjust-row">
			<PictureAdjust src={isVideoBackground(data.background.image) ? bgStill : data.background.image} bind:fit={bgFit} aspect={screenAspect} width={280} onchange={(fit) => saveBackground({ fit: JSON.stringify(fit) })} />
		</div>
	{/if}
</section>

<section>
	<div class="head"><h2>Logo</h2></div>
	<p class="muted">At the top of the sidebar, the library and the TV menu.</p>

	{#if logoError}<p class="msg bad" role="alert">{logoError}</p>{/if}

	<div class="layout-options">
		<button type="button" class="layout-card" class:picked={logoKind === 'catalog'} onclick={() => chooseLogoKind('catalog')}>
			<span class="logo-preview"><Wordmark height="1.4rem" catalog dot={logoDot} /></span>
			<span class="layout-label">Catalog</span>
		</button>
		<button type="button" class="layout-card" class:picked={logoKind === 'cat'} onclick={() => chooseLogoKind('cat')}>
			<span class="logo-preview"><Wordmark height="1.4rem" catalog ears dot={logoDot} /></span>
			<span class="layout-label">Cat ears</span>
		</button>
		{#if themePack(theme) || logoKind === 'theme'}
			<button type="button" class="layout-card" class:picked={logoKind === 'theme'} onclick={() => chooseLogoKind('theme')}>
				<span class="logo-preview">
					{#if themePack(theme)}<Wordmark height="1.4rem" themeLogo={theme} />{:else}<Wordmark height="1.4rem" catalog dot={logoDot} />{/if}
				</span>
				<span class="layout-label">Theme logo</span>
			</button>
		{/if}
		<button type="button" class="layout-card" class:picked={logoKind === 'words'} onclick={() => chooseLogoKind('words')}>
			<span class="logo-preview logo-words">{logoWords.trim() || 'Your words'}</span>
			<span class="layout-label">Words</span>
		</button>
		<button type="button" class="layout-card" class:picked={logoKind === 'picture'} onclick={() => chooseLogoKind('picture')}>
			<span class="logo-preview">
				{#if data.logo.image}<img src={data.logo.image} alt="" />{:else}<span class="faint">No picture yet</span>{/if}
			</span>
			<span class="layout-label">Picture</span>
		</button>
	</div>

	{#if logoKind === 'catalog' || logoKind === 'cat'}
		<div class="logo-row">
			<input type="color" aria-label="Pick the dot's color" bind:value={logoDot} onchange={() => saveLogo({ dot: logoDot })} />
			<span>{logoKind === 'cat' ? 'Dot and ears color' : 'Dot color'}</span>
			{#if data.logo.dot}
				<button type="button" class="btn" onclick={() => { logoDot = PINK; void saveLogo({ dot: '' }); }}>Reset</button>
			{/if}
		</div>
	{:else if logoKind === 'words'}
		<form class="logo-row" onsubmit={(e) => { e.preventDefault(); if (logoWords.trim()) void saveLogo({ kind: 'words' }); }}>
			<input type="text" bind:value={logoWords} maxlength={LOGO_WORDS_MOST} placeholder="Your words" aria-label="The logo's words" />
			<button type="submit" class="btn" disabled={!logoWords.trim()}>Use these words</button>
		</form>
	{:else}
		<div class="logo-row">
			<label class="btn" class:disabled={logoUploading}>
				{logoUploading ? 'Uploading…' : data.logo.image ? 'Change picture' : 'Choose picture'}
				<input type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.svg" onchange={chooseLogoPicture} disabled={logoUploading} hidden />
			</label>
			<span class="faint">A wide picture with a see-through background looks best.</span>
		</div>
		{#if data.logo.image}
			<!-- As it shows at the top of the sidebar: drag it to move it, the slider for its size. -->
			<div class="logo-adjust">
				<div
					class="logo-stage"
					role="slider"
					tabindex="-1"
					aria-label="Drag to move the logo"
					aria-valuenow={logoX}
					onpointerdown={(e) => {
						const img = (e.currentTarget as HTMLElement).querySelector('img');
						(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
						logoDrag = { x: e.clientX, y: e.clientY, fromX: logoX, fromY: logoY, width: img?.offsetWidth || 100, height: img?.offsetHeight || 30 };
					}}
					onpointermove={(e) => {
						if (!logoDrag) return;
						const clamp = (n: number) => Math.round(Math.min(LOGO_MOVE_MOST, Math.max(-LOGO_MOVE_MOST, n)));
						logoX = clamp(logoDrag.fromX + ((e.clientX - logoDrag.x) / logoDrag.width) * 100);
						logoY = clamp(logoDrag.fromY + ((e.clientY - logoDrag.y) / logoDrag.height) * 100);
					}}
					onpointerup={() => {
						if (!logoDrag) return;
						logoDrag = null;
						void saveLogo({});
					}}
				>
					<img
						src={data.logo.image}
						alt=""
						draggable="false"
						style:height="calc(1.75rem * {logoSize / 100})"
						style:transform="translate({logoX}%, {logoY}%)"
					/>
				</div>
				<label class="logo-size">
					Size
					<input type="range" min={LOGO_SIZE.least} max={LOGO_SIZE.most} step="5" bind:value={logoSize} onchange={() => saveLogo({})} />
					<span class="faint tabular">{logoSize}%</span>
				</label>
				<div class="logo-row">
					<span class="faint">Drag it to move it.</span>
					{#if logoSize !== 100 || logoX || logoY}
						<button type="button" class="btn" onclick={() => { logoSize = 100; logoX = 0; logoY = 0; void saveLogo({}); }}>Reset</button>
					{/if}
				</div>
			</div>
		{/if}
	{/if}
</section>

{#if data.desktopApp}
	<!-- The whole width: the maker needs room for its preview beside its choices. -->
	<section class="wide-full icon-section">
		<div class="head"><h2>App icon</h2></div>
		<p class="muted">On the desktop shortcut, the Start menu, the taskbar and Catalog's windows.</p>

		{#if iconError}<p class="msg bad" role="alert">{iconError}</p>{/if}

		<div class="icon-kinds">
			<button type="button" class="icon-kind" class:picked={iconKind === 'pink'} onclick={() => chooseIconKind('pink')}>
				<span class="icon-kind-pic"><span class="icon-circle" style:background={PINK}></span></span>
				<span class="layout-label">Catalog</span>
			</button>
			<button type="button" class="icon-kind" class:picked={iconKind === 'made'} onclick={() => chooseIconKind('made')}>
				<span class="icon-kind-pic"><img src={iconSvgUrl(iconKind === 'made' ? design : (showcase ?? design))} alt="" /></span>
				<span class="layout-label">Make your own</span>
			</button>
			<button type="button" class="icon-kind" class:picked={iconKind === 'picture'} onclick={() => chooseIconKind('picture')}>
				<span class="icon-kind-pic">
					{#if iconImage}<img src={iconImage} alt="" class:round={iconRound} />{:else}<span class="faint small">No picture</span>{/if}
				</span>
				<span class="layout-label">Picture</span>
			</button>
		</div>

		<!-- Any Catalog theme's icon, whichever theme is on. -->
		<p class="pack-title">Theme icons</p>
		<div class="theme-icons">
			{#each packsForIcons as t (t.value)}
				<button type="button" class="theme-icon" class:picked={iconKind === 'theme' && iconPack === t.value} onclick={() => chooseIconKind('theme', t.value)} title="{t.label}'s icon">
					<img src={iconSvgUrl(themeIconDesign(t.icon))} alt="" />
					<span class="theme-desc">{t.label}</span>
				</button>
			{/each}
		</div>

		{#if iconKind === 'made'}
			<div class="maker">
				<div class="maker-show">
					<div class="maker-big"><img src={iconSvgUrl(design)} alt="Your icon" /></div>
					<!-- As small as Windows shows it, on a dark and a light taskbar. -->
					<div class="maker-sizes dark">
						{#each [48, 32, 24, 16] as size (size)}<img src={iconSvgUrl(design)} alt="" width={size} height={size} />{/each}
					</div>
					<div class="maker-sizes light">
						{#each [48, 32, 24, 16] as size (size)}<img src={iconSvgUrl(design)} alt="" width={size} height={size} />{/each}
					</div>
					<div class="maker-actions">
						<button type="button" class="btn btn-primary" disabled={iconBusy || !designChanged} onclick={saveIcon}>
							{iconBusy ? 'Saving…' : designChanged ? 'Use this icon' : 'In use'}
						</button>
						<button type="button" class="btn" onclick={() => { design = randomDesign(); iconSaved = false; }}>Surprise me</button>
						<button type="button" class="btn" onclick={() => { design = { ...DEFAULT_DESIGN, extras: [] }; iconSaved = false; }}>Start over</button>
					</div>
				</div>

				<div class="maker-controls">
					<div class="maker-group">
						<span class="maker-name">Shape</span>
						<div class="maker-chips">
							{#each ICON_SHAPES as o (o.id)}
								<button type="button" class="maker-chip" class:picked={design.shape === o.id} onclick={() => setDesign({ shape: o.id })} title={o.label}>
									<img src={tryIt({ shape: o.id, mark: 'none', topper: 'none', extras: [] })} alt="" /><span>{o.label}</span>
								</button>
							{/each}
						</div>
					</div>

					<div class="maker-group">
						<span class="maker-name">Colors</span>
						<div class="maker-colors">
							<label class="maker-color"><input type="color" value={design.color} onchange={(e) => setDesign({ color: e.currentTarget.value, ...(design.topperColor === design.color ? { topperColor: e.currentTarget.value } : {}) })} />Main</label>
							<label class="maker-color"><input type="color" value={design.color2} onchange={(e) => setDesign({ color2: e.currentTarget.value })} />Second</label>
							<button type="button" class="btn small-btn" onclick={() => setDesign({ color: design.color2, color2: design.color })}>Swap</button>
						</div>
					</div>

					<div class="maker-group">
						<span class="maker-name">Fill</span>
						<div class="maker-chips">
							{#each ICON_FILLS as o (o.id)}
								<button type="button" class="maker-chip" class:picked={design.fill === o.id} onclick={() => setDesign({ fill: o.id })} title={o.label}>
									<img src={tryIt({ fill: o.id, mark: 'none', topper: 'none', extras: [] })} alt="" /><span>{o.label}</span>
								</button>
							{/each}
						</div>
					</div>

					<div class="maker-group">
						<span class="maker-name">Ring</span>
						<div class="maker-chips">
							{#each ICON_RINGS as o (o.id)}
								<button type="button" class="maker-chip" class:picked={design.ring === o.id} onclick={() => setDesign({ ring: o.id })} title={o.label}>
									<img src={tryIt({ ring: o.id, mark: 'none', topper: 'none', extras: [] })} alt="" /><span>{o.label}</span>
								</button>
							{/each}
						</div>
						{#if design.ring !== 'none'}
							<label class="maker-color"><input type="color" value={design.ringColor} onchange={(e) => setDesign({ ringColor: e.currentTarget.value })} />Ring color</label>
						{/if}
					</div>

					<div class="maker-group">
						<span class="maker-name">In the middle</span>
						<div class="maker-chips">
							{#each ICON_MARKS as o (o.id)}
								<button type="button" class="maker-chip" class:picked={design.mark === o.id} onclick={() => setDesign({ mark: o.id })} title={o.label}>
									<img src={tryIt({ mark: o.id, topper: 'none', extras: [] })} alt="" /><span>{o.label}</span>
								</button>
							{/each}
						</div>
						{#if design.mark !== 'none'}
							<div class="maker-colors">
								<label class="maker-color"><input type="color" value={design.markColor} onchange={(e) => setDesign({ markColor: e.currentTarget.value })} />Color</label>
								{#if design.mark === 'letter'}
									<input type="text" class="maker-letter" value={design.letter} maxlength="2" aria-label="The letter" oninput={(e) => { const v = e.currentTarget.value.trim(); if (v) setDesign({ letter: [...v].slice(0, 2).join('') }); }} />
								{/if}
								<label class="maker-slider">Size<input type="range" min="40" max="140" step="5" value={design.markSize} oninput={(e) => setDesign({ markSize: Number(e.currentTarget.value) })} /></label>
								<label class="maker-slider">Turn<input type="range" min="-45" max="45" step="5" value={design.markTurn} oninput={(e) => setDesign({ markTurn: Number(e.currentTarget.value) })} /></label>
							</div>
						{/if}
					</div>

					<div class="maker-group">
						<span class="maker-name">On top</span>
						<div class="maker-chips">
							{#each ICON_TOPPERS as o (o.id)}
								<button type="button" class="maker-chip" class:picked={design.topper === o.id} onclick={() => setDesign({ topper: o.id })} title={o.label}>
									<img src={tryIt({ topper: o.id, mark: 'none', extras: [] })} alt="" /><span>{o.label}</span>
								</button>
							{/each}
						</div>
						{#if design.topper !== 'none'}
							<label class="maker-color"><input type="color" value={design.topperColor} onchange={(e) => setDesign({ topperColor: e.currentTarget.value })} />Color</label>
						{/if}
					</div>

					<div class="maker-group">
						<span class="maker-name">Extras</span>
						<div class="maker-chips">
							{#each ICON_EXTRAS as o (o.id)}
								<button type="button" class="maker-chip" class:picked={design.extras.includes(o.id)} aria-pressed={design.extras.includes(o.id)} onclick={() => toggleExtra(o.id)} title={o.label}>
									<img src={tryIt({ extras: [o.id], mark: 'none', topper: 'none' })} alt="" /><span>{o.label}</span>
								</button>
							{/each}
						</div>
						{#if design.extras.includes('badge')}
							<label class="maker-color"><input type="color" value={design.badgeColor} onchange={(e) => setDesign({ badgeColor: e.currentTarget.value })} />Badge color</label>
						{/if}
					</div>

					<div class="maker-group">
						<span class="maker-name">Start from</span>
						<div class="maker-chips">
							<button type="button" class="maker-chip" onclick={() => { design = { ...DEFAULT_DESIGN, extras: [] }; iconSaved = false; }} title="Catalog">
								<img src={iconSvgUrl(DEFAULT_DESIGN)} alt="" /><span>Catalog</span>
							</button>
							{#each packsForIcons as t (t.value)}
								<button type="button" class="maker-chip" onclick={() => { design = themeIconDesign(t.icon); iconSaved = false; }} title={t.label}>
									<img src={iconSvgUrl(themeIconDesign(t.icon))} alt="" /><span>{t.label}</span>
								</button>
							{/each}
						</div>
					</div>
				</div>
			</div>
		{:else if iconKind === 'picture'}
			<div class="logo-row">
				<label class="btn" class:disabled={iconBusy}>
					{iconBusy ? 'Saving…' : iconImage ? 'Change picture' : 'Choose picture'}
					<input type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.svg" onchange={chooseIconPicture} disabled={iconBusy} hidden />
				</label>
				{#if iconImage}
					<label class="logo-check">
						<input type="checkbox" bind:checked={iconRound} onchange={saveIcon} />
						Round
					</label>
				{/if}
			</div>
			{#if iconImage}
				<div class="adjust-row">
					<PictureAdjust src={iconImage} bind:fit={iconFit} round={iconRound} width={160} onchange={saveIcon} />
				</div>
			{/if}
		{/if}
		<div class="logo-row">
			<button type="button" class="btn" onclick={refreshIcon} disabled={iconBusy || iconRefreshing}>
				{iconRefreshing ? 'Refreshing…' : 'Refresh icon'}
			</button>
			<span class="faint" role="status">
				{iconRefreshed ? 'The taskbar restarts in a moment.' : iconSaved ? 'Saved.' : 'If Windows still shows the old icon. The taskbar goes away for a few seconds.'}
			</span>
		</div>
	</section>
{/if}

<div class="group-label">Layout &amp; Navigation</div>

<section>
	<div class="head"><h2>Start page</h2></div>
	<p class="muted">Where Catalog opens when you launch it.</p>
	<div class="layout-options">
		<button type="button" class="layout-card" class:picked={openOn === 'new'} onclick={() => chooseOpenOn('new')}>
			<span class="layout-label">Home</span>
			<span class="layout-desc faint">Continue watching, new episodes &amp; trending</span>
		</button>
		<button type="button" class="layout-card" class:picked={openOn === 'library'} onclick={() => chooseOpenOn('library')}>
			<span class="layout-label">Library</span>
			<span class="layout-desc faint">Your saved movies, shows &amp; lists</span>
		</button>
	</div>
</section>

<section>
	<div class="head"><h2>Layout</h2></div>
	<p class="muted">How content fills the screen when the window is wide.</p>

	<div class="layout-options">
		<button
			type="button"
			class="layout-card"
			class:picked={!wideLayout}
			onclick={async () => { wideLayout = false; const b = new FormData(); b.set('wideLayout', '0'); await fetch('?/saveLayout', { method: 'POST', body: b }); window.location.reload(); }}
		>
			<span class="layout-preview centered-preview">
				<span class="layout-bar"></span>
				<span class="layout-grid">
					<span></span><span></span><span></span>
				</span>
			</span>
			<span class="layout-label">Centered</span>
			<span class="layout-desc faint">Content stays in the middle</span>
		</button>
		<button
			type="button"
			class="layout-card"
			class:picked={wideLayout}
			onclick={async () => { wideLayout = true; const b = new FormData(); b.set('wideLayout', '1'); await fetch('?/saveLayout', { method: 'POST', body: b }); window.location.reload(); }}
		>
			<span class="layout-preview wide-preview">
				<span class="layout-bar"></span>
				<span class="layout-grid">
					<span></span><span></span><span></span><span></span><span></span>
				</span>
			</span>
			<span class="layout-label">Wide</span>
			<span class="layout-desc faint">Uses the full window width</span>
		</button>
	</div>

	<p class="muted side-intro">Where the navigation menu sits (drag items directly on it to reorder, or right-click to hide).</p>
	<div class="layout-options">
		<button type="button" class="layout-card" class:picked={!sideNav} onclick={() => chooseSideNav(false)}>
			<span class="layout-preview top-preview">
				<span class="top-strip"></span>
				<span class="layout-grid">
					<span></span><span></span><span></span>
				</span>
			</span>
			<span class="layout-label">Top bar</span>
			<span class="layout-desc faint">No sidebar — navigation across the top</span>
		</button>
		<button type="button" class="layout-card" class:picked={sideNav} onclick={() => chooseSideNav(true)}>
			<span class="layout-preview side-preview">
				<span class="side-strip"></span>
				<span class="side-page">
					<span class="layout-bar"></span>
					<span class="layout-grid">
						<span></span><span></span><span></span>
					</span>
				</span>
			</span>
			<span class="layout-label">Sidebar</span>
			<span class="layout-desc faint">Always one click on the left</span>
		</button>
	</div>
</section>

<div class="group-label">Pages &amp; Sections</div>

<section>
	<div class="head"><h2>Home</h2></div>
	<p class="muted">Featured slideshow at the top of Home (you can also right-click the slideshow banner).</p>
	<div class="hero-modes" role="radiogroup" aria-label="Home slideshow">
		{#each HOME_HERO_MODES as m (m.key)}
			<button type="button" class="pill-choice" class:on={homeHero === m.key} role="radio" aria-checked={homeHero === m.key} onclick={() => chooseHomeHero(m.key)}>
				{m.label}
			</button>
		{/each}
	</div>
	<p class="muted" style="margin-top: 14px">Slideshow size on Home.</p>
	<div class="hero-modes" role="radiogroup" aria-label="Home slideshow size">
		{#each HOME_HERO_SIZES as s (s.key)}
			<button type="button" class="pill-choice" class:on={homeHeroSize === s.key} role="radio" aria-checked={homeHeroSize === s.key} onclick={() => chooseHomeHeroSize(s.key)}>
				{s.label}
			</button>
		{/each}
	</div>
	<p class="muted" style="margin-top: 14px">Title style on Home.</p>
	<div class="hero-modes" role="radiogroup" aria-label="Home title style">
		<button type="button" class="pill-choice" class:on={homeLogos} role="radio" aria-checked={homeLogos} onclick={() => chooseHomeLogos(true)}>
			Custom image titles
		</button>
		<button type="button" class="pill-choice" class:on={!homeLogos} role="radio" aria-checked={!homeLogos} onclick={() => chooseHomeLogos(false)}>
			Plain text titles
		</button>
	</div>
	<p class="muted" style="margin-top: 14px">The sections Home shows. You can also right-click a section's heading on Home.</p>
	<div class="checks">
		{#each HOME_SECTIONS as one (one.key)}
			{@const shown = !hiddenHome.includes(one.key)}
			<label class="chip-check" class:on={shown}>
				<input type="checkbox" checked={shown} onchange={(e) => saveHiddenList(toggleIn(hiddenHome, one.key, e.currentTarget.checked), 'home')} />
				<span class="chip-dot" aria-hidden="true"></span>
				<span>{one.label}</span>
			</label>
		{/each}
		{#if data.wrapped}
			<label class="chip-check" class:on={data.wrapped.shown}>
				<input type="checkbox" checked={data.wrapped.shown} onchange={(e) => showWrapped(data.wrapped!.year, e.currentTarget.checked)} />
				<span class="chip-dot" aria-hidden="true"></span>
				<span>{data.wrapped.year} Wrapped</span>
			</label>
		{/if}
	</div>
</section>

<section>
	<div class="head"><h2>Library cards</h2></div>
	<p class="muted">The cards at the top of the library. You can also right-click a card. Hiding a tab in the sidebar leaves its card.</p>
	<div class="checks">
		{#each tileChoices as one (one.key)}
			{@const shown = !hiddenTiles.includes(one.key)}
			<label class="chip-check" class:on={shown}>
				<input type="checkbox" checked={shown} onchange={(e) => saveHiddenList(toggleIn(hiddenTiles, one.key, e.currentTarget.checked), 'tiles')} />
				<span class="chip-dot" aria-hidden="true"></span>
				<span>{one.label}</span>
			</label>
		{/each}
	</div>
</section>

<section>
	<div class="head"><h2>Browse</h2></div>
	<p class="muted">Choose a visual style for Browse tab headings, or turn styling off with Plain.</p>
	<div class="segmented heading-style-picker" role="radiogroup" aria-label="Browse tab heading style">
		{#each HEADING_STYLES as opt (opt.id)}
			<button type="button" role="radio" aria-checked={browseHeadingStyle === opt.id} class:on={browseHeadingStyle === opt.id} onclick={() => setBrowseHeadingStyle(opt.id)}>{opt.label}</button>
		{/each}
	</div>
	<p class="muted" style="margin-top: 14px;">Allow 18+ content (erotica &amp; adult titles) in Browse.</p>
	<div class="segmented" role="radiogroup" aria-label="Allow 18+ in Browse">
		<button type="button" role="radio" aria-checked={!allowAdultFilter} class:on={!allowAdultFilter} onclick={() => setAllowAdultFilter(false)}>Off</button>
		<button type="button" role="radio" aria-checked={allowAdultFilter} class:on={allowAdultFilter} onclick={() => setAllowAdultFilter(true)}>Allow 18+</button>
	</div>
</section>

<section>
	<div class="head"><h2>Text and shape</h2></div>

	<div class="look-grid">
		<div class="look-field font-picker">
			<span>Headings</span>
			<button type="button" class="font-trigger" aria-expanded={openFontMenu === 'heading'} onclick={() => (openFontMenu = openFontMenu === 'heading' ? null : 'heading')}>
				<span style:font-family={fontOf(look.heading, true)}>{fontLabel(look.heading)}</span>
				<span class="chev" aria-hidden="true">▾</span>
			</button>
			{#if openFontMenu === 'heading'}
				<div class="font-menu" role="listbox" aria-label="Heading font">
					{#each FONTS as f (f.value)}
						<button
							type="button"
							role="option"
							aria-selected={look.heading === f.value}
							class="font-opt"
							class:picked={look.heading === f.value}
							style:font-family={fontOf(f.value, true)}
							onclick={() => { setLook({ heading: f.value }); openFontMenu = null; }}
						>
							{f.label}
						</button>
					{/each}
					{#if (look.customFonts ?? []).length}
						<div class="font-menu-sep" aria-hidden="true"></div>
						<p class="font-menu-label">Your fonts</p>
						{#each look.customFonts ?? [] as f (f.id)}
							<div class="font-row">
								<button
									type="button"
									role="option"
									aria-selected={look.heading === customFontValue(f.id)}
									class="font-opt"
									class:picked={look.heading === customFontValue(f.id)}
									style:font-family={fontOf(customFontValue(f.id), true)}
									onclick={() => { setLook({ heading: customFontValue(f.id) }); openFontMenu = null; }}
								>
									{f.label}
								</button>
								<button type="button" class="font-remove" title="Remove" aria-label="Remove {f.label}" onclick={() => removeFont(f)}>×</button>
							</div>
						{/each}
					{/if}
				</div>
			{/if}
		</div>
		<div class="look-field font-picker">
			<span>Text</span>
			<button type="button" class="font-trigger" aria-expanded={openFontMenu === 'body'} onclick={() => (openFontMenu = openFontMenu === 'body' ? null : 'body')}>
				<span style:font-family={fontOf(look.body, false)}>{fontLabel(look.body)}</span>
				<span class="chev" aria-hidden="true">▾</span>
			</button>
			{#if openFontMenu === 'body'}
				<div class="font-menu" role="listbox" aria-label="Text font">
					{#each FONTS as f (f.value)}
						<button
							type="button"
							role="option"
							aria-selected={look.body === f.value}
							class="font-opt"
							class:picked={look.body === f.value}
							style:font-family={fontOf(f.value, false)}
							onclick={() => { setLook({ body: f.value }); openFontMenu = null; }}
						>
							{f.label}
						</button>
					{/each}
					{#if (look.customFonts ?? []).length}
						<div class="font-menu-sep" aria-hidden="true"></div>
						<p class="font-menu-label">Your fonts</p>
						{#each look.customFonts ?? [] as f (f.id)}
							<div class="font-row">
								<button
									type="button"
									role="option"
									aria-selected={look.body === customFontValue(f.id)}
									class="font-opt"
									class:picked={look.body === customFontValue(f.id)}
									style:font-family={fontOf(customFontValue(f.id), false)}
									onclick={() => { setLook({ body: customFontValue(f.id) }); openFontMenu = null; }}
								>
									{f.label}
								</button>
								<button type="button" class="font-remove" title="Remove" aria-label="Remove {f.label}" onclick={() => removeFont(f)}>×</button>
							</div>
						{/each}
					{/if}
				</div>
			{/if}
		</div>
	</div>
	<div class="font-sample">
		<strong style:font-family={fontOf(look.heading, true)}>The Apothecary Diaries</strong>
		<span style:font-family={fontOf(look.body, false)}>Maomao has returned to her old life as a pharmacist.</span>
	</div>
	<div class="custom-font-tools">
		<button type="button" class="btn" disabled={fontUploading} onclick={() => fontInput?.click()}>Add a font</button>
		<input bind:this={fontInput} type="file" accept=".ttf,.otf,.woff,.woff2" onchange={addFont} class="font-file-input" tabindex="-1" aria-hidden="true" />
		<span class="muted">TTF, OTF, WOFF or WOFF2, up to 20 MB.</span>
	</div>
	{#if fontError}<p class="font-error" role="alert">{fontError}</p>{/if}

	<p class="muted">Text size</p>
	<div class="segmented" role="radiogroup" aria-label="Text size">
		{#each TEXT_SIZES as size (size.value)}
			<button type="button" role="radio" aria-checked={look.text === size.value} class:on={look.text === size.value} onclick={() => setLook({ text: size.value })}>{size.label}</button>
		{/each}
	</div>

	<p class="muted">Corners</p>
	<div class="segmented" role="radiogroup" aria-label="Corners">
		{#each CORNERS as corner (corner.value)}
			<button type="button" role="radio" aria-checked={look.corners === corner.value} class:on={look.corners === corner.value} style:border-radius="{corner.radius}px" onclick={() => setLook({ corners: corner.value })}>{corner.label}</button>
		{/each}
	</div>

	<p class="muted">Status badges</p>
	<div class="segmented" role="radiogroup" aria-label="Status badges">
		<button type="button" role="radio" aria-checked={look.badges !== 'pill'} class:on={look.badges !== 'pill'} style:border-radius="var(--radius-sm)" onclick={() => setLook({ badges: 'square' })}>Rectangular</button>
		<button type="button" role="radio" aria-checked={look.badges === 'pill'} class:on={look.badges === 'pill'} style:border-radius="999px" onclick={() => setLook({ badges: 'pill' })}>Rounded</button>
	</div>

	<p class="muted">Poster size</p>
	<div class="segmented" role="radiogroup" aria-label="Poster size">
		{#each POSTER_SIZES as size (size.value)}
			<button type="button" role="radio" aria-checked={look.posters === size.value} class:on={look.posters === size.value} onclick={() => setLook({ posters: size.value })}>{size.label}</button>
		{/each}
	</div>

	<label class="check">
		<input type="checkbox" checked={look.motion === 'reduced'} onchange={(e) => setLook({ motion: e.currentTarget.checked ? 'reduced' : 'full' })} />
		Less movement (no animations or sliding)
	</label>

	<button type="button" class="btn" onclick={() => setLook({ heading: '', body: '', text: 100, corners: '', posters: 100, motion: 'full' })}>Back to Catalog's own</button>
</section>

<section>
	<div class="head"><h2>Ratings</h2></div>
	<p class="muted">Your ratings are out of 10 either way.</p>

	<div class="layout-options">
		<button type="button" class="layout-card" class:picked={ratingStars === 5} onclick={() => chooseRatingStars(5)}>
			<span class="star-preview" aria-hidden="true">
				{#each [1, 2, 3, 4, 5] as n (n)}<svg viewBox="0 0 24 24" class:half={n === 5}><path d={STAR} /></svg>{/each}
			</span>
			<span class="layout-label">5 stars</span>
			<span class="layout-desc faint">4½ stars is 9</span>
		</button>
		<button type="button" class="layout-card" class:picked={ratingStars === 10} onclick={() => chooseRatingStars(10)}>
			<span class="star-preview ten" aria-hidden="true">
				{#each [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as n (n)}<svg viewBox="0 0 24 24" class:half={n === 9} class:off={n === 10}><path d={STAR} /></svg>{/each}
			</span>
			<span class="layout-label">10 stars</span>
			<span class="layout-desc faint">8½ stars is 8.5</span>
		</button>
	</div>
</section>

<section>
	<div class="head"><h2>Sorting</h2></div>
	<p class="muted">Hide the sort options you don't use.</p>

	<div class="sorts">
		{#each SORT_GROUPS as group (group.key)}
			<fieldset>
				<legend>{group.label}</legend>
				<div class="sort-chips">
					{#each SORTS.filter((one) => one.group === group.key) as option (option.value)}
						{@const shown = !data.hiddenSorts.includes(option.value)}
						<label class="chip-check" class:on={shown}>
							<input
								type="checkbox"
								value={option.value}
								checked={shown}
								onchange={async (e) => {
									const checked = e.currentTarget.checked;
									if (checked) {
										data.hiddenSorts = data.hiddenSorts.filter((v: string) => v !== option.value);
									} else {
										data.hiddenSorts = [...data.hiddenSorts, option.value];
									}
									const body = new FormData();
									for (const s of SORTS) {
										if (!data.hiddenSorts.includes(s.value)) body.append('sort', s.value);
									}
									await fetch('?/saveSorts', { method: 'POST', body });
								}}
							/>
							<span class="chip-dot" aria-hidden="true"></span>
							<span>{option.label}</span>
						</label>
					{/each}
				</div>
			</fieldset>
		{/each}
	</div>
</section>
<!-- Hidden until Personalization is pressed 7 times in a row (src/lib/codeBox.svelte.ts). -->
{#if scrambling}
	<WordScramble
		turningOn={scrambling === 'on'}
		refresh={invalidateAll}
		done={() => {
			scrambling = null;
			codeText = '';
		}}
	/>
{/if}
{#if altMode || codeBox.shown}
<section>
	<div class="head"><h2>Code</h2></div>
	{#if altMode}
		<div class="code-row">
			<span class="muted">On</span>
			<button type="button" class="btn" onclick={() => applyCode(true)}>Turn off</button>
		</div>
	{:else}
		<form
			class="code-row"
			onsubmit={(e) => {
				e.preventDefault();
				applyCode();
			}}
		>
			<input type="text" inputmode="numeric" autocomplete="off" placeholder="Enter a code" aria-label="Code" bind:value={codeText} />
			<button type="submit" class="btn" disabled={!codeText.trim()}>Apply</button>
		</form>
		{#if codeError}<p class="msg bad" role="alert">{codeError}</p>{/if}
	{/if}
</section>
{/if}

<div class="group-label">Reset</div>

<section class="reset-all-card">
	<div class="head"><h2>Reset everything to default</h2></div>
	<p class="muted">Restore theme, accent color, background, logo, layout, home sections, library cards, Browse 18+ filter, typography, ratings, and sorting back to Catalog's original defaults.</p>
	{#if !confirmResetAll}
		<button type="button" class="btn btn-danger" onclick={() => (confirmResetAll = true)}>Reset everything to default</button>
	{:else}
		<div class="confirm-box" role="alertdialog" aria-label="Confirm reset">
			<p><strong>Are you sure?</strong> This resets every personalization setting back to default.</p>
			<div class="confirm-actions">
				<button type="button" class="btn btn-danger" disabled={resettingAll} onclick={resetEverything}>
					{resettingAll ? 'Resetting…' : 'Yes, reset everything'}
				</button>
				<button type="button" class="btn" disabled={resettingAll} onclick={() => (confirmResetAll = false)}>Cancel</button>
			</div>
		</div>
	{/if}
</section>
</div>

<style>
	.reset-all-card {
		border-color: color-mix(in srgb, var(--danger, #e5534b) 35%, var(--rule));
	}
	.confirm-box {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px 14px;
		border-radius: var(--radius-sm);
		border: 1px solid color-mix(in srgb, var(--danger, #e5534b) 45%, var(--rule));
		background: color-mix(in srgb, var(--danger, #e5534b) 8%, var(--surface-2));
		width: 100%;
		box-sizing: border-box;
	}
	.confirm-box p {
		margin: 0;
		font-size: 0.9rem;
	}
	.confirm-actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.code-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.code-row input {
		width: 160px;
	}

	.sections {
		display: flex;
		flex-direction: column;
		gap: 28px;
	}

	.group-label {
		column-span: all;
		break-after: avoid;
		font-size: 0.74rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		padding-top: 18px;
		border-top: 1px solid var(--rule);
		margin-top: 4px;
		margin-bottom: 14px;
		width: 100%;
	}
	.group-label:first-child {
		border-top: none;
		padding-top: 0;
		margin-top: 0;
	}

	.font-picker {
		position: relative;
	}
	.font-trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		width: 100%;
		padding: 8px 12px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		background: var(--surface);
		color: var(--ink);
		font-size: 0.95rem;
		cursor: pointer;
		text-align: left;
	}
	.font-trigger:hover {
		border-color: var(--ink-faint);
	}
	.font-trigger .chev {
		font-size: 0.75rem;
		color: var(--ink-faint);
	}
	.font-menu {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		right: 0;
		z-index: 40;
		max-height: 260px;
		overflow-y: auto;
		background: var(--surface);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		box-shadow: 0 12px 28px rgb(0 0 0 / 35%);
		padding: 4px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.font-opt {
		display: block;
		width: 100%;
		padding: 7px 10px;
		border: none;
		border-radius: calc(var(--radius-sm) - 2px);
		background: transparent;
		color: var(--ink);
		font-size: 0.96rem;
		text-align: left;
		cursor: pointer;
	}
	.font-opt:hover {
		background: var(--surface-2);
	}
	.font-opt.picked {
		background: var(--accent-bg);
		color: var(--accent);
	}
	.font-menu-sep {
		height: 1px;
		margin: 4px 2px;
		background: var(--rule);
	}
	.font-menu-label {
		margin: 2px 10px 2px;
		color: var(--ink-faint);
		font-size: 0.68rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.font-row {
		display: flex;
		align-items: stretch;
		gap: 4px;
	}
	.font-row .font-opt {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.font-remove {
		flex: none;
		width: 32px;
		padding: 0;
		border: 0;
		border-radius: calc(var(--radius-sm) - 2px);
		background: transparent;
		color: var(--ink-faint);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}
	.font-remove:hover {
		background: var(--accent-bg);
		color: var(--accent);
	}
	.custom-font-tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		font-size: 0.8rem;
	}
	.font-file-input {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		opacity: 0;
		pointer-events: none;
	}
	.font-error {
		margin: 0;
		color: var(--warn);
		font-size: 0.8rem;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 14px;
		align-items: flex-start;
		width: 100%;
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: var(--radius-md);
		padding: 20px 22px;
		box-sizing: border-box;
	}

	.checks,
	.sort-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		width: 100%;
	}
	.chip-check {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 7px 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--ink-faint);
		font-size: 0.87rem;
		font-weight: 500;
		cursor: pointer;
		user-select: none;
		transition: background 140ms, border-color 140ms, color 140ms, transform 120ms;
	}
	.chip-check input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
		margin: 0;
		pointer-events: none;
	}
	.chip-check:hover {
		border-color: var(--line-strong);
		color: var(--ink);
	}
	.chip-check:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.chip-check.on {
		background: color-mix(in srgb, var(--accent) 14%, var(--surface));
		border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
		color: var(--ink);
	}
	.chip-dot {
		width: 14px;
		height: 14px;
		border-radius: 999px;
		border: 1.5px solid var(--line-strong);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		transition: background 140ms, border-color 140ms;
	}
	.chip-check.on .chip-dot {
		background: var(--accent);
		border-color: var(--accent);
	}
	.chip-check.on .chip-dot::after {
		content: '';
		width: 6px;
		height: 3.5px;
		border-left: 1.8px solid var(--accent-ink, #fff);
		border-bottom: 1.8px solid var(--accent-ink, #fff);
		transform: rotate(-45deg) translate(0.5px, -0.5px);
	}
	.look-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 18px;
	}
	.look-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 220px;
	}
	.look-field span {
		font-size: 0.85rem;
		color: var(--ink-soft);
	}
	.font-sample {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 12px 14px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		width: min(100%, 520px);
	}
	.font-sample strong {
		font-size: 1.4rem;
		font-weight: 600;
	}
	.segmented {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: -8px;
	}
	.segmented button {
		font: inherit;
		font-size: 0.9rem;
		padding: 6px 14px;
		border: 1px solid var(--rule-firm);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink);
		cursor: pointer;
	}
	.segmented button.on {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
	}

	.head {
		width: 100%;
		border-bottom: 1px solid var(--rule);
		padding-bottom: 8px;
	}

	h2 {
		font-size: 1.1rem;
	}

	.sorts {
		display: flex;
		flex-direction: column;
		gap: 18px;
		align-items: flex-start;
		width: 100%;
	}

	fieldset {
		border: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}

	legend {
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		padding: 0 0 6px;
	}

	.toggle {
		display: inline-flex;
		/* Only the box and its words take a click (a stretched row turned "Keep my friends list private" off from the far right, 2026-11-18). */
		align-self: flex-start;
		max-width: 100%;
		align-items: center;
		gap: 8px;
		font-size: 0.9rem;
		color: var(--ink-soft);
		cursor: pointer;
	}

	.toggle input {
		width: auto;
	}

	.muted {
		font-size: 0.93rem;
		margin: 0;
	}

	.msg {
		border-radius: var(--radius-sm);
		padding: 9px 13px;
		margin: 0;
		font-size: 0.89rem;
	}

	.bad {
		background: var(--accent-bg);
		border: 1px solid var(--accent);
		color: var(--accent);
	}

	.good {
		background: var(--good-bg);
		border: 1px solid var(--good);
		color: var(--good);
	}

	.accent-form {
		display: flex;
		flex-direction: column;
		gap: 12px;
		width: 100%;
	}

	.swatches {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.swatch {
		width: 34px;
		height: 34px;
		border-radius: 50%;
		border: 2px solid transparent;
		box-shadow: inset 0 0 0 1px rgb(0 0 0 / 15%);
		cursor: pointer;
		padding: 0;
	}

	.swatch.picked {
		border-color: var(--ink);
	}

	.accent-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.accent-row input[type='color'] {
		width: 52px;
		height: 36px;
		padding: 2px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		background: var(--surface);
		cursor: pointer;
	}

	.hex {
		font-family: var(--mono);
		font-size: 0.88rem;
		width: 8.5em;
		flex: 0 0 auto;
		text-transform: lowercase;
	}

	.hint {
		font-size: 0.8rem;
		margin: 0;
	}

	.hint code {
		font-family: var(--mono);
		font-size: 0.85em;
	}

	/*
	 * Theme cards: one size and one gap everywhere. The basic themes share the row evenly, and so
	 * do the seven Catalog themes.
	 */
	.theme-section {
		container-type: inline-size;
	}

	.theme-options {
		display: grid;
		width: 100%;
		grid-template-columns: repeat(9, minmax(0, 1fr));
		gap: 12px;
	}
	/* Not room for nine across: three rows of three, each card on its side. */
	@container (max-width: 900px) {
		.theme-options {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.theme-options .theme-card {
			display: grid;
			grid-template-columns: auto 1fr;
			grid-template-rows: auto auto;
			column-gap: 12px;
			row-gap: 2px;
			align-items: center;
			padding: 10px 12px;
			text-align: left;
		}
		.theme-options .theme-card > :first-child {
			grid-row: span 2;
		}
	}
	/* A phone: on their side the names were cut off ("Syster", "Midni"). Standing up, name only. */
	@container (max-width: 520px) {
		.theme-options .theme-card {
			display: flex;
			flex-direction: column;
			align-items: center;
			gap: 6px;
			padding: 12px 6px 10px;
			text-align: center;
		}
		.theme-options .theme-desc {
			display: none;
		}
	}

	.theme-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 14px 10px 12px;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		cursor: pointer;
		min-width: 0;
		text-align: center;
	}

	.theme-card.picked {
		border-color: var(--accent);
	}

	.pack-title {
		margin: 26px 0 12px;
		font-family: var(--body);
		font-size: 0.85rem;
		font-weight: 600;
		letter-spacing: 0;
		text-transform: none;
		color: var(--ink-soft);
	}

	/* Seven Catalog themes: one row of seven when there's room, like the basic themes' row. */
	.pack-options {
		display: grid;
		width: 100%;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 12px;
	}
	@container (max-width: 900px) {
		.pack-options { grid-template-columns: repeat(4, minmax(0, 1fr)); }
	}
	@media (max-width: 560px) {
		.pack-options { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}

	.pack-card {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
		padding: 10px;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		cursor: pointer;
		text-align: left;
		color: inherit;
		font: inherit;
		min-width: 0;
	}

	.pack-card-wrap {
		position: relative;
		display: grid;
		min-width: 0;
	}

	/* Preview, over the corner of the card's picture; shown when the card is pointed at or reached by keyboard. */
	.pack-preview {
		position: absolute;
		top: 16px;
		right: 16px;
		padding: 3px 9px;
		border: 0;
		border-radius: 999px;
		background: rgb(0 0 0 / 62%);
		color: #fff;
		font: inherit;
		font-size: 0.72rem;
		font-weight: 600;
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.15s ease;
	}
	.pack-card-wrap:hover .pack-preview,
	.pack-preview:focus-visible {
		opacity: 1;
	}
	@media (hover: none) {
		.pack-preview {
			opacity: 1;
		}
	}

	.pack-card:hover {
		border-color: var(--ink-faint);
	}

	.pack-card.picked {
		border-color: var(--accent);
	}

	.pack-swatch {
		position: relative;
		width: 100%;
		height: 92px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--rule-firm);
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
	}

	.pack-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 0 4px 2px;
		min-width: 0;
	}

	.pack-scene {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}

	.pack-word {
		position: relative;
		display: flex;
		justify-content: center;
		line-height: 1;
		white-space: nowrap;
		max-width: 86%;
	}

	.pack-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 5px;
	}

	.pack-note {
		margin: 14px 0 0;
		font-size: 0.82rem;
	}

	.custom {
		margin-top: 14px;
	}

	.theme-card:hover {
		border-color: var(--ink-faint);
	}

	.theme-swatch {
		width: 44px;
		height: 30px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--rule-firm);
	}

	.theme-swatch.system {
		background: linear-gradient(135deg, #f1f3f1 50%, #111614 50%);
	}

	/* The Custom card's swatch: its background, with cards, text and accent stripes on it. */
	.custom-swatch {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		padding: 5px;
	}

	.custom-swatch span {
		flex: 1;
		height: 60%;
		border-radius: 2px;
	}

	.custom-swatch span:nth-child(2) {
		height: 30%;
	}

	/* The Custom theme's colours: a picker, the name, and the exact hex code for each. */
	.custom {
		display: flex;
		flex-direction: column;
		gap: 12px;
		width: 100%;
		padding: 16px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.custom-colours {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 270px), 1fr));
		gap: 10px 22px;
	}

	.custom-row {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.custom-row input[type='color'] {
		flex: none;
		width: 40px;
		height: 32px;
		padding: 2px;
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		background: var(--surface);
		cursor: pointer;
	}

	.custom-name {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		line-height: 1.25;
	}

	.custom-label {
		font-size: 0.88rem;
		font-weight: 600;
	}

	.custom-hint {
		font-size: 0.74rem;
	}

	.custom-row .hex {
		width: 6.6em;
	}

	.hex.wrong {
		border-color: var(--accent);
	}

	.custom-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		font-size: 0.85rem;
	}

	.custom-actions .copy {
		margin-left: auto;
	}

	.theme-label {
		font-size: 0.88rem;
		font-weight: 600;
	}

	.theme-desc {
		font-size: 0.72rem;
	}

	/* Logo and app icon */
	.logo-preview,
	.icon-preview {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 44px;
		max-width: 100%;
		overflow: hidden;
	}

	.logo-preview img {
		max-height: 36px;
		max-width: 140px;
		object-fit: contain;
	}

	.logo-words {
		font-weight: 800;
		letter-spacing: -0.03em;
		font-size: 1.15rem;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.icon-circle {
		width: 36px;
		height: 36px;
		border-radius: 50%;
	}
	.pack-drawn-word :global(.pack-drawn) { fill: currentColor; }

	.icon-preview img {
		width: 36px;
		height: 36px;
		object-fit: cover;
		border-radius: 6px;
	}

	.icon-preview img.round {
		border-radius: 50%;
	}

	/* App icon: the three kinds, the theme icons, then the maker. Same sizes and gaps as the themes. */
	.icon-kinds {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 12px;
		width: 100%;
	}
	.icon-kind {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 12px 14px;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: inherit;
		font: inherit;
		cursor: pointer;
		text-align: left;
		min-width: 0;
	}
	.icon-kind:hover { border-color: var(--ink-faint); }
	.icon-kind.picked { border-color: var(--accent); }
	.icon-kind-pic {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 48px;
		height: 48px;
		flex: none;
	}
	.icon-kind-pic img,
	.icon-kind-pic .icon-circle {
		width: 44px;
		height: 44px;
		object-fit: cover;
	}
	.icon-kind-pic img.round { border-radius: 50%; }

	.theme-icons {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 12px;
		width: 100%;
	}
	.theme-icon {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 12px 6px 10px;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		color: inherit;
		font: inherit;
		cursor: pointer;
		min-width: 0;
	}
	.theme-icon:hover { border-color: var(--ink-faint); }
	.theme-icon.picked { border-color: var(--accent); }
	.theme-icon img { width: 40px; height: 40px; }

	.maker {
		display: grid;
		grid-template-columns: 260px minmax(0, 1fr);
		gap: 24px;
		margin-top: 22px;
		padding-top: 22px;
		border-top: 1px solid var(--rule);
		width: 100%;
	}
	@media (max-width: 760px) {
		.maker { grid-template-columns: 1fr; }
	}
	.maker-show {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 12px;
		position: sticky;
		top: 16px;
		align-self: start;
	}
	/* A checkerboard behind the big one, so see-through parts show. */
	.maker-big {
		display: flex;
		align-items: center;
		justify-content: center;
		aspect-ratio: 1;
		border-radius: var(--radius);
		border: 1px solid var(--rule);
		background:
			repeating-conic-gradient(color-mix(in srgb, var(--ink) 6%, transparent) 0 25%, transparent 0 50%) 0 0 / 20px 20px,
			var(--sunk);
	}
	.maker-big img { width: 78%; height: 78%; }
	.maker-sizes {
		display: flex;
		align-items: center;
		justify-content: space-around;
		padding: 10px;
		border-radius: var(--radius-sm);
	}
	.maker-sizes.dark { background: #1c1c1c; }
	.maker-sizes.light { background: #f0f0f0; }
	.maker-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.maker-actions .btn-primary { flex: 1 1 100%; }

	.maker-controls {
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-width: 0;
	}
	.maker-group {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.maker-name {
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-soft);
	}
	.maker-chips {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(66px, 1fr));
		gap: 8px;
	}
	.maker-chip {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 8px 4px 6px;
		border: 2px solid var(--rule);
		border-radius: var(--radius-sm);
		background: var(--surface);
		color: inherit;
		font: inherit;
		font-size: 0.72rem;
		cursor: pointer;
		min-width: 0;
	}
	.maker-chip:hover { border-color: var(--ink-faint); }
	.maker-chip.picked { border-color: var(--accent); background: var(--accent-bg, var(--surface)); }
	.maker-chip img { width: 38px; height: 38px; }
	.maker-chip span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
	.maker-colors {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 14px;
	}
	.maker-color,
	.maker-slider {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 0.85rem;
	}
	.maker-color input[type='color'] {
		width: 42px;
		height: 32px;
		min-width: 42px;
		padding: 2px;
		border: 1px solid var(--rule-firm);
		border-radius: 8px;
		background: var(--surface);
		cursor: pointer;
	}
	.maker-slider input { width: 120px; }
	.maker-letter {
		width: 4em;
		text-align: center;
		font-weight: 700;
	}
	.small-btn { padding: 4px 12px; font-size: 0.82rem; }

	.logo-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		margin-top: 12px;
	}

	.logo-row input[type='text'] {
		width: min(100%, 16em);
	}

	/* The logo picture's size and place, in a strip like the sidebar's top. */
	.logo-adjust {
		margin-top: 14px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-width: 320px;
	}

	.logo-stage {
		display: flex;
		align-items: center;
		height: 64px;
		padding: 0 16px;
		overflow: hidden;
		border: 1px dashed var(--rule-firm);
		border-radius: var(--radius);
		background: var(--surface);
		cursor: grab;
		touch-action: none;
		user-select: none;
	}

	.logo-stage:active {
		cursor: grabbing;
	}

	.logo-stage img {
		display: block;
		width: auto;
		max-width: 100%;
		pointer-events: none;
	}

	.logo-size {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.logo-size input {
		flex: 1;
		accent-color: var(--accent);
	}

	/* The app icon's picture, moved and zoomed in its square. */
	.adjust-row {
		margin-top: 14px;
	}

	.logo-row .disabled {
		opacity: 0.6;
		pointer-events: none;
	}

	.logo-check {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.background-row {
		display: flex;
		align-items: center;
		gap: 14px;
		flex-wrap: wrap;
	}

	.background-thumb {
		position: relative;
		width: 160px;
		height: 90px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--rule-firm);
		background-size: cover;
		background-position: center;
		overflow: hidden;
	}

	.background-thumb-video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.background-thumb-dim {
		position: absolute;
		inset: 0;
		background: var(--paper);
	}

	.background-actions {
		display: flex;
		gap: 8px;
	}

	.background-actions .disabled {
		opacity: 0.6;
		pointer-events: none;
	}

	.sliders {
		display: flex;
		flex-direction: column;
		gap: 10px;
		width: min(100%, 420px);
	}

	.slider {
		display: grid;
		/* Dim/Blur are longer words in other languages; a fixed 48 px label column made them
		   paint across the range track. Let the label take its own width. */
		grid-template-columns: max-content minmax(0, 1fr) 44px;
		align-items: center;
		gap: 12px;
	}

	.slider input {
		width: 100%;
		accent-color: var(--accent);
	}

	/* Choice cards fill the row in even columns, one size each (a single column was a wall of cards). */
	.layout-options {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: 12px;
		margin-bottom: 14px;
		width: 100%;
	}

	.layout-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 16px 20px;
		border: 2px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		cursor: pointer;
		min-width: 0;
		padding-inline: 12px;
		text-align: center;
		transition: border-color 0.14s ease, background 0.14s ease;
	}

	/* The Ratings choice's little stars (the star colour is --star in src/app.css). */
	.star-preview {
		display: flex;
		gap: 2px;
		height: 60px;
		align-items: center;
	}

	.star-preview svg {
		width: 18px;
		height: 18px;
		fill: var(--star);
		stroke: var(--star);
		stroke-width: 1.4;
		stroke-linejoin: round;
	}

	.star-preview.ten svg {
		width: 12px;
		height: 12px;
	}

	.star-preview svg.half {
		fill: color-mix(in srgb, var(--star) 45%, transparent);
	}

	.star-preview svg.off {
		fill: none;
		stroke: var(--ink-faint);
	}

	.layout-card.picked {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent-bg) 55%, var(--surface));
	}

	.layout-card:hover {
		border-color: var(--ink-faint);
	}

	.layout-preview {
		width: 120px;
		height: 68px;
		background: var(--sunk);
		border: 1px solid var(--rule-firm);
		border-radius: var(--radius-sm);
		display: flex;
		flex-direction: column;
		gap: 5px;
		padding: 7px;
		overflow: hidden;
	}

	.top-preview {
		align-items: stretch;
	}

	.top-strip {
		height: 10px;
		border-radius: 2px;
		background: var(--accent);
		opacity: 0.55;
	}

	.centered-preview {
		align-items: center;
	}

	.wide-preview {
		align-items: stretch;
	}

	.side-intro {
		margin-top: 18px;
	}

	.side-preview {
		flex-direction: row;
	}

	.side-strip {
		width: 18px;
		border-radius: 2px;
		background: var(--accent);
		opacity: 0.5;
	}

	.side-page {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.side-page .layout-bar {
		width: 50%;
	}

	.layout-bar {
		height: 6px;
		border-radius: 2px;
		background: var(--rule-firm);
	}

	.centered-preview .layout-bar {
		width: 50%;
	}

	.wide-preview .layout-bar {
		width: 30%;
	}

	.layout-grid {
		display: flex;
		gap: 3px;
		flex: 1;
	}

	.centered-preview .layout-grid {
		width: 70%;
	}

	.layout-grid span {
		flex: 1;
		background: var(--rule);
		border-radius: 2px;
	}

	.layout-label {
		font-size: 0.88rem;
		font-weight: 600;
	}

	.layout-desc {
		font-size: 0.72rem;
	}

	.hero-modes {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 8px;
	}

	.pill-choice {
		padding: 6px 12px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface);
		color: var(--ink-soft);
		font-size: 0.84rem;
		font-weight: 500;
		cursor: pointer;
		transition: border-color 140ms, background 140ms, color 140ms;
	}

	.pill-choice:hover {
		border-color: var(--ink-faint);
		color: var(--ink);
	}

	.pill-choice.on {
		background: var(--accent-bg);
		border-color: var(--accent);
		color: var(--accent);
		font-weight: 600;
	}
</style>
