/**
 * YouTube's website as Catalog opens it (youtubeWindow.cjs), signed out and with nothing kept, on the real YouTube: until
 * the video itself plays, how long an ad was on, and whether it's still playing after a minute (YouTube once ended videos
 * asked for "without ads" right about then). Two scripts side by side say whether a change made it better.
 *   npx electron scripts/dev/youtube-ads-test.cjs <scratch folder> [seconds, 70] [videos, a,b] [another youtube-tv.js to compare]
 * Goes out to YouTube, small and muted, in windows off the screen: not part of `npm test`.
 */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const given = process.argv.slice(process.argv.findIndex((one) => one.endsWith('youtube-ads-test.cjs')) + 1).filter((one) => !one.startsWith('--'));
const [work, seconds = '70', videos = 'kJQP7kiw5Fk,JGwWNGJdvx8', other] = given;
if (!work) throw new Error('A scratch folder, please');
fs.mkdirSync(work, { recursive: true });
app.setPath('userData', path.join(work, `profile-${Date.now()}`));
for (const [name, value] of [['mute-audio'], ['autoplay-policy', 'no-user-gesture-required'], ['disable-features', 'CalculateNativeWinOcclusion'], ['disable-backgrounding-occluded-windows'], ['disable-renderer-backgrounding']]) app.commandLine.appendSwitch(name, value);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const own = path.join(__dirname, '..', '..', 'android', 'assets', 'youtube-tv.js');

let n = 0;
async function watch(video, script, label) {
	const partition = `yt-${n++}`;
	const ses = session.fromPartition(partition);
	ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|catalog|Catalog)\/\S+/gi, ''));
	const win = new BrowserWindow({ show: false, x: -4000, y: 0, skipTaskbar: true, focusable: false, width: 900, height: 700, webPreferences: { session: ses, preload: script, sandbox: true, contextIsolation: false, nodeIntegration: false, backgroundThrottling: false } });
	win.webContents.setAudioMuted(true);
	win.showInactive();
	const began = Date.now();
	win.loadURL(video.startsWith('http') ? video : `https://www.youtube.com/watch?v=${video}`).catch(() => {});
	const seen = { label, video, firstFrame: null, adSeconds: 0, stops: 0, removed: 0, error: '' };
	let last = null, still = 0;
	while (Date.now() - began < Number(seconds) * 1000) {
		await wait(200);
		const now = await win.webContents.executeJavaScript(`(() => {
			const p = document.querySelector('#movie_player, #shorts-player'), v = [...document.querySelectorAll('video')].find((one) => one.readyState) ?? document.querySelector('video');
			const agree = [...document.querySelectorAll('button')].find((b) => /^Reject all$/.test(b.textContent.trim()));
			if (agree) agree.click();
			return { t: v?.currentTime ?? 0, h: v?.videoHeight ?? 0, paused: v?.paused, ad: Boolean(p?.classList.contains('ad-showing')), removed: window.__catalogYouTube?.adsRemoved ?? -1, error: document.querySelector('.ytp-error-content-wrap-reason')?.innerText ?? '' };
		})()`).catch(() => null);
		if (!now) continue;
		const at = (Date.now() - began) / 1000;
		if (now.ad) seen.adSeconds += 0.2;
		if (!now.ad && now.t > 0 && last && now.t > last.t && now.h && seen.firstFrame === null) seen.firstFrame = +at.toFixed(1);
		if (seen.firstFrame !== null && last && !now.ad && now.t === last.t) { if (++still === 5) seen.stops++; } else still = 0;
		seen.removed = now.removed;
		if (now.error) seen.error = now.error.slice(0, 100);
		last = now;
	}
	fs.writeFileSync(path.join(work, `${label}-${n}.png`), (await win.webContents.capturePage()).toPNG());
	win.destroy();
	return { ...seen, adSeconds: +seen.adSeconds.toFixed(1), at: +(last?.t ?? 0).toFixed(1), paused: last?.paused };
}

app.whenReady().then(async () => {
	const jobs = videos.split(',').flatMap((video) => [[video, own, 'catalog'], ...(other ? [[video, path.resolve(other), 'other']] : [])]);
	const all = await Promise.all(jobs.map((job) => watch(...job)));
	let bad = 0;
	for (const one of all) {
		const ok = one.label === 'other' || (one.firstFrame !== null && one.adSeconds < 1 && !one.error && !one.paused && one.at > 5);
		if (!ok) bad++;
		console.log(`${ok ? 'ok  ' : 'FAIL'} ${JSON.stringify(one)}`);
	}
	console.log(bad ? `${bad} failed` : 'All passed');
	app.exit(bad ? 1 : 0);
}).catch((error) => { console.error(error); app.exit(1); });
