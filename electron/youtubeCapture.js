/*
 * In the computer's hidden YouTube window (youtubeHelper.cjs), after android/assets/youtube-tv.js:
 * copies every piece YouTube's own player puts into its video (MediaSource) to the computer, which
 * hands them to a Roku as a stream. YouTube's player does everything else itself (its sign-in,
 * its checks, its streaming), so nothing here depends on how YouTube delivers video.
 *
 * Asks for formats a Roku plays: H.264 picture and AAC sound (no VP9, AV1, HEVC or Opus).
 * Asks for 1080p by name, from before the first piece: left to itself, YouTube's player picks by how
 * the line is doing that second, and one episode was kept whole at 144p while the line was busy
 * (Return of Ghawar, 2026-12-13). The computer lowers it (`hold`) only when the line can't keep up.
 * `window.__catalogCapture` is set up by the computer (a DevTools binding) and takes text only,
 * so the bytes go as base64.
 */
(function () {
	if (window.__catalogCap) return;
	window.__catalogCap = { tracks: 0 };

	var ask = MediaSource.isTypeSupported;
	MediaSource.isTypeSupported = function (type) {
		if (/vp0?9|av01|opus|ec-3|ac-3|hev1|hvc1/i.test(String(type))) return false;
		return ask.call(MediaSource, type);
	};

	var LEVELS = ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
	var wanted = LEVELS[0];
	var held = '';
	// YouTube remembers a quality asked for, and the computer's own YouTube window shares what it
	// remembers: put back as it was.
	var REMEMBERED = 'yt-player-quality';
	var remembered = null;
	try { remembered = localStorage.getItem(REMEMBERED); } catch (e) {}
	function forget() {
		if (localStorage.getItem(REMEMBERED) === remembered) return;
		if (remembered === null) localStorage.removeItem(REMEMBERED);
		else localStorage.setItem(REMEMBERED, remembered);
	}
	function player() {
		var all = document.querySelectorAll('.html5-video-player');
		for (var i = 0; i < all.length; i++) if (typeof all[i].setPlaybackQualityRange === 'function') return all[i];
		return null;
	}
	/** The best this video has, no higher than what's wanted ('' until YouTube lists them). */
	function best() {
		var p = player();
		var has = (p && p.getAvailableQualityLevels && p.getAvailableQualityLevels()) || [];
		for (var i = LEVELS.indexOf(wanted); i < LEVELS.length; i++) if (has.indexOf(LEVELS[i]) >= 0) return LEVELS[i];
		return '';
	}
	function keepQuality() {
		try {
			forget();
			var p = player();
			if (!p) return;
			var level = best() || wanted;
			if (held === level && p.getPreferredQuality && p.getPreferredQuality() === level) return;
			held = level;
			p.setPlaybackQualityRange(level, level);
		} catch (e) {}
	}
	setInterval(keepQuality, 100);
	window.__catalogCap.best = best;
	window.__catalogCap.hold = function (level) {
		wanted = level;
		keepQuality();
	};

	function send(o) {
		if (window.__catalogCapture) window.__catalogCapture(JSON.stringify(o));
	}
	function base64(u8) {
		var s = '';
		for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
		return btoa(s);
	}

	var add = MediaSource.prototype.addSourceBuffer;
	MediaSource.prototype.addSourceBuffer = function (mime) {
		var buffer = add.call(this, mime);
		var id = ++window.__catalogCap.tracks;
		send({ k: 'track', id: id, mime: mime });
		var append = buffer.appendBuffer;
		buffer.appendBuffer = function (data) {
			try {
				var u8 = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
				send({ k: 'data', id: id, b64: base64(u8) });
			} catch (e) {}
			return append.call(this, data);
		};
		var abort = buffer.abort;
		buffer.abort = function () {
			send({ k: 'abort', id: id });
			return abort.call(this);
		};
		return buffer;
	};
})();
