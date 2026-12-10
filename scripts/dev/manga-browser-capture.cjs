const { app, BrowserWindow } = require('electron');
const { tokenizer } = require('acorn');
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

const sites = ['onisaga.com'];
const out = join(homedir(), 'devin-tmp', 'manga-browser-capture', new Date().toISOString().replace(/[:.]/g, '-'));
const sensitive = /auth|cookie|session|token|signature|secret|password|user|credential|key/i;
const safeKey = /^[A-Za-z_][A-Za-z0-9_.-]{0,55}$/;

function publicUrl(raw, base, ownHost) {
	if (!raw) return undefined;
	try {
		const url = new URL(raw.replace(/&amp;/g, '&'), base);
		if (url.protocol === 'blob:' || url.protocol === 'data:') return url.protocol + '[redacted]';
		if (url.protocol !== 'https:' && url.protocol !== 'wss:') return undefined;
		const own = url.hostname === ownHost || url.hostname.endsWith('.' + ownHost);
		const parts = url.pathname.split('/');
		const path = parts.map((segment, index) => {
			if (!segment) return '';
			if (sensitive.test(parts[index - 1] ?? '') || !/^[a-zA-Z0-9_.~-]{1,45}$/.test(segment) ||
				/^(?:[\da-f]{24,}|[A-Za-z0-9_-]{26,})$/i.test(segment)) return '[redacted]';
			return own ? segment : /^[a-z][a-z-]{0,14}$/i.test(segment) ? segment : '[redacted]';
		}).join('/');
		const keys = [...new Set(url.searchParams.keys())].filter(key => safeKey.test(key) && !sensitive.test(key)).slice(0, 15);
		return url.origin + path + (keys.length ? '?' + keys.map(key => key + '=[redacted]').join('&') : '');
	} catch { return undefined; }
}

function bundleSample(source, base, host) {
	const tokens = tokenizer(source, { ecmaVersion: 'latest', allowHashBang: true });
	const pieces = [];
	for (;;) {
		const token = tokens.getToken();
		const label = token.type.label;
		if (label === 'eof') return pieces.join(' ');
		if (label === 'string') {
			const value = token.value;
			const url = /^(?:https:\/\/|\/[^/])/.test(value) ? publicUrl(value, base, host) : undefined;
			pieces.push(JSON.stringify(url ?? '[string]'));
		} else if (label === 'num' || label === 'bigint') pieces.push('0');
		else if (label === 'regexp') pieces.push('/(?:)/');
		else if (label === 'template' || label === 'invalidTemplate') pieces.push('[template]');
		else if (label === 'name' && (sensitive.test(token.value) || token.value.length > 45)) pieces.push('_redacted');
		else pieces.push(source.slice(token.start, token.end));
	}
}

function shape(value, base, host, depth = 0) {
	if (value === null || depth > 5) return value === null ? null : '[nested]';
	if (Array.isArray(value)) return { count: value.length, sample: value.slice(0, depth === 0 ? 3 : 2).map(item => shape(item, base, host, depth + 1)) };
	if (typeof value === 'object') return Object.fromEntries(Object.keys(value).filter(key =>
		safeKey.test(key) && !sensitive.test(key) && !/^[a-zA-Z0-9_-]{24,}$/.test(key)).slice(0, 25)
		.map(key => [key, shape(value[key], base, host, depth + 1)]));
	if (typeof value === 'string' && /^(?:https:\/\/|\/[^/])/.test(value)) return publicUrl(value, base, host) ?? '[string]';
	return '[' + typeof value + ']';
}

function sample(body, mime, base, host) {
	if (mime.includes('json')) return shape(JSON.parse(body), base, host);
	if (mime.includes('text/x-component')) {
		return body.split('\n').slice(0, 250).flatMap(line => {
			const record = /^[\da-f]+:(?:[A-Z])?([\[{].*)$/i.exec(line);
			if (!record) return [];
			try { return [shape(JSON.parse(record[1]), base, host)]; } catch { return []; }
		}).slice(0, 30);
	}
	const tags = [...body.matchAll(/<(a|img|source|form|script|link|main|article|section|div)\b([^>]{0,1000})>/gi)];
	const embedded = body.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([^]*?)<\/script>/i)?.[1];
	let nextData;
	if (embedded) {
		try { nextData = shape(JSON.parse(embedded), base, host); } catch {}
	}
	return {
		tags: [...new Set(tags.map(([, tag]) => tag.toLowerCase()))],
		nextData,
		links: [...new Set(tags.flatMap(([, , attrs]) => [...attrs.matchAll(/\s(?:href|src|action)=(?:"([^"]*)"|'([^']*)')/gi)]
			.map(([, a, b]) => publicUrl(a ?? b, base, host)).filter(Boolean)))].slice(0, 35)
	};
}

async function capture(host) {
	const folder = join(out, host);
	mkdirSync(folder, { recursive: true });
	const log = join(folder, 'network.jsonl');
	const write = record => appendFileSync(log, JSON.stringify(record) + '\n');
	const win = new BrowserWindow({
		width: 1170, height: 850, title: 'Manual Manga Capture: ' + host,
		webPreferences: { partition: 'capture-' + host, sandbox: true, contextIsolation: true, nodeIntegration: false }
	});
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.webContents.on('page-title-updated', event => event.preventDefault());
	win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
	win.webContents.session.on('will-download', event => event.preventDefault());
	await win.loadURL('about:blank').catch(() => {});
	const debug = win.webContents.debugger;
	debug.attach('1.3');
	const network = { maxTotalBufferSize: 24_000_000, maxResourceBufferSize: 4_000_000 };
	await debug.sendCommand('Network.enable', network);
	await debug.sendCommand('Network.setCacheDisabled', { cacheDisabled: true });
	const pending = new Map();
	const base = 'https://' + host;
	const url = raw => publicUrl(raw, base, host);
	let bundles = 0;
	let bundleBytes = 0;
	let snapshot = 0;
	let count = 0;
	writeFileSync(log, JSON.stringify({ capture: 'manual', site: host, started: new Date().toISOString() }) + '\n');
	debug.on('message', async (_event, method, params, sessionId) => {
		const target = sessionId || 'page';
		const { requestId } = params;
		const id = requestId && target + ':' + requestId;
		if (method === 'Target.attachedToTarget') {
			const child = params.sessionId;
			const { type, url: targetUrl } = params.targetInfo;
			write({ event: 'target', target: child, type, url: url(targetUrl) });
			try {
				await debug.sendCommand('Network.enable', network, child);
				await debug.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, child);
			} catch {
				write({ event: 'target-network-unavailable', target: child });
			} finally {
				await debug.sendCommand('Runtime.runIfWaitingForDebugger', {}, child).catch(() => {});
			}
			return;
		}
		if (++count > 20000) return;
		if (method === 'Network.requestWillBeSent') {
			const { request, type, initiator, redirectResponse } = params;
			if (redirectResponse) write({ event: 'redirect', id, status: redirectResponse.status, from: url(redirectResponse.url), to: url(request.url) });
			write({ event: 'request', id, type, method: request.method, url: url(request.url), initiator: initiator.type,
				script: url(initiator.url ?? initiator.stack?.callFrames[0]?.url ?? '') });
		}
		if (method === 'Network.responseReceived') {
			const { response, type } = params;
			const { url: raw, status, mimeType } = response;
			const script = type === 'Script' || /(?:java|ecma)script/.test(mimeType);
			const info = { event: 'response', id, type, status, mime: mimeType, url: url(raw) };
			write(info);
			if (info.url?.startsWith('https://') && status >= 200 && status < 300 && !/\/cdn-cgi\//.test(raw) &&
				(script || (['Document', 'XHR', 'Fetch'].includes(type) && /json|html|text\/plain|text\/x-component/.test(mimeType)))) {
				pending.set(id, { info, raw, script });
			}
		} else if (method === 'Network.loadingFailed') {
			pending.delete(id);
			write({ event: 'failed', id, type: params.type, error: /^net::ERR_[A-Z0-9_]+$/.test(params.errorText) ? params.errorText : undefined,
				blocked: params.blockedReason, cors: params.corsErrorStatus?.corsError, canceled: params.canceled });
		} else if (method === 'Network.webSocketCreated' || method === 'Network.webSocketHandshakeResponseReceived' || method === 'Network.webSocketClosed') {
			write({ event: method.split('.')[1], id, url: params.url ? url(params.url) : undefined, status: params.response?.status });
		} else if (method === 'Network.loadingFinished' && pending.has(id)) {
			const { info, raw, script } = pending.get(id);
			pending.delete(id);
			if (params.encodedDataLength > 4_000_000) return;
			try {
				const { body, base64Encoded } = await (sessionId
					? debug.sendCommand('Network.getResponseBody', { requestId }, sessionId)
					: debug.sendCommand('Network.getResponseBody', { requestId }));
				if (base64Encoded || body.length > 4_000_000) return;
				if (script) {
					const code = bundleSample(body, raw, host);
					if (bundleBytes + code.length > 32_000_000) return;
					const file = 'chunk-' + ++bundles + '.js.txt';
					writeFileSync(join(folder, file), code);
					bundleBytes += code.length;
					write({ event: 'bundle', id, file });
				} else {
					const mime = /^[\s]*[\[{]/.test(body) ? 'application/json' : info.mime;
					write({ event: 'body', id, sample: sample(body, mime, raw, host) });
				}
			} catch (error) {
				const message = String(error?.message);
				const reason = /evicted/i.test(message) ? 'buffer-evicted' : /resource|identifier/i.test(message) ? 'resource-missing'
					: /session/i.test(message) ? 'session-unavailable' : error instanceof SyntaxError ? 'sample-parse' : 'command-failed';
				write({ event: 'body-unavailable', id, reason });
			}
		}
	});
	await debug.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
	win.webContents.on('before-input-event', (event, input) => {
		if (input.type !== 'keyDown' || !input.control || !input.shift || input.code !== 'KeyS' || input.isAutoRepeat) return;
		event.preventDefault();
		const number = ++snapshot;
		void (async () => {
			const raw = win.webContents.getURL();
			const dom = await win.webContents.executeJavaScript(`({
				markup: document.documentElement.outerHTML.slice(0, 2_000_000),
				images: [...document.images].slice(0, 160).map(img => ({
					url: img.currentSrc || img.getAttribute('src'), width: img.naturalWidth, height: img.naturalHeight
				})),
				canvases: [...document.querySelectorAll('canvas')].slice(0, 160).map(({width, height}) => ({width, height})),
				resources: performance.getEntriesByType('resource').slice(-500).map(entry => ({
					url: entry.name, type: entry.initiatorType
				}))
			})`);
			writeFileSync(join(folder, 'reader-' + number + '.dom.json'), JSON.stringify({
				url: url(raw), markup: sample(dom.markup, 'text/html', raw, host),
				images: dom.images.map(image => ({ ...image, url: image.url ? url(image.url) : undefined })),
				canvases: dom.canvases, resources: dom.resources.map(resource => ({ ...resource, url: url(resource.url) }))
			}, null, 2));
			mkdirSync(join(out, 'review-before-sharing'), { recursive: true });
			writeFileSync(join(out, 'review-before-sharing', host + '-reader-' + number + '.png'), (await win.webContents.capturePage()).toPNG());
			write({ event: 'snapshot', number, url: url(raw) });
			win.setTitle('Saved reader snapshot ' + number + ' — ' + host);
		})().catch(() => write({ event: 'snapshot-failed', number }));
	});
	await win.loadURL(base).catch(() => {});
	return win;
}

app.whenReady().then(() => {
	mkdirSync(out, { recursive: true });
	console.log('Capture output: ' + out);
	return Promise.all(sites.map(capture));
}).catch(() => {
	console.error('Could not start the browser capture.');
	app.exit(1);
});
app.on('window-all-closed', () => app.quit());
