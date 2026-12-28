/*
 * YouTube's and Twitch's own players play in windows of their own, where nothing that went wrong was ever noticed: an ad
 * that got through, the ad blocker missing, an error screen, a video standing still. Looked at every ten seconds, and
 * written in main-errors.log, which goes to the owner as a problem report (src/lib/server/mainErrors.ts). Each kind once
 * an hour, and never which video or channel it was.
 */
const EVERY = 10_000;
const AGAIN_AFTER = 60 * 60_000;
const STILL_FOR = 60_000;
const lately = new Map();

const LOOK = {
	Twitch: `(() => {
		const live = [...document.querySelectorAll('.video-player video')].find((one) => !one.dataset.catalogRecording);
		const covered = window.__catalogRecording?.showing === true;
		// (Also asks about grown-up content and subscriptions: only its numbered errors count.)
		const gate = document.querySelector('[data-a-target="player-overlay-content-gate"]')?.innerText.replace(/\\s+/g, ' ').slice(0, 120) ?? '';
		// (vaft skips clip pages on purpose and doesn't mark itself there.)
		const vaftSkips = /^\\/(?:[^/]+\\/)?clip\\//.test(location.pathname);
		return {
			watching: Boolean(live) && !document.hidden && navigator.onLine,
			at: live?.currentTime ?? 0, paused: live?.paused ?? true, ready: live?.readyState ?? 0, covered,
			adNow: Boolean(document.querySelector('[data-a-target="video-ad-label"]')),
			wrong: !vaftSkips && window.twitchAdSolutionsVersion === undefined && document.readyState === 'complete' ? 'the ad blocker isn\\'t in the page'
				: /#\\d{4}/.test(gate) ? 'an error over the video: ' + gate : ''
		};
	})()`,
	YouTube: `(() => {
		const player = document.querySelector('#movie_player, #shorts-player');
		const v = player?.querySelector('video');
		const error = player?.querySelector('.ytp-error-content-wrap-reason')?.innerText?.replace(/\\s+/g, ' ').slice(0, 120);
		return {
			watching: Boolean(v) && /^\\/(watch|shorts|live)/.test(location.pathname) && !document.hidden && navigator.onLine,
			at: v?.currentTime ?? 0, paused: v?.paused ?? true, ready: v?.readyState ?? 0, covered: false,
			ads: window.__catalogYouTube?.adsHurried ?? 0,
			adNow: Boolean(player?.classList.contains('ad-showing')),
			wrong: !window.__catalogYouTube ? 'the no-ads script isn\\'t in the page' : /went wrong|try again|error|unavailable|not available/i.test(error ?? '') ? 'an error over the video: ' + error : ''
		};
	})()`
};

let note = () => {};
/** Where the lines go (main.cjs noteMainError). */
const noteWith = (write) => void (note = write);

/** `name`: 'YouTube' or 'Twitch'; `page`: its webContents. */
function watchPlayer(name, page) {
	const tell = (kind, text) => {
		const key = `${name}|${kind}`;
		if (Date.now() - (lately.get(key) ?? 0) < AGAIN_AFTER) return;
		lately.set(key, Date.now());
		note(`${name}: ${text}`);
	};
	let still = 0;
	let at = -1;
	let ads = 0;
	let asking = false;
	const online = name === 'YouTube' ? /^https:\/\/(?:[a-z0-9-]+\.)*youtube\.com\//i : /^https:\/\/(?:[a-z0-9-]+\.)*twitch\.tv\//i;
	const timer = setInterval(async () => {
		if (page.isDestroyed()) return clearInterval(timer);
		if (asking) return;
		// (Parked about:blank tabs and the like: nothing to look at, and no renderer to wake.)
		if (!online.test(page.getURL())) { still = 0; at = -1; return; }
		asking = true;
		const now = await page.executeJavaScript(LOOK[name]).catch(() => null);
		asking = false;
		if (!now?.watching) { still = 0; at = -1; return; }
		if (now.wrong) tell(now.wrong.slice(0, 20), now.wrong);
		if (name === 'Twitch') {
			// (vaft's banner says a break was detected, not that an ad played: only Twitch's own ad label,
			// while not covered by the recording, means one really reached the screen.)
			if (now.adNow && !now.covered) tell('ad', 'a video ad played on the live player');
		} else if ((now.ads ?? 0) > ads) {
			tell('ad', `a video ad came anyway (covered and hurried past), ${now.ads} on this page`);
		}
		ads = now.ads ?? 0;
		// (Paused with enough loaded is somebody's own pause, one that never began may be a channel that
		// isn't live, and a black opening ad the blocker is handling isn't a fault either.)
		const stuck = !now.covered && !now.adNow && now.ready < 3 && (!now.paused || now.at > 0) && now.at === at;
		still = stuck ? still + EVERY : 0;
		at = now.at;
		if (still >= STILL_FOR) { tell('still', `the video stood still for a minute (readyState ${now.ready}, at ${Math.round(now.at)} s)`); still = 0; }
	}, EVERY);
	page.once('destroyed', () => clearInterval(timer));
}

module.exports = { watchPlayer, noteWith };
