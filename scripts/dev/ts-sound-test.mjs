// Offline checks for taking sound (ADTS AAC) out of MPEG-TS pieces: HydraHD, Pluto and Plex
// pieces carry sound and picture together; auto-timing and skip finding need just the sound.
// Run: node scripts/dev/ts-sound-test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tsStart, tsSoundAt, TsReader } from '../../src/lib/liveCaptionTiming.ts';

// A short MPEG-TS with only sound (ADTS AAC).
const ts = execFileSync('ffmpeg', [
	'-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
	'-c:a', 'aac', '-f', 'mpegts', 'pipe:1'
], { windowsHide: true });
assert.ok(ts.length > 188 * 10, 'made a TS');

// A prefix before the packets (ID3 and the like) is skipped to the first sync run.
const prefix = Buffer.from('ID3-not-ts');
assert.equal(tsStart(Buffer.concat([prefix, ts.subarray(0, 188 * 4)])), prefix.length);
assert.equal(tsStart(ts), 0);

// Pieces that boundary-cut a PES carry on through the next read. Sound comes out as ADTS AAC.
const reader = new TsReader(false);
const cut = 188 * 137;
const first = reader.read(ts.subarray(0, cut));
const second = reader.read(ts.subarray(cut));
assert.ok(first.sound || second.sound, 'sound read from the pieces');
for (const read of [first, second]) {
	if (!read.sound) continue;
	const adts = read.sound.adts;
	assert.ok(adts.length > 100);
	assert.equal(adts[0], 0xff);
	assert.equal(adts[1] & 0xf0, 0xf0, 'ADTS sync word');
	assert.ok(Number.isFinite(read.sound.start));
}
assert.ok(first.sound && first.firstAudioPts !== null, 'first piece has sound and its time');
assert.ok(Math.abs(first.sound.start - first.firstAudioPts / 90000) < 0.2, 'sound placed by its own PTS');
// The reader for captions still returns both.
const withCaptions = new TsReader().read(ts);
assert.ok(withCaptions.sound, 'sound with captions on');
assert.equal(typeof withCaptions.firstAudioPts, 'number');

// Sound and picture together: the first piece says where its picture begins (its PTS), and the
// pieces after a boundary carry a sound PES over from the one before. Sound is placed on that
// picture clock (PTS and `at` on one clock; the old seconds-minus-ticks sum put every piece near 0).
const av = execFileSync('ffmpeg', [
	'-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=4:size=64x36:rate=10',
	'-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
	'-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '10',
	'-c:a', 'aac', '-f', 'mpegts', 'pipe:1'
], { windowsHide: true });
assert.ok(av.length > 188 * 20, 'made an A/V TS');
const avReader = new TsReader(false);
const avCut = 188 * Math.floor(av.length / 188 / 2);
const firstAv = avReader.read(new Uint8Array(av.subarray(0, avCut)));
const secondAv = avReader.read(new Uint8Array(av.subarray(avCut, avCut * 2)));
assert.ok(firstAv.sound || secondAv.sound, 'A/V sound read');
const firstSound = firstAv.sound ? firstAv : secondAv;
assert.equal(typeof firstSound.firstVideoPts, 'number', 'first picture PTS known for placing the sound');
assert.equal(firstSound.carried, false);
if (firstAv.sound && firstAv.firstVideoPts !== null) {
	const offset = firstAv.sound.start - firstAv.firstVideoPts / 90000;
	assert.ok(Math.abs(offset) < 2, 'first sound placed relative to the picture PTS, not the other way round');
	assert.ok(Math.abs(tsSoundAt(0, firstAv) - offset) < 0.01, 'first piece placed by its picture PTS');
}
assert.equal(secondAv.carried, true, 'a PES carried over the boundary is marked as such');
if (secondAv.sound && secondAv.firstAudioPts !== null) {
	const placed = secondAv.sound.start - secondAv.firstAudioPts / 90000;
	assert.ok(Math.abs(placed) < 0.5, 'carried sound placed by its PTS against the next PES');
	assert.ok(Math.abs(tsSoundAt(10, secondAv) - (10 + placed)) < 0.01, 'carried piece placed by its carried PES against the next');
}

// Sound starting a second after the picture (audio PTS delayed): its first piece starts after the
// picture by that much (leading silence), not at the picture's start.
const delayedFile = join(tmpdir(), `ts-sound-delayed-${process.pid}.ts`);
try {
	execFileSync('ffmpeg', [
		'-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=3:size=64x36:rate=10',
		'-itsoffset', '1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
		'-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '10',
		'-c:a', 'aac', '-f', 'mpegts', '-y', delayedFile
	], { windowsHide: true, stdio: 'ignore' });
	const dr = new TsReader(false);
	const piece = dr.read(new Uint8Array(readFileSync(delayedFile)));
	assert.ok(piece.sound && piece.firstVideoPts !== null, 'delayed A/V sound and picture read');
	const placed = tsSoundAt(0, piece);
	assert.ok(placed > 0.6 && placed < 1.4, `sound delayed after the picture is placed about a second in, got ${placed.toFixed(3)}`);
} finally {
	rmSync(delayedFile, { force: true });
}

console.log('TS sound: ADTS AAC extracted across pieces, with timestamps, A/V placement and sync found past a prefix.');
