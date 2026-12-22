/**
 * Filler and recap marks, and "12 episodes left · about 9 h", on a title's page:
 *   node scripts/dev/episode-marks-test.mjs <library copy> <scratch folder>
 * The rules by themselves, then the computer's, a phone's and a TV's page on a build with the internet cut
 * off: Kitsu and Jikan are pretended.
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { offlineRun, wait } from './offline-run.mjs';

registerHooks({ resolve: (name, context, next) => next(/^\.\/\w+$/.test(name) && context.parentURL?.endsWith('.ts') ? `${name}.ts` : name, context) });
const { placeMarks, leftOf, roughly } = await import('../../src/lib/episodeMarks.ts');

const [from, scratch] = process.argv.slice(2);
if (!from || !scratch) throw new Error('Say which library copy, and a scratch folder.');
const work = join(resolve(scratch), 'marks');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const library = join(work, 'library.db');
copyFileSync(from, library);

let passed = 0;
let failed = 0;
const check = (name, ok, got) => {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` · ${JSON.stringify(got).slice(0, 400)}`}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ------------------------------------------------ the rules */

const weekly = (n, first = 1) => Array.from({ length: n }, (_, i) => ({ episode: first + i, airDate: new Date(Date.UTC(2020, 0, 1 + 7 * i)).toISOString().slice(0, 10) }));
const placed = (marks, eps) => [...placeMarks(marks, eps)];
check('counted the same', same(placed([{ at: 2, kind: 'filler', aired: '2020-01-08' }], weekly(5)), [[2, 'filler']]));
check('aired a day earlier elsewhere', same(placed([{ at: 2, kind: 'recap', aired: '2020-01-07' }], weekly(5)), [[2, 'recap']]));
check('one episode apart: goes by the day', same(placed([{ at: 2, kind: 'filler', aired: '2020-01-15' }], weekly(5)), [[3, 'filler']]));
check('a day none of them aired on: not marked', !placed([{ at: 2, kind: 'filler', aired: '2021-06-01' }], weekly(5)).length);
check('no day known: by counting', same(placed([{ at: 4, kind: 'filler', aired: null }], weekly(5)), [[4, 'filler']]));
check('counted outside this season', !placed([{ at: 0, kind: 'filler', aired: null }, { at: 9, kind: 'filler', aired: null }], weekly(5)).length);
check('a season that starts at episode 14', same(placed([{ at: 1, kind: 'filler', aired: null }], weekly(5, 14)), [[14, 'filler']]));

const eps = (n, more = {}) => weekly(n).map((one) => ({ ...one, runtime: 24, progress: 0, ...more }));
const now = Date.UTC(2020, 5, 1);
const two = [{ number: 1, count: 10 }, { number: 2, count: 10 }];
check('from the one it is on to the end', same(leftOf({ season: 1, episode: 8 }, two, new Map([[1, eps(10)], [2, eps(10)]]), now), { episodes: 13, minutes: 312 }));
check('half of one seen', same(leftOf({ season: 2, episode: 10 }, two, new Map([[2, eps(10, { progress: 0.5 })]]), now), { episodes: 1, minutes: 12 }));
check('nothing left', leftOf({ season: 2, episode: 10 }, two, new Map([[2, eps(10, { progress: 0.95 })]]), now) === null);
check('not the ones still to air', leftOf({ season: 1, episode: 1 }, [two[0]], new Map([[1, eps(10)]]), Date.UTC(2020, 0, 17))?.episodes === 3);
check('nor the ones nobody has', leftOf({ season: 1, episode: 1 }, [two[0]], new Map([[1, eps(10, { missing: true })]]), now) === null);
check('seasons between are counted whole', same(leftOf({ season: 1, episode: 10 }, [...two, { number: 3, count: 4 }], new Map([[1, eps(10)], [3, eps(4)]]), now), { episodes: 15, minutes: 360 }));
check('not Specials', leftOf({ season: 1, episode: 10 }, [two[0], { number: 0, count: 50 }], new Map([[1, eps(10)]]), now)?.episodes === 1);
check('lengths nobody knows', same(leftOf({ season: 1, episode: 9 }, [two[0]], new Map([[1, eps(10, { runtime: null })]]), now), { episodes: 2, minutes: null }));
check('not before the last season is known', leftOf({ season: 1, episode: 9 }, two, new Map([[1, eps(10)]]), now) === null);
check('times', same([3, 42, 58, 60, 85, 545, 598, 601, 2000].map(roughly), ['5 min', '40 min', '1 h', '1 h', '1 h 25 min', '9 h 5 min', '10 h', '10 h', '33 h']), [3, 42, 58, 60, 85, 545, 598, 601, 2000].map(roughly));

/* ------------------------------------------------ the pages */

const db = new DatabaseSync(library);
const show = db.prepare(`SELECT e.id, e.title, e.year, e.source_id AS sourceId FROM entries e JOIN categories c ON c.id = e.category_id
	WHERE c.slug = 'anime' AND e.source = 'tmdb' AND e.source_id LIKE 'tv:%' AND e.year < 2024 ORDER BY e.id LIMIT 1`).get();
db.prepare('DELETE FROM watch_progress WHERE title = ?').run(show.title);
db.prepare('DELETE FROM caught_up WHERE title = ?').run(show.title);
db.prepare('DELETE FROM continue_hidden WHERE title = ?').run(show.title);
db.prepare(`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, updated_at) VALUES (0, ?, 'tv', 1, 4, 700, 1400, datetime('now'))`).run(show.title);
db.prepare("UPDATE entries SET status = 'watching' WHERE id = ?").run(show.id);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();
console.log(`(${show.title})`);

const kitsuOne = { id: '1', attributes: { canonicalTitle: show.title, titles: {}, abbreviatedTitles: [], subtype: 'TV', episodeCount: null }, relationships: { mappings: { data: [{ id: 'm' }] } } };
await offlineRun({
	library,
	work,
	port: 5421,
	edgePort: 9571,
	answers: [
		['kitsu.io/api/edge/anime?filter', { data: [kitsuOne], included: [{ id: 'm', attributes: { externalSite: 'myanimelist/anime', externalId: '999' } }] }],
		['kitsu.io/api/edge/anime/1/media-relationships', { data: [] }],
		['api.jikan.moe/v4/anime/999/episodes?page=1', { pagination: { has_next_page: false }, data: [{ mal_id: 1 }, { mal_id: 2, filler: true, recap: false, aired: null }, { mal_id: 3, filler: false, recap: true, aired: null }] }]
	],
	async test(page, base) {
		const until = async (code, most = 60) => {
			for (let i = 0; i < most; i++) {
				if (await page.eval(code).catch(() => false)) return true;
				await wait(150);
			}
			return false;
		};
		const marks = () => page.eval(`[...document.querySelectorAll('.episodes .mark')].map((one) => [one.textContent, one.closest('.ep').querySelector('.name, .ep-name').textContent.split('.')[0]])`);
		for (const [width, height, phone] of [[1440, 1000, false], [390, 844, true]]) {
			await page.size(width, height, phone);
			await page.nav(`${base}/entry/${show.id}`);
			await until(`document.querySelectorAll('.episodes .mark').length > 0 && document.querySelector('.episodes .left')`);
			check(`marked at ${width}`, same(await marks(), [['Filler', '2'], ['Recap', '3']]), await marks());
			const left = await page.eval(`document.querySelector('.episodes .left')?.innerText.replace(/\\s+/g, ' ')`);
			check(`what is left at ${width}`, /^\d+ episodes left about (\d+ h( \d+ min)?|\d+ min)$/.test(left), left);
			console.log(`     ${left}`);
			check(`fits at ${width}`, await page.eval('document.documentElement.scrollWidth <= innerWidth'));
			await page.eval(`document.querySelector('.episodes').scrollIntoView({ block: 'center' })`);
			await wait(500);
			await page.shot(join(work, `marks-${width}.png`));
		}
		await page.size(1920, 1080);
		await page.nav(`${base}/tv/title/tmdb/${encodeURIComponent(show.sourceId)}`);
		await until(`document.querySelectorAll('.episodes .mark').length > 0`);
		check('marked on a TV', same(await marks(), [['Filler', '2'], ['Recap', '3']]), await marks());
		await page.eval(`document.querySelector('.episodes .ep')?.focus()`);
		await wait(700);
		await page.shot(join(work, 'marks-tv.png'));
		check('no errors on any page', !page.problems.length, page.problems);
	}
});
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
