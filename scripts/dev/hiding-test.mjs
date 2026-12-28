/**
 * "Hide anime everywhere" and "Hide manga everywhere": nothing of the kind shows, the rest still does, and nothing that
 * was hidden is lost by saving a page it wasn't on. A friends server of its own; nothing goes out but TMDB's small answers.
 *   npm run build                                             (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/hiding-test.mjs <a library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { friendsServer } from './friends-server.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'hiding');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
const db = new DatabaseSync(library);
db.exec("DELETE FROM settings WHERE key IN ('hideManga', 'hideAnime', 'hiddenBrowse', 'hiddenHome', 'uiLanguage')");
const some = (kind, most) => db.prepare('SELECT e.title, e.year, e.source, e.source_id AS id FROM entries e JOIN categories c ON c.id = e.category_id WHERE c.slug = ? AND e.source_id IS NOT NULL AND e.source = ? ORDER BY e.id LIMIT ?')
	.all(kind, 'tmdb', most).map((one) => ({ key: `${one.source}:${one.id}`, title: one.title, year: String(one.year ?? ''), type: one.id.startsWith('movie') ? 'movie' : 'tv', poster: '' }));
const [anime, shows, films] = [some('anime', 2), some('tv', 2), some('movies', 3)];
const otherNames = new Set(db.prepare("SELECT e.title FROM entries e JOIN categories c ON c.id = e.category_id WHERE c.slug != 'anime'").all().map((one) => one.title));
const animeNames = new Set(db.prepare("SELECT e.title FROM entries e JOIN categories c ON c.id = e.category_id WHERE c.slug = 'anime'").all().map((one) => one.title));
db.close();
const friends = await friendsServer({ library, folder });

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` · ${JSON.stringify(more).slice(0, 600)}`}`));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
	await offlineRun({
		library,
		work,
		test: async (page, base) => {
			const send = (path, body, method = 'POST') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
			const get = (path) => fetch(base + path).then((r) => r.json());
			const hide = (more) => send('/api/tabs', more);
			const text = () => page.eval('document.querySelector("main")?.innerText ?? document.body.innerText');
			const until = async (ok) => { for (let i = 0; i < 60; i++) { if (await ok().catch(() => false)) return true; await wait(200); } return false; };
			const names = (screen) => screen.rows.map((row) => row.label);

			// The TVs' screens: hiding anime once left them without a single shelf.
			const before = await get('/api/roku/rows?screen=home');
			await hide({ hideAnime: true, hideManga: true });
			const after = await get('/api/roku/rows?screen=home');
			const shelf = (screen, name) => screen.rows.find((row) => row.label === name)?.tiles.map((tile) => tile.title) ?? [];
			// (A shelf may go when every title on it was an anime: the owner's Continue Watching often is.)
			const allAnime = (name) => !shelf(before, name).some((title) => otherNames.has(title));
			const gone = names(before).filter((name) => !names(after).includes(name) && !/anime/i.test(name));
			check("a Roku's Home keeps its other shelves", names(after).length > 2 && gone.every(allAnime), { gone: gone.map((name) => [name, shelf(before, name)]), after: names(after) });
			check('without the anime on them', !after.rows.some((row) => row.tiles.some((tile) => animeNames.has(tile.title))));
			const inLibrary = (screen) => screen.rows.reduce((n, row) => n + row.tiles.length, 0);
			check('its library has the films and shows', inLibrary(await get('/api/roku/rows?screen=library')) > 100);
			await page.nav(`${base}/tv`);
			check("the TV's Home has shelves too", await until(() => page.eval('document.querySelectorAll("main section a, .shelf a, .row a").length > 10')), await text());
			check('and none for anime', !/^anime$/im.test(await text()));

			// Browse's own hidden sections aren't mixed up with these two.
			await page.nav(`${base}/browse`);
			check('Browse has neither tab', await until(async () => { const t = await page.eval('[...document.querySelectorAll(".cat-tab")].map((one) => one.textContent.trim())'); return t.length > 2 && !t.some((one) => /anime|manga/i.test(one)); }));
			await hide({ hideAnime: false, hideManga: false });
			await page.nav(`${base}/browse`);
			check('both are back when shown again', await until(async () => { const t = await page.eval('[...document.querySelectorAll(".cat-tab")].map((one) => one.textContent.trim())'); return t.some((one) => /anime/i.test(one)) && t.some((one) => /manga/i.test(one)); }));

			// A list put in another order while some of its titles don't show.
			const titles = [films[0], anime[0], films[1], shows[0], anime[1]];
			const { id } = await send('/api/lists', { name: 'A mix' }).then((r) => r.json());
			for (const one of titles) await send(`/api/lists/${id}/titles`, one);
			const listed = async () => { await page.nav(`${base}/lists/${id}`); await until(async () => (await text()).includes(films[0].title)); await wait(300); const words = await text(); return titles.map((one) => ({ title: one.title, at: words.indexOf(one.title) })).filter((one) => one.at >= 0).sort((a, b) => a.at - b.at).map((one) => one.title); };
			check('a list has its five titles', (await listed()).length === 5, await listed());
			await hide({ hideAnime: true });
			check('three with anime hidden', same(await listed(), [films[0].title, films[1].title, shows[0].title]), await listed());
			await send(`/api/lists/${id}`, { order: [shows[0].key, films[0].key, films[1].key] }, 'PATCH');
			await hide({ hideAnime: false });
			check('put in order meanwhile, the hidden ones stay beside what they followed', same(await listed(), [shows[0], anime[1], films[0], anime[0], films[1]].map((one) => one.title)), await listed());

			// Your profile saved while a favorite doesn't show.
			await page.nav(`${base}/settings`);
			await wait(1000);
			await send('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
			const me = (await get('/api/online/c/friends')).me.id;
			await send('/api/online/c/profile', { bio: 'Hello', color: '', favorites: [films[0], anime[0], films[1]] }, 'PUT');
			await hide({ hideAnime: true });
			await page.nav(`${base}/friends/${me}`);
			check('your profile opens', await until(async () => (await text()).includes('Hello')), await text());
			await wait(1500);
			const press = (words) => page.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.offsetParent && ${words}.test((b.getAttribute('aria-label') ?? '') + b.textContent.trim())); b?.click(); return Boolean(b); })()`);
			check('Edit', await until(() => press('/^Edit profile/')), await page.eval('[...document.querySelectorAll("button")].map((b) => b.textContent.trim()).join("|")'));
			await wait(800);
			check('Save', await until(() => press('/^Save/')), await page.eval('[...document.querySelectorAll("button")].map((b) => b.textContent.trim()).join("|")'));
			await wait(1500);
			const kept = friends.db((d) => JSON.parse(d.prepare('SELECT favorites FROM profiles WHERE account = ?').get(me).favorites)).map((one) => one.title);
			check("the anime among your favorites isn't lost", kept.length === 3 && kept.includes(anime[0].title), kept);

			// A friend's library in pages.
			const ann = await friends.person('Ann');
			const mine = await send('/api/online/c/friends/code', {}).then((r) => r.json());
			await ann.ask('friends/add', { code: mine.code });
			await send('/api/online/c/friends/answer', { from: ann.id, yes: true });
			friends.db((d) => {
				const columns = d.prepare('PRAGMA table_info(seen)').all().map((one) => one.name);
				const row = (n) => Object.fromEntries(Object.entries({ account: ann.id, tkey: `tmdb:movie:${990000000 + n}`, title: `Film ${String(n).padStart(3, '0')}`, rating: 7, year: '2020', type: 'movie', poster: '', status: 'watched', updated: Date.now(), at: Date.now(), created: Date.now() }).filter(([name]) => columns.includes(name)));
				for (let n = 0; n < 200; n++) { const one = row(n); d.prepare(`INSERT INTO seen (${Object.keys(one).join(', ')}) VALUES (${Object.keys(one).map(() => '?').join(', ')})`).run(...Object.values(one)); }
			});
			for (const hidden of [{ hideAnime: false, hideManga: true }, { hideAnime: true, hideManga: true }]) {
				await hide(hidden);
				const first = await get(`/friends/${ann.id}/titles?sort=title&offset=0`);
				const next = await get(`/friends/${ann.id}/titles?sort=title&offset=${first.items?.length}`);
				check(`all 200 of a friend's films come in pages (${JSON.stringify(hidden)})`, first.total === 200 && new Set([...first.items, ...next.items].map((one) => one.key)).size === 200, { total: first.total, first: first.items?.length, next: next.items?.length, error: first.error });
			}
			// Hiding every TV Browse kind must still hide a hidden one by its address (no manga leak).
			await hide({ hideAnime: true, hideManga: true, hiddenBrowse: ['movies', 'tv', 'anime', 'comics'] });
			const tvBrowse = await fetch(`${base}/tv/browse/manga`, { redirect: 'manual' }).catch(() => null);
			check('a hidden TV Browse kind stays hidden when every kind is hidden', tvBrowse && tvBrowse.status >= 300 && tvBrowse.status < 400, tvBrowse?.status);
			check('no errors on the pages', page.problems.length === 0, page.problems);
		}
	});
} finally {
	await friends.stop();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
