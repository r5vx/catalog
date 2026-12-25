<!--
	Persistent top navigation bar shown across every page when the sidebar is off.
	Keeps Home, Library, every section (Browse, Live TV, Twitch, Games, Downloads, Settings),
	+ Add, and your profile one click away without losing menus on Home or subpages.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { p } from '$lib/altText';
	import Wordmark from '$lib/Wordmark.svelte';
	import { themePack } from '$lib/themePacks';
	import SectionNav from '$lib/SectionNav.svelte';
	import MyProfileButton from '$lib/MyProfileButton.svelte';
	import TabIcon from '$lib/TabIcon.svelte';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { saveAndShow } from '$lib/save.svelte';

	let { wide = false }: { wide?: boolean } = $props();

	const pm = $derived(!!page.data.altMode);
	const onHome = $derived(page.url.pathname === '/new');
	const onLibrary = $derived(
		page.url.pathname === '/' ||
		/^\/(orders|lists|notes)(\/|$)/.test(page.url.pathname)
	);

	let menu = $state<{ at: { x: number; y: number }; items: MenuItem[] } | null>(null);
	const setStart = (openOn: 'new' | 'library') => saveAndShow('/settings/personalization?/saveOpenOn', { openOn });
	const enableSidebar = () => saveAndShow('/settings/personalization?/saveSideNav', { sideNav: 1 });
	function openPrimaryMenu(event: MouseEvent, which: 'new' | 'library') {
		const items: MenuItem[] = [
			{ label: which === 'new' ? 'Open Home' : 'Open Library', run: () => goto(which === 'new' ? '/new' : '/?library=1') },
			{ label: which === 'new' ? 'Set Home as start page' : 'Set Library as start page', run: () => void setStart(which) },
			'-',
			{ label: 'Switch to sidebar layout', run: () => void enableSidebar() },
			{ label: 'Personalization settings', run: () => goto('/settings/personalization') }
		];
		menu = { at: menuAt(event, items.length), items };
	}
</script>

<header class="topnav" aria-label="Main navigation">
	<div class="topnav-inner" class:wide>
		<div class="topnav-left">
			{#if pm && themePack(page.data.theme)}
				<a href="/?library=1" class="brand"><Wordmark height="1.55rem" text={p('Catalog')} /></a>
			{:else if pm}
				<a href="/?library=1" class="brand-words">{p('Catalog')}</a>
			{:else}
				<a href="/?library=1" class="brand" aria-label="Catalog"><Wordmark height="1.55rem" /></a>
			{/if}
			<nav class="primary" aria-label="Primary">
				<a href="/new" class="nav-pill" class:here={onHome} aria-current={onHome ? 'page' : undefined} oncontextmenu={(e) => openPrimaryMenu(e, 'new')}>
					<TabIcon name="new" />Home
				</a>
				<a href="/?library=1" class="nav-pill" class:here={onLibrary} aria-current={onLibrary ? 'page' : undefined} oncontextmenu={(e) => openPrimaryMenu(e, 'library')}>
					<TabIcon name="all" />{pm ? p('Library') : 'Library'}
				</a>
			</nav>
		</div>

		<div class="topnav-sections">
			<SectionNav />
		</div>

		<div class="topnav-right">
			<a href="/entry/new" class="btn action-chip add-btn"><TabIcon name="add" /><span>{pm ? p('alt:Add') : 'Add'}</span></a>
			{#if page.data.whoIsWatching}
				<a
					href="/profiles?next={encodeURIComponent(page.url.pathname + page.url.search)}"
					class="who"
					title="Watching as {page.data.whoIsWatching.name}. Change"
					aria-label="Watching as {page.data.whoIsWatching.name}. Change"
				>
					<span class="who-avatar" style:background={page.data.whoIsWatching.color}>
						{page.data.whoIsWatching.name.slice(0, 1).toUpperCase()}
					</span>
				</a>
			{/if}
			<MyProfileButton />
		</div>
	</div>
</header>
{#if menu}<ContextMenu at={menu.at} items={menu.items} close={() => (menu = null)} />{/if}

<style>
	.topnav {
		position: sticky;
		top: var(--titlebar-h, 0px);
		z-index: 60;
		background: color-mix(in srgb, var(--paper) 88%, transparent);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		border-bottom: 1px solid var(--rule);
	}

	:global(html.tv) .topnav {
		display: none;
	}

	.topnav-inner {
		max-width: 1180px;
		margin: 0 auto;
		padding: 10px 20px;
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.topnav-inner.wide {
		max-width: none;
		padding-inline: 40px;
	}

	.topnav-left {
		display: flex;
		align-items: center;
		gap: 14px;
		flex-shrink: 0;
	}

	.brand {
		display: inline-flex;
		align-items: center;
		text-decoration: none;
	}

	.brand-words {
		font-weight: 800;
		font-size: var(--text-lg);
		letter-spacing: -0.02em;
		color: var(--ink);
		text-decoration: none;
	}

	.primary {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding-left: 12px;
		border-left: 1px solid var(--rule);
	}

	.nav-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 11px;
		border-radius: var(--radius-sm);
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--ink-soft);
		text-decoration: none;
		transition: background 0.12s ease, color 0.12s ease;
	}

	.nav-pill:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	.nav-pill.here {
		background: var(--accent-bg);
		color: var(--accent);
		font-weight: 600;
	}

	.topnav-sections {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		align-items: center;
	}

	.topnav-right {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
		flex-shrink: 0;
	}

	.add-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: var(--text-sm);
		padding: 6px 11px;
	}

	.who {
		display: inline-flex;
		text-decoration: none;
	}

	.who-avatar {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		color: #fff;
		font-weight: 700;
		font-size: var(--text-sm);
		display: grid;
		place-items: center;
	}

	/* No room for it all in one row: the sections go under the rest. */
	@media (max-width: 900px) {
		.topnav-sections {
			order: 1;
			flex-basis: 100%;
		}
	}

	@media (max-width: 720px) {
		.topnav-inner,
		.topnav-inner.wide {
			padding: 8px 14px;
			gap: 8px;
		}
		.topnav-left {
			gap: 8px;
		}
		.primary {
			gap: 0;
			padding-left: 4px;
		}
		.nav-pill {
			padding: 6px 8px;
		}
		.add-btn {
			width: 38px;
			height: 38px;
			padding: 0;
			justify-content: center;
		}
		.add-btn span {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.topnav-sections :global(.sections) {
			width: 100%;
		}
	}
</style>
