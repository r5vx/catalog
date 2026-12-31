/**
 * A YouTube video through the computer, the server's half: opened from its start or from a place further in, the lists
 * the player gets while more of it comes, and what's kept of it afterwards. The hidden player is a stand-in:
 *   node scripts/dev/youtube-copy-test.mjs
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as files from 'node:fs/promises';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { loadTs } from './load-ts.mjs';

const dataDir = fs.mkdtempSync(path.join(tmpdir(), 'catalog-youtube-'));
const folder = (id) => path.join(dataDir, 'youtube', id);
const ID = 'abcdefghijk';

/** What the hidden player has written of a video: `kept`, stretches of seconds in pieces of 5. */
function written(id, kept, more = {}) {
	const pieces = (kind) => kept.flatMap(([from, to]) => Array.from({ length: Math.ceil((to - from) / 5) }, (_, i) => {
		const start = from + i * 5;
		return [start, Math.min(5, to - start), `${kind}-${start * 1000}.m4s`, 0];
	}));
	const track = (kind, codec) => ({ mime: `${kind}/mp4; codecs="${codec}"`, inits: [{ file: `${kind}-init0.mp4`, height: 1080 }], pieces: pieces(kind) });
	fs.mkdirSync(folder(id), { recursive: true });
	fs.writeFileSync(path.join(folder(id), 'index.json'), JSON.stringify({
		id, duration: 120, end: 0, done: false, error: null, height: 1080, best: 1080, log: [],
		video: kept.length ? track('video', 'avc1.640028') : null, audio: kept.length ? track('audio', 'mp4a.40.2') : null, ...more
	}));
}

/** The messages to the desktop app, and what happens at each look at the folder. */
let sent = [];
let looks = [];
process.env.CATALOG_DESKTOP = '1';
process.send = (message) => sent.push(message);
const realNow = Date.now;
let later = 0;
Date.now = () => realNow() + later;
const wait = async (ms) => {
	later += ms;
	looks.shift()?.();
};
const youtube = loadTs('src/lib/server/youtube.ts', {
	'./db': { dataDir }, './youtubeTranscript': { youtubeTranscriptTracks: async () => null }, 'node:fs': fs, 'node:path': path, 'node:fs/promises': files, 'node:timers/promises': { setTimeout: wait }
});
const { GET } = loadTs('src/routes/api/youtube/hls/[id]/[file]/+server.ts', { '$lib/youtubeDevice': { catalogDesktop: () => true }, '$lib/server/youtube': youtube });
const ask = async (file) => {
	const url = new URL(`http://catalog/api/youtube/hls/${ID}/${file}`);
	return GET({ url, params: { id: ID, file: url.pathname.split('/').pop() }, request: new Request(url) });
};
const text = async (file) => (await ask(file)).text();
/** A list's pieces, each with where it starts, and whether it's one that only stands for what's before. */
function listed(playlist) {
	let at = 0;
	let gap = false;
	const pieces = [];
	for (const line of playlist.split('\n')) {
		if (line === '#EXT-X-GAP') gap = true;
		else if (line.startsWith('#EXTINF:')) pieces.push({ at, gap, seconds: parseFloat(line.slice(8)) }), (at += parseFloat(line.slice(8)));
		else if (line && !line.startsWith('#')) (pieces.at(-1).file = line), (gap = false);
	}
	return pieces;
}

{
	// From its start: given out once four seconds of both are there. An earlier try's error isn't this one's.
	written(ID, [], { error: 'an earlier try' });
	looks = [() => written(ID, []), () => written(ID, [[0, 3]]), () => written(ID, [[0, 15]])];
	const opened = await youtube.openVideo(ID);
	assert.deepEqual([opened.url, opened.why, opened.from], [`/api/youtube/hls/${ID}/main.m3u8`, '', 0]);
	assert.deepEqual(sent, [{ type: 'youtube-capture', id: ID, dir: path.join(dataDir, 'youtube'), from: 0, resumeOnly: false }]);
	// Opened again: at once, from what's kept.
	looks = [];
	const before = later;
	assert.equal((await youtube.openVideo(ID, { at: 8 })).url, `/api/youtube/hls/${ID}/main.m3u8?at=8`);
	assert.equal(later, before);

	const main = await text('main.m3u8?at=8');
	assert.match(main, /#EXT-X-START:TIME-OFFSET=8,PRECISE=YES/);
	assert.match(main, /CODECS="avc1\.640028,mp4a\.40\.2",RESOLUTION=1920x1080/);
	assert.match(main, /\nvideo\.m3u8\n$/, 'everything from the start is there: listed from the start');
	const growing = await text('video.m3u8');
	assert.match(growing, /PLAYLIST-TYPE:EVENT/);
	assert.doesNotMatch(growing, /ENDLIST/);
	assert.equal(sent.at(-1).resumeOnly, true, 'each look at the list says somebody still watches');
	assert.deepEqual(await (await ask('length.json?at=8')).json(), { duration: 120, from: 0, until: 15 });
	console.log('From the start: once a few seconds are there, and the list grows.');
}
{
	// A place that isn't kept: the hidden player moves there, a little before it, and what's before is only stood for.
	sent = [];
	looks = [() => {}, () => written(ID, [[0, 15], [88, 98]]), () => written(ID, [[0, 15], [88, 108]])];
	const opened = await youtube.openVideo(ID, { at: 100 });
	assert.deepEqual([opened.url, opened.from, sent[0].from], [`/api/youtube/hls/${ID}/main.m3u8?at=100`, 88, 88]);
	const main = await text('main.m3u8?at=100');
	assert.match(main, /TIME-OFFSET=100,PRECISE=YES[^]*URI="audio\.m3u8\?from=88"[^]*\nvideo\.m3u8\?from=88\n$/);
	const first = await text('video.m3u8?from=88');
	const pieces = listed(first);
	const real = pieces.filter((piece) => !piece.gap);
	assert.deepEqual([real[0].file, Math.round(real[0].at * 100) / 100], ['video-88000.m4s', 88], 'the first piece stands where it belongs');
	assert.ok(pieces.filter((piece) => piece.gap).every((piece) => piece.seconds <= 5));
	assert.deepEqual(await (await ask('length.json?at=100')).json(), { duration: 120, from: 88, until: 108 });
	// Up to the end: the sound may stop a little before the picture (`end`), and the list says it's over.
	written(ID, [[0, 15], [88, 119]], { end: 119.4 });
	const last = await text('video.m3u8?from=88');
	assert.match(last, /PLAYLIST-TYPE:VOD/);
	assert.match(last, /#EXT-X-ENDLIST\n$/);
	const front = (list) => list.split('\n').filter((line) => !line.includes('PLAYLIST-TYPE'));
	assert.deepEqual(front(last).slice(0, front(first).length - 1), front(first).slice(0, -1), 'a list given out only grows at its end');
	// Its last seconds, and everything in between kept too.
	assert.equal((await youtube.openVideo(ID, { at: 118 })).from, 106);
	written(ID, [[0, 120]]);
	assert.equal((await youtube.openVideo(ID, { at: 100 })).from, 0);
	console.log('From a later place: opened there, timed as in the whole video, up to its end.');
}
{
	// Not starting: the reason, as an answer a player doesn't ask again by itself.
	fs.rmSync(folder(ID), { recursive: true });
	looks = [() => written(ID, []), () => written(ID, [], { error: 'its own reason' })];
	await assert.rejects(ask('main.m3u8?at=0'), (e) => e.status === 404 && e.message === 'its own reason');
	fs.rmSync(folder(ID), { recursive: true });
	looks = [];
	const before = later;
	assert.equal((await youtube.openVideo(ID)).why, "YouTube didn't start this video in time.");
	assert.ok(later - before >= 48_000 && later - before < 50_000);
	delete process.env.CATALOG_DESKTOP;
	assert.equal((await youtube.openVideo(ID)).why, 'YouTube playback needs Catalog open on the computer');
	process.env.CATALOG_DESKTOP = '1';
	for (const file of ['main.m3u8', 'video.m3u8', 'video-0.m4s', 'index.json', '..']) await assert.rejects(ask(file), (e) => e.status === 404);
	console.log('Not starting: said why, once.');
}
{
	// What stays on the disk: a piece handed out marks its video as watched just now.
	later = 0;
	const hoursAgo = (id, hours) => fs.utimesSync(folder(id), new Date(realNow() - hours * 3600_000), new Date(realNow() - hours * 3600_000));
	const video = (id, bytes, hours) => {
		fs.mkdirSync(folder(id), { recursive: true });
		fs.writeFileSync(path.join(folder(id), 'video-0.m4s'), Buffer.alloc(bytes));
		hoursAgo(id, hours);
	};
	const kept = () => fs.readdirSync(path.join(dataDir, 'youtube')).sort();
	/** Settings → Library's limit, what the episodes take of it, and the disk's free space, in thousands of bytes. */
	async function tidy({ limit = 1000, episodes = 0, free = 1e9 } = {}) {
		const { tidyVideos } = loadTs('src/lib/server/storage.ts', {
			'./db': { dataDir, dbPath: path.join(dataDir, 'library.db'), db: null }, './settings': { readSettings: () => ({}) }, './youtube': youtube,
			'./episodeDownloads': { downloadsAheadBytes: () => episodes * 1000, downloadsAheadLimitGb: () => (limit * 1000) / 1024 ** 3 }, 'node:fs': fs, 'node:path': path,
			'node:fs/promises': { ...files, statfs: async () => ({ bavail: free * 1000 + 5 * 1024 ** 3, bsize: 1 }) }
		});
		await tidyVideos();
		return kept();
	}
	video('newest-one', 300_000, 1);
	video('second-one', 300_000, 2);
	video('third-one-', 300_000, 3);
	video('yesterday-', 1000, 25);
	assert.deepEqual(await tidy(), ['newest-one', 'second-one', 'third-one-'], 'six hours after it was last watched');
	assert.deepEqual(await tidy({ episodes: 350 }), ['newest-one', 'second-one'], 'beside the episodes, within one limit');
	assert.deepEqual(await tidy({ free: -100 }), ['newest-one'], 'and 5 GB of the disk left free');
	assert.deepEqual(await tidy({ limit: 100 }), ['newest-one'], 'the one opened last stays, however large');
	hoursAgo('newest-one', 7);
	assert.equal((await youtube.keptPiece('newest-one', 'video-0.m4s')).length, 300_000);
	await new Promise((done) => setTimeout(done, 50));
	assert.deepEqual(await tidy(), ['newest-one'], 'watched just now');
	hoursAgo('newest-one', 7);
	assert.deepEqual(await tidy(), []);
	console.log('Kept: for six hours, the oldest first, never the one that may be playing.');
}
fs.rmSync(dataDir, { recursive: true, force: true });
console.log('YouTube copies passed.');
