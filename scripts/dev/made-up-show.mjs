/**
 * A show that doesn't exist, for trying the real player in a hidden browser with nothing going out: what the player
 * asks the computer for is answered here, and every copy plays the same 100 seconds of a test picture (made by
 * ffmpeg the first time, into `<work>/media`).
 *
 *   const show = await madeUpShow({ work, answers: { '/api/watch/resolve': (query, body) => … } });
 *   await offlineRun({ library, work, async test(page, base) { await show.into(page); …; await show.playing(page, 1); } });
 *   show.close();
 *
 * A link is `show.link('one')` (one sound track) or `show.link('dual')` (Japanese and English, English first, as in
 * most Showbox files). copy-choice-test.mjs and player-places-test.mjs use it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { wait } from './offline-run.mjs';

function makeVideos(media) {
	if (existsSync(join(media, 'dual.m3u8')) && existsSync(join(media, 'other.m3u8'))) return;
	mkdirSync(media, { recursive: true });
	const ffmpeg = (...more) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...more], { cwd: media });
	const hls = (name) => ['-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_filename', `${name}_%d.ts`, `${name}.m3u8`];
	// (100 seconds: too short for the player to work out these tiny videos' own Mbps, which would take the made-up ones' place.)
	const picture = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=12'];
	// (Showbox's is really 1080p: one of 480p or less counts as held back by Febbox, and another copy plays.)
	const large = ['-f', 'lavfi', '-i', 'color=c=0x204060:s=1920x1080:r=5'];
	const tone = (hz) => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000`];
	const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '48', '-b:v', '120k'];
	const aac = ['-c:a', 'aac', '-b:a', '48k'];
	ffmpeg(...picture, ...tone(300), '-t', '100', ...h264, ...aac, ...hls('one'));
	// (A different sound for a neighbouring episode, so looking for a shared intro or credits finds none.)
	ffmpeg(...picture, ...tone(500), '-t', '100', ...h264, ...aac, ...hls('other'));
	ffmpeg(...large, '-t', '100', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '20', ...hls('picture'));
	ffmpeg(...tone(300), '-t', '100', '-vn', ...aac, ...hls('ja'));
	ffmpeg(...tone(600), '-t', '100', '-vn', ...aac, ...hls('en'));
	// (The dub is the file's own default, as in Bleach's on Showbox.)
	const sound = (file, name, standard) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="${file}",NAME="${name}",DEFAULT=${standard},AUTOSELECT=YES,URI="${file}.m3u8"`;
	writeFileSync(join(media, 'dual.m3u8'), ['#EXTM3U', '#EXT-X-VERSION:4', sound('en', 'English', 'YES'), sound('ja', 'Japanese', 'NO'), '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=1920x1080,CODECS="avc1.42c028,mp4a.40.2",AUDIO="a"', 'picture.m3u8'].join('\n'));
}

/** `answers`: by address, a function of the query and the body sent, giving what the computer would say. */
export async function madeUpShow({ work, answers }) {
	const media = join(work, 'media');
	makeVideos(media);
	const port = (Number(process.env.CATALOG_TEST_PORT) || 5297) + 6;
	const all = {
		'/api/watch/prefetch': () => ({ copy: null, ok: true }),
		'/api/watch/subtitles': () => [],
		'/api/watch/skip-times': () => [],
		'/api/watch/download-ahead': () => ({ ok: true }),
		...answers
	};
	let lastSound = '';
	let pause = 0;
	let held = () => false;
	const server = createServer(async (request, response) => {
		const url = new URL(request.url, 'http://x');
		response.setHeader('access-control-allow-origin', '*');
		response.setHeader('access-control-allow-headers', '*');
		if (request.method === 'OPTIONS') return response.end();
		const made = all[url.pathname];
		if (made) {
			let text = '';
			for await (const part of request) text += part;
			const { body } = JSON.parse(text || '{}');
			response.setHeader('content-type', 'application/json');
			return response.end(JSON.stringify(await made(url.searchParams, body ? JSON.parse(body) : null)));
		}
		const file = join(media, url.pathname.slice(1));
		if (!/^\/[\w.]+$/.test(url.pathname) || !existsSync(file)) return response.writeHead(404).end();
		if (/^\/(ja|en)_\d+\.ts$/.test(url.pathname)) lastSound = url.pathname.slice(1, 3);
		if (pause && file.endsWith('.ts')) await wait(pause);
		// (Never answered, as a site that takes the question and goes quiet.)
		if (held(url)) return;
		// (DASH fixtures too: manifest.mpd, init/chunk .m4s pieces.)
		const kind = file.endsWith('.mpd') ? 'application/dash+xml' : file.endsWith('.mp4') || file.endsWith('.m4s') ? 'video/mp4' : file.endsWith('.ts') ? 'video/mp2t' : file.endsWith('.vtt') ? 'text/vtt' : 'application/vnd.apple.mpegurl';
		response.setHeader('content-type', kind);
		response.end(readFileSync(file));
	});
	await new Promise((done) => server.listen(port, '127.0.0.1', done));

	return {
		/** A video's address; `copy` only tells one from another. */
		link: (name, copy = '') => `http://127.0.0.1:${port}/${name}.m3u8?copy=${encodeURIComponent(copy)}`,
		/** The language of the last piece of sound asked for ("ja"), in a video with two. */
		lastSound: () => lastSound,
		forgetSound: () => void (lastSound = ''),
		/** Every piece of video takes this long to come, so what's further on isn't loaded yet. */
		slow: (ms) => void (pause = ms),
		/** Addresses this says yes to get no answer at all, until it's called again. */
		hold: (which) => void (held = which ?? (() => false)),
		close: () => { server.closeAllConnections(); server.close(); },
		/** From the next page opened on, the player's questions come here. */
		into: (page) => page.send('Page.addScriptToEvaluateOnNewDocument', {
			source: `(() => {
				const real = window.fetch.bind(window);
				const made = ${JSON.stringify(Object.keys(all))};
				window.fetch = (input, init) => {
					const url = new URL(typeof input === 'string' ? input : (input.url ?? String(input)), location.href);
					if (url.origin !== location.origin || !made.includes(url.pathname)) return real(input, init);
					return real('http://127.0.0.1:${port}' + url.pathname + url.search, { method: 'POST', body: JSON.stringify({ body: init?.body ?? null }), signal: init?.signal });
				};
				// (The messages over the video go after a few seconds: every one is kept for the test.)
				window.said = [];
				new MutationObserver(() => {
					const now = document.querySelector('.quality-toast')?.textContent?.trim();
					if (now && window.said.at(-1) !== now) window.said.push(now);
				}).observe(document, { subtree: true, childList: true, characterData: true });
			})();`
		}),
		/**
		 * Waits for the video to move, then says which copy it is (the button in the top bar), which episode, and what it
		 * said. `not`: not this copy any more. `quiet`: only the video (the mini player and TVs have another top bar).
		 */
		async playing(page, episode, { not = '', quiet = false } = {}) {
			let seen = null;
			for (let i = 0; i < 120; i++) {
				seen = await page.eval(`(() => {
					const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'));
					return { at: v?.currentTime ?? 0, old: v?.classList.contains('old-picture') ?? false, title: document.querySelector('.player-title')?.textContent ?? '', copy: document.querySelector('.file-pick-btn')?.textContent?.trim() ?? '', said: window.said ?? [], problem: document.querySelector('.player-error')?.textContent?.trim() ?? '' };
				})()`).catch(() => seen);
				if (seen && seen.at > 0.5 && !seen.old && quiet) break;
				if (seen && seen.at > 0.5 && !seen.old && seen.title.includes(`E${episode}`) && !/^(Sources)?$/.test(seen.copy) && seen.copy !== not) break;
				await wait(150);
			}
			return seen;
		}
	};
}
