/**
 * Which subtitles a video starts with: Settings → Playback → Default captions (Automatic, Always on, Always off), the
 * profile's subtitle language, and a TV, where everything starts with them.
 *
 *   node scripts/dev/captions-setting-test.mjs <library copy> <scratch folder>
 *
 * In a hidden browser, on shows that don't exist (made-up-show.mjs): nothing goes out.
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
	db.close();
}

let bad = 0;
const check = (what, ok, got) => {
	if (!ok) bad++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || got === undefined ? '' : ` · ${JSON.stringify(got).slice(0, 300)}`}`);
};

/* The shows: their name says whose profile watches them and what they are. */
const sub = (says, language, file, more = {}) => ({ says, id: file, url: `https://subs.invalid/${file}`, lang: language.slice(0, 2).toLowerCase(), language, fileName: file, ...more });
const English = sub('Plain English', 'English', 'Show.S01E01.WEB.srt');
const EnglishCC = sub('English with sounds', 'English', 'Show.S01E01.WEB.SDH.srt');
const German = sub('Deutsch', 'German', 'Show.S01E01.German.srt');
// (The list marks one for anime: the best English one in Japanese, the dub's own captions in the dub.)
const ForJapanese = sub('English for the Japanese', 'English', 'Anime.S01E01.ass', { default: true });
const ForDub = sub('English for the dub', 'English', 'Anime.S01E01.English.CC.srt', { default: true, dubTrack: true });
const GermanAnime = sub('Deutsch zum Anime', 'German', 'Anime.S01E01.German.ass');
const SHOWS = {
	'English Profile': { subs: [English, EnglishCC, German] },
	'German Profile': { subs: [English, EnglishCC, German], language: 'German' },
	'German Without': { subs: [English, EnglishCC], language: 'German' },
	'Japanese Anime': { subs: [ForJapanese, GermanAnime], anime: true },
	'Anime German Profile': { subs: [ForJapanese, GermanAnime], anime: true, language: 'German' },
	'Anime English Dub': { subs: [ForDub, English], anime: true, dub: true }
};
const madeUp = await madeUpShow({
	work,
	answers: {
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 1, type: 'tv', shareKey: 'cs-share', streamUrl: '', fid: 501, hasToken: true, febboxAccount: 'test',
			episodes: { episodes: [1, 2].map((episode) => ({ season: 1, episode, available: true, name: `Part ${episode}`, files: [SHOWS[query.get('title')]?.dub
				? { fid: -6 - episode, quality: '1080p', size: '', name: `HiAnime E${episode}`, source: 'HiAnime', audio: 'English', shareKey: `hianime:1:${episode}:dub` }
				: { fid: 500 + episode, quality: '1080p', size: '1.2 GB', name: `Show.S01E0${episode}.1080p.mkv` }] })), seasons: [1] },
			lastCopy: null, audioLanguage: 'English', subtitleLanguage: SHOWS[query.get('title')]?.language ?? 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: { season: 1, episode: 1 }, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': (query) => (SHOWS[query.get('title')]?.anime ? { anime: true, original: 'ja' } : { anime: false, original: 'en' }),
		// (A neighbour's sound, read while looking for a shared intro or credits, has no title in its address:
		// it gets a different sound, so the made-up episodes share none.)
		'/api/watch/stream': (query) => ({ url: madeUp.link(!query.get('title') ? 'other' : SHOWS[query.get('title')]?.dub || Number(query.get('fid')) < 0 ? 'one' : 'dual', query.get('fid')) }),
		'/api/watch/sharpness': () => ({}),
		'/api/watch/subtitles': (query) => (SHOWS[query.get('title')]?.subs ?? []).map((one) => ({ ...one, fileName: one.fileName.replace('E01', `E0${query.get('episode')}`) })),
		// (One line over the whole video, to be read off the screen.)
		'/api/watch/subtitle-content': (query) => ({ content: `1\n00:00:00,000 --> 00:01:35,000\n${Object.values(SHOWS).flatMap((show) => show.subs).find((one) => one.url === query.get('url')).says}\n` })
	}
});

const TV = 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1.0';

await offlineRun({
	library,
	work,
	async test(page, base) {
		await madeUp.into(page);
		await page.size(1400, 860);
		/** The line on the video, or '' when none has come. A line that should come is waited for; one that shouldn't gets 2 seconds. */
		const line = async (wanted) => {
			for (let i = 0; i < (wanted ? 100 : 20); i++) {
				const now = await page.eval(`[...document.querySelectorAll('.subtitle-display')].map((one) => one.textContent.trim()).join('')`).catch(() => '');
				if (now) return now;
				await wait(100);
			}
			return '';
		};
		/** Opens a show with the setting as chosen, as on a new device (nothing remembered for the show). */
		const open = async (title, episode, quiet = false) => {
			await page.nav(`${base}/watch?${new URLSearchParams({ title, type: 'tv', year: '2004', auto: '1', resume_s: '1', resume_e: String(episode) })}`);
			return madeUp.playing(page, episode, { quiet });
		};
		const starts = async (what, title, setting, wanted = '', { quiet = false } = {}) => {
			const began = Date.now();
			await page.eval(`(() => { localStorage.clear(); ${setting ? `localStorage.setItem('catalog:defaultCaptions', '${setting}');` : ''} })()`);
			const now = await open(title, 1, quiet);
			const got = now?.at > 0.5 ? await line(wanted) : `doesn't play: ${JSON.stringify(now)}`;
			check(`${what}: ${wanted ? `starts with “${wanted}”` : 'starts without subtitles'} · ${Date.now() - began} ms`, got === wanted, got);
		};

		await page.nav(`${base}/people`);
		for (let i = 0; i < 400 && !(await page.eval(`location.pathname === '/people'`).catch(() => false)); i++) await wait(100);
		await starts('Automatic, an English show', 'English Profile', '', '');
		await starts('Always on, an English show', 'English Profile', 'on', EnglishCC.says);
		await starts('Always on, subtitles in German', 'German Profile', 'on', German.says);
		await starts('Always on, no German ones', 'German Without', 'on', EnglishCC.says);
		await starts('Always off, an English show', 'English Profile', 'off', '');
		await starts('Automatic, anime in Japanese', 'Japanese Anime', '', ForJapanese.says);
		await starts('Automatic, anime in Japanese, subtitles in German', 'Anime German Profile', '', GermanAnime.says);
		await starts('Automatic, anime in the English dub', 'Anime English Dub', '', '');
		await starts('Always on, anime in the English dub', 'Anime English Dub', 'on', ForDub.says);
		await starts('Always off, anime in Japanese', 'Japanese Anime', 'off', '');

		// Turned off with the C key: "Automatic" remembers it for the show, "Always on" starts the next time with them again.
		const offByHand = async (setting) => {
			await page.eval(`document.activeElement?.blur()`);
			await page.key('c');
			await wait(400);
			const gone = !(await line(''));
			await open('Japanese Anime', 1);
			const back = await line(setting === 'on' ? 'some' : '');
			check(`${setting === 'on' ? 'Always on' : 'Automatic'}, turned off by hand: ${setting === 'on' ? 'on again the next time' : 'stay off for the show'}`, gone && Boolean(back) === (setting === 'on'), { gone, back });
		};
		await starts('Automatic, anime again', 'Japanese Anime', '', ForJapanese.says);
		await offByHand('auto');
		await starts('Always on, anime', 'Japanese Anime', 'on', ForJapanese.says);
		await offByHand('on');

		// Left part way in, and opened again: the same ones are back, and count for the show's next episodes, in their language.
		await starts('Always on, to come back to', 'German Profile', 'on', German.says);
		await page.eval(`[...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby')).currentTime = 40`);
		await wait(1500);
		await page.nav(`${base}/people`);
		await wait(800);
		await page.eval('localStorage.clear()');
		const again = await open('German Profile', 1);
		check('opened again where it was left: the German ones are back', again?.at > 30 && (await line(German.says)) === German.says, { again, line: await line('') });
		await wait(500);
		const kept = await page.eval(`fetch('/api/watch/show-subs?title=German+Profile').then((r) => r.json())`);
		check('kept for the show as German', kept?.language === 'German', kept);
		await page.nav(`${base}/people`);
		await wait(500);
		await open('German Profile', 2);
		check('its next episode opens in German too', (await line(German.says)) === German.says, await line(''));

		await page.send('Emulation.setUserAgentOverride', { userAgent: TV });
		await page.cookie('catalog_profile', '0', base);
		await page.size(960, 540);
		await starts('A TV, an English show', 'English Profile', '', EnglishCC.says, { quiet: true });
		await starts('A TV, subtitles in German', 'German Profile', '', German.says, { quiet: true });
		await starts('A TV with them always off', 'English Profile', 'off', '', { quiet: true });
		check('no errors on the pages', !page.problems.length, page.problems.slice(0, 3));
	}
});
madeUp.close();
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
