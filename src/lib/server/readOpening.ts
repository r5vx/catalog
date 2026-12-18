import { whatWillPlay } from './playlistChoice';
import { decodeFlixcloudPlaylist, hydrahdPhotoBytes, inheritPlaylistToken, stripFlixcloudSegment, stripHydrahdPhoto } from './sourceTransforms';

const decoder = new TextDecoder();
const htmlStart = /^\s*<(?:!doctype\s+html\b|!--|(?:html|head|body|meta|title|script|iframe|div|form|link|style)\b)/i;

export const openingLength = 512;
export const isWebPage = (bytes: Uint8Array): boolean =>
	htmlStart.test(decoder.decode(bytes.subarray(0, openingLength)));

async function fetchOpening(url: URL, headers: HeadersInit, signal: AbortSignal, length: number, onRefusal?: () => void) {
	if (url.protocol !== 'https:' || signal.aborted) return null;
	const response = await fetch(url.href, { headers, signal });
	if (response.status === 401 || response.status === 403) onRefusal?.();
	if (!response.ok || !response.body || response.headers.get('cf-mitigated') === 'challenge') {
		await response.body?.cancel();
		return null;
	}
	const reader = response.body.getReader();
	try {
		const { value } = await readOpening(() => reader.read(), length);
		return value?.length ? { base: response.url || url.href, bytes: value } : null;
	} finally {
		await reader.cancel();
	}
}

/**
 * A playlist seen in a player can still return HTTP 403 to Catalog's relay.
 * `options` lets the caller say that this provider's playlists/pieces need the
 * HydraHD token/photo handling or FlixCloud's page key.
 */
export async function readablePlaylist(
	url: string,
	headers: HeadersInit,
	signal: AbortSignal,
	onMediaRefusal?: () => void,
	options?: { hydrahd?: boolean; flixcloudKey?: string }
): Promise<boolean> {
	const stop = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
	const child = (address: string, base: string) => {
		const next = new URL(address, base);
		return options?.hydrahd ? inheritPlaylistToken(next, new URL(base)) : next;
	};
	async function playlist(address: URL) {
		const opening = await fetchOpening(address, headers, stop, 8192);
		if (!opening) return null;
		let list = decoder.decode(opening.bytes).trimStart();
		if (!/^#EXTM3U(?:\r?\n|$)/.test(list) && options?.flixcloudKey) {
			list = decodeFlixcloudPlaylist(list, options.flixcloudKey)?.trimStart() ?? list;
		}
		return /^#EXTM3U(?:\r?\n|$)/.test(list) ? { list, base: opening.base } : null;
	}
	try {
		let media = await playlist(new URL(url));
		if (!media) return false;
		// A player can serve a master but refuse its variants or video pieces.
		// Follow just one level, choosing the same picture as the movie preload.
		const variant = whatWillPlay(media.list, {}, 1080);
		if (variant) {
			media = await playlist(child(variant.picture, media.base));
			if (!media) return false;
		}
		const lines = media.list.split('\n').map(line => line.trim());
		const duration = lines.findIndex(line => line.startsWith('#EXTINF:'));
		if (duration < 0) return false;
		const first = lines.slice(duration + 1).find(line => line && !line.startsWith('#'));
		if (!first) return false;
		const firstUrl = child(first, media.base);
		// HydraHD's JPEG prefix is tens or hundreds of KB: read past it to see the video itself.
		const prefix = options?.hydrahd ? hydrahdPhotoBytes(firstUrl.href) : 0;
		const video = await fetchOpening(firstUrl, headers, stop, prefix ? prefix + 2048 : openingLength, onMediaRefusal);
		if (!video || video.bytes.length < openingLength || isWebPage(video.bytes)) return false;
		let bytes: Uint8Array = video.bytes;
		if (prefix) bytes = stripHydrahdPhoto(bytes, firstUrl.href);
		if (options?.flixcloudKey) bytes = stripFlixcloudSegment(bytes, firstUrl.href);
		bytes = bytes.subarray(0, openingLength);
		const start = decoder.decode(bytes).trimStart();
		if (/^(?:#EXTM3U|\{\s*"|<\?xml|<Error\b)/i.test(start)) return false;
		// HTTP 200 can also be a padded text error or a placeholder image.
		// MPEG-TS has sync bytes 188 bytes apart, sometimes after ID3 metadata.
		if (bytes.length >= 377 && bytes.subarray(0, bytes.length - 376).some((byte, i) =>
			byte === 0x47 && bytes[i + 188] === 0x47 && bytes[i + 376] === 0x47)) return true;
		if (/^(styp|ftyp|moof|sidx|emsg|prft|mdat|free)$/.test(decoder.decode(bytes.subarray(4, 8)))) return true;
		// Full-segment encryption hides the container signature.
		return lines.slice(0, duration).some(line => /^#EXT-X-KEY:.*METHOD=AES-128\b/.test(line)) &&
			bytes.some(byte => byte > 126) && bytes.some(byte => byte < 32);
	} catch {
		return false;
	}
}

/** A successful GET may serve an HTML player or a placeholder instead of an MP4. */
export async function readableMp4(url: string, headers: HeadersInit, signal = AbortSignal.timeout(8000)): Promise<boolean> {
	try {
		const opening = await fetchOpening(new URL(url), headers, signal, openingLength);
		return !!opening && opening.bytes.length >= openingLength && !isWebPage(opening.bytes)
			&& decoder.decode(opening.bytes.subarray(4, 8)) === 'ftyp';
	} catch {
		return false;
	}
}

export async function readOpening(
	read: () => Promise<ReadableStreamReadResult<Uint8Array>>,
	length: number,
	first?: ReadableStreamReadResult<Uint8Array>
): Promise<ReadableStreamReadResult<Uint8Array>> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	let next = first ?? await read();
	for (;;) {
		if (next.value?.length) {
			chunks.push(next.value);
			size += next.value.length;
		}
		if (next.done || size >= length) break;
		next = await read();
	}
	return size ? { done: false, value: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks) } : { done: true, value: undefined };
}
