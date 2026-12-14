/**
 * Uses Catalog's features for real on a library copy, and checks in the library what each one left behind. The
 * internet is cut off but for TMDB's small answers (offline-run.mjs).
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/features-test.mjs <a library copy> <scratch folder>
 *
 * Works on its own copy of that one, with its online, Febbox and owner keys taken out. About a minute. Most of
 * the checks are bugs found on 2026-12-14 (HANDOFF.md, Patch 89).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const library = join(work, 'features', 'library.db');
mkdirSync(dirname(library), { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
copyFileSync(from, library);

let passed = 0;
let failed = 0;
const check = (name, ok, more = '') => {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more === '' ? '' : ` · ${more}`}`);
};

/* ------------------------------------------------ the library, read and changed beside the running server */

function withLibrary(use, file = library) {
	const db = new DatabaseSync(file);
	db.exec('PRAGMA busy_timeout = 5000');
	try {
		return use(db);
	} finally {
		db.close();
	}
}
const rows = (sql, ...values) => withLibrary((db) => db.prepare(sql).all(...values).map((row) => ({ ...row })));
const row = (sql, ...values) => rows(sql, ...values)[0];
const change = (sql, ...values) => withLibrary((db) => db.prepare(sql).run(...values));
const none = (sql, ...values) => rows(sql, ...values).length === 0;

change("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'nyaa')");

/** Something as the search gives it, for adding. */
const found = (sourceId, title, year, more = {}) => ({
	key: `tmdb:${sourceId}`, source: 'tmdb', sourceId, title, altTitle: null, year, posterUrl: null, overview: null,
	categorySlug: sourceId.startsWith('movie:') ? 'movies' : 'tv', confident: true, kind: 'Movie', episodesTotal: null,
	runtimeMinutes: null, externalRating: null, externalVotes: null, popularity: 1, ...more
});
/** A place in a film or an episode, as the player keeps it. */
const played = (title, type, season, episode, more = {}) =>
	change(
		`INSERT OR REPLACE INTO watch_progress (profile, title, type, season, episode, "current_time", duration, updated_at, release_year)
		 VALUES (?, ?, ?, ?, ?, 600, 1500, datetime('now'), ?)`,
		more.profile ?? 0, title, type, season, episode, more.year ?? ''
	);

async function test(page, base) {
	async function ask(method, path, body, headers = {}) {
		const answer = await fetch(base + path, {
			method,
			redirect: 'manual',
			headers: { 'content-type': 'application/json', ...headers },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
		const text = await answer.text();
		let json = null;
		try {
			json = JSON.parse(text);
		} catch {}
		return { status: answer.status, text, json };
	}
	/** As someone else in the family, on their phone. */
	const phoneOf = (profile) => ({ 'x-forwarded-for': '192.168.1.50', cookie: `catalog_profile=${profile}` });
	const entriesOn = async (path) => [...new Set([...(await ask('GET', path)).text.matchAll(/href="\/entry\/(\d+)/g)].map((m) => Number(m[1])))];
	const open = async (path, ms = 2500) => {
		await page.nav(base + path);
		await wait(ms);
	};
	const pageText = () => page.eval('document.body.innerText');
	await page.size(1600, 900);

	/* ---- the library */

	const last = row('SELECT id, title, finished_on AS day FROM entries WHERE finished_on IS NOT NULL ORDER BY finished_on DESC, title LIMIT 1');
	await open('/?sort=finished');
	const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${last.day}T00:00:00`));
	check('a card says the day it was finished', (await page.eval(`[...document.querySelectorAll('a[href*="/entry/${last.id}"]')].map((a) => (a.closest('li') ?? a).innerText).join(' ')`)).includes(day), day);

	const sorts = { rating: 'rating', imdb: 'imdb_rating', rt: 'rt_score', metacritic: 'metascore', box: 'box_office', runtime: 'runtime_minutes', votes: 'external_votes', public: 'external_rating', year: 'year', oldest: 'year' };
	for (const [sort, column] of Object.entries(sorts)) {
		const values = new Map(rows(`SELECT id, ${column} AS value FROM entries`).map((one) => [one.id, one.value]));
		const list = (await entriesOn(`/?sort=${sort}`)).slice(0, 60).map((id) => values.get(id));
		const way = sort === 'oldest' ? 1 : -1;
		check(`sorted by ${sort}, ones without it last`, list.length > 20 && list.every((value, i) => !i || value === null || (list[i - 1] !== null && (value - list[i - 1]) * way >= 0)));
	}

	const gump = found('movie:13', 'Forrest Gump', 1994);
	change("DELETE FROM entries WHERE source_id = 'movie:13'");
	const [one, other] = await Promise.all([ask('POST', '/api/entries', { result: gump, status: 'planned' }), ask('POST', '/api/entries', { result: gump, status: 'planned' })]);
	check('added twice at once is one entry', one.json.id === other.json.id && rows("SELECT id FROM entries WHERE source_id = 'movie:13'").length === 1);
	await ask('POST', '/api/entries', { result: gump, status: 'completed' });
	check('a wanted one added as Completed becomes it', row('SELECT status FROM entries WHERE id = ?', one.json.id).status === 'completed');
	await wait(1500);
	check('its cast came in', rows('SELECT 1 FROM entry_cast WHERE entry_id = ?', one.json.id).length > 5);

	change("DELETE FROM entries WHERE source_id IN ('tv:61889', 'movie:372058', 'movie:398818')");
	const daredevil = (await ask('POST', '/api/entries', { result: found('tv:61889', "Marvel's Daredevil", 2015), status: 'completed' })).json.id;
	change("UPDATE entries SET title = 'Daredevil' WHERE id = ?", daredevil);
	await open(`/entry/${daredevil}`, 4500);
	check('renamed, it stays the same title', row('SELECT source_id AS s FROM entries WHERE id = ?', daredevil).s === 'tv:61889');
	const yourName = (await ask('POST', '/api/watch/add-to-library', { title: 'Your Name.', type: 'movie', tmdbId: 372058, year: '2016' })).json.id;
	check('an anime film added from the player is that film', row('SELECT source_id AS s FROM entries WHERE id = ?', yourName)?.s === 'movie:372058');

	const searched = async (words) => entriesOn(`/?library=1&q=${encodeURIComponent(words)}`);
	const odd = ["'", '"', '%', '_', "'; DROP TABLE entries; --", '\\', '<script>', '   ', '()[]{}*+?', 'a'.repeat(3000)];
	const statuses = await Promise.all(odd.map(async (words) => (await ask('GET', `/?library=1&q=${encodeURIComponent(words)}`)).status));
	check('odd searches open the page', statuses.every((status) => status === 200) && row('SELECT count(*) AS n FROM entries').n > 20);
	change(
		`INSERT INTO entries (category_id, title, year, status, source, source_id, created_at, updated_at)
		 SELECT id, 'Ирония судьбы', 1976, 'completed', 'tmdb', 'movie:20871', datetime('now'), datetime('now') FROM categories WHERE slug = 'movies'`
	);
	check('a Russian title is found by its name', (await searched('ирония')).length === 1);

	const gone = row("SELECT e.id, e.source_id AS s FROM entries e JOIN entry_cast c ON c.entry_id = e.id WHERE e.source = 'tmdb' LIMIT 1");
	await ask('DELETE', '/api/entries', { id: gone.id });
	check('a removed title leaves nothing, and is noted', ['entry_tags', 'entry_cast'].every((table) => none(`SELECT 1 FROM ${table} WHERE entry_id = ?`, gone.id)) && none('SELECT 1 FROM entries WHERE id = ?', gone.id) && !none('SELECT 1 FROM library_removed WHERE source_id = ?', gone.s));
	check('no cast of titles long gone', none('SELECT 1 FROM entry_cast WHERE entry_id NOT IN (SELECT id FROM entries)'));

	const items = [found('movie:990001', 'One', 1999), found('movie:990002', 'Two', 1999), found('movie:990001', 'One', 1999)].map((result) => ({ result, status: 'completed', rating: 7.3 }));
	const first = (await ask('POST', '/api/import', { items })).json;
	const again = (await ask('POST', '/api/import', { items })).json;
	check('a list imported twice comes in once', first.imported === 2 && again.imported === 0 && row("SELECT rating FROM entries WHERE source_id = 'movie:990001'").rating === 7.5);

	/* ---- what's been watched */

	played('Test Show', 'tv', 2, 3);
	await ask('PATCH', '/api/watch/progress', { title: 'Test Show', episodes: Array.from({ length: 10 }, (_, i) => ({ season: 1, episode: i + 1 })), watched: false });
	check('a season never played, marked not watched, makes no places', rows("SELECT 1 FROM watch_progress WHERE title = 'Test Show'").length === 1);
	const threeOfTwo = { title: 'Test Show', episodes: [{ season: 2, episode: 3 }] };
	await ask('PATCH', '/api/watch/progress', { ...threeOfTwo, watched: true });
	await ask('PATCH', '/api/watch/progress', { ...threeOfTwo, watched: false });
	const place = row(`SELECT "current_time" AS at, duration FROM watch_progress WHERE title = 'Test Show'`);
	check('ticked and unticked: back to its start', place.at === 0 && place.duration === 1500);
	check('Continue Watching is light', (await ask('GET', '/?cat=watching')).text.length < 150_000);

	const series = JSON.stringify(['test manga', 2001, '']);
	change("INSERT OR REPLACE INTO manga_progress (profile, series, chapter, source, edition, page, finished, updated_at) VALUES (0, ?, 'number:5', 'mangadex', 'x', 20, 1, ?)", series, Date.now());
	check('a chapter finished is not the manga finished', /test manga/i.test((await ask('GET', '/?library=1&cat=manga&status=watching')).text));

	/* ---- lists and Random */

	const film = (id) => ({ key: `tmdb:movie:${id}`, title: `Film ${id}`, year: '2001', type: 'movie', poster: '' });
	const list = (await ask('POST', '/api/lists', { name: '  My  <b>list</b> ', title: film(1) })).json.id;
	for (const id of [2, 3, 4, 2]) await ask('POST', `/api/lists/${list}/titles`, film(id));
	const order = () => rows('SELECT key FROM my_list_titles WHERE list = ? ORDER BY place', list).map((one) => one.key.split(':')[2]).join('');
	const before = order();
	await ask('PATCH', `/api/lists/${list}`, { order: ['tmdb:movie:4', 'tmdb:movie:1'] });
	check('a list: each title once, moved ones first', before === '1234' && order() === '4123', `${before} → ${order()}`);
	check("a list refuses what isn't a title, or no name", (await ask('POST', `/api/lists/${list}/titles`, { key: 'javascript:alert(1)', title: 'x' })).status === 400 && (await ask('PATCH', `/api/lists/${list}`, { name: ' ' })).status === 400);
	await open(`/lists/${list}`);
	check('its name is words, not markup', (await pageText()).includes('My <b>list</b>'));
	await ask('DELETE', `/api/lists/${list}`);
	check('deleted with its titles', none('SELECT 1 FROM my_list_titles WHERE list = ?', list));

	const owned = new Set(rows('SELECT source, source_id AS id FROM entries').map((entry) => `${entry.source}:${entry.id}`));
	const picks = [];
	for (let i = 0; i < 6; i++) picks.push((await ask('GET', `/api/browse/random?kind=${i % 2 ? 'tv' : 'movies'}`)).json?.pick);
	check('Random: nothing from the library', picks.every((pick) => pick && !owned.has(`${pick.source}:${pick.sourceId}`)));

	/* ---- other people: profiles, hiding from friends */

	await ask('POST', '/api/profiles', { action: 'add', name: 'Sam' });
	const sam = row("SELECT id FROM profiles WHERE name = 'Sam'").id;
	for (const [i, status] of ['completed', 'planned', 'watching'].entries()) {
		change("INSERT INTO profile_titles (profile, source, source_id, title, year, category, status) VALUES (?, 'tmdb', ?, ?, 2020, 'movies', ?)", sam, `movie:9000${i}`, `Sam ${status}`, status);
	}
	await open('/?status=planned');
	const theirs = (await ask('GET', '/?library=1', undefined, phoneOf(sam))).text;
	check("the computer's filter isn't a phone's", ['completed', 'planned', 'watching'].every((status) => theirs.includes(`Sam ${status}`)));
	await open('/?status=', 1200);
	played('Four Rooms', 'movie', 0, 0, { profile: sam });
	await ask('POST', '/api/lists', { name: "Sam's", title: film(8) }, phoneOf(sam));

	played('Spider-Man: No Way Home', 'movie', 0, 0, { year: '2021' });
	const friendsItem = async () => {
		await open('/new', 3500);
		await page.eval(`(() => {
			const card = [...document.querySelectorAll('a, article, li')].find((el) => /No Way Home/.test(el.innerText || el.getAttribute('aria-label') || ''));
			const { x, y } = card.getBoundingClientRect();
			card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x + 20, clientY: y + 20 }));
		})()`);
		await wait(500);
		return page.eval("[...document.querySelectorAll('button')].map((b) => b.innerText.trim()).find((text) => /friends/i.test(text)) ?? ''");
	};
	const press = async (text) => {
		await page.eval(`[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)}).click()`);
		await wait(600);
	};
	const hidden = () => row("SELECT value FROM settings WHERE key = 'onlineHiddenTitles'")?.value ?? '';
	const hide = await friendsItem();
	await press(hide);
	const kept = hidden();
	const show = await friendsItem();
	await press(show);
	check('hidden from friends on Home, and shown again', kept.includes('spider-man: no way home') && show !== hide && !hidden().includes('spider-man'), `${hide} → ${show}`);

	/* ---- a status taken back, and what goes out as a file */

	change("DELETE FROM entries WHERE source_id = 'movie:603'");
	const matrix = (await ask('POST', '/api/entries', { result: found('movie:603', 'The Matrix', 1999), status: 'planned', markWatchedToday: false })).json.id;
	const setStatus = (status) => ask('PATCH', '/api/entries', { id: matrix, action: 'set', fields: { status } });
	const finishedOn = () => row('SELECT finished_on AS day FROM entries WHERE id = ?', matrix).day;
	await setStatus('completed');
	const dated = finishedOn();
	await setStatus('planned');
	check('Completed by mistake and taken back leaves no date', Boolean(dated) && finishedOn() === null);
	change("UPDATE entries SET finished_on = '2020-05-01' WHERE id = ?", matrix);
	await setStatus('completed');
	await setStatus('planned');
	check('a date from before stays', finishedOn() === '2020-05-01');

	// Added at 11 PM here (tomorrow in UTC), with a note written as a list and a tag with a comma in it.
	// (Its genres and cast come from TMDB a moment after it's added, and replace its tags: not in the middle of this.)
	for (let i = 0; i < 60 && none('SELECT 1 FROM entry_cast WHERE entry_id = ?', matrix); i++) await wait(500);
	await wait(1000);
	const late = new Date();
	late.setHours(23, 0, 0, 0);
	change("UPDATE entries SET created_at = ?, notes = '- loved it' WHERE id = ?", late.toISOString(), matrix);
	change("INSERT OR IGNORE INTO tags (name, kind) VALUES ('Test Pictures, Inc.', 'studio')");
	change("INSERT OR IGNORE INTO entry_tags SELECT ?, id FROM tags WHERE name = 'Test Pictures, Inc.'", matrix);
	const line = (await ask('GET', '/api/export?format=csv')).text.split('\r\n').find((one) => one.startsWith('The Matrix,')) ?? '';
	check('the spreadsheet has the day it was added here', line.includes(late.toLocaleDateString('en-CA')), late.toLocaleDateString('en-CA'));
	check('a note written as a list is no formula there', line.endsWith("'- loved it"));
	const sharedTags = (await ask('GET', '/api/export?format=share')).json.titles.find((one) => one.title === 'The Matrix').tags;
	check('a tag with a comma in it stays one tag', sharedTags.includes('Test Pictures, Inc.'));

	/* ---- a full backup, restored */

	await ask('POST', '/api/comments', { tkey: 'tmdb:movie:603', body: 'Written with no Catalog Online' });
	change("INSERT INTO shared_catalogs (name, titles_count, data) VALUES ('Robin', 1, '{}')");
	const backup = (await ask('GET', '/api/export?format=json')).text;
	check('a backup has no keys in it', !/tmdbApiKey|omdbApiKey|onlineKey|febboxToken/.test(backup) && !('settings' in JSON.parse(backup)));
	const restored = join(work, 'features', 'restored.db');
	rmSync(restored, { force: true });
	writeFileSync(join(work, 'features', 'backup.json'), backup);
	execFileSync(process.execPath, ['scripts/restore.mjs', '--from', join(work, 'features', 'backup.json'), '--to', restored, '--write'], { cwd: repo, stdio: 'ignore' });
	const differ = ['entries', 'tags', 'entry_tags', 'notes', 'people', 'entry_cast', 'profiles', 'profile_titles', 'watch_progress', 'my_lists', 'my_list_titles', 'manga_progress', 'my_watch_orders', 'local_comments', 'shared_catalogs'].filter((table) => {
		const count = (file) => withLibrary((db) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, file);
		return count(library) !== count(restored);
	});
	check('restored, every table has as many rows', !differ.length, differ.join(', '));

	await ask('POST', '/api/profiles', { action: 'delete', id: sam });
	const perProfile = rows("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'profile' WHERE m.type = 'table'");
	check('a deleted profile leaves nothing', perProfile.every(({ name }) => none(`SELECT 1 FROM "${name}" WHERE profile = ?`, sam)));

	/* ---- notes */

	const note = (await ask('PUT', '/api/notes')).json.id;
	await ask('POST', '/api/notes', { id: note, title: 'Test page', body: '<p>First words, long enough to be worth keeping as a version.</p>' });
	await ask('POST', '/api/notes', { id: note, title: 'Test page', body: '' });
	const version = row('SELECT id, body FROM note_versions WHERE note_id = ?', note);
	await ask('PATCH', '/api/notes', { id: note, action: 'version', versionId: version.id });
	check('a page wiped by accident comes back', row('SELECT body FROM notes WHERE id = ?', note).body.includes('First words'));
	await ask('POST', '/api/notes', { id: note, title: 'x', body: '<p onclick="alert(1)">a</p><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">b</a>' });
	check('no scripts in a page', !/onclick|onerror|<script|javascript:/i.test(row('SELECT body FROM notes WHERE id = ?', note).body));

	// The server gone from under the editor: what's written stays, and is saved once it's back.
	await open(`/notes/${note}`);
	await page.eval(`window.kept = [window.fetch, XMLHttpRequest.prototype.send];
		window.fetch = (to, how) => (String(to).includes('/api/notes') ? Promise.reject(new TypeError('gone')) : window.kept[0](to, how));
		XMLHttpRequest.prototype.send = () => { throw new Error('gone'); };
		document.querySelector('[contenteditable="true"]').focus();
		document.execCommand('insertText', false, 'Written while it was down.')`);
	await wait(1500);
	const toNotes = () => page.eval("[...document.querySelectorAll('a[href=\"/notes\"]')].at(-1).click()");
	await toNotes();
	await wait(700);
	check('leaving a page that could not be saved asks first', (await pageText()).includes("This note isn't saved yet") && (await page.eval('location.pathname')) === `/notes/${note}`);
	await page.eval("[...document.querySelectorAll('button')].find((one) => one.textContent.trim() === 'Stay').click()");
	await page.eval('[window.fetch, XMLHttpRequest.prototype.send] = window.kept; true');
	await wait(5000);
	check('and saves by itself once Catalog answers', row('SELECT body FROM notes WHERE id = ?', note).body.includes('Written while it was down.'));
	await toNotes();
	await wait(1200);
	check('then leaves as usual', (await page.eval('location.pathname')) === '/notes');

	/* ---- Clear, speed, phones, every page */

	const choices = ['language-prefs|0', 'look-private|0', 'channel-links|1234', 'show-audio|0|bleach'];
	for (const key of [...choices, 'tmdb-films|1']) change("INSERT OR REPLACE INTO watch_order_cache (key, value, saved_at) VALUES (?, '{}', 1)", key);
	await fetch(`${base}/settings/library?/clear`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'x-sveltekit-action': 'true' }, body: '' });
	const left = (key) => !none('SELECT 1 FROM watch_order_cache WHERE key = ?', key);
	check('Clear keeps what people chose', choices.every(left) && !left('tmdb-films|1'));
	for (const key of choices) change('DELETE FROM watch_order_cache WHERE key = ?', key);

	const time = async (path) => {
		const start = performance.now();
		await ask('GET', path);
		return Math.round(performance.now() - start);
	};
	const [cold, warm] = [await time('/title/tmdb/tv%3A1399'), await time('/title/tmdb/tv%3A1399')];
	check('a title page opened again is quicker', warm < cold, `${cold} → ${warm} ms`);

	await page.size(390, 844, true);
	await open(`/entry/${daredevil}`, 3500);
	check('on a phone every button is on the screen', await page.eval("[...document.querySelectorAll('.title-actions > *')].every((el) => el.getBoundingClientRect().right <= innerWidth)"));
	await page.size(1600, 900);

	const pages = '/ /new /browse /browse?cat=movies /browse?cat=anime /browse?cat=manga /live /twitch /youtube /games /catasong /catasong/anime /games/movie /downloads /notes /notes/deleted /orders /wrapped /messages /export /shared /import /import/list /entry/new /settings /settings/library /settings/online /settings/personalization /settings/playback /settings/services /settings/devices /settings/updates /?cat=friends /?cat=manga'.split(' ');
	const broken = [];
	for (const path of pages) {
		const { status } = await fetch(base + path);
		if (status !== 200) broken.push(`${path} ${status}`);
	}
	check(`all ${pages.length} pages open`, !broken.length, broken.join(', '));
	check("a page that isn't there says so", (await ask('GET', `/entry/${gone.id}`)).status === 404 && (await ask('GET', '/nosuchpage')).status === 404);
	check('no errors on any page', !page.problems.length, page.problems.slice(0, 2).join(' | '));

	/* ---- locked pages (last: with a PIN set, every question needs to be signed in) */

	const hash = (words) => createHash('sha256').update(words).digest('hex');
	const pin = hash('salt:4821');
	change("INSERT OR REPLACE INTO settings (key, value) VALUES ('salt', 'salt'), ('pinHash', ?)", pin);
	const now = new Date().toISOString();
	change("INSERT INTO notes (title, body, created_at, updated_at, locked) VALUES ('Locked one', '<p>marmalade</p>', ?, ?, 1)", now, now);
	const locked = row("SELECT id FROM notes WHERE title = 'Locked one'").id;
	const cookies = new Map([['catalog_auth', hash(`session:${pin}`)]]);
	const visit = async (path, fields) => {
		const answer = await fetch(base + path, {
			method: fields ? 'POST' : 'GET',
			redirect: 'manual',
			headers: { origin: base, cookie: [...cookies].map((pair) => pair.join('=')).join('; '), ...(fields ? { 'content-type': 'application/x-www-form-urlencoded', 'x-sveltekit-action': 'true' } : {}) },
			body: fields && new URLSearchParams(fields)
		});
		for (const [name, value] of answer.headers.getSetCookie().map((one) => one.split(';')[0].split('='))) cookies.set(name, value);
		return answer.text();
	};
	const reads = async () => (await visit(`/notes/${locked}`)).includes('marmalade');
	await visit(`/notes/${note}?/lock`, {});
	check('locking a page leaves it open here', (await visit(`/notes/${note}`)).includes('Written while it was down.'));
	check('and opens no other locked page', !(await reads()));
	await visit(`/notes/${locked}?/lock`, {});
	check('nor does locking that one again', !(await reads()));
	await visit(`/notes/${locked}?/unlock`, { pin: '4821' });
	check('the PIN opens it', await reads());

	/* ---- five wrong PINs, then a wait: this computer and the other devices each have their own */

	const phone = { 'x-forwarded-for': '192.168.1.50' };
	const roku = (typed, headers = {}) => ask('POST', '/api/roku/login', { pin: typed }, headers).then((answer) => answer.status);
	// All at once, so asking faster than the count doesn't get past it.
	const guesses = await Promise.all(Array.from({ length: 30 }, (_, i) => roku(String(1000 + i), phone)));
	check('30 wrong PINs at once: five are looked at', guesses.filter((status) => status === 403).length === 5 && guesses.filter((status) => status === 429).length === 25, guesses.join(' '));
	check('then even the right one waits', (await roku('4821', phone)) === 429);
	check('from another address too', (await roku('4821', { 'x-forwarded-for': '192.168.1.51' })) === 429);
	check('but not on this computer', (await roku('4821')) === 200);
	const signIn = await (await fetch(base + '/login', { headers: phone })).text();
	check('the sign-in page says how long', /Too many wrong PINs\. Try again in 0:[0-3]\d\./.test(signIn));
	await wait(31_000);
	check('after it, the right one works', (await roku('4821', phone)) === 200);
}

await offlineRun({ library, work, test });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
