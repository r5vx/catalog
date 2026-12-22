<script lang="ts">
	import { page } from '$app/state';
	import { afterNavigate, goto } from '$app/navigation';
	import { beforeSettings } from '$lib/nav';
	import type { Snippet } from 'svelte';
	import { p } from '$lib/altText';
	import { pressedSection } from '$lib/codeBox.svelte';
	import { preloadSettings } from '$lib/settingsCache';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import type { LayoutData } from './$types';

	let { children, data }: { children: Snippet; data: LayoutData } = $props();
	const pm = $derived(page.data.altMode);
	$effect(() => {
		void preloadSettings(Boolean(data.owner));
	});

	const SUBTABS: Record<string, { label: string; tab: string }[]> = {
		'/settings/library': [
			{ label: 'Backup & Export', tab: 'backup' },
			{ label: 'Storage & Cache', tab: 'storage' },
			{ label: 'Files & Maintenance', tab: 'files' }
		],
		'/settings/playback': [
			{ label: 'General', tab: 'general' },
			{ label: 'Watch progress', tab: 'progress' },
			{ label: 'Stall log', tab: 'stops' }
		],
		'/settings/devices': [
			{ label: 'Watch on TV', tab: 'tv' },
			{ label: 'Phones', tab: 'phones' },
			{ label: 'PIN lock', tab: 'pin' }
		],
		'/settings/owner': [
			{ label: 'Problem reports', tab: 'reports' },
			{ label: 'Inventory', tab: 'inventory' },
			{ label: 'Sources', tab: 'sources' },
			{ label: 'Server use', tab: 'server' }
		]
	};

	let sectionMenu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	function openSectionMenu(event: MouseEvent, section: Section) {
		const subs = SUBTABS[section.href] ?? [];
		const items: MenuItem[] = [
			{ label: `Open ${section.label}`, run: () => goto(section.href) },
			...(subs.length ? ['-' as const, ...subs.map((s) => ({ label: s.label, run: () => goto(`${section.href}?tab=${s.tab}`) }))] : []),
			'-',
			{ label: 'Copy link', run: () => void navigator.clipboard?.writeText(`${location.origin}${section.href}`).catch(() => {}) }
		];
		sectionMenu = { at: menuAt(event, items.length), items };
	}

	type Section = {
		href: string;
		label: string;
		/** Which attention flag, if any, belongs to this section. */
		flag?: 'services' | 'updates';
	};

	const SECTIONS: Section[] = [
		{ href: '/settings/personalization', label: 'Personalization' },
		{ href: '/settings/language', label: 'Language' },
		{ href: '/settings/library', label: 'Library' },
		{ href: '/settings/playback', label: 'Playback' },
		{
			href: '/settings/services',
			label: 'Services',
			flag: 'services'
		},
		{ href: '/settings/devices', label: 'TV and phones' },
		{ href: '/settings/owner', label: 'Owner' },
		{ href: '/settings/online', label: 'Online' },
		{ href: '/settings/updates', label: 'Updates', flag: 'updates' }
	];

	const sections = $derived(
		SECTIONS.filter((one) => (one.href !== '/settings/owner' || data.owner) && (one.href !== '/settings/updates' || data.updateMode !== 'none'))
	);

	/**
	 * On a phone the two columns don't fit, so it behaves like a phone's own
	 * settings: the index is the list, and a section replaces it. On a wide
	 * screen both are visible at once.
	 */
	const atIndex = $derived(page.url.pathname === '/settings');

	const current = $derived(SECTIONS.find((one) => page.url.pathname.startsWith(one.href)));

	/**
	 * With the menu beside the page, picking a section keeps the scroll where it is (the menu is
	 * still where you clicked it). On a phone the section replaces the list, so it starts at the top.
	 * Same width as the phone layout in the styles below.
	 */
	let menuBeside = $state(true);
	$effect(() => {
		const wide = window.matchMedia('(min-width: 721px)');
		menuBeside = wide.matches;
		const changed = () => (menuBeside = wide.matches);
		wide.addEventListener('change', changed);
		return () => wide.removeEventListener('change', changed);
	});

	/** Back to the page Settings was opened from, at the same scroll position. */
	let backTo = $state({ url: '/', scrollY: 0 });
	$effect(() => {
		backTo = beforeSettings();
	});

	async function goBack(e: MouseEvent) {
		if (e.ctrlKey || e.metaKey || e.shiftKey) return; // let "open in new tab" work
		e.preventDefault();
		const { url, scrollY } = backTo;
		await goto(url, { noScroll: true });
		setTimeout(() => window.scrollTo(0, scrollY), 0);
	}

	/* ------------------------------------------------------------ search */

	/**
	 * Search across every Settings page (owner, 2026-12-05: "like Discord has"). The pages are read
	 * as they really are (each one's own HTML, read once when the box is first used), so the search
	 * never falls behind the settings: each section is its heading and everything written in it.
	 */
	type Found = { href: string; page: string; heading: string; text: string };
	let query = $state('');
	let index = $state<Found[] | null>(null);
	let indexing: Promise<void> | null = null;
	const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
	/** All the writing in an element, with a space between neighbouring pieces ("videos" and "posters" ran together). */
	function textOf(el: Element): string {
		const parts: string[] = [];
		const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
		return tidy(parts.join(' '));
	}

	function buildIndex() {
		indexing ??= (async () => {
			const found: Found[] = [];
			await Promise.all(
				sections.map(async (section) => {
					const read = async (href: string) => {
						const html = await fetch(href).then((r) => (r.ok ? r.text() : '')).catch(() => '');
						return html ? new DOMParser().parseFromString(html, 'text/html').querySelector('.panel') : null;
					};
					const add = (href: string, panel: Element) => {
						const parts = [...panel.querySelectorAll('section')].filter((s) => s.querySelector('h2, h3'));
						if (!parts.length) found.push({ href, page: section.label, heading: section.label, text: textOf(panel) });
						for (const part of parts) {
							const heading = tidy(part.querySelector('h2, h3')?.textContent ?? '');
							if (heading) found.push({ href, page: section.label, heading, text: textOf(part) });
						}
					};
					const panel = await read(section.href);
					if (!panel) return;
					add(section.href, panel);
					// A page in tabs (Owner): each other tab is read too, and opened by its own address.
					const tabs = [...panel.querySelectorAll('a[data-tab-link]:not([aria-current])')].map((a) => a.getAttribute('href') ?? '').filter(Boolean);
					await Promise.all(
						tabs.map(async (tab) => {
							const href = `${section.href}${tab}`;
							const other = await read(href);
							if (other) add(href, other);
						})
					);
				})
			);
			// Pages in menu order, sections in page order.
			const order = new Map(sections.map((s, i) => [s.href, i]));
			const pageOf = (href: string) => href.split('?')[0];
			index = found.sort((a, b) => (order.get(pageOf(a.href)) ?? 0) - (order.get(pageOf(b.href)) ?? 0));
		})();
		return indexing;
	}

	const results = $derived.by(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		if (!words.length || !index) return [];
		const scored = index
			.map((one) => {
				const heading = one.heading.toLowerCase();
				const all = `${heading} ${one.page.toLowerCase()} ${one.text.toLowerCase()}`;
				if (!words.every((w) => all.includes(w))) return null;
				const inHeading = words.filter((w) => heading.includes(w)).length;
				// A short piece of the text around the first word that isn't in the heading.
				const other = words.find((w) => !heading.includes(w));
				let snippet = '';
				if (other) {
					const at = one.text.toLowerCase().indexOf(other);
					if (at >= 0) snippet = (at > 40 ? '…' : '') + one.text.slice(Math.max(0, at - 40), at + 60).trim() + '…';
				}
				return { ...one, score: inHeading, snippet };
			})
			.filter((one) => one !== null);
		return scored.sort((a, b) => b.score - a.score).slice(0, 12);
	});

	let pendingFind = '';

	function openFound(found: Found) {
		query = '';
		pendingFind = found.heading;
		if (page.url.pathname + page.url.search === found.href) showFound();
		else void goto(found.href, { noScroll: true });
	}

	/** The section a result named, scrolled to and lit up for a moment. */
	function showFound() {
		const heading = pendingFind;
		pendingFind = '';
		if (!heading) return;
		// After the page's own scroll handling, which undid an earlier scroll.
		setTimeout(() => {
			const match = [...document.querySelectorAll('.panel section')].find((s) => tidy(s.querySelector('h2, h3')?.textContent ?? '') === heading);
			if (!match) return;
			// Only when it isn't already in view, and with room above it: every result scrolled the
			// page down a little, even the first section on a page (owner, 2026-12-06).
			const top = match.getBoundingClientRect().top;
			if (top < 0 || top > window.innerHeight * 0.6) window.scrollTo({ top: window.scrollY + top - 32 });
			match.classList.add('settings-found');
			setTimeout(() => match.classList.remove('settings-found'), 2200);
		}, 150);
	}
	afterNavigate(showFound);

	const backLabel = $derived.by(() => {
		const path = backTo.url.split('?')[0];
		if (path.startsWith('/browse')) return 'Browse';
		if (path.startsWith('/notes')) return 'Notes';
		if (path.startsWith('/orders')) return 'Watch list';
		if (path === '/') return 'Library';
		return 'Back';
	});
</script>

<header>
	{#if atIndex}
		<a href={backTo.url} class="back faint" onclick={goBack}>&larr; {pm ? p(backLabel) : backLabel}</a>
	{:else}
		<a href="/settings" class="back faint">&larr; {pm ? p('Settings') : 'Settings'}</a>
	{/if}
	<h1>{atIndex ? (pm ? p('Settings') : 'Settings') : (pm ? p(current?.label ?? 'Settings') : (current?.label ?? 'Settings'))}</h1>
</header>

<div class="shell" class:index={atIndex}>
	<nav class="menu">
		<input
			class="search"
			type="search"
			placeholder="Search settings"
			aria-label="Search settings"
			bind:value={query}
			onfocus={buildIndex}
			oninput={buildIndex}
			onkeydown={(e) => {
				if (e.key === 'Enter' && results.length) openFound(results[0]);
				if (e.key === 'Escape') query = '';
			}}
		/>
		{#if query.trim()}
			<ul class="results">
				{#if !index}
					<li class="faint none">Looking…</li>
				{:else if !results.length}
					<li class="faint none">No settings match</li>
				{/if}
				{#each results as found (found.href + found.heading)}
					<li>
						<button type="button" class="result" onclick={() => openFound(found)}>
							<span class="name">{found.heading}</span>
							<span class="hint faint">{found.page}{found.snippet ? ` · ${found.snippet}` : ''}</span>
						</button>
					</li>
				{/each}
			</ul>
		{/if}
		<ul class:hidden={query.trim()}>
			{#each sections as section (section.href)}
				<li>
					<a
						href={section.href}
						data-sveltekit-preload-data="hover"
						data-sveltekit-noscroll={menuBeside ? '' : 'off'}
						onclick={() => pressedSection(section.href)}
						oncontextmenu={(e) => openSectionMenu(e, section)}
						class:active={page.url.pathname.startsWith(section.href)}
						aria-current={page.url.pathname.startsWith(section.href) ? 'page' : undefined}
					>
						<span class="name">
							{pm ? p(section.label) : section.label}
							{#if section.flag && data.needs[section.flag]}
								<span
									class="dot"
									title={section.flag === 'services'
										? 'New option available'
										: 'An update is waiting'}
									aria-label="Needs attention"
								></span>
							{/if}
						</span>
						<span class="chevron" aria-hidden="true"></span>
					</a>
				</li>
			{/each}
		</ul>

		{#if data.appVersion}
			<p class="version faint tabular">{pm ? p('alt:Catalog') : 'Catalog'} {data.appVersion}</p>
		{/if}
	</nav>

	<!-- With the wide layout, the sections fill the room (two columns on a big window). -->
	<div class="panel" class:wide={page.data.wideLayout}>
		{@render children()}
	</div>
</div>
{#if sectionMenu}<ContextMenu at={sectionMenu.at} items={sectionMenu.items} close={() => (sectionMenu = null)} />{/if}

<style>
	header {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin-bottom: 24px;
	}

	.back {
		font-size: var(--text-sm);
		width: fit-content;
		line-height: 24px;
	}

	.back:hover {
		color: var(--accent);
	}

	h1 {
		font-size: clamp(1.6rem, 4vw, 2.1rem);
	}

	.search {
		width: 100%;
		margin-bottom: 10px;
	}

	.menu ul.hidden {
		display: none;
	}

	.results .result {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		width: 100%;
		padding: 9px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.results .result:hover,
	.results .result:focus-visible {
		background: var(--surface);
		border-color: var(--rule);
	}

	.results .hint {
		font-size: var(--text-xs);
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.results .none {
		padding: 9px 12px;
		font-size: var(--text-md);
	}

	:global(.panel section.settings-found) {
		outline: 2px solid var(--accent);
		outline-offset: 6px;
		border-radius: var(--radius-sm);
		transition: outline-color 0.4s;
	}

	.shell {
		display: grid;
		grid-template-columns: 232px 1fr;
		gap: 40px;
		align-items: start;
	}

	.menu ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.menu a {
		display: grid;
		grid-template-columns: 1fr auto;
		grid-template-areas: 'name chevron';
		align-items: center;
		gap: 0 10px;
		padding: 9px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
	}

	.menu a:hover {
		background: var(--surface);
		border-color: var(--rule);
	}

	.menu a.active {
		background: var(--accent-bg);
		border-color: color-mix(in srgb, var(--accent) 32%, transparent);
	}

	.menu a.active .name {
		color: var(--accent);
	}

	.name {
		grid-area: name;
		font-weight: 600;
		font-size: var(--text-md);
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	/* Only where there's something to do about it. */
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--accent);
		flex: none;
	}

	.hint {
		grid-area: hint;
		font-size: var(--text-xs);
		line-height: 1.35;
	}

	/* Points right on the list, drawn rather than imported. */
	.chevron {
		grid-area: chevron;
		width: 6px;
		height: 6px;
		border-top: 2px solid var(--ink-faint);
		border-right: 2px solid var(--ink-faint);
		transform: rotate(45deg);
	}

	.version {
		font-size: var(--text-2xs);
		margin: 16px 0 0;
		padding-left: 12px;
	}

	.panel {
		min-width: 0;
		max-width: 72ch;
	}

	/* Prominent tab bars across Library, Playback, TV & phones, and Owner. */
	.panel :global(.tabs) {
		width: 100%;
		padding: 6px;
		gap: 6px;
		margin-bottom: 20px;
		border: 1px solid var(--rule);
		border-bottom: 2px solid color-mix(in srgb, var(--accent) 28%, var(--rule));
		border-radius: var(--radius);
		background: var(--surface);
	}

	.panel :global(.tabs button) {
		padding: 9px 16px;
		font-size: var(--text-md);
		font-weight: 500;
		color: var(--ink-soft);
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		transition: background 0.14s, color 0.14s, border-color 0.14s;
	}

	.panel :global(.tabs button:hover) {
		color: var(--ink);
		background: color-mix(in srgb, var(--ink) 6%, transparent);
	}

	.panel :global(.tabs button.active) {
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		box-shadow: 0 1px 0 var(--accent);
	}

	/*
	 * Wide layout (Settings → Personalization → Layout): full-width 2-column masonry flow so
	 * short cards pack tightly above the next card with zero row-stretch blank holes.
	 */
	.panel.wide {
		max-width: none;
		container-type: inline-size;
	}

	.panel.wide :global(p) {
		max-width: 80ch;
	}

	@container (min-width: 900px) {
		.panel.wide :global(.sections) {
			display: block;
			columns: 2;
			column-gap: 20px;
		}

		.panel.wide :global(.sections > section),
		.panel.wide :global(.sections > .card) {
			display: flex;
			flex-direction: column;
			break-inside: avoid;
			margin-bottom: 18px;
			min-width: 0;
			width: 100%;
		}

		/*
		 * Full-width headings and long sections (Updates' What's new, Playback's stop log,
		 * Personalization group labels) span both columns cleanly.
		 */
		.panel.wide :global(.sections > section.wide-full),
		.panel.wide :global(.sections > .wide-full),
		.panel.wide :global(.sections > .group-label) {
			column-span: all;
			break-after: avoid;
		}
		/*
		 * The boxes in the columns lose their bottom margin where the columns end, so a full-width
		 * box after them touched the one above (Personalization's Color and Theme, 2026-12-11):
		 * it keeps the same gap above instead.
		 */
		.panel.wide :global(.sections > section:not(.wide-full) + section.wide-full),
		.panel.wide :global(.sections > .card:not(.wide-full) + .wide-full) {
			margin-top: 18px;
		}
	}

	@media (min-width: 721px) {
		.chevron {
			display: none;
		}
	}

	@media (max-width: 720px) {
		.shell {
			grid-template-columns: 1fr;
			gap: 0;
		}

		/* One at a time: the list, or the section you picked. */
		.shell:not(.index) .menu,
		.shell.index .panel {
			display: none;
		}

		.menu a {
			border-color: var(--rule);
			background: var(--surface);
		}
	}
</style>
