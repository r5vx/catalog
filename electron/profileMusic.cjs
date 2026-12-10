/**
 * Hidden YouTube player and song keeper for profile theme songs.
 *
 * Plays a profile song in a hidden window on YouTube's own website (the same `persist:youtube`
 * session and android/assets/youtube-tv.js ad-hurrying as Catalog's YouTube window) when the song
 * isn't kept yet, and keeps its sound as it plays (electron/profileSongCapture.js), saved as
 * `<dataDir>/profile-songs/<videoId>.webm|.m4a`. The profile page then plays the file: instant,
 * with real beat bars.
 *
 * Fetching ahead (owner, 2026-12-09: "it can predownload all the videos their friends use if
 * catalog is doing nothing else"): the Friends page hands over every friend's song
 * (`prefetch`). While nothing else in Catalog is making sound, each missing song is played here
 * muted at 16x with the picture at its smallest; a 4:41 song with two ads took 29 s. Anything
 * the owner starts (a profile song, a video) comes first; the queue waits and carries on later.
 * Songs nobody uses any more are deleted by /api/profile-song/prefetch.
 */
const { app, BrowserWindow, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { tidySong } = require('./songFile.cjs');

const CHROME = (process.versions.chrome || '140.0.0.0').split('.')[0];
const AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME}.0.0.0 Safari/537.36`;
const YOUTUBE_SCRIPT = path.join(__dirname, '..', 'android', 'assets', 'youtube-tv.js');
const CAPTURE_SCRIPT = path.join(__dirname, 'profileSongCapture.js');
const VALID_ID = /^[\w-]{6,20}$/;
/** Only a safety net: songs nobody uses are deleted by /api/profile-song/prefetch. */
const MAX_CACHED_SONGS = 80;
/** One song fetched ahead may take this long before it's given up (tried again in an hour). */
const FETCH_LIMIT_MS = 150_000;
/**
 * Theme songs longer than this are never fetched ahead or kept (owner, 2026-12-10: so nobody can
 * fill a friend's computer with an hours-long video). Same limit as src/lib/nameStyle.ts.
 */
const SONG_MAX_SECONDS = 10 * 60;
/** A kept file bigger than this is thrown away (10 minutes of YouTube sound is about 10 MB). */
const SONG_MAX_BYTES = 30 * 1024 * 1024;

let win = null;
let currentId = '';
let currentVolume = 35;
let isPlaying = false;
let isPreloading = false;
let gen = 0;
let keepTimer = null;
let status = 'idle'; // 'idle' | 'loading' | 'ready' | 'playing' | 'paused'
let notify = null;
let cacheDir = '';
let saving = false;
/** Where the song playing starts, in seconds (its owner picked a part of the video). */
let currentStart = 0;

/** Songs to fetch ahead, in order; the one being fetched; when each last failed. */
const queue = [];
let fetching = '';
let fetchStarted = 0;
let fetchTimer = null;
const failedAt = new Map();
/** Videos found to be longer than SONG_MAX_SECONDS: never fetched. */
const tooLong = new Set();
/** Songs asked for by hand (just picked, the owner's own): fetched as soon as the window is free. */
const urgent = new Set();

function resolveCacheDir(dir) {
	if (typeof dir === 'string' && dir.trim()) cacheDir = dir.trim();
	if (!cacheDir) cacheDir = path.join(app.getPath('userData'), 'profile-songs');
	try { fs.mkdirSync(cacheDir, { recursive: true }); } catch {}
	return cacheDir;
}

function findCachedFile(videoId) {
	if (!videoId || !VALID_ID.test(videoId)) return null;
	const dir = resolveCacheDir();
	for (const ext of ['webm', 'm4a']) {
		const p = path.join(dir, `${videoId}.${ext}`);
		try {
			const st = fs.statSync(p);
			if (st.size > 50_000) return p;
		} catch {}
	}
	return null;
}

function deleteCachedFile(videoId) {
	if (!videoId || !VALID_ID.test(videoId)) return;
	const dir = resolveCacheDir();
	for (const ext of ['m4a', 'webm', 'm4a.tmp', 'webm.tmp']) {
		try { fs.unlinkSync(path.join(dir, `${videoId}.${ext}`)); } catch {}
	}
}

function pruneCache(keepId) {
	try {
		const dir = resolveCacheDir();
		const entries = fs.readdirSync(dir)
			.filter((f) => /\.(m4a|webm)$/.test(f))
			.map((f) => {
				const full = path.join(dir, f);
				const st = fs.statSync(full);
				return { f, full, mtime: st.mtimeMs };
			})
			.sort((a, b) => b.mtime - a.mtime);
		for (let i = MAX_CACHED_SONGS; i < entries.length; i++) {
			if (keepId && entries[i].f.startsWith(`${keepId}.`)) continue;
			try { fs.unlinkSync(entries[i].full); } catch {}
		}
	} catch {}
}

function setStatus(next, videoId = currentId) {
	if (status === next && videoId === currentId) return;
	status = next;
	try { notify?.({ status, videoId, cached: Boolean(findCachedFile(videoId)) }); } catch {}
}

function forceStatus(next, videoId = currentId) {
	status = next;
	try { notify?.({ status, videoId, cached: Boolean(findCachedFile(videoId)) }); } catch {}
}

/**
 * The hidden window's page script: YouTube's ad-hurrying plus the song keeper. A sandboxed
 * window takes one preload file, so the two are written together into Catalog's own folder.
 */
function pageScript() {
	const file = path.join(app.getPath('userData'), 'profile-song-page.js');
	try {
		const both = `${fs.readFileSync(YOUTUBE_SCRIPT, 'utf8')}\n;\n${fs.readFileSync(CAPTURE_SCRIPT, 'utf8')}`;
		let old = '';
		try { old = fs.readFileSync(file, 'utf8'); } catch {}
		if (old !== both) fs.writeFileSync(file, both);
	} catch {}
	return file;
}

/** The song the page has kept, saved to disk once it's all there. True when it's saved. */
async function saveIfKept(videoId) {
	if (saving || !videoId || !win || win.isDestroyed()) return false;
	if (findCachedFile(videoId)) return true;
	saving = true;
	try {
		const s = await win.webContents.executeJavaScript('window.__catalogSongCapture ? window.__catalogSongCapture.status() : null', true).catch(() => null);
		if (!s || !s.done || !s.complete || currentId !== videoId) return false;
		const got = await win.webContents.executeJavaScript('window.__catalogSongCapture.take()', true).catch(() => null);
		if (!got || !got.bytes || currentId !== videoId) return false;
		const tidy = tidySong(got.bytes, got.mime);
		if (tidy && (tidy.file.length > SONG_MAX_BYTES || got.duration > SONG_MAX_SECONDS + 5)) {
			tooLong.add(videoId);
			console.log(`[profile-song] ${videoId}: too long to keep (${Math.round(got.duration)} s)`);
			return false;
		}
		if (!tidy) {
			console.log(`[profile-song] ${videoId}: kept sound couldn't be read`);
			return false;
		}
		const dir = resolveCacheDir();
		const finalPath = path.join(dir, `${videoId}.${tidy.ext}`);
		const tmpPath = `${finalPath}.tmp`;
		fs.writeFileSync(tmpPath, tidy.file);
		fs.renameSync(tmpPath, finalPath);
		pruneCache(videoId);
		console.log(`[profile-song] saved ${videoId}.${tidy.ext} (${Math.round(tidy.file.length / 1024)} KB, ${Math.round(got.duration)} s)`);
		try { notify?.({ status: isPlaying ? status : 'ready', videoId, cached: true }); } catch {}
		return true;
	} catch {
		return false;
	} finally {
		saving = false;
	}
}

/** Anything else in Catalog making sound (a video, YouTube, the mini player). */
function othersAudible() {
	const mine = win && !win.isDestroyed() ? win.webContents.id : -1;
	try {
		return webContents.getAllWebContents().some((wc) => !wc.isDestroyed() && wc.id !== mine && wc.isCurrentlyAudible());
	} catch {
		return false;
	}
}

function scheduleFetch(ms) {
	if (fetchTimer) clearTimeout(fetchTimer);
	fetchTimer = setTimeout(() => {
		fetchTimer = null;
		nextFetch();
	}, ms);
}

/** Songs handed over by the Friends page: the missing ones join the queue. */
function prefetch(ids) {
	for (const id of ids) {
		if (!VALID_ID.test(id) || tooLong.has(id) || findCachedFile(id) || queue.includes(id) || fetching === id) continue;
		const failed = failedAt.get(id);
		if (failed && Date.now() - failed < 60 * 60_000) continue;
		queue.push(id);
	}
	if (queue.length && !fetching) scheduleFetch(3000);
}

function stopFetching(requeue) {
	if (!fetching) return;
	if (requeue && !queue.includes(fetching)) queue.unshift(fetching);
	fetching = '';
	if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
}

function nextFetch() {
	if (fetching) return;
	// The owner's own listening comes first; so does anything else making sound.
	if (isPlaying || isPreloading) return scheduleFetch(15_000);
	if (othersAudible()) return scheduleFetch(20_000);
	let id = '';
	while (queue.length && !id) {
		const next = queue.shift();
		if (!findCachedFile(next)) id = next;
	}
	if (!id) {
		// Nothing left: the window goes, so it isn't holding memory.
		if (win && !win.isDestroyed() && !isPlaying && !isPreloading) win.destroy();
		return;
	}
	const myGen = ++gen;
	fetching = id;
	fetchStarted = Date.now();
	currentId = id;
	const w = ensureWin();
	try { w.webContents.setAudioMuted(true); } catch {}
	w.loadURL(`https://www.youtube.com/watch?v=${id}&t=0s`).catch(() => {});
	if (keepTimer) clearInterval(keepTimer);
	keepTimer = setInterval(async () => {
		if (gen !== myGen || fetching !== id) return;
		if (othersAudible()) {
			// Something started playing: stop, and come back to this song later.
			stopFetching(true);
			if (win && !win.isDestroyed()) win.loadURL('about:blank').catch(() => {});
			currentId = '';
			return scheduleFetch(20_000);
		}
		await hurry(myGen);
		// An hours-long video isn't a song: dropped before it's fetched.
		const length = await win?.webContents.executeJavaScript(`(() => { const v = document.querySelector('video'); return v && Number.isFinite(v.duration) ? v.duration : 0; })()`, true).catch(() => 0);
		if (gen !== myGen || fetching !== id) return;
		if (length > SONG_MAX_SECONDS + 5) {
			tooLong.add(id);
			console.log(`[profile-song] ${id}: ${Math.round(length)} s, longer than a theme song may be; not fetched`);
			return finishFetch(id, true);
		}
		if (await saveIfKept(id)) return finishFetch(id, true);
		if (Date.now() - fetchStarted > FETCH_LIMIT_MS) finishFetch(id, false);
	}, 1000);
}

function finishFetch(id, ok) {
	if (fetching !== id) return;
	urgent.delete(id);
	if (!ok) {
		failedAt.set(id, Date.now());
		console.log(`[profile-song] couldn't fetch ${id} ahead; trying again in an hour`);
	}
	stopFetching(false);
	currentId = '';
	if (win && !win.isDestroyed()) win.loadURL('about:blank').catch(() => {});
	scheduleFetch(1500);
}

/** Fetching ahead: muted, the smallest picture, as fast as the browser plays (16x). */
async function hurry(expectedGen) {
	if (!win || win.isDestroyed() || expectedGen !== gen) return;
	try { win.webContents.setAudioMuted(true); } catch {}
	await win.webContents.executeJavaScript(`(() => {
		const p = document.getElementById('movie_player');
		const v = document.querySelector('video');
		if (!v) return;
		if (p && p.classList.contains('ad-showing')) {
			const skip = p.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
			if (skip) skip.click();
		}
		v.muted = true;
		v.loop = false;
		try { if (p && p.setPlaybackQualityRange) p.setPlaybackQualityRange('tiny', 'tiny'); } catch {}
		if (v.playbackRate !== 16) v.playbackRate = 16;
		if (v.paused && !v.ended) v.play().catch(() => {});
	})()`, true).catch(() => {});
}

function ensureWin() {
	if (win && !win.isDestroyed()) return win;
	win = new BrowserWindow({
		show: false,
		width: 640,
		height: 360,
		webPreferences: {
			partition: 'persist:youtube',
			contextIsolation: false,
			sandbox: true,
			nodeIntegration: false,
			preload: pageScript(),
			backgroundThrottling: false
		}
	});
	win.webContents.setUserAgent(AGENT);
	win.webContents.setAudioMuted(true);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.on('closed', () => {
		win = null;
		currentId = '';
		isPlaying = false;
		isPreloading = false;
		if (fetching) stopFetching(true);
		if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
		forceStatus('idle', '');
		if (queue.length) scheduleFetch(20_000);
	});
	return win;
}

async function applyMediaState(wantPlay, expectedGen, preloadOnly = false) {
	if (!win || win.isDestroyed()) return;
	if (expectedGen !== undefined && expectedGen !== gen) return;
	const vol100 = Math.max(0, Math.min(100, Math.round(currentVolume)));
	const vol = vol100 / 100;
	const muted = preloadOnly || !wantPlay || vol100 <= 0;
	// Always enforce Chromium-level audio mute when preloading, paused, or at volume 0 so zero audio leaks.
	try { win.webContents.setAudioMuted(muted); } catch {}
	const snap = await win.webContents.executeJavaScript(`(() => {
		const p = document.getElementById('movie_player');
		const v = document.querySelector('video');
		if (!v && !p) return { ready: false, playing: false, ad: false };
		const ad = !!(p && p.classList.contains('ad-showing'));
		if (ad) {
			const skip = p.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
			if (skip) skip.click();
			return { ready: false, playing: false, ad: true };
		}
		if (v) {
			// From the part its owner picked, and back there at the end instead of to 0:00.
			const start = ${currentStart};
			v.loop = start <= 0;
			if (start > 0 && !${preloadOnly ? 'true' : 'false'} && (v.ended || (v.duration && v.currentTime > v.duration - 0.4))) {
				try { v.currentTime = start; } catch {}
			}
			if (v.playbackRate !== 1) v.playbackRate = 1;
			v.muted = ${muted ? 'true' : 'false'};
			v.volume = ${vol};
		}
		if (p) {
			try {
				if (${muted ? 'true' : 'false'}) { if (p.mute) p.mute(); }
				else { if (p.unMute) p.unMute(); if (p.setVolume) p.setVolume(${vol100}); }
			} catch {}
		}
		if (${preloadOnly ? 'true' : 'false'}) {
			// Buffer silently until ready, then pause at t=0 so clicking Play is instant.
			const ready = !!(v && v.readyState >= 2);
			if (ready) {
				if (p && p.pauseVideo) { try { p.pauseVideo(); } catch {} }
				if (v && !v.paused) v.pause();
				try { if (v && v.currentTime > 0.25) v.currentTime = 0; } catch {}
			}
			return { ready, playing: false, ad: false };
		}
		if (${wantPlay ? 'true' : 'false'}) {
			if (p && p.playVideo) { try { p.playVideo(); } catch {} }
			if (v && v.paused) v.play().catch(() => {});
			const playing = !!(v && !v.paused && v.readyState >= 2 && v.currentTime >= 0);
			return { ready: !!(v && v.readyState >= 2), playing, ad: false, at: v ? v.currentTime : 0, length: v && Number.isFinite(v.duration) ? v.duration : 0 };
		} else {
			if (p && p.pauseVideo) { try { p.pauseVideo(); } catch {} }
			if (v && !v.paused) v.pause();
			return { ready: !!(v && v.readyState >= 2), playing: false, ad: false };
		}
	})()`, true).catch(() => null);
	if (!snap || (expectedGen !== undefined && expectedGen !== gen)) return;
	if (preloadOnly) {
		if (snap.ready && !snap.ad) {
			isPreloading = false;
			if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
			forceStatus('ready', currentId);
		}
		return;
	}
	if (wantPlay) {
		if (snap.playing && !snap.ad) {
			setStatus('playing', currentId);
			// Where the song is, for the players' progress bars.
			if (snap.length > 0) {
				try { notify?.({ status, videoId: currentId, at: snap.at, length: snap.length }); } catch {}
			}
		} else {
			setStatus('loading', currentId);
		}
	}
}

function handleProfileMusic(msg, onState) {
	if (onState) notify = onState;
	if (!msg || typeof msg !== 'object') return;
	if (msg.cacheDir) resolveCacheDir(msg.cacheDir);
	const action = String(msg.action || '');
	if (typeof msg.volume === 'number' && Number.isFinite(msg.volume)) {
		currentVolume = Math.max(0, Math.min(100, Math.round(msg.volume)));
	}
	if (action === 'delete') {
		const videoId = typeof msg.videoId === 'string' && VALID_ID.test(msg.videoId) ? msg.videoId : '';
		if (videoId) {
			deleteCachedFile(videoId);
			const i = queue.indexOf(videoId);
			if (i >= 0) queue.splice(i, 1);
			urgent.delete(videoId);
			// Being fetched right now (a song just picked, then changed): stopped, and the next one goes.
			if (fetching === videoId) {
				stopFetching(false);
				currentId = '';
				if (win && !win.isDestroyed()) win.loadURL('about:blank').catch(() => {});
				scheduleFetch(800);
			}
		}
		return;
	}
	if (action === 'seek') {
		// Dragged along the progress bar while it plays here.
		const at = Number(msg.at);
		if (win && !win.isDestroyed() && Number.isFinite(at) && isPlaying) {
			win.webContents.executeJavaScript(`(() => {
				const v = document.querySelector('video');
				if (v && v.duration) v.currentTime = ${Math.min(1, Math.max(0, at))} * v.duration;
			})()`, true).catch(() => {});
		}
		return;
	}
	if (action === 'prefetch') {
		const ids = Array.isArray(msg.videoIds) ? msg.videoIds.filter((x) => typeof x === 'string').slice(0, 200) : [];
		prefetch(ids);
		return;
	}
	// The profile page says stop on every visit and every leave: that's about the owner's
	// listening, not the songs being fetched ahead.
	if ((action === 'stop' || action === 'pause') && fetching && !isPlaying && !isPreloading) return;
	if (action === 'stop') {
		gen++;
		isPlaying = false;
		isPreloading = false;
		currentId = '';
		if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
		if (win && !win.isDestroyed()) {
			try { win.webContents.setAudioMuted(true); } catch {}
			void applyMediaState(false);
			win.loadURL('about:blank').catch(() => {});
		}
		forceStatus('idle', '');
		// A song just picked waits less: it's the one about to be played (owner, 2026-12-10).
		if (queue.length) scheduleFetch(queue.some((id) => urgent.has(id)) ? 800 : 5000);
		return;
	}
	if (action === 'pause') {
		gen++;
		isPlaying = false;
		isPreloading = false;
		if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
		void applyMediaState(false);
		forceStatus('paused', currentId);
		return;
	}
	if (action === 'restart') {
		if (typeof msg.start === 'number' && Number.isFinite(msg.start)) currentStart = Math.max(0, Math.min(SONG_MAX_SECONDS, Math.round(msg.start)));
		if (win && !win.isDestroyed()) {
			win.webContents.executeJavaScript(`(() => {
				const p = document.getElementById('movie_player');
				const v = document.querySelector('video');
				if (p && p.seekTo) { try { p.seekTo(${currentStart}, true); } catch {} }
				if (v) { try { v.currentTime = ${currentStart}; } catch {} }
			})()`, true).catch(() => {});
		}
		return;
	}
	if (action === 'volume') {
		if (win && !win.isDestroyed()) {
			const vol100 = Math.max(0, Math.min(100, Math.round(currentVolume)));
			const vol = vol100 / 100;
			const muted = !isPlaying || vol100 <= 0;
			try { win.webContents.setAudioMuted(muted); } catch {}
			win.webContents.executeJavaScript(`(() => {
				const p = document.getElementById('movie_player');
				if (p && p.classList.contains('ad-showing')) return;
				try {
					if (${muted ? 'true' : 'false'}) { if (p && p.mute) p.mute(); }
					else { if (p && p.unMute) p.unMute(); if (p.setVolume) p.setVolume(${vol100}); }
				} catch {}
				const v = document.querySelector('video');
				if (v) { v.muted = ${muted ? 'true' : 'false'}; v.volume = ${vol}; }
			})()`, true).catch(() => {});
		}
		return;
	}
	if (action === 'cache') {
		// Wanted soon (the owner's own song, a song just picked): to the front of the queue.
		const videoId = typeof msg.videoId === 'string' && VALID_ID.test(msg.videoId) ? msg.videoId : '';
		if (!videoId || tooLong.has(videoId) || findCachedFile(videoId) || fetching === videoId) return;
		const i = queue.indexOf(videoId);
		if (i >= 0) queue.splice(i, 1);
		failedAt.delete(videoId);
		queue.unshift(videoId);
		urgent.add(videoId);
		if (!fetching) scheduleFetch(500);
		return;
	}
	if (action === 'preload') {
		const videoId = typeof msg.videoId === 'string' && VALID_ID.test(msg.videoId) ? msg.videoId : '';
		if (!videoId) return;
		if (fetching) { stopFetching(true); currentId = ''; }
		if (findCachedFile(videoId)) {
			forceStatus('ready', videoId);
			return;
		}
		if (currentId === videoId && (isPlaying || isPreloading || status === 'ready' || status === 'paused')) {
			forceStatus(isPlaying ? status : 'ready', currentId);
			return;
		}
		const myGen = ++gen;
		isPlaying = false;
		isPreloading = true;
		const w = ensureWin();
		try { w.webContents.setAudioMuted(true); } catch {}
		if (currentId !== videoId) {
			currentId = videoId;
			forceStatus('loading', currentId);
			w.loadURL(`https://www.youtube.com/watch?v=${videoId}`).catch(() => {});
		}
		if (keepTimer) clearInterval(keepTimer);
		keepTimer = setInterval(() => {
			if (!isPreloading || gen !== myGen) { clearInterval(keepTimer); keepTimer = null; return; }
			void applyMediaState(false, myGen, true);
		}, 350);
		return;
	}
	if (action === 'play') {
		const videoId = typeof msg.videoId === 'string' && VALID_ID.test(msg.videoId) ? msg.videoId : '';
		if (videoId) currentStart = typeof msg.start === 'number' && Number.isFinite(msg.start) ? Math.max(0, Math.min(SONG_MAX_SECONDS, Math.round(msg.start))) : 0;
		if (fetching && fetching === videoId && win && !win.isDestroyed()) {
			// The very song being fetched ahead: it's already loaded, so it plays from the start
			// at once instead of loading again (and is still kept as it plays).
			stopFetching(false);
			currentId = videoId;
			win.webContents.executeJavaScript(`(() => {
				const p = document.getElementById('movie_player');
				const v = document.querySelector('video');
				if (p && p.seekTo) { try { p.seekTo(${currentStart}, true); } catch {} }
				if (v) { try { v.currentTime = ${currentStart}; } catch {} }
			})()`, true).catch(() => {});
		} else if (fetching) {
			// The owner's listening first: the song being fetched waits and is fetched again after.
			// Loaded afresh, from the start, at normal speed.
			stopFetching(true);
			currentId = '';
		}
		const myGen = ++gen;
		isPlaying = true;
		isPreloading = false;
		if (!videoId) {
			if (currentId) {
				forceStatus('loading', currentId);
				void applyMediaState(true, myGen);
				if (keepTimer) clearInterval(keepTimer);
				keepTimer = setInterval(() => {
					if (!isPlaying || gen !== myGen) { clearInterval(keepTimer); keepTimer = null; return; }
					void applyMediaState(true, myGen);
				}, 400);
			}
			return;
		}
		const w = ensureWin();
		if (currentId !== videoId) {
			currentId = videoId;
			forceStatus('loading', currentId);
			try { w.webContents.setAudioMuted(currentVolume <= 0); } catch {}
			w.loadURL(`https://www.youtube.com/watch?v=${videoId}${currentStart ? `&t=${currentStart}s` : ''}`).catch(() => {});
		} else {
			forceStatus('loading', currentId);
			void applyMediaState(true, myGen);
		}
		if (keepTimer) clearInterval(keepTimer);
		let ticks = 0;
		keepTimer = setInterval(() => {
			if (!isPlaying || gen !== myGen) { clearInterval(keepTimer); keepTimer = null; return; }
			void applyMediaState(true, myGen);
			// Listened to the end once: kept, so the next play is instant.
			if (++ticks % 5 === 0) void saveIfKept(videoId || currentId);
		}, 400);
	}
}

app.on('before-quit', () => {
	gen++;
	queue.length = 0;
	fetching = '';
	if (fetchTimer) { clearTimeout(fetchTimer); fetchTimer = null; }
	isPlaying = false;
	isPreloading = false;
	if (keepTimer) { clearInterval(keepTimer); keepTimer = null; }
	if (win && !win.isDestroyed()) win.destroy();
});

module.exports = { handleProfileMusic };
