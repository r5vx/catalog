/**
 * What a video playlist says about its copy: how long it is, how tall its picture is, and its Mbps,
 * from the sizes of a few of its pieces (one byte of each is asked for). For telling several copies
 * of the same thing apart (Movy's servers, sources/movy.ts). With `speed`, one piece (up to 256 KB)
 * is also timed, to tell a server that is slow right now.
 */
export type PlaylistFacts = { minutes: number; height: number; mbps: number; hevc: boolean; speed?: number };

/**
 * Whether a server's copy can be watched right now. Movy sends one download at about 2 Mbps (four
 * at once are plenty for a 1080p copy), so a sample that got much less than the copy's own bitrate
 * needs is a slow server now: one of Movy's copies took 28 s for a piece at 0.4 Mbps the moment the
 * player switched to it. No sample, or no bitrate known: not held against it.
 */
export function playsFast(copy: { mbps?: number; speed?: number }): boolean {
	return copy.speed === undefined || !(copy.mbps && copy.mbps > 0) || copy.speed >= Math.min(1.2, copy.mbps * 0.5);
}

/** Bytes read of one piece while timing a server: enough to tell a slow one, little to spend. */
const SPEED_BYTES = 262_144;
const SPEED_MS = 5000;

/**
 * Mbps from one piece: up to 256 KB (or the whole piece, on servers that ignore Range), for at
 * most `ms`. A server that answers slowly or not at all within `ms` is 0 Mbps (a slow server
 * right now, see `playsFast`), not "no sample": one that stalled for the whole sample was
 * otherwise taken for a good copy. Only a request that fails outright (HTTP error, dropped
 * connection) leaves the speed unknown.
 */
async function speedOf(pieceUrl: string, headers: Headers, ms: number): Promise<number | undefined> {
	const stop = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		stop.abort();
	}, ms);
	const began = Date.now();
	let got = 0;
	try {
		const answer = await fetch(pieceUrl, { headers: { ...headers, Range: `bytes=0-${SPEED_BYTES - 1}` }, signal: stop.signal });
		if (!answer.ok && answer.status !== 206) return undefined;
		const reader = answer.body?.getReader();
		if (!reader) return undefined;
		try {
			while (got < SPEED_BYTES) {
				const { done, value } = await reader.read();
				if (done) break;
				got += value.length;
			}
		} catch {
			// (The timer stopped it: what came in time still says how fast it is.)
		}
		void reader.cancel().catch(() => {});
	} catch {
		if (!timedOut) return undefined;
	} finally {
		clearTimeout(timer);
	}
	const seconds = (Date.now() - began) / 1000;
	if (!got) return timedOut ? 0 : undefined;
	if (seconds <= 0) return undefined;
	return Math.round(((got * 8) / seconds / 1e6) * 10) / 10;
}

type Headers = Record<string, string>;
const PIECES_LOOKED_AT = 5;

async function textOf(url: string, headers: Headers): Promise<string> {
	const answer = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
	const text = answer.ok ? await answer.text() : '';
	return text.startsWith('#EXTM3U') ? text : '';
}

/** A piece's size, from the answer to asking for its first byte. */
async function sizeOf(url: string, headers: Headers): Promise<number> {
	const answer = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
	if (!answer) return 0;
	await answer.body?.cancel().catch(() => {});
	if (answer.status === 206) return Number(answer.headers.get('content-range')?.split('/')[1]) || 0;
	return answer.ok ? Number(answer.headers.get('content-length')) || 0 : 0;
}

/** The picture's size in an MP4's opening part ("avc1" or "hvc1", then 24 bytes on: its width and height). */
async function pictureOf(url: string, headers: Headers): Promise<{ height: number; hevc: boolean }> {
	const answer = await fetch(url, { headers, signal: AbortSignal.timeout(8000) }).catch(() => null);
	if (!answer?.ok || Number(answer.headers.get('content-length') ?? 0) > 200_000) {
		await answer?.body?.cancel().catch(() => {});
		return { height: 0, hevc: false };
	}
	const bytes = Buffer.from(await answer.arrayBuffer());
	// (Looked for in its table of tracks: the file's first line names "avc1" too.)
	const tracks = Math.max(0, bytes.indexOf('stsd'));
	for (const kind of ['avc1', 'hvc1', 'hev1']) {
		const at = bytes.indexOf(kind, tracks);
		if (at < 0 || at + 32 > bytes.length) continue;
		return { height: tall(bytes.readUInt16BE(at + 28), bytes.readUInt16BE(at + 30)), hevc: kind !== 'avc1' };
	}
	return { height: 0, hevc: false };
}

/** A wide film's 1920 × 800 is a 1080p copy: the height its width would have at 16:9. */
const tall = (width: number, height: number) => Math.max(height, Math.round((width * 9) / 16));

/** The copy's facts, from the level a 1080p screen would play; null when the playlist can't be had. */
export async function playlistFacts(url: string, headers: Headers, options: { speed?: boolean; speedMs?: number } = {}): Promise<PlaylistFacts | null> {
	let base = url;
	let text = await textOf(url, headers);
	if (!text) return null;
	let height = 0;
	let hevc = false;
	/** What the playlist itself says (BANDWIDTH), for servers that don't give sizes. */
	let said = 0;
	if (text.includes('#EXT-X-STREAM-INF')) {
		const lines = text.split('\n').map((line) => line.trim());
		const levels = lines.flatMap((line, i) => {
			if (!line.startsWith('#EXT-X-STREAM-INF')) return [];
			const address = lines.slice(i + 1).find((next) => next && !next.startsWith('#'));
			const [, width, high] = line.match(/RESOLUTION=(\d+)x(\d+)/) ?? [];
			const codecs = line.match(/CODECS="([^"]*)"/)?.[1] ?? '';
			return address ? [{ address, height: width ? tall(Number(width), Number(high)) : 0, bandwidth: Number(line.match(/BANDWIDTH=(\d+)/)?.[1] ?? 0), hevc: /hvc1|hev1/.test(codecs) }] : [];
		});
		const fits = levels.filter((level) => level.height <= 1100);
		const best = (fits.length ? fits : levels).sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
		if (!best) return null;
		({ height, hevc } = best);
		said = best.bandwidth / 1e6;
		base = new URL(best.address, url).href;
		text = await textOf(base, headers);
		if (!text) return null;
	}
	const pieces: { url: string; seconds: number; bytes: number }[] = [];
	let seconds = 0;
	let bytes = 0;
	for (const line of text.split('\n').map((one) => one.trim())) {
		if (line.startsWith('#EXTINF:')) seconds = parseFloat(line.slice(8)) || 0;
		else if (line.startsWith('#EXT-X-BYTERANGE:')) bytes = parseInt(line.slice(17), 10) || 0;
		else if (line && !line.startsWith('#')) {
			if (seconds) pieces.push({ url: new URL(line, base).href, seconds, bytes });
			seconds = bytes = 0;
		}
	}
	if (!pieces.length) return null;
	const opening = text.match(/#EXT-X-MAP:[^\n]*URI="([^"]+)"/)?.[1];
	if (!height && opening) ({ height, hevc } = await pictureOf(new URL(opening, base).href, headers));
	// (Spread over the middle of it: the opening and the credits are easy to make small.)
	const looked = Array.from({ length: PIECES_LOOKED_AT }, (_, i) => pieces[Math.floor(((i + 1) / (PIECES_LOOKED_AT + 1)) * pieces.length)]);
	const sizes = await Promise.all(looked.map(async (piece) => ({ seconds: piece.seconds, bytes: piece.bytes || (await sizeOf(piece.url, headers)) })));
	const told = sizes.filter((one) => one.bytes > 1000);
	const time = told.reduce((sum, one) => sum + one.seconds, 0);
	const facts: PlaylistFacts = {
		minutes: Math.round(pieces.reduce((sum, piece) => sum + piece.seconds, 0) / 6) / 10,
		height,
		mbps: Math.round((time ? (told.reduce((sum, one) => sum + one.bytes, 0) * 8) / time / 1e6 : said) * 10) / 10,
		hevc
	};
	// How fast the server really sends one of its pieces now (Movy's servers: sources/movy.ts).
	if (options.speed) {
		const piece = pieces[Math.floor(pieces.length * 0.4)];
		const speed = await speedOf(piece.url, headers, options.speedMs ?? SPEED_MS);
		if (speed !== undefined) facts.speed = speed;
	}
	return facts;
}
