/*
 * Catalog's part of YouTube on the TV. YouTube's own TV app (https://www.youtube.com/tv) runs as
 * it is, with everything it has (accounts, subscriptions, search, Shorts, live); the TV app puts
 * this at the top of its page, before any of YouTube's own scripts. Two jobs:
 *
 * 1. Formats. YouTube's TV app asks which videos the TV can play the way TVs answer
 *    ("video/webm; codecs=vp9; width=3840; framerate=60"), and checks the answers with nonsense
 *    values a real TV refuses. A web view ignores the extra details and says yes to everything,
 *    so YouTube refused to play ("This video format is not supported"). Here the details are
 *    judged like a TV does (up to 1080p, 60 fps, no HDR) and the rest asked of the web view.
 *
 * 2. Ads. YouTube sends the ads inside its own data (adPlacements, playerAds, adSlots). They are
 *    taken out before YouTube's page reads that data, so it never knows there were any.
 *    Proven 2026-11-03 (scripts/dev/youtube-tv): without this a 15 s ad came before the video;
 *    with it, the video started at once.
 *
 * The computer's YouTube window (electron/youtubeWindow.cjs) runs this too, on YouTube's normal
 * website: its ad data is taken out before the page reads it as well, and ad tiles are hidden as a
 * safety net for any ad that still comes.
 *
 * If YouTube changes how it sends ads, this is the file to change. The TV app has to be rebuilt
 * (npm run tv) for a change here to reach the TVs.
 */
(function () {
	if (window.__catalogYouTube) return;
	window.__catalogYouTube = { adsRemoved: 0 };

	// YouTube's own "exit" closes the page: back to Catalog instead.
	if (window.CatalogYouTube) {
		window.close = function () { window.CatalogYouTube.close(); };
	}

	/* ---------------------------------------------------------------- passkeys */
	// Google's sign-in page asks for a passkey "as you type" the moment it opens (conditional
	// mediation). Chrome shows that as a quiet suggestion under the email box; Catalog's window has
	// no such suggestion, so Windows popped up its full passkey dialog while the email was being
	// typed, for accounts with no passkey at all. Here that kind of ask is said to be unavailable and
	// is left waiting; a passkey asked for on purpose ("Use your passkey") still works.
	try {
		if (window.PublicKeyCredential) {
			PublicKeyCredential.isConditionalMediationAvailable = function () { return Promise.resolve(false); };
		}
		var creds = navigator.credentials;
		if (creds && creds.get) {
			var getCredential = creds.get.bind(creds);
			creds.get = function (options) {
				if (!options || options.mediation !== 'conditional') return getCredential(options);
				return new Promise(function (_resolve, reject) {
					var signal = options.signal;
					if (signal) signal.addEventListener('abort', function () {
						reject(new DOMException('The operation was aborted.', 'AbortError'));
					});
				});
			};
		}
	} catch (e) {}

	/* ---------------------------------------------------------------- formats */
	// Only when YouTube is told this is a TV (the Fire TV, the Roku's hidden player). The
	// computer's YouTube window is YouTube's normal website, which asks like any browser.
	var asTv = /SMART-TV|Tizen|Web0S/i.test(navigator.userAgent);
	// A hidden profile-song prefetch used to leave tiny (144p) in this shared browser storage.
	if (!asTv && /(^|\.)youtube\.com$/.test(location.hostname)) {
		try {
			var rememberedQuality = localStorage.getItem('yt-player-quality');
			if (rememberedQuality !== null && /tiny/i.test(rememberedQuality)) localStorage.removeItem('yt-player-quality');
		} catch (e) {}
	}
	if (asTv && window.MediaSource && MediaSource.isTypeSupported) {
		var ask = MediaSource.isTypeSupported.bind(MediaSource);
		var RULES = {
			width: function (v) { return +v > 0 && +v <= 1920; },
			height: function (v) { return +v > 0 && +v <= 1080; },
			framerate: function (v) { return +v > 0 && +v <= 60; },
			bitrate: function (v) { return +v > 0 && +v <= 100000000; },
			channels: function (v) { return +v > 0 && +v <= 8; },
			samplerate: function (v) { return +v > 0 && +v <= 96000; },
			eotf: function (v) { return /^bt709$/i.test(v); },
			cryptoblockformat: function (v) { return /^subsample$/i.test(v); },
			'decode-to-texture': function (v) { return /^(true|false)$/i.test(v); },
			experimental: function (v) { return /^allowed$/i.test(v); },
			tunnelmode: function (v) { return /^false$/i.test(v); },
			features: function () { return true; }
		};
		MediaSource.isTypeSupported = function (type) {
			var parts = String(type).split(';');
			var plain = [];
			var ok = true;
			for (var i = 0; i < parts.length; i++) {
				var p = parts[i].trim();
				if (!p) continue;
				var m = p.match(/^([a-z-]+)=(.*)$/i);
				var rule = m && RULES[m[1].toLowerCase()];
				if (!rule) { plain.push(p); continue; }
				if (!rule(m[2].replace(/^"|"$/g, ''))) ok = false;
			}
			return ok && ask(plain.join('; '));
		};
	}

	/* ---------------------------------------------------------------- ads on the website */
	// The computer's YouTube window is YouTube's normal website. Its player data is pruned below
	// before the page reads it (the same ad keys as YouTube's TV app); measured 2026-12-27: a video
	// clicked in the page starts in about a second, no ad seen. Only the very first video of a profile
	// YouTube has never seen takes 7 to 16 s, with or without this. The old `params: "eAFgAQ"` request trick is NOT used: YouTube now
	// detects it and kills playback ~1 minute in.
	// Safety net when an ad comes anyway (Shorts, a refusal): it's covered in black, muted and run at
	// 16x, and the window presses Skip with a real click (youtubeWindow.cjs); YouTube's server still
	// sends the video a few seconds after the ad starts. Ad tiles are hidden from view, not removed.
	// Phones get YouTube's mobile website through Catalog's own address (src/lib/server/youtubePhone.ts),
	// which marks the page before this runs.
	var onYouTube = /(^|\.)youtube\.com$/.test(location.hostname) || window.__catalogProxied === 1;

	if (!asTv && onYouTube) {
		var HIDE = [
			'#masthead-ad', 'ytd-ad-slot-renderer', 'ytd-rich-item-renderer:has(ytd-ad-slot-renderer)',
			'ytd-rich-section-renderer:has(ytd-statement-banner-renderer)', 'ytd-banner-promo-renderer',
			'ytd-statement-banner-renderer', 'ytd-in-feed-ad-layout-renderer', 'ytd-promoted-sparkles-web-renderer',
			'ytd-promoted-video-renderer', 'ytd-compact-promoted-video-renderer', 'ytd-display-ad-renderer',
			'ytd-search-pyv-renderer', 'ytd-player-legacy-desktop-watch-ads-renderer', '#player-ads',
			'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]', 'ytd-companion-slot-renderer',
			'ytd-action-companion-ad-renderer', 'ytd-merch-shelf-renderer', 'ytd-brand-video-shelf-renderer',
			'ytd-brand-video-singleton-renderer', '.ytp-ad-overlay-container', '.ytp-suggested-action',
			// YouTube's own promotions ("Want music made for your desktop?", Premium offers).
			'ytd-mealbar-promo-renderer', 'yt-mealbar-promo-renderer', 'tp-yt-paper-dialog:has(ytd-mealbar-promo-renderer)',
			// The mobile website (phones): ad tiles, sponsored cards, and "Open App" / app promotions.
			'ad-slot-renderer', 'ytm-promoted-sparkles-web-renderer', 'ytm-promoted-video-renderer', 'ytm-companion-slot',
			'ytm-companion-ad-renderer', 'ytm-rich-item-renderer:has(ad-slot-renderer)', 'ytm-mealbar-promo-renderer',
			'ytm-statement-banner-renderer', 'ytm-brand-video-shelf-renderer', 'a[href^="vnd.youtube"]',
			'ytm-item-section-renderer:has(> lazy-list > ad-slot-renderer:only-child)'
		];
		var css = document.createElement('style');
		css.textContent =
			HIDE.join(',') + '{display:none!important}' +
			// While an ad plays it's covered in black. (Not hidden: an ad nobody can see pauses itself.)
			'#movie_player.ad-showing::after{content:"";position:absolute;inset:0;background:#000;z-index:1000;pointer-events:none}';
		var addCss = function () {
			if (!css.isConnected) (document.head || document.documentElement).appendChild(css);
		};
		if (document.documentElement) addCss();
		document.addEventListener('DOMContentLoaded', addCss);

		var hurried = null; // the video sped up for an ad, and how it was before
		var hurry = function () {
			var player = document.getElementById('movie_player');
			var video = player && player.querySelector('video');
			var ad = !!(player && player.classList.contains('ad-showing'));
			if (ad && video) {
				if (!hurried || hurried.video !== video) {
					hurried = { video: video, muted: video.muted, rate: video.playbackRate === 16 ? 1 : video.playbackRate };
					window.__catalogYouTube.adsHurried = (window.__catalogYouTube.adsHurried || 0) + 1;
				}
				video.muted = true;
				if (video.playbackRate !== 16) video.playbackRate = 16;
				if (video.paused) video.play().catch(function () {});
			} else if (hurried) {
				// The ad is over: the video as it was.
				hurried.video.playbackRate = hurried.rate;
				hurried.video.muted = hurried.muted;
				hurried = null;
			}
		};
		setInterval(hurry, 50);

		// When YouTube puts an ad tile in a 3-card Home row, hiding it leaves a 2-card gap on that row.
		// Remove the hidden ad item and pull the next real video card up so every row stays full (3 cards).
		var AD_ITEM_SEL = 'ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer, ytd-display-ad-renderer';
		var reflowHomeRows = function () {
			if (location.pathname !== '/') return;
			var rows = document.querySelectorAll('ytd-rich-grid-renderer ytd-rich-grid-row');
			if (rows.length < 2) return;
			for (var i = 0; i < rows.length - 1; i++) {
				var box = rows[i].querySelector(':scope > #contents');
				if (!box) continue;
				var removed = false;
				var items = box.querySelectorAll(':scope > ytd-rich-item-renderer');
				for (var j = 0; j < items.length; j++) {
					if (items[j].querySelector(AD_ITEM_SEL)) {
						items[j].remove();
						removed = true;
					}
				}
				if (!removed) continue;
				// Pull the first real video card from a subsequent row to fill the missing slot.
				for (var k = i + 1; k < rows.length; k++) {
					var nextBox = rows[k].querySelector(':scope > #contents');
					if (!nextBox) continue;
					var donor = null;
					var nextItems = nextBox.querySelectorAll(':scope > ytd-rich-item-renderer');
					for (var m = 0; m < nextItems.length; m++) {
						if (!nextItems[m].querySelector(AD_ITEM_SEL)) {
							donor = nextItems[m];
							break;
						}
					}
					if (donor) {
						box.appendChild(donor);
						break;
					}
				}
			}
		};
		setInterval(reflowHomeRows, 400);

		// NOTE: Do NOT inject `params: "eAFgAQ"` into /youtubei/v1/player — YouTube's server now
		// detects that spoofed embed parameter and kills playback ~1 minute in with
		// "Something went wrong. Refresh or try again later." Ad tiles are hidden via CSS above,
		// and any video ad is covered in black, muted, fast-forwarded at 16x, and auto-skipped.
	}


	/* ---------------------------------------------------------------- ads in YouTube's data */
	// YouTube's TV app (the Fire TV, the Roku's hidden player) and its normal website (the computer's
	// YouTube window, phone proxy): the ads are taken out of its data before its page reads it.
	// (Not Studio, consent and other YouTube pages: their data isn't a viewer's and may need its own fields.)
	var viewerSite = window.__catalogProxied === 1 || /^(?:(?:www|m|music)\.)?youtube\.com$/i.test(location.hostname);
	if (!asTv && !(onYouTube && viewerSite)) return;
	var AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
	var AD_ITEMS = ['adSlotRenderer', 'tvMastheadRenderer', 'promotedSparklesWebRenderer', 'adBreakServiceRenderer',
		'bannerPromoRenderer', 'statementBannerRenderer', 'brandVideoShelfRenderer', 'brandVideoSingletonRenderer',
		'promotedVideoRenderer', 'compactPromotedVideoRenderer', 'searchPyvRenderer', 'movingThumbnailAdRenderer'];
	function hasAd(it) {
		if (!it || typeof it !== 'object') return false;
		for (var i = 0; i < AD_ITEMS.length; i++) if (it[AD_ITEMS[i]]) return true;
		return false;
	}
	function isAdItem(it) {
		if (hasAd(it)) return true;
		// The website wraps them: a home-page tile (richItemRenderer.content), a side panel.
		if (it && it.richItemRenderer && hasAd(it.richItemRenderer.content)) return true;
		if (it && it.richSectionRenderer && hasAd(it.richSectionRenderer.content)) return true;
		var panel = it && it.engagementPanelSectionListRenderer;
		if (panel && panel.content && panel.content.adsEngagementPanelContentRenderer) return true;
		return false;
	}
	function prune(o, depth) {
		if (!o || typeof o !== 'object' || depth > 40) return;
		if (Array.isArray(o)) {
			for (var i = o.length - 1; i >= 0; i--) {
				if (isAdItem(o[i])) {
					o.splice(i, 1);
					window.__catalogYouTube.adsRemoved++;
				} else prune(o[i], depth + 1);
			}
			return;
		}
		for (var k = 0; k < AD_KEYS.length; k++) {
			if (AD_KEYS[k] in o) {
				delete o[AD_KEYS[k]];
				window.__catalogYouTube.adsRemoved++;
			}
		}
		for (var key in o) prune(o[key], depth + 1);
	}
	var AD_HINT = /adPlacements|adSlots|playerAds|adBreakHeartbeatParams|adSlotRenderer|tvMastheadRenderer|promotedSparklesWebRenderer|adBreakServiceRenderer|bannerPromoRenderer|statementBannerRenderer|brandVideoShelfRenderer|brandVideoSingletonRenderer|promotedVideoRenderer|compactPromotedVideoRenderer|searchPyvRenderer|movingThumbnailAdRenderer/;
	var parse = JSON.parse;
	JSON.parse = function (text) {
		var out = parse.apply(this, arguments);
		if (typeof text !== 'string' || AD_HINT.test(text)) {
			try { prune(out, 0); } catch (e) {}
		}
		return out;
	};
	// The website's first page comes with its data written into the page itself
	// (ytInitialPlayerResponse, ytInitialData), not through JSON.parse: catch it as it is set.
	['ytInitialPlayerResponse', 'ytInitialData'].forEach(function (name) {
		var value;
		try {
			Object.defineProperty(window, name, {
				configurable: true,
				get: function () { return value; },
				set: function (v) {
					try { prune(v, 0); } catch (e) {}
					value = v;
				}
			});
		} catch (e) {}
	});
	if (window.Response && Response.prototype.json) {
		Response.prototype.json = function () {
			return this.text().then(function (text) {
				var out = parse(text);
				if (AD_HINT.test(text)) {
					try { prune(out, 0); } catch (e) {}
				}
				return out;
			});
		};
	}
})();
