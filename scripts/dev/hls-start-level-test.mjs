// Automatic HLS start level: a 1080p-labelled copy must not start on its 2160p top level.
// node scripts/dev/hls-start-level-test.mjs
import assert from 'node:assert/strict';
import { cappedStartLevel } from '../../src/lib/hlsStart.ts';

const levels = [144, 240, 360, 480, 720, 1080, 1440, 2160].map((height) => ({ height }));
const playable = levels.map((_, i) => i);

assert.equal(cappedStartLevel(levels, playable, '1080p'), 5);
assert.equal(cappedStartLevel(levels, playable, '720p'), 4);
assert.equal(cappedStartLevel(levels, playable, '480p'), 3);
assert.equal(cappedStartLevel(levels, playable, '4K'), 7);
assert.equal(cappedStartLevel(levels, [0, 1, 2, 3], '1080p'), 3);
assert.equal(cappedStartLevel([{ height: 3840 }, { height: 2592 }], [0, 1], '1080p'), 1);
console.log('ok   capped HLS auto-start levels');
