/**
 * Which copy of an episode plays: the language picked for the show, in its sharpest copy, on every episode and
 * after closing and reopening (Bleach, a friend, 2026-12-22: "it says only english is available for this episode").
 *
 *   node scripts/dev/copy-choice-test.mjs <library copy> <scratch folder>
 *
 * The real player in a hidden browser, on a show that doesn't exist (made-up-show.mjs): its copies and how sharp each
 * one is are made up here, so nothing goes out.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { madeUpShow } from './made-up-show.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, scratch] = process.argv.slice(2).map((path) => resolve(path));
if (!from || !scratch || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
mkdirSync(scratch, { recursive: true });
const library = join(scratch, 'library.db');
copyFileSync(from, library);
const TITLE = 'Copy Choice';
/** The same show again, opened on a Catalog in Spanish, with a computer that's slow to answer, and with Showbox's copies first by themselves. */
const SPANISH = 'Copy Choice in Spanish', SLOW = 'Copy Choice Slowly', EARLY = 'Copy Choice Early';
const SHOWS = [TITLE, SPANISH, SLOW, EARLY];
{
	const db = new DatabaseSync(library, { timeout: 5000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febboxMore%' OR key IN ('ownerSessionHash', 'inventoryOn')");
	db.exec("DELETE FROM watch_order_cache WHERE key LIKE '%copy choice%'");
	db.exec("DELETE FROM watch_progress WHERE title LIKE 'Copy Choice%'");
	db.close();
}
/** Where the show is to go on, as the title lookup finds it (likelyCopy.ts lastCopyOf). */
const lastCopyOf = (title) => {
	const db = new DatabaseSync(library, { readOnly: true, timeout: 5000 });
	try {
		return db.prepare("SELECT share_key AS shareKey, fid, season, episode FROM watch_progress WHERE title = ? AND share_key != '' AND fid != 0 ORDER BY updated_at DESC, season DESC, episode DESC LIMIT 1").get(title);
	} finally { db.close(); }
};

let bad = 0;
const check = (what, ok, got) => {
	if (!ok) bad++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || got === undefined ? '' : ` · ${JSON.stringify(got).slice(0, 300)}`}`);
};

/* ------------------------------------------------ the show, and how sharp each copy is (Mbps) */

const other = (source, site, fid) => (show, episode, audio) => ({
	fid: audio === 'English' ? fid - 1 : fid, quality: '1080p', size: '', name: `${source} · ${audio === 'English' ? 'English dub' : `${audio} audio`}`, source, audio,
	shareKey: `${site}:${show}:${episode}:${audio === 'English' ? 'dub' : 'sub'}`,
	// (AnimeSuge's sound is only checked for a show's first and last episode: the rest say so, and count all the same.)
	...(site === 'animesuge' && audio === 'Japanese' && episode === 4 ? { unverifiedAudio: true } : {})
});
const suge = other('AnimeSuge', 'animesuge', -33);
const hianime = other('HiAnime', 'hianime', -6);
const anipm = other('AniPM', 'anipm', -51);
const showbox = (show, episode) => ({ fid: 100 * (show + 1) + episode, quality: '1080p', size: '1.2 GB', name: `Copy.Choice.S01E0${episode}.1080p.dual.mkv` });
const filesOf = (show, episode) => [
	showbox(show, episode), hianime(show, episode, 'Japanese'), hianime(show, episode, 'English'), suge(show, episode, 'Japanese'), suge(show, episode, 'English'), anipm(show, episode, 'English')
];
const RATES = {
	1: { showbox: 1.9, 'animesuge:sub': 5.1, 'hianime:sub': 2.6, 'hianime:dub': 6.4, 'animesuge:dub': 2, 'anipm:dub': 1.6 },
	2: { showbox: 1.9, 'animesuge:sub': 2.1, 'hianime:sub': 4.4, 'hianime:dub': 6.4, 'animesuge:dub': 2, 'anipm:dub': 1.6 },
	3: { showbox: 1.9, 'animesuge:sub': 2.1, 'hianime:sub': 4.4, 'hianime:dub': 2.2, 'animesuge:dub': 5.5, 'anipm:dub': 1.6 },
	4: { showbox: 1.9, 'animesuge:sub': 2.1, 'hianime:sub': 4.4, 'hianime:dub': 2.2, 'animesuge:dub': 5.5, 'anipm:dub': 1.6 }
};
/** By movieCopyKey(): "fid:101", or "animesuge:0:1:sub". */
const rateOf = (key) => {
	const [site, show, episode, sound] = key.split(':');
	return site === 'fid' ? RATES[Number(show) % 100]?.showbox : RATES[episode]?.[`${site}:${sound}`];
};
/** What's been measured so far (a real one is kept in the library). */
const measured = new Set();

const lookedUp = (query) => {
	const title = query.get('title'), show = SHOWS.indexOf(title);
	// Showbox's copies by themselves, while the other sources are still asked.
	const first = title === EARLY && query.get('resume_finish') !== '1';
	const last = lastCopyOf(title);
	const key = last && (last.fid > 0 ? `fid:${last.fid}` : last.shareKey);
	return {
		title, tmdbId: 0, showboxId: 1, type: 'tv', shareKey: 'cc-share', streamUrl: '', fid: 100 * (show + 1) + 1, hasToken: true, febboxAccount: 'test',
		episodes: {
			episodes: [1, 2, 3, 4].map((episode) => ({ season: 1, episode, available: true, name: `Part ${episode}`, files: filesOf(show, episode).filter((file) => !first || !file.source) })),
			seasons: [1], ...(first ? { partial: true, pendingSources: ['Other sources'] } : {})
		},
		lastCopy: last ? { ...last, mbps: measured.has(key) ? rateOf(key) : undefined } : null,
		audioLanguage: title === SPANISH ? 'Spanish' : 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
		posterUrl: '', libraryEntry: null, startAt: { season: 1, episode: Number(query.get('resume_e')) || 1 }, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
	};
};

/* ------------------------------------------------ what the player asks, answered here */

const answers = {
	'/api/watch/resolve': async (query) => {
		if (query.get('resume_finish') === '1') await wait(1500);
		return lookedUp(query);
	},
	'/api/watch/is-anime': async (query) => {
		if (query.get('title') === SLOW) await wait(8000);
		return { anime: true, original: 'ja' };
	},
	'/api/watch/stream': (query) => ({ url: madeUp.link(Number(query.get('fid')) > 0 ? 'dual' : 'one', query.get('share_key')) }),
	'/api/watch/sharpness': async (query, body) => {
		if (body?.measure?.some((one) => one.fid === 100 * (SHOWS.indexOf(SLOW) + 1) + 1)) await wait(12_000);
		const keys = body?.measure ? body.measure.map((one) => one.key) : (query.get('keys') ?? '').split(',').filter((key) => measured.has(key));
		if (body?.measure) for (const key of keys) measured.add(key);
		return Object.fromEntries(keys.filter(rateOf).map((key) => [key, { mbps: rateOf(key), height: 1080, from: 'measured', at: 1 }]));
	}
};
const madeUp = await madeUpShow({ work: scratch, answers });

/* ------------------------------------------------ the evening */

await offlineRun({
	library,
	work: scratch,
	async test(page, base) {
		await page.size(1400, 860);
		await madeUp.into(page);
		const playing = (episode, options) => madeUp.playing(page, episode, options);
		const open = async (episode, title = TITLE) => {
			await page.nav('about:blank');
			await wait(150);
			await page.nav(`${base}/watch?${new URLSearchParams({ title, type: 'tv', year: '2004', auto: '1', ...(episode ? { resume_s: '1', resume_e: String(episode) } : {}) })}`);
			return playing(episode ?? 1);
		};
		const go = async (episode) => {
			if (!(await page.eval(`Boolean(document.querySelector('.sidebar .ep-btn'))`))) await page.eval(`document.querySelector('.episodes-btn').click()`);
			await page.eval(`[...document.querySelectorAll('.ep-btn')].find((b) => b.querySelector('.ep-num')?.textContent.trim() === 'E${episode}')?.click()`);
			return playing(episode);
		};
		/** Picks a copy in the Files menu, as a person does: by its language's list and its source. */
		const pick = async (list, source, episode) => {
			const before = await page.eval(`document.querySelector('.file-pick-btn').textContent.trim()`);
			await page.eval(`document.querySelector('.popup-files') || document.querySelector('.file-pick-btn').click()`);
			await wait(700); // (The menu measures what isn't known yet.)
			const found = await page.eval(`(() => {
				let under = '';
				for (const one of document.querySelector('.popup-files').children) {
					if (one.classList.contains('popup-label')) under = one.textContent.trim();
					else if (under === ${JSON.stringify(list)} && [...one.querySelectorAll('.sub-source-badge')].some((b) => b.textContent.trim() === ${JSON.stringify(source)})) return one.click(), true;
				}
				return [...document.querySelector('.popup-files').children].map((one) => one.textContent.trim());
			})()`);
			if (found !== true) throw new Error(`No ${source} under ${list}: ${JSON.stringify(found)}`);
			const now = await playing(episode, { not: before });
			await wait(600); // (Kept once it has really played.)
			return now;
		};
		const is = (now, source, audio) => now?.copy.includes(source) && now.copy.includes(audio === 'Japanese' ? 'Japanese audio' : 'English dub');
		const noDubNote = (now) => !now?.said.some((one) => /English dub/.test(one));
		const jumpTo = (seconds) => page.eval(`(() => { [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby')).currentTime = ${seconds}; })()`);

		let now = await open(1);
		check('a new anime starts in Japanese, in its sharpest copy', is(now, 'AnimeSuge', 'Japanese'), now);
		check('and doesn’t say only the dub is there', noDubNote(now), now?.said);
		now = await go(2);
		check('the next episode: Japanese again, whichever source is sharpest there', is(now, 'HiAnime', 'Japanese'), now);

		now = await open(1);
		now = await pick('Japanese audio', 'HiAnime', 1);
		now = await pick('Japanese audio', 'AnimeSuge', 1);
		check('the sharpest Japanese copy picked by hand plays', is(now, 'AnimeSuge', 'Japanese'), now);
		now = await open(1);
		check('closed and opened again: the same copy', is(now, 'AnimeSuge', 'Japanese'), now);
		check('without “only the English dub is available”', noDubNote(now), now?.said);
		now = await go(2);
		check('next episode: still the sharpest in Japanese, now HiAnime', is(now, 'HiAnime', 'Japanese'), now);
		now = await open(2);
		check('opened again there: HiAnime in Japanese', is(now, 'HiAnime', 'Japanese'), now);

		now = await pick('English dub', 'HiAnime', 2);
		check('switched to the dub by hand', is(now, 'HiAnime', 'English'), now);
		now = await go(3);
		check('next episode: the dub, in its sharpest copy', is(now, 'AnimeSuge', 'English'), now);
		now = await open(3);
		check('opened again: the dub, no message', is(now, 'AnimeSuge', 'English') && noDubNote(now), now);

		now = await pick('Japanese audio', 'AnimeSuge', 3);
		check('a copy that isn’t the sharpest, picked by hand, plays', is(now, 'AnimeSuge', 'Japanese'), now);
		now = await go(4);
		check('and that source is kept for the next episode', is(now, 'AnimeSuge', 'Japanese'), now);

		madeUp.forgetSound();
		now = await pick('Dual / multi audio', 'Showbox', 4);
		check('Showbox’s copy with both languages plays', /Showbox/.test(now?.copy), now);
		await wait(1200);
		check('in Japanese, the language picked last', madeUp.lastSound() === 'ja', madeUp.lastSound());
		now = await open(4);
		await wait(1200);
		check('opened again: Showbox, still in Japanese', /Showbox/.test(now?.copy) && madeUp.lastSound() === 'ja', { now, sound: madeUp.lastSound() });

		// Left in the closing credits: the next episode is noted with the copy it will play on, and opens on it.
		now = await open(1);
		now = await pick('Japanese audio', 'AnimeSuge', 1);
		check('the sharpest picked again: no source is kept by itself any more', is(now, 'AnimeSuge', 'Japanese'), now);
		await jumpTo(97);
		await wait(2500);
		await page.nav('about:blank');
		await wait(500);
		const next = lastCopyOf(TITLE);
		check('left in the credits: the next episode is noted, with its sharpest copy', next?.episode === 2 && next.shareKey === 'hianime:0:2:sub', next);
		now = await open(2);
		check('and that’s what opens', is(now, 'HiAnime', 'Japanese'), now);

		// A Catalog in Spanish: no Spanish dub here, so the English one (Settings → Language), until Japanese is picked.
		now = await open(1, SPANISH);
		check('a Catalog in Spanish starts in the English dub, its sharpest', is(now, 'HiAnime', 'English'), now);
		now = await pick('Japanese audio', 'AnimeSuge', 1);
		now = await go(2);
		check('Japanese picked there: the next episode too, in its sharpest', is(now, 'HiAnime', 'Japanese'), now);

		// The computer takes its time: not waited for longer than a few seconds, and still in Japanese.
		let from = Date.now();
		madeUp.forgetSound();
		now = await open(1, SLOW);
		const took = Date.now() - from;
		await wait(1200);
		check('nothing measured in time: starts anyway, in Japanese', /Showbox/.test(now?.copy) && madeUp.lastSound() === 'ja' && noDubNote(now), { now, sound: madeUp.lastSound() });
		check('within about eight seconds', took < 9500, took);

		// Showbox's copies first by themselves: it starts on one, and the other sources join.
		from = Date.now();
		madeUp.forgetSound();
		now = await open(1, EARLY);
		await wait(2500);
		check('Showbox’s copies first: starts on one, in Japanese', /Showbox/.test(now?.copy) && madeUp.lastSound() === 'ja' && noDubNote(now), { now, sound: madeUp.lastSound() });
		now = await go(2);
		check('the others have joined by the next episode, and the sharpest of all plays', is(now, 'HiAnime', 'Japanese'), now);
		check('no errors on the page', !page.problems.length, page.problems.slice(0, 3));
	}
});
madeUp.close();
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
