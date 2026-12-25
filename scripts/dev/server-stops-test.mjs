/**
 * Catalog's server stopped by an error while it's in use: the desktop app has to start it again, go back to the
 * page that was being opened, and write down what happened (electron/main.cjs, 2026-12-14).
 *
 *   npm run build                                                       (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/server-stops-test.mjs <a library copy> <scratch folder>
 *
 * Runs the real desktop app (never Catalog.exe) with a folder of its own, on port 5299, unseen
 * (hide-windows.cjs). Takes a minute and a half: only a server up for a minute counts as in use.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repo, testElectron, testLibrary } from './test-electron.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work) throw new Error('A library copy and a scratch folder, please');
const base = 'http://127.0.0.1:5299';
const tools = 'http://127.0.0.1:9333';
const folder = join(work, 'desktop');

let failed = 0;
const check = (name, ok, more = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? ` · ${more}` : ''}`);
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const json = (url) => fetch(url, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
const answers = async () => (await json(`${base}/api/diagnostics`)) !== null;
async function until(test, ms) {
	for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await test()) return true;
	return false;
}

/** One question to the app's developer tools: a page's (by its address), or the whole app's. */
async function ask(address, method, params = {}) {
	const socket = new WebSocket(address);
	await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
	const answer = await new Promise((done) => {
		socket.onmessage = (message) => done(JSON.parse(message.data).result);
		socket.send(JSON.stringify({ id: 1, method, params }));
		setTimeout(() => done(null), 5000);
	});
	socket.close();
	return answer;
}
const windowPage = async () => (await json(`${tools}/json`))?.find((one) => one.type === 'page' && one.url.startsWith(base));

const library = testLibrary(from, folder);
const said = openSync(join(folder, 'said.log'), 'w');
const app = spawn(
	testElectron(),
	['-r', join(repo, 'scripts', 'dev', 'hide-windows.cjs'), repo, `--user-data-dir=${folder}`, '--remote-debugging-port=9333'],
	{ cwd: repo, stdio: ['ignore', said, said], env: { ...process.env, CATALOG_PORT: '5299', CATALOG_DB: library } }
);
let closed = false;
app.on('exit', () => (closed = true));
/** The server's process: the one the app started with build/index.js. */
const serverProcess = () =>
	Number(
		execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${app.pid}" | Where-Object { $_.CommandLine -match 'index.js' }).ProcessId`], {
			encoding: 'utf8'
		})
	);

try {
	const started = Date.now();
	check('the app opens', (await until(answers, 40_000)) && (await until(async () => Boolean(await windowPage()), 20_000)));
	await wait(Math.max(0, 65_000 - (Date.now() - started)));
	const before = serverProcess();
	// (Ending process 0 would end this test itself.)
	if (!before) throw new Error(`no server to stop: see ${join(folder, 'said.log')}`);
	process.kill(before);
	const stopped = Date.now();
	await wait(300);
	await ask((await windowPage()).webSocketDebuggerUrl, 'Runtime.evaluate', { expression: "location.href = '/orders'" });
	check('started again', await until(answers, 20_000), `${Date.now() - stopped} ms`);
	check('a new server, not the old one', serverProcess() !== before);
	check('the window is on the page that was asked for', await until(async () => (await windowPage())?.url === `${base}/orders`, 10_000));
	const log = join(folder, 'main-errors.log');
	check('written down', existsSync(log) && /server stopped after \d+ min/.test(readFileSync(log, 'utf8')), existsSync(log) ? readFileSync(log, 'utf8').trim().slice(0, 160) : 'no log');
} catch (error) {
	check('the test ran', false, error.message);
} finally {
	const whole = await json(`${tools}/json/version`);
	if (whole) await ask(whole.webSocketDebuggerUrl, 'Browser.close').catch(() => {});
	check('closes normally', await until(() => closed, 10_000));
	if (!closed) app.kill();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
