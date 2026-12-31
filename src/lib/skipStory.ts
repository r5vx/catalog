/**
 * Whether the story carries on over an intro or ending song (`storyDuringCues`), or after an
 * ending song that falls in the closing credits window but is followed by the episode's
 * post-credits scene (`storyAfterCues`), judged from its subtitles.
 * Shared by the player (WatchPlayer.svelte) and tests so the "preview dialogue after the
 * credits" false positive stays fixed: dialogue that only appears late in a segment (a next
 * episode preview inside a database's overlong credits span) is not the story running under
 * the credits. A real mixed ending (Re:Zero S2E16) has talking spread through the song, and
 * the database's own `mixed` mark still wins before this check.
 */
import { plainSubText } from './subtitleFormats.ts';
import { CLASSIC_CREDITS_TAIL } from './skipMerge.ts';

export type StoryCue = { start: number; end: number; text: string; song?: boolean };

/** Spoken dialogue that counts as story, not songs/signs/sounds: the same lines `storyDuringCues` judges. */
function storyWords(cue: StoryCue): string {
	const words = plainSubText(cue.text).trim();
	if (!words || /♪|♫|^#|#$/.test(words) || /^[([][^)\]]*[)\]]$/s.test(words)) return '';
	return words;
}

export function storyDuringCues(
	cues: StoryCue[],
	seg: { type: 'intro' | 'recap' | 'credits'; start: number; end: number; mixed?: boolean },
	subTimeAt: (videoTime: number) => number
): boolean {
	if (seg.mixed) return true;
	if (seg.type === 'recap' || !cues.length) return false;
	const from = subTimeAt(seg.start + 3);
	const to = subTimeAt(seg.end - 3);
	// Talking only in the last stretch (where a next-episode preview or post-credits scene sits)
	// is not story over the song. Requiring one line in the first three fifths keeps a real
	// mixed ending marked while stopping an overlong credits span from blocking auto-skip.
	const earlyUntil = subTimeAt(seg.start + (seg.end - seg.start) * 0.6);
	let talking = 0;
	let early = false;
	for (const cue of cues) {
		if (cue.song || cue.start < from || cue.start > to || !storyWords(cue)) continue;
		talking++;
		if (cue.start <= earlyUntil) early = true;
	}
	return talking >= 3 && early;
}

/**
 * Whether the story is still being told in the last half-minute of the episode after `seg` (a
 * credits part in the extended closing window, skipMerge.ts). The ending song of an episode with
 * a post-credits scene ends before the scene (Re:ZERO S3: the song ends 27–97 s before the end,
 * then the epilogue's dialogue runs almost to the end), so such a song is not closing credits:
 * Skip Credits jumps past it and the scene plays. A release that puts an extra skit then a
 * production credit roll after the song (Bleach on KickAssAnime: dialogue to 1461 s, roll to
 * 1516 s) has no dialogue in its last 30 s, so the song stays closing credits.
 *
 * Parts that already end within CLASSIC_CREDITS_TAIL are closing credits as before (their short
 * preview is skipped with the song). With no subtitles loaded there is nothing to go by and the
 * closing window stands.
 */
export const CLOSING_STORY_TAIL = 30;
export function storyAfterCues(
	cues: StoryCue[],
	seg: { type: 'intro' | 'recap' | 'credits'; start: number; end: number },
	duration: number,
	subTimeAt: (videoTime: number) => number,
	tail = CLOSING_STORY_TAIL
): boolean {
	if (seg.type !== 'credits' || !(duration > 0) || duration - seg.end <= CLASSIC_CREDITS_TAIL) return false;
	const from = subTimeAt(Math.max(seg.end - 1, duration - tail));
	const to = subTimeAt(duration + 1);
	for (const cue of cues) {
		if (cue.song || cue.start < from || cue.start > to || !storyWords(cue)) continue;
		return true;
	}
	return false;
}
