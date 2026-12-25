/**
 * Runs a test from this folder that needs two Catalogs and a friends server, with all three of its own: two empty test
 * libraries with a few titles in them (librarytest-seed.mjs) and meeting-local.mjs. Nothing goes out.
 *
 *   npm run build                                                             (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/online/two-computers.mjs librarytest <a new scratch folder>
 *   node scripts/dev/online/two-computers.mjs synctest <a new scratch folder>      (two minutes)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..');
const [test, scratch] = process.argv.slice(2);
if (!test || !scratch) throw new Error('Say which test, and a new scratch folder.');
const library = (who) => join(resolve(scratch), who, 'library.db');
if (existsSync(library('a'))) throw new Error('That folder was used before.');

/** The two computers' ports, and the friends server's, as the tests here ask for them. */
const PORTS = { a: 5297, b: 5301 };
const MEETING = 8799;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const started = [];
function run(args, env = {}, stdio = 'ignore') {
	const one = spawn(process.execPath, ['--no-warnings', ...args], { cwd: repo, stdio, env: { ...process.env, ...env } });
	started.push(one);
	return one;
}
const ended = (one) => new Promise((done) => one.on('exit', done));
async function catalog(who) {
	const port = PORTS[who];
	const one = run(['--import', pathToFileURL(join(here, '..', 'offline-run.mjs')).href, 'build/index.js'], {
		CATALOG_DB: library(who), CATALOG_CUT_OFF: '1', HOST: '127.0.0.1', PORT: String(port), ORIGIN: `http://127.0.0.1:${port}`
	});
	for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/api/diagnostics`).then((r) => r.ok, () => false)); i++) {
		if (i > 200 || one.exitCode !== null) throw new Error(`Catalog didn't start on ${port}`);
		await wait(200);
	}
	return one;
}

let failed = 1;
try {
	for (const who of ['a', 'b']) mkdirSync(dirname(library(who)), { recursive: true });
	run([join(here, '..', 'meeting-local.mjs'), repo, join(resolve(scratch), 'meeting.db'), String(MEETING)], { CATALOG_JOIN_CODE: 'TESTJOIN' });
	// Each runs once by itself, which makes its library; then the titles go in with nobody else writing.
	for (const who of ['a', 'b']) {
		const one = await catalog(who);
		one.kill();
		await ended(one);
		await ended(run([join(here, 'librarytest-seed.mjs'), library(who), who], { CATALOG_FIXTURE_WORKER: `http://127.0.0.1:${MEETING}` }));
		if (test !== 'synctest') continue;
		// (That one looks at what's on from the start: the seed turns syncing off, for librarytest to turn on itself.)
		const db = new DatabaseSync(library(who));
		db.exec("DELETE FROM settings WHERE key IN ('onlineLibraryOff', 'onlineRemovals')");
		db.close();
	}
	await Promise.all([catalog('a'), catalog('b')]);
	failed = await ended(run([join(here, `${test}.mjs`), library('a'), library('b')], {}, 'inherit'));
} finally {
	for (const one of started) one.kill();
}
process.exit(failed ? 1 : 0);
