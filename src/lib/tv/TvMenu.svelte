<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { tick } from 'svelte';
	import { tvFocus, tvSpot, startTvNav, type TvSpot } from '$lib/tvNav';
	import { save } from '$lib/save.svelte';
	import { isUnnamed } from '$lib/seasonEpisodes';
	import { ownMenu, type TvAction } from './ownMenu';
	import { menuOf, type TileMenu } from './tiles';

	/**
	 * The remote's menu button (☰) on a poster: what can be done with it, in a small list over the
	 * screen — mark it watched, take it off Continue watching, add it to Want to watch. (An episode, or something
	 * watched on Live TV: its page says what, ownMenu.ts.) Up and down move, OK does it, Back closes the
	 * list. The rest of the screen can't be reached meanwhile.
	 */
	let { showing = $bindable(false) }: { showing?: boolean } = $props();

	let menu = $state<{ title: string; actions: TvAction[]; from: HTMLElement; spot: TvSpot | null } | null>(null);
	let busy = $state(false);
	let list: HTMLElement | undefined = $state();

	$effect(() => {
		showing = Boolean(menu);
	});

	// The menu button (src/lib/tv.ts, or ☰/M when trying it on a computer) and Back (tvBack).
	$effect(() => {
		const opened = () => openFor();
		const closed = () => menu && close();
		window.addEventListener('catalog:tv-menu', opened);
		window.addEventListener('catalog:tv-menu-close', closed);
		return () => {
			window.removeEventListener('catalog:tv-menu', opened);
			window.removeEventListener('catalog:tv-menu-close', closed);
		};
	});

	const linesOf = (tile: TileMenu): TvAction[] => menuOf(tile).map(({ label, calls }) => ({
		label,
		run: async () => {
			for (const { path, body, method } of calls) if (!(await save(path, body, method))) return null;
		}
	}));

	async function openFor() {
		const from = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-tv-menu]');
		if (!from || menu) return;
		const actions = ownMenu(from) ?? linesOf(JSON.parse(from.dataset.tvMenu!));
		menu = { title: from.dataset.tvTitle ?? '', actions, from, spot: tvSpot(from) };
		await tick();
		tvFocus(list?.querySelector<HTMLElement>('[data-tv-item]') ?? null);
	}

	async function close() {
		if (!menu) return;
		const { from, spot } = menu;
		menu = null;
		await tick();
		// (Taken off its row: on to what has its place there.)
		if (from.isConnected) tvFocus(from);
		else startTvNav(document.querySelector<HTMLElement>('[data-tv-app]'), spot);
	}

	async function act(action: TvAction) {
		if (busy) return;
		busy = true;
		try {
			// (null: it didn't get through, and the page asked for again would be the error page.)
			if ((await action.run()) !== null) await invalidateAll();
		} finally {
			busy = false;
			close();
		}
	}
</script>

{#if menu}
	<div class="sheet" data-tv-sheet>
		<div class="box">
			{#if menu.title}<p class="name" data-no-translate={isUnnamed(menu.title) ? undefined : ''}>{menu.title}</p>{/if}
			<div class="actions" bind:this={list} data-tv-row data-tv-grid>
				{#each menu.actions as action (action.label)}
					<button type="button" class="action" data-tv-item disabled={busy} onclick={() => act(action)}>{action.label}</button>
				{/each}
			</div>
		</div>
	</div>
{/if}

<style>
	.sheet {
		position: absolute;
		inset: 0;
		z-index: 20;
		display: grid;
		place-items: center;
		background: rgb(0 0 0 / 55%);
	}

	.box {
		display: flex;
		flex-direction: column;
		gap: 1.4vw;
		min-width: 30vw;
		max-width: 45vw;
		padding: 2vw;
		border-radius: 1vw;
		background: var(--surface);
		box-shadow: 0 1vw 4vw rgb(0 0 0 / 60%);
	}

	.name {
		margin: 0;
		font-family: var(--display);
		font-size: 2vw;
		font-weight: 600;
	}

	.actions {
		display: flex;
		flex-direction: column;
		gap: 0.6vw;
	}

	.action {
		padding: 1vw 1.4vw;
		border: none;
		border-radius: 0.6vw;
		background: rgb(255 255 255 / 8%);
		color: var(--ink);
		font: inherit;
		font-size: 1.6vw;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
		outline: none;
	}

	.action:focus,
	.action:global(.tv-focused) {
		background: var(--ink);
		color: var(--paper);
	}
</style>
