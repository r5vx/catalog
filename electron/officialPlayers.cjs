/**
 * NFB's and ARTE's own players, inside Catalog's player (src/lib/officialPlayers.ts). Not used since
 * Patch 80 (both play in Catalog's own player); kept for a source that needs it again.
 *
 * A page can't see into another site's frame, so Catalog's page can't tell how far a film in one of
 * those players has got. The app can: once a second it reads the place and length off the frame's
 * video and tells the page ('catalog-own-player'), which keeps them like any other video's. It
 * only reads. Their players are left as they are.
 */
const { shell } = require('electron');

const PLAYER = /^https:\/\/www\.(?:nfb\.ca\/film\/[\w-]+\/embed\/player\/|arte\.tv\/embeds\/)/;

/** The longest video there (ARTE may play a short trailer first), and only once it knows its length. */
const READ = `(() => {
	const videos = [...document.querySelectorAll('video')].filter((v) => Number.isFinite(v.duration) && v.duration > 0);
	const video = videos.sort((a, b) => b.duration - a.duration)[0];
	return video ? { at: video.currentTime, length: video.duration, paused: video.paused, ended: video.ended } : null;
})()`;

/** A trailer ARTE plays before a programme: not the programme's place. (Its shortest programmes are longer.) */
const TRAILER = 45;

function watchOfficialPlayers(win) {
	// A link of theirs meant for the whole page opens in the browser, not over Catalog.
	win.webContents.on('will-navigate', (event) => {
		if (!PLAYER.test(event.initiator?.url ?? '')) return;
		event.preventDefault();
		if (/^https:/i.test(event.url)) shell.openExternal(event.url);
	});

	let reading = false;
	const timer = setInterval(async () => {
		if (reading || win.isDestroyed() || !win.webContents.getURL().includes('/watch')) return;
		const frame = win.webContents.mainFrame.framesInSubtree.find((f) => PLAYER.test(f.url));
		if (!frame) return;
		reading = true;
		try {
			const place = await frame.executeJavaScript(READ);
			if (!place || win.isDestroyed() || (frame.url.includes('arte.tv') && place.length < TRAILER)) return;
			await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('catalog-own-player', { detail: ${JSON.stringify(place)} }))`);
		} catch {
			// The frame went (another film picked, the player left).
		} finally {
			reading = false;
		}
	}, 1000);
	win.on('closed', () => clearInterval(timer));
}

module.exports = { watchOfficialPlayers };
