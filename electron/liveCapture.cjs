/**
 * Live TV (src/lib/server/sources/daddylive.ts): a channel's stream address, read the way Movy's
 * is. Its player works out the address in scrambled script while it runs, and only inside the
 * site's own page. So that page is opened out of sight, muted, with its adverts refused and its
 * redirects stopped (an advert sent the page to a game's website), and the first playlist it
 * asks for is noted with the headers it was asked with. The address carries a token good for
 * about two minutes; the server asks again before it runs out.
 */
const { BrowserWindow, session } = require('electron');

/** A plain Chrome user-agent: the live sites refuse Electron's (and Catalog's) own. */
const LIVE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** Advert and tracking hosts seen on the page (2026-10-24), refused outright. */
const ADVERTS = /(^|\.)(ads?|pop|track|histats|profitable|scatter|aclib|doubleclick|googlesyndication|adsterra|monetag|rtmark|connatix|rapidadexchange|usrpubtrck|luugy|llvpn|jwpltx)/i;
/** A playlist's address ends in .m3u8, or is TheTVApp's newer extensionless HLS endpoint. */
const isPlaylist = (url) => {
	try {
		const path = new URL(url).pathname;
		return path.endsWith('.m3u8') || /^\/playlist\/\d+\/load-playlist\/?$/i.test(path);
	} catch {
		return false;
	}
};

/** One look at a time per page. */
const looking = new Map();

/** `{ url, headers }` for the stream on `page`, or `{ error }`. */
function captureLive(page, referrer, waitMs) {
	if (looking.has(page)) return looking.get(page);
	const result = look(page, referrer, waitMs).finally(() => looking.delete(page));
	looking.set(page, result);
	return result;
}

/** DaddyLive's newer site (daddylive.day): the channel list is a SPA and picks a direct-MP4 player. */
const NEW_SITE = 'https://daddylive.day/channel';
const newReading = new Map();
let newHooked = false;
/** Captures under way, by channel name: a second request for another channel must not get this one's answer. */
const newRunning = new Map();
function hookNew(ses) {
	if (newHooked) return;
	newHooked = true;
	ses.setUserAgent(LIVE_UA);
	const isMedia = (url, type) => {
		if (!['media', 'xhr', 'fetch'].includes(type)) return false;
		try {
			const path = new URL(url).pathname;
			// Playlists only, never a plain .mp4: the embed page also plays video adverts as MP4 files
			// (vidwestxyz.com/…/high_1920x1080_6000.mp4 etc.), and one of those was taken for the
			// channel's stream, so the player showed adverts instead of the channel (2026-12-21).
			return /\.m3u8$/i.test(path) || /^\/api\/proxy\/playlist\/?$/i.test(path);
		} catch {
			return false;
		}
	};
	ses.webRequest.onBeforeRequest((details, done) => {
		let host = '';
		try { host = new URL(details.url).host; } catch {}
		const ad = ADVERTS.test(host.split('.')[0]) || ADVERTS.test(host);
		const look = newReading.get(details.webContentsId);
		if (!ad && look && !look.found && isMedia(details.url, details.resourceType)) look.found = details.url;
		done({ cancel: ad });
	});
	ses.setUserAgent(LIVE_UA);
	ses.webRequest.onBeforeSendHeaders((details, done) => {
		const look = newReading.get(details.webContentsId);
		const requestHeaders = { ...details.requestHeaders, 'User-Agent': LIVE_UA };
		if (look && isMedia(details.url, details.resourceType)) {
			look.headers.set(details.url, requestHeaders);
		}
		done({ requestHeaders });
	});
}

/**
 * The new DaddyLive site has no numbered `stream-<n>.php` pages: `/channel` lists its channels,
 * and clicking one opens a SPA page whose player resolves a direct MP4. One capture per channel
 * name; different names run side by side and never share each other's answer.
 */
function captureDaddyNew(name) {
	const key = String(name).trim().toLowerCase();
	const already = newRunning.get(key);
	if (already) return already;
	const run = lookNew(name).finally(() => { if (newRunning.get(key) === run) newRunning.delete(key); });
	newRunning.set(key, run);
	return run;
}

async function lookNew(name) {
	const ses = session.fromPartition('live-new');
	hookNew(ses);
	const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { session: ses, backgroundThrottling: false } });
	const id = win.webContents.id;
	const found = { found: null, headers: new Map() };
	newReading.set(id, found);
	win.webContents.setAudioMuted(true);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	const site = new URL(NEW_SITE).host;
	const ownHost = (url) => {
		const host = new URL(url).host;
		// DaddyLive's stream pages redirect from thedaddy.li to dlstreams.pk (its player host), which isn't an advert.
		return host === site || /(^|\.)(dlstreams\.pk|thedaddy\.(li|pk)|dlive\.sx)$/i.test(host);
	};
	const keepOnSite = (event, url) => {
		try {
			if (!ownHost(url)) event.preventDefault();
		} catch { event.preventDefault(); }
	};
	win.webContents.on('will-navigate', keepOnSite);
	win.webContents.on('will-redirect', keepOnSite);
	try {
		win.loadURL(NEW_SITE).catch(() => {});
		const started = Date.now();
		let clicked = false;
		const wanted = String(name).trim().toLowerCase();
		const click = `(() => { const want = ${JSON.stringify(wanted)}; const a = [...document.querySelectorAll('a[href*="source="]')].find(a => (a.textContent || '').trim().toLowerCase() === want); if (!a) return false; a.click(); return true; })()`;
		while (!clicked && Date.now() - started < 7_000 && !win.isDestroyed()) {
			await new Promise((r) => setTimeout(r, 250));
			try { clicked = await win.webContents.executeJavaScript(click); } catch {}
		}
		if (!clicked) return { error: 'new DaddyLive channel not found' };
		while (!found.found && Date.now() - started < 12_000 && !win.isDestroyed()) await new Promise((r) => setTimeout(r, 150));
		if (!found.found) return { error: 'no new DaddyLive stream found' };
		for (let i = 0; i < 12 && !found.headers.has(found.found); i++) await new Promise((r) => setTimeout(r, 100));
		const h = found.headers.get(found.found) ?? {};
		return { url: found.found, headers: Object.fromEntries(Object.entries(h).filter(([, v]) => v)) };
	} catch (error) {
		return { error: String(error?.message ?? error) };
	} finally {
		newReading.delete(id);
		if (!win.isDestroyed()) win.destroy();
	}
}

/**
 * The pages being read, by their window's webContents id. One pair of request hooks serves them
 * all: hooks belong to the whole session, so each look setting its own (and clearing them when
 * done) left a second channel read at the same time without any, and it never found its stream.
 */
const reading = new Map();
let hooked = false;
function hook(ses) {
	if (hooked) return;
	hooked = true;
	// Some live sites (OnDemand, 2026-12-20) refuse Electron's own user-agent with a 403.
	// Present as the same ordinary Chrome the rest of Catalog's requests use.
	ses.setUserAgent(LIVE_UA);
	ses.webRequest.onBeforeRequest((details, done) => {
		let host = '';
		try {
			host = new URL(details.url).host;
		} catch {}
		const look = reading.get(details.webContentsId);
		if (look && !look.found && isPlaylist(details.url)) look.found = details.url;
		done({ cancel: ADVERTS.test(host.split('.')[0]) || ADVERTS.test(host) });
	});
	ses.webRequest.onBeforeSendHeaders((details, done) => {
		const look = reading.get(details.webContentsId);
		const requestHeaders = { ...details.requestHeaders, 'User-Agent': LIVE_UA };
		if (look && isPlaylist(details.url)) {
			const h = requestHeaders;
			look.headers.set(details.url, { Referer: h.Referer ?? h.referer, Origin: h.Origin ?? h.origin, 'User-Agent': h['User-Agent'] });
		}
		done({ requestHeaders });
	});
}

async function look(page, referrer, waitMs) {
	const ses = session.fromPartition('live');
	hook(ses);
	const site = new URL(page).host;
	const win = new BrowserWindow({ show: false, width: 960, height: 540, webPreferences: { session: ses, backgroundThrottling: false } });
	const id = win.webContents.id;
	const found = { found: null, headers: new Map() };
	reading.set(id, found);
	win.webContents.setAudioMuted(true);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	// The page itself stays put (adverts navigate it away), but DaddyLive's own stream pages moved to dlstreams.pk.
	const ownSite = (url) => {
		const host = new URL(url).host;
		return host === site || /(^|\.)(dlstreams\.pk|thedaddy\.(li|pk)|dlive\.sx)$/i.test(host);
	};
	win.webContents.on('will-navigate', (event, url) => {
		try {
			if (!ownSite(url)) event.preventDefault();
		} catch {
			event.preventDefault();
		}
	});
	win.webContents.on('will-redirect', (event, url) => {
		try {
			if (!ownSite(url)) event.preventDefault();
		} catch {
			event.preventDefault();
		}
	});
	try {
		win.loadURL(page, referrer ? { httpReferrer: referrer } : undefined).catch(() => {});
		if (site === 'ondemand.st') {
			// Its player opens behind an "I Disabled Adblock — Retry" gate. Clicking Retry asks
			// /papi/ch-token for a short-lived token and starts the HLS playlist.
			void (async () => {
				for (let i = 0; i < 24 && !found.found && !win.isDestroyed(); i++) {
					await new Promise((r) => setTimeout(r, 250));
					try {
						const clicked = await win.webContents.executeJavaScript(`(() => { const b = [...document.querySelectorAll('button')].find(b => /retry/i.test(b.textContent || '')); if (!b) return false; b.click(); return true; })()`);
						if (clicked) break;
					} catch {}
				}
			})();
		}
		const started = Date.now();
		// Working players hand over their playlist in 2-5 s; a dead page is given up at 15 s instead
		// of 25 so the player can move on to the next channel without half a minute's wait. DaddyLive's
		// old player pages pass a shorter wait (their dead channels are skipped for the next one).
		const patience = waitMs > 0 ? waitMs : 15_000;
		while (!found.found && Date.now() - started < patience && !win.isDestroyed()) await new Promise((r) => setTimeout(r, 200));
		if (!found.found) return { error: 'no stream found' };
		// The headers come a moment after the request itself.
		for (let i = 0; i < 10 && !found.headers.has(found.found); i++) await new Promise((r) => setTimeout(r, 100));
		const h = found.headers.get(found.found) ?? {};
		return { url: found.found, headers: Object.fromEntries(Object.entries(h).filter(([, v]) => v)) };
	} finally {
		reading.delete(id);
		if (!win.isDestroyed()) win.destroy();
	}
}

module.exports = { captureLive, captureDaddyNew };
