/**
 * Twitch's opening ads on the real Twitch: a live channel that has one right now, and one that hasn't, opened as Catalog
 * does (main.cjs attachTwitchGuests), signed out, in windows off the screen without sound. How long until there's a
 * picture, whether the recording gives way to the live stream, and that a channel without an ad is left alone.
 *   npx electron scripts/dev/twitch-recording-test.cjs <scratch folder> [seconds, 72] [channel]
 * Goes out to Twitch (two streams for a minute): not part of `npm test`.
 */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { installTwitchAdFilter, twitchPageScript } = require('../../electron/twitchAds.cjs');
const [work, seconds = '72', only] = process.argv.slice(process.argv.findIndex((one) => one.endsWith('twitch-recording-test.cjs')) + 1).filter((one) => !one.startsWith('--'));
if (!work) throw new Error('A scratch folder, please');
fs.mkdirSync(work, { recursive: true });
app.setPath('userData', path.join(work, `profile-${Date.now()}`));
for (const [name, value] of [['mute-audio'], ['autoplay-policy', 'no-user-gesture-required'], ['disable-features', 'CalculateNativeWinOcclusion'], ['disable-backgrounding-occluded-windows'], ['disable-renderer-backgrounding']]) app.commandLine.appendSwitch(name, value);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const assets = path.join(__dirname, '..', '..', 'android', 'assets');
const script = twitchPageScript(fs.readFileSync(path.join(assets, 'twitch-vaft.js'), 'utf8'));
const display = fs.readFileSync(path.join(assets, 'twitch.js'), 'utf8');
let bad = 0;
const check = (what, ok, more) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more === undefined ? '' : ` (${typeof more === 'string' ? more : JSON.stringify(more)})`}`); if (!ok) bad++; };

const twitch = (query, variables) => fetch('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko' }, body: JSON.stringify({ query, variables }) }).then((r) => r.json());
/** Whether opening this channel starts with an ad now. */
async function startsWithAd(login) {
	const token = (await twitch('query($l:String!){streamPlaybackAccessToken(channelName:$l,params:{platform:"web",playerBackend:"mediaplayer",playerType:"site"}){value signature}}', { l: login })).data?.streamPlaybackAccessToken;
	const list = await fetch(`https://usher.ttvnw.net/api/channel/hls/${login}.m3u8?${new URLSearchParams({ sig: token.signature, token: token.value, allow_source: 'true', player_backend: 'mediaplayer', platform: 'web' })}`).then((r) => r.text());
	const first = list.split('\n').find((line) => line.startsWith('https'));
	return first ? /stitched-ad/.test(await fetch(first).then((r) => r.text())) : null;
}

async function open(channel) {
	const partition = `persist:twitch-test-${channel}`;
	installTwitchAdFilter(session.fromPartition(partition));
	const win = new BrowserWindow({ show: false, x: -4000, y: 0, skipTaskbar: true, focusable: false, width: 1280, height: 800, webPreferences: { webviewTag: true, sandbox: true, contextIsolation: true, backgroundThrottling: false } });
	win.webContents.on('will-attach-webview', (_e, preferences) => { delete preferences.preload; preferences.sandbox = true; preferences.contextIsolation = true; });
	const attached = new Promise((done) => win.webContents.once('did-attach-webview', (_e, guest) => done(guest)));
	win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><style>html,body{margin:0;height:100%}webview{width:100%;height:100%}</style><webview partition="${partition}" src="https://www.twitch.tv/${channel}"></webview>`));
	win.showInactive();
	const guest = await attached;
	guest.setAudioMuted(true);
	guest.setBackgroundThrottling(false);
	guest.debugger.attach('1.3');
	guest.debugger.sendCommand('Page.enable').catch(() => {});
	guest.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: script }).catch(() => {});
	const said = [];
	guest.on('console-message', (_e, _level, text) => { if (/AD DEBUG/.test(text)) said.push(String(text).slice(0, 200)); });
	guest.on('dom-ready', () => guest.executeJavaScript(display).catch(() => {}));
	const began = Date.now();
	const seen = [];
	let shot = 0;
	while (Date.now() - began < Number(seconds) * 1000) {
		await wait(500);
		const now = await guest.executeJavaScript(`(() => {
			const all = [...document.querySelectorAll('.video-player video')];
			const live = all.find((v) => !v.dataset.catalogRecording), rec = all.find((v) => v.dataset.catalogRecording);
			const one = (v) => v && { t: +v.currentTime.toFixed(1), paused: v.paused, ready: v.readyState, h: v.videoHeight, muted: v.muted, volume: v.volume };
			return { live: one(live), rec: one(rec), state: { ...window.__catalogRecording }, labels: [...document.querySelectorAll('.video-player *')].filter((e) => e.checkVisibility?.() && /^(Ad|Ad \\(.*\\)|Learn More|Blocking ads.*)$/i.test([...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim())).map((e) => e.textContent.trim()) };
		})()`).catch(() => null);
		if (!now) continue;
		seen.push({ at: (Date.now() - began) / 1000, ...now });
		if (now.state?.showing && !shot && now.rec?.t > 0 && seen.filter((one) => one.state?.showing).length > 4) {
			shot = 1;
			fs.writeFileSync(path.join(work, `${channel}-recording.png`), (await guest.capturePage()).toPNG());
		}
	}
	fs.writeFileSync(path.join(work, `${channel}-live.png`), (await guest.capturePage()).toPNG());
	fs.writeFileSync(path.join(work, `${channel}.json`), JSON.stringify({ seen, said }, null, 1));
	win.destroy();
	const showing = seen.filter((one) => one.state?.showing);
	const after = showing.length ? seen.filter((one) => one.at > showing.at(-1).at) : seen;
	const adSaid = said.some((line) => /Ad detected/.test(line));
	// How long the recording stayed put while the live picture was already moving (the bug: double audio).
	const overLive = seen.filter((one, i) => one.state?.showing && one.live?.t > 1 && one.live.h > 0 && !one.live.paused &&
		i > 0 && one.live.t > (seen[i - 1].live?.t ?? one.live.t));
	const overLiveMs = overLive.length ? Math.round((overLive.at(-1).at - overLive[0].at) * 1000) + 500 : 0;
	return { adSaid, overLiveMs, labels: [...new Set(seen.flatMap((one) => one.labels ?? []))], why: seen.at(-1)?.state?.why, tookMs: showing[0]?.state.tookMs, from: showing[0]?.at, to: showing.at(-1)?.at, ownFrom: after.find((one, i) => i && one.live?.t > after[i - 1].live?.t && one.live.h > 0)?.at, end: seen.at(-1) };
}

app.whenReady().then(async () => {
	const top = (await twitch('query{streams(first:30){edges{node{broadcaster{login}}}}}', {})).data.streams.edges.map((one) => one.node.broadcaster.login);
	const ads = await Promise.all(top.map(async (login) => [login, await startsWithAd(login).catch(() => null)]));
	const withAd = only ? [only] : ads.filter(([, ad]) => ad).map(([login]) => login).slice(0, 3);
	const without = ads.find(([, ad]) => ad === false)?.[0];
	console.log('with an opening ad now:', ads.filter(([, ad]) => ad).map(([login]) => login).join(' ') || 'none', '· without:', without);
	await Promise.all([...withAd.map(async (channel) => {
		const got = await open(channel);
		if (!got.adSaid) return console.log(`     ${channel}: no ad came this time (${JSON.stringify(got)})`);
		if (got.why === 'no recording') return console.log(`     ${channel}: an ad, and no recording anyone may watch: black as before`);
		check(`${channel}: a picture soon after the ad starts`, got.tookMs < 6000, { tookMs: got.tookMs, from: got.from, to: got.to, why: got.why });
		check(`${channel}: nothing on it says "Ad"`, !got.labels.length, got.labels);
		check(`${channel}: the live stream takes over and plays`, !got.end.state.showing && got.end.live?.t > 1 && !got.end.live.paused && !got.end.rec, { ownFrom: got.ownFrom, end: got.end });
		check(`${channel}: the recording gives way as soon as the live picture plays`, got.overLiveMs < 3000, { overLiveMs: got.overLiveMs });
	}), without && (async () => {
		const got = await open(without);
		check(`${without}: nothing over a stream without an ad`, got.from === undefined && got.end.live?.t > 5, { ad: got.adSaid, ownFrom: got.ownFrom, end: got.end });
	})()]);
	console.log(bad ? `${bad} failed` : 'All passed');
	app.exit(bad ? 1 : 0);
}).catch((error) => { console.error(error); app.exit(1); });
