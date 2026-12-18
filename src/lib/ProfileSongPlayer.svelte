<script lang="ts">
	import type { NameStyle } from '$lib/nameStyle';
	import { coverFor, isAlbumCover } from '$lib/songCover';
	import { flashVolumeTip, volumeTip } from '$lib/volumeTip';

	/**
	 * A profile theme song's player, in the look its owner picked (Edit profile → Profile theme
	 * song), at a size. Shown in the profile header (src/routes/friends/[id]/+page.svelte, which
	 * does the playing) and, small and still, as each look's card in Edit profile (`preview`).
	 *
	 * Each look is built as the real object it's named after (owner, 2026-12-09: the cassette
	 * "mogs the other ones", so the rest were redone to match):
	 * - Catasong: a now-playing card over the song's own cover, blurred, with Catasong's waveform.
	 * - Y2K Player: a silver 2000s media-player skin, glossy orbs, a blue glass screen.
	 * - Cassette: a portable tape player, the tape behind its glass door.
	 * - Vinyl: the record sliding out of its sleeve.
	 * - Retro Deck: a hi-fi receiver: walnut cheeks, brushed metal, a glowing display, a real knob.
	 * - Minimal: a small glass pill, the cover turning, a ring for how far through.
 * - iPod: a white iPod classic, Now Playing on its screen; the click wheel turns the volume like
 *   the real one, the center button plays and pauses (owner's friend, 2026-12-10).
	 * Colors follow the theme's accent. Sizes scale the whole thing (font-size, everything in em).
	 */
	type Song = NonNullable<NameStyle['profileSong']>;

	let {
		song,
		playing = false,
		busy = false,
		active = false,
		volume = 35,
		progress = 0,
		liveBars = null,
		preview = false,
		onToggle = () => {},
		onRestart = () => {},
		onStop = () => {},
		onVolume = () => {},
		onSeek
	}: {
		song: Song;
		/** Asked to play (it may still be loading). */
		playing?: boolean;
		/** Loading. */
		busy?: boolean;
		/** Sound coming out (playing and not muted). */
		active?: boolean;
		volume?: number;
		/** 0–100 through the song, when it's known. */
		progress?: number;
		/** Real beat bars (32 values, 0–100) while the kept file plays. */
		liveBars?: number[] | null;
		/** A still, small copy (Edit profile's look cards): nothing can be pressed. */
		preview?: boolean;
		onToggle?: () => void;
		onRestart?: () => void;
		onStop?: () => void;
		onVolume?: (value: number) => void;
		/** Moved along the progress bar: 0–1 through the song (owner, 2026-12-10: "let the user drag the progress bar"). */
		onSeek?: (fraction: number) => void;
	} = $props();

	const look = $derived(song.style ?? 'catasong');
	const size = $derived(song.size ?? 'normal');
	const playLabel = $derived(playing ? 'Pause profile song' : 'Play profile song');

	/** The song's real album cover when one is found (src/lib/songCover.ts), else its picture. */
	let found = $state('');
	$effect(() => {
		const title = song.title;
		const artist = song.artist;
		const art = song.art;
		found = '';
		if (!title || isAlbumCover(art)) return;
		let gone = false;
		void coverFor(title, artist).then((c) => {
			if (!gone) found = c;
		});
		return () => {
			gone = true;
		};
	});
	const picture = $derived(found || song.art || '');
	/** YouTube's 4:3 thumbnails carry black bars above and below: cropped off where shown square. */
	const boxed = $derived(!found && /i\.ytimg\.com\/vi\/[^/]+\/(hq|sd)?default|\/0\.jpg/.test(song.art ?? ''));

	// Catasong-style waveform silhouette (mirrors src/lib/catasong/Visualizer.svelte).
	const WAVE_BARS = Array.from({ length: 32 }, (_, i) => {
		const s = 0.14 + (0.56 * Math.sin(i * 1.64) ** 2 + 0.44 * Math.cos(i * 0.39) ** 2) * (0.32 + 0.56 * Math.sin(i * 0.22) ** 2);
		return {
			base: Math.round(Math.max(16, Math.min(92, s * 100))),
			dur: (0.48 + ((i * 17) % 11) * 0.06).toFixed(2),
			delay: (-((i * 0.11) % 0.9)).toFixed(2)
		};
	});
	const bar = (i: number) => (liveBars ? liveBars[i % 32] : WAVE_BARS[i % 32].base);

	/**
	 * A progress bar that can be clicked or dragged to move through the song, and moved with the
	 * arrow keys. Not on the still copies in Edit profile's look cards.
	 */
	function seekable(node: HTMLElement) {
		if (preview || !onSeek) return;
		const at = (x: number) => {
			const box = node.getBoundingClientRect();
			return box.width ? Math.min(1, Math.max(0, (x - box.left) / box.width)) : 0;
		};
		let dragging = false;
		const down = (e: PointerEvent) => {
			if (e.button !== 0) return;
			dragging = true;
			node.setPointerCapture(e.pointerId);
			onSeek?.(at(e.clientX));
		};
		const move = (e: PointerEvent) => {
			if (dragging) onSeek?.(at(e.clientX));
		};
		const up = () => (dragging = false);
		const key = (e: KeyboardEvent) => {
			const step = e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowLeft' ? -0.05 : 0;
			if (!step) return;
			e.preventDefault();
			onSeek?.(Math.min(1, Math.max(0, progress / 100 + step)));
		};
		node.addEventListener('pointerdown', down);
		node.addEventListener('pointermove', move);
		node.addEventListener('pointerup', up);
		node.addEventListener('pointercancel', up);
		node.addEventListener('keydown', key);
		return () => {
			node.removeEventListener('pointerdown', down);
			node.removeEventListener('pointermove', move);
			node.removeEventListener('pointerup', up);
			node.removeEventListener('pointercancel', up);
			node.removeEventListener('keydown', key);
		};
	}
	const canSeek = $derived(Boolean(onSeek) && !preview);

	/** How far the tape has wound: the left reel empties into the right one. */
	const wound = $derived(progress > 0 ? Math.min(1, progress / 100) : 0.3);

	/** The words around the record's label: title and artist, repeated to go round once. */
	const ringText = $derived.by(() => {
		const one = `${song.title}${song.artist ? ` · ${song.artist}` : ''}`.toUpperCase();
		let text = `${one}  ·  `;
		while (text.length < 46) text += `${one}  ·  `;
		return text.slice(0, 74);
	});
	const ringId = `ring-${Math.random().toString(36).slice(2, 9)}`;

	function vol(e: Event) {
		onVolume(Number((e.currentTarget as HTMLInputElement).value));
	}
	const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v / 5) * 5));

	/* The Retro Deck's volume knob: drag up or down, the wheel, or the arrow keys. */
	let knobFrom: { y: number; v: number } | null = null;
	function knobDown(e: PointerEvent) {
		knobFrom = { y: e.clientY, v: volume };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function knobMove(e: PointerEvent) {
		if (!knobFrom) return;
		const value = clamp(knobFrom.v + (knobFrom.y - e.clientY) * 0.9);
		onVolume(value);
		flashVolumeTip(e.currentTarget as Element, value);
	}
	function knobKey(e: KeyboardEvent) {
		const step = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 5 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -5 : 0;
		if (!step) return;
		e.preventDefault();
		onVolume(clamp(volume + step));
		flashVolumeTip(e.currentTarget as Element, clamp(volume + step));
	}
	/** Wheel turns the knob without scrolling the page (a passive listener can't stop that). */
	function wheelKnob(node: HTMLElement) {
		const turn = (e: WheelEvent) => {
			e.preventDefault();
			const value = clamp(volume + (e.deltaY < 0 ? 5 : -5));
			onVolume(value);
			flashVolumeTip(node, value);
		};
		node.addEventListener('wheel', turn, { passive: false });
		return () => node.removeEventListener('wheel', turn);
	}

	/** Minimal's ring: how far through, drawn round the play button. */
	const RING = 2 * Math.PI * 21;

	/*
	 * The iPod's click wheel: a finger going round it turns the volume (5 for every 18°), as on the
	 * real one; a press without turning is a press of the button under it. While the volume moves,
	 * the screen shows it in place of the progress bar for a moment.
	 */
	let podTurned = false;
	let podVolumeShown = $state(false);
	let podVolumeTimer: ReturnType<typeof setTimeout> | undefined;
	function showPodVolume() {
		podVolumeShown = true;
		clearTimeout(podVolumeTimer);
		podVolumeTimer = setTimeout(() => (podVolumeShown = false), 1500);
	}
	function podVolume(value: number, anchor?: Element | null) {
		onVolume(clamp(value));
		showPodVolume();
		flashVolumeTip(anchor, clamp(value));
	}
	function clickWheel(node: HTMLElement) {
		if (preview) return;
		let last: number | null = null;
		let turned = 0;
		let start = 0;
		const angle = (e: PointerEvent) => {
			const box = node.getBoundingClientRect();
			return (Math.atan2(e.clientY - (box.top + box.height / 2), e.clientX - (box.left + box.width / 2)) * 180) / Math.PI;
		};
		const down = (e: PointerEvent) => {
			if (e.button !== 0) return;
			last = angle(e);
			turned = 0;
			start = volume;
			podTurned = false;
		};
		const move = (e: PointerEvent) => {
			if (last === null) return;
			const now = angle(e);
			let delta = now - last;
			if (delta > 180) delta -= 360;
			if (delta < -180) delta += 360;
			last = now;
			turned += delta;
			if (!podTurned && Math.abs(turned) > 12) {
				podTurned = true;
				node.setPointerCapture(e.pointerId);
			}
			if (podTurned) podVolume(start + Math.round(turned / 18) * 5, node);
		};
		const up = () => {
			last = null;
			// (The click that follows a turn isn't a press of a button.)
			setTimeout(() => (podTurned = false), 0);
		};
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			podVolume(volume + (e.deltaY < 0 ? 5 : -5), node);
		};
		node.addEventListener('pointerdown', down);
		node.addEventListener('pointermove', move);
		node.addEventListener('pointerup', up);
		node.addEventListener('pointercancel', up);
		node.addEventListener('wheel', wheel, { passive: false });
		return () => {
			node.removeEventListener('pointerdown', down);
			node.removeEventListener('pointermove', move);
			node.removeEventListener('pointerup', up);
			node.removeEventListener('pointercancel', up);
			node.removeEventListener('wheel', wheel);
		};
	}
	const pod = (press: () => void) => () => {
		if (!podTurned) press();
	};
	function podKey(e: KeyboardEvent) {
		const step = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 5 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -5 : 0;
		if (!step) return;
		e.preventDefault();
		podVolume(volume + step, e.currentTarget as Element);
	}
</script>

{#snippet playIcon(sizePx = 18)}
	<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="currentColor" aria-hidden="true"><path d="M7 4.8c0-1 1.1-1.6 1.9-1.1l10.6 7.2c.8.5.8 1.7 0 2.2L8.9 20.3c-.8.5-1.9-.1-1.9-1.1V4.8Z" /></svg>
{/snippet}
{#snippet pauseIcon(sizePx = 18)}
	<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1.2" /><rect x="14" y="4" width="4" height="16" rx="1.2" /></svg>
{/snippet}
{#snippet spinIcon(sizePx = 18)}
	<svg class="spin-icon" viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" /></svg>
{/snippet}
{#snippet stateIcon(sizePx = 18)}
	{#if busy}{@render spinIcon(sizePx)}{:else if playing}{@render pauseIcon(sizePx)}{:else}{@render playIcon(sizePx)}{/if}
{/snippet}
{#snippet restartIcon(sizePx = 14)}
	<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></svg>
{/snippet}
{#snippet backIcon(sizePx = 14)}
	<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="currentColor" aria-hidden="true"><rect x="4" y="5" width="2.6" height="14" rx="1" /><path d="M20 6.2v11.6c0 .8-.9 1.3-1.6.8L9.8 12.8a1 1 0 0 1 0-1.6l8.6-5.8c.7-.5 1.6 0 1.6.8Z" /></svg>
{/snippet}
{#snippet stopIcon(sizePx = 12)}
	<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
{/snippet}
{#snippet speakerIcon(sizePx = 14)}
	{#if volume === 0}
		<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></svg>
	{:else}
		<svg viewBox="0 0 24 24" width={sizePx} height={sizePx} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /></svg>
	{/if}
{/snippet}
{#snippet marquee(text: string)}
	<span class="mq"><span>{text}</span><span aria-hidden="true">{text}</span></span>
{/snippet}
{#snippet volumeSlider(extra = '')}
	<label class="song-vol {extra}" title={volume === 0 ? 'Muted' : `Volume ${volume}%`}>
		{@render speakerIcon()}
		<input type="range" min="0" max="100" step="5" value={volume} aria-label="Profile song volume" oninput={vol} use:volumeTip />
	</label>
{/snippet}

<div
	class="song-player style-{look} size-{size}"
	style:--accent={song.color || null}
	class:playing={active}
	class:loading={busy}
	class:live-audio={Boolean(liveBars)}
	class:preview
	inert={preview}
>
	{#if look === 'catasong'}
		<!-- Catasong: a now-playing card over the song's cover. -->
		<div class="cs-card">
			<span class="cs-tint" aria-hidden="true"></span>
			<div class="cs-top">
				<span class="cs-cover">
					{#if picture}<img src={picture} alt="" class:boxed />{:else}<span class="cs-cover-plain"></span>{/if}
				</span>
				<div class="cs-words">
					<span class="cs-kicker">{busy ? 'Loading' : active ? 'Now playing' : playing ? 'Muted' : 'Theme song'}</span>
					<strong title={song.title} data-no-translate>{song.title}</strong>
					<span class="cs-artist">{song.artist}</span>
				</div>
				<button type="button" class="cs-play" onclick={onToggle} aria-label={playLabel}>{@render stateIcon(22)}</button>
			</div>
			<div class="cs-wave" aria-hidden="true">
				{#each WAVE_BARS as b, i (i)}
					<span class="cs-bar" style:--h={`${bar(i)}%`} style:--dur={`${b.dur}s`} style:--delay={`${b.delay}s`}></span>
				{/each}
			</div>
			<div class="cs-bottom">
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<span
					class="seek-hit"
					class:seekable={canSeek}
					role={canSeek ? 'slider' : undefined}
					tabindex={canSeek ? 0 : undefined}
					aria-label={canSeek ? 'Song position' : undefined}
					aria-valuenow={canSeek ? Math.round(progress) : undefined}
					aria-valuemin={canSeek ? 0 : undefined}
					aria-valuemax={canSeek ? 100 : undefined}
					aria-hidden={canSeek ? undefined : 'true'}
					{@attach seekable}
				><span class="cs-line"><b style:width={`${progress}%`}></b></span></span>
				<button type="button" class="cs-icon" title="Restart from 0:00" onclick={onRestart} aria-label="Restart song">{@render restartIcon(15)}</button>
				{@render volumeSlider('cs-vol')}
			</div>
		</div>
	{:else if look === 'wmp'}
		<!-- Y2K Player: a silver 2000s media player skin. -->
		<div class="y2k">
			<div class="y2k-bar">
				<span class="y2k-dots" aria-hidden="true"><i class="d1"></i><i class="d2"></i><i class="d3"></i></span>
				<span class="y2k-name">Catalog Player</span>
			</div>
			<div class="y2k-screen">
				<div class="y2k-viz" aria-hidden="true">
					{#each Array(28) as _, i (i)}
						<span class="y2k-col" style:--h={`${bar(i + 2)}%`} style:--dur={`${WAVE_BARS[i % 32].dur}s`} style:--delay={`${WAVE_BARS[i % 32].delay}s`}></span>
					{/each}
				</div>
				<div class="y2k-read">
					<span class="y2k-marquee">{@render marquee(`${song.title} — ${song.artist}`)}</span>
					<span class="y2k-state">{busy ? 'Buffering' : active ? 'Playing' : playing ? 'Muted' : 'Ready'}</span>
				</div>
				<span class="y2k-gloss" aria-hidden="true"></span>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				class="y2k-seek"
				class:seekable={canSeek}
				role={canSeek ? 'slider' : undefined}
				tabindex={canSeek ? 0 : undefined}
				aria-label={canSeek ? 'Song position' : undefined}
				aria-valuenow={canSeek ? Math.round(progress) : undefined}
				aria-valuemin={canSeek ? 0 : undefined}
				aria-valuemax={canSeek ? 100 : undefined}
				aria-hidden={canSeek ? undefined : 'true'}
				{@attach seekable}
			><span class="y2k-seek-fill" style:width={`${progress}%`}></span><span class="y2k-seek-knob" style:left={`${progress}%`}></span></div>
			<div class="y2k-deck">
				<span class="y2k-well">
					<button type="button" class="y2k-orb" onclick={onToggle} aria-label={playLabel}>{@render stateIcon(20)}</button>
				</span>
				<div class="y2k-pills">
					<button type="button" class="y2k-pill" title="Stop" onclick={onStop} aria-label="Stop song">{@render stopIcon(11)}</button>
					<button type="button" class="y2k-pill" title="Restart from 0:00" onclick={onRestart} aria-label="Restart song">{@render backIcon(11)}</button>
					<button type="button" class="y2k-pill" title={volume === 0 ? 'Unmute' : 'Mute'} onclick={() => onVolume(volume === 0 ? 40 : 0)} aria-label="Toggle mute">{@render speakerIcon(12)}</button>
				</div>
				<label class="y2k-vol" title={`Volume ${volume}%`}>
					<input type="range" min="0" max="100" step="5" value={volume} aria-label="Profile song volume" oninput={vol} use:volumeTip />
				</label>
			</div>
		</div>
	{:else if look === 'vinyl'}
		<div class="vinyl-stage">
			<div class="vinyl-record" aria-hidden="true">
				<div class="vinyl-spin">
					<span class="vinyl-grooves"></span>
					<svg class="vinyl-ring" viewBox="0 0 100 100" aria-hidden="true">
						<defs><path id={ringId} d="M50,50 m-25.5,0 a25.5,25.5 0 1,1 51,0 a25.5,25.5 0 1,1 -51,0" /></defs>
						<text><textPath href={`#${ringId}`} textLength="158" lengthAdjust="spacingAndGlyphs">{ringText}</textPath></text>
					</svg>
					<span class="vinyl-label">
						{#if picture}<img src={picture} alt="" class:boxed />{:else}<span class="vinyl-label-plain"></span>{/if}
					</span>
					<span class="vinyl-hole"></span>
				</div>
				<span class="vinyl-shine"></span>
			</div>
			<div class="vinyl-sleeve">
				{#if picture}
					<img src={picture} alt="" class:boxed />
				{:else}
					<span class="vinyl-sleeve-plain"><span>{song.title}</span></span>
				{/if}
				<span class="vinyl-sleeve-wear" aria-hidden="true"></span>
				<span class="vinyl-sleeve-edge" aria-hidden="true"></span>
			</div>
			<button type="button" class="vinyl-play" onclick={onToggle} aria-label={playLabel}>{@render stateIcon(20)}</button>
		</div>
		<div class="vinyl-meta">
			<div class="vinyl-words">
				<strong title={song.title} data-no-translate>{song.title}</strong>
				<span>{song.artist}</span>
			</div>
			<div class="vinyl-controls">
				<button type="button" class="song-icon-btn" title="Restart from 0:00" onclick={onRestart} aria-label="Restart song">{@render restartIcon()}</button>
				{@render volumeSlider()}
			</div>
		</div>
	{:else if look === 'retro'}
		<!-- Retro Deck: a hi-fi receiver. -->
		<div class="hifi">
			<span class="hifi-cheek left" aria-hidden="true"></span>
			<div class="hifi-face">
				<div class="hifi-head">
					<span class="hifi-brand">CATALOG</span>
					<span class="hifi-model">STEREO RECEIVER CR-1</span>
				</div>
				<div class="hifi-row">
					<div class="hifi-vfd">
						<div class="hifi-text">{@render marquee(`${song.title} — ${song.artist}`)}</div>
						<div class="hifi-spectrum" aria-hidden="true">
							{#each Array(18) as _, i (i)}
								<span class="hifi-band" style:--h={`${bar(i * 2 + 1)}%`} style:--dur={`${WAVE_BARS[i].dur}s`} style:--delay={`${WAVE_BARS[i].delay}s`}></span>
							{/each}
						</div>
						<div class="hifi-flags" aria-hidden="true">
							<span class:lit={active}>PLAY</span>
							<span class:lit={busy}>TUNING</span>
							<span class:lit={playing && !active && !busy}>MUTE</span>
							<span class="lit">STEREO</span>
						</div>
					</div>
					<!-- The whole knob and its name turn it, not only the round part. -->
					<div
						class="hifi-knob-wrap"
						role="presentation"
						title={`Volume ${volume}% (drag or scroll)`}
						onpointerdown={knobDown}
						onpointermove={knobMove}
						onpointerup={() => (knobFrom = null)}
						onpointercancel={() => (knobFrom = null)}
						{@attach wheelKnob}
					>
						<span
							class="hifi-knob"
							role="slider"
							tabindex="0"
							aria-label="Profile song volume"
							aria-valuemin="0"
							aria-valuemax="100"
							aria-valuenow={volume}
							style:--turn={`${-135 + volume * 2.7}deg`}
							onkeydown={knobKey}
						><i></i></span>
						<span class="hifi-knob-name">VOLUME</span>
					</div>
				</div>
				<div class="hifi-keys">
					<button type="button" class="hifi-key" onclick={onToggle} aria-label={playLabel}><span class="hifi-led" class:lit={active}></span>{busy ? 'LOAD' : playing ? 'PAUSE' : 'PLAY'}</button>
					<button type="button" class="hifi-key" onclick={onRestart} aria-label="Restart song"><span class="hifi-led"></span>RESTART</button>
					<button type="button" class="hifi-key" onclick={onStop} aria-label="Stop song"><span class="hifi-led"></span>STOP</button>
				</div>
			</div>
			<span class="hifi-cheek right" aria-hidden="true"></span>
		</div>
	{:else if look === 'ipod'}
		<!-- iPod: a white iPod classic, Now Playing on the screen. -->
		<div class="pod">
			<div class="pod-screen">
				<div class="pod-head">
					<span class="pod-head-state" aria-hidden="true">{#if busy}{@render spinIcon(9)}{:else if playing}{@render playIcon(9)}{:else}{@render pauseIcon(9)}{/if}</span>
					<span>Now Playing</span>
					<span class="pod-battery" aria-hidden="true"><i></i></span>
				</div>
				<div class="pod-now">
					<span class="pod-art">
						{#if picture}<img src={picture} alt="" class:boxed />{:else}<span class="pod-art-plain"></span>{/if}
					</span>
					<div class="pod-words">
						<strong title={song.title} data-no-translate>{song.title}</strong>
						<span>{song.artist}</span>
						<em>{busy ? 'Loading' : active ? 'Playing' : playing ? 'Muted' : 'Paused'}</em>
					</div>
				</div>
				{#if podVolumeShown}
					<div class="pod-volume" aria-hidden="true">
						{@render speakerIcon(10)}
						<span class="pod-track"><b style:width={`${volume}%`}></b></span>
					</div>
				{:else}
					<div class="pod-progress">
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<span
							class="pod-track seek-hit"
							class:seekable={canSeek}
							role={canSeek ? 'slider' : undefined}
							tabindex={canSeek ? 0 : undefined}
							aria-label={canSeek ? 'Song position' : undefined}
							aria-valuenow={canSeek ? Math.round(progress) : undefined}
							aria-valuemin={canSeek ? 0 : undefined}
							aria-valuemax={canSeek ? 100 : undefined}
							aria-hidden={canSeek ? undefined : 'true'}
							{@attach seekable}
						><b style:width={`${progress}%`}></b></span>
					</div>
				{/if}
			</div>
			<div
				class="pod-wheel"
				role="slider"
				tabindex={preview ? undefined : 0}
				aria-label="Profile song volume (turn the wheel)"
				aria-valuemin="0"
				aria-valuemax="100"
				aria-valuenow={volume}
				title={`Volume ${volume}% (turn the wheel)`}
				onkeydown={podKey}
				{@attach clickWheel}
			>
				<button type="button" class="pod-btn pod-menu" onclick={pod(onStop)} aria-label="Stop song">MENU</button>
				<button type="button" class="pod-btn pod-prev" onclick={pod(onRestart)} aria-label="Restart song"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true"><rect x="3" y="5" width="2.4" height="14" rx="0.8" /><path d="M13 6.4v11.2c0 .7-.8 1.1-1.4.7L5.8 12.7a.8.8 0 0 1 0-1.4l5.8-5.6c.6-.4 1.4 0 1.4.7Z" /><path d="M21 6.4v11.2c0 .7-.8 1.1-1.4.7l-5.8-5.6a.8.8 0 0 1 0-1.4l5.8-5.6c.6-.4 1.4 0 1.4.7Z" /></svg></button>
				<button type="button" class="pod-btn pod-next" onclick={pod(() => onSeek?.(Math.min(0.99, progress / 100 + 0.1)))} aria-label="Skip ahead"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" aria-hidden="true"><path d="M3 6.4v11.2c0 .7.8 1.1 1.4.7l5.8-5.6a.8.8 0 0 0 0-1.4L4.4 5.7C3.8 5.3 3 5.7 3 6.4Z" /><path d="M11 6.4v11.2c0 .7.8 1.1 1.4.7l5.8-5.6a.8.8 0 0 0 0-1.4l-5.8-5.6c-.6-.4-1.4 0-1.4.7Z" /><rect x="18.6" y="5" width="2.4" height="14" rx="0.8" /></svg></button>
				<button type="button" class="pod-btn pod-pp" onclick={pod(onToggle)} aria-label={playLabel}><svg viewBox="0 0 30 16" width="1.6em" height="0.85em" fill="currentColor" aria-hidden="true"><path d="M1 2.2v11.6c0 .8.9 1.2 1.5.8l8.6-5.8a1 1 0 0 0 0-1.6L2.5 1.4C1.9 1 1 1.4 1 2.2Z" /><rect x="16" y="1.5" width="4" height="13" rx="1" /><rect x="23" y="1.5" width="4" height="13" rx="1" /></svg></button>
				<button type="button" class="pod-center" onclick={pod(onToggle)} aria-label={playLabel}></button>
			</div>
		</div>
	{:else if look === 'minimal'}
		<!-- Minimal: a glass pill, the cover turning. -->
		<div class="mini">
			{#if picture}<span class="mini-tint" style:background-image={`url("${picture}")`} aria-hidden="true"></span>{/if}
			<span class="mini-disc">
				{#if picture}<img src={picture} alt="" class:boxed />{:else}<span class="mini-disc-plain"></span>{/if}
			</span>
			<div class="mini-words">
				<strong title={song.title} data-no-translate>{song.title}</strong>
				<span>{song.artist}</span>
			</div>
			<span class="mini-eq" aria-hidden="true">
				{#each Array(4) as _, i (i)}
					<i style:--h={`${bar(i * 7 + 3)}%`} style:--dur={`${WAVE_BARS[i * 3].dur}s`} style:--delay={`${WAVE_BARS[i * 3].delay}s`}></i>
				{/each}
			</span>
			<label class="mini-vol" title={volume === 0 ? 'Muted' : `Volume ${volume}%`}>
				{@render speakerIcon(13)}
				<input type="range" min="0" max="100" step="5" value={volume} aria-label="Profile song volume" oninput={vol} use:volumeTip />
			</label>
			<button type="button" class="mini-play" onclick={onToggle} aria-label={playLabel}>
				<svg class="mini-ring" viewBox="0 0 48 48" aria-hidden="true">
					<circle cx="24" cy="24" r="21" class="mini-ring-back" />
					<circle cx="24" cy="24" r="21" class="mini-ring-front" style:stroke-dasharray={RING} style:stroke-dashoffset={RING * (1 - progress / 100)} />
				</svg>
				<span class="mini-play-icon">{@render stateIcon(16)}</span>
			</button>
		</div>
	{:else}
		<!-- Cassette: a portable tape player, the tape behind its glass door. -->
		<div class="deck">
			<div class="deck-keys">
				<button type="button" class="deck-key" title="Back to the start" onclick={onRestart} aria-label="Restart song">{@render backIcon(11)}<span>REW</span></button>
				<button type="button" class="deck-key deck-key-play" class:down={playing} onclick={onToggle} aria-label={playLabel}>{@render stateIcon(11)}<span>{playing ? 'PAUSE' : 'PLAY'}</span></button>
				<button type="button" class="deck-key" title="Stop" onclick={onStop} aria-label="Stop song">{@render stopIcon(10)}<span>STOP</span></button>
			</div>
			<div class="deck-body">
				<div class="deck-door">
					<div class="tape">
						<span class="tape-screw s1" aria-hidden="true"></span>
						<span class="tape-screw s2" aria-hidden="true"></span>
						<span class="tape-screw s3" aria-hidden="true"></span>
						<span class="tape-screw s4" aria-hidden="true"></span>
						<div class="tape-label">
							<span class="tape-side" aria-hidden="true">A</span>
							<span class="tape-title" title={song.title} data-no-translate>{song.title}</span>
							<span class="tape-artist">{song.artist}</span>
						</div>
						<div class="tape-window" aria-hidden="true">
							<span class="tape-reel" style:--pack={1 - wound}><span class="tape-hub"></span></span>
							<span class="tape-run"></span>
							<span class="tape-reel" style:--pack={wound}><span class="tape-hub"></span></span>
						</div>
						<span class="tape-foot" aria-hidden="true"></span>
					</div>
					<span class="deck-glass" aria-hidden="true"></span>
				</div>
				<div class="deck-side">
					<span class="deck-brand">CATALOG</span>
					<span class="deck-model">AUTO REVERSE · STEREO</span>
					<span class="deck-lamp" class:on={active} aria-hidden="true"></span>
					<label class="deck-volume" title={volume === 0 ? 'Muted' : `Volume ${volume}%`}>
						<span>VOLUME</span>
						<input type="range" min="0" max="100" step="5" value={volume} aria-label="Profile song volume" oninput={vol} use:volumeTip />
					</label>
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	/* ---- shared ---- */
	.song-player {
		position: relative;
		font-size: 16px;
		max-width: 100%;
	}
	.song-player.size-compact { font-size: 14px; }
	.song-player.size-large { font-size: 19px; }
	.song-player.preview { pointer-events: none; }
	@keyframes spin-slow { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
	@keyframes bounce-bar { from { transform: scaleY(0.45); } to { transform: scaleY(1); } }
	.spin-icon { animation: spin-slow 0.85s linear infinite; }
	.song-vol {
		display: inline-flex;
		align-items: center;
		gap: 0.35em;
		color: var(--ink-soft);
		flex-shrink: 0;
	}
	.song-vol input[type='range'] {
		width: 4.2em;
		accent-color: var(--accent);
		cursor: pointer;
	}
	.song-icon-btn {
		border: 0;
		background: color-mix(in srgb, var(--ink) 10%, transparent);
		color: var(--ink-soft);
		width: 1.75em;
		height: 1.75em;
		border-radius: 50%;
		display: grid;
		place-items: center;
		cursor: pointer;
		flex-shrink: 0;
		transition: background 0.15s ease, color 0.15s ease;
	}
	.song-icon-btn:hover { background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--ink); }
	img.boxed { transform: scale(1.34); }

	/* ---- Catasong: a now-playing card over the song's cover ---- */
	.style-catasong { width: 27.5em; }
	.cs-card {
		position: relative;
		overflow: hidden;
		border-radius: 1.15em;
		padding: 1em 1.1em 0.85em;
		background: #111218;
		border: 1px solid rgb(255 255 255 / 9%);
		box-shadow: 0 1.2em 2.4em -1em rgb(0 0 0 / 70%), 0 0 0 1px rgb(0 0 0 / 40%);
		color: #f4f3f7;
		isolation: isolate;
	}
	/* No blurred cover behind (owner, 2026-12-09: "kinda ugly"): a clean dark card lit by the accent. */
	.cs-tint {
		position: absolute;
		inset: 0;
		z-index: -1;
		background:
			radial-gradient(90% 120% at 100% 0%, color-mix(in srgb, var(--accent) 22%, transparent), transparent 62%),
			linear-gradient(160deg, #191a22, #0f1015 70%);
	}
	.cs-tint::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: linear-gradient(180deg, rgb(255 255 255 / 5%), transparent 40%);
	}
	.style-catasong.playing .cs-card {
		box-shadow: 0 0 2.2em -0.6em color-mix(in srgb, var(--accent) 55%, transparent), 0 1.2em 2.4em -1em rgb(0 0 0 / 70%);
		border-color: color-mix(in srgb, var(--accent) 45%, rgb(255 255 255 / 10%));
	}
	.cs-top {
		display: flex;
		align-items: center;
		gap: 0.85em;
	}
	.cs-cover {
		position: relative;
		width: 3.9em;
		height: 3.9em;
		flex-shrink: 0;
		border-radius: 0.6em;
		overflow: hidden;
		box-shadow: 0 0.5em 1.1em -0.3em rgb(0 0 0 / 70%), 0 0 0 1px rgb(255 255 255 / 12%);
		background: color-mix(in srgb, var(--accent) 50%, #222);
	}
	.cs-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.cs-cover-plain { position: absolute; inset: 0; background: linear-gradient(140deg, var(--accent), #2a1f33); }
	.cs-words { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.12em; }
	.cs-kicker {
		font: 700 0.62em/1 var(--body);
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--accent) 75%, #fff);
	}
	.cs-words strong {
		font: 650 1.02em/1.2 var(--body);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cs-artist {
		font: 500 0.82em/1.2 var(--body);
		color: rgb(255 255 255 / 66%);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cs-play {
		width: 3.1em;
		height: 3.1em;
		flex-shrink: 0;
		border-radius: 50%;
		border: 0;
		display: grid;
		place-items: center;
		cursor: pointer;
		color: var(--accent-ink);
		background: radial-gradient(circle at 35% 30%, color-mix(in srgb, var(--accent) 55%, #fff), var(--accent) 60%);
		box-shadow: 0 0 0 0.3em rgb(255 255 255 / 8%), 0 0.4em 1.2em -0.2em color-mix(in srgb, var(--accent) 70%, transparent);
		transition: transform 0.15s ease;
	}
	.cs-play:hover { transform: scale(1.06); }
	.style-catasong.playing .cs-play { animation: cs-breathe 2.4s ease-in-out infinite; }
	@keyframes cs-breathe {
		50% { box-shadow: 0 0 0 0.45em color-mix(in srgb, var(--accent) 22%, transparent), 0 0.4em 1.6em 0 color-mix(in srgb, var(--accent) 70%, transparent); }
	}
	/* The waveform, with its reflection beneath. */
	.cs-wave {
		height: 3.6em;
		margin: 0.85em 0 0.55em;
		display: flex;
		align-items: center;
		gap: 0.2em;
		-webkit-mask: linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent);
		mask: linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent);
	}
	.cs-bar {
		flex: 1;
		height: var(--h);
		border-radius: 999px;
		background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 45%, #fff), var(--accent) 45%, color-mix(in srgb, var(--accent) 60%, #6b4cff));
		opacity: 0.55;
		transition: height 0.07s linear, opacity 0.25s ease;
	}
	.style-catasong.playing .cs-bar { opacity: 1; box-shadow: 0 0 0.6em color-mix(in srgb, var(--accent) 45%, transparent); }
	.style-catasong.playing:not(.live-audio) .cs-bar,
	.style-catasong.loading .cs-bar { animation: bounce-bar var(--dur) ease-in-out var(--delay) infinite alternate; }
	.cs-bottom { display: flex; align-items: center; gap: 0.7em; }
	/* The bar's reach is taller than the bar, so it's easy to grab. */
	.seek-hit { flex: 1; display: flex; align-items: center; padding: 0.5em 0; }
	.seek-hit.seekable,
	.y2k-seek.seekable { cursor: pointer; touch-action: none; }
	.y2k-seek.seekable::before { content: ''; position: absolute; inset: -0.5em 0; }
	.seek-hit:focus-visible,
	.y2k-seek:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
	.cs-line {
		flex: 1;
		height: 0.22em;
		border-radius: 999px;
		background: rgb(255 255 255 / 14%);
		overflow: hidden;
	}
	.cs-line b { display: block; height: 100%; background: var(--accent); border-radius: inherit; transition: width 0.3s linear; }
	.cs-icon {
		border: 0;
		background: none;
		color: rgb(255 255 255 / 70%);
		cursor: pointer;
		display: grid;
		place-items: center;
		padding: 0.2em;
	}
	.cs-icon:hover { color: #fff; }
	.cs-card :global(.cs-vol) { color: rgb(255 255 255 / 70%); }

	/* ---- Y2K Player: a silver 2000s media player skin ---- */
	.style-wmp { width: 25em; }
	.y2k {
		position: relative;
		padding: 0.55em 0.85em 0.85em;
		border-radius: 2em 2em 1.4em 1.4em / 1.6em 1.6em 1.4em 1.4em;
		background:
			linear-gradient(180deg, rgb(255 255 255 / 85%), rgb(255 255 255 / 0%) 18%),
			repeating-linear-gradient(90deg, rgb(255 255 255 / 10%) 0 1px, transparent 1px 3px),
			linear-gradient(180deg, #eef1f6 0%, #c3cad6 46%, #a9b2c1 54%, #d6dce6 100%);
		border: 1px solid #6f7a8d;
		box-shadow:
			inset 0 1px 0 #fff,
			inset 0 -2px 3px rgb(60 70 90 / 35%),
			0 1em 2em -0.8em rgb(0 0 0 / 65%),
			0 0 0 1px rgb(0 0 0 / 25%);
		color: #1d2533;
	}
	.style-wmp.playing .y2k { box-shadow: inset 0 1px 0 #fff, inset 0 -2px 3px rgb(60 70 90 / 35%), 0 0 1.6em -0.4em rgb(80 170 255 / 55%), 0 1em 2em -0.8em rgb(0 0 0 / 65%); }
	.y2k-bar {
		display: flex;
		align-items: center;
		gap: 0.6em;
		padding: 0 0.3em 0.45em;
	}
	.y2k-dots { display: inline-flex; gap: 0.3em; }
	.y2k-dots i {
		width: 0.7em;
		height: 0.7em;
		border-radius: 50%;
		box-shadow: inset 0 -1px 2px rgb(0 0 0 / 35%), 0 1px 0 rgb(255 255 255 / 80%);
	}
	.y2k-dots .d1 { background: radial-gradient(circle at 35% 30%, #ffd0c8, #e0473a 60%); }
	.y2k-dots .d2 { background: radial-gradient(circle at 35% 30%, #fff1c4, #e5a922 60%); }
	.y2k-dots .d3 { background: radial-gradient(circle at 35% 30%, #d4f7c9, #3fae3a 60%); }
	.y2k-name {
		font: italic 700 0.72em/1 'Trebuchet MS', var(--body);
		letter-spacing: 0.02em;
		color: #3d4a60;
		text-shadow: 0 1px 0 rgb(255 255 255 / 80%);
	}
	.y2k-screen {
		position: relative;
		height: 6.2em;
		border-radius: 0.8em;
		overflow: hidden;
		background: radial-gradient(120% 140% at 50% 0%, #10336b, #06132c 70%);
		box-shadow: inset 0 2px 5px rgb(0 0 0 / 80%), 0 1px 0 rgb(255 255 255 / 70%);
		border: 1px solid #39465c;
	}
	.y2k-viz {
		position: absolute;
		left: 0.7em;
		right: 0.7em;
		top: 0.6em;
		bottom: 1.9em;
		display: flex;
		align-items: flex-end;
		gap: 0.18em;
	}
	.y2k-col {
		flex: 1;
		height: var(--h);
		border-radius: 0.12em 0.12em 0 0;
		background: linear-gradient(0deg, #2a7cff, #3fd0ff 55%, #b8f4ff);
		box-shadow: 0 0 0.45em rgb(70 180 255 / 55%);
		transform-origin: bottom;
		opacity: 0.6;
		transition: height 0.07s linear;
	}
	.style-wmp.playing .y2k-col { opacity: 1; }
	.style-wmp.playing:not(.live-audio) .y2k-col,
	.style-wmp.loading .y2k-col { animation: bounce-bar var(--dur) ease-in-out var(--delay) infinite alternate; }
	.y2k-read {
		position: absolute;
		left: 0.7em;
		right: 0.7em;
		bottom: 0.45em;
		display: flex;
		align-items: center;
		gap: 0.6em;
		font: 600 0.74em/1 var(--mono);
		color: #9fe4ff;
		text-shadow: 0 0 0.4em rgb(80 190 255 / 70%);
	}
	.y2k-marquee { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; }
	/* A title that scrolls round while playing: two copies, moved one copy's width. */
	.mq { display: inline-flex; }
	.mq span { padding-right: 3em; white-space: nowrap; }
	.playing .mq { animation: mq-scroll 14s linear infinite; }
	@keyframes mq-scroll { to { transform: translateX(-50%); } }
	.y2k-state { color: #7dffb0; text-shadow: 0 0 0.4em rgb(90 255 160 / 70%); flex-shrink: 0; }
	.y2k-gloss {
		position: absolute;
		inset: 0 0 55% 0;
		background: linear-gradient(180deg, rgb(255 255 255 / 18%), rgb(255 255 255 / 0%));
		border-radius: 0.8em 0.8em 50% 50% / 0.8em 0.8em 1.2em 1.2em;
		pointer-events: none;
	}
	.y2k-seek {
		position: relative;
		height: 0.42em;
		margin: 0.7em 0.2em 0.6em;
		border-radius: 999px;
		background: linear-gradient(180deg, #7d889b, #c9d0dc);
		box-shadow: inset 0 1px 2px rgb(0 0 0 / 45%);
	}
	.y2k-seek-fill {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		border-radius: inherit;
		background: linear-gradient(180deg, #8fd8ff, #1f7ae0);
	}
	.y2k-seek-knob {
		position: absolute;
		top: 50%;
		width: 0.95em;
		height: 0.95em;
		border-radius: 50%;
		transform: translate(-50%, -50%);
		background: radial-gradient(circle at 35% 30%, #fff, #b9c3d3 60%, #7e8aa0);
		box-shadow: 0 1px 2px rgb(0 0 0 / 45%);
	}
	.y2k-deck { display: flex; align-items: center; gap: 0.7em; }
	.y2k-well {
		padding: 0.25em;
		border-radius: 50%;
		background: linear-gradient(180deg, #8c96a8, #eef1f6);
		box-shadow: inset 0 1px 3px rgb(0 0 0 / 45%);
		flex-shrink: 0;
	}
	.y2k-orb {
		width: 3em;
		height: 3em;
		border-radius: 50%;
		border: 1px solid #1b4f99;
		display: grid;
		place-items: center;
		cursor: pointer;
		color: #fff;
		background:
			radial-gradient(70% 45% at 50% 18%, rgb(255 255 255 / 85%), rgb(255 255 255 / 0%) 70%),
			radial-gradient(circle at 50% 75%, #57c8ff, #1567d3 70%);
		box-shadow: 0 0.2em 0.5em rgb(0 40 120 / 45%), inset 0 -0.2em 0.4em rgb(0 30 90 / 45%);
		filter: drop-shadow(0 1px 0 rgb(255 255 255 / 60%));
	}
	.y2k-orb:hover { filter: brightness(1.08) drop-shadow(0 1px 0 rgb(255 255 255 / 60%)); }
	.style-wmp.playing .y2k-orb { box-shadow: 0 0 1em rgb(70 180 255 / 70%), inset 0 -0.2em 0.4em rgb(0 30 90 / 45%); }
	.y2k-pills { display: flex; gap: 0.3em; }
	.y2k-pill {
		width: 2.1em;
		height: 1.6em;
		border-radius: 999px;
		border: 1px solid #7a8598;
		display: grid;
		place-items: center;
		cursor: pointer;
		color: #2e3a50;
		background: linear-gradient(180deg, #ffffff, #d6dce6 50%, #bcc5d3 51%, #e4e9f0);
		box-shadow: 0 1px 2px rgb(0 0 0 / 25%);
	}
	.y2k-pill:hover { color: #0d5fd0; }
	.y2k-vol { flex: 1; display: flex; }
	.y2k-vol input { width: 100%; accent-color: #1f7ae0; cursor: pointer; }

	/* ---- Vinyl: the record sliding out of its sleeve ---- */
	.style-vinyl {
		--disc: 9.75em;
		width: auto;
		background: none;
		border: 0;
		box-shadow: none;
		backdrop-filter: none;
		overflow: visible;
		display: flex;
		flex-direction: column;
		gap: 0.75em;
	}
	.style-vinyl.playing { box-shadow: none; }
	.vinyl-stage {
		position: relative;
		width: calc(var(--disc) * 1.62);
		height: var(--disc);
	}
	.vinyl-sleeve {
		position: absolute;
		left: 0;
		top: 0;
		width: var(--disc);
		height: var(--disc);
		border-radius: 3px;
		overflow: hidden;
		z-index: 2;
		background: color-mix(in srgb, var(--accent) 30%, #15161c);
		box-shadow:
			0 1px 0 rgb(255 255 255 / 14%) inset,
			0 14px 30px -8px rgb(0 0 0 / 60%),
			0 3px 8px rgb(0 0 0 / 35%);
	}
	.vinyl-sleeve img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	/* Ring wear: the faint circle a record leaves pressing through its sleeve. */
	.vinyl-sleeve-wear {
		position: absolute;
		inset: 5%;
		border-radius: 50%;
		pointer-events: none;
		background: radial-gradient(circle, transparent 0 62%, rgb(255 255 255 / 9%) 66%, transparent 71%);
		mix-blend-mode: screen;
	}
	.vinyl-sleeve-plain {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: flex-end;
		padding: 10px;
		background: linear-gradient(150deg, color-mix(in srgb, var(--accent) 70%, #241b2b), #101116);
	}
	.vinyl-sleeve-plain span {
		font: 600 0.95em/1.15 var(--display);
		color: #fff;
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	/* The sleeve's open edge, where the record comes out. */
	.vinyl-sleeve-edge {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		width: 7px;
		background: linear-gradient(90deg, transparent, rgb(0 0 0 / 34%));
	}
	.vinyl-record {
		position: absolute;
		top: 2%;
		left: 0;
		width: calc(var(--disc) * 0.96);
		height: calc(var(--disc) * 0.96);
		border-radius: 50%;
		z-index: 1;
		transform: translateX(42%);
		transition: transform 0.7s cubic-bezier(0.2, 0.8, 0.2, 1);
		box-shadow: 0 12px 26px -10px rgb(0 0 0 / 70%), 0 0 0 1px rgb(0 0 0 / 60%);
	}
	.style-vinyl.playing .vinyl-record,
	.style-vinyl.loading .vinyl-record { transform: translateX(62%); }
	.vinyl-spin {
		position: absolute;
		inset: 0;
		border-radius: 50%;
		animation: spin-slow 1.8s linear infinite;
		animation-play-state: paused;
	}
	.style-vinyl.playing .vinyl-spin { animation-play-state: running; }
	.vinyl-grooves {
		position: absolute;
		inset: 0;
		border-radius: 50%;
		background:
			radial-gradient(circle, transparent 0 31%, rgb(255 255 255 / 5%) 31.5% 32%, transparent 32.5% 47%, rgb(255 255 255 / 6%) 47.5% 48%, transparent 48.5% 64%, rgb(255 255 255 / 5%) 64.5% 65%, transparent 65.5% 69.5%, #050506 70%),
			repeating-radial-gradient(circle, #121214 0 1px, #1c1c20 1px 2px),
			#111;
	}
	.vinyl-ring {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	.vinyl-ring text {
		font: 700 4.1px var(--body);
		letter-spacing: 0.6px;
		fill: rgb(255 255 255 / 52%);
	}
	.vinyl-label {
		position: absolute;
		inset: 31%;
		border-radius: 50%;
		overflow: hidden;
		background: var(--accent);
		box-shadow: 0 0 0 2px rgb(0 0 0 / 55%);
	}
	.vinyl-label img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.vinyl-label-plain {
		position: absolute;
		inset: 0;
		background: radial-gradient(circle, color-mix(in srgb, var(--accent) 80%, #fff) 0 20%, var(--accent) 21% 100%);
	}
	.vinyl-hole {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 5%;
		height: 5%;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: var(--paper);
		box-shadow: 0 0 0 1px rgb(0 0 0 / 50%) inset;
	}
	/* Light on the record stays where it is while the record turns under it. */
	.vinyl-shine {
		position: absolute;
		inset: 0;
		border-radius: 50%;
		pointer-events: none;
		background: conic-gradient(from 20deg, transparent 0 8%, rgb(255 255 255 / 13%) 12%, transparent 17% 50%, rgb(255 255 255 / 10%) 61%, transparent 66% 100%);
		-webkit-mask: radial-gradient(circle, transparent 0 31%, #000 32%);
		mask: radial-gradient(circle, transparent 0 31%, #000 32%);
	}
	.vinyl-play {
		position: absolute;
		z-index: 3;
		left: calc(var(--disc) - 1.375em);
		bottom: -0.6em;
		width: 2.75em;
		height: 2.75em;
		border-radius: 50%;
		border: 0;
		display: grid;
		place-items: center;
		cursor: pointer;
		background: var(--accent);
		color: var(--accent-ink);
		box-shadow: 0 6px 16px -4px rgb(0 0 0 / 55%), 0 0 0 3px var(--paper);
		transition: transform 0.15s ease, box-shadow 0.25s ease;
	}
	.vinyl-play:hover { transform: scale(1.07); }
	.style-vinyl.playing .vinyl-play { box-shadow: 0 0 18px color-mix(in srgb, var(--accent) 60%, transparent), 0 0 0 3px var(--paper); }
	.vinyl-meta {
		display: flex;
		align-items: center;
		gap: 0.75em;
		width: calc(var(--disc) * 1.62);
		max-width: 100%;
		padding-top: 4px;
	}
	.vinyl-words {
		min-width: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.vinyl-words strong {
		font: 600 1em/1.2 var(--display);
		color: var(--ink);
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
	.vinyl-words span {
		font: 500 0.8em/1.2 var(--body);
		color: var(--ink-soft);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.vinyl-controls { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }

	/* ---- Retro Deck: a hi-fi receiver ---- */
	.style-retro { width: 28em; }
	.hifi {
		display: flex;
		border-radius: 0.5em;
		box-shadow: 0 1.2em 2.4em -1em rgb(0 0 0 / 75%), 0 0 0 1px rgb(0 0 0 / 55%);
		overflow: hidden;
	}
	.hifi-cheek {
		width: 0.85em;
		flex-shrink: 0;
		background:
			repeating-linear-gradient(176deg, rgb(0 0 0 / 0%) 0 0.35em, rgb(0 0 0 / 18%) 0.35em 0.45em, rgb(255 255 255 / 4%) 0.45em 0.6em),
			linear-gradient(90deg, #4a2a18, #6b3e22 50%, #3d2213);
	}
	.hifi-cheek.left { box-shadow: inset -1px 0 0 rgb(0 0 0 / 50%); }
	.hifi-cheek.right { box-shadow: inset 1px 0 0 rgb(0 0 0 / 50%); }
	.hifi-face {
		flex: 1;
		min-width: 0;
		padding: 0.7em 0.85em 0.8em;
		background:
			repeating-linear-gradient(0deg, rgb(255 255 255 / 3.5%) 0 1px, transparent 1px 2px),
			linear-gradient(180deg, #3b3a38, #262524 60%, #1e1d1c);
		box-shadow: inset 0 1px 0 rgb(255 255 255 / 14%);
		color: #d9d4c8;
	}
	.hifi-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 0.55em; }
	.hifi-brand { font: 800 0.78em/1 var(--body); letter-spacing: 0.3em; color: #ece6d8; }
	.hifi-model { font: 700 0.52em/1 var(--body); letter-spacing: 0.16em; color: #8f897c; }
	.hifi-row { display: flex; gap: 0.8em; align-items: stretch; }
	/* The display: black glass, glowing teal letters, a spectrum of lit segments. */
	.hifi-vfd {
		flex: 1;
		min-width: 0;
		padding: 0.5em 0.65em 0.45em;
		border-radius: 0.3em;
		background: radial-gradient(120% 120% at 50% 0%, #0d1a19, #040807 70%);
		box-shadow: inset 0 2px 6px rgb(0 0 0 / 90%), 0 1px 0 rgb(255 255 255 / 10%);
		border: 1px solid #000;
	}
	.hifi-text {
		overflow: hidden;
		white-space: nowrap;
		font: 600 0.78em/1.2 var(--mono);
		color: #6ff3dc;
		text-shadow: 0 0 0.35em rgb(80 255 220 / 75%);
		-webkit-mask: linear-gradient(90deg, #000 85%, transparent);
		mask: linear-gradient(90deg, #000 85%, transparent);
	}
	.hifi-spectrum {
		height: 2.6em;
		margin-top: 0.4em;
		display: flex;
		align-items: flex-end;
		gap: 0.16em;
	}
	.hifi-band {
		flex: 1;
		height: var(--h);
		transform-origin: bottom;
		background: linear-gradient(0deg, #3fe8c8 0 60%, #c9f564 60% 82%, #ffb347 82%);
		-webkit-mask: repeating-linear-gradient(0deg, #000 0 0.18em, transparent 0.18em 0.27em);
		mask: repeating-linear-gradient(0deg, #000 0 0.18em, transparent 0.18em 0.27em);
		opacity: 0.25;
		filter: drop-shadow(0 0 0.2em rgb(80 255 220 / 50%));
		transition: height 0.07s linear;
	}
	.style-retro.playing .hifi-band,
	.style-retro.loading .hifi-band { opacity: 1; }
	.style-retro.playing:not(.live-audio) .hifi-band,
	.style-retro.loading .hifi-band { animation: bounce-bar var(--dur) ease-in-out var(--delay) infinite alternate; }
	.hifi-flags { display: flex; gap: 0.7em; margin-top: 0.35em; font: 700 0.48em/1 var(--body); letter-spacing: 0.12em; color: #1f3b37; }
	.hifi-flags .lit { color: #6ff3dc; text-shadow: 0 0 0.4em rgb(80 255 220 / 80%); }
	.hifi-knob-wrap { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.35em; flex-shrink: 0; padding: 0.2em 0.3em; cursor: ns-resize; touch-action: none; user-select: none; }
	/* A machined knob: knurled rim, a dished top, the pointer turned by the volume. */
	.hifi-knob {
		position: relative;
		width: 3.6em;
		height: 3.6em;
		border-radius: 50%;
		cursor: ns-resize;
		touch-action: none;
		background:
			radial-gradient(circle, transparent 0 62%, rgb(0 0 0 / 50%) 63% 64%, transparent 65%),
			repeating-conic-gradient(#c9c6bf 0 4deg, #8d8a84 4deg 8deg);
		box-shadow: 0 0.35em 0.7em rgb(0 0 0 / 65%), 0 0 0 0.2em #141313, 0 0 0 0.26em rgb(255 255 255 / 8%);
		transform: rotate(var(--turn));
		transition: transform 0.08s linear;
	}
	.hifi-knob::before {
		content: '';
		position: absolute;
		inset: 16%;
		border-radius: 50%;
		background: radial-gradient(circle at 40% 30%, #f4f1ea, #b8b4ac 55%, #8a867f);
		box-shadow: inset 0 -2px 4px rgb(0 0 0 / 35%), inset 0 2px 3px rgb(255 255 255 / 65%);
	}
	.hifi-knob i {
		position: absolute;
		left: 50%;
		top: 20%;
		width: 0.2em;
		height: 0.75em;
		margin-left: -0.1em;
		border-radius: 999px;
		background: var(--accent);
		box-shadow: 0 0 0.35em var(--accent);
	}
	.hifi-knob:focus-visible { outline: 2px solid var(--accent); outline-offset: 0.35em; }
	.hifi-knob-name { font: 700 0.48em/1 var(--body); letter-spacing: 0.16em; color: #8f897c; }
	.hifi-keys { display: flex; gap: 0.4em; margin-top: 0.7em; }
	.hifi-key {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.3em;
		padding: 0.4em 0 0.45em;
		border-radius: 0.25em;
		border: 1px solid #0c0c0b;
		cursor: pointer;
		font: 800 0.56em/1 var(--body);
		letter-spacing: 0.14em;
		color: #d9d4c8;
		background: linear-gradient(180deg, #4a4946, #2c2b29 55%, #232220);
		box-shadow: inset 0 1px 0 rgb(255 255 255 / 15%), 0 0.18em 0 #0c0c0b, 0 0.25em 0.4em rgb(0 0 0 / 50%);
		transition: transform 0.08s ease, box-shadow 0.08s ease;
	}
	.hifi-key:active { transform: translateY(0.15em); box-shadow: inset 0 1px 0 rgb(255 255 255 / 10%), 0 0.03em 0 #0c0c0b; }
	.hifi-led {
		width: 1.2em;
		height: 0.35em;
		border-radius: 999px;
		background: #3a1b12;
		box-shadow: inset 0 1px 1px rgb(0 0 0 / 70%);
	}
	.hifi-led.lit { background: #ff8a3d; box-shadow: 0 0 0.6em #ff8a3d, inset 0 1px 1px rgb(255 255 255 / 40%); }

	/* ---- Minimal: a small glass pill ---- */
	.style-minimal { width: 22em; }
	.mini {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.7em;
		padding: 0.4em 0.45em 0.4em 0.45em;
		border-radius: 999px;
		overflow: hidden;
		isolation: isolate;
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		backdrop-filter: blur(16px) saturate(1.4);
		border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent);
		box-shadow: 0 0.6em 1.6em -0.6em rgb(0 0 0 / 55%);
	}
	.mini-tint {
		position: absolute;
		inset: -50%;
		z-index: -1;
		background-size: cover;
		background-position: center;
		filter: blur(26px) saturate(1.6);
		opacity: 0.32;
	}
	.style-minimal.playing .mini { border-color: color-mix(in srgb, var(--accent) 55%, transparent); }
	.mini-disc {
		position: relative;
		width: 2.6em;
		height: 2.6em;
		flex-shrink: 0;
		border-radius: 50%;
		overflow: hidden;
		box-shadow: 0 0 0 2px rgb(0 0 0 / 35%), 0 0.25em 0.6em rgb(0 0 0 / 35%);
		animation: spin-slow 6s linear infinite;
		animation-play-state: paused;
	}
	.style-minimal.playing .mini-disc { animation-play-state: running; }
	.mini-disc::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 50%;
		width: 18%;
		height: 18%;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: var(--surface);
		box-shadow: 0 0 0 2px rgb(0 0 0 / 30%);
	}
	.mini-disc img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.mini-disc img.boxed { transform: scale(1.34); }
	.mini-disc-plain { position: absolute; inset: 0; background: linear-gradient(140deg, var(--accent), #2a1f33); }
	.mini-words { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.1em; }
	.mini-words strong { font: 650 0.86em/1.2 var(--body); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mini-words span { font: 500 0.74em/1.2 var(--body); color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.mini-eq { display: flex; align-items: flex-end; gap: 0.14em; height: 1em; width: 1.1em; flex-shrink: 0; }
	.mini-eq i {
		flex: 1;
		height: 25%;
		border-radius: 999px;
		background: var(--accent);
		opacity: 0.5;
		transform-origin: bottom;
		transition: height 0.07s linear;
	}
	.style-minimal.playing .mini-eq i { height: var(--h); opacity: 1; }
	.style-minimal.playing:not(.live-audio) .mini-eq i { animation: bounce-bar var(--dur) ease-in-out var(--delay) infinite alternate; }
	.mini-vol { display: flex; align-items: center; gap: 0.3em; color: var(--ink-soft); flex-shrink: 0; }
	.mini-vol input { width: 3.6em; accent-color: var(--accent); cursor: pointer; }
	.mini-play {
		position: relative;
		width: 2.7em;
		height: 2.7em;
		flex-shrink: 0;
		border: 0;
		padding: 0;
		border-radius: 50%;
		background: none;
		cursor: pointer;
		display: grid;
		place-items: center;
	}
	.mini-ring { position: absolute; inset: 0; width: 100%; height: 100%; transform: rotate(-90deg); }
	.mini-ring circle { fill: none; stroke-width: 3; }
	.mini-ring-back { stroke: color-mix(in srgb, var(--ink) 14%, transparent); }
	.mini-ring-front { stroke: var(--accent); stroke-linecap: round; transition: stroke-dashoffset 0.3s linear; }
	.mini-play-icon {
		width: 2.05em;
		height: 2.05em;
		border-radius: 50%;
		display: grid;
		place-items: center;
		background: var(--accent);
		color: var(--accent-ink);
		box-shadow: 0 0.2em 0.6em -0.1em color-mix(in srgb, var(--accent) 70%, transparent);
		transition: transform 0.15s ease;
	}
	.mini-play:hover .mini-play-icon { transform: scale(1.06); }

	/* ---- Cassette: a portable tape player ---- */
	.style-cassette {
		--w: 380px;
		width: var(--w); max-width: 100%;
		background: none;
		border: 0;
		box-shadow: none;
		backdrop-filter: none;
		overflow: visible;
		padding-top: 18px;
	}
	.style-cassette.size-compact { --w: 310px; width: var(--w); max-width: 100%; }
	.style-cassette.size-large { --w: 470px; width: var(--w); max-width: 100%; }
	.style-cassette.playing { box-shadow: none; }
	.deck { position: relative; }
	.deck-keys {
		position: absolute;
		top: -18px;
		left: 18px;
		display: flex;
		gap: 3px;
		z-index: 0;
	}
	.deck-key {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		position: relative;
		height: 28px;
		padding: 0 10px 10px;
		border: 0;
		border-radius: 5px 5px 0 0;
		background: linear-gradient(180deg, #d9dbe0, #a9adb6 60%, #8d919a);
		color: #2a2c33;
		font: 800 0.56rem/1 var(--body);
		letter-spacing: 0.08em;
		cursor: pointer;
		box-shadow: 0 -1px 0 rgb(255 255 255 / 60%) inset, 0 2px 3px rgb(0 0 0 / 35%);
		transition: transform 0.12s ease;
		transform: translateY(0);
	}
	/* A little more to press above each key: they only show their top 18 px over the body. */
	.deck-key::before { content: ''; position: absolute; left: 0; right: 0; top: -6px; height: 6px; }
	.deck-key:hover { background: linear-gradient(180deg, #eceef2, #b9bdc6 60%, #9a9ea8); }
	.deck-key:active,
	.deck-key.down { transform: translateY(6px); }
	.deck-key-play { color: #2a2c33; }
	.deck-key-play.down {
		background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 60%, #eee), color-mix(in srgb, var(--accent) 70%, #777));
		color: #1d1d22;
	}
	.deck-body {
		position: relative;
		z-index: 1;
		display: flex;
		gap: 12px;
		padding: 12px;
		border-radius: 14px;
		background:
			repeating-linear-gradient(90deg, rgb(255 255 255 / 2.5%) 0 1px, transparent 1px 3px),
			linear-gradient(165deg, #3a3d46, #24262d 55%, #1b1c22);
		border: 1px solid #14151a;
		box-shadow:
			0 1px 0 rgb(255 255 255 / 12%) inset,
			0 -2px 0 color-mix(in srgb, var(--accent) 55%, transparent) inset,
			0 16px 34px -12px rgb(0 0 0 / 70%);
	}
	.style-cassette.playing .deck-body {
		box-shadow:
			0 1px 0 rgb(255 255 255 / 12%) inset,
			0 -2px 0 var(--accent) inset,
			0 0 26px -6px color-mix(in srgb, var(--accent) 45%, transparent),
			0 16px 34px -12px rgb(0 0 0 / 70%);
	}
	.deck-door {
		position: relative;
		flex: 1;
		min-width: 0;
		padding: 7px;
		border-radius: 9px;
		background: #0c0d10;
		box-shadow: 0 2px 6px rgb(0 0 0 / 60%) inset, 0 1px 0 rgb(255 255 255 / 8%);
	}
	.deck-glass {
		position: absolute;
		inset: 0;
		border-radius: 9px;
		pointer-events: none;
		background: linear-gradient(125deg, rgb(255 255 255 / 13%) 0 18%, transparent 19% 58%, rgb(255 255 255 / 5%) 59% 66%, transparent 67%);
	}
	.tape {
		position: relative;
		aspect-ratio: 1.6;
		border-radius: 6px;
		padding: 7% 7% 0;
		background: linear-gradient(180deg, #3b3f48, #2c2f37);
		box-shadow: 0 0 0 1px #50545e inset;
		display: flex;
		flex-direction: column;
	}
	.tape-screw {
		position: absolute;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: radial-gradient(circle at 40% 35%, #b9bcc4, #5d616b);
	}
	.tape-screw.s1 { top: 4px; left: 4px; }
	.tape-screw.s2 { top: 4px; right: 4px; }
	.tape-screw.s3 { bottom: 4px; left: 4px; }
	.tape-screw.s4 { bottom: 4px; right: 4px; }
	.tape-label {
		position: relative;
		flex: 1;
		min-height: 0;
		border-radius: 3px;
		padding: 5% 6% 0 13%;
		background:
			linear-gradient(180deg, transparent 0 41%, color-mix(in srgb, var(--accent) 85%, #fff) 41% 47%, transparent 47%),
			repeating-linear-gradient(180deg, transparent 0 13px, rgb(60 70 120 / 13%) 13px 14px),
			#f3ecd9;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.tape-side {
		position: absolute;
		left: 5%;
		top: 9%;
		font: 800 var(--text-xs)/1 var(--body);
		color: #2c2c33;
	}
	.tape-title {
		font: 600 var(--text-lg)/1.05 'Caveat', 'Segoe Print', cursive;
		color: #1f2a5a;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tape-artist {
		font: 600 var(--text-md)/1.05 'Caveat', 'Segoe Print', cursive;
		color: #4a4f6a;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.style-cassette.size-large .tape-title { font-size: var(--text-xl); }
	.style-cassette.size-compact .tape-title { font-size: var(--text-md); }
	.style-cassette.size-compact .tape-artist { font-size: var(--text-xs); }
	/* The window in the label: two reels, the tape running between them. */
	.tape-window {
		position: absolute;
		left: 50%;
		top: 63%;
		transform: translate(-50%, -50%);
		width: 58%;
		height: 28%;
		border-radius: 999px;
		background: rgb(20 18 22 / 88%);
		box-shadow: 0 0 0 2px #2c2f37, 0 2px 4px rgb(0 0 0 / 50%) inset;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 6%;
		overflow: hidden;
	}
	.tape-reel {
		--pack: 0.5;
		position: relative;
		height: 92%;
		aspect-ratio: 1;
		border-radius: 50%;
		display: grid;
		place-items: center;
		flex-shrink: 0;
		/* The wound tape: from the hub out to a size set by how much is on this reel. */
		background: radial-gradient(circle closest-side, transparent 0 46%, #4a3226 47% calc(50% + 49% * var(--pack)), transparent calc(50.5% + 49% * var(--pack)));
		transition: background 1s linear;
	}
	.tape-hub {
		width: 50%;
		aspect-ratio: 1;
		border-radius: 50%;
		background:
			radial-gradient(circle, #1b1b1f 0 24%, transparent 25%),
			conic-gradient(from 0deg, #ece8df 0 10%, transparent 10% 16.6%, #ece8df 16.6% 26.6%, transparent 26.6% 33.3%, #ece8df 33.3% 43.3%, transparent 43.3% 50%, #ece8df 50% 60%, transparent 60% 66.6%, #ece8df 66.6% 76.6%, transparent 76.6% 83.3%, #ece8df 83.3% 93.3%, transparent 93.3%);
		-webkit-mask: radial-gradient(circle, #000 0 69%, transparent 70%);
		mask: radial-gradient(circle, #000 0 69%, transparent 70%);
		box-shadow: 0 0 0 2px #ece8df;
		animation: spin-slow 1.6s linear infinite reverse;
		animation-play-state: paused;
	}
	.style-cassette.playing .tape-hub { animation-play-state: running; }
	.tape-run {
		flex: 1;
		height: 2px;
		margin: 0 -2px;
		align-self: flex-end;
		margin-bottom: 12%;
		background: #3a2820;
	}
	.tape-foot {
		align-self: center;
		width: 64%;
		height: 15%;
		margin-top: 4%;
		clip-path: polygon(8% 0, 92% 0, 100% 100%, 0 100%);
		background: linear-gradient(180deg, #33363e, #26282f);
		box-shadow: 0 1px 0 #50545e inset;
	}
	.deck-side {
		width: 82px;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		padding: 2px 0;
	}
	.style-cassette.size-compact .deck-side { width: 64px; }
	.deck-brand {
		font: 800 var(--text-xs)/1 var(--body);
		letter-spacing: 0.18em;
		color: #e9e6e0;
	}
	.deck-model {
		font: 700 0.5rem/1.3 var(--body);
		letter-spacing: 0.1em;
		color: #8c909b;
	}
	.deck-lamp {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #3a1c1c;
		box-shadow: 0 0 0 1px #000;
		transition: background 0.2s ease, box-shadow 0.2s ease;
	}
	.deck-lamp.on {
		background: #ff4b4b;
		box-shadow: 0 0 0 1px #000, 0 0 8px #ff4b4b;
	}
	.deck-volume {
		margin-top: auto;
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		font: 700 0.5rem/1 var(--body);
		letter-spacing: 0.12em;
		color: #8c909b;
	}
	.deck-volume input[type='range'] {
		width: 100%;
		accent-color: var(--accent);
		cursor: pointer;
	}

	/* ---- iPod: a white iPod classic ---- */
	/* Smaller than the rest at each size: it's tall, and grew the profile's header (owner, 2026-12-10). */
	.style-ipod { width: 13.5em; }
	.song-player.style-ipod { font-size: 12px; }
	.song-player.style-ipod.size-compact { font-size: 10.5px; }
	.song-player.style-ipod.size-large { font-size: 14.5px; }
	.pod {
		position: relative;
		padding: 0.95em 0.95em 1.25em;
		border-radius: 1.5em;
		background: linear-gradient(160deg, #ffffff 0%, #eef0f2 45%, #d9dce0 100%);
		box-shadow:
			inset 0 1px 0 #fff,
			inset 0 -0.2em 0.5em rgb(0 0 0 / 10%),
			0 0 0 0.18em #b8bcc3,
			0 0 0 0.24em #8e939b,
			0 0.8em 1.8em rgb(0 0 0 / 45%);
		user-select: none;
	}
	.pod-screen {
		height: 9.4em;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		border-radius: 0.4em;
		border: 0.32em solid #1b1d20;
		background: linear-gradient(180deg, #ffffff, #f1f3f5);
		color: #111;
		font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
		box-shadow: 0 0 0 1px #6f747b;
	}
	.pod-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4em;
		padding: 0.22em 0.45em;
		/* (Never smaller than can be read, at Small.) */
		font-size: max(0.62em, 8.5px);
		font-weight: 700;
		background: linear-gradient(180deg, #fbfcfd, #c9d0d9);
		border-bottom: 1px solid #8d97a3;
	}
	.pod-head-state { display: inline-flex; width: 1.1em; color: #3b4048; }
	.pod-battery {
		position: relative;
		width: 1.9em;
		height: 0.85em;
		border: 1px solid #4a4f57;
		border-radius: 0.15em;
		padding: 1px;
	}
	.pod-battery::after {
		content: '';
		position: absolute;
		right: -0.22em;
		top: 0.22em;
		width: 0.15em;
		height: 0.35em;
		background: #4a4f57;
		border-radius: 0 1px 1px 0;
	}
	.pod-battery i {
		display: block;
		height: 100%;
		width: 80%;
		border-radius: 1px;
		background: linear-gradient(180deg, #a6e98a, #3fae2a);
	}
	.pod-now {
		flex: 1;
		min-height: 0;
		display: flex;
		align-items: center;
		gap: 0.55em;
		padding: 0.5em 0.55em 0.3em;
	}
	.pod-art {
		flex: none;
		width: 4.4em;
		height: 4.4em;
		overflow: hidden;
		background: #d4d7db;
		box-shadow: 0 0.15em 0.4em rgb(0 0 0 / 35%);
	}
	.pod-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.pod-art-plain { display: block; width: 100%; height: 100%; background: linear-gradient(135deg, var(--accent), #333); }
	.pod-words { min-width: 0; display: flex; flex-direction: column; gap: 0.15em; }
	.pod-words strong,
	.pod-words span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.pod-words strong { font-size: max(0.78em, 11px); line-height: 1.2; }
	.pod-words span { font-size: max(0.66em, 9.5px); color: #333; }
	.pod-words em { font-size: max(0.58em, 9px); font-style: normal; color: #5f6670; }
	.pod-progress,
	.pod-volume { display: flex; align-items: center; gap: 0.4em; padding: 0.15em 0.55em 0.55em; color: #3b4048; }
	.pod-track {
		position: relative;
		flex: 1;
		height: 0.55em;
		border: 1px solid #6d7783;
		background: linear-gradient(180deg, #ffffff, #dde2e7);
		overflow: hidden;
	}
	.pod-track b {
		position: absolute;
		inset: 0 auto 0 0;
		background: linear-gradient(180deg, color-mix(in srgb, var(--accent) 55%, #fff), var(--accent) 55%, color-mix(in srgb, var(--accent) 70%, #000));
	}
	.pod-track.seekable { cursor: pointer; }
	.pod-wheel {
		position: relative;
		width: 10.2em;
		height: 10.2em;
		margin: 1.15em auto 0;
		border-radius: 50%;
		background: radial-gradient(circle at 50% 30%, #ffffff, #f0f1f3 55%, #e0e3e7);
		box-shadow: inset 0 1px 2px rgb(0 0 0 / 22%), inset 0 -2px 4px rgb(255 255 255 / 85%), 0 1px 0 #fff;
		touch-action: none;
		cursor: grab;
		outline: none;
	}
	.pod-wheel:focus-visible { box-shadow: 0 0 0 0.15em var(--accent), inset 0 1px 2px rgb(0 0 0 / 22%); }
	.pod-btn {
		position: absolute;
		border: 0;
		padding: 0.4em;
		background: transparent;
		color: #a3a8b0;
		cursor: pointer;
		display: grid;
		place-items: center;
		font: 700 max(0.62em, 8.5px)/1 'Helvetica Neue', Helvetica, Arial, sans-serif;
		letter-spacing: 0.08em;
	}
	.pod-btn:hover { color: #6c7179; }
	.pod-menu { top: 0.55em; left: 50%; transform: translateX(-50%); }
	.pod-prev { left: 0.45em; top: 50%; transform: translateY(-50%); font-size: 0.95em; }
	.pod-next { right: 0.45em; top: 50%; transform: translateY(-50%); font-size: 0.95em; }
	.pod-pp { bottom: 0.5em; left: 50%; transform: translateX(-50%); font-size: 0.95em; }
	.pod-center {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 3.8em;
		height: 3.8em;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		border: 0;
		cursor: pointer;
		background: linear-gradient(180deg, #f7f8f9, #d8dbdf);
		box-shadow: inset 0 1px 0 #fff, 0 0 0 1px rgb(0 0 0 / 12%), 0 1px 3px rgb(0 0 0 / 28%);
	}
	.pod-center:active { background: linear-gradient(180deg, #e2e5e8, #f4f5f6); }
	.style-ipod.playing .pod-center { box-shadow: inset 0 1px 0 #fff, 0 0 0 1px color-mix(in srgb, var(--accent) 50%, transparent), 0 0 0.8em color-mix(in srgb, var(--accent) 45%, transparent); }
</style>
