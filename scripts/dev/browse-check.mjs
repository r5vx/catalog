// Build Catalog, then start it with CATALOG_DB pointing to an empty scratch file,
// TMDB_API_KEY=fixture and node --import ./scripts/dev/browse-fixture.mjs build/index.js.
// The script skips Welcome on that scratch instance and adds/removes its own fixture title.
// With a scratch Chrome tab open on a local --remote-debugging-port, run:
// node scripts/dev/browse-check.mjs http://127.0.0.1:5347 9343 [screenshot.png]
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const [origin, port, screenshot] = process.argv.slice(2);
const setup = await fetch(origin + '/welcome?/skip', {
	method: 'POST', headers: { Origin: origin }, body: new URLSearchParams(), redirect: 'manual'
});
assert.ok(setup.ok || setup.status === 303, `Welcome skip: ${setup.status}`);
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
const pending = new Map();
let sequence = 0;
socket.onmessage = ({ data }) => {
	const { id, result, error } = JSON.parse(data);
	const call = pending.get(id);
	if (!call) return;
	pending.delete(id);
	if (error) call.reject(new Error(error.message));
	else call.resolve(result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
	const id = ++sequence;
	pending.set(id, { resolve, reject });
	socket.send(JSON.stringify({ id, method, params }));
});

async function run(expression) {
	const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true });
	if (exceptionDetails) throw new Error(result.description);
	return result.value;
}

async function until(expression, description = expression) {
	for (let i = 0; i < 80; i++) {
		if (await run(expression).catch(() => false)) return;
		await delay(100);
	}
	throw new Error(`Timed out: ${description}`);
}

async function open(path) {
	await send('Page.navigate', { url: origin + path });
	await until(`location.pathname + location.search === ${JSON.stringify(path)} && document.querySelector('.toolbar input') !== null`);
	await delay(1000);
}

const field = (selector, value, change = false) =>
	run(`(() => {
		const field = document.querySelector(${JSON.stringify(selector)});
		field.value = ${JSON.stringify(value)};
		field.dispatchEvent(new Event('input', { bubbles: true }));
		if (${change}) field.dispatchEvent(new Event('change', { bubbles: true }));
	})()`);
const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
const results = (title) => `[...document.querySelectorAll('.name')].some(node => node.textContent === '${title}')`;
async function check(label, test) {
	try { await test(); console.log(`PASS ${label}`); }
	catch (error) { console.error(`FAIL ${label}: ${error.message}`); process.exitCode = 1; }
}

const browseScroll = async () => {
	await until("document.querySelector('.scroll-sentinel')");
	await run("document.querySelector('.scroll-sentinel').scrollIntoView({ block: 'end' })");
};
const pressEnter = async () => {
	await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
	await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};

try {
	await check('Repeated Actor Random picks do not exhaust the movie fixture', async () => {
		for (let i = 0; i < 8; i++) {
			const response = await fetch(origin + '/api/browse/random?kind=actors');
			assert.ok(response.ok, `Actor Random status: ${response.status}`);
			assert.match((await response.json()).pick?.href ?? '', /^\/person\/42\?/);
		}
	});
	for (const [device, width, height] of [['desktop', 1440, 950], ['phone', 390, 844]]) {
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: device === 'phone' });
		await check(`${device}: Manga & Webtoons stays out of Everything discovery and search`, async () => {
			const comicCards = `document.querySelectorAll(".grid a[href^='/manga/']").length`;
			for (const [query, normalResult] of [['', 'Fixture shelf 0 page 1'], ['q=Fixture', 'Fixture Film']]) {
				await open('/browse' + (query ? '?' + query : ''));
				await until(results(normalResult));
				assert.equal(await run(comicCards), 0);
				if (screenshot) {
					const path = screenshot.replace(/\.png$/i, '') + `-${device}-everything-${query ? 'search' : 'discovery'}.png`;
					writeFileSync(path, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
				}
				await open('/browse?cat=comics' + (query ? '&' + query : ''));
				await until(results('Fixture Manga'));
				assert.ok(await run(comicCards));
				if (screenshot) {
					const path = screenshot.replace(/\.png$/i, '') + `-${device}-manga-${query ? 'search' : 'discovery'}.png`;
					writeFileSync(path, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
				}
			}
		});
		await check(`${device}: Manga shares the toolbar and card menu, and manga and actors roll in the shared Random dialog`, async () => {
			await open('/browse?cat=movies');
			const controls = `[...document.querySelector('.browse-toolbar').children].map(node => node.classList[0]).join(',')`;
			const filmControls = await run(controls);
			await open('/browse?cat=comics');
			await until(results('Fixture Manga'));
			assert.equal(await run(controls), filmControls);
			assert.equal(await run("document.querySelector('.hero') === null"), true);
			assert.equal(await run("document.querySelectorAll('.grid').length"), 1);
			assert.equal(await run("Array.from(document.querySelectorAll('a')).some(a => a.textContent.includes('See all'))"), false);
			await until(results('Fixture Next Manga'));
			await run(`document.querySelector('.grid .card-link').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
			await until("document.querySelector('[role=menu]')?.textContent.includes('View details')");
			assert.equal(await run("document.querySelector('[role=menu]').textContent.includes('Start reading')"), true);
			await run("document.querySelector('.ctx-backdrop').click()");
			const random = async (title, path) => {
				await click('.random-button');
				await until("document.querySelector('.crate') || document.querySelector('.prize')");
				if (await run("Boolean(document.querySelector('.crate'))")) await click('.crate');
				await until(`document.querySelector('.prize .about .title')?.textContent === '${title}'`);
				assert.ok((await run("document.querySelector('.prize .about .title').getAttribute('href')")).startsWith(path));
				if (screenshot) {
					const out = screenshot.replace(/\.png$/i, '') + `-${device}-random-${title.split(' ').at(-1).toLowerCase()}.png`;
					writeFileSync(out, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
				}
			};
			await random('Fixture Manga', '/manga/');
			await open('/browse?cat=actors');
			await random('Fixture Actor', '/person/42');
		});
		await check(`${device}: Manga metadata failure is not shown as an empty result`, async () => {
			await open('/browse?cat=comics&q=Fixture+outage&kind=JP');
			await until("document.querySelector('.empty')?.textContent.includes(\"Couldn't load manga\")");
			await until("[...document.querySelectorAll('button.more')].some(button => button.textContent.trim() === 'Try again')");
		});
	}

	await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 440, deviceScaleFactor: 1, mobile: false });
	await send('Page.enable');
	const { identifier: scrollSetup } = await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `const observe = IntersectionObserver.prototype.observe;
		IntersectionObserver.prototype.observe = function (node) {
			if (node.matches('.shelf .scroll-sentinel')) node.style.marginTop = '3000px';
			return observe.call(this, node);
		};`
	});
	await check('Infinite scroll loads one batch at a time and a failed batch can be retried by keyboard', async () => {
		await open('/browse?cat=movies');
		await run(`window.originalMoreFetch = window.fetch;
			window.moreRequests = [];
			window.moreGate = new Promise(resolve => window.releaseMore = resolve);
			window.failMore = true;
			window.fetch = async (...args) => {
				if (!String(args[0]).startsWith('/api/browse?')) return window.originalMoreFetch(...args);
				window.moreRequests.push(Number(new URL(args[0], location.href).searchParams.get('page')));
				await window.moreGate;
				return window.failMore ? new Response(null, { status: 503 }) : window.originalMoreFetch(...args);
			};`);
		try {
			await browseScroll();
			await until("document.querySelector('.scroll-sentinel').textContent.includes('Finding more')");
			await run('window.scrollTo(0, 0)');
			await until('window.scrollY === 0');
			await browseScroll();
			assert.deepEqual(await run('window.moreRequests'), [4, 5, 6, 7]);
			await run('window.releaseMore()');
			await until("document.querySelector('.shelf .btn.more')?.textContent.includes('Try again')");
			assert.equal(await run(results('Fixture shelf 0 page 4')), false);
			await run(`window.failMore = false;
				document.querySelector('.shelf .btn.more').focus();`);
			assert.equal(await run("document.activeElement === document.querySelector('.shelf .btn.more')"), true);
			await pressEnter();
			await until(results('Fixture shelf 0 page 7'));
			assert.deepEqual(await run('window.moreRequests.slice(4, 8)'), [4, 5, 6, 7]);
			assert.equal(await run("[...document.querySelectorAll('.name')].filter(el => el.textContent === 'Fixture shelf 0 page 4').length"), 1);
		} finally {
			await run('window.fetch = window.originalMoreFetch; window.releaseMore()');
		}
	});
	await check('Browse year fields follow Back and Forward', async () => {
		await open('/browse?cat=movies&from=2001');
		await click('.browse-filter-trigger');
		await field('[aria-label="From year"]', '2012', true);
		await until("new URLSearchParams(location.search).get('from') === '2012'");
		await run('history.back()');
		await until("new URLSearchParams(location.search).get('from') === '2001'");
		await until(`document.querySelector('[aria-label="From year"]').value === '2001'`, 'From year reflects Back');
		await run('history.forward()');
		await until("new URLSearchParams(location.search).get('from') === '2012'");
		await until(`document.querySelector('[aria-label="From year"]').value === '2012'`, 'From year reflects Forward');
	});

	await check('Browse search field follows Back and Forward', async () => {
		await open('/browse?cat=movies');
		await field('.toolbar input', 'First search');
		await until("new URLSearchParams(location.search).get('q') === 'First search'");
		await field('.toolbar input', 'Second search');
		await until("new URLSearchParams(location.search).get('q') === 'Second search'");
		await run('history.back()');
		await until("new URLSearchParams(location.search).get('q') === 'First search'");
		await until("document.querySelector('.toolbar input').value === 'First search'", 'search field reflects Back');
		await run('history.forward()');
		await until("new URLSearchParams(location.search).get('q') === 'Second search'");
		await until("document.querySelector('.toolbar input').value === 'Second search'", 'search field reflects Forward');
	});

	await check('Returning from View details restores the loaded pages and scroll, then loads the next batch', async () => {
		await open('/browse?cat=movies&genre=18');
		await run(`window.originalMoreFetch = window.fetch;
			const gate = new Promise(resolve => window.releaseMore = resolve);
			window.moreRequests = [];
			window.fetch = async (...args) => {
				if (String(args[0]).startsWith('/api/browse?')) {
					window.moreRequests.push(Number(new URL(args[0], location.href).searchParams.get('page')));
					await gate;
				}
				return window.originalMoreFetch(...args);
			};`);
		await browseScroll();
		await until('window.moreRequests.length === 4');
		await run('window.scrollTo(0, 120)');
		await until('window.scrollY === 120');
		await run('window.releaseMore()');
		await until(results('Fixture shelf 18 page 5'), 'scroll loads the first additional batch');
		const loaded = await run("[...document.querySelectorAll('.shelf .name')].map(node => node.textContent)");
		await run(`document.querySelector('.shelf .card').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
		await run(`[...document.querySelectorAll('.ctx-menu button')].find(button => button.textContent.trim() === 'View details').click()`);
		await until("location.pathname.startsWith('/title/')");
		await click('nav.bar a');
		await until("location.pathname === '/browse' && location.search.includes('genre=18')");
		await until(results('Fixture shelf 18 page 5'), 'app Back restores the additional batch');
		await until('window.scrollY === 120');
		assert.deepEqual(await run("[...document.querySelectorAll('.shelf .name')].map(node => node.textContent)"), loaded);
		assert.deepEqual(await run('window.moreRequests'), [2, 3, 4, 5]);
		await browseScroll();
		await until(results('Fixture shelf 18 page 9'));
		assert.deepEqual(await run('window.moreRequests.slice(4, 8)'), [6, 7, 8, 9]);
		if (screenshot) writeFileSync(screenshot, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
	});
	await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scrollSetup });

	await check('Add, failed removal, successful removal and re-add keep the Browse card in sync', async () => {
		await open('/browse?cat=movies&q=Fixture+Film');
		await until(results('Fixture Film'));
		if (await run("document.querySelector('.card.mine') !== null")) {
			await click('.card [title="Remove from library"]');
			await until("document.querySelector('.card.mine') === null");
			await open('/browse?cat=movies&q=Fixture+Film');
		}
		await click('.card [title="Add to watchlist"]');
		await until("document.querySelector('.card.mine .added[href]') !== null");
		const firstLink = await run("document.querySelector('.card .added').getAttribute('href')");
		await run(`window.origFetch = window.fetch; window.fetch = (...args) =>
			String(args[0]) === '/api/entries' && args[1]?.method === 'DELETE'
				? Promise.resolve(new Response(null, { status: 503 }))
				: window.origFetch(...args)`);
		await click('.card [title="Remove from library"]');
		try {
			await until("document.body.innerText.includes('That could not be removed') || document.querySelector('.card.mine') === null");
			assert.equal(await run("document.querySelector('.card.mine .added')?.getAttribute('href')"), firstLink, 'failed removal leaves the card owned');
			assert.equal(await run("document.body.innerText.includes('That could not be removed')"), true, 'failed removal shows an error');
		} finally {
			await run('window.fetch = window.origFetch');
		}
		await click('.card [title="Remove from library"]');
		await until("document.querySelector('.card.mine') === null");
		assert.equal(await run("document.querySelector('.card .added') === null"), true);
		await click('.card [title="Add to watchlist"]');
		await until("document.querySelector('.card.mine .added[href]') !== null");
		assert.notEqual(await run("document.querySelector('.card .added').getAttribute('href')"), firstLink);
	});
} finally {
	socket.close();
}
