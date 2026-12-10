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

const DEFAULT_ICON = path.join(__dirname, '..', 'build', 'client', 'icon.ico');
const DEFAULT_PNG = path.join(__dirname, '..', 'build', 'client', 'icon.png');

/** Sizes Windows picks from (the taskbar's ~24 px matters most), as in scripts/make-icon.mjs. */
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** The chosen icon's .ico / .png, or null for the pink circle. */
let customIco = null;
let customPng = null;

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
	if (process.platform !== 'win32' || !app.isPackaged) return 0;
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
 * The taskbar button of an open window: pinned Catalog draws the icon its window names as its
 * "relaunch" icon, so it changes at once instead of after Catalog is opened again. The app id is
 * the one main.cjs gives the whole app, so windows still group the same.
 */
function pointWindow(win, icon) {
	if (process.platform !== 'win32' || !app.isPackaged || !icon) return;
	try {
		win.setAppDetails({ appId: 'com.blura.catalog', appIconPath: icon, appIconIndex: 0, relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Catalog' });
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
	const icon = customIco ?? defaultShortcutIcon();
	const changed = icon ? pointShortcuts(icon) : 0;
	if (changed || force) reloadWindowsIcons();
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
			// Keep recent .ico files around (prune only ones older than 7 days) so Explorer restarts never show a blank page icon.
			const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
			for (const name of fs.readdirSync(folder)) {
				const full = path.join(folder, name);
				if (/^app-icon-\d+\.ico$/.test(name) && !same(full, ico)) {
					try { if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { force: true }); } catch {}
				}
			}
			customIco = ico;
			customPng = file;
		} catch {
			customIco = null;
			customPng = null;
		}
	} else {
		// (Back to the pink circle: the .ico made for the last icon isn't needed.)
		if (customIco) fs.rmSync(customIco, { force: true });
		customIco = null;
		customPng = null;
	}
	const shown = nativeImage.createFromPath(iconPath());
	const taskbarIcon = process.platform === 'win32' && app.isPackaged ? (customIco ?? defaultShortcutIcon()) : null;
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
