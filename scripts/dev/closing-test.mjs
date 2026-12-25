/**
 * Closing Catalog: its server has to finish what it's doing and close the library itself, in a moment, even with a
 * TV still connected, and opening Catalog again while it's still closing has to open it (electron/main.cjs, 2026-12-23).
 *
 *   npm run build                                                       (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/closing-test.mjs <a library copy> <scratch folder>
 *
 * Runs the real desktop app (never Catalog.exe) on port 5295, unseen (hide-windows.cjs), four times. The window is
 * closed as the X does it. Works on its own copy, with everything taken out that acts on this computer or online.
 * About 50 seconds.
 */
import { spawn } from 'node:child_process';
import { existsSync, openSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { repo, testElectron, testLibrary } from './test-electron.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work) throw new Error('A library copy and a scratch folder, please');
const PORT = 5295;
const base = `http://127.0.0.1:${PORT}`;
const inspector = 'http://127.0.0.1:9339';
const folder = join(work, 'closing');
const electron = testElectron();
const library = testLibrary(from, folder);
const said = openSync(join(folder, 'said.log'), 'w');

let failed = 0;
const check = (name, ok, more = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? ` · ${more}` : ''}`);
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const json = (url) => fetch(url, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
const answers = async () => (await json(`${base}/api/diagnostics`)) !== null;
async function until(test, ms, every = 100) {
	for (const end = Date.now() + ms; Date.now() < end; await wait(every)) if (await test()) return true;
	return false;
}

{
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.prepare("INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (990001, 'Closing test', '', datetime('now'), datetime('now'))").run();
	db.close();
}

function start(more = []) {
	const app = spawn(
		electron,
		[...more, '-r', join(repo, 'scripts', 'dev', 'hide-windows.cjs'), repo, `--user-data-dir=${join(folder, 'desktop')}`],
		{ cwd: repo, stdio: ['ignore', said, said], env: { ...process.env, CATALOG_PORT: String(PORT), CATALOG_DB: library } }
	);
	const state = { app, closed: false };
	app.on('exit', () => (state.closed = true));
	return state;
}

/** Something run in the desktop app's own program (not in a page). */
async function inMain(expression) {
	let target;
	await until(async () => (target = (await json(`${inspector}/json`))?.[0]), 10_000);
	const socket = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
	const answer = await new Promise((done) => {
		socket.onmessage = (message) => done(JSON.parse(message.data).result);
		socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }));
		setTimeout(() => done(null), 8000);
	});
	socket.close();
	if (answer?.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text);
	return answer?.result?.value;
}
const catalogWindow = `require('electron').BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('${base}'))`;

/** Open, on a page that saves a place as it closes (as the player does). */
async function open(title) {
	const state = start(['--inspect=9339']);
	const ready = (await until(answers, 40_000)) && (await until(async () => (await inMain(`Boolean(${catalogWindow}) && !${catalogWindow}.webContents.isLoading()`)) === true, 20_000));
	if (!ready) throw new Error("the app didn't open");
	await wait(1500);
	const body = JSON.stringify({ title, type: 'movie', season: 0, episode: 0, currentTime: 1234, duration: 5000 });
	await inMain(`${catalogWindow}.webContents.executeJavaScript(${JSON.stringify(`addEventListener('beforeunload', () => { navigator.sendBeacon('/api/watch/progress', new Blob([${JSON.stringify(body)}], { type: 'application/json' })); }); true`)}, true)`);
	return state;
}

/** Closed as the X does it. Resolves with how long Catalog's program stayed. */
async function close(state) {
	const at = Date.now();
	await inMain(`(${catalogWindow}.close(), true)`).catch(() => {});
	const gone = await until(() => state.closed, 12_000, 20);
	return gone ? Date.now() - at : null;
}

function left(name, title, took, limit) {
	check(`${name}: closes`, took !== null && took < limit, took === null ? 'still open after 12 s' : `${took} ms`);
	const journal = existsSync(`${library}-wal`) ? statSync(`${library}-wal`).size : 0;
	check(`${name}: the library is closed, no journal left behind`, journal === 0, `${(journal / 1024).toFixed(0)} KB left`);
	const db = new DatabaseSync(library, { timeout: 10_000 });
	const saved = db.prepare('SELECT "current_time" AS at FROM watch_progress WHERE title = ?').get(title);
	const sound = Object.values(db.prepare('PRAGMA quick_check').get())[0];
	db.close();
	check(`${name}: the place sent while closing is saved`, saved?.at === 1234, JSON.stringify(saved ?? null));
	check(`${name}: the library is sound`, sound === 'ok', String(sound));
}

/** Words typed into a real note a moment before the X: not saved yet when the window goes. */
async function typeIntoNote() {
	await inMain(`${catalogWindow}.loadURL('${base}/notes/990001').then(() => true)`);
	const page = (script) => inMain(`${catalogWindow}.webContents.executeJavaScript(${JSON.stringify(script)}, true)`);
	const ready = await until(() => page("Boolean(document.querySelector('[contenteditable=\"true\"]'))"), 8000);
	await wait(800);
	const typed = await page("(() => { const box = document.querySelector('[contenteditable=\"true\"]'); box.focus(); return document.execCommand('insertText', false, 'The last words'); })()");
	check('typed into a note', ready && typed);
}

let running = null;
try {
	running = await open('Closing test 0');
	await typeIntoNote();
	const noteClosed = await close(running);
	{
		const db = new DatabaseSync(library, { timeout: 10_000 });
		const note = db.prepare('SELECT body FROM notes WHERE id = 990001').get();
		db.close();
		check('a note: the words typed just before closing are saved', noteClosed !== null && /The last words/.test(note.body), JSON.stringify(note.body));
	}

	running = await open('Closing test 1');
	left('on its own', 'Closing test 1', await close(running), 2500);

	// A TV in the middle of something: a request that never finishes by itself.
	running = await open('Closing test 2');
	const tv = connect(PORT, '127.0.0.1');
	tv.on('error', () => {});
	tv.write(`POST /api/watch/progress HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"title"`);
	await wait(400);
	left('a TV still connected', 'Closing test 2', await close(running), 5000);
	tv.destroy();

	// Clicked again straight after closing it.
	running = await open('Closing test 3');
	const slow = connect(PORT, '127.0.0.1');
	slow.on('error', () => {});
	slow.write(`POST /api/watch/progress HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"title"`);
	await wait(400);
	const closing = close(running);
	await wait(500);
	const again = start();
	const took = await closing;
	slow.destroy();
	check('opened again while closing: the first one still closes', took !== null, took === null ? 'still open' : `${took} ms`);
	await until(() => again.closed, 5000);
	const back = await until(answers, 25_000);
	check('opened again while closing: Catalog is open', back);
	// (Started by the app itself, so it isn't a child of this test: asked to close over its own inspector or by its server.)
	const target = await until(async () => Boolean((await json(`${inspector}/json`))?.[0]), 3000);
	if (target) {
		await until(async () => (await inMain(`Boolean(${catalogWindow})`)) === true, 15_000);
		await inMain(`(${catalogWindow}.close(), true)`).catch(() => {});
	} else if (!again.closed) again.app.kill();
	check('and it closes too', await until(async () => !(await answers()), 12_000));
} catch (error) {
	check('the test ran', false, error.message);
} finally {
	if (running && !running.closed) running.app.kill();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
