<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { goto } from '$app/navigation';
	import type { PageData } from './$types';
	import ContextMenu, { menuAt, type MenuItem } from '$lib/ContextMenu.svelte';

	/**
	 * "Who's watching?" on a phone (or another computer): asked the first time it opens Catalog,
	 * kept on that device. Each person has their own Continue Watching, places, episodes watched
	 * and list, the same as on the TVs. The picture at the top of the library comes back here.
	 * Big tiles with what each person watched last; soft glows in their colors behind.
	 */
	let { data }: { data: PageData } = $props();

	let choosing = $state(false);
	let adding = $state(false);
	let newName = $state('');
	let problem = $state('');
	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	async function choose(id: number) {
		if (choosing) return;
		choosing = true;
		problem = '';
		try {
			const resp = await fetch('/api/profiles', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'choose', id })
			});
			if (!resp.ok) {
				const answer = await resp.json().catch(() => null);
				problem = answer?.message ?? "Couldn't switch profiles.";
				return;
			}
			// (Someone else: opened afresh, or what this page keeps, like whispers and Live TV, would still be the last one's.)
			if (id === data.playbackProfile) await goto(data.next, { invalidateAll: true });
			else location.assign(data.next);
		} catch {
			problem = "Couldn't switch profiles.";
		} finally {
			choosing = false;
		}
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		const name = newName.trim();
		if (!name) return;
		problem = '';
		const resp = await fetch('/api/profiles', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'add', name })
		}).catch(() => null);
		const answer = await resp?.json().catch(() => null);
		if (!resp?.ok || typeof answer?.id !== 'number') {
			problem = answer?.message ?? "That profile couldn't be added.";
			return;
		}
		await choose(answer.id);
	}

	const initial = (name: string) => name.slice(0, 1).toUpperCase();
	function profileMenu(event: MouseEvent, person: { id: number; name: string }) {
		menuItems = [{ label: `Switch to ${person.name}`, run: () => void choose(person.id) }];
		at = menuAt(event, menuItems.length);
	}
	function addMenu(event: MouseEvent) {
		menuItems = [{ label: 'Add profile', run: () => { adding = true; problem = ''; } }];
		at = menuAt(event, menuItems.length);
	}

	/** Up to three of the people's colors as the glows behind. */
	const glows = $derived(data.profiles.slice(0, 3).map((p) => p.color));
</script>

<svelte:head><title>Who's watching? · Catalog</title></svelte:head>

<main class="picker">
	<div class="glows" aria-hidden="true">
		{#each glows as color, i (i)}
			<span class="glow g{i}" style:background={color}></span>
		{/each}
	</div>

	<h1>Who's watching?</h1>

	<div class="people">
		{#each data.profiles as person (person.id)}
			<button type="button" class="person" class:current={person.id === data.current} onclick={() => choose(person.id)} oncontextmenu={(event) => profileMenu(event, person)} disabled={choosing}>
				<span class="face" style:background={person.color}>{initial(person.name)}</span>
				<span class="name" data-no-translate>{person.name}</span>
				<span class="watching" data-no-translate={person.watching ? '' : undefined}>{person.watching}</span>
			</button>
		{/each}
		{#if data.profiles.length < 8 && !adding}
			<button type="button" class="person" onclick={() => { adding = true; problem = ''; }} oncontextmenu={addMenu}>
				<span class="face add" aria-hidden="true">
					<Icon name="plus" />
				</span>
				<span class="name soft">Add profile</span>
				<span class="watching"></span>
			</button>
		{/if}
	</div>

	{#if adding}
		<form class="add-form" onsubmit={add}>
			<!-- svelte-ignore a11y_autofocus -->
			<input type="text" maxlength="20" placeholder="Name" aria-label="Name" bind:value={newName} autofocus />
			<button type="submit" class="btn btn-primary" disabled={!newName.trim()}>Add</button>
			<button type="button" class="btn" onclick={() => { adding = false; newName = ''; problem = ''; }}>Cancel</button>
		</form>
	{/if}
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}

	<p class="note">Remembered on this device. Tap your picture at the top of the library to change it.</p>
	<p class="note"><a href="/settings/library?tab=backup">Move this profile to its own Catalog</a></p>
</main>

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.picker {
		position: relative;
		min-height: 100vh;
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: clamp(28px, 6vh, 56px);
		padding: 32px 16px;
		box-sizing: border-box;
		overflow: hidden;
		isolation: isolate;
	}

	/* Slow soft light in the people's own colors. */
	.glows {
		position: absolute;
		inset: 0;
		z-index: -1;
		pointer-events: none;
	}

	.glow {
		position: absolute;
		width: 46vmax;
		height: 46vmax;
		border-radius: 50%;
		filter: blur(90px);
		opacity: 0.22;
		animation: drift 26s ease-in-out infinite alternate;
	}

	.g0 { left: -12vmax; top: -14vmax; }
	.g1 { right: -14vmax; top: 10vh; animation-delay: -9s; }
	.g2 { left: 30vw; bottom: -24vmax; animation-delay: -17s; }

	@keyframes drift {
		to { transform: translate(6vmax, 4vmax) scale(1.12); }
	}

	@media (prefers-reduced-motion: reduce) {
		.glow { animation: none; }
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-size: clamp(2rem, 6vw, 3.6rem);
		font-weight: 700;
		text-align: center;
		letter-spacing: -0.01em;
	}

	.people {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: clamp(18px, 3vw, 40px);
		max-width: 980px;
	}

	.person {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		width: clamp(110px, 18vw, 168px);
		padding: 0;
		border: none;
		background: none;
		color: var(--ink);
		font: inherit;
		cursor: pointer;
	}

	.face {
		display: grid;
		place-items: center;
		width: 100%;
		aspect-ratio: 1;
		border-radius: 26%;
		font-size: clamp(2.6rem, 6vw, 4.4rem);
		font-weight: 700;
		color: #141414;
		box-sizing: border-box;
		transition: transform 0.15s ease, box-shadow 0.15s ease;
	}

	.person:hover .face,
	.person:focus-visible .face {
		transform: translateY(-4px);
		box-shadow: 0 0 0 3px var(--ink);
	}

	.person.current .face {
		box-shadow: 0 0 0 3px var(--accent);
	}

	.person:focus-visible {
		outline: none;
	}

	.face.add {
		background: transparent;
		color: var(--ink-soft);
		border: 2px dashed var(--rule-firm);
	}

	.face.add :global(svg) {
		width: 34%;
		height: 34%;
	}

	.name {
		font-size: clamp(1rem, 1.6vw, 1.25rem);
		font-weight: 600;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.name.soft {
		color: var(--ink-soft);
	}

	.watching {
		min-height: 1.2em;
		margin-top: -4px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.add-form {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
	}

	.add-form input {
		font: inherit;
		height: 44px;
		padding: 0 18px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
	}

	.add-form .btn {
		border-radius: 999px;
		padding-inline: 20px;
	}

	.problem {
		margin: 0;
		color: var(--accent);
	}

	.note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--ink-faint);
		text-align: center;
	}

	.note a {
		color: var(--accent);
	}
</style>
