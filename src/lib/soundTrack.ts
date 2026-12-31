/**
 * Reading a video's separate sound track (the HLS audio playlist Showbox's videos come with),
 * for auto-timing subtitles (subtitleSync.ts) and finding intros and credits (skipFinder.ts).
 * Its pieces are plain downloads anyone may read, so this works on a phone too.
 */
import { aacTrackOf, adtsOf } from './aacFrames';
import { monoBuffer } from './audioChannels';
import { languageFromLabel, languageNameOf } from './i18n/languages';
import { tsStart, TsReader } from './liveCaptionTiming';

/** First and last byte of a piece inside a bigger file; none when the piece is a file of its own. */
type Range = [number, number];
type SoundKey = { uri: string; iv: Uint8Array<ArrayBuffer> };

export type SoundTrack = {
	/** Address of the playlist's starting piece (the format details), if it has one. */
	init: string | null;
	initRange?: Range;
	pieces: { url: string; at: number; length: number; range?: Range; key?: SoundKey }[];
	duration: number;
};

const attrsOf = (text: string) => {
	const found: Record<string, string> = {};
	for (const m of text.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) found[m[1]] = m[2].replace(/^"|"$/g, '');
	return found;
};

const sequenceIv = (sequence: number): Uint8Array<ArrayBuffer> => {
	const iv = new Uint8Array(16);
	let n = Math.max(0, Math.floor(sequence));
	for (let i = 15; i >= 0 && n > 0; i--) {
		iv[i] = n % 256;
		n = Math.floor(n / 256);
	}
	return iv;
};

/** An explicit IV ("0x…") padded on the left to 16 bytes, else the segment's sequence number. */
const ivOf = (hex: string | undefined, sequence: number): Uint8Array<ArrayBuffer> => {
	if (!hex) return sequenceIv(sequence);
	const digits = hex.replace(/^0x/i, '');
	if (!/^[0-9a-f]{1,32}$/i.test(digits)) return sequenceIv(sequence);
	const padded = digits.padStart(32, '0');
	const iv = new Uint8Array(16);
	for (let i = 0; i < 16; i++) iv[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
	return iv;
};

/** An address made whole (the relay's are relative to this page: /api/watch/relay?u=…). */
const whole = (url: string) => new URL(url, globalThis.location?.href).href;

export async function readSoundTrack(playlistUrl: string, signal?: AbortSignal): Promise<SoundTrack | null> {
	playlistUrl = whole(playlistUrl);
	// Same guard as the other playlist readers: a video file or HTML page is never read as a playlist.
	const playlist = await playlistText(playlistUrl, signal);
	if (!playlist) return null;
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
	// Pluto TV (and other AES-128 HLS) encrypt their TS pieces; the key changes per playlist.
	let key: { uri: string; iv?: string } | undefined;
	let sequence = 0;
	for (const line of playlist.split('\n').map((l) => l.trim())) {
		if (line.startsWith('#EXTINF:')) length = parseFloat(line.slice(8));
		else if (line.startsWith('#EXT-X-BYTERANGE:')) range = rangeOf(line.slice(17));
		else if (line === '#EXT-X-GAP') gap = true;
		else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) sequence = Number(line.slice(line.indexOf(':') + 1)) || 0;
		else if (line.startsWith('#EXT-X-KEY:')) {
			const attr = attrsOf(line.slice(11));
			if (attr.METHOD === 'NONE' || !attr.METHOD) key = undefined;
			// SAMPLE-AES (FairPlay, Widevine) can't be decrypted here: let the player's own
			// decrypted downloads be heard instead.
			else if (attr.METHOD !== 'AES-128' || !attr.URI) return null;
			else key = { uri: new URL(attr.URI, playlistUrl).href, ...(attr.IV ? { iv: attr.IV } : {}) };
		} else if (line && !line.startsWith('#')) {
			if (!Number.isFinite(length) || length <= 0) return null;
			const seq = sequence++;
			if (!gap) {
				const pieceKey = key ? { uri: key.uri, iv: ivOf(key.iv, seq) } : undefined;
				pieces.push({ url: new URL(line, playlistUrl).href, at, length, ...(range ? { range } : {}), ...(pieceKey ? { key: pieceKey } : {}) });
			}
			at += length;
			length = 0;
			range = undefined;
			gap = false;
		}
	}
	// (An encrypted init section isn't decrypted here; the player's decrypted pieces are used.)
	if (init && /#EXT-X-KEY:(?![^\n]*METHOD=NONE)/.test(playlist)) return null;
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
	let ownServer = false;
	try {
		ownServer = Boolean(globalThis.location) && new URL(url, globalThis.location.href).origin === globalThis.location.origin;
	} catch {}
	const headers: Record<string, string> = {
		...(range ? { Range: `bytes=${range[0]}-${range[1]}` } : {}),
		...(ownServer ? { 'X-Needed-In': 'later' } : {})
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

/** Decoded AES-128 keys, by their playlist URI (one key can cover many pieces). */
const keyCache = new Map<string, Promise<CryptoKey>>();
function importedTrackKey(uri: string, signal?: AbortSignal): Promise<CryptoKey> {
	const cached = keyCache.get(uri);
	if (cached) return cached;
	const work = (async () => {
		const response = await fetch(uri, { signal, priority: 'low' });
		if (!response.ok) throw new Error('aes-key-fetch');
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.length !== 16) throw new Error('aes-key-length');
		const subtle = globalThis.crypto?.subtle;
		if (!subtle) throw new Error('aes-unavailable');
		return subtle.importKey('raw', bytes, { name: 'AES-CBC' }, false, ['decrypt']);
	})();
	keyCache.set(uri, work);
	work.catch(() => { if (keyCache.get(uri) === work) keyCache.delete(uri); });
	return work;
}

async function decryptPiece(key: SoundKey, bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
	const imported = await importedTrackKey(key.uri, signal);
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) throw new Error('aes-unavailable');
	const plain = await subtle.decrypt({ name: 'AES-CBC', iv: key.iv }, imported, bytes);
	return new Uint8Array(plain);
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
						let bytes = await pieceBytes(pieces[i].url, groupSignal, pieces[i].range);
						if (pieces[i].key) bytes = await decryptPiece(pieces[i].key!, bytes, groupSignal);
						parts[i] = bytes;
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
	if (!track.init) {
		// MPEG-TS sound tracks (Pluto TV, and a few others): pull the ADTS AAC out of the
		// transport stream, carrying a PES over a piece boundary into the next one.
		const starts = parts.map((part) => tsStart(part));
		if (starts.every((start) => start >= 0)) {
			const reader = new TsReader(false);
			const frames: Uint8Array<ArrayBuffer>[] = [];
			for (let i = 0; i < parts.length; i++) {
				const read = reader.read(starts[i] ? parts[i].subarray(starts[i]) : parts[i]);
				if (read.sound?.adts.length) frames.push(read.sound.adts as Uint8Array<ArrayBuffer>);
			}
			if (frames.length) parts.splice(0, parts.length, ...frames);
		}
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
	return { at: pieces[0].at, samples: monoBuffer(sound), expected: pieces.reduce((sum, p) => sum + p.length, 0) };
}

/**
 * A playlist's text, or null when the address answers with something else (a plain video file, a
 * page): a copy whose stream is one MP4 used to have the whole file read as text. Stops reading
 * as soon as the first bytes aren't an M3U playlist, and never reads more than 16 MB.
 */
async function playlistText(url: string, signal?: AbortSignal): Promise<string | null> {
	const resp = await fetch(url, { signal }).catch((error) => {
		if (signal?.aborted) throw error;
		return null;
	});
	if (!resp?.ok) return null;
	const type = (resp.headers.get('content-type') ?? '').toLowerCase();
	// Audio playlists are often served as audio/mpegurl (or x-mpegurl): only real media is refused.
	if ((/^(?:video|audio)\//.test(type) && !/mpegurl/i.test(type)) || (Number(resp.headers.get('content-length')) || 0) > 16_000_000) {
		await resp.body?.cancel().catch(() => {});
		return null;
	}
	const reader = resp.body?.getReader();
	if (!reader) return null;
	const decoder = new TextDecoder();
	let text = '';
	let checked = false;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			text += decoder.decode(value, { stream: true });
			if (!checked && text.length >= 512) {
				checked = true;
				if (!text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')) {
					await reader.cancel().catch(() => {});
					return null;
				}
			}
			if (text.length > 16_000_000) {
				await reader.cancel().catch(() => {});
				return null;
			}
		}
		text += decoder.decode();
	} catch (error) {
		if (signal?.aborted) throw error;
		return null;
	}
	return text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U') ? text : null;
}

/**
 * From a video's main playlist, the sound track in `language` (or the default one), the stereo
 * one where there's a choice: it's a quarter of the size of 5.1. Never a Dolby (AC-3/E-AC-3)
 * one: the browser can't decode those itself (Delicious in Dungeon's playlist has both kinds).
 */
export async function soundTrackIn(masterUrl: string, language: string, signal?: AbortSignal, rendition?: string): Promise<string | null> {
	masterUrl = whole(masterUrl);
	const master = await playlistText(masterUrl, signal);
	if (!master) return null;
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
	// The player's selected rendition wins: two audio tracks may both say English ("ENG (5.1)",
	// "ENG (5.1) #2") while only one is the sound being heard.
	const wantedRendition = rendition ? new URL(rendition, masterUrl) : null;
	const wantedCopy = wantedRendition?.searchParams.get('copy') ?? '';
	const selected = wantedRendition
		? tracks.find((t) => {
			const resolved = new URL(t.uri, masterUrl);
			return resolved.href === wantedRendition.href || Boolean(wantedCopy && resolved.searchParams.get('copy') === wantedCopy);
		})
		: undefined;
	if (selected) return new URL(selected.uri, masterUrl).href;
	// Compare names, not raw labels: hls.js says "en-US" or "English" where the master says
	// LANGUAGE="en" (or "jpn" against "Japanese"). The chosen track must be the one playing,
	// since timing subtitles to another language's sound times them wrongly.
	const wanted = languageNameOf(language).toLowerCase();
	const same = tracks.filter((t) => {
		if (!language) return t.isDefault;
		const named = languageNameOf(t.lang).toLowerCase();
		return wanted && named ? named === wanted : t.lang.toLowerCase() === language.toLowerCase();
	});
	const pick = same.find((t) => t.channels === '2') ?? same[0] ?? tracks.find((t) => t.isDefault) ?? tracks[0];
	return pick ? new URL(pick.uri, masterUrl).href : null;
}

/* ------------------------------------------------ DASH (Movy's VP9/Opus WebM copies) */

const decodeXml = (text: string) =>
	text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, name: string) => {
		const lower = name.toLowerCase();
		if (lower === 'amp') return '&';
		if (lower === 'lt') return '<';
		if (lower === 'gt') return '>';
		if (lower === 'quot') return '"';
		if (lower === 'apos') return "'";
		const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
		return Number.isFinite(code) ? String.fromCodePoint(code) : all;
	});

function dashAttributes(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of text.matchAll(/([A-Za-z0-9_:-]+)="([^"]*)"/g)) out[m[1]] = decodeXml(m[2]);
	return out;
}

/** The first BaseURL directly inside a piece of a manifest (not inside a nested element). */
function directBaseUrl(block: string): string {
	for (const m of block.matchAll(/<BaseURL>([^<]*)<\/BaseURL>/g)) return decodeXml(m[1]).trim();
	return '';
}

function languageCodeOf(value: string): string {
	const found = languageFromLabel(value)?.code ?? '';
	return found || value.trim().toLowerCase().split(/[-_]/)[0];
}

/**
 * The sound track of a DASH manifest (an MPD), as a `SoundTrack`: the chosen audio
 * AdaptationSet's init piece and its media segments, with each one's place on the video's clock.
 * Movy serves some copies as VP9/Opus WebM DASH instead of HLS, so neither `soundTrackIn` nor
 * `readSoundTrack` (which read HLS playlists) could hear them: auto-timing and word timing fell
 * back to listening through the speakers in real time. WebM/Opus segments decode as one stream
 * with their init piece (browser `decodeAudioData`), and AAC/MP4 DASH goes through the same
 * ADTS rewrapping as HLS fMP4. `language` (or `rendition`, `dash:<index of the audio set>`) picks
 * the track being played when there are several.
 */
export function dashSoundTrack(xml: string, baseUrl: string, language = '', rendition = ''): SoundTrack | null {
	if (!/<MPD[\s>]/i.test(xml)) return null;
	const isoSeconds = (iso: string): number => {
		const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(iso.trim());
		return m ? (Number(m[1]) || 0) * 86400 + (Number(m[2]) || 0) * 3600 + (Number(m[3]) || 0) * 60 + (Number(m[4]) || 0) : 0;
	};
	const mpdTotal = isoSeconds(/<MPD\b[^>]*mediaPresentationDuration="([^"]+)"/i.exec(xml)?.[1] ?? '');
	type DashSet = {
		attrs: Record<string, string>;
		body: string;
		lang: string;
		label: string;
		main: boolean;
		periodBase: string;
		periodStart: number;
		periodDuration: number;
		periodBody: string;
		periodIndex: number;
		ordinal: number;
	};
	const sets: DashSet[] = [];
	const periods = [...xml.matchAll(/<Period\b([^>]*)>([\s\S]*?)<\/Period>/g)];
	let clock = 0;
	const sources = (periods.length ? periods.map((m) => ({ attrs: dashAttributes(m[1]), body: m[2] })) : [{ attrs: {}, body: xml }]).map((period) => {
		const hasStart = period.attrs.start !== undefined && period.attrs.start !== '';
		const start = hasStart ? isoSeconds(period.attrs.start) : clock;
		const duration = isoSeconds(period.attrs.duration ?? '');
		if (duration > 0) clock = start + duration;
		else clock = start;
		return { ...period, start, duration };
	});
	for (let i = 0; i < sources.length; i++) {
		const next = sources[i + 1];
		if (!sources[i].duration) sources[i].duration = next && next.start > sources[i].start ? next.start - sources[i].start : Math.max(0, mpdTotal - sources[i].start);
	}
	for (let periodIndex = 0; periodIndex < sources.length; periodIndex++) {
		const period = sources[periodIndex];
		const periodBody = period.body.replace(/<AdaptationSet\b[\s\S]*?<\/AdaptationSet>/g, '');
		const periodBase = directBaseUrl(periodBody);
		let ordinal = 0;
		for (const m of period.body.matchAll(/<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/g)) {
			const attrs = dashAttributes(m[1]);
			const body = m[2];
			const isAudio = attrs.contentType === 'audio' || /audio\//i.test(attrs.mimeType ?? '') || /^(?:opus|aac|mp4a|vorbis)/i.test(attrs.codecs ?? '') ||
				/<Representation\b[^>]*mimeType="audio\//i.test(body) || /<Representation\b[^>]*codecs="(?:opus|aac|mp4a|vorbis)/i.test(body);
			if (!isAudio || attrs.contentType === 'video' || attrs.contentType === 'text') continue;
			const label = decodeXml(body.match(/<Label>([^<]*)<\/Label>/)?.[1] ?? '').trim();
			sets.push({ attrs, body, lang: attrs.lang ?? '', label, main: /<Role\b[^>]*value="main"/i.test(body), periodBase, periodStart: period.start, periodDuration: period.duration, periodBody, periodIndex, ordinal: ordinal++ });
		}
	}
	if (!sets.length) return null;
	const sameLanguage = (set: (typeof sets)[number]) => {
		if (!language.trim()) return false;
		const a = languageCodeOf(set.lang || set.label);
		const b = languageCodeOf(language);
		return Boolean(a && b && a === b);
	};
	let set: (typeof sets)[number] | undefined;
	const wantedIndex = /^dash:(\d+)/.exec(rendition)?.[1];
	if (wantedIndex !== undefined) {
		const candidate = sets[Number(wantedIndex)];
		if (candidate && (!language || !candidate.lang || sameLanguage(candidate) || !sets.some(sameLanguage))) set = candidate;
	}
	set ??= sets.find(sameLanguage);
	set ??= sets.find((one) => one.main);
	set ??= sets[0];
	if (!set) return null;
	// For a multi-Period manifest, repeat the chosen track through later periods when the same
	// language/label (or the same ordinal for unlabelled tracks) appears there; a different
	// language at the same ordinal is not the track that was picked.
	const sameTrack = (one: DashSet) => {
		if (one.periodIndex <= set!.periodIndex) return false;
		if (set!.lang && one.lang) return one.lang === set!.lang;
		if (set!.label && one.label) return one.label === set!.label;
		return !set!.lang && !set!.label && !one.lang && !one.label && one.ordinal === set!.ordinal;
	};
	const perPeriod = new Map<number, DashSet>();
	perPeriod.set(set.periodIndex, set);
	for (const one of sets) if (sameTrack(one) && !perPeriod.has(one.periodIndex)) perPeriod.set(one.periodIndex, one);
	const chosenSets = [...perPeriod.values()].sort((a, b) => a.periodIndex - b.periodIndex);
	const topBase = directBaseUrl(xml.replace(/<Period\b[\s\S]*?<\/Period>/g, ''));
	const pieces: SoundTrack['pieces'] = [];
	let firstInit: string | null = null;
	let initChosen = false;
	for (const chosenSet of chosenSets) {
		const set = chosenSet;
		const periodStart = set.periodStart;
		const periodDuration = set.periodDuration;
		const adaptationBase = directBaseUrl(set.body.replace(/<Representation\b[\s\S]*?<\/Representation>/g, ''));
		type Rep = { attrs: Record<string, string>; body: string };
		const reps: Rep[] = [];
		for (const m of set.body.matchAll(/<Representation\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Representation>)/g)) {
			reps.push({ attrs: dashAttributes(m[1]), body: m[2] ?? '' });
		}
		if (!reps.length) continue;
		reps.sort((a, b) => (Number(a.attrs.bandwidth) || 0) - (Number(b.attrs.bandwidth) || 0));
		const rep = reps[0];
		let mediaBase = baseUrl;
		for (const step of [topBase, set.periodBase, adaptationBase, directBaseUrl(rep.body)]) {
			if (!step) continue;
			try {
				mediaBase = new URL(step, mediaBase).href;
			} catch {}
		}
		const pick = (re: RegExp) => rep.body.match(re)?.[1] ?? set.body.match(re)?.[1] ?? set.periodBody.match(re)?.[1] ?? '';
		const templateBlock = pick(/<SegmentTemplate\b([^>]*?)\/?>/);
		const template = dashAttributes(templateBlock);
		const timelineBlock = pick(/<SegmentTimeline\b[^>]*>([\s\S]*?)<\/SegmentTimeline>/);
		if (!template.media) continue;
		const timescale = Number(template.timescale) || 1;
		const startNumber = template.startNumber !== undefined && Number.isFinite(Number(template.startNumber)) ? Number(template.startNumber) : 1;
		const segmentBase = dashAttributes(rep.body.match(/<SegmentBase\b([^>]*?)\/?>/)?.[1] ?? set.body.match(/<SegmentBase\b([^>]*?)\/?>/)?.[1] ?? '');
		const presentationOffset = Number(template.presentationTimeOffset ?? segmentBase.presentationTimeOffset) || 0;
		const repId = rep.attrs.id ?? '';
		const bandwidth = rep.attrs.bandwidth ?? '';
		const fill = (text: string, number: number, timeTicks: number) =>
			text.replace(/\$(RepresentationID|Number|Bandwidth|Time)(?:%0(\d+)d)?\$/g, (_, name: string, width?: string) => {
				const value = name === 'RepresentationID' ? repId : name === 'Bandwidth' ? bandwidth : String(name === 'Number' ? number : timeTicks);
				return width ? value.padStart(Number(width), '0') : value;
			});
		const resolve = (text: string) => {
			try {
				return new URL(text, mediaBase).href;
			} catch {
				return text;
			}
		};
		const initTemplate = template.initialization ?? decodeXml(pick(/<Initialization\b[^>]*sourceURL="([^"]*)"/));
		const init = initTemplate ? resolve(fill(initTemplate, startNumber, presentationOffset)) : null;
		// One init section is prepended to every piece of the concatenated sound, so only periods with
		// that same init can be joined; a new init (new codec/period config) would not decode after it.
		if (!initChosen) {
			firstInit = init;
			initChosen = true;
		} else if (init !== firstInit) continue;
		const addPiece = (number: number, timeTicks: number, timelineTicks: number, durationTicks: number) => {
			const address = fill(decodeXml(template.media), number, timeTicks);
			pieces.push({ url: resolve(address), at: periodStart + (timelineTicks - presentationOffset) / timescale, length: durationTicks / timescale });
		};
		if (timelineBlock) {
			let cursor = 0;
			let number = startNumber;
			const endTicks = periodDuration > 0 ? presentationOffset + periodDuration * timescale : Infinity;
			for (const s of timelineBlock.matchAll(/<S\b([^>]*?)\/?>/g)) {
				const attrs = dashAttributes(s[1]);
				if (attrs.t !== undefined) cursor = Number(attrs.t) || 0;
				const duration = Number(attrs.d) || 0;
				if (!(duration > 0)) continue;
				const rawRepeat = attrs.r !== undefined ? Number(attrs.r) : 0;
				let repeat: number;
				if (rawRepeat < 0) {
					// r="-1": repeat until the end of the Period (media timeline includes PTO).
					repeat = Number.isFinite(endTicks) ? Math.max(-1, Math.ceil((endTicks - cursor) / duration) - 1) : 0;
				} else {
					repeat = Number.isFinite(rawRepeat) ? Math.max(0, rawRepeat) : 0;
				}
				repeat = Math.min(100_000, repeat);
				for (let k = 0; k <= repeat; k++) {
					addPiece(number++, cursor, cursor, duration);
					cursor += duration;
				}
			}
		} else if (Number(template.duration) > 0) {
			const each = Number(template.duration);
			const count = periodDuration > 0 ? Math.ceil((periodDuration * timescale) / each) : 0;
			let number = startNumber;
			for (let i = 0; i < count; i++) {
				const time = presentationOffset + i * each;
				addPiece(number++, time, time, each);
			}
		}
	}
	if (!pieces.length) return null;
	pieces.sort((a, b) => a.at - b.at);
	const last = pieces[pieces.length - 1];
	return { init: firstInit, pieces, duration: last.at + last.length };
}

/** True for a DASH stream address: the relay's marked address (or a direct `.mpd`). */
export const isDashSoundUrl = (url: string) => /[?&]dash=1(?:&|$)/.test(url) || /\.mpd(?:$|[?#])/i.test(url);

/**
 * For an HLS master with no separate sound track (HiAnime, 7Movies, other copies whose pieces
 * carry picture and sound together): the lowest-bandwidth stream's own media playlist, whose
 * pieces `soundBetween` already pulls the AAC sound out of. Null when the master names audio
 * renditions (those are `soundTrackIn`'s job: a rendition may be Dolby-only, and the picture's
 * pieces then have no sound to read), or isn't a playlist.
 */
async function muxedPlaylist(masterUrl: string, signal?: AbortSignal): Promise<string | null> {
	masterUrl = whole(masterUrl);
	const master = await playlistText(masterUrl, signal);
	if (!master) return null;
	if (/#EXT-X-MEDIA:[^\n]*TYPE=AUDIO/i.test(master)) return null;
	const lines = master.split('\n').map((line) => line.trim());
	let best: string | null = null;
	let lowest = Infinity;
	for (let i = 0; i < lines.length; i++) {
		if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
		const uri = lines.slice(i + 1).find((line) => line && !line.startsWith('#'));
		if (!uri) continue;
		const bandwidth = Number(attrsOf(lines[i].slice(18)).BANDWIDTH) || Infinity;
		if (bandwidth < lowest) {
			lowest = bandwidth;
			try { best = new URL(uri, masterUrl).href; } catch {}
		}
	}
	if (best) return best;
	// The address itself was a media playlist.
	return /#EXTINF:/i.test(master) ? masterUrl : null;
}

/**
 * The sound track to hear for a video address: HLS (a separate audio playlist, else the
 * picture's own pieces when their sound is inside them) or DASH. Null when it has no sound this
 * can read.
 */
export async function soundTrackFor(masterUrl: string, language: string, signal?: AbortSignal, rendition?: string): Promise<SoundTrack | null> {
	masterUrl = whole(masterUrl);
	if (isDashSoundUrl(masterUrl)) {
		const resp = await fetch(masterUrl, { signal }).catch((error) => {
			if (signal?.aborted) throw error;
			return null;
		});
		if (!resp?.ok) return null;
		const xml = await resp.text().catch((error) => {
			if (signal?.aborted) throw error;
			return '';
		});
		return dashSoundTrack(xml, masterUrl, language, rendition ?? '');
	}
	// The player's own selected rendition is an audio playlist already: read it directly. This
	// is the exact sound being played, even when the master names several tracks in the same
	// language, or renames its URLs through the relay.
	if (rendition && /^(?:https?:)?\//.test(rendition)) {
		const direct = await readSoundTrack(rendition, signal).catch((error) => {
			if (signal?.aborted) throw error;
			return null;
		});
		if (direct) return direct;
	}
	const playlist = await soundTrackIn(masterUrl, language, signal, rendition);
	if (playlist) return readSoundTrack(playlist, signal);
	const muxed = await muxedPlaylist(masterUrl, signal);
	return muxed ? readSoundTrack(muxed, signal) : null;
}
