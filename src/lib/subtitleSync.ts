/**
 * Automatic subtitle timing: works out when someone is talking and moves the subtitles to
 * match, for each part of the video (the matching is src/lib/subtitleAlign.ts, where it's
 * explained and where the numbers come from; the heavy work is subtitleTiming.worker.ts).
 *
 * Two ways to hear the video:
 *   - The whole sound track at once (`analyseTrack`), when the video has a separate one
 *     (Showbox's do: about 22 MB an episode). It's fetched a couple of minutes at a time from
 *     where you are, only while the video has plenty buffered, so it never slows the picture.
 *     The whole episode is timed within half a minute or so, and changing subtitles re-times
 *     them straight away, since the talking is already known.
 *   - Listening as it plays (`listen`), for videos whose sound comes inside the picture's
 *     pieces (Aniwave, 7Movies). That needs a few minutes of talking before its first move.
 *
 * Changing the delay by hand stops it for these subtitles: you know better.
 */
import { delayAt, speechOf, spoken, timingAt, type DelayPlan, type TimedCue } from './subtitleAlign';
import { soundBetween, soundCovers, SoundPieceError, soundTrackFor } from './soundTrack';
import { aacTrackOf, adtsOf, type AacTrack } from './aacFrames';
import { tsSoundAt, tsStart, TsReader } from './liveCaptionTiming';
import { monoBuffer } from './audioChannels';

const RATE = 16000; // what the speech model listens at
const SAMPLES = 512; // one slice (32 ms)
const PIECES_AT_ONCE = 20; // sound-track pieces fetched together (~2 minutes)
const FIRST_ANSWER = 270; // seconds of sound a first answer needs (three 3-minute stretches, 30 s apart)
// Seconds heard before subtitles go on. (An opening song leaves little to go by: Frieren S1E13's
// first answer came with nine minutes heard. Ten minutes of sound is about 2% of a 1080p episode.)
const HEARD_AHEAD = 600;
// Seconds before the subtitles' first line that hearing starts, when that's later than where the video is.
const LEAD_IN = 60;
/*
 * Hearing is most of the wait (Re:Zero S3E2, 2026-11-02: 4½ minutes of sound arrived in 0.5 s and
 * took 3.7 s to hear; each 2 minutes more, 1.7 s; the whole episode 20 s). The model hears one
 * slice after another, so it's done in parts side by side, one helper each (`HELPERS`). Each
 * part starts a few seconds early to let the model settle (`SETTLE`), and those seconds are left
 * out: what's heard is the same as in one go.
 */
const HELPERS = Math.max(1, Math.min(4, Math.floor((globalThis.navigator?.hardwareConcurrency || 2) / 2)));
const SETTLE = 3; // seconds
const SMALLEST_PART = 30; // seconds: shorter parts aren't worth a helper
const FRAME_SECONDS = SAMPLES / RATE;

/**
 * Which copy kept talking belongs to: a Showbox file's number, or another copy's share key (7Movies,
 * Movy, Aniwave: theirs is heard from the player's own downloads).
 */
export type SpeechKey = number | string;
const speechQuery = (key: SpeechKey, language: string) =>
	`${typeof key === 'number' ? `fid=${key}` : `copy=${encodeURIComponent(key)}`}&lang=${encodeURIComponent(language)}`;

export class SubtitleSync {
	private worker: Worker;
	private plan: DelayPlan | null = null;
	private listeningPlan: DelayPlan | null = null;
	private lastSet: number | null = null;
	private heldByHand = false;
	/**
	 * The player's own word that the delay was set by hand (its buttons, or a saved place that was):
	 * left alone, even before auto-timing first moved it. Seen only by comparing, a delay changed
	 * before then was put back as soon as a timing was found (owner, 2026-11-16).
	 */
	byHand: () => boolean = () => false;
	/** Where the subtitles' later parts begin, for a set joined from parts (each part is timed on its own). */
	joins: () => number[] = () => [];
	private told = false;
	private mismatchReady = false;
	checkingWords: () => boolean = () => false;
	/** Seconds heard when a plan last said these subtitles fit. */
	private fittedWith = 0;
	/** Timing from the words themselves (wordTiming.ts), when the computer has it: wins over the listening. */
	private wordPlan: DelayPlan | null = null;
	/** Seconds heard when a plan first said they don't fit (null: none has since one did). */
	private mismatchFrom: number | null = null;
	/** What was heard and planned when a mismatch was declared, for the report. */
	private mismatchAt: { heard: number; from: number; listening: DelayPlan | null } | null = null;
	private applying: ReturnType<typeof setInterval> | undefined;
	private running = false;
	/** Downloading pieces of the sound track right now (for the player's stats and stop log). */
	fetchingSound = false;

	/** The sound track being fetched (its address without the signature), and how to stop it. */
	private track = '';
	private trackStop: AbortController | null = null;

	private capture: ScriptProcessorNode | null = null;
	private liveFits: ReturnType<typeof setInterval> | undefined;
	private pending: number[] = [];
	private pendingStart = -1; // video time of pending[0], by counting samples
	/** How far the video's clock is from the sample count, over the last few seconds. */
	private skews: number[] = [];
	/** Corrected a few times since the last jump: the browser's sound is steady again by then. */
	private settledAfter = 0;
	private fresh = true;

	/** Counts changes of subtitles, so a plan worked out for the ones before is ignored. */
	private round = 0;
	/** Asked which of several subtitles fits best (`bestOf`): their spoken lines, and the answer. */
	private choices: TimedCue[][] = [];
	private choicePlan: DelayPlan | null = null;
	private choosing: ((index: number) => void) | null = null;
	/** Subtitles taken from `choices` (in short): the page showing them next needs no new plan. */
	private chosen = '';

	/** The last plan and how much had been heard, for working out why it did (or didn't) move. */
	last: Record<string, unknown> = {};

	/** Told the delay that fits the part of the video playing now. */
	onDelay: ((delay: number, restored?: boolean) => void) | null = null;
	/** Told how much slower than written the subtitles run (1 unless made for another speed). */
	onRate: ((rate: number) => void) | null = null;
	/** Told once when the subtitles clearly don't fit this video at all. */
	onMismatch: (() => void) | null = null;
	/** Told each time the timing is worked out again: whether these subtitles fit the video yet. */
	onFits: ((fits: boolean) => void) | null = null;

	/** The subtitles showing have a timing that fits. */
	get fits(): boolean {
		return Boolean(this.plan?.fits);
	}

	get listeningTiming(): (DelayPlan & { fits: true }) | null {
		return this.listeningPlan?.fits ? this.listeningPlan : null;
	}

	/** What auto-timing had heard when it called a mismatch (for the problem report). */
	mismatchInfo(): Record<string, unknown> {
		const duration = this.video.duration;
		const plan = this.mismatchAt?.listening ?? null;
		return {
			heard: Math.round(this.mismatchAt?.heard ?? (Number(this.last.heard) || 0)),
			firstHeard: Math.round(this.mismatchAt?.from ?? 0),
			duration: Number.isFinite(duration) ? Math.round(duration) : null,
			audio: this.track === 'appended' ? 'downloads' : this.track ? 'sound-track' : 'listening',
			kept: Boolean(this.kept),
			delay: this.lastSet,
			rate: (this.plan as { rate?: number } | null)?.rate ?? null,
			planFits: Boolean(plan && plan.fits),
			planClear: plan && plan.fits ? plan.clear : null,
			steps: plan && plan.fits ? plan.steps.length : 0
		};
	}

	constructor(
		private readonly video: HTMLVideoElement,
		private readonly cues: () => TimedCue[],
		private readonly delay: () => number,
		/**
		 * Whether fetching more of the sound track now is fine (the video has plenty buffered).
		 * `first`: the first few minutes' worth, which is small and wanted soon.
		 */
		private readonly canFetch: (first: boolean) => boolean
	) {
		this.worker = new Worker(new URL('./subtitleTiming.worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (event) => {
			if (event.data.kind === 'best') {
				this.choicePlan = event.data.plan;
				this.choosing?.(event.data.index);
				this.choosing = null;
				return;
			}
			if (event.data.kind !== 'plan' || event.data.round !== this.round) return;
			// Fitting over a good part of the video already: a later "doesn't fit" (a long noisy
			// part heard — a friend's Hurt Locker at 1:50, 2026-10-25, put the subtitles back out
			// of time and said they didn't match) keeps the timing that fitted.
			const heardNow = Number(event.data.heard) || 0;
			const incoming = event.data.plan;
			const previous = this.listeningPlan;
			if (incoming?.fits) {
				this.fittedWith = heardNow;
				// A solid fit is not swapped for one at another speed unless that one is clearly
				// better: a momentary weak fit at 24 fps against 23.976 (0.1% drift) stepped Akira's
				// right subtitles to a wrong delay and a cut at 408 s for twelve seconds.
				if (previous?.fits && Math.abs(incoming.rate - previous.rate) > 1e-6 &&
					(previous.clear >= 0.4 || this.fittedWith >= 900) && incoming.clear <= previous.clear + 0.05) {
					this.last = { ...this.last, heard: Math.round(heardNow), keptRate: true };
					return;
				}
			} else if (incoming && previous?.fits && (this.fittedWith >= 600 || previous.clear >= 0.25)) {
				// (0.25 is the lowest `clear` a fitting plan can have: agreement() accepts a quarter
				// of stretches; that used to be kept only once 0.3 held, so a valid agreement fit
				// could be dropped later and become a mismatch report.)
				this.last = { ...this.last, heard: Math.round(heardNow), keptFit: true };
				return;
			}
			this.listeningPlan = incoming;
			if (this.wordPlan) {
				this.last = { ...this.last, listening: this.listeningPlan };
				return;
			}
			this.plan = this.listeningPlan;
			this.last = { plan: this.plan, heard: Math.round(event.data.heard) };
			this.onFits?.(this.fits);
			// "Don't match" only once it still doesn't after three more minutes heard (or most of
			// the video). A video heard bit by bit as it loads (7Movies, Movy) was judged on its first
			// minutes: Netflix captions on 7Movies' longer copy of Dungeon Meshi E6 were called
			// wrong, then fitted.
			if (!this.plan || this.plan.fits) {
				this.mismatchFrom = null;
				this.mismatchReady = false;
				this.mismatchAt = null;
			}
			// No longer fitting, after it moved them: put back where they were. (Venom 2's cinema-copy
			// subtitles fit at −22 s for the first minutes, then not at all — and the −22 s stayed.)
			if (!this.plan?.fits) this.restoreUntimed();
			if (this.plan && !this.plan.fits && !this.told) {
				const heard = Number(event.data.heard) || 0;
				this.mismatchFrom ??= heard;
				const duration = this.video.duration > 0 && Number.isFinite(this.video.duration) ? this.video.duration : Infinity;
				// And never before 20 minutes are heard (or most of a shorter video): loosely timed
				// subtitles take that long to show they fit. Ice Age 3's R5 ones, two speakers to a
				// line, were called wrong at 13 minutes and fit at 20 (2026-11-07); the whole sound
				// track is heard in a minute or two, so this costs little.
				const enough = Math.min(1200, duration * 0.8);
				if ((heard >= this.mismatchFrom + 180 && heard >= enough) || heard >= duration * 0.8) {
					this.mismatchReady = true;
					this.mismatchAt = { heard, from: this.mismatchFrom ?? heard, listening: incoming ?? null };
				}
			}
			this.apply();
		};
		this.newCues();
	}

	/** Moving the subtitles, while the video plays and auto-timing is on. */
	start(): void {
		this.running = true;
		this.applying ??= setInterval(() => this.apply(), 500);
	}

	/** Apply the plan for the new place at once (after a jump across a timing step). */
	syncNow(): void {
		this.apply(true);
	}

	stop(): void {
		this.running = false;
		clearInterval(this.applying);
		this.applying = undefined;
	}

	/** Other subtitles: the talking already heard stays, the timing is worked out again. */
	newCues(): void {
		const cues = spokenLines(this.cues());
		// Just taken from the choices, with their plan: nothing to work out again.
		if (this.chosen && inShort(cues) === this.chosen) {
			this.chosen = '';
			return;
		}
		this.chosen = '';
		this.useCues(cues, null, this.joins());
		this.worker.postMessage({ kind: 'fit' });
	}

	/** Worked out again from the start for the subtitles showing (Retime): a delay set by hand is let go. */
	retime(): void {
		this.chosen = '';
		this.newCues();
	}

	/**
	 * Which of several subtitles (each a list of lines) fits this video best, from the talking
	 * already heard: about a second each. −1 when none of them does. Showing it is `useChoice`.
	 */
	bestOf(sets: TimedCue[][]): Promise<number> {
		this.choosing?.(-1);
		this.choices = sets.map(spokenLines);
		this.worker.postMessage({ kind: 'best', sets: this.choices });
		return new Promise((resolve) => (this.choosing = resolve));
	}

	/** Times the subtitles `bestOf` picked with the plan it found; call just before showing them. */
	useChoice(index: number): void {
		const cues = this.choices[index];
		if (!cues || !this.choicePlan?.fits) return;
		this.useCues(cues, this.choicePlan);
		this.chosen = inShort(cues);
		this.last = { ...this.last, plan: this.plan, chosen: index };
		this.apply();
	}

	private useCues(cues: TimedCue[], plan: DelayPlan | null, joins: number[] = []): void {
		this.plan = plan;
		this.listeningPlan = plan;
		this.wordPlan = null;
		this.fittedWith = 0;
		this.onRate?.(plan?.fits ? plan.rate : 1);
		this.lastSet = null;
		this.before = null;
		this.beyondCoverage = false;
		this.heldByHand = false;
		this.told = false;
		this.mismatchReady = false;
		this.mismatchFrom = null;
		this.mismatchAt = null;
		this.round++;
		this.worker.postMessage({ kind: 'cues', cues, joins, round: this.round });
	}

	/** Another episode or another audio track: everything heard is thrown away. */
	reset(): void {
		// (Asked of the worker before it forgets: its messages are handled in order.)
		this.keepNow();
		this.trackStop?.abort();
		this.trackStop = null;
		this.track = '';
		this.pending = [];
		this.pendingStart = -1;
		this.chosen = '';
		this.appendInit = null;
		this.appendTrack = null;
		this.tsReader = null;
		this.tsExpected = -1;
		this.appendQueue = [];
		this.appendEnd = -1;
		clearTimeout(this.appendTimer);
		this.kept = null;
		this.heardFor++;
		this.appendKeep = null;
		clearTimeout(this.keepTimer);
		this.keepTimer = undefined;
		this.worker.postMessage({ kind: 'reset' });
		this.newCues();
	}

	destroy(): void {
		this.heardFor++;
		this.stop();
		this.trackStop?.abort();
		clearInterval(this.liveFits);
		clearTimeout(this.keepTimer);
		this.capture?.disconnect();
		this.worker.terminate();
		for (const helper of this.helpers) helper.terminate();
	}

	/** Leaving the video: what's heard from its downloads since the last keep is kept first, then destroy. */
	async close(): Promise<void> {
		await Promise.race([this.keepNow(), new Promise((r) => setTimeout(r, 3000))]);
		this.destroy();
	}

	/** What's heard from the player's downloads and not kept yet: kept now. */
	private keepNow(): Promise<void> {
		const keep = this.appendKeep;
		if (!keep || !this.keepTimer || this.track !== 'appended') return Promise.resolve();
		clearTimeout(this.keepTimer);
		this.keepTimer = undefined;
		return this.keepHeard(keep.key, keep.language, 'unless whole');
	}

	/** Counts resets: parts heard by helpers for an episode before are dropped. */
	private heardFor = 0;
	private helpers: Worker[] = [];
	private helperCalls = new Map<number, (probs: Float32Array) => void>();
	private helperCall = 0;

	/** Helper `n` (see HELPERS), started the first time it's needed. */
	private helper(n: number): Worker {
		if (!this.helpers[n]) {
			const helper = new Worker(new URL('./subtitleTiming.worker.ts', import.meta.url), { type: 'module' });
			helper.onmessage = (event) => {
				if (event.data.kind !== 'vad') return;
				this.helperCalls.get(event.data.id)?.(event.data.probs);
				this.helperCalls.delete(event.data.id);
			};
			this.helpers[n] = helper;
		}
		return this.helpers[n];
	}

	/**
	 * Hears `samples` (16 kHz, from video time `at`): in parts side by side when it's long enough
	 * (see HELPERS), else in one go, carrying on from the sound before unless `fresh`.
	 */
	private async hearSound(at: number, samples: Float32Array, fresh: boolean): Promise<void> {
		const parts = Math.min(HELPERS, Math.floor(samples.length / RATE / SMALLEST_PART));
		if (parts < 2) {
			this.worker.postMessage({ kind: 'sound', at, samples, fresh }, [samples.buffer]);
			return;
		}
		const asked = this.heardFor;
		const slices = Math.floor(samples.length / SAMPLES);
		const each = Math.ceil(slices / parts);
		const settle = Math.round((SETTLE * RATE) / SAMPLES);
		const firstSlice = Math.round((at * RATE) / SAMPLES);
		const heard = await Promise.all(
			Array.from({ length: parts }, (_, n) => {
				const from = n * each;
				const to = Math.min(slices, from + each);
				const start = Math.max(0, from - settle);
				const part = samples.slice(start * SAMPLES, to * SAMPLES);
				const id = ++this.helperCall;
				return new Promise<{ first: number; probs: Float32Array }>((done) => {
					this.helperCalls.set(id, (probs) => done({ first: firstSlice + from, probs }));
					this.helper(n).postMessage({ kind: 'vad', id, samples: part, skip: from - start }, [part.buffer]);
				});
			})
		);
		if (asked !== this.heardFor) return;
		for (const { first, probs } of heard) this.worker.postMessage({ kind: 'probs', first, probs }, [probs.buffer]);
	}

	/**
	 * Back to the timing it worked out, after the delay was moved by hand (the Reset button).
	 * False when it has none for these subtitles (Reset then goes to 0).
	 */
	backToTiming(): boolean {
		this.heldByHand = false;
		const timing = timingAt(this.plan, this.video.currentTime) ?? timingAt(this.listeningPlan, this.video.currentTime);
		if (!timing || !this.onDelay) {
			this.before = this.lastSet = null;
			this.onRate?.(1);
			return false;
		}
		const wanted = timing.delay;
		this.before ??= 0;
		this.lastSet = wanted;
		this.onRate?.(timing.rate);
		this.onDelay(wanted);
		return true;
	}

	/** The timing from the words themselves: replaces the listening's for these subtitles. */
	useWordTiming(plan: (DelayPlan & { fits: true }) | null): void {
		if (!plan && !this.wordPlan) return;
		this.wordPlan = plan;
		this.mismatchReady = false;
		this.plan = plan ?? this.listeningPlan;
		this.mismatchFrom = null;
		this.mismatchAt = null;
		this.last = { ...this.last, plan: this.plan, words: Boolean(plan) };
		this.onFits?.(this.fits);
		if (!this.plan?.fits) this.restoreUntimed();
		this.apply();
	}

	private restoreUntimed(): void {
		this.beyondCoverage = false;
		if (this.heldByHand || this.byHand()) return;
		if (this.before !== null) this.onDelay?.(this.before, true);
		this.before = this.lastSet = null;
		this.onRate?.(1);
	}

	/**
	 * The plan's timing for a place just jumped to, even when it lies beyond the part
	 * heard so far. Coverage deliberately leaves ordinary playback there untimed, but
	 * after Skip Credits a jump from 22 min to the preview is past the speech heard
	 * when auto-timing began; dropping to no delay there put every preview caption
	 * out of time. A gap between heard stretches is still left untimed.
	 */
	private beyondCoverage = false;
	private timingAfterSeek(t: number): { rate: number; delay: number } | null {
		for (const plan of [this.plan, this.listeningPlan]) {
			if (!plan?.fits || !plan.steps.length) continue;
			const ranges = plan.coverage;
			if (ranges?.length) {
				const inHole = t >= ranges[0].from && t < ranges[ranges.length - 1].to && !ranges.some((r) => t >= r.from && t < r.to);
				if (inHole) continue;
			}
			return { rate: plan.rate, delay: delayAt(plan.steps, t) };
		}
		return null;
	}

	/** Sets the delay for the part of the video playing now, from the plan. */
	private apply(seeking = false): void {
		if (!this.running || this.heldByHand || this.byHand()) return;
		if (this.mismatchReady && !this.told && !this.checkingWords()) {
			this.told = true;
			this.onMismatch?.();
		}
		if (!this.plan?.fits || !this.onDelay) return;
		const current = this.delay();
		// Moved by hand since it last moved them: left alone from now on.
		if (this.lastSet !== null && Math.abs(current - this.lastSet) > 0.05) {
			this.heldByHand = true;
			this.last = { ...this.last, held: true };
			return;
		}
		let timing = timingAt(this.plan, this.video.currentTime)
			?? timingAt(this.listeningPlan, this.video.currentTime);
		if (timing) this.beyondCoverage = false;
		else if (seeking || this.beyondCoverage) {
			timing = this.timingAfterSeek(this.video.currentTime);
			this.beyondCoverage = Boolean(timing);
		}
		if (!timing) {
			this.restoreUntimed();
			return;
		}
		this.onRate?.(timing.rate);
		const wanted = timing.delay;
		// The delay before it first moved them, to go back to if they stop fitting.
		if (this.lastSet === null) this.before = current;
		this.lastSet = wanted;
		if (Math.abs(wanted - current) < 0.05) return;
		this.onDelay(wanted);
	}
	/** The delay before auto-timing first moved these subtitles (null: it hasn't). */
	private before: number | null = null;

	/**
	 * The talking already heard in Showbox file `fid` (kept on the computer by an earlier watch,
	 * or by the computer for a TV), used instead of hearing the sound track. False if none.
	 */
	async useKept(fid: SpeechKey, language: string): Promise<boolean> {
		return (await this.useKeptSoFar(fid, language, false)) === 'all';
	}

	/**
	 * For a TV while the computer hears the sound track (/speech-maker): what it has heard so far,
	 * taken again whenever there's more. 'all' once it's finished, 'partial' while it goes on,
	 * 'none' before it has anything. `partial: false` takes only a finished one (the computer's own
	 * player hears the rest itself).
	 */
	async useKeptSoFar(fid: SpeechKey, language: string, partial = true): Promise<'all' | 'partial' | 'none'> {
		if (this.track === `kept|${fid}|${language}`) return 'all';
		const round = this.heardFor;
		const resp = await fetch(`/api/watch/speech?${speechQuery(fid, language)}`).catch(() => null);
		if (!resp?.ok || round !== this.heardFor) return 'none';
		const unfinished = resp.headers.get('X-Speech-Partial') === '1';
		if (unfinished && !partial) return 'none';
		const bytes = new Uint8Array(await resp.arrayBuffer());
		if (round !== this.heardFor) return 'none';
		// The same as last time: nothing new to fit.
		let heard = 0;
		for (const b of bytes) if (b !== 255) heard++;
		const key = unfinished ? `kept|${fid}|${language}|${heard}` : `kept|${fid}|${language}`;
		if (key === this.track) return 'partial';
		// More of the same file: the worker just takes the longer list, and the timing showing stays
		// meanwhile. (A reset put the speed back to normal until it fitted again: Chernobyl E5's
		// subtitles run 4% fast, so they were 50 s out for a few seconds at each refresh.)
		if (!this.track.startsWith(`kept|${fid}|${language}|`)) this.reset();
		this.track = key;
		const speech = speechOf(bytes);
		this.worker.postMessage({ kind: 'heard', speech }, [speech.buffer]);
		this.worker.postMessage({ kind: 'fit' });
		return unfinished ? 'partial' : 'all';
	}

	/** Kept talking taken up by `resumeKept` (one byte a slice, 255 = not heard): only the rest is heard. */
	private kept: Uint8Array | null = null;

	/**
	 * Picks up the talking kept for copy `key` from an earlier watch, finished or not (closed
	 * partway, the next episode heard ahead): the subtitles are timed from it at once, and only
	 * what's missing is heard after (`analyseTrack` with `resume`, or the player's downloads).
	 * Call straight after a reset. 'none' when there's none, or it's for a copy of another length.
	 * (Before, only a Showbox file heard to its end was kept: closing and reopening timed it all again.)
	 */
	async resumeKept(key: SpeechKey, language: string): Promise<'all' | 'partial' | 'none'> {
		const round = this.heardFor;
		const resp = await fetch(`/api/watch/speech?${speechQuery(key, language)}`).catch(() => null);
		if (!resp?.ok || round !== this.heardFor) return 'none';
		const unfinished = resp.headers.get('X-Speech-Partial') === '1';
		const bytes = new Uint8Array(await resp.arrayBuffer());
		if (round !== this.heardFor) return 'none';
		let last = bytes.length;
		while (last > 0 && bytes[last - 1] === 255) last--;
		const length = this.video.duration;
		if (!last || (Number.isFinite(length) && length > 0 && last * FRAME_SECONDS > length + 5)) return 'none';
		this.kept = bytes;
		const speech = speechOf(bytes);
		this.worker.postMessage({ kind: 'heard', speech }, [speech.buffer]);
		this.worker.postMessage({ kind: 'fit' });
		return unfinished ? 'partial' : 'all';
	}

	/** All of `from`–`to` (seconds) is in the kept talking. */
	private keptCovers(from: number, to: number): boolean {
		const kept = this.kept;
		if (!kept) return false;
		const first = Math.max(0, Math.floor(from / FRAME_SECONDS) + 2);
		const last = Math.floor(to / FRAME_SECONDS) - 2;
		if (last >= kept.length) return false;
		for (let i = first; i <= last; i++) if (kept[i] === 255) return false;
		return true;
	}

	/** Everything heard so far, as the worker has it. */
	private heardSoFar(): Promise<Float32Array> {
		return new Promise((resolve) => {
			const answer = (event: MessageEvent) => {
				if (event.data.kind !== 'speech') return;
				this.worker.removeEventListener('message', answer);
				resolve(event.data.speech);
			};
			this.worker.addEventListener('message', answer);
			this.worker.postMessage({ kind: 'dump' });
		});
	}

	/**
	 * Keeps the talking heard for copy `fid` on the computer (see useKept); `partial` while it goes
	 * on ('unless whole': partial unless nearly all of the video is heard).
	 */
	private async keepHeard(fid: SpeechKey, language: string, partial: boolean | 'unless whole' = false): Promise<void> {
		let speech = await this.heardSoFar();
		// (The worker's list runs on past the end of the video, unheard.)
		let end = speech.length;
		while (end > 0 && Number.isNaN(speech[end - 1])) end--;
		speech = speech.subarray(0, end);
		const bytes = new Uint8Array(speech.length);
		let heard = 0;
		for (let i = 0; i < speech.length; i++) {
			if (Number.isNaN(speech[i])) bytes[i] = 255;
			else {
				bytes[i] = Math.round(Math.min(1, Math.max(0, speech[i])) * 254);
				heard++;
			}
		}
		if (!heard) return;
		if (partial === 'unless whole') partial = !(heard * FRAME_SECONDS >= this.video.duration * 0.97);
		// (Without saying what it is, the bytes arrive empty.)
		await fetch(`/api/watch/speech?${speechQuery(fid, language)}${partial ? '&partial=1' : ''}`, {
			method: 'POST',
			body: bytes,
			headers: { 'Content-Type': 'application/octet-stream' }
		}).catch(() => {});
	}

	/**
	 * Where hearing the sound track starts: where the video is, or a minute before the first line
	 * of the subtitles when that's later. A film's opening minutes with nobody talking were heard
	 * first, and the timing waited on them (owner, 2026-12-03: "it should search for the first
	 * piece of dialogue and just start auto timing there"). The minute leaves room for subtitles
	 * that are early or late by that much.
	 */
	private hearingStart(now: number): number {
		const firstLine = spokenLines(this.cues())[0]?.start;
		return firstLine !== undefined && firstLine - LEAD_IN > now ? firstLine - LEAD_IN : now;
	}

	/**
	 * Fetches and hears the whole sound track in `language` (from the video's main playlist),
	 * from where the video is to the end, then the start. False if it can't be read (the caller
	 * listens instead). `keepAs`: the Showbox file it is, to keep what's heard for next time.
	 * `from`: where to start instead of where the video is (a TV's place, for /speech-maker), and
	 * `keepAsItGoes`: keep what's heard after each group too, so a TV can time from it straight away.
	 */
	async analyseTrack(
		masterUrl: string,
		language: string,
		keepAs: SpeechKey = 0,
		options: { from?: number; keepAsItGoes?: boolean; resume?: boolean; rendition?: string } = {}
	): Promise<boolean> {
		// A separate audio track is identified by its own address too: two tracks can share a
		// language ("ENG (5.1)" and "ENG (5.1) #2"), and switching between them must hear the new one.
		const rendition = options.rendition ?? '';
		const dash = /[?&]dash=1(?:&|$)/.test(masterUrl) || /\.mpd(?:$|[?#])/i.test(masterUrl);
		let stable = rendition;
		try {
			if (/^dash:/.test(rendition)) {
				// (The DASH audio set's id: the master address carries a changing signature.)
				stable = `${rendition.split(':').slice(0, 2).join(':')}`;
			} else {
				const u = new URL(rendition, globalThis.location?.href);
				stable = u.searchParams.get('copy') ?? (u.searchParams.get('u') ? u.searchParams.get('u')!.replace(/[?#].*$/, '') : u.origin + u.pathname);
			}
		} catch {}
		const key = `${dash ? masterUrl : masterUrl.split('?')[0]}|${language}|${stable}`;
		if (key === this.track) return true;
		// (`resume`: part was kept, taken up by resumeKept just now; only the rest is heard.)
		if (!options.resume || !this.kept) this.reset();
		this.track = key;
		const stop = new AbortController();
		this.trackStop = stop;
		try {
			const track = await soundTrackFor(masterUrl, language, stop.signal, rendition || undefined);
			if (!track) {
				this.track = '';
				return stop.signal.aborted;
			}
			// Groups of pieces, from where hearing starts (`startPoint`) to the end, then the start.
			// The first is as long as a first answer needs, fetched in one go (Showbox's pieces are
			// 6½ s, so it took two rounds of twenty), so the timing's ready a few seconds sooner.
			// Which group comes next is worked out each time, so a jump in the video, or subtitles
			// put on meanwhile, moves the hearing there.
			const count = track.pieces.length;
			const pieces = track.pieces;
			const done = pieces.map((p) => this.keptCovers(p.at, p.at + p.length));
			const deferred = new Set<number>();
			let revisiting = false;
			let groupLimit = Infinity;
			const fixedStart = options.from;
			const startPoint = () => this.hearingStart(fixedStart ?? this.video.currentTime);
			const pieceAt = (time: number) => Math.max(0, pieces.findIndex((p) => p.at + p.length > time));
			const nextGroup = (first: boolean): [number, number] | null => {
				const pending = (covered: boolean, i: number) => !covered && !deferred.has(i);
				const here = pieceAt(startPoint());
				let start = done.findIndex((covered, i) => i >= here && pending(covered, i));
				if (start < 0) start = done.findIndex(pending);
				if (start < 0) return null;
				let end = start + 1;
				const longest = Math.min(groupLimit, revisiting ? 1 : first ? Infinity : PIECES_AT_ONCE);
				while (end < count && pending(done[end], end) && end - start < longest && (!first || pieces[end].at - pieces[start].at < FIRST_ANSWER)) end++;
				return [start, end];
			};

			let previousEnd = -1;
			let failedInARow = 0;
			// Heard already (kept from an earlier watch): nothing to fetch for those.
			let heard = pieces.reduce((sum, p, i) => sum + (done[i] ? p.length : 0), 0);
			let fetched = 0;
			while (done.includes(false)) {
				// With subtitles off, only the first ten minutes or so (wholeTrack).
				while (!this.canFetch(heard === 0) || (heard >= HEARD_AHEAD && !this.wholeTrack)) {
					await new Promise((r) => setTimeout(r, 1000));
					if (stop.signal.aborted) return true;
				}
				const next = nextGroup(fetched === 0);
				if (!next) {
					if (revisiting || !deferred.size) break;
					revisiting = true;
					deferred.clear();
					continue;
				}
				const [first, end] = next;
				fetched++;
				const group = pieces.slice(first, end);
				const last = group[group.length - 1];
				this.fetchingSound = true;
				let sound;
				try {
					sound = await soundBetween(track, group[0].at, last.at + last.length, RATE, stop.signal);
					if (!soundCovers(sound, RATE)) throw new Error('Decoded sound does not cover the playlist pieces');
				} catch (error) {
					if (stop.signal.aborted) return true;
					const bad = error instanceof SoundPieceError ? pieces.findIndex((p) => p.at === error.at) : -1;
					if (bad >= first && bad < end) deferred.add(bad);
					else if (end - first > 1) {
						groupLimit = Math.floor((end - first) / 2);
						continue;
					} else deferred.add(first);
					if (++failedInARow >= 3) break;
					continue;
				} finally {
					this.fetchingSound = false;
				}
				if (stop.signal.aborted) return true;
				failedInARow = 0;
				groupLimit = Infinity;
				const { at, samples } = sound;
				const seconds = samples.length / RATE;
				await this.hearSound(at, samples, Math.abs(at - previousEnd) > 0.1);
				if (stop.signal.aborted) return true;
				for (let i = first; i < end; i++) done[i] = true;
				this.worker.postMessage({ kind: 'fit' });
				previousEnd = at + seconds;
				heard += seconds;
				if (keepAs && options.keepAsItGoes && done.includes(false)) await this.keepHeard(keepAs, language, true);
			}
			if (keepAs && !stop.signal.aborted) await this.keepHeard(keepAs, language, done.includes(false));
			if (heard > 0 || stop.signal.aborted) return true;
			this.track = '';
			return false;
		} catch {
			if (stop.signal.aborted) return true;
			this.track = '';
			return false;
		}
	}

	/*
	 * The sound the player downloads anyway: hls.js hands each piece of audio to the browser,
	 * and the page passes a copy here (`hearAppended`). For videos whose sound comes inside the
	 * picture's pieces (Showbox's 360p copies while Febbox's limit is on, Aniwave) — nothing extra
	 * is fetched, it's exact (listening through the speakers was about a second out and needed
	 * minutes), and the player keeps five minutes ahead, so that much is timed before it's seen.
	 */
	/**
	 * Whether the whole sound track is wanted (subtitles are on). Before they go on, only the
	 * first few minutes are heard, so the timing is ready the moment they do, without fetching
	 * a whole film's sound for someone who never turns them on.
	 */
	wholeTrack = true;

	private appendInit: Uint8Array | null = null;
	/** Its AAC sound track, when there is one: pieces are kept as plain AAC (aacFrames.ts). */
	private appendTrack: AacTrack | null = null;
	/** MPEG-TS pieces (HydraHD, Pluto, Plex) are split for their ADTS AAC sound. */
	private tsReader: TsReader | null = null;
	/** Where the next piece of the same transport stream is expected to start. */
	private tsExpected = -1;
	/** `adts`: plain AAC, decoded on its own; else the piece as it came, decoded after the format piece. */
	private appendQueue: { at: number; length: number; data: Uint8Array; adts: boolean; alone?: boolean }[] = [];
	private appendTimer: ReturnType<typeof setTimeout> | undefined;
	private appendBusy = false;
	private appendEnd = -1;

	/**
	 * Times from the sound the player downloads (see above) instead of a separate sound track.
	 * True when it's newly started (so the pieces downloaded before can be handed over once).
	 */
	useAppended(): boolean {
		if (this.track === 'appended') return false;
		this.reset();
		this.track = 'appended';
		return true;
	}

	/** The copy heard from the player's downloads, to keep what's heard of it as it goes (see resumeKept). */
	private appendKeep: { key: SpeechKey; language: string } | null = null;
	private keepTimer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * Keeps what's heard from the player's downloads for copy `key` (and takes up what was kept
	 * before), straight after `useAppended` said it's newly started.
	 */
	async keepAppendedAs(key: SpeechKey, language: string): Promise<void> {
		this.appendKeep = { key, language };
		await this.resumeKept(key, language);
	}

	/** Kept a little after the last part heard (half a minute at most between keeps). */
	private keepSoon(): void {
		const keep = this.appendKeep;
		if (!keep || this.keepTimer) return;
		this.keepTimer = setTimeout(() => {
			this.keepTimer = undefined;
			if (this.track === 'appended' && this.appendKeep === keep) void this.keepHeard(keep.key, keep.language, 'unless whole');
		}, 30_000);
	}

	/** A copy of a piece of audio the player just handed the browser (`isInit`: the format piece). */
	hearAppended(data: Uint8Array, at: number, length: number, isInit: boolean): void {
		if (this.track !== 'appended') return;
		if (isInit) {
			this.appendInit = data.slice();
			this.appendTrack = aacTrackOf(data);
			this.tsReader = null;
			this.tsExpected = -1;
			return;
		}
		// MPEG-TS pieces (sound with the picture): read out their ADTS AAC frames. The browser's
		// decodeAudioData can't read a transport stream, so on the Fire TV (and here) these were
		// skipped as undecodable and subtitles on HydraHD, Pluto and Plex were never timed.
		const start = data.length >= 377 ? tsStart(data) : -1;
		if (start >= 0) {
			// (After a jump the next piece is elsewhere: a fresh reader, not the PES carried from the old place.)
			if (!this.tsReader || Math.abs(at - this.tsExpected) > 1.5) this.tsReader = new TsReader(false);
			this.tsExpected = at + length;
			const read = this.tsReader.read(start ? data.subarray(start) : data);
			if (!read.sound) return;
			const soundAt = tsSoundAt(at, read);
			if (this.keptCovers(soundAt, soundAt + length)) return;
			this.queueAppended(soundAt, length, read.sound.adts, true);
			return;
		}
		// Heard on an earlier watch.
		if (this.keptCovers(at, at + length)) return;
		// Only the sound is kept: a 7Movies piece is up to 25 MB, most of it picture.
		const adts = this.appendTrack ? adtsOf(this.appendTrack, data) : null;
		this.queueAppended(at, length, adts ?? data.slice(), Boolean(adts));
	}

	private queueAppended(at: number, length: number, data: Uint8Array, adts: boolean): void {
		this.appendQueue.push({ at, length, data, adts });
		clearTimeout(this.appendTimer);
		// About a minute at a time, or whatever has come once it goes quiet.
		if (this.appendQueue.length >= 10) void this.decodeAppended();
		else this.appendTimer = setTimeout(() => void this.decodeAppended(), 1500);
	}

	private async decodeAppended(): Promise<void> {
		if (this.appendBusy || !this.appendInit || !this.appendQueue.length) return;
		this.appendBusy = true;
		const generation = this.heardFor;
		try {
			// The earliest pieces that follow on from each other (a jump leaves a gap).
			this.appendQueue.sort((a, b) => a.at - b.at);
			// (Up to 40 MB at once: pieces with the picture in them can be 25 MB each.)
			let count = 1;
			let bytesSoFar = this.appendQueue[0].data.length;
			while (!this.appendQueue[0].alone && count < Math.min(10, this.appendQueue.length)) {
				const before = this.appendQueue[count - 1];
				if (Math.abs(this.appendQueue[count].at - (before.at + before.length)) > 0.5) break;
				if (this.appendQueue[count].alone || this.appendQueue[count].adts !== before.adts) break;
				bytesSoFar += this.appendQueue[count].data.length;
				if (bytesSoFar > 40_000_000) break;
				count++;
			}
			const batch = this.appendQueue.splice(0, count);
			// Plain AAC needs nothing in front; MP4 pieces need their format piece.
			const parts = batch[0].adts ? batch.map((p) => p.data) : [this.appendInit, ...batch.map((p) => p.data)];
			const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
			let offset = 0;
			for (const p of parts) {
				bytes.set(p, offset);
				offset += p.length;
			}
			const sound = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(bytes.buffer).catch(() => null);
			if (this.track !== 'appended' || generation !== this.heardFor) return;
			const expected = batch.reduce((n, p) => n + p.length, 0);
			if (!sound || !soundCovers({ expected, samples: sound.getChannelData(0) }, RATE)) {
				if (batch.length > 1) this.appendQueue.unshift(...batch.map((p) => ({ ...p, alone: true })));
				return;
			}
			const samples = monoBuffer(sound);
			const at = batch[0].at;
			await this.hearSound(at, samples, Math.abs(at - this.appendEnd) > 0.3);
			if (this.track !== 'appended' || generation !== this.heardFor) return;
			this.worker.postMessage({ kind: 'fit' });
			this.appendEnd = at + sound.duration;
			this.keepSoon();
		} catch {
			// A piece the browser can't decode on its own: skipped, the next ones may be fine.
		} finally {
			this.appendBusy = false;
			if (this.appendQueue.length) this.appendTimer = setTimeout(() => void this.decodeAppended(), 200);
		}
	}

	/**
	 * Listens to the video as it plays (`input` is its sound in the page's audio). For videos
	 * without a separate sound track.
	 */
	listen(context: AudioContext, input: AudioNode): void {
		if (this.capture) return;
		this.capture = context.createScriptProcessor(4096, 2, 1);
		// It only runs while connected through to the speakers; this keeps it silent there.
		const sink = context.createGain();
		sink.gain.value = 0;
		input.connect(this.capture);
		this.capture.connect(sink);
		sink.connect(context.destination);
		this.capture.onaudioprocess = (e) => this.hear(context, e.inputBuffer);
		this.liveFits = setInterval(() => {
			if (this.running && !this.track) this.worker.postMessage({ kind: 'fit' });
		}, 10_000);
	}

	/** The sound just played, turned into 16 kHz slices with the video time they belong to. */
	private hear(context: AudioContext, buffer: AudioBuffer): void {
		const v = this.video;
		// The whole track is being heard instead, or there's nothing worth hearing.
		if (this.track || !this.running || this.heldByHand || this.byHand() || v.paused || v.seeking || v.muted || v.volume < 0.05 || v.playbackRate !== 1) {
			this.pending = [];
			this.pendingStart = -1;
			this.fresh = true;
			return;
		}
		const length = buffer.length;
		const left = buffer.getChannelData(0);
		const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
		const step = buffer.sampleRate / RATE;
		// The video time this sound belongs to. The page hears it a little before it's played:
		// the browser's own output delay, plus about 0.3 s more inside Chromium that it doesn't
		// report (measured against the same episode's sound taken straight from the file).
		const lead = (context.outputLatency || 0) + (context.baseLatency || 0) + 0.3;
		const startTime = v.currentTime + lead - length / buffer.sampleRate;
		const expected = this.pendingStart + this.pending.length / RATE;
		if (this.pendingStart < 0 || Math.abs(expected - startTime) > 1) {
			this.pending = [];
			this.pendingStart = startTime;
			this.skews = [];
			this.settledAfter = 3;
			this.fresh = true;
		} else {
			// The video's time read here wobbles by a few tenths (it's read whenever the page gets
			// round to it); the sample count doesn't. The count is kept, and every two seconds or
			// so moved by the middle of the differences seen meanwhile.
			this.skews.push(startTime - expected);
			if (this.skews.length >= 24) {
				this.pendingStart += [...this.skews].sort((a, b) => a - b)[12];
				this.skews = [];
				if (this.settledAfter > 0) this.settledAfter--;
			}
		}
		// Averaged down to 16 kHz, in mono, at the level it would be at full volume.
		const gain = 1 / v.volume;
		for (let at = 0; at + step <= length; at += step) {
			let sum = 0;
			let n = 0;
			for (let i = Math.floor(at); i < Math.floor(at + step); i++, n++) sum += left[i] + right[i];
			this.pending.push((sum / (2 * (n || 1))) * gain);
		}
		const whole = Math.floor(this.pending.length / SAMPLES) * SAMPLES;
		if (!whole) return;
		const samples = Float32Array.from(this.pending.splice(0, whole));
		const at = this.pendingStart;
		this.pendingStart += whole / RATE;
		if (this.settledAfter > 0) return;
		this.worker.postMessage({ kind: 'sound', at, samples, fresh: this.fresh }, [samples.buffer]);
		this.fresh = false;
	}
}

/** Only the spoken lines, and only their times (all the worker needs). */
function spokenLines(cues: TimedCue[]): TimedCue[] {
	// (`sung` marks a musical's lines: subtitleAlign.ts `spoken`.)
	return spoken(cues).map(({ start, end, sung }) => (sung ? { start, end, sung } : { start, end }));
}

/** Enough of a list of lines to tell it from another. */
function inShort(cues: TimedCue[]): string {
	return `${cues.length}:${cues[0]?.start}:${cues[cues.length - 1]?.end}`;
}
