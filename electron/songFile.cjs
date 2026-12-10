/**
 * Turns the pieces a profile song arrived in (electron/profileSongCapture.js) into one tidy file.
 *
 * YouTube's player can send a piece twice (after a stall) or start a second header. Here the
 * pieces are read, put in time order, repeats dropped and only the first header kept, so the
 * saved file plays straight through and loops cleanly. A .webm (Opus) or .m4a (AAC), whichever
 * YouTube sent. If the pieces can't be read, null: nothing is saved and the song is fetched again
 * next time.
 */

/* ------------------------------------------------------------------ webm (EBML) */

const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const CLUSTER = 0x1f43b675;
const TIMECODE = 0xe7;
const INFO = 0x1549a966;
const TRACKS = 0x1654ae6b;

/** An element's id (marker bits kept, as ids are written). */
function readId(buf, at) {
	const first = buf[at];
	if (first === undefined) return null;
	let len = 1;
	while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++;
	if (len > 4 || at + len > buf.length) return null;
	let id = 0;
	for (let i = 0; i < len; i++) id = id * 256 + buf[at + i];
	return { id, len };
}

/** An element's size (marker bit taken off); unknown = -1. */
function readSize(buf, at) {
	const first = buf[at];
	if (first === undefined) return null;
	let len = 1;
	while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
	if (len > 8 || at + len > buf.length) return null;
	let value = first & (0xff >> len);
	let allOnes = value === 0xff >> len;
	for (let i = 1; i < len; i++) {
		value = value * 256 + buf[at + i];
		if (buf[at + i] !== 0xff) allOnes = false;
	}
	return { size: allOnes ? -1 : value, len };
}

function readUint(buf, at, len) {
	let v = 0;
	for (let i = 0; i < len; i++) v = v * 256 + buf[at + i];
	return v;
}

/** A cluster's start time (its Timecode child), or null. */
function clusterTime(buf, start, end) {
	let at = start;
	while (at < end) {
		const id = readId(buf, at);
		if (!id) return null;
		const size = readSize(buf, at + id.len);
		if (!size || size.size < 0) return null;
		const body = at + id.len + size.len;
		if (id.id === TIMECODE) return readUint(buf, body, size.size);
		at = body + size.size;
	}
	return null;
}

function tidyWebm(buf) {
	let header = null;
	let info = null;
	let tracks = null;
	const clusters = new Map();
	let at = 0;
	while (at < buf.length) {
		const id = readId(buf, at);
		if (!id) break;
		const size = readSize(buf, at + id.len);
		if (!size) break;
		const body = at + id.len + size.len;
		if (id.id === SEGMENT) {
			// Step inside: its children are what's kept. (Its size is often "unknown".)
			at = body;
			continue;
		}
		if (size.size < 0) return null; // only a segment may run on unknown
		const end = body + size.size;
		if (end > buf.length) break; // a cut-off last piece: stop before it
		const whole = buf.subarray(at, end);
		if (id.id === EBML_HEADER) header ??= whole;
		else if (id.id === INFO) {
			if (info && !info.equals(whole) && clusters.size) return null;
			info ??= whole;
		} else if (id.id === TRACKS) {
			if (tracks && !tracks.equals(whole) && clusters.size) return null; // a different sound track
			tracks ??= whole;
		} else if (id.id === CLUSTER) {
			const time = clusterTime(buf, body, end);
			if (time === null) return null;
			if (!clusters.has(time)) clusters.set(time, whole);
		}
		// SeekHead, Cues, Void: their positions would be wrong in the new file, so left out.
		at = end;
	}
	if (!header || !info || !tracks || !clusters.size) return null;
	const times = [...clusters.keys()].sort((a, b) => a - b);
	// The segment, its size written as "unknown", which every player reads.
	const segmentHead = Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
	return { file: Buffer.concat([header, segmentHead, info, tracks, ...times.map((t) => clusters.get(t))]), pieces: times.length, firstTime: times[0] };
}

/* ------------------------------------------------------------------ m4a (fragmented MP4) */

function boxAt(buf, at) {
	if (at + 8 > buf.length) return null;
	let size = buf.readUInt32BE(at);
	const type = buf.toString('latin1', at + 4, at + 8);
	let head = 8;
	if (size === 1) {
		if (at + 16 > buf.length) return null;
		size = Number(buf.readBigUInt64BE(at + 8));
		head = 16;
	} else if (size === 0) size = buf.length - at;
	if (size < head) return null;
	return { type, size, head, end: at + size };
}

/** A fragment's start time: moof → traf → tfdt. */
function fragmentTime(buf, moofStart, moofEnd) {
	const find = (start, end, want) => {
		let at = start;
		while (at < end) {
			const b = boxAt(buf, at);
			if (!b || b.end > end) return null;
			if (b.type === want) return { start: at, ...b };
			at = b.end;
		}
		return null;
	};
	const moof = boxAt(buf, moofStart);
	const traf = find(moofStart + moof.head, moofEnd, 'traf');
	if (!traf) return null;
	const tfdt = find(traf.start + traf.head, traf.end, 'tfdt');
	if (!tfdt) return null;
	const body = tfdt.start + tfdt.head;
	return buf[body] === 1 ? Number(buf.readBigUInt64BE(body + 4)) : buf.readUInt32BE(body + 4);
}

function tidyMp4(buf) {
	let ftyp = null;
	let moov = null;
	const fragments = new Map();
	let at = 0;
	let pendingMoof = null;
	while (at < buf.length) {
		const b = boxAt(buf, at);
		if (!b || b.end > buf.length) break; // a cut-off last piece
		const whole = buf.subarray(at, b.end);
		if (b.type === 'ftyp') ftyp ??= whole;
		else if (b.type === 'moov') {
			if (moov && !moov.equals(whole) && fragments.size) return null; // a different sound track
			moov ??= whole;
		} else if (b.type === 'moof') {
			const time = fragmentTime(buf, at, b.end);
			if (time === null) return null;
			pendingMoof = { time, whole };
		} else if (b.type === 'mdat' && pendingMoof) {
			if (!fragments.has(pendingMoof.time)) fragments.set(pendingMoof.time, Buffer.concat([pendingMoof.whole, whole]));
			pendingMoof = null;
		}
		// sidx, styp, emsg, free: left out (positions would be wrong).
		at = b.end;
	}
	if (!ftyp || !moov || !fragments.size) return null;
	const times = [...fragments.keys()].sort((a, b) => a - b);
	return { file: Buffer.concat([ftyp, moov, ...times.map((t) => fragments.get(t))]), pieces: times.length, firstTime: times[0] };
}

/**
 * The tidy file for what arrived, with its extension; null if it can't be read or doesn't start
 * at the song's beginning.
 */
function tidySong(bytes, mime) {
	const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength ?? bytes.length);
	const isMp4 = /mp4/i.test(String(mime));
	let out = null;
	try {
		out = isMp4 ? tidyMp4(buf) : tidyWebm(buf);
	} catch {
		out = null;
	}
	if (!out || out.file.length < 150_000) return null;
	return { file: out.file, ext: isMp4 ? 'm4a' : 'webm', pieces: out.pieces };
}

module.exports = { tidySong };
