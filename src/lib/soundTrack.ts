/**
 * Reading a video's separate sound track (the HLS audio playlist Showbox's videos come with),
 * for auto-timing subtitles (subtitleSync.ts) and finding intros and credits (skipFinder.ts).
 * Its pieces are plain downloads anyone may read, so this works on a phone too.
 */
import { aacTrackOf, adtsOf } from './aacFrames';

/** First and last byte of a piece inside a bigger file; none when the piece is a file of its own. */
type Range = [number, number];

export type SoundTrack = {
	/** Address of the playlist's starting piece (the format details), if it has one. */
	init: string | null;
	initRange?: Range;
	pieces: { url: string; at: number; length: number; range?: Range }[];
	duration: number;
};

/** An address made whole (the relay's are relative to this page: /api/watch/relay?u=…). */
const whole = (url: string) => new URL(url, globalThis.location?.href).href;

export async function readSoundTrack(playlistUrl: string, signal?: AbortSignal): Promise<SoundTrack | null> {
	playlistUrl = whole(playlistUrl);
	const resp = await fetch(playlistUrl, { signal });
	if (!resp.ok) return null;
	const playlist = await resp.text();
	const map = playlist.match(/#EXT-X-MAP:([^\n]*)/)?.[1] ?? '';
	const init = map.match(/URI="([^"]+)"/)?.[1];
	/*
	 * ARTE's pieces are all parts of one big file, told apart by their byte ranges. Without them every
	 * piece asked for was the whole film's sound (about 90 MB), over and over.
	 */
	let rangeEnd = 0;
	const rangeOf = (text?: string): Range | undefined => {
		const [size, from] = (text ?? '').split('@').map((n) => parseInt(n, 10));
		if (!size) return undefined;
		const start = Number.isFinite(from) ? from : rangeEnd;
		rangeEnd = start + size;
		return [start, rangeEnd - 1];
	};
	const initRange = rangeOf(map.match(/BYTERANGE="([^"]+)"/)?.[1]);
	let range: Range | undefined;
	const pieces: SoundTrack['pieces'] = [];
	let at = 0;
	let length = 0;
	// (A YouTube copy opened part way: what's before that is only named, not there.)
	let gap = false;
	for (const line of playlist.split('\n').map((l) => l.trim())) {
		if (line.startsWith('#EXTINF:')) length = parseFloat(line.slice(8));
		else if (line.startsWith('#EXT-X-BYTERANGE:')) range = rangeOf(line.slice(17));
		else if (line === '#EXT-X-GAP') gap = true;
		else if (line && !line.startsWith('#')) {
			if (!Number.isFinite(length) || length <= 0) return null;
			if (!gap) pieces.push({ url: new URL(line, playlistUrl).href, at, length, ...(range ? { range } : {}) });
			at += length;
			length = 0;
			range = undefined;
			gap = false;
		}
	}
	return pieces.length ? { init: init ? new URL(init, playlistUrl).href : null, ...(initRange ? { initRange } : {}), pieces, duration: at } : null;
}

const initCache = new Map<string, Uint8Array<ArrayBuffer>>();

/**
 * One piece of the sound track, or an error. Three tries (1 s, then 3 s apart), and only a real
 * answer counts: a refusal or an error page used to be decoded as if it were sound, so what was
 * "heard" there was nothing, or noise in the wrong place, and still counted as heard. The Hunger
 * Games' word timing (2026-12-04) kept only 2 of its 10 stretches, and timed the whole film from
 * those two.
 */
async function pieceBytes(url: string, signal?: AbortSignal, range?: Range): Promise<Uint8Array<ArrayBuffer>> {
	let problem = '';
	// (Through this computer: the video's own pieces go before these, server/episodeDownloads.ts.)
	const headers: Record<string, string> = {
		...(range ? { Range: `bytes=${range[0]}-${range[1]}` } : {}),
		...(new URL(url, globalThis.location?.href).origin === globalThis.location?.origin ? { 'X-Needed-In': 'later' } : {})
	};
	for (let attempt = 0; attempt < 3; attempt++) {
		if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 1000 : 3000));
		if (signal?.aborted) break;
		try {
			// (A browser has six downloads at once from one server, and takes the video's own first.)
			const response = await fetch(url, { signal, headers, priority: 'low' });
			// (The whole file instead of the part asked for: hung up on, not downloaded.)
			if (range && response.status === 200 && Number(response.headers.get('content-length')) > range[1] - range[0] + 1) {
				await response.body?.cancel();
				problem = 'sent the whole file for one piece';
				break;
			}
			const bytes = new Uint8Array(await response.arrayBuffer());
			// An error page or message, not sound ("<" or "{" first). The address type isn't asked:
			// some sites send their pieces dressed as pictures or pages.
			const first = new TextDecoder().decode(bytes.subarray(0, 256)).trimStart();
			const page = /^<(?:[!?]|[a-z][\w:-]*(?:\s|\/?>))|^(?:\{\s*["}]|\[\s*[{"])/i.test(first);
			if (response.ok && bytes.length && !page) return bytes;
			problem = `answered ${response.status}${page ? ' with a page' : ''}`;
		} catch (error) {
			if (signal?.aborted) break;
			problem = String(error);
		}
	}
	throw new Error(signal?.aborted ? 'stopped' : `a sound piece didn't load (${problem})`);
}

let videoWaits: () => boolean = () => false;
/**
 * Whether the video playing on this page stands still for its own pieces (WatchPlayer says): no more
 * sound is asked for meanwhile. After a jump, a hundred pieces of sound for timing subtitles came
 * before the one the video was waiting for (2026-12-14).
 */
export function soundGivesWayTo(waits: () => boolean): () => void {
	videoWaits = waits;
	return () => {
		if (videoWaits === waits) videoWaits = () => false;
	};
}

export class SoundPieceError extends Error {
	constructor(readonly at: number, cause: unknown) {
		super(String(cause), { cause });
	}
}

export function soundCovers(sound: { expected: number; samples: Float32Array }, rate: number): boolean {
	return sound.expected > 0 && sound.samples.length > 0 &&
		Math.abs(sound.samples.length / rate - sound.expected) <= Math.max(0.12, sound.expected * 0.02);
}

/**
 * The sound from `from` to `to` seconds (whole pieces, so it may start a little earlier: `at`
 * says where), decoded by the browser at `rate` samples a second and made mono. `expected` is
 * how long the pieces say they are, to tell sound that decoded short. Throws when a piece won't
 * load (pieceBytes) rather than giving sound that isn't there.
 */
export async function soundBetween(
	track: SoundTrack,
	from: number,
	to: number,
	rate: number,
	signal?: AbortSignal
): Promise<{ at: number; samples: Float32Array; expected: number }> {
	const pieces = track.pieces.filter((p) => p.at + p.length > from && p.at < to);
	if (!pieces.length) return { at: from, samples: new Float32Array(0), expected: 0 };
	// Ten at a time: fifty at once ran Windows out of connection room (ERR_NO_BUFFER_SPACE),
	// and six made a whole episode take a minute.
	const parts: Uint8Array<ArrayBuffer>[] = new Array(pieces.length);
	let next = 0;
	const group = new AbortController();
	const groupSignal = signal ? AbortSignal.any([signal, group.signal]) : group.signal;
	try {
		await Promise.all(
			Array.from({ length: Math.min(10, pieces.length) }, async () => {
				while (next < pieces.length && !groupSignal.aborted) {
					if (videoWaits()) {
						await new Promise((resolve) => setTimeout(resolve, 300));
						continue;
					}
					const i = next++;
					try {
						parts[i] = await pieceBytes(pieces[i].url, groupSignal, pieces[i].range);
					} catch (error) {
						throw new SoundPieceError(pieces[i].at, error);
					}
				}
			})
		);
		groupSignal.throwIfAborted();
	} catch (error) {
		group.abort();
		throw error;
	}
	if (track.init) {
		let init = initCache.get(track.init);
		if (!init) {
			init = await pieceBytes(track.init, signal, track.initRange);
			initCache.set(track.init, init);
		}
		// Fragmented MP4 sound is rewrapped as plain AAC frames first (aacFrames.ts). Catalog's
		// browser engine (Electron 38) decoded Ice Age: The Meltdown's Showbox pieces 4% short
		// and smeared (6.21 s of sound from each 6.48 s piece), so everything heard drifted early
		// within each group of pieces: auto-timing put its subtitles 2 s early (2026-11-04). As
		// plain AAC the same piece decodes exactly (6.485 s, sample for sample as ffmpeg).
		const aac = aacTrackOf(init);
		const frames = aac ? parts.map((p) => adtsOf(aac, p)) : [];
		if (aac && frames.every(Boolean)) {
			parts.splice(0, parts.length, ...(frames as Uint8Array<ArrayBuffer>[]));
		} else parts.unshift(init);
	}
	const bytes = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
	let offset = 0;
	for (const b of parts) {
		bytes.set(b, offset);
		offset += b.length;
	}
	const sound = await new OfflineAudioContext(1, rate, rate).decodeAudioData(bytes.buffer);
	const mono = new Float32Array(sound.length);
	for (let c = 0; c < sound.numberOfChannels; c++) {
		const channel = sound.getChannelData(c);
		for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / sound.numberOfChannels;
	}
	return { at: pieces[0].at, samples: mono, expected: pieces.reduce((sum, p) => sum + p.length, 0) };
}

/**
 * From a video's main playlist, the sound track in `language` (or the default one), the stereo
 * one where there's a choice: it's a quarter of the size of 5.1. Never a Dolby (AC-3/E-AC-3)
 * one: the browser can't decode those itself (Delicious in Dungeon's playlist has both kinds).
 */
export async function soundTrackIn(masterUrl: string, language: string, signal?: AbortSignal, rendition?: string): Promise<string | null> {
	masterUrl = whole(masterUrl);
	const resp = await fetch(masterUrl, { signal });
	if (!resp.ok) return null;
	const master = await resp.text();
	// Which audio groups the Dolby versions of the video use.
	const dolby = new Set(
		[...master.matchAll(/#EXT-X-STREAM-INF:[^\n]*/g)]
			.map((m) => m[0])
			.filter((line) => /CODECS="[^"]*\b(ec-3|ac-3)\b/i.test(line))
			.map((line) => line.match(/AUDIO="([^"]*)"/)?.[1] ?? '')
	);
	const tracks = [...master.matchAll(/#EXT-X-MEDIA:([^\n]*TYPE=AUDIO[^\n]*)/g)].map((m) => {
		const attr = (name: string) => m[1].match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? '';
		return { lang: attr('LANGUAGE'), uri: attr('URI'), channels: attr('CHANNELS'), group: attr('GROUP-ID'), isDefault: /DEFAULT=YES/.test(m[1]) };
	}).filter((t) => t.uri && !dolby.has(t.group) && !/ec-?3|ac-?3/i.test(t.group));
	const selected = rendition && tracks.find((t) => new URL(t.uri, masterUrl).href === rendition);
	if (selected) return rendition;
	const same = tracks.filter((t) => (language ? t.lang === language : t.isDefault));
	const pick = same.find((t) => t.channels === '2') ?? same[0] ?? tracks.find((t) => t.isDefault) ?? tracks[0];
	return pick ? new URL(pick.uri, masterUrl).href : null;
}
