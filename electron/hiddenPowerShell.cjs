/**
 * Running PowerShell out of sight from the desktop app.
 *
 * Never with `detached: true`: Windows then starts PowerShell with no console at all, and it quits
 * at once without running anything (found 2026-12-11: Refresh icon's taskbar restart had never run
 * once, and "Move to just my account" was started the same way). A hidden console is fine.
 *
 * But a child started without `detached` is closed together with Catalog (Node puts it in a job that
 * ends with the app). So a helper that must keep going after Catalog quits is started by a short
 * hidden PowerShell with Start-Process: what that one starts isn't part of Catalog's job.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const BASE = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

/** PowerShell's single-quoted string for any text. */
const quoted = (text) => `'${String(text).replace(/'/g, "''")}'`;

/** Runs a script while Catalog is open, hidden. Returns false if PowerShell couldn't be started. */
function runHidden(script) {
	if (process.platform !== 'win32' || !fs.existsSync(POWERSHELL)) return false;
	try {
		const child = spawn(POWERSHELL, [...BASE, '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: 'ignore', windowsHide: true });
		child.on('error', () => {});
		return true;
	} catch {
		return false;
	}
}

/** Starts a .ps1 file with its arguments, hidden, that keeps running after Catalog quits. */
function startHiddenFile(file, args = []) {
	const list = [...BASE, '-File', `"${file}"`, ...args.map((a) => (/^-/.test(a) ? a : `"${a}"`))];
	return runHidden(`Start-Process -FilePath ${quoted(POWERSHELL)} -WindowStyle Hidden -ArgumentList @(${list.map(quoted).join(', ')})`);
}

module.exports = { runHidden, startHiddenFile };
