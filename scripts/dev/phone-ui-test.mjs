/**
 * The iPhone-sized UI's dropdowns and menus stay on screen: a title's status menu and the Add page's
 * status menu near the bottom open upwards, filters become sheets on a phone, and the player's
 * Sources and Settings menus aren't clipped by the scrolling top bar or the video's edges.
 *
 *   npm run build
 *   node scripts/dev/phone-ui-test.mjs <library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { madeUpShow } from './made-up-show.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'phone-ui');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
{
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key LIKE 'tailscale%'");
	db.close();
}

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' - ' + JSON.stringify(more).slice(0, 800)}`));

const file = { fid: 901, quality: '1080p', size: '1 GB', name: 'Phone.UI.2020.1080p.mkv' };
const madeUp = await madeUpShow({
	work: folder,
	answers: {
		'/api/online/report': () => ({ ok: true }),
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 1, type: 'movie', shareKey: 'phone-ui-share', streamUrl: madeUp.link('one', 'one'),
			fid: file.fid, hasToken: true, febboxAccount: 'test', files: [file, { ...file, fid: 902, quality: '720p' }],
			lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: null, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': () => ({ anime: false, original: 'en' }),
		'/api/watch/stream': () => ({ url: madeUp.link('one', 'one') }),
		'/api/watch/sharpness': () => ({})
	}
});

try {
	await offlineRun({
		library,
		work: folder,
		test: async (page, base) => {
			const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1 CatalogPhone/2';
			await page.send('Emulation.setUserAgentOverride', { userAgent: UA });
			await page.size(390, 844, true);
			await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
			await madeUp.into(page);

			const onScreen = `(r) => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1`;
			/** Measures an open menu and whether its items can really be tapped (not covered or clipped). */
			const measure = (selector, itemSelector = 'button') => page.eval(`(() => {
				const on = ${onScreen};
				const p = document.querySelector(${JSON.stringify(selector)});
				if (!p) return null;
				const r = p.getBoundingClientRect();
				const items = [...p.querySelectorAll(${JSON.stringify(itemSelector)})].filter((b) => b.getClientRects().length).map((b) => {
					const q = b.getBoundingClientRect();
					const x = Math.max(1, Math.min(innerWidth - 1, q.left + q.width / 2));
					const y = Math.max(1, Math.min(innerHeight - 1, q.top + q.height / 2));
					return { text: b.textContent.trim().slice(0, 30), on: on(q), hit: b.contains(document.elementFromPoint(x, y)) };
				});
				return { r: r.toJSON(), on: on(r), items, fixed: getComputedStyle(p).position };
			})()`);
			/** Scrolls a button so its bottom sits a little above the bottom of the screen, like a control at the end of a first screen. */
			const nearBottom = (finder) => page.eval(`(() => {
				const b = ${finder};
				if (!b) return null;
				const y = b.getBoundingClientRect().top + scrollY;
				scrollTo(0, Math.max(0, y - innerHeight + 120));
				const r = b.getBoundingClientRect();
				return { text: b.textContent.trim().slice(0, 40), bottom: r.bottom, innerHeight };
			})()`);
			const until = async (ok, seconds = 10) => {
				for (let i = 0; i < seconds * 4; i++) {
					if (await ok().catch(() => false)) return true;
					await wait(250);
				}
				return false;
			};

			// A film's Add to library menu, opened near the bottom of the screen.
			await page.nav(`${base}/title/tmdb/movie%3A1311031`);
			await until(() => page.eval(`document.readyState === 'complete' && Boolean(document.querySelector('details.library-menu summary'))`));
			await wait(900);
			const titleButton = await nearBottom(`document.querySelector('details.library-menu summary')`);
			await page.eval(`document.querySelector('details.library-menu summary').click()`);
			await wait(350);
			const titleMenu = await measure('.library-menu .choices');
			check('a title status menu fits on screen', Boolean(titleMenu?.on && titleMenu.items.length >= 5 && titleMenu.items.every((one) => one.on && one.hit)), { titleButton, titleMenu });
			await page.eval(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
			await wait(250);
			check('and closes on a tap outside', await page.eval(`!document.querySelector('details.library-menu')?.open`));

			// The Add page's status menu on its last result.
			await page.nav(`${base}/entry/new?q=dune`);
			await until(() => page.eval(`document.readyState === 'complete' && document.querySelectorAll('.card .card-btn.add').length > 0`), 12);
			await wait(800);
			const addButton = await nearBottom(`[...document.querySelectorAll('.card .card-btn.add')].at(-1)`);
			await page.eval(`[...document.querySelectorAll('.card .card-btn.add')].at(-1)?.click()`);
			await wait(350);
			const addMenu = await measure('.add-menu');
			check('the Add page status menu fits on screen', Boolean(addMenu?.on && addMenu.items.length >= 4 && addMenu.items.every((one) => one.on && one.hit)), { addButton, addMenu });

			// MultiSelect menus near the bottom and left edge.
			await page.nav(`${base}/settings/personalization`);
			await until(() => page.eval(`document.readyState === 'complete' && Boolean([...document.querySelectorAll('button.dropdown-trigger')].find((b) => /shown/.test(b.textContent)))`));
			await wait(700);
			await nearBottom(`[...document.querySelectorAll('button.dropdown-trigger')].find((b) => /shown/.test(b.textContent))`);
			await page.eval(`[...document.querySelectorAll('button.dropdown-trigger')].find((b) => /shown/.test(b.textContent)).click()`);
			await wait(350);
			const multi = await measure('.multi .list', 'label');
			check('a multi-select menu fits on screen', Boolean(multi?.on && multi.items.length > 0 && multi.items.every((one) => one.on)), multi);

			// Browse's filter is a bottom sheet on a phone, even with plenty of genres.
			await page.nav(`${base}/browse?cat=comics`);
			await until(() => page.eval(`document.readyState === 'complete' && Boolean([...document.querySelectorAll('button.dropdown-trigger')].find((b) => /^Filter$/.test(b.textContent.trim())))`));
			await wait(700);
			await page.eval(`[...document.querySelectorAll('button.dropdown-trigger')].find((b) => /^Filter$/.test(b.textContent.trim())).click()`);
			await wait(500);
			const browse = await measure('.browse-filter-panel');
			check('Browse filters fit on screen as a sheet', Boolean(browse?.on && browse.fixed === 'fixed' && browse.r.height > 100 && browse.r.bottom <= 844), browse);
			await page.eval(`document.querySelector('.browse-filter-backdrop')?.click()`);
			await wait(250);
			check('and its backdrop closes it', await page.eval(`!document.querySelector('.browse-filter-panel')`));

			// The library's tag filter.
			await page.nav(`${base}/?library=1`);
			await until(() => page.eval(`document.readyState === 'complete' && Boolean([...document.querySelectorAll('button.dropdown-trigger')].find((b) => /^Filter$/.test(b.textContent.trim())))`), 12);
			await wait(700);
			await page.eval(`[...document.querySelectorAll('button.dropdown-trigger')].find((b) => /^Filter$/.test(b.textContent.trim())).click()`);
			await wait(500);
			const tags = await measure('.wrap .panel');
			check('the library filter fits on screen as a sheet', Boolean(tags?.on && tags.fixed === 'fixed' && tags.r.height > 80 && tags.r.bottom <= 844), tags);

			// The player's Sources menu, over the phone's sideways-scrolling top bar.
			await page.nav(`${base}/watch?${new URLSearchParams({ title: 'Phone UI', type: 'movie', year: '2020', auto: '1' })}`);
			const playing = await until(() => page.eval(`Boolean(document.querySelector('.player-bar .file-pick-btn'))`), 15);
			check('the player opens on a phone', playing);
			if (playing) {
				await page.eval(`document.querySelector('.player-bar .file-pick-btn').click()`);
				await wait(400);
				const sources = await measure('.popup-files', '.popup-item');
				check('the player Sources menu fits on screen', Boolean(sources?.on && sources.items.some((one) => /1080p/.test(one.text) && one.on && one.hit)), sources);
				await page.eval(`document.querySelector('.player-bar .file-pick-btn').click()`);
				await wait(200);
				await page.eval(`[...document.querySelectorAll('.ctrl-btn')].find((b) => b.title === 'Settings')?.click()`);
				await wait(350);
				const settings = await measure('.popup-settings', '.popup-item');
				check('the player Settings menu fits on screen', Boolean(settings?.on && settings.r.width >= 300 && settings.items.length > 0 && settings.items.some((one) => one.on && one.hit)), settings);
			}
			// Inside the iPhone app, the YouTube page offers the app's own YouTube instead of the old
			// "Not on the iPhone yet" notice.
			await page.nav(`${base}/youtube`);
			await wait(700);
			const youtube = await page.eval(`({ text: document.querySelector('.middle')?.textContent.replace(/\\s+/g, ' ').trim().slice(0, 180), open: Boolean(document.querySelector('.middle .open')) })`);
			check('the YouTube page inside the iPhone app opens the app YouTube', Boolean(youtube.open && !/Not on the iPhone yet/.test(youtube.text)), youtube);

			// The printable list scrolls sideways as a readable table on a phone instead of squeezing six columns in.
			await page.nav(`${base}/export`);
			let sheet = null;
			for (let i = 0; i < 20; i++) {
				await wait(i ? 150 : 700);
				sheet = await page.eval(`(() => { const s = document.querySelector('.sheet section'); const t = s?.querySelector('table'); return s && t ? { sectionOverflow: getComputedStyle(s).overflowX, tableWidth: t.getBoundingClientRect().width, sectionWidth: s.clientWidth } : null; })()`);
				if (sheet && /auto|scroll/.test(sheet.sectionOverflow) && sheet.tableWidth > sheet.sectionWidth) break;
			}
			check('the printable list is a readable, sideways-scrolling table on a phone', Boolean(sheet && /auto|scroll/.test(sheet.sectionOverflow) && sheet.tableWidth > sheet.sectionWidth), sheet);

			check('no errors on the pages', !page.problems.length, page.problems.slice(0, 4));
		}
	});
} finally {
	madeUp.close();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
