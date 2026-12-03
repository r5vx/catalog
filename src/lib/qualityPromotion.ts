export const PROMOTION_DURATION_SLOP = 1.5;
export const PROMOTION_BUFFER_SECONDS = 10;

export function bufferedThrough(video: HTMLVideoElement, time: number): number {
	for (let i = 0; i < video.buffered.length; i++) {
		if (video.buffered.start(i) <= time && video.buffered.end(i) >= time) return video.buffered.end(i) - time;
	}
	return 0;
}

/** A second decoder is only a candidate; the caller keeps the first one until commit. */
export async function promoteBufferedVideo(
	current: HTMLVideoElement,
	next: HTMLVideoElement,
	sameAudio: () => boolean,
	currentStillValid: () => boolean,
	commit: () => void,
	timeout = 12_000
): Promise<boolean> {
	if (!next.requestVideoFrameCallback) return false;
	const end = performance.now() + timeout;
	const usable = () => {
		if (performance.now() >= end || !currentStillValid() || current.paused || current.seeking || current.readyState < 3 || next.error) return false;
		return true;
	};
	const matches = () => Number.isFinite(current.duration) && Number.isFinite(next.duration) &&
		Math.abs(current.duration - next.duration) <= PROMOTION_DURATION_SLOP && sameAudio();
	while (usable()) {
		if (next.readyState >= 1 && !matches()) return false;
		const target = current.currentTime + 0.075 * current.playbackRate;
		if (matches() && bufferedThrough(next, target) >= PROMOTION_BUFFER_SECONDS) {
			next.playbackRate = current.playbackRate;
			next.currentTime = target;
			const frame = new Promise<boolean>((resolve) => {
				const id = next.requestVideoFrameCallback((_now, frame) => {
					clearTimeout(timer);
					resolve(frame.mediaTime >= target - 0.25);
				});
				const timer = setTimeout(() => { next.cancelVideoFrameCallback(id); resolve(false); }, 750);
			});
			const played = next.play().then(() => true, () => false);
			if (!await frame || !await Promise.race([played, new Promise<false>((resolve) => setTimeout(() => resolve(false), 250))])) return false;
			return new Promise<boolean>((resolve) => {
				const id = requestAnimationFrame(() => {
					clearTimeout(timer);
					if (!usable() || !matches() || next.paused || next.seeking || next.readyState < 3 ||
						Math.abs(next.currentTime - current.currentTime) > 0.25 ||
						bufferedThrough(next, current.currentTime) < PROMOTION_BUFFER_SECONDS) {
						resolve(false);
						return;
					}
					commit();
					resolve(true);
				});
				const timer = setTimeout(() => { cancelAnimationFrame(id); resolve(false); }, 300);
			});
		}
		await new Promise((resolve) => setTimeout(resolve, 75));
	}
	return false;
}
