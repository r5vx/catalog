/**
 * Taps on a phone, all over the posters: each opens its title, or a menu that can be seen, and changes nothing by
 * itself. Until 2026-12-23 the buttons a mouse brings up (Remove, Mark completed, + Add) were there on a phone too,
 * unseen: a tap on a poster's corner took the title out of the library.
 *
 *   npm run build                                                   (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/phone-taps-test.mjs <a library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'phone-taps');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
{
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key LIKE 'tailscale%'");
	db.close();
}

/** Somebody with titles that aren't in the library. */
const person = 31;

/** All that a stray tap could change. */
function kept() {
	const db = new DatabaseSync(library, { readOnly: true, timeout: 10_000 });
	db.exec('PRAGMA busy_timeout = 5000');
	try {
		const one = (sql) => Object.values(db.prepare(sql).get())[0];
		return {
			titles: one('SELECT COUNT(*) FROM entries'),
			statuses: one("SELECT group_concat(status || ':' || n) FROM (SELECT status, COUNT(*) n FROM entries GROUP BY status ORDER BY status)"),
			rewatches: one('SELECT COALESCE(SUM(rewatches), 0) FROM entries'),
			'taken off Continue Watching': one('SELECT COUNT(*) FROM continue_hidden'),
			manga: one('SELECT COUNT(*) FROM manga_added')
		};
	} finally {
		db.close();
	}
}
const changes = (before, after) => Object.keys(before).filter((key) => before[key] !== after[key]).map((key) => `${key}: ${before[key]} → ${after[key]}`);

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` · ${more}`}`));

await offlineRun({
	library,
	work,
	test: async (page, base) => {
		await page.size(390, 844, true);
		await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
		const tap = async (x, y) => {
			await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
			await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		};
		/** The first poster, scrolled to, and what's under each spot of it: a button that shows, one that doesn't, or the card. */
		const look = (poster) => page.eval(`(() => {
			const el = [...document.querySelectorAll(${JSON.stringify(poster)})].find((one) => one.getBoundingClientRect().width > 60);
			if (!el) return null;
			el.scrollIntoView({ block: 'center', behavior: 'instant' });
			const { left, top, right, bottom } = el.getBoundingClientRect();
			const spots = { 'top left': [left + 18, top + 18], 'top middle': [(left + right) / 2, top + 14], 'top right': [right - 18, top + 14], middle: [(left + right) / 2, (top + bottom) / 2], 'bottom left': [left + 20, bottom - 16], 'bottom right': [right - 20, bottom - 16] };
			return Object.entries(spots).map(([name, [x, y]]) => {
				const hit = document.elementFromPoint(x, y)?.closest('button, a');
				let seen = 1;
				for (let up = hit; up; up = up.parentElement) seen *= Number(getComputedStyle(up).opacity);
				return { name, x, y, what: hit?.tagName === 'BUTTON' ? (hit.title || hit.getAttribute('aria-label') || hit.textContent.trim()) : '', seen: seen > 0.2 };
			});
		})()`);
		const cannotHover = await page.nav(`${base}/?library=1`).then(() => wait(2500)).then(() => page.eval(`matchMedia('(hover: none)').matches`));
		check('the pretend phone has no mouse', cannotHover);

		for (const [where, address, poster] of [
			['Library', '/?library=1', 'ul.grid li .poster'],
			['Continue watching', '/new', '.continue-list .poster'],
			['Browse', '/browse?cat=movies', 'li.card .poster'],
			['a person', `/person/${person}`, '.known li .poster']
		]) {
			/** The page opened afresh, once its posters are there and its code has started. */
			const open = async () => {
				await page.nav(base + address);
				for (let i = 0; i < 40; i++) {
					await wait(200);
					if (await page.eval(`document.readyState === 'complete' && Boolean(document.querySelector(${JSON.stringify(poster)}))`).catch(() => false)) break;
				}
				await wait(500);
				return look(poster);
			};
			const spots = await open();
			if (!spots) {
				check(`${where}: a poster to tap`, false, 'none found');
				continue;
			}
			const unseen = spots.filter((spot) => spot.what && !spot.seen);
			check(`${where}: no button there that doesn't show`, !unseen.length, unseen.map((spot) => `${spot.name}: ${spot.what}`).join(', '));
			// Tapped only where nothing shows but the poster: what happens then has to be the title opening.
			for (const { name } of spots.filter((spot) => !spot.what || !spot.seen)) {
				const [now, before] = [(await open())?.find((spot) => spot.name === name), kept()];
				if (!now) continue;
				await tap(now.x, now.y);
				const start = new URL(base + address).pathname;
				let at = start;
				for (let i = 0; i < 16 && at === start; i++) at = (await wait(150), await page.eval('location.pathname').catch(() => start));
				await wait(300);
				const changed = changes(before, kept());
				check(`${where}: a tap at the ${name} opens it`, !changed.length && at !== start, [...changed, `now at ${at}`].join(', '));
			}
		}
		check('no page threw an error', !page.problems.length, page.problems.slice(0, 3).join(' | '));
	}
});
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
