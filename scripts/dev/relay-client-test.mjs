/**
 * The phone's side of video through the computer's relay (src/lib/fetchAhead.ts), without a browser:
 *  - relayed pieces are not asked for twice (the computer already fetches once; a second ask only takes
 *    another connection of the browser's six);
 *  - relayed downloads ahead share a small total pool (reports #358–#361: six ahead filled every
 *    connection, so the piece the video waited for queued behind them);
 *  - while a relayed piece is loading, the stall watch is told not to restart and throw it away.
 *   node scripts/dev/relay-client-test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

let failed = 0;
const check = (name, ok, more = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` A� ${more}`}`);
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

class FakeLoader {
	constructor() {
		this.stats = { loading: { start: 0, first: 0, end: 0 }, loaded: 0, total: 0 };
	}
	load(context, config, callbacks) {
		this.plain = { context, config, callbacks };
	}
	abort() {}
	destroy() {}
}
globalThis.__Hls = { DefaultConfig: { loader: FakeLoader } };
globalThis.location = { href: 'http://phone.test/watch', hostname: 'phone.test' };
let code = readFileSync(new URL('../../src/lib/fetchAhead.ts', import.meta.url), 'utf8');
code = code
	.replace(/^import Hls from 'hls\.js';$/m, 'const Hls = globalThis.__Hls;')
	.replace(/^import \{ RELAY_PIECE_TIMEOUT_MS \}.*$/m, 'const RELAY_PIECE_TIMEOUT_MS = 30000;')
	.replace(/^import type .*$/m, '');
const client = await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(code)).toString('base64')}`);

const relay = (n, kind = 'v') => `/api/watch/relay?u=${encodeURIComponent(`https://video.test/${kind}${n}.ts`)}&copy=${encodeURIComponent('vidrift:movie:1:0:0:avc')}&n=${n}`;
const bytes = new Uint8Array(2000);
const response = () => new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });

const waits = new Map();
const calls = [];
const headersSeen = [];
globalThis.fetch = (url, init) => {
	const address = String(url);
	calls.push(address);
	headersSeen.push(init?.headers ?? null);
	if (!waits.has(address)) waits.set(address, []);
	return new Promise((resolve, reject) => waits.get(address).push({ resolve, reject }));
};
const release = (address) => {
	for (const one of waits.get(address) ?? []) one.resolve(response());
	waits.delete(address);
};
const reject = (address) => {
	for (const one of waits.get(address) ?? []) one.reject(new Error('not wanted'));
	waits.delete(address);
};

const media = { buffered: { length: 1 }, seeking: false, readyState: 4, currentTime: 0, playbackRate: 1 };
const videoFragments = Array.from({ length: 8 }, (_, n) => ({ sn: n, start: n * 6, end: n * 6 + 6, duration: 6, type: 'video', level: 0, byteRange: [], url: relay(n) }));
const audioFragments = Array.from({ length: 8 }, (_, n) => ({ sn: n, start: n * 6, end: n * 6 + 6, duration: 6, type: 'audio', level: 0, byteRange: [], url: relay(n, 'a') }));
const player = {
	media,
	levels: [{ details: { startSN: 0, fragments: videoFragments } }],
	audioTracks: [{ details: { startSN: 0, fragments: audioFragments } }],
	currentLevel: 0,
	loadLevel: 0
};
const Loader = client.fetchAheadLoader(() => player, () => {});
const config = { loadPolicy: {} };
const callbacks = { onSuccess() {}, onError() {}, onTimeout() {}, onProgress() {} };
const context = (frag) => ({ url: frag.url, frag, type: 2, responseType: 'arraybuffer', rangeStart: 0, rangeEnd: 0 });

// At 30 s ahead (not needed soon), the player fetches two pieces ahead on the first load.
const first = new Loader();
first.load(context(videoFragments[5]), config, callbacks);
check('two picture pieces fetched ahead through the relay', calls.length === 2, calls);
check('pieces fetched ahead tell the computer how far ahead they are', calls.length === 2 && headersSeen[0]?.['X-Needed-In'] === '6.0' && headersSeen[1]?.['X-Needed-In'] === '12.0', headersSeen);
check('while the relayed piece is loading, the stall watch knows', client.waitingForRelayPiece());
const audio = new Loader();
audio.load(context(audioFragments[5]), config, callbacks);
check('sound ahead shares the relay pool (one more, three in all)', calls.length === 3, calls);
// The plain loaders for the current picture and sound finish: the relay wait clears.
const finished = { data: new ArrayBuffer(2000) };
first.plain.callbacks.onSuccess(finished, first.stats, first.plain.context, null);
audio.plain.callbacks.onSuccess(finished, audio.stats, audio.plain.context, null);
check('a finished relayed piece clears the wait', !client.waitingForRelayPiece());

// Release the prefetched pieces so no timers remain.
for (const address of [...waits.keys()]) release(address);
await wait(50);
// Their entries settled, so the pool is free again; test an urgent piece (the video waits for it).
media.readyState = 1;
media.buffered = { length: 0 };
const urgentFrag = videoFragments[2];
const urgentUrl = urgentFrag.url;
let succeeded = null;
const urgentCallbacks = { ...callbacks, onSuccess: (response) => (succeeded = response) };
const urgent = new Loader();
const before = calls.length;
urgent.load(context(urgentFrag), config, urgentCallbacks);
check('the waited-for piece is requested once', calls.length === before + 1 && calls.at(-1) === urgentUrl, calls.slice(before));
check('and the stall watch knows it is coming from the relay', client.waitingForRelayPiece());
await wait(4200);
check('no second copy is asked for through the relay', calls.filter((one) => one === urgentUrl).length === 1, calls.filter((one) => one === urgentUrl).length);
release(urgentUrl);
await wait(100);
check('the piece is handed to the player', succeeded?.data?.byteLength === 2000, succeeded?.data?.byteLength);
check('and the wait clears once here', !client.waitingForRelayPiece());
for (const address of [...waits.keys()]) reject(address);
await wait(50);
// The next episode's first piece is for later: the computer fetches it in its own order.
const beforeNext = calls.length;
client.fetchNextStart([{ url: relay(9), kind: 'video', seconds: 6 }]);
await wait(20);
check('the next episode piece is marked as for later', calls.length === beforeNext + 1 && headersSeen.at(-1)?.['X-Needed-In'] === 'later', headersSeen.at(-1));
for (const address of [...waits.keys()]) reject(address);
await wait(50);

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
