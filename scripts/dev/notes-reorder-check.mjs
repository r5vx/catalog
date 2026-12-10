import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const [origin, browser = 'http://127.0.0.1:29229', screenshots] = process.argv.slice(2);
const post = (path, method, body) => fetch(origin + path, {
	method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual'
});
await fetch(origin + '/welcome?/skip', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams(), redirect: 'manual' });
for (const title of ['Alpha fixture', 'Bravo fixture', 'Charlie fixture']) {
	const { id } = await (await post('/api/notes', 'PUT')).json();
	assert.ok((await post('/api/notes', 'POST', { id, title, body: '<p>Reader note</p>' })).ok);
}
assert.ok((await post('/api/notes/tags', 'POST', { sort: 'title' })).ok);

const tab = await (await fetch(browser + '/json/new?about:blank', { method: 'PUT' })).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
let id = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
	const result = JSON.parse(data);
	if (pending.has(result.id)) {
		pending.get(result.id)(result);
		pending.delete(result.id);
	}
};
async function call(method, params = {}) {
	const seq = ++id;
	const answer = new Promise(resolve => pending.set(seq, resolve));
	socket.send(JSON.stringify({ id: seq, method, params }));
	const { result, error } = await answer;
	if (error) throw Error(error.message);
	return result;
}
const run = async expression => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value;
const titles = () => run(`[...document.querySelectorAll('[data-note] .name')].map(item => item.textContent.trim().split(' ')[0]).join(',')`);
async function until(predicate) {
	for (let i = 0; i < 80; i++) { if (await predicate()) return; await delay(100); }
	throw Error('Timed out waiting for note order');
}
try {
	for (const [name, width, height] of [['desktop', 1440, 950], ['phone', 390, 844]]) {
		await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: name === 'phone' });
		await call('Page.navigate', { url: origin + '/notes' });
		await until(async () => await titles() === 'Alpha,Bravo,Charlie');
		await delay(300);
		const point = selector => run(`(() => {const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.left+b.width/2, y: b.top+b.height/2 };})()`);
		const from = await point('[aria-label="Move Alpha fixture"]');
		const to = await point('[data-note]:nth-child(2) a');
		for (const [i, type] of (name === 'phone' ? ['touchStart', 'touchMove', 'touchEnd'] : ['mousePressed', 'mouseMoved', 'mouseReleased']).entries()) {
			const p = i ? to : from;
			if (name === 'phone') await call('Input.dispatchTouchEvent', { type, touchPoints: i === 2 ? [] : [p] });
			else await call('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons: i === 2 ? 0 : 1, clickCount: 1 });
			if (i === 1 && screenshots) {
				const { data } = await call('Page.captureScreenshot', { format: 'png' });
				writeFileSync(screenshots + '-' + name + '.png', Buffer.from(data, 'base64'));
			}
		}
		await until(async () => await titles() === 'Bravo,Alpha,Charlie');
		await run(`document.querySelector('button[aria-label="Sort notes"]').click()`);
		await until(() => run(`!!document.querySelector('[role="listbox"][aria-label="Sort notes"] [role=option]:last-child')`));
		await run(`document.querySelector('[role="listbox"][aria-label="Sort notes"] [role=option]:last-child').click()`);
		await until(async () => await titles() === 'Alpha,Bravo,Charlie');
		console.log('PASS ' + name + ' note drag is temporary and selecting the same sort restores its order');
	}
} finally {
	socket.close();
	await fetch(browser + '/json/close/' + tab.id);
}
