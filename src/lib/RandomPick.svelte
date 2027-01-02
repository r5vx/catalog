<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { wording } from '$lib/altText';
	import { watchHref } from '$lib/friendLinks';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import type { SearchResult } from '$lib/server/metadata/types';
	import { addTitle, save } from '$lib/save.svelte';

	/**
	 * Browse → Random (owner, 2026-11-15: "more fun ... some lootbox ... it does like an opening
	 * animation and the random thing pops out"): a window in the middle of the screen with a box.
	 * Clicked, the box shakes while the pick is asked for (src/routes/api/browse/random), its lid
	 * flies off and the poster comes out in a burst of light, colored by how well rated it is
	 * (gold 8.3+, purple 7.6+, blue 6.8+, silver below), like a loot box's rarity. Then: Watch now,
	 * Want to watch, Completed, Open, or Roll again. Under the box: film, series, anime, or several
	 * of them (each roll picks one of those on); really
	 * random anime (any of TMDB's, not only popular ones; off unless turned on); leave out what's
	 * in the library (on). Those are kept in settings. The genre starts as the one Browse is showing.
	 */
	type Kind = 'movies' | 'tv' | 'anime' | 'comics';
	type BrowsePick = { href: string; title: string; posterUrl: string | null; year?: number; kind?: string; overview?: string; externalRating?: number };
	type Phase = 'idle' | 'shaking' | 'opening' | 'shown' | 'failed';
	let { cat = '', genre = '', genres = [] }: { cat?: string; genre?: string; genres?: { value: string; label: string }[] } = $props();
	const fixedKind = $derived(cat === 'actors' ? 'actors' : null);

	const KINDS: { value: Kind; label: string }[] = [
		{ value: 'movies', label: 'Movie' },
		{ value: 'tv', label: 'TV show' },
		{ value: 'anime', label: 'Anime' },
		{ value: 'comics', label: 'Manga & Webtoons' }
	];
	/** The kinds that can be picked: hidden categories (globally, or by the Everything filter) aren't offered at all. */
	const allowedKinds = $derived.by(() => {
		const hidden = new Set<string>(page.data.hiddenBrowse ?? []);
		return KINDS.filter((option) =>
			!(option.value === 'anime' && (page.data.hideAnime || hidden.has('anime'))) &&
			!(option.value === 'comics' && (page.data.hideManga || hidden.has('comics'))) &&
			!(option.value === 'movies' && hidden.has('movies')) &&
			!(option.value === 'tv' && hidden.has('tv')));
	});

	let open = $state(false);
	let phase = $state<Phase>('idle');
	/** The kinds it may pick from: one or more (owner, 2026-11-16: "TV show and anime at the same time"). */
	let kinds = $state<Kind[]>(['movies']);
	let deep = $state(false);
	/** No box to open: the pick comes straight out (the window's "Skip the box"). */
	let quick = $state(false);
	let leaveOutLibrary = $state(true);
	let pickedGenre = $state('');
	// (Raw: a $state object is a proxy, and `pick === found` below was never true, so it never settled.)
	let pick = $state.raw<SearchResult | BrowsePick | null>(null);
	let problem = $state('');
	/** What it was added to the library as ('' not yet). */
	let added = $state('');
	let adding = $state(false);
	let crateEl = $state<HTMLButtonElement | null>(null);
	/** Pressed down (before the click opens it) so the box gives at once under the finger. */
	let pressing = $state(false);
	let saved: { kinds: Kind[]; deep: boolean; library: boolean; quick: boolean } | null = null;
	let rollAsked = 0;

	const t = (text: string) => wording(page.data.altMode, text);
	const here = $derived(page.url.pathname + page.url.search);
	const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const wait = (ms: number) => new Promise((done) => setTimeout(done, reducedMotion() ? 0 : ms));

	/** The light's color: how well rated it is. */
	const tier = $derived.by(() => {
		const rating = pick?.externalRating ?? 0;
		if (phase !== 'opening' && phase !== 'shown') return 'var(--accent)';
		return rating >= 8.3 ? '#f5c542' : rating >= 7.6 ? '#b07cff' : rating >= 6.8 ? '#4fa9ff' : '#cfd8d3';
	});

	const isFilm = (result: SearchResult) => result.sourceId.startsWith('movie:') || (!result.sourceId.startsWith('tv:') && result.categorySlug === 'movies');
	const link = (result: SearchResult | BrowsePick) => 'href' in result ? result.href + (result.href.includes('?') ? '&' : '?') + 'back=' + encodeURIComponent(here)
		: `/title/${result.source}/${encodeURIComponent(result.sourceId)}?back=${encodeURIComponent(here)}`;
	const watchLink = (result: SearchResult) => watchHref({ title: result.title, type: isFilm(result) ? 'movie' : 'tv', year: result.year });

	onMount(() => {
		fetch('/api/browse/random?prefs=1')
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => (saved = answer?.prefs ?? null))
			.catch(() => {});
	});

	async function openWindow() {
		open = true;
		// On Browse → Everything (!cat or cat === 'all'), default to all offered categories;
		// on a specific tab, ensure that tab is included; otherwise restore last selection.
		const offered = allowedKinds.map((option) => option.value);
		const here: Kind | null = cat === 'tv' || cat === 'anime' || cat === 'movies' || cat === 'comics' ? cat : null;
		const last = (saved?.kinds?.length ? saved.kinds : (['movies'] as Kind[])).filter((kind) => offered.includes(kind));
		kinds = !cat || cat === 'all'
			? [...offered]
			: here && offered.includes(here) && !last.includes(here) ? [here] : last.length ? [...last] : [...offered].slice(0, 1);
		deep = saved?.deep ?? false;
		quick = saved?.quick ?? false;
		leaveOutLibrary = !(saved?.library ?? false);
		pickedGenre = genre;
		newBoxColor();
		reset();
		await tick();
		if (quick) void roll();
		else crateEl?.focus();
	}

	function close() {
		rollAsked++;
		open = false;
	}

	/** The box's own color, another one every roll (owner, 2026-11-16): a hue well away from the last. */
	let boxHue = $state(Math.floor(Math.random() * 360));
	const boxColor = $derived(`hsl(${boxHue} 68% 56%)`);
	function newBoxColor() {
		boxHue = (boxHue + 60 + Math.floor(Math.random() * 240)) % 360;
	}

	function reset() {
		rollAsked++;
		phase = 'idle';
		pick = null;
		problem = '';
		added = '';
	}

	function keep() {
		saved = { kinds: [...kinds], deep, library: !leaveOutLibrary, quick };
		void save('/api/browse/random', saved);
	}

	/** On or off; the last one on stays on (there has to be something to pick from). */
	function toggleKind(value: Kind) {
		if (kinds.includes(value)) {
			if (kinds.length === 1) return;
			kinds = kinds.filter((k) => k !== value);
		} else kinds = allowedKinds.map((option) => option.value).filter((k) => k === value || kinds.includes(k));
		keep();
	}

	/** A poster loaded before it's shown, so it doesn't come out of the box blank. */
	const preload = (src: string | null) =>
		new Promise<void>((done) => {
			if (!src) return done();
			const image = new Image();
			image.onload = image.onerror = () => done();
			image.src = src;
			setTimeout(done, 4000);
		});

	async function roll() {
		if (phase === 'shaking' || phase === 'opening') return;
		if (phase === 'shown') newBoxColor();
		// Every roll — including quick "Skip the box" mode — goes back through the busy state.
		// Keeping the old card on screen made a second click look dead (and let clicks race).
		reset();
		const mine = rollAsked;
		phase = 'shaking';
		// One of the kinds on, each as likely as the others.
		const kind = kinds[Math.floor(Math.random() * kinds.length)] ?? 'movies';
		const params = new URLSearchParams({ kind: fixedKind ?? kind });
		// The manga tab's own filters count too (its genres until another one is picked here).
		if (cat === 'comics' && kind === 'comics') {
			for (const key of ['q', 'xgenres', 'tags', 'xtags', 'status', 'from', 'to', 'year', 'sort', ...(pickedGenre === genre ? ['genres'] : [])]) {
				const value = page.url.searchParams.get(key);
				if (value) params.set(key, value);
			}
			const type = page.url.searchParams.get('kind');
			if (type) params.set('type', type);
		}
		if (pickedGenre) params.set('genre', pickedGenre);
		if (deep) params.set('deep', '1');
		if (!leaveOutLibrary) params.set('library', '1');
		const asked = fetch(`/api/browse/random?${params}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((answer) => {
				const found = (answer?.pick ?? null) as SearchResult | BrowsePick | null;
				// Warm the poster during the shake/opening animation, but don't hold the result
				// hostage to a slow image (comic covers could take the full 4 s timeout).
				if (found && !quick) void preload(found.posterUrl);
				return found;
			})
			.catch(() => null);
		// (It shakes at least this long, so the opening is worth watching even when TMDB is quick.)
		const [found] = await Promise.all([asked, quick ? null : wait(1100)]);
		if (!open || mine !== rollAsked) return;
		if (!found) {
			phase = 'failed';
			problem = t('Nothing came back. Try again in a moment.');
			return;
		}
		pick = found;
		if (quick) {
			phase = 'shown';
			return;
		}
		phase = 'opening';
		await wait(950);
		if (open && mine === rollAsked && pick === found) phase = 'shown';
	}

	async function addAs(status: 'planned' | 'completed') {
		if (!pick || 'href' in pick || adding) return;
		adding = true;
		const id = await addTitle(pick.source, pick.sourceId, status);
		adding = false;
		if (id !== null) added = status === 'planned' ? t('Added to Want to watch') : t('Added as Completed');
	}

	function onKey(event: KeyboardEvent) {
		if (open && event.key === 'Escape') {
			event.preventDefault();
			close();
		}
	}

	/** Bits of light flying out, each its own way. */
	const SPARKS = Array.from({ length: 16 }, (_, i) => ({ angle: (360 / 16) * i + (i % 2 ? 8 : -6), far: 120 + ((i * 37) % 70), size: 4 + (i % 3) * 2, delay: (i % 4) * 30 }));
</script>

<svelte:window onkeydown={onKey} />

<!-- Brighter than the buttons around it, so it's noticed (owner: "just a grey box no one will pay attention to"). -->
{#snippet dice()}
	<Icon name="dice" size={17} />
{/snippet}

<button type="button" class="random-button" onclick={openWindow}>
	{@render dice()}
	{t('Random')}
</button>

{#if open}
	<!-- (Only a press on the dimmed part itself closes it: never one inside the window.) -->
	<div class="shade" role="presentation" onpointerdown={(e) => e.target === e.currentTarget && close()}>
		<div class="window" role="dialog" aria-modal="true" aria-label="Random" style:--tier={tier}>
			<button type="button" class="close" onclick={close} aria-label="Close">
				<Icon name="x" size={18} />
			</button>

			<div class="stage" class:revealed={phase === 'opening' || phase === 'shown'}>
				{#if phase === 'opening' || phase === 'shown'}
					<div class="burst" aria-hidden="true">
						<div class="rays"></div>
						<div class="glow"></div>
						{#each SPARKS as spark, i (i)}
							<span class="spark" style:--angle="{spark.angle}deg" style:--far="{spark.far}px" style:--size="{spark.size}px" style:--delay="{spark.delay}ms"></span>
						{/each}
					</div>
				{/if}

				{#if quick && phase !== 'shown'}
					<div class="quick">
						{#if phase === 'shaking'}
							<p class="hint">{t('Picking one…')}</p>
						{:else}
							{#if phase === 'failed'}<p class="hint">{problem}</p>{/if}
							<button type="button" class="btn btn-primary" onclick={roll}>{t('Pick one')}</button>
						{/if}
					</div>
				{:else if phase !== 'shown'}
					<button
						type="button"
						class="crate"
						style:--box={boxColor}
						class:shaking={phase === 'shaking'}
						class:opening={phase === 'opening'}
						class:pressed={pressing}
						bind:this={crateEl}
						onpointerdown={() => (pressing = true)}
						onpointerup={() => (pressing = false)}
						onpointerleave={() => (pressing = false)}
						onpointercancel={() => (pressing = false)}
						onclick={roll}
						disabled={phase === 'shaking' || phase === 'opening'}
						aria-label={t('Open the box')}
					>
						<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" aria-hidden="true">
							<defs>
								<linearGradient id="crate-body" x1="0" y1="0" x2="0" y2="1">
									<stop offset="0" class="body-top" />
									<stop offset="1" class="body-bottom" />
								</linearGradient>
								<linearGradient id="crate-lid" x1="0" y1="0" x2="0" y2="1">
									<stop offset="0" class="lid-top" />
									<stop offset="1" class="lid-bottom" />
								</linearGradient>
							</defs>
							<ellipse class="floor" cx="100" cy="186" rx="70" ry="8" />
							<g class="body">
								<rect x="32" y="96" width="136" height="84" rx="8" fill="url(#crate-body)" />
								<rect class="ribbon" x="90" y="96" width="20" height="84" />
								<rect class="shine" x="40" y="104" width="10" height="64" rx="5" />
							</g>
							<g class="lid">
								<rect x="24" y="74" width="152" height="28" rx="7" fill="url(#crate-lid)" />
								<rect class="ribbon" x="90" y="74" width="20" height="28" />
								<path class="bow" d="M100 74 C 82 52, 58 56, 66 70 C 72 80, 90 76, 100 74 Z" />
								<path class="bow" d="M100 74 C 118 52, 142 56, 134 70 C 128 80, 110 76, 100 74 Z" />
								<circle class="knot" cx="100" cy="73" r="7" />
							</g>
						</svg>
					</button>
					<p class="hint">
						{#if phase === 'idle'}{t('Click the box')}{:else if phase === 'failed'}{problem}{:else}{t('Picking one…')}{/if}
					</p>
				{/if}

				{#if pick && (phase === 'opening' || phase === 'shown')}
					<div class="prize" class:settled={phase === 'shown'}>
						<a href={link(pick)} class="poster" onclick={close}>
							{#if pick.posterUrl}<img src={pick.posterUrl} alt="" />{:else}<span class="no-poster" data-no-translate>{pick.title}</span>{/if}
						</a>
						{#if phase === 'shown'}
							<div class="about">
								<a href={link(pick)} class="title" onclick={close} data-no-translate>{pick.title}</a>
								<span class="meta">
									{pick.year ?? ''}{pick.kind ? ` · ${pick.kind}` : ''}
									{#if pick.externalRating}<span class="score"><Icon name="star" size="1em" filled inline /> {pick.externalRating.toFixed(1)}</span>{/if}
								</span>
								{#if pick.overview}<p class="overview" data-no-translate>{pick.overview}</p>{/if}
								<div class="row">
									{#if !('href' in pick)}<a href={watchLink(pick)} class="btn btn-primary" onclick={close}>{t('Watch now')}</a>{/if}
									<a href={link(pick)} class="btn" onclick={close}>{t('Open')}</a>
								</div>
								{#if !('href' in pick) && added}
									<p class="added">{added}</p>
								{:else if !('href' in pick)}
									<div class="row">
										<button type="button" class="btn" disabled={adding} onclick={() => addAs('planned')}>{t('Want to watch')}</button>
										<button type="button" class="btn" disabled={adding} onclick={() => addAs('completed')}>{t('Completed')}</button>
									</div>
								{/if}
								<!-- The Random button's dice and glow (owner, 2026-11-16). -->
								<button type="button" class="random-button again" onclick={roll}>
									{@render dice()}
									{t('Roll again')}
								</button>
							</div>
						{/if}
					</div>
				{/if}
			</div>

			<div class="choices">
				<!-- One or more: it picks from all the ones on. -->
				{#if !fixedKind}
				<div class="kinds" role="group" aria-label="What kind">
					{#each allowedKinds as option (option.value)}
						<button type="button" class="kind" class:on={kinds.includes(option.value)} aria-pressed={kinds.includes(option.value)} onclick={() => toggleKind(option.value)}>
							{t(option.label)}
						</button>
					{/each}
				</div>
				{/if}
				<div class="toggles">
					{#if !fixedKind}
					<label><input type="checkbox" bind:checked={deep} onchange={keep} /> {t('Really random (not only popular ones)')}</label>
					{/if}
					<label><input type="checkbox" bind:checked={quick} onchange={keep} /> {t('Skip the box')}</label>
					{#if !fixedKind}
					<label><input type="checkbox" bind:checked={leaveOutLibrary} onchange={keep} /> {t("Leave out what's in my library")}</label>
					{/if}
					{#if !fixedKind}
						<div class="genre-pick">
							<span>{t('Genre')}</span>
							<SelectMenu
								ariaLabel="Genre"
								options={genres}
								value={pickedGenre}
								direction="up"
								onchange={(next) => (pickedGenre = next)}
							/>
						</div>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.random-button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: 38px;
		box-sizing: border-box;
		padding: 0 14px;
		border: 0;
		border-radius: var(--radius-sm, 8px);
		font: inherit;
		font-size: var(--text-md);
		font-weight: 600;
		white-space: nowrap;
		cursor: pointer;
		color: var(--accent-ink);
		background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #ffd36e));
		box-shadow: 0 2px 10px -3px color-mix(in srgb, var(--accent) 70%, transparent);
		transition: transform 0.15s ease, box-shadow 0.15s ease;
	}
	.random-button:hover {
		transform: translateY(-1px);
		box-shadow: 0 5px 16px -4px color-mix(in srgb, var(--accent) 80%, transparent);
	}
	.random-button:active {
		transform: translateY(1px) scale(0.94);
		box-shadow: 0 1px 4px -2px color-mix(in srgb, var(--accent) 70%, transparent);
	}
	.random-button:hover :global(svg) {
		animation: tumble 0.6s ease;
	}
	.random-button:focus-visible {
		outline: 2px solid var(--ink);
		outline-offset: 2px;
	}
	@keyframes tumble {
		40% { transform: rotate(-18deg) scale(1.1); }
		100% { transform: rotate(360deg); }
	}
	.quick {
		min-height: 120px;
		display: grid;
		place-items: center;
		align-content: center;
		gap: 10px;
	}
	.shade {
		position: fixed;
		inset: 0;
		z-index: 3000;
		display: grid;
		place-items: center;
		padding: 16px;
		background: rgb(0 0 0 / 0.55);
		animation: fade 0.18s ease-out;
	}

	.window {
		position: relative;
		width: min(640px, 100%);
		max-height: calc(100vh - 32px);
		overflow: visible;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px 20px 20px;
		border: 1px solid var(--rule);
		border-radius: calc(var(--radius) * 1.5);
		background: var(--surface);
		box-shadow: 0 24px 70px rgb(0 0 0 / 0.45);
		animation: rise 0.22s ease-out;
	}

	.close {
		position: absolute;
		top: 10px;
		right: 10px;
		z-index: 3;
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: var(--ink-soft);
		cursor: pointer;
	}

	.close:hover {
		background: var(--surface-2);
		color: var(--ink);
	}

	/* ---------------------------------------------------------- the box */

	.stage {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		min-height: 330px;
		overflow: hidden;
		border-radius: var(--radius);
		background: radial-gradient(circle at 50% 60%, color-mix(in srgb, var(--tier) 22%, transparent), transparent 65%), var(--surface-2);
		transition: background 0.4s;
	}

	.crate {
		position: relative;
		z-index: 2;
		width: 210px;
		height: 210px;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		animation: crate-in 0.46s cubic-bezier(0.22, 0.9, 0.3, 1.25) both, float 3s ease-in-out 0.46s infinite;
		filter: drop-shadow(0 0 18px color-mix(in srgb, var(--box) 45%, transparent));
	}

	.crate:hover:not(:disabled) :global(svg) {
		transform: scale(1.05) rotate(-2deg);
	}

	.crate.pressed:not(:disabled) {
		transform: scale(0.94) translateY(3px);
		animation: none;
	}

	.crate:disabled {
		cursor: default;
	}

	.crate :global(svg) {
		width: 100%;
		height: 100%;
		overflow: visible;
		transform-origin: 50% 92%;
		transition: transform 0.2s;
	}

	.body-top {
		stop-color: color-mix(in srgb, var(--box, var(--accent)) 88%, white);
	}

	.body-bottom {
		stop-color: color-mix(in srgb, var(--box, var(--accent)) 62%, black);
	}

	.lid-top {
		stop-color: color-mix(in srgb, var(--box, var(--accent)) 70%, white);
	}

	.lid-bottom {
		stop-color: color-mix(in srgb, var(--box, var(--accent)) 80%, black);
	}

	.ribbon,
	.bow {
		fill: #fff4d6;
	}

	.knot {
		fill: #f3d488;
	}

	.shine {
		fill: rgb(255 255 255 / 0.22);
	}

	.floor {
		fill: rgb(0 0 0 / 0.18);
	}

	.lid {
		transform-box: fill-box;
		transform-origin: 50% 100%;
	}

	/* Clicked: the whole box recoils at once (squash, spring up, settle), then the lid rattles. */
	.crate.shaking {
		animation: crate-recoil 0.32s cubic-bezier(0.2, 0.8, 0.25, 1) both;
	}

	.crate.shaking :global(svg) {
		animation: shake 0.3s linear 0.12s infinite;
	}

	.crate.shaking .lid {
		animation: rattle 0.3s linear 0.12s infinite;
	}

	/* Open: the lid flies off and the box sinks away. */
	.crate.opening {
		animation: sink 0.9s ease-in forwards;
	}

	.crate.opening .lid {
		animation: lid-off 0.6s cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
	}

	.hint {
		position: relative;
		z-index: 2;
		margin: 6px 0 0;
		min-height: 1.3em;
		color: var(--ink-soft);
		font-size: var(--text-md);
	}

	/* ---------------------------------------------------------- the light */

	.burst {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		pointer-events: none;
	}

	.rays {
		position: absolute;
		width: 760px;
		height: 760px;
		background: repeating-conic-gradient(from 0deg, color-mix(in srgb, var(--tier) 34%, transparent) 0deg 7deg, transparent 7deg 22deg);
		mask-image: radial-gradient(circle, black 18%, transparent 62%);
		animation: rays-in 0.5s ease-out, spin 14s linear infinite;
		transition: opacity 0.6s;
	}

	/* Landed: the light settles down so the words over it read easily. */
	.stage:has(.prize.settled) .rays {
		opacity: 0.4;
	}

	.stage:has(.prize.settled) .glow {
		opacity: 0.2;
	}

	.glow {
		position: absolute;
		width: 260px;
		height: 260px;
		border-radius: 50%;
		background: radial-gradient(circle, color-mix(in srgb, var(--tier) 75%, white) 0%, color-mix(in srgb, var(--tier) 40%, transparent) 40%, transparent 70%);
		animation: flash 0.9s ease-out forwards;
	}

	.spark {
		position: absolute;
		width: var(--size);
		height: var(--size);
		border-radius: 50%;
		background: color-mix(in srgb, var(--tier) 70%, white);
		box-shadow: 0 0 8px var(--tier);
		opacity: 0;
		animation: spark 0.9s ease-out var(--delay) forwards;
	}

	/* ---------------------------------------------------------- what came out */

	.prize {
		position: absolute;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 18px;
		animation: pop 0.75s cubic-bezier(0.18, 0.9, 0.3, 1.15) both;
	}

	.prize.settled {
		position: relative;
		align-items: flex-start;
		width: 100%;
		padding: 18px;
		animation: none;
	}

	.poster {
		flex: none;
		display: block;
		width: 170px;
		aspect-ratio: 2 / 3;
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--sunk);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--tier) 80%, transparent), 0 0 34px color-mix(in srgb, var(--tier) 55%, transparent), 0 14px 30px rgb(0 0 0 / 0.35);
	}

	.poster img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.no-poster {
		display: grid;
		place-items: center;
		height: 100%;
		padding: 10px;
		text-align: center;
		font-weight: 600;
	}

	.about {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		animation: fade 0.3s ease-out;
	}

	.title {
		font-family: var(--display);
		font-size: var(--text-xl);
		font-weight: 600;
		line-height: 1.15;
		color: var(--ink);
	}

	.title:hover {
		color: var(--accent);
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
		color: var(--ink-soft);
		font-size: var(--text-sm);
	}

	.score {
		color: var(--tier);
		font-weight: 700;
		text-shadow: 0 0 10px color-mix(in srgb, var(--tier) 45%, transparent);
	}

	.overview {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--ink-soft);
		display: -webkit-box;
		-webkit-line-clamp: 4;
		line-clamp: 4;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.added {
		margin: 0;
		color: var(--good);
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.again {
		align-self: flex-start;
		margin-top: 4px;
	}

	/* ---------------------------------------------------------- choices */

	.choices {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.kinds {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4px;
		padding: 4px;
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.kind {
		padding: 8px 6px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		font-weight: 600;
		cursor: pointer;
	}

	.kind:hover {
		color: var(--ink);
	}

	.kind.on {
		background: var(--surface);
		color: var(--ink);
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.18);
	}

	.toggles {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
		font-size: var(--text-sm);
		color: var(--ink-soft);
	}

	.toggles label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
	}

	@media (max-width: 560px) {
		.prize.settled {
			flex-direction: column;
			align-items: center;
			text-align: center;
		}

		.prize.settled .row,
		.again {
			justify-content: center;
			align-self: center;
		}

		.meta {
			justify-content: center;
		}
	}

	/* ---------------------------------------------------------- motion */

	@keyframes fade {
		from {
			opacity: 0;
		}
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(14px) scale(0.98);
		}
	}

	@keyframes float {
		0%,
		100% {
			transform: translateY(0);
		}
		50% {
			transform: translateY(-8px);
		}
	}

	@keyframes crate-in {
		0% {
			opacity: 0;
			transform: translateY(18px) scale(0.72) rotate(-6deg);
		}
		60% {
			opacity: 1;
			transform: translateY(-6px) scale(1.06) rotate(2deg);
		}
		100% {
			opacity: 1;
			transform: translateY(0) scale(1) rotate(0);
		}
	}

	@keyframes crate-recoil {
		0% {
			transform: translateY(0) scale(1, 1);
		}
		22% {
			transform: translateY(10px) scale(1.1, 0.86);
		}
		48% {
			transform: translateY(-14px) scale(0.92, 1.08);
		}
		72% {
			transform: translateY(4px) scale(1.04, 0.97);
		}
		100% {
			transform: translateY(0) scale(1, 1);
		}
	}

	@keyframes shake {
		0% {
			transform: rotate(0) translateX(0);
		}
		25% {
			transform: rotate(-5deg) translateX(-4px);
		}
		50% {
			transform: rotate(0) translateX(0);
		}
		75% {
			transform: rotate(5deg) translateX(4px);
		}
		100% {
			transform: rotate(0) translateX(0);
		}
	}

	@keyframes rattle {
		0%,
		100% {
			transform: translateY(0);
		}
		50% {
			transform: translateY(-6px) rotate(-2deg);
		}
	}

	@keyframes lid-off {
		to {
			transform: translate(70px, -190px) rotate(48deg);
			opacity: 0;
		}
	}

	@keyframes sink {
		30% {
			transform: translateY(-6px) scale(1.04);
			opacity: 1;
		}
		100% {
			transform: translateY(90px) scale(0.7);
			opacity: 0;
		}
	}

	@keyframes pop {
		0% {
			opacity: 0;
			transform: translateY(60px) scale(0.2) rotateY(180deg);
		}
		60% {
			opacity: 1;
		}
		100% {
			opacity: 1;
			transform: translateY(0) scale(1) rotateY(0);
		}
	}

	/* (Opacity only: the turning below has the transform.) */
	@keyframes rays-in {
		from {
			opacity: 0;
		}
	}

	.toggles :global(.genre-pick) {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.toggles :global(.genre-pick select) {
		padding: 4px 10px;
		border-radius: var(--radius-sm, 6px);
		border: 1px solid var(--rule);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@keyframes flash {
		0% {
			transform: scale(0.3);
			opacity: 1;
		}
		100% {
			transform: scale(1.8);
			opacity: 0.35;
		}
	}

	@keyframes spark {
		0% {
			opacity: 1;
			transform: rotate(var(--angle)) translateX(20px);
		}
		100% {
			opacity: 0;
			transform: rotate(var(--angle)) translateX(var(--far));
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.shade,
		.window,
		.crate,
		.crate :global(svg),
		.crate .lid,
		.prize,
		.rays,
		.glow,
		.spark,
		.about {
			animation: none !important;
		}

		.crate :global(svg) {
			transition: none;
		}

		.spark {
			display: none;
		}
	}
</style>
