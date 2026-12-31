/**
 * An episode's intro, recap and credits: the databases' (AniSkip, Anime Skip, IntroDB, from
 * /api/watch/skip-times) together with what Catalog found itself by comparing episodes' sound
 * (src/lib/skipFinder.ts, kept by /api/watch/skip-found). Shared by Catalog's player and the
 * Roku's (/api/roku/skips), so both skip the same parts.
 */
export type SkipSegment = { type: 'intro' | 'recap' | 'credits'; start: number; end: number; mixed?: boolean };

export function withFound(fromAniSkip: SkipSegment[], found: SkipSegment[]): SkipSegment[] {
	// This copy's own times, but a database's word that the story goes on over the song holds.
	const mixed = (f: SkipSegment) =>
		fromAniSkip.some((s) => s.mixed && s.type === f.type && s.start - 30 < f.end && f.start < s.end + 30);
	// The databases' times win (the owner, 2026-10-31: trust the skip sites; the ones known to be
	// wrong, like Chernobyl's, are left out where they're read). A found part is used only where
	// no database part of its kind is within a minute: another part altogether (Hawkeye S1E1's
	// Marvel logo at 0:01, with IntroDB's intro at 7:01), or a kind the databases don't have.
	const SAME_PART = 60;
	const near = (a: SkipSegment, b: SkipSegment) => a.start - SAME_PART < b.end && b.start - SAME_PART < a.end;
	const own = found
		.filter((f) => {
			// The sound comparison is useful when the databases have no credits at all, but it can
			// match a repeated sting or a neighbouring episode's end song to the wrong place. A
			// database credits part always wins; the visual roll below can still correct its start.
			if (f.type === 'credits' && fromAniSkip.some((s) => s.type === 'credits')) return false;
			return !fromAniSkip.some((s) => s.type === f.type && near(f, s));
		})
		.map((f) => (mixed(f) ? { ...f, mixed: true } : f));
	// A recap and an intro back to back stay two skips (the owner, 2026-10-31: someone may want to
	// skip the recap but watch the intro). They were joined into one from 2026-10-28.
	return closeOpeningGaps([...fromAniSkip, ...own].sort((a, b) => a.start - b.start));
}

/**
 * An intro and a recap a few seconds apart: the seconds between go to the recap, so Skip Recap
 * is there the moment Skip Intro lands. Hawkeye S1E5 (2026-11-02): IntroDB's intro ends at 5:26
 * and its recap starts at 5:35, but the "previously on" lines start at 5:23, so the player showed
 * 9 s of recap as if it were story. Still two skips.
 */
const OPENING_GAP = 15;
function closeOpeningGaps(segments: SkipSegment[]): SkipSegment[] {
	const out = segments.map((s) => ({ ...s }));
	for (let i = 0; i + 1 < out.length; i++) {
		const [a, b] = [out[i], out[i + 1]];
		const gap = b.start - a.end;
		if (!(gap > 0 && gap <= OPENING_GAP)) continue;
		if (a.type === 'intro' && b.type === 'recap') b.start = a.end;
		else if (a.type === 'recap' && b.type === 'intro') a.end = b.start;
	}
	return out;
}

/**
 * The black credit roll seen in the preview pictures (creditRoll.ts, from `rollFrom` to the end)
 * as end credits: joined to credits found just before it (She-Hulk's animated credits run
 * straight into it), else a part of its own, so a scene between the two (She-Hulk E2's) is
 * never skipped. Credits already reaching the end from before it change nothing.
 */
export function withCreditRoll(segments: SkipSegment[], rollFrom: number | null, duration: number): SkipSegment[] {
	if (rollFrom === null || !(duration > rollFrom)) return segments;
	const ending = segments.filter((s) => s.type === 'credits' && s.end >= duration - 20);
	if (ending.length) {
		// The pictures show the real white names; a database can report them late (Wonder Man S1E6:
		// TheIntroDB said 30:51.6 while the first names were at 30:33.3). Move a late credits start
		// forward to the roll. A roll later than known credits is ignored, so earlier animated
		// credits that lead into a black roll are not lost.
		if (!ending.some((s) => rollFrom + 5 < s.start)) return segments;
		return segments
			.map((s) => (s.type === 'credits' && s.end >= duration - 20 && rollFrom + 5 < s.start ? { ...s, start: rollFrom } : s))
			.sort((a, b) => a.start - b.start);
	}
	const before = segments.find((s) => s.type === 'credits' && s.start < rollFrom && s.end >= rollFrom - 15 && s.end < duration - 20);
	if (before) return segments.map((s) => (s === before ? { ...s, end: duration } : s));
	return [...segments, { type: 'credits' as const, start: rollFrom, end: duration }].sort((a, b) => a.start - b.start);
}

/** What comparing two episodes' sound finds (skipFinder.ts `Found`). */
export type FoundPart = { type: 'intro' | 'credits'; start: number; end: number };

/** A credits part at least this long is a whole closing song, not a short shared tail. */
export const WHOLE_CREDITS = 60;

/** Whether a sound-found credits part is a whole closing song rather than a short shared tail. */
export function wholeCredits(found: FoundPart[] | null): boolean {
	const credits = found?.find((f) => f.type === 'credits');
	return Boolean(credits && credits.end - credits.start >= WHOLE_CREDITS);
}

/**
 * A copy's intro and credits after one more neighbouring episode has been compared: a kind it
 * lacks is added, and of two of a kind the longer one wins. The next episode's songs are not
 * always this one's: on Bleach E143 (KickAssAnime), E144 has a new opening and ending song, so
 * comparing with it found only the 38 s production credit roll at the very end — and the old
 * finder stopped at the first credits part it had, never comparing with E142, which shares the
 * 89 s ending song (and E143's intro). Kept for both episodes.
 */
export function betterFound<T extends FoundPart>(current: T[], more: T[]): T[] {
	const length = (f: FoundPart) => f.end - f.start;
	const pick = (type: FoundPart['type']): T[] => {
		const have = current.find((f) => f.type === type);
		const add = more.find((f) => f.type === type);
		if (!have) return add ? [add] : [];
		if (!add) return [have];
		return [length(add) > length(have) + 1 ? add : have];
	};
	return [...pick('intro'), ...pick('credits')].sort((a, b) => a.start - b.start);
}

/**
 * Whether a credits part falls in the closing credits window at the end of the video.
 * A closing song is usually followed only by a short next-episode preview; some releases put an
 * extra skit and a production credit roll after it too (Bleach on KickAssAnime: 97 s after the
 * ending song). Inside this many seconds of the end, the TV's Next Episode button can start at the
 * credits and move on ten seconds into them (auto-skip goes at once). A credits part ending
 * earlier leaves room for a scene after it (She-Hulk E2's animated credits end 198 s before its
 * end), which plays first; Skip Credits only jumps past the credits.
 *
 * A credits part in the extended part of the window (further than CLASSIC_CREDITS_TAIL before the
 * end) is only closing when no story dialogue is still to come: the player checks the subtitles
 * with `storyAfterCues` (skipStory.ts). An episode whose ending song is followed by a post-credits
 * scene (Re:ZERO S3) must not move on at the song.
 */
export const CLOSING_CREDITS_TAIL = 120;
/** Within this of the end, a credits part is closing credits without further checking. */
export const CLASSIC_CREDITS_TAIL = 20;
export function closingCredits(seg: { type: string; end: number }, duration: number): boolean {
	return seg.type === 'credits' && duration > 0 && seg.end >= duration - CLOSING_CREDITS_TAIL;
}
