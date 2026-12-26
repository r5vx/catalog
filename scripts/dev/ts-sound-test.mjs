// Offline checks for taking sound (ADTS AAC) out of MPEG-TS pieces: HydraHD, Pluto and Plex
// pieces carry sound and picture together; auto-timing and skip finding need just the sound.
// Run: node scripts/dev/ts-sound-test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { tsStart, TsReader } from '../../src/lib/liveCaptionTiming.ts';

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

console.log('TS sound: ADTS AAC extracted across pieces, with timestamps and sync found past a prefix.');
