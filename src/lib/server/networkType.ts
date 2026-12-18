import { execFile } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/*
 * Windows sets a network it thinks is new to Public (after a router restart or update, a new
 * router, another mesh point), and Catalog is only let through Windows' firewall on Private
 * networks. Then the computer itself works but the TVs can't reach it, and can't find it either
 * (seen 2026-10-30). Settings → TV on the computer itself says so, with a button that
 * sets the network back to Private (one Windows prompt). Only there: the owner didn't want it on
 * every page when nobody is connecting a TV. Windows desktop app only.
 */

export type PublicNetwork = { name: string; index: number };

const CHECK_MS = 60_000;
/** Not the home network: Tailscale's, and virtual machines'. */
const NOT_HOME = /tailscale|vethernet|loopback|wsl|virtualbox|vmware|hyper-v|zerotier|vpn/i;

let checkedAt = 0;
let found: PublicNetwork | null = null;
let checking: Promise<void> | null = null;

const wanted = () => process.platform === 'win32' && process.env.CATALOG_DESKTOP === '1';

/** The TV connection repair is offered only in the Windows desktop app. */
export const canRepairTvConnections = () => wanted();

function powershell(command: string): Promise<{ ok: boolean; out: string }> {
	return new Promise((resolve) => {
		execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 120_000 }, (error, out) =>
			resolve({ ok: !error, out: String(out ?? '') })
		);
	});
}

async function check() {
	const answer = await powershell('Get-NetConnectionProfile | Select-Object Name,InterfaceAlias,InterfaceIndex,NetworkCategory | ConvertTo-Json -Compress');
	checkedAt = Date.now();
	if (!answer.ok) return;
	let profiles: { Name: string; InterfaceAlias: string; InterfaceIndex: number; NetworkCategory: number }[] = [];
	try {
		const parsed = JSON.parse(answer.out || '[]');
		profiles = Array.isArray(parsed) ? parsed : [parsed];
	} catch {
		return;
	}
	// NetworkCategory: 0 Public, 1 Private, 2 Domain.
	const one = profiles.find((p) => p.NetworkCategory === 0 && !NOT_HOME.test(`${p.InterfaceAlias} ${p.Name}`));
	found = one ? { name: one.Name, index: one.InterfaceIndex } : null;
}

/** The home network when Windows has it set to Public (asked again when the last answer is over a minute old). */
export async function publicNetwork(): Promise<PublicNetwork | null> {
	if (!wanted()) return null;
	if (!checking && Date.now() - checkedAt > CHECK_MS) checking = check().finally(() => (checking = null));
	if (checking) await checking;
	return found;
}

/** Sets it to Private. Windows asks first; false when that was declined or it didn't take. */
export async function makePrivate(): Promise<boolean> {
	if (!wanted() || !found) return false;
	const index = Number(found.index);
	if (!Number.isInteger(index)) return false;
	const set = `Set-NetConnectionProfile -InterfaceIndex ${index} -NetworkCategory Private`;
	await powershell(`Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-Command','${set}'`);
	await check();
	return !found;
}

/** Runs a short PowerShell script with Windows' permission (one UAC prompt), true when it exited cleanly. */
async function elevatedScript(script: string): Promise<boolean> {
	const file = join(tmpdir(), `catalog-network-${process.pid}-${Date.now()}.ps1`);
	try {
		writeFileSync(file, script, 'utf8');
	} catch {
		return false;
	}
	const quoted = file.replaceAll("'", "''");
	try {
		const answer = await powershell(
			`$ErrorActionPreference = 'Stop'; try { $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${quoted}'; exit $p.ExitCode } catch { exit 1 }`
		);
		return answer.ok;
	} finally {
		try {
			unlinkSync(file);
		} catch {}
	}
}

/**
 * Lets Catalog.exe receive connections on Private and Domain networks: adds the inbound rule
 * Windows Firewall needs for a TV to reach the computer. This is what a person otherwise does
 * by hand in "Allow an app through Windows Firewall" (one Windows permission prompt).
 */
export async function allowThroughFirewall(): Promise<boolean> {
	if (!wanted()) return false;
	const exe = process.execPath.replaceAll("'", "''");
	const script = [
		"$ErrorActionPreference = 'Stop'",
		`$exe = '${exe}'`,
		'netsh.exe advfirewall firewall delete rule name="Catalog" dir=in program="$exe" | Out-Null',
		'netsh.exe advfirewall firewall add rule name="Catalog" dir=in action=allow program="$exe" enable=yes profile=private,domain | Out-Null',
		'if ($LASTEXITCODE -ne 0) { throw "Windows did not add the firewall rule." }',
		'exit 0'
	].join('\r\n');
	return elevatedScript(script);
}

/** One button for the two things that block a TV: the firewall allow rule, and a Public Wi-Fi. */
export async function fixTvConnections(): Promise<{ ok: boolean; step?: 'firewall' | 'private' }> {
	if (!wanted()) return { ok: false, step: 'firewall' };
	checkedAt = 0;
	await publicNetwork();
	if (!(await allowThroughFirewall())) return { ok: false, step: 'firewall' };
	if (found && !(await makePrivate())) return { ok: false, step: 'private' };
	return { ok: true };
}
