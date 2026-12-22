<script lang="ts">
	import { goto } from '$app/navigation';
	import ContextMenu, { menuAt, type MenuItem } from './ContextMenu.svelte';
	import { initialsOf, letterColor } from './avatarColor';

	/**
	 * Who's in it, in billing order.
	 *
	 * Anyone already in your library links to their page. On a title you don't
	 * own, most of the cast won't be — those render as plain faces rather than
	 * dead links.
	 */
	let {
		cast,
		back = null,
		heading = 'Cast',
		note = null,
		animeTitle = null
	}: {
		cast: {
			id?: number | null;
			/** The provider's id, used when this person isn't in the library. */
			sourceId?: string | null;
			name: string;
			photo: string | null;
			character: string | null;
		}[];
		/** The page to return to, so a long chain of links stays navigable. */
		back?: string | null;
		heading?: string;
		note?: string | null;
		/** When set (anime titles), offers a Sub / Dub cast toggle fetching English dub VAs. */
		animeTitle?: string | null;
	} = $props();

	let castMode = $state<'sub' | 'dub'>('sub');
	let dubCast = $state<typeof cast | null>(null);
	let dubLoading = $state(false);
	let dubCheckedTitle = $state('');

	$effect(() => {
		const t = animeTitle ?? '';
		if (t !== dubCheckedTitle) {
			castMode = 'sub';
			dubCast = null;
			dubLoading = false;
			dubCheckedTitle = t;
		}
	});

	async function pickCastMode(mode: 'sub' | 'dub') {
		castMode = mode;
		if (mode === 'dub' && dubCast === null && animeTitle && !dubLoading) {
			dubLoading = true;
			try {
				const res = await fetch(`/api/watch/cast?${new URLSearchParams({ title: animeTitle, type: 'tv', lang: 'en', strict: '1' })}`);
				dubCast = res.ok ? await res.json() : [];
			} catch {
				dubCast = [];
			} finally {
				dubLoading = false;
			}
		}
	}

	const shownCast = $derived(castMode === 'dub' ? (dubCast ?? []) : cast);

	let at = $state<{ x: number; y: number } | null>(null);
	let menuItems = $state<MenuItem[]>([]);

	/**
	 * Our own id where we have one; the provider's where we don't, with their name and photo, so
	 * their page opens even while AniList won't answer (it allows only so many questions a
	 * minute, and that used to be "404").
	 */
	const href = (person: { id?: number | null; sourceId?: string | null; name: string; photo: string | null }) => {
		const params = new URLSearchParams();
		if (!person.id) {
			params.set('name', person.name);
			if (person.photo) params.set('photo', person.photo);
		}
		if (back) params.set('back', back);
		const query = params.toString();
		return `/person/${person.id || person.sourceId}${query ? `?${query}` : ''}`;
	};

	function personMenu(event: MouseEvent, person: { id?: number | null; sourceId?: string | null; name: string; photo: string | null }) {
		const page = person.id || person.sourceId ? href(person) : null;
		menuItems = [
			...(page ? [{ label: `Open ${person.name}'s page`, run: () => void goto(page) } as MenuItem] : []),
			{ label: `Search Browse for ${person.name}`, run: () => void goto(`/browse?cat=actors&q=${encodeURIComponent(person.name)}`) }
		];
		at = menuAt(event, menuItems.length);
	}
</script>

{#if cast.length > 0}
	<section class="cast">
		<div class="cast-head">
			<h2 class="label">{heading}</h2>
			{#if animeTitle}
				<div class="cast-toggle" role="group" aria-label="Voice cast language">
					<button type="button" class:on={castMode === 'sub'} onclick={() => pickCastMode('sub')}>Sub</button>
					<button type="button" class:on={castMode === 'dub'} onclick={() => pickCastMode('dub')}>Dub</button>
				</div>
			{/if}
		</div>
		{#if castMode === 'dub' && dubLoading}
			<p class="faint small">Loading English dub cast…</p>
		{:else if castMode === 'dub' && shownCast.length === 0}
			<p class="faint small">No English dub cast listed for this title.</p>
		{:else}
		<ul>
			{#each shownCast as person, index (`${person.id ?? person.sourceId ?? person.name}:${index}`)}
				<li oncontextmenu={(event) => personMenu(event, person)}>
					{#if person.id || person.sourceId}
						<a href={href(person)} title="Everything else with {person.name}">
							{#if person.photo}
								<img src={person.photo} alt="" loading="lazy" />
							{:else}
								<span class="noface" style:--tint={letterColor(person.name)} aria-hidden="true">{initialsOf(person.name)}</span>
							{/if}
							<span class="who" data-no-translate>{person.name}</span>
							{#if person.character}<span class="role faint">{person.character}</span>{/if}
						</a>
					{:else}
						<div class="plain">
							{#if person.photo}
								<img src={person.photo} alt="" loading="lazy" />
							{:else}
								<span class="noface" style:--tint={letterColor(person.name)} aria-hidden="true">{initialsOf(person.name)}</span>
							{/if}
							<span class="who" data-no-translate>{person.name}</span>
							{#if person.character}<span class="role faint">{person.character}</span>{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
		{/if}
		{#if note}<p class="faint hint">{note}</p>{/if}
	</section>
{/if}

{#if at}<ContextMenu {at} items={menuItems} close={() => (at = null)} />{/if}

<style>
	.cast-head {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 0 0 10px;
	}

	.cast-head .label {
		margin: 0;
	}

	.cast-toggle {
		display: inline-flex;
		padding: 2px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--ink) 7%, transparent);
		border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent);
	}

	.cast-toggle button {
		background: none;
		border: none;
		color: var(--ink-soft);
		font-size: var(--text-2xs);
		font-weight: 600;
		padding: 3px 10px;
		border-radius: 6px;
		cursor: pointer;
	}

	.cast-toggle button.on {
		background: var(--accent);
		color: var(--paper);
	}

	.label {
		font-family: var(--body);
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-faint);
		margin: 0 0 10px;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0 0 4px;
		display: flex;
		gap: 14px;
		overflow-x: auto;
	}

	li {
		flex: 0 0 88px;
	}

	a,
	.plain {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	img,
	.noface {
		width: 88px;
		height: 88px;
		border-radius: 50%;
		object-fit: cover;
		border: 1px solid var(--rule);
		transition: border-color 0.14s ease;
	}

	.noface {
		display: grid;
		place-items: center;
		background: linear-gradient(135deg, color-mix(in srgb, var(--tint, var(--accent)) 72%, #181a24), color-mix(in srgb, var(--tint, var(--accent)) 42%, #0c0d12));
		color: #fff;
		font-family: var(--display);
		font-weight: 700;
		font-size: var(--text-lg);
		letter-spacing: 0.04em;
		text-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
	}

	a:hover img,
	a:hover .noface {
		border-color: var(--accent);
	}

	.who {
		font-size: var(--text-xs);
		font-weight: 600;
		line-height: 1.25;
	}

	.role {
		font-size: var(--text-2xs);
		line-height: 1.25;
	}

	.hint {
		font-size: var(--text-xs);
		margin: 8px 0 0;
	}
</style>
