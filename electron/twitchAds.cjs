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

module.exports = { blockTwitchRequest, installTwitchAdFilter };
