/**
 * Loaded before the desktop app in a test (electron -r scripts/dev/hide-windows.cjs .): nothing it opens shows on
 * the owner's screen, takes the focus, makes a sound or reaches past this computer. Each window says it's
 * minimized, or Catalog would take a hidden one for a broken graphics card and start again without it.
 * closing-test.mjs and server-stops-test.mjs use it.
 */
const { app } = require('electron');
const children = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.commandLine.appendSwitch('mute-audio');
app.on('browser-window-created', (_event, win) => {
	for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'restore', 'maximize', 'flashFrame']) win[name] = () => {};
	win.isMinimized = () => true;
	win.setSkipTaskbar(true);
	win.hide();
});

// No sites: not from its windows, not from its server (offline-run.mjs cuts that one off, but for TMDB).
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
const { fork } = children;
children.fork = (file, args, options) =>
	fork(file, args, { ...options, execArgv: ['--import', pathToFileURL(path.join(__dirname, 'offline-run.mjs')).href], env: { ...options.env, CATALOG_CUT_OFF: '1' } });
// Nor does it answer a TV looking for the owner's own Catalog.
require('node:dgram').createSocket = () => {
	throw new Error('off in a test');
};
