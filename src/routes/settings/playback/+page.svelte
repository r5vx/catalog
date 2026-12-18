<script lang="ts">
	import { qualityName } from '$lib/qualityName';
	import { LANGUAGES as ALL_LANGUAGES } from '$lib/i18n/languages';
	import { untrack } from 'svelte';
	import WatchProgress from './WatchProgress.svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import { discordLocal } from '$lib/discordPresence.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const TABS = [
		{ id: 'general', label: 'General' },
		{ id: 'progress', label: 'Watch progress' },
		{ id: 'stops', label: 'Stall log' }
	] as const;
	type Tab = (typeof TABS)[number]['id'];
	const TAB_KEY = 'catalog.settings.tab:playback';
	const savedTab = () => (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_KEY) : null);
	const urlTab = () => (TABS.find((t) => t.id === page.url.searchParams.get('tab'))?.id ?? TABS.find((t) => t.id === savedTab())?.id ?? 'general') as Tab;
	let tab = $state<Tab>(untrack(urlTab));
	$effect(() => {
		const next = page.url.searchParams.get('tab');
		if (next && TABS.some((t) => t.id === next)) {
			tab = next as Tab;
			try { sessionStorage.setItem(TAB_KEY, next); } catch {}
		}
	});
	function pickTab(id: Tab) {
		tab = id;
		try { sessionStorage.setItem(TAB_KEY, id); } catch {}
		if (typeof window !== 'undefined') {
			const url = new URL(window.location.href);
			url.searchParams.set('tab', id);
			window.history.replaceState(window.history.state, '', url);
		}
	}

	const discord = $derived.by(() => {
		const local = discordLocal.override;
		return local && local.profile === page.data.playbackProfile ? local.preference : page.data.discordPresence;
	});
	let savingDiscord = $state(false);
	let discordSaveFailed = $state(false);
	async function saveDiscord(preference: { enabled: boolean; hideTitle: boolean; hideGames?: boolean }) {
		const profile = page.data.playbackProfile;
		if (savingDiscord) return;
		savingDiscord = true;
		discordSaveFailed = false;
		if (!preference.enabled || preference.hideTitle || preference.hideGames) discordLocal.override = { profile, preference: {
			enabled: preference.enabled && Boolean(discord?.enabled),
			hideTitle: preference.hideTitle || Boolean(discord?.hideTitle),
			hideGames: preference.hideGames || Boolean(discord?.hideGames)
		} };
		try {
			const response = await fetch('/api/desktop/discord', {
				method: 'POST', headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ profile, ...preference })
			});
			if (!response.ok) throw new Error();
			discordLocal.override = { profile, preference };
			await invalidateAll();
			discordLocal.override = null;
		} catch {
			discordSaveFailed = true;
		} finally {
			savingDiscord = false;
		}
	}

	type Stop = {
		at: string;
		title?: string;
		source?: string;
		height?: number;
		quality?: string;
		tv?: boolean;
		position?: number;
		aheadSeconds?: number;
		needsMbps?: number | null;
		piecesMbps?: number[];
		fromMemory?: number;
		servers?: string[];
		relayed?: boolean;
		previewsDownloading?: number;
		hearingSound?: boolean;
		pictureAhead?: number | null;
		soundAhead?: number | null;
		soundPiecesSeconds?: number[];
		computer?: { host: string; pieces: number; mbpsEach: number; slowestSeconds: number }[];
		// Kept since 2026-10-25 (older stops don't have them):
		what?: string;
		stoppedSeconds?: number;
		/** Still loading 8 s after a jump (Skip Intro, back 10 s): counted from the jump. */
		afterJump?: boolean;
		ended?: 'played' | 'still' | 'left';
		pieceCameAfter?: number | null;
		hevc?: boolean;
		framesDrawn?: number | null;
		framesDropped?: number | null;
		gap?: number | null;
		hidden?: boolean;
		waitingFor?: { kind: string; n: number; seconds: number } | null;
		lastPieceSecondsAgo?: number | null;
		before?: { secondsBefore: number; what: string }[];
	};
	const stops = $derived(data.stops as Stop[]);

	// Player preferences (stored in localStorage, read directly by WatchPlayer).
	let prefAnimeAudio = $state<'Japanese' | 'English'>('Japanese');
	let prefQuality = $state('1080p');
	let prefCaptions = $state<'auto' | 'on' | 'off'>('auto');
	let prefVideoFit = $state<'contain' | 'cover'>('contain');
	let prefAutoplay = $state(true);
	let prefAutoSkip = $state(false);
	let prefSubAutoSync = $state(true);
	let prefSaved = $state(false);
	$effect(() => {
		if (typeof localStorage === 'undefined') return;
		try {
			const a = localStorage.getItem('catalog:animeAudio');
			if (a === 'English' || a === 'Japanese') prefAnimeAudio = a;
			const q = localStorage.getItem('catalog:defaultQuality');
			if (q) prefQuality = q;
			const c = localStorage.getItem('catalog:defaultCaptions');
			if (c === 'auto' || c === 'on' || c === 'off') prefCaptions = c;
			const f = localStorage.getItem('catalog:videoFit');
			if (f === 'contain' || f === 'cover') prefVideoFit = f;
			prefAutoplay = localStorage.getItem('catalog-autoplay') !== '0';
			prefAutoSkip = localStorage.getItem('catalog-autoskip') === '1';
			prefSubAutoSync = localStorage.getItem('catalog:subAutoSync2') !== '0';
		} catch {}
	});
	function savePlayerPrefs() {
		try {
			localStorage.setItem('catalog:animeAudio', prefAnimeAudio);
			localStorage.setItem('catalog:defaultQuality', prefQuality);
			localStorage.setItem('catalog:defaultCaptions', prefCaptions);
			localStorage.setItem('catalog:videoFit', prefVideoFit);
			localStorage.setItem('catalog-autoplay', prefAutoplay ? '1' : '0');
			localStorage.setItem('catalog-autoskip', prefAutoSkip ? '1' : '0');
			localStorage.setItem('catalog:subAutoSync2', prefSubAutoSync ? '1' : '0');
			prefSaved = true;
		} catch {}
	}

	let autoSolve = $state(true);
	let autoSolveSaved = $state(false);
	$effect(() => { autoSolve = data.autoSolve; });
	async function saveAutoSolve(on: boolean) {
		autoSolve = on;
		autoSolveSaved = false;
		const answer = await fetch('/api/auto-solve', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ on })
		}).catch(() => null);
		autoSolveSaved = Boolean(answer?.ok);
	}

	// Picture: how this computer's Catalog window draws video (after it's opened again).
	let noOverlay = $state(false);
	let overlaySaved = $state(false);
	$effect(() => {
		noOverlay = data.noOverlay;
	});
	async function saveNoOverlay(on: boolean) {
		noOverlay = on;
		overlaySaved = false;
		const answer = await fetch('/api/video-drawing', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ noOverlay: on })
		}).catch(() => null);
		overlaySaved = Boolean(answer?.ok);
	}
	/** The newest few, one line each (owner, 2026-11-15: the long list pushed the rest of the page down). */
	const FIRST_SHOWN = 5;
	let showAllStops = $state(false);
	const shownStops = $derived(showAllStops ? stops : stops.slice(0, FIRST_SHOWN));

	const when = (iso: string) =>
		new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
	const typical = (list: number[] = []) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
	const droppedShare = (stop: Stop) =>
		stop.framesDrawn && stop.framesDropped != null ? stop.framesDropped / (stop.framesDrawn + stop.framesDropped) : 0;
	/** Something from the moments before, matching `pattern`. */
	const justBefore = (stop: Stop, pattern: RegExp) => stop.before?.findLast((e) => pattern.test(e.what));

	/** A best guess at why, from the numbers (the numbers themselves are shown too). */
	function guess(stop: Stop): string {
		if (stop.what) return `${stop.what}.`;
		const each = typical(stop.piecesMbps);
		const need = stop.needsMbps ?? null;
		const site = stop.computer?.find((c) => c.pieces > 0);
		const ahead = stop.aheadSeconds ?? 0;

		// Plenty loaded: the connection wasn't it.
		if (ahead >= 3) {
			if (stop.gap != null) return `A hole of ${stop.gap} s in the video where it stopped (missing from this copy, not still loading): the player stepped over it.`;
			if (droppedShare(stop) > 0.1)
				return `The computer couldn't draw the picture fast enough (${stop.framesDropped} of ${stop.framesDrawn! + stop.framesDropped!} frames dropped in 10 s)${stop.hevc ? '. HEVC is hard work for some computers; the plain 7Movies copy is easier' : ''}.`;
			if (stop.hidden) return `The window was hidden or minimized, with ${ahead} s loaded.`;
			const change = justBefore(stop, /^quality changed|^sound track changed|^decoder rebuilt|^fresh link/);
			if (change) return `Right after: ${change.what} (${change.secondsBefore} s before), with ${ahead} s loaded.`;
			const jump = justBefore(stop, /^jumped/);
			if (jump && jump.secondsBefore < 10) return `Just after a jump (${jump.what}), with ${ahead} s loaded.`;
			const warning = justBefore(stop, /^player: /);
			if (warning) return `Not the connection (${ahead} s was loaded); just before, ${warning.what.replace('player: ', '')}.`;
			return `Not the connection: ${ahead} s was loaded. The browser paused the picture on its own.`;
		}

		// Ran out: what wasn't arriving.
		const timeouts = stop.before?.filter((e) => /took too long|didn't download/.test(e.what)).length ?? 0;
		if (stop.lastPieceSecondsAgo != null && stop.lastPieceSecondsAgo >= 8 && (stop.waitingFor || timeouts) && !site)
			return `Nothing arrived for ${stop.lastPieceSecondsAgo} s before it stopped: the video server stopped answering${timeouts ? ` (${timeouts} piece${timeouts > 1 ? 's' : ''} timed out)` : ''}.`;
		if (stop.waitingFor && stop.waitingFor.seconds >= 4) {
			const came = stop.pieceCameAfter != null ? `; it came after ${stop.pieceCameAfter} s` : stop.ended === 'still' ? '; still not here 30 s later' : '';
			return `A ${stop.waitingFor.kind} piece hung: asked for ${stop.waitingFor.seconds} s before${came}${each !== null && need && each >= need ? ', while other pieces came fast' : ''}.`;
		}
		// (Some playlists don't say how fast the video needs to come: then a piece taking 8 s or more.)
		const siteSlow = stop.relayed && site && (need ? site.mbpsEach < need : site.slowestSeconds >= 8);
		if (stop.pieceCameAfter != null && stop.pieceCameAfter >= 4)
			return `A ${stop.waitingFor?.kind ?? ''} piece took ${stop.pieceCameAfter} s to come${siteSlow ? `: the site was slow sending to this computer (${site!.mbpsEach} Mbps a piece, slowest ${site!.slowestSeconds} s)` : ''}.`;
		if (siteSlow) return `The site was slow sending to this computer (${site!.mbpsEach} Mbps a piece, slowest ${site!.slowestSeconds} s).`;
		if (stop.relayed && site && each !== null && need && each < need) return 'This computer had it, but it reached the TV slowly (Wi-Fi between them).';
		if (each !== null && need && each < need) return `The video server was slow (${each} Mbps a piece, ${need} needed).`;
		if (stop.pictureAhead != null && stop.soundAhead != null && stop.soundAhead < 2 && stop.pictureAhead >= 10)
			return `The sound track ran out while the picture was ${stop.pictureAhead} s ahead.`;
		if (stop.pictureAhead != null && stop.soundAhead != null && stop.pictureAhead < 2 && stop.soundAhead >= 10)
			return `The picture ran out while the sound was ${stop.soundAhead} s ahead.`;
		if (!stop.waitingFor && stop.lastPieceSecondsAgo != null && stop.lastPieceSecondsAgo > 10)
			return `The player had stopped asking for pieces (the last came ${stop.lastPieceSecondsAgo} s before).`;
		if (stop.previewsDownloading || stop.hearingSound) return 'Catalog was downloading other things at the same time.';
		// Older stops: mostly a switch (another source, episode or a fresh link) caught as the old video was cleared.
		if (!stop.height && !stop.position) return 'Probably a switch of source or episode, not a stop (kept before switches were left out).';
		return 'No clear cause in the numbers.';
	}

	const lasted = (stop: Stop) => (stop.afterJump && stop.stoppedSeconds != null ? 'After a jump: ' : '') + (lastedFor(stop) ?? '');
	const lastedFor = (stop: Stop) =>
		stop.stoppedSeconds == null ? null : stop.ended === 'still' ? 'still stopped after 30 s' : stop.ended === 'left' ? `${stop.stoppedSeconds} s, then left or changed` : `${stop.stoppedSeconds} s`;

	/*
	 * This profile's audio language (src/lib/server/audioLanguage.ts): films and shows come dubbed
	 * in it where Movy has a copy, the original otherwise.
	 */
	const LANGUAGES = [{ code: '', name: 'Original' }, ...ALL_LANGUAGES.filter((l) => l.code !== 'en').map((l) => ({ code: l.code as string, name: l.name }))];
	let audioLanguage = $state('');
	let audioSaved = $state(false);
	$effect(() => {
		fetch('/api/profile-audio')
			.then((r) => (r.ok ? r.json() : null))
			.then((d) => {
				if (d) audioLanguage = d.language ?? '';
			})
			.catch(() => {});
	});
	async function saveAudioLanguage() {
		audioSaved = false;
		await fetch('/api/profile-audio', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: audioLanguage }) }).catch(() => {});
		audioSaved = true;
	}
</script>

<svelte:head><title>Playback · Catalog</title></svelte:head>

<nav class="tabs" aria-label="Playback">
	{#each TABS as t (t.id)}
		<button
			type="button"
			data-tab-link
			class:active={tab === t.id}
			aria-current={tab === t.id ? 'page' : undefined}
			onclick={() => pickTab(t.id)}
		>
			{t.label}
		</button>
	{/each}
</nav>

{#if tab === 'general'}
<div class="sections">
	<section class="card">
		<div class="head"><h2>Player preferences</h2></div>
		<p class="muted">Defaults used when you start watching. You can still override any of these inside the player.</p>
		<div class="switch-list">
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Default anime audio</span>
					<span class="switch-sub">Preferred audio track when starting an anime.</span>
				</span>
				<select bind:value={prefAnimeAudio} onchange={savePlayerPrefs} aria-label="Default anime audio">
					<option value="Japanese">Sub (Japanese)</option>
					<option value="English">Dub (English)</option>
				</select>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Default video quality</span>
					<span class="switch-sub">Preferred resolution when multiple streams are available.</span>
				</span>
				<select bind:value={prefQuality} onchange={savePlayerPrefs} aria-label="Default video quality">
					<option value="4K">4K / Highest</option>
					<option value="1080p">1080p (Recommended)</option>
					<option value="720p">720p</option>
					<option value="480p">480p</option>
				</select>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Default captions</span>
					<span class="switch-sub">Choose whether subtitles turn on automatically, always, or never.</span>
				</span>
				<select bind:value={prefCaptions} onchange={savePlayerPrefs} aria-label="Default captions">
					<option value="auto">Auto (on for Sub / foreign)</option>
					<option value="on">Always on</option>
					<option value="off">Always off</option>
				</select>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Video framing</span>
					<span class="switch-sub">Keep original aspect ratio or crop to fill widescreen displays.</span>
				</span>
				<select bind:value={prefVideoFit} onchange={savePlayerPrefs} aria-label="Video framing">
					<option value="contain">Fit (original ratio)</option>
					<option value="cover">Fill screen (crop)</option>
				</select>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Auto-play next episode</span>
					<span class="switch-sub">Automatically advance when an episode finishes.</span>
				</span>
				<span class="switch">
					<input type="checkbox" bind:checked={prefAutoplay} onchange={savePlayerPrefs} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Auto-skip intros &amp; credits</span>
					<span class="switch-sub">Automatically skip detected opening and ending sequences.</span>
				</span>
				<span class="switch">
					<input type="checkbox" bind:checked={prefAutoSkip} onchange={savePlayerPrefs} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Auto-sync subtitles</span>
					<span class="switch-sub">Automatically align subtitle timing with speech when needed.</span>
				</span>
				<span class="switch">
					<input type="checkbox" bind:checked={prefSubAutoSync} onchange={savePlayerPrefs} />
					<span class="track"></span>
				</span>
			</label>
		</div>
		{#if prefSaved}<p class="faint small">Saved.</p>{/if}
	</section>

	<section class="card">
		<div class="head"><h2>Audio language</h2></div>
		<p class="muted">
			For this profile. Plays dubbed where there's a copy in this language (often lower quality). Subtitles and Catalog's own language are in Settings → Language.
		</p>
		<div class="inline-form">
			<select bind:value={audioLanguage} onchange={saveAudioLanguage} aria-label="Audio language">
				{#each LANGUAGES as language (language.code)}
					<option value={language.code}>{language.name}</option>
				{/each}
			</select>
			{#if audioSaved}<span class="muted">Saved.</span>{/if}
		</div>
	</section>

	{#if discord}
		<section class="card">
			<div class="head"><h2>Discord Rich Presence</h2></div>
			<div class="switch-list">
				<label class="switch-row">
					<span class="switch-copy">
						<span class="switch-title">Share activity on Discord</span>
						<span class="switch-sub">Show what you’re watching or playing in the Discord desktop app for this profile.</span>
					</span>
					<span class="switch">
						<input type="checkbox" checked={discord.enabled} disabled={savingDiscord} onchange={(event) => saveDiscord({ enabled: event.currentTarget.checked, hideTitle: discord?.hideTitle ?? false, hideGames: discord?.hideGames ?? false })} />
						<span class="track"></span>
					</span>
				</label>
				<label class="switch-row">
					<span class="switch-copy">
						<span class="switch-title">Hide title and artwork</span>
						<span class="switch-sub">Show that you’re using Catalog without revealing the movie or show.</span>
					</span>
					<span class="switch">
						<input type="checkbox" checked={discord.hideTitle} disabled={savingDiscord} onchange={(event) => saveDiscord({ enabled: discord?.enabled ?? false, hideTitle: event.currentTarget.checked, hideGames: discord?.hideGames ?? false })} />
						<span class="track"></span>
					</span>
				</label>
				<label class="switch-row">
					<span class="switch-copy">
						<span class="switch-title">Hide when playing games</span>
						<span class="switch-sub">Don’t show Catasong, Guess the Anime, or Freeze Frame on Discord.</span>
					</span>
					<span class="switch">
						<input type="checkbox" checked={Boolean(discord.hideGames)} disabled={savingDiscord} onchange={(event) => saveDiscord({ enabled: discord?.enabled ?? false, hideTitle: discord?.hideTitle ?? false, hideGames: event.currentTarget.checked })} />
						<span class="track"></span>
					</span>
				</label>
			</div>
			{#if discordSaveFailed}<p class="muted" role="status">Couldn’t save Discord settings. Try again.</p>{/if}
		</section>
	{/if}

	<section class="card">
		<div class="head"><h2>Sources &amp; video rendering</h2></div>
		<div class="switch-list">
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Solve Cloudflare checks automatically</span>
					<span class="switch-sub">Checks Showbox in the background for all devices. Skips AllAnime copies that need human verification. Turn off for manual checks.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={autoSolve} onchange={(e) => saveAutoSolve(e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
			<label class="switch-row">
				<span class="switch-copy">
					<span class="switch-title">Draw video without the graphics card's overlay</span>
					<span class="switch-sub">Try this if video jumps or flickers on this computer. Takes effect on next launch.</span>
				</span>
				<span class="switch">
					<input type="checkbox" checked={noOverlay} onchange={(e) => saveNoOverlay(e.currentTarget.checked)} />
					<span class="track"></span>
				</span>
			</label>
		</div>
		{#if autoSolveSaved}<p class="faint small">Saved.</p>{/if}
		{#if overlaySaved}<p class="faint small">Saved. Close Catalog and open it again.</p>{/if}
	</section>
</div>
{:else if tab === 'progress'}
<!-- Saved positions and history (was its own page, Watch Progress, until 2026-11-14). -->
<div class="part card"><WatchProgress /></div>
{:else}
<div class="sections">
	<section class="card wide-full">
		<div class="head"><h2>Times a video stopped to load</h2></div>
		<p class="muted">
			From this computer and the TVs that watch through it.
		</p>

		{#if stops.length}
			<ul class="stops">
				{#each shownStops as stop (stop.at)}
					<li>
						<details>
						<summary>
							<span class="top">
								<b>{stop.title || 'Video'}</b>
								<span class="faint">{when(stop.at)}{stop.tv ? ' · TV' : ''}</span>
							</span>
							<span class="why">{guess(stop)}</span>
						</summary>
						<dl>
							<dt>Source</dt><dd>{stop.source ?? '—'} · {stop.height ? qualityName(stop.height) : (stop.quality ?? '')}{stop.relayed ? ' · through this computer' : ''}</dd>
							<dt>Loaded ahead</dt><dd>{stop.aheadSeconds ?? '—'} s{stop.pictureAhead != null && stop.soundAhead != null ? ` (picture ${stop.pictureAhead} s, sound ${stop.soundAhead} s)` : ''}</dd>
							<dt>Each piece</dt><dd>{stop.piecesMbps?.length ? `${stop.piecesMbps.join(' · ')} Mbps` : '—'}{stop.needsMbps ? ` (needs ${stop.needsMbps})` : ''}</dd>
							{#if stop.relayed}
								<dt>This computer</dt>
								<dd>{stop.computer?.length ? stop.computer.map((c) => `${c.host}: ${c.mbpsEach} Mbps a piece, slowest ${c.slowestSeconds} s`).join('; ') : 'nothing fetched in the last 90 s'}</dd>
							{/if}
							{#if stop.soundPiecesSeconds?.length}
								<dt>Sound pieces</dt><dd>{stop.soundPiecesSeconds.join(' · ')} s each</dd>
							{/if}
							{#if lasted(stop)}
								<dt>Stopped for</dt><dd>{lasted(stop)}</dd>
							{/if}
							{#if stop.waitingFor !== undefined}
								<dt>Waiting on</dt>
								<dd>{stop.waitingFor ? `${stop.waitingFor.kind} piece #${stop.waitingFor.n}, asked ${stop.waitingFor.seconds} s before${stop.pieceCameAfter != null ? `, came after ${stop.pieceCameAfter} s` : ''}` : 'nothing'}{stop.lastPieceSecondsAgo != null ? ` · last piece ${stop.lastPieceSecondsAgo} s before` : ''}</dd>
							{/if}
							{#if stop.framesDrawn != null}
								<dt>Picture</dt><dd>{stop.hevc ? 'HEVC' : 'H.264'} · {stop.framesDropped} of {stop.framesDrawn + (stop.framesDropped ?? 0)} frames dropped in 10 s{stop.gap != null ? ` · hole of ${stop.gap} s where it stopped` : ''}{stop.hidden ? ' · window hidden' : ''}</dd>
							{/if}
							{#if stop.before?.length}
								<dt>Just before</dt><dd>{stop.before.map((e) => `${e.what} (${e.secondsBefore} s)`).join(' · ')}</dd>
							{/if}
							<dt>Server</dt><dd>{stop.servers?.join(', ') || '—'}</dd>
							<dt>Also downloading</dt><dd>{[stop.previewsDownloading ? 'preview pictures' : '', stop.hearingSound ? 'sound for auto-timing' : ''].filter(Boolean).join(', ') || 'nothing'}</dd>
						</dl>
						</details>
					</li>
				{/each}
			</ul>
			{#if stops.length > FIRST_SHOWN}
				<button type="button" class="btn show-all" onclick={() => (showAllStops = !showAllStops)}>
					{showAllStops ? 'Show fewer' : `Show all ${stops.length}`}
				</button>
			{/if}
		{:else}
			<p class="faint">None yet.</p>
		{/if}
	</section>
</div>
{/if}

<style>
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px;
		margin-bottom: 1.5rem;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
		width: fit-content;
		max-width: 100%;
	}

	.tabs button {
		display: inline-flex;
		align-items: center;
		padding: 7px 14px;
		border: 0;
		background: none;
		border-radius: var(--radius-sm);
		color: var(--ink-soft);
		font: inherit;
		font-size: var(--text-md);
		cursor: pointer;
	}

	.tabs button:hover {
		color: var(--ink);
	}

	.tabs button.active {
		background: var(--accent-bg);
		color: var(--accent);
	}

	.sections {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.card {
		padding: 18px 20px;
		border: 1px solid var(--rule);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.part {
		margin-top: 0;
	}

	.switch-list {
		display: flex;
		flex-direction: column;
	}

	.switch-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 11px 0;
		border-top: 1px solid color-mix(in srgb, var(--rule) 65%, transparent);
		cursor: pointer;
	}

	/* Every dropdown the same width, so they line up down the card (they started wherever their
	   row's words ended). */
	.switch-row > select {
		flex: 0 0 15rem;
		width: 15rem;
	}

	/* A phone: the words over the dropdown, which gets the whole width ("1080p (Recommer" was cut). */
	@media (max-width: 560px) {
		.switch-row:has(> select) {
			flex-direction: column;
			align-items: stretch;
			gap: 8px;
		}

		.switch-row > select {
			flex: none;
			width: 100%;
		}
	}

	.switch-row:first-child {
		border-top: 0;
		padding-top: 2px;
	}

	.switch-row:last-child {
		padding-bottom: 2px;
	}

	.switch-copy {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.switch-title {
		font-size: var(--text-md);
		color: var(--ink);
	}

	.switch-sub {
		font-size: var(--text-sm);
		color: var(--ink-faint);
	}

	.switch {
		position: relative;
		flex-shrink: 0;
		width: 40px;
		height: 22px;
	}

	.switch input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: pointer;
	}

	.switch .track {
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 999px;
		background: var(--rule);
		transition: background 0.16s ease;
	}

	.switch .track::after {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #fff;
		transition: transform 0.16s ease;
	}

	.switch input:checked + .track {
		background: var(--accent);
	}

	.switch input:checked + .track::after {
		transform: translateX(18px);
	}

	.switch input:focus-visible + .track {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.small {
		font-size: var(--text-sm);
	}

	/* Watch progress, under the playback sections: the same space as between any two. */
	.part {
		margin-top: 38px;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.head {
		border-bottom: 1px solid var(--rule);
		padding-bottom: 8px;
	}

	h2 {
		font-size: var(--text-lg);
	}

	.muted {
		font-size: var(--text-md);
		margin: 0;
	}

	.stops {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}

	.stops li {
		border-bottom: 1px solid var(--rule);
	}

	/* One line a stop: title, when, and the likely reason; a press opens the details. */
	summary {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 0;
		cursor: pointer;
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	.top {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.why {
		font-size: var(--text-sm);
		color: var(--ink-faint);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	details[open] .why {
		white-space: normal;
	}

	details[open] dl {
		padding-bottom: 10px;
	}

	.show-all {
		align-self: flex-start;
	}

	dl {
		display: grid;
		grid-template-columns: 130px 1fr;
		gap: 2px 12px;
		margin: 0;
		font-size: var(--text-sm);
	}

	dt {
		color: var(--ink-faint);
	}

	dd {
		margin: 0;
		word-break: break-word;
	}
</style>
