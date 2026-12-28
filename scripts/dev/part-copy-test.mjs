/**
 * A film told in parts (Memories on the anime sites): its part copies say "Part 1", "Part 2" in
 * the Sources menu and the top bar (not identical-looking repeats), and switching copies fetches
 * that copy's own subtitle list so its matching captions load instead of the old film's.
 *   node scripts/dev/part-copy-test.mjs <library copy> <scratch folder>
 * In a hidden browser on a film that doesn't exist (made-up-show.mjs): nothing goes out.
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

const full = { fid: -4, quality: 'HD', name: '7Movies', size: '', source: '7Movies', shareKey: 'vidrift:movie:42994:0:0:avc' };
const part1 = { fid: -7, quality: '1080p', name: 'HiAnime · Part 1 · English dub', size: '', source: 'HiAnime', audio: 'English', shareKey: 'hianime:1462:1:dub', part: 1 };
const part2 = { fid: -7, quality: '1080p', name: 'HiAnime · Part 2 · English dub', size: '', source: 'HiAnime', audio: 'English', shareKey: 'hianime:1462:2:dub', part: 2 };
const part3 = { fid: -7, quality: '1080p', name: 'HiAnime · Part 3 · English dub', size: '', source: 'HiAnime', audio: 'English', shareKey: 'hianime:1462:3:dub', part: 3 };
const SUB = (id, url, text, dub = false) => ({ id, url: `https://subs.invalid/${url}`, lang: 'en', language: 'English', fileName: text, source: dub ? 'AnimeTosho' : 'OpenSubtitles', default: true, ...(dub ? { dubTrack: true } : {}) });

const madeUp = await madeUpShow({
	work,
	answers: {
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 0, type: 'movie', shareKey: '', streamUrl: '', fid: full.fid, cutFid: 0, cutKey: '',
			files: [full, part1, part2, part3], sharpness: {}, lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English',
			subtitlesWhenForeign: false, subtitlesEnglishToo: true, posterUrl: '', libraryEntry: null, startAt: null, showboxBusy: 0, fromShowbox: false, showboxStandIn: false, sourcesPartial: false
		}),
		'/api/watch/is-anime': () => ({ anime: true, original: 'ja' }),
		'/api/watch/stream': (query) => ({ url: madeUp.link('one', `${query.get('share_key') ?? ''}|${query.get('fid') ?? ''}`) }),
		'/api/watch/sharpness': () => ({}),
		'/api/watch/subtitles': (query) => {
			const share = query.get('share') ?? '';
			if (share === part1.shareKey) return [SUB('rev1', 'part1.srt', 'Part 1 revised', true)];
			if (share === part2.shareKey) return [SUB('rev2', 'part2.srt', 'Part 2 revised', true)];
			if (share === part3.shareKey) return [SUB('rev3', 'part3.srt', 'Part 3 revised', true)];
			return [SUB('full', 'full.srt', 'Old full-film subtitle')];
		},
		'/api/watch/subtitle-content': (query) => {
			const url = query.get('url') ?? '';
			const text = url.endsWith('/part1.srt') ? 'Part 1 revised subtitle' : url.endsWith('/part2.srt') ? 'Part 2 revised subtitle' : url.endsWith('/part3.srt') ? 'Part 3 revised subtitle' : 'Old full-film subtitle';
			return { content: `1\n00:00:00,000 --> 00:01:35,000\n${text}\n` };
		}
	}
});

await offlineRun({
	library, work,
	async test(page, base) {
		await madeUp.into(page);
		await page.size(1400, 860);
		const line = async () => {
			for (let i = 0; i < 60; i++) {
				const now = await page.eval(`[...document.querySelectorAll('.subtitle-display')].map((one) => one.textContent.trim()).join('')`).catch(() => '');
				if (now) return now;
				await wait(100);
			}
			return '';
		};
		const until = async (code, ms = 12000) => {
			const end = Date.now() + ms;
			while (Date.now() < end) {
				const got = await page.eval(code).catch(() => null);
				if (got) return got;
				await wait(120);
			}
			return null;
		};
		await page.nav(`${base}/people`);
		await page.eval(`(() => { localStorage.clear(); localStorage.setItem('catalog:defaultCaptions', 'on'); })()`);
		await page.nav(`${base}/watch?${new URLSearchParams({ title: 'Memories Test', type: 'movie', year: '1995', auto: '1' })}`);
		const first = await madeUp.playing(page, 1, { quiet: true });
		check('the whole-film copy starts, not a part', /7Movies/.test(first?.copy ?? '') && !/Part/.test(first?.copy ?? ''), first);
		const initial = await line();
		check('its subtitles start as the whole-film list gives them', initial === 'Old full-film subtitle', initial);

		// The Sources menu names each part instead of three identical-looking rows.
		await page.eval(`document.querySelector('.file-pick-btn').click()`);
		const menu = await until(`(() => { const p = document.querySelector('.popup-files'); return p ? [...p.querySelectorAll('button.popup-item')].map((b) => b.textContent.trim()) : null; })()`);
		check('the Sources menu labels each part (Part 1, Part 2, Part 3)', Boolean(menu) && ['Part 1', 'Part 2', 'Part 3'].every((name, i) => menu.some((row) => row.includes(name) && row.includes('HiAnime') && row.includes(`1080p`))), menu);
		check('part rows are in part order within HiAnime', (() => {
			const hi = menu.filter((row) => row.includes('HiAnime'));
			return hi.length === 3 && hi[0].includes('Part 1') && hi[1].includes('Part 2') && hi[2].includes('Part 3');
		})(), menu);

		// Choosing Part 2 fetches Part 2's own captions, and the old full-film subtitle is replaced.
		const clicked = await page.eval(`(() => {
			const b = [...document.querySelectorAll('.popup-files button.popup-item')].find((one) => one.textContent.includes('Part 2') && one.textContent.includes('HiAnime'));
			if (!b) return false;
			b.click();
			return true;
		})()`);
		check('Part 2 can be picked in the menu', clicked === true);
		const switched = await until(`document.querySelector('.file-pick-btn')?.textContent?.includes('Part 2') && document.querySelector('.subtitle-display')?.textContent?.trim() === 'Part 2 revised subtitle'`);
		const now = await page.eval(`({ copy: document.querySelector('.file-pick-btn')?.textContent?.trim() ?? '', sub: document.querySelector('.subtitle-display')?.textContent?.trim() ?? '' })`);
		check('switching to Part 2 shows "Part 2" in the bar and loads Part 2\'s revised captions by itself', Boolean(switched) && now.sub === 'Part 2 revised subtitle' && /Part 2/.test(now.copy) && /HiAnime/.test(now.copy), now);

		// And on to Part 1: its own captions too.
		await page.eval(`document.querySelector('.file-pick-btn').click()`);
		await until(`Boolean(document.querySelector('.popup-files'))`);
		await page.eval(`(() => { const b = [...document.querySelectorAll('.popup-files button.popup-item')].find((one) => one.textContent.includes('Part 1') && one.textContent.includes('HiAnime')); b?.click(); })()`);
		const again = await until(`document.querySelector('.subtitle-display')?.textContent?.trim() === 'Part 1 revised subtitle'`);
		check('switching to Part 1 loads Part 1\'s revised captions', Boolean(again), await page.eval(`document.querySelector('.subtitle-display')?.textContent?.trim() ?? ''`));
	}
});
madeUp.close();
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
