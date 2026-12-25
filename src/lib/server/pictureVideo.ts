/**
 * Live TV's video pieces come disguised as pictures (sources/daddylive.ts, 2026-10-24): each is a
 * real PNG on TikTok's servers, and its pixels, once decoded, spell "TIKTIKPX", a 4-byte length,
 * then a gzip file holding 6 seconds of MPEG-TS video. Some sites (OnDemand, 2026-12-20) put a
 * cover-image header above the payload, so the marker is not at pixel zero. The site's own player
 * unwraps them; the relay does it here, so every player (computer, phone, TV) gets plain video.
 *
 * OnDemand's pieces also come as a tiny 1x1 PNG cover followed straight away by MPEG-TS packets
 * (with the PNG's IEND after them), so a picture with no marker is checked for TS packets right
 * after its chunks too.
 *
 * PNG decoding, as the format describes it: the IDAT chunks joined and inflated, then each row
 * un-filtered (None, Sub, Up, Average, Paeth) against the row above.
 *
 * Soccer replays (sources/replays.ts, soccerfull) hide theirs more simply: a 1×1 picture, and the
 * MPEG-TS video straight after its end (IEND).
 */
import { gunzipSync, inflateSync } from 'node:zlib';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MARK = Buffer.from('TIKTIKPX');
/** Bytes per pixel for each 8-bit colour type (grey, RGB, grey+alpha, RGBA). */
const BYTES: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

export const isPicture = (bytes: Uint8Array) => bytes.length > 8 && PNG.equals(Buffer.from(bytes.subarray(0, 8)));

/** Whole 188-byte MPEG-TS packets starting at the first sync run near `start`. */
function tsAfter(picture: Buffer, start: number, within = 4096): Buffer | null {
	const stop = Math.min(picture.length - 3 * 188 - 1, start + within);
	for (let at = Math.max(0, start); at <= stop; at++) {
		if (picture[at] === 0x47 && picture[at + 188] === 0x47 && picture[at + 376] === 0x47 && picture[at + 564] === 0x47) {
			const length = Math.floor((picture.length - at) / 188) * 188;
			return length > 0 ? picture.subarray(at, at + length) : null;
		}
	}
	return null;
}

/** The video inside a disguised picture, or null if it isn't one. */
export function videoFromPicture(picture: Buffer): Buffer | null {
	try {
		if (!isPicture(picture)) return null;
		const width = picture.readUInt32BE(16);
		const height = picture.readUInt32BE(20);
		const depth = picture[24];
		const perPixel = BYTES[picture[25]];
		if (depth !== 8 || !perPixel) return null;

		const data: Buffer[] = [];
		let chunksEnd = 8;
		let iendEnd = -1;
		for (let at = 8; at + 12 <= picture.length; ) {
			const length = picture.readUInt32BE(at);
			const type = picture.toString('latin1', at + 4, at + 8);
			const end = at + 12 + length;
			if (end > picture.length) break;
			if (type === 'IDAT') data.push(picture.subarray(at + 8, at + 8 + length));
			if (type === 'IEND') {
				iendEnd = end;
				chunksEnd = end;
				break;
			}
			chunksEnd = end;
			at = end;
		}
		// Video after the picture's end (MPEG-TS starts with 0x47 every 188 bytes).
		if (iendEnd > 0) {
			const after = tsAfter(picture, iendEnd, 0);
			if (after) return after;
		}

		try {
			const raw = inflateSync(Buffer.concat(data));
			const stride = width * perPixel;
			const pixels = Buffer.alloc(height * stride);
			for (let y = 0; y < height; y++) {
				const filter = raw[y * (stride + 1)];
				const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
				const at = y * stride;
				for (let x = 0; x < stride; x++) {
					const left = x >= perPixel ? pixels[at + x - perPixel] : 0;
					const up = y ? pixels[at - stride + x] : 0;
					const upLeft = y && x >= perPixel ? pixels[at - stride + x - perPixel] : 0;
					let value = row[x];
					if (filter === 1) value += left;
					else if (filter === 2) value += up;
					else if (filter === 3) value += (left + up) >> 1;
					else if (filter === 4) {
						const guess = left + up - upLeft;
						const toLeft = Math.abs(guess - left);
						const toUp = Math.abs(guess - up);
						const toUpLeft = Math.abs(guess - upLeft);
						value += toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
					}
					pixels[at + x] = value & 255;
				}
			}
			const markAt = pixels.indexOf(MARK);
			if (markAt >= 0 && markAt + 12 <= pixels.length) {
				const size = pixels.readUInt32BE(markAt + 8);
				if (size > 0 && markAt + 12 + size <= pixels.length) return gunzipSync(pixels.subarray(markAt + 12, markAt + 12 + size));
			}
		} catch {}

		// A tiny cover PNG followed straight away by MPEG-TS packets (OnDemand's live pieces).
		return tsAfter(picture, chunksEnd);
	} catch {
		return null;
	}
}
