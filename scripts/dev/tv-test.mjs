/**
 * The TV's screens: Back to one lands on what was opened from there, a title taken off its row leaves the highlight in
 * that row, and choosing someone else opens everything afresh. On a library copy.
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/tv-test.mjs <a library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'tv');
const library = join(folder, 'library.db');
mkdirSync(folder, { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
copyFileSync(from, library);

const db = new DatabaseSync(library, { timeout: 10_000 });
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'uiLanguage', 'tailscaleWithCatalog')");
db.exec('DELETE FROM watch_progress; DELETE FROM continue_hidden');
/** Four movies of the library left halfway, the newest first in the list. */
const halfway = db.prepare("SELECT title, source_id, year FROM entries WHERE source = 'tmdb' AND source_id LIKE 'movie:%' AND year > 0 ORDER BY id LIMIT 4").all();
halfway.forEach((movie, i) => db.prepare(`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, tmdb_id, release_year, updated_at) VALUES (0, ?, 'movie', 0, 0, 1800, 7200, ?, ?, datetime('now', ?))`)
	.run(movie.title, Number(movie.source_id.slice(6)), movie.year, `-${i + 1} minutes`));

let failed = 0;
await offlineRun({
	library,
	work: folder,
	test: async (page, base) => {
		async function until(expression, description = expression, seconds = 12) {
			for (let i = 0; i < seconds * 10; i++) {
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
				await page.shot(join(folder, `failed-${failed}.png`)).catch(() => {});
			}
		}
		await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1.0' });
		await page.size(960, 540);
		await page.cookie('catalog_profile', '0', base);
		/** What's highlighted: its name, its row's heading, and whether it can be seen. */
		const lit = () => page.eval(`(() => {
			const one = document.activeElement?.closest('[data-tv-item]');
			if (!one) return null;
			const box = one.getBoundingClientRect();
			return { name: one.dataset.tvTitle ?? one.textContent.trim().replace(/\\s+/g, ' '), row: one.closest('[data-tv-row]')?.querySelector('h2')?.textContent.trim() ?? '', seen: box.top >= -1 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth };
		})()`);
		const open = async (path, seen) => {
			await page.nav(`${base}${path}`);
			await until(`location.pathname === ${JSON.stringify(path.split('?')[0])} && Boolean(${seen}) && Boolean(document.activeElement?.closest('[data-tv-item]'))`, path, 20);
			await wait(300);
		};
		const keys = async (...names) => {
			for (const name of names) {
				await page.key(name);
				await wait(30);
			}
			await wait(300);
		};
		/** OK on what's highlighted, then Back: the same thing is highlighted again, where it can be seen. */
		const thereAndBack = async () => {
			const before = await lit();
			const path = await page.eval('location.pathname');
			await page.key('Enter');
			await until(`location.pathname !== ${JSON.stringify(path)}`, 'its page');
			await until("Boolean(document.activeElement?.closest('[data-tv-item]'))", 'something highlighted there');
			await wait(400);
			await page.key('Escape');
			await until(`location.pathname === ${JSON.stringify(path)}`, `back on ${path}`);
			await until(`document.activeElement?.closest('[data-tv-item]')?.dataset.tvTitle === ${JSON.stringify(before.name)}`, `${before.name} highlighted again`);
			await wait(500);
			assert.deepEqual(await lit(), { ...before, seen: true });
			return before;
		};

		await check('all titles: far down the posters', async () => {
			await open('/tv/library', "document.querySelectorAll('.tv-card').length > 100");
			await keys(...Array(15).fill('ArrowDown'), 'ArrowRight', 'ArrowRight');
			await thereAndBack();
			await page.shot(join(folder, 'library.png'));
		});
		await check('and the arrows go on from there', async () => {
			const before = await lit();
			await keys('ArrowRight');
			assert.notEqual((await lit()).name, before.name);
			await keys('ArrowLeft');
			assert.equal((await lit()).name, before.name);
		});
		await check('the library: a title in a row further down', async () => {
			await open('/tv', "document.querySelector('.tv-row')");
			await keys('ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight');
			const { row } = await thereAndBack();
			assert.notEqual(row, 'Continue watching');
			await page.shot(join(folder, 'home.png'));
		});
		await check('Browse: a title in a row that comes a moment later', async () => {
			await open('/tv/browse/movies', "document.querySelectorAll('.tv-row').length > 4");
			const last = await page.eval("[...document.querySelectorAll('.tv-row h2')].at(-1).textContent.trim()");
			for (let i = 0; i < 30 && (await lit()).row !== last; i++) await keys('ArrowDown');
			await keys('ArrowRight', 'ArrowRight');
			assert.equal((await thereAndBack()).row, last);
		});
		await check('Continue watching: taken off its row, the next one is highlighted', async () => {
			await open('/tv', "document.querySelector('.tv-row')");
			await page.eval("(() => { const one = [...document.querySelectorAll('.tv-row')].find((row) => row.querySelector('h2').textContent.trim() === 'Continue watching').querySelectorAll('[data-tv-item]')[1]; one.focus(); })()");
			await keys('ArrowRight', 'ArrowLeft');
			assert.deepEqual([(await lit()).name, (await lit()).row], [halfway[1].title, 'Continue watching']);
			await page.key('m');
			await until("document.querySelector('[data-tv-sheet] .action')", 'its menu');
			await page.eval("[...document.querySelectorAll('[data-tv-sheet] .action')].find((one) => /Remove from Continue watching/.test(one.textContent)).click()");
			await until("!document.querySelector('[data-tv-sheet]')", 'the menu closed');
			await until(`document.activeElement?.closest('[data-tv-item]')?.dataset.tvTitle === ${JSON.stringify(halfway[2].title)}`, `${halfway[2].title} highlighted`);
			assert.equal((await lit()).row, 'Continue watching');
		});
		await check("choosing someone else opens the page afresh; the same person doesn't", async () => {
			await open('/tv/profiles', "document.querySelector('.person')");
			await page.eval("fetch('/api/profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'add', name: 'Sam' }) }).then((r) => r.json())");
			for (const [name, stays] of [['the owner', true], ['Sam', false]]) {
				await open('/tv/profiles', "document.querySelectorAll('button.person').length === 2");
				await page.eval('window.stillHere = true');
				await page.eval(`document.querySelectorAll('button.person')[${stays ? 0 : 1}].click()`);
				await until("/^\\/tv(\\/new)?$/.test(location.pathname)", `${name}'s first screen`);
				await wait(500);
				assert.equal(await page.eval('Boolean(window.stillHere)'), stays, name);
			}
		});
		const own = page.problems.filter((one) => !/ERR_INTERNET_DISCONNECTED|cut off|Failed to load resource|Failed to fetch/i.test(String(one)));
		if (own.length) failed++, console.log('FAIL errors on the page:', own.slice(0, 5));
	}
});
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
