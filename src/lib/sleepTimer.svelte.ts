/**
 * The player's sleep timer (its settings menu): pause in so many minutes, or when this episode ends.
 *
 * Kept here rather than in the player, so it goes on when the next title is opened. It counts real
 * time (a computer that slept, or a window in the background whose clock ran slow, still pauses when
 * it should), whether or not the video is paused meanwhile. With no player open when the time comes,
 * it only turns off. Nothing is saved: it's for tonight.
 *
 * Watching together, one person's timer would pause everyone, so the player turns it off once somebody else is in the room.
 */
export const SLEEP_MINUTES = [15, 30, 45, 60, 90] as const;
/** The last seconds, when the player says it's about to pause. */
const WARNING = 30;

export const sleepTimer = $state({
	/** The minutes picked, or 0. */
	minutes: 0,
	/** Pause when the episode (or film) being played ends. */
	atEnd: false,
	/** Whole seconds to go; 0 when it's off. */
	left: 0
});

let until = 0;
let clock: ReturnType<typeof setInterval> | undefined;
let pausePlayer: (() => void) | null = null;

export const sleepSoon = () => sleepTimer.minutes > 0 && sleepTimer.left <= WARNING;

/** Off, minutes from now, or "end". Picking the one that's on starts it again. */
export function setSleep(choice: number | 'end'): void {
	clearInterval(clock);
	sleepTimer.atEnd = choice === 'end';
	sleepTimer.minutes = choice === 'end' ? 0 : choice;
	sleepTimer.left = sleepTimer.minutes * 60;
	until = sleepTimer.minutes ? Date.now() + sleepTimer.minutes * 60_000 : 0;
	if (until) clock = setInterval(count, 1000);
}

function count(): void {
	sleepTimer.left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
	if (sleepTimer.left > 0) return;
	setSleep(0);
	pausePlayer?.();
}

/** The player that's open. What it returns is called as it closes: "end of this episode" goes with it. */
export function sleepingPlayer(pause: () => void): () => void {
	pausePlayer = pause;
	return () => {
		if (pausePlayer !== pause) return;
		pausePlayer = null;
		if (sleepTimer.atEnd) setSleep(0);
	};
}
