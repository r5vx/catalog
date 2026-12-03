<script lang="ts">
	import { SOURCE_GROUPS, ALL_SOURCES, type SourceInfo } from '$lib/sourceList';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';

	/** name → true (answers) / false (no answer); missing while the first check runs. */
	let online = $state<Record<string, boolean>>({});
	let counts = $state<Record<string, { movies?: number; shows?: number; channels?: number; episodes?: number; scope?: string }>>({});
	let counted = $state(false);
	/** Icons that didn't load: the card shows the first letter instead. */
	let noIcon = $state<Record<string, boolean>>({});
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	function sourceMenu(event: MouseEvent, source: SourceInfo) {
		const href = `https://${source.domain}`;
		menuItems = [
			{ label: `Open ${source.name}`, run: () => window.open(href, '_blank', 'noopener,noreferrer') },
			{ label: 'Copy link', run: () => void navigator.clipboard.writeText(href).catch(() => {}) }
		];
		at = menuAt(event, menuItems.length);
	}

	const checked = $derived(Object.keys(online).length);
	const up = $derived(Object.values(online).filter(Boolean).length);
	function countText(name: string): string {
		const count = counts[name];
		if (!count) return '';
		const label = (value: number | undefined, one: string, many: string) =>
			value === undefined ? '' : `${value.toLocaleString()} ${value === 1 ? one : many}`;
		return [
			label(count.movies, 'movie', 'movies'), label(count.shows, 'show', 'shows'),
			label(count.episodes, 'episode', 'episodes'), label(count.channels, 'live channel', 'live channels')
		].filter(Boolean).join(' · ');
	}

	$effect(() => {
		let stopped = false;
		const ask = () =>
			fetch('/api/sources/status')
				.then((r) => r.json())
				.then((answer) => { if (!stopped) online = answer; })
				.catch(() => {});
		ask();
		const askCounts = () =>
			fetch('/api/sources/counts').then((r) => r.ok ? r.json() : null)
				.then((answer) => { if (!stopped && answer) counts = answer; }).catch(() => {})
				.finally(() => { if (!stopped) counted = true; });
		askCounts();
		const timer = setInterval(ask, 2 * 60 * 1000);
		const countsTimer = setInterval(askCounts, 2 * 60 * 1000);
		return () => { stopped = true; clearInterval(timer); clearInterval(countsTimer); };
	});

</script>

<section class="sources">
	<div class="sources-head">
		<h2 class="sources-title">Sources</h2>
		<span class="sources-count">
			{checked ? `${up} of ${ALL_SOURCES.length} online` : 'Checking…'}
		</span>
	</div>

	{#each SOURCE_GROUPS as group (group.title)}
		<h3 class="group-title">{group.title}</h3>
		<div class="source-grid">
			{#each group.sources as source (source.name)}
				{@const state = online[source.name] === undefined ? 'checking' : online[source.name] ? 'up' : 'down'}
				<a class="source-card" class:down={state === 'down'} style:--brand={source.color} href={`https://${source.domain}`} target="_blank" rel="noopener noreferrer" oncontextmenu={(event) => sourceMenu(event, source)}>
					<div class="icon-tile">
						{#if noIcon[source.name]}
							<span class="letter">{source.name[0]}</span>
						{:else}
							<img
								src="/api/sources/icon/{encodeURIComponent(source.name)}"
								alt=""
								width="22"
								height="22"

								onerror={() => (noIcon[source.name] = true)}
							/>
						{/if}
					</div>
					<div class="source-words">
						<span class="source-name">{source.name}</span>
						<span class="source-about">{source.about}</span>
						{#if countText(source.name)}
							<span class="source-about">{countText(source.name)}{counts[source.name]?.scope ? ` · ${counts[source.name].scope}` : ' · Provider index'}</span>
						{:else if counted}
							<span class="source-about">Catalog total unavailable</span>
						{/if}
					</div>
					<span class="status {state}" title={state === 'down' ? "The site didn't answer just now" : undefined}>
						<span class="status-dot" aria-hidden="true"></span>
						{state === 'up' ? 'Online' : state === 'down' ? 'Not reachable' : 'Checking'}
					</span>
				</a>
			{/each}
		</div>
	{/each}
</section>

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.sources {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin-top: 26px;
	}

	.sources-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}

	.sources-title {
		font-size: 1.1rem;
		margin: 0;
	}

	.sources-count {
		font-size: 0.8rem;
		color: var(--ink-faint);
	}

	.group-title {
		margin: 10px 0 0;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
	}

	.source-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
		gap: 10px;
	}

	/* --brand is the color taken from the site's icon; the accent until it has loaded. */
	.source-card {
		--brand: var(--accent);
		position: relative;
		display: grid;
		grid-template-columns: auto 1fr;
		grid-template-rows: auto auto;
		column-gap: 12px;
		row-gap: 8px;
		padding: 13px 14px;
		border: 1px solid color-mix(in srgb, var(--brand) 35%, var(--rule));
		border-radius: 12px;
		background:
			linear-gradient(135deg, color-mix(in srgb, var(--brand) 16%, transparent), transparent 70%),
			var(--surface);
		overflow: hidden;
		color: inherit;
		text-decoration: none;
		transition: border-color 0.3s, opacity 0.3s;
	}

	.source-card::before {
		content: '';
		position: absolute;
		inset: 0 0 auto 0;
		height: 3px;
		background: var(--brand);
		opacity: 0.85;
	}

	.source-card.down {
		opacity: 0.6;
	}

	.icon-tile {
		grid-row: span 2;
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--brand) 20%, var(--surface-2));
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--brand) 30%, transparent);
	}

	.icon-tile img {
		width: 22px;
		height: 22px;
		border-radius: 4px;
	}

	.letter {
		font-weight: 700;
		color: var(--brand);
	}

	.source-words {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.source-name {
		font-size: 0.94rem;
		font-weight: 600;
		color: var(--ink);
	}

	.source-about {
		font-size: 0.8rem;
		line-height: 1.35;
		color: var(--ink-faint);
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		justify-self: start;
		padding: 2px 9px;
		border-radius: 999px;
		font-size: 0.72rem;
		font-weight: 600;
		background: var(--surface-2);
		color: var(--ink-soft);
	}

	.status-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--status-offline);
	}

	.status.up { color: var(--status-online); background: color-mix(in srgb, var(--status-online) 12%, transparent); }
	.status.up .status-dot { background: var(--status-online); box-shadow: 0 0 6px var(--status-online); }
	.status.down { color: var(--status-dnd); background: color-mix(in srgb, var(--status-dnd) 12%, transparent); }
	.status.down .status-dot { background: var(--status-dnd); }
	.status.checking .status-dot { animation: pulse 1.2s ease-in-out infinite; }

	@keyframes pulse {
		50% { opacity: 0.3; }
	}
</style>
