/**
 * Subtitle timing by words (src/lib/wordTiming.ts says why): jobs for the computer's hidden
 * /word-timer page, and their answers, kept in the library per copy and subtitle file so a second
 * screen or a second watch has it at once. Any screen asks (the computer's player, a TV): the
 * computer does the hearing. Only in the desktop app.
 */
import { createHash, randomUUID } from 'node:crypto';
import { forgetOrderCache, getOrderCache, saveOrderCache } from './db/queries';
import type { DelayPlan } from '$lib/subtitleAlign';
import { planFromMatches } from '$lib/wordTiming';

type TimingHint = DelayPlan & { fits: true };
export type WordJob = { key: string; generation: string; copy: string; master: string; language: string; audio: number; rendition?: string; sub: string; duration: number; again: boolean; hint?: TimingHint; asked: number; started?: number };
/** `points`: each matched line [when it starts, how far off] (for checking an answer); `duration`: the video's length. */
export type WordAnswer = { plan: (DelayPlan & { fits: true }) | null; matches: number; heard: number; finished: boolean; done?: boolean; at: number; why?: string; points?: { t: number; off: number }[]; duration?: number };

const jobs = new Map<string, WordJob>();
const keyOf = (copy: string, sub: string, language: string, audio: number) =>
	`word-timing|v2|${createHash('sha256').update(JSON.stringify([copy, sub, language, audio])).digest('hex')}`;

export function wordAnswer(copy: string, sub: string, language: string, audio: number): WordAnswer | null {
	const kept = getOrderCache(keyOf(copy, sub, language, audio))?.value as WordAnswer | undefined;
	if (!kept) return null;
	if (kept.done && !kept.plan) return kept;
	// Worked out again from the lines it matched, so answers kept before planFromMatches learned
	// something new have it too (The Day of the Jackal E8: "too few words matched" became a plan
	// that follows the drift, 2026-11-26; The Hunger Games' made-up speed change became one steady
	// delay, 2026-12-04), with nothing heard again.
	if (kept.points) {
		const plan = planFromMatches(kept.points, kept.duration);
		return { ...kept, plan };
	}
	return { ...kept, plan: null };
}

/**
 * Asks the computer to time these subtitles by their words, unless it has or is doing so.
 * Retime replaces the job as well as its cached answer. The old worker can't write to the new job.
 */
export function askWordTiming(copy: string, sub: string, master: string, language: string, duration: number, audio: number, again = false, hint?: TimingHint, rendition?: string): 'known' | 'asked' | 'none' {
	const key = keyOf(copy, sub, language, audio);
	if (typeof process.send !== 'function') {
		const kept = wordAnswer(copy, sub, language, audio);
		return !again && kept?.finished ? 'known' : 'none';
	}
	if (again) {
		forgetOrderCache(key);
		jobs.delete(key);
	}
	const now = Date.now();
	const job = jobs.get(key);
	if (!job || now - job.asked > 30 * 60_000) {
		const kept = wordAnswer(copy, sub, language, audio);
		if (!again && kept?.finished) return 'known';
		forgetOrderCache(key);
		jobs.set(key, { key, generation: randomUUID(), copy, master, language, audio, rendition, sub, duration, again, hint, asked: now });
	} else if (!job.started) {
		job.master = master;
		job.rendition = rendition ?? job.rendition;
		job.hint = hint ?? job.hint;
	}
	process.send({ type: 'word-timer' });
	return 'asked';
}

/** The next job for /word-timer (oldest first); null when there's none. */
export function nextWordJob(): WordJob | null {
	const now = Date.now();
	for (const [key, job] of jobs) if (now - job.asked > 30 * 60_000) jobs.delete(key);
	const job = [...jobs.values()].find((j) => !j.started) ?? null;
	if (job) job.started = now;
	return job;
}

/** What /word-timer found so far (`finished` once every stretch was heard). */
export function currentWordJob(key: string, generation: string): boolean {
	const job = jobs.get(key);
	return Boolean(job && generation && job.generation === generation && Date.now() - job.asked <= 30 * 60_000);
}

export function keepWordAnswer(key: string, generation: string, answer: Omit<WordAnswer, 'at'>): boolean {
	if (!currentWordJob(key, generation)) return false;
	saveOrderCache(key, { ...answer, at: Date.now() }, Date.now());
	if (answer.done || answer.finished) jobs.delete(key);
	return true;
}
