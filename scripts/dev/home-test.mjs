/**
 * Home's Continue watching and Continue reading, on made-up places in a library copy: what each card says, its menu,
 * what every line of it does, and what's shown when it couldn't be saved.
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/home-test.mjs <a library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'home');
const library = join(folder, 'library.db');
mkdirSync(folder, { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
copyFileSync(from, library);

const db = new DatabaseSync(library, { timeout: 10_000 });
const run = (sql, ...values) => db.prepare(sql).run(...values);
const row = (sql, ...values) => db.prepare(sql).get(...values);
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'uiLanguage', 'openOn')");
// (Only the two rows this is about.)
run("INSERT INTO settings (key, value) VALUES ('hiddenHome', 'watchlist,yours,popular,cinemas,streaming,shows,anime,comics') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
db.exec('DELETE FROM watch_progress; DELETE FROM caught_up; DELETE FROM continue_hidden');
const columns = db.prepare('PRAGMA table_info(entries)').all().map((one) => one.name);
const own = (title, sourceId, year, status, slug) => {
	run('DELETE FROM entries WHERE title = ?', title);
	const category = row('SELECT id FROM categories WHERE slug = ?', slug).id;
	const values = { title, source: 'tmdb', source_id: sourceId, year, status, category_id: category, created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z' };
	const names = Object.keys(values).filter((name) => columns.includes(name));
	run(`INSERT INTO entries (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...names.map((name) => values[name]));
	return row('SELECT id FROM entries WHERE title = ?', title).id;
};
let minutes = 0;
const place = (title, type, season, episode, tmdb, year, at = 900, length = 3000) =>
	run(`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, updated_at, tmdb_id, release_year) VALUES (0, ?, ?, ?, ?, ?, ?, datetime('now', ?), ?, ?)`, title, type, season, episode, at, length, `-${++minutes} minutes`, tmdb, year);

run("DELETE FROM entries WHERE title IN ('Fight Club', 'Dark', 'Twice Told', 'Nobody Knows This Film')");
const breakingBad = own('Breaking Bad', 'tv:1396', 2008, 'watching', 'tv');
const heat = own('Heat', 'movie:949', 1995, 'completed', 'movies');
place('Breaking Bad', 'tv', 1, 2, 1396, '2008');
place('Fight Club', 'movie', 0, 0, 550, '1999');
place('Heat', 'movie', 0, 0, 949, '1995', 900, 10_000);
place('Dark', 'tv', 1, 1, 70523, '2017', 3000);
run("INSERT INTO caught_up (profile, title, year, season, episode, known_season, known_episode, new_season, new_episode, found_at, checked_at) VALUES (0, 'Dark', '2017', 1, 1, 1, 1, 1, 2, datetime('now', '-4 minutes'), datetime('now'))");
place('Twice Told', 'tv', 1, 3, 0, '');
run("INSERT OR REPLACE INTO watch_order_cache (key, value, saved_at) VALUES ('same-name|tv|twice told', 'true', ?)", Date.now());
place('Nobody Knows This Film', 'movie', 0, 0, 0, '');
// (Two films with one name: saved with their year.)
const twin = own('Twin Film', 'movie:910001', 2001, 'watching', 'movies');
place('Twin Film (2001)', 'movie', 0, 0, 910001, '2001');
place('Twin Film (1985)', 'movie', 0, 0, 910002, '1985');
run("INSERT OR REPLACE INTO watch_order_cache (key, value, saved_at) VALUES ('same-name|movie|twin film', 'true', ?)", Date.now());
db.exec(`
	CREATE TABLE IF NOT EXISTS manga_progress (profile INTEGER NOT NULL, series TEXT NOT NULL, chapter TEXT NOT NULL, source TEXT NOT NULL, edition TEXT NOT NULL, page INTEGER NOT NULL, finished INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (profile, series, chapter));
	CREATE TABLE IF NOT EXISTS manga_progress_art (profile INTEGER NOT NULL, series TEXT NOT NULL, chapter TEXT NOT NULL, title TEXT NOT NULL, cover TEXT, label TEXT, page_count INTEGER, metadata INTEGER, PRIMARY KEY (profile, series, chapter));
	DELETE FROM manga_progress; DELETE FROM manga_progress_art;
`);
for (const [n, title] of ['First Manga', 'Second Manga'].entries()) {
	const series = JSON.stringify([title.toLowerCase(), 2001, '']);
	run('INSERT INTO manga_progress (profile, series, chapter, source, edition, page, finished, updated_at) VALUES (0, ?, ?, ?, ?, 4, 0, ?)', series, 'number:5', 'weebcentral', 'x', Date.now() - n * 60_000);
	run('INSERT INTO manga_progress_art VALUES (0, ?, ?, ?, ?, ?, 20, NULL)', series, 'number:5', title, 'https://temp.compsci88.com/cover/none.webp', 'Chapter 5');
}

let failed = 0;
await offlineRun({
	library,
	work: folder,
	test: async (page, base) => {
		async function until(expression, description = expression) {
			for (let i = 0; i < 80; i++) {
				if (await page.eval(expression).catch(() => false)) return;
				await wait(100);
			}
			throw new Error(`Waited in vain: ${description}`);
		}
		async function check(label, test) {
			try {
				await test();
				console.log(`ok   ${label}`);
			} catch (error) {
				failed++;
				console.log(`FAIL ${label}: ${error.message}`);
			}
		}
		const open = async () => {
			await page.nav(`${base}/new`);
			await until("location.pathname === '/new' && document.querySelectorAll('.continue-list').length === 2");
			await wait(700);
		};
		const CARD = (title) => `[...document.querySelectorAll('.continue-list .has-more')].find((one) => one.innerText.includes(${JSON.stringify(title)}))`;
		// (Its title and the line under it: one without a picture has the title in the picture's place too.)
		const cards = () => page.eval("[...document.querySelectorAll('.continue-list')].map((row) => [...row.querySelectorAll('.has-more')].map((one) => [...one.querySelectorAll('.card-title, .sub, .meta > strong')].map((x) => x.innerText.trim())))");
		const lines = () => page.eval("[...document.querySelectorAll('.ctx-menu button')].map((one) => one.textContent.trim())");
		const menuOf = async (title) => {
			await page.eval(`${CARD(title)}.querySelector('a').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))`);
			await until("document.querySelector('.ctx-menu')");
			return lines();
		};
		const pick = async (title, line) => {
			await menuOf(title);
			await page.eval(`[...document.querySelectorAll('.ctx-menu button')].find((one) => one.textContent.trim() === ${JSON.stringify(line)}).click()`);
		};
		const gone = (title) => until(`!${CARD(title)}`, `${title} off the row`);
		const connection = (offline) => page.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		const progress = (title) => db.prepare('SELECT COUNT(*) AS n FROM watch_progress WHERE profile = 0 AND title = ?').get(title).n;
		const entry = (title) => row('SELECT * FROM entries WHERE title = ?', title);

		await page.size(1280, 900);
		await check('library rows stack full width and share the left edge with the rest of Home', async () => {
			await open();
			const rows = await page.eval(`(() => { const wrap = document.querySelector('.home-library').getBoundingClientRect(); return { wrap: { left: Math.round(wrap.left), width: Math.round(wrap.width) }, rows: [...document.querySelectorAll('.home-library > section')].filter((s) => s.querySelector('h2') && !s.querySelector('.loading')).map((s) => ({ title: s.querySelector('h2').innerText, top: Math.round(s.getBoundingClientRect().top), left: Math.round(s.getBoundingClientRect().left), width: Math.round(s.getBoundingClientRect().width), headingLeft: Math.round(s.querySelector('h2').getBoundingClientRect().left) })) }; })()`);
			assert.equal(rows.rows.length, 2, JSON.stringify(rows));
			assert.ok(rows.rows[1].top > rows.rows[0].top + 20, 'stacked, not side by side: ' + JSON.stringify(rows));
			assert.ok(Math.abs(rows.rows[0].left - rows.rows[1].left) <= 1, 'same left edge: ' + JSON.stringify(rows));
			for (const row of rows.rows) {
				assert.ok(Math.abs(row.left - rows.wrap.left) <= 1 && row.width >= rows.wrap.width - 2, 'full width, not a centred column: ' + JSON.stringify({ row, wrap: rows.wrap }));
				assert.ok(Math.abs(row.headingLeft - rows.wrap.left) <= 1, 'heading stays left aligned: ' + JSON.stringify(row));
			}
		});
		await check('what each card says, newest first', async () => {
			await open();
			assert.deepEqual((await cards())[0], [
				['Breaking Bad', 'S1E2 · 30% · 35m left'], ['Fight Club', '30% · 35m left'], ['Heat', '9% · 151m left'],
				['Dark', 'S1E2 · New episode'], ['Twice Told', 'S1E3 · Choose release'], ['Nobody Knows This Film', '30% · 35m left'],
				['Twin Film (2001)', '30% · 35m left'], ['Twin Film (1985)', '30% · 35m left']
			]);
			assert.deepEqual((await cards())[1].map(([title]) => title), ['First Manga', 'Second Manga']);
		});
		await check("each card's menu has what fits it", async () => {
			const friends = ['Hide from friends', 'Remove from Continue watching'];
			for (const [title, wanted] of [
				['Breaking Bad', ['Resume', 'View details', 'Search in Browse', 'Mark completed', ...friends]],
				['Heat', ['Resume', 'View details', 'Search in Browse', 'Rewatched +1', ...friends]],
				['Dark', ['Resume', 'View details', 'Search in Browse', 'Dismiss new episode', 'Mark completed', ...friends]],
				['Twice Told', ['Choose release', ...friends]],
				['Nobody Knows This Film', ['Resume', 'Search in Browse', 'Mark completed', ...friends]],
				['First Manga', ['Continue reading', 'Hide from friends', 'Remove from Continue reading']]
			]) {
				assert.deepEqual(await menuOf(title), wanted, title);
				await page.key('Escape');
				await until("!document.querySelector('.ctx-menu')");
			}
		});
		await check('View details opens the page of that very title', async () => {
			await pick('Fight Club', 'View details');
			await until("location.pathname === '/title/tmdb/movie%3A550'", 'the page of a film that is not in the library');
			await open();
			await pick('Breaking Bad', 'View details');
			await until(`location.pathname === '/entry/${breakingBad}'`, "the library's own page");
		});
		await check("a card that couldn't be taken off comes back, and says so", async () => {
			await open();
			await connection(true);
			await pick('Breaking Bad', 'Remove from Continue watching');
			await until("document.querySelector('.notice-line')", 'the line at the bottom');
			await until(`Boolean(${CARD('Breaking Bad')})`, 'the card');
			await connection(false);
			assert.equal(row("SELECT COUNT(*) AS n FROM continue_hidden WHERE title = 'Breaking Bad'").n, 0);
		});
		await check('Remove takes off that card alone, and keeps the place', async () => {
			await open();
			await pick('Breaking Bad', 'Remove from Continue watching');
			await gone('Breaking Bad');
			await wait(600);
			assert.deepEqual((await cards())[0].map(([title]) => title), ['Fight Club', 'Heat', 'Dark', 'Twice Told', 'Nobody Knows This Film', 'Twin Film (2001)', 'Twin Film (1985)']);
			assert.equal(progress('Breaking Bad'), 1);
			assert.equal(entry('Breaking Bad').status, 'watching');
		});
		await check('Mark completed puts a title in the library that wasn’t there, by its number', async () => {
			await pick('Fight Club', 'Mark completed');
			await gone('Fight Club');
			assert.deepEqual([entry('Fight Club')?.source_id, entry('Fight Club')?.status], ['movie:550', 'completed']);
		});
		await check('and one nobody knows the number of by its name', async () => {
			await pick('Nobody Knows This Film', 'Mark completed');
			await gone('Nobody Knows This Film');
			assert.equal(entry('Nobody Knows This Film')?.status, 'completed');
		});
		await check('a movie seen before counts as one more rewatch', async () => {
			const before = row('SELECT rewatches FROM entries WHERE id = ?', heat).rewatches ?? 0;
			await pick('Heat', 'Rewatched +1');
			await gone('Heat');
			assert.equal(row('SELECT rewatches FROM entries WHERE id = ?', heat).rewatches, before + 1);
		});
		await check('a new episode is dismissed, and the show stays', async () => {
			await pick('Dark', 'Dismiss new episode');
			await until(`${CARD('Dark')}?.innerText.includes('Up next')`);
			assert.ok(!(await menuOf('Dark')).includes('Dismiss new episode'));
			await page.key('Escape');
		});
		await check('Hide from friends turns into Show to friends', async () => {
			await pick('Dark', 'Hide from friends');
			await wait(300);
			assert.ok((await menuOf('Dark')).includes('Show to friends'));
			await page.key('Escape');
			await open();
			assert.ok((await menuOf('Dark')).includes('Show to friends'), 'after opening the page again too');
			await page.key('Escape');
		});
		await check('of two films with one name, the one completed on its own page leaves, and the other stays', async () => {
			assert.equal(await page.eval(`fetch('/api/entries', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: ${twin}, action: 'complete' }) }).then((r) => r.status)`), 200);
			await open();
			const titles = (await cards())[0].map(([title]) => title).join(' | ');
			assert.ok(titles.includes('Twin Film (1985)') && !titles.includes('Twin Film (2001)'), titles);
		});
		await check('a manga goes off its row, and stays in the library', async () => {
			await pick('First Manga', 'Remove from Continue reading');
			await gone('First Manga');
			assert.equal(row("SELECT COUNT(*) AS n FROM manga_progress WHERE series LIKE '[\"first manga\"%'").n, 1);
			assert.ok(await page.eval(CARD('Second Manga') + ' !== undefined'));
		});
		await check('on a phone ⋯ opens the same menu, with the Home rows stacked', async () => {
			await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
			await page.size(390, 844, true);
			await open();
			const homeRows = await page.eval(`[...document.querySelectorAll('.home-library > section')].map((s) => { const r = s.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width) }; })`);
			assert.equal(homeRows.length, 2, JSON.stringify(homeRows));
			assert.ok(homeRows[1].top > homeRows[0].top && Math.abs(homeRows[0].left - homeRows[1].left) <= 1 && homeRows[0].width > 330, JSON.stringify(homeRows));
			for (const title of ['Dark', 'Second Manga']) {
				const [x, y, seen] = await page.eval(`(() => { const one = ${CARD(title)}.querySelector('button.more'); one.scrollIntoView({ block: 'center' }); const { x, y, width, height } = one.getBoundingClientRect(); return [x + width / 2, y + height / 2, Number(getComputedStyle(one).opacity)]; })()`);
				assert.ok(seen > 0.5, `${title}: it shows`);
				await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
				await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
				await until("document.querySelector('.ctx-menu')", `${title}'s menu`);
				assert.ok((await lines()).at(-1).startsWith('Remove from Continue'), title);
				assert.ok(await page.eval("(() => { const { left, right, bottom } = document.querySelector('.ctx-menu').getBoundingClientRect(); return left >= 0 && right <= innerWidth && bottom <= innerHeight; })()"), `${title}: inside the screen`);
				await page.eval("document.querySelector('.ctx-backdrop').click()");
				await until("!document.querySelector('.ctx-menu')");
			}
			await page.shot(join(folder, 'phone.png'));
		});
		await check('a single remaining Home row fills the page from the left like the others', async () => {
			await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
			const saved = await page.eval(`fetch('/api/tabs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: ['watchlist', 'yours', 'popular', 'cinemas', 'streaming', 'shows', 'anime', 'comics', 'reading'], home: true }) }).then((r) => r.ok)`);
			assert.ok(saved);
			await page.size(1280, 900);
			await page.nav(`${base}/new`);
			await until("document.querySelectorAll('.home-library > .block').length === 1 && document.querySelector('.home-library > .block h2')?.innerText === 'Continue watching'");
			await wait(300);
			const box = await page.eval(`(() => { const wrap = document.querySelector('.home-library').getBoundingClientRect(); const block = document.querySelector('.home-library > .block').getBoundingClientRect(); const h = document.querySelector('.home-library > .block h2').getBoundingClientRect(); return { wrapLeft: wrap.left, wrapRight: wrap.right, wrapWidth: wrap.width, blockLeft: block.left, blockWidth: block.width, headingLeft: h.left }; })()`);
			assert.ok(Math.abs(box.blockLeft - box.wrapLeft) <= 1 && Math.abs(box.blockWidth - box.wrapWidth) <= 2, JSON.stringify(box));
			assert.ok(Math.abs(box.headingLeft - box.wrapLeft) <= 1, 'heading starts at the page edge, not centered: ' + JSON.stringify(box));
		});
		await check("the library's old Continue watching address goes to Home", async () => {
			await page.nav(`${base}/?cat=watching`);
			await until("location.pathname === '/new'");
		});
		if (page.problems.length) {
			const own = page.problems.filter((one) => !/ERR_INTERNET_DISCONNECTED|cut off|Failed to load resource/i.test(String(one)));
			if (own.length) failed++, console.log('FAIL errors on the page:', own.slice(0, 5));
		}
	}
});
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
