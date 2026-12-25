/**
 * Showbox on a busy evening, pretended on this computer: the next episode, a jump and a skip, timed in the real
 * player. Nothing goes out to Febbox, so nothing of its daily allowance is used, and nothing over the line.
 *
 *   npm run build                                              (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/showbox-busy-test.mjs <library copy> <scratch folder> [--build=<another build's folder>] [--direct] [--port=5297]
 *
 * `--direct`: as another device in the house, whose Showbox video comes straight from Febbox.
 * `--box`: instead, a server too slow for the video until "Keeps stopping to load" comes up, then a fast one: what
 * the box offers, and how long it stays.
 * `--sleep`: instead, a fast server and the player's sleep timer: minutes, the end of the episode, and after.
 * `--dead`: instead, a server that never sends the picture's playlist: what the player says, and when.
 *
 * The pretend server does what Febbox's did on 2026-11-14 and 2026-12-14: 2.2 Mbps for each download, 13 Mbps for
 * all of them together, half a second to 1.5 s before anything comes, 1.5 to 2.5 s for a list of qualities, and no
 * answer at all for a part past a piece's end. The library copy needs a show Showbox was looked up for before
 * (its match and its folder are kept in it): SHOW below.
 *
 * The two episodes' video is made by ffmpeg the first time (about a minute), in <scratch folder>/media.
 */
import { execFileSync, spawn, execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHOW = { title: 'Wonder Man', year: '2026', season: 1, first: { episode: 4, fid: 43103588 }, second: { episode: 5, fid: 43103592 }, skipFrom: 9, skipTo: 102 };
let eachMbps = 2.2;
let allMbps = 13;
const PRETEND_PORT = 9443;
const LENGTH = 420;
const HOSTS = /(^|\.)(shegu\.net|febbox\.com)$/;

/* ------------------------------------------------ in front of the server: Febbox is the pretend one */

if (process.env.CATALOG_PRETEND === '1') {
	process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
	const real = globalThis.fetch;
	globalThis.fetch = async (input, init) => {
		const url = new URL(typeof input === 'string' ? input : (input.url ?? String(input)));
		if (['127.0.0.1', 'localhost', 'api.themoviedb.org'].includes(url.hostname)) return real(input, init);
		if (!HOSTS.test(url.hostname)) throw new TypeError(`fetch failed: ${url.hostname} is cut off in this test`);
		return real(`https://127.0.0.1:${PRETEND_PORT}${url.pathname}${url.search}`, { ...init, headers: { ...init?.headers, 'x-asked-host': url.hostname } });
	};
} else await main();

async function main() {
	const wait = (ms) => new Promise((done) => setTimeout(done, ms));
	const args = process.argv.slice(2);
	const [from, work] = args.filter((a) => !a.startsWith('--')).map((path) => resolve(path));
	if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
	const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const build = resolve(args.find((a) => a.startsWith('--build='))?.slice(8) ?? join(repo, 'build'));

	/* -------------------------------------------- the two episodes */

	const media = join(work, 'media');
	for (const [e, hue] of [['e1', 120], ['e2', 240]]) {
		if (existsSync(join(media, e, 'video_1080p.m3u8')) && existsSync(join(media, e, 'audio_1.m3u8'))) continue;
		mkdirSync(join(media, e), { recursive: true });
		const ffmpeg = (...more) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...more], { cwd: media });
		const hls = (seconds, init, pieces, list) => ['-f', 'hls', '-hls_time', seconds, '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', init, '-hls_segment_filename', `${e}/${pieces}`, `${e}/${list}`];
		ffmpeg('-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=24,hue=h=${hue},noise=alls=24:allf=t`, '-t', String(LENGTH), '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-b:v', '3300k', '-minrate', '2800k', '-maxrate', '3700k', '-bufsize', '3700k', '-g', '250', '-keyint_min', '250', '-sc_threshold', '0', ...hls('10', 'video_1080p_init.mp4', 'video_1080p_%03d.m4s', 'video_1080p.m3u8'));
		ffmpeg('-f', 'lavfi', '-i', `sine=frequency=${hue}:sample_rate=48000`, '-t', String(LENGTH), '-vn', '-c:a', 'aac', '-b:a', '128k', ...hls('6.5', 'audio_1_init.mp4', 'audio_1_%d.m4s', 'audio_1.m3u8'));
	}
	const cert = join(work, 'cert');
	if (!existsSync(join(cert, 'cert.pem'))) {
		mkdirSync(cert, { recursive: true });
		execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '30', '-subj', '//CN=localhost'], { cwd: cert, stdio: 'ignore' });
	}

	/* -------------------------------------------- the pretend Febbox */

	const episodeOf = { [SHOW.first.fid]: 'e1', [SHOW.second.fid]: 'e2' };
	const asked = [];
	const began = Date.now();
	// What all downloads together may still send now.
	let room = 0;
	let filled = Date.now();
	const bytesPerMs = (mbps) => (mbps * 1e6) / 8 / 1000;
	const open = new Set();
	setInterval(() => {
		const now = Date.now();
		room = Math.min(room + (now - filled) * bytesPerMs(allMbps), allMbps * 5000);
		const each = (now - filled) * bytesPerMs(eachMbps);
		filled = now;
		// Each in turn, the one that waited longest first.
		for (const d of [...open].sort((a, b) => a.sentAt - b.sentAt)) {
			if (room <= 0) break;
			d.due = Math.min(d.due + each, eachMbps * 20_000);
			const size = Math.floor(Math.min(d.due, room, d.bytes.length - d.at));
			if (size <= 0) continue;
			d.response.write(d.bytes.subarray(d.at, d.at + size));
			d.at += size;
			d.due -= size;
			room -= size;
			d.sentAt = now;
			if (d.at >= d.bytes.length) {
				open.delete(d);
				d.note.ms = now - d.note.at - began;
				d.response.end();
			}
		}
	}, 10).unref();
	const ends = Math.floor(Date.now() / 1000) + 4 * 3600;
	const signed = `KEY2=${ends}&KEY7=test&sign=test`;
	const server = createServer({ key: readFileSync(join(cert, 'key.pem')), cert: readFileSync(join(cert, 'cert.pem')) }, async (request, response) => {
		const url = new URL(request.url, 'https://x');
		const note = { at: Date.now() - began, path: url.pathname, range: request.headers.range ?? '', bytes: 0, ms: 0, left: false };
		asked.push(note);
		response.on('close', () => (note.left = !response.writableEnded));
		response.setHeader('access-control-allow-origin', '*');
		response.setHeader('access-control-allow-headers', '*');
		if (request.method === 'OPTIONS') return response.end();
		const say = (type, body) => {
			response.setHeader('content-type', type);
			response.end(body);
			note.ms = Date.now() - began - note.at;
		};
		if (url.pathname === '/file/player') {
			let body = '';
			for await (const part of request) body += part;
			const e = episodeOf[new URLSearchParams(body).get('fid')];
			await wait(400);
			return e ? say('text/html', `<script>var sources = [{"file":"https://hls.shegu.net/${e}.m3u8?sign=test&t=${ends}&client=test"}];</script>`) : say('application/json', '{"code":-1}');
		}
		if (url.pathname === '/console') return say('text/html', '<p>Sign Out</p><div class="usage"><p>Usage</p><p>0.4 GB / 10 GB</p></div><div class="flow_reset"><p>Flow Reset</p><p>12 Hours</p></div>');
		const list = /^\/(e\d)\.m3u8$/.exec(url.pathname);
		if (list) {
			await wait(1500 + Math.random() * 1000);
			// (As Febbox lists them: each quality once with plain sound and once with Dolby's.)
			const sound = (group, file) => `#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE="en",GROUP-ID="${group}",NAME="ENG (5.1)",DEFAULT=YES,AUTOSELECT=YES,URI="https://hls.shegu.net/m3u8_proxy/audio/${list[1]}/${file}.m3u8?${signed}"`;
			const picture = (bandwidth, codec, group, size) => `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${size[0]},CODECS="avc1.4d4028,${codec}",FRAME-RATE=24.000,AUDIO="${group}"\nhttps://hls.shegu.net/m3u8_proxy/video/${list[1]}/video_${size[1]}.m3u8?${signed}`;
			const sizes = [['1920x1080', '1080p', 3500000], ['1280x720', '720p', 1600000]];
			return say('application/vnd.apple.mpegurl', ['#EXTM3U', '#EXT-X-VERSION:7', sound('audio_aac', 'audio_1'), sound('audio_ec3', 'audio_1_eac3'), ...sizes.flatMap((s) => [picture(s[2], 'mp4a.40.2', 'audio_aac', s), picture(s[2] + 500000, 'ec-3', 'audio_ec3', s)])].join('\n'));
		}
		const track = /^\/m3u8_proxy\/(video|audio)\/(e\d)\/(\w+)\.m3u8$/.exec(url.pathname);
		if (track) {
			if (args.includes('--dead')) return;
			await wait(100 + Math.random() * 2000);
			const name = track[1] === 'video' ? 'video_1080p' : 'audio_1';
			const text = readFileSync(join(media, track[2], `${name}.m3u8`), 'utf8');
			let seconds = 10;
			return say('application/vnd.apple.mpegurl', text.split('\n').map((line) => {
				if (line.startsWith('#EXTINF:')) seconds = parseFloat(line.slice(8));
				const full = (file) => `https://usa6-as09-1.shegu.net/${track[1] === 'video' ? 'video' : 'hls/x'}/${track[2]}00/${file}?KEY1=test&${signed}`;
				if (line.startsWith('#EXT-X-MAP')) return `#EXT-X-MAP:URI="${full(/"(.*)"/.exec(line)[1])}"`;
				if (!line.trim() || line.startsWith('#')) return line;
				return `#EXT-X-BITRATE:${Math.round((statSync(join(media, track[2], line)).size * 8) / seconds / 1000)}\n${full(line)}`;
			}).join('\n'));
		}
		const piece = /^\/(?:video|hls\/x)\/(e\d)00\/(\w+\.(?:m4s|mp4))$/.exec(url.pathname);
		if (!piece || !existsSync(join(media, piece[1], piece[2]))) return response.writeHead(404).end();
		let bytes = readFileSync(join(media, piece[1], piece[2]));
		const size = bytes.length;
		const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
		if (range && Number(range[1]) >= size) return; // (Never answered.)
		await wait(500 + Math.random() * 1000);
		if (response.destroyed) return;
		if (range) {
			const to = range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
			bytes = bytes.subarray(Number(range[1]), to + 1);
			response.writeHead(206, { 'content-type': 'video/mp4', 'content-length': bytes.length, 'content-range': `bytes ${range[1]}-${to}/${size}` });
		} else response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': size, 'accept-ranges': 'bytes' });
		note.bytes = bytes.length;
		const download = { response, bytes, at: 0, due: 0, sentAt: Date.now(), note };
		open.add(download);
		response.on('close', () => open.delete(download));
	});
	await new Promise((done) => server.listen(PRETEND_PORT, '127.0.0.1', done));

	/* -------------------------------------------- Catalog, and a hidden Edge */

	const data = mkdtempSync(join(work, 'busy-'));
	const library = join(data, 'library.db');
	copyFileSync(from, library);
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febboxMore%' OR key IN ('ownerSessionHash', 'inventoryOn')");
	db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('febboxToken', 'ui=test')").run();
	// (Not started anywhere but where the test starts it.)
	db.prepare('DELETE FROM watch_progress WHERE title = ?').run(SHOW.title);
	db.prepare('INSERT OR REPLACE INTO watch_order_cache (key, value, saved_at) VALUES (?, ?, ?)').run(`skip-found|${SHOW.second.fid}`, JSON.stringify([{ type: 'recap', start: 0, end: SHOW.skipTo }]), Date.now());
	db.close();
	const port = Number(args.find((a) => a.startsWith('--port='))?.slice(7)) || 5297;
	const edgePort = port + 4147;
	if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) throw new Error(`Something else is on port ${port}: stop that first`);
	// (Any name but this computer's own: the player then plays Showbox as a phone or another computer does.)
	const base = `http://${args.includes('--direct') ? 'catalog.test' : '127.0.0.1'}:${port}`;
	const catalog = spawn(process.execPath, ['--import', import.meta.url, join(build, 'index.js')], {
		cwd: dirname(build),
		stdio: ['ignore', 'ignore', args.includes('--loud') ? 'inherit' : 'ignore'],
		env: { ...process.env, CATALOG_PRETEND: '1', CATALOG_DB: library, PORT: String(port), HOST: '127.0.0.1', ORIGIN: base, BODY_SIZE_LIMIT: '64M' }
	});
	const profile = mkdtempSync(join(work, 'edge-'));
	const edge = spawn(['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync), [
		'--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${edgePort}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-sync',
		'--disable-background-networking', '--disable-component-update', '--disable-extensions', '--ignore-certificate-errors', `--host-resolver-rules=MAP *.shegu.net 127.0.0.1:${PRETEND_PORT}, MAP catalog.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, 'about:blank'
	], { stdio: 'ignore' });

	try {
		for (let i = 0; i < 160; i++) {
			if (await fetch(`http://127.0.0.1:${port}/api/diagnostics`).then((r) => r.ok).catch(() => false)) break;
			await wait(250);
		}
		let target;
		for (let i = 0; i < 80 && !target; i++) {
			target = (await fetch(`http://127.0.0.1:${edgePort}/json`).then((r) => r.json()).catch(() => [])).find((one) => one.type === 'page');
			if (!target) await wait(250);
		}
		const socket = new WebSocket(target.webSocketDebuggerUrl);
		await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
		const answers = new Map();
		let n = 0;
		const send = (method, params = {}) => new Promise((done) => (answers.set(++n, done), socket.send(JSON.stringify({ id: n, method, params }))));
		const problems = [];
		socket.onmessage = (message) => {
			const d = JSON.parse(message.data);
			if (d.id) return void (answers.get(d.id)?.(d), answers.delete(d.id));
			if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
		};
		for (const part of ['Page', 'Runtime']) await send(`${part}.enable`);
		await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
		// (Edge plays Dolby sound; Catalog's own window doesn't, so it never picks that list of a quality.)
		await send('Page.addScriptToEvaluateOnNewDocument', { source: "const can = MediaSource.isTypeSupported.bind(MediaSource); MediaSource.isTypeSupported = (type) => !/ec-3|ac-3/.test(type) && can(type);" });
		const run = async (code) => {
			const { result } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
			if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
			return result?.result?.value;
		};
		const shot = async (name) => {
			const { result } = await send('Page.captureScreenshot', { format: 'png' });
			writeFileSync(join(work, name), Buffer.from(result.data, 'base64'));
		};
		const state = () => run(`
			const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'));
			if (!v) return null;
			let ahead = 0;
			for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.3 && v.buffered.end(i) > v.currentTime) ahead = v.buffered.end(i) - v.currentTime;
			return { at: v.currentTime, ahead, paused: v.paused, ready: v.readyState, seeking: v.seeking, length: v.duration, old: v.classList.contains('old-picture'), title: document.querySelector('.player-title')?.textContent?.trim() ?? '', box: document.querySelector('.slow-offer')?.textContent?.trim() ?? '' };`);
		/** Seconds until the video moves on from where it is (0.4 s of it played), after `since`. */
		const untilPlays = async (since, most = 60, right = () => true) => {
			let first = null;
			while (Date.now() - since < most * 1000) {
				const s = await state();
				if (s && right(s) && !s.paused && !s.seeking && !s.old && s.ready >= 3) {
					if (first !== null && s.at > first + 0.4) return Math.round((Date.now() - since) / 100) / 10;
					first ??= s.at;
				} else first = null;
				await wait(100);
			}
			return null;
		};
		/** Plays on for `seconds`, and says how long it stood still in that time. */
		const playOn = async (seconds) => {
			const until = Date.now() + seconds * 1000;
			let last = (await state())?.at ?? 0;
			let still = 0;
			let stops = 0;
			let standing = false;
			while (Date.now() < until) {
				await wait(250);
				const s = await state();
				const moved = s && Math.abs(s.at - last) > 0.05;
				if (!moved) {
					still += 0.25;
					if (!standing) stops++;
					standing = true;
				} else standing = false;
				last = s?.at ?? last;
			}
			return `${stops} stops, ${still.toFixed(1)} s still`;
		};
		/** The bar clicked at a moment of the video, as a mouse does it. */
		const jump = async (seconds) => {
			await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 500 });
			await wait(300);
			const bar = await run(`const r = document.querySelector('.progress-bar').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, width: r.width };`);
			const x = bar.x + (bar.width * seconds) / LENGTH;
			for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y: bar.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
		};
		const held = async (fid) => {
			const folder = join(data, 'downloads-ahead');
			if (!existsSync(folder)) return 'nothing';
			const found = readdirSync(folder).filter((f) => existsSync(join(folder, f, 'copy.txt')) && readFileSync(join(folder, f, 'copy.txt'), 'utf8').startsWith(`showbox:${fid}~`));
			return found.map((f) => `${readFileSync(join(folder, f, 'copy.txt'), 'utf8').split('~')[1]}: ${readdirSync(join(folder, f)).filter((one) => /^\d+$/.test(one)).length}`).join(', ') || 'nothing';
		};
		const report = (what, value) => console.log(`${what.padEnd(58)} ${value}`);

		console.log(`\n${build}${args.includes('--direct') ? ', as another device' : ''}`);
		const { title, year, season, first, second } = SHOW;
		if (args.includes('--sleep')) {
			[eachMbps, allMbps] = [60, 300];
			let bad = 0;
			const check = (what, ok, more = '') => {
				if (!ok) bad++;
				console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more === '' ? '' : ` · ${more}`}`);
			};
			const openFirst = async () => {
				await send('Page.navigate', { url: `${base}/watch?${new URLSearchParams({ title, type: 'tv', year, resume_s: String(season), resume_e: String(first.episode), auto: '1' })}` });
				return untilPlays(Date.now(), 60, (s) => s.title.includes(`E${first.episode}`));
			};
			/** Opens the player's settings and presses one of the sleep timer's buttons. */
			const pick = async (label, picture = '') => {
				await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 500 + Math.round(Math.random() * 40) });
				await run(`if (!document.querySelector('.popup-settings')) document.querySelector('.controls button[title*="ettings"], .controls button[aria-label*="ettings"]').click();`);
				await wait(300);
				const found = await run(`const b = [...document.querySelectorAll('.popup-settings .speed-chip')].find((one) => one.textContent.trim() === ${JSON.stringify(label)}); b?.scrollIntoView({ block: 'center' }); b?.click(); return !!b;`);
				await wait(200);
				if (picture) await shot(picture);
				const on = found && (await run(`return [...document.querySelectorAll('.popup-settings .speed-chip.active')].some((one) => one.textContent.trim() === ${JSON.stringify(label)});`));
				// (Closed again: the bar under it has to be clickable.)
				await run(`document.querySelector('.popup-settings') && document.querySelector('.controls button[title*="ettings"], .controls button[aria-label*="ettings"]').click();`);
				return on;
			};
			const note = () => run(`return document.querySelector('.sleep-note')?.textContent ?? '';`);
			const warning = () => run(`return [...document.querySelectorAll('.next-ep-btn')].find((b) => /Keep watching/.test(b.textContent))?.textContent.replace(/\\s+/g, ' ').trim() ?? '';`);
			/** The clock moved on, as if the time had gone by. */
			const later = (ms) => run(`window.realNow ??= Date.now.bind(Date); window.shift = (window.shift ?? 0) + ${ms}; Date.now = () => window.realNow() + window.shift;`);

			await openFirst();
			await run(`localStorage.setItem('catalog-autoplay', '1');`);
			check('plays', (await openFirst()) !== null);
			check('15 minutes can be picked', await pick('15 min', 'sleep-menu.png'));
			await later(14 * 60_000 + 36_000);
			await wait(1500);
			check('says so half a minute before', /Pausing in \d+ s Keep watching/.test(await warning()), await warning());
			check('and still plays', !(await state()).paused);
			await shot('sleep-warning.png');
			await run(`[...document.querySelectorAll('.next-ep-btn')].find((b) => /Keep watching/.test(b.textContent)).click();`);
			await later(60_000);
			await wait(2000);
			check('Keep watching turns it off', !(await warning()) && !(await state()).paused);
			await pick('30 min');
			await later(30 * 60_000);
			await wait(1500);
			const at = (await state()).at;
			check('pauses when the time is up', (await state()).paused && /Paused by the sleep timer/.test(await note()), await note());
			await wait(6000);
			check('and stays paused', (await state()).paused && Math.abs((await state()).at - at) < 0.3);
			await shot('sleep-paused.png');
			await run(`[...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby')).play();`);
			check('plays on when asked', (await untilPlays(Date.now(), 20)) !== null && !(await note()));

			check('End of episode can be picked', await pick('End of episode'));
			await jump(LENGTH - 9);
			for (let i = 0; i < 200 && !(await note()); i++) await wait(150);
			await wait(6000);
			let now = await state();
			check('stops at the end of the episode', now.paused && now.title.includes(`E${first.episode}`) && now.at > LENGTH - 2, JSON.stringify(now));
			check('and says why', /Paused by the sleep timer/.test(await note()));
			await run(`[...document.querySelectorAll('.next-ep-btn')].find((b) => /Next Episode/.test(b.textContent)).click();`);
			check('Next Episode then plays', (await untilPlays(Date.now(), 60, (s) => s.title.includes(`E${second.episode}`))) !== null);

			await openFirst();
			await jump(LENGTH - 9);
			check('without it, the next one starts by itself', (await untilPlays(Date.now(), 90, (s) => s.title.includes(`E${second.episode}`))) !== null);
			check('no errors on the page', !problems.length, problems.slice(0, 3).join(' | '));
			console.log(bad ? `${bad} failed` : 'all passed');
			return;
		}
		if (args.includes('--dead')) {
			await send('Page.navigate', { url: `${base}/watch?${new URLSearchParams({ title, type: 'tv', year, resume_s: String(season), resume_e: String(first.episode), auto: '1' })}` });
			const opened = Date.now();
			let said = '';
			while (!said && Date.now() - opened < 120_000) said = (await run(`return document.querySelector('.player-error')?.textContent?.trim() ?? '';`).catch(() => '')) || (await wait(500), '');
			report('A server that never sends the picture', said ? `after ${Math.round((Date.now() - opened) / 1000)} s: ${said}` : 'nothing said in two minutes');
			return;
		}
		if (args.includes('--box')) {
			[eachMbps, allMbps] = [0.9, 2.4];
			await send('Page.navigate', { url: `${base}/watch?${new URLSearchParams({ title, type: 'tv', year, resume_s: String(season), resume_e: String(first.episode), auto: '1' })}` });
			const opened = Date.now();
			let box = '';
			while (!box && Date.now() - opened < 240_000) box = (await state().catch(() => null))?.box || (await wait(500), '');
			report('The box, on a server too slow for the video', box ? `after ${Math.round((Date.now() - opened) / 1000)} s: ${box}` : 'never came');
			report('  its buttons', await run(`return [...document.querySelectorAll('.slow-offer button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()).join(' | ');`));
			await shot('busy-box.png');
			[eachMbps, allMbps] = [40, 200];
			const fast = Date.now();
			const plays = await untilPlays(fast, 90);
			while ((await state())?.box && Date.now() - fast < 90_000) await wait(100);
			report('  once the server is fast again', `plays after ${plays} s, the box gone after ${((Date.now() - fast) / 1000).toFixed(1)} s`);
			return;
		}
		let since = Date.now();
		await send('Page.navigate', { url: `${base}/watch?${new URLSearchParams({ title, type: 'tv', year, resume_s: String(season), resume_e: String(first.episode), auto: '1' })}` });
		report(`Opening E${first.episode}, until it plays`, `${await untilPlays(since, 90, (s) => s.title.includes(`E${first.episode}`))} s`);
		report('  then 20 s of it', await playOn(20));
		since = Date.now();
		await jump(LENGTH * 0.55);
		report('A jump past the middle, until it plays', `${await untilPlays(since)} s`);
		report('  then 90 s of it', await playOn(90));
		report(`  E${first.episode} on this computer by now`, await held(first.fid));
		report(`  E${second.episode} on this computer by now`, await held(second.fid));
		// (The last minute and a half, as someone watching to the credits gets there.)
		await jump(LENGTH - 85);
		await untilPlays(Date.now());
		report('  the last minute and a half, up to the credits', await playOn(58));
		await shot('busy-credits.png');
		since = Date.now();
		const pressed = await run(`const b = document.querySelector('.next-ep-btn'); b?.click(); return Boolean(b);`);
		report(`Next Episode ${pressed ? 'pressed' : '(not there!)'}, until E${second.episode} plays`, `${await untilPlays(since, 90, (s) => s.title.includes(`E${second.episode}`))} s`);
		while (((await state())?.at ?? 99) < SHOW.skipFrom && Date.now() - since < 90_000) await wait(100);
		since = Date.now();
		const skipped = await run(`const b = document.querySelector('.skip-btn'); b?.click(); return b?.textContent ?? '';`);
		report(`${skipped || 'No Skip button!'} (0:0${SHOW.skipFrom} to 1:42), until it plays`, `${await untilPlays(since, 60, (s) => s.at > SHOW.skipTo - 5)} s`);
		report('  then 30 s of it', await playOn(30));
		const s = await state();
		report('  the "keeps stopping" box', s?.box || 'not there');
		// The browser's player giving up, as when the headphones it plays to are switched off.
		const before = (await state()).at;
		since = Date.now();
		await run(`
			const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'));
			Object.defineProperty(v, 'error', { configurable: true, get: () => ({ code: 3, message: 'AUDIO_RENDERER_ERROR: audio render error' }) });
			v.dispatchEvent(new Event('error'));
			delete v.error;`);
		await wait(300);
		const again = await untilPlays(since, 30);
		report('The sound device gone, until it plays again', again === null ? 'never' : `${again} s, from ${Math.round((await state()).at - before)} s further on`);
		// Each episode's preview pictures are its own: the left of the picture is green in the first, not in the second.
		const { default: jpeg } = await import('jpeg-js');
		const pictures = {};
		for (const file of existsSync(join(data, 'previews')) ? readdirSync(join(data, 'previews')).filter((f) => f.endsWith('.json')) : []) {
			const strip = JSON.parse(readFileSync(join(data, 'previews', file), 'utf8'));
			const [name, , , episode] = String(strip.key).split('|');
			if (name !== title.toLowerCase()) continue;
			const greens = Object.values(strip.frames).map((one) => {
				const { width, height, data: rgb } = jpeg.decode(Buffer.from(one, 'base64'));
				const at = (Math.round(height * 0.7) * width + Math.round(width * 0.05)) * 4;
				return rgb[at + 1] > rgb[at] + 40 && rgb[at + 1] > rgb[at + 2] + 40;
			});
			const own = greens.filter((green) => green === (Number(episode) === first.episode)).length;
			pictures[`E${episode}`] = `${own} its own, ${greens.length - own} another's`;
		}
		report('Preview pictures kept', JSON.stringify(pictures));
		await shot('busy-after-skip.png');
		const sent = asked.filter((a) => /\.m4s$/.test(a.path));
		report('Video and sound sent in all', `${Math.round(sent.reduce((sum, a) => sum + a.bytes, 0) / 1e6)} MB in ${sent.length} downloads, ${sent.filter((a) => a.left).length} of them given up`);
		if (problems.length) console.log('Page errors:', problems.slice(0, 5));
		writeFileSync(join(work, `busy-${args.find((a) => a.startsWith('--build=')) ? 'other' : 'this'}.json`), JSON.stringify(asked));
	} finally {
		catalog.kill();
		edge.kill();
		const mark = profile.split(/[\\/]/).pop();
		try {
			execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='msedge.exe'\\" | Where-Object { $_.CommandLine -like '*${mark}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore' });
		} catch {}
		server.close();
		await wait(1500);
		for (const folder of [data, profile]) try { rmSync(folder, { recursive: true, force: true }); } catch {}
		process.exit(0);
	}
}
