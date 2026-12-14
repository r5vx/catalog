/**
 * Loaded before the desktop app in a test (electron -r scripts/dev/hide-windows.cjs .): nothing it opens shows on
 * the owner's screen, takes the focus or makes a sound. Each window says it's minimized, or Catalog would take
 * a hidden one for a broken graphics card and start again without it. server-stops-test.mjs uses it.
 */
const { app } = require('electron');

app.commandLine.appendSwitch('mute-audio');
app.on('browser-window-created', (_event, win) => {
	for (const name of ['show', 'showInactive', 'focus', 'moveTop', 'restore', 'maximize', 'flashFrame']) win[name] = () => {};
	win.isMinimized = () => true;
	win.setSkipTaskbar(true);
	win.hide();
});
