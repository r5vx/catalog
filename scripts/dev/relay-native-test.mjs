// Run after npm run build. Requires FFmpeg; never calls a provider or opens the real database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'catalog-relay-'));
const cwd = process.cwd();
process.chdir(dir);
process.env.CATALOG_DB = ':memory:';
const host = 'https://fixture.vidrift.net';
const send = process.send;
const paths = [];
process.send = (message) => {
	assert.equal(message.type, 'live-capture');
	const path = new URL(message.page).pathname;
	paths.push(path);
	const url = path.startsWith('/cast/') ? host + '/live.m3u8' : '';
	queueMicrotask(() => process.emit('message', { type: 'live-capture-result', id: message.id, url }));
	return true;
};
let reply;
globalThis.fetch = async (url, options) => {
	assert.equal(new URL(url).origin, host, 'no network access');
	return reply(options);
};
const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], {windowsHide: true});
const rejectStatus = status => e => e.status === status;
try {
	const { GET } = await import('../../.svelte-kit/output/server/entries/endpoints/api/watch/relay/_server.ts.js');
	const relay = (path, range) => {
		const url = new URL('http://catalog.test/api/watch/relay');
		url.searchParams.set('u', host + path);
		return GET({ url, request: new Request(url, { headers: range ? {Range: range} : {} }) });
	};
	// Force the page signature and MP4 box to straddle separate chunks.
	const split = (bytes, headers, status = 200) => new Response(new ReadableStream({start(c) {
		c.enqueue(bytes.subarray(0, 3)); c.enqueue(bytes.subarray(3)); c.close();
	}}), {status, headers});
	for (const label of ['text/html', 'video/mp4', 'application/octet-stream']) {
		reply = () => split(Buffer.from('\ufeff  \n<!DOCTYPE HTML><html>Loading player</html>'), {'Content-Type': label});
		await assert.rejects(() => relay('/episode'), rejectStatus(502));
	}
	reply = () => new Response('Verification required', {headers: {'cf-mitigated': 'challenge'}});
	await assert.rejects(() => relay('/episode'), rejectStatus(403));
	reply = () => new Response('Blocked', {status: 403});
	await assert.rejects(() => relay('/episode'), rejectStatus(403));
	// A redirect without a Location comes back as the 302 itself: not a status error() accepts.
	reply = () => new Response(null, {status: 302});
	await assert.rejects(() => relay('/episode'), rejectStatus(502));

	const clip = ['-f','lavfi','-i','color=c=black:s=96x64:r=12:d=1','-c:v','libx264','-threads','1'];
	const film = ffmpeg([...clip, '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
	reply = () => split(film, {'Content-Type':'text/html'});
	const mp4 = await relay('/film', 'bytes=0-');
	assert.equal(mp4.headers.get('Content-Type'), 'video/mp4');
	const bytes = Buffer.from(await mp4.arrayBuffer());
	assert.deepEqual(bytes, film);
	execFileSync('ffmpeg', ['-v','error','-xerror','-i','pipe:0','-f','null','-'], {input:bytes,windowsHide:true});
	const start = Math.floor(film.length / 2);
	reply = options => {
		assert.equal(new Headers(options.headers).get('Range'), `bytes=${start}-`);
		return split(film.subarray(start), {'Content-Type':'video/mp4','Content-Range':`bytes ${start}-${film.length - 1}/${film.length}`}, 206);
	};
	const seek = await relay('/film', `bytes=${start}-`);
	assert.equal(seek.status, 206);
	assert.deepEqual(Buffer.from(await seek.arrayBuffer()), film.subarray(start));

	const segment = ffmpeg([...clip,'-f','mpegts','pipe:1']);
	reply = () => split(Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart.ts\n#EXT-X-ENDLIST'), {'Content-Type':'text/html'});
	const playlist = await relay('/index.m3u8');
	assert.match(playlist.headers.get('Content-Type'), /mpegurl/);
	const line = (await playlist.text()).split('\n').find(l => l.startsWith('/api/watch/relay?'));
	assert.ok(line);
	const part = new URL(new URL(line, 'http://catalog.test').searchParams.get('u'));
	assert.equal(part.href, host + '/part.ts');
	reply = () => split(segment, {'Content-Type':'text/html'});
	assert.deepEqual(Buffer.from(await (await relay(part.pathname)).arrayBuffer()), segment);

	// A piece downloaded ahead that is still on its way: the answer must come back at once (the
	// player times out in 12 s with nothing back), with the piece's bytes following when they
	// arrive (report #335). The copy's job is made by serving its playlist.
	const copy = 'vidrift:movie:99001:0:0:avc';
	reply = () => split(Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nslow.ts\n#EXT-X-ENDLIST'), {'Content-Type':'application/vnd.apple.mpegurl'});
	const slowList = new URL('http://catalog.test/api/watch/relay');
	slowList.searchParams.set('u', host + '/slow.m3u8');
	slowList.searchParams.set('copy', copy);
	const listed = await GET({url: slowList, request: new Request(slowList)});
	const slowLine = (await listed.text()).split('\n').find(l => l.startsWith('/api/watch/relay?'));
	assert.ok(slowLine);
	const slowUrl = new URL(slowLine, 'http://catalog.test');
	let releasePiece;
	let pieceAsked = false;
	let pieceDone = false;
	const held = new Promise(resolve => { releasePiece = resolve; });
	reply = async () => {
		pieceAsked = true;
		await held;
		pieceDone = true;
		return new Response(segment, {status: 200, headers: {'Content-Type':'video/mp2t', 'Content-Length': String(segment.length)}});
	};
	const answered = await Promise.race([
		GET({url: slowUrl, request: new Request(slowUrl)}),
		new Promise((_, reject) => setTimeout(() => reject(new Error('relay waited for the whole piece before answering')), 1500))
	]);
	assert.equal(answered.status, 200);
	assert.equal(pieceAsked, true);
	assert.equal(pieceDone, false, 'the answer came before the piece had finished downloading');
	releasePiece();
	assert.deepEqual(Buffer.from(await answered.arrayBuffer()), segment);
	reply = () => new Response('', {status: 404});
	console.log('Relay passed: web-player HTML, challenges and a bare 302 refused; MP4 decoded, range seek, HLS segment bytes preserved; a slow piece answers at once and streams when it arrives.');

	const { GET: live } = await import('../../.svelte-kit/output/server/entries/endpoints/api/live/playlist/_server.ts.js');
	reply = () => new Response('#EXTM3U\n#EXTINF:4,\npiece.ts\n');
	for (const ch of [11, 22]) {
		const url = new URL(`http://catalog.test/api/live/playlist?ch=${ch}`);
		const answer = await live({ url });
		assert.equal(answer.status, 200);
		assert.match(await answer.text(), /^\/api\/watch\/relay\?u=.*piece\.ts$/m);
	}
	assert.deepEqual(paths, ['/stream/stream-11.php', '/cast/stream-11.php', '/stream/stream-22.php', '/cast/stream-22.php']);
	console.log('Live: a failed DaddyLive capture tries exactly one more player, at once, and does not affect the next channel.');
} finally {
	if (send) process.send = send;
	else delete process.send;
	process.chdir(cwd);
	rmSync(dir, {recursive:true, force:true});
}
