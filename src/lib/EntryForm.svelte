<script lang="ts">
	/**
	 * A title's details, as a form.
	 *
	 * Two ways to use it:
	 * - `full` (adding a title by hand): everything, rating and status included.
	 * - `details` (under a title's page): only what the quick controls at the top of the page
	 *   don't cover. Name, category, year, dates, notes and poster are saved with its button;
	 *   rating, status and the rest save themselves up there.
	 *
	 * Laid out as the poster beside a big title box, round pickers for the rest, and the
	 * status/rating/dates together in one card. No native dropdowns and no uppercase labels.
	 */
	import { untrack } from 'svelte';
	import { isWatched } from '$lib/constants';
	import StarRating from '$lib/StarRating.svelte';
	import StatusPicker from '$lib/StatusPicker.svelte';
	import ProgressPicker from '$lib/ProgressPicker.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import type { Category, Entry } from '$lib/server/db/types';

	type Props = {
		categories: Category[];
		entry?: Partial<Entry>;
		submitLabel?: string;
		mode?: 'full' | 'details';
		/** Where Cancel goes. */
		cancelHref?: string;
	};

	let { categories, entry = {}, submitLabel = 'Save', mode = 'full', cancelHref = '/' }: Props = $props();

	/**
	 * Every field keeps its own value, seeded once from the entry.
	 *
	 * They used to read straight from the prop (`value={entry.title}`), which
	 * meant any refresh of the page data reset every box back to what was
	 * stored — mid-sentence. From the outside that looks exactly like the text
	 * boxes having stopped working. Owning the values makes typing safe no
	 * matter what reloads underneath.
	 */
	const start = untrack(() => entry);

	let posterUrl = $state(start.posterUrl ?? '');
	let title = $state(start.title ?? '');
	let categoryId = $state(String(start.categoryId ?? untrack(() => categories)[0]?.id ?? ''));
	let year = $state(start.year != null ? String(start.year) : '');
	let status = $state(start.status ?? 'completed');
	let rating = $state<number | null>(start.rating ?? null);
	let rewatches = $state(Number(start.rewatches ?? 0) || 0);
	let favorite = $state(Boolean(start.favorite));
	let lastSeason = $state<number | null>(start.lastSeason ?? null);
	let lastEpisode = $state<number | null>(start.lastEpisode ?? null);
	let startedOn = $state(start.startedOn ?? '');
	let finishedOn = $state(start.finishedOn ?? '');
	let notes = $state(start.notes ?? '');

	// The day filled in beforehand only goes with something finished. Added by hand as Want to watch, a
	// title was "finished" that day, and kept that date when it really was.
	const filledIn = start.finishedOn ?? '';
	let tookAway = false;
	function statusPicked(next: string) {
		if (isWatched(next)) {
			if (tookAway && !finishedOn) finishedOn = filledIn;
			tookAway = false;
		} else if (filledIn && finishedOn === filledIn) {
			finishedOn = '';
			tookAway = true;
		}
	}

	const isMovie = $derived(categories.find((c) => String(c.id) === categoryId)?.slug === 'movies');
	const categoryOptions = $derived(categories.map((c) => ({ value: String(c.id), label: c.name })));

	/* A poster dropped or pasted on the box is kept on this computer (/api/media), like a note's picture. */
	let dragging = $state(false);
	let uploading = $state(false);
	let posterProblem = $state('');
	async function keepPicture(file: File | null | undefined) {
		if (!file || !file.type.startsWith('image/')) return;
		uploading = true;
		posterProblem = '';
		try {
			const body = new FormData();
			body.append('file', file);
			const answer = await fetch('/api/media', { method: 'POST', body });
			if (!answer.ok) throw new Error((await answer.text()) || 'That picture could not be kept.');
			posterUrl = (await answer.json()).url;
		} catch (e) {
			posterProblem = e instanceof Error ? e.message.slice(0, 120) : 'That picture could not be kept.';
		} finally {
			uploading = false;
		}
	}
	function onDrop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		void keepPicture(event.dataTransfer?.files?.[0]);
	}
	function onPaste(event: ClipboardEvent) {
		const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
		if (file) {
			event.preventDefault();
			void keepPicture(file);
		}
	}
	let fileBox: HTMLInputElement | undefined = $state();

	/* Dates as chips: "+ Started" until one is picked, then "Started Dec 4, 2026 ×". */
	function openDate(event: MouseEvent) {
		const box = (event.currentTarget as HTMLElement).parentElement?.querySelector('input');
		if (!box) return;
		try {
			box.showPicker();
		} catch {
			box.focus();
		}
	}
	const shownDate = (value: string) => {
		if (!value) return '';
		const at = new Date(`${value}T12:00:00`);
		return Number.isNaN(at.getTime()) ? value : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
	};
</script>

<div class="layout">
	<aside class="poster-side">
		<button
			type="button"
			class="poster"
			class:dragging
			class:has={posterUrl}
			onclick={() => fileBox?.click()}
			ondragover={(e) => { e.preventDefault(); dragging = true; }}
			ondragleave={() => (dragging = false)}
			ondrop={onDrop}
			onpaste={onPaste}
			aria-label="Poster: drop, paste or pick a picture"
		>
			{#if posterUrl}
				<img src={posterUrl} alt="" />
				<span class="change">Change poster</span>
			{:else}
				<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="m4 16 5-5 4 4 3-3 4 4" /><circle cx="15" cy="8" r="1.5" /></svg>
				<span class="drop-title">{uploading ? 'Keeping it…' : 'Drop a poster'}</span>
				<span class="drop-sub">or paste a picture</span>
			{/if}
		</button>
		<input bind:this={fileBox} type="file" accept="image/*" hidden onchange={(e) => keepPicture(e.currentTarget.files?.[0])} />
		<input class="pill-input" type="text" name="posterUrl" bind:value={posterUrl} placeholder="Or paste an image link" aria-label="Poster link" />
		{#if posterProblem}<p class="problem">{posterProblem}</p>{/if}
	</aside>

	<div class="fields">
		<input class="title-box" type="text" id="title" name="title" bind:value={title} required autocomplete="off" placeholder="Title" aria-label="Title" />

		<div class="pills">
			<input type="hidden" name="categoryId" value={categoryId} />
			<SelectMenu options={categoryOptions} value={categoryId} ariaLabel="Category" onchange={(next) => (categoryId = next)} />
			<input class="pill-input year" type="number" id="year" name="year" bind:value={year} min="1870" max="2100" placeholder="Year" aria-label="Year" />
		</div>

		{#if mode === 'full'}
			<section class="card">
				<div class="card-top">
					<StarRating bind:value={rating} name="rating" large />
					<input type="hidden" name="favorite" value={favorite ? 'on' : ''} />
					<button type="button" class="fav" class:on={favorite} aria-pressed={favorite} onclick={() => (favorite = !favorite)}>
						<svg width="15" height="15" viewBox="0 0 24 24" fill={favorite ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6C19 16.5 12 21 12 21z" /></svg>
						Favorite
					</button>
				</div>

				<StatusPicker bind:value={status} name="status" onchange={statusPicked} />

				{#if !isMovie}
					<div class="reached">
						<span class="soft">Reached</span>
						<ProgressPicker seasons={null} bind:season={lastSeason} bind:episode={lastEpisode} seasonName="lastSeason" episodeName="lastEpisode" />
					</div>
				{/if}

				<div class="when">
					<span class="soft">Rewatched</span>
					<input type="hidden" name="rewatches" value={rewatches} />
					<span class="stepper">
						<button type="button" aria-label="Fewer" onclick={() => (rewatches = Math.max(0, rewatches - 1))} disabled={rewatches <= 0}>−</button>
						<strong class="tabular">{rewatches}×</strong>
						<button type="button" aria-label="More" onclick={() => (rewatches = Math.min(999, rewatches + 1))}>+</button>
					</span>
					<span class="divider" aria-hidden="true"></span>
					{@render dateChip('Started', 'startedOn', startedOn, (v) => (startedOn = v))}
					{@render dateChip('Finished', 'finishedOn', finishedOn, (v) => (finishedOn = v))}
				</div>
			</section>
		{:else}
			<div class="when plain">
				{@render dateChip('Started', 'startedOn', startedOn, (v) => (startedOn = v))}
				{@render dateChip('Finished', 'finishedOn', finishedOn, (v) => (finishedOn = v))}
			</div>
		{/if}

		<textarea id="notes" name="notes" bind:value={notes} placeholder="What did you think of it?" aria-label="Notes and review"></textarea>

		<div class="actions">
			{#if mode === 'full'}<a href={cancelHref} class="ghost">Cancel</a>{/if}
			<button type="submit" class="primary">{submitLabel}</button>
		</div>
	</div>
</div>

{#snippet dateChip(label: string, name: string, value: string, set: (v: string) => void)}
	<span class="date-chip" class:empty={!value}>
		<input
			type="date"
			{name}
			{value}
			aria-label={label}
			tabindex="-1"
			onchange={(e) => set(e.currentTarget.value)}
		/>
		{#if value}
			<button type="button" class="date-open" onclick={openDate}>
				<span class="soft">{label}</span>
				<strong>{shownDate(value)}</strong>
			</button>
			<button type="button" class="clear" aria-label="Clear {label.toLowerCase()} date" onclick={() => set('')}>
				<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
			</button>
		{:else}
			<button type="button" class="date-open" onclick={openDate}>+ {label}</button>
		{/if}
	</span>
{/snippet}

<style>
	.layout {
		display: grid;
		grid-template-columns: 240px minmax(0, 1fr);
		gap: 28px;
		align-items: start;
	}

	@media (max-width: 760px) {
		.layout {
			grid-template-columns: 1fr;
			gap: 20px;
		}
		.poster-side {
			max-width: 220px;
		}
	}

	.poster-side {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.poster {
		position: relative;
		aspect-ratio: 2 / 3;
		width: 100%;
		padding: 18px;
		box-sizing: border-box;
		border-radius: 14px;
		border: 2px dashed var(--rule-firm);
		background: var(--surface);
		color: var(--ink-soft);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		text-align: center;
		cursor: pointer;
		overflow: hidden;
		font: inherit;
		transition: border-color 0.12s ease, background 0.12s ease;
	}

	.poster:hover,
	.poster.dragging {
		border-color: var(--accent);
		background: var(--accent-bg);
	}

	.poster.has {
		padding: 0;
		border-style: solid;
		border-width: 1px;
		border-color: var(--rule);
	}

	.poster img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.poster .change {
		position: absolute;
		left: 8px;
		right: 8px;
		bottom: 8px;
		padding: 7px 0;
		border-radius: 999px;
		background: rgb(0 0 0 / 0.6);
		color: #fff;
		font-size: var(--text-xs);
		font-weight: 600;
		opacity: 0;
		transition: opacity 0.12s ease;
	}

	.poster.has:hover .change,
	.poster.has:focus-visible .change {
		opacity: 1;
	}

	.drop-title {
		font-weight: 600;
		color: var(--ink);
		font-size: var(--text-md);
	}

	.drop-sub {
		font-size: var(--text-xs);
	}

	.pill-input {
		height: 44px;
		padding: 0 16px;
		box-sizing: border-box;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-md);
	}

	.poster-side .pill-input {
		height: 40px;
		font-size: var(--text-sm);
		border-color: var(--rule);
	}

	.problem {
		margin: 0;
		color: var(--accent);
		font-size: var(--text-sm);
	}

	.fields {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}

	.title-box {
		height: 64px;
		padding: 0 20px;
		box-sizing: border-box;
		border-radius: 14px;
		border: 1px solid var(--rule-firm);
		background: var(--surface);
		color: var(--ink);
		font: 600 clamp(1.3rem, 2.4vw, 1.75rem) var(--display);
	}

	.title-box:focus,
	.pill-input:focus,
	textarea:focus {
		border-color: var(--accent);
		outline: none;
	}

	.pills {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.pills .year {
		width: 110px;
	}

	.card {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 18px 20px;
		border-radius: 16px;
		background: var(--surface);
		border: 1px solid var(--rule);
	}

	.card-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.fav {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 38px;
		padding: 0 16px;
		border-radius: 999px;
		border: 1px solid var(--rule-firm);
		background: none;
		color: var(--ink-soft);
		font: 600 var(--text-sm) var(--body);
		cursor: pointer;
	}

	.fav.on {
		border-color: var(--accent);
		background: var(--accent-bg);
		color: var(--accent);
	}

	.reached {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}

	.soft {
		color: var(--ink-soft);
		font-size: var(--text-sm);
	}

	.when {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		padding-top: 14px;
		border-top: 1px solid var(--rule);
	}

	.when.plain {
		padding-top: 0;
		border-top: 0;
	}

	.stepper {
		display: inline-flex;
		align-items: center;
		height: 36px;
		border-radius: 999px;
		border: 1px solid var(--rule);
	}

	.stepper button {
		width: 36px;
		height: 34px;
		border: 0;
		background: none;
		color: var(--ink-soft);
		font-size: var(--text-lg);
		cursor: pointer;
	}

	.stepper button:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.stepper strong {
		min-width: 30px;
		text-align: center;
		font-size: var(--text-sm);
	}

	.divider {
		width: 1px;
		height: 24px;
		background: var(--rule);
		margin: 0 4px;
	}

	.date-chip {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 36px;
		padding: 0 6px 0 4px;
		border-radius: 999px;
		background: var(--sunk);
		border: 1px solid var(--rule);
		font-size: var(--text-sm);
	}

	.date-chip.empty {
		background: none;
		border-style: dashed;
		border-color: var(--rule-firm);
		padding: 0;
	}

	/* The real date box sits under the chip so its calendar opens there. */
	.date-chip input {
		position: absolute;
		left: 0;
		bottom: 0;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
		border: 0;
		padding: 0;
	}

	.date-open {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 100%;
		padding: 0 10px;
		border: 0;
		background: none;
		color: var(--ink);
		font: inherit;
		cursor: pointer;
	}

	.date-chip.empty .date-open {
		padding: 0 14px;
		color: var(--ink-soft);
		font-weight: 600;
	}

	.clear {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border: 0;
		border-radius: 50%;
		background: var(--surface-2);
		color: var(--ink-soft);
		cursor: pointer;
	}

	textarea {
		min-height: 120px;
		padding: 16px 18px;
		box-sizing: border-box;
		border-radius: 16px;
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-md);
		line-height: 1.5;
		resize: vertical;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 10px;
	}

	.primary,
	.ghost {
		display: inline-flex;
		align-items: center;
		height: 46px;
		padding: 0 24px;
		border-radius: 999px;
		font: 600 var(--text-md) var(--body);
		cursor: pointer;
		text-decoration: none;
	}

	.primary {
		border: 0;
		background: var(--accent);
		color: var(--accent-ink, #141414);
		font-weight: 700;
	}

	.ghost {
		border: 1px solid var(--rule-firm);
		background: none;
		color: var(--ink);
	}
</style>
