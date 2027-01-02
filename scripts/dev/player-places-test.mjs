/**
 * The player everywhere it plays: opened from a link and from another page, kept loaded while you look at another
 * page, gone on to the next episode by itself, in the computer's mini player, on a phone and on a TV. (Its code only
 * comes with /watch: src/routes/watch/+page.ts.)
 *
 *   node scripts/dev/player-places-test.mjs <library copy> <scratch folder>
 *
 * In a hidden browser, on a show that doesn't exist (made-up-show.mjs): nothing goes out.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { madeUpShow } from './made-up-show.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
mkdirSync(work, { recursive: true });
const library = join(work, 'library.db');
copyFileSync(from, library);
{
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febboxMore%' OR key IN ('ownerSessionHash', 'inventoryOn')");
	db.exec("DELETE FROM watch_progress WHERE title = 'Many Places'");
	db.close();
}

let bad = 0;
const check = (what, ok, got) => {
	if (!ok) bad++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || got === undefined ? '' : ` · ${JSON.stringify(got).slice(0, 300)}`}`);
};

const file = (episode) => ({ fid: 500 + episode, quality: '1080p', size: '1.2 GB', name: `Many.Places.S01E0${episode}.1080p.mkv` });
const madeUp = await madeUpShow({
	work,
	answers: {
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 1, type: 'tv', shareKey: 'mp-share', streamUrl: '', fid: 501, hasToken: true, febboxAccount: 'test',
			episodes: { episodes: [1, 2, 3].map((episode) => ({ season: 1, episode, available: true, name: `Part ${episode}`, files: [file(episode)] })), seasons: [1] },
			lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: { season: 1, episode: Number(query.get('resume_e')) || 1 }, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': () => ({ anime: false, original: 'en' }),
		'/api/watch/stream': (query) => ({ url: madeUp.link('dual', query.get('fid')) }),
		'/api/watch/sharpness': () => ({})
	}
});

const WATCH = `/watch?${new URLSearchParams({ title: 'Many Places', type: 'tv', year: '2004', auto: '1', resume_s: '1', resume_e: '1' })}`;
const TV = 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1.0';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';

await offlineRun({
	library,
	work,
	async test(page, base) {
		await madeUp.into(page);
		await page.size(1400, 860);
		const plays = (now) => now?.at > 0.5 && now.title.includes('E1') && !now.problem;
		/** The video that's showing, and whether it's still the one marked before. */
		const video = () => page.eval(`(() => {
			const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'));
			return v ? { at: v.currentTime, paused: v.paused, same: v.dataset.mark === 'mine', away: Boolean(v.closest('.kept-player.away')) } : null;
		})()`);
		const until = async (what, ms = 6000) => {
			for (let i = 0; i < ms / 100; i++) {
				if (await page.eval(what).catch(() => false)) return true;
				await wait(100);
			}
			return false;
		};
		/** Follows a link inside Catalog, as a click on it does (no page load). */
		const follow = (address) => page.eval(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(address)}; document.querySelector('.app').append(a); a.click(); a.remove(); })()`);

		// The player's code isn't on the page yet: it comes with the click.
		await page.nav(`${base}/people`);
		await until(`document.readyState === 'complete' && Boolean(document.querySelector('.app'))`);
		await wait(400);
		await follow(WATCH);
		let now = await madeUp.playing(page, 1);
		check('from another page: plays', plays(now), now);
		check('episodes sidebar starts closed, with an Episodes button', await page.eval(`!document.querySelector('.sidebar') && document.querySelector('.episodes-btn')?.textContent.trim() === 'Episodes'`));
		await page.eval(`document.querySelector('.episodes-btn').click()`);
		check('Episodes button opens the sidebar', (await until(`Boolean(document.querySelector('.sidebar .ep-btn'))`)) && (await page.eval(`document.querySelector('.episodes-btn')?.textContent.trim() === 'Hide episodes'`)));

		await page.eval(`(() => { const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby')); v.dataset.mark = 'mine'; v.currentTime = 40; })()`);
		await wait(900);
		await follow('/people');
		const shown = await until(`Boolean(document.querySelector('.now .name')?.textContent.includes('Many Places'))`);
		let kept = await video();
		check('another page opened: the player is kept there, paused and out of sight', shown && kept?.same && kept.paused && kept.away, { shown, kept });
		const left = kept?.at ?? 0;
		await wait(1200);
		await page.eval(`document.querySelector('.now .back').click()`);
		await until(`location.pathname === '/watch'`);
		await wait(900);
		kept = await video();
		check('Now playing goes back to it, at the same spot and playing on', kept?.same && !kept.paused && !kept.away && kept.at >= left && kept.at < left + 5, { left, kept });

		await follow('/people');
		await until(`Boolean(document.querySelector('.now .close'))`);
		await page.eval(`document.querySelector('.now .close').click()`);
		check('closed there: the player is gone', await until(`!document.querySelector('.kept-player video') && !document.querySelector('.now')`));
		await follow(WATCH);
		now = await madeUp.playing(page, 1);
		kept = await video();
		check('opened again: a new player, where the old one stopped', plays(now) && !kept?.same && now.at > 35, { now, kept });

		// The next episode has started by itself: that's what's playing from then on, wherever you come back from.
		const marked = `[...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'))`;
		await page.eval(`localStorage.setItem('catalog-autoplay', '1')`);
		await page.nav(`${base}${WATCH}&over=1`);
		now = await madeUp.playing(page, 1);
		check('“Start over”: from the beginning, and only this once', plays(now) && now.at < 20 && !(await page.eval('location.search')).includes('over'), { now, address: await page.eval('location.search') });
		await page.eval(`${marked}.currentTime = 98`);
		now = await madeUp.playing(page, 2);
		check('at the end the next episode plays', now?.title.includes('E2') && now.at > 0.5 && now.at < 20, now);
		check('and the address says so', (await page.eval('location.search')).includes('resume_e=2'), await page.eval('location.search'));
		await page.eval(`${marked}.dataset.mark = 'mine'`);
		await follow('/people');
		check('Now playing says so too', await until(`Boolean(document.querySelector('.now')?.textContent.includes('S1 E2'))`), await page.eval(`document.querySelector('.now')?.textContent`));
		await page.eval('history.back()');
		await until(`location.pathname === '/watch'`);
		await wait(900);
		kept = await video();
		check('Back: the same player, on that episode', kept?.same && !kept.away && !kept.paused, kept);
		await follow('/people');
		await until(`Boolean(document.querySelector('.now .back'))`);
		await page.eval(`document.querySelector('.now .back').click()`);
		await until(`location.pathname === '/watch'`);
		await wait(900);
		kept = await video();
		check('and so does Now playing', kept?.same && !kept.away && !kept.paused, kept);
		await page.eval('location.reload()');
		await wait(1500);
		now = await madeUp.playing(page, 2);
		check('the page opened again: still that episode', now?.title.includes('E2') && now.at > 0.5 && !now.problem, now);
		check('and the episodes sidebar is closed again', await page.eval(`!document.querySelector('.sidebar') && document.querySelector('.episodes-btn')?.textContent.trim() === 'Episodes'`));
		await page.eval(`${marked}.pause()`);
		await wait(300);
		await page.eval(`document.querySelector('.episodes-btn').click()`);
		await until(`Boolean(document.querySelector('.sidebar .ep-btn'))`);
		await page.eval(`[...document.querySelectorAll('.ep-btn')].find((one) => one.querySelector('.ep-num')?.textContent.trim() === 'E1').click()`);
		now = await madeUp.playing(page, 1);
		await wait(1500);
		check('the finished one picked again, with this one paused: plays from its start', plays(now) && now.at < 20 && (await page.eval('location.search')).includes('resume_e=1'), now);

		// The speed picked stays on in the next episode, where the video element itself goes back to normal.
		const chip = (words) => page.eval(`[...document.querySelectorAll('.speed-chip')].find((one) => one.textContent.trim() === '${words}').click()`);
		const speed = () => page.eval(`${marked}.playbackRate`);
		await page.eval(`document.querySelector('.ctrl-btn[title^="Settings"]').click()`);
		await until(`Boolean(document.querySelector('.speed-chip'))`);
		await chip('2×');
		await wait(200);
		check('twice the speed', (await speed()) === 2, await speed());
		await page.eval(`${marked}.currentTime = 97`);
		now = await madeUp.playing(page, 2);
		check('and the next episode plays at it too', now?.title.includes('E2') && (await speed()) === 2, { now, speed: await speed() });
		if (!(await page.eval(`Boolean(document.querySelector('.speed-chip'))`))) await page.eval(`document.querySelector('.ctrl-btn[title^="Settings"]').click()`);
		await until(`Boolean(document.querySelector('.speed-chip'))`);
		check('as its menu says', (await page.eval(`document.querySelector('.speed-chip.active')?.textContent.trim()`)) === '2×');
		await chip('Normal');
		await wait(200);
		check('and back to normal', (await speed()) === 1, await speed());

		// Escape closes whichever menu is open; the volume slider, once let go, leaves the keys to the player.
		const pressed = async (key) => {
			await page.key(key);
			await wait(250);
		};
		await pressed('Escape');
		check('Escape closes the settings', !(await page.eval(`Boolean(document.querySelector('.speed-chip'))`)));
		await page.eval(`document.querySelector('.file-pick-btn').click()`);
		await until(`Boolean(document.querySelector('.popup-files'))`);
		await pressed('Escape');
		check('and the sources', !(await page.eval(`Boolean(document.querySelector('.popup-files'))`)));
		const spot = (selector) => page.eval(`(() => { const box = document.querySelector('${selector}').getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; })()`);
		await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (await spot('.vol-group'))[0], y: (await spot('.vol-group'))[1] });
		await wait(500);
		await page.click(...(await spot('.vol-slider input')));
		await wait(200);
		const loud = await page.eval(`Number(document.querySelector('.vol-slider input').value)`);
		const before = (await video())?.paused;
		await pressed('k');
		check('after the volume slider K still pauses', loud > 0 && (await video())?.paused === !before, { loud, before, now: await video() });
		await pressed('k');

		// The mini player's window: this page with mini=1 (electron/miniPlayer.cjs), over to it at 40 seconds.
		await page.size(480, 270);
		await page.nav(`${base}${WATCH}&mini=1&fid=501&place=40&rate=1.5`);
		now = await madeUp.playing(page, 1, { quiet: true });
		check('in the mini player’s window: plays from the same spot', now?.at >= 39.5 && now.at < 60 && !now.problem, now);
		check('and at the same speed', (await speed()) === 1.5, await speed());
		check('and shows its small set of buttons', await until(`Boolean(document.querySelector('.mini'))`));

		await page.send('Emulation.setUserAgentOverride', { userAgent: PHONE });
		await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
		await page.size(390, 844, true);
		await page.nav(`${base}${WATCH}`);
		now = await madeUp.playing(page, 1);
		check('on a phone: plays', plays(now), now);
		check('and nothing is wider than its screen', await page.eval('document.documentElement.scrollWidth <= innerWidth'), await page.eval('document.documentElement.scrollWidth'));
		for (const width of [320, 360, 390, 430]) {
			await page.size(width, 844, true);
			await wait(300);
			const buttons = await page.eval(`[...document.querySelectorAll('.ctrl-row .ctrl-btn')].filter((one) => one.offsetWidth).map((one) => { const box = one.getBoundingClientRect(); return [one.title, Math.round(box.left), Math.round(box.right), Math.round(box.top + box.height / 2)]; })`);
			check(`every button is on a screen ${width} wide, on one line`, buttons.length === 9 && buttons.every(([, left, right, middle]) => left >= 0 && right <= width && Math.abs(middle - buttons[0][3]) < 3), buttons);
		}
		await page.size(390, 844, true);

		// The full screen button turns the phone sideways, and leaving it gives the screen back. (Pretend full screen and a
		// pretend lock that says no outside it, as Chrome does in a tab: a hidden browser has neither.)
		await page.eval(`(() => {
			window.turns = [];
			let full = null;
			const now = (what) => { full = what; document.dispatchEvent(new Event('fullscreenchange')); };
			Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
			Element.prototype.requestFullscreen = async function () { now(this); };
			document.exitFullscreen = async () => now(null);
			screen.orientation.lock = async (way) => {
				turns.push(document.fullscreenElement ? way : 'refused');
				if (!document.fullscreenElement) throw new DOMException('Only in full screen', 'SecurityError');
			};
			screen.orientation.unlock = () => void turns.push('unlock');
		})()`);
		const fullScreen = () => page.eval(`document.querySelector('.fs-btn').click()`);
		await fullScreen();
		check('the full screen button turns the phone sideways', await until(`Boolean(document.fullscreenElement) && turns.join() === 'landscape'`), await page.eval('turns'));
		await page.eval(`${marked}.currentTime = 98`);
		now = await madeUp.playing(page, 2);
		check('it stays sideways in the next episode', now?.title.includes('E2') && (await page.eval(`Boolean(document.fullscreenElement) && turns.join() === 'landscape'`)), { now, turns: await page.eval('turns') });
		await fullScreen();
		check('and turns back when full screen ends', await until(`!document.fullscreenElement && turns.join() === 'landscape,unlock'`), await page.eval('turns'));

		await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
		await page.send('Emulation.setUserAgentOverride', { userAgent: TV });
		await page.cookie('catalog_profile', '0', base);
		await page.size(960, 540);
		await page.nav(`${base}${WATCH}`);
		now = await madeUp.playing(page, 1, { quiet: true });
		check('on a TV: plays', now?.at > 0.5 && !now.problem, now);
		check('with the TV’s own player', await page.eval(`document.documentElement.classList.contains('tv')`));
		await follow('/tv');
		await until(`location.pathname === '/tv'`);
		check('and isn’t kept when it’s left', await until(`!document.querySelector('.kept-player video')`));
		check('no errors on the pages', !page.problems.length, page.problems.slice(0, 3));
	}
});
madeUp.close();
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
