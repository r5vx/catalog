// Runs Catalog's meeting point (cloud/src/worker.js) in plain Node for testing, on a throwaway SQLite
// file standing in for Cloudflare D1. The Bell (live socket) is left out: env.BELL is undefined, so
// /v1/push answers 404 and Catalog falls back to asking now and then.
// Usage: node scripts/dev/meeting-local.mjs <repo> <db file in the scratchpad> <port, e.g. 8787>
// Join code LOCALTEST (or CATALOG_JOIN_CODE), owner key "localadmin-key-for-testing-only" (header X-Catalog-Admin).
// Point a library copy at it with scripts/dev/meeting-local-prep.mjs <copy> http://127.0.0.1:8787
// (drops the copy's real online keys first). Never point the real library or the real server here.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [repo, dbFile, port = '8787'] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));

const fresh = !existsSync(dbFile);
const sqlite = new DatabaseSync(dbFile, { timeout: 10_000 });
if (fresh) sqlite.exec(readFileSync(join(repo, 'cloud/schema.sql'), 'utf8'));

const plain = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v);
class Stmt {
	constructor(sql, args = []) {
		this.sql = sql;
		this.args = args;
	}
	bind(...args) {
		return new Stmt(this.sql, args.map(plain));
	}
	exec() {
		const s = sqlite.prepare(this.sql);
		if (s.columns().length) return { results: s.all(...this.args), meta: { changes: 0, last_row_id: 0 } };
		const r = s.run(...this.args);
		return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
	}
	async all() {
		return this.exec();
	}
	async run() {
		return this.exec();
	}
	async first(column) {
		const row = this.exec().results[0] ?? null;
		return column && row ? row[column] : row;
	}
	async raw() {
		return this.exec().results.map((r) => Object.values(r));
	}
}
const DB = {
	prepare: (sql) => new Stmt(sql),
	batch: async (stmts) => {
		sqlite.exec('BEGIN');
		try {
			const out = stmts.map((s) => s.exec());
			sqlite.exec('COMMIT');
			return out;
		} catch (e) {
			sqlite.exec('ROLLBACK');
			throw e;
		}
	},
	exec: async (sql) => {
		sqlite.exec(sql);
		return { count: 1 };
	}
};

// The worker, with Cloudflare's DurableObject import swapped for a stand-in.
const src = readFileSync(join(repo, 'cloud/src/worker.js'), 'utf8').replace(
	/^import \{ DurableObject \} from 'cloudflare:workers';/m,
	'class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }'
);
const copy = join(here, 'worker-under-test.mjs');
writeFileSync(copy, src);
const worker = (await import(pathToFileURL(copy).href + '?t=' + Date.now())).default;

const env = { DB, JOIN_CODE: process.env.CATALOG_JOIN_CODE ?? 'LOCALTEST', ADMIN_KEY: 'localadmin-key-for-testing-only' };
const ctx = { waitUntil: (p) => Promise.resolve(p).catch((e) => console.error('[waitUntil]', e?.message)), passThroughOnException() {} };

createServer(async (req, res) => {
	const chunks = [];
	for await (const c of req) chunks.push(c);
	const body = chunks.length ? Buffer.concat(chunks) : undefined;
	const headers = new Headers();
	for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
	headers.set('CF-Connecting-IP', '127.0.0.1');
	const request = new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body });
	try {
		const answer = await worker.fetch(request, env, ctx);
		const out = Buffer.from(await answer.arrayBuffer());
		res.writeHead(answer.status, Object.fromEntries(answer.headers));
		res.end(out);
		if (answer.status >= 500) console.error(req.method, req.url, answer.status, out.toString().slice(0, 300));
	} catch (e) {
		console.error('[crash]', req.method, req.url, e?.stack ?? e);
		res.writeHead(500, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ error: String(e?.message ?? e) }));
	}
}).listen(Number(port), '127.0.0.1', () => console.log(`meeting point (test) on http://127.0.0.1:${port}`));
