<script lang="ts">
	/**
	 * "Seen all of it?" on the page of a show marked finished, when it has movies or specials not
	 * ticked yet: one line above its episodes, never a dialog, and gone for good after any answer
	 * (owner, 2026-12-16). Imports and + Add only know "Completed", so this is where it's asked.
	 */
	type Extra = { key: string; name: string; year: string };

	let {
		movies,
		specials,
		onanswer
	}: {
		movies: Extra[];
		specials: Extra[];
		/** `seen`: the keys of those watched. `finished`: false for "Not finished". */
		onanswer: (seen: string[], finished: boolean) => Promise<boolean>;
	} = $props();

	let choosing = $state(false);
	let picked = $state<string[]>([]);
	let busy = $state(false);
	let failed = $state(false);

	const extras = $derived([...movies, ...specials]);
	const counted = $derived(
		[
			movies.length ? `${movies.length} ${movies.length === 1 ? 'movie' : 'movies'}` : '',
			specials.length ? `${specials.length} ${specials.length === 1 ? 'special' : 'specials'}` : ''
		]
			.filter(Boolean)
			.join(' · ')
	);

	async function answer(seen: string[], finished = true) {
		busy = true;
		failed = !(await onanswer(seen, finished));
		busy = false;
	}
	const toggle = (key: string) => (picked = picked.includes(key) ? picked.filter((one) => one !== key) : [...picked, key]);
</script>

<div class="seen-all">
	<div class="ask">
		<p><strong>Seen all of it?</strong> <span class="faint">{counted}</span></p>
		<div class="answers">
			{#if choosing}
				<button type="button" class="answer main" disabled={busy} onclick={() => answer(picked)}>Save</button>
				<button type="button" class="answer" disabled={busy} onclick={() => (choosing = false)}>Cancel</button>
			{:else}
				<button type="button" class="answer main" disabled={busy} onclick={() => answer(extras.map((one) => one.key))}>Yes, everything</button>
				<button type="button" class="answer" disabled={busy} onclick={() => answer([])}>Just the episodes</button>
				<button type="button" class="answer" disabled={busy} onclick={() => (choosing = true)}>Some of them</button>
				<button type="button" class="answer" disabled={busy} onclick={() => answer([], false)}>Not finished</button>
			{/if}
		</div>
	</div>
	{#if choosing}
		<ul>
			{#each extras as one (one.key)}
				{@const on = picked.includes(one.key)}
				<li>
					<button type="button" class="extra" class:on aria-pressed={on} onclick={() => toggle(one.key)}>
						<span class="tick" aria-hidden="true"></span>
						<span class="name" data-no-translate>{one.name}</span>
						{#if one.year}<span class="faint tabular">{one.year}</span>{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if failed}<p class="bad" role="alert">Couldn't save</p>{/if}
</div>

<style>
	.seen-all {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0 0 14px;
		padding: 10px 14px;
		border: 1px solid var(--rule);
		border-radius: 12px;
		background: var(--surface);
		font-size: 0.88rem;
	}
	.ask {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 18px;
	}
	p {
		margin: 0;
	}
	.answers,
	ul {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	ul {
		max-height: 220px;
		overflow-y: auto;
	}
	.answer,
	.extra {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		max-width: 100%;
		padding: 6px 13px;
		border: 1px solid var(--rule);
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--ink);
		font: inherit;
		font-size: 0.84rem;
		cursor: pointer;
	}
	.answer:hover:not(:disabled),
	.extra:hover {
		border-color: var(--accent);
	}
	.answer:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.answer.main {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 600;
	}
	.extra.on {
		border-color: var(--accent);
		background: var(--accent-bg);
	}
	.tick {
		flex: none;
		width: 13px;
		height: 13px;
		border: 1.5px solid var(--rule-firm);
		border-radius: 50%;
	}
	.extra.on .tick {
		border-color: var(--accent);
		background: var(--accent);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.bad {
		color: var(--bad, var(--warn));
	}
</style>
