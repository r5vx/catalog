/**
 * The things about Catalog's look that broke once and were only caught by eye: the title bar's settings, a part
 * of Personalization going missing, the headings' font, the phone library's buttons on two rows, Settings with
 * the browser's own dropdowns, new words with no translation, and dropdowns a keyboard can't use.
 * On a library copy, in a hidden Edge, offline. Under a minute.
 *
 *   npm run build                                                   (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/look-test.mjs <a library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(repo, path), 'utf8').replace(/\r/g, '');
const library = join(work, 'look', 'library.db');
mkdirSync(dirname(library), { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
copyFileSync(from, library);
{
	const db = new DatabaseSync(library);
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key IN ('titleBar', 'titleBarColor', 'theme', 'look', 'pinHash', 'tailscaleWithCatalog', 'publicNetworkOk')");
	db.exec("DELETE FROM watch_order_cache WHERE cache_key LIKE 'language-prefs|%'".replace('cache_key', db.prepare('PRAGMA table_info(watch_order_cache)').all()[0].name));
	db.close();
}
const saved = (key) => {
	const db = new DatabaseSync(library, { readOnly: true });
	try {
		return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
	} finally {
		db.close();
	}
};

let passed = 0;
let failed = 0;
const check = (name, ok, more = '') => {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || more === '' ? '' : ` · ${typeof more === 'string' ? more : JSON.stringify(more)}`}`);
};

/* ------------------------------------------------ without a browser: the colors, the words */

globalThis.$state = (value) => value;
const bar = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(read('src/lib/titleBar.svelte.ts')))}`);
check('a title bar color is #rrggbb and nothing else', bar.isBarColor('#1E4d8c') && ['', 'red', '#123', '#1234567', '#12345g', ' #123456', null, undefined, 7].every((one) => !bar.isBarColor(one)));
check('words on it are white on dark, dark on light', bar.titleBarInk('#1e4d8c') === '#ffffff' && bar.titleBarInk('#000000') === '#ffffff' && bar.titleBarInk('#ffd966') === '#14201d' && bar.titleBarInk('#ffffff') === '#14201d');

const LANGUAGES = readdirSync(join(repo, 'src/lib/i18n/dict')).map((file) => file.replace('.ts', '')).filter((code) => /^[a-z]{2}$/.test(code));
const lines = JSON.parse(read('src/lib/i18n/more/lines.ts').replace(/^[\s\S]*?export default /, '').replace(/ as string\[\];\s*$/, ''));
const numberOf = new Map(lines.map((line, i) => [line, i]));
const firstDict = Object.fromEntries(LANGUAGES.map((code) => [code, read(`src/lib/i18n/dict/${code}.ts`)]));
/** The numbers each language has, from both ways its parts are written. */
const has = Object.fromEntries(
	LANGUAGES.map((code) => {
		const numbers = new Set();
		for (const file of readdirSync(join(repo, 'src/lib/i18n/more')).filter((f) => f.startsWith(`${code}-`))) {
			const text = read(`src/lib/i18n/more/${file}`);
			for (const m of text.matchAll(/^\t(\d+): /gm)) numbers.add(Number(m[1]));
			const block = text.match(/from: (\d+), lines: `([\s\S]*)` \}/);
			if (block) {
				let at = Number(block[1]);
				for (const raw of block[2].split('\n')) {
					const count = raw.match(/^#(\d+)$/);
					if (count) at = Number(count[1]);
					else {
						if (raw.trim()) numbers.add(at);
						at++;
					}
				}
			}
		}
		return [code, numbers];
	})
);
const translated = (code, line) => (numberOf.has(line) && has[code].has(numberOf.get(line))) || firstDict[code].includes(JSON.stringify(line)) || firstDict[code].includes(`'${line.replaceAll("'", "\\'")}'`);
const words = new Set(["Title bar uses the theme's colors", 'Off: the one Windows draws.', 'Restart Catalog to finish this.', 'Themed title bar', 'Title bar color', 'Use theme colors']);
(function walk(folder) {
	for (const one of readdirSync(join(repo, folder), { withFileTypes: true })) {
		if (one.isDirectory() && one.name !== 'owner') walk(`${folder}/${one.name}`);
		else if (one.name.endsWith('.svelte')) {
			for (const tag of read(`${folder}/${one.name}`).matchAll(/<(?:SettingRow|SettingToggle)\b[\s\S]*?>/g))
				for (const m of tag[0].matchAll(/\b(?:title|hint)=(?:"([^"{]+)"|\{'([^'{]+)'\}|\{t\('([^'{]+)'\)\})/g)) words.add((m[1] ?? m[2] ?? m[3]).replaceAll('&amp;', '&'));
		}
	}
})('src/routes/settings');
const missing = LANGUAGES.flatMap((code) => [...words].filter((line) => !translated(code, line)).map((line) => `${code}: ${line}`));
check(`every setting's words are in all ${LANGUAGES.length} languages (${words.size} lines)`, LANGUAGES.length === 12 && words.size > 40 && !missing.length, missing.slice(0, 12));

/* ------------------------------------------------ in the browser */

const BRIDGE = `window.__bar = []; window.catalogWindow = { titleBar: (r) => { window.__bar.push(r); return Promise.resolve({ drawn: true, restart: !r.on }); }, titleBarInfo: () => Promise.resolve({ drawn: true, height: 32 }), relaunch() {} };`;

await offlineRun({
	library, work, desktop: true, port: 5387, edgePort: 9534,
	test: async (page, base) => {
		const open = async (path, ms = 1300) => {
			await page.nav(base + path);
			await wait(ms);
		};
		const save = (action, body = {}) => page.eval(`(() => { const b = new FormData(); for (const [k, v] of Object.entries(${JSON.stringify(body)})) b.set(k, v); return fetch('/settings/personalization?/${action}', { method: 'POST', body: b }).then((r) => r.status); })()`);
		await page.send('Page.addScriptToEvaluateOnNewDocument', { source: BRIDGE });
		await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });
		await page.size(1440, 900);

		/* ---- the title bar */
		const lastBar = () => page.eval('window.__bar.at(-1)');
		const toggle = (title) => `[...document.querySelectorAll('label.setting')].find((l) => l.querySelector('.title')?.textContent.trim() === ${JSON.stringify(title)})?.querySelector('input')`;
		await open('/settings/personalization');
		const first = await lastBar();
		check("the title bar is on by default, in the theme's colors", first?.on === true && first.color === (await page.eval(`getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()`)) && Boolean(await page.eval(`document.querySelector('.titlebar')`)), first);
		check('its switch says so', await page.eval(`${toggle('Themed title bar')}?.checked`));
		for (const bad of ['red', '#12', '#12345g', 'url(x)']) await save('saveTitleBarColor', { titleBarColor: bad });
		check("a color that isn't one isn't kept", saved('titleBarColor') === undefined, saved('titleBarColor'));
		await save('saveTitleBarColor', { titleBarColor: '#1E4D8C' });
		await open('/settings/personalization');
		const dark = await lastBar();
		check('a color of your own goes to the window, with white words', saved('titleBarColor') === '#1e4d8c' && dark.color === '#1e4d8c' && dark.symbol === '#ffffff', dark);
		await save('saveTitleBarColor', { titleBarColor: '#ffd966' });
		await open('/settings/personalization');
		check('dark words on a light one', (await lastBar()).symbol === '#14201d');
		await page.eval(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Use theme colors').click()`);
		await wait(700);
		check("Use theme colors goes back to the theme's", !saved('titleBarColor') && (await lastBar()).color === first.color, await lastBar());
		await page.eval(`${toggle('Themed title bar')}.click()`);
		await wait(700);
		check('off is kept, and asks for a restart', saved('titleBar') === '0' && (await lastBar()).on === false && (await page.eval(`document.body.innerText.includes('Restart Catalog to finish this.')`)));
		await save('saveTitleBarColor', { titleBarColor: '#112233' });
		await save('resetAll');
		await open('/settings/personalization');
		check('Reset everything turns it back on, with no color of its own', saved('titleBar') === undefined && saved('titleBarColor') === undefined && (await lastBar()).on === true, [saved('titleBar'), saved('titleBarColor')]);

		/* ---- the headings' font (the owner's: Fraunces) */
		const fonts = await page.eval(`[getComputedStyle(document.querySelector('h1')).fontFamily, getComputedStyle(document.body).fontFamily]`);
		check('headings are Fraunces, the rest is not', /^"?Fraunces/.test(fonts[0]) && !/Fraunces/.test(fonts[1]), fonts);

		/* ---- nothing gone from Settings */
		const headings = await page.eval(`[...document.querySelectorAll('.panel h2')].map((h) => h.textContent.trim())`);
		const wanted = ['Theme', 'Color', 'Background', 'Logo', 'App icon', 'Start page', 'Layout', 'Navigation menu', 'Home', 'Text and shape', 'Ratings', 'Library cards', 'Browse', 'Sorting', 'Reset everything to default'];
		check('Personalization has all its parts', wanted.every((one) => headings.includes(one)), wanted.filter((one) => !headings.includes(one)));
		const rows = await page.eval(`[...document.querySelectorAll('.panel .setting .title')].map((h) => h.textContent.trim())`);
		const settings = ['Slideshow', 'Slideshow size', 'Custom image titles', 'Sections', 'Text size', 'Corners', 'Poster size', 'Status badges', 'Less movement (no animations or sliding)', 'Rating stars', 'Cards', 'Heading style', 'Allow 18+ content (erotica & adult titles) in Browse.', 'Yours', 'Scores', 'The title itself', 'Themed title bar', 'Title bar color'];
		check('and all its settings', settings.every((one) => rows.includes(one)), settings.filter((one) => !rows.includes(one)));

		/* ---- dropdowns from the keyboard */
		const box = `document.querySelector('[aria-label="Home slideshow size"]')`;
		const on = () => page.eval(`({ role: document.activeElement?.getAttribute('role'), text: document.activeElement?.textContent.trim(), open: ${box}.getAttribute('aria-expanded') })`);
		const before = await page.eval(`${box}.focus(), ${box}.textContent.trim()`);
		await page.key('ArrowDown');
		await wait(120);
		const inList = await on();
		check('the down arrow opens a dropdown at the picked one', inList.role === 'option' && inList.text === before && inList.open === 'true', inList);
		await page.key('Home');
		await page.key('End');
		const end = await on();
		await page.key('Home');
		const top = await on();
		check('Home and End go to its ends', end.role === 'option' && top.role === 'option' && end.text !== top.text, [top, end]);
		await page.key('Escape');
		await wait(120);
		const shut = await on();
		check('Escape closes it, back on its button', shut.role === 'combobox' && shut.open === 'false', shut);
		await page.key('ArrowDown');
		await wait(120);
		await page.key(before === top.text ? 'End' : 'Home');
		const picked = (await on()).text;
		await page.eval('document.activeElement.click()');
		await wait(700);
		const after = await on();
		check('a pick is kept, and the highlight stays there', after.role === 'combobox' && after.text === picked && picked !== before, [before, picked, after]);

		/* ---- the browser's own dropdowns */
		const old = [];
		for (const path of ['/settings', '/settings/language', '/settings/library', '/settings/library?tab=storage', '/settings/playback', '/settings/services', '/settings/updates', '/settings/devices', '/settings/online']) {
			await open(path, 800);
			const n = await page.eval(`document.querySelectorAll('.panel select').length`);
			if (n) old.push(`${path} ${n}`);
		}
		check('every dropdown in Settings is Catalog’s own', !old.length, old);
		await open('/settings');
		check('Sources are in groups that open', (await page.eval(`document.querySelectorAll('.panel details summary').length`)) >= 3);

		/* ---- a right-click menu from the keyboard */
		await open('/?library=1');
		await page.eval(`(() => { const a = document.querySelector('.card a, a.card'); const b = a.getBoundingClientRect(); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 40, clientY: b.top + 40 })); })()`);
		await wait(250);
		await page.key('ArrowDown');
		const lineOne = await page.eval(`[document.activeElement.closest('.ctx-menu') !== null, document.activeElement.textContent.trim()]`);
		await page.key('ArrowDown');
		const lineTwo = await page.eval(`document.activeElement.textContent.trim()`);
		check('the arrows move along a right-click menu', lineOne[0] && lineTwo && lineTwo !== lineOne[1], [lineOne, lineTwo]);
		await page.key('Escape');

		/* ---- the phone library's buttons */
		for (const width of [390, 360]) {
			await page.size(width, 800, true);
			await open('/?library=1');
			const tops = await page.eval(`[...document.querySelectorAll('.toolbar .dropdown-trigger')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.right)]; })`);
			check(`Filter, status and order on one row at ${width}`, tops.length === 3 && tops.every(([y, right]) => Math.abs(y - tops[0][0]) <= 2 && right <= width), tops);
		}
		check('no errors on any page', !page.problems.length, page.problems.slice(0, 3));
	}
});
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
