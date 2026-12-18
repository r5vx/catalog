/**
 * The small tricks two providers play with a playlist or a video piece.
 *
 * HydraHD's /plp/ playlists are ordinary HLS, but every address in them drops the master's
 * `?token=` (its own player stamps it on each request), and its pieces are a JPEG picture
 * followed by MPEG-TS. FlixCloud base64-encodes its playlists after XOR with a key the page
 * makes, and some of its pieces have a WebP/PNG header (and maybe an XOR layer) in front of
 * the encrypted media. Both are handled here so the relay and the "can it be opened?" check
 * treat them the same way.
 */

const FLIXCLOUD_SEGMENT_XOR = [157, 42, 241, 71, 179, 142, 92, 112, 166, 25, 228, 59, 216, 98, 15, 197];

/** The token (and cast_token) a playlist's addresses inherit from the playlist that listed them. */
export function inheritPlaylistToken(child: URL, parent: URL): URL {
	if (child.origin !== parent.origin) return child;
	for (const name of ['token', 'cast_token']) {
		const value = parent.searchParams.get(name);
		if (!value) continue;
		child.searchParams.delete(name);
		child.searchParams.set(name, value);
	}
	return child;
}

/** HydraHD /staticp/ pieces: how many bytes of JPEG picture stand in front of the video. */
export function hydrahdPhotoBytes(rawUrl: string): number {
	const m = /\/staticp\/([0-9a-f]{32})\/[0-9a-f]{32}\/[A-Za-z0-9_-]{22}-([0-9a-f]{1,10})\.jpg(?:$|\?|#)/.exec(rawUrl);
	if (!m) return 0;
	const cut = parseInt(m[2], 16) - parseInt(m[1].slice(0, 7), 16);
	return cut > 0 && cut < 50_000_000 ? cut : 0;
}

/** Drop HydraHD's picture prefix, if this piece has one. */
export function stripHydrahdPhoto(bytes: Uint8Array, rawUrl: string): Uint8Array {
	const cut = hydrahdPhotoBytes(rawUrl);
	if (!cut || bytes.length <= cut) return bytes;
	// Only a real JPEG is a picture prefix. Anything else is handed on untouched.
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
	return bytes.subarray(cut);
}

/** FlixCloud playlists: base64 text, XOR with the page's key (window.__pk). */
export function decodeFlixcloudPlaylist(body: string, keyBase64: string): string | null {
	try {
		const key = Buffer.from(keyBase64, 'base64');
		if (!key.length) return null;
		const raw = Buffer.from(body.trim(), 'base64');
		if (!raw.length) return null;
		const text = Buffer.alloc(raw.length);
		for (let i = 0; i < raw.length; i++) text[i] = raw[i] ^ key[i % key.length];
		const value = text.toString('utf8');
		return value.trimStart().startsWith('#EXTM3U') ? value : null;
	} catch {
		return null;
	}
}

/**
 * FlixCloud pieces are normally AES-128 ciphertext. Some come wrapped as a WebP or PNG
 * file: the picture header is dropped and, when the payload doesn't already begin with
 * MPEG-TS sync (0x47), XORed with FlixCloud's fixed 16-byte key. This mirrors the
 * provider's own patched hls.js loader.
 */
export function stripFlixcloudSegment(bytes: Uint8Array, rawUrl: string): Uint8Array {
	const normalized = rawUrl.toLowerCase();
	if (!normalized.includes('.webp') && !normalized.includes('.png')) return bytes;
	let payload: Uint8Array | null = null;
	let needsXor = false;
	if (
		bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
		bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
	) {
		payload = bytes.subarray(12);
		needsXor = !(bytes.length >= 13 && bytes[12] === 0x47);
	} else if (
		bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
		bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
	) {
		payload = bytes.subarray(8);
		needsXor = !(bytes.length >= 9 && bytes[8] === 0x47);
	}
	if (!payload) return bytes;
	if (!needsXor) return payload;
	const out = new Uint8Array(payload.length);
	for (let i = 0; i < payload.length; i++) out[i] = payload[i] ^ FLIXCLOUD_SEGMENT_XOR[i & 15];
	return out;
}
