/**
 * Turning a speech recognizer's words into readable SRT cues for captions made from a copy's own
 * sound track (src/routes/caption-maker). Kept separate from the page and pure, so the line
 * breaking and timing can be checked without the speech model.
 *
 * Two word shapes are accepted: Whisper's word chunks (the browser fallback) and NeMo Parakeet's
 * BPE tokens with one start time and duration each (the native recognizer the desktop app uses).
 */
export type WhisperWord = { text: string; timestamp: [number | null, number | null] };
export type CaptionWord = { text: string; start: number; end: number };
export type CaptionCue = { start: number; end: number; text: string };
/** One token from the native recognizer: its text, start (seconds into the stretch) and duration. */
export type RecognizerToken = { text: string; start: number; duration: number };

const MAX_CHARS = 84;
const MAX_WORDS = 16;
const MAX_SECONDS = 7;
const PAUSE = 0.7;
const LINE = 42;

const spokenText = (text: string) => text.replace(/\s+/g, ' ').trim();
const wordy = (text: string) => /[\p{L}\p{N}]/u.test(text);
const punctuationOnly = (text: string) => Boolean(text) && /^[\p{P}\p{S}]+$/u.test(text);
const ABBREVIATION = /^(?:mr|mrs|ms|dr|st|jr|sr|vs|etc|no|mt|ft|inc|ltd|co|prof|gen|col|sgt|capt|lt|rev|hon|pres|gov|sen|rep|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i;
/** A word that finishes a sentence ("Really?", `"Done."`, `(Yes!)`), but not "Mr." or an initial. */
export function endsSentence(text: string): boolean {
	const clean = spokenText(text);
	if (!/[.!?…]["'”’)\]]*$/.test(clean)) return false;
	const bare = clean.replace(/^["'“‘(\[]+/, '');
	if (ABBREVIATION.test(bare)) return false;
	if (/^[A-Za-z]\.$/.test(bare)) return false;
	return true;
}
const clauseBreak = (text: string) => /[,;:—–]["'”’)\]]*$/.test(text);

/** Words from one Whisper stretch, on the video's clock (`offset` is the stretch's start). */
export function wordsFromChunks(chunks: WhisperWord[], offset: number): CaptionWord[] {
	const out: CaptionWord[] = [];
	for (const chunk of chunks) {
		const text = spokenText(chunk.text ?? '');
		// Whisper writes [BLANK_AUDIO], (music) and the like where nobody is talking.
		if (!text || /^[\[(][^\])]*[\])]$/.test(text)) continue;
		const first = chunk.timestamp?.[0];
		if (first == null || !Number.isFinite(first)) continue;
		const second = chunk.timestamp?.[1];
		const start = offset + Math.max(0, first);
		const parts = text.split(' ').filter(Boolean);
		if (!parts.length) continue;
		const length = second != null && Number.isFinite(second) && second > first ? second - first : Math.max(0.18, 0.28 * parts.length);
		// A chunk is usually one word with its own timestamps; a multi-word one gets its words
		// spread evenly over the time it was given.
		const each = length / parts.length;
		for (let i = 0; i < parts.length; i++) {
			const word = parts[i];
			if (!wordy(word)) continue;
			out.push({ text: word, start: start + i * each, end: start + (i + 1) * each });
		}
	}
	// Whisper often gives a stretch's first word 0.00 no matter where the speech really begins
	// ("0.00: Not" for a line 20 s into a silent stretch): its next word usually has the real
	// clock, so anchor a stranded first word just before it.
	if (out.length >= 2 && out[0].start - offset < 0.35) {
		const gap = out[1].start - out[0].start;
		if (gap > 1) {
			const start = Math.max(offset, out[1].start - 0.35);
			const length = Math.min(0.35, Math.max(0.15, gap - 0.5));
			out[0] = { ...out[0], start, end: start + length };
		}
	}
	return out;
}

/**
 * Words from a native recognizer's BPE tokens (Parakeet transducer). Tokens like `" high"`, `" sch"`,
 * `"ool"` build one word; a token beginning with a space starts the next; punctuation attaches to
 * the word before it. `offset` is the stretch's start on the video's clock.
 */
export function wordsFromTokens(tokens: string[], timestamps: number[], durations: number[], offset = 0): CaptionWord[] {
	const out: CaptionWord[] = [];
	let cur: CaptionWord | null = null;
	let pendingPrefix = '';
	let breakWord = true;
	let lastEnd = offset;
	const commit = () => {
		if (cur && wordy(cur.text)) out.push(cur);
		cur = null;
	};
	for (let i = 0; i < tokens.length; i++) {
		const raw = String(tokens[i] ?? '');
		if (!raw) continue;
		if (/^<[^>]+>$/.test(raw.trim())) continue;
		const ts = Number(timestamps[i]);
		const dur = Number(durations[i]);
		const start = Number.isFinite(ts) ? offset + Math.max(0, ts) : NaN;
		const end = Number.isFinite(start) ? start + (Number.isFinite(dur) && dur > 0 ? dur : 0.08) : NaN;
		const startsWord = /^\s/.test(raw) || breakWord;
		const text = raw.replace(/\s+/g, '');
		breakWord = false;
		if (!text) {
			// A lone space token: the next token begins a new word.
			breakWord = true;
			continue;
		}
		if (startsWord) {
			if (punctuationOnly(text)) {
				if (cur && /^[.,!?;:…%]+$/.test(text)) {
					// Trailing punctuation given its own space ("hello ..."): keep it on the word.
					cur.text += text;
					if (Number.isFinite(end)) cur.end = Math.max(cur.end, end);
					lastEnd = cur.end;
					continue;
				}
				// An opening quote or bracket before the next word: carried to it.
				commit();
				pendingPrefix += text;
				continue;
			}
			commit();
			const wordStart = Number.isFinite(start) ? start : lastEnd;
			cur = { text: pendingPrefix + text, start: wordStart, end: Number.isFinite(end) ? Math.max(wordStart + 0.04, end) : wordStart + 0.2 };
			pendingPrefix = '';
		} else if (!cur) {
			const wordStart = Number.isFinite(start) ? start : lastEnd;
			cur = { text: pendingPrefix + text, start: wordStart, end: Number.isFinite(end) ? Math.max(wordStart + 0.04, end) : wordStart + 0.2 };
			pendingPrefix = '';
		} else {
			cur.text += text;
			if (Number.isFinite(end)) cur.end = Math.max(cur.end, end);
		}
		lastEnd = cur.end;
	}
	commit();
	return out;
}

/** Words from a list of {text,start,duration} tokens (the shape the chunk API answers with). */
export function wordsFromRecognizer(tokens: RecognizerToken[], offset = 0): CaptionWord[] {
	return wordsFromTokens(
		tokens.map((one) => one.text),
		tokens.map((one) => one.start),
		tokens.map((one) => one.duration),
		offset
	);
}

/** Break a caption into one or two balanced lines of about 42 characters. */
export function wrapCaption(text: string): string {
	const clean = spokenText(text);
	if (!clean) return '';
	if (clean.length <= LINE) return clean;
	const words = clean.split(' ').filter(Boolean);
	if (words.length <= 1) return clean;
	// Two lines when both fit: pick the most even split, not the first line filled to the brim.
	let best: { a: string; b: string; score: number } | null = null;
	for (let k = 1; k < words.length; k++) {
		const a = words.slice(0, k).join(' ');
		const b = words.slice(k).join(' ');
		if (a.length > LINE || b.length > LINE) continue;
		const score = Math.abs(a.length - b.length);
		if (!best || score < best.score) best = { a, b, score };
	}
	if (best) return `${best.a}\n${best.b}`;
	// A long word left one line too full: greedy, still never more than two lines.
	const lines: string[] = [];
	let line = '';
	for (const word of words) {
		if (line && line.length + 1 + word.length > LINE) {
			lines.push(line);
			line = word;
		} else line = line ? `${line} ${word}` : word;
	}
	if (line) lines.push(line);
	if (lines.length <= 2) return lines.join('\n');
	return `${lines[0]}\n${lines.slice(1).join(' ')}`;
}

/** Split a film's words into readable cues: sentences and pauses end one, long ones break at clauses. */
export function cuesFromWords(words: CaptionWord[], duration = 0): CaptionCue[] {
	const clean = [...words]
		.filter((w) => w && w.text && Number.isFinite(w.start))
		.map((w) => ({
			text: spokenText(w.text),
			start: Math.max(0, w.start),
			end: Number.isFinite(w.end) ? Math.max(w.start + 0.04, w.end) : w.start + 0.2
		}))
		.filter((w) => w.text.length > 0)
		.sort((a, b) => a.start - b.start || a.end - b.end);
	const cues: CaptionCue[] = [];
	let current: CaptionWord[] = [];
	let start = 0;
	let chars = 0;
	const flush = () => {
		if (!current.length) return;
		const raw = current.map((w) => w.text).join(' ');
		const first = current[0];
		const last = current[current.length - 1];
		const end = Math.max(last.end, start + 0.35) + 0.25;
		const text = wrapCaption(raw);
		if (text && wordy(text)) cues.push({ start: Math.max(0, first.start), end, text });
		current = [];
		chars = 0;
	};
	for (const word of clean) {
		if (current.length) {
			const prev = current[current.length - 1];
			const gap = word.start - prev.end;
			const span = word.end - current[0].start;
			const grown = chars + 1 + word.text.length;
			const sentenceDone = endsSentence(prev.text);
			// A clause comma ends the cue when the sentence is running long (keeps lines short).
			const clauseDone = clauseBreak(prev.text) && (span > 3.2 || grown > 46);
			if (sentenceDone || gap > PAUSE || span > MAX_SECONDS || grown > MAX_CHARS || current.length >= MAX_WORDS || clauseDone) flush();
		}
		if (!current.length) start = word.start;
		current.push(word);
		chars += (chars ? 1 : 0) + word.text.length;
	}
	flush();
	// Keep cues in order and non-overlapping, with room to read short ones (never past the next).
	for (let i = 0; i < cues.length; i++) {
		const cue = cues[i];
		const next = cues[i + 1];
		const nextStart = next ? next.start : duration > 0 ? duration + 0.5 : Infinity;
		const minEnd = Math.min(cue.start + 0.9, nextStart - 0.04);
		if (cue.end < minEnd && cue.start < nextStart) cue.end = minEnd;
		if (cue.end > nextStart - 0.04 && nextStart - 0.04 > cue.start + 0.15) cue.end = nextStart - 0.04;
		if (duration > 0 && cue.end > duration + 0.5) cue.end = Math.max(cue.start + 0.2, duration + 0.5);
		if (cue.end <= cue.start) cue.end = cue.start + 0.2;
		if (next && cue.end > next.start) next.start = cue.end + 0.01;
	}
	// A word caught across a stretch boundary can arrive twice: drop a cue whose words repeat the
	// previous cue's ending within a moment (only exact duplicates, never real repeated dialogue).
	return cues.filter((cue, i) => {
		const prev = cues[i - 1];
		return !prev || cue.text !== prev.text || cue.start - prev.start > 0.8;
	});
}

/**
 * Keep only the words a stretch owns: with overlapping stretches (27 s apart, 30 s long) the
 * opening of the next stretch re-hears the last few seconds of this one with full context; its
 * copy is the one kept (`at + own` is where the next stretch starts; the last stretch keeps all).
 */
export function ownStretch(words: CaptionWord[], at: number, own: number): CaptionWord[] {
	const end = at + own;
	return words.filter((w) => w.start >= at - 0.05 && w.start < end);
}

const bareWord = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/**
 * With overlapping stretches the word at a boundary can be heard by both: if a new stretch opens
 * with the same one to three words the last stretch ended on, at the same moment, keep the older
 * copy and drop the repeat ("Knives Knives Chow").
 */
export function dropBoundaryRepeats(existing: CaptionWord[], incoming: CaptionWord[]): CaptionWord[] {
	for (let skip = Math.min(3, incoming.length, existing.length); skip >= 1; skip--) {
		const head = incoming.slice(0, skip);
		const tail = existing.slice(-skip);
		const same = head.every((word, i) => {
			const a = bareWord(word.text);
			return a !== '' && a === bareWord(tail[i].text) && Math.abs(word.start - tail[i].start) < 1.6;
		});
		if (same) return incoming.slice(skip);
	}
	return incoming;
}

/**
 * Drop leading silence before sending a stretch to Whisper: its first word is often stamped 0.00
 * no matter where the speech starts. Returns the trimmed samples and how many seconds were cut.
 */
export function trimLeadingSilence(samples: Float32Array, rate = 16000): { samples: Float32Array; skipped: number } {
	const window = Math.round(rate * 0.02);
	let first = -1;
	for (let at = 0; at + window <= samples.length; at += window) {
		let sum = 0;
		for (let i = 0; i < window; i += 2) {
			const v = samples[at + i];
			sum += v * v;
		}
		const rms = Math.sqrt(sum / Math.max(1, window / 2));
		if (rms > 0.004) {
			first = Math.max(0, at - window);
			break;
		}
	}
	if (first <= 0) return { samples, skipped: 0 };
	return { samples: samples.subarray(first), skipped: first / rate };
}
