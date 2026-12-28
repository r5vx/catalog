/**
 * A video that gets stuck: what the player tries by itself, and what's sent as a problem report. Never too early
 * (a fresh link gets its chance first), never when nobody is waiting (paused, screen off), and always in the end.
 *
 *   node scripts/dev/stuck-video-test.mjs <library copy> <scratch folder>
 *
 * The real player in a hidden browser, on a film that doesn't exist (made-up-show.mjs), so nothing goes out. The waits
 * are the player's own, so its four parts run side by side, each with a browser of its own (a minute and a bit); a
 * word at the end runs one of them.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { madeUpShow } from './made-up-show.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, scratch] = process.argv.slice(2, 4).map((path) => resolve(path));
const PARTS = ['silent', 'fresh', 'waiting', 'ready'];
const part = process.argv[4];
if (!from || !scratch || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
if (!part) {
	const port = Number(process.env.CATALOG_TEST_PORT) || 5297, edgePort = Number(process.env.CATALOG_TEST_EDGE_PORT) || 9444;
	const codes = await Promise.all(PARTS.map((one, i) => new Promise((done) => {
		// (Well clear of all-tests' own edge block 9600+at and meeting block 8900+at.)
		const env = { ...process.env, CATALOG_TEST_PORT: String(port + 4000 + i * 10), CATALOG_TEST_EDGE_PORT: String(edgePort + 2000 + i * 10) };
		spawn(process.execPath, [fileURLToPath(import.meta.url), from, join(scratch, one), one], { stdio: 'inherit', env }).on('exit', done);
	})));
	process.exit(codes.some((code) => code !== 0) ? 1 : 0);
}
mkdirSync(scratch, { recursive: true });
const library = join(scratch, 'library.db');
copyFileSync(from, library);
{
	const db = new DatabaseSync(library, { timeout: 5000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febboxMore%' OR key IN ('ownerSessionHash', 'inventoryOn'); DELETE FROM watch_progress WHERE title LIKE 'Stuck Film%'");
	db.close();
}

let bad = 0;
const check = (what, ok, got) => {
	if (!ok) bad++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || got === undefined ? '' : ` · ${JSON.stringify(got).slice(0, 700)}`}`);
};

const reports = [];
/** When a fresh link was asked for. */
let links = [];
const file = { fid: 901, quality: '1080p', size: '1 GB', name: 'Stuck.Film.2020.1080p.mkv' };
const madeUp = await madeUpShow({
	work: scratch,
	answers: {
		'/api/online/report': (_query, body) => (reports.push(body), { ok: true }),
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 1, type: 'movie', shareKey: 'stuck-share', streamUrl: madeUp.link('one', 'first'), fid: file.fid, hasToken: true, febboxAccount: 'test',
			files: [file], lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: null, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': () => ({ anime: false, original: 'en' }),
		'/api/watch/stream': (query) => {
			if (query.get('refresh') === '1') links.push(Date.now());
			return { url: madeUp.link('one', `fresh-${links.length}`) };
		},
		'/api/watch/sharpness': () => ({})
	}
});
const stuck = () => reports.filter((one) => one.details?.error === 'Stuck loading');

await offlineRun({
	library,
	work: scratch,
	async test(page, base) {
		await page.size(1400, 860);
		await madeUp.into(page);
		const video = `[...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'))`;
		const at = () => page.eval(`${video}?.currentTime ?? -1`);
		const events = () => stuck().at(-1)?.details.events ?? [];
		let number = 0;
		/** A film of its own each time, playing, with only its first 8 to 12 seconds there when \`cut\`. */
		const start = async (cut = false) => {
			await page.nav('about:blank');
			await wait(300);
			reports.length = 0;
			links = [];
			madeUp.hold(cut ? (url) => /_(\d+)\.ts$/.test(url.pathname) && Number(url.pathname.match(/_(\d+)\.ts$/)[1]) >= 2 : null);
			await page.nav(`${base}/watch?${new URLSearchParams({ title: `Stuck Film ${++number}`, type: 'movie', year: '2020', auto: '1' })}`);
			return madeUp.playing(page, 1, { quiet: true });
		};
		const until = async (test, seconds) => {
			for (let i = 0; i < seconds * 2; i++) {
				if (await test()) return true;
				await wait(500);
			}
			return false;
		};

		let seen;
		const still = async () => { const one = await at(); await wait(1200); return Math.abs((await at()) - one) < 0.05; };

		/* ---- the pieces stop coming (Bleach on 7Movies, #345) */
		if (part === 'silent') {
		seen = await start(true);
		check('the film starts', seen?.at > 0.5, seen);
		await until(still, 30);
		const stoppedAt = Date.now();
		await until(() => stuck().length, 70);
		const took = Math.round((Date.now() - stoppedAt) / 1000);
		check('pieces that never come: reported', stuck().length === 1, { took, reports: reports.map((one) => one.details.error) });
		check('not before a fresh link was tried, and given its ten seconds', links.length > 0 && Date.now() - links[0] > 9000, { links: links.map((one) => one - stoppedAt), took });
		check('within a minute', took <= 60, took);
		check('it says for how long, what it waited for and what was tried', stuck()[0]?.details.stuckSeconds >= 20 && events().some((one) => /restarted|fresh link|stepped/.test(one)), stuck()[0]?.details);
		}

		/* ---- a fresh link is all it needs */
		if (part === 'fresh') {
		seen = await start(true);
		await until(still, 30);
		await until(() => links.length, 40);
		madeUp.hold();
		check('a fresh link that works plays on', await until(async () => (await at()) > 14, 40), await at());
		await wait(4000);
		check('and nothing is reported', !stuck().length, reports);
		}

		/* ---- the TV pauses it, or its screen is off (Get Out, #339) */
		if (part === 'waiting') {
		seen = await start();
		await page.eval(`${video}.pause()`);
		await wait(50_000);
		check('stopped by the system for 50 s: nothing is reported', !stuck().length, reports);
		await page.eval(`(Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }), ${video}.play().then(() => (${video}.playbackRate = 0)))`);
		await wait(50_000);
		check('screen off for 50 s: nothing is reported', !stuck().length, reports);
		}

		/* ---- everything loaded, and it doesn't move (a Fire TV's player, #325 and #327) */
		if (part === 'ready') {
		seen = await start();
		await wait(3000);
		// (A speed of 0 is the same to the player: ready, not paused, the clock still. Building the decoder again puts it back.)
		await page.eval(`(${video}.defaultPlaybackRate = 1, ${video}.playbackRate = 0)`);
		const froze = await at();
		check('ready but not moving: it gets itself going', await until(async () => (await at()) > froze + 2, 40), { froze, now: await at() });
		check('without a report', !stuck().length, reports);
		}
		check('no errors on the page', !page.problems.length, page.problems.slice(0, 3));
	}
});
madeUp.close();
console.log(`${part}: ${bad ? `${bad} failed` : 'all passed'}`);
process.exit(bad ? 1 : 0);
