const NAMES = [2160, 1440, 1080, 720, 480, 360, 240, 144];

/**
 * What a picture's size is called: "1080p". A wide film is stored without its black bars, so its height
 * alone says too little: 1920 × 800 is a 1080p copy, and "800p" looked like less (Wildwood, 2026-12-14).
 * So it goes by the height the same width has at 16:9.
 *
 * Without a width, the heights wide films come in are told by themselves.
 */
export function qualityName(height: number, width = 0): string {
	if (!height) return '';
	const usual = width ? Math.max(height, (width * 9) / 16) : height >= 1590 ? 2160 : height >= 780 && height <= 830 ? 1080 : height >= 525 && height <= 550 ? 720 : height;
	// (A little under still counts: 1040 is 1080p.)
	return `${NAMES.find((name) => usual >= name * 0.94) ?? height}p`;
}
