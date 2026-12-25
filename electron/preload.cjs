const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('catalogDiscord', {
	update: (report) => ipcRenderer.send('catalog-discord-presence', report)
});

/**
 * The window's own title bar (Settings → Personalization → Layout): drawn in the theme's colors, with
 * the page providing the strip you drag it by. `titleBar` sends the colors (or `{ on: false }`) and
 * hears whether a restart is needed; `titleBarInfo` says whether this window has the themed bar.
 * `lines` and `words`: the program's own texts, asked for and handed back in the page's language
 * (electron/words.cjs).
 */
contextBridge.exposeInMainWorld('catalogWindow', {
	titleBar: (request) => ipcRenderer.invoke('catalog-title-bar', request),
	titleBarInfo: () => ipcRenderer.invoke('catalog-title-bar-info'),
	relaunch: () => ipcRenderer.send('catalog-relaunch'),
	lines: () => ipcRenderer.invoke('catalog-lines'),
	words: (words) => ipcRenderer.send('catalog-words', words)
});
