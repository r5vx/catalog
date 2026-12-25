/**
 * Who gets in: every page and address of Catalog asked for by a device that hasn't given the PIN, by another website's
 * page, and under another website's name.
 *
 *   npm run build                                                 (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/doors-test.mjs <a library copy> <scratch folder>
 *
 * "Another device" is a request that says it was passed on (x-forwarded-for), which is how Catalog tells one that comes
 * in through Tailscale. Nothing goes out, no page's own code runs (each is stopped before it), and the server's
 * home folder is the scratch folder.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work) throw new Error('A library copy and a scratch folder, please');
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const port = Number(process.env.CATALOG_TEST_PORT) || 5297;
const PIN = '4821';

let failed = 0;
const check = (name, ok, more = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? ` · ${more}` : ''}`);
};

/** One request, with exactly the headers given (fetch adds its own). */
const ask = (path, { method = 'GET', headers = {}, body } = {}) =>
	new Promise((done, fail) => {
		const going = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (answer) => {
			let said = '';
			answer.setEncoding('utf8');
			answer.on('data', (part) => (said += part));
			answer.on('end', () => done({ status: answer.statusCode, to: answer.headers.location ?? '', cookies: answer.headers['set-cookie'] ?? [], said }));
		});
		going.on('error', fail);
		going.end(body);
	});
const ELSEWHERE = { 'x-forwarded-for': '192.168.1.50' };

mkdirSync(work, { recursive: true });
const library = join(work, 'library.db');
for (const end of ['', '-wal', '-shm']) if (existsSync(from + end)) copyFileSync(from + end, library + end);
const db = new DatabaseSync(library, { timeout: 10_000 });
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key IN ('pinHash', 'salt', 'tailscaleWithCatalog')");
const setPin = (pin) => {
	if (!pin) return db.exec("DELETE FROM settings WHERE key = 'pinHash'");
	const salt = 'salt';
	db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('salt', ?), ('pinHash', ?), ('febboxToken', ?)").run(salt, createHash('sha256').update(`${salt}:${pin}`).digest('hex'), 'ui=a-secret-sign-in');
};
setPin(PIN);

const server = spawn(process.execPath, ['--import', new URL('./offline-run.mjs', import.meta.url).href, 'build/index.js'], {
	cwd: repo,
	stdio: 'ignore',
	env: { ...process.env, CATALOG_CUT_OFF: '1', CATALOG_DB: library, USERPROFILE: work, HOME: work, PORT: String(port), HOST: '127.0.0.1', ORIGIN: `http://127.0.0.1:${port}` }
});
try {
	for (let i = 0; i < 120 && !(await ask('/api/diagnostics').catch(() => null)); i++) await new Promise((done) => setTimeout(done, 250));

	// ------------------------------------------------------------------ with a PIN, not given
	const routes = join(repo, 'src', 'routes');
	const paths = readdirSync(routes, { recursive: true, withFileTypes: true })
		.filter((file) => /^\+(server\.ts|page\.svelte)$/.test(file.name))
		.map((file) => `/${relative(routes, file.parentPath).replaceAll('\\', '/')}`.replace(/\/\([^)]+\)/g, '').replace(/\[[^\]]+\]/g, '1'));
	const OPEN = ['/login', '/phone', '/api/diagnostics', '/api/watch/save-token', '/api/watch/debug', '/api/roku/hello', '/api/roku/login'];
	const let_in = [];
	for (const path of new Set(paths)) {
		if (OPEN.includes(path)) continue;
		for (const method of path.startsWith('/api/') ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] : ['GET', 'POST']) {
			// (Without `accept`, a page's refusal comes as JSON with a 200.)
			const answer = await ask(path, { method, headers: { ...ELSEWHERE, accept: 'text/html' } });
			if (answer.status !== 303 || !answer.to.startsWith('/login')) let_in.push(`${method} ${path} → ${answer.status} ${answer.to}`);
		}
	}
	check(`all ${new Set(paths).size - OPEN.length} pages and addresses ask for the PIN`, !let_in.length, let_in.slice(0, 5).join(', '));

	const debug = await ask('/api/watch/debug', { headers: ELSEWHERE });
	check("the Febbox check answers only the computer itself", debug.status === 403, String(debug.status));
	const here = await ask('/api/watch/debug');
	check('and says none of the sign-in', here.status === 200 && !here.said.includes('a-secret'), here.said.slice(0, 80));
	check('the sign-in window is only heard from the computer itself', (await ask('/api/watch/save-token', { headers: ELSEWHERE })).status === 403);
	const outside = JSON.parse((await ask('/api/diagnostics', { headers: ELSEWHERE })).said);
	check('diagnostics tells another device yes and no, not what was watched', outside.hasPin === true && !('playbackStops' in outside) && !('dataDir' in outside) && !outside.library.path, Object.keys(outside).join(' '));
	check('and the computer itself everything', 'playbackStops' in JSON.parse((await ask('/api/diagnostics')).said));

	// ------------------------------------------------------------------ giving it
	const signIn = (pin, next = '', headers = {}) => ask(`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${port}`, accept: 'text/html', ...headers },
		body: `pin=${pin}`
	});
	const signedIn = await signIn(PIN, '/settings/updates');
	const cookie = signedIn.cookies.find((one) => one.startsWith('catalog_auth='))?.split(';')[0] ?? '';
	check('the right PIN opens the page that was asked for', signedIn.status === 303 && signedIn.to === '/settings/updates' && !!cookie, signedIn.to);
	for (const next of ['//elsewhere.example/', '/\\elsewhere.example/', 'https://elsewhere.example/']) {
		const { to } = await signIn(PIN, next);
		check(`a link can't send someone from the PIN to another website (${next})`, to === '/', to);
	}
	const known = JSON.parse((await ask('/api/diagnostics', { headers: { ...ELSEWHERE, cookie } })).said);
	check('a device that gave the PIN gets all of diagnostics', 'playbackStops' in known);
	for (let i = 0; i < 5; i++) await signIn('0000', '', ELSEWHERE);
	check('after five wrong PINs even the right one has to wait', (await signIn(PIN, '', ELSEWHERE)).status !== 303);
	check('but not on the computer itself', (await signIn(PIN)).status === 303);

	// ------------------------------------------------------------------ no PIN: files on this computer
	setPin('');
	await new Promise((done) => setTimeout(done, 300));
	const elsewhere = join(work, 'somewhere');
	const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
	const saveIt = async (name, bytes, headers = {}) => {
		const sent = new FormData();
		sent.set('picture', new Blob([bytes]), name);
		sent.set('title', name);
		sent.set('label', 'Chapter 1');
		sent.set('saveDir', elsewhere);
		const form = new Response(sent);
		return ask('/api/manga/download', { method: 'POST', headers: { 'content-type': form.headers.get('content-type'), ...headers }, body: Buffer.from(await form.arrayBuffer()) });
	};
	check('nothing but a picture is saved from the manga reader', (await saveIt('start.bat', Buffer.from('@echo off'))).status === 415 && !existsSync(elsewhere));
	const saved = JSON.parse((await saveIt('../../start.bat', jpeg)).said).savedPath ?? '';
	check('and only as one, in the folder picked on this computer', dirname(saved) === elsewhere && saved.endsWith('.jpg') && existsSync(saved), saved);
	rmSync(elsewhere, { recursive: true, force: true });
	const usual = JSON.parse((await saveIt('catalog doors test', jpeg, ELSEWHERE)).said).savedPath ?? '';
	check("another device can't pick the folder", dirname(usual) === join(work, 'Downloads', 'Catalog Manga') && !existsSync(elsewhere), usual);
	const form = new FormData();
	form.set('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'], { type: 'image/svg+xml' }), 'x.svg');
	const { url: picture } = await fetch(`http://127.0.0.1:${port}/api/media`, { method: 'POST', headers: { origin: `http://127.0.0.1:${port}` }, body: form }).then((answer) => answer.json());
	check("a picture's own code never runs", ((await fetch(`http://127.0.0.1:${port}${picture}`)).headers.get('content-security-policy') ?? '').includes('sandbox'));

	// ------------------------------------------------------------------ no PIN: other websites
	const evil = { origin: 'https://elsewhere.example', 'sec-fetch-site': 'cross-site' };
	const write = { method: 'POST', body: '{"id":0}' };
	const blocked = async (name, path, options) => check(name, (await ask(path, options)).status === 403);
	const allowed = async (name, path, options) => {
		const { status } = await ask(path, options);
		check(name, status !== 403, String(status));
	};
	await blocked("another website's page can't send a form", '/api/scores', { ...write, headers: { ...evil, 'content-type': 'text/plain' } });
	await blocked('nor JSON it calls JSON', '/api/scores', { ...write, headers: { ...evil, 'content-type': 'application/json' } });
	await blocked("nor JSON it doesn't name", '/api/scores', { ...write, headers: evil });
	await blocked('nor from a page with no address of its own', '/api/scores', { ...write, headers: { origin: 'null' } });
	await blocked('nor make an address do something by asking for it', '/api/watch/available?title=x', { headers: { 'sec-fetch-site': 'cross-site' } });
	await allowed("Catalog's own page can", '/api/scores', { ...write, headers: { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } });
	await allowed('and one that comes in through Tailscale', '/api/scores', { ...write, headers: { origin: 'https://pc.tail1234.ts.net', 'x-forwarded-host': 'pc.tail1234.ts.net', 'content-type': 'application/json' } });
	await allowed('and the TV and Roku apps, which send no origin', '/api/scores', { ...write, headers: { 'content-type': 'application/json' } });
	await allowed('a link on another website still opens Catalog', '/settings', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', accept: 'text/html' } });
	await blocked("another website's name pointed at this computer gets nothing", '/api/diagnostics', { headers: { host: 'elsewhere.example' } });
	for (const host of [`192.168.1.5:${port}`, `desktop-pc:${port}`, 'pc.tail1234.ts.net', `catalog.local:${port}`]) await allowed(`${host} is this computer`, '/api/diagnostics', { headers: { host } });
} finally {
	server.kill();
	db.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
// (Not process.exit(): right after this many fetches Node itself has crashed in it on Windows.)
process.exitCode = failed ? 1 : 0;
