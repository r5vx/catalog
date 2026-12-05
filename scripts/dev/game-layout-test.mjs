// Run against an isolated Catalog build and a Chromium tab with remote debugging enabled.
// node scripts/dev/game-layout-test.mjs http://127.0.0.1:5406 9515
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const [origin, port] = process.argv.slice(2);
assert.ok(origin && port, 'Provide the fixture server origin and Chromium debugging port.');
await fetch(origin + '/welcome?/skip', {
	method: 'POST', headers: { Origin: origin }, body: new URLSearchParams(), redirect: 'manual'
});
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
	socket.addEventListener('open', resolve, { once: true });
	socket.addEventListener('error', reject, { once: true });
});
const pending = new Map();
let id = 0;
socket.onmessage = ({ data }) => {
	const result = JSON.parse(data);
	const call = pending.get(result.id);
	if (!call) return;
	pending.delete(result.id);
	if (result.error) call.reject(new Error(result.error.message));
	else call.resolve(result.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
	pending.set(++id, { resolve, reject });
	socket.send(JSON.stringify({ id, method, params }));
});
async function js(expression) {
	const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true });
	if (exceptionDetails) throw new Error(result.description);
	return result.value;
}
async function rects(path) {
	for (let i = 0; i < 120; i++) {
		const value = await js(`(() => {
			if (location.origin !== ${JSON.stringify(origin)} || location.pathname !== ${JSON.stringify(path)}
				|| document.readyState !== 'complete') return null;
			return [...document.querySelectorAll('.game-navigation nav[aria-label="Games"] > *')].map(el => {
				const { x, y, width, height } = el.getBoundingClientRect();
				return [el.textContent.trim(), x, y, width, height];
			});
		})()`);
		if (value?.length === 3) return value;
		await delay(75);
	}
	throw new Error(`Game switcher did not render on ${path}`);
}

try {
	for (const [width, height] of [[1220, 990], [1320, 970], [1720, 970], [1920, 1080], [390, 844]]) {
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
		await send('Page.navigate', { url: `${origin}/catasong` });
		const first = await rects('/catasong');
		assert.deepEqual(first.map(([label]) => label), ['Catasong', 'Guess the Anime', 'Freeze Frame']);
		for (const path of ['/catasong/anime', '/games/movie', '/catasong']) {
			await js(`document.querySelector('.game-navigation nav a[href="${path}"]').click()`);
			const current = await rects(path);
			for (let i = 0; i < first.length; i++) {
				assert.equal(current[i][0], first[i][0]);
				assert.ok(current[i].slice(1).every((n, j) => Math.abs(n - first[i][j + 1]) < 1),
					`${width}×${height} ${path}: ${JSON.stringify(current[i])} != ${JSON.stringify(first[i])}`);
			}
		}
		console.log(`PASS game switcher at ${width}×${height}: three identical button rectangles across all games`);
	}
} finally {
	await send('Emulation.clearDeviceMetricsOverride');
	socket.close();
}
