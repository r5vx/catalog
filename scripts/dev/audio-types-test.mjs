// Offline checks for the sound auto-timing hears, across audio layouts and playlists.
// Run: node scripts/dev/audio-types-test.mjs  (uses ffmpeg's AAC encoder and decoder)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { registerHooks } from 'node:module';
import { createCipheriv } from 'node:crypto';
import ts from 'typescript';

registerHooks({
	resolve(id, ctx, next) {
		if (id.startsWith('./') && !id.includes('.', 2) && ctx.parentURL?.endsWith('.ts')) id += '.ts';
		return next(id, ctx);
	},
	load(url, ctx, next) {
		if (!url.endsWith('.ts')) return next(url, ctx);
		return { shortCircuit: true, format: 'module', source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
			compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
		}).outputText };
	}
});

const { monoChannels } = await import('../../src/lib/audioChannels.ts');
const { aacTrackOf, adtsOf } = await import('../../src/lib/aacFrames.ts');
const { readSoundTrack, soundTrackIn, soundBetween } = await import('../../src/lib/soundTrack.ts');
const { TsReader, tsSoundAt } = await import('../../src/lib/liveCaptionTiming.ts');

// 1. Mono downmix: stereo average, 5.1/7.1 weighted toward the centre (dialogue), LFE left out.
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-5, `${what}: ${got} != ${want}`);
assert.deepEqual([...monoChannels([])], []);
const mono = monoChannels([Float32Array.of(0.2, -0.4)]);
near(mono[0], 0.2, 'mono passes L'); near(mono[1], -0.4, 'mono passes R');
const stereo = monoChannels([Float32Array.of(0.6, 0.2), Float32Array.of(0.2, -0.2)]);
near(stereo[0], 0.4, 'stereo average L'); near(stereo[1], 0, 'stereo average R');
const five = monoChannels([Float32Array.of(1,0), Float32Array.of(1,0), Float32Array.of(1,0), Float32Array.of(1,0), Float32Array.of(1,0), Float32Array.of(1,0)]);
near(five[0], 0.5 + 0.5 + Math.SQRT1_2 + 0 + 2 * 0.3535533905932738, '5.1 weighted sum');
const centreOnly = monoChannels([Float32Array.of(0), Float32Array.of(0), Float32Array.of(1), Float32Array.of(0), Float32Array.of(0), Float32Array.of(0)]);
near(centreOnly[0], Math.SQRT1_2, '5.1 centre is not buried'); near(monoChannels([Float32Array.of(0), Float32Array.of(0), Float32Array.of(0), Float32Array.of(1), Float32Array.of(0), Float32Array.of(0)])[0], 0, 'LFE left out');
const sevenOne = monoChannels([Float32Array.of(0), Float32Array.of(0), Float32Array.of(1), Float32Array.of(0), Float32Array.of(0), Float32Array.of(0), Float32Array.of(0), Float32Array.of(0)]);
near(sevenOne[0], Math.SQRT1_2, '7.1 centre'); near(monoChannels([Float32Array.of(1), Float32Array.of(0), Float32Array.of(0), Float32Array.of(1)])[0], 0.5 + 0.3535533905932738, 'quad surrounds');
near(monoChannels([Float32Array.of(1), Float32Array.of(1), Float32Array.of(1)])[0], 1, 'unknown 3-channel layout averages');

// 2. Fragmented-MP4 AAC pieces become ADTS AAC for every common layout/sample rate.
const root = mkdtempSync(join(tmpdir(), 'audio-types-'));
try {
	const layouts = [
		{ name: 'stereo-48k', rate: 48000, channels: 2, rateIndex: 3 },
		{ name: 'mono-44.1k', rate: 44100, channels: 1, rateIndex: 4 },
		{ name: 'mono-22.05k', rate: 22050, channels: 1, rateIndex: 7 },
		{ name: '5.1-48k', rate: 48000, channels: 6, rateIndex: 3 },
		// (FFmpeg makes 8 channels; AAC's channel configuration 7 means 7.1, which aacTrackOf reports.)
		{ name: '7.1-48k', rate: 48000, channels: 8, trackChannels: 7, rateIndex: 3 }
	];
	for (const one of layouts) {
		const dir = join(root, one.name); mkdirSync(dir, { recursive: true });
		execFileSync('ffmpeg', [
			'-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
			'-ar', String(one.rate), '-ac', String(one.channels), '-c:a', 'aac', '-b:a', '128k',
			'-f', 'hls', '-hls_segment_type', 'fmp4', '-hls_time', '2', '-hls_playlist_type', 'vod',
			'-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', 'seg%d.m4s', 'p.m3u8'
		], { cwd: dir, stdio: 'pipe', windowsHide: true });
		const track = aacTrackOf(readFileSync(join(dir, 'init.mp4')));
		assert.ok(track, `${one.name}: AAC track found in init segment`);
		assert.equal(track.profile, 2, `${one.name}: AAC-LC profile`);
		assert.equal(track.rateIndex, one.rateIndex, `${one.name}: sample rate index`);
		assert.equal(track.channels, one.trackChannels ?? one.channels, `${one.name}: channel count`);
		const segments = readdirSync(dir).filter((name) => /^seg\d+\.m4s$/.test(name)).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
		assert.ok(segments.length >= 2, `${one.name}: segments made`);
		const frames = segments.map((name) => adtsOf(track, readFileSync(join(dir, name))));
		assert.ok(frames.every(Boolean), `${one.name}: every fragment converts to ADTS AAC`);
		// Two fragments in one piece (more than one moof) convert the same as one at a time.
		if (segments.length >= 2) {
			const pair = adtsOf(track, Buffer.concat([readFileSync(join(dir, segments[0])), readFileSync(join(dir, segments[1]))]));
			assert.deepEqual(Buffer.from(pair), Buffer.concat([frames[0], frames[1]]), `${one.name}: multi-moof piece`);
		}
		const duration = readFileSync(join(dir, 'p.m3u8'), 'utf8').split('\n')
			.filter((line) => line.startsWith('#EXTINF:'))
			.reduce((sum, line) => sum + parseFloat(line.slice(8)), 0);
		const adts = Buffer.concat(frames);
		const pcm = execFileSync('ffmpeg', ['-v', 'error', '-f', 'aac', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', 'pipe:1'], { input: adts, maxBuffer: 50e6, windowsHide: true });
		const decoded = pcm.length / 4 / one.rate;
		assert.ok(Math.abs(decoded - duration) < 0.12, `${one.name}: decodes to its playlist length (${decoded.toFixed(3)} vs ${duration.toFixed(3)})`);
	}

	// 3. MPEG-TS with 5.1 AAC: sound is read out with its layout, at the right time.
	const tsFile = join(root, 'testsrc51.ts');
	execFileSync('ffmpeg', [
		'-v', 'error', '-y',
		'-f', 'lavfi', '-i', 'testsrc=duration=3:size=64x36:rate=10',
		'-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
		'-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '10',
		'-ar', '48000', '-ac', '6', '-c:a', 'aac', '-f', 'mpegts', tsFile
	], { stdio: 'pipe', windowsHide: true });
	const reader = new TsReader(false);
	const read = reader.read(new Uint8Array(readFileSync(tsFile)));
	assert.ok(read.sound && read.firstVideoPts !== null, 'TS 5.1 sound and picture read');
	assert.ok(read.sound.adts.length > 1000);
	const tsPcm = execFileSync('ffmpeg', ['-v', 'error', '-f', 'aac', '-i', 'pipe:0', '-f', 'f32le', '-ac', '1', 'pipe:1'], { input: Buffer.from(read.sound.adts), maxBuffer: 20e6, windowsHide: true });
	const placed = tsSoundAt(0, read);
	assert.ok(Math.abs(placed) < 0.5, `TS 5.1 sound starts with its picture, placed ${placed.toFixed(2)}s`);
	assert.ok(tsPcm.length / 4 > 48000 * 2.5, 'TS 5.1 ADTS decodes');
} finally {
	rmSync(root, { recursive: true, force: true });
}

// 4. AES-128 encrypted MPEG-TS pieces (Pluto TV): decrypt, pull out the AAC, keep sequence IVs.
{
	const ts = execFileSync('ffmpeg', [
		'-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
		'-c:a', 'aac', '-f', 'mpegts', 'pipe:1'
	], { maxBuffer: 20e6, windowsHide: true });
	const cut = 188 * Math.max(1, Math.floor(ts.length / 188 / 2));
	const plain = [ts.subarray(0, cut), ts.subarray(cut)];
	const key = Buffer.from(Array.from({ length: 16 }, (_, i) => (i * 11 + 3) & 0xff));
	const ivs = [7, 8].map((sequence) => {
		const iv = Buffer.alloc(16);
		iv.writeBigUInt64BE(BigInt(sequence), 8);
		return iv;
	});
	const encrypted = plain.map((piece, i) => {
		const cipher = createCipheriv('aes-128-cbc', key, ivs[i]);
		return Buffer.concat([cipher.update(piece), cipher.final()]);
	});
	const playlist = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:7
#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"
#EXTINF:1.5,
/seg0.ts
#EXTINF:1.5,
/seg1.ts
`;
	const oldLocation = globalThis.location;
	const oldFetch = globalThis.fetch;
	const oldAudioContext = globalThis.OfflineAudioContext;
	let decoded = null;
	try {
		globalThis.location = { href: 'http://catalog.test/watch', origin: 'http://catalog.test' };
		globalThis.OfflineAudioContext = class {
			constructor(_channels, _length, rate) { this.rate = rate; }
			async decodeAudioData(buffer) {
				decoded = Buffer.from(buffer);
				const length = Math.round(this.rate * 3);
				return { length, numberOfChannels: 1, getChannelData: () => new Float32Array(length) };
			}
		};
		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.endsWith('/audio.m3u8')) return new Response(playlist);
			if (url.endsWith('/key.bin')) return new Response(key);
			if (url.endsWith('/seg0.ts')) return new Response(encrypted[0]);
			if (url.endsWith('/seg1.ts')) return new Response(encrypted[1]);
			throw new Error('unexpected fetch ' + url);
		};
		const track = await readSoundTrack('http://catalog.test/audio.m3u8');
		assert.ok(track?.pieces[0].key && track.pieces[1].key, 'encrypted pieces carry their key');
		assert.equal(Buffer.from(track.pieces[0].key.iv).toString('hex'), '00000000000000000000000000000007', 'first piece uses its media sequence IV');
		assert.equal(Buffer.from(track.pieces[1].key.iv).toString('hex'), '00000000000000000000000000000008', 'second piece uses the next sequence IV');
		const sound = await soundBetween(track, 0, 3, 16000);
		const reader = new TsReader(false);
		const expected = Buffer.concat(plain.map((piece) => {
			const read = reader.read(new Uint8Array(piece));
			return read.sound ? Buffer.from(read.sound.adts) : Buffer.alloc(0);
		}));
		assert.deepEqual(decoded, expected, 'AES-128 TS pieces decrypt to the same ADTS AAC as the plain TS');
		assert.equal(sound.expected, 3);
	} finally {
		globalThis.location = oldLocation;
		globalThis.fetch = oldFetch;
		globalThis.OfflineAudioContext = oldAudioContext;
	}
}

// 5. Separate HLS audio track selection: language labels normalized, Dolby groups ignored, selected rendition kept.
const oldLocation = globalThis.location;
const oldFetch = globalThis.fetch;
try {
	globalThis.location = { href: 'http://catalog.test/watch' };
	const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",GROUP-ID="audio_aac",NAME="English 5.1",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="6",URI="/audio-en-51.m3u8?copy=en51"
#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en-US",GROUP-ID="audio_aac",NAME="English stereo",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="/audio-en-2.m3u8?copy=en2"
#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="ja",GROUP-ID="audio_aac",NAME="Japanese",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="/audio-ja.m3u8?copy=ja"
#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",GROUP-ID="audio_aac",NAME="English #2",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="/api/watch/relay?copy=en2b"
#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",GROUP-ID="audio_ec3",NAME="English E-AC-3",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="6",URI="/audio-en-ec3.m3u8?copy=ec3"
#EXT-X-STREAM-INF:BANDWIDTH=3000000,CODECS="avc1.4d4028,mp4a.40.2",AUDIO="audio_aac"
/video.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3400000,CODECS="avc1.4d4028,ec-3",AUDIO="audio_ec3"
/video-ec3.m3u8`;
	const base = 'http://catalog.test/watch?title=x';
	globalThis.fetch = async (input) => {
		const url = String(input);
		if (url !== base) throw new Error('unexpected fetch ' + url);
		return new Response(master, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
	};
	// (The master URL is the page-relative stream address; its whole form resolves against location.)
	const pick = (lang, rendition) => soundTrackIn('/api/watch/stream?share_key=x', lang, undefined, rendition);
	// soundTrackIn expects the master fetch at that address: make the mock answer it too.
	globalThis.fetch = async (input) => {
		const url = String(input);
		if (!url.startsWith('http://catalog.test/api/watch/stream')) throw new Error('unexpected fetch ' + url);
		return new Response(master, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
	};
	assert.equal(await pick('English'), 'http://catalog.test/audio-en-2.m3u8?copy=en2', 'English label matches en-US stereo, skips 5.1 and E-AC-3');
	assert.equal(await pick('en'), 'http://catalog.test/audio-en-2.m3u8?copy=en2', 'en code prefers stereo AAC');
	assert.equal(await pick('ja'), 'http://catalog.test/audio-ja.m3u8?copy=ja', 'Japanese picks Japanese, not default English');
	assert.equal(await pick('Japanese'), 'http://catalog.test/audio-ja.m3u8?copy=ja', 'language name matches code');
	assert.equal(await pick(''), 'http://catalog.test/audio-en-51.m3u8?copy=en51', 'no language: default AAC (not E-AC-3)');
	assert.equal(await pick('en', 'http://catalog.test/audio-en-51.m3u8?copy=en51'), 'http://catalog.test/audio-en-51.m3u8?copy=en51', 'selected 5.1 rendition is kept');
	assert.equal(await pick('en', 'http://catalog.test/api/watch/relay?copy=en2b'), 'http://catalog.test/api/watch/relay?copy=en2b', 'selected second English track is kept');
	assert.equal(await pick('fr'), 'http://catalog.test/audio-en-51.m3u8?copy=en51', 'unknown language falls back to default AAC');

	// Playlist reading: byte ranges, init range, gaps keep the clock.
	const playlist = `#EXTM3U
#EXT-X-MAP:URI="init.mp4",BYTERANGE="700@0"
#EXTINF:2.0,
#EXT-X-BYTERANGE:1000@700
seg.mp4
#EXTINF:3.0,
#EXT-X-GAP
gap.mp4
#EXTINF:2.5,
seg2.mp4
`;
	globalThis.fetch = async () => new Response(playlist, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
	const track = await readSoundTrack('http://catalog.test/audio.m3u8');
	assert.ok(track);
	assert.equal(track.init, 'http://catalog.test/init.mp4');
	assert.deepEqual(track.initRange, [0, 699]);
	assert.equal(track.pieces.length, 2, 'gap piece is not fetched');
	assert.deepEqual(track.pieces[0], { url: 'http://catalog.test/seg.mp4', at: 0, length: 2, range: [700, 1699] });
	assert.deepEqual(track.pieces[1], { url: 'http://catalog.test/seg2.mp4', at: 5, length: 2.5 });
	assert.equal(track.duration, 7.5);
} finally {
	globalThis.location = oldLocation;
	globalThis.fetch = oldFetch;
}
console.log('Audio types: mono/stereo/5.1/7.1 downmix, fMP4 AAC at 22–48 kHz, TS 5.1 placement and separate audio track choice passed.');
