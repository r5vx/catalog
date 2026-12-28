/**
 * The downloads queue (src/lib/server/downloads.ts) against a video server of its own that misbehaves: a link that runs
 * out and leads to another copy, a connection that drops, a part that's refused, a leftover of another file, a download
 * removed under way. Its minutes pass a thousand times faster here. Nothing goes out:
 *   node scripts/dev/downloads-test.mjs
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { loadTs } from './load-ts.mjs';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const dir = mkdtempSync(join(tmpdir(), 'catalog-downloads-'));
const [realTimeout, realNow] = [globalThis.setTimeout, Date.now];
const started = realNow();
const FASTER = 1000;
globalThis.setTimeout = (work, ms = 0, ...more) => realTimeout(work, ms >= 1000 ? ms / FASTER : ms, ...more);
Date.now = () => started + (realNow() - started) * FASTER;
const pause = (ms) => new Promise((done) => realTimeout(done, ms));

/* ------------------------------------------------ the video's server */
const PIECE = 1000;
const piece = (copy, n) => Buffer.alloc(PIECE, `${copy}${String(n).padStart(3, '0')} `);
const playlist = (copy, count) => `#EXTM3U\n#EXT-X-TARGETDURATION:6\n${Array.from({ length: count }, (_, n) => `#EXTINF:6,\n/${copy}/${n}`).join('\n')}\n#EXT-X-ENDLIST`;
const WHOLE = Buffer.alloc(20 * 1024 ** 2, 'whole file ');
let answer = () => null;
let asked = [];
const server = createServer((request, response) => {
	asked.push(request.url);
	const special = answer(request.url, request.headers.range);
	if (special === 'drop') return request.socket.destroy();
	if (typeof special === 'number') return void response.writeHead(special).end();
	const [, copy, what] = request.url.split('/');
	if (what === 'list') return void response.end(playlist(copy, copy === 'b' ? 12 : 10));
	if (copy === 'whole') {
		const [from, to] = /(\d+)-(\d+)/.exec(request.headers.range ?? '')?.slice(1).map(Number) ?? [0, WHOLE.length - 1];
		return void response.writeHead(206, { 'content-range': `bytes ${from}-${Math.min(to, WHOLE.length - 1)}/${WHOLE.length}` }).end(WHOLE.subarray(from, to + 1));
	}
	response.end(piece(copy, Number(what)));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

/* ------------------------------------------------ the queue itself, with its list in here */
const rows = new Map();
let next = 1;
let link = () => ({ url: '' });
const reports = [];
const node = Object.fromEntries(await Promise.all(['crypto', 'fs', 'path'].map(async (one) => [`node:${one}`, await import(`node:${one}`)])));
const downloads = loadTs('src/lib/server/downloads.ts', {
	...node,
	'mux.js': { mp4: { Transmuxer: class {
		constructor() { this.heard = null; }
		on(name, fn) { if (name === 'data') this.heard = fn; }
		push(bytes) { this.heard?.({ initSegment: Buffer.alloc(0), data: Buffer.from(bytes) }); }
		flush() {}
	} } },
	'./db': { dataDir: dir },
	'./db/queries': {
		addDownload: (one) => (rows.set(next, { ...one, id: next, state: 'waiting', donePieces: 0, totalPieces: 0, bytes: 0, error: null }), next++),
		deleteDownloadRow: (id) => rows.delete(id),
		findDownload: () => null,
		getDownload: (id) => rows.get(id) ?? null,
		listDownloads: () => [...rows.values()].map((one) => ({ ...one })),
		updateDownload: (id, more) => rows.has(id) && Object.assign(rows.get(id), more)
	},
	'./online': { reportProblem: (_kind, title, details) => reports.push({ title, ...details }) },
	'./streamLink': { streamLink: async (_key, _fid, fresh) => link(fresh) },
	'./replayAnswer': {},
	'$lib/i18n/languages': { languageNameOf: () => '' },
	'./downloadCaptions': { fetchCaptions: async () => null },
	'./ownFetch': { ownFetch: fetch },
	// (The pieces put one after another, to see whose they are.)
	'./mp4Flatten': { flattenToMp4: (made, out) => { const all = Buffer.concat(made.flatMap((one) => one.pieces.map((file) => readFileSync(file)))); writeFileSync(out, all); return all.length; } },
	'./readOpening': await import('../../src/lib/server/readOpening.ts')
});
const begin = (title, before) => {
	const folder = join(dir, 'downloads', String(next));
	mkdirSync(folder, { recursive: true });
	before?.(folder);
	asked = [];
	return downloads.startDownload({ kind: 'film', title, year: '2020', season: 0, episode: 0, episodeName: null, poster: null, source: 'Test', shareKey: 'test:1', fid: -1, replayId: null, replayVersion: null, height: 0, audio: '', subtitles: null, estimate: 0 }).id;
};
const settled = async (id, ms = 60_000) => {
	for (let waited = 0; waited < ms; waited += 20) {
		if (!rows.has(id) || ['done', 'failed'].includes(rows.get(id).state)) break;
		await pause(20);
	}
	return rows.get(id);
};
const copiesIn = (id) => [...new Set(readFileSync(downloads.fileOf(id), 'latin1').match(/[a-z]\d{3} /g).map((one) => one[0]))].join('');

try {
	// Everything as it should be.
	link = () => ({ url: `${base}/a/list` });
	let id = begin('Plain');
	assert.equal((await settled(id)).state, 'done', rows.get(id).error);
	assert.equal(readFileSync(downloads.fileOf(id)).length, 10 * PIECE);
	assert.deepEqual(readdirSync(downloads.folderOf(id)), ['video.mp4'], 'its pieces are cleared away');

	// Half of it, then the link runs out, and the fresh one is another copy (other pieces, more of them).
	let ran = false;
	link = (fresh) => ({ url: `${base}/${(ran ||= fresh) ? 'b' : 'a'}/list` });
	answer = (url) => (/^\/a\/[5-9]$/.test(url) ? 403 : null);
	id = begin('Another copy');
	assert.equal((await settled(id)).state, 'done', rows.get(id).error);
	assert.equal(copiesIn(id), 'b', 'only the second copy, not the two mixed');
	assert.equal(readFileSync(downloads.fileOf(id)).length, 12 * PIECE);

	// Even when the source keeps handing out the old link until told `fresh`, the new copy found by
	// the refresh is the one the retry uses (not the old cached link forever, report 345's queue).
	link = (fresh) => ({ url: `${base}/${fresh ? 'b' : 'a'}/list` });
	answer = (url) => (/^\/a\/[5-9]$/.test(url) ? 403 : null);
	id = begin('Another copy, old link cached');
	assert.equal((await settled(id)).state, 'done', rows.get(id).error);
	assert.equal(copiesIn(id), 'b', 'the fresh link the retry uses is the new copy');

	// The connection gone for a while: tried again by itself, and the next in line goes meanwhile.
	link = () => ({ url: `${base}/a/list` });
	let away = true;
	answer = (url) => (away && /^\/a\/[3-9]$/.test(url) ? 'drop' : null);
	id = begin('Dropped');
	for (let waited = 0; !(rows.get(id).state === 'waiting' && rows.get(id).donePieces >= 0 && asked.length > 12) && waited < 5000; waited += 5) await pause(5);
	assert.equal(rows.get(id).state, 'waiting', 'not failed');
	away = false;
	assert.equal((await settled(id)).state, 'done', rows.get(id).error);
	assert.equal(copiesIn(id), 'a');
	assert.equal(reports.length, 0, 'nothing to tell');

	// One that never works is said to have failed in the end, once, with why.
	answer = (url) => (/^\/a\/7$/.test(url) ? 404 : null);
	id = begin('Hopeless');
	assert.equal((await settled(id)).state, 'failed');
	assert.match(rows.get(id).error, /404/);
	assert.deepEqual(reports.map((one) => one.title), ['Download failed: Hopeless']);
	assert.equal(reports[0].pieces, '9 of 10');
	answer = () => null;
	downloads.retryDownload(id);
	assert.equal((await settled(id)).state, 'done', 'Try again picks it up');

	// One plain file: a dropped part, and a leftover of a longer file.
	link = () => ({ url: `${base}/whole/file` });
	let drops = 2;
	answer = (_url, range) => (range && !range.startsWith('bytes=0-') && drops-- > 0 ? 'drop' : null);
	id = begin('Whole', (folder) => { writeFileSync(join(folder, 'video.mp4.part'), Buffer.alloc(WHOLE.length + 5)); });
	assert.equal((await settled(id)).state, 'done', rows.get(id).error);
	assert.ok(readFileSync(downloads.fileOf(id)).equals(WHOLE));

	// Removed while it's going: nothing of it stays.
	answer = () => null;
	id = begin('Removed');
	await pause(15);
	downloads.removeDownload(id);
	await pause(600);
	assert.equal(existsSync(downloads.folderOf(id)), false, 'its folder is gone');

	console.log('PASS downloads: another copy starts over, a dropped connection tries again, failures are told once, removing leaves nothing');
} finally {
	server.closeAllConnections();
	server.close();
	rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
