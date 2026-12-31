import { error } from '@sveltejs/kit';
import { isAniwaveVideo, VIDEO_HEADERS } from '$lib/server/sources/aniwave';
import { isVidriftVideo, playsDirect, RIGEL_HEADERS, VIDRIFT_HEADERS } from '$lib/server/sources/vidrift';
import { addonHeadersFor, liveHeadersFor, trustAddonHost, trustLiveHost, trustVideoHost, trustedVideoHost } from '$lib/server/relayHosts';
import { fetchSteadily, piecePart, splitLongPieces, videoRefusalStatus } from '$lib/server/relayPieces';
import { TUBI_HEADERS } from '$lib/server/sources/tubi';
import { MOVY_HEADERS } from '$lib/server/sources/movy';
import { HIANIME_HEADERS } from '$lib/server/sources/hianime';
import { VIDFAST_HEADERS } from '$lib/server/sources/vidfast';
import { forgetRivePlaylist, RIVE_HEADERS } from '$lib/server/sources/rive';
import { VIXSRC_HEADERS } from '$lib/server/sources/vixsrc';
import { forgetHydrahdPlaylist, hydrahdHeadersFor, shareHydrahdHeaders } from '$lib/server/sources/hydrahd';
import { NFB_HEADERS } from '$lib/server/sources/nfb';
import { ARTE_HEADERS } from '$lib/server/sources/arte';
import { ANIPM_HEADERS, activeAnipmSite } from '$lib/server/sources/anipm';
import { ANIMESUGE_HEADERS } from '$lib/server/sources/animesuge';
import { ALLANIME_HEADERS } from '$lib/server/sources/allanime';
import { ANIMEGG_HEADERS } from '$lib/server/sources/animegg';
import { KAA_HEADERS } from '$lib/server/sources/kickassanime';
import { XUMO_HEADERS } from '$lib/server/sources/xumo';
import { plexHeaders } from '$lib/server/sources/plex';
import { plutoHeaders } from '$lib/server/sources/pluto';
import { LOC_HEADERS } from '$lib/server/sources/libraryOfCongress';
import { febboxPieceKey, isNotedPiece, keepRecentPiece, LIBRARY_PACE, notePieces, pieceAhead, pieceInParts, recentPiece } from '$lib/server/relayReadAhead';
import { downloadKindOf, hasDownloadJob, noteEpisode, pieceInTurn, storedPiece, wantedPiece, watching } from '$lib/server/episodeDownloads';
import { isShowboxOpening, showboxOpening, showboxPlaylist } from '$lib/server/showboxKept';
import { isPicture, videoFromPicture } from '$lib/server/pictureVideo';
import { sharedLivePiece } from '$lib/server/liveShare';
import { repairFrameTimes } from '$lib/server/pieceRepair';
import { electronFetch } from '$lib/server/electron-fetch';
import { isWebPage, openingLength, readOpening } from '$lib/server/readOpening';
import { decodeFlixcloudPlaylist, hydrahdPhotoBytes, inheritPlaylistToken, stripFlixcloudSegment, stripHydrahdPhoto } from '$lib/server/sourceTransforms';
import { rewriteDashManifest } from '$lib/server/dashManifest';

/** Febbox's video servers (Showbox), when its copy plays through here to be downloaded ahead (streamLink.ts). */
const FEBBOX_HEADERS = {
	Referer: 'https://www.febcloud.com/',
	'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
};

/** Video servers that only answer a browser (see below). */
const BROWSER_ONLY = /(^|\.)cdndirector\.dailymotion\.com$/;
import type { RequestHandler } from './$types';

/** How long each of a playlist's pieces is, and how big where it says so (Showbox's does, in kbps). */
function pieceFacts(playlist: string): { seconds: number; bytes: number }[] {
	const facts: { seconds: number; bytes: number }[] = [];
	let seconds = 0;
	let kbps = 0;
	for (const line of playlist.split('\n').map((l) => l.trim())) {
		if (line.startsWith('#EXTINF:')) seconds = parseFloat(line.slice(8)) || 0;
		else if (line.startsWith('#EXT-X-BITRATE:')) kbps = parseFloat(line.slice(15)) || 0;
		else if (line && !line.startsWith('#')) {
			facts.push({ seconds, bytes: Math.round((kbps * 1000 * seconds) / 8) });
			seconds = 0;
		}
	}
	return facts;
}

/** The relay address for a file on another source's video server. */
const relayed = (url: string) => `/api/watch/relay?u=${encodeURIComponent(url)}`;

/**
 * Passes another source's video (Aniwave, 7Movies) on to the player. Its servers only answer their own
 * player and won't let another page read the video, so Catalog's server asks for it and hands
 * it over: playlists with every address inside pointed back here, video pieces as they come.
 * Only servers a source sent us to are fetched from (and the ones its playlists name).
 */
export const GET: RequestHandler = async ({ url, request }) => {
	let target: URL;
	try {
		target = new URL(url.searchParams.get('u') ?? '');
	} catch {
		return error(400, 'Bad address');
	}
	const copy = url.searchParams.get('copy') ?? '';
	const kind = isVidriftVideo(target) ? 'vidrift' : isAniwaveVideo(target) ? 'aniwave' : trustedVideoHost(target, copy);
	if (!kind) return error(403, 'Not a video server Catalog was sent to');
	// FlixCloud's page key (to read its playlists / unwrap picture-headed pieces), and HydraHD's
	// JPEG prefix length (to cut the picture off its pieces). Both are carried on nested relay links.
	const flixKey = kind === 'flixcloud' ? (url.searchParams.get('fk') ?? '') : '';
	const askWith: Record<string, string> =
		kind === 'archive' ? { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', Referer: 'https://archive.org/' } : kind === 'vidrift' ? VIDRIFT_HEADERS : kind === 'rigel' ? RIGEL_HEADERS : kind === 'movy' ? MOVY_HEADERS : kind === 'hianime' ? HIANIME_HEADERS : kind === 'vidfast' ? VIDFAST_HEADERS : kind === 'rive' ? RIVE_HEADERS : kind === 'vixsrc' ? VIXSRC_HEADERS : kind === 'hydrahd' ? hydrahdHeadersFor(target) : kind === 'tubi' ? TUBI_HEADERS : kind === 'animegg' ? ANIMEGG_HEADERS : kind === 'flixcloud' ? { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', Referer: 'https://flixcloud.cc/', Origin: 'https://flixcloud.cc' } : kind === 'nfb' ? NFB_HEADERS : kind === 'arte' ? ARTE_HEADERS : kind === 'anipm' ? ANIPM_HEADERS : kind === 'animesuge' ? ANIMESUGE_HEADERS : kind === 'allanime' ? ALLANIME_HEADERS : kind === 'kaa' ? KAA_HEADERS : kind === 'live' ? liveHeadersFor(target) : kind === 'addon' ? addonHeadersFor(target) : kind === 'febbox' ? FEBBOX_HEADERS : kind === 'xumo' ? XUMO_HEADERS : kind === 'plex' ? plexHeaders() : kind === 'pluto' ? plutoHeaders(target) : kind === 'loc' ? LOC_HEADERS : VIDEO_HEADERS;
	// Which copy of which episode, and which piece of it (episodeDownloads.ts): 7Movies' and Movy's
	// episodes are downloaded ahead onto this computer, and kept by these rather than by address.
	const pieceNumber = url.searchParams.has('n') ? Number(url.searchParams.get('n')) : null;
	const downloadedAhead = Boolean(copy && downloadKindOf(copy)) && pieceNumber !== null && Number.isInteger(pieceNumber);

	// One part of a long piece the playlist below split up (relayPieces.ts). (It takes the piece
	// from what's downloaded ahead when it's there.)
	if (url.searchParams.has('part')) {
		const number = (name: string) => Number(url.searchParams.get(name));
		const bytes = await piecePart(target.href, askWith, {
			part: number('part'), of: number('of'), len: number('len'), timescale: number('ts'), track: number('tk')
		});
		if (!bytes) return error(502, 'The video server stopped answering');
		return new Response(new Uint8Array(bytes), {
			headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length), 'Cache-Control': 'private, max-age=21600' }
		});
	}

	const range = request.headers.get('range');
	const hydraPhoto = kind === 'hydrahd' ? hydrahdPhotoBytes(target.href) : 0;
	const answerBytes = (bytes: Uint8Array, contentType: string) => {
		const asked = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
		if (!asked) {
			return new Response(new Uint8Array(bytes), {
				headers: { 'Content-Type': contentType, 'Content-Length': String(bytes.length), 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=21600' }
			});
		}
		const start = Number(asked[1]);
		const end = asked[2] ? Math.min(Number(asked[2]), bytes.length - 1) : bytes.length - 1;
		if (start >= bytes.length || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.length}` } });
		const slice = bytes.subarray(start, end + 1);
		return new Response(new Uint8Array(slice), {
			status: 206,
			headers: {
				'Content-Type': contentType,
				'Content-Length': String(slice.length),
				'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
				'Accept-Ranges': 'bytes',
				'Cache-Control': 'private, max-age=21600'
			}
		});
	};
	// 7Movies' HEVC pieces have a frame on the keyframe's time, which can cost 2 s of picture
	// (pieceRepair.ts): mended on the way, whichever way the piece comes.
	const mended = (bytes: Uint8Array<ArrayBuffer>) => {
		if (isWebPage(bytes)) error(502, 'The source returned a web page instead of video');
		return kind === 'vidrift' && !range ? repairFrameTimes(bytes) : bytes;
	};

	// A piece of an episode downloaded ahead: from this computer's disk, or as soon as it comes
	// (the one asked for goes first). The progress-bar pictures (`whole=1`) only take what's there.
	// The player says how soon the video gets to it (fetchAhead.ts); what only listens to the sound,
	// to time subtitles, says "later" (soundTrack.ts).
	const pieceHeaders = { 'Content-Type': 'video/mp2t', 'Cache-Control': 'private, max-age=21600' };
	const storedAnswer = (stored: Buffer) => {
		let bytes: Uint8Array = mended(new Uint8Array(stored));
		if (hydraPhoto) bytes = stripHydrahdPhoto(bytes, target.href);
		if (kind === 'flixcloud' && flixKey) bytes = stripFlixcloudSegment(bytes, target.href);
		return new Response(new Uint8Array(bytes), { headers: { ...pieceHeaders, 'Content-Length': String(bytes.length) } });
	};
	if (downloadedAhead && !range) {
		const needed = request.headers.get('x-needed-in');
		const neededIn = Number(needed) || 0;
		// Only the piece being watched (or jumped to) moves the download point. Pieces fetched ahead
		// by a phone come in its own order from where the viewer is; taking each for the current
		// piece jumped the job past the next pieces and had it hurry the wrong one.
		const waitNow = needed !== 'later' && neededIn <= 1;
		const whole = url.searchParams.has('whole');
		const stored = storedPiece(copy, pieceNumber!);
		if (stored) {
			// Carry on downloading ahead from here, as wantedPiece does when it starts the download.
			// Without this the job stood still while pieces came from disk and stopped at the end of
			// what it had fetched, so the next pieces were missing when the player got to them.
			if (!whole && waitNow) watching(copy, pieceNumber!);
			return storedAnswer(stored);
		}
		if (!whole && needed !== 'later' && hasDownloadJob(copy)) {
			// Answer at once and send the piece's bytes when the computer has them. A slow piece
			// (47 s on HydraHD, report #335) otherwise left the TV's hls.js with no answer for 12 s,
			// which timed it out, cleared the buffer, and started the same piece over and over.
			// A piece wanted later comes in the job's own turn instead of pre-empting the current one.
			const pending = waitNow ? wantedPiece(copy, pieceNumber!, neededIn) : pieceInTurn(copy, pieceNumber!);
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					let closed = false;
					const close = () => {
						if (closed) return;
						closed = true;
						try { controller.close(); } catch {}
					};
					request.signal.addEventListener('abort', close, { once: true });
					void pending.then(async (piece) => {
						if (closed || request.signal.aborted) return;
						try {
							let bytes: Uint8Array;
							if (piece) bytes = new Uint8Array(piece);
							else {
								// The download-ahead copy came to nothing: ask the server directly.
								const answer = await fetchSteadily(target, askWith);
								if (!answer.response.ok) {
									answer.cancel();
									throw new Error(`video server said ${answer.response.status}`);
								}
								const parts: Uint8Array[] = [];
								for (let r = await answer.read(); !r.done; r = await answer.read()) if (r.value) parts.push(r.value);
								bytes = Buffer.concat(parts);
							}
							bytes = mended(bytes as Uint8Array<ArrayBuffer>);
							if (hydraPhoto) bytes = stripHydrahdPhoto(bytes, target.href);
							if (kind === 'flixcloud' && flixKey) bytes = stripFlixcloudSegment(bytes, target.href);
							if (closed || request.signal.aborted) return;
							controller.enqueue(new Uint8Array(bytes));
							close();
						} catch (e) {
							if (closed) return;
							closed = true;
							try { controller.error(e); } catch {}
						}
					});
				},
				cancel() { /* the download-ahead copy is shared: it carries on */ }
			});
			return new Response(body, { headers: pieceHeaders });
		}
		if (needed === 'later') {
			const piece = await pieceInTurn(copy, pieceNumber!);
			if (piece) return storedAnswer(piece);
		} else if (!whole) {
			const piece = await wantedPiece(copy, pieceNumber!, Number(needed) || 0);
			if (piece) return storedAnswer(piece);
		}
		// The player gave it up meanwhile (a jump, another episode): not fetched for nobody.
		if (request.signal.aborted) return new Response(null, { status: 499 });
	}

	// The video's pieces come fetched a few ahead (relayReadAhead.ts): three for Movy (slow per
	// download, at most five at once), six for 7Movies, two for Aniwave — for the video being
	// watched only. (7Movies' and Movy's servers take 20 s to 4 minutes over a piece they haven't
	// got yet, 2026-10-24, and asking again alongside only gets the same slow fetch; pieces asked
	// for earlier are simply under way sooner, more of them at once. Movy stays at three: it
	// refuses a sixth download, and the progress-bar pictures can take one.)
	// The progress-bar pictures' pieces (`whole=1`) set off more downloads each, past the five
	// Movy allows at once, and the video's were refused.
	const background = url.searchParams.has('whole');
	// Showbox's playlists and its tracks' opening files: from memory once they've been asked for.
	if (kind === 'febbox' && !range && target.pathname.endsWith('.m3u8')) {
		const playlist = await showboxPlaylist(target.href, askWith);
		if (playlist) return servePlaylist(playlist.text, new URL(playlist.base));
	}
	if (kind === 'febbox' && !range && isShowboxOpening(target)) {
		const start = await showboxOpening(target, askWith);
		if (start) return new Response(new Uint8Array(start), { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(start.length), 'Cache-Control': 'private, max-age=21600' } });
	}
	// Showbox's pieces: the one asked for in parts at once, the next four fetched ahead when the
	// playlist came through here (relayReadAhead.ts). Its servers send each download at about
	// 1 Mbps on busy evenings, whatever the line (2026-12-05). A TV asks this way for the piece it
	// waits on (fetchAhead.ts), so the computer, on its cable, fetches it rather than the TV's Wi-Fi.
	if (kind === 'febbox' && !range && !background && !target.pathname.endsWith('.m3u8')) {
		// (One handed over in the last 90 s comes from memory: the mini player starting where the big one is.)
		const pieceKey = febboxPieceKey(target);
		const kept = pieceKey ? recentPiece(pieceKey) : null;
		const bytes = kept ?? (isNotedPiece(target.href) && !downloadedAhead ? await pieceAhead(target.href, askWith, 4, true) : await pieceInParts(target.href, askWith));
		if (bytes && !isWebPage(new Uint8Array(bytes.subarray(0, 64)))) {
			if (pieceKey && !kept) keepRecentPiece(pieceKey, bytes);
			const body = new Uint8Array(bytes);
			const mp4 = ['styp', 'moof', 'ftyp'].includes(new TextDecoder().decode(body.subarray(4, 8)));
			return new Response(body, {
				headers: { 'Content-Type': mp4 ? 'video/mp4' : 'video/mp2t', 'Content-Length': String(body.length), 'Cache-Control': 'private, max-age=21600' }
			});
		}
	}
	if (!range && !background && isNotedPiece(target.href)) {
		const ahead = kind === 'loc' ? await pieceAhead(target.href, askWith, 1, false, LIBRARY_PACE) : await pieceAhead(target.href, askWith, kind === 'movy' ? 3 : kind === 'vidrift' ? 6 : 2);
		if (ahead) {
			let bytes: Uint8Array = mended(new Uint8Array(ahead));
			if (hydraPhoto) bytes = stripHydrahdPhoto(bytes, target.href);
			if (kind === 'flixcloud' && flixKey) bytes = stripFlixcloudSegment(bytes, target.href);
			return new Response(new Uint8Array(bytes), {
				headers: { 'Content-Type': 'video/mp2t', 'Content-Length': String(bytes.length), 'Cache-Control': 'private, max-age=21600' }
			});
		}
	}

	// Live TV (and replays): each piece fetched once for every screen watching (liveShare.ts).
	// Not playlists: they're read below (Dailymotion's first only through the app's browser).
	if (kind === 'live' && !range && !target.pathname.endsWith('.m3u8')) {
		const piece = await sharedLivePiece(target.href, askWith);
		if (piece !== 'playlist' && 'refused' in piece) return error(videoRefusalStatus(piece.refused), 'The video server refused');
		if (piece !== 'playlist') {
			return new Response(new Uint8Array(piece.bytes), {
				headers: { 'Content-Type': piece.type, 'Content-Length': String(piece.bytes.length), 'Cache-Control': 'private, max-age=3600' }
			});
		}
	}

	// Hosts that turn Node's own requests away (Dailymotion's first playlist: 403 whatever the
	// headers, 2026-10-25, while a browser gets it): asked through the desktop app's browser.
	if (BROWSER_ONLY.test(target.host) && !range) {
		const answer = await electronFetch(target.href, { headers: askWith });
		if (answer.status === 200 && answer.body.startsWith('#EXTM3U')) return servePlaylist(answer.body);
	}

	let upstream: Awaited<ReturnType<typeof fetchSteadily>>;
	try {
		// HydraHD's picture-prefixed pieces and FlixCloud's wrapped pieces are transformed as a
		// whole below, so fetch those whole rather than a byte range.
		const sendRange: Record<string, string> = range && !hydraPhoto && !flixKey ? { Range: range } : {};
		upstream = await fetchSteadily(target, { ...askWith, ...sendRange });
		// HydraHD's rotating CDN hosts can refuse a foreign Referer (the embed's): ask as a plain
		// browser first, then without one, as its own player does for pieces on another host.
		if (kind === 'hydrahd' && upstream.response.status === 403) {
			upstream.cancel();
			upstream = await fetchSteadily(target, { 'User-Agent': askWith['User-Agent'], ...sendRange });
		}
		if ((kind === 'allanime' || kind === 'anipm' || kind === 'animesuge') && upstream.response.status === 403 && upstream.response.headers.get('cf-mitigated') !== 'challenge') {
			upstream.cancel();
			// First try with the active AniPM site origin if embed.settlar.io was rejected.
			if (kind === 'anipm') {
				const origin = activeAnipmSite();
				upstream = await fetchSteadily(target, {
					'User-Agent': ANIPM_HEADERS['User-Agent'],
					Referer: `${origin}/`,
					Origin: origin,
					...(range ? { Range: range } : {})
				});
			}
			// If still 403 (or allanime/animesuge), retry without Referer/Origin — many HLS CDNs reject foreign referers.
			if (kind !== 'anipm' || upstream.response.status === 403) {
				if (kind === 'anipm') upstream.cancel();
				upstream = await fetchSteadily(target, {
					'User-Agent': askWith['User-Agent'],
					...(range ? { Range: range } : {})
				});
			}
			// If Node's TLS fingerprint is still blocked (Cloudflare-fronted HLS manifest), fetch via Electron's browser stack.
			if (upstream.response.status === 403 && !range) {
				upstream.cancel();
				const viaBrowser = await electronFetch(target.href, { headers: askWith });
				if (viaBrowser.status === 200 && viaBrowser.body.trimStart().startsWith('#EXTM3U')) {
					return servePlaylist(viaBrowser.body);
				}
				return error(videoRefusalStatus(viaBrowser.status || 403), 'The video server refused');
			}
		}
	} catch {
		return error(502, "The video server didn't answer");
	}
	// Only invalidate a matching root playlist. A delayed error from an old
	// player must not clear a newer link for the same episode.
	function forgetPlaylist() {
		if (kind === 'hydrahd') forgetHydrahdPlaylist(copy, target.href);
		if (kind === 'rive') forgetRivePlaylist(copy, target.href);
	}
	const { response } = upstream;
	if (response.headers.get('cf-mitigated') === 'challenge') {
		upstream.cancel();
		forgetPlaylist();
		return error(403, 'The source requires verification');
	}
	if (!response.ok) {
		upstream.cancel();
		forgetPlaylist();
		return error(videoRefusalStatus(response.status), 'The video server refused');
	}

	// Aniwave's servers label video pieces as pictures, Movy's as web pages; they're plain video.
	const type = (response.headers.get('content-type') ?? '').replace(/^(image\/|text\/html).*/i, 'video/mp2t');
	// Video pieces may be kept by the browser for a few hours: the progress-bar pictures ask for
	// the same pieces the player already has, and get them without a second download. (Playlists
	// are answered further down, never kept: their links change.)
	const headers = new Headers({ 'Content-Type': type || 'video/mp2t', 'Cache-Control': 'private, max-age=21600' });
	// Node's fetch decompresses gzip/br bodies by itself, so the compressed byte length would
	// otherwise cut the response short (Pluto's key CDN sends a gzip 16-byte key as 37 bytes).
	const encoded = Boolean(response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity');
	for (const name of ['content-length', 'content-range', 'accept-ranges']) {
		if (encoded && (name === 'content-length' || name === 'content-range')) continue;
		const value = response.headers.get(name);
		if (value) headers.set(name, value);
	}

	// Labels can't be trusted (playlists come labelled as video, video as pictures), so the
	// first bytes say which it is. Video streams straight on; a playlist is read whole.
	let first: ReadableStreamReadResult<Uint8Array>;
	try {
		first = await readOpening(() => upstream.read(), openingLength);
	} catch {
		return error(502, 'The video server stopped answering');
	}
	const opening = first.value ?? new Uint8Array();
	const wholeBody = async (): Promise<Buffer | null> => {
		const parts: Uint8Array[] = [opening];
		try {
			for (let more = first; !more.done; ) {
				more = await upstream.read();
				if (more.value) parts.push(more.value);
			}
		} catch {
			return null;
		}
		return Buffer.concat(parts);
	};
	// FlixCloud: playlists arrive base64/XOR-coded; pieces can carry a WebP/PNG header (and XOR).
	if (kind === 'flixcloud' && flixKey) {
		const whole = await wholeBody();
		if (!whole) return error(502, 'The video server stopped answering');
		const text = whole.toString('utf8');
		if (/\.m3u8(?:\?|$)/i.test(target.pathname) || /mpegurl/i.test(type)) {
			const plain = text.trimStart().startsWith('#EXTM3U') ? text : decodeFlixcloudPlaylist(text, flixKey);
			if (plain) return servePlaylist(plain, response.url ? new URL(response.url) : target);
		}
		const piece = stripFlixcloudSegment(new Uint8Array(whole), target.href);
		const contentType = /\.(?:webp|png)(?:\?|$)/i.test(target.pathname) ? 'video/mp2t' : (type || 'application/octet-stream');
		return answerBytes(piece, contentType);
	}
	// HydraHD: /staticp/ pieces are a JPEG photo followed by MPEG-TS. Drop the photo. Without a
	// range ask, hand the bytes on as they come: sending the answer only once the whole piece had
	// arrived made a TV give up after 12 s with nothing at all back (report #335).
	if (hydraPhoto) {
		if (range) {
			const whole = await wholeBody();
			if (!whole) return error(502, 'The video server stopped answering');
			return answerBytes(stripHydrahdPhoto(new Uint8Array(whole), target.href), 'video/mp2t');
		}
		const jpeg = opening.length >= 2 && opening[0] === 0xff && opening[1] === 0xd8;
		let skip = jpeg ? hydraPhoto : 0;
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				const feed = (chunk: Uint8Array) => {
					if (!chunk.length) return;
					if (skip > 0) {
						if (chunk.length <= skip) {
							skip -= chunk.length;
							return;
						}
						chunk = chunk.subarray(skip);
						skip = 0;
					}
					controller.enqueue(chunk);
				};
				feed(opening);
				if (!first.done) {
					void (async () => {
						try {
							for (let r = await upstream.read(); !r.done; r = await upstream.read()) {
								if (r.value) feed(r.value);
							}
							controller.close();
						} catch (e) {
							controller.error(e);
						}
					})();
				} else controller.close();
			},
			cancel() { upstream.cancel(); }
		});
		return new Response(stream, { headers: pieceHeaders });
	}
	const midFile = response.status === 206 && /^bytes [1-9]\d*-/i.test(response.headers.get('content-range') ?? '');
	// DASH (Movy's VP9/Opus WebM copies): hls.js can't read an MPD. Rewrite its BaseURLs and
	// SegmentTemplate addresses back through this relay and let the player's dash.js fetch it.
	const dashOpening = new TextDecoder().decode(opening.subarray(0, 64));
	if (!midFile && (target.pathname.toLowerCase().endsWith('.mpd') || /dash\+xml/i.test(type) ||
		/^\s*<\?xml[\s\S]*<MPD[\s>]/i.test(dashOpening) || /^\s*<MPD[\s>]/i.test(dashOpening))) {
		const whole = await wholeBody();
		if (!whole) return error(502, 'The video server stopped answering');
		const text = whole.toString('utf8');
		if (!/<MPD[\s>]/i.test(text)) return error(502, 'The video server did not return a DASH manifest');
		return new Response(rewriteDashManifest(text, response.url ? new URL(response.url) : target, (full) => {
			trustVideoHost(full, kind!);
			return relayed(full.href) + (copy ? `&copy=${encodeURIComponent(copy)}` : '');
		}), {
			headers: { 'Content-Type': 'application/dash+xml', 'Cache-Control': 'no-store' }
		});
	}
	if (!midFile && isWebPage(opening)) {
		upstream.cancel();
		forgetPlaylist();
		return error(502, 'The source returned a web page instead of video');
	}
	// Live TV's pieces are pictures with the video inside (pictureVideo.ts): read whole, unwrapped.
	if (kind === 'live' && isPicture(opening)) {
		const whole = [opening];
		try {
			for (let r = first; !r.done; ) {
				r = await upstream.read();
				if (r.value) whole.push(r.value);
			}
		} catch {
			return error(502, 'The video server stopped answering');
		}
		const video = videoFromPicture(Buffer.concat(whole));
		if (!video) return error(502, 'Not a picture with video in it');
		return new Response(new Uint8Array(video), {
			headers: { 'Content-Type': 'video/mp2t', 'Content-Length': String(video.length), 'Cache-Control': 'private, max-age=3600' }
		});
	}
	// A 7Movies MP4 piece is read whole, to be mended (pieceRepair.ts).
	const mp4 = !midFile && ['styp', 'moof', 'ftyp'].includes(new TextDecoder().decode(opening.subarray(4, 8)));
	if (mp4) headers.set('Content-Type', 'video/mp4');
	if (kind === 'vidrift' && mp4 && !range) {
		const whole = [opening];
		try {
			for (let r = first; !r.done; ) {
				r = await upstream.read();
				if (r.value) whole.push(r.value);
			}
		} catch {
			return error(502, 'The video server stopped answering');
		}
		const bytes = mended(new Uint8Array(Buffer.concat(whole)));
		headers.set('content-length', String(bytes.length));
		return new Response(bytes, { status: response.status, headers });
	}
	if (midFile || !new TextDecoder().decode(opening.subarray(0, 16)).startsWith('#EXTM3U')) {
		const rest = new ReadableStream<Uint8Array>({
			start(controller) {
				if (!first.done) controller.enqueue(opening);
				else controller.close();
			},
			async pull(controller) {
				try {
					const { value, done } = await upstream.read();
					if (done) controller.close();
					else controller.enqueue(value);
				} catch (e) {
					controller.error(e);
				}
			},
			cancel() {
				upstream.cancel();
			}
		});
		return new Response(rest, { status: response.status, headers });
	}
	const parts = [opening];
	try {
		for (let r = first; !r.done; ) {
			r = await upstream.read();
			if (r.value) parts.push(r.value);
		}
	} catch {
		return error(502, 'The video server stopped answering');
	}

	return servePlaylist(Buffer.concat(parts).toString('utf8'), response.url ? new URL(response.url) : target);

		// A playlist: every address in it pointed back here — except video servers that let any
		// page play their pieces (7Movies' Orion), which the player fetches itself. Unless the copy
		// is downloaded ahead (Orion too, since 2026-10-25: fast here doesn't mean fast on every TV),
		// when its pieces come from here, off the disk once they're there.
	async function servePlaylist(text: string, base = target): Promise<Response> {
		const direct = (full: URL) => kind !== 'rigel' && playsDirect(full) && !(copy && downloadKindOf(copy));
		const point = (address: string) => {
			const full = new URL(address, base);
			// HydraHD drops its token from every address in the playlist; its own player puts
			// the master's token back on each request. Do the same before sending it to the relay.
			if (kind === 'hydrahd') {
				inheritPlaylistToken(full, base);
				if (!shareHydrahdHeaders(base, full)) shareHydrahdHeaders(target, full);
			}
			if (direct(full)) return full.href;
			// A server this playlist names is one the source sent us to as well.
			if (kind === 'addon') trustAddonHost(full, addonHeadersFor(target));
			else if (kind === 'live') trustLiveHost(full, liveHeadersFor(target));
			else trustVideoHost(full, kind!);
			// The progress-bar pictures' playlists keep saying so, down to each piece. 7Movies'
			// pieces carry which mend they had (pieceRepair.ts), so a browser never plays one it
			// kept from a build that mended them wrongly.
			return relayed(full.href) + (kind === 'vidrift' ? '&mend=2' : '') + (background ? '&whole=1' : '') + (flixKey ? `&fk=${encodeURIComponent(flixKey)}` : '');
		};
		// The copy's name goes on down: each quality's playlist is "<copy>~v<n>" (each sound track
		// "~a<n>"), and each piece carries its number. A playlist listed twice has one name: Showbox
		// lists each quality once for each kind of sound, and the next episode was downloaded as the
		// second of them while the player played the first, so all of it was fetched again
		// (2026-12-14). Showbox's go by their file ("~video_1080p", "~audio_1").
		const media = text.includes('#EXTINF');
		const names = new Map<string, string>();
		const nameOf = (address: string, letter: 'v' | 'a') => {
			const full = new URL(address, base);
			const file = kind === 'febbox' ? /\/((?:video|audio)_\w+)\.m3u8$/i.exec(full.pathname)?.[1] : undefined;
			const name = names.get(letter + full.href) ?? file ?? `${letter}${[...names.keys()].filter((k) => k[0] === letter).length}`;
			names.set(letter + full.href, name);
			return `${copy}~${name}`;
		};
		// ARTE's pieces are byte ranges of one big file: they share an address, so they can't be numbered,
		// kept or fetched ahead by it (that would be the whole film each time). The player asks by range.
		const ranged = text.includes('#EXT-X-BYTERANGE');
		const pieceUrls = media ? text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => new URL(l, base).href) : [];
		const numbers = new Map(pieceUrls.map((piece, n) => [piece, n]));
		const named = (address: string, which: string) => (copy && !direct(new URL(address, base)) ? `${point(address)}&copy=${encodeURIComponent(which)}` : point(address));
		const pointPiece = (address: string) => {
			const full = new URL(address, base).href;
			const n = numbers.get(full);
			return copy && !ranged && n !== undefined && !direct(new URL(full)) ? `${point(full)}&copy=${encodeURIComponent(copy)}&n=${n}` : point(full);
		};
		if (copy && media && !ranged && !background) noteEpisode(copy, pieceUrls, askWith, pieceFacts(text));
		// Very long pieces are listed as short parts (relayPieces.ts says why) — except for the
		// progress-bar pictures (?whole=1), which only want each piece's first picture.
		const split = background ? async (lines: string[]) => lines : splitLongPieces;
		const lines = await split(text.split('\n'), base, askWith, (address) => {
			const full = new URL(address);
			return direct(full) ? null : pointPiece(address);
		});
		// A playlist of pieces: their order, so the next ones can be fetched ahead.
		if (!background && media && !ranged) {
			notePieces(text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => new URL(l, base).href));
		}
		const pointed = lines
			.map((line) => {
				const trimmed = line.trim();
				if (!trimmed || trimmed.startsWith('/api/watch/relay?')) return line;
				// Addresses inside tags: URI="…" (encryption keys, audio tracks, init pieces).
				if (trimmed.startsWith('#')) {
					const audio = trimmed.startsWith('#EXT-X-MEDIA') && /TYPE=AUDIO/.test(trimmed);
					return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${audio ? named(uri, nameOf(uri, 'a')) : point(uri)}"`);
				}
				return media ? pointPiece(trimmed) : named(trimmed, nameOf(trimmed, 'v'));
			})
			.join('\n');
		return new Response(pointed, {
			headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' }
		});
	}
};
