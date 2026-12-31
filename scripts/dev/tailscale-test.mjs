/**
 * Tailscale from Catalog (src/lib/server/tailscale.ts) against a stand-in: signing in, connecting, the
 * phone's secure address, and coming on with Catalog. It never touches this computer's own Tailscale.
 *
 *   node scripts/dev/tailscale-test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import ts from 'typescript';

const folder = mkdtempSync(join(tmpdir(), 'catalog-tailscale-test-'));
const stateFile = join(folder, 'state.json');
const callsFile = join(folder, 'calls.log');
const cli = join(folder, 'tailscale.mjs');

// What Tailscale's command-line tool does, as far as Catalog uses it. `state.json` is the service.
writeFileSync(cli, `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const read = () => JSON.parse(readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const write = (change) => writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify({ ...read(), ...change }));
const args = process.argv.slice(2);
if (args.at(-1) !== '--json' && !args.includes('--json')) appendFileSync(${JSON.stringify(callsFile)}, args.join(' ') + '\\n');
const until = async (done) => { while (!done(read())) await new Promise((r) => setTimeout(r, 50)); };
const state = read();
if (state.warn) console.error('Warning: client version "1.80.0" != tailscaled server version "1.78.1"');
if (args[0] === 'version') console.log('1.80.0');
else if (args[0] === 'status') {
	if (state.dead) { console.error('failed to connect to local Tailscale service; is Tailscale running?'); process.exit(1); }
	console.log(JSON.stringify({ BackendState: state.backend, Health: state.health ?? [], Self: { DNSName: 'desk.net.ts.net.', TailscaleIPs: ['100.1.2.3', 'fd7a::1'], Online: state.online } }));
} else if (args[0] === 'serve' && args[1] === 'status') console.log(JSON.stringify(state.serve ?? {}));
else if (args[0] === 'serve') {
	if (!state.https) {
		console.log('\\nServe is not enabled on your tailnet.\\nTo enable, visit:\\n\\n         https://login.tailscale.com/f/serve?node=abc\\n');
		await until((s) => s.https);
		console.log('Success.');
	}
	const at = args.find((a) => a.startsWith('--https='))?.slice(8) ?? '443';
	const { TCP, Web } = read().serve ?? {};
	write({ serve: { TCP: { ...TCP, [at]: { HTTPS: true } }, Web: { ...Web, ['desk.net.ts.net:' + at]: { Handlers: { '/': { Proxy: args.at(-1) } } } } } });
} else if (args[0] === 'up') {
	if (state.backend === 'NeedsLogin') {
		console.error('\\nTo authenticate, visit:\\n\\n\\thttps://login.tailscale.com/a/abc123\\n');
		await until((s) => s.backend === 'Running');
	} else if (state.up === 'fail') process.exit(1);
	else if (state.up !== 'gone') write({ backend: 'Running', online: true });
	console.log('Success.');
}
`);
const service = (state) => writeFileSync(stateFile, JSON.stringify(state));
const change = (more) => writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(readFileSync(stateFile, 'utf8')), ...more }));
const calls = () => { try { return readFileSync(callsFile, 'utf8').trim().split('\n').filter((l) => l && l !== 'version'); } catch { return []; } };
const forget = () => writeFileSync(callsFile, '');

process.env.CATALOG_TAILSCALE = cli;
process.env.PORT = '5299';
delete process.env.CATALOG_DESKTOP;
const lib = new URL('../../src/lib/server/', import.meta.url);
const settings = {};
globalThis.testSettings = settings;
registerHooks({
	resolve(id, context, next) {
		if (id === './settings') return { shortCircuit: true, url: 'data:text/javascript,export const readSettings = () => globalThis.testSettings;' };
		if (id === './youtubePhone') return { shortCircuit: true, url: 'data:text/javascript,export const SECURE_PORT = 8443, youtubePhonePort = () => 5300;' };
		return next(id, context);
	},
	load(url, context, next) {
		if (!url.endsWith('.ts')) return next(url, context);
		const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
		return { shortCircuit: true, format: 'module', source: outputText };
	}
});
const { phoneAddress, connectTailscale, turnOnPhoneAddress, tailscaleWithCatalog } = await import(new URL('tailscale.ts', lib));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const eventually = async (check, what) => {
	for (let i = 0; i < 100; i++, await wait(100)) if (await check()) return;
	assert.fail(what);
};

try {
	service({ backend: 'Running', online: true, health: ['An update from version 1.78.1 to 1.80.0 is available. Run `tailscale update`.'], warn: true });
	let now = await phoneAddress(true);
	assert.deepEqual([now.state, now.tailscale, now.address, now.plain, now.on], ['on', true, 'https://desk.net.ts.net', 'http://100.1.2.3:5299', false]);
	assert.equal(now.health, '');
	assert.equal(now.serveUnknown, false);
	console.log('PASS connected: an update being out is no fault, and a warning beside the answer does no harm');

	change({ health: ['Tailscale could not connect to any relay server. Check your Internet connection.'] });
	assert.match((await phoneAddress(true)).health, /relay server/);
	assert.equal((await phoneAddress(false)).health, undefined);
	service({ backend: 'Running', online: false });
	now = await phoneAddress(true);
	assert.deepEqual([now.state, now.tailscale], ['offline', false]);
	forget();
	assert.deepEqual(await connectTailscale(), { ok: true });
	assert.deepEqual(calls(), []);
	console.log('PASS on without internet is "offline", not "off", and isn\'t turned on again');

	service({ dead: true });
	assert.equal((await phoneAddress(true)).state, 'off');
	service({ backend: 'Stopped' });
	forget();
	assert.deepEqual(await connectTailscale(), { ok: true });
	assert.deepEqual(calls(), ['up']);
	assert.equal((await phoneAddress()).state, 'on');
	service({ backend: 'Stopped', up: 'gone' });
	assert.equal((await connectTailscale()).ok, false);
	service({ backend: 'NeedsMachineAuth' });
	assert.match((await connectTailscale()).message, /Approve/);
	console.log('PASS connecting goes by how Tailscale stands afterwards, not by what it says');

	service({ backend: 'NeedsLogin' });
	forget();
	const [first, second] = await Promise.all([connectTailscale(), connectTailscale()]);
	assert.equal(first.signIn, 'https://login.tailscale.com/a/abc123');
	assert.equal(second.signIn, first.signIn);
	assert.equal((await connectTailscale()).signIn, first.signIn);
	assert.deepEqual(calls(), ['up']);
	change({ backend: 'Running', online: true });
	await eventually(async () => (await phoneAddress()).state === 'on', 'not on after signing in');
	console.log('PASS one sign-in page however often it is asked for, and it is on once that is done');

	service({ backend: 'Running', online: true, https: false });
	forget();
	const asked = await turnOnPhoneAddress();
	assert.equal(asked.enable, 'https://login.tailscale.com/f/serve?node=abc');
	assert.equal((await turnOnPhoneAddress()).enable, asked.enable);
	assert.deepEqual(calls(), ['serve --bg http://127.0.0.1:5299']);
	change({ https: true });
	await eventually(async () => (await phoneAddress()).on, 'the address did not come on by itself');
	assert.deepEqual(await turnOnPhoneAddress(), { ok: true });
	// YouTube for phones beside it, on its own port, once: asked how it stands from this computer.
	const youtube = () => calls().filter((call) => call === 'serve --bg --https=8443 http://127.0.0.1:5300').length;
	await phoneAddress(true);
	await eventually(() => {
		try {
			return JSON.parse(readFileSync(stateFile, 'utf8')).serve.Web['desk.net.ts.net:8443'];
		} catch {
			return false; // the stand-in is between truncating and writing the file
		}
	}, 'no address for YouTube on phones');
	assert.ok((await phoneAddress(true)).on);
	await wait(300);
	assert.equal(youtube(), 1);
	console.log('PASS the phone address turns on by itself once HTTPS is enabled, and YouTube for phones beside it');

	const other = (root, more = {}) => ({ backend: 'Running', online: true, https: true, serve: { TCP: { 443: { HTTPS: true } }, Web: { 'desk.net.ts.net:443': { Handlers: { '/': { Proxy: root } } } }, ...more } });
	for (const state of [other('http://127.0.0.1:8080'), other('http://127.0.0.1:5299', { AllowFunnel: { 'desk.net.ts.net:443': true } })]) {
		service(state);
		forget();
		now = await phoneAddress(true);
		assert.deepEqual([now.on, now.busy], [false, true]);
		assert.match((await turnOnPhoneAddress()).message, /already in use/);
		assert.deepEqual(calls(), []);
	}
	console.log('PASS an address another app uses, or one open to the internet, is left alone');

	// Coming on with Catalog: not the first time (the Wi-Fi isn't up), then 20 s later. (The wait is shortened.)
	const real = globalThis.setTimeout;
	globalThis.setTimeout = (run, ms, ...more) => real(run, ms === 20_000 ? 100 : ms, ...more);
	settings.tailscaleWithCatalog = '1';
	service({ backend: 'Stopped', up: 'fail' });
	forget();
	await tailscaleWithCatalog();
	assert.equal((await phoneAddress()).state, 'off');
	change({ up: 'ok' });
	await eventually(async () => (await phoneAddress()).state === 'on', 'not tried again');
	globalThis.setTimeout = real;
	assert.deepEqual(calls(), ['up', 'up']);
	change({ backend: 'Stopped' });
	await tailscaleWithCatalog();
	assert.equal((await phoneAddress()).state, 'off');
	console.log('PASS on with Catalog tries again until it is, and leaves it off when it is turned off later');
} finally {
	rmSync(folder, { recursive: true, force: true });
}
process.exit(0);
