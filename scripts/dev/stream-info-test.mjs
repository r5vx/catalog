// Stream info on screen keeps the player's own notes, without Showbox's raw provider chatter
// (the signed-in player answering "please login", cookie names, the download endpoint's JSON) and
// without saying the same fatal error three times. The raw text still goes in problem reports.
// node scripts/dev/stream-info-test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const { streamInfoText } = await import('../../src/lib/streamInfo.ts');
const { isHevcName } = await import('../../src/lib/watch.ts');

// Report #356, a Showbox x265 copy whose picture decoder kept failing.
const memories = 'vi: refused:{"code":-1,"msg":"please login"} | ck:ci,PHPSESSID | bw-player: {"code":-1,"msg":"please login"} | e-player 200 | e-player: {"code":-1,"msg":"please login"} | player 200 | master (6 lvl: 1964x1080/?, 1310x720/avc1.4d4020,mp4a.40.2) | hls: 5 lvl (654×360/?, 1310×720/avc1,mp4a, 1964×1080/?), 0 sub tracks | fatal: mediaError/bufferAppendError | fatal: mediaError/bufferAddCodecError | fatal: mediaError/bufferAddCodecError';
const clean = streamInfoText(memories);
for (const noise of ['vi:', 'please login', 'ck:ci', 'PHPSESSID', 'bw-player', 'e-player', 'player 200', 'master (', 'dl ']) {
	assert.equal(clean.includes(noise), false, `Stream info hides "${noise}": ${clean}`);
}
assert.equal(clean, 'hls: 5 lvl (654×360/?, 1310×720/avc1,mp4a, 1964×1080/?), 0 sub tracks | fatal: mediaError/bufferAppendError | fatal: mediaError/bufferAddCodecError', 'one line of each player note, each fatal error once');

// Report #353, the download endpoint at its limit: still raw in the report, not shown as chatter.
const southPark = 'vi: refused:{"code":-1,"msg":"please login"} | bw-player: {"code":-1,"msg":"please login"} | player err: The operation was aborted due to timeout | dl 200 | dl: {"code":0,"msg":"Exceeding the limit of 10 files, please use the app to download"}';
assert.equal(streamInfoText(southPark), '', 'nothing worth showing from a failed Showbox lookup');

// Before the player has a manifest, the master line is the useful one.
assert.equal(streamInfoText('vi: refused | master (2 lvl: 1920x1080/avc1, 1280x720/avc1) | cached'), 'master (2 lvl: 1920x1080/avc1, 1280x720/avc1) | cached');
// A fresh link's clean notes stay, and the same note twice is said once.
assert.equal(streamInfoText('cached | Showbox copy 2.1 Mbps: Vidfast 6.3 Mbps | cached'), 'cached | Showbox copy 2.1 Mbps: Vidfast 6.3 Mbps');

// Showbox x265 files are HEVC (skipped on devices that can't decode it), H.264 ones aren't.
assert.equal(isHevcName('Memorzu.1995.JAPANESE.REMASTERED.1080p.BluRay.x265-VXT.mp4'), true);
assert.equal(isHevcName('Akira.1988.2160p.HDR.5.10bit.mkv'), false);
assert.equal(isHevcName('Show.HEVC.1080p.mp4'), true);
assert.equal(isHevcName('Show.H265.720p.mp4'), true);
assert.equal(isHevcName('Akira.1988.1080p.BluRay.H264.AAC-RARBG.mp4'), false);
assert.equal(isHevcName('South.Park.S08E14.1080p.WEB-DL.AVC-jhonny2.mkv'), false);

console.log('ok   Stream info is clean and deduplicated; HEVC file names are recognised');
