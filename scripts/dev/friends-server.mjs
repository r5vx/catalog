/**
 * A friends server of its own for a test (meeting-local.mjs: nothing goes out), and people on it who each have their
 * own Catalog, here only its requests:
 *
 *   const friends = await friendsServer({ library, folder });    // the library copy is pointed at it, on its own port
 *   const ann = await friends.person('Ann');                     // { name, id, code, ask(path, body, method) }
 *   await friends.stop(); await friends.start();                 // away for a while
 *   await friends.into(page);                                    // offline-run.mjs's page hears of news at once
 *
 * Catalog joins it with `POST /api/online { action: 'connect', join: 'LOCALTEST', name }`.
 */
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wait } from './offline-run.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export async function friendsServer({ library, folder }) {
	const port = process.env.CATALOG_TEST_MEETING_PORT ?? '8787';
	const url = `http://127.0.0.1:${port}`;
	const file = join(folder, 'meeting.db');
	const run = (script, ...args) => spawn(process.execPath, ['--no-warnings', join(here, script), ...args], { stdio: 'inherit' });
	let server;
	const answers = () => fetch(`${url}/v1/info`).then((r) => r.ok, () => false);
	/** Tells the page that something happened: a message, or a room's change. */
	let ring = async (_kind, _room) => {};
	const friends = {
		url,
		async start() {
			server = run('meeting-local.mjs', join(here, '..', '..'), file, port);
			for (let i = 0; i < 100 && !(await answers()); i++) await wait(100);
		},
		async stop() {
			server.kill();
			for (let i = 0; i < 50 && (await answers()); i++) await wait(100);
		},
		/**
		 * The real server tells each Catalog of news the moment it happens; this one has no line for it. From the next
		 * page opened on, the page hears of what these people do, and of its own changes to a room, which come back too.
		 */
		async into(page) {
			await page.send('Page.addScriptToEvaluateOnNewDocument', {
				source: `(() => {
					const real = window.fetch.bind(window);
					window.ring = (kind, code) => window.news?.dispatchEvent(new MessageEvent(kind, { data: JSON.stringify({ code }) }));
					window.EventSource = class extends EventTarget {
						constructor() {
							super();
							window.news = this;
							setTimeout(() => this.dispatchEvent(new MessageEvent('live', { data: '{"live":true}' })));
						}
						close() {}
					};
					window.fetch = async (input, init) => {
						const answer = await real(input, init);
						const room = init?.method === 'PUT' && /\\/rooms\\/(\\w{6})\\/state/.exec(String(input));
						if (room) window.ring('room', room[1]);
						return answer;
					};
				})();`
			});
			ring = (kind, room) => page.eval(`window.ring?.(${JSON.stringify(kind)}, ${JSON.stringify(room)})`).catch(() => {});
		},
		/** The server's own tables. */
		db(work) {
			const db = new DatabaseSync(file, { timeout: 10_000 });
			try {
				return work(db);
			} finally {
				db.close();
			}
		},
		async person(name) {
			const { house, key } = await fetch(`${url}/v1/houses`, { method: 'POST', body: JSON.stringify({ join: 'LOCALTEST', name }) }).then((r) => r.json());
			const ask = async (path, body, method = body ? 'POST' : 'GET') => {
				const response = await fetch(`${url}/v1/${path}`, { method, headers: { Authorization: `Bearer ${house}.${key}`, 'X-Catalog-Profile': '0', 'X-Catalog-Name': encodeURIComponent(name) }, body: body && JSON.stringify(body) });
				const answer = { status: response.status, ...(await response.json()) };
				const room = /^rooms\/(\w{6})\//.exec(path)?.[1] ?? (path === 'messages' ? body?.room : '');
				if (response.ok && body && (room || path === 'messages')) await ring(room ? 'room' : 'msg', room ?? '');
				return answer;
			};
			const me = (await ask('friends')).me;
			return { name, ask, id: me.id, code: (await ask('friends/code', {})).code };
		}
	};
	await new Promise((done) => run('meeting-local-prep.mjs', library, url).on('exit', done));
	await friends.start();
	return friends;
}
