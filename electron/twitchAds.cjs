const fs = require('node:fs');
const path = require('node:path');

const installed = new WeakSet();
const adHosts = ['amazon-adsystem.com', 'doubleclick.net', 'googlesyndication.com', 'scorecardresearch.com'];
const twitchTelemetry = new Set(['spade.twitch.tv', 'spade.twitchsvc.net', 'countess.twitch.tv', 'sentry.twitch.tv']);

function blockTwitchRequest({ url, resourceType }) {
	if (resourceType === 'mainFrame') return false;
	const { hostname, protocol } = new URL(url);
	return protocol === 'https:' && (twitchTelemetry.has(hostname) || adHosts.some(host => hostname === host || hostname.endsWith('.' + host)));
}

function installTwitchAdFilter(session) {
	if (installed.has(session)) return;
	installed.add(session);
	session.webRequest.onBeforeRequest({ urls: ['https://*/*'] }, (details, done) => done({ cancel: blockTwitchRequest(details) }));
}

/**
 * What runs in Twitch's page before its own scripts: the channel's recording over an opening ad (twitchRecording.js, with
 * hls.js, only read when it's needed), then vaft, whose own ad notice stays hidden.
 */
function twitchPageScript(vaft) {
	const own = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
	return `try { localStorage.setItem('twitchAdSolutions_hideAdOverlay', 'true'); } catch {}
{
let hlsClass;
const loadHls = () => {
	if (hlsClass) return hlsClass;
	const had = Object.getOwnPropertyDescriptor(globalThis, 'Hls');
	var exports, module, define; ${own('vendor/hls.light.min.js')}
; const Hls = globalThis.Hls;
	if (had) Object.defineProperty(globalThis, 'Hls', had); else delete globalThis.Hls;
	hlsClass = Hls;
	return hlsClass;
};
${own('twitchRecording.js')}
}
if (/(^|\\.)twitch\\.tv$/i.test(location.hostname)) {
${vaft}
}`;
}

module.exports = { blockTwitchRequest, installTwitchAdFilter, twitchPageScript };
