/**
 * Putting the Catalog app on a Fire TV from Settings → TV and phones, like the Roku's: no
 * Downloader, nothing to press on the TV after the first time (owner, 2026-11-15: "like how we
 * have on roku able to update it from the computer").
 *
 * It uses the Fire TV's developer connection (ADB, src/lib/server/adb.ts), which has to be turned
 * on once on each TV: Settings → My Fire TV → Developer options → ADB debugging. The first install
 * from this computer makes the TV ask "Allow USB debugging?"; with "Always allow from this
 * computer" ticked it never asks again. This computer's key for it is kept in `settings`
 * (`fireTvKey`), which is never exported.
 *
 * Fire TVs are found from the ones that have opened Catalog (their requests carry "CatalogTV/"),
 * and by looking for the developer connection's port (5555) on the home network.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Socket } from 'node:net';
import { AdbConnection, AdbError, installSession, newAdbKey, type Step } from './adb';
import { readSettings, updateSettings } from './settings';
import { TV_APP_VERSION } from '$lib/tvInstall';
import { homeAddresses, isHomeAddress } from './rokuInstall';

/** The developer connection's port (CATALOG_FIRETV_TEST_PORT: a pretend TV on this computer, scripts/dev/firetv-adb-test.mjs --serve). */
const ADB_PORT = Number(process.env.CATALOG_FIRETV_TEST_PORT) || 5555;
const APK_PATH = '/data/local/tmp/catalog-tv.apk';
const APP = 'app.catalog.tv/.MainActivity';

export type FoundFireTv = {
	address: string;
	/** Its name when Catalog has installed on it before ("Fire TV Stick 4K"), else ''. */
	name: string;
	/** When it last opened Catalog (ms), or null when it was only found by its port. */
	seen: number | null;
	/** Its developer connection answers (ADB debugging is on). */
	open: boolean;
};

type Known = Record<string, { seen?: number; name?: string; version?: number }>;

function known(): Known {
	try {
		return JSON.parse(readSettings().fireTvKnown ?? '{}') as Known;
	} catch {
		return {};
	}
}

const noted = new Map<string, number>();

/**
 * A Fire TV opened Catalog from this address (hooks.server.ts). Written down at most once an hour
 * per TV, so Settings can list it later. The Roku's own app isn't a Fire TV.
 */
export function noteFireTv(address: string, agent: string): void {
	const clean = address.replace(/^::ffff:/, '');
	if (/Roku/i.test(agent) || !isHomeAddress(clean)) return;
	if (Date.now() - (noted.get(clean) ?? 0) < 60 * 60_000) return;
	noted.set(clean, Date.now());
	const all = known();
	all[clean] = { ...all[clean], seen: Date.now() };
	// (Forty at most: the oldest go.)
	const kept = Object.fromEntries(
		Object.entries(all)
			.sort((a, b) => (b[1].seen ?? 0) - (a[1].seen ?? 0))
			.slice(0, 40)
	);
	updateSettings({ fireTvKnown: JSON.stringify(kept) });
}

/**
 * The TV page reports its own app version (`CatalogTV.appVersion()`) when it opens. Kept with the
 * TV by address, so the PC update banner can tell when a Fire TV app is older than the newest one.
 */
const versionNoted = new Map<string, number>();
export function noteFireTvVersion(address: string, version: number): void {
	const clean = address.replace(/^::ffff:/, '');
	if (!isHomeAddress(clean) || !Number.isInteger(version) || version <= 0 || version > 100_000) return;
	if (versionNoted.get(clean) === version && Date.now() - (known()[clean]?.seen ?? 0) < 60 * 60_000) return;
	versionNoted.set(clean, version);
	const all = known();
	all[clean] = { ...all[clean], seen: Date.now(), version };
	updateSettings({ fireTvKnown: JSON.stringify(all) });
}

/** Whether something answers on the developer connection's port. */
function portOpen(address: string, wait: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = new Socket();
		const done = (open: boolean) => {
			socket.destroy();
			resolve(open);
		};
		socket.setTimeout(wait, () => done(false));
		socket.once('connect', () => done(true));
		socket.once('error', () => done(false));
		socket.connect(ADB_PORT, address);
	});
}

/** One address (typed in): whether its developer connection answers. */
export async function fireTvAt(address: string): Promise<FoundFireTv> {
	const info = known()[address];
	return { address, name: info?.name ?? '', seen: info?.seen ?? null, open: await portOpen(address, 2500) };
}

/**
 * The Fire TVs: every one that has opened Catalog in the last 60 days, and anything on the home
 * network with the developer connection's port open (a TV that never opened Catalog, the first time).
 */
export async function findFireTvs(): Promise<FoundFireTv[]> {
	const info = known();
	const since = Date.now() - 60 * 86_400_000;
	const candidates = new Set<string>();
	for (const own of homeAddresses()) {
		const base = own.split('.').slice(0, 3).join('.');
		for (let last = 1; last < 255; last++) if (`${base}.${last}` !== own) candidates.add(`${base}.${last}`);
	}
	for (const [address, one] of Object.entries(info)) if ((one.seen ?? 0) > since || one.name) candidates.add(address);
	const list = [...candidates];
	const open = new Set<string>();
	for (let i = 0; i < list.length; i += 64) {
		const batch = list.slice(i, i + 64);
		const answers = await Promise.all(batch.map((address) => portOpen(address, 900)));
		batch.forEach((address, n) => answers[n] && open.add(address));
	}
	return list
		.filter((address) => open.has(address) || (info[address]?.seen ?? 0) > since || Boolean(info[address]?.name))
		.map((address) => ({ address, name: info[address]?.name ?? '', seen: info[address]?.seen ?? null, open: open.has(address) }))
		.sort((a, b) => Number(b.open) - Number(a.open) || (b.seen ?? 0) - (a.seen ?? 0));
}

/** The TV app, as `npm run tv` builds it: in the build's client folder, or the project's static/. */
function apk(): Buffer | null {
	const candidates = [join(dirname(process.argv[1] ?? ''), 'client', 'catalog-tv.apk'), join(process.cwd(), 'static', 'catalog-tv.apk')];
	const path = candidates.find((p) => existsSync(p));
	return path ? readFileSync(path) : null;
}

/** This computer's key for the TVs' developer connection: made the first time. */
function adbKey(): string {
	const kept = readSettings().fireTvKey;
	if (kept) return kept;
	const made = newAdbKey();
	updateSettings({ fireTvKey: made });
	return made;
}

/** A Fire TV model code as its name (the common ones; others show as "Fire TV"). */
const MODELS: Record<string, string> = {
	AFTMM: 'Fire TV Stick 4K',
	AFTKA: 'Fire TV Stick 4K Max',
	AFTKM: 'Fire TV Stick 4K (2nd gen)',
	AFTKRT: 'Fire TV Stick 4K Max (2nd gen)',
	AFTSSS: 'Fire TV Stick (3rd gen)',
	AFTSS: 'Fire TV Stick Lite',
	AFTT: 'Fire TV Stick (2nd gen)',
	AFTR: 'Fire TV Cube',
	AFTGAZL: 'Fire TV Cube (3rd gen)',
	AFTA: 'Fire TV Cube (1st gen)'
};

function nameFrom(banner: string): string {
	const model = /ro\.product\.model=([^;]+)/.exec(banner)?.[1]?.trim() ?? '';
	return MODELS[model] ?? (model ? `Fire TV (${model})` : 'Fire TV');
}

export type InstallJob = { status: Step['status'] | 'done' | 'error'; percent: number; message: string };
const jobs = new Map<string, InstallJob>();

/** What a failure means, in words for the page. */
function explain(error: unknown): string {
	if (error instanceof AdbError) {
		if (error.kind === 'refused') return "That TV isn't letting computers in yet. On the TV: Settings → My Fire TV → Developer options → ADB debugging → ON.";
		if (error.kind === 'unreachable') return "Couldn't reach that TV. Make sure it's on and on the same Wi-Fi as this computer.";
		if (error.kind === 'not-allowed') return 'The TV didn\'t allow it. Try again and press Allow on the TV (tick "Always allow from this computer" so it won\'t ask again).';
		if (error.kind === 'tls') return 'This TV only offers wireless debugging with a pairing code, which Catalog can\'t use. Turn on ADB debugging instead.';
		if (error.kind === 'timeout') return "Couldn't reach that TV. Make sure it's on and on the same Wi-Fi as this computer.";
		return error.message;
	}
	return String((error as Error)?.message ?? error);
}

/** Tells the wording extractor a shell command is for the TV, not a line the page shows. */
const diag = (text: string) => text;

/** How long one install command may take on a TV (the app is small; a TV that takes longer has stopped). */
const INSTALL_MS = 75_000;
const VERIFIER_KEYS = ['verifier_verify_adb_installs', 'package_verifier_enable'];
type VerifierSaved = { key: string; was: string }[];

/** Why a TV refused an install, when it named an Android install error; null when it printed no such thing. */
function failureMessage(said: string): string | null {
	const why = /\[(INSTALL_[A-Z_]+)/.exec(said)?.[1] ?? '';
	if (!why) return null;
	if (why === 'INSTALL_FAILED_UPDATE_INCOMPATIBLE') return 'A different copy of the Catalog app is on that TV. Uninstall it on the TV first, then try again.';
	return `The TV didn't install it (${why}).`;
}

/**
 * Package verification (Google's or Amazon's) can hold an ADB sideload open with no error at all.
 * Turn it off for this install only, and put back what was there afterwards.
 */
async function verifierOff(connection: AdbConnection): Promise<VerifierSaved> {
	const saved: VerifierSaved = [];
	for (const key of VERIFIER_KEYS) {
		try {
			const was = (await connection.shell(diag(`settings get global ${key}`), 8_000)).trim();
			saved.push({ key, was });
			if (was !== '0') await connection.shell(diag(`settings put global ${key} 0`), 8_000);
		} catch {
			// (Some TVs don't let the shell change it; the install still gets its turn.)
		}
	}
	return saved;
}

async function verifierBack(connection: AdbConnection, saved: VerifierSaved): Promise<void> {
	for (const { key, was } of saved) {
		try {
			if (!was || was === 'null') await connection.shell(diag(`settings delete global ${key}`), 6_000);
			else if (was !== '0') await connection.shell(diag(`settings put global ${key} ${was}`), 6_000);
		} catch {
			// (Best effort: the TV may have gone to sleep.)
		}
	}
}

/** Android's API level, for `pm` options that only newer TVs take (0 when it didn't say). */
async function sdkOf(connection: AdbConnection): Promise<number> {
	try {
		return Number((await connection.shell(diag('getprop ro.build.version.sdk'), 8_000)).trim()) || 0;
	} catch {
		return 0;
	}
}

/** The Catalog app's versionCode on the TV, or null when it isn't there / didn't answer. */
async function installedVersion(connection: AdbConnection): Promise<number | null> {
	try {
		const out = await connection.shell(diag('dumpsys package app.catalog.tv'), 15_000);
		const found = /versionCode=(\d+)/.exec(out);
		return found ? Number(found[1]) : null;
	} catch {
		return null;
	}
}

/** Starts installing on one Fire TV; the job's id, to ask how it's going (`installJob`). */
export function startFireTvInstall(address: string): string {
	const id = `${address}|${Date.now()}`;
	const job: InstallJob = { status: 'connecting', percent: 0, message: '' };
	jobs.set(id, job);
	setTimeout(() => jobs.delete(id), 30 * 60_000).unref?.();
	void (async () => {
		const file = apk();
		if (!file) {
			Object.assign(job, { status: 'error', message: "The TV app isn't in this copy of Catalog." });
			return;
		}
		let connection: AdbConnection | null = null;
		let verifierSaved: VerifierSaved = [];
		const open = () => AdbConnection.connect(address, ADB_PORT, adbKey(), (step) => Object.assign(job, step));
		try {
			connection = await open();
			const name = nameFrom(connection.banner);
			Object.assign(job, { status: 'sending', percent: 0 });
			await connection.push(file, APK_PATH, (sent) => (job.percent = Math.round((sent / file.length) * 100)));
			Object.assign(job, { status: 'installing', percent: 100 });
			verifierSaved = await verifierOff(connection);
			const sdk = await sdkOf(connection);
			let said = '';
			let stalled: unknown = null;
			try {
				said = await connection.shell(`pm install -r ${APK_PATH}`, INSTALL_MS);
			} catch (error) {
				stalled = error;
			}
			if (!/Success/.test(said)) {
				const failed = failureMessage(said);
				if (failed) throw new Error(failed);
				// No clear refusal: the TV may have stopped answering, or actually installed it. Check on a
				// fresh connection, and if it isn't there use a PackageInstaller session (some Fire OS
				// versions stall or refuse a plain `pm install`).
				if (stalled || !said.trim()) {
					const old = connection;
					connection = null;
					old.close();
					connection = await open();
					await verifierBack(connection, verifierSaved);
					verifierSaved = [];
					if ((await installedVersion(connection)) !== TV_APP_VERSION) verifierSaved = await verifierOff(connection);
				}
				if ((await installedVersion(connection)) !== TV_APP_VERSION) {
					try {
						const done = await installSession(connection, APK_PATH, file.length, { skipVerification: sdk >= 30, commitMs: INSTALL_MS });
						const failedCode = failureMessage(done);
						if (failedCode) throw new Error(failedCode);
						if (!/Success/.test(done)) throw new Error("The TV didn't install it.");
					} catch (error) {
						if (error instanceof AdbError && error.kind === 'timeout') {
							throw new Error("The TV didn't finish installing. Keep it on and on this screen, then try again, or use Downloader instead.");
						}
						throw error;
					}
				}
			}
			Object.assign(job, { status: 'opening' });
			await connection.shell(`am start -n ${APP}`, 20_000).catch(() => '');
			const all = known();
			all[address] = { ...all[address], name, version: TV_APP_VERSION };
			updateSettings({ fireTvKnown: JSON.stringify(all) });
			Object.assign(job, { status: 'done', message: `Installed on ${name}. Catalog is opening on the TV.` });
		} catch (error) {
			if (job.status === 'installing' && error instanceof AdbError && error.kind === 'timeout') {
				Object.assign(job, { status: 'error', message: "The TV didn't finish installing. Keep it on and on this screen, then try again, or use Downloader instead." });
			} else {
				Object.assign(job, { status: 'error', message: explain(error) });
			}
		} finally {
			if (connection) {
				await verifierBack(connection, verifierSaved);
				await connection.shell(`rm -f ${APK_PATH}`, 10_000).catch(() => '');
				connection.close();
			}
		}
	})();
	return id;
}

export const installJob = (id: string): InstallJob | null => jobs.get(id) ?? null;
