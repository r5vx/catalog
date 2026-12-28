/**
 * Showbox that never answers (report 348: Chernobyl, over a minute on the loading screen, 2026-12-27). Watch has to be
 * answered with another source's copies in time, and say that Showbox's are still to come. After a build:
 *   node scripts/dev/slow-showbox-test.mjs <library copy> <scratch folder>
 * Nothing goes out: TMDB is answered here, everything else is cut off (offline-run.mjs). About a quarter of a minute.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { offlineRun } from './offline-run.mjs';

const [library, work] = process.argv.slice(2);
if (!library || !work) throw new Error('A library copy and a scratch folder, please');
mkdirSync(work, { recursive: true });
const own = join(work, 'library.db');
copyFileSync(library, own);
const db = new DatabaseSync(own);
db.exec('DELETE FROM showbox_matches');
db.close();
// Showbox and Febbox take the question and go quiet, until the asker gives up; TMDB knows the show and the film.
const first = join(work, 'silent.mjs');
writeFileSync(first, `const real = globalThis.fetch;
const show = { id: 87108, name: 'Chernobyl', original_name: 'Chernobyl', original_language: 'en', first_air_date: '2019-05-06', number_of_seasons: 1, genres: [], origin_country: ['US'],
	seasons: [{ season_number: 1, episode_count: 5, air_date: '2019-05-06', name: 'Season 1' }],
	episodes: [1, 2, 3, 4, 5].map((n) => ({ season_number: 1, episode_number: n, name: 'Part ' + n, air_date: '2019-05-06', runtime: 60 })), season_number: 1 };
const film = { id: 603, title: 'The Matrix', original_title: 'The Matrix', original_language: 'en', release_date: '1999-03-31', runtime: 136, genres: [] };
globalThis.fetch = (input, init) => {
	const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
	if (/showbox|febbox|febcloud/.test(url.hostname)) return new Promise((_, fail) => init?.signal?.addEventListener('abort', () => fail(init.signal.reason)));
	if (url.hostname !== 'api.themoviedb.org') return real(input, init);
	const one = url.pathname.includes('/movie') ? film : show;
	return Promise.resolve(Response.json(url.pathname.includes('/search/') ? { results: [{ ...one, popularity: 50, vote_count: 9000 }] } : one));
};
`);
let bad = 0;
const check = (what, ok, more) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (${JSON.stringify(more)})`}`); if (!ok) bad++; };

await offlineRun({
	library: own, work, first,
	async test(_page, base) {
		const ask = async (title, type, year, more = {}) => {
			const began = Date.now();
			const answer = await fetch(`${base}/api/watch/resolve?${new URLSearchParams({ title, type, year, nostream: '1', warm: '1', playing: '1', ...more })}`).then((r) => r.json());
			return { seconds: (Date.now() - began) / 1000, error: answer.error, busy: answer.showboxBusy, episodes: answer.episodes?.episodes?.filter((one) => one.files.length).length ?? 0, files: answer.files?.length ?? 0 };
		};
		const [show, film] = await Promise.all([ask('Chernobyl', 'tv', '2019'), ask('The Matrix', 'movie', '1999')]);
		check('a show is answered within 20 s', show.seconds < 20, show);
		check("with another source's episodes", show.episodes >= 5, show);
		check("and Showbox's are asked for later", show.busy > 0, show);
		check('a film too', film.seconds < 20 && film.files > 0 && film.busy > 0, film);
	}
});
console.log(bad ? `${bad} failed` : 'All passed');
process.exit(bad ? 1 : 0);
