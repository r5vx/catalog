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
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'randomPrefs', 'uiLanguage', 'hideManga', 'hideAnime', 'hiddenBrowse')");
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
		const tabNames = () => run("[...document.querySelectorAll('.cat-tab')].map((one) => one.textContent.trim())");
		async function check(label, test) {
			try {
				await test();
				console.log(`ok   ${label}`);
			} catch (error) {
				failed++;
				console.log(`FAIL ${label}: ${error.message}`);
			} finally {
				// A failed hiding check must not leave the next device's checks with manga or anime still hidden.
				await fetch(`${base}/api/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hideManga: false, hideAnime: false, hiddenBrowse: [] }) }).catch(() => {});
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
		await check('the Random box recoils at once when clicked, and the filter panel has a single scroll', async () => {
			await open('/browse?cat=movies');
			await click('.random-button');
			await until("document.querySelector('.crate')");
			assert.match(await run("getComputedStyle(document.querySelector('.crate')).animationName"), /crate-in/, 'the box pops in');
			await run("document.querySelector('.crate').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
			await until("document.querySelector('.crate').classList.contains('pressed')");
			await run("document.querySelector('.crate').dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))");
			await click('.crate');
			await until("document.querySelector('.crate')?.classList.contains('shaking')");
			assert.match(await run("getComputedStyle(document.querySelector('.crate')).animationName"), /crate-recoil/, 'the box recoils when clicked');
			assert.match(await run("document.querySelector('.crate').parentElement.querySelector('.hint').textContent.trim()"), /Picking one/, 'the hint responds too');
			await page.key('Escape');
			await wait(250);
			await open('/browse?cat=comics');
			await click('.browse-filter-wrap .dropdown-trigger');
			await until("document.querySelector('.browse-filter-scroll .tags-box')");
			assert.equal(await run("getComputedStyle(document.querySelector('.tags-box')).overflowY"), 'visible', 'the tags have no scrollbar of their own');
			assert.equal(await run("document.querySelector('.tags-box').scrollHeight > document.querySelector('.tags-box').clientHeight + 1"), false, 'all tags show in the panel');
			assert.match(await run("getComputedStyle(document.querySelector('.browse-filter-scroll')).overflowY"), /auto|scroll/, 'only the filter panel scrolls');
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
		await check('Browse sections can be hidden, by right-click and by settings, and a hidden tab falls back to Everything', async () => {
			const tabs = () => run("[...document.querySelectorAll('.cat-tab')].map((one) => one.textContent.trim())");
			await open('/browse');
			assert.ok((await tabs()).includes('Actors'));
			await run(`(() => { const b = [...document.querySelectorAll('.cat-tab')].find((one) => one.textContent.trim() === 'Actors'); const box = b.getBoundingClientRect(); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 2, clientY: box.top + 2 })); })()`);
			await until("[...document.querySelectorAll('.ctx-menu button')].some((one) => one.textContent.includes('Hide \u201cActors\u201d'))");
			await run("[...document.querySelectorAll('.ctx-menu button')].find((one) => one.textContent.includes('Hide \u201cActors\u201d')).click()");
			await until("![...document.querySelectorAll('.cat-tab')].some((one) => one.textContent.trim() === 'Actors')");
			await open('/browse');
			assert.ok(!(await tabs()).includes('Actors'), 'hidden after reopening');
			await open('/browse?cat=actors');
			assert.equal(await run("document.querySelector('.cat-tab[aria-pressed=true]')?.textContent.trim()"), 'Everything', 'a hidden section opens Everything');
			await fetch(`${base}/api/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hiddenBrowse: [] }) });
			await open('/browse');
			assert.ok((await tabs()).includes('Actors'), 'shown again');
		});
		await check('the Everything filter hides each category and Clear all brings them back', async () => {
			await open('/browse');
			await until(shows('Fixture shelf 0 page 1'));
			await until(shows('Fixture Manga'));
			await click('.browse-filter-wrap .dropdown-trigger');
			await until("document.querySelector('.browse-filter-panel .category-toggle') !== null");
			const labels = () => run("[...document.querySelectorAll('.browse-filter-panel .category-toggle')].map((one) => one.textContent.trim())");
			assert.deepEqual(await labels(), ['Movies', 'TV Shows', 'Anime', 'Manga & Webtoons']);
			for (const label of ['Movies', 'TV Shows', 'Anime', 'Manga & Webtoons']) {
				if (!(await run("Boolean(document.querySelector('.browse-filter-panel'))"))) await click('.browse-filter-wrap .dropdown-trigger');
				await run(`[...document.querySelectorAll('.browse-filter-panel .category-toggle')].find((one) => one.textContent.trim() === ${JSON.stringify(label)}).click()`);
				await until(`![...document.querySelectorAll('.cat-tab')].some((one) => one.textContent.trim() === ${JSON.stringify(label)})`);
				await until(`[...document.querySelectorAll('.browse-filter-panel .category-toggle')].find((one) => one.textContent.trim() === ${JSON.stringify(label)})?.classList.contains('off')`);
			}
			assert.match(await run("document.querySelector('.browse-filter-wrap .dropdown-trigger').textContent"), /4 filters/);
			assert.deepEqual(await tabNames(), ['Everything', 'Actors']);
			for (const cat of ['movies', 'tv', 'anime', 'manga']) {
				const answer = await fetch(`${base}/api/browse?cat=${cat}&page=1`).then((r) => r.json());
				assert.deepEqual(answer.results, [], `${cat} empty from the next-page API`);
			}
			for (const kind of ['movies', 'tv', 'anime', 'comics']) {
				assert.equal((await fetch(`${base}/api/browse/random?kind=${kind}`)).status, 400, `${kind} is not offered by Random while hidden`);
			}
			await open('/browse?q=Fixture');
			await until("document.querySelector('.empty') !== null");
			assert.equal(await run("[...document.querySelectorAll('.card')].length"), 0, 'nothing hidden shows in an Everything search');
			assert.equal(await run("Boolean(document.querySelector('.browse-filter-wrap'))"), false, 'no filter menu while searching');
			await open('/browse');
			await until("document.querySelector('.empty') !== null");
			await click('.browse-filter-wrap .dropdown-trigger');
			await until("document.querySelector('.browse-filter-clear') !== null");
			await click('.browse-filter-clear');
			await until("[...document.querySelectorAll('.cat-tab')].some((one) => one.textContent.trim() === 'Manga & Webtoons')");
			await until(shows('Fixture shelf 0 page 1'));
			await until(shows('Fixture Manga'));
			assert.ok((await tabNames()).includes('Movies'), 'tabs back');
			await open('/browse?q=Fixture');
			await until(shows('Fixture Film'));
			await until(shows('Fixture Manga'));
		});
		await check('hiding manga removes it from Browse tabs, search, direct links and the API', async () => {
			await open('/browse?q=Fixture');
			await until(shows('Fixture Manga'));
			await fetch(`${base}/api/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hideManga: true }) });
			await open('/browse');
			assert.ok(!(await tabNames()).includes('Manga & Webtoons'));
			await open('/browse?q=Fixture');
			await until(shows('Fixture Film'));
			assert.equal(await run(shows('Fixture Manga')), false, 'manga out of Everything search');
			const found = await fetch(`${base}/api/search?q=Fixture`).then((r) => r.json());
			assert.ok(!found.results.some((one) => one.source === 'manga' || one.categorySlug === 'comics' || one.kind === 'Manga'), 'manga out of /api/search');
			const comics = await fetch(`${base}/api/browse?cat=comics`).then((r) => r.json());
			assert.deepEqual(comics.results, []);
			assert.equal((await fetch(`${base}/api/manga/search?q=Fixture`)).status, 403, 'manga search API is closed while hidden');
			assert.equal((await fetch(`${base}/api/browse/random?kind=comics`)).status, 400, 'Random does not offer manga while hidden');
			await page.nav(`${base}/manga/Fixture`);
			await until("location.pathname === '/browse'");
			await open('/browse?cat=comics');
			assert.equal(await run("document.querySelector('.cat-tab[aria-pressed=true]')?.textContent.trim()"), 'Everything');
			await fetch(`${base}/api/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hideManga: false }) });
		});
		await check('hiding anime removes it from Browse, Everything search and /api/search', async () => {
			await open('/browse?q=Fixture');
			await until(shows('Fixture Anime'));
			const recsBefore = await fetch(`${base}/api/recommendations?source=anilist&id=21`).then((r) => r.json());
			assert.ok(Array.isArray(recsBefore) && recsBefore.length > 0, 'AniList recommendations before hiding');
			await fetch(`${base}/api/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hideAnime: true }) });
			await open('/browse');
			assert.ok(!(await tabNames()).includes('Anime'));
			await open('/browse?q=Fixture');
			await until(shows('Fixture Film'));
			assert.equal(await run(shows('Fixture Anime')), false, 'anime out of Everything search');
			const found = await fetch(`${base}/api/search?q=Fixture`).then((r) => r.json());
			assert.ok(!found.results.some((one) => one.categorySlug === 'anime'), 'anime out of /api/search');
			await open('/browse?cat=anime');
			assert.equal(await run("document.querySelector('.cat-tab[aria-pressed=true]')?.textContent.trim()"), 'Everything');
			assert.equal((await fetch(`${base}/api/roku/rows?screen=anime`)).status, 404, 'the TV/Roku Anime screen is gone while hidden');
			assert.deepEqual(await fetch(`${base}/api/recommendations?source=anilist&id=21`).then((r) => r.json()), [], 'no anime recommendations while hidden');
			assert.equal((await fetch(`${base}/api/catasong/anime?do=names`)).status, 403, 'Guess the Anime is closed while hidden');
			await fetch(`${base}/api/tabs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hideAnime: false }) });
			await open('/browse?q=Fixture');
			await until(shows('Fixture Anime'));
		});
		await check('Anime has its own genres and all tags (Isekai filters through AniList), and tab switches clear old filters', async () => {
			await open('/browse?cat=movies&genres=18');
			await until(shows('Fixture shelf 18 page 1'));
			await click('.browse-filter-wrap .dropdown-trigger');
			assert.ok(await run(`[...document.querySelectorAll('.browse-filter-panel .tri-chip')].some((one) => one.textContent.includes('History'))`), 'Movies has film genres');
			await press('Anime', '.cat-tab');
			await until(`location.search.includes('cat=anime') && document.querySelector('.cat-tab[aria-pressed=true]')?.textContent.trim() === 'Anime'`);
			assert.equal(await run(`location.search.includes('genres=')`), false, 'movie genre did not follow into Anime');
			if (!(await run(`Boolean(document.querySelector('.browse-filter-panel'))`))) await click('.browse-filter-wrap .dropdown-trigger');
			assert.ok(await run(`[...document.querySelectorAll('.browse-filter-panel .tri-chip')].some((one) => one.textContent.includes('Mahou Shoujo'))`), 'Anime shows AniList genres');
			assert.ok(await run(`[...document.querySelectorAll('.browse-filter-panel .tri-chip')].some((one) => one.textContent.trim() === 'Isekai')`), 'Anime shows its tags');
			await run(`(() => { const search = document.querySelector('.tag-search-input'); search.value = 'Isekai'; search.dispatchEvent(new Event('input', { bubbles: true })); })()`);
			await until(`[...document.querySelectorAll('.browse-filter-panel .tri-chip')].some((one) => one.textContent.trim() === 'Isekai')`);
			await press('Isekai', '.tri-chip');
			await until(`${shows('Isekai Fixture')} && location.search.includes('tags=Isekai')`);
			assert.equal(await run(shows('Action Fixture')), false, 'only the tagged anime is shown');
			const api = await fetch(`${base}/api/browse?page=1&cat=anime&tags=Isekai`).then((r) => r.json());
			assert.deepEqual(api.results.map((one) => one.title), ['Isekai Fixture'], 'the next-page API uses the Anime tag too');
		});
		await check('The library slider hides watched/read or everything in the library (including Want to watch/read)', async () => {
			const db = new DatabaseSync(library);
			const now = new Date().toISOString();
			const category = db.prepare('SELECT id FROM categories LIMIT 1').get().id;
			db.prepare("INSERT INTO entries (category_id, title, year, status, source, source_id, created_at, updated_at) VALUES (?, 'Fixture shelf 0 page 1', 2016, 'completed', 'tmdb', 'movie:1001', ?, ?)").run(category, now, now);
			db.prepare("INSERT INTO entries (category_id, title, year, status, source, source_id, created_at, updated_at) VALUES (?, 'Fixture shelf 0 page 2', 2016, 'planned', 'tmdb', 'movie:1002', ?, ?)").run(category, now, now);
			db.prepare("INSERT OR REPLACE INTO manga_added (profile, series, title, cover, metadata, status, added_at) VALUES (0, ?, 'Fixture Manga', NULL, 55, 'completed', ?)").run(JSON.stringify(['fixture manga', 2016, '']), Date.now());
			db.prepare("INSERT OR REPLACE INTO manga_added (profile, series, title, cover, metadata, status, added_at) VALUES (0, ?, 'Fixture Next Manga', NULL, 56, 'planned', ?)").run(JSON.stringify(['fixture next manga', 2016, '']), Date.now());
			db.close();
			const setSlider = (value) => `(() => {
				const input = document.querySelector('.browse-filter-panel input[type=range][aria-label="In your library"]');
				if (!input) return false;
				input.value = '${value}';
				input.dispatchEvent(new Event('change', { bubbles: true }));
				return true;
			})()`;
			const mode = () => fetch(`${base}/api/browse-watched`).then((r) => r.json()).then((x) => x.mode);
			try {
				await open('/browse?cat=movies');
				await until(shows('Fixture shelf 0 page 1'));
				await click('.browse-filter-wrap .dropdown-trigger');
				assert.equal(await run(setSlider(1)), true, 'the library slider is in the Browse filter');
				for (let i = 0; i < 80 && (await mode()) !== 'watched'; i++) await wait(100);
				assert.equal(await mode(), 'watched');
				await open('/browse?cat=movies');
				await until(`document.querySelector('.shelf') !== null`);
				assert.equal(await run(shows('Fixture shelf 0 page 1')), false, 'a watched film is left out');
				const page1 = await fetch(`${base}/api/browse?cat=movies&page=1`).then((r) => r.json());
				assert.equal(page1.results.some((one) => one.title === 'Fixture shelf 0 page 1'), false, 'and out of the next-page API');
				assert.equal(page1.next, true, 'more pages are still asked for');
				const page2 = await fetch(`${base}/api/browse?cat=movies&page=2`).then((r) => r.json());
				assert.ok(page2.results.some((one) => one.title === 'Fixture shelf 0 page 2'), 'an unwatched wanted film still comes next in watched-only mode');
				await open('/browse?cat=comics');
				await until(`document.querySelector('.shelf') !== null`);
				assert.equal(await run(shows('Fixture Manga')), false, 'a manga marked completed is left out');
				const comics = await fetch(`${base}/api/browse?cat=comics&page=1`).then((r) => r.json());
				assert.equal(comics.results.some((one) => one.key === 'manga:55'), false, 'and out of the manga API');
				const comics2 = await fetch(`${base}/api/browse?cat=comics&page=2`).then((r) => r.json());
				assert.ok(comics2.results.some((one) => one.key === 'manga:56'), 'a planned manga stays in watched-only mode');

				await open('/browse?cat=movies');
				await click('.browse-filter-wrap .dropdown-trigger');
				assert.equal(await run(setSlider(2)), true);
				for (let i = 0; i < 80 && (await mode()) !== 'library'; i++) await wait(100);
				assert.equal(await mode(), 'library');
				const allPage1 = await fetch(`${base}/api/browse?cat=movies&page=1`).then((r) => r.json());
				assert.equal(allPage1.results.some((one) => one.title === 'Fixture shelf 0 page 1'), false, 'library mode hides watched titles');
				const allPage2 = await fetch(`${base}/api/browse?cat=movies&page=2`).then((r) => r.json());
				assert.equal(allPage2.results.some((one) => one.title === 'Fixture shelf 0 page 2'), false, 'and Want to watch too');
				const allPage3 = await fetch(`${base}/api/browse?cat=movies&page=3`).then((r) => r.json());
				assert.ok(allPage3.results.some((one) => one.title === 'Fixture shelf 0 page 3'), 'a title not in the library still comes');
				const allComics = await fetch(`${base}/api/browse?cat=comics&page=2`).then((r) => r.json());
				assert.equal(allComics.results.some((one) => one.key === 'manga:56'), false, 'and planned/read manga are hidden in library mode');
				await open('/browse?cat=comics');
				await click('.browse-filter-wrap .dropdown-trigger');
				await run(setSlider(0));
				for (let i = 0; i < 80 && (await mode()) !== 'off'; i++) await wait(100);
				await open('/browse?cat=comics');
				await until(shows('Fixture Manga'));
				await open('/browse?cat=movies');
				await until(shows('Fixture shelf 0 page 1'));
			} finally {
				await fetch(`${base}/api/browse-watched`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) }).catch(() => {});
				const clean = new DatabaseSync(library);
				clean.prepare("DELETE FROM entries WHERE source = 'tmdb' AND source_id IN ('movie:1001', 'movie:1002')").run();
				clean.prepare("DELETE FROM manga_added WHERE profile = 0 AND series IN (?, ?)").run(JSON.stringify(['fixture manga', 2016, '']), JSON.stringify(['fixture next manga', 2016, '']));
				clean.close();
			}
		});
		await check('no errors on the pages', async () => assert.deepEqual(page.problems, []));
	}
});
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
