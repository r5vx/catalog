const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('catalogDiscord', {
	update: (report) => ipcRenderer.send('catalog-discord-presence', report)
});
