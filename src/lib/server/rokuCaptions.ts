import { createHash } from 'node:crypto';
import { keptLines, srtBlocks } from '$lib/subtitleAds';
import { withoutCodes } from '$lib/subtitleFormats';
import { cueTiming, fitDelays, speechOf, spoken, type DelayPlan, type TimedCue } from '$lib/subtitleAlign';
import { languageByCode, languageNameOf, subtitleLanguages } from '$lib/i18n/languages';
import { languagePrefs } from './audioLanguage';
import { readSpeech, speechIsPartial, type SpeechKey } from './heardSpeech';

/**
 * Captions for the Roku, drawn by the Roku app itself (as the computer and the Fire TV draw their
 * own): the Roku's own caption drawing showed them in capitals and its own style. Here they are
 * read (SRT, WebVTT or ASS), cleaned of the sites' adverts and credit lines, and timed with what
 * the computer heard of the copy (heardSpeech.ts, /speech-maker), the way the Fire TV's
 * auto-timing does it: the Roku can't hear the sound itself.
 */

export type Cue = { s: number; e: number; t: string };

/** One of /api/watch/subtitles' answers. */
export type SubtitleOption = { url: string; language: string; lang?: string; fileName: string; default?: boolean; check?: boolean; source?: string };

/**
 * The subtitles to try for a video, in turn, as Catalog's player goes through them on a TV: the profile's own language, then
 * English unless Settings → Language says not to. In each, the ones marked to start on first (an anime's official ones),
 * then captions: they cover sounds too. (A download's captions are picked by it as well: downloads.ts.)
 */
export function subtitlesToTry(options: SubtitleOption[], languages = subtitleLanguages(languagePrefs())): SubtitleOption[] {
	const tries = languages.flatMap((code) => {
		const all = options.filter((s) => (languageNameOf(s.lang) || languageNameOf(s.language)) === languageByCode(code)?.name);
		return [...all.filter((s) => s.default), ...all.filter((s) => /\bCC\b|SDH/i.test(s.fileName)), ...all];
	});
	return [...new Set(tries)].slice(0, 4);
}

/** SRT, WebVTT or ASS subtitles as WebVTT, without the sites' adverts; empty when it's none of those. */
export function toVtt(text: string): string {
	text = text.replace(/^﻿/, '').replace(/\r/g, '');
	if (/^WEBVTT/.test(text)) return withoutAdverts(text);
	if (/^\s*Dialogue:/m.test(text)) return withoutAdverts(assToVtt(text));
	if (!/-->/.test(text)) return '';
	return withoutAdverts(`WEBVTT\n\n${text.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2')}`);
}

/** Drops advert lines and credit cues (the same ones the computer's and Fire TV's player drop). */
function withoutAdverts(vtt: string): string {
	return srtBlocks(vtt)
		.map((block) => {
			const lines = block.split('\n');
			const at = lines.findIndex((l) => l.includes('-->'));
			if (at < 0) return block;
			const said = keptLines(lines.slice(at + 1));
			if (!said.length) return '';
			return [...lines.slice(0, at + 1), ...said].join('\n');
		})
		.filter(Boolean)
		.join('\n\n');
}

/** "0:01:02.34" (ASS) → "00:01:02.340". */
const assTime = (time: string) => {
	const [h, m, s] = time.trim().split(':');
	const [whole, part = '0'] = s.split('.');
	return `${h.padStart(2, '0')}:${m.padStart(2, '0')}:${whole.padStart(2, '0')}.${part.padEnd(3, '0').slice(0, 3)}`;
};

/** ASS lines (anime's styled subtitles), as plain cues: styling and drawings left out. */
function assToVtt(text: string): string {
	const format = /^Format:\s*(.+)$/m.exec(text.slice(text.indexOf('[Events]')))?.[1].split(',').map((f) => f.trim().toLowerCase()) ?? [
		'layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'
	];
	const at = (name: string) => format.indexOf(name);
	const cues: { start: string; end: string; text: string }[] = [];
	for (const line of text.split('\n')) {
		if (!line.startsWith('Dialogue:')) continue;
		const parts = line.slice(9).split(',');
		const fields = [...parts.slice(0, format.length - 1), parts.slice(format.length - 1).join(',')];
		const raw = fields[at('text')] ?? '';
		if (/\\p[1-9]/.test(raw)) continue;
		const words = raw.replace(/\{[^}]*\}/g, '').replace(/\\N|\\n/g, '\n').replace(/\\h/g, ' ').trim();
		if (!words) continue;
		cues.push({ start: assTime(fields[at('start')]), end: assTime(fields[at('end')]), text: words });
	}
	cues.sort((a, b) => a.start.localeCompare(b.start));
	return cues.length ? `WEBVTT\n\n${cues.map((c) => `${c.start} --> ${c.end}\n${c.text}`).join('\n\n')}\n` : '';
}

/** WebVTT as cues: times in seconds, plain words (no tags), in order. */
export function cuesOf(vtt: string): Cue[] {
	const seconds = (t: string) => {
		const parts = t.trim().split(':').map(Number);
		return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
	};
	const cues: Cue[] = [];
	for (const block of vtt.split(/\n{2,}/)) {
		const lines = block.split('\n');
		const at = lines.findIndex((l) => l.includes('-->'));
		if (at < 0) continue;
		const m = /([\d:.]+)\s*-->\s*([\d:.]+)/.exec(lines[at]);
		if (!m) continue;
		const t = withoutCodes(lines.slice(at + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '')).trim();
		const s = seconds(m[1].replace(',', '.'));
		const e = seconds(m[2].replace(',', '.'));
		if (t && Number.isFinite(s) && Number.isFinite(e) && e > s) cues.push({ s, e, t });
	}
	return cues.sort((a, b) => a.s - b.s);
}

/** How the captions sent are timed, as the Fire TV's player says it. */
export type Timing =
	| { state: 'timed'; delay: number }
	| { state: 'waiting' } // the computer is still hearing the sound track
	| { state: 'nomatch' } // heard, and these captions don't fit this copy
	| { state: 'unavailable' } // nothing to time from (a copy the computer can't hear)
	| { state: 'off' };

/** Fits cost about a second each over a film: keep answers for the actual speech and cues. */
const fits = new Map<string, DelayPlan | null>();

/**
 * The plan for `cues` against what the computer heard in copy `key` (null: not enough heard yet,
 * or nothing heard). `partial` when the computer is still hearing it.
 */
export function planFor(key: SpeechKey, language: string, captions: string, cues: Cue[]): { plan: DelayPlan | null; heard: boolean; partial: boolean } {
	const bytes = readSpeech(key, language);
	if (!bytes) return { plan: null, heard: false, partial: false };
	const id = createHash('sha256').update(bytes).update(JSON.stringify([key, language, captions, cues])).digest('hex');
	if (!fits.has(id)) {
		const speech = speechOf(bytes);
		const timed: TimedCue[] = cues.map((c) => ({ start: c.s, end: c.e, text: c.t }));
		fits.set(id, fitDelays(speech, spoken(timed)));
		if (fits.size > 40) fits.delete(fits.keys().next().value!);
	}
	return { plan: fits.get(id) ?? null, heard: true, partial: speechIsPartial(key, language) };
}

/** The cues moved by a plan: each shown at its time × the plan's speed + that part's delay (as the player does). */
export function timedBy(cues: Cue[], plan: DelayPlan & { fits: true }): Cue[] {
	return cues.map((c) => {
		const { rate, delay } = cueTiming(plan, c.s) ?? { rate: 1, delay: 0 };
		return { s: round(c.s * rate + delay), e: round(c.e * rate + delay), t: c.t };
	});
}

const round = (n: number) => Math.round(n * 1000) / 1000;
