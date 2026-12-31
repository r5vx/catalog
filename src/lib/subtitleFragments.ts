/**
 * Karaoke/timed-sign layouts in .ass files are often not whole lines: each syllable (or word)
 * is its own positioned, animated Dialogue line, laid out side by side and timed to the song.
 * libass draws them properly (src/lib/styledSubs.ts), but plain captions can only stack every
 * line in the file, which turns a lyric into "ki / ma / de / ko / to" down the screen. Those
 * fragments are marked here so plain captions leave them out, while whole readable song lines
 * and signs (which carry a phrase, not a syllable) stay.
 *
 * Imports nothing: used by the player's own .ass reader and checked directly in tests.
 */
export type FragmentSpan = { style: string; start: number; end: number; raw: string; text: string };

const POSITIONED = /\\(?:pos|move)\s*\(/;
const FADE_AWAY = /\\alpha&HFF&|\\1a&HFF&/i;
const FLIPPED = /\\fry-?\d/i;
const ANIMATED = /\\t\(/;
const SONG_STYLE = /song|lyric|karaoke|insert|opening|ending|romanji|romaji|kanji|(^|[^a-z])(?:op|ed)([^a-z]|$)/i;
const NOT_SONG_STYLE = /sign|title/i;

/** Whether a line is a single short token rather than a readable phrase. */
function isToken(text: string): boolean {
	return text.length > 0 && !/\s/.test(text) && [...text].length <= 16;
}

/** Flags spans that belong to a positioned, animated fragment layout (one per input span). */
export function fragmentFlags(spans: FragmentSpan[]): boolean[] {
	const flags = spans.map(() => false);
	const details = spans.map((span) => {
		const text = span.text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
		return {
			text,
			positioned: POSITIONED.test(span.raw),
			fadeAway: FADE_AWAY.test(span.raw),
			flipped: FLIPPED.test(span.raw),
			animated: ANIMATED.test(span.raw),
			token: isToken(text),
			songStyle: SONG_STYLE.test(span.style) && !NOT_SONG_STYLE.test(span.style)
		};
	});

	// Positioned single tokens of one style that overlap in time are one karaoke line's pieces.
	const byStyle = new Map<string, number[]>();
	details.forEach((d, i) => {
		if (!d.positioned || !d.token) return;
		const list = byStyle.get(spans[i].style) ?? [];
		list.push(i);
		byStyle.set(spans[i].style, list);
	});
	for (const indices of byStyle.values()) {
		indices.sort((a, b) => spans[a].start - spans[b].start);
		let cluster: number[] = [];
		let furthestEnd = -Infinity;
		const flush = () => {
			if (cluster.length >= 2) for (const i of cluster) flags[i] = true;
			cluster = [];
			furthestEnd = -Infinity;
		};
		for (const i of indices) {
			const span = spans[i];
			if (cluster.length && span.start >= furthestEnd - 0.05) flush();
			if (!cluster.length || span.end > furthestEnd) furthestEnd = span.end;
			cluster.push(i);
		}
		flush();
	}

	// A lone flipped/fading token in a song style is a karaoke piece too, even with nothing
	// overlapping it in the slimmed file.
	details.forEach((d, i) => {
		if (d.positioned && d.token && (d.flipped || (d.songStyle && d.fadeAway && d.animated))) flags[i] = true;
	});
	return flags;
}
