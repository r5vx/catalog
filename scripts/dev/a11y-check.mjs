/**
 * Goes through pages with the Tab key and looks for what a keyboard, a screen reader or a small screen trips
 * over: controls with no name, a highlight that doesn't show, the highlight jumping back up the page, words
 * too faint to read, words cut off, and pages wider than the screen. On a library copy, in a hidden Edge.
 *
 *   npm run build                                                   (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/a11y-check.mjs <a library copy> <scratch folder> [--sizes=desktop,phone,tv] [--langs=en,de,ru]
 *                                   [--pages=/settings,/new] [--theme=light] [--port=5297]
 *
 * Prints what it found and leaves it all in <scratch>/a11y-<port>.json. Ends with 1 if anything was found.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';

const args = process.argv.slice(2);
const option = (name, usual) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? usual;
const [from, work] = args.filter((a) => !a.startsWith('--')).map((path) => resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const port = Number(option('port', '5297'));
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const folder = join(work, `a11y-${port}`);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);

// The friends server, so Settings → Online shows all of its settings.
const meetingPort = port + 3490;
const run = (script, ...rest) => spawn(process.execPath, [join(repo, 'scripts/dev', script), ...rest], { stdio: 'ignore' });
const meeting = run('meeting-local.mjs', repo, join(folder, 'meeting.db'), String(meetingPort));
await new Promise((done) => run('meeting-local-prep.mjs', library, `http://127.0.0.1:${meetingPort}`).on('exit', done));
const db = new DatabaseSync(library, { timeout: 10_000 });
db.prepare("DELETE FROM settings WHERE key IN ('febboxToken','febboxMore','tailscaleWithCatalog','publicNetworkOk')").run();
const theme = option('theme', '');
if (theme) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme', ?)").run(theme);
const show = db.prepare("SELECT e.id FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.source = 'tmdb' AND c.slug = 'tv' LIMIT 1").get()?.id;
db.close();

const SIZES = { desktop: [1440, 900], wide: [1920, 1080], phone: [390, 844], tv: [960, 540] };
const pages = option('pages', `/settings/personalization,/settings/online,/entry/${show}`).split(',');

/** In the page: everything that can be seen without pressing anything. */
const LOOK = `(() => {
	const seen = (el) => { const b = el.getBoundingClientRect(), s = getComputedStyle(el); return b.width > 1 && b.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[inert],[aria-hidden="true"]'); };
	const where = (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).filter((c) => !c.startsWith('svelte-')).slice(0, 2).join('.') : '') + ' "' + (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40) + '"';
	const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const c2 = canvas.getContext('2d', { willReadFrequently: true });
	const rgba = (color) => { c2.clearRect(0, 0, 1, 1); c2.fillStyle = color; c2.fillRect(0, 0, 1, 1); const d = c2.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
	const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
	const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
	const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
	const paper = rgba(getComputedStyle(document.documentElement).getPropertyValue('--paper'));
	const faint = [], cut = [], small = [];
	const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	const done = new Set();
	while (walk.nextNode()) {
		const el = walk.currentNode.parentElement;
		if (!walk.currentNode.nodeValue.trim() || done.has(el) || !seen(el) || el.closest('script,style,select,.theme-card,.pack-logo')) continue;
		done.add(el);
		const s = getComputedStyle(el);
		if (s.clipPath !== 'none' || s.position === 'absolute' && el.offsetWidth <= 1) continue;
		// What's behind it, up to the page; a picture behind it can't be worked out.
		let behind = [], unknown = false, dim = 1;
		for (let up = el; up; up = up.parentElement) { const t = getComputedStyle(up); dim *= Number(t.opacity); if (t.backgroundImage !== 'none' && up !== document.body && up !== document.documentElement) unknown = true; const color = rgba(t.backgroundColor); if (color[3]) behind.push(color); if (color[3] === 1) break; }
		if (!unknown && !el.closest('.hero, .hero-backdrop, .backdrop, [class*=poster], :disabled')) {
			const back = behind.reverse().reduce((under, top) => over(top, under), paper);
			let ink = rgba(s.color); ink[3] *= dim; const ratio = contrast(over(ink, back), back);
			const px = parseFloat(s.fontSize), big = px >= 24 || (px >= 18.6 && Number(s.fontWeight) >= 700);
			if (ratio < (big ? 3 : 4.5) - 0.02) faint.push({ what: where(el), ratio: Math.round(ratio * 100) / 100, px: Math.round(px) });
		}
		const clip = s.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && !/auto|scroll/.test(s.overflowX);
		if (clip) cut.push({ what: where(el), by: el.scrollWidth - el.clientWidth });
	}
	for (const el of document.querySelectorAll('button,a[href],input:not([type=hidden]),select,summary')) {
		if (!seen(el)) continue;
		const b = el.getBoundingClientRect();
		const label = el.closest('label')?.getBoundingClientRect();
		const w = Math.max(b.width, label?.width ?? 0), h = Math.max(b.height, label?.height ?? 0);
		if ((w < 24 || h < 24) && getComputedStyle(el).display !== 'inline') small.push({ what: where(el), size: Math.round(w) + 'x' + Math.round(h) });
		// Outside the screen to the side, and not in something that scrolls.
		if (b.right > innerWidth + 1 || b.left < -1) { let up = el.parentElement; while (up && !/auto|scroll|hidden|clip/.test(getComputedStyle(up).overflowX)) up = up.parentElement; if (!up || up === document.body || up === document.documentElement) cut.push({ what: where(el), off: Math.round(b.right - innerWidth) }); }
	}
	return { faint, cut, small, wider: document.documentElement.scrollWidth - innerWidth };
})()`;

/** In the page, after each Tab: what's highlighted, and whether it shows. */
const HERE = `(() => {
	const el = document.activeElement; if (!el || el === document.body) return null;
	const b = el.getBoundingClientRect();
	const rings = [el, el.nextElementSibling, el.parentElement, el.closest('label'), el.closest('.has-more')].filter(Boolean).map((one) => getComputedStyle(one));
	const ring = rings.some((s) => (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && s.outlineColor !== 'rgba(0, 0, 0, 0)') || (s.boxShadow !== 'none')) || (/INPUT|TEXTAREA/.test(el.tagName) && el.type !== 'checkbox');
	window.__n = (window.__n || 0) + 1; const again = el.__seen; el.__seen = window.__n;
	const box = document.querySelector('nav.side, .sidenav, aside')?.contains(el);
	return { what: el.tagName.toLowerCase() + ' "' + (el.getAttribute('aria-label') || el.textContent || el.placeholder || '').trim().replace(/\\s+/g, ' ').slice(0, 40) + '"', ring, again: Boolean(again), top: Math.round(b.top + scrollY), left: Math.round(b.left), hidden: b.width < 1 || b.height < 1 || getComputedStyle(el).visibility === 'hidden', off: b.bottom < 0 || b.top > innerHeight, side: Boolean(box) };
})()`;

const found = [];
await offlineRun({
	library, work, port, edgePort: port + 4147,
	test: async (page, base) => {
		const post = (path, body) => page.eval(`fetch(${JSON.stringify(path)}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
		await page.nav(`${base}/settings`);
		await wait(1000);
		await post('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
		await page.send('Accessibility.enable');
		for (const lang of option('langs', 'en').split(',')) {
			await post('/api/profile-language', { app: lang });
			for (const size of option('sizes', 'desktop,phone,tv').split(',')) {
				const [width, height] = SIZES[size];
				await page.size(width, height, size === 'phone');
				await page.send('Emulation.setUserAgentOverride', { userAgent: size === 'tv' ? 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0' });
				for (const path of pages) {
					await page.nav(base + path);
					await wait(1900);
					const look = await page.eval(LOOK);
					const tree = (await page.send('Accessibility.getFullAXTree')).result.nodes;
					const PRESS = new Set(['button', 'link', 'checkbox', 'switch', 'radio', 'combobox', 'slider', 'textbox', 'searchbox', 'spinbutton', 'menuitem', 'tab', 'option', 'listbox']);
					const nameless = [];
					for (const node of tree.filter((n) => !n.ignored && PRESS.has(n.role?.value) && !n.name?.value?.trim())) {
						const html = (await page.send('DOM.describeNode', { backendNodeId: node.backendDOMNodeId })).result?.node;
						nameless.push(`${node.role.value} <${html?.localName} ${(html?.attributes ?? []).join(' ').replace(/svelte-\w+/g, '').slice(0, 110)}>`);
					}
					// Tab from the top until it comes round again (Settings' longest page has about 130 stops).
					const stops = [];
					await page.eval('document.activeElement?.blur(); window.scrollTo(0, 0)');
					if (lang === 'en') {
						for (let i = 0; i < 220; i++) {
							await page.key('Tab');
							const at = await page.eval(HERE);
							if (!at || at.again) break;
							stops.push(at);
						}
					}
					const jumps = stops.filter((at, i) => i && !at.side && !stops[i - 1].side && at.top < stops[i - 1].top - 700 && Math.abs(at.left - stops[i - 1].left) < 60).map((at) => at.what);
					const one = { path, size, lang, nameless, noRing: stops.filter((at) => !at.ring).map((at) => at.what), unseen: stops.filter((at) => at.hidden || at.off).map((at) => at.what), jumps, stops: stops.length, ...look };
					found.push(one);
					const tell = (name, list) => list.length && console.log(`   ${name} (${list.length}): ${[...new Set(list.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))))].slice(0, 14).join('\n      ')}`);
					console.log(`${lang} ${size} ${path} · ${stops.length} stops`);
					tell('no name', one.nameless); tell('highlight not showing', one.noRing); tell('highlight out of sight', one.unseen); tell('jumps back up', one.jumps);
					tell('faint', one.faint); tell('cut off', one.cut); tell('small to press', one.small);
					if (one.wider > 0) console.log(`   wider than the screen by ${one.wider}`);
					await page.shot(join(folder, `${lang}-${size}${path.replace(/[^a-z0-9]+/gi, '_')}.png`));
				}
			}
		}
		if (page.problems.length) console.log('page errors', page.problems);
	}
});
meeting.kill();
writeFileSync(join(work, `a11y-${port}.json`), JSON.stringify(found, null, 1));
const count = found.reduce((n, one) => n + one.nameless.length + one.noRing.length + one.unseen.length + one.faint.length + one.cut.length + Math.max(0, Math.sign(one.wider)), 0);
console.log(count ? `${count} things to look at` : 'nothing found');
process.exit(count ? 1 : 0);
