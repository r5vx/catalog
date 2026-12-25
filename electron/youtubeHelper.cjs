/*
 * YouTube for a Roku (a Roku has no web browser, so YouTube's own TV app can't run on it).
 *
 * The computer runs YouTube's own TV app in a hidden, muted window (the same one the computer's
 * YouTube window and the Fire TV show, with the same ad stripping) and plays the video there, at
 * 4x speed, while youtubeCapture.js copies every piece YouTube's player receives. The pieces are
 * kept in <library folder>/youtube/<video id>/ with index.json, and Catalog's server hands them to
 * the Roku as an HLS stream (src/lib/server/youtube.ts). Proven 2026-11-04 on the PC: Despacito
 * (4:41) whole at 1080p in about 55 s of playing; jumping ahead instead dropped YouTube to 240p.
 *
 * One video at a time (a new one takes over). Asked for by the server: { type: 'youtube-capture', id,
 * dir, from }. `from` is where it's watched from: a place that isn't kept yet moves the hidden player
 * there. Asked again (with resumeOnly) each time whoever is watching wants more of it: once nobody
 * does, the player waits. What's kept stays, so a video left part way is gone on with.
 */
const { BrowserWindow, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { TrackReader } = require('./fmp4.cjs');
const { collectCaptions } = require('./youtubeCaptions.cjs');

// A 2023 Samsung TV (Tizen 8), as the Fire TV app: the 2021 one got "This device no longer fully supports YouTube".
const AGENT = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 108.0.5359.1/8.0 TV Safari/537.36';
const RATE = 4;
/** YouTube's TV app at a video, in English whatever the computer's language: its first screens are gone through by their words. */
const videoPage = (id) => `https://www.youtube.com/tv?hl=en#/watch?v=${id}`;
/** The picture asked of YouTube, and what it's lowered to when the line can't keep up with playing it. */
const LEVELS = [['hd1080', 1080], ['hd720', 720], ['large', 480]];
/** Videos kept at most (the oldest go first). */
const KEEP = 8;
/** Nobody has asked for more for this long: the hidden player waits (a video left after a minute used to be fetched whole). */
const LEFT_AFTER = 90_000;
/** Then its window closes: soon with nothing left to fetch, later when someone may still go on (paused on a Roku). */
const CLOSE_AFTER = 5 * 60_000;
const CLOSE_WAITING_AFTER = 2 * 3600_000;

let win = null;
let job = null;
let ticker = null;
let selectedId = '';
const captionJobs = new Set();

async function keepCaptions(id, folder) {
	if (id !== selectedId || captionJobs.has(id)) return;
	const live = job?.id === id && win && !win.isDestroyed() ? win : null;
	const current = () => id === selectedId && (!live || win === live);
	let spare, welcomeTimer;
	captionJobs.add(id);
	try {
		if (!live) {
			// A fully kept video can play without a capture window. Never navigate another episode's player.
			if (!JSON.parse(fs.readFileSync(path.join(folder, 'index.json'), 'utf8')).done) return;
			spare = new BrowserWindow({ show:false, webPreferences:{partition:'persist:youtube', sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false} });
			spare.webContents.setAudioMuted(true);
			spare.webContents.setUserAgent(AGENT);
			spare.webContents.setWindowOpenHandler(() => ({action:'deny'}));
			void spare.loadURL(videoPage(id)).catch(() => {});
			welcomeTimer = setInterval(() => {
				if (current() && !spare.isDestroyed()) enterGuestVideo(spare, id, current).catch(() => {});
			}, 750);
		}
		const tracks = await collectCaptions(live || spare, id, current, spare ? 90_000 : 30_000);
		if (current()) {
			const file = path.join(folder, 'auto-captions.json');
			fs.writeFileSync(file + '.tmp', JSON.stringify({id, tracks, at:Date.now()}));
			fs.renameSync(file + '.tmp', file);
		}
	} finally {
		clearInterval(welcomeTimer);
		if (spare && !spare.isDestroyed()) spare.destroy();
		captionJobs.delete(id);
	}
}

function preloadFile() {
	const file = path.join(app.getPath('userData'), 'youtube-helper-preload.js');
	const ads = fs.readFileSync(path.join(__dirname, '..', 'android', 'assets', 'youtube-tv.js'), 'utf8');
	const capture = fs.readFileSync(path.join(__dirname, 'youtubeCapture.js'), 'utf8');
	fs.writeFileSync(file, ads + '\n;\n' + capture);
	return file;
}

async function ensureWindow() {
	if (win && !win.isDestroyed()) return win;
	const page = win = new BrowserWindow({
		show: false,
		width: 1920,
		height: 1080,
		useContentSize: true,
		webPreferences: {
			partition: 'persist:youtube',
			contextIsolation: false,
			sandbox: true,
			nodeIntegration: false,
			preload: preloadFile(),
			backgroundThrottling: false
		}
	});
	win.webContents.setAudioMuted(true);
	win.webContents.setUserAgent(AGENT);
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.on('closed', () => {
		if (win === page) win = null;
	});
	await page.loadURL('about:blank');
	const dbg = page.webContents.debugger;
	dbg.attach('1.3');
	await dbg.sendCommand('Runtime.enable');
	await dbg.sendCommand('Runtime.addBinding', { name: '__catalogCapture' });
	dbg.on('message', (_e, method, p) => {
		if (page !== win || method !== 'Runtime.bindingCalled' || p.name !== '__catalogCapture') return;
		try {
			received(JSON.parse(p.payload));
		} catch (e) {
			note(`capture: ${e.message}`);
		}
	});
	return page;
}

const js = (code) => (win && !win.isDestroyed() ? win.webContents.executeJavaScript(code).catch(() => null) : Promise.resolve(null));

function note(text) {
	if (job) job.log.push(`${((Date.now() - job.started) / 1000).toFixed(1)}s ${text}`);
}

/* ------------------------------------------------------------ what the player receives */

function received(m) {
	if (!job) return;
	if (m.k === 'track') {
		const kind = /^video/.test(m.mime) ? 'video' : 'audio';
		job.readers[m.id] = { kind, mime: m.mime, reader: new TrackReader() };
		if (!job.tracks[kind]) job.tracks[kind] = { mime: m.mime, inits: [], pieces: [], current: -1 };
		return;
	}
	const r = job.readers[m.id];
	if (!r) return;
	if (m.k === 'abort') {
		r.reader.reset();
		return;
	}
	const track = job.tracks[r.kind];
	for (const got of r.reader.push(Buffer.from(m.b64, 'base64'))) {
		if (got.init) {
			let at = track.inits.findIndex((i) => fs.readFileSync(path.join(job.folder, i.file)).equals(got.init));
			if (at < 0) {
				at = track.inits.length;
				const file = `${r.kind}-init${at}.mp4`;
				fs.writeFileSync(path.join(job.folder, file), got.init);
				track.inits.push({ file, height: got.height || 0 });
			}
			track.current = at;
		} else if (got.piece && track.current >= 0) {
			// Each moment kept once: the first copy stays (a playlist already given out never changes).
			const start = Math.round(got.start * 1000) / 1000;
			const middle = start + got.duration / 2;
			if (track.pieces.some(([from, length]) => from <= middle && from + length > middle)) continue;
			const file = `${r.kind}-${Math.round(start * 1000)}.m4s`;
			fs.writeFileSync(path.join(job.folder, file), got.piece);
			track.pieces.push([start, Math.round(got.duration * 1000) / 1000, file, track.current]);
		}
	}
	job.dirty = true;
}

function writeIndex() {
	if (!job) return;
	job.dirty = false;
	const index = {
		id: job.id,
		duration: job.duration,
		end: job.end,
		done: job.done,
		error: job.error,
		height: job.height,
		best: job.best,
		video: job.tracks.video ?? null,
		audio: job.tracks.audio ?? null,
		log: job.log.slice(-40)
	};
	fs.writeFileSync(path.join(job.folder, 'index.tmp'), JSON.stringify(index));
	fs.renameSync(path.join(job.folder, 'index.tmp'), path.join(job.folder, 'index.json'));
}

/* ------------------------------------------------------------ driving the hidden player */

async function clickText(page, current, re) {
	const r = await page.webContents.executeJavaScript(`(() => { const el = [...document.querySelectorAll('*')].reverse().find((e) => e.childElementCount === 0 && ${re}.test(e.textContent.trim())); if (!el) return null; const b = el.getBoundingClientRect(); if (!b.width) return null; return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
	if (!r) return false;
	for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
		if (!current() || page.isDestroyed()) return false;
		page.webContents.sendInputEvent({ type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
		await new Promise((q) => setTimeout(q, 120));
	}
	return true;
}

async function pressEnter(page, current) {
	if (!current() || page.isDestroyed()) return;
	page.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
	await new Promise((q) => setTimeout(q, 120));
	if (current() && !page.isDestroyed()) page.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
}

/** What the hidden page says, on one line. */
const wordsOn = (page) => page.webContents.executeJavaScript(`document.body ? document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 400) : ''`);

/**
 * YouTube's first screens: "Get started", then who's watching: Guest, until an account is added. (Since
 * about 2026-12-21 that one says only "Guest" until a tile is highlighted, and every video stopped there.)
 */
async function enterGuestVideo(page, id, current) {
	if (!page || page.isDestroyed() || !current() || !page.webContents.getURL().startsWith('https://www.youtube.com/tv')) return false;
	const text = await wordsOn(page);
	if (!current() || page.isDestroyed()) return false;
	if (/Get started/.test(text) && !/Guest/i.test(text)) {
		await pressEnter(page, current);
		return true;
	}
	if (/\bHome\b|Recommended/.test(text)) {
		await page.webContents.executeJavaScript(`if (!location.hash.includes('watch?v=')) location.hash = ${JSON.stringify('#/watch?v=' + id)}`);
		return false;
	}
	return /\bGuest\b|Watch as guest|Add account|Who.s watching/.test(text) && clickText(page, current, '/^(Watch as guest|Guest)$/');
}

/** Whether the hidden player has begun: it opened a picture and a sound. */
const begun = (j) => ['video', 'audio'].every((kind) => Object.values(j.readers).some((reader) => reader.kind === kind));

async function open(id) {
	const page = await ensureWindow();
	if (page !== win || job?.id !== id) return;
	await page.loadURL(videoPage(id));
}

async function tick() {
	if (!job) return;
	const mine = job;
	const quiet = Date.now() - job.asked;
	const over = job.done || job.error || (job.resting && job.wanted == null);
	if (quiet > (over ? CLOSE_AFTER : CLOSE_WAITING_AFTER)) {
		job = null;
		if (win && !win.isDestroyed()) win.destroy();
		return;
	}
	if (over) return;
	if (job.dirty) writeIndex();
	if (quiet > LEFT_AFTER) {
		if (!job.waiting) note('nobody is watching: waiting');
		job.waiting = true;
		job.pace = null;
		await js(`document.querySelector('video')?.pause()`);
		return;
	}
	job.waiting = false;
	if (!begun(job)) {
		if (await enterGuestVideo(win, mine.id, () => job === mine) && job === mine) note('past the welcome screen');
		if (job !== mine) return;
		if (Date.now() - job.started > 45_000) {
			job.error = "YouTube didn't start this video in time.";
			note(job.error);
			// (What was on its page: YouTube changes its first screens now and then.)
			note(`its page: ${await wordsOn(win).catch(() => '')}`);
			if (job === mine) writeIndex();
		}
		return;
	}
	// (Played in a loop: at a video's end YouTube goes on to another one by itself.)
	const st = await js(`(() => { const v = document.querySelector('video'); if (!v || !v.duration) return null; v.muted = true; v.loop = true; if (v.playbackRate !== ${RATE}) v.playbackRate = ${RATE}; if (v.paused) v.play().catch(() => {}); let end = v.currentTime; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 1 && v.buffered.end(i) > end) end = v.buffered.end(i); return { t: v.currentTime, d: v.duration, end: end, h: v.videoHeight, best: window.__catalogCap && window.__catalogCap.best ? window.__catalogCap.best() : '' }; })()`);
	// (An advert, in front or in between: nothing is told by its length.)
	if (!st || job !== mine || st.d < job.duration / 2) return;
	if (Math.abs(st.d - job.duration) > 1) Object.assign(job, { duration: st.d, end: 0, last: 0 });
	job.height = Math.max(job.height || 0, st.h || 0);
	job.best = Math.max(job.best || 0, LEVELS.find(([level]) => level === st.best)?.[1] ?? 0);
	// All of it has come in, and the sound or the picture stops a little before the other: that's where it ends. (Twice
	// the same: the last pieces may still be on their way here.)
	if (st.end >= st.d - 0.6) {
		const last = Math.min(st.d, lastMoment(job.tracks.video), lastMoment(job.tracks.audio));
		if (last === job.last) job.end = last;
		job.last = last;
	}
	await keepUp(mine, st);
	if (job !== mine) return;
	const opened = job.wanted != null;
	if (opened) job.from = job.wanted;
	job.wanted = null;
	const missing = keptUntil(job.tracks, job.from);
	const end = (job.end || st.d) - 0.6;
	// Kept from where it's watched to the end: enough. (What's before that comes when someone goes back there.)
	job.resting = missing >= end;
	if (job.resting) {
		job.done = keptUntil(job.tracks) >= end;
		note(`${job.done ? 'all kept' : `kept from ${job.from.toFixed(0)} s to the end`} (${st.d.toFixed(0)} s, up to ${job.height}p)`);
		writeIndex();
		await js(`document.querySelector('video')?.pause()`);
		return;
	}
	// Opened, or a jump: on to the first moment from there that's missing, unless it's coming already. Later the same:
	// back to one that was lost on the way, or on over a long part that's kept.
	const near = opened || st.t >= st.d - 1 ? 1 : 15;
	if (missing >= st.t - near && missing <= st.end + near) return;
	if (job.hole !== missing) Object.assign(job, { hole: missing, tries: 0 });
	// (Gone past three times: YouTube's player has that moment and won't send it again. Opened afresh, it does.)
	if (++job.tries > 3) {
		job.error = "YouTube didn't send all of this video. Try again.";
		note(`nothing came for ${missing.toFixed(0)} s`);
		writeIndex();
		await js(`document.querySelector('video')?.pause()`);
		return;
	}
	job.pace = null;
	note(`moving to ${missing.toFixed(0)} s`);
	await js(`document.querySelector('video').currentTime = ${missing}`);
}

/** How long the line gets before a lower picture is asked for. */
const SLOW_FOR = 20_000;

/**
 * Pieces have to come in faster than they're watched. When they haven't for 20 seconds, the next
 * picture down is asked for (1080p, 720p, then 480p, never less).
 */
async function keepUp(mine, st) {
	const kept = (mine.tracks.video?.pieces ?? []).reduce((sum, piece) => sum + piece[1], 0);
	const now = Date.now();
	if (!mine.pace || mine.wanted != null) {
		mine.pace = { at: now, kept };
		return;
	}
	if (now - mine.pace.at < SLOW_FOR) return;
	const speed = ((kept - mine.pace.kept) * 1000) / (now - mine.pace.at);
	mine.pace = { at: now, kept };
	// (Plenty ahead already: YouTube's player is resting, not struggling. Or it's nearly all here.)
	if (speed >= 1.1 || st.end - st.t > 20 || st.end >= st.d - 1) return;
	const next = LEVELS[mine.level + 1];
	if (!next) return;
	mine.level += 1;
	note(`${speed.toFixed(1)}x: the line is too slow for ${LEVELS[mine.level - 1][1]}p, asking for ${next[1]}p`);
	await js(`window.__catalogCap && window.__catalogCap.hold(${JSON.stringify(next[0])})`);
}

/** Kept at a far lower picture than YouTube has it in (before 1080p was asked for by name): kept afresh. */
const tooLow = (index) => index.height > 0 && index.height < (index.best ? Math.min(index.best, 480) : 480);

/** What's kept of a video already, whole or left part way (another one was opened, or Catalog closed): gone on from. */
function keptBefore(folder) {
	try {
		const index = JSON.parse(fs.readFileSync(path.join(folder, 'index.json'), 'utf8'));
		return index.video && index.audio && !tooLow(index) ? index : null;
	} catch {
		return null;
	}
}

/** Where the last piece of a track ends. */
const lastMoment = (track) => (track?.pieces ?? []).reduce((last, [start, length]) => Math.max(last, start + length), 0);

/** How far both tracks are kept without a gap, from the start or from a later place. */
function keptUntil(tracks, from = 0) {
	const until = (track) => {
		let end = from;
		for (const [start, length] of [...(track?.pieces ?? [])].sort((a, b) => a[0] - b[0])) {
			if (start + length <= from) continue;
			if (start > end + 0.3) break;
			end = Math.max(end, start + length);
		}
		return end;
	};
	return Math.min(until(tracks.video), until(tracks.audio));
}

/** Older videos go, keeping the newest KEEP. */
function tidy(dir, keep) {
	try {
		const all = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== keep);
		const dated = all.map((d) => ({ name: d.name, at: fs.statSync(path.join(dir, d.name)).mtimeMs })).sort((a, b) => b.at - a.at);
		for (const old of dated.slice(KEEP - 1)) fs.rmSync(path.join(dir, old.name), { recursive: true, force: true });
	} catch {}
}

/** The server's ask: keep `id` from `from` on, or (resumeOnly) someone is still watching it. */
async function capture(message) {
	const id = String(message.id ?? '');
	const dir = String(message.dir ?? '');
	const from = Number(message.from) || 0;
	if (!/^[\w-]{6,20}$/.test(id) || !dir) return;
	if (message.resumeOnly && job && job.id !== id) return;
	const folder = path.join(dir, id);
	if (message.captionsOnly) return keepCaptions(id, folder);
	if (!message.resumeOnly) selectedId = id;
	// (One that wouldn't start is tried again when it's opened again, not by a player still waiting for more.)
	if (job && job.id === id && (!job.error || message.resumeOnly)) {
		job.asked = Date.now();
		if (!message.resumeOnly) job.wanted = from;
		return;
	}
	const kept = keptBefore(folder);
	// (Kept from there to the end: nothing to fetch.)
	if (kept && (kept.done || keptUntil(kept, from) >= (kept.end || kept.duration || Infinity) - 0.6)) return;
	if (!kept) fs.rmSync(folder, { recursive: true, force: true });
	fs.mkdirSync(folder, { recursive: true });
	// Keep the previous document's late media events out of the next episode.
	if (win && !win.isDestroyed()) win.destroy();
	const mine = job = { id, folder, started: Date.now(), asked: Date.now(), waiting: false, resting: false, readers: {}, tracks: {}, done: false, error: null, duration: 0, end: 0, height: 0, best: 0, level: 0, pace: null, from, wanted: from, dirty: true, log: [] };
	if (kept) {
		const { video, audio, duration, end = 0, height, best } = kept;
		// (Each piece belongs to a start part: the hidden player sends its own first.)
		Object.assign(job, { tracks: { video: { ...video, current: -1 }, audio: { ...audio, current: -1 } }, duration, end, height, best });
		note(`kept before up to ${keptUntil(job.tracks, from).toFixed(0)} s`);
	}
	// (First: until then an earlier try's error stands there as this one's.)
	writeIndex();
	tidy(dir, id);
	if (!ticker) ticker = setInterval(() => tick().catch(() => {}), 700);
	try {
		await open(id);
	} catch (e) {
		if (job !== mine) return;
		job.error = "YouTube didn't start this video in time.";
		note(e.message);
		writeIndex();
	}
}

module.exports = { captureYouTube: capture };
