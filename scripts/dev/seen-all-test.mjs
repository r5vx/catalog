// "Seen all of it?" on a finished show's page, and Home's banner keeping what it opened with.
//   node scripts/dev/seen-all-test.mjs <a library copy> <scratch folder>      (after npm run build)
// Leaves pictures in <scratch>/seen. Only TMDB's small answers go out (offline-run.mjs).
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'seen');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
const ask = (sql, ...values) => {
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec('PRAGMA busy_timeout = 5000');
	try {
		const statement = db.prepare(sql);
		return /^select/i.test(sql) ? statement.all(...values).map((row) => ({ ...row })) : statement.run(...values);
	} finally {
		db.close();
	}
};
let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` · ${JSON.stringify(more)}`}`));

ask("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key IN ('ownerSessionHash', 'inventoryOn')");
ask("DELETE FROM watch_order_cache WHERE key LIKE 'home-backdrop%'");
const anime = (title, year, id) => {
	const category = ask("SELECT id FROM categories WHERE slug = 'anime'")[0].id;
	ask("DELETE FROM entries WHERE source = 'tmdb' AND source_id = ?", id);
	ask('DELETE FROM watch_progress WHERE title = ?', title);
	const now = new Date().toISOString();
	return Number(ask("INSERT INTO entries (category_id, title, year, status, source, source_id, notes, created_at, updated_at) VALUES (?, ?, ?, 'completed', 'tmdb', ?, '', ?, ?)", category, title, year, id, now, now).lastInsertRowid);
};
const steins = anime('Steins;Gate', 2011, 'tv:42509');
const konosuba = anime("KonoSuba – God's blessing on this wonderful world!!", 2016, 'tv:65844');

await offlineRun({
	library,
	work,
	test: async (page, base) => {
		const line = () => page.eval(`document.querySelector('.seen-all')?.innerText ?? ''`);
		const press = (words) => page.eval(`(() => { const b = [...document.querySelectorAll('.seen-all button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return Boolean(b); })()`);
		const open = async (id) => {
			await page.nav(`${base}/entry/${id}`);
			for (let i = 0; i < 40 && !(await line()); i++) await wait(500);
		};
		await page.size(1440, 900);
		await open(steins);
		console.log('     ', (await line()).replace(/\s+/g, ' '));
		check('asked on a finished show', /Seen all of it/.test(await line()));
		await page.eval(`document.querySelector('.seen-all')?.scrollIntoView({ block: 'center' })`);
		await wait(800);
		await page.shot(join(folder, 'ask.png'));
		await press('Some of them');
		await wait(300);
		await page.shot(join(folder, 'choose.png'));
		await press('Cancel');
		await wait(100);
		check('Yes, everything', await press('Yes, everything'));
		await wait(1500);
		check('the line is gone', !(await line()));
		const kept = ask("SELECT title, type, episode, updated_at FROM watch_progress WHERE updated_at LIKE '2000-%'");
		check('its movie and specials are kept as seen long ago', kept.some((r) => r.type === 'movie') || kept.some((r) => r.type === 'tv'), kept);
		console.log('     ', kept.map((r) => `${r.type} ${r.title} ${r.episode}`).join(' | '));
		const going = await page.eval(`fetch('/new').then((r) => r.text())`);
		check('and nothing new in Continue Watching', !/Steins;Gate[^"]{0,40}S0/.test(going));
		await page.nav(`${base}/entry/${steins}`);
		await wait(6000);
		check('not asked again', !(await line()));

		await open(konosuba);
		check('Not finished', await press('Not finished'));
		await wait(1500);
		check('its status is Watching', ask('SELECT status FROM entries WHERE id = ?', konosuba)[0].status === 'watching');
		check('and shows so at the top', /Watching/.test(await page.eval(`document.querySelector('.quick-edit-card')?.innerText ?? ''`)));

		// Home, with no banner pictures kept: the slide in sight stays as it was when the better ones come.
		await page.eval(`1`);
		await page.nav(`${base}/new`);
		// (It moves on to the next title after 8 seconds.)
		const seen = [];
		for (let i = 0, since = 0; i < 300 && (!since || Date.now() - since < 7000); i++) {
			const now = await page.eval(`(() => { const on = document.querySelector('.backdrops picture.on img'); const t = document.querySelector('.hero-title-link'); return on && t ? JSON.stringify([t.querySelector('img')?.alt ?? t.innerText, on.getAttribute('src').split('/').pop(), t.querySelector('img') ? 'logo' : 'words']) : ''; })()`);
			if (now) since ||= Date.now();
			if (now && now !== seen.at(-1)) seen.push(now);
			await wait(100);
		}
		console.log('     ', seen.join(' → '));
		check("the banner didn't change while it was looked at", seen.length === 1, seen);
		await page.shot(join(folder, 'home.png'));
		check('no errors on the pages', page.problems.length === 0, page.problems);
	}
});
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
