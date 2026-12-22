/**
 * Catalog's finished build on a library copy with the internet cut off, in a hidden Edge: for checking
 * pages without using the owner's connection (a test that streamed video spiked their ping,
 * 2026-12-12) or asking anything of the sites. Only TMDB's answers (a few KB each) get through, and
 * every picture is fetched once into `<work>/pictures`, then comes from there.
 *
 *   import { offlineRun, wait } from './offline-run.mjs';
 *   await offlineRun({ library: 'C:/…/copy/library.db', work: 'C:/…/scratch', test: async (page, base) => { … } });
 *
 * Two at once need their own `port` (leave a gap: the server takes the next one too) and `edgePort`.
 * `answers`: [part of an address, what it says][], for a site that's cut off (the first that fits).
 * `page`: eval (JavaScript, its value back), nav, key, click, drag, size, shot, cookie, headers.
 * wrapped-test.mjs uses it. Run `npm run build` first (with CATALOG_DB on a throwaway library).
 */
import { spawn, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// Loaded in front of the server (node --import): everything but this computer and TMDB is out of reach.
if (process.env.CATALOG_CUT_OFF === '1') {
	const real = globalThis.fetch;
	const answers = process.env.CATALOG_ANSWERS ? JSON.parse(readFileSync(process.env.CATALOG_ANSWERS, 'utf8')) : [];
	globalThis.fetch = async (input, init) => {
		const address = typeof input === 'string' ? input : (input.url ?? String(input));
		const { hostname } = new URL(address);
		const answer = answers.find(([part]) => address.includes(part));
		if (answer) return Response.json(answer[1]);
		if (['127.0.0.1', 'localhost', 'api.themoviedb.org'].includes(hostname)) return real(input, init);
		throw new TypeError(`fetch failed: ${hostname} is cut off in this test`);
	};
}

const PICTURES = ['image.tmdb.org', 's4.anilist.co', 'uploads.mangadex.org', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'];

async function drive(port, folder) {
	let target;
	for (let i = 0; i < 80 && !target; i++) {
		target = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((one) => one.type === 'page');
		if (!target) await wait(250);
	}
	const socket = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
	const waiting = new Map();
	let n = 0;
	const send = (method, params = {}) => new Promise((done) => (waiting.set(++n, done), socket.send(JSON.stringify({ id: n, method, params }))));
	const problems = [];
	let line = Promise.resolve();
	async function picture({ requestId, request }) {
		const url = new URL(request.url);
		if (['127.0.0.1', 'localhost'].includes(url.hostname)) return send('Fetch.continueRequest', { requestId });
		// (Originals are several MB: the 1280-pixel copy stands in.)
		const from = request.url.replace('/t/p/original/', /\.(png|svg)$/.test(url.pathname) ? '/t/p/w500/' : '/t/p/w1280/');
		const file = join(folder, createHash('sha1').update(from).digest('hex'));
		if (PICTURES.includes(url.hostname) && !existsSync(file)) {
			// One at a time.
			await (line = line.then(async () => {
				const answer = await fetch(from, { headers: { 'user-agent': request.headers['User-Agent'] ?? '' } }).catch(() => null);
				if (!answer?.ok) return;
				writeFileSync(`${file}.type`, answer.headers.get('content-type') ?? 'image/jpeg');
				writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
			}));
		}
		if (!existsSync(file)) return send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
		return send('Fetch.fulfillRequest', {
			requestId,
			responseCode: 200,
			responseHeaders: [{ name: 'content-type', value: readFileSync(`${file}.type`, 'utf8') }, { name: 'access-control-allow-origin', value: '*' }],
			body: readFileSync(file).toString('base64')
		});
	}
	socket.onmessage = (message) => {
		const d = JSON.parse(message.data);
		if (d.id) return void (waiting.get(d.id)?.(d), waiting.delete(d.id));
		if (d.method === 'Fetch.requestPaused') void picture(d.params);
		if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
	};
	for (const part of ['Page', 'Runtime', 'Network']) await send(`${part}.enable`);
	await send('Fetch.enable', { patterns: [{ urlPattern: 'http*://*' }] });
	const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
	return {
		/** Errors thrown on any page so far. */
		problems,
		/** Anything else the browser's own protocol can do. */
		send,
		nav: (url) => send('Page.navigate', { url }),
		async eval(code) {
			const { result } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
			if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
			return result?.result?.value;
		},
		async key(key, code = key) {
			const number = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8 }[key];
			for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, ...(number ? { windowsVirtualKeyCode: number } : {}), ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
		},
		/** Text typed a character at a time, as on a keyboard. */
		async type(text) {
			for (const one of text) {
				await send('Input.dispatchKeyEvent', { type: 'keyDown', key: one, text: one });
				await send('Input.dispatchKeyEvent', { type: 'keyUp', key: one });
			}
		},
		/** A key with Ctrl, Shift or Alt held. */
		async keys(key, held = []) {
			const modifiers = (held.includes('alt') ? 1 : 0) + (held.includes('ctrl') ? 2 : 0) + (held.includes('shift') ? 8 : 0);
			for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: `Key${key.toUpperCase()}`, modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
		},
		async click(x, y) {
			await mouse('mousePressed', x, y);
			await mouse('mouseReleased', x, y);
		},
		/** Pressed at x1, held `ms`, let go at x2. */
		async drag(x1, x2, y, ms = 60) {
			await mouse('mousePressed', x1, y);
			await wait(ms);
			await mouse('mouseMoved', x2, y);
			await mouse('mouseReleased', x2, y);
		},
		size: (width, height, phone = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone }),
		cookie: (name, value, url) => send('Network.setCookie', { name, value, url }),
		headers: (headers) => send('Network.setExtraHTTPHeaders', { headers }),
		async shot(file) {
			const { result } = await send('Page.captureScreenshot', { format: 'png' });
			writeFileSync(file, Buffer.from(result.data, 'base64'));
		}
	};
}

/** Starts the server and the hidden browser, runs `test`, and closes both whatever happens. */
export async function offlineRun({ library, work, test, port = 5297, edgePort = 9444, desktop = false, answers = null }) {
	const base = `http://127.0.0.1:${port}`;
	const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
	mkdirSync(join(work, 'pictures'), { recursive: true });
	if (answers) writeFileSync(join(work, 'answers.json'), JSON.stringify(answers));
	const server = spawn(process.execPath, ['--import', import.meta.url, 'build/index.js'], {
		cwd: repo,
		// (`desktop`: it believes it's inside the desktop app, which never answers, on a computer without
		// Tailscale: with the setting on, it would turn the real one on.)
		stdio: desktop ? ['ignore', 'ignore', 'ignore', 'ipc'] : 'ignore',
		env: { ...process.env, ...(desktop ? { CATALOG_DESKTOP: '1', CATALOG_TAILSCALE: join(work, 'no-tailscale.mjs') } : {}), CATALOG_CUT_OFF: '1', ...(answers ? { CATALOG_ANSWERS: join(work, 'answers.json') } : {}), CATALOG_DB: library, PORT: String(port), HOST: '127.0.0.1', ORIGIN: base, BODY_SIZE_LIMIT: '64M' }
	});
	const profile = mkdtempSync(join(work, 'edge-'));
	const edge = spawn(EDGE.find(existsSync), ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${edgePort}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
	try {
		for (let i = 0; i < 120; i++) {
			if (await fetch(`${base}/api/diagnostics`).then((r) => r.ok).catch(() => false)) break;
			await wait(250);
		}
		await test(await drive(edgePort, join(work, 'pictures')), base);
	} finally {
		server.kill();
		edge.kill();
		// (Its launcher's end doesn't end the browser: every Edge on this test's own profile is closed, never the owner's.)
		const mark = profile.split(/[\\/]/).pop();
		try {
			execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='msedge.exe'\\" | Where-Object { $_.CommandLine -like '*${mark}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore' });
		} catch {}
	}
}
