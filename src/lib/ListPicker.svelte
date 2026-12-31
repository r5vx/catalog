<!-- "Add to a list" (src/lib/listBox.svelte.ts): your lists with a tick on those that have the title, and a new one. Placed once, in the root layout. -->
<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { closeListPicker, listPicker, listsChanged } from '$lib/listBox.svelte';
	import { fitOnScreen } from '$lib/fitOnScreen';
	import { LIST_NAME_MOST } from '$lib/lists';

	type Row = { id: string; name: string; count: number; has: boolean };

	let lists = $state<Row[] | null>(null);
	let name = $state('');
	let problem = $state('');
	let making = $state(false);
	/** Lists with a tick still on its way to the server: a second tap waits for that answer. */
	let pending = $state<Record<string, boolean>>({});
	let box = $state<HTMLElement | null>(null);

	const open = $derived(listPicker.open);

	$effect(() => {
		const now = open;
		if (!now) return;
		lists = null;
		name = '';
		problem = '';
		fetch(`/api/lists?key=${encodeURIComponent(now.title.key)}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				if (listPicker.open !== now) return;
				lists = answer?.lists ?? [];
				if (!answer) problem = "Your lists couldn't be opened. Try again in a moment.";
			})
			.catch(() => listPicker.open === now && (problem = "Your lists couldn't be opened. Try again in a moment."));
	});

	// The box takes the keyboard (and the remote or controller) while it's open, and gives it back after.
	function holdFocus(node: HTMLElement) {
		const before = document.activeElement;
		node.focus();
		return {
			destroy() {
				if (before instanceof HTMLElement && before.isConnected) before.focus();
			}
		};
	}

	const send = (path: string, method: string, body: unknown) =>
		fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
			.then(async (r) => ({ ok: r.ok, answer: await r.json().catch(() => null) }))
			.catch(() => ({ ok: false, answer: null }));

	const titleToSend = () => {
		const t = open!.title;
		return { key: t.key, title: t.title, year: String(t.year ?? ''), type: t.type ?? '', poster: t.poster ?? '' };
	};

	/** Ticked at once, and put back if it couldn't be saved. */
	async function toggle(row: Row) {
		if (pending[row.id]) return;
		problem = '';
		const has = !row.has;
		const show = (on: boolean) => (lists = (lists ?? []).map((l) => (l.id === row.id ? { ...l, has: on, count: l.count + (on ? 1 : -1) } : l)));
		pending = { ...pending, [row.id]: true };
		show(has);
		const { ok, answer } = await send(`/api/lists/${row.id}/titles`, has ? 'POST' : 'DELETE', titleToSend());
		pending = { ...pending, [row.id]: false };
		if (ok) return listsChanged();
		show(!has);
		problem = answer?.error ?? "That couldn't be saved. Try again in a moment.";
	}

	async function create(event: SubmitEvent) {
		event.preventDefault();
		if (!name.trim() || making) return;
		problem = '';
		making = true;
		const { ok, answer } = await send('/api/lists', 'POST', { name, title: titleToSend() });
		making = false;
		if (!ok || !answer?.id) {
			problem = answer?.error ?? "That couldn't be saved. Try again in a moment.";
			return;
		}
		lists = [{ id: answer.id, name: name.trim(), count: 1, has: true }, ...(lists ?? [])];
		name = '';
		listsChanged();
	}

	function onKey(event: KeyboardEvent) {
		if (!open || event.key !== 'Escape') return;
		event.preventDefault();
		closeListPicker();
	}
</script>

<svelte:window onkeydown={onKey} />

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class="picker-backdrop" onclick={closeListPicker} oncontextmenu={(e) => { e.preventDefault(); closeListPicker(); }}></div>
	<div class="picker" role="dialog" aria-label="Add to a list" tabindex="-1" bind:this={box} use:fitOnScreen use:holdFocus style="left: {open.at.x}px; top: {open.at.y}px;">
		<p class="picker-head">Add to a list</p>
		<p class="picker-title" data-no-translate>{open.title.title}</p>
		{#if lists?.length}
			<ul>
				{#each lists as row (row.id)}
					<li>
						<button type="button" class="picker-row" class:on={row.has} aria-pressed={row.has} disabled={pending[row.id]} onclick={() => toggle(row)}>
							<span class="tick" aria-hidden="true">
								{#if row.has}<Icon name="check" />{/if}
							</span>
							<span class="picker-name" data-no-translate>{row.name}</span>
							<span class="picker-count tabular">{row.count}</span>
						</button>
					</li>
				{/each}
			</ul>
		{:else if lists === null && !problem}
			<p class="picker-note">…</p>
		{/if}
		<form class="picker-new" onsubmit={create}>
			<input type="text" maxlength={LIST_NAME_MOST} placeholder={lists?.length ? 'New list' : 'Name your first list'} aria-label="New list's name" bind:value={name} />
			<button type="submit" class="btn btn-primary" disabled={!name.trim() || making}>Create</button>
		</form>
		{#if problem}<p class="picker-note bad" role="alert">{problem}</p>{/if}
	</div>
{/if}

<style>
	.picker-backdrop {
		position: fixed;
		inset: 0;
		z-index: 2900;
	}

	.picker {
		position: fixed;
		z-index: 2901;
		box-sizing: border-box;
		width: min(300px, calc(100vw - 16px));
		padding: 12px;
		background: var(--surface);
		color: var(--ink);
		border: 1px solid var(--rule-firm);
		border-radius: 12px;
		box-shadow: 0 14px 36px rgb(0 0 0 / 40%);
	}
	.picker:focus {
		outline: none;
	}

	.picker-head {
		margin: 0;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink-faint);
	}

	.picker-title {
		margin: 2px 0 10px;
		font-weight: 600;
		line-height: 1.3;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	ul {
		list-style: none;
		margin: 0 -6px 10px;
		padding: 0;
		max-height: min(280px, 40vh);
		overflow-y: auto;
	}

	.picker-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 8px 6px;
		border: none;
		border-radius: 8px;
		background: none;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-md);
		text-align: left;
		cursor: pointer;
	}
	.picker-row:hover {
		background: var(--surface-2);
	}

	.tick {
		flex: none;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 1.5px solid var(--rule-firm);
		border-radius: 6px;
	}
	.on .tick {
		background: var(--accent);
		border-color: var(--accent);
	}
	.tick :global(svg) {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: var(--accent-ink);
		stroke-width: 3;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.picker-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.picker-count {
		color: var(--ink-faint);
		font-size: var(--text-xs);
	}

	.picker-new {
		display: flex;
		gap: 8px;
	}
	.picker-new input {
		flex: 1;
		min-width: 0;
	}

	.picker-note {
		margin: 8px 0 0;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}
	.picker-note.bad {
		color: var(--warn);
	}
</style>
