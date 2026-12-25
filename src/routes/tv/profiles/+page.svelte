<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import type { PageData } from './$types';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';
	import { save } from '$lib/save.svelte';

	/**
	 * "Who's watching?", like Netflix's: everyone in the house has their own Continue Watching,
	 * episodes watched and own list. The TV app opens here once there's more than one person, and
	 * the picture at the top of the menu comes back to it. Manage profiles turns the pictures into
	 * ways to rename or delete them.
	 */
	let { data }: { data: PageData } = $props();

	let managing = $state(false);
	let choosing = $state(false);
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	/*
	 * "Remember this profile on this TV" (owner, 2026-11-23): on, this TV opens straight as the
	 * profile picked next, and skips this screen until it's turned off here (the picture at the top
	 * of the menu still comes back here to switch). Turning it off takes effect at once.
	 */
	let remember = $state(untrack(() => Boolean(data.rememberProfile)));
	async function toggleRemember() {
		remember = !remember;
		if (!remember && !(await save('/api/profiles', { action: 'remember', on: false }))) remember = true;
	}

	async function choose(id: number) {
		if (choosing) return;
		choosing = true;
		try {
			if (!(await save('/api/profiles', { action: 'choose', id, remember }))) return;
			const home = data.openOn === 'library' ? '/tv' : '/tv/new';
			// (Someone else: opened afresh, or what this page keeps, like whispers and Live TV, would still be the last one's.)
			if (id === data.playbackProfile) await goto(home, { invalidateAll: true });
			else location.assign(home);
		} finally {
			choosing = false;
		}
	}

	const initial = (name: string) => name.slice(0, 1).toUpperCase();

	function profileMenu(event: MouseEvent, person: { id: number; name: string }) {
		menuItems = managing
			? [{ label: `Edit ${person.name}`, run: () => void goto(`/tv/profiles/edit?id=${person.id}`) }]
			: [{ label: `Switch to ${person.name}`, run: () => void choose(person.id) }];
		at = menuAt(event, menuItems.length);
	}

	function addMenu(event: MouseEvent) {
		menuItems = [{ label: 'Add profile', run: () => void goto('/tv/profiles/edit') }];
		at = menuAt(event, menuItems.length);
	}
</script>

<svelte:head><title>Who's watching? · Catalog</title></svelte:head>

<div class="picker">
	<h1>{managing ? 'Manage profiles' : "Who's watching?"}</h1>

	<div class="people" data-tv-row>
		{#each data.profiles as person (person.id)}
			{#if managing}
				<a class="person" href="/tv/profiles/edit?id={person.id}" data-tv-item data-tv-autofocus={person.id === data.profile.id || undefined} oncontextmenu={(event) => profileMenu(event, person)}>
					<span class="avatar" style:background={person.color}>
						{initial(person.name)}
						<span class="pencil" aria-hidden="true">
							<Icon name="pencil" />
						</span>
					</span>
					<span class="name" data-no-translate>{person.name}</span>
				</a>
			{:else}
				<button
					type="button"
					class="person"
					data-tv-item
					data-tv-autofocus={person.id === data.profile.id || undefined}
					onclick={() => choose(person.id)}
					oncontextmenu={(event) => profileMenu(event, person)}
				>
					<span class="avatar" style:background={person.color}>{initial(person.name)}</span>
					<span class="name" data-no-translate>{person.name}</span>
				</button>
			{/if}
		{/each}
		{#if data.profiles.length < 8}
			<a class="person" href="/tv/profiles/edit" data-tv-item oncontextmenu={addMenu}>
				<span class="avatar add"><Icon name="plus" size="5vw" /></span>
				<span class="name">Add profile</span>
			</a>
		{/if}
	</div>

	<div class="actions" data-tv-row>
		{#if !managing}
			<button type="button" class="manage remember" class:on={remember} data-tv-item aria-pressed={remember} onclick={toggleRemember}>
				<span class="box" aria-hidden="true">{#if remember}<Icon name="check" />{/if}</span>
				Remember this profile on this TV
			</button>
		{/if}
		<button type="button" class="manage" data-tv-item onclick={() => (managing = !managing)}>
			{managing ? 'Done' : 'Manage profiles'}
		</button>
	</div>
</div>

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.picker {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4vw;
		padding: 0 4vw;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: 3.6vw;
		font-weight: 600;
	}

	.actions {
		display: flex;
		gap: 1.6vw;
	}

	.people {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 2.4vw;
	}

	.person {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1vw;
		padding: 0;
		border: none;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		text-decoration: none;
		cursor: pointer;
		outline: none;
	}

	.avatar {
		position: relative;
		display: grid;
		place-items: center;
		width: 11vw;
		height: 11vw;
		border-radius: 0.8vw;
		border: 0.3vw solid transparent;
		color: #1a1a1a;
		font-size: 5vw;
		font-weight: 800;
		transition: transform 0.12s ease, border-color 0.12s ease;
	}

	.avatar.add {
		background: var(--surface-2);
		color: var(--ink-soft);
	}

	.pencil {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		border-radius: 0.5vw;
		background: rgb(0 0 0 / 45%);
	}

	.pencil :global(svg) {
		width: 4vw;
		height: 4vw;
		fill: none;
		stroke: #fff;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.name {
		font-size: 1.7vw;
		font-weight: 600;
	}

	/* Highlighted: a white ring and a little bigger, like the posters. */
	.person:focus .avatar,
	.person:global(.tv-focused) .avatar {
		border-color: var(--ink);
		transform: scale(1.08);
	}

	.person:focus,
	.person:global(.tv-focused) {
		color: var(--ink);
	}

	.manage {
		padding: 0.9vw 2.4vw;
		border: 0.15vw solid var(--ink-soft);
		border-radius: 0.5vw;
		background: none;
		color: var(--ink-soft);
		font: inherit;
		font-size: 1.5vw;
		font-weight: 600;
		letter-spacing: 0.05em;
		cursor: pointer;
		outline: none;
	}

	.manage:focus,
	.manage:global(.tv-focused) {
		border-color: var(--ink);
		background: var(--ink);
		color: var(--paper);
	}

	.remember {
		display: inline-flex;
		align-items: center;
		gap: 1vw;
	}

	/* The tick box: empty when off. */
	.box {
		display: inline-grid;
		place-items: center;
		width: 1.6vw;
		height: 1.6vw;
		border: 0.15vw solid currentColor;
		border-radius: 0.3vw;
	}

	.box :global(svg) {
		width: 1.3vw;
		height: 1.3vw;
		fill: none;
		stroke: currentColor;
		stroke-width: 3;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
</style>
