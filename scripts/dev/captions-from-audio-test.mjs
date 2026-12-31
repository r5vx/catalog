/**
 * Captions made from a copy's audio: the Subtitles menu offers to make English captions for a
 * copy with none, shows progress, then turns on the made file. In a hidden browser with a made-up
 * show (made-up-show.mjs); the computer's Whisper page is represented by the answers below.
 *
 *   node scripts/dev/captions-from-audio-test.mjs <library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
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

const MADE = 'Generated from the dub.';
let captionPosted = null;
let captionState = 'idle';
let progress = 0;
const option = { id: 'auto-1234567890ab', url: 'auto:1234567890abcdef', lang: 'en', language: 'English', fileName: 'Auto-generated English subtitles', source: 'Generated' };
const subtitles = (query) => (query.get('title') === 'Dub Only' ? [] : []);

const madeUp = await madeUpShow({
	work,
	answers: {
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 2, type: 'tv', shareKey: 'cs-share', streamUrl: '', fid: 9001, hasToken: true, febboxAccount: 'test',
			episodes: { episodes: [{ season: 1, episode: 1, available: true, name: 'Pilot', files: [{ fid: 9001, quality: '1080p', size: '1 GB', name: 'Dub.Only.S01E01.1080p.mkv' }] }], seasons: [1] },
			lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: { season: 1, episode: 1 }, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': () => ({ anime: false, original: 'en' }),
		'/api/watch/stream': () => ({ url: madeUp.link('dual', 'copy1') }),
		'/api/watch/sharpness': () => ({}),
		'/api/watch/subtitles': (query) => subtitles(query),
		'/api/watch/subtitle-content': (query) => {
			const url = query.get('url') ?? '';
			return { content: url.startsWith('auto:') ? `1\n00:00:00,000 --> 00:01:35,000\n${MADE}\n` : '' };
		},
		'/api/watch/auto-captions': (query, body) => {
			if (body && typeof body === 'object' && 'copy' in body) {
				captionPosted = body;
				captionState = 'asked';
				progress = 40;
				setTimeout(() => { captionState = 'done'; progress = 100; }, 800);
				return { state: 'asked', progress: 0 };
			}
			if (captionState === 'done') return { state: 'done', progress: 100, option };
			if (captionState === 'asked') return { state: 'asked', progress };
			return { state: 'idle' };
		}
	}
});

let failed = 0;
const check = (label, ok, more) => {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok || more === undefined ? '' : ` — ${JSON.stringify(more).slice(0, 300)}`}`);
};

try {
	await offlineRun({
		library,
		work,
		async test(page, base) {
			await madeUp.into(page);
			await page.size(1400, 860);
			const text = () => page.eval(`document.body.innerText.replace(/\\s+/g, ' ')`).catch(() => '');
			const openMenu = async () => {
				for (let i = 0; i < 100; i++) {
					const ok = await page.eval(`(() => { const b = [...document.querySelectorAll('button.ctrl-btn')].find((x) => (x.title || '').startsWith('Subtitles and audio')); if (!b) return false; b.click(); return true; })()`).catch(() => false);
					if (ok) break;
					await wait(150);
				}
				await wait(300);
			};
			await page.cookie('catalog_profile', '0', base);
			await page.nav(`${base}/watch?${new URLSearchParams({ title: 'Dub Only', type: 'tv', year: '2024', auto: '1', resume_s: '1', resume_e: '1' })}`);
			for (let i = 0; i < 100; i++) {
				const playing = await page.eval(`(() => { const v = document.querySelector('video'); return Boolean(v && v.currentTime > 0.5); })()`).catch(() => false);
				if (playing) break;
				await wait(150);
			}
			await openMenu();
			const before = await text();
			check('a copy with no subtitles offers to auto-generate English subtitles', before.includes('Auto-generate English subtitles'), before.slice(0, 500));
			await page.eval(`(() => { const b = [...document.querySelectorAll('.popup-item')].find((x) => x.textContent.includes('Auto-generate English subtitles')); b?.click(); })()`);
			for (let i = 0; i < 40 && !captionPosted; i++) await wait(100);
			check('it asks the computer to make them for the copy, in the profile\'s language, from its English sound track', captionPosted?.copy === 'fid:9001' && captionPosted?.audio === 'en' && captionPosted?.language === 'en' && captionPosted?.audioLanguage === 'en' && /dual\.m3u8/.test(captionPosted?.master || '') && /en\.m3u8/.test(captionPosted?.rendition || '') && captionPosted?.show === 'Dub Only', captionPosted);
			await wait(300);
			const during = await text();
			check('it says captions are being made', during.includes('Making captions from the audio…'), during.slice(-500));
			let line = '';
			for (let i = 0; i < 100; i++) {
				line = await page.eval(`[...document.querySelectorAll('.subtitle-display')].map((one) => one.textContent.trim()).join('')`).catch(() => '');
				if (line) break;
				await wait(150);
			}
			check('when made, the captions turn on and show', line === MADE, line);
			await openMenu();
			await wait(500);
			const after = await text();
			check('the made captions are listed in the Subtitles menu', after.includes('Auto-generated English subtitles') && after.includes('Generated'), after.slice(-600));
			check('the make button is gone once they exist', !after.includes('Auto-generate English subtitles'));
			check('no errors on the page', !page.problems.length, page.problems.slice(0, 3));
		}
	});
} finally {
	madeUp.close();
}
console.log(failed ? `${failed} failed` : 'Captions from audio passed.');
process.exit(failed ? 1 : 0);
