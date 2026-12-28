/**
 * The title page's sources, right-click menus and logo, and which copies the player is offered, on a
 * library copy with the internet cut off (offline-run.mjs):
 *
 *   node scripts/dev/title-page-test.mjs <a library copy> <scratch folder>
 *
 * Uses The Girl Who Cried Pearls (the owner's reports, 2026-12-13): NFB and Movy say yes, 7Movies no.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, scratch] = process.argv.slice(2);
const work = resolve(scratch, 'title-page');
const library = join(work, 'library.db');
mkdirSync(work, { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
const source = new DatabaseSync(resolve(from));
source.exec(`VACUUM INTO '${library.replaceAll("'", "''")}'`);
source.close();

const NAME = 'the girl who cried pearls';
const KEY = `available9|${NAME}|movie|2025`;
const db = new DatabaseSync(library, { timeout: 10_000 });
db.exec('PRAGMA busy_timeout = 5000');
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key IN ('theme', 'titleBackdropSize', 'homeLogos'); DELETE FROM watch_order_cache WHERE key LIKE 'language-prefs|%' OR key LIKE 'source-answer|%|movie:1142149'");
const keep = (key, value) => db.prepare('INSERT INTO watch_order_cache (key, value, saved_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, saved_at = excluded.saved_at').run(key, JSON.stringify(value), Date.now());
const answers = () => {
	keep(KEY, true);
	keep(`available-sources4|${KEY}`, [['Showbox', 'no'], ['7Movies', 'no'], ['NFB', 'yes'], ['Movy', 'yes'], ['Tubi', 'no']].map(([name, state]) => ({ name, state })));
};

let failed = 0;
const check = (what, good, extra = '') => {
	if (!good) failed++;
	console.log(good ? 'PASS' : 'FAIL', what, good ? '' : JSON.stringify(extra));
};

await offlineRun({
	library,
	work,
	async test(page, base) {
		const until = async (code, tries = 80) => {
			for (let i = 0; i < tries; i++) {
				const got = await page.eval(code).catch(() => null);
				if (got) return got;
				await wait(250);
			}
			return null;
		};
		/* ---- the player's list */
		const list = async () => {
			const answer = await fetch(`${base}/api/watch/resolve?title=The+Girl+Who+Cried+Pearls&type=movie&year=2025&nostream=1`).then((r) => r.json());
			return (answer.files ?? []).map((f) => f.source);
		};
		const before = await list();
		check('7Movies and Movy are listed before they answer', before.includes('7Movies') && before.includes('Movy'), before);
		keep('source-answer|Movy|movie:1142149', true);
		const part = await list();
		check('a copy known to be there comes before one not answered yet', part.indexOf('Movy') < part.indexOf('7Movies'), part);
		keep('source-answer|7Movies|movie:1142149', false);
		const after = await list();
		check('a "no" takes 7Movies out of the list already made', after.includes('Movy') && !after.includes('7Movies'), after);

		/* ---- the page */
		await page.size(1280, 900);
		answers();
		await page.nav(`${base}/title/tmdb/movie:1142149`);
		await until(`document.querySelectorAll('.source-checks .src-link').length >= 2`);
		check('the title background defaults to large', (await page.eval("document.querySelector('.title-top')?.dataset.backdropSize")) === 'large', await page.eval("document.querySelector('.title-top')?.dataset.backdropSize"));
		check('a black logo is shown in white', await until(`document.querySelector('.title-logo')?.dataset.logoFix === 'white'`), await page.eval(`document.querySelector('.title-logo')?.outerHTML`));
		await wait(800);
		await page.shot(join(work, 'dark.png'));
		const menus = () => page.eval(`[...document.querySelectorAll('.ctx-menu')].map((m) => m.innerText)`);
		const right = (selector) => page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 8, clientY: b.top + 8 })); })()`);
		await right('.src-link');
		await wait(200);
		let open = await menus();
		check('right-clicking a source opens its menu alone', open.length === 1 && open[0].includes('Open on'), open);
		await right('.ctx-backdrop');
		await wait(200);
		open = await menus();
		check('right-clicking beside it closes it and opens nothing', open.length === 0, open);
		await right('.title-logo');
		await wait(200);
		open = await menus();
		check("the header's own menu still opens", open.length === 1 && open[0].includes('Backdrop'), open);
		await page.eval(`document.querySelector('.ctx-backdrop').click()`);

		/* ---- themes */
		await page.eval(`document.documentElement.dataset.theme = 'light'`);
		check('on a light page the black logo stays black', await until(`!document.querySelector('.title-logo').dataset.logoFix`), '');
		await wait(300);
		await page.shot(join(work, 'light.png'));

		/* ---- where each link goes */
		for (const [name, want] of [['Movy', 'https://www.movy.sx/movie/1142149'], ['7Movies', 'https://7movies.ac/movie/1142149']]) {
			const at = `${base}/api/sources/open?source=${name}&title=The+Girl+Who+Cried+Pearls&type=movie&year=2025&tmdb=movie:1142149`;
			const told = await fetch(`${at}&where=1`).then((r) => r.json());
			const sent = await fetch(at, { redirect: 'manual' });
			check(`${name} opens the title's page`, told.url === want && sent.headers.get('location') === want, told);
		}

		/* ---- the editor, further down the page */
		const inSight = `(() => { const top = document.querySelector('.editor-card')?.getBoundingClientRect().top; return top >= 0 && top < innerHeight / 2; })()`;
		const press = (selector, words) => until(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return !!b; })()`);
		await page.nav(`${base}/?library=1`);
		await until(`document.querySelector('.grid .card')`);
		// (Again until its menu is there: the cards show a moment before they answer.)
		for (let i = 0; i < 40 && !(await menus()).length; i++) {
			await right('.grid .card');
			await wait(250);
		}
		await press('.ctx-menu button', 'Edit');
		check("Edit in a card's menu opens the editor, in sight", await until(inSight), page.problems);
		await wait(1500);
		check('and it stays in sight as the rest of the page comes in', await page.eval(inSight));
		await press('.editor-card button', 'Close');
		await page.eval('scrollTo(0, 0)');
		await press('.title-actions button', 'Edit entry');
		check('Edit entry goes to the editor', await until(inSight));

		/* ---- straight from one title to another: Watch and Download are the new one's, once it's known */
		await page.nav(`${base}/title/tmdb/movie:1142149`);
		const buttons = `[...document.querySelectorAll('.title-actions a, .title-actions button, .title-actions > span')].map((one) => one.textContent.trim()).filter((text) => /^(Watch|Download|Checking.*|Not available.*|In cinemas.*)$/.test(text)).join(' | ')`;
		check('a title that can be watched has Watch and Download', await until(`${buttons} === 'Watch | Download'`), await page.eval(buttons));
		db.prepare("DELETE FROM watch_order_cache WHERE key LIKE '%|fight club|movie|1999'").run();
		await page.eval(`(() => {
			window.seen = [];
			const note = () => location.pathname.endsWith('550') && /Fight Club/.test(document.title) && window.seen.push(${buttons});
			new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true });
			const link = document.createElement('a');
			link.href = '/title/tmdb/movie:550';
			document.body.append(link);
			link.click();
		})()`);
		await until(`location.pathname.endsWith('550') && /Fight Club/.test(document.title)`);
		await wait(1500);
		const seen = await page.eval('window.seen');
		check('the next one starts with neither', seen.length > 0 && /^(Checking|Not available)/.test(seen.at(-1)) && !seen.some((text) => text.includes('Download')), [...new Set(seen)]);
		check('no errors on the pages', page.problems.length === 0, page.problems);

		/* ---- how other titles' logos come out: a sheet of them, as shown */
		const titles = db.prepare("SELECT source_id AS id FROM entries WHERE source = 'tmdb' ORDER BY id DESC LIMIT 40").all();
		const logos = [];
		for (const { id } of titles) {
			await page.nav(`${base}/title/tmdb/${id}`);
			const found = await until(`(() => { const l = document.querySelector('.title-logo'); return l && l.complete && location.pathname.endsWith(${JSON.stringify(id)}) && { src: l.src, fix: l.dataset.logoFix ?? '' }; })()`, 12);
			if (!found) continue;
			await wait(350);
			logos.push({ ...found, fix: await page.eval(`document.querySelector('.title-logo')?.dataset.logoFix ?? ''`), light: await page.eval(`(async () => { document.documentElement.dataset.theme = 'light'; await new Promise((r) => setTimeout(r, 150)); return document.querySelector('.title-logo')?.dataset.logoFix ?? ''; })()`) });
		}
		console.log('logos', logos.length, logos.filter((l) => l.fix).map((l) => `${l.fix} ${l.src.split('/').pop()}`));
		for (const [ground, fix] of [['#111614', 'fix'], ['#f1f3f1', 'light']]) {
			await page.eval(`document.body.innerHTML = '<div style="position:fixed;inset:0;z-index:99999;background:${ground};display:grid;grid-template-columns:repeat(7,1fr);gap:14px;padding:14px;align-content:start">' + ${JSON.stringify(logos.map((l) => `<div style="font:11px sans-serif;color:#888"><img src="${l.src}" data-logo-fix="${l[fix]}" style="max-width:100%;height:90px;object-fit:contain"><br>${l[fix] || '-'}</div>`).join(''))} + '</div>'`);
			await wait(900);
			await page.shot(join(work, `logos-${ground.slice(1)}.png`));
		}
	}
});
db.close();
console.log(failed ? `${failed} failed` : 'all passed');
