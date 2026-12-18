<script lang="ts">
	/**
	 * The online status, like Discord's (owner, 2026-11-25): a dot on the corner of the My profile
	 * picture (src/lib/MyProfileButton.svelte places it), and a click on it picks Online, Away,
	 * Do not disturb or Invisible. Friends see the same dot on this profile's card; Invisible
	 * shows as offline with nothing playing. Kept per profile on the computer
	 * (src/lib/server/online.ts setStatus).
	 */
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';

	let { wide = false }: { wide?: boolean } = $props();

	type Status = 'online' | 'away' | 'dnd' | 'invisible';
	const OPTIONS: { value: Status; name: string; note: string }[] = [
		{ value: 'online', name: 'Online', note: 'Away by itself when Catalog isn’t used for a while' },
		{ value: 'away', name: 'Away', note: '' },
		{ value: 'dnd', name: 'Do not disturb', note: 'No message pop-ups' },
		{ value: 'invisible', name: 'Invisible', note: 'Friends see you as offline, and not what you’re watching' }
	];

	/** Picked here just now (the page's data catches up after). */
	let picked = $state<Status | null>(null);
	const status = $derived<Status>(picked ?? ((page.data.onlineStatus as Status | undefined) ?? 'online'));
	const current = $derived(OPTIONS.find((o) => o.value === status) ?? OPTIONS[0]);

	let open = $state(false);
	let button = $state<HTMLElement | null>(null);
	let menuEl = $state<HTMLElement | null>(null);
	/**
	 * Where the menu goes, worked out when it opens: it's fixed to the window, so the sidebar
	 * (which scrolls, and is narrower than the menu) can't cut it off.
	 */
	let place = $state('');

	function toggle() {
		if (open) {
			open = false;
			return;
		}
		const box = button?.getBoundingClientRect();
		if (!box) return;
		const width = Math.min(310, window.innerWidth - 32);
		if (wide) {
			// The sidebar's is at the bottom of the screen: up from the dot.
			place = `left:${Math.max(16, box.left - 12)}px;bottom:${window.innerHeight - box.top + 8}px;width:${width}px`;
		} else {
			// The top bar's: down from the dot, its right edge at the dot's (kept on screen).
			const left = Math.min(window.innerWidth - width - 16, Math.max(16, box.right - width));
			place = `left:${left}px;top:${box.bottom + 8}px;width:${width}px`;
		}
		open = true;
	}

	async function choose(value: Status) {
		open = false;
		if (value === status) return;
		const before = status;
		picked = value;
		const ok = await fetch('/api/online', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'status', status: value })
		})
			.then((r) => r.ok)
			.catch(() => false);
		if (!ok) picked = before;
		else await invalidateAll().catch(() => {});
	}

	// Closed by a click anywhere else, Escape, or the page scrolling away from it.
	$effect(() => {
		if (!open) return;
		const away = (e: PointerEvent) => {
			const target = e.target as Node;
			if (!button?.contains(target) && !menuEl?.contains(target)) open = false;
		};
		const key = (e: KeyboardEvent) => {
			if (e.key === 'Escape') open = false;
		};
		const shut = () => (open = false);
		window.addEventListener('pointerdown', away, true);
		window.addEventListener('keydown', key);
		window.addEventListener('resize', shut);
		window.addEventListener('scroll', shut, true);
		return () => {
			window.removeEventListener('pointerdown', away, true);
			window.removeEventListener('keydown', key);
			window.removeEventListener('resize', shut);
			window.removeEventListener('scroll', shut, true);
		};
	});
</script>

{#if wide}
	<!-- The sidebar: a button that says the status, under "My profile" (the dot on the picture shows it too). -->
	<button type="button" class="status-button" bind:this={button} aria-haspopup="menu" aria-expanded={open} onclick={toggle}>
		<span class="dot {status}" aria-hidden="true"></span>
		<span>{current.name}</span>
		<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5l3.5 3.5 3.5-3.5" /></svg>
	</button>
{:else}
	<button
		type="button"
		class="status-dot {status}"
		bind:this={button}
		title="Status: {current.name}"
		aria-label="Status: {current.name}"
		aria-haspopup="menu"
		aria-expanded={open}
		onclick={toggle}
	></button>
{/if}
{#if open}
	<div class="status-menu" role="menu" bind:this={menuEl} style={place}>
		<p class="menu-label" aria-hidden="true">Set your status</p>
		{#each OPTIONS as option (option.value)}
			<button type="button" role="menuitemradio" aria-checked={option.value === status} class:chosen={option.value === status} onclick={() => choose(option.value)}>
				<span class="glyph" aria-hidden="true">
					<svg viewBox="0 0 20 20">
						{#if option.value === 'online'}
							<circle cx="10" cy="10" r="7.5" fill="var(--status-online)" />
						{:else if option.value === 'away'}
							<path d="M12.9 2.9a7.2 7.2 0 1 0 5 10.8A5.9 5.9 0 0 1 12.9 2.9z" fill="var(--status-away)" />
						{:else if option.value === 'dnd'}
							<circle cx="10" cy="10" r="7.5" fill="var(--status-dnd)" />
							<path d="M6.5 10h7" stroke="var(--paper)" stroke-width="2.1" stroke-linecap="round" />
						{:else}
							<circle cx="10" cy="10" r="7.5" fill="none" stroke="var(--status-offline)" stroke-width="1.8" />
							<circle cx="10" cy="10" r="2.4" fill="var(--status-offline)" />
						{/if}
					</svg>
				</span>
				<span class="words">
					<span class="option-name">{option.name}</span>
					{#if option.note}<span class="option-note">{option.note}</span>{/if}
				</span>
				<span class="check" aria-hidden="true">
					{#if option.value === status}<svg viewBox="0 0 16 16"><path d="M3 8.4l3.2 3.2L13 4.8" /></svg>{/if}
				</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	/*
	 * The dot on the corner of the picture, ringed in the page's color as Discord's is. The button is
	 * a little bigger than the dot so it's easier to hit. Colors: --status-* at the top of app.css.
	 */
	.status-dot {
		position: absolute;
		right: -3px;
		bottom: -3px;
		z-index: 2;
		width: 15px;
		height: 15px;
		padding: 0;
		border: 3px solid var(--paper);
		border-radius: 50%;
		background: var(--status-online);
		background-clip: padding-box;
		cursor: pointer;
	}
	.status-dot:hover {
		box-shadow: 0 0 0 2px var(--accent);
	}

	.status-dot.away,
	.dot.away { background-color: var(--status-away); }
	.status-dot.dnd,
	.dot.dnd { background-color: var(--status-dnd); }
	.status-dot.invisible,
	.dot.invisible { background-color: var(--status-offline); }

	.dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--status-online);
	}

	/* The sidebar's button: a quiet ghost control with the dot, the status and a small chevron. */
	.status-button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		justify-self: start;
		min-height: 28px;
		padding: 0 6px;
		margin: 1px 0 0 -6px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: 0.78rem;
		line-height: 1;
		cursor: pointer;
		transition: background 0.14s ease, color 0.14s ease;
	}
	.status-button:hover,
	.status-button[aria-expanded='true'] {
		background: var(--surface-2);
		color: var(--ink);
	}
	.status-button .dot {
		width: 8px;
		height: 8px;
	}
	.status-button .chev {
		width: 10px;
		height: 10px;
		margin-left: 1px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.7;
		stroke-linecap: round;
		stroke-linejoin: round;
		opacity: 0.8;
	}

	.status-menu {
		position: fixed;
		z-index: 3000;
		padding: 6px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		box-shadow: var(--shadow);
	}
	.menu-label {
		margin: 0;
		padding: 5px 10px 6px;
		color: var(--ink-faint);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.11em;
		text-transform: uppercase;
	}

	.status-menu button {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		width: 100%;
		padding: 8px 9px;
		border: 0;
		border-radius: 8px;
		background: none;
		color: var(--ink);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.status-menu button:hover { background: var(--hover); }
	.status-menu button.chosen { background: var(--accent-bg); }

	.glyph { display: grid; place-items: center; flex: none; width: 20px; height: 20px; margin-top: 1px; }
	.glyph svg { display: block; width: 20px; height: 20px; }
	.words { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
	.option-name { font-size: 0.88rem; font-weight: 600; line-height: 1.25; color: var(--ink); }
	.option-note { font-size: 0.75rem; line-height: 1.4; color: var(--ink-soft); }
	.check { display: grid; place-items: center; flex: none; width: 20px; height: 20px; margin-top: 1px; color: var(--accent); }
	.check svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
</style>
