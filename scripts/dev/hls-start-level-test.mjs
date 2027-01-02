// Automatic HLS start level: a 1080p-labelled copy must not start on its 2160p top level.
// node scripts/dev/hls-start-level-test.mjs
import assert from 'node:assert/strict';
import { cappedStartLevel, chooseStartLevel, clearAudioLevel, isDolbyAudioLevel, isHevcLevel, levelBelow, menuLevels, otherAudioLevel, playableLevelIndices } from '../../src/lib/hlsStart.ts';

const levels = [144, 240, 360, 480, 720, 1080, 1440, 2160].map((height) => ({ height }));
const playable = levels.map((_, i) => i);

assert.equal(cappedStartLevel(levels, playable, '1080p'), 5);
assert.equal(cappedStartLevel(levels, playable, '720p'), 4);
assert.equal(cappedStartLevel(levels, playable, '480p'), 3);
assert.equal(cappedStartLevel(levels, playable, '4K'), 7);
assert.equal(cappedStartLevel(levels, [0, 1, 2, 3], '1080p'), 3);
assert.equal(cappedStartLevel([{ height: 3840 }, { height: 2592 }], [0, 1], '1080p'), 1);
console.log('ok   capped HLS auto-start levels');

// Report #405: Showbox lists 1080p twice, AAC first and Dolby E-AC-3 second. Auto-start must pick AAC.
const showbox = [
	{ height: 360, audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 360, audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } },
	{ height: 720, audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 720, audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } },
	{ height: 1080, audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 1080, audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } }
];
assert.equal(cappedStartLevel(showbox, [0, 1, 2, 3, 4, 5], '1080p'), 5, 'raw last 1080p is Dolby');
assert.equal(clearAudioLevel(showbox, [0, 1, 2, 3, 4, 5], 5), 4, 'auto-start picks the AAC 1080p level');
assert.equal(clearAudioLevel(showbox, [0, 1, 2, 3, 4, 5], 3), 2);
assert.equal(clearAudioLevel(showbox, [1, 3, 5], 5), 5, 'a Dolby-only copy stays on its level');
assert.equal(isDolbyAudioLevel(showbox[5]), true);
assert.equal(isDolbyAudioLevel(showbox[4]), false);
// Even when CODECS were not parsed (the report showed `?`), the AUDIO group names identify Dolby.
const unlabelled = showbox.map((l) => ({ height: l.height, attrs: l.attrs }));
assert.equal(isDolbyAudioLevel(unlabelled[5]), true);
assert.equal(clearAudioLevel(unlabelled, [0, 1, 2, 3, 4, 5], 5), 4, 'works from AUDIO group names too');
// A fatal audio decoder error on the Dolby level falls back to AAC at the same quality, not another copy.
assert.equal(otherAudioLevel(showbox, [0, 1, 2, 3, 4, 5], 5), 4);
assert.equal(otherAudioLevel(showbox, [0, 1, 2, 3, 4, 5], 4), -1, 'never falls from AAC onto Dolby');
assert.equal(otherAudioLevel(showbox, [1, 3, 5], 5), -1, 'no AAC on the copy: let copy fallback handle it');
console.log('ok   Showbox Dolby levels fall back to AAC');

// Doomsday's 4K Showbox file: HEVC 4K + H.264 1080p/720p/360p, each twice (AAC, Dolby).
// Its Resolution menu offers only the playable H.264 heights, once each, on the AAC level:
// picking its 4K HEVC level was choppy, and the duplicate Dolby rows were noise.
const doomsday = [
	{ height: 1608, width: 3840, bitrate: 9008074, videoCodec: 'hvc1.1.6.L153.90', audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 1608, width: 3840, bitrate: 9518477, videoCodec: 'hvc1.1.6.L153.90', audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } },
	{ height: 1080, width: 2580, bitrate: 3406319, videoCodec: 'avc1.4d4032', audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 1080, width: 2580, bitrate: 3916722, videoCodec: 'avc1.4d4032', audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } },
	{ height: 720, width: 1720, bitrate: 1701642, videoCodec: 'avc1.4d4020', audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 720, width: 1720, bitrate: 2212045, videoCodec: 'avc1.4d4020', audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } },
	{ height: 360, width: 860, bitrate: 662140, videoCodec: 'avc1.4d401e', audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } },
	{ height: 360, width: 860, bitrate: 1172543, videoCodec: 'avc1.4d401e', audioCodec: 'ec-3', attrs: { AUDIO: 'audio_ec3' } }
];
const avcIndices = [2, 3, 4, 5, 6, 7];
assert.deepEqual(menuLevels(doomsday, avcIndices), [
	{ index: 2, height: 1080, width: 2580, bitrate: 3406319 },
	{ index: 4, height: 720, width: 1720, bitrate: 1701642 },
	{ index: 6, height: 360, width: 860, bitrate: 662140 }
]);
assert.equal(menuLevels(doomsday, avcIndices).some((one) => one.height > 1080), false, 'no 4K HEVC row');
assert.deepEqual(menuLevels(showbox, [0, 1, 2, 3, 4, 5]), [
	{ index: 4, height: 1080, width: 0, bitrate: 0 },
	{ index: 2, height: 720, width: 0, bitrate: 0 },
	{ index: 0, height: 360, width: 0, bitrate: 0 }
], 'one row per height, clear audio level');
assert.deepEqual(menuLevels(doomsday, [1, 3]), [
	{ index: 1, height: 1608, width: 3840, bitrate: 9518477 },
	{ index: 3, height: 1080, width: 2580, bitrate: 3916722 }
], 'a Dolby-only copy still offers its levels');
assert.deepEqual(menuLevels([], []), []);
console.log('ok   Resolution menu shows playable heights once, clear audio');

// The whole mixed ladder on a device that decodes HEVC: a 4K Showbox file standing in for 1080p
// starts on its ~9 Mbps 4K HEVC level (AAC) when the device decodes HEVC and the network isn't weak
// (Showbox pieces now come over up to 20 connections, enough for Febbox's ~13 Mbps). Heavier 4K
// levels, weak connections or no HEVC stay on 1080p H.264. 4K is always in the Resolution menu.
const allIndices = doomsday.map((_, i) => i);
assert.deepEqual(playableLevelIndices(doomsday, false), avcIndices);
assert.deepEqual(playableLevelIndices(doomsday, true), allIndices);
assert.equal(isHevcLevel(doomsday[0]), true);
assert.equal(isHevcLevel(doomsday[2]), false);
assert.deepEqual(menuLevels(doomsday, allIndices), [
	{ index: 0, height: 1608, width: 3840, bitrate: 9008074 },
	{ index: 2, height: 1080, width: 2580, bitrate: 3406319 },
	{ index: 4, height: 720, width: 1720, bitrate: 1701642 },
	{ index: 6, height: 360, width: 860, bitrate: 662140 }
], 'with HEVC support the Resolution menu also offers 4K, on clear audio');
assert.equal(clearAudioLevel(doomsday, allIndices, chooseStartLevel(doomsday, allIndices, '1080p')), 2, 'a plain 1080p pick uses 1080p H.264 AAC');
assert.equal(chooseStartLevel(doomsday, allIndices, '1080p', { standIn: true, canHevc: true }), 1);
assert.equal(clearAudioLevel(doomsday, allIndices, chooseStartLevel(doomsday, allIndices, '1080p', { standIn: true, canHevc: true })), 0, 'a 4K Showbox stand-in starts on 4K HEVC AAC when it fits');
assert.equal(chooseStartLevel(doomsday, allIndices, '1080p', { standIn: true, canHevc: false }), 3);
assert.equal(clearAudioLevel(doomsday, allIndices, chooseStartLevel(doomsday, allIndices, '1080p', { standIn: true, canHevc: false })), 2);
assert.equal(clearAudioLevel(doomsday, avcIndices, chooseStartLevel(doomsday, avcIndices, '1080p', { standIn: true, canHevc: false })), 2, 'without HEVC support it stays on 1080p H.264 AAC');
assert.equal(clearAudioLevel(doomsday, allIndices, chooseStartLevel(doomsday, allIndices, '720p')), 4, '720p preference stays on 720p');
assert.equal(clearAudioLevel(doomsday, allIndices, chooseStartLevel(doomsday, allIndices, '4K')), 0, '4K preference starts on 4K HEVC AAC');
// Heavier 4K level (15 Mbps) stays manual; a Dolby-only 4K level doesn't auto-start.
const heavy = doomsday.map((l, i) => (i < 2 ? { ...l, bitrate: 15_000_000 + i * 100_000, audioCodec: 'mp4a.40.2', attrs: { AUDIO: 'audio_aac' } } : l));
assert.equal(clearAudioLevel(heavy, allIndices, chooseStartLevel(heavy, allIndices, '1080p', { standIn: true, canHevc: true })), 2, 'a 15 Mbps 4K level is not auto-started');
const dolby4k = [doomsday[1], doomsday[3]];
assert.equal(clearAudioLevel(dolby4k, [0, 1], chooseStartLevel(dolby4k, [0, 1], '1080p', { standIn: true, canHevc: true })), 1, 'Dolby-only 4K stays manual');
assert.equal(levelBelow(doomsday, allIndices, 0), 3, 'from 4K HEVC, the next lower is 1080p H.264 (not by index)');
assert.equal(levelBelow(doomsday, avcIndices, 2), 5, 'from 1080p H.264, the next lower is 720p H.264');
assert.equal(levelBelow(doomsday, avcIndices, 6), -1);
console.log('ok   mixed HEVC/AVC ladders auto-start 4K only when it fits, and offer it in the menu');
