/**
 * Moving one profile to its own Catalog (Settings → Library → Move to your own Catalog):
 * a family profile is saved, brought into an empty Catalog as the owner profile, then brought in
 * again as a new family profile. Also checks only the owner on the computer can import, and that a
 * non-owner can't save someone else's profile.
 *
 *   npm run build
 *   node scripts/dev/profile-transfer-test.mjs <library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'profile-transfer');
rmSync(folder, { recursive: true, force: true });
mkdirSync(join(folder, 'export'), { recursive: true });
mkdirSync(join(folder, 'import'), { recursive: true });
const library = join(folder, 'source.db');
copyFileSync(from, library);

const db = new DatabaseSync(library, { timeout: 10_000 });
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key LIKE 'tailscale%'");
db.exec("DELETE FROM profiles WHERE id = 91; DELETE FROM profile_titles WHERE profile = 91; DELETE FROM watch_progress WHERE profile = 91; DELETE FROM watch_days WHERE profile = 91; DELETE FROM my_lists WHERE profile = 91; DELETE FROM my_list_titles WHERE profile = 91; DELETE FROM manga_progress WHERE profile = 91; DELETE FROM manga_added WHERE profile = 91");
db.exec("INSERT INTO profiles (id, name, color) VALUES (91, 'Alice', '#7aa2f7')");
db.exec(`INSERT INTO profile_titles (profile, source, source_id, title, year, category, poster_url, overview, status, updated_at) VALUES
	(91, 'tmdb', 'movie:603', 'The Matrix', 1999, 'movies', 'https://image.tmdb.org/t/p/w342/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg', '', 'completed', '2026-11-02 10:00:00'),
	(91, 'tmdb', 'tv:1396', 'Breaking Bad', 2008, 'tv', 'https://image.tmdb.org/t/p/w342/ggFHVNu6YYI5L9pCfOacjizRGt.jpg', '', 'watching', '2026-11-03 10:00:00')`);
db.exec(`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, updated_at, tmdb_id, release_year) VALUES
	(91, 'Breaking Bad', 'tv', 1, 2, 1200, 2820, '2026-11-03 10:00:00', 1396, '2008')`);
db.exec("INSERT INTO watch_days (profile, day, hour, title, type, season, episode, seconds) VALUES (91, '2026-11-03', 20, 'Breaking Bad', 'tv', 1, 2, 1200)");
db.exec("INSERT INTO my_lists (id, profile, name, about, ranked, shared, created_at, updated_at) VALUES ('alicelist1', 91, 'Alice picks', 'Keepers', 1, 0, 1000, 1000)");
db.exec("INSERT INTO my_list_titles (list, profile, key, title, year, type, poster, place, added_at) VALUES ('alicelist1', 91, 'tmdb:movie:603', 'The Matrix', '1999', 'movie', '', 0, 1000)");
db.exec(`INSERT INTO manga_progress (profile, series, chapter, source, edition, page, finished, updated_at) VALUES
	(91, '["berserk",null,""]', '1', 'mangadex', '', 3, 1, 1000)`);
db.exec(`INSERT INTO manga_added (profile, series, title, cover, metadata, status, added_at) VALUES
	(91, '["berserk",null,""]', 'Berserk', NULL, NULL, 'reading', 1000)`);
db.exec(`INSERT INTO watch_order_cache (key, value, saved_at) VALUES ('language-prefs|91', '{"app":"de","sub":"de"}', 1000)
	ON CONFLICT(key) DO UPDATE SET value = excluded.value, saved_at = excluded.saved_at`);
db.close();

// Empty library with settings kept (setup done, no online sign-in).
const fresh = join(folder, 'fresh.db');
copyFileSync(library, fresh);
const empty = new DatabaseSync(fresh, { timeout: 10_000 });
for (const table of ['entries', 'profile_titles', 'profiles', 'watch_progress', 'watch_days', 'caught_up', 'continue_hidden', 'my_lists', 'my_list_titles', 'live_saved', 'manga_progress', 'manga_progress_art', 'manga_added', 'manga_reading_off', 'local_comments', 'local_comment_votes', 'notes', 'note_tags', 'note_tag_links', 'note_versions', 'entry_tags', 'entry_cast', 'tags', 'people', 'my_watch_orders', 'library_removed']) {
	try {
		empty.exec(`DELETE FROM "${table}"`);
	} catch {}
}
empty.exec("DELETE FROM watch_order_cache WHERE key LIKE 'language-prefs|%'");
empty.close();

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' - ' + JSON.stringify(more).slice(0, 800)}`));
let exported = null;

try {
	const port = Number(process.env.CATALOG_TEST_PORT) || 5481;
	await offlineRun({
		library,
		work: join(folder, 'export'),
		port,
		edgePort: port + 4147,
		test: async (page, base) => {
			await page.headers({ 'x-forwarded-for': '192.168.1.77' });
			await page.cookie('catalog_profile', '91', base);
			await page.nav(`${base}/profiles`);
			await wait(500);
			const mine = await page.eval(`fetch('/api/profile-transfer?profile=91').then(async (r) => ({ status: r.status, text: await r.text() }))`);
			check('a family profile saves its own file', mine.status === 200, mine.status);
			const file = JSON.parse(mine.text);
			exported = mine.text;
			check('with its list and progress, not the family owner’s library', file.profile?.name === 'Alice' && file.profile?.owner === false && file.tables?.entries === undefined && file.tables.profileTitles?.length === 2 && file.tables.watchProgress?.length === 1 && file.tables.watchDays?.length === 1 && file.tables.myLists?.length === 1 && file.tables.myListTitles?.length === 1 && file.tables.mangaProgress?.length === 1 && file.languagePrefs?.app === 'de', file);
			const other = await page.eval(`fetch('/api/profile-transfer?profile=0').then((r) => r.status)`);
			check("someone else's profile can't be saved from a family profile", other === 403, other);
			await page.nav(`${base}/settings/library?tab=backup`);
			await wait(700);
			const hasSection = await page.eval(`Boolean(document.querySelector('a[href="/api/profile-transfer?profile=91"]')) && /Catalog/.test(document.querySelector('main')?.innerText ?? document.body.innerText)`);
			check('Settings → Library shows the move-to-your-own-Catalog section', hasSection);
		}
	});

	const before = new DatabaseSync(fresh, { readOnly: true });
	const ownerBefore = { entries: before.prepare('SELECT COUNT(*) AS n FROM entries').get().n, profiles: before.prepare('SELECT COUNT(*) AS n FROM profiles').get().n };
	before.close();
	check('the new Catalog starts empty', ownerBefore.entries === 0 && ownerBefore.profiles === 0, ownerBefore);

	await offlineRun({
		library: fresh,
		work: join(folder, 'import'),
		port: port + 30,
		edgePort: port + 30 + 4147,
		test: async (page, base) => {
			await page.nav(`${base}/settings/library?tab=backup`);
			await wait(500);
			const put = (text) => page.eval(`fetch('/api/profile-transfer', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(text)} }).then(async (r) => ({ status: r.status, answer: await r.json().catch(() => null) }))`);
			const gone = await put('{}');
			check('a file that is not a profile is refused', gone.status === 400 && /profile file/i.test(gone.answer?.error ?? ''), gone);
			const preview = await put(exported);
			check('the profile file is read as the owner profile for an empty Catalog', preview.status === 200 && preview.answer?.summary?.mode === 'owner' && preview.answer?.summary?.titles === 2 && preview.answer?.summary?.lists === 1 && preview.answer?.summary?.manga === 1, preview);
			const imported = await page.eval(`fetch('/api/profile-transfer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pass: ${JSON.stringify(preview.answer?.pass ?? '')} }) }).then(async (r) => ({ status: r.status, answer: await r.json().catch(() => null) }))`);
			check('it comes in as the owner profile', imported.status === 200 && imported.answer?.ok && imported.answer?.mode === 'owner' && imported.answer?.id === 0, imported);
			await page.nav(`${base}/?library=1`);
			await wait(900);
			const words = await page.eval(`document.body.innerText`);
			check('the library shows its titles', /The Matrix/.test(words) && /Breaking Bad/.test(words), words.slice(0, 300));

			// A second time, now that the Catalog has a library: a new family profile.
			const again = await put(exported);
			check('on a Catalog with a library it is a new family profile', again.status === 200 && again.answer?.summary?.mode === 'family', again);
			const second = await page.eval(`fetch('/api/profile-transfer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pass: ${JSON.stringify(again.answer?.pass ?? '')} }) }).then(async (r) => ({ status: r.status, answer: await r.json().catch(() => null) }))`);
			check('and is added as that profile', second.status === 200 && second.answer?.ok && second.answer?.mode === 'family' && second.answer?.id > 0, second);
		}
	});

	const after = new DatabaseSync(fresh, { readOnly: true });
	const count = (sql) => after.prepare(sql).get().n;
	const owner = after.prepare("SELECT name FROM profiles WHERE id = 0").get();
	const other = after.prepare("SELECT id, name, color FROM profiles WHERE id > 0").get();
	const prefs = after.prepare("SELECT value FROM watch_order_cache WHERE key = 'language-prefs|0'").get();
	check('owner profile, titles, progress, hours, lists and manga came over', owner?.name === 'Alice' && count('SELECT COUNT(*) AS n FROM entries') === 2 && count('SELECT COUNT(*) AS n FROM profile_titles WHERE profile = 0') === 0 && count('SELECT COUNT(*) AS n FROM watch_progress WHERE profile = 0') === 1 && count('SELECT COUNT(*) AS n FROM watch_days WHERE profile = 0') === 1 && count('SELECT COUNT(*) AS n FROM my_lists WHERE profile = 0') === 1 && count('SELECT COUNT(*) AS n FROM my_list_titles WHERE profile = 0') === 1 && count('SELECT COUNT(*) AS n FROM manga_progress WHERE profile = 0') === 1 && count('SELECT COUNT(*) AS n FROM manga_added WHERE profile = 0') === 1 && String(prefs?.value).includes('"de"'), { owner, prefs });
	check('the second copy is a family profile with the same data in its own list', other?.name === 'Alice' && count('SELECT COUNT(*) AS n FROM entries') === 2 && count(`SELECT COUNT(*) AS n FROM profile_titles WHERE profile = ${other?.id}`) === 2 && count(`SELECT COUNT(*) AS n FROM watch_progress WHERE profile = ${other?.id}`) === 1 && count(`SELECT COUNT(*) AS n FROM watch_days WHERE profile = ${other?.id}`) === 1 && count(`SELECT COUNT(*) AS n FROM my_lists WHERE profile = ${other?.id}`) === 1 && count(`SELECT COUNT(*) AS n FROM my_list_titles WHERE profile = ${other?.id}`) === 1 && count(`SELECT COUNT(*) AS n FROM manga_progress WHERE profile = ${other?.id}`) === 1, other);
	after.close();
} finally {
	// nothing else to close
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
