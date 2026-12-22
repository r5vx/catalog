/*
 * Keeps the sound of a profile theme song while Catalog's hidden profile-song window plays it
 * (electron/profileMusic.cjs). Runs at the top of that window's page, before YouTube's own
 * scripts, next to android/assets/youtube-tv.js.
 *
 * YouTube's player feeds the song to the browser in pieces (Media Source). Every piece of the
 * sound track is copied here as it goes in, and which seconds of the song have arrived is noted.
 * When the song has played to the end with no gaps, electron/profileMusic.cjs takes the pieces,
 * tidies them (electron/songFile.cjs) and saves them as <videoId>.m4a/.webm, so the next play
 * starts at once from the file.
 *
 * Why not download the song's address instead: YouTube answers only the first part of a song's
 * address outside its own player (proven 2026-12-09: the first 1 MB, then 403), so the old
 * download never saved anything.
 */
(function () {
	if (window.__catalogSongCapture) return;

	const MAX_BYTES = 40_000_000;
	/** One entry per sound track YouTube opened on this page (an ad gets its own). */
	const tracks = [];
	const state = { done: false, duration: 0, lastTime: 0 };

	function player() {
		return document.getElementById('movie_player');
	}
	function adShowing() {
		const p = player();
		return !!(p && p.classList.contains('ad-showing'));
	}
	function copyOf(data) {
		if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
		if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
		return null;
	}

	/** Which seconds have arrived, kept as sorted [start, end] spans. */
	function noteArrived(track, sb) {
		try {
			const b = sb.buffered;
			for (let i = 0; i < b.length; i++) addSpan(track.spans, b.start(i), b.end(i));
		} catch {}
	}
	function addSpan(spans, s, e) {
		spans.push([s, e]);
		spans.sort((a, b) => a[0] - b[0]);
		const out = [];
		for (const span of spans) {
			const last = out[out.length - 1];
			if (last && span[0] <= last[1] + 0.25) last[1] = Math.max(last[1], span[1]);
			else out.push([span[0], span[1]]);
		}
		spans.length = 0;
		spans.push(...out);
	}
	function arrivedSeconds(track) {
		return track.spans.reduce((sum, s) => sum + (s[1] - s[0]), 0);
	}

	function hookMediaSource(MS) {
		if (!MS || !MS.prototype || MS.prototype.__catalogSongHook) return;
		MS.prototype.__catalogSongHook = true;
		const add = MS.prototype.addSourceBuffer;
		MS.prototype.addSourceBuffer = function (type) {
			const sb = add.call(this, type);
			try {
				if (/^audio\//i.test(String(type))) {
					const track = { mime: String(type), parts: [], bytes: 0, ad: adShowing(), changed: false, spans: [] };
					tracks.push(track);
					sb.__catalogSongTrack = track;
					sb.addEventListener('updateend', () => noteArrived(track, sb));
				}
			} catch {}
			return sb;
		};
	}
	hookMediaSource(window.MediaSource);
	hookMediaSource(window.ManagedMediaSource);

	const SB = window.SourceBuffer;
	if (SB && SB.prototype) {
		const append = SB.prototype.appendBuffer;
		SB.prototype.appendBuffer = function (data) {
			try {
				const track = this.__catalogSongTrack;
				if (track && !state.done) {
					if (adShowing()) track.ad = true;
					const bytes = copyOf(data);
					if (bytes && track.bytes + bytes.length < MAX_BYTES) {
						track.parts.push(bytes);
						track.bytes += bytes.length;
					}
				}
			} catch {}
			return append.call(this, data);
		};
		if (SB.prototype.changeType) {
			const change = SB.prototype.changeType;
			SB.prototype.changeType = function (type) {
				try {
					const track = this.__catalogSongTrack;
					if (track && track.bytes) track.changed = true;
				} catch {}
				return change.call(this, type);
			};
		}
	}

	function finish(v) {
		if (state.done || adShowing()) return;
		if (!v || !Number.isFinite(v.duration) || v.duration < 20) return;
		state.done = true;
		state.duration = v.duration;
	}
	// Media events don't bubble, but the document hears them on the way down.
	document.addEventListener('timeupdate', (e) => {
		const v = e.target;
		if (v instanceof HTMLMediaElement && !adShowing()) state.lastTime = v.currentTime;
	}, true);
	document.addEventListener('ended', (e) => finish(e.target), true);
	// Played with loop on (someone listening): the jump back to the start is the end.
	document.addEventListener('seeking', (e) => {
		const v = e.target;
		if (!(v instanceof HTMLMediaElement)) return;
		if (Number.isFinite(v.duration) && state.lastTime >= v.duration - 1.5 && v.currentTime < 1) finish(v);
	}, true);

	/** The song's own sound track: not an ad, the most seconds arrived. */
	function best() {
		let pick = null;
		for (const t of tracks) {
			if (t.ad || t.changed || !t.bytes) continue;
			if (!pick || arrivedSeconds(t) > arrivedSeconds(pick)) pick = t;
		}
		return pick;
	}
	function complete(track) {
		if (!track || !state.duration) return false;
		const spans = track.spans;
		if (!spans.length) return false;
		// One unbroken span from the start to the end.
		return spans[0][0] <= 0.5 && spans.some((s) => s[0] <= 0.5 && s[1] >= state.duration - 1);
	}

	window.__catalogSongCapture = {
		/** How it's going, small enough to ask often. */
		status() {
			const t = best();
			return {
				done: state.done,
				complete: complete(t),
				duration: state.duration,
				bytes: t ? t.bytes : 0,
				arrived: t ? Math.round(arrivedSeconds(t)) : 0,
				mime: t ? t.mime : ''
			};
		},
		/** The song's sound, once it's all there. */
		take() {
			const t = best();
			if (!state.done || !complete(t)) return null;
			const out = new Uint8Array(t.bytes);
			let at = 0;
			for (const p of t.parts) {
				out.set(p, at);
				at += p.length;
			}
			return { mime: t.mime, duration: state.duration, bytes: out };
		}
	};
})();

/*
 * The hidden prefetcher must never change the quality remembered by the user's YouTube window.
 * It shares persist:youtube and profileMusic's hurry() asks the player for the smallest picture
 * (tiny/144p), which YouTube writes back into this localStorage entry. Keep the value from before
 * this page told it anything, put it back at once, and drop a tiny left behind by the old bug.
 */
(function () {
	if (window.__catalogSongQuality || !/(^|\.)youtube\.com$/.test(location.hostname)) return;
	const KEY = 'yt-player-quality';
	let remembered;
	try {
		remembered = localStorage.getItem(KEY);
		if (remembered !== null && /tiny/i.test(remembered)) {
			remembered = null;
			localStorage.removeItem(KEY);
		}
	} catch {
		return;
	}
	function restore() {
		try {
			if (localStorage.getItem(KEY) === remembered) return;
			if (remembered === null) localStorage.removeItem(KEY);
			else localStorage.setItem(KEY, remembered);
		} catch {}
	}
	window.__catalogSongQuality = { restore };
	restore();
	setInterval(restore, 100);
})();
