/**
 * The manga reader in a hidden browser, on a made-up site with one manga of 237 chapters (manga-site.mjs): zooming in and
 * out in every layout, its controls in full screen, the list of chapters down to the first, each chapter's own comments,
 * and downloading all of it. After a build:
 *   node scripts/dev/manga-reader-test.mjs <library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2);
if (!from || !work) throw new Error('A library copy and a scratch folder, please');
mkdirSync(work, { recursive: true });
// (A copy of its own: what it reads goes into the library, and the other tests use that one too.)
const library = join(work, 'library.db');
for (const more of ['-wal', '-shm']) rmSync(library + more, { force: true });
copyFileSync(from, library);
let bad = 0;
const check = (what, ok, more = '') => {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  ${JSON.stringify(more)}`}`);
	if (!ok) bad++;
};

await offlineRun({
	library, work, first: join(dirname(fileURLToPath(import.meta.url)), 'manga-site.mjs'),
	async test(page, base) {
		const until = async (code, ms = 15_000) => {
			for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await page.eval(code).catch(() => false)) return true;
			return false;
		};
		const press = (label) => page.eval(`[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(label)}).click()`);
		const open = async (chapter) => {
			await page.nav(`${base}/manga/Test%20Manga?year=2020&source=atsumaru&chapter=c${chapter}`);
			if (!(await until("document.querySelector('.content img')?.complete && document.querySelector('.content img').naturalWidth > 1 && document.querySelector('.zoom-corner')"))) throw new Error('The reader did not open: ' + (await page.eval('location.href + document.body.innerText.slice(0, 300)')));
		};
		await page.size(1600, 900);
		await open(15);

		/* ------------------------------------------------ zoom */
		// (As someone presses: + from 100 to the end, then − down to the end. The page is always that much of its size at 100%.)
		const width = () => page.eval("document.querySelector('.content img').getBoundingClientRect().width");
		const percent = () => page.eval("Number(document.querySelector('.zoom-pct').textContent.replace(/\\D/g, ''))");
		const set = (key, value) => page.eval(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
		for (const mode of ['paged', 'double', 'strip']) for (const fit of ['height', 'width', 'original']) for (const wide of mode === 'double' ? [1600, 2560] : [1600]) {
			await page.size(wide, wide === 1600 ? 900 : 1300);
			await set('catalog-manga-mode', mode);
			await set('catalog-manga-fit', fit);
			await page.eval("localStorage.removeItem('catalog-manga-mode-zoom')");
			await open(15);
			await wait(150);
			const usual = await width();
			const wrong = [];
			for (const [button, end] of [['Zoom in', 500], ['Zoom out', 30]]) {
				for (let n = 0; n < 60 && (await percent()) !== end; n++) {
					await press(button);
					await wait(25);
					const [now, is] = [await percent(), await width()];
					if (Math.abs(is - (usual * now) / 100) > Math.max(4, usual * 0.02 * (now / 100))) wrong.push([now, Math.round(is), Math.round((usual * now) / 100)]);
				}
				if ((await percent()) !== end) wrong.push(['stopped at', await percent()]);
			}
			check(`zoom in ${mode}, fit ${fit}, ${wide} wide: from 30 to 500%`, usual > 100 && !wrong.length, { usual, wrong: wrong.slice(0, 5) });
		}

		/* ------------------------------------------------ full screen */
		await page.size(1600, 900);
		await set('catalog-manga-mode', 'paged');
		await set('catalog-manga-fit', 'height');
		await open(15);
		const seen = (what) => page.eval(`(() => { const el = document.querySelector('${what}'); if (!el) return 'none'; const s = getComputedStyle(el); return s.visibility !== 'hidden' && Number(s.opacity) > 0.3; })()`);
		const move = (x, y) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
		// (A hidden Edge says no to full screen unless it's told otherwise.)
		await page.send('Browser.setPermission', { permission: { name: 'fullscreen', allowWithoutGesture: true }, setting: 'granted', origin: base });
		await press('Toggle fullscreen');
		check('full screen', await until('Boolean(document.fullscreenElement)', 4000));
		await move(500, 400); await move(520, 420);
		await wait(400);
		check('its controls are there when the mouse moves', (await seen('.top-bar')) === true && (await seen('.side-rail')) === true && (await seen('.zoom-corner')) === true, [await seen('.top-bar'), await seen('.side-rail'), await seen('.zoom-corner')]);
		await page.shot(join(work, 'full.png'));
		await wait(3400);
		check('and gone after a moment without it', (await seen('.top-bar')) === false && (await seen('.side-rail')) === false, [await seen('.top-bar'), await seen('.side-rail')]);
		await move(700, 300);
		await wait(400);
		check('and back', (await seen('.side-rail')) === true);
		await press('Reader settings');
		await wait(3200);
		check('they stay while a panel is open', (await seen('.settings-drawer')) === true && (await seen('.side-rail')) === true, [await seen('.settings-drawer'), await seen('.side-rail')]);
		await page.eval("document.querySelector('.settings-drawer .drawer-close').click()");
		for (let n = 0; n < 6; n++) { await page.eval("document.querySelector('.nav-corners .corner-btn:last-child').click()"); await wait(120); }
		check('still in full screen in the next chapter', (await until("/chapter=c16/.test(location.href) && document.querySelector('.zoom-corner')", 8000)) && (await page.eval('Boolean(document.fullscreenElement)')), await page.eval('location.href'));
		await page.eval('document.fullscreenElement && document.exitFullscreen()');

		/* ------------------------------------------------ the list of chapters */
		await open(15);
		await press('Chapters');
		await wait(500);
		const list = await page.eval(`(() => { const ul = document.querySelector('.drawer-list'); const box = document.querySelector('.drawer'); const seen = () => [...ul.querySelectorAll('a')].filter((a) => { const r = a.getBoundingClientRect(), f = box.getBoundingClientRect(); return r.top >= f.top && r.bottom <= f.bottom; }).map((a) => a.textContent.trim());
			const at = seen(); for (const el of [ul, box]) el.scrollTop = el.scrollHeight; return { all: ul.children.length, at, end: seen() }; })()`);
		check('all 237 chapters are listed', list.all === 237, list.all);
		check('it opens at the one being read', list.at.some((one) => /^Chapter 15\b/.test(one)), list.at);
		check('and scrolls down to chapter 1', list.end.at(-1) === 'Chapter 1', list.end);
		await page.eval("document.querySelector('.drawer-close').click()");

		/* ------------------------------------------------ comments */
		const comments = async (chapter) => {
			await open(chapter);
			await press('Chapter comments');
			await until("document.querySelector('.web-feed')");
			return page.eval("[...document.querySelectorAll('.web-feed > .cs-item')].map((li) => li.innerText.replace(/\\s+/g, ' '))");
		};
		const [one, other] = [await comments(15), await comments(16)];
		check('a chapter has its own comments', /About s:c15/.test(one[0]) && /About s:c16/.test(other[0]), { one, other });
		check('with their replies, and none that were only a picture', one.length === 2 && /I think so too/.test(one[0]), one);
		await page.shot(join(work, 'comments.png'));

		/* ------------------------------------------------ all of it */
		await page.nav(`${base}/manga/Test%20Manga?year=2020`);
		check('its page has "Download all"', await until("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Download all')"));
		const folder = join(work, 'all');
		rmSync(folder, { recursive: true, force: true });
		await wait(600);
		await press('Download all');
		await until("document.querySelector('.whole input')?.value");
		await page.shot(join(work, 'download.png'));
		await page.eval(`(() => { const box = document.querySelector('.whole input'); box.value = ${JSON.stringify(folder)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
		await press('Download all 237 chapters');
		check('it says how far it is', await until("/Chapter \\d+ of 237/.test(document.querySelector('.whole')?.innerText)"));
		await until("Number(document.querySelector('.whole progress')?.value) >= 3");
		await press('Stop');
		await until("!document.querySelector('.whole progress')");
		const files = () => { try { return readdirSync(join(folder, 'Test Manga')); } catch { return []; } };
		const some = files().length;
		check('Stop stops it', some >= 3 && some < 237, some);
		await press('Download all 237 chapters');
		check('it goes on, to the end', (await until("/Saved 237 of 237/.test(document.querySelector('.whole')?.innerText)", 60_000)) && files().length === 237, [files().length, await page.eval("document.querySelector('.whole')?.innerText")]);
		check('a file each, named by its chapter', files().includes('Test Manga - Chapter 237.cbz') && files().includes('Test Manga - Chapter 1.cbz'), files().slice(0, 3));
		const finishedPanel = await page.eval(`(() => { const whole = document.querySelector('.whole'); return { text: whole?.innerText ?? '', buttons: [...(whole?.querySelectorAll('button') ?? [])].map((b) => b.textContent.trim()), inputs: whole?.querySelectorAll('input').length ?? 0 }; })()`);
		check('once every chapter is saved, the Download button and choices are gone', /Saved 237 of 237/.test(finishedPanel.text) && !finishedPanel.buttons.some((one) => /Download all|Stop/.test(one)) && finishedPanel.inputs === 0, finishedPanel);
		check('no errors on any page', !page.problems.length, page.problems.slice(0, 3));
	}
});
console.log(bad ? `${bad} failed` : 'The manga reader: all as it should be');
process.exit(bad ? 1 : 0);
