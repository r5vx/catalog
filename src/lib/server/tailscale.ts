/**
 * The phone app's secure address (Settings → TV and phones): https://<this computer>.<network>.ts.net,
 * from Tailscale's own `tailscale serve`, which hands the phone's requests to Catalog on this
 * computer. A phone only keeps files and opens a page with no connection on a secure (https)
 * address; the plain http://100.x… one stays for everything else.
 *
 * Only Tailscale's command-line tool is used (it comes with Tailscale). The first time, Tailscale
 * says HTTPS isn't on for the network yet and gives a link to turn it on (whoever owns the
 * Tailscale account clicks it once); that link is passed on.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { readSettings } from './settings';
import { youtubePhonePort, SECURE_PORT } from './youtubePhone';

/** A stand-in for tests (a Node script), so they never touch this computer's own Tailscale. */
const STAND_IN = process.env.CATALOG_TAILSCALE;
const PLACES = STAND_IN ? [STAND_IN] : [
	'C:\\Program Files\\Tailscale\\tailscale.exe',
	'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
	'/Applications/Tailscale.app/Contents/MacOS/Tailscale',
	'/usr/local/bin/tailscale',
	'/usr/bin/tailscale',
	'tailscale'
];
const command = (cli: string, args: string[]): [string, string[]] => (STAND_IN?.endsWith('.mjs') ? [process.execPath, [cli, ...args]] : [cli, args]);

/** `out`: what it answered; `said`: that and its warnings. */
type Ran = { ok: boolean; out: string; said: string };

function run(cli: string, args: string[], timeout: number): Promise<Ran> {
	return new Promise((resolve) => {
		execFile(...command(cli, args), { timeout, windowsHide: true }, (error, stdout, stderr) => {
			resolve({ ok: !error, out: String(stdout ?? ''), said: `${stdout ?? ''}\n${stderr ?? ''}` });
		});
	});
}

/** Commands waiting for something to be done on Tailscale's website, by their first word, with that page's link. */
const asking = new Map<string, string>();

/**
 * A command that may stop to have something done on Tailscale's website first (signing in, turning HTTPS
 * on). Answers with that page's link as soon as it's printed, and leaves the command waiting: it goes
 * on by itself once that's done, and closed early Tailscale can forget it was asked.
 */
function runOrAsk(cli: string, args: string[]): Promise<{ ok: boolean; link?: string; said: string }> {
	const what = args[0];
	if (asking.has(what)) return Promise.resolve({ ok: false, link: asking.get(what), said: '' });
	return new Promise((resolve) => {
		let said = '';
		let link = '';
		const child = spawn(...command(cli, args), { windowsHide: true });
		const noAnswer = setTimeout(() => {
			if (!link) child.kill();
		}, 30_000);
		const tooLong = setTimeout(() => child.kill(), 10 * 60_000);
		tooLong.unref?.();
		const heard = (chunk: Buffer) => {
			said += chunk.toString();
			// (With what follows it: a link cut off mid-print would lead nowhere.)
			link ||= said.match(/(https:\/\/login\.tailscale\.com\/\S+)\s/)?.[1] ?? '';
			if (!link || asking.has(what)) return;
			asking.set(what, link);
			resolve({ ok: false, link, said });
		};
		child.stdout?.on('data', heard);
		child.stderr?.on('data', heard);
		const ended = (ok: boolean) => {
			clearTimeout(noAnswer);
			clearTimeout(tooLong);
			if (link) asking.delete(what);
			resolve({ ok, said });
		};
		child.on('error', () => ended(false));
		child.on('close', (code) => ended(code === 0));
	});
}

let tool: string | null | undefined;

/** Tailscale's command-line tool, or null when Tailscale isn't installed. */
async function tailscaleTool(): Promise<string | null> {
	if (tool && (tool === 'tailscale' || existsSync(tool))) return tool;
	for (const place of PLACES) {
		if (place !== 'tailscale' && !existsSync(place)) continue;
		const answer = await run(place, ['version'], 4000);
		if (answer.ok) return (tool = place);
	}
	// (Not kept: Tailscale may be installed while Catalog runs.)
	return null;
}

/**
 * missing: not on this computer. signedOut: needs sign-in. approval: needs administrator approval. off: disconnected
 * (on Windows also when its tray app isn't open: the service waits for it). offline: on, but it can't
 * reach Tailscale (no internet, say). on: connected.
 */
export type TailscaleState = 'missing' | 'signedOut' | 'approval' | 'off' | 'offline' | 'on';

export type PhoneAddress = {
	state: TailscaleState;
	/** What Tailscale says is wrong. Only shown on the host. */
	health?: string;
	/** The default HTTPS address is already in use by another app. */
	busy?: boolean;
	serveUnknown?: boolean;
	/** Tailscale is installed and connected. */
	tailscale: boolean;
	/** https://name.network.ts.net (without the last slash), when Tailscale gives one. */
	address: string | null;
	/** The plain one, http://100.x.x.x:port. */
	plain: string | null;
	/** `tailscale serve` is handing the secure address to Catalog. */
	on: boolean;
};

const port = () => Number(process.env.PORT) || 4173;

/** Among what Tailscale says about its health, what isn't a fault: a newer version out, or only what `state` says. */
const NO_FAULT = /\bupdate\b.*\bavailable\b|unstable version|is starting|is stopped|logged out/i;

async function statusOf(cli: string): Promise<{ state: TailscaleState; backend: string; name: string; ip: string; health: string }> {
	// (Without the network's other devices, which could be hundreds.)
	const { out } = await run(cli, ['status', '--json', '--peers=false'], 4000);
	try {
		const status = JSON.parse(out);
		const backend = String(status.BackendState ?? '');
		let state: TailscaleState = 'off';
		if (backend === 'NeedsMachineAuth') state = 'approval';
		if (backend === 'NeedsLogin') state = 'signedOut';
		if (backend === 'Running') state = status.Self?.Online === false ? 'offline' : 'on';
		const name = String(status.Self?.DNSName ?? '').replace(/\.$/, '');
		const ip = (status.Self?.TailscaleIPs ?? status.TailscaleIPs ?? []).find((a: string) => a.startsWith('100.')) ?? '';
		const health = (Array.isArray(status.Health) ? status.Health : []).filter((s: unknown) => typeof s === 'string' && !NO_FAULT.test(s)).join(' ');
		return { state, backend, name, ip, health };
	} catch {
		return { state: 'off', backend: '', name: '', ip: '', health: "Tailscale's service isn't responding." };
	}
}

// Only count the root of this computer's HTTPS address. Another port or a path
// that happens to point at Catalog can't serve the home screen QR code.
function serveStatus(out: string, name: string) {
	try {
		// The CLI can print null when there is no Serve configuration.
		const config = JSON.parse(out) ?? {};
		if (typeof config !== 'object' || Array.isArray(config)) throw new Error('Unexpected Serve configuration');
		const host = `${name}:443`;
		const root = config.Web?.[host]?.Handlers?.['/'];
		const target = root?.Proxy?.replace(/\/$/, '');
		const privateRoute = !config.AllowFunnel?.[host];
		const forwarded = !!config.TCP?.['443']?.TCPForward;
		const on = !!name && privateRoute && !forwarded && [`http://127.0.0.1:${port()}`, `http://localhost:${port()}`].includes(target);
		const busy = !privateRoute || (!!root && !on) || forwarded;
		const companionBusy = !!config.TCP?.[SECURE_PORT] || !!config.Web?.[`${name}:${SECURE_PORT}`] || !!config.AllowFunnel?.[`${name}:${SECURE_PORT}`];
		return { on, busy, companionBusy, unknown: false };
	} catch {
		return { on: false, busy: false, companionBusy: true, unknown: true };
	}
}

export async function phoneAddress(local = false): Promise<PhoneAddress> {
	const cli = await tailscaleTool();
	if (!cli) return { state: 'missing', tailscale: false, address: null, plain: null, on: false };
	const [{ state, name, ip, health }, serving] = await Promise.all([statusOf(cli), run(cli, ['serve', 'status', '--json'], 4000)]);
	const problem = local ? health : undefined;
	if (state !== 'on' || (!name && !ip)) return { state, health: problem, tailscale: false, address: null, plain: null, on: false };
	const { on, busy, companionBusy, unknown } = serveStatus(serving.ok ? serving.out : '', name);
	// Restore the companion player when upgrading an existing phone setup.
	if (local && on && !companionBusy) void serveYouTube(cli).catch(() => {});
	return { state, health: problem, busy, serveUnknown: unknown, tailscale: true, address: name ? `https://${name}` : null, plain: ip ? `http://${ip}:${port()}` : null, on };
}

/** YouTube for phones on the secure address too: https://name:8443 goes to its own port. */
async function serveYouTube(cli: string): Promise<void> {
	const yt = youtubePhonePort();
	if (!yt) return;
	await run(cli, ['serve', '--bg', `--https=${SECURE_PORT}`, `http://127.0.0.1:${yt}`], 20_000);
}

/**
 * Turns the secure address on. `enable`: Tailscale's page for turning HTTPS on for the network, when
 * that's needed first. The address comes on by itself once that's done there.
 */
export async function turnOnPhoneAddress(): Promise<{ ok: boolean; enable?: string; message?: string }> {
	const cli = await tailscaleTool();
	if (!cli) return { ok: false, message: "Tailscale isn't installed on this computer." };
	const current = await phoneAddress();
	if (current.on) return { ok: true };
	if (current.serveUnknown) return { ok: false, message: "Couldn't check the HTTPS address. Refresh and try again." };
	if (current.busy) return { ok: false, message: 'The HTTPS address is already in use. Check Tailscale Serve and Funnel.' };
	if (!current.tailscale || !current.address) return { ok: false, message: 'Check the connection and MagicDNS in Tailscale.' };
	const answer = await runOrAsk(cli, ['serve', '--bg', `http://127.0.0.1:${port()}`]);
	if (answer.link) return { ok: false, enable: answer.link };
	if ((await phoneAddress(true)).on) return { ok: true };
	return { ok: false, message: answer.said.trim().split('\n').slice(-3).join(' ') || "Tailscale didn't turn it on." };
}

/* ------------------------------------------------ installing, signing in, and on with Catalog */

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const INSTALLER = 'https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe';
const INSTALLER_FOLDER = 'catalog-tailscale-';

/** Whether Catalog can open the installer itself (Windows); elsewhere it's Tailscale's own download page. */
export const canInstall = () => process.platform === 'win32' && process.env.CATALOG_DESKTOP === '1';

function powershell(script: string): Promise<{ ok: boolean }> {
	return new Promise((resolve) => {
		execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 120_000, windowsHide: true }, (error) => resolve({ ok: !error }));
	});
}

/** Installers fetched before: some 60 MB each. (One still open stays.) */
function dropOldInstallers(): void {
	for (const name of readdirSync(tmpdir())) {
		if (!name.startsWith(INSTALLER_FOLDER)) continue;
		try {
			rmSync(join(tmpdir(), name), { recursive: true, force: true });
		} catch {}
	}
}

/**
 * Tailscale's own installer, fetched from Tailscale and opened: its window and Windows' prompt do the rest,
 * so whoever is at the computer says yes to it. Only opened when it's signed by Tailscale.
 */
export async function installTailscale(): Promise<{ ok: boolean; message?: string }> {
	if (!canInstall()) return { ok: false, message: 'Get it from tailscale.com/download.' };
	if (await tailscaleTool()) return { ok: true };
	try {
		dropOldInstallers();
		const answer = await fetch(INSTALLER, { signal: AbortSignal.timeout(180_000) });
		if (!answer.ok) throw new Error(`status ${answer.status}`);
		const file = join(await mkdtemp(join(tmpdir(), INSTALLER_FOLDER)), 'tailscale-setup.exe');
		await writeFile(file, Buffer.from(await answer.arrayBuffer()));
		const path = file.replace(/'/g, "''");
		const opened = await powershell(
			`$s = Get-AuthenticodeSignature -LiteralPath '${path}'; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notlike '*O=Tailscale Inc.*') { exit 3 }; Start-Process -FilePath '${path}'`
		);
		if (!opened.ok) return { ok: false, message: "The installer didn't open. Get it from tailscale.com/download." };
		return { ok: true };
	} catch {
		return { ok: false, message: "Tailscale's website didn't answer. Try again, or get it from tailscale.com/download." };
	}
}

/** Windows: Tailscale's tray app, which its service waits for. Without it nothing connects. */
function openTrayApp(cli: string): void {
	if (process.platform !== 'win32' || STAND_IN) return;
	const places = [...(isAbsolute(cli) ? [join(dirname(cli), 'tailscale-ipn.exe')] : []), 'C:\\Program Files\\Tailscale\\tailscale-ipn.exe'];
	const app = places.find((place) => existsSync(place));
	if (!app) return;
	const child = spawn(app, [], { detached: true, stdio: 'ignore' });
	child.on('error', () => {});
	child.unref();
}

// Startup and the settings button can request the same connection at once.
let connecting: Promise<{ ok: boolean; signIn?: string; message?: string }> | undefined;
export function connectTailscale() {
	return connecting ??= connect().finally(() => { connecting = undefined; });
}

/** Connects this computer to Tailscale. `signIn`: the page to sign in on first. */
async function connect(): Promise<{ ok: boolean; signIn?: string; message?: string }> {
	const cli = await tailscaleTool();
	if (!cli) return { ok: false, message: "Tailscale isn't installed on this computer." };
	let status = await statusOf(cli);
	// Its service is waiting for the tray app, or just coming up. (Only disconnected, it has the tray app open
	// already, and opening it again would bring its menu up.)
	const waiting = () => ['', 'NoState', 'Starting'].includes(status.backend);
	if (waiting()) {
		if (status.backend !== 'Starting') openTrayApp(cli);
		const deadline = Date.now() + 8000;
		while (waiting() && Date.now() < deadline) {
			await wait(1000);
			status = await statusOf(cli);
		}
	}
	const there = () => status.state === 'on' || status.state === 'offline';
	if (there()) return { ok: true };
	if (status.state === 'approval') return { ok: false, message: 'Approve this computer in Tailscale first.' };
	// `tailscale up`: with no other words it only connects, and changes none of Tailscale's settings.
	const { link } = await runOrAsk(cli, ['up']);
	if (link) return { ok: false, signIn: link };
	// (By how it stands then, not by what that said: it can say yes and be gone again without its tray app.)
	for (let tries = 0; tries < 5; tries++) {
		if (tries) await wait(1000);
		status = await statusOf(cli);
		if (there()) return { ok: true };
		if (status.state === 'approval') return { ok: false, message: 'Approve this computer in Tailscale first.' };
	}
	return { ok: false, message: "Tailscale didn't connect. Open Tailscale once, then try again." };
}

/** Catalog can open with Windows, before the Wi-Fi is up: tried again this many seconds later while it's off. */
const AGAIN_AFTER = [20, 60, 180];

/** "Turn Tailscale on when Catalog opens" (Settings → TV and phones): off unless turned on there. Once a run. */
let starting: Promise<void> | undefined;
export function tailscaleWithCatalog(): Promise<void> {
	return starting ??= startTailscale(AGAIN_AFTER);
}

async function startTailscale(again: number[]): Promise<void> {
	// (Only the app itself: a copy of the library run for a test has the setting on too.)
	if (process.env.CATALOG_DESKTOP !== '1' && !STAND_IN) return;
	if (readSettings().tailscaleWithCatalog !== '1') return;
	const cli = await tailscaleTool();
	if (!cli || (await statusOf(cli)).state !== 'off') return;
	const { ok, signIn } = await connectTailscale();
	if (!ok && !signIn && again.length) setTimeout(() => void startTailscale(again.slice(1)).catch(() => {}), again[0] * 1000).unref?.();
}
