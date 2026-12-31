/**
 * Lining subtitles up with the talking (the maths only; src/lib/subtitleSync.ts listens).
 *
 * The way ffsubsync does it: the episode is cut into 32 ms slices, each marked "someone's
 * talking" or not (by Silero, a small speech-spotting model that music doesn't fool the way
 * plain loudness did), and "a subtitle's showing" or not; the delay where the two agree most is
 * the one. Worked out for each part of the episode (`fitDelays`), so subtitles made for a copy
 * with a longer start or break are followed past each jump.
 */

export const FRAME = 0.032; // seconds per slice (512 samples at 16 kHz)

export function speechOf(bytes: Uint8Array): Float32Array {
	const speech = new Float32Array(bytes.length);
	for (let i = 0; i < bytes.length; i++) speech[i] = bytes[i] === 255 ? NaN : bytes[i] / 254;
	return speech;
}

/** `sung`: set on every line when the subtitles are mostly songs (a musical): see `spoken`. */
export type TimedCue = { start: number; end: number; text?: string; sung?: boolean; song?: boolean };

/** Decode the character codes subtitles use (♪ as &#9834; or &amp; in SRT/ASS text). */
const decodeCodes = (text: string) =>
	text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, code: string) => {
		const lower = code.toLowerCase();
		if (lower === 'amp') return '&';
		if (lower === 'lt') return '<';
		if (lower === 'gt') return '>';
		if (lower === 'quot') return '"';
		if (lower === 'apos') return "'";
		const value = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
		return Number.isFinite(value) ? String.fromCodePoint(value) : all;
	});
const plainText = (cue: TimedCue) => decodeCodes((cue.text ?? 'x').replace(/<[^>]*>/g, '')).trim();
const isLyric = (cue: TimedCue) => /[♪♫]/.test(plainText(cue));
const isSong = (cue: TimedCue) => cue.song === true || isLyric(cue);

export function lyricLineCount(cues: TimedCue[]): number {
	return cues.filter((cue) => isSong(cue) &&
		(plainText(cue).replace(/\[[^\]]*\]|\([^)]*\)/g, '').match(/\p{L}+/gu)?.length ?? 0) >= 2).length;
}

export function lyricCoverage(cues: TimedCue[]) {
	const dialogue = cues.filter((cue) => /\p{L}/u.test(plainText(cue).replace(/\[[^\]]*\]|\([^)]*\)/g, '')));
	return {
		cues: dialogue.length,
		seconds: dialogue.reduce((sum, cue) => sum + Math.min(8, Math.max(0, cue.end - cue.start)), 0),
		marked: lyricLineCount(dialogue)
	};
}

export function lyricCoverageRanks<T>(tracks: Map<T, ReturnType<typeof lyricCoverage>>): Map<T, number> {
	const median = (values: number[]) => {
		values.sort((a, b) => a - b);
		return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
	};
	const usable = [...tracks.values()].filter((track) => track.cues >= 40);
	const baseline = median(usable.map((track) => track.cues));
	const seconds = median(usable.map((track) => track.seconds));
	return new Map([...tracks].map(([key, track]) => [
		key, track.marked >= 4 ? 2 : usable.length >= 3 && track.cues >= 40 &&
			(track.cues > baseline * 1.15 || (track.seconds > seconds * 1.2 && track.cues >= baseline)) ? 1 : 0
	]));
}

/**
 * The lines to time by. Lines that aren't someone talking are left out: songs, "(MUSIC)",
 * "[DOOR OPENS]", signs.
 *
 * Except in a musical, where nearly every line is a song: Hamilton's subtitles have 2,709 sung
 * lines of 3,069, and the 359 left fitted nothing, so right subtitles were called "don't match"
 * (owner, 2026-11-12). When most lines are songs they are all kept, each marked `sung`, and
 * `fitDelays` is careful with them (singing over music is a weaker thing to go by than talking).
 */
export function spoken(cues: TimedCue[]): TimedCue[] {
	const said = cues.filter((cue) => {
		const text = plainText(cue);
		if (!text) return false;
		if (/^[([][^)\]]*[)\]]$/s.test(text)) return false;
		return cue.end - cue.start < 15;
	});
	const talking = said.filter((cue) => !isSong(cue));
	// A musical's lines are marked as lyrics (♪/♫) in the file; styled signs and songs in an
	// anime .ass file (cue.song) are not talking either, and must not make a file look like a
	// musical just because its typesetting outnumbers its dialogue.
	const lyrics = said.filter(isLyric).length;
	if (said.length >= 40 && lyrics >= said.length / 2) return said.map((cue) => ({ ...cue, sung: true }));
	return talking;
}

/**
 * +1 where a subtitle shows, −1 where none does, on a grid of `size` seconds from `from`
 * (subtitle time).
 */
function subtitleGrid(cues: TimedCue[], from: number, frames: number, size = FRAME): Int8Array {
	const grid = new Int8Array(frames).fill(-1);
	// (Coarser steps mark the steps a subtitle mostly covers, so it doesn't come out fatter.)
	const edge = size === FRAME ? [Math.floor, Math.ceil] : [Math.round, Math.round];
	for (const cue of cues) {
		const a = Math.max(0, edge[0]((cue.start - from) / size));
		const b = Math.min(frames, edge[1]((cue.end - from) / size));
		if (b > a) grid.fill(1, a, b);
	}
	return grid;
}

export type Fit = { shift: number; score: number; runnerUp: number; mean: number };

/**
 * The best delay for the slices `first`..`last` of `speech` (talking probabilities, slice 0 at
 * video time 0; NaN where nothing was heard), tried from `low` to `high` seconds. The score is
 * how much more "talking" and "subtitle" agree than disagree; `runnerUp` is the best more than a
 * second and a half away from it, and `mean` the average, to tell a clear answer from a guess.
 */
export function bestShift(speech: Float32Array, cues: TimedCue[], first: number, last: number, low: number, high: number): Fit {
	const { scores, lowK } = shiftScores(speech, cues, first, last, low, high);
	let best = 0;
	for (let j = 1; j < scores.length; j++) if (scores[j] > scores[best]) best = j;
	const apart = Math.round(1.5 / FRAME);
	let runnerUp = -Infinity;
	let total = 0;
	for (let j = 0; j < scores.length; j++) {
		total += scores[j];
		if (Math.abs(j - best) > apart && scores[j] > runnerUp) runnerUp = scores[j];
	}
	return { shift: (best + lowK) * FRAME, score: scores[best], runnerUp, mean: total / scores.length };
}

/**
 * bestShift done in two passes, about ten times quicker over a film: every 0.128 s first (four
 * slices at a time) for the rough place and whether it's clear, then every 32 ms within half a
 * second of it for the exact delay.
 */
export function quickShift(speech: Float32Array, cues: TimedCue[], first: number, last: number, low: number, high: number): Fit {
	const { scores, lowK } = shiftScores(speech, cues, first, last, low, high, COARSE);
	let best = 0;
	for (let j = 1; j < scores.length; j++) if (scores[j] > scores[best]) best = j;
	const apart = Math.round(1.5 / (FRAME * COARSE));
	let runnerUp = -Infinity;
	let total = 0;
	for (let j = 0; j < scores.length; j++) {
		total += scores[j];
		if (Math.abs(j - best) > apart && scores[j] > runnerUp) runnerUp = scores[j];
	}
	const rough = (best + lowK) * FRAME * COARSE;
	const fine = bestShift(speech, cues, first, last, rough - 0.5, rough + 0.5);
	return { shift: fine.shift, score: scores[best], runnerUp, mean: total / scores.length };
}

const COARSE = 4;

/** The `count` best delays at least 5 seconds apart, best first (found every 0.128 s). */
function topShifts(speech: Float32Array, cues: TimedCue[], first: number, last: number, low: number, high: number, count: number): number[] {
	const { scores, lowK } = shiftScores(speech, cues, first, last, low, high, COARSE);
	const apart = Math.round(5 / (FRAME * COARSE));
	const picked: number[] = [];
	const order = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a]);
	for (const j of order) {
		if (picked.every((p) => Math.abs(p - j) > apart)) picked.push(j);
		if (picked.length === count) break;
	}
	return picked.map((j) => (j + lowK) * FRAME * COARSE);
}

/**
 * How well talking and subtitles agree at each delay from `low` to `high` (see bestShift), in
 * steps of `step` slices (the talking averaged over each step).
 */
function shiftScores(speech: Float32Array, cues: TimedCue[], first: number, last: number, low: number, high: number, step = 1) {
	const size = FRAME * step;
	const lowK = Math.round(low / size);
	const highK = Math.round(high / size);
	const count = Math.floor((last - first) / step);
	// Subtitle time covered: video time minus the delay.
	const from = first * FRAME - highK * size - 1;
	const frames = count + (highK - lowK) + Math.ceil(2 / size) + 2;
	const grid = subtitleGrid(cues, from, frames, size);
	const offset = Math.round(-from / size); // grid index of subtitle time 0

	const talk = new Float64Array(count + 1);
	let known = 0;
	for (let c = 0; c < count; c++) {
		let sum = 0;
		let heard = 0;
		for (let i = first + c * step; i < first + (c + 1) * step; i++) {
			const p = speech[i];
			if (Number.isNaN(p)) continue;
			sum += p > 0.5 ? 1 : -1;
			heard++;
		}
		talk[c + 1] = talk[c] + (heard ? Math.fround(sum / heard) : 0);
		known += heard / step;
	}
	const firstK = Math.round((first * FRAME) / size);
	const scores = new Float32Array(highK - lowK + 1);
	const starts: number[] = [];
	const ends: number[] = [];
	for (let g = 0; g < frames; g++) {
		if (grid[g] === 1 && (g === 0 || grid[g - 1] === -1)) starts.push(g);
		if (grid[g] === 1 && (g === frames - 1 || grid[g + 1] === -1)) ends.push(g + 1);
	}
	const clamp = (i: number) => Math.min(count, Math.max(0, i));
	for (let k = lowK; k <= highK; k++) {
		const base = firstK - k + offset;
		let sum = talk[clamp(-base)] - talk[clamp(frames - base)];
		for (let i = 0; i < starts.length; i++)
			sum += 2 * (talk[clamp(ends[i] - base)] - talk[clamp(starts[i] - base)]);
		scores[k - lowK] = known ? sum / known : 0;
	}
	return { scores, lowK };
}

/** A clear answer: well above the average, and clearly above anything else. */
export function confident(fit: Fit): boolean {
	return fit.score - fit.mean > 0.15 && fit.score - fit.runnerUp > 0.1;
}

/** From video time `from` on, the subtitles want `delay` seconds. */
export type DelayStep = { from: number; delay: number };

/**
 * What the timing found: the delay for each part of the video, or that these subtitles don't
 * fit it at all (another episode, another show, another cut). `clear` is the share of stretches
 * that gave a clear answer (0–1): how well they fit, to choose between several files.
 */
export type TimingRange = { from: number; to: number };
export type DelayPlan = { steps: DelayStep[]; fits: true; clear: number; rate: number; coverage?: TimingRange[] } | { steps: []; fits: false };

const WINDOW = 180; // seconds of video looked at for each stretch
const STRIDE = 30; // a new stretch every this many seconds
const FAR = 150; // how far off the subtitles may be overall, either way
const NEAR = 20; // how far each stretch may differ from that (a longer or shorter break)

/**
 * The delay for every part of the video, the way ffsubsync does it but stretch by stretch:
 *   1. the one delay that fits everything heard so far best, within 2½ minutes either way;
 *   2. every 3-minute stretch (one every 30 s) looked at again within 20 s of that, keeping
 *      only the clear answers, and dropping one that disagrees with the clear answers either
 *      side of it;
 *   3. where neighbouring answers differ by a second or more, the change is put in the longest
 *      quiet spell between them (where a break or a cut was); smaller ones (subtitles that
 *      slowly drift) change halfway.
 * Null while too little is known; `fits: false` when most stretches give no clear answer at all.
 *
 * Tried on the whole of Bleach S1E1 (dub), Bleach S6E13, Frieren S1E5 and Breaking Bad S3E7
 * with every subtitle file Catalog offers: releases cut differently step by a few seconds at the
 * break (HorribleSubs −0.1 s, then −6 s from 7:20), drifting ones (Breaking Bad's HDTV, 1.7 s
 * to 5.7 s) are followed, and files for another episode or another show find no clear stretch.
 */
export function fitDelays(speech: Float32Array, cues: TimedCue[], joins: number[] = []): DelayPlan | null {
	const plan = fitAvailable(speech, cues, joins);
	return plan?.fits ? { ...plan, coverage: heardRanges(speech) } : plan;
}

function fitAvailable(speech: Float32Array, cues: TimedCue[], joins: number[]): DelayPlan | null {
	if (joins.length) return fitParts(speech, cues, joins);
	const plan = fitAtRate(speech, cues, 1);
	if (plan?.fits && plan.clear >= 0.5) {
		if (plan.clear === 1) return plan;
		const expanded = fitAtRate(speech, cues, 1, true);
		return expanded?.fits ? expanded : plan;
	}
	// A musical (`spoken` kept its sung lines): only a clear answer at normal speed counts, and
	// anything less is "can't tell", never "doesn't fit". Measured on Hamilton, 2026-11-13: two
	// subtitle files fitted clearly (0.1 s and −0.9 s, right both times), while a third with the
	// very same times came out unclear, and trying other speeds then "fitted" it 6.9 s early.
	if (cues[0]?.sung) return null;
	// (No answer yet: other speeds are worth trying once four minutes have been heard — a
	// player that only has five minutes ahead never hears enough to rule the normal speed out.)
	let heard = 0;
	for (const p of speech) if (!Number.isNaN(p)) heard++;
	if (!plan && heard * FRAME < 240) return null;
	// Not fitting as they are: made for a copy at another speed? (DVD subtitles at 25 frames a
	// second run 4% fast against a 23.976 film and drift further off as it goes: Madagascar's
	// aXXo ones fit at −0.4 s once stretched.) The speed that fits best, if one clearly does.
	let best = plan;
	for (const rate of RATES) {
		const tried = fitAtRate(speech, cues, rate);
		if (!tried?.fits) continue;
		const toBeat = best?.fits ? best.clear + 0.1 : 0.3;
		// 24 vs 23.976 fps is a tenth of a percent: over a film that is several seconds, so it needs
		// strong, steady proof. A weak fit at that rate would otherwise step in whenever a moment of
		// unclear stretches left no clear fit at normal speed (Akira at 19 minutes: -0.1 s and a cut
		// to -1.2 s at 408 s, all at rate 1.001, for twelve seconds of the film).
		if (Math.abs(rate - 1) < 0.002 && (tried.clear < 0.5 || tried.steps.length !== 1)) continue;
		if (tried.clear > toBeat) best = tried;
	}
	if (best?.fits) {
		if (best.clear === 1) return best;
		const expanded = fitAtRate(speech, cues, best.rate, true);
		return expanded?.fits ? expanded : best;
	}
	return fitAtRate(speech, cues, 1, true) ?? best;
}


/**
 * Subtitles joined from parts (one per disc or CD, showbox-subs.ts `joinedSubtitle`): `joins` are
 * where the later parts begin, in the subtitles' own time. Each part is put after the last line
 * of the one before, which is a guess: the second Two Towers DVD part came out 62 s late in one
 * set and right in another (2026-11-16), and stretches only look within 20 s of the overall
 * delay. So each part is timed as subtitles of its own (within 2½ minutes either way, like any
 * file), all at the speed the first part that fits finds; the change between parts goes in the
 * quietest moment between them. A part that clearly doesn't fit (a set whose parts were numbered
 * wrong) makes the whole set not fit; a part not heard enough yet keeps the delay before it.
 */
function fitParts(speech: Float32Array, cues: TimedCue[], joins: number[]): DelayPlan | null {
	const bounds = [-Infinity, ...[...joins].sort((a, b) => a - b), Infinity];
	const parts = bounds.slice(0, -1).map((from, i) => cues.filter((c) => c.start >= from && c.start < bounds[i + 1])).filter((part) => part.length > 0);
	if (parts.length < 2) return fitDelays(speech, cues);
	// The speed: from the first part that fits (DVD parts are all made at the same one).
	let rate = 1;
	const plans: (DelayPlan | null)[] = parts.map(() => null);
	let found = -1;
	for (let i = 0; i < parts.length && found < 0; i++) {
		plans[i] = fitAvailable(speech, parts[i], []);
		if (plans[i]?.fits) {
			found = i;
			rate = (plans[i] as DelayPlan & { fits: true }).rate;
		}
	}
	if (found < 0) return plans.some((p) => p && !p.fits) ? { steps: [], fits: false } : null;
	for (let i = found + 1; i < parts.length; i++) plans[i] = fitAtRate(speech, parts[i], rate, true);
	// (Parts before the first that fits were tried at every speed above: a "doesn't fit" there counts too.)
	if (plans.some((p) => p && !p.fits)) return { steps: [], fits: false };

	let steps: DelayStep[] = [];
	let clear = 0;
	let counted = 0;
	for (let i = 0; i < parts.length; i++) {
		const plan = plans[i];
		if (!plan?.fits) continue;
		clear += plan.clear;
		counted++;
		if (!steps.length) {
			steps = [...plan.steps];
			continue;
		}
		// Where this part starts in the video, and where the one before it ended.
		const lastBefore = parts[i - 1][parts[i - 1].length - 1];
		const firstHere = parts[i][0];
		const before = lastBefore.end * rate + delayAt(steps, lastBefore.end * rate);
		const here = firstHere.start * rate + delayAt(plan.steps, firstHere.start * rate);
		const change = here > before ? quietestBetween(speech, before, here) : (before + here) / 2;
		steps = steps.filter((s) => s.from < change);
		const startDelay = delayAt(plan.steps, change);
		if (!steps.length) steps.push({ from: 0, delay: startDelay });
		if (Math.abs(startDelay - steps[steps.length - 1].delay) >= 0.1) steps.push({ from: change, delay: startDelay });
		for (const step of plan.steps) {
			if (step.from <= change || Math.abs(step.delay - steps[steps.length - 1].delay) < 0.1) continue;
			steps.push(step);
		}
	}
	return { steps, fits: true, clear: clear / counted, rate };
}

/** Speeds subtitles are often made for, against the one the video plays at. */
const RATES = [25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24];

/** fitDelays for the subtitles played `rate` times slower (each time multiplied by it). */
const MAX_CUE = 4; // seconds; see fitAtRate
function fitAtRate(speech: Float32Array, cues: TimedCue[], rate: number, expand = false): DelayPlan | null {
	if (rate !== 1) cues = cues.map((c) => ({ start: c.start * rate, end: c.end * rate }));
	// Subtitles often stay on screen longer than the talking they belong to (reading time, SDH
	// description, a slow line held to the next one). Count only the first four seconds of a cue:
	// a file whose every line lingered 4 s was called a mismatch, though every line started right
	// alongside its speech, while the start of a cue is the part that lines up with talking.
	cues = cues.map((c) => (c.end - c.start > MAX_CUE ? { ...c, end: c.start + MAX_CUE } : c));
	if (cues.length < 20) return null;
	let first = 0;
	while (first < speech.length && Number.isNaN(speech[first])) first++;
	let last = speech.length;
	while (last > first && Number.isNaN(speech[last - 1])) last--;
	if (last - first < 60 / FRAME) return null;

	// With only a few minutes heard (an opening song and one scene) the best overall delay can be
	// a fluke, so the next two best are tried too when the first leaves most stretches unclear.
	let points: { t: number; delay: number }[] = [];
	let tried = 0;
	let center = 0;
	for (const overall of topShifts(speech, cues, first, last, -FAR, FAR, 3)) {
		const found = stretches(speech, cues, first, last, overall);
		if (found.points.length > points.length || !tried) {
			points = found.points;
			tried = found.tried;
			center = overall;
		}
		if (points.length / tried >= 0.5) break;
	}
	if (expand) {
		const expanded = stretches(speech, cues, first, last, center, true);
		points = expanded.points;
		tried = expanded.tried;
	}
	// "Doesn't fit" only once a good part of the video has been heard (a dozen stretches).
	if (tried >= 12 && points.length / tried < 0.2) return agreement(speech, cues, first, last, rate) ?? { steps: [], fits: false };
	// Too little to go by yet. One clear stretch once moved Venom 2's subtitles 22 s (they were
	// right as they were): an answer needs three stretches that agree.
	if (points.length < 3) return agreement(speech, cues, first, last, rate);
	// Most stretches unclear: only believed if the whole of what's been heard says the same, or a
	// solid group of clear stretches agrees while the rest are merely unclear. (Akira: five clear
	// stretches at the start were all the clear answers for the first twenty minutes; the unclear
	// ones between lowered their share to 38% until a quiet scene ended.) Venom 2's HI subtitles
	// "fitted" at -19.4 s on a fifth of the stretches, while the film as a whole had no clear
	// delay at all; four agreeing stretches at a share of 30% or more are more than that.
	const share = points.length / tried;
	if (share < 0.4 && !(points.length >= 4 && share >= 0.3)) {
		const whole = quickShift(speech, cues, first, last, -FAR, FAR);
		const middle = [...points].sort((a, b) => a.delay - b.delay)[Math.floor(points.length / 2)].delay;
		if (!confident(whole) || Math.abs(whole.shift - middle) > 2) return agreement(speech, cues, first, last, rate) ?? (tried >= 12 ? { steps: [], fits: false } : null);
	}

	// An answer that disagrees with both of its neighbours, which agree with each other, is noise:
	// stretches overlap by 2½ minutes, so a real change shows in several in a row. Neighbours
	// that agree closely make half a second enough to be noise (SVU S28E3: one stretch at 35:00
	// said +8.5 between two +9.0s, and the subtitles went 9 → 8.5 → 9 within a minute).
	const kept = points.filter((p, i) => {
		const before = points[i - 1];
		const after = points[i + 1];
		if (!before || !after) return true;
		const apart = Math.abs(before.delay - after.delay);
		if (apart < 0.4) return Math.abs(p.delay - before.delay) < 0.4 || Math.abs(p.delay - after.delay) < 0.4;
		if (apart > 1) return true;
		return Math.abs(p.delay - before.delay) <= 1 || Math.abs(p.delay - after.delay) <= 1;
	});
	// A delay only the newest stretch shows waits for the next stretch to confirm it: one stretch
	// at the edge can be a fluke (Akira at 1971 s read −0.42 s once, then 0.00 s), and stepping the
	// subtitles for a moment is worse than waiting one more stretch (30 s of heard sound) at a cut.
	let settled = kept;
	if (settled.length > 1 && Math.abs(settled[settled.length - 1].delay - settled[settled.length - 2].delay) >= 0.4) settled = settled.slice(0, -1);
	const supported = settled.filter((p, i) => {
		if (Math.abs(p.delay - center) <= NEAR) return true;
		return settled.some((q, j) => j !== i && Math.abs(p.t - q.t) >= 59 && Math.abs(p.t - q.t) <= WINDOW &&
			Math.abs(p.delay - q.delay) <= 1);
	});
	if (!supported.length) return agreement(speech, cues, first, last, rate);

	const steps: DelayStep[] = [{ from: 0, delay: round(supported[0].delay) }];
	for (let i = 1; i < supported.length; i++) {
		const previous = steps[steps.length - 1].delay;
		const delay = round(supported[i].delay);
		// (Wobbles of a few tenths are the measuring, not the subtitles: nobody sees them.)
		if (Math.abs(delay - previous) < 0.4) continue;
		if (Math.abs(delay - previous) > NEAR) {
			const left = supported.slice(0, i).filter((p) => Math.abs(p.delay - previous) <= 1);
			const right = supported.slice(i).filter((p) => Math.abs(p.delay - delay) <= 1);
			if (!left.some((p) => supported[i - 1].t - p.t >= 59 && supported[i - 1].t - p.t <= WINDOW) ||
				!right.some((p) => p.t - supported[i].t >= 59 && p.t - supported[i].t <= WINDOW)) continue;
		}
		const from =
			Math.abs(delay - previous) >= 1
				? cutBetween(speech, cues, supported[i - 1].t, supported[i].t, previous, delay)
				: (supported[i - 1].t + supported[i].t) / 2;
		steps.push({ from, delay });
	}
	return { steps, fits: true, clear: points.length / tried, rate };
}

/**
 * When hardly any stretch gives a clear answer on its own, but most of them point the same way:
 * that delay, for the whole video. A film whose talking is quiet under constant noise (Hurt
 * Locker: talking picked up during only 40–50% of the lines, 2026-10-25) never has one
 * stretch clearly ahead of the next best, yet 36–48% of its stretches put their best within 2 s
 * of the whole film's, against 0–4% for subtitles that don't belong (another cut, the lines
 * backwards or scrambled). Needs ten stretches (one every 90 s) and a quarter of them agreeing.
 * About a second over a whole film, only when the stretches alone gave no answer.
 */
function agreement(speech: Float32Array, cues: TimedCue[], first: number, last: number, rate: number): DelayPlan | null {
	const whole = quickShift(speech, cues, first, last, -FAR, FAR);
	const span = Math.round(WINDOW / FRAME);
	const enough = Math.round(60 / FRAME);
	const talkToJudge = Math.round(TALK_TO_JUDGE / FRAME);
	let tried = 0;
	let agree = 0;
	for (let a = first; a < last; a += Math.round(90 / FRAME)) {
		const b = Math.min(last, a + span);
		let heard = 0;
		let talking = 0;
		for (let i = a; i < b; i++) if (!Number.isNaN(speech[i])) { heard++; if (speech[i] > 0.5) talking++; }
		if (heard < enough || talking < talkToJudge || !hasLines(cues, a, b, whole.shift, 2)) continue;
		tried++;
		if (Math.abs(quickShift(speech, cues, a, b, -FAR, FAR).shift - whole.shift) <= 2) agree++;
	}
	if (tried < 10 || agree / tried < 0.25) return null;
	return { steps: [{ from: 0, delay: round(whole.shift) }], fits: true, clear: agree / tried, rate };
}

/**
 * Whether the subtitles have enough lines in video time `a`..`b` (slices) at about `delay` for a
 * stretch there to say anything. A stretch of the opening music with no lines can't line up or
 * fail to: counted as unclear, it made right subtitles look wrong (Ice Age 3's R5 ones, made for
 * a copy 4% faster, were called "don't match" after 13 minutes; at 20 they fit, 2026-11-07).
 */
const LINES_TO_JUDGE = 6;
function hasLines(cues: TimedCue[], a: number, b: number, delay: number, slack: number): boolean {
	const from = a * FRAME - delay - slack;
	const to = b * FRAME - delay + slack;
	let lines = 0;
	for (const cue of cues) if (cue.start >= from && cue.start < to && ++lines >= LINES_TO_JUDGE) return true;
	return false;
}

/**
 * Seconds of detected talking a 3-minute stretch needs before it can judge subtitles. A stretch
 * of mostly silence or music (an action scene, an opening) with lines in the subtitle file can't
 * say whether they line up: counted as "unclear" it dragged the share of clear stretches down as
 * the film went on, and right subtitles of a film with long quiet stretches (Akira) were called
 * "don't match" after the first few minutes and their timing put back to none (2026-12-26).
 */
const TALK_TO_JUDGE = 4;

/** Each 3-minute stretch with a minute or more heard, something said in it, and lines to go by, looked at within 20 s of `overall`. */
function stretches(speech: Float32Array, cues: TimedCue[], first: number, last: number, overall: number, expand = false) {
	const span = Math.round(WINDOW / FRAME);
	const stride = Math.round(STRIDE / FRAME);
	const enough = Math.round(60 / FRAME);
	const talkToJudge = Math.round(TALK_TO_JUDGE / FRAME);
	const points: { t: number; delay: number }[] = [];
	let tried = 0;
	for (let a = first; a < last; a += stride) {
		const b = Math.min(last, a + span);
		let heard = 0;
		let talking = 0;
		for (let i = a; i < b; i++) if (!Number.isNaN(speech[i])) { heard++; if (speech[i] > 0.5) talking++; }
		if (heard < enough || talking < talkToJudge || !hasLines(cues, a, b, overall, NEAR)) continue;
		tried++;
		let fit = quickShift(speech, cues, a, b, overall - NEAR, overall + NEAR);
		if (expand && (!confident(fit) || Math.abs(fit.shift - overall) > NEAR - 2)) {
			const wide = quickShift(speech, cues, a, b, -FAR, FAR);
			if (confident(wide) && (!confident(fit) || wide.score > fit.score + 0.05)) fit = wide;
		}
		if (confident(fit)) points.push({ t: ((a + b) / 2) * FRAME, delay: fit.shift });
		if (b === last) break;
	}
	return { points, tried };
}

/** The delay a plan gives for video time `t`. */
export function delayAt(steps: DelayStep[], t: number): number {
	let delay = steps[0]?.delay ?? 0;
	for (const step of steps) {
		if (step.from > t) break;
		delay = step.delay;
	}
	return delay;
}

export function timingAt(plan: DelayPlan | null, t: number): { rate: number; delay: number } | null {
	if (!plan?.fits || (plan.coverage && !plan.coverage.some(({ from, to }) => t >= from && t < to))) return null;
	return { rate: plan.rate, delay: delayAt(plan.steps, t) };
}

export function subtitleClockRate(auto: boolean, byHand: boolean, rate: number): number {
	return auto && !byHand ? rate : 1;
}

export function savedSubtitleTiming(place: { subDelay?: number; subRate?: number; subByHand?: boolean }, sameCopy: boolean) {
	const byHand = Boolean(sameCopy && place.subByHand);
	return { byHand, delay: sameCopy ? place.subDelay ?? 0 : 0, rate: sameCopy && !byHand ? Number(place.subRate) || 1 : 1 };
}

/** Map a cue with the plan's video-time steps, including the gap/overlap at an edit. */
export function cueTiming(plan: DelayPlan | null, start: number): { rate: number; delay: number } | null {
	if (!plan?.fits) return null;
	const scaled = start * plan.rate;
	let delay = plan.steps[0]?.delay ?? 0;
	for (let i = 1; i < plan.steps.length; i++) {
		const step = plan.steps[i];
		if (scaled < step.from - (delay + step.delay) / 2) break;
		delay = step.delay;
	}
	return timingAt(plan, scaled + delay) ? { rate: plan.rate, delay } : null;
}

function heardRanges(speech: Float32Array): TimingRange[] {
	const ranges: TimingRange[] = [];
	for (let i = 0; i < speech.length; i++) {
		if (Number.isNaN(speech[i])) continue;
		const from = i * FRAME;
		while (i + 1 < speech.length && !Number.isNaN(speech[i + 1])) i++;
		const to = (i + 1) * FRAME;
		const previous = ranges.at(-1);
		if (previous && from - previous.to < 1) previous.to = to;
		else ranges.push({ from, to });
	}
	return ranges;
}

function cutBetween(speech: Float32Array, cues: TimedCue[], from: number, to: number, before: number, after: number): number {
	const first = Math.round(from / FRAME);
	const count = Math.max(1, Math.round(to / FRAME) - first);
	const left = subtitleGrid(cues, first * FRAME - before, count);
	const right = subtitleGrid(cues, first * FRAME - after, count);
	const quiet = quietestBetween(speech, from, to);
	let at = from;
	let best = 0;
	let sum = 0;
	for (let i = 0; i < count; i++) {
		const p = speech[first + i];
		if (Number.isFinite(p)) sum += (p > 0.5 ? 1 : -1) * (left[i] - right[i]);
		const t = (first + i + 1) * FRAME;
		if (sum > best || (sum === best && Math.abs(t - quiet) < Math.abs(at - quiet))) {
			best = sum;
			at = t;
		}
	}
	return at;
}

function round(seconds: number): number {
	return Math.round(seconds * 10) / 10;
}

/** The middle of the longest stretch with no talking between two video times. */
function quietestBetween(speech: Float32Array, from: number, to: number): number {
	const a = Math.floor(from / FRAME);
	const b = Math.min(speech.length, Math.ceil(to / FRAME));
	let bestStart = a;
	let bestLength = 0;
	let runStart = -1;
	for (let i = a; i <= b; i++) {
		const quiet = i < b && speech[i] <= 0.5;
		if (quiet && runStart < 0) runStart = i;
		if (!quiet && runStart >= 0) {
			if (i - runStart > bestLength) {
				bestLength = i - runStart;
				bestStart = runStart;
			}
			runStart = -1;
		}
	}
	return bestLength ? (bestStart + bestLength / 2) * FRAME : (from + to) / 2;
}
