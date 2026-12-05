import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { usableFrame } from '../../src/lib/server/catasong/frameOrder.ts';

const file = fileURLToPath(import.meta.url);
const origin = 'http://127.0.0.1:5396';
if (process.env.CATALOG_FREEZE_FIXTURE === '1') {
	const localFetch = globalThis.fetch;
	const title = 'Fixture Film';
	const film = { id: 55333, title, release_date: '1985-01-01', vote_count: 1000 };
	const slow = { ...film, id: 55334, title: 'Slow Film' };
	const slowNext = process.env.CATALOG_SLOW_NEXT === '1';
	let discoveries = 0;
	const ponyo = { id: 12429, title: 'Ponyo', release_date: '2008-07-19', vote_count: 5101 };
	const pixels = Buffer.from(Array.from({ length: 128 * 72 * 4 }, (_, i) => (i * 73 + (i >> 8) * 131) % 256));
	const picture = jpeg.encode({ data: pixels, width: 128, height: 72 }, 85).data;
	const black = jpeg.encode({ data: Buffer.alloc(pixels.length), width: 128, height: 72 }, 85).data;
	globalThis.fetch = async (input, options) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.hostname === '127.0.0.1') return localFetch(input, options);
		const { hostname, pathname } = url;
		if (hostname === 'movie-screencaps.com' && pathname === '/sitemap_index.xml') {
			await delay(1800);
			return new Response('<loc>https://movie-screencaps.com/post-sitemap.xml</loc>');
		}
		if (hostname === 'movie-screencaps.com') {
			assert.equal(pathname, '/post-sitemap.xml', 'Hard should reject Ponyo before opening the gallery');
			return new Response('<urlset><loc>https://movie-screencaps.com/ponyo-2008/</loc></urlset>');
		}
		if (hostname === 'api.themoviedb.org') {
			await delay(75);
			if (pathname.endsWith('/discover/movie')) {
				const low = Number(url.searchParams.get('vote_count.gte'));
				const high = Number(url.searchParams.get('vote_count.lte') ?? Infinity);
				const next = slowNext && high === 1999 && discoveries++ > 0 ? slow : film;
				return Response.json({ results: [next, ponyo].filter(({ vote_count }) => vote_count >= low && vote_count <= high) });
			}
			if (pathname.endsWith('/search/movie') && url.searchParams.get('query') === 'ponyo') return Response.json({ results: [ponyo] });
			if (pathname.endsWith('/movie/55333')) return Response.json({ ...film, credits: { crew: [] } });
			if (pathname.endsWith('/movie/55334')) {
				await delay(3200);
				return Response.json({ ...slow, credits: { crew: [] } });
			}
			if (pathname.endsWith('/movie/12429')) return Response.json({ ...ponyo, credits: { crew: [] } });
			return Response.json({ results: [] });
		}
		if (hostname === 'film-grab.com') {
			await delay(100);
			if (pathname.endsWith('/posts')) return Response.json([{ id: 55, title: { rendered: title } }, { id: 56, title: { rendered: slow.title } }, { id: 12, title: { rendered: 'Ponyo' } }], { headers: { 'x-wp-totalpages': '1' } });
			return Response.json({ content: { rendered: Array.from({ length: 12 }, (_, n) => `<img src="https://fixture.invalid/photo-gallery/thumb/${n}.jpg">`).join('') } });
		}
		if (hostname === 'fixture.invalid') {
			await delay(40);
			if (process.env.CATALOG_BLANK_FRAME === '1' && /\/1\.jpg$/.test(pathname)) {
				if (!pathname.includes('/thumb/')) console.log('Fixture served blank full-sized frame.');
				return new Response(black, { headers: { 'content-type': 'image/jpeg' } });
			}
			return new Response(picture, { headers: { 'content-type': 'image/jpeg' } });
		}
		return new Response(null, { status: 404 });
	};
} else {
	const [parent, mode] = process.argv.slice(2);
	assert(parent, 'Pass an existing directory for the isolated fixture DB.');
	const db = join(mkdtempSync(join(parent, 'freeze-startup-')), 'isolated.db');
	const server = fork('build/index.js', [], {
		execArgv: ['--import', file],
		env: { ...process.env, HOST: '127.0.0.1', PORT: '5396', CATALOG_YT_PORT: '0', CATALOG_DB: db, CATALOG_DESKTOP: '1', CATALOG_FREEZE_FIXTURE: '1', TMDB_API_KEY: 'fixture' },
		stdio: ['ignore', 'pipe', 'inherit', 'ipc']
	});
	let servedBlank = false;
	server.stdout.on('data', chunk => { if (chunk.toString().includes('Fixture served blank')) servedBlank = true; });
	try {
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.once('exit', code => reject(new Error(`Server exited: ${code}`)));
			server.stdout.on('data', chunk => { if (chunk.toString().includes('Listening on')) resolve(); });
		});
		const welcome = await fetch(origin + '/welcome?/skip', { method: 'POST', headers: { origin, 'x-sveltekit-action': 'true' }, body: new URLSearchParams() });
		assert(welcome.ok);
		const start = performance.now();
		const result = await (await fetch(origin + '/api/games/movie?do=round&level=hard')).json();
		const elapsed = Math.round(performance.now() - start);
		assert(result.token && result.frames.length === 1, JSON.stringify(result));
		const firstFrame = await fetch(origin + result.frames[0]);
		assert.equal(firstFrame.headers.get('content-type'), 'image/jpeg');
		if (process.env.CATALOG_BLANK_FRAME === '1') {
			assert(servedBlank, 'The blank candidate must be downloaded and checked.');
			assert(usableFrame(new Uint8Array(await firstFrame.arrayBuffer())), 'The served first frame must not be blank.');
			console.log('Freeze Frame quality: the blank opening candidate was checked and replaced before the round was served.');
			const date = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
			const address = (n) => `https://fixture.invalid/photo-gallery/${n}.jpg`;
			const film = { id: 55333, title: 'Fixture Film', directorIds: [], studioIds: [],
				frames: [1, 2, 3, 4, 5, 6].map(address) };
			const library = new DatabaseSync(db);
			const key = `movie-game-day3|${date}`;
			library.prepare('INSERT OR REPLACE INTO watch_order_cache VALUES (?, ?, ?)').run(key, JSON.stringify(film), Date.now());
			const daily = await (await fetch(origin + '/api/games/movie?do=today')).json();
			assert.equal(daily.frames.length, 1);
			const repaired = JSON.parse(library.prepare('SELECT value FROM watch_order_cache WHERE key = ?').get(key).value);
			library.close();
			assert.equal(repaired.id, film.id);
			assert.deepEqual(repaired.frames.slice(1), film.frames.slice(1));
			assert(!film.frames.includes(repaired.frames[0]));
			assert(usableFrame(new Uint8Array(await (await fetch(origin + daily.frames[0])).arrayBuffer())));
			console.log('Freeze Frame Daily: the cached black frame was swapped without changing the film or its other five frames.');
		}
		console.log(`Freeze Frame Hard: first playable round in ${elapsed} ms (Movie Screencaps index delayed 1800 ms).`);
		if (mode === 'baseline') assert(elapsed >= 1800);
		else {
			assert(elapsed < 1500, 'Hard still waits for the Movie Screencaps index.');
			const guess = async (token, film) => (await fetch(origin + '/api/games/movie', {
				method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ token, guess: film })
			})).json();
			if (process.env.CATALOG_SLOW_NEXT === '1') {
				for (let i = 0; i < 6; i++) assert.equal((await guess(result.token, null)).play.done, i === 5);
				const ask = async () => (await fetch(origin + '/api/games/movie?do=round&level=hard')).json();
				assert.deepEqual(await ask(), { waiting: true }, 'A delayed look-ahead should yield a retry response.');
				let next;
				for (let i = 0; i < 8; i++) {
					await delay(250);
					next = await ask();
					if (!next.waiting) break;
				}
				assert(next?.token && next.token !== result.token);
				assert.equal((await guess(next.token, { id: 55334, title: 'Slow Film' })).play.won, true);
				console.log('Freeze Frame Hard: six rapid skips, slow look-ahead, and Next reached the second film.');
			} else assert.equal((await guess(result.token, { id: 55333, title: 'Fixture Film' })).play.won, true);
			const easy = await (await fetch(origin + '/api/games/movie?do=round&level=easy')).json();
			assert.equal((await guess(easy.token, { id: 12429, title: 'Ponyo' })).play.won, true);
			console.log('Freeze Frame difficulty: Ponyo (5,101 votes) is selected for Easy, not Hard.');
			if (!process.env.CATALOG_BLANK_FRAME && !process.env.CATALOG_SLOW_NEXT) {
				const manifest = await (await fetch(origin + '/api/games/movie/previews')).json();
				assert(manifest.addresses.length);
				const preview = await fetch(origin + manifest.addresses[0]);
				assert.equal(preview.headers.get('cache-control'), 'private, max-age=86400');
				assert(usableFrame(new Uint8Array(await preview.arrayBuffer())));
				const previews = async () => {
					const response = await fetch(origin + '/games');
					assert.equal(response.status, 200);
					const page = await response.text();
					return [...new Set(page.match(/\/api\/games\/movie\/previews\?n=\d+&v=[a-z0-9]+/g))];
				};
				const first = await previews();
				assert(first.length, 'Games should stream Freeze Frame previews.');
				assert.deepEqual(new Set(first), new Set(manifest.addresses));
				assert.deepEqual(await previews(), first);
				console.log('Games: repeated navigation returns the same Freeze Frame preview addresses.');
				const anime = Array.from({ length: 5 }, (_, i) => ({
					id: i + 700, english: null, romaji: ['Cowboy Bebop', 'Trigun', 'Death Note', 'Naruto', 'Nana'][i], cover: null, year: 1999
				}));
				const database = new DatabaseSync(db);
				database.prepare('INSERT INTO watch_order_cache (key, value, saved_at) VALUES (?, ?, ?)')
					.run('catasong-anime2|easy', JSON.stringify({ shows: anime, themes: anime.map((show) => ({ audio: 'fixture.ogg', show: show.id, type: 'OP', sequence: 1, song: null, artist: null })), page: 3, done: true }), Date.now());
				database.close();
				const askDaily = async (mode) => (await fetch(origin + '/api/catasong/anime?do=daily&mode=' + mode)).json();
				const daily = await askDaily('typed');
				assert(daily.token && daily.choices.length === 4 && !daily.daily.answer);
				assert.equal((await askDaily('choice')).token, daily.token);
				const askGuess = async (mode, id) => fetch(origin + '/api/catasong/anime', {
					method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ token: daily.token, id, mode })
				});
				const date = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
				let hash = 0x811c9dc5;
				for (const letter of date) hash = Math.imul(hash ^ letter.codePointAt(0), 0x01000193) >>> 0;
				const winner = anime[hash % anime.length];
				const wrong = anime.find((entry) => entry !== winner);
				assert.equal((await (await askGuess('typed', wrong.id)).json()).answer, null);
				assert.deepEqual((await askDaily('choice')).daily.wrong, [wrong.romaji]);
				assert.equal((await askGuess('choice', winner.id)).status, 409);
				assert.equal((await (await askGuess('typed', winner.id)).json()).streak, 1);
				const replay = await askDaily('choice');
				assert.equal(replay.daily.answer.id, winner.id);
				assert.equal(replay.daily.best, 1);
				assert.equal((await (await askGuess('typed', winner.id)).json()).streak, 1);
				console.log('Guess the Anime Daily: fixed song, persisted guesses, answer-mode lock, one win and best streak.');
			}
		}
	} finally {
		if (server.exitCode === null && server.signalCode === null) {
			const stopped = once(server, 'exit');
			if (mode === 'baseline') {
				server.disconnect();
				server.kill('SIGTERM');
			} else {
				server.send({ type: 'desktop-shutdown' });
			}
			const timeout = setTimeout(() => server.kill('SIGTERM'), 5000);
			const [code] = await stopped;
			clearTimeout(timeout);
			if (mode !== 'baseline') {
				assert.equal(code, 0, 'Catalog desktop shutdown did not close the fixture server.');
				console.log('Catalog desktop shutdown: server drained and closed its library.');
			}
		}
	}
}
