/**
 * Catalog Wrapped (src/routes/wrapped) on a library copy, the internet cut off (offline-run.mjs).
 *
 *   node scripts/dev/wrapped-test.mjs <a library copy> <scratch folder> [2026]
 *
 * Makes its own copy of that one, with two made-up people in it: Ann, who watched a few things, and
 * Ben, who watched nothing. Pictures of every slide go into the scratch folder.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, scratch, asked] = process.argv.slice(2);
const now = new Date();
// (This year from December; the one just finished from January, as src/lib/wrapped.ts wrappedYears.)
const year = Number(asked ?? (now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1));
const work = resolve(scratch, 'wrapped');
const library = join(work, 'library.db');
mkdirSync(work, { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
const source = new DatabaseSync(resolve(from));
source.exec(`VACUUM INTO '${library.replaceAll("'", "''")}'`);
source.close();

const db = new DatabaseSync(library, { timeout: 10_000 });
// Nobody's account, no one's language: English on a computer with no meeting point.
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key = 'wrappedHidden'; DELETE FROM watch_order_cache WHERE key LIKE 'language-prefs|%'; DELETE FROM profiles WHERE id IN (901, 902)");
db.exec("INSERT INTO profiles (id, name, color) VALUES (901, 'Ann', '#5b8def'), (902, 'Ben', '#f2a541')");
const title = db.prepare("INSERT INTO profile_titles (profile, source, source_id, title, year, category, status, updated_at) VALUES (901, 'tmdb', ?, ?, ?, ?, 'completed', ?)");
title.run('movie:808', 'Shrek', 2001, 'movies', `${year}-11-08 02:00:00`);
title.run('movie:101299', 'The Hunger Games: Catching Fire', 2013, 'movies', `${year}-11-02 03:10:00`);
title.run('tv:87108', 'Chernobyl', 2019, 'tv', `${year}-12-01 05:00:00`);
const place = db.prepare(`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, updated_at, tmdb_id, release_year) VALUES (901, 'Chernobyl', 'tv', 1, ?, 3900, 3960, ?, 87108, '2019')`);
// Three episodes on one day (a binge), across three different days (kept coming back).
const when = [`${year}-11-20 12:10:00`, `${year}-11-21 12:10:00`, `${year}-11-21 13:10:00`, `${year}-11-21 14:10:00`, `${year}-11-25 12:10:00`];
for (let e = 1; e <= 5; e++) place.run(e, when[e - 1]);
db.close();

let passed = 0;
let failed = 0;
const check = (what, good, extra = '') => {
	good ? passed++ : failed++;
	console.log(good ? 'PASS' : 'FAIL', what, good ? '' : extra);
};

await offlineRun({
	library,
	work,
	async test(page, base) {
		const at = () => page.eval(`document.querySelector('.slide:last-of-type')?.className.match(/is-(\\w+)/)?.[1]`);
		const there = async (selector) => {
			for (let i = 0; i < 100; i++) {
				if (await page.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`).catch(() => false)) return true;
				await wait(100);
			}
			return false;
		};
		const press = async (key, times = 1) => {
			for (let i = 0; i < times; i++) {
				await page.key(key);
				await wait(120);
			}
			await wait(500);
		};

		// Every slide, at computer, phone and TV size.
		for (const [name, width, height, phone] of [['computer', 1600, 900, false], ['phone', 390, 844, true], ['tv', 960, 540, false]]) {
			await page.size(width, height, phone);
			await page.nav(`${base}/wrapped?year=${year}`);
			check(`${name}: opens`, await there('.wrapped .slide'));
			await wait(4500);
			await page.key(' ');
			const slides = await page.eval(`document.querySelectorAll('.bars span').length`);
			const off = [];
			for (let i = 0; i < slides; i++) {
				const which = await at();
				await wait(2600);
				await page.shot(join(work, `${name}-${String(i + 1).padStart(2, '0')}-${which}.png`));
				const out = await page.eval(`[...document.querySelectorAll('.slide .words *, .slide .rows .huge')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && !el.closest('.strip, .wall') && (b.left < -2 || b.right > innerWidth + 2 || b.top < -2 || b.bottom > innerHeight + 2); }).length`);
				if (out) off.push(which);
				await press('ArrowRight');
			}
			check(`${name}: nothing runs off the screen`, !off.length, off.join(', '));
		}
		await page.size(1600, 900);

		// From Home and back, by itself and by hand.
		await page.nav(`${base}/new`);
		// (December 1 to January 15, and not before FIRST_WRAPPED_YEAR in src/lib/wrapped.ts.)
		const now = new Date();
		const offered = now.getMonth() === 11 ? now.getFullYear() : now.getMonth() === 0 && now.getDate() <= 15 ? now.getFullYear() - 1 : 0;
		check('Home offers it only in its weeks, from 2027', (await there('.wrapped-card a')) === Boolean(offered && offered >= 2027));
		await page.nav(`${base}/wrapped?year=${year}`);
		await there('.wrapped .slide');
		await wait(8500);
		check('moves on by itself', (await at()) === 'time', await at());
		await page.click(1200, 600);
		for (let i = 0; i < 20 && (await at()) !== 'count'; i++) await wait(100);
		check('a click goes on', (await at()) === 'count', await at());
		await page.click(200, 600);
		for (let i = 0; i < 20 && (await at()) !== 'time'; i++) await wait(100);
		check('a click on the left goes back', (await at()) === 'time', await at());
		await page.drag(900, 900, 500, 900);
		await wait(400);
		check('holding pauses and stays', (await at()) === 'time', await at());
		await page.drag(900, 700, 500);
		await wait(500);
		check('a swipe goes on', (await at()) === 'count', await at());
		for (let i = 0; i < 24 && (await at()) !== 'end'; i++) await press('ArrowRight');
		await wait(2500);
		check('ends on the summary', (await at()) === 'end', await at());
		// (toDataURL throws when a picture from another site locked the canvas.)
		check('the summary can be saved', await page.eval(`document.querySelector('canvas.card').toDataURL('image/png').length > 100000`));

		// Minutes are counted while something plays, not while it stands still.
		const say = (seconds) => page.eval(`fetch('/api/watch/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'A test of minutes', type: 'movie', currentTime: ${seconds}, duration: 3000 }) }).then((r) => r.ok)`);
		await say(10);
		await wait(2000);
		await say(12);
		await wait(1500);
		await say(12);
		const kept = new DatabaseSync(library, { readOnly: true, timeout: 10_000 });
		const rows = kept.prepare("SELECT seconds FROM watch_days WHERE title = 'A test of minutes'").all();
		kept.close();
		check('minutes watched are counted', rows.length === 1 && rows[0].seconds > 1.8 && rows[0].seconds < 3, JSON.stringify(rows));

		// Another profile's own, as a phone sees it, and one with too little.
		await page.headers({ 'x-forwarded-for': '192.168.1.77' });
		for (const [id, name, text] of [[901, 'Ann', 'Ann'], [902, 'Ben', 'Not enough watched yet.']]) {
			await page.cookie('catalog_profile', String(id), base);
			await page.nav(`${base}/wrapped?year=${year}`);
			await there('.wrapped');
			await wait(3500);
			const shown = await page.eval(`document.querySelector('.wrapped').innerText`);
			check(`${name}: ${text === name ? 'their own' : 'too little to show'}`, shown.includes(text), shown.slice(0, 80));
		}
		// Ann's whole evening (three episodes, back to back) and three-day return show on their own slides.
		await page.cookie('catalog_profile', '901', base);
		await page.nav(`${base}/wrapped?year=${year}`);
		await there('.wrapped .slide');
		for (let i = 0; i < 20 && (await at()) !== 'session'; i++) await press('ArrowRight');
		const sitting = await page.eval(`({ text: document.querySelector('.slide.is-session')?.innerText ?? '', year: document.querySelector('.year-tag')?.innerText ?? '' })`);
		check('Ann: a longest-sitting slide, clearly for the year', (await at()) === 'session' && /Chernobyl/.test(sitting.text) && sitting.year === `${year} Wrapped`, sitting);
		for (let i = 0; i < 20 && (await at()) !== 'comfort'; i++) await press('ArrowRight');
		check('Ann: a kept-coming-back slide', (await at()) === 'comfort' && /Chernobyl/.test(await page.eval(`document.querySelector('.slide.is-comfort')?.innerText ?? ''`)), await at());
		for (let i = 0; i < 20 && (await at()) !== 'persona'; i++) await press('ArrowRight');
		check('Ann: a viewing personality slide', (await at()) === 'persona' && (await page.eval(`document.querySelectorAll('.slide.is-persona .persona li').length`)) === 3, await at());
		check('no errors on any page', !page.problems.length, page.problems.slice(0, 2).join(' | '));
	}
});
console.log(`\n${passed} passed, ${failed} failed. Pictures: ${work}`);
process.exit(failed ? 1 : 0);
