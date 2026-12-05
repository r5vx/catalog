import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

if (process.env.CATALOG_SIDEBAR_FIXTURE === '1') {
	const fetchLocal = globalThis.fetch;
	globalThis.fetch = async (input, options) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.hostname === '127.0.0.1') return fetchLocal(input, options);
		if (['api.themoviedb.org', 'api.deezer.com', 'graphql.anilist.co'].includes(url.hostname)) {
			await wait(1800);
			return Response.json({ results: [], data: [] });
		}
		return new Response(null, { status: 404 });
	};
} else {
	const [parent, mode] = process.argv.slice(2);
	assert(parent, 'Pass an existing directory for the isolated fixture DB.');
	const dbPath = join(mkdtempSync(join(parent, 'sidebar-fixture-')), 'isolated.db');
	const origin = 'http://127.0.0.1:5394';
	const server = spawn(process.execPath, ['--import', fileURLToPath(import.meta.url), 'build/index.js'], {
		env: { ...process.env, HOST: '127.0.0.1', PORT: '5394', CATALOG_YT_PORT: '0', CATALOG_DB: dbPath, CATALOG_SIDEBAR_FIXTURE: '1', TMDB_API_KEY: 'fixture' },
		stdio: ['ignore', 'pipe', 'inherit']
	});
	try {
		await new Promise((resolve, reject) => {
			server.once('error', reject);
			server.once('exit', code => reject(new Error(`Server exited: ${code}`)));
			server.stdout.on('data', chunk => { if (chunk.toString().includes('Listening on')) resolve(); });
		});
		const db = new DatabaseSync(dbPath);
		db.exec(`INSERT INTO watch_progress(title,type,season,episode,current_time,duration,tmdb_id)
			VALUES ('Sidebar fixture show','tv',1,1,45,1200,123456);
			INSERT INTO my_watch_orders(id,name) VALUES ('collection-10','Sidebar fixture list');`);
		db.close();
		const welcome = await fetch(origin + '/welcome?/skip', { method: 'POST', headers: {
			origin, 'x-sveltekit-action': 'true'
		}, body: new URLSearchParams() });
		assert(welcome.ok);
		const routes = [
			['Home', '/new'], ['All', '/', '?library=1'], ['Movies', '/', '?cat=movies'],
			['TV Shows', '/', '?cat=tv'], ['Anime', '/', '?cat=anime'], ['Friends', '/', '?cat=friends'],
			['Watch list', '/orders'], ['Notes', '/notes'], ['Browse', '/browse'], ['Browse Actors', '/browse', '?cat=actors'],
			['Games', '/games'], ['Live TV', '/live'], ['YouTube', '/youtube'], ['Twitch', '/twitch'],
			['Downloads', '/downloads'], ['Settings', '/settings']
		];
		for (const [label, route, search = ''] of routes) {
			const start = performance.now();
			const res = await fetch(origin + (route === '/' ? '' : route) + '/__data.json' + search);
			assert.equal(res.status, 200, route);
			let shell;
			let chunks = 0;
			let pending = '';
			for await (const line of res.body.pipeThrough(new TextDecoderStream())) {
				pending += line;
				const parts = pending.split('\n');
				pending = parts.pop();
				for (const part of parts.filter(Boolean)) {
					const answer = JSON.parse(part);
					if (shell === undefined) {
						assert.equal(answer.type, 'data', route);
						shell = Math.round(performance.now() - start);
					}
					if (answer.type === 'chunk') chunks++;
				}
			}
			const total = Math.round(performance.now() - start);
			if (pending) {
				assert.equal(JSON.parse(pending).type, 'data', route);
				shell ??= total;
			}
			assert.notEqual(shell, undefined, route);
			console.log(`${label}\t${shell} ms shell\t${total} ms complete\t${chunks} deferred chunks`);
			if (mode !== 'baseline' && ['Friends', 'Games', 'Watch list', 'Browse', 'Browse Actors'].includes(label)) {
				assert(shell < 1000, `${label} still blocks on the 1.8 s fixture`);
				if (label === 'Friends') assert.equal(chunks, 0);
				else assert(chunks > 0, `${label} lost its deferred data`);
			}
		}
	} finally {
		if (server.pid && server.exitCode === null && server.signalCode === null) {
			const stopped = once(server, 'exit');
			server.kill('SIGKILL');
			await stopped;
		}
	}
}
