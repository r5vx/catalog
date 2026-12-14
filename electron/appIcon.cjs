/**
 * Catalog's icon, as chosen in Settings → Personalization → App icon: on every window, and on the
 * desktop and Start menu shortcuts and a pinned taskbar button.
 *
 * The server keeps the chosen picture as app-icon.png beside the library and tells us where it is
 * (src/lib/server/appIcon.ts), at start and whenever it changes. Windows shortcuts only take .ico
 * files, so one is made from it here. The default shortcut icon lives outside the install folder
 * too: NSIS can temporarily remove Catalog.exe while keeping the .lnk that targets it.
 *
 * Shortcuts are looked at on every start too, since an update puts the installer's back.
 */
const { app, BrowserWindow, nativeImage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { runHidden } = require('./hiddenPowerShell.cjs');

const DEFAULT_ICON = path.join(__dirname, '..', 'build', 'client', 'icon.ico');
const DEFAULT_PNG = path.join(__dirname, '..', 'build', 'client', 'icon.png');

/** Sizes Windows picks from (the taskbar's ~24 px matters most), as in scripts/make-icon.mjs. */
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** The chosen icon's .ico / .png, or null for the pink circle. */
let customIco = null;
let customPng = null;
/**
 * The pink circle under a new name, made when going back to it from another icon. With the one
 * fixed name (catalog-default.ico) the pinned taskbar button kept the last theme's icon (owner,
 * 2026-12-11: back to Dark, the Tactical icon stayed): Windows only redraws for a new file name.
 */
let defaultIco = null;

/** The icon file for a new window (Linux X11/Wayland requires PNG, Windows uses multi-size ICO). */
function iconPath() {
	if (process.platform === 'linux') return customPng ?? DEFAULT_PNG;
	return customIco ?? DEFAULT_ICON;
}

/** An .ico holding each size as a PNG (Windows Vista and later read these). */
function icoFrom(image) {
	const pngs = ICO_SIZES.map((size) => ({ size, png: image.resize({ width: size, height: size, quality: 'best' }).toPNG() }));
	const header = Buffer.alloc(6);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(pngs.length, 4);
	let offset = 6 + 16 * pngs.length;
	const entries = pngs.map(({ size, png }) => {
		const entry = Buffer.alloc(16);
		entry.writeUInt8(size >= 256 ? 0 : size, 0);
		entry.writeUInt8(size >= 256 ? 0 : size, 1);
		entry.writeUInt16LE(1, 4);
		entry.writeUInt16LE(32, 6);
		entry.writeUInt32LE(png.length, 8);
		entry.writeUInt32LE(offset, 12);
		offset += png.length;
		return entry;
	});
	return Buffer.concat([header, ...entries, ...pngs.map((p) => p.png)]);
}

/** Catalog's own shortcuts: on the desktop, in the Start menu, and pinned to the taskbar. */
function shortcutFiles() {
	const appData = app.getPath('appData');
	return [
		path.join(app.getPath('desktop'), 'Catalog.lnk'),
		path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Catalog.lnk'),
		path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar', 'Catalog.lnk')
	];
}

const same = (a, b) => path.resolve(a || '.').toLowerCase() === path.resolve(b || '.').toLowerCase();

/** Updates icons without changing where the shortcuts launch or recreating missing links. How many changed. */
function pointShortcuts(icon) {
	// (Not from a test copy with a library of its own: its icons go when the test's folder does.)
	if (process.platform !== 'win32' || !app.isPackaged || process.env.CATALOG_DB) return 0;
	let changed = 0;
	for (const file of shortcutFiles()) {
		try {
			if (!fs.existsSync(file)) continue;
			const link = shell.readShortcutLink(file);
			// Update any Catalog.lnk targeting Catalog.exe so pinned taskbar icons never break across test/installed builds.
			if (!same(link.target, process.execPath) && path.basename(link.target || '').toLowerCase() !== 'catalog.exe') continue;
			const now = link.icon || process.execPath;
			if (same(now, icon) && (link.iconIndex ?? 0) === 0) continue;
			if (shell.writeShortcutLink(file, 'update', { icon, iconIndex: 0 })) changed++;
		} catch {}
	}
	return changed;
}

/**
 * Has Windows reload its icons now. Without it the desktop, Start menu and pinned taskbar button
 * kept the old icon until Explorer got round to it (often minutes, sometimes a restart).
 * `ie4uinit -show` is Windows' own icon-cache refresh (Windows 10 and 11), with no window.
 */
function reloadWindowsIcons() {
	if (process.platform !== 'win32' || !app.isPackaged) return;
	const tool = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ie4uinit.exe');
	if (!fs.existsSync(tool)) return;
	try {
		const child = spawn(tool, ['-show'], { detached: true, stdio: 'ignore', windowsHide: true });
		child.on('error', () => {});
		child.unref();
	} catch {}
}

/**
 * Restarts the Windows taskbar (Explorer), for Refresh icon.
 *
 * A pinned button's picture is kept in Windows' saved icon list (%LOCALAPPDATA%\\IconCache.db)
 * under the *shortcut's* own path, not the .ico's, so a new .ico name never reaches it, and the
 * list is read back after a restart (found 2026-12-11: the owner's taskbar restarted and still
 * showed the old theme's icon, with every shortcut already pointing at the new one). So the saved
 * list is deleted first, and Explorer is ended rather than asked to close: closing nicely writes
 * the old list back, and waiting for it left the owner without a taskbar for 30 seconds. Windows
 * starts Explorer again by itself within a second or two and makes a new list.
 *
 * Folders that were open are opened again after.
 */
const RESTART_TASKBAR = `
Add-Type -Namespace CatalogIcon -Name Taskbar -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string w);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
public static uint TrayProcess() {
	IntPtr bar = FindWindow("Shell_TrayWnd", null);
	if (bar == IntPtr.Zero) return 0;
	uint id;
	GetWindowThreadProcessId(bar, out id);
	return id;
}
'@
function Get-OpenFolder {
	try { @((New-Object -ComObject Shell.Application).Windows() | ForEach-Object { try { $_.Document.Folder.Self.Path } catch {} } | Where-Object { $_ }) } catch { @() }
}
$trayPid = [CatalogIcon.Taskbar]::TrayProcess()
if ($trayPid -eq 0) { exit }
$open = @(Get-OpenFolder)
$list = Join-Path $env:LOCALAPPDATA 'IconCache.db'
Remove-Item -LiteralPath $list -Force -ErrorAction SilentlyContinue
Stop-Process -Id $trayPid -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $list -Force -ErrorAction SilentlyContinue
$back = $false
for ($i = 0; $i -lt 25 -and -not $back; $i++) {
	Start-Sleep -Milliseconds 200
	$now = [CatalogIcon.Taskbar]::TrayProcess()
	$back = $now -ne 0 -and $now -ne $trayPid
}
if (-not $back) { Start-Process explorer.exe; Start-Sleep -Seconds 2 }
if ($open.Count) {
	Start-Sleep -Milliseconds 800
	$still = @(Get-OpenFolder)
	foreach ($folder in $open) { if ($still -notcontains $folder) { Start-Process explorer.exe -ArgumentList ('"' + $folder + '"') } }
}
`;

function restartTaskbar() {
	if (process.platform !== 'win32' || !app.isPackaged) return;
	// Not detached: PowerShell started that way quits without running (electron/hiddenPowerShell.cjs).
	runHidden(RESTART_TASKBAR);
}

/**
 * The taskbar button of an open window: pinned Catalog draws the icon its window names as its
 * "relaunch" icon, so it changes at once instead of after Catalog is opened again. The app id is
 * the one main.cjs gives the whole app, so windows still group the same.
 */
function pointWindow(win, icon) {
	if (process.platform !== 'win32' || !app.isPackaged || !icon) return;
	const details = { appId: 'com.blura.catalog', appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Catalog' };
	try {
		// The button took the first new icon at once but not the next (owner, 2026-12-10, changing
		// themes twice): Windows only redraws it when the icon is taken away and given again, so it
		// is cleared first and the new one set a moment later.
		win.setAppDetails({ ...details, appIconPath: '' });
		setTimeout(() => {
			try {
				if (!win.isDestroyed()) win.setAppDetails({ ...details, appIconPath: icon });
			} catch {}
		}, 150);
	} catch {}
}

function defaultShortcutIcon() {
	const stable = path.join(app.getPath('userData'), 'catalog-default.ico');
	try {
		fs.mkdirSync(path.dirname(stable), { recursive: true });
		fs.copyFileSync(DEFAULT_ICON, stable, fs.constants.COPYFILE_EXCL);
	} catch (error) {
		if (error.code !== 'EEXIST') return null;
	}
	return stable;
}

/** `force` (Refresh icon): have Windows reload its icons even when no shortcut needed changing. */
function refreshShortcutIcons({ force = false } = {}) {
	if (process.platform !== 'win32' || !app.isPackaged) return;
	const icon = customIco ?? defaultIco ?? defaultShortcutIcon();
	const changed = icon ? pointShortcuts(icon) : 0;
	if (changed || force) reloadWindowsIcons();
	// (Only from the button: the shortcuts are written first, so Explorer reads the new icon when it starts again.)
	if (force) setTimeout(restartTaskbar, 600);
}

/** Icons made for an earlier choice go after a week: until then Explorer may still show one after a restart. */
function dropOldIcons(folder, keep) {
	const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
	try {
		for (const name of fs.readdirSync(folder)) {
			const full = path.join(folder, name);
			if (!/^app-icon-\d+\.ico$/.test(name) || (keep && same(full, keep))) continue;
			try { if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true }); } catch {}
		}
	} catch {}
}

/**
 * Uses the icon at `file` (a PNG), or the pink circle when null. `force` (Settings →
 * Personalization → Refresh icon) makes the .ico again under a new name, for when Windows keeps
 * showing an old one.
 */
function useAppIcon(file, { force = false } = {}) {
	let image = null;
	try {
		if (file && fs.existsSync(file)) image = nativeImage.createFromPath(file);
	} catch {}
	if (image && !image.isEmpty()) {
		const folder = path.dirname(file);
		// A new name for each icon: Windows remembers shortcut icons by file name and would keep
		// showing the old one.
		const stamp = force ? Date.now() : Math.round(fs.statSync(file).mtimeMs);
		const ico = path.join(folder, `app-icon-${stamp}.ico`);
		try {
			if (!fs.existsSync(ico)) fs.writeFileSync(ico, icoFrom(image));
			dropOldIcons(folder, ico);
			customIco = ico;
			customPng = file;
		} catch {
			customIco = null;
			customPng = null;
		}
	} else {
		// Back to the pink circle. Coming from another icon (or Refresh icon), the pink one gets a
		// new name too, so Windows draws it again; the last icon's .ico is kept a while in case
		// Explorer still shows it while restarting.
		if (process.platform === 'win32' && app.isPackaged) dropOldIcons(app.getPath('userData'));
		if ((customIco || force) && process.platform === 'win32' && app.isPackaged) {
			try {
				const folder = app.getPath('userData');
				const ico = path.join(folder, `app-icon-default-${Date.now()}.ico`);
				fs.copyFileSync(DEFAULT_ICON, ico);
				for (const name of fs.readdirSync(folder)) {
					const full = path.join(folder, name);
					if (/^app-icon-default-\d+\.ico$/.test(name) && !same(full, ico)) fs.rmSync(full, { force: true });
				}
				defaultIco = ico;
			} catch {
				defaultIco = null;
			}
		} else if (!defaultIco && process.platform === 'win32' && app.isPackaged) {
			// (At start: keep using the pink one made last time, so the shortcuts don't change again.)
			try {
				const folder = app.getPath('userData');
				const made = fs.readdirSync(folder).filter((name) => /^app-icon-default-\d+\.ico$/.test(name)).sort();
				if (made.length) defaultIco = path.join(folder, made[made.length - 1]);
			} catch {}
		}
		customIco = null;
		customPng = null;
	}
	if (customIco) defaultIco = null;
	const shown = nativeImage.createFromPath(iconPath());
	const taskbarIcon = process.platform === 'win32' && app.isPackaged ? (customIco ?? defaultIco ?? defaultShortcutIcon()) : null;
	for (const win of BrowserWindow.getAllWindows()) {
		try {
			if (win.isDestroyed()) continue;
			win.setIcon(shown);
			pointWindow(win, taskbarIcon);
		} catch {}
	}
	if (process.platform === 'darwin') {
		try {
			app.dock?.setIcon(customIco ? image : nativeImage.createFromPath(DEFAULT_PNG));
		} catch {}
	}
	refreshShortcutIcons({ force });
}

module.exports = { iconPath, useAppIcon, refreshShortcutIcons };
