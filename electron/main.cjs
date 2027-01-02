/**
 * The desktop wrapper.
 *
 * Catalog is a web app, so the "app" is just a plain window pointed at it. This
 * file starts the server quietly in the background, waits for it to answer,
 * and shows the window — so from your side it opens like any other program.
 */
const { app, BrowserWindow, dialog, shell, Menu, session, components, ipcMain, webContents, nativeTheme, net } = require('electron');
const { openMini, closeMini, isMiniContents } = require('./miniPlayer.cjs');
const { DISCORD_CLIENT_ID, createPresence } = require('./discordPresence.cjs');
const { openYouTube, prepareYouTube, youTubeOpen } = require('./youtubeWindow.cjs');
const { handleProfileMusic } = require('./profileMusic.cjs');
const { iconPath, useAppIcon, refreshShortcutIcons } = require('./appIcon.cjs');
const { captureYouTube } = require('./youtubeHelper.cjs');
const { signInWithBrowser, signOutOf, youtubePartition } = require('./youtubeSignIn.cjs');
const { captureLive, captureDaddyNew } = require('./liveCapture.cjs');
const { solveTurnstile, closeTurnstile } = require('./turnstileSolver.cjs');
const { fork } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const dgram = require('node:dgram');
const os = require('node:os');
const { moveToThisAccount } = require('./moveInstall.cjs');
const { destinationFor, moveData, readLocation, whyNotMoved } = require('./dataLocation.cjs');
const { LINES, keepWordsIn, learnWords, say, sayHtml } = require('./words.cjs');

// Allow hidden profile-music & in-app media players to start unmuted without a separate gesture inside the hidden window.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const controlDir = app.getPath('userData');
keepWordsIn(path.join(controlDir, 'words.json'));
const movingOnStart = process.argv.includes('--catalog-move-data');
// When relaunching to move data, the previous instance may still be finishing shutdown and
// releasing Chromium's single-instance lock; wait briefly before giving up.
let ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance && movingOnStart) {
	const deadline = Date.now() + 10_000;
	const wait = new Int32Array(new SharedArrayBuffer(4));
	while (!ownsInstance && Date.now() < deadline) {
		Atomics.wait(wait, 0, 0, 250);
		ownsInstance = app.requestSingleInstanceLock();
	}
}
let dataFolder = controlDir;
const canMoveData = process.platform === 'win32' && app.isPackaged && !process.env.CATALOG_DB;
if (ownsInstance && canMoveData) {
	try {
		dataFolder = readLocation(controlDir);
		if (dataFolder !== controlDir && !fs.statSync(path.join(dataFolder, 'library.db')).isFile()) {
			throw new Error('The library could not be found.');
		}
	} catch {
		dialog.showErrorBox(say("Catalog can't find its library"), say('Connect the drive your library is on, then open Catalog again. No new library was made.'));
		app.exit(1);
	}
	if (movingOnStart) {
		try {
			const pending = path.join(controlDir, 'data-move.json');
			const parent = JSON.parse(fs.readFileSync(pending, 'utf8'));
			fs.unlinkSync(pending);
			dataFolder = moveData(controlDir, dataFolder, parent, path.dirname(process.execPath));
		} catch (error) {
			dialog.showErrorBox(say("Catalog's data wasn't moved"), say(whyNotMoved(error)));
		}
	}
	app.setPath('userData', dataFolder);
	app.setPath('sessionData', dataFolder);
}

// Any error nothing caught: written to main-errors.log in the data folder (read by diagnostics and
// problem reports), and never Windows' "A JavaScript error occurred in the main process" box while
// Catalog is closing or installing an update. Friends kept seeing that box on updates (4.10.1 →
// 4.11.0 → 4.11.1) after each known cause was fixed, so whatever throws next is caught and named.
process.on('uncaughtException', (error) => {
	let closing = false;
	try {
		closing = quitting || restartingForUpdate;
	} catch {}
	noteMainError(`${closing ? '(closing) ' : ''}${String(error?.stack || error?.message || error).split('\n').slice(0, 8).join(' | ')}`);
	if (closing) return;
	try {
		dialog.showErrorBox(say('Something went wrong in Catalog'), String(error?.stack || error));
	} catch {}
});

/** One line in main-errors.log (kept to the last 150). */
function noteMainError(text) {
	try {
		const file = path.join(app.getPath('userData'), 'main-errors.log');
		const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-150) : [];
		fs.writeFileSync(file, [...old, `${new Date().toISOString()} v${app.getVersion()} ${text}`].join('\n') + '\n');
	} catch {}
}

function quittingSafe() {
	try {
		return quitting || restartingForUpdate;
	} catch {
		return false;
	}
}

// The graphics process (or a page's own) dying: a window goes grey or blank while the sound plays
// on (a friend's VisionQuest, 2026-12-06). Logged with the rest, so the next report says so.
// Not when Windows itself is shutting down or signing out: it ends every program's processes, with these
// codes, before telling Catalog. Two friends' "crashes" of 2026-12-13 were that.
const WINDOWS_CLOSING = new Set([0x40010004, 0xc000026b | 0]);
// An external, ordinary end: SIGTERM (macOS quit/sleep), Windows' console-closed status, or
// TerminateProcess/Task Manager (code 1 on Windows). These are not crashes and used to file a
// "Desktop app error" every time one happened (report #406: every child killed with code 1).
const ORDINARY_KILL = new Set([1, 15, 0xc000013a | 0]);
let lastOrdinaryKill = 0;
const ordinaryKill = (details) => {
	if (details.reason !== 'killed' || !ORDINARY_KILL.has(details.exitCode)) return false;
	lastOrdinaryKill = Date.now();
	return true;
};
app.on('child-process-gone', (_event, details) => {
	if (details.reason === 'clean-exit' || WINDOWS_CLOSING.has(details.exitCode) || ordinaryKill(details) || quittingSafe()) return;
	noteMainError(`${details.type} process gone: ${details.reason} (code ${details.exitCode})${details.name ? ` ${details.name}` : ''}`);
});
/**
 * Each page's last real address: two out-of-memory crashes on 2026-12-10 said only "blank" (the
 * page was parked on about:blank), so which hidden window it was couldn't be told.
 */
const lastAddress = new WeakMap();
/** An address as short as the log wants it. A page made on the spot (data:) has its whole source for an address. */
const shortPlace = (url) => (/^https?:$/.test(url.protocol) ? url.host + url.pathname : url.protocol === 'file:' ? url.pathname.split('/').pop() : `${url.protocol} page`);
app.on('web-contents-created', (_event, contents) => {
	const note = (_e, url) => {
		try {
			const u = new URL(url);
			if (u.protocol !== 'about:') lastAddress.set(contents, shortPlace(u));
		} catch {}
	};
	contents.on('did-navigate', note);
	contents.on('did-navigate-in-page', note);
});
/**
 * Where a page is, for the log: Catalog's own pages by path, with what the player was playing
 * (its title, channel or replay), other sites by host and path.
 */
function pagePlace(contents) {
	try {
		const url = new URL(contents.getURL());
		if (url.protocol === 'about:') return `blank (last ${lastAddress.get(contents) ?? 'nothing'})`;
		if (!/^(127\.0\.0\.1|localhost)$/.test(url.hostname)) return shortPlace(url);
		if (url.pathname !== '/watch') return url.pathname;
		const what = ['title', 'name', 'live', 'channel', 'replay', 'season', 'episode', 'source']
			.map((key) => (url.searchParams.get(key) ? `${key}=${url.searchParams.get(key).slice(0, 60)}` : ''))
			.filter(Boolean)
			.join(' ');
		return what ? `/watch (${what})` : '/watch';
	} catch {
		return '';
	}
}

/*
 * How much memory each page holds, looked at once a minute. The owner's player page ran out of
 * memory 8 times in one night (2026-12-11, every 40 to 80 minutes) and nothing said how big it
 * had grown or what it was playing. A page past 2.5 GB is written down (once per address), and
 * a crash line says how big that page last was.
 */
const BIG_PAGE_KB = 2.5 * 1024 * 1024;
const lastPageKb = new Map();
const bigNoted = new Set();
setInterval(() => {
	try {
		const byPid = new Map(webContents.getAllWebContents().map((c) => [c.getOSProcessId(), c]));
		for (const metric of app.getAppMetrics()) {
			if (metric.type !== 'Tab') continue;
			const kb = metric.memory?.privateBytes || metric.memory?.workingSetSize || 0;
			const contents = byPid.get(metric.pid);
			if (!contents) continue;
			lastPageKb.set(contents.id, kb);
			const place = pagePlace(contents);
			if (kb > BIG_PAGE_KB && !bigNoted.has(place)) {
				bigNoted.add(place);
				noteMainError(`page using ${(kb / 1048576).toFixed(1)} GB: ${place} · ${Math.round(os.freemem() / 1048576)} MB free`);
			}
		}
	} catch {}
}, 60_000).unref?.();

/** The main window's page put back after a crash (at most 3 times in 10 minutes), so it isn't left blank. */
const pageReloads = [];
app.on('render-process-gone', (_event, contents, details) => {
	if (details.reason === 'clean-exit' || WINDOWS_CLOSING.has(details.exitCode) || ordinaryKill(details) || quittingSafe()) return;
	const where = pagePlace(contents);
	// How full the computer was: an "oom" can be the whole computer out of memory, not only this page.
	const free = `${Math.round(os.freemem() / 1048576)} MB free of ${Math.round(os.totalmem() / 1048576)}`;
	const win = BrowserWindow.fromWebContents(contents);
	const kind = win ? (win.isVisible() ? 'shown window' : 'hidden window') : contents.getType();
	const size = lastPageKb.get(contents.id) ? ` · page was ${(lastPageKb.get(contents.id) / 1048576).toFixed(1)} GB a minute before` : '';
	noteMainError(`page process gone: ${details.reason} (code ${details.exitCode}) ${where} · ${kind} · ${free}${size}`);
	if (win && win === window && !win.isDestroyed()) {
		const now = Date.now();
		while (pageReloads.length && now - pageReloads[0] > 10 * 60_000) pageReloads.shift();
		if (pageReloads.length < 3) {
			pageReloads.push(now);
			setTimeout(() => {
				if (!contents.isDestroyed()) contents.reload();
			}, 800);
		}
	}
});

app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,PlatformHEVCEncoderSupport');
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// A covered window (another window over it, the screen locked while away) still counts as on screen:
// Chromium stopped drawing it and slowed it to save power, so a friend's Discord stream of Catalog
// dropped to ~5 frames a second while she was away (2026-11-23).
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Catalog's pages may have as many answers under way from Catalog's own server as they like. A browser
// allows six from one address, shared by all of its windows, and the video's pieces, the preview
// pictures, the sound for timing subtitles and the news line all come from here: on a slow evening
// the piece the video needed waited its turn behind them (2026-12-14).
app.commandLine.appendSwitch('ignore-connections-limit', '127.0.0.1,localhost');
// Windows shows a page's notices (a whisper while a game is in front) only for a named app: the
// installer's shortcuts carry this same name (package.json build.appId).
if (process.platform === 'win32') app.setAppUserModelId('com.blura.catalog');

// The app's own cache of pictures and video pieces, kept to its share of the limit in Settings →
// Storage (written by the server, src/lib/server/storage.ts; read here, as it has to be set
// before the app starts).
try {
	const share = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'storage.json'), 'utf8'));
	if (share?.appCacheBytes > 0) app.commandLine.appendSwitch('disk-cache-size', String(Math.round(share.appCacheBytes)));
} catch {}

// Widevine CDM: CastLabs Electron (ECS) downloads it via Component Updater at startup.
// DRM playback (hls.js's EME in WatchPlayer.svelte) needs it, so the window still waits for it —
// but it starts alongside the server and the rest of the setup instead of before all of it, which
// held the server's own boot and Home's first build behind a download (2026-12-19).
let widevineWork = null;

/** The CDM, started as early as possible and awaited just before the window opens. */
function widevineCdm() {
	if (!components?.whenReady) return Promise.resolve(false);
	widevineWork ??= components
		.whenReady()
		.then(() => {
			console.log('[cdm] Widevine CDM ready:', JSON.stringify(components.status()));
			return true;
		})
		.catch((err) => {
			console.warn('[cdm] Widevine CDM not available:', err?.message ?? err);
			return false;
		});
	return widevineWork;
}

// Settings → Playback → Picture (src/lib/server/videoDrawing.ts): video drawn by Catalog itself, not
// handed to the graphics card as a layer of its own, which a friend's card put in the wrong place
// for a frame now and then (the picture jumped up, 2026-11-23).
try {
	const drawing = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'video.json'), 'utf8'));
	if (drawing?.noOverlay === true) app.commandLine.appendSwitch('disable-direct-composition-video-overlays');
} catch {}

const PORT = Number(process.env.CATALOG_PORT || 4173);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const discordPresence = createPresence();
const mainPreload = path.join(__dirname, 'preload.cjs');

/**
 * The window's title bar in the theme's colors (Settings → Personalization → Layout; Windows only).
 * Windows draws only the minimize, maximize and close buttons, in the colors given here, and the page
 * draws the rest and the strip you drag by. Whether the window has no frame is fixed when it opens, so
 * the choice is kept in a file the next start reads before the page loads; changing it asks for a restart,
 * but a new theme's colors (or a custom bar colour) are applied at once.
 *
 * It is on by default. Until the page writes its theme's colours, the first start guesses the
 * paper/ink colours from Windows' light or dark setting; the page sends the real ones as it loads.
 */
const BAR_FILE = path.join(app.getPath('userData'), 'titlebar.json');
const BAR_HEIGHT = 32;
const HEX = /^#[0-9a-f]{6}$/i;
/** The colors the window was opened with, or null when it has Windows' own bar. */
let drawnBar = null;
function savedBar() {
	if (process.platform !== 'win32') return null;
	try {
		const bar = JSON.parse(fs.readFileSync(BAR_FILE, 'utf8'));
		// Only an explicit "off" (Settings → Personalization → Themed title bar) gives Windows' own bar.
		if (bar?.on === false) return null;
		if (bar?.on === true && HEX.test(bar.color) && HEX.test(bar.symbol)) return { color: bar.color, symbol: bar.symbol };
	} catch {}
	const dark = nativeTheme.shouldUseDarkColors;
	return { color: dark ? '#111614' : '#f1f3f1', symbol: dark ? '#e7ede9' : '#14201d' };
}
/** Whether a URL is Catalog's own server (origin and path under it). */
const ownAddress = (url) => {
	try {
		const parsed = new URL(url);
		return parsed.origin === ORIGIN;
	} catch {
		return false;
	}
};
const fromMainWindow = ({ sender, senderFrame }) =>
	window && !window.isDestroyed() && sender === window.webContents && senderFrame === sender.mainFrame && Boolean(senderFrame?.url && ownAddress(senderFrame.url));
ipcMain.handle('catalog-title-bar-info', (event) => ({ drawn: fromMainWindow(event) && Boolean(drawnBar), height: BAR_HEIGHT }));
ipcMain.handle('catalog-title-bar', (event, request) => {
	const none = { drawn: false, restart: false };
	if (!fromMainWindow(event) || process.platform !== 'win32' || typeof request !== 'object' || !request) return none;
	// (A request for the bar with colors that aren't #rrggbb is ignored, not taken as "off".)
	if (request.on === true && !(HEX.test(request.color) && HEX.test(request.symbol))) return none;
	const on = request.on === true;
	try {
		fs.writeFileSync(BAR_FILE, JSON.stringify(on ? { on: true, color: request.color, symbol: request.symbol } : { on: false }));
	} catch {}
	if (on && drawnBar) {
		drawnBar = { color: request.color, symbol: request.symbol };
		window.setTitleBarOverlay({ color: drawnBar.color, symbolColor: drawnBar.symbol, height: BAR_HEIGHT });
	}
	return { drawn: Boolean(drawnBar), restart: on !== Boolean(drawnBar) };
});
ipcMain.handle('catalog-lines', (event) => (fromMainWindow(event) ? LINES : []));
ipcMain.on('catalog-words', (event, words) => {
	if (fromMainWindow(event)) learnWords(words);
});
ipcMain.on('catalog-relaunch', (event) => {
	if (!fromMainWindow(event)) return;
	app.relaunch();
	app.quit();
});

if (DISCORD_CLIENT_ID) {
	const reports = new Map();
	const watched = new WeakSet();
	let mainProfile;
	const mainContents = () => window && !window.isDestroyed() ? window.webContents : null;
	const publish = () => {
		const active = [...reports.entries()].filter(([, report]) => report.profile === mainProfile);
		const main = active.find(([sender]) => sender === mainContents())?.[1];
		const mini = active.find(([sender]) => isMiniContents(sender))?.[1];
		const activity = main?.enabled ? mini?.activity ?? main.activity : null;
		discordPresence.update(activity && { ...activity, hideTitle: main.hideTitle });
	};
	ipcMain.on('catalog-discord-presence', ({ sender, senderFrame }, report) => {
		const main = sender === mainContents();
		if ((!main && !isMiniContents(sender)) || senderFrame !== sender.mainFrame ||
			!senderFrame?.url.startsWith(ORIGIN + '/') || !Number.isInteger(report?.profile)) return;
		if (!watched.has(sender)) {
			watched.add(sender);
			const clear = () => { reports.delete(sender); publish(); };
			sender.once('destroyed', clear);
			sender.on('render-process-gone', clear);
			sender.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
				if (isMainFrame && !isSameDocument) clear();
			});
		}
		if (main && mainProfile !== report.profile) {
			discordPresence.update(null);
			mainProfile = report.profile;
		}
		const enabled = report.enabled === true;
		reports.set(sender, { profile: report.profile, enabled, hideTitle: report.hideTitle === true, activity: enabled ? report.activity : null });
		publish();
	});
}

/** A Febbox page (old febbox.com or the new febcloud.com). */
function isFebbox(url) {
	try {
		const { protocol, hostname } = new URL(url);
		return protocol === 'https:' && /(^|\.)feb(?:box|cloud)\.com$/.test(hostname);
	} catch {
		return false;
	}
}
/** Whether an address (or referer) is on Febbox's old or new domain. */
function isFebboxHost(text) {
	return /(?:^|[./])(?:www\.)?feb(?:box|cloud)\.com(?:[:/?#]|$)/i.test(String(text || ''));
}
/** A cookie that belongs to Febbox (either domain). */
function isFebboxCookie(cookie) {
	return Boolean(cookie && cookie.domain && /feb(?:box|cloud)/i.test(cookie.domain));
}

/*
 * The separate Twitch browser runs without Node and with no
 * preload of its own, whatever its tag asks for: a page tricked into making one can't reach the
 * computer through it (2026-11-16).
 */
const twitchSessions = new WeakSet();
const { installTwitchAdFilter } = require('./twitchAds.cjs');
const { watchPlayer, noteWith } = require('./playerWatch.cjs');
noteWith(noteMainError);
/** MIT-licensed vaft (android/assets/twitch-vaft.js): stops Twitch's stitched video ads. */
const twitchVaftScript = fs.readFileSync(path.join(__dirname, '../android/assets/twitch-vaft.js'), 'utf8');
/** What runs in Twitch's page before its own scripts: the recording that plays over an opening ad, then the blocker. */
const { twitchPageScript } = require('./twitchAds.cjs');
const twitchScript = twitchPageScript(twitchVaftScript);
/** Pages a Twitch tab may show. */
const isTwitchPage = (url) => /^https:\/\/(?:[a-z0-9-]+\.)*twitch\.tv(?:\/|$)/i.test(url);
app.on('web-contents-created', (_event, contents) => {
	contents.on('will-attach-webview', (_e, webPreferences, params) => {
		if (/^persist:twitch-\d+$/.test(params.partition)) {
			// (Any Twitch page: only its home page was let in, so "Duplicate tab" opened an empty one.)
			if (!isTwitchPage(params.src)) { _e.preventDefault(); return; }
			const partition = session.fromPartition(params.partition);
			installTwitchAdFilter(partition);
			twitchSessions.add(partition);
			webPreferences.sandbox = true;
		} else {
			_e.preventDefault();
			return;
		}
		delete webPreferences.preload;
		webPreferences.nodeIntegration = false;
		webPreferences.nodeIntegrationInSubFrames = false;
		webPreferences.contextIsolation = true;
		if (params.src && !/^https:\/\//i.test(params.src)) _e.preventDefault();
	});
});

function attachTwitchGuests(host) {
	host.on('did-attach-webview', (_event, guest) => {
		if (!twitchSessions.has(guest.session)) return;
		// vaft hooks fetch and Worker before Twitch's own scripts start, so it must be installed
		// at document-start (a dom-ready injection is too late). Its own ad banner stays hidden.
		try {
			guest.debugger.attach('1.3');
			guest.debugger.sendCommand('Page.enable').catch(() => {});
			guest.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
				source: twitchScript
			}).catch(() => {});
		} catch {}
		watchPlayer('Twitch', guest);
		const allowed = isTwitchPage;
		guest.setWindowOpenHandler(({ url }) => {
			if (allowed(url)) guest.loadURL(url).catch(() => {});
			return { action: 'deny' };
		});
		for (const event of ['will-navigate', 'will-redirect']) guest.on(event, (e) => {
			if (e.isMainFrame && !allowed(e.url)) e.preventDefault();
		});
		guest.on('media-started-playing', () => guest.setBackgroundThrottling(false));
		guest.on('media-paused', () => guest.setBackgroundThrottling(true));
		guest.on('dom-ready', () => {
			if (allowed(guest.getURL())) guest.executeJavaScript(fs.readFileSync(path.join(__dirname, '../android/assets/twitch.js'), 'utf8')).catch(() => {});
		});
	});
}

function openTwitchWindow(parent) {
	const address = ORIGIN + '/twitch?window=1';
	const child = new BrowserWindow({
		parent, width: 1200, height: 820, autoHideMenuBar: true, icon: iconPath(),
		webPreferences: { webviewTag: true, sandbox:true, nodeIntegration:false, contextIsolation:true }
	});
	child.webContents.setWindowOpenHandler(() => ({ action:'deny' }));
	child.webContents.on('will-navigate', e => e.preventDefault());
	attachTwitchGuests(child.webContents);
	child.loadURL(address).catch(() => child.close());
}

let server = null;
let window = null;
let choosingData = false;
let movingData = false;

/** Settles with `fallback` if `promise` hasn't settled within `ms` — page scripts in hidden windows can hang forever. */
const withTimeout = (promise, ms, fallback) =>
	Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);

/*
 * Computers whose graphics driver Chromium can't use: the window opens and stays blank (a hang, not a
 * crash; Streambert's issue #169, an NVIDIA card on the nouveau driver). If Catalog's window hasn't
 * drawn a frame a few seconds after its page loaded, this file is written and Catalog starts again
 * without graphics acceleration, and stays that way. Deleting the file tries it again.
 * (CATALOG_TEST_NO_DRAW=1 pretends nothing was drawn, to try the switch.)
 */
const GPU_OFF_FILE = path.join(app.getPath('userData'), 'graphics-off.json');
const gpuOff = fs.existsSync(GPU_OFF_FILE);
if (gpuOff) app.disableHardwareAcceleration();

function checkWindowDraws(win) {
	if (gpuOff) return;
	setTimeout(async () => {
		if (quitting || !win || win.isDestroyed() || win.isMinimized()) return;
		const test = process.env.CATALOG_TEST_NO_DRAW === '1';
		// Two animation frames in a row, else a picture of the window: either means it draws.
		const frames = test ? false : await withTimeout(win.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))', true).catch(() => false), 8000, false);
		if (frames) return;
		const picture = test ? false : await withTimeout(win.webContents.capturePage().then((image) => !image.isEmpty()).catch(() => false), 5000, false);
		if (picture || quitting || win.isDestroyed()) return;
		console.log('[app] the window drew nothing: starting again without graphics acceleration');
		try {
			fs.writeFileSync(GPU_OFF_FILE, JSON.stringify({ since: new Date().toISOString(), why: 'the window drew nothing after loading' }));
		} catch {}
		app.relaunch();
		app.quit();
	}, 5000);
}

/**
 * Where the project lives, working back from the running exe:
 *   <project>/dist-app/win-unpacked/Catalog.exe
 * That's the folder holding the updater script and node_modules.
 */
function projectRoot() {
	return path.resolve(path.dirname(process.execPath), '..', '..');
}

/**
 * There are two kinds of Catalog and they update in completely different ways.
 *
 *   source  — built from the project folder on this PC. Updating means
 *             rebuilding, which is what "Update Catalog.bat" does.
 *   release — installed from an installer someone was given. There's no source
 *             code and no npm here, so it updates itself from GitHub Releases.
 *
 * The presence of the batch file two folders up is what tells them apart.
 */
const SOURCE_MODE = fs.existsSync(path.join(projectRoot(), 'Update Catalog.bat'));

/**
 * Lets Catalog on a TV find this computer. The TV app shouts "CATALOG_DISCOVER" across the
 * Wi-Fi (UDP 41734); this answers with where Catalog is, so nobody has to type an address.
 * The first time, Windows asks whether to let Catalog use the network — say yes for
 * private networks, or the TV can't reach it.
 */
const TV_DISCOVERY_PORT = 41734;
let tvDiscovery = null;

function startTvDiscovery() {
	try {
		tvDiscovery = dgram.createSocket({ type: 'udp4', reuseAddr: true });
		tvDiscovery.on('message', (message, from) => {
			if (message.toString('utf8').trim() !== 'CATALOG_DISCOVER') return;
			const reply = JSON.stringify({ app: 'catalog', name: os.hostname(), port: PORT });
			tvDiscovery.send(reply, from.port, from.address);
		});
		tvDiscovery.on('error', (error) => {
			console.warn('[tv] discovery off:', error.message);
			stopTvDiscovery();
		});
		tvDiscovery.bind(TV_DISCOVERY_PORT);
	} catch (error) {
		console.warn('[tv] discovery off:', error.message);
	}
}

/**
 * Closes the TV finder. Safe to call more than once: quitting to install an update runs the quit
 * steps twice, and closing an already closed socket threw "ERR_SOCKET_DGRAM_NOT_RUNNING" as a
 * JavaScript error box (owner, 2026-12-04).
 */
function stopTvDiscovery() {
	const socket = tvDiscovery;
	tvDiscovery = null;
	try {
		socket?.close();
	} catch {}
}

/*
 * Febbox folder listings (src/lib/server/febboxList.ts asks for them here): sent as this
 * browser, with its cookies and the same identity as the player's link lookups, rather than from
 * Catalog's server. Febbox sits behind Cloudflare, which answers too many listings from one
 * connection with its "Just a moment…" check (429, cf-mitigated: challenge) for a while; that
 * check loops even in a normal browser while it lasts, so nothing tries to get past it — the
 * server asks less, keeps what it listed, and waits it out (febboxList.ts).
 */
const FEBBOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * The video link in Febbox's player page as it is since 2026-10-19: a `var sources = [...]`
 * list (AUTO, 1080p, 720p, 360p, ORG) with its slashes escaped (`https:\/\/`), beside an old
 * sample link left in a commented-out line. The same as showbox.ts' fromSourcesList. Without
 * it, nothing in the page matched, and every Showbox video waited on the hidden window below —
 * 3 s after it loaded plus a dozen looks for a player that isn't there — about 6–8 s each time.
 */
function fromSourcesList(html) {
	const found = html.match(/var\s+sources\s*=\s*(\[[\s\S]*?\])\s*;/);
	if (!found) return '';
	let list;
	try {
		list = JSON.parse(found[1]);
	} catch {
		return '';
	}
	const playlists = list.filter((s) => s && s.file && /\.m3u8/i.test(s.file));
	const auto = playlists.find((s) => /auto/i.test(s.label || ''));
	if (auto) return auto.file;
	const height = (s) => Number(((s.label || '').match(/(\d{3,4})p/i) || [])[1] || 0);
	const best = [...playlists].sort((a, b) => height(b) - height(a))[0];
	return best ? best.file : '';
}

/**
 * Another Febbox account's sign-in, put into its own cookie store (once per sign-in): each of its
 * cookies, for febbox.com. The store keeps them, so this only happens when the sign-in changes.
 */
const heldSignins = new Map();
async function holdFebboxSignin(ses, partition, token) {
	if (heldSignins.get(partition) === token) return;
	const until = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
	for (const pair of token.split(';')) {
		const at = pair.indexOf('=');
		if (at <= 0) continue;
		const name = pair.slice(0, at).trim();
		const value = pair.slice(at + 1).trim();
		// Both domains: the site moved to febcloud.com; old sessions may still carry febbox cookies.
		for (const domain of ['febcloud.com', 'febbox.com']) {
			await ses.cookies
			.set({ url: 'https://www.' + domain, domain: '.' + domain, path: '/', name, value, secure: true, expirationDate: until })
			.catch(() => {});
		}
	}
	heldSignins.set(partition, token);
}

/** One page of a Febbox folder listing, asked as this browser. */
async function febboxList(url) {
	const { net } = require('electron');
	const resp = await net.fetch(url, {
		headers: { 'User-Agent': FEBBOX_UA, Referer: 'https://www.febcloud.com/', 'X-Requested-With': 'XMLHttpRequest' },
		credentials: 'include',
		signal: AbortSignal.timeout(10000)
	});
	return { status: resp.status, body: await resp.text(), challenged: Boolean(resp.headers.get('cf-mitigated')) };
}

/**
 * Another site's pages (anime.nexus) open out of sight in their own session, the one the source
 * probe uses too, with a plain Chrome identity.
 */
function sourcesSession() {
	const sources = session.fromPartition('persist:sources');
	const plain = sources.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, '');
	if (sources.getUserAgent() !== plain) sources.setUserAgent(plain);
	return sources;
}

let pageAnswerQueue = Promise.resolve();

/* --------------------------- sites behind Cloudflare's check: passed by the person, by hand */

/*
 * Showbox's site and 7Movies started answering every lookup with Cloudflare's security check
 * (2026-12-03). Catalog doesn't get past it itself: `passSiteCheck` shows the site's own page in a
 * normal window for the person at the computer to pass, as they would in any browser, and the
 * lookups then go through the same browser session (`siteFetch`), which keeps what Cloudflare gave
 * it. Nothing is clicked or filled in for them.
 */

/** True when an answer is Cloudflare's check or block page rather than the site's own. */
function isCloudflareCheck(status, headers, body) {
	if (status !== 403 && status !== 429 && status !== 503) return false;
	if (headers.get('cf-mitigated')) return true;
	return /Just a moment|Attention Required|challenge-platform|cf-chl/i.test(String(body).slice(0, 5000));
}

/**
 * The session the check is passed in and the lookups go through afterwards. Electron's own user
 * agent, never rewritten: a rewritten one (as `sourcesSession` does) leaves the page's background
 * workers on the original, and Cloudflare's check then fails even for a real person, over and over
 * (the owner's first try, 2026-12-03; the same was found for AllAnime, turnstileSolver.cjs).
 */
function siteCheckSession() {
	return session.fromPartition('persist:sitecheck');
}

/** What the check and the lookups through it did, for when it doesn't work (never a cookie's value). */
const siteCheckLog = path.join(os.tmpdir(), 'catalog-sitecheck.log');
function noteSiteCheck(line) {
	try {
		fs.appendFileSync(siteCheckLog, `${new Date().toISOString()} ${line}
`);
	} catch {}
}

/**
 * A lookup through that session: its cookies (`credentials: 'include'`: without it Electron sends
 * none, so the pass Cloudflare gave was never shown and the check came straight back, the owner's
 * second try, 2026-12-03), and the same user agent the pass was given to.
 */
async function siteFetch(url, options = {}) {
	const sources = siteCheckSession();
	const response = await sources.fetch(url, {
		method: options.method ?? 'GET',
		headers: options.headers,
		body: options.body,
		credentials: 'include',
		signal: AbortSignal.timeout(20000)
	});
	const body = await response.text();
	const challenged = isCloudflareCheck(response.status, response.headers, body);
	let where = url;
	try {
		where = new URL(url).host + new URL(url).pathname;
	} catch {}
	noteSiteCheck(`lookup ${where} -> ${response.status}${challenged ? ' (check)' : ''}`);
	return { status: response.status, body, challenged };
}

/*
 * A page of the site read in a window nobody sees, in the session holding the person's pass: the
 * site's own page, loaded as a browser loads it. Lookups sent from the app's background with the
 * pass still got the check (the owner's log, 2026-12-03: 403 straight after "passed"), while the
 * window showed the site. One page at a time, a little apart: Catalog's burst of searches (every
 * other name of a title at once) got Cloudflare's "too many" (429).
 *
 * The title on screen first: in order, 1.5 s apart, Shrek 2's three reads waited ~20 s behind a
 * dozen films whose cards the mouse had only crossed (owner, 2026-12-03). `urgent` reads (the
 * open title's, Watch's, the Pass window's proof) go before the rest, and the server can mark a
 * page urgent before or while it waits (hurrySitePage). Otherwise newest first. Each read ~0.7 s.
 */
const SITE_PAGE_GAP = 250;
const sitePageWaiting = [];
const sitePageHurried = new Map();
let sitePageBusy = false;
let sitePageLast = 0;

function hurrySitePage(url) {
	sitePageHurried.set(url, Date.now() + 30_000);
	for (const item of sitePageWaiting) if (item.url === url) item.urgent = true;
}

/**
 * CDP-based Turnstile solver (from cloudflare-skip). Uses Target.setAutoAttach to discover
 * the Turnstile iframe as a child target, DOM.getDocument with pierce:true to find the
 * checkbox through shadow DOM, DOM.focus to focus it, and Input.dispatchKeyEvent Space on
 * the page session. CDP DOM commands pierce shadow roots natively — no JS injection needed.
 */
const TURNSTILE_HOST = 'challenges.cloudflare.com';

function findCheckboxInDOM(node) {
	if (!node) return null;
	if (node.nodeName === 'INPUT' && (node.attributes || []).includes('checkbox')) {
		return node.nodeId;
	}
	const children = [...(node.children || []), ...(node.shadowRoots || [])];
	for (const child of children) {
		const found = findCheckboxInDOM(child);
		if (found) return found;
	}
	return null;
}

function findTurnstileNodeInDOM(node) {
	if (!node) return null;
	const name = (node.nodeName || '').toUpperCase();
	const attrs = node.attributes || [];
	const attr = (key) => {
		for (let i = 0; i < attrs.length; i += 2) {
			if (attrs[i] === key) return attrs[i + 1] || '';
		}
		return '';
	};
	if (name === 'IFRAME' && attr('src').includes(TURNSTILE_HOST)) return node.nodeId;
	if (name === 'DIV' && (attr('class').includes('cf-turnstile') || attr('id').includes('turnstile'))) return node.nodeId;
	const children = [...(node.children || []), ...(node.shadowRoots || []), ...(node.contentDocument ? [node.contentDocument] : [])];
	for (const child of children) {
		const found = findTurnstileNodeInDOM(child);
		if (found) return found;
	}
	return null;
}

function cfSetupCDPSolver(wc) {
	const dbg = wc.debugger;
	const sessions = new Map();
	const turnstiles = new Set();
	let lastTick = 0;
	let running = true;

	const onMessage = (_event, method, params, _sessionId) => {
		if (!running) return;
		if (method === 'Target.attachedToTarget') {
			const target = params.targetInfo || {};
			sessions.set(target.targetId, params.sessionId);
			if ((target.url || '').includes(TURNSTILE_HOST)) {
				turnstiles.add(params.sessionId);
				dbg.sendCommand('DOM.enable', {}, params.sessionId).catch(() => {});
				noteSiteCheck('auto-solve: Turnstile iframe discovered via CDP');
			}
		}
		if (method === 'Target.detachedFromTarget') {
			turnstiles.delete(params.sessionId);
		}
	};
	dbg.on('message', onMessage);

	dbg.sendCommand('DOM.enable').catch(() => {});
	dbg.sendCommand('Target.setAutoAttach', {
		autoAttach: true, waitForDebuggerOnStart: false, flatten: true
	}).catch(() => {});
	dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
		source: "Object.defineProperty(navigator,'webdriver',{get:()=>false,configurable:true});" +
			"Object.defineProperty(document,'visibilityState',{get:()=>'visible',configurable:true});" +
			"Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});"
	}).catch(() => {});

	const clickAt = async (x, y) => {
		const sx = Math.max(5, x + Math.round((Math.random() - 0.5) * 100));
		const sy = Math.max(5, y + Math.round((Math.random() - 0.5) * 60));
		const n = 6 + Math.floor(Math.random() * 5);
		for (let i = 0; i <= n; i++) {
			const t = i / n, e = t * t * (3 - 2 * t);
			const mx = Math.round(sx + (x - sx) * e + (Math.random() - 0.5) * 2);
			const my = Math.round(sy + (y - sy) * e + (Math.random() - 0.5) * 2);
			await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
			await new Promise(r => setTimeout(r, 8 + Math.random() * 16));
		}
		await new Promise(r => setTimeout(r, 25 + Math.random() * 50));
		await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
		await new Promise(r => setTimeout(r, 40 + Math.random() * 60));
		await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
	};

	let busy = false;
	let warmupDone = false;
	const warmup = async () => {
		if (warmupDone) return;
		warmupDone = true;
		try {
			for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) {
				const mx = 100 + Math.floor(Math.random() * 800);
				const my = 50 + Math.floor(Math.random() * 400);
				await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
				await new Promise(r => setTimeout(r, 60 + Math.random() * 120));
			}
			await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 300 });
		} catch {}
	};
	const interval = setInterval(async () => {
		if (!running || busy || Date.now() - lastTick < 3000) return;
		busy = true;
		try {
		await warmup();
		// 1. Try attached Turnstile OOPIF targets first (CDP focus + Space).
		for (const tsSession of turnstiles) {
			try {
				const doc = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true }, tsSession);
				const checkbox = findCheckboxInDOM(doc.root || doc);
				if (!checkbox) continue;
				await dbg.sendCommand('DOM.focus', { nodeId: checkbox }, tsSession);
				await new Promise(r => setTimeout(r, 30));
				const key = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 };
				await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', ...key });
				await new Promise(r => setTimeout(r, 30));
				await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
				lastTick = Date.now();
				noteSiteCheck('auto-solve: ticked Turnstile checkbox (CDP focus + Space)');
				return;
			} catch {}
		}
		// 2. Fallback: find Turnstile iframe/container in the main document (piercing shadow DOM)
		//    and click the checkbox coordinates (~28px from left edge, vertically centered).
		try {
			const doc = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
			const root = doc.root || doc;
			const checkbox = findCheckboxInDOM(root);
			if (checkbox) {
				await dbg.sendCommand('DOM.focus', { nodeId: checkbox });
				const box = await dbg.sendCommand('DOM.getBoxModel', { nodeId: checkbox }).catch(() => null);
				const q = box?.model?.content;
				if (q && q.length >= 6) {
					await clickAt((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
				} else {
					const key = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 };
					await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', ...key });
					await new Promise(r => setTimeout(r, 30));
					await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
				}
				lastTick = Date.now();
				noteSiteCheck('auto-solve: clicked Turnstile checkbox via pierced DOM');
				return;
			}
			const widget = findTurnstileNodeInDOM(root);
			if (widget) {
				const box = await dbg.sendCommand('DOM.getBoxModel', { nodeId: widget }).catch(() => null);
				const q = box?.model?.content;
				if (q && q.length >= 6) {
					const w = q[2] - q[0];
					const h = q[5] - q[1];
					if (w >= 40 && h >= 20) {
						const x = q[0] + Math.min(28, w * 0.15);
						const y = q[1] + h / 2;
						await clickAt(x, y);
						lastTick = Date.now();
						noteSiteCheck(`auto-solve: clicked Turnstile widget at (${Math.round(x)}, ${Math.round(y)})`);
					}
				}
			}
		} catch {}
		} finally { busy = false; }
	}, 700);

	return () => {
		running = false;
		clearInterval(interval);
		try { dbg.removeListener('message', onMessage); } catch {};
	};
}

function readSitePageOnce(url, autoSolve) {
	return new Promise((resolve) => {
		let win = null;
		let status = 0;
		let finished = false;
		let cleanupSolver = null;
		let waitedForCheck = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (cleanupSolver) cleanupSolver();
			try {
				if (win && !win.isDestroyed()) win.destroy();
			} catch {}
			let where = url;
			try {
				where = new URL(url).host + new URL(url).pathname;
			} catch {}
			noteSiteCheck(`page ${where} -> ${result.status}${result.challenged ? ' (check)' : ''}${result.error ? ' ' + result.error : ''}`);
			resolve(result);
		};
		const timer = setTimeout(() => finish({ status: 0, body: '', challenged: false, error: 'timeout' }), autoSolve ? 45000 : 25000);
		try {
			win = new BrowserWindow({
				show: false,
				width: 500, height: 400,
				webPreferences: { partition: 'persist:sitecheck', contextIsolation: true, nodeIntegration: false, images: autoSolve, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.webContents.on('did-navigate', (_event, _url, code) => {
				status = code || status;
			});
			win.webContents.once('did-fail-load', (_event, code, description) => {
				if (code !== -3) finish({ status: 0, body: '', challenged: false, error: description });
			});

			if (autoSolve) {
				try { win.webContents.debugger.attach('1.3'); } catch {}
				cleanupSolver = cfSetupCDPSolver(win.webContents);
			}

			win.webContents.on('did-finish-load', async () => {
				if (finished) return;
				try {
					const title = win.webContents.getTitle();
					const body = await win.webContents.executeJavaScript('document.documentElement.outerHTML');
					// (Not "challenge-platform" alone: the site's own pages can load a Cloudflare script by that name.)
					const challenged = /Just a moment|Attention Required|Verify you are human/i.test(title) || /_cf_chl_opt|cf-chl-/i.test(String(body).slice(0, 20000));

					if (challenged && autoSolve) {
						noteSiteCheck('page ' + (new URL(url).host) + ': challenge detected, CDP solver active');
						return;
					}

					// "Just a moment…" to a browser Cloudflare already trusts usually goes by itself in a few
					// seconds (its own script, then the page loads again): waited for, as a person would,
					// instead of calling the first frame a refusal. Nothing is clicked.
					if (challenged && !waitedForCheck) {
						waitedForCheck = true;
						setTimeout(() => {
							if (!finished) finish({ status: 403, body: '', challenged: true });
						}, 8000);
						return;
					}
					if (challenged && !finished) return;

					const text = /^\s*[[{]/.test(await win.webContents.executeJavaScript('document.body ? document.body.innerText : ""'))
						? await win.webContents.executeJavaScript('document.body.innerText')
						: body;
					finish({ status: challenged ? 403 : status || 200, body: text, challenged });
				} catch (e) {
					finish({ status: 0, body: '', challenged: false, error: e?.message || String(e) });
				}
			});
			win.loadURL(url).catch(() => {});
		} catch (e) {
			finish({ status: 0, body: '', challenged: false, error: e?.message || String(e) });
		}
	});
}

function readSitePage(url, autoSolve, urgent) {
	autoSolve = Boolean(autoSolve);
	urgent = Boolean(urgent) || (sitePageHurried.get(url) ?? 0) > Date.now();
	// The same page asked again while it waits: one read, moved to the front.
	const at = sitePageWaiting.findIndex((item) => item.url === url && item.autoSolve === autoSolve);
	if (at >= 0) {
		const [again] = sitePageWaiting.splice(at, 1);
		again.urgent = again.urgent || urgent;
		sitePageWaiting.push(again);
		return again.answer;
	}
	let answered;
	const answer = new Promise((resolve) => { answered = resolve; });
	sitePageWaiting.push({ url, autoSolve, urgent, answer, answered, since: Date.now() });
	readWaitingSitePages();
	return answer;
}

async function readWaitingSitePages() {
	if (sitePageBusy) return;
	sitePageBusy = true;
	try {
		while (sitePageWaiting.length) {
			const wait = sitePageLast + SITE_PAGE_GAP - Date.now();
			if (wait > 0) await new Promise((r) => setTimeout(r, wait));
			// A read kept waiting a minute behind newer ones (a card hovered long ago) gives up, as
			// "busy", not as a refusal: the server's own 90 s limit would have counted it as one.
			for (let i = sitePageWaiting.length - 1; i >= 0; i--) {
				if (Date.now() - sitePageWaiting[i].since < 60_000) continue;
				const [old] = sitePageWaiting.splice(i, 1);
				old.answered({ status: 0, body: '', challenged: false, error: 'busy' });
			}
			if (!sitePageWaiting.length) break;
			// Taken after the wait, so a page asked for meanwhile can go first: the newest urgent
			// one, else the newest.
			let pick = sitePageWaiting.length - 1;
			for (let i = sitePageWaiting.length - 1; i >= 0; i--) {
				if (sitePageWaiting[i].urgent) { pick = i; break; }
			}
			const [item] = sitePageWaiting.splice(pick, 1);
			try {
				item.answered(await readSitePageOnce(item.url, item.autoSolve));
			} catch (e) {
				item.answered({ status: 0, body: '', challenged: false, error: e?.message || String(e) });
			} finally {
				sitePageLast = Date.now();
			}
		}
	} finally {
		sitePageBusy = false;
	}
}

/**
 * Proactively solves a site's Cloudflare check: loads the page in a hidden window,
 * auto-clicks any Turnstile, and waits for `cf_clearance` to appear. The session keeps
 * the clearance, so every `readSitePage` afterwards passes. One at a time per site.
 */
const autoSolves = new Map();

function autoSolveSiteCheck(name, url) {
	const already = autoSolves.get(name);
	if (already) return already;
	const work = new Promise(async (resolve) => {
		noteSiteCheck(`${name}: auto-solve starting (${new URL(url).host})`);
		const sources = siteCheckSession();
		const host = new URL(url).hostname;
		const hasClearance = async () => {
			const cookies = await sources.cookies.get({ name: 'cf_clearance' }).catch(() => []);
			const now = Date.now() / 1000;
			return cookies.some(c =>
				(host === c.domain.replace(/^\./, '') || host.endsWith(c.domain.startsWith('.') ? c.domain : '.' + c.domain)) &&
				(!c.expirationDate || c.expirationDate > now)
			);
		};
		const clearStaleClearance = async () => {
			const cookies = await sources.cookies.get({ name: 'cf_clearance' }).catch(() => []);
			for (const c of cookies) {
				if (host === c.domain.replace(/^\./, '') || host.endsWith(c.domain.startsWith('.') ? c.domain : '.' + c.domain)) {
					await sources.cookies.remove(`https://${host}${c.path || '/'}`, c.name).catch(() => {});
				}
			}
		};
		// Solve directly on the proof URL (e.g. /search?keyword=shrek) when available,
		// because Showbox's home page often passes with a stale cookie while /search challenges.
		const targetBase = CHECK_PROOF[name] ? new URL(CHECK_PROOF[name], url).href : url;
		const bust = (u) => u + (u.includes('?') ? '&' : '?') + '_=' + Date.now();
		for (let attempt = 1; attempt <= 2; attempt++) {
			if (attempt === 2) {
				noteSiteCheck(`${name}: clearing stale cf_clearance and retrying auto-solve`);
				await clearStaleClearance();
			}
			const result = await readSitePageOnce(bust(targetBase), true);
			if (!result.challenged && !result.error) {
				const cleared = await hasClearance();
				if (cleared) {
					noteSiteCheck(`${name}: auto-solve done, cleared=true (attempt ${attempt})`);
					resolve({ passed: true });
					return;
				}
			}
		}
		noteSiteCheck(`${name}: auto-solve failed (still challenged)`);
		resolve({ passed: false });
	}).finally(() => autoSolves.delete(name));
	autoSolves.set(name, work);
	return work;
}

/**
 * Auto-solve Cloudflare on a specific session partition, like autoSolveSiteCheck but for
 * sessions that aren't sitecheck (MKissa, Rive, etc.). Opens a hidden window on the site's
 * root, attaches the CDP solver + stealth evasions, and waits for cf_clearance.
 * Returns { passed: true } once clearance is set, or { passed: false } on timeout.
 * One at a time per name; asking again while one is in progress joins that one.
 */
const sessionAutoSolves = new Map();

/**
 * Window options for a helper that must work unseen. Windows and Linux park a shown window well
 * off-screen so its page still draws; macOS brings off-screen shown windows on screen (and into
 * the Dock/Mission Control), where a Rive lookup showed its verification page and then the title
 * playing. There it stays a real hidden window (`backgroundThrottling:false` keeps its timers
 * going, and the CDP script tells the site its page is visible).
 */
function unseenWindow(x = -32000, y = -32000) {
	return process.platform === 'darwin' ? { show: false } : { show: true, x, y };
}

function autoSolveSession(name, url, partitionName) {
	const already = sessionAutoSolves.get(name);
	if (already) return already;
	const work = new Promise(async (resolve) => {
		const ses = session.fromPartition(partitionName);
		const host = new URL(url).hostname;
		noteSiteCheck(`${name}: session auto-solve starting (${host})`);

		const hasClearance = async () => {
			const cookies = await ses.cookies.get({ name: 'cf_clearance' }).catch(() => []);
			const now = Date.now() / 1000;
			return cookies.some(c =>
				(host === c.domain.replace(/^\./, '') || host.endsWith(c.domain.startsWith('.') ? c.domain : '.' + c.domain)) &&
				(!c.expirationDate || c.expirationDate > now)
			);
		};

		if (await hasClearance()) {
			// Cloudflare can revoke cf_clearance server-side before it expires locally, and a
			// cookie that still opens the site's home page can fail on a protected page. Verify
			// the exact page we're about to load (a HEAD to the root once said "fine" while the
			// episode page was still serving a challenge).
			try {
				const probe = await ses.fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
				const text = await probe.text().catch(() => '');
				const challenged = probe.headers.get('cf-mitigated') === 'challenge' ||
					((probe.status === 403 || probe.status === 429 || probe.status === 503) &&
						/Just a moment|Attention Required|Verify you are human|_cf_chl_opt|challenge-platform/i.test(text.slice(0, 8000)));
				if (!challenged) {
					if (probe.status < 400) {
						noteSiteCheck(`${name}: session auto-solve skipped, cf_clearance verified (${probe.status})`);
						resolve({ passed: true });
						return;
					}
					// The origin itself is down (520-524): the clearance is not the problem.
					// Let the caller report the host's answer instead of spending the budget re-solving.
					if ([520, 521, 522, 523, 524].includes(probe.status)) {
						noteSiteCheck(`${name}: cf_clearance not challenged; origin answered ${probe.status}`);
						resolve({ passed: true });
						return;
					}
				}
				noteSiteCheck(`${name}: cf_clearance stale (${probe.status}${challenged ? ' challenge' : ''}), clearing and re-solving`);
			} catch (e) {
				noteSiteCheck(`${name}: cf_clearance probe failed (${e?.message || e}), re-solving`);
			}
			const stale = await ses.cookies.get({ name: 'cf_clearance' }).catch(() => []);
			for (const c of stale) {
				const domain = c.domain.replace(/^\./, '');
				await ses.cookies.remove(`https://${domain}${c.path || '/'}`, c.name).catch(() => {});
			}
		}

		let win = null;
		let finished = false;
		let cleanupSolver = null;
		let poll = null;
		const finish = (passed, why) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (poll) clearInterval(poll);
			if (cleanupSolver) cleanupSolver();
			try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
			noteSiteCheck(`${name}: session auto-solve ${passed ? 'done' : `failed (${why || 'timeout'})`}`);
			resolve({ passed });
		};
		const timer = setTimeout(() => finish(false, 'timeout'), 30000);

		try {
			win = new BrowserWindow({
				...unseenWindow(), width: 1280, height: 800,
				webPreferences: { partition: partitionName, contextIsolation: true, nodeIntegration: false, images: true, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.setSkipTaskbar(true);

			try { win.webContents.debugger.attach('1.3'); } catch {}
			cleanupSolver = cfSetupCDPSolver(win.webContents);
			win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: stealthEvasionScript() }).catch(() => {});

			poll = setInterval(async () => {
				if (finished) return;
				try {
					if (win.webContents.isLoading()) return;
					const title = win.webContents.getTitle();
					const challenged = /Just a moment|Attention Required|Verify you are human/i.test(title);
					if (challenged) return;
					if (await hasClearance()) finish(true);
				} catch {}
			}, 1500);

			const bust = url + (url.includes('?') ? '&' : '?') + '_=' + Date.now();
			win.loadURL(bust).catch(() => {});
		} catch (e) {
			finish(false, e.message);
		}
	}).finally(() => sessionAutoSolves.delete(name));
	sessionAutoSolves.set(name, work);
	return work;
}

/*
 * For sites that block direct API navigation but let page-originated fetches through (7Movies):
 * open a normal page on the domain, then `fetch()` the API URL from that page's JavaScript.
 * Own queue, 1.5 s apart, so it never blocks the page-load queue above.
 */
let fetchPageQueue = Promise.resolve();
let fetchPageLast = 0;

function fetchFromSitePageOnce(baseUrl, apiUrl, headers, method, body, autoSolve, binary) {
	return new Promise((resolve) => {
		let win = null;
		let finished = false;
		let cleanupSolver = null;
		let loadCount = 0;
		let fetchStarted = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (cleanupSolver) cleanupSolver();
			try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
			let where = apiUrl;
			try { where = new URL(apiUrl).host + new URL(apiUrl).pathname; } catch {}
			noteSiteCheck(`page-fetch ${where} -> ${result.status}${result.challenged ? ' (check)' : ''}${result.error ? ' ' + result.error : ''}`);
			resolve(result);
		};
		const timer = setTimeout(() => finish({ status: 0, body: '', challenged: false, error: 'timeout' }), autoSolve ? 45000 : 30000);
		// Toonkotsu's page sets its tkv cookie in its own script and reloads once before the real page
		// is there: let that load settle before fetching from the page (the first load has no marker).
		let settleHost = '';
		try { settleHost = new URL(baseUrl).hostname.toLowerCase(); } catch {}
		const settles = autoSolve && (settleHost === 'toonkotsu.com' || settleHost.endsWith('.toonkotsu.com'));
		const runFetch = async () => {
			if (finished || !win || win.isDestroyed()) return;
			try {
				// Page loaded: fetch the API URL from within it.
				const fetchOpts = { headers: headers || {} };
				if (method) fetchOpts.method = method;
				if (body != null) fetchOpts.body = body;
				const js = binary
					? `fetch(${JSON.stringify(apiUrl)}, ${JSON.stringify(fetchOpts)}).then(async r => { const b = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return JSON.stringify({ s: r.status, b: btoa(s), ct: r.headers.get('content-type') || '', h: Object.fromEntries(r.headers) }); }).catch(e => JSON.stringify({ s: 0, b: '', e: e.message }))`
					: `fetch(${JSON.stringify(apiUrl)}, ${JSON.stringify(fetchOpts)})` +
						`.then(async r => JSON.stringify({ s: r.status, b: await r.text(), h: Object.fromEntries(r.headers) }))` +
						`.catch(e => JSON.stringify({ s: 0, b: '', e: e.message }))`;
				const raw = await win.webContents.executeJavaScript(js);
				const answer = JSON.parse(raw || '{}');
				finish({ status: answer.s || 0, body: answer.b || '', challenged: false, error: answer.e, ...(answer.ct ? { contentType: answer.ct } : {}), ...(answer.h && typeof answer.h === 'object' ? { headers: answer.h } : {}) });
			} catch (e) {
				finish({ status: 0, body: '', challenged: false, error: e?.message || String(e) });
			}
		};
		try {
			win = new BrowserWindow({
				show: false,
				width: 500, height: 400,
				webPreferences: { partition: 'persist:sitecheck', contextIsolation: true, nodeIntegration: false, images: Boolean(autoSolve), backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.webContents.once('did-fail-load', (_event, code, description) => {
				if (code !== -3) finish({ status: 0, body: '', challenged: false, error: description });
			});

			if (autoSolve) {
				try { win.webContents.debugger.attach('1.3'); } catch {}
				cleanupSolver = cfSetupCDPSolver(win.webContents);
			}

			win.webContents.on('did-finish-load', async () => {
				if (finished || fetchStarted) return;
				const load = ++loadCount;
				try {
					const title = win.webContents.getTitle();
					const pageHtml = autoSolve ? await win.webContents.executeJavaScript('document.documentElement.outerHTML').catch(() => '') : '';
					// A site's own JS gate page (Toonkotsu's tkv cookie page) reloads itself: wait for that load.
					if (autoSolve && /tkv-try|document\.cookie\s*=\s*["']tkv=1/i.test(String(pageHtml))) {
						noteSiteCheck('page-fetch ' + (new URL(baseUrl).host) + ': cookie gate reloading');
						return;
					}
					// (Not "challenge-platform": normal sites load a Cloudflare script by that name too.)
					const challenged = /Just a moment|Attention Required|Verify you are human/i.test(title) || (autoSolve && /_cf_chl_opt|cf-chl-/i.test(String(pageHtml).slice(0, 5000)));

					if (challenged) {
						if (!autoSolve) {
							finish({ status: 403, body: '', challenged: true });
							return;
						}
						noteSiteCheck('page-fetch ' + (new URL(baseUrl).host) + ': challenge detected, CDP solver active');
						return;
					}

					if (settles) {
						setTimeout(() => {
							if (finished || fetchStarted || load !== loadCount) return;
							if (win.webContents.isLoading()) return; // the reload's own load event will fetch
							fetchStarted = true;
							void runFetch();
						}, 400);
						return;
					}
					fetchStarted = true;
					await runFetch();
				} catch (e) {
					finish({ status: 0, body: '', challenged: false, error: e?.message || String(e) });
				}
			});
			win.loadURL(baseUrl).catch(() => {});
		} catch (e) {
			finish({ status: 0, body: '', challenged: false, error: e?.message || String(e) });
		}
	});
}

function fetchFromSitePage(baseUrl, apiUrl, headers, method, body, autoSolve, binary) {
	const run = async () => {
		const wait = fetchPageLast + 1500 - Date.now();
		if (wait > 0) await new Promise((r) => setTimeout(r, wait));
		try {
			return await fetchFromSitePageOnce(baseUrl, apiUrl, headers, method, body, autoSolve, binary);
		} finally {
			fetchPageLast = Date.now();
		}
	};
	const next = fetchPageQueue.then(run, run);
	fetchPageQueue = next.then(() => {}, () => {});
	return next;
}

/** A page each site's pass is proved on before the window says it's passed (passSiteCheck). */
const CHECK_PROOF = { Showbox: '/search?keyword=shrek' };

/** One window per site at a time; asking again while it's open waits for that one. */
const siteChecks = new Map();
let interactiveRiveId;

/**
 * Open the site's own verification page and confirm access in the session its lookups use.
 * Closing the window or waiting five minutes ends the check.
 */
function passSiteCheck(name, url) {
	const rive = name === 'Rive';
	if (rive) {
		if (new URL(url).origin !== 'https://rivestream.st') return Promise.resolve({ passed: false });
		riveSession();
	}
	const already = siteChecks.get(name);
	if (already) return already.url === url ? already.work : Promise.resolve({ passed: false });
	const work = new Promise((resolve) => {
		const host = new URL(url).hostname;
		// Never the copy the browser kept: with an old pass cookie in the session, the kept home page
		// showed without Cloudflare being asked at all.
		const fresh = () => url + (url.includes('?') ? '&' : '?') + '_=' + Date.now();
		const noCache = { extraHeaders: 'pragma: no-cache\ncache-control: no-cache\n' };
		const win = new BrowserWindow({
			width: 900,
			height: 720,
			title: `${name} · security check`,
			autoHideMenuBar: true,
			webPreferences: { partition: rive ? 'persist:rive' : 'persist:sitecheck', contextIsolation: true, nodeIntegration: false }
		});
		let riveLoaded = false;
		if (rive) {
			const expected = new URL(url);
			interactiveRiveId = win.webContents.id;
			const restrict = (event, target) => {
				if (new URL(target).origin !== expected.origin) event.preventDefault();
			};
			win.webContents.on('will-navigate', restrict);
			win.webContents.on('will-redirect', (event, target, _inPlace, isMainFrame) => {
				if (isMainFrame) restrict(event, target);
			});
			win.webContents.on('did-navigate', (_event, target, status) => {
				const loaded = new URL(target);
				const samePage = loaded.origin === expected.origin && loaded.pathname === expected.pathname &&
					[...expected.searchParams].every(([key, value]) => loaded.searchParams.get(key) === value);
				riveLoaded = samePage && status >= 200 && status < 300;
				if (status === 522) finish(false, 'host timed out (522)');
			});
		}
		win.webContents.setAudioMuted(true);
		win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		// The site's own title would hide which site and why.
		win.on('page-title-updated', (event) => event.preventDefault());
		let finished = false;
		let confirming = false;
		let refusedReads = 0;
		const finish = (passed, why) => {
			if (finished) return;
			finished = true;
			clearInterval(poll);
			clearTimeout(limit);
			if (rive) interactiveRiveId = undefined;
			noteSiteCheck(`${name}: ${passed ? 'passed' : `not passed (${why || 'closed or timed out'})`}`);
			if (!win.isDestroyed()) win.destroy();
			resolve({ passed, reason: rive && why === 'host timed out (522)' ? why : undefined });
		};
		/*
		 * Passed only when the window shows the site itself (loaded, and not Cloudflare's page) AND a
		 * page read the way lookups read them (readSitePage) isn't given the check. It used to finish
		 * on its first look, 1.5 s in, whenever any old pass cookie existed and the title didn't say
		 * "Just a moment" yet (it hadn't loaded): the window closed before the check could be done,
		 * the next lookup got the check, and Pass asked again forever (the owner, 2026-12-03).
		 */
		const poll = setInterval(async () => {
			if (finished || confirming) return;
			if (win.isDestroyed()) return finish(false);
			try {
				if (win.webContents.isLoading()) return;
				const page = await win.webContents.executeJavaScript(
					'JSON.stringify({ title: document.title, html: document.documentElement.outerHTML.slice(0, 20000), host: location.hostname })'
				);
				const { title, html, host: at } = JSON.parse(page);
				// (Not "challenge-platform": the site's own pages load a Cloudflare script by that name too.)
				const check = /Just a moment|Attention Required|Verify you are human/i.test(title) || /_cf_chl_opt|cf-chl-/i.test(html);
				if (check || !at.endsWith(host.replace(/^www\./, '')) || html.length < 2000) return;
				// Rive verifies the actual watch page in its visible window. Its next lookup retries playback.
				if (rive) {
					if (riveLoaded && at === host) finish(true);
					return;
				}
				confirming = true;
				// Read like a lookup reads, on the page lookups ask for most (in the owner's log the home
				// page passed while the search page straight after got the check).
				const proof = CHECK_PROOF[name] ? new URL(CHECK_PROOF[name] + '&_=' + Date.now(), url).href : fresh();
				const read = await readSitePage(proof, false, true);
				if (finished) return;
				if (read.status && !read.challenged) return finish(true);
				refusedReads += 1;
				noteSiteCheck(`${name}: window shows the site, but a page read still got ${read.challenged ? 'the check' : read.error || read.status} (${refusedReads})`);
				if (refusedReads >= 3) return finish(false, 'the window passes but page reads are still checked');
				// Asked again in the window, so the person sees the check if there is one.
				win.loadURL(fresh(), noCache).catch(() => {});
			} catch {
				// The page was between loads; looked at again next time.
			} finally {
				confirming = false;
			}
		}, 1500);
		const limit = setTimeout(() => finish(false), 5 * 60 * 1000);
		win.on('closed', () => finish(false));
		noteSiteCheck(`${name}: check window opened (${host})`);
		// Rive should see the same episode URL as the automatic check and browser link.
		win.loadURL(rive ? url : fresh(), rive ? {} : noCache).catch(() => {});
	}).finally(() => siteChecks.delete(name));
	siteChecks.set(name, { url, work });
	return work;
}

/* ------------------------------------------------- movy.sx: its own page finds the video */

/**
 * movy.sx's lookups only answer its own page (a fresh code each time, scrambled answers), so
 * Catalog opens that page out of sight and notes the video playlist its player asks for, then
 * closes it — nothing of movy's is copied or undone. Its own addresses (movy.sx, its lookup
 * service) load as normal; from anywhere else only plain requests go through (the video's
 * playlist), never scripts, frames or pictures, which is all its ads are. Pop-ups are refused,
 * it can't leave its own site, and it asks for no permissions.
 * Two at once at most (two TVs starting different things); the rest wait their turn.
 */
const MOVY_OWN = /(^|\.)(movy\.(?:sx|sc)|wecollege\.net)$/;
const MOVY_AT_ONCE = 10;
/** Its servers that only have dubbed copies (the last five in its menu). */
const MOVY_DUBS = new Set(['munich', 'berlin', 'paris', 'delhi', 'cancun']);
/** Its dub servers by language: a profile with an audio language set asks only these (audioLanguage.ts). */
const MOVY_DUB_SERVERS = { de: ['munich', 'berlin'], fr: ['paris'], hi: ['delhi'], es: ['cancun'] };
let movySessionReady = false;
/** Pages still going through its other servers, after the first one answered (lookAtTheRest): two at most. */
let movyLooking = 0;
let movyRunning = 0;
const movyWaiting = [];

function movySession() {
	const movy = session.fromPartition('persist:movy');
	if (movySessionReady) return movy;
	movySessionReady = true;
	movy.webRequest.onBeforeRequest((details, callback) => {
		let host = '';
		try {
			host = new URL(details.url).hostname;
		} catch {}
		const own = MOVY_OWN.test(host) || /^(data|blob):/.test(details.url);
		// Its player now fetches its playlist with fetch() (resourceType `fetch`), not XHR:
		// allowing only XHR left Movy's page playing in a normal browser while Catalog's hidden
		// copy silently timed out after 24 s (Frieren, 2026-12-16). Keep fetching/streams from
		// its servers and its own page; pictures, fonts and stylesheets stay away.
		const allowed = ['xhr', 'fetch'].includes(details.resourceType);
		callback({ cancel: !own && !allowed });
	});
	movy.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return movy;
}

/**
 * One lookup: { url } of the video's playlist, or { url: '' } (with why) if none came.
 * `onStop` is handed a function that ends it early (Catalog no longer needs it).
 * `dub` ("es", "fr", "de", "hi"): that language's dubbed copy instead. Its other servers are refused
 * as the page asks them, so its player moves straight on to the dub server(s). `server` ("oakland"): that
 * one's copy, the same way.
 *
 * Its first server to answer isn't always the best: Wildwood's had a copy eight minutes shorter than the
 * film, with the whole one in 1080p on its sixth (a friend's report, 2026-12-13). So with `onServers`, the
 * page stays open after the first answer (which is handed over at once, as before), and the others are
 * picked one after another from its own server menu: about half a second each.
 */
function findOnMovyNow(pageUrl, onStop, dub, server, onServers) {
	const wanted = dub ? new Set(MOVY_DUB_SERVERS[dub] ?? []) : server ? new Set([server]) : null;
	return new Promise((resolve) => {
		let win = null;
		let finished = false;
		/** The server whose answer came last, and which server's each playlist asked for is. */
		let answered = '';
		const playlistOf = new Map();
		/** Handed what the server just picked says, once the first has answered: { server, url }, or { server } for nothing. */
		let told = null;
		const close = () => {
			try {
				if (win && !win.isDestroyed()) win.destroy();
			} catch {}
		};
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (result.url && onServers && !dub && movyLooking < 2) void lookAtTheRest(result).finally(close);
			else {
				close();
				onServers?.([]);
			}
			resolve(result);
		};
		const lookAtTheRest = async (first) => {
			movyLooking++;
			const until = Date.now() + 22000;
			const servers = [{ server: first.server, url: first.url }];
			const run = (code) => win.webContents.executeJavaScript(`(() => {
				const named = (name) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().toLowerCase() === name);
				${code}
			})()`, true);
			try {
				// Only playlists are let in from its video servers: none of the video itself.
				await win.webContents.debugger.sendCommand('Fetch.enable', { patterns: ['XHR', 'Fetch'].map((resourceType) => ({ urlPattern: '*', resourceType, requestStage: 'Response' })) });
				const menu = await run(`
					let box = named(${JSON.stringify(first.server)});
					while (box && box.querySelectorAll('button').length < 8) box = box.parentElement;
					return box ? [...box.querySelectorAll('button')].map((b) => b.textContent.trim().toLowerCase()) : [];
				`);
				for (const name of menu) {
					if (Date.now() > until) break;
					if (!/^[a-z]+$/.test(name) || MOVY_DUBS.has(name) || name === first.server) continue;
					const said = new Promise((done) => {
						const limit = setTimeout(() => done({ server: name }), 3500);
						told = (answer) => {
							if (answer.server !== name) return;
							clearTimeout(limit);
							done(answer);
						};
					});
					await run(`named(${JSON.stringify(name)})?.click();`);
					const answer = await said;
					if (answer.url) servers.push(answer);
				}
			} catch {
				// (Its page changed, or the app is closing: the ones found so far.)
			} finally {
				told = null;
				movyLooking--;
				onServers(servers);
			}
		};
		// Its servers are tried one after another: most working titles appear within 5–21 s;
		// cap at 24 s so missing/niche titles fail fast instead of stalling for 50 s.
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), 24000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			movySession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:movy', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.webContents.on('will-navigate', (event, url) => {
				try {
					if (!MOVY_OWN.test(new URL(url).hostname)) event.preventDefault();
				} catch {
					event.preventDefault();
				}
			});
			// A dead or renamed domain fails at once instead of holding the lookup for the full 24 s.
			win.webContents.on('did-fail-load', (_event, code, _desc, _url, isMain) => {
				if (isMain && code !== -3) finish({ url: '', error: 'load failed' });
			});
			const dbg = win.webContents.debugger;
			dbg.attach('1.3');
			dbg.sendCommand('Network.enable').catch(() => {});
			if (wanted) dbg.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*wecollege.net/*/sources*' }] }).catch(() => {});
			let dubAsked = 0;
			dbg.on('message', (_event, method, params) => {
				// Going through its other servers: their video isn't loaded, only playlists (lookAtTheRest).
				if (method === 'Fetch.requestPaused' && (params.responseStatusCode !== undefined || params.responseErrorReason)) {
					let host = '';
					try {
						host = new URL(params.request.url).hostname;
					} catch {}
					const type = params.responseHeaders?.find((header) => header.name.toLowerCase() === 'content-type')?.value ?? '';
					const through = MOVY_OWN.test(host) || /mpegurl|dash\+xml/i.test(type);
					dbg.sendCommand(through ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: params.requestId, ...(through ? {} : { errorReason: 'Aborted' }) }).catch(() => {});
					return;
				}
				// A dub: only its own server(s) are let through; the rest fail at once.
				if (method === 'Fetch.requestPaused') {
					const server = params.request.url.match(/wecollege\.net\/([a-z]+)\/sources/)?.[1];
					if (server && wanted.has(server)) {
						dubAsked += 1;
						// Asked and nothing came within 20 s: not there in that language (or no longer on that server).
						setTimeout(() => finish({ url: '', error: 'none' }), dub ? 20000 : 8000);
						dbg.sendCommand('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
					} else dbg.sendCommand('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Failed' }).catch(() => {});
					return;
				}
				// Its servers are tried in its menu's order, and the last five only have dubs (Munich
				// and Berlin German, Paris French, Delhi Hindi, Cancun Spanish): once it asks them,
				// none of the original-audio ones had it. A "no" in ~28 s rather than waiting out all
				// 18 (~50 s, the last answering "OK" with nothing in it) — and never a dub.
				if (method === 'Network.requestWillBeSent') {
					const server = params.request.url.match(/wecollege\.net\/([a-z]+)\/sources/)?.[1];
					if (!wanted && server && MOVY_DUBS.has(server)) finish({ url: '', error: 'none' });
					if (!server) playlistOf.set(params.requestId, answered);
					return;
				}
				if (method !== 'Network.responseReceived') return;
				const { url, status, mimeType } = params.response;
				const from = url.match(/wecollege\.net\/([a-z]+)\/sources/)?.[1];
				if (from) {
					if (status === 200) answered = from;
					else {
						// The one server asked for hasn't got it.
						if (!dub && wanted?.has(from)) finish({ url: '', error: 'none' });
						told?.({ server: from });
					}
					return;
				}
				let host = '';
				try {
					host = new URL(url).hostname;
				} catch {}
				// Movy's own page now picks between HLS and DASH (Frieren's Nashville server is
				// VP9/Opus WebM DASH, 2026-12-16). Accept its MPD the same way as a playlist.
				if (status !== 200 || !/mpegurl|dash\+xml/i.test(mimeType) || MOVY_OWN.test(host)) return;
				const server = playlistOf.get(params.requestId) || answered;
				if (finished) told?.({ server, url });
				else finish({ url, server });
			});
			win.loadURL(pageUrl).catch(() => {});
		} catch (e) {
			finish({ url: '', error: e.message });
		}
	});
}

/* ------------------------------------------------- Vidfast: its own page finds the video */

/**
 * vidfast.vc, like movy.sx, only hands its video link to its own page (its player works it out
 * in the page). So the page is opened out of sight, muted, and the first video playlist it asks
 * for from another server is noted; then it closes. Pictures, fonts, styles and other sites'
 * frames (its adverts) aren't loaded; pop-ups are refused and it can't leave its own site.
 * Measured 2026-11-04: Fight Club and Breaking Bad S1E1, the playlist in about 3 s, 1080p.
 */
const VIDFAST_OWN = /(^|\.)vidfast\.vc$/;
let vidfastSessionReady = false;
/** Each lookup's window (by webContents id) and what it does with a response. */
const vidfastWatchers = new Map();

function vidfastSession() {
	const vidfast = session.fromPartition('persist:vidfast');
	if (vidfastSessionReady) return vidfast;
	vidfastSessionReady = true;
	vidfast.setUserAgent(vidfast.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, ''));
	vidfast.webRequest.onBeforeRequest((details, callback) => {
		let host = '';
		try {
			host = new URL(details.url).hostname;
		} catch {}
		const own = VIDFAST_OWN.test(host);
		const skip = ['image', 'font', 'stylesheet', 'media'].includes(details.resourceType) || (details.resourceType === 'subFrame' && !own);
		callback({ cancel: skip });
	});
	vidfast.webRequest.onHeadersReceived((details, callback) => {
		callback({});
		vidfastWatchers.get(details.webContentsId)?.(details);
	});
	vidfast.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return vidfast;
}

function findOnVidfastNow(pageUrl, onStop) {
	return new Promise((resolve) => {
		let win = null;
		let finished = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			try {
				if (win && !win.isDestroyed()) {
					vidfastWatchers.delete(win.webContents.id);
					win.destroy();
				}
			} catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), 18000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			vidfastSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:vidfast', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.webContents.on('will-navigate', (event, url) => {
				try {
					if (!VIDFAST_OWN.test(new URL(url).hostname)) event.preventDefault();
				} catch {
					event.preventDefault();
				}
			});
			// Its page stops asking for video while a debugger is attached, so the session's responses are read instead.
			const observe = require('./vidfastEvidence.cjs')(pageUrl);
			const id = win.webContents.id;
			vidfastWatchers.set(id, (details) => {
				if (details.resourceType === 'mainFrame' && details.url === pageUrl && details.statusCode >= 400) {
					finish({ url: '', error: `Vidfast returned HTTP ${details.statusCode}` });
					return;
				}
				const type = Object.entries(details.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1]?.[0] ?? '';
				const url = observe(win.webContents.getURL(), String(id), { url: details.url, status: details.statusCode, mimeType: String(type) });
				if (url) finish({ url });
			});
			win.loadURL(pageUrl).catch(() => {});
		} catch (e) {
			finish({ url: '', error: e.message });
		}
	});
}

/* ------------------------------------------------- Rive (rivestream.st): tries servers in order, plays first working one */

const RIVE_OWN = /(^|\.)(rivestream\.(st|app|pro|cz)|mothership\.rivestream\.st)$/;
const RIVE_BLOCKED_HOSTS = /(^|\.)(gstatic\.com|rezesubs\.com|google-analytics\.com|googletagmanager\.com|doubleclick\.net|googlesyndication\.com|cloudflareinsights\.com|sentry\.io|image\.tmdb\.org)$/;
let riveSessionReady = false;
/* ------------------------------------------------- Vixsrc: its own page finds the video */

const VIXSRC_OWN = /(^|\.)vixsrc\.to$/;
let vixsrcSessionReady = false;
const vixsrcWatchers = new Map();

function vixsrcSession() {
	const vixsrc = session.fromPartition('persist:vixsrc');
	if (vixsrcSessionReady) return vixsrc;
	vixsrcSessionReady = true;
	vixsrc.setUserAgent(vixsrc.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, ''));
	vixsrc.webRequest.onBeforeRequest((details, callback) => {
		let host = '';
		try {
			host = new URL(details.url).hostname;
		} catch {}
		const own = VIXSRC_OWN.test(host);
		const skip = ['image', 'font', 'stylesheet', 'media', 'ping', 'cspReport'].includes(details.resourceType) || (details.resourceType === 'subFrame' && !own);
		callback({ cancel: skip });
	});
	vixsrc.webRequest.onHeadersReceived((details, callback) => {
		callback({});
		vixsrcWatchers.get(details.webContentsId)?.(details);
	});
	vixsrc.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return vixsrc;
}

function findOnVixsrcNow(pageUrl, onStop) {
	return new Promise((resolve) => {
		let win = null;
		let wcId = null;
		let finished = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (wcId !== null) vixsrcWatchers.delete(wcId);
			try {
				if (win && !win.isDestroyed()) win.destroy();
			} catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), 10000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			vixsrcSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:vixsrc', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.webContents.on('will-navigate', (event, target) => {
				try {
					if (!VIXSRC_OWN.test(new URL(target).hostname)) event.preventDefault();
				} catch {
					event.preventDefault();
				}
			});
			wcId = win.webContents.id;
			vixsrcWatchers.set(wcId, (details) => {
				if (details.resourceType === 'mainFrame' && details.url === pageUrl && details.statusCode >= 400) {
					finish({ url: '', error: `Vixsrc returned HTTP ${details.statusCode}` });
					return;
				}
				if (details.statusCode !== 200) return;
				const ct = (
					Object.entries(details.responseHeaders || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] || ''
				).toLowerCase();
				if (ct.includes('mpegurl') || ct.includes('m3u8') || /\/playlist\/\d+/i.test(details.url)) {
					finish({ url: details.url });
				}
			});
			win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
				if (isMain && code !== -3) finish({ url: '', error: desc || `load failed (${code})` });
			});
			win.on('closed', () => finish({ url: '', error: 'closed' }));
			win.loadURL(pageUrl).catch((err) => finish({ url: '', error: String(err?.message || err) }));
		} catch (err) {
			finish({ url: '', error: String(err?.message || err) });
		}
	});
}

let hydrahdSessionReady = false;
const hydrahdWatchers = new Map();

function hydrahdSession() {
	const hydrahd = session.fromPartition('persist:hydrahd');
	if (hydrahdSessionReady) return hydrahd;
	hydrahdSessionReady = true;
	hydrahd.setUserAgent(hydrahd.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, ''));
	hydrahd.webRequest.onBeforeSendHeaders((details, callback) => {
		if (details.resourceType === 'mainFrame') {
			callback({ requestHeaders: { ...details.requestHeaders, Referer: 'https://hydrahd.app/', Origin: 'https://hydrahd.app' } });
			return;
		}
		callback({});
	});
	hydrahd.webRequest.onBeforeRequest((details, callback) => {
		const skip = ['image', 'font', 'stylesheet', 'ping', 'cspReport'].includes(details.resourceType);
		callback({ cancel: skip });
	});
	hydrahd.webRequest.onHeadersReceived((details, callback) => {
		callback({});
		hydrahdWatchers.get(details.webContentsId)?.(details);
	});
	hydrahd.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return hydrahd;
}

function findOnHydrahdNow(pageUrl, onStop, onPlaylist) {
	return new Promise((resolve) => {
		let win = null;
		let wcId = null;
		let finished = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (wcId !== null) hydrahdWatchers.delete(wcId);
			try {
				if (win && !win.isDestroyed()) win.destroy();
			} catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), pageUrl.startsWith('https://www.1src.org/') ? 15000 : 8000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			hydrahdSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:hydrahd', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			wcId = win.webContents.id;
			const plainLists = ['airflix1.com', 'ythd.org'].includes(new URL(pageUrl).hostname);
			hydrahdWatchers.set(wcId, (details) => {
				if (details.resourceType === 'mainFrame' && details.statusCode >= 400) {
					return finish({ url: '', error: 'load failed' });
				}
				if (details.statusCode !== 200) return;
				const ct = (
					Object.entries(details.responseHeaders || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] || ''
				).toLowerCase();
				if (ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8/i.test(details.url)) {
					// Keep listening while the relay validates, including on backup players.
					if (onPlaylist) onPlaylist(details.url);
					else finish({ url: details.url });
				} else if (plainLists && details.resourceType === 'xhr' && ct.startsWith('text/plain') && details.method === 'GET') {
					// These players return ordinary text before their HLS lists, all with the same type.
					// Keep listening until the relay confirms an actual playlist.
					onPlaylist?.(details.url);
				}
			});
			win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
				if (isMain && code !== -3) finish({ url: '', error: desc || `load failed (${code})` });
			});
			win.on('closed', () => finish({ url: '', error: 'closed' }));
			win.loadURL(pageUrl, { httpReferrer: 'https://hydrahd.app/' }).catch((err) => finish({ url: '', error: String(err?.message || err) }));
		} catch (err) {
			finish({ url: '', error: String(err?.message || err) });
		}
	});
}

/* ------------------------------------------------ FlixCloud (Fanyme's player) */

let flixcloudSessionReady = false;
const flixcloudWatchers = new Map();

function flixcloudSession() {
	const ses = session.fromPartition('persist:flixcloud');
	if (flixcloudSessionReady) return ses;
	flixcloudSessionReady = true;
	ses.setUserAgent(ses.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, ''));
	ses.webRequest.onBeforeSendHeaders((details, callback) => {
		if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
			callback({ requestHeaders: { ...details.requestHeaders, Referer: 'https://fanyme.net/', Origin: 'https://fanyme.net' } });
			return;
		}
		callback({});
	});
	ses.webRequest.onBeforeRequest((details, callback) => {
		const skip = ['image', 'font', 'stylesheet', 'ping', 'cspReport'].includes(details.resourceType);
		callback({ cancel: skip });
	});
	ses.webRequest.onHeadersReceived((details, callback) => {
		const headers = { ...details.responseHeaders };
		delete headers['content-security-policy'];
		delete headers['Content-Security-Policy'];
		delete headers['content-security-policy-report-only'];
		delete headers['Content-Security-Policy-Report-Only'];
		delete headers['x-frame-options'];
		delete headers['X-Frame-Options'];
		callback({ responseHeaders: headers });
		flixcloudWatchers.get(details.webContentsId)?.(details);
	});
	ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return ses;
}

/*
 * FlixCloud serves its embed only when it is inside a frame. Loaded as the top-level page it
 * answers 404 ("This file could not be found"), which is what Catalog used to do. Serve a tiny
 * loopback page that frames it, the same way Fanyme's episode page does. A data: URL breaks
 * localStorage/hydration, so it needs a real (http) origin.
 */
let flixcloudFramePort = null;
function flixcloudFrameServer() {
	if (flixcloudFramePort) return flixcloudFramePort;
	flixcloudFramePort = new Promise((resolve, reject) => {
		const server = http.createServer((req, res) => {
			try {
				const asked = new URL(req.url || '/', 'http://127.0.0.1');
				const target = asked.searchParams.get('u') || '';
				const parsed = new URL(target);
				if (asked.pathname !== '/flixcloud' || parsed.protocol !== 'https:' || !/(^|\.)flixcloud\.cc$/i.test(parsed.hostname) || !parsed.pathname.startsWith('/e/')) {
					res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
					res.end('Bad embed');
					return;
				}
				const escaped = target.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
				const page = '<!doctype html><html><head><meta charset="utf-8">' +
					'<style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;overflow:hidden;background:#000}</style></head><body>' +
					'<iframe id="player" src="' + escaped + '" sandbox="allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock" ' +
					'allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe></body></html>';
				res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
				res.end(page);
			} catch {
				res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('Bad embed');
			}
		});
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => resolve(server.address().port));
	});
	return flixcloudFramePort;
}

function findOnFlixcloudNow(pageUrl, onStop, onPlaylist) {
	return new Promise((resolve) => {
		let win = null;
		let wcId = null;
		let finished = false;
		let responseCount = 0;
		let offered = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (wcId !== null) flixcloudWatchers.delete(wcId);
			try {
				if (win && !win.isDestroyed()) {
					if (win.webContents.debugger.isAttached()) win.webContents.debugger.detach();
					win.destroy();
				}
			} catch {}
			resolve(result);
		};
		const timer = setTimeout(() => {
			noteSiteCheck(`flixcloud: timeout after 35 s, saw ${responseCount} responses`);
			finish({ url: '', error: 'timeout' });
		}, 35000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			flixcloudSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:flixcloud', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			wcId = win.webContents.id;

			// The page makes its own playlist key (window.__pk) while it starts its player.
			// It is needed to read the base64/XOR-coded master playlist; ask the FlixCloud
			// frame for it rather than guessing.
			const flixFrame = () => {
				try {
					for (const frame of win.webContents.mainFrame.framesInSubtree) {
						if (frame.url.startsWith('https://flixcloud.cc/')) return frame;
					}
				} catch {}
				return null;
			};
			const findKey = async () => {
				const until = Date.now() + 6000;
				while (!finished && Date.now() < until) {
					const frame = flixFrame();
					if (frame) {
						try {
							const key = await frame.executeJavaScript('window.__pk || ""');
							if (typeof key === 'string' && key) return key;
						} catch {}
					}
					await new Promise((r) => setTimeout(r, 100));
				}
				return '';
			};
			const offerMaster = (url) => {
				if (offered || finished || !/master\.m3u8(?:\?|$)/i.test(url)) return;
				offered = true;
				noteSiteCheck(`flixcloud: master playlist seen, waiting for page key: ${url.substring(0, 120)}`);
				findKey().then((key) => {
					if (finished) return;
					noteSiteCheck(`flixcloud: master key ${key ? 'found (' + key.length + ' chars)' : 'not found'}`);
					if (onPlaylist) onPlaylist(url, key || undefined);
					else finish({ url, ...(key ? { key } : {}) });
				}).catch(() => { if (!finished) { if (onPlaylist) onPlaylist(url); else finish({ url }); } });
			};

			flixcloudWatchers.set(wcId, (details) => {
				responseCount++;
				const ct = (
					Object.entries(details.responseHeaders || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] || ''
				).toLowerCase();
				if (!/\.(?:png|jpe?g|webp|gif|woff2?|css)(?:\?|$)/i.test(details.url || '')) {
					noteSiteCheck(`flixcloud-net: ${details.statusCode} ${details.resourceType} ${ct.substring(0, 40)} ${details.url?.substring(0, 120)}`);
				}
				const embed = (details.url || '').startsWith('https://flixcloud.cc/e/') && (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame');
				if (embed && details.statusCode >= 400) {
					noteSiteCheck(`flixcloud: embed ${details.statusCode} — unavailable`);
					return finish({ url: '', error: details.statusCode === 404 ? 'embed not found' : 'load failed' });
				}
				if (details.statusCode !== 200) return;
				if (ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8/i.test(details.url || '')) {
					if (/master\.m3u8(?:\?|$)/i.test(details.url || '')) offerMaster(details.url);
					else noteSiteCheck(`flixcloud: ignoring non-master playlist ${details.url?.substring(0, 120)}`);
				}
			});
			win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
				noteSiteCheck(`flixcloud: did-fail-load code=${code} desc=${desc} url=${url?.substring(0, 120)} isMain=${isMain}`);
				if (isMain && code !== -3 && (url || '').startsWith('https://flixcloud.cc/e/')) finish({ url: '', error: desc || `load failed (${code})` });
			});
			win.on('closed', () => finish({ url: '', error: 'closed' }));

			// CDP Network monitoring sees XHRs in the frame as a backup to the session watcher.
			const dbg = win.webContents.debugger;
			try { dbg.attach('1.3'); } catch {}
			dbg.sendCommand('Network.enable').catch(() => {});
			dbg.on('message', (_e, method, params) => {
				if (finished) return;
				if (method === 'Network.responseReceived') {
					const { url, status, mimeType } = params.response || {};
					if (!/\.(?:png|jpe?g|webp|gif|woff2?|css)(?:\?|$)/i.test(url || '') && method === 'Network.responseReceived') {
						noteSiteCheck(`flixcloud-cdp: ${status} ${params.type} ${(mimeType || '').substring(0, 40)} ${(url || '').substring(0, 120)}`);
					}
					if (status === 200 && ((mimeType || '').includes('mpegurl') || /\.m3u8/i.test(url || ''))) {
						if (/master\.m3u8(?:\?|$)/i.test(url || '')) offerMaster(url);
					}
				}
				if (method === 'Network.requestWillBeSent') {
					const rUrl = params.request?.url || '';
					if (/\.m3u8|mpegurl/i.test(rUrl)) noteSiteCheck(`flixcloud-cdp: request for ${rUrl.substring(0, 120)}`);
				}
			});

			win.webContents.on('did-finish-load', () => {
				if (finished) return;
				noteSiteCheck(`flixcloud: page loaded, url=${win.webContents.getURL().substring(0, 120)}`);
			});
			win.webContents.on('did-navigate', (_e, url, code) => {
				noteSiteCheck(`flixcloud: did-navigate ${code} ${url?.substring(0, 120)}`);
			});

			flixcloudFrameServer().then((port) => {
				if (finished) return;
				win.loadURL(`http://127.0.0.1:${port}/flixcloud?u=${encodeURIComponent(pageUrl)}`).catch((err) => {
					noteSiteCheck(`flixcloud: loadURL failed for ${pageUrl}: ${err?.message || err}`);
					finish({ url: '', error: String(err?.message || err) });
				});
			}).catch((err) => {
				noteSiteCheck(`flixcloud: frame server failed: ${err?.message || err}`);
				finish({ url: '', error: String(err?.message || err) });
			});
		} catch (err) {
			finish({ url: '', error: String(err?.message || err) });
		}
	});
}

let animeEmbedSessionReady = false;
const animeEmbedWatchers = new Map();
const animeEmbedReferers = new Map();
const animeEmbedRequestHeaders = new Map();

function animeEmbedSession() {
	const s = session.fromPartition('persist:animeembed');
	if (animeEmbedSessionReady) return s;
	animeEmbedSessionReady = true;
	s.setUserAgent(s.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, ''));
	s.webRequest.onBeforeSendHeaders((details, callback) => {
		const tracked = animeEmbedRequestHeaders.get(details.webContentsId);
		if (tracked) {
			const keep = {};
			for (const [k, v] of Object.entries(details.requestHeaders || {})) {
				if (/^(referer|origin|user-agent|cookie)$/i.test(k)) keep[k] = v;
			}
			tracked.set(details.url, keep);
		}
		const ref = animeEmbedReferers.get(details.webContentsId);
		if (ref && (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame')) {
			const headers = { ...details.requestHeaders, Referer: ref };
			try {
				headers.Origin = new URL(ref).origin;
			} catch {}
			callback({ requestHeaders: headers });
			return;
		}
		callback({});
	});
	s.webRequest.onBeforeRequest((details, callback) => {
		const skip = ['image', 'font', 'stylesheet', 'ping', 'cspReport'].includes(details.resourceType);
		callback({ cancel: skip });
	});
	s.webRequest.onHeadersReceived((details, callback) => {
		callback({});
		animeEmbedWatchers.get(details.webContentsId)?.(details);
	});
	s.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return s;
}

/** Whether an m3u8 the embed page asked for is its video, not a WebVTT subtitle playlist (AniPM's sub copy did that). */
async function videoPlaylist(url, fetchWith, headers) {
	const grab = async (address) => {
		// Try with the page's headers and without in parallel: AniPM's CDN needs none, AnimeSuge's asks for its Referer.
		const tries = headers && Object.keys(headers).length ? [headers, {}] : [{}];
		const answers = await Promise.any(tries.map(async (h) => {
			const answer = await fetchWith(address, { headers: h, signal: AbortSignal.timeout(5000) });
			if (!answer.ok) throw new Error(String(answer.status));
			return answer;
		})).catch(() => null);
		return answers || null;
	};
	try {
		let current = url;
		for (let depth = 0; depth < 3; depth++) {
			const answer = await grab(current);
			if (!answer) return false;
			const text = await answer.text();
			if (!/^\s*#EXTM3U/.test(text)) return false;
			const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
			if (text.includes('#EXT-X-STREAM-INF')) {
				const at = lines.findIndex((line) => line.startsWith('#EXT-X-STREAM-INF'));
				const variant = lines.slice(at + 1).find((line) => !line.startsWith('#'));
				if (!variant) return false;
				current = new URL(variant, current).href;
				continue;
			}
			const segment = lines.find((line) => !line.startsWith('#'));
			if (!segment) return false;
			const media = await grab(new URL(segment, current).href);
			if (!media) return false;
			const reader = media.body?.getReader();
			let bytes = Buffer.alloc(0);
			if (reader) {
				const { value } = await reader.read().catch(() => ({}));
				if (value) bytes = Buffer.from(value);
				try { await reader.cancel(); } catch {}
			}
			if (!bytes.length) return false;
			const head = bytes.subarray(0, 16).toString('latin1').trimStart();
			if (/^WEBVTT/i.test(head) || /^<!doctype|^<html/i.test(head)) return false;
			// MPEG-TS starts with 0x47; fMP4/MP4 has its box name at byte 4.
			if (bytes[0] === 0x47) return true;
			if (/^(ftyp|styp|moof|moov|sidx|mdat)/.test(bytes.subarray(4, 8).toString('latin1'))) return true;
			// Some servers send another binary container; plain text is a subtitle or an error page.
			return !/^[\x20-\x7e\r\n\t]+$/.test(bytes.subarray(0, 64).toString('latin1'));
		}
	} catch {}
	return false;
}

function findOnAnimeEmbedNow(pageUrl, onStop, referer) {
	return new Promise((resolve) => {
		let win = null;
		let wcId = null;
		let finished = false;
		const checking = new Set();
		const requestHeaders = new Map();
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (wcId !== null) {
				animeEmbedWatchers.delete(wcId);
				animeEmbedReferers.delete(wcId);
				animeEmbedRequestHeaders.delete(wcId);
			}
			try {
				if (win && !win.isDestroyed()) win.destroy();
			} catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), 18000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			const ses = animeEmbedSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:animeembed', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			wcId = win.webContents.id;
			animeEmbedRequestHeaders.set(wcId, requestHeaders);
			if (referer) animeEmbedReferers.set(wcId, referer);
			const fetchWith = typeof fetch === 'function' ? fetch : net.fetch.bind(net);
			animeEmbedWatchers.set(wcId, (details) => {
				const ct = (
					Object.entries(details.responseHeaders || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] || ''
				).toLowerCase();
				if (finished || details.statusCode !== 200) return;
				if (!(ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8(\?|$|#)/i.test(details.url))) return;
				if (checking.has(details.url)) return;
				checking.add(details.url);
				void videoPlaylist(details.url, fetchWith, requestHeaders.get(details.url)).then((good) => {
					if (good) finish({ url: details.url });
				}).catch(() => {}).finally(() => checking.delete(details.url));
			});
			win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
				if (isMain && code !== -3) finish({ url: '', error: desc || `load failed (${code})` });
			});
			win.on('closed', () => finish({ url: '', error: 'closed' }));
			win.loadURL(pageUrl, referer ? { httpReferrer: referer } : undefined).catch((err) => finish({ url: '', error: String(err?.message || err) }));
		} catch (err) {
			finish({ url: '', error: String(err?.message || err) });
		}
	});
}

function riveSession() {
	const rive = session.fromPartition('persist:rive');
	if (riveSessionReady) return rive;
	riveSessionReady = true;
	rive.webRequest.onBeforeRequest((details, callback) => {
		let host = '';
		try {
			host = new URL(details.url).hostname;
		} catch {}
		const own = RIVE_OWN.test(host);
		// The visible, user-requested window needs the site's styles and verification form.
		if (interactiveRiveId && details.webContentsId === interactiveRiveId) {
			return callback({ cancel: !own && host !== 'challenges.cloudflare.com' });
		}
		const skip =
			['media', 'ping', 'cspReport', 'websocket'].includes(details.resourceType) ||
			(details.resourceType === 'subFrame' && !own && host !== 'challenges.cloudflare.com') ||
			RIVE_BLOCKED_HOSTS.test(host);
		callback({ cancel: skip });
	});
	rive.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	// Its mothership API needs CORS headers for the page's fetch calls.
	rive.webRequest.onHeadersReceived({ urls: ['*://mothership.rivestream.st/*'] }, (details, cb) => {
		const headers = { ...details.responseHeaders };
		for (const k of Object.keys(headers)) {
			if (k.toLowerCase().startsWith('access-control-allow-')) delete headers[k];
		}
		headers['access-control-allow-origin'] = ['*'];
		headers['access-control-allow-headers'] = ['*'];
		headers['access-control-allow-methods'] = ['GET, POST, OPTIONS'];
		cb({ responseHeaders: headers });
	});
	return rive;
}

function createRiveWindow() {
	riveSession();
	const win = new BrowserWindow({
		...unseenWindow(), width: 1280, height: 800,
		webPreferences: { partition: 'persist:rive', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
	});
	win.webContents.setAudioMuted(true);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.setSkipTaskbar(true);
	win.webContents.on('will-navigate', (event, url) => {
		if (url === 'about:blank') return;
		try {
			if (!RIVE_OWN.test(new URL(url).hostname)) event.preventDefault();
		} catch {
			event.preventDefault();
		}
	});
	const dbg = win.webContents.debugger;
	dbg.attach('1.3');
	dbg.sendCommand('Network.enable').catch(() => {});
	return win;
}

let nfbSessionReady = false;
const nfbWatchers = new Map();

function nfbSession() {
	const s = session.fromPartition('persist:nfb');
	if (nfbSessionReady) return s;
	nfbSessionReady = true;
	s.setUserAgent(s.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*catalog\/\S+/i, ''));
	s.webRequest.onBeforeRequest((details, callback) => {
		const skip = ['image', 'font', 'stylesheet', 'ping', 'cspReport'].includes(details.resourceType);
		callback({ cancel: skip });
	});
	s.webRequest.onHeadersReceived((details, callback) => {
		callback({});
		nfbWatchers.get(details.webContentsId)?.(details);
	});
	s.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return s;
}

function findOnNfbNow(pageUrl, onStop) {
	return new Promise((resolve) => {
		let win = null;
		let wcId = null;
		let finished = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (wcId !== null) nfbWatchers.delete(wcId);
			try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), 20000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			nfbSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:nfb', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			wcId = win.webContents.id;
			nfbWatchers.set(wcId, (details) => {
				if (details.statusCode !== 200) return;
				const ct = (
					Object.entries(details.responseHeaders || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] || ''
				).toLowerCase();
				if (ct.includes('mpegurl') || ct.includes('m3u8') || /\.m3u8(\?|$|#)/i.test(details.url)) {
					finish({ url: details.url });
				}
			});
			win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
				if (isMain && code !== -3) finish({ url: '', error: desc || `load failed (${code})` });
			});
			// An error page is still a page: without this it was watched for a playlist for 20 s, in a
			// place other sources' lookups wait for. A film it doesn't have is a 404: no error, just no video.
			win.webContents.on('did-navigate', (_e, _url, status) => {
				if (status >= 400) finish({ url: '', error: status >= 500 ? `its site answered ${status}` : '' });
			});
			win.on('closed', () => finish({ url: '', error: 'closed' }));
			win.loadURL(pageUrl).catch((err) => finish({ url: '', error: String(err?.message || err) }));
		} catch (err) {
			finish({ url: '', error: String(err?.message || err) });
		}
	});
}

function findOnRiveNow(pageUrl, onStop, onPlaylist) {
	return new Promise((resolve) => {
		let win = null;
		let finished = false;
		let onMessage = null;
		const started = Date.now();
		let status = 0;
		let checking = false;
		let retryTimer;
		let retried = false;
		let candidates = 0;
		let stopSolver = null;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			clearTimeout(retryTimer);
			const outcome = result.url ? 'playlist found' : result.error;
			noteSiteCheck(`rive: ${pageUrl} · ${status ? 'HTTP ' + status : 'no page response'} · ${outcome} after ${Date.now() - started} ms`);
			if (stopSolver) stopSolver();
			try {
				if (win && !win.isDestroyed()) {
					if (onMessage) win.webContents.debugger.removeListener('message', onMessage);
					win.destroy();
				}
			} catch {}
			resolve(result);
		};
		// One deadline for the whole lookup, Cloudflare clearance included; callable off at any point.
		const timer = setTimeout(() => finish({ url: '', error: status === 403 ? 'refused' : 'timeout' }), 42000);
		onStop(checked => finish({ url: '', error: checked ? 'playlist verified' : 'cancelled' }));
		void (async () => {
		try {
			// Pass Cloudflare's interstitial on rivestream.st first, like Showbox does.
			// The CDP solver clicks the Turnstile checkbox; once cf_clearance is set in the
			// persist:rive session the watch page loads without a 403.
			const solved = await autoSolveSession('Rive', pageUrl, 'persist:rive');
			noteSiteCheck(`rive: auto-solve passed=${solved.passed} for ${pageUrl}`);
			if (finished) return;
			win = createRiveWindow();
			stopSolver = cfSetupCDPSolver(win.webContents);
			win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: stealthEvasionScript() }).catch(() => {});
			win.webContents.on('did-navigate', (_event, navUrl, code) => {
				status = code;
				if (code === 522) return finish({ url: '', error: 'host timed out (522)' });
				if (code === 429) return finish({ url: '', error: 'rate limited' });
				if (code === 401) return finish({ url: '', error: 'refused' });
				if (code === 403) {
					checking = true;
					noteSiteCheck(`rive: ${pageUrl} · HTTP 403 · waiting for challenge`);
					return;
				}
				checking = false;
				if (code >= 400) finish({ url: '', error: 'load failed' });
			});
			win.webContents.once('render-process-gone', () => finish({ url: '', error: 'load failed' }));

			win.webContents.on('dom-ready', () => {
				clearTimeout(retryTimer);
				if (finished || !win || win.isDestroyed() || win.webContents.isDestroyed?.() || status !== 200 || win.webContents.getURL() !== pageUrl) return;
				win.webContents.executeJavaScript(`(${selectRivePlayback.toString()})()`).catch(() => {});
				// A loaded page can stay on an empty Direct menu for the whole lookup.
				// Give a second page load time to start within the original deadline.
				const delay = Math.min(9000, 14000 - (Date.now() - started));
				if (retried || delay < 4000) return;
				retryTimer = setTimeout(() => {
					if (finished || checking || status !== 200 || candidates || !win || win.isDestroyed() || win.webContents.isDestroyed?.() || win.webContents.getURL() !== pageUrl) return;
					retried = true;
					noteSiteCheck(`rive: ${pageUrl} · no playlist after HTTP 200, reloading once`);
					win.webContents.reload();
				}, delay);
			});

			const offer = url => {
				if (finished) return;
				candidates++;
				if (onPlaylist) onPlaylist(url);
				else finish({ url });
			};

			// Rive's page asks each of its servers in turn (/api/backendfetch?requestID=movieVideoProvider
			// &service=…) and plays the first copy it gets. Since December 2026 some servers answer with
			// a plain MP4 file, and when one of those comes first the page never asks for a playlist,
			// so waiting for one found nothing (Billy Madison: an MP4 on Arcturus, a 1080p playlist on
			// Ridge). Let the relay check candidates while the player tries other servers.
			const providerAnswers = new Set();
			const readAnswer = (requestId) => {
				win.webContents.debugger
					.sendCommand('Network.getResponseBody', { requestId })
					.then(({ body, base64Encoded }) => {
						const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
						const sources = JSON.parse(text)?.data?.sources;
						noteSiteCheck(`rive: provider answer ${sources ? sources.length + ' sources (' + [...new Set(sources.map(s => s.format))].join('/') + ')' : 'no sources'}`);
						if (!Array.isArray(sources)) return;
						for (const source of sources) {
							if (typeof source?.url !== 'string' || !source.url.startsWith('https://')) continue;
							if (source.format === 'hls' || /\.m3u8(\?|$|%3F)|\/m3u8\?url=/i.test(source.url) ||
								source.format === 'mp4' || /\.mp4(\?|$|%3F)/i.test(source.url)) {
								noteSiteCheck(`rive: offering ${source.format} ${source.quality || ''} ${source.source || ''}`);
								offer(source.url);
							}
						}
					})
					.catch(() => {});
			};
			onMessage = (_event, method, params) => {
				if (method === 'Network.loadingFinished') {
					if (providerAnswers.delete(params.requestId)) readAnswer(params.requestId);
					return;
				}
				if (method !== 'Network.responseReceived') return;
				const { url, status, mimeType, headers } = params.response;
				if (params.type === 'Document' && url === pageUrl) {
					checking = status === 403 && Object.entries(headers ?? {}).some(([name, value]) =>
						name.toLowerCase() === 'cf-mitigated' && value === 'challenge');
				}
				if (status !== 200 || !url || checking) return;
				let host = '';
				try {
					host = new URL(url).hostname;
				} catch {}
				if (RIVE_OWN.test(host)) {
					if (/\/api\/backendfetch\?.*requestID=(?:movie|tv)VideoProvider/.test(url)) {
						providerAnswers.add(params.requestId);
						noteSiteCheck(`rive: provider response ${status} ${url.slice(0, 120)}`);
					}
					return;
				}
				if (/mpegurl/i.test(mimeType) || /\.m3u8(\?|$)|\/m3u8\?url=/i.test(url)) offer(url);
			};
			win.webContents.debugger.on('message', onMessage);
			win.loadURL(pageUrl).catch(() => finish({ url: '', error: 'load failed' }));
		} catch {
			finish({ url: '', error: 'load failed' });
		}
		})();
	});
}

/** Runs only on the selected watch page. Rive remembers Embed, whose third-party
 * frames aren't supported here. Use the player's Direct menu and try another
 * server when the selected one doesn't deliver HLS. Closing the window stops it. */
async function selectRivePlayback() {
	const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
	const tried = new Set();
	let selected = '';
	let since = 0;
	for (let poll = 0; poll < 70; poll++) {
		await wait(250);
		const mode = document.querySelector('button[aria-label="Playback Mode"]');
		if (mode?.title === 'Embed') {
			mode.click();
			await wait(150);
			document.querySelector('[role="option"][title="Direct"]')?.click();
			continue;
		}
		const menu = document.querySelector('button[aria-label="Select Direct Server"]');
		if (!menu?.title) continue;
		if (selected !== menu.title) {
			selected = menu.title;
			since = Date.now();
			// One server can offer independent quality and language choices.
			tried.add(selected);
		}
		if (Date.now() - since < 2500 && !document.body.innerText.includes('Video Load Error')) continue;
		menu.click();
		await wait(150);
		// Rive can render both a hidden button and a visible option for one server.
		const choices = [...document.querySelectorAll('button[title], [role="option"][title]')].filter(button =>
			button !== menu && button.getClientRects().length && !button.disabled &&
			button.getAttribute('aria-disabled') !== 'true' && / \(.+\)$/.test(button.title) &&
			(button.getAttribute('role') === 'option' || button.innerText.trim() === button.title) &&
			!tried.has(button.title));
		const next = choices.find(button => /\b1080p\b/.test(button.title)) ??
			choices.find(button => /\bHLS\b/i.test(button.title)) ?? choices[0];
		if (next) next.click();
		else menu.click();
		since = Date.now();
	}
}

/* ------------------------------------------------- AllAnime (mkissa.to): its own page finds the video */

let mkissaSessionReady = false;

function mkissaSession() {
	const mkissa = session.fromPartition('persist:mkissa');
	if (mkissaSessionReady) return mkissa;
	mkissaSessionReady = true;
	mkissa.setPermissionRequestHandler((_contents, _permission, done) => done(false));
	return mkissa;
}

const mkissaLogPath = path.join(os.tmpdir(), 'catalog-mkissa-debug.log');
function mkLog(msg) { try { fs.appendFileSync(mkissaLogPath, new Date().toISOString() + ' ' + msg + '\n'); } catch {} }

/** Stealth evasions (from puppeteer-extra-plugin-stealth) that make an Electron
 *  BrowserWindow look like a normal Chrome instance. Injected before page scripts
 *  run so Cloudflare's invisible Turnstile passes the browser fingerprint checks. */
function stealthEvasionScript() {
	return `(function() {
// --- window.chrome ---
if (!window.chrome) {
	Object.defineProperty(window, 'chrome', { writable: true, enumerable: true, configurable: false, value: {} });
}
if (!window.chrome.runtime) {
	window.chrome.runtime = {
		OnInstalledReason: { CHROME_UPDATE: 'chrome_update', INSTALL: 'install', SHARED_MODULE_UPDATE: 'shared_module_update', UPDATE: 'update' },
		OnRestartRequiredReason: { APP_UPDATE: 'app_update', OS_UPDATE: 'os_update', PERIODIC: 'periodic' },
		PlatformArch: { ARM: 'arm', ARM64: 'arm64', MIPS: 'mips', MIPS64: 'mips64', X86_32: 'x86-32', X86_64: 'x86-64' },
		PlatformNaclArch: { ARM: 'arm', MIPS: 'mips', MIPS64: 'mips64', X86_32: 'x86-32', X86_64: 'x86-64' },
		PlatformOs: { ANDROID: 'android', CROS: 'cros', LINUX: 'linux', MAC: 'mac', OPENBSD: 'openbsd', WIN: 'win' },
		RequestUpdateCheckStatus: { THROTTLED: 'throttled', NO_UPDATE: 'no_update', UPDATE_AVAILABLE: 'update_available' },
		get id() { return undefined; },
		connect: function() {
			return { name: '', sender: undefined, disconnect: function() {}, onDisconnect: { addListener: function() {}, removeListener: function() {}, hasListener: function() { return false; } }, onMessage: { addListener: function() {}, removeListener: function() {}, hasListener: function() { return false; } }, postMessage: function() { throw new Error('Attempting to use a disconnected port object'); } };
		},
		sendMessage: function() {
			if (!arguments.length) throw new TypeError("chrome.runtime.sendMessage: expected at least 1 argument, got 0");
		}
	};
}
if (!window.chrome.app) {
	window.chrome.app = { isInstalled: false, InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' }, RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }, getDetails: function() { return null; }, getIsInstalled: function() { return false; } };
}
if (!window.chrome.csi) {
	window.chrome.csi = function() { return { startE: Date.now(), onloadT: Date.now(), pageT: Math.random() * 1000 + 500, tran: 15 }; };
}
if (!window.chrome.loadTimes) {
	window.chrome.loadTimes = function() {
		var now = Date.now() / 1000;
		return { commitLoadTime: now, connectionInfo: 'h2', finishDocumentLoadTime: now + 0.1, finishLoadTime: now + 0.2, firstPaintAfterLoadTime: 0, firstPaintTime: now + 0.05, navigationType: 'Other', npnNegotiatedProtocol: 'h2', requestTime: now - 0.5, startLoadTime: now - 0.4, wasAlternateProtocolAvailable: false, wasFetchedViaSpdy: true, wasNpnNegotiated: true };
	};
}
// --- navigator.plugins ---
try {
	if (!navigator.plugins || !navigator.plugins.length) {
		Object.defineProperty(navigator, 'plugins', { get: function() {
			var arr = [{ name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: 1 }, { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '', length: 0 }, { name: 'Native Client', filename: 'internal-nacl-plugin', description: '', length: 0 }];
			arr.item = function(i) { return arr[i] || null; };
			arr.namedItem = function(n) { return arr.find(function(p) { return p.name === n; }) || null; };
			arr.refresh = function() {};
			return arr;
		}});
	}
} catch (e) {}
// --- navigator.mimeTypes ---
try {
	if (!navigator.mimeTypes || !navigator.mimeTypes.length) {
		Object.defineProperty(navigator, 'mimeTypes', { get: function() {
			var arr = [{ type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' }];
			arr.item = function(i) { return arr[i] || null; };
			arr.namedItem = function(n) { return arr.find(function(m) { return m.type === n; }) || null; };
			return arr;
		}});
	}
} catch (e) {}
// --- navigator.vendor ---
try { Object.defineProperty(navigator, 'vendor', { get: function() { return 'Google Inc.'; } }); } catch (e) {}
// --- navigator.languages ---
try { Object.defineProperty(navigator, 'languages', { get: function() { return ['en-US', 'en']; } }); } catch (e) {}
// --- navigator.hardwareConcurrency ---
try { if (navigator.hardwareConcurrency <= 2) Object.defineProperty(navigator, 'hardwareConcurrency', { get: function() { return 4; } }); } catch (e) {}
// --- navigator.permissions ---
try {
	var origQuery = window.Permissions && Permissions.prototype.query;
	if (origQuery) {
		Permissions.prototype.query = function(params) {
			if (params && params.name === 'notifications') return Promise.resolve({ state: Notification.permission, onchange: null });
			return origQuery.call(this, params);
		};
	}
} catch (e) {}
// --- window.outerWidth/outerHeight ---
try {
	if (window.outerWidth === 0 || window.outerHeight === 0) {
		Object.defineProperty(window, 'outerWidth', { get: function() { return window.innerWidth || 1920; } });
		Object.defineProperty(window, 'outerHeight', { get: function() { return window.innerHeight || 1080; } });
	}
} catch (e) {}
// --- document.hasFocus ---
try { Document.prototype.hasFocus = function() { return true; }; } catch (e) {}
// --- window.screenX/screenY (hide off-screen position) ---
try {
	Object.defineProperty(window, 'screenX', { get: function() { return 100; } });
	Object.defineProperty(window, 'screenY', { get: function() { return 100; } });
	Object.defineProperty(window, 'screenLeft', { get: function() { return 100; } });
	Object.defineProperty(window, 'screenTop', { get: function() { return 100; } });
} catch (e) {}
// --- WebGL vendor/renderer ---
try {
	var origGetParam = WebGLRenderingContext.prototype.getParameter;
	WebGLRenderingContext.prototype.getParameter = function(p) {
		if (p === 37445) return 'Google Inc. (Intel)';
		if (p === 37446) return 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
		return origGetParam.call(this, p);
	};
	if (typeof WebGL2RenderingContext !== 'undefined') {
		var origGetParam2 = WebGL2RenderingContext.prototype.getParameter;
		WebGL2RenderingContext.prototype.getParameter = function(p) {
			if (p === 37445) return 'Google Inc. (Intel)';
			if (p === 37446) return 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
			return origGetParam2.call(this, p);
		};
	}
} catch (e) {}
// --- Notification.permission ---
try { if (Notification.permission === 'denied') Object.defineProperty(Notification, 'permission', { get: function() { return 'default'; } }); } catch (e) {}
// --- sourceurl (hides CDP injection) ---
// Intentionally no sourceURL comment so injection scripts don't appear in devtools
})();`;
}

/** Opens the episode page, auto-solves Turnstile via CDP, and captures the
 *  episode API response. The window stays hidden unless Turnstile needs manual
 *  intervention (shown after several failed auto-clicks). */
async function findOnMkissaNow(pageUrl, onStop) {
	mkLog('findOnMkissaNow called: ' + pageUrl);

	// Pass the Cloudflare interstitial first, like Showbox does. The CDP solver +
	// stealth evasions click the Turnstile checkbox on the site's challenge page.
	// Once cf_clearance is set in the persist:mkissa session, the episode page loads
	// without a challenge and the site's JavaScript can fetch the sources API.
	const solved = await autoSolveSession('MKissa', pageUrl, 'persist:mkissa');
	mkLog('auto-solve result: passed=' + solved.passed);

	return new Promise((resolve) => {
		let win = null;
		let finished = false;
		let stopSolver = null;
		let mediaUrl = '';
		let episodeAnswered = false;
		const ses = mkissaSession();
		ses.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, (details, cb) => {
			if (!/\.(?:js|css|png|jpe?g|webp|svg|woff2?|ico)(?:\?|$)/i.test(details.url) || /m3u8|mp4|player|stream/i.test(details.url)) {
				mkLog(`NET ${details.statusCode} ${details.resourceType} ${details.url.slice(0, 300)}`);
			}
			const headers = { ...details.responseHeaders };
			delete headers['content-security-policy'];
			delete headers['Content-Security-Policy'];
			delete headers['content-security-policy-report-only'];
			delete headers['Content-Security-Policy-Report-Only'];
			cb({ responseHeaders: headers });
			// Since December 2026 the episode API answers with an encrypted envelope. MKissa's
			// own page decrypts it and plays the result in a player frame; the video element's
			// request names the real media file. That file is fetchable with AllAnime's headers.
			if (episodeAnswered && !mediaUrl && win && details.webContentsId === win.webContents.id &&
				details.resourceType === 'media' && details.url.startsWith('https://') &&
				details.statusCode >= 200 && details.statusCode < 400) {
				mediaUrl = details.url;
				mkLog('player media URL captured: ' + mediaUrl.slice(0, 240));
				setTimeout(() => { if (!finished) finish({ url: mediaUrl, sources: [] }); }, 30);
			}
		});
		const finish = (result) => {
			if (finished) return;
			finished = true;
			mkLog('finish: url=' + (result.url || '(none)') + ' error=' + (result.error || '(none)') + ' sources=' + (result.sources ? result.sources.length : 0));
			clearTimeout(timer);
			if (stopSolver) stopSolver();
			ses.webRequest.onHeadersReceived(null);
			try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ url: '', error: 'timeout' }), 60000);
		onStop(() => finish({ url: '', error: 'cancelled' }));
		try {
			win = new BrowserWindow({
				...unseenWindow(), width: 1280, height: 800, title: 'AllAnime',
				webPreferences: { partition: 'persist:mkissa', contextIsolation: false, nodeIntegration: false, backgroundThrottling: false }
			});
			win.setMenuBarVisibility(false);
			win.setSkipTaskbar(true);
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			win.on('closed', () => finish({ url: '', error: 'closed' }));

			const dbg = win.webContents.debugger;
			try { dbg.attach('1.3'); } catch (e) { mkLog('debugger attach failed: ' + e.message); }

			stopSolver = cfSetupCDPSolver(win.webContents);
			dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: stealthEvasionScript() }).catch(() => {});
			dbg.sendCommand('Page.enable').catch(e => mkLog('Page.enable failed: ' + e.message));

			const pendingRequests = new Map();

			dbg.on('message', (_e, method, params) => {
				if (method === 'Network.requestWillBeSent') {
					const url = params.request?.url || '';
					const body = params.request?.postData || '';
					const isEpisode = url.includes('episodeString') || body.includes('episodeString');
					if (url.includes('api.mkissa.net') && isEpisode) {
						mkLog('CDP: episode request ' + params.requestId + ' method=' + (params.request?.method || '?') + ' hasCaptcha=' + (body + url).includes('captcha'));
						pendingRequests.set(params.requestId, url);
						episodeAnswered = true;
					}
				}
				if (method === 'Network.responseReceived') {
					if (pendingRequests.has(params.requestId)) {
						mkLog('CDP: episode response ' + params.requestId + ' status=' + params.response?.status);
						if (params.response?.status === 200) episodeAnswered = true;
					}
				}
				if (method === 'Network.loadingFinished') {
					if (pendingRequests.has(params.requestId) && !finished) {
						mkLog('CDP: loading finished for ' + params.requestId);
						dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId }).then(body => {
							if (finished) return;
							mkLog('CDP: got response body, length=' + (body.body || '').length + ' body=' + (body.body || '').slice(0, 500));
							try {
								const data = JSON.parse(body.body);
								const ep = data?.data?.episode;
								if (ep?.sourceUrls?.length) {
									mkLog('CDP: found ' + ep.sourceUrls.length + ' sources');
									finish({ url: '', sources: ep.sourceUrls });
								} else {
									mkLog('CDP: no sourceUrls in response, keys=' + JSON.stringify(Object.keys(data?.data || {})));
								}
							} catch (e) {
								mkLog('CDP: parse error: ' + e.message);
							}
						}).catch(e => mkLog('CDP: getResponseBody error: ' + e.message));
					}
				}
			});
			dbg.sendCommand('Network.enable').catch(e => mkLog('Network.enable failed: ' + e.message));

			mkLog('loading episode page: ' + pageUrl);

			win.loadURL(pageUrl).then(() => {
				mkLog('episode page loaded (cf_clearance should be set)');
			}).catch((err) => {
				mkLog('loadURL error: ' + err);
				finish({ url: '', error: 'load: ' + err.message });
			});
		} catch (e) {
			mkLog('exception: ' + e.message);
			finish({ url: '', error: e.message });
		}
	});
}

function turnstileAutoSolverSource() {
	// Injected into every new document before page scripts run.
	// Monitors Turnstile widget state and reports via console so CDP can track.
	var POLL_MS = 1000;
	function poll() {
		var input = document.querySelector('input[name="cf-turnstile-response"]');
		if (input && input.value) {
			console.log('[turnstile-auto] solved, token length: ' + input.value.length);
			return;
		}
		// Try turnstile.execute() if the API is available and widget exists
		if (typeof turnstile !== 'undefined' && turnstile.execute) {
			var widgetEl = document.querySelector('[id$="_response"]');
			if (widgetEl) {
				var widgetId = widgetEl.id.replace('_response', '');
				try { turnstile.execute(widgetId); } catch (e) {}
			}
		}
		setTimeout(poll, POLL_MS);
	}
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', function() { setTimeout(poll, 2000); });
	} else {
		setTimeout(poll, 2000);
	}
}


/** Lookups that can still be called off, by the server's id for them. */
const movyStops = new Map();

/** A Movy or Vidfast lookup (`site`), taking turns: two at once at most. `server`, `onServers`: Movy's (findOnMovyNow). */
function findOnMovy(pageUrl, id, site, dub, server, onServers, onPlaylist) {
	return new Promise((resolve) => {
		let stopped = false;
		let stopRunning = null;
		movyStops.set(id, checked => {
			stopped = true;
			if (stopRunning) return stopRunning(checked);
			movyStops.delete(id);
			resolve({ url: '', error: 'cancelled' });
		});
		const run = () => {
			// Called off while waiting: the next one goes instead.
			if (stopped) return void movyWaiting.shift()?.();
			movyRunning++;
			const onStop = stop => { stopRunning = stop; };
			const find = site === 'allanime' ? findOnMkissaNow : site === 'vixsrc' ? findOnVixsrcNow : site === 'animeembed' ? findOnAnimeEmbedNow : site === 'vidfast' ? findOnVidfastNow : site === 'nfb' ? findOnNfbNow : findOnMovyNow;
			const lookup = site === 'rive' ? findOnRiveNow(pageUrl, onStop, onPlaylist)
				: site === 'hydrahd' ? findOnHydrahdNow(pageUrl, onStop, onPlaylist)
				: site === 'flixcloud' ? findOnFlixcloudNow(pageUrl, onStop, onPlaylist)
				: find(pageUrl, onStop, dub, server, onServers);
			lookup.then((result) => {
				movyRunning--;
				movyStops.delete(id);
				resolve(result);
				movyWaiting.shift()?.();
			});
		};
		if (movyRunning < MOVY_AT_ONCE) run();
		else movyWaiting.push(run);
	});
}

/**
 * Opens `url` out of sight (muted, no pop-ups), waits for the page's own lookup whose address
 * contains `answerFrom`, and returns what it answered — read from Chromium's network log, the
 * same one the developer tools show. The page closes straight after.
 * A site that wants its human check first refuses the lookup: `{ status: 403 }`.
 */
function readPageAnswerOnce(url, answerFrom) {
	return new Promise((resolve) => {
		let win = null;
		let finished = false;
		const finish = (result) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			try {
				if (win && !win.isDestroyed()) win.destroy();
			} catch {}
			resolve(result);
		};
		const timer = setTimeout(() => finish({ body: '', error: 'timeout' }), 20000);
		try {
			sourcesSession();
			win = new BrowserWindow({
				show: false,
				webPreferences: { partition: 'persist:sources', contextIsolation: true, nodeIntegration: false }
			});
			win.webContents.setAudioMuted(true);
			win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
			const dbg = win.webContents.debugger;
			dbg.attach('1.3');
			dbg.sendCommand('Network.enable').catch(() => {});
			const wanted = new Set();
			dbg.on('message', (_event, method, params) => {
				const isAnswer =
					method === 'Network.responseReceived' &&
					params.response.url.includes(answerFrom) &&
					// Not the browser's permission check: a "preflight" with an empty reply.
					params.type !== 'Preflight';
				if (isAnswer && params.response.status === 200) {
					wanted.add(params.requestId);
				} else if (isAnswer && params.response.status >= 400) {
					finish({ body: '', status: params.response.status });
				} else if (method === 'Network.loadingFinished' && wanted.has(params.requestId)) {
					dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId })
						.then(({ body, base64Encoded }) => {
							const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
							if (text.trim()) finish({ body: text });
						})
						.catch(() => {});
				}
			});
			win.loadURL(url).catch(() => {});
		} catch (e) {
			finish({ body: '', error: e.message });
		}
	});
}

/**
 * The same, one page at a time. With `visible`, when the site wants its human check, its page
 * is shown so the owner can pass it, and the lookup is tried again out of sight every few
 * seconds; the shown page closes by itself once it goes through (or after three minutes).
 */
function readPageAnswer(url, answerFrom, visible = false) {
	const run = async () => {
		const first = await readPageAnswerOnce(url, answerFrom);
		if (first.body || !visible) return first;

		sourcesSession();
		const shown = new BrowserWindow({
			width: 1100,
			height: 760,
			title: 'anime.nexus',
			autoHideMenuBar: true,
			webPreferences: { partition: 'persist:sources', contextIsolation: true, nodeIntegration: false }
		});
		shown.webContents.setAudioMuted(true);
		shown.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		shown.loadURL(url).catch(() => {});

		const until = Date.now() + 180000;
		let result = first;
		while (!shown.isDestroyed() && Date.now() < until) {
			await new Promise((r) => setTimeout(r, 8000));
			if (shown.isDestroyed()) break;
			result = await readPageAnswerOnce(url, answerFrom);
			if (result.body) break;
		}
		if (!shown.isDestroyed()) shown.destroy();
		return result;
	};
	const next = pageAnswerQueue.then(run, run);
	pageAnswerQueue = next.then(() => {}, () => {});
	return next;
}

/*
 * Preview pictures made by the computer itself (/strip-maker), for a TV playing something and for
 * the next episode: one at a time, in a window nobody sees, closed when it's done or after six
 * minutes. Muted, and kept running at full speed while hidden.
 */
const stripQueue = [];
let stripBusy = false;
/*
 * Hearing a sound track for subtitles runs on its own, beside preview pictures and intros: a TV
 * playing a film asks for its preview strip as it opens, and the speech job sat behind that strip
 * window until it finished (over a minute on a film), leaving the subtitles untimed meanwhile.
 */
const speechQueue = [];
const speechOpen = new Set();
let speechBusy = false;

function makeStrip(pagePath) {
	// (/skip-maker does other work for a TV the same way.)
	if (!/^\/(strip|skip|speech)-maker\?/.test(pagePath)) return;
	if (pagePath.startsWith('/speech-maker?')) {
		if (speechOpen.has(pagePath) || speechQueue.includes(pagePath)) return;
		speechQueue.unshift(pagePath);
		nextSpeech();
		return;
	}
	if (stripQueue.includes(pagePath)) return;
	stripQueue.push(pagePath);
	nextStrip();
}

/*
 * Live captions timed by the commentary (/caption-timer, src/lib/liveCaptionTiming.ts): one window
 * nobody sees, for every channel being watched; it closes itself a minute after the last screen
 * stops asking. Muted, and at full speed while hidden (it listens with Whisper).
 */
let captionTimer = null;
function openCaptionTimer() {
	if (quitting || (captionTimer && !captionTimer.isDestroyed())) return;
	captionTimer = new BrowserWindow({ show: false, width: 480, height: 270, webPreferences: { backgroundThrottling: false } });
	captionTimer.webContents.setAudioMuted(true);
	captionTimer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	captionTimer.webContents.once('did-finish-load', () => runQuietly(captionTimer));
	runQuietly(captionTimer);
	captionTimer.on('closed', () => (captionTimer = null));
	captionTimer.loadURL(`${ORIGIN}/caption-timer`).catch(() => captionTimer?.destroy());
}

/*
 * Subtitles timed by their words (/word-timer, src/lib/wordTiming.ts): one window nobody sees, for
 * every screen's ask; muted, full speed while hidden (Whisper), closes itself a minute after the last job.
 */
let wordTimer = null;
function openWordTimer() {
	if (quitting || (wordTimer && !wordTimer.isDestroyed())) return;
	wordTimer = new BrowserWindow({ show: false, width: 480, height: 270, webPreferences: { backgroundThrottling: false } });
	wordTimer.webContents.setAudioMuted(true);
	wordTimer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	wordTimer.webContents.once('did-finish-load', () => runQuietly(wordTimer));
	runQuietly(wordTimer);
	wordTimer.on('closed', () => (wordTimer = null));
	wordTimer.loadURL(`${ORIGIN}/word-timer`).catch(() => wordTimer?.destroy());
}

/** Hidden speech helpers give way to games and video: their page runs below normal priority. */
function runQuietly(win) {
	try {
		const pid = win?.webContents?.getOSProcessId?.();
		if (pid) os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
	} catch {}
}

/*
 * Captions made from a copy's sound track (/caption-maker, src/lib/server/autoCaptions.ts):
 * a hidden window that fetches and decodes the sound, heard by the native recognizer in a
 * low-priority child process of the server (src/lib/server/asr.ts). Closed a minute after the
 * last job.
 */
let captionMaker = null;
function openCaptionMaker() {
	if (quitting || (captionMaker && !captionMaker.isDestroyed())) return;
	captionMaker = new BrowserWindow({ show: false, width: 480, height: 270, webPreferences: { backgroundThrottling: false } });
	captionMaker.webContents.setAudioMuted(true);
	captionMaker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	captionMaker.webContents.once('did-finish-load', () => runQuietly(captionMaker));
	runQuietly(captionMaker);
	captionMaker.on('closed', () => (captionMaker = null));
	captionMaker.loadURL(`${ORIGIN}/caption-maker`).catch(() => captionMaker?.destroy());
}

function nextStrip() {
	if (stripBusy || !stripQueue.length || quitting) return;
	stripBusy = true;
	const pagePath = stripQueue.shift();
	const win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { backgroundThrottling: false } });
	win.webContents.setAudioMuted(true);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	let finished = false;
	const done = () => {
		if (finished) return;
		finished = true;
		clearTimeout(timer);
		if (!win.isDestroyed()) win.destroy();
		stripBusy = false;
		setTimeout(nextStrip, 2000);
	};
	const timer = setTimeout(done, 6 * 60 * 1000);
	win.on('closed', done);
	win.loadURL(`${ORIGIN}${pagePath}`).catch(done);
}

function nextSpeech() {
	if (speechBusy || !speechQueue.length || quitting) return;
	speechBusy = true;
	const pagePath = speechQueue.shift();
	speechOpen.add(pagePath);
	const win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { backgroundThrottling: false } });
	win.webContents.setAudioMuted(true);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	let finished = false;
	const done = () => {
		if (finished) return;
		finished = true;
		clearTimeout(timer);
		speechOpen.delete(pagePath);
		if (!win.isDestroyed()) win.destroy();
		speechBusy = false;
		setTimeout(nextSpeech, 1000);
	};
	// Hearing a whole sound track on a slow laptop takes longer (the page gives up at 15 minutes).
	const timer = setTimeout(done, 16 * 60 * 1000);
	win.on('closed', done);
	win.loadURL(`${ORIGIN}${pagePath}`).catch(done);
}

/*
 * YouTube on phones (src/lib/server/youtubePhone.ts) uses each person's own YouTube account, signed
 * in on this computer: the owner's is the YouTube window's (`persist:youtube`), everyone else's is
 * in a storage of its own (youtubePartition in youtubeSignIn.cjs). The server is handed a profile's
 * cookies when it asks, and again whenever they change (a sign-in, a sign-out, YouTube renewing
 * them). They go nowhere else.
 */
const youTubeCookiesTimers = new Map();
const watchedYouTubeCookies = new Set();
async function tellYouTubeCookies(profile = 0) {
	if (quitting || !server?.connected) return;
	const partition = youtubePartition(profile);
	const jar = session.fromPartition(partition).cookies;
	if (!watchedYouTubeCookies.has(partition)) {
		watchedYouTubeCookies.add(partition);
		jar.on('changed', (_event, cookie) => {
			if (!/(^|\.)(youtube|google)\.com$/.test(String(cookie.domain).replace(/^\./, ''))) return;
			clearTimeout(youTubeCookiesTimers.get(partition));
			youTubeCookiesTimers.set(partition, setTimeout(() => tellYouTubeCookies(profile).catch(() => {}), 3000));
		});
	}
	const all = await jar.get({});
	const cookies = all
		.filter((c) => /(^|\.)(youtube|google)\.com$/.test(String(c.domain).replace(/^\./, '')))
		.map((c) => ({ name: c.name, value: c.value, domain: c.domain }));
	if (quitting || !server?.connected) return;
	try { server.send({ type: 'youtube-cookies', profile: Number(profile) || 0, cookies }); } catch {}
}

/**
 * Catalog's YouTube page on this computer: Sign in for someone (Google's page in the computer's
 * own Edge, youtubeSignIn.cjs, into that person's storage) or sign them out.
 */
async function youTubeAccountFor(message) {
	const profile = Number(message.profile) || 0;
	const partition = youtubePartition(profile);
	let result = 'signed-out';
	if (message.type === 'youtube-signin') result = await signInWithBrowser(null, window && !window.isDestroyed() ? window : null, partition);
	else await signOutOf(partition);
	await tellYouTubeCookies(profile).catch(() => {});
	if (quitting || !server?.connected) return;
	try { server.send({ type: 'youtube-account-done', profile, result }); } catch {}
}

function tellYouTubeState(open) {
	// Closing Catalog closes YouTube's window after the server has stopped: nobody to tell then.
	// (Sending anyway was the "JavaScript error" on every close, 2026-11-06.)
	if (quitting || !server?.connected) return;
	try { server.send({ type: 'youtube-state', open: Boolean(open) }); } catch {}
}

/** `restarted`: the one before it was in use when an error ended it. */
function startServer(restarted = false) {
	const entry = path.join(__dirname, '..', 'build', 'index.js');
	// A restarted server has its own "listening" to say.
	freshServerListening();

	server = fork(entry, [], {
		env: {
			...process.env,
			PORT: String(PORT),
			HOST: '0.0.0.0', // so your phone can reach it over Tailscale
			// Uploads bigger than 512 KB (SvelteKit's default) were refused: a 2 MB background picture
			// said "larger than 20 MB", and so did note pictures. Each upload checks its own size too.
			BODY_SIZE_LIMIT: '64M',
			// When asked to close (an update, moving the data), the server waits for open connections to
			// finish, 30 s by default. Live streams, playing video and TVs never finish by themselves, so every
			// update sat the full 30 s. After 2 s they're cut; the library is still closed properly afterwards.
			SHUTDOWN_TIMEOUT: '2',
			// Lets the Settings page offer the "check for updates" button, and
			// tells it where the project (and the updater script) lives.
			CATALOG_DESKTOP: '1',
			CATALOG_DISCORD_PRESENCE: DISCORD_CLIENT_ID ? '1' : '',
			CATALOG_PROJECT: projectRoot(),
			// Where the packaged app's own files live (build, electron, data, native modules in
			// app.asar): the speech worker is forked from here.
			CATALOG_APP_ROOT: path.join(__dirname, '..'),
			CATALOG_GRAPHICS_OFF: gpuOff ? '1' : '',
			CATALOG_UPDATE_MODE: SOURCE_MODE ? 'source' : 'release',
			// Packed alongside the app, so "what's new" works with no connection.
			CATALOG_NOTES: path.join(__dirname, '..', 'RELEASE_NOTES.md'),
			// "More like this" film data and the channels' replays list (data/README.md).
			CATALOG_DATA: path.join(__dirname, '..', 'data'),
			CATALOG_VERSION: app.getVersion(),
			// Installed for all users: Windows asks before each install, so it can't happen by itself.
			CATALOG_INSTALL_NEEDS_PERMISSION: process.platform === 'win32' && app.isPackaged && !canWriteAppFolder() ? '1' : '',
			CATALOG_MOVE_DATA: canMoveData ? '1' : '',
			CATALOG_RESTARTED: restarted ? '1' : '',
			...(dataFolder !== controlDir ? { CATALOG_DB: path.join(dataFolder, 'library.db') } : {}),
			// The server picks its own stable location for library.db, the same
			// one `npm run dev` uses — so there's only ever one library.
			ELECTRON_RUN_AS_NODE: '1'
		},
		execPath: process.execPath,
		stdio: ['ignore', 'pipe', 'pipe', 'ipc']
	});

	server.on('message', async (message) => {
		if (message?.type === 'choose-data-folder' && canMoveData && window && !choosingData && !restartingForUpdate && !quitting) {
			choosingData = true;
			try {
				const result = await dialog.showOpenDialog(window, { title: say("Choose a drive or folder for Catalog's data"), properties: ['openDirectory'] });
				if (result.canceled || !result.filePaths[0] || quitting) return;
				const parent = result.filePaths[0];
				const target = destinationFor(parent, fs.realpathSync(dataFolder), fs.realpathSync(controlDir), path.dirname(process.execPath));
				if (fs.existsSync(target)) throw new Error('There is already a Catalog folder there. Choose another place.');
				const confirm = await dialog.showMessageBox(window, {
					type: 'question', buttons: [say('Restart and copy'), say('Cancel')], cancelId: 1, defaultId: 1,
					message: say("Move Catalog's data?"),
					detail: `${say('New folder: {x}', { x: target })}\n${say('Catalog closes while it copies. The original files stay where they are.')}`
				});
				if (confirm.response !== 0 || quitting || restartingForUpdate) return;
				movingData = true;
				if (!(await drainServer())) throw new Error("Catalog couldn't close its library. Nothing was moved.");
				fs.writeFileSync(path.join(controlDir, 'data-move.json'), JSON.stringify(parent), { flush: true });
				if (updater) updater.autoInstallOnAppQuit = false;
				app.relaunch({ args: [...process.argv.slice(1).filter((arg) => arg !== '--catalog-move-data'), '--catalog-move-data'] });
				app.quit();
			} catch (error) {
				if (movingData && !quitting && server && (server.exitCode !== null || server.signalCode !== null)) startServer();
				dialog.showErrorBox(say("Catalog's data wasn't moved"), say(whyNotMoved(error)));
			} finally {
				choosingData = false;
				movingData = false;
			}
		}

		// The updater can't overwrite Catalog.exe while it's running, so the
		// Settings page asks us to step aside once it has launched the helper.
		if (message?.type === 'quit-for-update') {
			console.log('[app] updating — closing so the rebuild can run');
			app.quit();
		}

		// An error nothing in the server caught (src/lib/server/serverErrors.ts), kept with this app's own.
		if (message?.type === 'server-error') noteMainError(`server: ${String(message.text).slice(0, 1500)}`);

		// The app icon chosen in Settings → Personalization (electron/appIcon.cjs).
		if (message?.type === 'app-icon') useAppIcon(message.file ? String(message.file) : null, { force: message.force === true });

		// Hidden YouTube full-song player for Profile Theme Songs (electron/profileMusic.cjs).
		if (message?.type === 'profile-music') {
			handleProfileMusic(message, (state) => {
				try { server?.send({ type: 'profile-music-state', ...state }); } catch {}
			});
		}

		if (message?.type === 'print-pdf') makePdf(message.id, message.path);

		if (message?.type === 'make-strip') makeStrip(String(message.path));

		if (message?.type === 'caption-timer') openCaptionTimer();
		if (message?.type === 'word-timer') openWordTimer();
		if (message?.type === 'caption-maker') openCaptionMaker();

		if (message?.type === 'clear-app-cache') session.defaultSession.clearCache().catch(() => {});

		// The mini player (miniPlayer.cjs): opened from the player, and back again.
		if (message?.type === 'mini-open') {
			openMini(window, ORIGIN, String(message.path ?? ''), iconPath(), mainPreload);
		}
		if (message?.type === 'mini-back') closeMini(message);

		// YouTube (youtubeWindow.cjs), from Catalog's YouTube page, which is
		// told when it opens and closes (and asks once when the server starts).
		// `inside`: over all of Catalog's window instead (the switch on Catalog's YouTube page).
		if (message?.type === 'youtube-open') openYouTube(iconPath(), tellYouTubeState, { inside: message.inside === true, host: window, channel:message.channel });
		if (message?.type === 'youtube-ask') tellYouTubeState(youTubeOpen());
		if (message?.type === 'youtube-cookies-ask') {
			for (const profile of Array.isArray(message.profiles) ? message.profiles : [0]) tellYouTubeCookies(profile).catch(() => {});
		}
		if (message?.type === 'youtube-signin' || message?.type === 'youtube-signout') youTubeAccountFor(message).catch(() => {});
		// YouTube for a Roku (youtubeHelper.cjs): the hidden player keeps a video's pieces.
		if (message?.type === 'youtube-capture') captureYouTube(message).catch(() => {});

		if (message?.type === 'check-for-updates') checkForUpdates();

		// Settings → Updates: from "all users" to just this account (moveInstall.cjs).
		if (message?.type === 'move-install') {
			if (process.platform !== 'win32' || !app.isPackaged || canWriteAppFolder()) {
				server?.send({ type: 'move-state', state: { status: 'error', message: 'Catalog is already installed for just this account.' } });
				return;
			}
			moveToThisAccount({
				log: updateLog,
				say: (state) => {
					try { server?.send({ type: 'move-state', state }); } catch {}
					if (state.status === 'closing' && window) {
						const html = `<!doctype html><meta charset="utf-8"><title>Catalog</title>
							<body style="background:#111;color:#fff;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;flex-direction:column;gap:12px">
							<h2 dir="auto" style="font-weight:600;font-size:1.4rem">${sayHtml('Moving Catalog to your account…')}</h2>
							<p dir="auto" style="opacity:0.6;font-size:0.9rem">${sayHtml('Windows will ask for permission once. Catalog opens again by itself.')}</p>`;
						window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
					}
				},
				quit: () => app.quit()
			});
		}

		if (message?.type === 'movy-find') {
			const site = message.site === 'vidfast' ? 'vidfast' : message.site === 'allanime' ? 'allanime' : message.site === 'rive' ? 'rive' : message.site === 'vixsrc' ? 'vixsrc' : message.site === 'animeembed' ? 'animeembed' : message.site === 'nfb' ? 'nfb' : message.site === 'hydrahd' ? 'hydrahd' : message.site === 'flixcloud' ? 'flixcloud' : 'movy';
			const { id, dub, server: movyServer, look } = message;
			findOnMovy(
				String(message.url), id, site, typeof dub === 'string' ? dub : undefined, typeof movyServer === 'string' ? movyServer : undefined,
				look ? (servers) => server?.send({ type: 'movy-servers', id, servers }) : undefined,
					message.playlists ? (url, key) => server?.send({ type: 'movy-playlist', id, url, ...(key ? { key } : {}) }) : undefined
			).then((result) => server?.send({ type: 'movy-find-result', id, ...result }));
		}

		if (message?.type === 'movy-stop') movyStops.get(message.id)?.(message.checked === true);

		if (message?.type === 'solve-turnstile') {
			solveTurnstile(String(message.url), message.timeout || 60000, window, message.autoSolve !== false)
				.then((result) => server?.send({ type: 'solve-turnstile-result', id: message.id, ...result }));
		}

		if (message?.type === 'close-turnstile') closeTurnstile();

		// Live TV: a channel's stream address, read from its page out of sight (liveCapture.cjs).
		if (message?.type === 'live-capture') {
			(message.channelName ? captureDaddyNew(String(message.channelName)) : captureLive(String(message.page), message.referrer ? String(message.referrer) : '', Number(message.waitMs) || 0))
				.catch((e) => ({ error: String(e?.message ?? e) }))
				.then((result) => server?.send({ type: 'live-capture-result', id: message.id, ...result }));
		}

		if (message?.type === 'page-answer') {
			readPageAnswer(String(message.url), String(message.answerFrom), Boolean(message.visible)).then((result) =>
				server?.send({ type: 'page-answer-result', id: message.id, ...result })
			);
		}

		if (message?.type === 'install-update' && macUpdater) {
			if (message.auto && !macUpdater.isReady()) return;
			rememberUpdateAttempt();
			// Swaps itself and starts again; if it can't, the Updates page says why.
			macUpdater.install();
			return;
		}

		if (message?.type === 'install-update') {
			// At night by itself: only where it can install without anyone there (no Windows
			// permission prompt to answer), and only with an update actually downloaded.
			if (message.auto && (!canWriteAppFolder() || !readyVersion)) {
				updateLog(`night install skipped: ${readyVersion ? 'the app folder needs permission' : 'nothing downloaded'}`);
				return;
			}
			if (message.auto) updateLog(`installing ${readyVersion} at night`);
			if (!readyVersion || restartingForUpdate || choosingData || quitting) return;
			restartingForUpdate = true;
			const windows = process.platform === 'win32';
			const needsPermission = windows && !canWriteAppFolder();
			const quietly = windows || Boolean(message.auto);
			if (window && !message.auto && !quietly) {
				const popup = new BrowserWindow({
					parent: window, modal: true, width: 430, height: 235, resizable: false,
					closable: false, autoHideMenuBar: true, title: say('Updating Catalog'), icon: iconPath(),
					webPreferences: { sandbox: true, contextIsolation: true }
				});
				const html = `<!doctype html><meta charset="utf-8"><title>${sayHtml('Updating Catalog')}</title>
					<body style="background:#18141c;color:white;font:15px system-ui;padding:20px 28px">
					<h2 dir="auto">${sayHtml('Updating Catalog')}</h2><progress style="width:100%;accent-color:#ed83be"></progress>
					<p dir="auto">${sayHtml('Catalog opens again when the update is finished.')}</p>`;
				void popup.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
			}
			// Remembered, so the next start can tell whether it took (see reportFailedUpdate).
			refreshShortcutIcons();
			rememberUpdateAttempt();
			try { session.defaultSession.flushStorageData(); } catch {}
			updateLog(`installing ${readyVersion} over ${app.getVersion()}${needsPermission ? ', Windows permission required' : ''}`);
			if (windows && !(await drainServer())) {
				updateLog('installation canceled: the library server did not close');
				restartingForUpdate = false;
				try { fs.unlinkSync(attemptFile()); } catch {}
				if (!message.auto && window && !window.isDestroyed()) dialog.showErrorBox(say("Catalog wasn't updated"), say("The library didn't close in time. Try again when nothing is playing."));
				return;
			}
			// (No separate Updating window: the page shows its own notice before Catalog closes, see
			// src/lib/updatingState.svelte.ts. The window started here never showed in a real update.)
			if (windows) autoUpdater().installDirectory = path.dirname(process.execPath);
			autoUpdater().quitAndInstall(quietly, true);
		}

		if (message?.type === 'get-video-url') {
			const fid = Number(message.fid);
			const shareKey = String(message.shareKey);
			const postBody = `fid=${fid}&share_key=${shareKey}`;
			let hidden = null;
			let capturedUrl = '';
			let playerHtml = '';
			let videoInfo = '';

			// Another Febbox account than the main one: asked in its own cookie store, holding its
			// sign-in (src/lib/server/febboxAccounts.ts), so its allowance pays for this video.
			const ses = message.partition ? session.fromPartition(String(message.partition)) : session.defaultSession;

			try {
				if (message.partition && message.token) await holdFebboxSignin(ses, String(message.partition), String(message.token));
				const chromeUA = FEBBOX_UA;

				// Log session cookies for debugging (names show in stream info too)
				let cookieNames = '';
				try {
					const cks = await ses.cookies.get({ url: 'https://www.febcloud.com' });
					cookieNames = cks.map(c => c.name).join(',');
					console.log('[video-url] cookies:', cookieNames);
				} catch {}

				try {
					await ses.fetch(`https://www.febcloud.com/file/file_info?fid=${fid}`, {
						headers: {
							'User-Agent': chromeUA,
							'Referer': 'https://www.febcloud.com/',
							'X-Requested-With': 'XMLHttpRequest'
						},
						signal: AbortSignal.timeout(6000)
					});
				} catch {}

				try {
					const resp = await ses.fetch('https://www.febcloud.com/file/player', {
						method: 'POST',
						headers: {
							'Content-Type': 'application/x-www-form-urlencoded',
							'User-Agent': chromeUA,
							'Referer': 'https://www.febcloud.com/',
							'Origin': 'https://www.febcloud.com',
							'X-Requested-With': 'XMLHttpRequest',
							'Accept': '*/*',
							'Accept-Language': 'en-US,en;q=0.9'
						},
						body: postBody,
						signal: AbortSignal.timeout(10000)
					});
					playerHtml = await resp.text();
				} catch (e) {
					console.log('[video-url] fetch:', e.message);
				}

				// 2. Parse HTML for HD stream URL: the page's own list first.
				const listed = playerHtml ? fromSourcesList(playerHtml) : '';
				if (listed) {
					capturedUrl = listed;
					videoInfo = 'sources:' + listed.substring(0, 120);
				}
				if (playerHtml && !capturedUrl) {
					// Find ALL m3u8 URLs in the HTML — not in commented-out lines, escaped slashes undone
					const readable = playerHtml.replace(/^\s*\/\/.*$/gm, '').replace(/\\\//g, '/');
					const allM3u8 = [...readable.matchAll(/(https?:\/\/[^\s"'<>\\]+\.m3u8[^\s"'<>\\]*)/gi)]
						.map(m => m[1].replace(/&amp;/g, '&'));
					// Prefer m3u8 from a non-febbox CDN
					const cdnM3u8 = allM3u8.find(u => !isFebboxHost(u));

					if (cdnM3u8) {
						// The HTML URL has quality=3 (360p). Try without it.
						if (cdnM3u8.includes('quality=')) {
							try {
								const parsed = new URL(cdnM3u8);
								parsed.searchParams.delete('quality');
								const noQualUrl = parsed.toString();
								const probe = await ses.fetch(noQualUrl, {
									headers: { 'Referer': 'https://www.febcloud.com/', 'Origin': 'https://www.febcloud.com' },
									signal: AbortSignal.timeout(5000)
								});
								if (probe.ok) {
									const body = await probe.text();
									if (body.includes('#EXT-X-STREAM-INF') &&
										(body.includes('1920') || body.includes('1280') || body.includes('3840'))) {
										capturedUrl = noQualUrl;
										videoInfo = 'hd-noqual:' + noQualUrl.substring(0, 120);
									} else {
										console.log('[video-url] no-qual still low:', body.substring(0, 300));
										capturedUrl = cdnM3u8;
										videoInfo = 'lowq:' + cdnM3u8.substring(0, 120);
									}
								} else {
									console.log('[video-url] no-qual status:', probe.status);
									capturedUrl = cdnM3u8;
									videoInfo = 'noqual-' + probe.status + ':' + cdnM3u8.substring(0, 100);
								}
							} catch (e) {
								console.log('[video-url] no-qual err:', e.message);
								capturedUrl = cdnM3u8;
								videoInfo = 'noqual-err:' + cdnM3u8.substring(0, 100);
							}
						} else {
							capturedUrl = cdnM3u8;
							videoInfo = 'cdn-m3u8:' + cdnM3u8.substring(0, 120);
						}
					}

					// Try JW Player file: config pointing to an API endpoint
					if (!capturedUrl) {
						const fileM = playerHtml.match(/["']?file["']?\s*:\s*["'](https?:\/\/[^"']+)["']/i);
						if (fileM) {
							const fileUrl = fileM[1].replace(/&amp;/g, '&');
							if (/\.m3u8/i.test(fileUrl) && !isFebboxHost(fileUrl)) {
								capturedUrl = fileUrl;
								videoInfo = 'jw-file:' + fileUrl.substring(0, 120);
							} else if (!/\.(m3u8|mp4)/i.test(fileUrl)) {
								try {
									const r = await ses.fetch(fileUrl, {
										headers: { 'Referer': 'https://www.febcloud.com/' },
										redirect: 'manual',
										signal: AbortSignal.timeout(8000)
									});
									const loc = r.headers.get('location');
									if (loc && loc.includes('.m3u8')) {
										capturedUrl = loc;
										videoInfo = 'api-redir';
									} else if (r.ok) {
										const t = await r.text();
										const m = t.match(/(https?:\/\/[^\s"'<>]*\.m3u8[^\s"'<>]*)/);
										if (m) { capturedUrl = m[1]; videoInfo = 'api-body'; }
									}
								} catch {}
							}
						}
					}

					// Extract inline script content for debugging
					const inlineScripts = [...playerHtml.matchAll(/<script(?:\s[^>]*)?>(?!\s*$)([\s\S]*?)<\/script>/gi)]
						.map(m => m[1].trim()).filter(s => s.length > 10);
					const scriptSummary = inlineScripts.map(s => s.substring(0, 80)).join(' ## ');
					console.log('[video-url] html:', playerHtml.length + 'ch',
						'm3u8=' + allM3u8.length,
						'inline-scripts=' + inlineScripts.length,
						scriptSummary.substring(0, 500));
				}

				// 3. Quality-restricted? Try fetching from a real page context
				//    (in-page fetch shares session cookies + Chromium TLS, and
				//     onBeforeSendHeaders hides the Electron identity)
				if (capturedUrl && capturedUrl.includes('quality=')) {
					console.log('[video-url] quality-restricted, trying page-context fetch...');
					let ctxWin = null;
					try {
						ctxWin = new BrowserWindow({
							show: false, width: 800, height: 600,
							webPreferences: { session: ses, nodeIntegration: false, contextIsolation: true }
						});

						await new Promise(resolve => {
							ctxWin.webContents.on('dom-ready', resolve);
							ctxWin.loadURL(`https://www.febcloud.com/share/${shareKey}`);
							setTimeout(resolve, 8000);
						});

						const ctxHtml = await withTimeout(
							ctxWin.webContents.executeJavaScript(
								`fetch('/file/player',{method:'POST',` +
								`headers:{'Content-Type':'application/x-www-form-urlencoded','X-Requested-With':'XMLHttpRequest'},` +
								`body:${JSON.stringify(postBody)},` +
								`credentials:'include'` +
								`}).then(r=>r.text()).catch(()=>'')`
							),
							10000,
							''
						);

						if (ctxHtml && ctxHtml.length > 100) {
							const ctxUrls = [...ctxHtml.matchAll(/(https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*)/gi)]
								.map(m => m[1].replace(/&amp;/g, '&'));
							const ctxCdn = ctxUrls.find(u => !isFebboxHost(u));
							if (ctxCdn && !ctxCdn.includes('quality=')) {
								capturedUrl = ctxCdn;
								videoInfo = 'ctx-hd:' + ctxCdn.substring(0, 120);
								console.log('[video-url] page-context gave HD!');
							} else if (ctxCdn) {
								console.log('[video-url] page-context also restricted:', ctxCdn.substring(0, 150));
								videoInfo += '|ctx-q';
							} else {
								console.log('[video-url] page-context no m3u8 found');
							}
						}
					} catch (e) {
						console.log('[video-url] ctx err:', e.message);
					} finally {
						if (ctxWin) try { ctxWin.destroy(); } catch {}
					}
				}

				// 4. Hidden window: load player page with network interception — not when Febbox
				//    answered with a refusal ({"code":-1,"msg":"please login"}): the window gets the
				//    same answer, after 10 s of waiting, before the server's own sign-in is tried.
				const refused =
					(playerHtml.length < 800 && /^\s*\{[\s\S]*"code"\s*:\s*-?\d+/.test(playerHtml)) ||
					/"msg"\s*:\s*"(?:No fid|Please log in first|please login)/i.test(playerHtml);
				if (refused) videoInfo = 'refused:' + playerHtml.substring(0, 120);
				if (!capturedUrl && !refused) {
					hidden = new BrowserWindow({
						...unseenWindow(-9999, -9999),
						width: 1280,
						height: 720,
						// Off-screen on Windows/Linux, truly hidden on macOS; it still plays the Febbox page
						// (backgroundThrottling off and the visibility override below tell it that it is seen).
						// skipTaskbar keeps every Showbox link lookup out of the Windows taskbar.
						skipTaskbar: true,
						webPreferences: {
							session: ses,
							nodeIntegration: false,
							contextIsolation: true,
							autoplayPolicy: 'no-user-gesture-required',
							backgroundThrottling: false
						}
					});
					hidden.setSkipTaskbar(true);
					hidden.webContents.setAudioMuted(true);
					try {
						hidden.webContents.debugger.attach('1.3');
						hidden.webContents.debugger.sendCommand('Page.enable').catch(() => {});
						hidden.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
							source: "Object.defineProperty(document,'visibilityState',{get:()=>'visible',configurable:true});Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});"
						}).catch(() => {});
					} catch {}
					const hiddenId = hidden.webContents.id;
					let onCaptured = null;

					// Intercept requests to the HD CDN — only this window's, never the video already playing.
					ses.webRequest.onBeforeRequest(
						{ urls: ['*://*.shegu.net/*', '*://*/*.m3u8*'] },
						(details, callback) => {
							if (!capturedUrl && details.webContentsId === hiddenId &&
								details.url.includes('.m3u8') && !isFebboxHost(details.url)) {
								capturedUrl = details.url;
								console.log('[video-url] net-capture:', details.url.substring(0, 200));
								onCaptured?.();
							}
							callback({});
						}
					);

					try {
						// Navigate directly — session cookies are already present
						hidden.loadURL('https://www.febcloud.com/file/player', {
							postData: [{ type: 'rawData', bytes: Buffer.from(postBody) }],
							extraHeaders: 'Content-Type: application/x-www-form-urlencoded\nReferer: https://www.febcloud.com/'
						});

						// Wait for page load + script execution time, or less once the link is captured
						await new Promise(resolve => {
							onCaptured = resolve;
							const timer = setTimeout(resolve, 12000);
							hidden.webContents.on('did-finish-load', () => {
								clearTimeout(timer);
								setTimeout(resolve, 3000);
							});
						});

						// Poll JW Player (top frame + iframes)
						for (let i = 0; i < 12 && !capturedUrl; i++) {
							try {
								const url = await withTimeout(hidden.webContents.executeJavaScript(
									'(function(){' +
									'if(typeof jwplayer==="function"){try{var p=jwplayer().getPlaylistItem();if(p&&p.file)return p.file}catch(e){}}' +
									'try{var f=document.querySelectorAll("iframe");for(var j=0;j<f.length;j++){' +
									'try{var w=f[j].contentWindow;if(typeof w.jwplayer==="function"){var p2=w.jwplayer().getPlaylistItem();if(p2&&p2.file)return p2.file}}catch(e){}' +
									'}}catch(e){}' +
									'return""' +
									'})()'
								), 2000, '');
								if (url) { capturedUrl = url; videoInfo = 'jw:' + url.substring(0, 200); break; }
							} catch {}
							await new Promise(r => setTimeout(r, 500));
						}

						// Gather debug info if capture failed
						if (!capturedUrl) {
							try {
								videoInfo = await withTimeout(hidden.webContents.executeJavaScript(
									'(function(){var v=document.querySelector("video");var t=document.title||"";' +
									'var jw=typeof jwplayer;var ifs=document.querySelectorAll("iframe").length;' +
									'var sc=document.querySelectorAll("script[src]");' +
									'var srcs=[];for(var i=0;i<Math.min(sc.length,5);i++)srcs.push(sc[i].src.split("/").pop());' +
									'var loc=location.href.substring(0,100);' +
									'return(v?"vid:"+v.src.substring(0,100):"no-vid")+" t:"+t.substring(0,60)+' +
									'" jw:"+jw+" if:"+ifs+" sc:["+srcs.join(",")+"] url:"+loc;})()'
								), 2000, 'page did not answer');
							} catch (e) { videoInfo = 'err:' + (e.message || '').substring(0, 100); }
						}
					} finally {
						// The page plays the video muted; left open, it would stream in the background until restart.
						try { ses.webRequest.onBeforeRequest(null); } catch {}
						try { hidden.destroy(); } catch {}
						hidden = null;
					}
				}

				try {
					server.send({ type: 'get-video-url-result', id: message.id, playerHtml, dlText: '', capturedUrl, videoInfo: videoInfo + ' | ck:' + cookieNames });
				} catch {}
			} catch (e) {
				try { ses.webRequest.onBeforeRequest(null); } catch {}
				if (hidden) try { hidden.destroy(); } catch {}
				try {
					server.send({
						type: 'get-video-url-result',
						id: message.id,
						playerHtml: '',
						dlText: '',
						capturedUrl: '',
						videoInfo: '',
						error: e?.message || String(e)
					});
				} catch {}
			}
		}

		if (message?.type === 'debug-cookies') {
			try {
				const allCookies = await session.defaultSession.cookies.get({});
				const febCookies = allCookies
					.filter((c) => isFebboxCookie(c))
					.map((c) => ({
						name: c.name,
						domain: c.domain,
						path: c.path,
						secure: c.secure,
						httpOnly: c.httpOnly,
						sameSite: c.sameSite,
						valueLen: c.value?.length ?? 0
					}));
				try {
					server.send({ type: 'debug-cookies-result', id: message.id, cookies: febCookies });
				} catch {}
			} catch (e) {
				try {
					server.send({ type: 'debug-cookies-result', id: message.id, cookies: [], error: e?.message || String(e) });
				} catch {}
			}
		}

		if (message?.type === 'sync-cookies') {
			try {
				const allCookies = await session.defaultSession.cookies.get({});
				const febCookies = allCookies.filter(
					(c) => isFebboxCookie(c)
				);
				const token = febCookies.length
					? febCookies.map((c) => `${c.name}=${c.value}`).join('; ')
					: '';
				try {
					server.send({ type: 'sync-cookies-result', id: message.id, token });
				} catch {}
			} catch (e) {
				try {
					server.send({
						type: 'sync-cookies-result',
						id: message.id,
						token: '',
						error: e?.message || String(e)
					});
				} catch {}
			}
		}

		if (message?.type === 'site-fetch') {
			const answer = await siteFetch(String(message.url), message.options ?? {}).catch((e) => ({ status: 0, body: '', challenged: false, error: e?.message || String(e) }));
			try {
				server.send({ type: 'site-fetch-result', id: message.id, ...answer });
			} catch {}
		}

		if (message?.type === 'site-fetch-binary') {
			try {
				const response = await siteCheckSession().fetch(String(message.url), {
					method: message.options?.method ?? 'GET',
					headers: message.options?.headers,
					body: message.options?.body,
					credentials: 'include',
					signal: AbortSignal.timeout(20000)
				});
				const bytes = Buffer.from(await response.arrayBuffer());
				const contentType = response.headers.get('content-type') || '';
				const challenged = isCloudflareCheck(response.status, response.headers, bytes.subarray(0, 5000).toString('utf8'));
				let where = String(message.url);
				try { const u = new URL(where); where = u.host + u.pathname; } catch {}
				noteSiteCheck(`lookup-binary ${where} -> ${response.status}${challenged ? ' (check)' : ''}${contentType ? ' ' + contentType : ''}`);
				try {
					server.send({ type: 'site-fetch-binary-result', id: message.id, status: response.status, bodyBase64: bytes.toString('base64'), contentType, challenged });
				} catch {}
			} catch (e) {
				try {
					server.send({ type: 'site-fetch-binary-result', id: message.id, status: 0, bodyBase64: '', contentType: '', challenged: false, error: e?.message || String(e) });
				} catch {}
			}
		}

		if (message?.type === 'site-page') {
			const answer = await readSitePage(String(message.url), Boolean(message.autoSolve), Boolean(message.urgent)).catch((e) => ({ status: 0, body: '', challenged: false, error: e?.message || String(e) }));
			try {
				server.send({ type: 'site-page-result', id: message.id, ...answer });
			} catch {}
		}

		if (message?.type === 'site-page-hurry') hurrySitePage(String(message.url));

		if (message?.type === 'site-page-fetch') {
			const answer = await fetchFromSitePage(String(message.baseUrl), String(message.url), message.headers ?? {}, message.method, message.body, message.autoSolve, Boolean(message.binary)).catch((e) => ({ status: 0, body: '', challenged: false, error: e?.message || String(e) }));
			try {
				server.send({ type: 'site-page-fetch-result', id: message.id, ...answer });
			} catch {}
		}

		if (message?.type === 'site-auto-solve') {
			const answer = await autoSolveSiteCheck(String(message.name), String(message.url)).catch(() => ({ passed: false }));
			try {
				server.send({ type: 'site-auto-solve-result', id: message.id, ...answer });
			} catch {}
		}

		if (message?.type === 'site-clearance-cookies') {
			try {
				const ses = siteCheckSession();
				const cookies = await ses.cookies.get({ name: 'cf_clearance' }).catch(() => []);
				const now = Date.now() / 1000;
				const valid = cookies.filter(c => !c.expirationDate || c.expirationDate > now).map(c => ({ domain: c.domain, value: c.value }));
				server.send({ type: 'site-clearance-cookies-result', id: message.id, cookies: valid, userAgent: ses.getUserAgent() });
			} catch {
				server.send({ type: 'site-clearance-cookies-result', id: message.id, cookies: [] });
			}
		}

		if (message?.type === 'site-pass') {
			const answer = await passSiteCheck(String(message.name), String(message.url)).catch(() => ({ passed: false }));
			try {
				server.send({ type: 'site-pass-result', id: message.id, ...answer });
			} catch {}
		}

		if (message?.type === 'febbox-list') {
			const answer = await febboxList(String(message.url)).catch((e) => ({ status: 0, body: '', error: e?.message || String(e) }));
			try {
				server.send({ type: 'febbox-list-result', id: message.id, ...answer });
			} catch {}
		}

		if (message?.type === 'fetch-febbox') {
			try {
				const { net } = require('electron');
				const resp = await net.fetch(message.url, {
					method: message.options?.method ?? 'GET',
					headers: message.options?.headers,
					body: message.options?.body,
					credentials: 'include'
				});
				const body = await resp.text();
				try {
					server.send({
						type: 'fetch-febbox-result',
						id: message.id,
						status: resp.status,
						body
					});
				} catch {}
			} catch (e) {
				try {
					server.send({
						type: 'fetch-febbox-result',
						id: message.id,
						status: 0,
						body: '',
						error: e?.message || String(e)
					});
				} catch {}
			}
		}
	});

	// A message sent just as the server stops ("Channel closed") is reported here, not thrown:
	// with nothing listening it became Windows' "A JavaScript error occurred" box.
	server.on('error', (error) => console.warn('[server]', error?.message || error));
	server.stdout?.on('data', (chunk) => {
		const said = String(chunk).trim();
		console.log('[server]', said);
		// The server says "Listening on http://…" the moment it can answer. Hearing it is instant,
		// where polling for it only noticed up to 250 ms later (waitForServer below).
		if (said.includes('Listening on')) sayServerListening();
	});
	let lastWords = '';
	server.stderr?.on('data', (chunk) => {
		console.error('[server]', String(chunk).trim());
		lastWords = (lastWords + chunk).slice(-1200);
	});

	// Stopped without being asked to: started again. Straight after an update the old server can still hold
	// the port for a moment, and the new one exits at once. Later, an error ended it: until 2026-12-14 that
	// one wasn't started again, and the window stayed open with nothing behind it.
	const startedAt = Date.now();
	const child = server;
	child.once('exit', (code, signal) => {
		const stopping = () => quitting || movingData || restartingForUpdate || server !== child;
		if (stopping() || WINDOWS_CLOSING.has(code | 0)) return;
		const ran = Date.now() - startedAt;
		const inUse = ran > 60_000;
		// The same external kill wave that took the page or utility processes (code 1, nothing said):
		// still start the server again, but don't file it as an app error on its own.
		const externalWave = code === 1 && !lastWords.trim() && Date.now() - lastOrdinaryKill < 10_000;
		if (inUse) {
			serverRestarts = 0;
			const said = lastWords.trim().split('\n').filter((line) => !/Warning:|--trace-/.test(line)).slice(-8).join(' | ');
			if (!externalWave) noteMainError(`server stopped after ${Math.round(ran / 60_000)} min (${signal ?? `code ${code}`}), started again: ${said || 'it said nothing'}`);
		}
		if (serverRestarts >= 5) return;
		serverRestarts += 1;
		console.warn(`[server] stopped (code ${code}); starting it again`);
		setTimeout(() => {
			if (!stopping()) startServer(inUse);
		}, 1500);
	});
}

let serverRestarts = 0;
/** Set once Catalog starts closing, so a server stopping on purpose isn't restarted. */
let quitting = false;
/** Closing because its window was closed. (An update or a move opens Catalog again itself.) */
let closedByHand = false;

function drainServer() {
	const child = server;
	if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			resolve(true);
		};
		child.once('exit', done);
		const timer = setTimeout(() => {
			resolve(false);
			// The close request may still be draining. Bring the server back if we aborted.
			child.once('exit', () => {
				if (!quitting && server === child) startServer();
			});
		}, 35_000);
		child.send({ type: 'desktop-shutdown' }, (error) => {
			if (error && child.connected) {
				clearTimeout(timer);
				child.removeListener('exit', done);
				resolve(false);
			}
		});
	});
}

/**
 * Renders one of our own pages to a PDF.
 *
 * A hidden window, Chromium's own PDF engine, and the page's `@media print`
 * rules — the same thing the print dialog would have done, without depending
 * on a printer driver to produce a readable file.
 */
async function makePdf(id, path) {
	const reply = (extra) => {
		try {
			server?.send({ type: 'pdf-done', id, ...extra });
		} catch {
			// The server went away while we were rendering.
		}
	};

	let win = null;

	try {
		win = new BrowserWindow({
			show: false,
			webPreferences: { nodeIntegration: false, contextIsolation: true, javascript: true }
		});

		await win.loadURL(ORIGIN + path);

		const data = await win.webContents.printToPDF({
			pageSize: 'A4',
			printBackground: false,
			margins: { marginType: 'default' }
		});

		reply({ data: data.toString('base64') });
	} catch (error) {
		reply({ error: String(error?.message || error) });
	} finally {
		win?.destroy();
	}
}

/* ------------------------------------------------- updating an installed app */

let updater = null;
/** The version downloaded and waiting to be installed. */
let readyVersion = null;
let restartingForUpdate = false;

/** On a Mac, Catalog's own updater instead (electron/macUpdate.cjs says why). */
const macUpdater =
	process.platform === 'darwin'
		? require('./macUpdate.cjs').createMacUpdater({
				app,
				send: (state) => {
					if (state.status === 'ready') readyVersion = state.version ?? null;
					try {
						console.log('[update]', state.status, state.percent ?? '', state.version ?? '');
						server?.send({ type: 'update-state', state });
					} catch {}
				},
				log: updateLog
			})
		: null;

/**
 * What the updater did, kept in %APPDATA%\Catalog\update.log (the last 200 lines), so an update
 * that won't install on someone's PC can be looked into afterwards.
 */
function updateLog(line) {
	try {
		const file = path.join(app.getPath('userData'), 'update.log');
		const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-199) : [];
		fs.writeFileSync(file, [...old, `${new Date().toISOString()} ${line}`].join('\n') + '\n');
	} catch {}
}

/** Whether Catalog can write to its own folder without asking Windows' permission. */
function canWriteAppFolder() {
	try {
		// On Linux, Catalog runs from inside its AppImage (a read-only folder); an update replaces
		// the AppImage file itself, so it's the AppImage's own folder that must be writable.
		const folder = process.platform === 'linux' && process.env.APPIMAGE ? path.dirname(process.env.APPIMAGE) : path.dirname(process.execPath);
		const probe = path.join(folder, `.write-test-${process.pid}`);
		fs.writeFileSync(probe, '');
		fs.unlinkSync(probe);
		return true;
	} catch {
		return false;
	}
}

const attemptFile = () => path.join(app.getPath('userData'), 'update-attempt.json');

function rememberUpdateAttempt() {
	try {
		fs.writeFileSync(attemptFile(), JSON.stringify({ from: app.getVersion(), to: readyVersion, at: Date.now() }));
	} catch {}
}

/**
 * At start: did the last install take? If Catalog is still the version it was updating from,
 * it didn't — the page then says so and offers the installer to download.
 */
function reportFailedUpdate() {
	let attempt = null;
	try {
		attempt = JSON.parse(fs.readFileSync(attemptFile(), 'utf8'));
		fs.unlinkSync(attemptFile());
	} catch {
		return;
	}
	if (!attempt?.to || attempt.to === app.getVersion()) {
		updateLog(`now on ${app.getVersion()}: the update worked`);
		return;
	}
	if (attempt.from !== app.getVersion() || Date.now() - attempt.at > 24 * 60 * 60 * 1000) return;
	updateLog(`still on ${app.getVersion()}: ${attempt.to} did not install`);
	server?.send({ type: 'update-failed', version: attempt.to });
}

/**
 * Loaded only when it's needed. A build made from source has no release feed
 * to look at, and asking for one throws.
 */
function autoUpdater() {
	if (updater) return updater;

	updater = require('electron-updater').autoUpdater;
	updater.autoDownload = true;
	// Installed on closing, quietly — except where the folder needs Windows' permission, where a
	// quiet install can't work: there it's only the Update button, with the installer showing.
	updater.autoInstallOnAppQuit = process.platform !== 'win32' && canWriteAppFolder();
	let downloadVersion = null;
	let fullDownload = false;
	let progressBucket = -1;
	let lastProgressAt = 0;
	updater.logger = {
		info: (m) => updateLog(String(m)),
		warn: (m) => updateLog(`warn: ${m}`),
		error: (m) => {
			updateLog(`error: ${m}`);
			if (downloadVersion && String(m).startsWith('Cannot download differentially, fallback to full download:')) {
				fullDownload = true;
				progressBucket = -1;
				send({ status: 'downloading', version: downloadVersion, fullDownload: true });
			}
		},
		debug: () => {}
	};

	const send = (state) => {
		try {
			console.log('[update]', state.status, state.percent ?? '', state.version ?? '');
			server?.send({ type: 'update-state', state });
		} catch {}
	};

	// A check that GitHub fails is tried again twice, 15 s apart, before it says so: GitHub answered
	// the release's latest.yml with "504" two times in three for an evening, and every check said
	// "Could not check for updates" (2026-11-08).
	let checking = false;
	let retries = 0;
	updater.on('checking-for-update', () => {
		checking = true;
		send({ status: 'checking' });
	});
	updater.on('update-not-available', () => {
		checking = false;
		retries = 0;
		send({ status: 'none', version: app.getVersion() });
	});
	updater.on('update-available', (info) => {
		checking = false;
		retries = 0;
		downloadVersion = info?.version;
		fullDownload = false;
		progressBucket = -1;
		lastProgressAt = 0;
		send({ status: 'downloading', version: info?.version, percent: 0 });
	});
	updater.on('download-progress', (progress) => {
		const percent = Number.isFinite(progress.percent) ? Math.floor(progress.percent) : undefined;
		const progressAt = Date.now();
		const bucket = Math.floor((percent ?? 0) / 10);
		if (bucket !== progressBucket || (lastProgressAt && progressAt - lastProgressAt > 5000)) {
			updateLog(`download ${progress.transferred}/${progress.total} bytes (${percent ?? '?'}%; ${fullDownload ? 'full retry' : 'updater progress'})`);
			progressBucket = bucket;
		}
		lastProgressAt = progressAt;
		send({ status: 'downloading', version: downloadVersion, percent, progressAt, fullDownload });
	});
	updater.on('update-downloaded', (info) => {
		updateLog(`update ${info?.version ?? '?'} ready; last progress ${lastProgressAt ? `${Date.now() - lastProgressAt} ms ago` : 'not reported'}`);
		readyVersion = info?.version ?? null;
		downloadVersion = null;
		send({ status: 'ready', version: info?.version });
	});
	updater.on('error', (error) => {
		if (restartingForUpdate && !quitting) {
			restartingForUpdate = false;
			if (server?.exitCode !== null) startServer();
		}
		if (checking && retries < 2) {
			retries++;
			updateLog(`check failed (${String(error?.message || error).split('\n')[0]}); trying again in 15 s`);
			setTimeout(() => updater.checkForUpdates().catch(() => {}), 15_000);
			return;
		}
		checking = false;
		retries = 0;
		send({ status: 'error', message: String(error?.message || error) });
	});

	return updater;
}

function checkForUpdates() {
	if (SOURCE_MODE || !app.isPackaged) return;
	if (macUpdater) return void macUpdater.check();

	autoUpdater()
		.checkForUpdates()
		.catch((error) => console.error('[update]', error?.message || error));
}

/**
 * Resolved the moment the server says it's listening (its own line on stdout, read in startServer).
 * Polling is only the fallback, for a server that somehow starts without saying so.
 */
let sayServerListening = () => {};
let serverListening = null;
function freshServerListening() {
	serverListening = new Promise((resolve) => {
		sayServerListening = resolve;
	});
}
freshServerListening();

/** Wait for the server to answer, so we never show a blank window. */
function waitForServer(timeoutMs = 20000) {
	const deadline = Date.now() + timeoutMs;

	const polled = new Promise((resolve, reject) => {
		const attempt = () => {
			const request = http.get(`${ORIGIN}/`, (response) => {
				response.resume();
				resolve();
			});

			request.on('error', () => {
				if (Date.now() > deadline) reject(new Error('Server did not start in time.'));
				else setTimeout(attempt, 250);
			});
		};

		attempt();
	});

	// Whichever comes first; the poll's rejection still reports a server that never started.
	return Promise.race([serverListening, polled]);
}

/**
 * Home's page module graph, loaded by the server before anyone asks for it.
 *
 * The first visit to a page makes its server build the module graph behind it, and Home's is the
 * biggest in the app: cold it took 2.3 s, warm 17 ms. Since Home is also the page Catalog opens on,
 * that cost landed on the one visit guaranteed to happen. Asking for it here, while Electron is
 * still putting the window together, means the person's own first visit is the warm one.
 */
function warmHomePage() {
	for (const path of ['/new', '/?cat=']) {
		try {
			const request = http.get(`${ORIGIN}${path}`, { headers: { accept: 'text/html' } }, (response) => response.resume());
			request.on('error', () => {});
		} catch {}
	}
}

/**
 * A request made by another site's own player inside a Catalog page (YouTube's for a title page's
 * trailer), or for one, or to the Library of Congress, which
 * lets any page play its films. The rules below give every outside XHR Febbox's Referer and Origin
 * and a wildcard CORS answer so streams play; these need neither and are left as they are.
 * (Hope's "This video is unavailable" on 2026-12-03 was the channel refusing other sites, the
 * same in a plain browser: TitleTrailer.svelte moves to the next trailer for that.)
 */
function fromSitePlayer(details) {
	const itsOwn = (address) => /^https:\/\/([a-z0-9-]+\.)*(youtube\.com|youtube-nocookie\.com|nfb\.ca|arte\.tv|loc\.gov|beta\.cno\.to|flixcloud\.cc|www\.animegg\.org)\//i.test(address || '');
	let frameUrl = '';
	try {
		frameUrl = details.frame?.url || '';
	} catch {}
	return itsOwn(details.url) || itsOwn(details.referrer) || itsOwn(frameUrl);
}

/**
 * The usual right-click menu for typing: the desktop app has none of its own, so a text box
 * couldn't be pasted into with the mouse (a key pasted from elsewhere had to be typed by hand
 * if Ctrl+V didn't work). Also Copy on selected text anywhere. Places that have their own
 * right-click menu (posters, tabs) keep theirs: they stop this one from opening.
 */
function addTextMenu(contents) {
	contents.on('context-menu', (_event, params) => {
		const items = [];
		// A picture, also one inside something being typed in (a note's pictures: Copy was greyed
		// out there, since only selected text counted, and nothing could be pasted into other apps).
		const picture = params.mediaType === 'image' && params.hasImageContents;
		if (picture && params.isEditable) {
			items.push({ label: say('Copy image'), click: () => contents.copyImageAt(params.x, params.y) }, { type: 'separator' });
		}
		if (params.isEditable) {
			const can = params.editFlags;
			items.push(
				{ role: 'undo', label: say('Undo'), enabled: can.canUndo },
				{ role: 'redo', label: say('Redo'), enabled: can.canRedo },
				{ type: 'separator' },
				{ role: 'cut', label: say('Cut'), enabled: can.canCut },
				{ role: 'copy', label: say('Copy'), enabled: can.canCopy },
				{ role: 'paste', label: say('Paste'), enabled: can.canPaste },
				{ type: 'separator' },
				{ role: 'selectAll', label: say('Select all'), enabled: can.canSelectAll }
			);
		} else {
			if (params.selectionText.trim()) items.push({ role: 'copy', label: say('Copy') });
			if (picture) {
				items.push({ label: say('Copy image'), click: () => contents.copyImageAt(params.x, params.y) });
			}
		}
		if (items.length) Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(contents) ?? undefined });
	});
}

function createWindow() {
	drawnBar = savedBar();
	window = new BrowserWindow({
		width: 1180,
		height: 820,
		minWidth: 420,
		minHeight: 500,
		show: false,
		backgroundColor: drawnBar?.color ?? '#111614',
		...(drawnBar ? { titleBarStyle: 'hidden', titleBarOverlay: { color: drawnBar.color, symbolColor: drawnBar.symbol, height: BAR_HEIGHT } } : {}),
		autoHideMenuBar: true,
		// A multi-size .ico so Windows picks the right one instead of
		// squashing a 512px image down to taskbar size.
		icon: iconPath(),
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			webviewTag: true,
			preload: mainPreload,
			backgroundThrottling: true
		}
	});

	// The page makes room for the bar from its first frame (src/app.css html.has-titlebar).
	if (drawnBar) window.webContents.on('dom-ready', () => window.webContents.executeJavaScript("document.documentElement.classList.add('has-titlebar')").catch(() => {}));

	// Keep playback timers at full speed, including muted video. Idle renderers can sleep.
	const renderer = window.webContents;
	renderer.on('media-started-playing', () => renderer.setBackgroundThrottling(false));
	renderer.on('media-paused', () => renderer.setBackgroundThrottling(true));
	window.once('ready-to-show', () => window.show());
	// Closing Catalog's window closes Catalog — the hidden windows it uses for lookups (Movy,
	// preview pictures for a TV, hearing a sound track) don't keep it running unseen. They did:
	// opening it again then found that copy, reached for its closed window and crashed
	// ("Object has been destroyed"), until the hidden work finished hours later.
	window.on('closed', () => {
		window = null;
		if (quitting) return;
		closedByHand = true;
		app.quit();
	});
	addTextMenu(window.webContents);
	escapeInFullscreen(window);
	attachTwitchGuests(window.webContents);
	window.loadURL(ORIGIN);

	// "ready-to-show" never comes if the first load fails (the server not quite up yet,
	// straight after an update), which left Catalog running with no window at all.
	// Show it regardless, and keep trying the page until the server answers.
	const shown = window;
	setTimeout(() => {
		if (!shown.isDestroyed() && !shown.isVisible()) shown.show();
	}, 4000);
	let reloads = 0;
	shown.webContents.on('did-navigate', () => (reloads = 0));
	shown.webContents.once('did-finish-load', () => checkWindowDraws(shown));
	shown.webContents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
		// -3: a page left while its pictures were still coming. The next one is already on its way, and
		// this sent the window Home a second after it opened (found 2026-12-12).
		if (code === -3) return;
		if (!isMainFrame || !url.startsWith(ORIGIN) || reloads >= 30 || shown.isDestroyed()) return;
		reloads += 1;
		if (!shown.isVisible()) shown.show();
		setTimeout(() => {
			// (The page asked for, as the server may just be starting again; Home when that doesn't help.)
			if (!shown.isDestroyed()) shown.loadURL(reloads <= 15 ? url : ORIGIN).catch(() => {});
		}, 1000);
	});

	// Febbox login needs its own window — Google OAuth blocks iframes.
	// The child window shares the default session, so cookies carry over.
	// Signing in another account (Settings → Services, "#catalog-more"): a window of its own
	// cookie store, so the main account stays signed in. That one is opened here, not by the page:
	// Electron gives a window the page opens the page's own cookie store whatever it's told, so the
	// "other" account signed in over the main one and was saved as it (2026-11-08).
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (url === ORIGIN + '/twitch?window=1' && window.webContents.getURL().split('?')[0] === ORIGIN + '/twitch') {
			openTwitchWindow(window);
			return { action:'deny' };
		}
		const signIn = { width: 500, height: 700, autoHideMenuBar: true, icon: iconPath() };
		if (isFebbox(url) && url.includes('#catalog-more')) {
			const own = new BrowserWindow({ ...signIn, parent: window, webPreferences: { partition: 'febbox-signin' } });
			watchSignIn(own, url);
			return { action: 'deny' };
		}
		if (isFebbox(url)) return { action: 'allow', overrideBrowserWindowOptions: signIn };
		// Catasong's Spotify links open the Spotify app when it's installed, like Discord's do. Only
		// this one shape becomes an app link (spotify:search:…, built from the address here), so it
		// can't be used to start anything else.
		const spotifySearch = /^https:\/\/open\.spotify\.com\/search\/([^/?#]+)$/.exec(url);
		if (spotifySearch && app.getApplicationNameForProtocol('spotify://')) {
			shell.openExternal(`spotify:search:${spotifySearch[1]}`);
			return { action: 'deny' };
		}
		// A source under a title: its page there is worked out by Catalog, then opens in the browser. (It's one
		// of Catalog's own addresses, which the line below never opens, so clicking one did nothing.)
		if (url.startsWith(`${ORIGIN}/api/sources/open?`)) {
			void openSourcePage(window, url);
			return { action: 'deny' };
		}
		// Only web and mail links go to the computer's own programs: any other kind (file:, or a
		// program's own link type) could start something on the computer (2026-11-16).
		if (!url.startsWith(ORIGIN) && /^(https?|mailto):/i.test(url)) shell.openExternal(url);
		return { action: 'deny' };
	});

	// Only Catalog's own pages may replace the main window, which carries the privileged preload
	// bridge: a page that somehow navigated it elsewhere would take that bridge with it. Web and
	// mail links open in the computer's own programs instead.
	const keepMainWindow = (event, target, isMainFrame = true) => {
		if (!isMainFrame || ownAddress(target)) return;
		event.preventDefault();
		if (/^(https?|mailto):/i.test(target)) shell.openExternal(target);
	};
	window.webContents.on('will-navigate', (event, target) => keepMainWindow(event, target));
	window.webContents.on('will-redirect', (event, target, _inPlace, isMainFrame) => keepMainWindow(event, target, isMainFrame !== false));

	window.webContents.on('did-create-window', (childWindow) => watchSignIn(childWindow));
}

let riveSourceWindow = null;

/** Rive's site only opens with the cf_clearance kept in Catalog's own Rive partition. */
async function openRiveSourcePage(page) {
	try { await autoSolveSession('Rive', page, 'persist:rive'); } catch {}
	if (riveSourceWindow && !riveSourceWindow.isDestroyed()) {
		await riveSourceWindow.loadURL(page).catch(() => {});
		riveSourceWindow.show();
		riveSourceWindow.focus();
		return;
	}
	const win = new BrowserWindow({
		width: 1280,
		height: 800,
		title: 'Rive · Catalog',
		autoHideMenuBar: true,
		webPreferences: { partition: 'persist:rive', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
	});
	riveSourceWindow = win;
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.webContents.on('will-navigate', (event, target) => {
		try {
			if (!RIVE_OWN.test(new URL(target).hostname)) event.preventDefault();
		} catch { event.preventDefault(); }
	});
	win.on('closed', () => { if (riveSourceWindow === win) riveSourceWindow = null; });
	win.loadURL(page).catch(() => {});
}

/** Opens a title's page on a source's website (src/routes/api/sources/open) in the computer's browser. */
async function openSourcePage(window, url) {
	try {
		const answer = await window.webContents.session.fetch(`${url}&where=1`, { credentials: 'include', signal: AbortSignal.timeout(20_000) });
		const page = (await answer.json()).url;
		if (!/^https:\/\//i.test(page)) return;
		const source = (new URL(url).searchParams.get('source') ?? '').toLowerCase();
		if (source === 'rive' && /^https:\/\/rivestream\.st(?:\/|$)/i.test(page)) await openRiveSourcePage(page);
		else await shell.openExternal(page);
	} catch (problem) {
		console.error('Could not open the source page:', problem?.message ?? problem);
	}
}

/**
 * Escape while the page is full screen (the player): Electron used to leave full screen before the
 * page heard the key, so Escape in the chat box took you out of full screen instead of closing the
 * box (2026-11-23). Now the page hears it first; the chat box, a menu or the player takes it, and
 * full screen is left only when nothing did.
 */
function escapeInFullscreen(win) {
	let pageFullscreen = false;
	win.on('enter-html-full-screen', () => (pageFullscreen = true));
	win.on('leave-html-full-screen', () => (pageFullscreen = false));
	win.webContents.on('before-input-event', (event, input) => {
		// Forward standalone Ctrl down/up so secret-mode Ctrl-peek still works when a native <select> popup is open.
		if (input.key === 'Control' && !input.isAutoRepeat && (input.type === 'keyDown' || input.type === 'keyUp')) {
			const phase = input.type === 'keyDown' ? 'down' : 'up';
			win.webContents
				.executeJavaScript(`window.dispatchEvent(new CustomEvent('catalog-ctrl',{detail:'${phase}'}))`, false)
				.catch(() => {});
		}
		if (!pageFullscreen || input.type !== 'keyDown' || input.key !== 'Escape') return;
		event.preventDefault();
		win.webContents
			.executeJavaScript(
				`(() => {
					const key = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
					(document.activeElement || document.body).dispatchEvent(key);
					if (!key.defaultPrevented && document.fullscreenElement) document.exitFullscreen().catch(() => {});
				})()`
			)
			.catch(() => {});
	});
}

/**
 * A Febbox sign-in window, watched until someone is signed in (then closed, and the sign-in sent
 * to the server). `startAt`: a window made here for another account, loaded once its cookie store
 * is clear.
 */
async function watchSignIn(childWindow, startAt = '') {
	{
		addTextMenu(childWindow.webContents);
		const loginSession = childWindow.webContents.session;
		const another = loginSession !== session.defaultSession;
		// Use a regular Chrome User-Agent — Electron's default UA contains
		// "Electron/38" which some sites (including Google OAuth) reject.
		const chromeUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
		childWindow.webContents.setUserAgent(chromeUA);

		// Clear stale febbox cookies so the OAuth flow starts clean (another account's window:
		// everything from the last time, Google's sign-in too, so it can be someone else).
		if (another) await loginSession.clearStorageData().catch(() => {});
		try {
			const stale = await loginSession.cookies.get({});
			for (const c of stale) {
				if (isFebboxCookie(c)) {
					const scheme = c.secure ? 'https' : 'http';
					const dom = c.domain.startsWith('.') ? c.domain.slice(1) : c.domain;
					await loginSession.cookies.remove(`${scheme}://${dom}${c.path}`, c.name).catch(() => {});
				}
			}
			console.log('[login] cleared stale febbox cookies');
		} catch {}

		// Diagnostic logging — every navigation and cookie change is
		// recorded so we can see exactly where the OAuth flow breaks.
		const navLog = [];
		const cookieChanges = [];

		childWindow.webContents.on('did-navigate', (_e, url, httpCode) => {
			navLog.push({ url: url.substring(0, 120), status: httpCode });
			console.log(`[login] nav ${httpCode}: ${url.substring(0, 120)}`);
		});

		childWindow.webContents.on('did-redirect-navigation', (_e, url, _isInPlace, _isMainFrame, _frameProcessId, _frameRoutingId, isMainFrame) => {
			if (!isMainFrame) return;
			navLog.push({ url: url.substring(0, 120), status: 'redirect' });
			console.log(`[login] redirect → ${url.substring(0, 120)}`);
		});

		const cookieListener = (_e, cookie, cause, removed) => {
			if (isFebboxCookie(cookie)) {
				cookieChanges.push({ name: cookie.name, domain: cookie.domain, cause, removed });
				console.log(`[login] cookie ${removed ? 'DEL' : 'SET'}: ${cookie.name} @ ${cookie.domain} (${cause})`);
			}
		};
		loginSession.cookies.on('changed', cookieListener);

		/** Tells the server (and so Settings, which asks it) about this window: its sign-in, or how it stands. */
		function tellServer(fields) {
			const body = JSON.stringify({ more: another, ...fields });
			const req = http.request(`${ORIGIN}/api/watch/save-token`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
			});
			req.on('error', () => {});
			req.write(body);
			req.end();
		}
		// Settings waits on this, not on its own view of the window: Google's sign-in pages cut the
		// window off from Settings, which then saw it as closed while it was still open (2026-11-08).
		tellServer({ stage: 'open' });

		// `confirmed`: Febbox's own page said signed in (the server needn't ask again, which its
		// Cloudflare check can turn away); `name`: the account's name or email there. False when
		// there was nothing to send (no Febbox cookies: nobody signed in).
		async function captureCookies(confirmed = false, name = '') {
			try {
				const allCookies = await loginSession.cookies.get({});
				const cookies = allCookies.filter(
					(c) => isFebboxCookie(c)
				);
				if (!cookies.length) return false;

				const cookieStr = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
				tellServer({ token: cookieStr, confirmed, name });
				return true;
			} catch (e) {
				console.error('[app] cookie capture failed:', e?.message || e);
				return false;
			}
		}

		// Poll for a signed-in session and close the window as soon as there is one. It used to
		// cover the window with a "LOGIN DIAGNOSTICS" screen after ten seconds on any Febbox page
		// that wasn't /login — which is where the email code is typed with 2-step verification,
		// so signing in that way took several tries. The log still goes to the console.
		let captured = false;
		let pollCount = 0;
		const loginPoll = setInterval(async () => {
			if (captured || childWindow.isDestroyed()) {
				clearInterval(loginPoll);
				return;
			}
			try {
				const url = await childWindow.webContents.executeJavaScript('window.location.href');
				if (!isFebboxHost(url)) return;

				pollCount++;
				const result = await childWindow.webContents.executeJavaScript(`
					fetch('/console/user_info', { credentials: 'include' })
						.then(function(r) { return r.text(); })
						.then(function(t) {
							try {
								var d = JSON.parse(t);
								if (d.code !== 1) return 'no:' + d.code;
								var u = d.user || d.data || {};
								return 'ok|' + (u.email || u.username || u.nickname || '');
							}
							catch(e) { return 'html'; }
						})
						.catch(function(e) { return 'err:' + e.message; })
				`);
				console.log(`[login] poll #${pollCount}: ${String(result).split('|')[0]}`);
				if (String(result).startsWith('ok')) {
					captured = true;
					clearInterval(loginPoll);
					console.log('[login] session confirmed — capturing cookies');
					await captureCookies(true, String(result).slice(3));
					childWindow.close();
				} else if (pollCount === 30) {
					console.log('[login] still not signed in after a minute', JSON.stringify({ navigations: navLog.slice(-8), cookieChanges: cookieChanges.slice(-8) }));
				}
			} catch {
				// Window navigating or destroyed
			}
		}, 1000);

		setTimeout(() => {
			clearInterval(loginPoll);
			loginSession.cookies.removeListener('changed', cookieListener);
		}, 300000);

		childWindow.on('closed', () => {
			clearInterval(loginPoll);
			loginSession.cookies.removeListener('changed', cookieListener);
			if (!captured) captureCookies().then((sent) => sent || tellServer({ stage: 'closed' }));
		});
		if (startAt && !childWindow.isDestroyed()) childWindow.loadURL(startAt).catch(() => {});
	}
}

// One window only — launching again focuses the one already open.
if (!ownsInstance) {
	app.quit();
} else {
	app.on('second-instance', () => {
		// Closed a moment ago and still finishing (closeDown): it starts again once it has.
		if (quitting) {
			if (closedByHand) app.relaunch();
			closedByHand = false;
			return;
		}
		// Its window was closed while hidden work went on: a new one rather than a crash.
		if (!window || window.isDestroyed()) {
			if (app.isReady()) createWindow();
			return;
		}
		if (window.isMinimized()) window.restore();
		window.focus();
	});

	app.whenReady().then(async () => {
		/**
		 * A finished update gets installed before anything else happens.
		 *
		 * Waiting for the app to close is fragile — it can be reopened, or never
		 * closed at all, and a built update then sits unused for days. Catching
		 * it here means the worst case is one extra restart: the window never
		 * opens, the helper swaps, and Catalog comes back on the new version.
		 *
		 * First of all, because nothing below should start a server for an app that is about to
		 * step aside for the helper.
		 */
		const pending = pendingUpdate();

		if (pending) {
			/**
			 * A helper already waiting is not a reason to start another.
			 *
			 * This is what broke the 1.6.0 update. The helper sat waiting for
			 * Catalog to close; every launch spawned a rival that exited on the
			 * lock within milliseconds, `startHelper` reported success because
			 * spawning hadn't thrown, and the app quit anyway — burning an
			 * attempt each time. Three launches in ten seconds spent the whole
			 * budget without a single real swap, and the update declared itself
			 * uninstallable while a perfectly good helper was still waiting.
			 *
			 * If someone is genuinely on the job, the useful thing to do is get
			 * out of their way.
			 */
			if (helperWorking()) {
				console.log('[app] an update is being installed — stepping aside');
				showInstalling(pending.version);
				return;
			}

			if (startHelper(pending.staged)) {
				noteAttempt(pending);
				console.log(`[app] installing ${pending.version || 'an update'} before starting`);
				showInstalling(pending.version);
				return;
			}
		}

		// The server is a process of its own and needs none of the setup below, so it's started
		// first: its half-second of boot then runs while Electron does the rest, instead of after.
		startServer();
		startTvDiscovery();
		// The CDM is still there before the window is (DRM playback needs it), but it downloads
		// alongside the server and the setup below rather than ahead of them: awaited further down.
		const cdm = widevineCdm();

		Menu.setApplicationMenu(null);
		// Smooth video beside a game that keeps the graphics card busy (electron/gpuPriority.cjs).
		require('./gpuPriority.cjs').keepGpuPriorityHigh();
		// Names looked up over HTTPS first (Cloudflare, then Google), the computer's own DNS only if
		// neither answers: a provider's DNS block can't hide a source from the hidden windows
		// (Movy, Vidfast, Febbox, Live TV). The server does the same (src/lib/server/secureDns.ts).
		try {
			app.configureHostResolver({ secureDnsMode: 'automatic', secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query'] });
		} catch {}

		// What pages remember (localStorage: each show's audio and subtitles, volume) written to the
		// disk every minute, not only whenever Chromium gets to it: the owner's copy had kept none of
		// it since 2026-10-10, so Dungeon Meshi came back in the dub after each update (2026-10-31).
		setInterval(() => {
			try { session.defaultSession.flushStorageData(); } catch {}
		}, 60_000);

		// Permissions the default session (Catalog's own windows, and the external sign-in windows
		// sharing it) may be granted: only the few Catalog's pages use, and only from Catalog's origin.
		// Everything else (camera, microphone, location, clipboard-read, MIDI and so on) is refused.
		const ALLOWED_PERMISSIONS = new Set(['notifications', 'fullscreen', 'clipboard-sanitized-write', 'keyboardLock', 'mediaKeySystem']);
		const mayAllow = (contents, permission, requesting) => {
			if (!ALLOWED_PERMISSIONS.has(permission)) return false;
			if (requesting && !ownAddress(requesting)) return false;
			// Permission checks for notifications and cross-origin subframes come in with no
			// contents: the requesting origin is the only thing that can be checked then.
			if (!contents) return Boolean(requesting && ownAddress(requesting));
			try {
				return ownAddress(contents.getURL());
			} catch {
				return false;
			}
		};
		session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
			callback(mayAllow(contents, permission, details?.requestingUrl));
		});
		session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
			return mayAllow(contents, permission, details?.requestingUrl || requestingOrigin);
		});

		// Strip framing restrictions so febbox loads inside webviews,
		// and inject CORS headers on external CDN responses so HLS.js
		// can fetch playlists and segments from any streaming domain.
		session.defaultSession.webRequest.onHeadersReceived(
			{ urls: ['http://*/*', 'https://*/*'] },
			(details, callback) => {
				const url = details.url;

				// Never touch our own server, or another site's player (a title page's trailer)
				if (url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:') || fromSitePlayer(details)) {
					callback({});
					return;
				}

				// Febbox: strip frame restrictions on subframes only; native media still needs CORS.
				const febbox = isFebbox(url);
				if (febbox && details.resourceType === 'subFrame') {
					const headers = { ...details.responseHeaders };
					delete headers['x-frame-options'];
					delete headers['X-Frame-Options'];
					delete headers['content-security-policy'];
					delete headers['Content-Security-Policy'];
					callback({ responseHeaders: headers });
					return;
				}

				// External CDN (shegu.net, etc.): add CORS for media/XHR
				if (details.resourceType === 'media' || (!febbox && (
					details.resourceType === 'xmlhttprequest' ||
					details.resourceType === 'other'))) {
					const headers = { ...details.responseHeaders };
					// Replaced, not added beside the server's own (often "Access-Control-Allow-Origin"):
					// two of them read as "*, *", which fails a CORS media request (2026-10-23).
					for (const name of Object.keys(headers)) {
						if (/^access-control-allow-(origin|headers|methods)$/i.test(name)) delete headers[name];
					}
					headers['access-control-allow-origin'] = ['*'];
					headers['access-control-allow-headers'] = ['*'];
					headers['access-control-allow-methods'] = ['GET, HEAD, POST, OPTIONS'];
					callback({ responseHeaders: headers });
					return;
				}

				callback({});
			}
		);

		// Spoof Referer/Origin for febbox webview requests and for ALL
		// external media/XHR so HLS.js streams load at full quality
		// regardless of which CDN domain febbox routes them through.
		session.defaultSession.webRequest.onBeforeSendHeaders(
			{ urls: ['http://*/*', 'https://*/*'] },
			(details, callback) => {
				const url = details.url;

				// Never touch requests to our own server, or another site's player's (see fromSitePlayer)
				if (url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:') || fromSitePlayer(details)) {
					callback({});
					return;
				}

				// Never touch top-level navigation (login window, etc.)
				if (details.resourceType === 'mainFrame') {
					callback({});
					return;
				}

				const headers = { ...details.requestHeaders };

				if (isFebboxHost(url)) {
					const ref = headers['Referer'] || headers['referer'] || '';
					if (ref && !isFebboxHost(ref) && !ref.includes('google.com')) {
						headers['Referer'] = 'https://www.febcloud.com/';
						headers['Origin'] = 'https://www.febcloud.com';
					}
				} else if (url.includes('adrise.tv') || url.includes('tubitv.com')) {
					headers['Referer'] = 'https://tubitv.com/';
					headers['Origin'] = 'https://tubitv.com';
				} else if (
					details.resourceType === 'media' ||
					details.resourceType === 'xmlhttprequest' ||
					details.resourceType === 'other'
				) {
					// Any external CDN: spoof for media/XHR/other so streams work
					headers['Referer'] = 'https://www.febcloud.com/';
					headers['Origin'] = 'https://www.febcloud.com';
				}

				callback({ requestHeaders: headers });
			}
		);

		try {
			await waitForServer();
		} catch (error) {
			console.error(error);
		}

		// Home's page built on the server while the window is still being made, so the first
		// visit — the one Catalog opens with — is a warm one (warmHomePage above).
		warmHomePage();

		// The CDM, which has had the server's boot and all the setup above to arrive in. Never longer than this:
		// a computer that can't fetch it (the first start with no internet) still gets its window.
		await withTimeout(cdm, 10_000, false);

		// Before the window, so its first look at /api/update already knows.
		if (!SOURCE_MODE && app.isPackaged) reportFailedUpdate();
		if (!SOURCE_MODE && app.isPackaged) macUpdater?.tidy();

		createWindow();
		// YouTube's window, loaded hidden for someone who uses it, so it opens at once (youtubeWindow.cjs).
		setTimeout(() => prepareYouTube(iconPath(), tellYouTubeState, window), 15000);

		// Quietly, in the background — a new version downloads itself and is
		// installed when the app next closes. Nothing interrupts you. Looked for again every four
		// hours, for a Catalog that stays open for days (a TV's computer).
		checkForUpdates();
		setInterval(checkForUpdates, 4 * 60 * 60 * 1000).unref?.();

		app.on('activate', () => {
			if (!quitting && BrowserWindow.getAllWindows().length === 0) createWindow();
		});
	});

	app.on('window-all-closed', () => app.quit());

	/**
	 * Closing Catalog. Its windows go at once; behind them the server saves what their pages sent as they closed
	 * (the place in the video, the last words of a note) and closes the library itself. Until 2026-12-23 it was
	 * ended on the spot, and all of that was lost: on Windows kill() is immediate, whatever signal it names.
	 */
	const CLOSING_LIMIT = 5000;
	let closedDown = false;

	async function closeDown() {
		const close = (win) => withTimeout(new Promise((closed) => win.once('closed', closed).close()), 1000);
		// Catalog's window before the mini player, which brings it back to the front as it closes.
		if (window && !window.isDestroyed()) await close(window);
		const open = BrowserWindow.getAllWindows();
		for (const win of open) if (win.isVisible()) win.hide();
		await Promise.all(open.filter((win) => win.webContents.getURL().startsWith(ORIGIN)).map(close));
		await withTimeout(Promise.allSettled([discordPresence.stop(), drainServer()]), CLOSING_LIMIT);
	}

	/**
	 * The server ended on the spot, if it's still there. It's a second "Catalog.exe" to Windows, and anything
	 * waiting for Catalog to close (the updater) would wait on it forever.
	 */
	function stopServer() {
		if (server && server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
	}

	/**
	 * Whether a helper is currently doing the work.
	 *
	 * `applying.txt` is rewritten every second while one waits, so a recent
	 * timestamp means somebody is on the job and a stale one means they died
	 * holding it. Telling those two apart is the whole point: one says step
	 * aside, the other says take over.
	 */
	const LOCK_STALE_MS = 30_000;

	function helperWorking() {
		try {
			const beat = Number(
				fs.readFileSync(path.join(projectRoot(), 'dist-staged', 'applying.txt'), 'utf8')
			);
			return Number.isFinite(beat) && Date.now() - beat < LOCK_STALE_MS;
		} catch {
			return false;
		}
	}

	/** Records that we have just handed the job to a helper of our own. */
	function noteAttempt(pending) {
		try {
			fs.writeFileSync(
				pending.marker,
				`${pending.staged}\n${pending.version}\n${pending.attempts + 1}\n${pending.firstSeen}`,
				'utf8'
			);
		} catch {
			// Then it gets one more go than intended. Not worth failing over.
		}
	}

	/**
	 * How many times we'll hand the job to a fresh helper, and how long the
	 * whole business gets before it's called off. Two limits because they catch
	 * different failures: one for a swap that keeps going wrong, one for a
	 * helper that hangs about achieving nothing.
	 */
	const MAX_ATTEMPTS = 3;
	const GIVE_UP_AFTER_MS = 30 * 60_000;

	/**
	 * An update that has been built but not yet installed.
	 *
	 * Returns the folder and the version in it, or null. The version is what
	 * stops a failed swap becoming a boot loop: if it matches what's already
	 * running, the marker is stale and gets cleared.
	 */
	function pendingUpdate() {
		if (!SOURCE_MODE) return null;

		const marker = path.join(projectRoot(), 'dist-staged', 'pending.txt');
		if (!fs.existsSync(marker)) return null;

		try {
			const [staged, version, tries, since] = fs.readFileSync(marker, 'utf8').trim().split('\n');
			if (!staged) return null;

			const exe = path.join(projectRoot(), staged, 'win-unpacked', 'Catalog.exe');
			if (!fs.existsSync(exe)) {
				fs.rmSync(marker, { force: true });
				return null;
			}

			// Already running it. Nothing to do, and the marker can go.
			if (version && version.trim() === app.getVersion()) {
				fs.rmSync(marker, { force: true });
				return null;
			}

			/**
			 * Give up rather than loop.
			 *
			 * Restarting into an update that cannot be installed would mean the
			 * window never opens at all, and an app you can't use is far worse
			 * than an update you haven't got. Only attempts we actually made
			 * count — a launch that stepped aside for a working helper did not
			 * try anything and must not be charged for one.
			 */
			const attempts = Number(tries ?? 0) || 0;
			const firstSeen = Number(since ?? 0) || Date.now();
			const tooLong = Date.now() - firstSeen > GIVE_UP_AFTER_MS;

			if (attempts >= MAX_ATTEMPTS || tooLong) {
				try {
					fs.writeFileSync(
						path.join(projectRoot(), 'dist-app', 'last-update.txt'),
						`Version ${version || 'the update'} was built but could not be installed. ` +
							'Close Catalog completely, then open it again.',
						'utf8'
					);
				} catch {
					// The marker still goes, which is the part that matters.
				}

				fs.rmSync(marker, { force: true });
				return null;
			}

			return { staged, version: (version ?? '').trim(), attempts, firstSeen, marker };
		} catch {
			return null;
		}
	}

	/**
	 * Say what is happening, then get out of the way.
	 *
	 * The old version of this quit in silence, so installing an update looked
	 * exactly like Catalog refusing to open — which is why it got clicked again
	 * and again, each click landing in the middle of the swap. A window that
	 * explains itself for a couple of seconds is the difference between waiting
	 * and fighting it.
	 */
	function showInstalling(version) {
		const message = version ? `Installing Catalog ${version}` : 'Installing an update';

		const html = `<!doctype html><meta charset="utf-8">
			<style>
				html, body { margin: 0; height: 100%; }
				body {
					background: #111614; color: #e7ece9;
					font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif;
					display: grid; place-items: center; text-align: center;
					-webkit-user-select: none; user-select: none;
				}
				strong { display: block; font-size: 1.05rem; margin-bottom: 6px; }
				span { color: #8fa39a; font-size: 0.88rem; }
			</style>
			<div>
				<strong>${message}…</strong>
				<span>It reopens by itself in a moment. No need to click anything.</span>
			</div>`;

		try {
			const note = new BrowserWindow({
				width: 420,
				height: 190,
				resizable: false,
				minimizable: false,
				maximizable: false,
				frame: false,
				show: false,
				backgroundColor: '#111614',
				webPreferences: { nodeIntegration: false, contextIsolation: true }
			});

			note.once('ready-to-show', () => note.show());
			note.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
		} catch {
			// No window, then. The update still happens.
		}

		// Long enough to read, short enough that the helper isn't kept waiting.
		setTimeout(() => app.quit(), 2500);
	}

	function startHelper(staged) {
		try {
			const helper = require('node:child_process').spawn(
				'node',
				[path.join(projectRoot(), 'scripts', 'apply-update.mjs'), staged],
				{ cwd: projectRoot(), detached: true, stdio: 'ignore', windowsHide: true }
			);

			helper.unref();
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * Finish an update that never got its chance, on the way out.
	 *
	 * The swap needs this app closed. Doing it on quit covers the normal case;
	 * the check at startup below is what guarantees it eventually happens.
	 */
	function applyPendingUpdate() {
		// Somebody is already waiting for us to close — which is precisely what
		// we are doing. Another helper would only exit on their lock.
		if (helperWorking()) return;

		const pending = pendingUpdate();
		if (pending) startHelper(pending.staged);
	}

	app.on('before-quit', (event) => {
		if (!closedDown) {
			event.preventDefault();
			if (quitting) return;
			quitting = true;
			closeDown().catch(() => {}).then(() => {
				closedDown = true;
				app.quit();
				// A hidden page of another site can refuse to close, and would keep Catalog running unseen.
				setTimeout(() => app.exit(0), 3000);
			});
			return;
		}
		// What pages remember (each show's audio and subtitles, volume): onto the disk now.
		try { session.defaultSession.flushStorageData(); } catch {}
		// Closing with an update waiting installs it: remembered, so the next start can check.
		if (readyVersion && updater?.autoInstallOnAppQuit) {
			refreshShortcutIcons();
			rememberUpdateAttempt();
		}
		// On a Mac, a downloaded update is swapped in now, for next time (as on Windows).
		if (macUpdater?.isReady() && macUpdater.install({ restart: false })) rememberUpdateAttempt();
		stopTvDiscovery();
	});
	app.on('quit', applyPendingUpdate);
	// Also when this process ends some other way, or it would be left behind.
	process.on('exit', stopServer);
}
