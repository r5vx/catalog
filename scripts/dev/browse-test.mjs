/**
 * Browse in a hidden Edge, with made-up answers in place of TMDB's and AniList's (browse-fixture.mjs): loading more,
 * filters, Back, Random, and adding and removing from a card.
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/browse-test.mjs <a library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'browse');
const library = join(folder, 'library.db');
mkdirSync(folder, { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
copyFileSync(from, library);
const db = new DatabaseSync(library);
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'randomPrefs', 'uiLanguage')");
db.exec("DELETE FROM entries WHERE source_id = 'movie:11'");
// (What the owner has been shown would come before the made-up answers.)
db.exec('DELETE FROM watch_order_cache');
db.close();

let failed = 0;
await offlineRun({
	library,
	work: folder,
	first: join(dirname(fileURLToPath(import.meta.url)), 'browse-fixture.mjs'),
	test: async (page, base) => {
		const run = page.eval;
		async function until(expression, description = expression) {
			for (let i = 0; i < 80; i++) {
				if (await run(expression).catch(() => false)) return;
				await wait(100);
			}
			throw new Error(`Waited in vain: ${description}`);
		}
		async function open(path) {
			await page.nav(base + path);
			await until(`location.pathname + location.search === ${JSON.stringify(path)} && document.querySelector('.toolbar input') !== null`);
			await wait(1000);
		}
		const field = (selector, value, change = false) => run(`(() => {
			const field = document.querySelector(${JSON.stringify(selector)});
			field.value = ${JSON.stringify(value)};
			field.dispatchEvent(new Event('input', { bubbles: true }));
			if (${change}) field.dispatchEvent(new Event('change', { bubbles: true }));
		})()`);
		const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
		const press = (words, inside = 'button') => run(`[...document.querySelectorAll('${inside}')].find((one) => one.textContent.trim() === '${words}').click()`);
		const shows = (title) => `[...document.querySelectorAll('.name')].some((one) => one.textContent === '${title}')`;
		const names = () => run("[...document.querySelectorAll('.shelf .name')].map((one) => one.textContent)");
		const toTheEnd = async () => {
			await until("document.querySelector('.scroll-sentinel')");
			await run("document.querySelector('.scroll-sentinel').scrollIntoView({ block: 'end' })");
		};
		async function check(label, test) {
			try {
				await test();
				console.log(`ok   ${label}`);
			} catch (error) {
				failed++;
				console.log(`FAIL ${label}: ${error.message}`);
			}
		}

		await check('an actor comes out of Random every time', async () => {
			for (let i = 0; i < 8; i++) {
				const answer = await fetch(`${base}/api/browse/random?kind=actors`);
				assert.ok(answer.ok, `it answered ${answer.status}`);
				assert.match((await answer.json()).pick?.href ?? '', /^\/person\/42\?/);
			}
		});
		for (const [device, width, height] of [['desktop', 1440, 950], ['phone', 390, 844]]) {
			await page.size(width, height, device === 'phone');
			await check(`${device}: Everything has manga beside the movies, and so has a search`, async () => {
				for (const [query, film] of [['', 'Fixture shelf 0 page 1'], ['q=Fixture', 'Fixture Film']]) {
					await open(`/browse${query && `?${query}`}`);
					await until(shows(film));
					await until(shows('Fixture Manga'));
					await open(`/browse?cat=comics${query && `&${query}`}`);
					await until(shows('Fixture Manga'));
					assert.equal(await run(shows(film)), false);
				}
			});
			await check(`${device}: manga has the same toolbar and card menu, and it and people come out of the same box`, async () => {
				const controls = "[...document.querySelector('.browse-toolbar').children].map((one) => one.classList[0]).join()";
				await open('/browse?cat=movies');
				const those = await run(controls);
				await open('/browse?cat=comics');
				await until(shows('Fixture Manga'));
				assert.equal(await run(controls), those);
				await until(shows('Fixture Next Manga'));
				await run("document.querySelector('.grid .card-link').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
				await until("/View details/.test(document.querySelector('.ctx-menu')?.textContent) && /Start reading/.test(document.querySelector('.ctx-menu').textContent)");
				await click('.ctx-backdrop');
				const random = async (titles, path) => {
					await click('.random-button');
					await until("document.querySelector('.crate')");
					await click('.crate');
					const picked = () => run("document.querySelector('.prize .about .title')?.textContent ?? document.querySelector('.window')?.innerText");
					await until(`${JSON.stringify(titles)}.includes(document.querySelector('.prize .about .title')?.textContent)`).catch(async () => assert.fail(`Random gave ${JSON.stringify(await picked())}`));
					assert.ok((await run("document.querySelector('.prize .about .title').getAttribute('href')")).startsWith(path));
				};
				// (From a page anywhere in the list, which may be the made-up second one.)
				await random(['Fixture Manga', 'Fixture Next Manga'], '/manga/');
				await open('/browse?cat=actors');
				await random(['Fixture Actor'], '/person/42');
			});
			await check(`${device}: no answer about manga isn't shown as nothing found`, async () => {
				await open('/browse?cat=comics&q=Fixture+outage&kind=JP');
				await until("document.querySelector('.empty')?.textContent.includes(\"Couldn't load manga\")");
				await until("[...document.querySelectorAll('button.more')].some((one) => one.textContent.trim() === 'Try again')");
			});
		}

		// The end of the list well below the window, so it's only reached by going there.
		await page.size(800, 440);
		const { result: { identifier } } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
			source: `const observe = IntersectionObserver.prototype.observe;
				IntersectionObserver.prototype.observe = function (node) {
					if (node.matches('.shelf .scroll-sentinel')) node.style.marginTop = '3000px';
					return observe.call(this, node);
				};`
		});
		/** Pages asked for from here on, each answered once `window.letGo()` is called. */
		const holdPages = (failing) => run(`(() => {
			window.realFetch ??= window.fetch;
			window.asked = [];
			window.failing = ${failing};
			const held = new Promise((go) => (window.letGo = go));
			window.fetch = async (...args) => {
				if (!String(args[0]).startsWith('/api/browse?')) return window.realFetch(...args);
				window.asked.push(Number(new URL(args[0], location.href).searchParams.get('page')));
				await held;
				return window.failing ? new Response(null, { status: 503 }) : window.realFetch(...args);
			};
		})()`);
		const next = (after) => Array.from({ length: 4 }, (_, i) => after + 1 + i);

		await check('the end of the list loads one batch at a time, and one that failed can be asked for again', async () => {
			await open('/browse?cat=movies');
			const first = (await names()).length;
			await holdPages(true);
			await toTheEnd();
			await until("document.querySelector('.scroll-sentinel').textContent.includes('Finding more')");
			await run('window.scrollTo(0, 0)');
			await until('window.scrollY === 0');
			await toTheEnd();
			assert.deepEqual(await run('window.asked'), next(first));
			await run('window.letGo()');
			await until("document.querySelector('.shelf .btn.more')?.textContent.includes('Try again')");
			await run("window.failing = false; document.querySelector('.shelf .btn.more').focus()");
			await page.key('Enter');
			await until(shows(`Fixture shelf 0 page ${first + 4}`));
			assert.equal((await names()).length, first + 4);
		});
		await check('a genre picked after that starts the list again', async () => {
			await click('.browse-filter-wrap .dropdown-trigger');
			await press('Drama', '.tri-chip');
			await until(shows('Fixture shelf 18 page 1'));
			await wait(400);
			const left = (await names()).filter((name) => !name.startsWith('Fixture shelf 18'));
			assert.deepEqual(left, [], 'nothing from before is left in it');
			await press('Drama', '.tri-chip.inc');
			await until(shows('Fixture shelf 0 page 1'));
			assert.equal((await names()).some((name) => name.startsWith('Fixture shelf 18')), false, 'Drama left out');
		});
		await check('Random starts with the genre Browse is showing', async () => {
			await open('/browse?cat=movies&genres=18');
			await click('.random-button');
			await until("document.querySelector('.genre-pick')");
			assert.equal(await run("document.querySelector('.genre-pick .select-label').textContent"), 'Drama');
			await click('.crate');
			await until("document.querySelector('.prize .about .title')?.textContent.startsWith('Fixture shelf 18')");
			await page.key('Escape');
		});
		await check('the years follow Back and Forward', async () => {
			await open('/browse?cat=movies&from=2001');
			await click('.browse-filter-wrap .dropdown-trigger');
			await field('[aria-label="From year"]', '2012', true);
			await until("new URLSearchParams(location.search).get('from') === '2012'");
			for (const [way, year] of [['back', '2001'], ['forward', '2012']]) {
				await run(`history.${way}()`);
				await until(`new URLSearchParams(location.search).get('from') === '${year}' && document.querySelector('[aria-label="From year"]').value === '${year}'`, `${way}: ${year}`);
			}
		});
		await check('the search box follows Back and Forward', async () => {
			await open('/browse?cat=movies');
			// (Typed in one go, it's one search however often it stopped for a moment.)
			for (const words of ['Fir', 'First sea', 'First search', '', 'Second', 'Second search']) {
				if (!words) {
					await wait(2700);
					continue;
				}
				await field('.toolbar input', words);
				await until(`new URLSearchParams(location.search).get('q') === '${words}'`);
			}
			for (const [way, words] of [['back', 'First search'], ['forward', 'Second search']]) {
				await run(`history.${way}()`);
				await until(`new URLSearchParams(location.search).get('q') === '${words}' && document.querySelector('.toolbar input').value === '${words}'`, `${way}: ${words}`);
			}
		});
		await check('a title opened right after typing stays open', async () => {
			await open('/browse?cat=movies');
			await field('.toolbar input', 'Something else');
			await click('.shelf .card a');
			await until("location.pathname.startsWith('/title/')");
			await wait(700);
			assert.ok(await run("location.pathname.startsWith('/title/')"), 'the search came after it and took its place');
		});
		await check('back from a title, the list is as long and as far down as it was, and goes on from there', async () => {
			await open('/browse?cat=movies&genre=18');
			const first = (await names()).length;
			await holdPages(false);
			await toTheEnd();
			await until('window.asked.length === 4');
			await run('window.scrollTo(0, 120)');
			await until('window.scrollY === 120');
			await run('window.letGo()');
			await until(shows(`Fixture shelf 18 page ${first + 4}`));
			const loaded = await names();
			await run("document.querySelector('.shelf .card').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
			await press('View details', '.ctx-menu button');
			await until("location.pathname.startsWith('/title/')");
			await click('nav.bar a');
			await until("location.pathname === '/browse' && location.search.includes('genre=18')");
			await until(shows(`Fixture shelf 18 page ${first + 4}`));
			await until('window.scrollY === 120');
			assert.deepEqual(await names(), loaded);
			await toTheEnd();
			await until(shows(`Fixture shelf 18 page ${first + 8}`));
			assert.deepEqual(await run('window.asked.slice(0, 8)'), [...next(first), ...next(first + 4)]);
		});
		await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });

		await check('added, not removed when that fails, removed, put back with Undo, removed and added again', async () => {
			await open('/browse?cat=movies&q=Fixture+Film');
			await until(shows('Fixture Film'));
			const mine = (yes) => until(`Boolean(document.querySelector('.card.mine')) === ${yes}`, yes ? 'in the library' : 'not in the library');
			const said = (words) => until(`document.querySelector('.notice-line')?.innerText.includes(${JSON.stringify(words)})`);
			await click('.card [title="Add to Want to watch"]');
			await until("document.querySelector('.card.mine .added[href]') !== null");
			const link = () => run("document.querySelector('.card .added').getAttribute('href')");
			const first = await link();
			await run(`window.realFetch = window.fetch; window.fetch = (...args) =>
				args[0] === '/api/entries' && args[1]?.method === 'DELETE' ? Promise.resolve(new Response(null, { status: 503 })) : window.realFetch(...args)`);
			await click('.card [title="Remove from library"]');
			await said("Couldn't remove it. Try again.");
			await run('window.fetch = window.realFetch');
			assert.equal(await link(), first);
			await click('.card [title="Remove from library"]');
			await mine(false);
			await said('Fixture Film is out of your library.');
			await press('Undo', '.notice-line button');
			await mine(true);
			assert.equal(await link(), first, 'the same one as before');
			assert.equal(await run("document.querySelector('.notice-line') === null"), true, 'the line is gone');
			await click('.card [title="Remove from library"]');
			await mine(false);
			await click('.card [title="Add to Want to watch"]');
			await until("document.querySelector('.card.mine .added[href]') !== null");
			assert.notEqual(await link(), first);
		});
		await check('no errors on the pages', async () => assert.deepEqual(page.problems, []));
	}
});
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
