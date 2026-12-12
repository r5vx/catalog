import { fitFrom, type Fit } from './pictureFit';

/**
 * The picture behind the pages (Settings → Personalization → Background). Kept on this computer
 * only: it's in the settings, which are never exported or shared.
 */
export type Background = {
	/** Its "/media/…" address (uploaded like a note's pictures). */
	image: string;
	/** How far it fades toward the theme's own background color, 0–90 (%). */
	dim: number;
	/** How blurred, 0–20 (px). */
	blur: number;
	/** Which part of it shows, and how zoomed (src/lib/pictureFit.ts). */
	fit: Fit;
};

export const DEFAULT_DIM = 55;
export const MAX_DIM = 90;
export const MAX_BLUR = 20;

/** Only pictures Catalog stored itself. */
export const isOwnPicture = (url: string) => /^\/media\/[\w.-]+$/.test(url);

/** A moving background: a video (GIFs and animated WebP move by themselves as pictures). */
export const isVideoBackground = (url: string | null | undefined) => /\.(mp4|webm)$/i.test(url ?? '');

/** The first moment of a background video as a picture, for the thumbnail and Move & zoom. '' if it can't be read. */
export async function videoStill(url: string): Promise<string> {
	const video = document.createElement('video');
	video.muted = true;
	video.preload = 'auto';
	video.src = url;
	try {
		await new Promise<void>((resolve, reject) => {
			video.addEventListener('loadeddata', () => resolve(), { once: true });
			video.addEventListener('error', () => reject(new Error('unreadable')), { once: true });
		});
		video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
		await new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
		const canvas = document.createElement('canvas');
		const scale = Math.min(1, 1280 / Math.max(video.videoWidth, 1));
		canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
		canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
		canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
		return canvas.toDataURL('image/jpeg', 0.85);
	} catch {
		return '';
	} finally {
		video.removeAttribute('src');
		video.load();
	}
}

/** A whole number from 0 to `max`; `fallback` when it isn't a number. */
export const clampTo = (value: unknown, max: number, fallback: number) => {
	const n = Math.round(Number(value));
	return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : fallback;
};

/** The saved settings as a background, or null when there's none. */
export function backgroundFrom(settings: { backgroundImage?: string; backgroundDim?: string; backgroundBlur?: string; backgroundFit?: string }): Background | null {
	const image = settings.backgroundImage ?? '';
	if (!isOwnPicture(image)) return null;
	return {
		image,
		dim: clampTo(settings.backgroundDim ?? DEFAULT_DIM, MAX_DIM, DEFAULT_DIM),
		blur: clampTo(settings.backgroundBlur ?? 0, MAX_BLUR, 0),
		fit: fitFrom(settings.backgroundFit ?? null)
	};
}
