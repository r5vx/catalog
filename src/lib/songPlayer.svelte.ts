/**
 * Plays a profile's theme song (src/routes/friends/[id]): from the file this computer keeps when it's
 * there, which starts at once and moves the bars to its own sound. Not kept yet: in the desktop app's
 * hidden YouTube player (electron/profileMusic.cjs), which keeps it as it plays. That one is heard at
 * the computer, so a phone waits for the file instead (src/lib/server/profileSongs.ts).
 */
export type Playable = { youtubeId?: string; previewUrl?: string; start?: number };
/** What tells one song from another. */
export const songKey = (song?: Playable) => song?.youtubeId ?? song?.previewUrl ?? '';

const VOLUME = 'catalog:profile-music-vol';
/** 16 bands from 40 Hz to 10 kHz, spaced as ears hear them. */
const BANDS = 16;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function savedVolume(): number {
	const kept = typeof window === 'undefined' ? null : localStorage.getItem(VOLUME);
	const volume = Number(kept);
	return kept === null || !Number.isFinite(volume) ? 30 : Math.max(0, Math.min(100, volume));
}

type Heard = { desktop?: boolean; status?: string; videoId?: string; at?: number; length?: number } | null;
const tellWindow = (action: string, more: { videoId?: string; start?: number; at?: number; volume?: number } = {}): Promise<Heard> =>
	fetch('/api/profile-song/control', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ action, ...more }),
		keepalive: true
	})
		.then((r) => r.json())
		.catch(() => null);

/** Fetched to keep, soon and while Catalog is quiet, so the next Play is instant. False when nothing here can fetch it. */
export const keepSong = (videoId: string, mine = false): Promise<boolean> =>
	fetch(`/api/profile-song/cache/${videoId}${mine ? '?mine=1' : ''}`, { method: 'POST' })
		.then((r) => r.json())
		.then((answer) => Boolean(answer.cached || answer.caching))
		.catch(() => false);

/*
 * The bars follow the song's own sound. An <audio> can be wired to the sound meter only once: until
 * 2026-12-10 the second wiring threw, which left the made-up bounce on instead (owner: "just random").
 */
const meters = new WeakMap<HTMLAudioElement, AnalyserNode>();
let context: AudioContext | null = null;
function meterOf(sound: HTMLAudioElement): AnalyserNode {
	context ??= new AudioContext();
	if (context.state === 'suspended') void context.resume().catch(() => {});
	let meter = meters.get(sound);
	if (!meter) {
		meter = context.createAnalyser();
		meter.fftSize = 2048;
		meter.smoothingTimeConstant = 0.5;
		context.createMediaElementSource(sound).connect(meter);
		meter.connect(context.destination);
		meters.set(sound, meter);
	}
	return meter;
}

export class SongPlayer {
	/** The song it has now (songKey), and what that one is doing. */
	key = $state('');
	status = $state<'idle' | 'loading' | 'playing' | 'paused'>('idle');
	/** How far the song is, 0–100. */
	progress = $state(0);
	/** The bars' heights, while the kept file plays. */
	bars = $state.raw<number[] | null>(null);
	volume = $state(savedVolume());
	going = $derived(this.status === 'loading' || this.status === 'playing');

	#sound: HTMLAudioElement | null = null;
	/** Playing in the desktop app's hidden window. */
	#inWindow = false;
	#start = 0;
	/** Counts what was asked for, so a late answer about something before it changes nothing. */
	#asked = 0;
	#frame = 0;

	/**
	 * How loud the slider plays: on a curve (half way is a quarter as loud), as ears hear it. Straight,
	 * the lower half was still "really loud" (owner, 2026-12-10). 0–1 for <audio>, 0–100 for the window.
	 */
	#loud = () => (this.volume / 100) ** 2;
	#loudInWindow = () => (this.volume ? Math.max(1, Math.round(this.#loud() * 100)) : 0);

	/** From its start, over and over. `mine`: your own song (kept even with friends' songs turned off). */
	async play(song: Playable, mine = false): Promise<void> {
		this.stop();
		this.key = songKey(song);
		if (!this.key) return;
		const asked = this.#asked;
		const still = () => asked === this.#asked;
		const id = song.youtubeId;
		const file = id ? `/api/profile-song/cache/${id}` : this.key;
		this.status = 'loading';
		this.#start = song.start ?? 0;
		if ((await this.#playFile(file)) || !still()) return;
		if (!id) return this.stop();

		this.#inWindow = true; // (so that a stop meanwhile reaches it)
		const heard = await tellWindow('play', { videoId: id, start: song.start, volume: this.#loudInWindow() });
		const coming = keepSong(id, mine);
		if (!still()) return;
		if (heard?.desktop) return this.#followWindow(id);
		this.#inWindow = false;
		// A phone: the computer fetches it now, which takes about half a minute.
		if (await coming) {
			for (let i = 0; i < 45 && still(); i++) {
				await wait(2000);
				if (!still() || !(await fetch(file, { method: 'HEAD' }).then((r) => r.ok, () => false))) continue;
				if (!still() || (await this.#playFile(file))) return;
				break;
			}
		}
		if (still()) this.stop();
	}

	/** False when there's no such file (or it can't be played). */
	async #playFile(address: string): Promise<boolean> {
		const start = this.#start;
		const sound = new Audio(address);
		this.#sound = sound;
		sound.muted = !this.volume;
		sound.volume = this.#loud();
		sound.loop = !start;
		if (start) {
			// From the part its owner picked, and back there at the end instead of to 0:00.
			const toStart = () => (sound.currentTime = start < sound.duration - 1 ? start : 0);
			sound.onloadedmetadata = toStart;
			sound.onended = () => {
				toStart();
				void sound.play().catch(() => {});
			};
		}
		const mine = () => this.#sound === sound;
		sound.onplaying = () => {
			if (!mine()) return;
			this.status = 'playing';
			// (Another site's file can be heard, but not measured: through the meter it would be silent.)
			if (address.startsWith('/')) this.#listen(sound);
		};
		sound.onwaiting = () => mine() && this.status === 'playing' && (this.status = 'loading');
		sound.ontimeupdate = () => mine() && sound.duration && (this.progress = (sound.currentTime / sound.duration) * 100);
		const problem = await sound.play().then(() => null, (error: Error) => error);
		// (AbortError: paused or stopped while it was loading.)
		if (!problem || !mine() || problem.name === 'AbortError') return true;
		this.#sound = null;
		if (problem.name !== 'NotAllowedError') return false;
		this.stop(); // the browser wants a press on Play first
		return true;
	}

	/** What the hidden window is doing, until it stops or something else is asked for. */
	async #followWindow(id: string): Promise<void> {
		const asked = this.#asked;
		for (;;) {
			await wait(280);
			if (asked !== this.#asked) return;
			const heard: Heard = await fetch('/api/profile-song/control').then((r) => r.json()).catch(() => null);
			if (asked !== this.#asked) return;
			if (!heard) continue;
			if (heard.status === 'idle' || heard.videoId !== id) {
				this.#inWindow = false; // (it stopped by itself, or plays something else now)
				return this.stop();
			}
			this.status = heard.status === 'playing' ? 'playing' : 'loading';
			if (heard.length) this.progress = Math.min(100, ((heard.at ?? 0) / heard.length) * 100);
		}
	}

	/** Pause, or play on (another song: from its start). */
	toggle(song: Playable, mine = false): void {
		if (this.key !== songKey(song) || this.status === 'idle') return void this.play(song, mine);
		const sound = this.#sound;
		if (this.going) {
			if (!sound && !this.#inWindow) return this.stop(); // (a phone, still waiting for the file)
			this.#asked++;
			if (sound) sound.pause();
			else void tellWindow('pause');
			this.status = 'paused';
			return;
		}
		this.status = 'loading';
		if (sound) {
			sound.play().catch((error: Error) => {
				if (this.#sound === sound && error.name !== 'AbortError') void this.play(song, mine);
			});
			return;
		}
		// (The same video again: the window plays on where it was.)
		void tellWindow('play', { videoId: song.youtubeId, start: song.start, volume: this.#loudInWindow() });
		void this.#followWindow(this.key);
	}

	restart(): void {
		if (this.#inWindow) return void tellWindow('restart', { start: this.#start });
		if (!this.#sound) return;
		this.#sound.currentTime = this.#start;
		if (this.#sound.paused) void this.#sound.play().catch(() => {});
	}

	/** Dragged along the progress bar, 0–1. */
	seek(fraction: number): void {
		if (this.#inWindow) void tellWindow('seek', { at: fraction });
		else if (this.#sound?.duration) this.#sound.currentTime = fraction * this.#sound.duration;
		else return;
		this.progress = fraction * 100;
	}

	setVolume(volume: number): void {
		this.volume = Math.max(0, Math.min(100, Math.round(volume)));
		try {
			localStorage.setItem(VOLUME, String(this.volume));
		} catch {}
		if (this.#inWindow) void tellWindow('volume', { volume: this.#loudInWindow() });
		if (!this.#sound) return;
		this.#sound.muted = !this.volume;
		this.#sound.volume = this.#loud();
	}

	stop = (): void => {
		this.#asked++;
		if (this.#inWindow) void tellWindow('stop');
		this.#inWindow = false;
		const sound = this.#sound;
		this.#sound = null;
		if (sound) {
			sound.pause();
			sound.src = '';
		}
		if (this.#frame) cancelAnimationFrame(this.#frame);
		this.#frame = 0;
		this.bars = null;
		this.progress = 0;
		this.status = 'idle';
		this.key = '';
	};

	/** The bars, from the middle out: the bass in the middle, mirrored, so a beat swells the whole wave. */
	#listen(sound: HTMLAudioElement): void {
		if (this.#frame) return;
		let meter: AnalyserNode;
		try {
			meter = meterOf(sound);
		} catch {
			return; // (the made-up bounce does, then)
		}
		const bins = new Uint8Array(meter.frequencyBinCount);
		const hzPerBin = meter.context.sampleRate / meter.fftSize;
		const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.max(1, Math.round((40 * (10_000 / 40) ** (i / BANDS)) / hzPerBin)));
		const level = new Float32Array(BANDS);
		const peak = new Float32Array(BANDS).fill(0.35);
		const draw = () => {
			this.#frame = 0;
			if (this.#sound !== sound || sound.paused) return void (this.bars = null);
			meter.getByteFrequencyData(bins);
			const bars = new Array<number>(BANDS * 2);
			for (let i = 0; i < BANDS; i++) {
				const band = bins.subarray(edges[i], Math.max(edges[i] + 1, edges[i + 1]));
				const raw = band.reduce((sum, one) => sum + one, 0) / (band.length || 1) / 255;
				// Each band against its own recent loudest, so quiet highs move as much as the bass.
				peak[i] = Math.max(raw, peak[i] * 0.996, 0.12);
				const now = Math.min(1, raw / peak[i]) ** 1.6;
				level[i] += (now - level[i]) * (now > level[i] ? 0.7 : 0.25);
				bars[BANDS - 1 - i] = bars[BANDS + i] = Math.round(10 + level[i] * 90);
			}
			this.bars = bars;
			this.#frame = requestAnimationFrame(draw);
		};
		this.#frame = requestAnimationFrame(draw);
	}
}
