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

	// A place from a phone that was offline (phoneKeep.svelte.ts): only when nothing newer is here, and the subtitles stay.
	const offline = (currentTime, at) => ask('POST', '/api/watch/progress', { title: 'Kept On A Phone', type: 'tv', season: 1, episode: 1, currentTime, duration: 1500, at });
	const placeNow = () => row(`SELECT "current_time" AS at, sub_url AS sub FROM watch_progress WHERE title = 'Kept On A Phone'`);
	played('Kept On A Phone', 'tv', 1, 1);
	change("UPDATE watch_progress SET sub_url = 'https://fixture.invalid/a.srt' WHERE title = 'Kept On A Phone'");
	check('watched offline last week, and here since: stays as here', (await offline(100, Date.now() - 7 * 86_400_000)).json?.newer === true && placeNow().at === 600);
	await offline(900, Date.now() + 5000);
	check('watched offline after it was here: taken, with its subtitles', placeNow().at === 900 && placeNow().sub.endsWith('a.srt'));
	change("DELETE FROM watch_progress WHERE title = 'Kept On A Phone'");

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
	const sheet = (await ask('GET', '/api/export?format=csv&sort=rating', undefined, phoneOf(sam))).text.trim().split(/\r?\n/);
	check('their export is their own list', sheet.length === 4 && sheet.slice(1).every((line) => line.includes('Sam ')), `${sheet.length} lines`);

	// Their library is their own list, not the owner's (2026-12-23: Import from a family phone went into the owner's
	// library, Add answered "Couldn't add that", sorting did nothing and the counts were the owner's).
	const count = (sql, ...values) => row(`SELECT COUNT(*) AS n FROM ${sql}`, ...values).n;
	const ownersTitles = count('entries');
	const asSam = async (method, path, body) => ask(method, path, body, phoneOf(sam));
	const addedToTheirs = (await asSam('POST', '/api/entries', { result: found('movie:9101', 'Aardvark by Sam', 1999), status: 'planned' })).json?.id;
	const imported = (await asSam('POST', '/api/import', {
		items: [
			{ result: found('tv:9102', 'Zebra by Sam', 2008), status: 'watching', lastSeason: 1, lastEpisode: 3 },
			{ result: found('movie:9101', 'Aardvark by Sam', 1999), status: 'completed' }
		]
	})).json;
	const onTheirs = (id) => row("SELECT status, category, last_episode AS episode FROM profile_titles WHERE profile = ? AND source_id = ?", sam, id);
	check('Add and Import go to their own list', count('entries') === ownersTitles && imported?.imported === 1 && imported.skipped === 1
		&& onTheirs('movie:9101')?.status === 'planned' && onTheirs('tv:9102')?.episode === 3 && onTheirs('tv:9102').category === 'tv', JSON.stringify(imported));
	const inTurn = async (sort) => {
		const text = (await asSam('GET', `/?library=1&sort=${sort}`)).text;
		return [text, ['Aardvark by Sam', 'Zebra by Sam'].map((title) => text.indexOf(title))];
	};
	const [sortedByName, [a, z]] = await inTurn('title');
	const [, [older, newer]] = await inTurn('year');
	check('their sort works', a > 0 && z > a && newer > 0 && older > newer);
	check('their counts are their own', !sortedByName.includes(`>${ownersTitles}<`) && sortedByName.includes('>5<'));
	check('their Manga tab has no films', !(await asSam('GET', '/?library=1&cat=manga')).text.includes('by Sam'));
	const itsPage = await fetch(`${base}/entry/${addedToTheirs}?back=%2F`, { redirect: 'manual', headers: phoneOf(sam) });
	const byHand = await fetch(`${base}/entry/manual`, { redirect: 'manual', headers: phoneOf(sam) });
	check('their titles open the title\'s own page', itsPage.headers.get('location') === '/title/tmdb/movie%3A9101?back=%2F' && byHand.headers.get('location') === '/entry/new', itsPage.headers.get('location'));

	// Added again it stays as it is, unless that takes it further; and what plays moves it along (until 2026-12-23 adding a
	// title they'd finished to Want to watch put it back there, and one they started playing stayed in Want to watch).
	const addAs = async (who, id, status) => (await who('POST', '/api/entries', { result: found(id, `Added ${id}`, 2001), status })).json?.id;
	const steps = {};
	for (const [name, who, at] of [['owner', ask, (id) => row('SELECT status, last_episode AS episode FROM entries WHERE source_id = ?', id)], ['Sam', asSam, onTheirs]]) {
		const told = (id, what) => who('PATCH', '/api/entries', { id, ...what });
		const wanted = await addAs(who, 'movie:9103', 'planned');
		const said = [];
		for (const status of ['watching', 'planned', 'completed', 'watching', 'planned']) {
			await addAs(who, 'movie:9103', status);
			said.push(at('movie:9103').status);
		}
		const show = await addAs(who, 'tv:9104', 'planned');
		const started = (await told(show, { action: 'started' })).json;
		await told(show, { action: 'update_progress', season: 1, episode: 4 });
		await told(show, { action: 'update_progress', season: 1, episode: 2, further: true });
		said.push(started?.status, at('tv:9104').status, at('tv:9104').episode);
		await told(show, { action: 'complete' });
		await told(show, { action: 'status', status: 'rewatching' });
		said.push(at('tv:9104').status);
		steps[name] = said.join(' ');
		await who('DELETE', '/api/entries', { id: wanted });
		await who('DELETE', '/api/entries', { id: show });
	}
	const right = 'watching watching completed completed completed watching watching 4 rewatching';
	check('adding again never takes a status back, and playing moves it along, for everyone', steps.owner === right && steps.Sam === right, JSON.stringify(steps));

	// The player's "Add to library" in a show: Watching, at that episode (it was Completed).
	const playing = { title: 'Breaking Bad', type: 'tv', tmdbId: 1396, year: '2008' };
	const fromPlayer = (await asSam('POST', '/api/watch/add-to-library', { ...playing, season: 2, episode: 3 })).json;
	const oncemore = (await asSam('POST', '/api/watch/add-to-library', { ...playing, season: 1, episode: 1 })).json;
	check('a show added from the player is Watching, at that episode', fromPlayer?.status === 'watching' && !fromPlayer.already && fromPlayer.lastSeason === 2 && fromPlayer.lastEpisode === 3
		&& oncemore?.already && oncemore.id === fromPlayer.id && oncemore.lastEpisode === 3, JSON.stringify([fromPlayer, oncemore]));
	await asSam('DELETE', '/api/entries', { id: fromPlayer?.id });

	await asSam('PATCH', '/api/orders', { extra: 'movie:76122', watched: true });
	await asSam('PATCH', '/api/orders', { skip: 'movie:1726:1', skipped: true });
	await ask('PATCH', '/api/orders', { extra: 'movie:76122', watched: false });
	await ask('PATCH', '/api/orders', { skip: 'movie:1726:1', skipped: false });
	check('their ticks on a watch list are their own', count('watched_extras WHERE source_id = ?', `${sam}|movie:76122`) === 1
		&& count('skipped_titles WHERE item_key = ?', `${sam}|movie:1726:1`) === 1 && count("watched_extras WHERE source_id = 'movie:76122'") === 0);
	await asSam('DELETE', '/api/entries', { id: addedToTheirs });
	check('and one comes off again', !onTheirs('movie:9101') && count('entries') === ownersTitles);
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

	/* ---- a picture that can't be used says why, and one that can is kept */

	const drop = (name, type, size) => page.eval(`(() => {
		const box = document.querySelector('.poster-box input[type=file], input[type=file][accept^="image"]');
		const files = new DataTransfer();
		files.items.add(new File([new Uint8Array(${size})], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
		box.files = files.files;
		box.dispatchEvent(new Event('change', { bubbles: true }));
	})()`);
	await open('/entry/manual', 1500);
	const words = [];
	for (const [name, type, size] of [['old.bmp', 'image/bmp', 10], ['huge.png', 'image/png', 21 * 1024 * 1024]]) {
		await drop(name, type, size);
		await wait(700);
		words.push(/[^\n]*(aren't supported|larger than)[^\n]*/.exec(await pageText())?.[0] ?? '');
	}
	check("a picture that can't be used says why", words[0] === ".bmp images aren't supported." && words[1] === 'That picture is larger than 20 MB.', words.join(' | '));

	/* ---- the + on someone's page adds the whole title */

	const someone = row("SELECT p.id FROM people p JOIN entry_cast c ON c.person_id = p.id WHERE p.source_id IS NOT NULL GROUP BY p.id ORDER BY count(*) DESC LIMIT 1").id;
	await open(`/person/${someone}`, 4000);
	const added = await page.eval(`(() => { const one = document.querySelector('.known li:has(.add)'); one.querySelector('.add').click(); return one.querySelector('.name').textContent; })()`);
	await wait(3000);
	const fromPerson = row('SELECT id, status, overview, runtime_minutes AS runtime, source_id AS s FROM entries WHERE title = ? ORDER BY id DESC LIMIT 1', added);
	check("the + on someone's page adds the title with its description", fromPerson?.status === 'planned' && fromPerson.overview?.length > 20, JSON.stringify([added, fromPerson]).slice(0, 200));
	if (fromPerson) await ask('DELETE', '/api/entries', { id: fromPerson.id });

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

	// A show watched again: one more rewatch however it's ended, with its day; the day it was first finished stays.
	const today = new Date().toLocaleDateString('en-CA');
	const seenAgain = {};
	for (const [name, sourceId, title, year, ended] of [['a show that has ended', 'tv:1396', 'Breaking Bad', 2008, 'completed'], ['one still coming out', 'tv:456', 'The Simpsons', 1989, 'caught_up']]) {
		change('DELETE FROM entries WHERE source_id = ?', sourceId);
		const { id } = (await ask('POST', '/api/entries', { result: found(sourceId, title, year, { kind: 'TV' }), status: 'completed', markWatchedToday: false })).json;
		const ways = {
			'at the end of its last episode': { action: 'finished_show' },
			'with +1': { action: 'rewatch' },
			'by its status': { action: 'set', fields: { status: ended } }
		};
		for (const [way, how] of Object.entries(ways)) {
			change("UPDATE entries SET status = 'rewatching', rewatches = 1, finished_on = '2019-03-02', rewatch_dates = '{\"1\":\"2021-04-05\"}' WHERE id = ?", id);
			await ask('PATCH', '/api/entries', { id, ...how });
			const is = row('SELECT status, rewatches, finished_on AS day, rewatch_dates AS days FROM entries WHERE id = ?', id);
			check(`${name}, watched again, ends ${way}`, is.status === ended && is.rewatches === 2 && is.day === '2019-03-02' && JSON.parse(is.days)[2] === today, JSON.stringify(is));
		}
		seenAgain[ended] = id;
	}
	await open(`/entry/${seenAgain.completed}`);
	const days = (await pageText()).match(/Finished .*/)?.[0] ?? '';
	check("its page says the day it was finished and the day it was seen again", days.startsWith('Finished Mar 2, 2019 · Rewatched ') && days.includes(new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })), days);
	const quick = () => page.eval("[document.querySelector('.quick .count').textContent, document.querySelector('.quick .select-label').textContent]");
	const shown = await quick();
	await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
	await page.eval("document.querySelector('.quick [aria-label=\"One time more\"]').click()");
	await wait(500);
	check('a click there that is not saved goes back, and says so', JSON.stringify(await quick()) === JSON.stringify(shown) && (await page.eval("document.querySelector('.quick .said')?.textContent")) === "Couldn't save", JSON.stringify([shown, await quick()]));
	await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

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

	/* ---- taken out of the library by a slip, and put back */

	const whole = (id) => JSON.stringify([rows('SELECT * FROM entries WHERE id = ?', id), rows('SELECT * FROM entry_tags WHERE entry_id = ? ORDER BY tag_id', id), rows('SELECT * FROM entry_cast WHERE entry_id = ? ORDER BY person_id', id)]);
	const undo = (key, headers) => ask('POST', '/api/undo', { key }, headers);
	const isNews = () => !none("SELECT 1 FROM library_removed WHERE source_id = 'movie:603' AND profile = 0");
	change("UPDATE entries SET rating = 8.5, finished_on = '2024-02-29', watched_at = '2024-02-29T20:00:00.000Z' WHERE id = ?", matrix);
	const asItWas = whole(matrix);
	const slip = (await ask('DELETE', '/api/entries', { id: matrix })).json.undo;
	check('a title taken out is gone, and noted for the other computers', none('SELECT 1 FROM entries WHERE id = ?', matrix) && isNews());
	check("someone else can't put it back", (await undo(slip, phoneOf(sam))).status === 404);
	await undo(slip);
	check('Undo brings all of it back: rating, review, days, tags and cast', whole(matrix) === asItWas && !isNews());
	check('once', (await undo(slip)).status === 404);
	await open(`/?library=1&q=${encodeURIComponent('The Matrix')}`);
	const card = () => page.eval(`Boolean(document.querySelector('li a[href*="/entry/${matrix}"]'))`);
	await page.eval(`document.querySelector('li a[href*="/entry/${matrix}"]').closest('li').querySelector('[aria-label="Remove from library"]').click()`);
	await wait(1500);
	check('the library says so', (await pageText()).includes('The Matrix is out of your library.') && !(await card()));
	await page.eval("[...document.querySelectorAll('.notice-line button')].find((one) => one.textContent.trim() === 'Undo').click()");
	await wait(1500);
	check('and its Undo puts the card back', (await card()) && whole(matrix) === asItWas);

	for (const chapter of ['number:1', 'number:2']) await ask('POST', '/api/manga', { title: 'Read By A Test', chapter, source: 'atsumaru', edition: 'x', page: 3, finished: true });
	const readHere = () => JSON.stringify(rows("SELECT * FROM manga_progress WHERE series LIKE '%read by a test%' ORDER BY chapter"));
	const chapters = readHere();
	const mangaSlip = (await ask('DELETE', '/api/manga', { title: 'Read By A Test' })).json.undo;
	const without = readHere();
	await undo(mangaSlip);
	check('a manga comes back with every chapter read', chapters.includes('number:2') && without === '[]' && readHere() === chapters, chapters.slice(0, 120));

	await ask('POST', '/api/entries', { result: found('movie:604', 'The Matrix Reloaded', 2003), status: 'planned' }, phoneOf(sam));
	const reloadedRow = () => JSON.stringify(rows("SELECT * FROM profile_titles WHERE profile = ? AND source_id = 'movie:604'", sam));
	const [reloaded, theirRow] = [JSON.parse(reloadedRow())[0].id, reloadedRow()];
	const theirSlip = (await ask('DELETE', '/api/entries', { id: reloaded }, phoneOf(sam))).json.undo;
	const between = reloadedRow();
	await undo(theirSlip, phoneOf(sam));
	check("and so does one on someone else's own list", between === '[]' && reloadedRow() === theirRow);

	/* ---- the menus at the top of the window; and a change that doesn't get through (a phone that lost the computer) */

	const setting = (key) => row('SELECT value FROM settings WHERE key = ?', key)?.value;
	change("DELETE FROM settings WHERE key = 'openOn'");
	change("INSERT OR REPLACE INTO settings (key, value) VALUES ('sideNav', '0')");
	await open('/?cat=watching', 800);
	check("the library's old Continue watching address goes to Home", (await page.eval('location.pathname')) === '/new');
	await open('/?library=1');
	const fromMenu = async (choice) => {
		await page.eval("document.querySelector('.nav-pill[href=\"/new\"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 40 }))");
		await wait(200);
		await page.eval(`[...document.querySelectorAll('.ctx-menu button')].find((one) => one.textContent.trim() === '${choice}').click()`);
		await wait(900);
	};
	await fromMenu('Set Home as start page');
	check('"Set Home as start page" does', setting('openOn') === 'new', setting('openOn'));
	const said = "document.querySelector('.notice-line')?.innerText.trim() ?? ''";
	const connection = (offline) => page.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
	await connection(true);
	await fromMenu('Switch to sidebar layout');
	check('with no connection it says so, and the page stays', (await page.eval(said)) === "Catalog didn't answer. Try again." && (await page.eval("Boolean(document.querySelector('.nav-pill'))")), await page.eval(said));
	await connection(false);
	await fromMenu('Switch to sidebar layout');
	check('once it answers, it works and the line goes', setting('sideNav') === '1' && (await page.eval(said)) === '' && !(await page.eval("Boolean(document.querySelector('.nav-pill'))")));

	/* ---- a friend's file, and someone's films: a remake isn't the film you have */

	if (none("SELECT 1 FROM entries WHERE source_id = 'movie:8587'")) await ask('POST', '/api/entries', { result: found('movie:8587', 'The Lion King', 1994), status: 'completed', markWatchedToday: false });
	change("DELETE FROM entries WHERE source_id = 'movie:420818'");
	const theirTitle = (title, year, sourceId, more = {}) => ({ title, year, category: 'Movies', status: 'completed', posterUrl: null, externalRating: null, imdbRating: null, rtScore: null, metascore: null, tags: [], ...(sourceId ? { source: 'tmdb', sourceId } : {}), ...more });
	const file = { catalogShare: 1, from: 'Robin', titles: [
		theirTitle('The Lion King', 2019, 'movie:420818', { rating: 7, notes: 'Too real' }), theirTitle('The Lion King', 1994, 'movie:8587'), theirTitle('The Matrix', 1999, null), theirTitle('Someday', 2027, 'movie:1', { status: 'planned' })
	] };
	const robin = (await ask('POST', '/api/shared', file)).json.id;
	await open('/?cat=friends', 2500);
	// Under a busy test run the page's own answer can still be arriving after the fixed wait.
	for (let i = 0; i < 30; i++) {
		const ready = await page.eval("document.querySelectorAll('.card').length >= 3 && Boolean(document.querySelector('.friend-stats'))");
		if (ready) break;
		await wait(100);
	}
	const cards = await page.eval("[...document.querySelectorAll('.card')].map((card) => card.innerText.replace(/\\s+/g, ' ').trim())");
	const marked = await page.eval("[...document.querySelectorAll('.card')].map((card) => card.classList.contains('mine'))");
	check("a friend's file opens by itself when it's the only one, without their watchlist", cards.length === 3, cards.join(' | '));
	check('the remake is one to add, the film you have is yours, and one with no number goes by its name', JSON.stringify(cards.map((card, i) => [/2019/.test(card), marked[i]])) === '[[true,false],[false,true],[false,true]]' || JSON.stringify(cards.map((card, i) => [/2019/.test(card), marked[i]])) === '[[false,true],[true,false],[false,true]]', JSON.stringify(marked));
	check('their rating and review are there', cards.some((card) => card.includes('7/10') && card.includes('Too real')));
	check("a title only on your watchlist isn't one you've seen", (await page.eval("document.querySelector('.friend-stats').innerText")).includes("1 you've also seen"));
	await ask('DELETE', `/api/shared?id=${robin}`);
	const favreau = (await ask('GET', '/person/tmdb:15277')).text;
	check('someone is not in the older film of the same name', favreau.includes('Jon Favreau') && !favreau.includes('>The Lion King</h2>') && favreau.includes('movie:420818'));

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

	// The same page open on two devices: neither one's words are lost.
	const elsewhere = (body) => ask('POST', '/api/notes', { id: note, title: 'Two devices', body });
	const editorText = () => page.eval("document.querySelector('[contenteditable=\"true\"]').innerText");
	await elsewhere('<p>What both see.</p>');
	await open(`/notes/${note}`);
	await elsewhere('<p>Written on the computer.</p>');
	await page.eval("document.querySelector('[contenteditable=\"true\"]').focus(); document.execCommand('insertText', false, 'Written on the phone.')");
	await wait(2500);
	check('a page changed on two devices keeps both: one in the history', row('SELECT body FROM notes WHERE id = ?', note).body.includes('Written on the phone.')
		&& !none("SELECT 1 FROM note_versions WHERE note_id = ? AND body LIKE '%Written on the computer.%'", note));
	check('and says so', (await pageText()).includes('This page was changed on another device too.'));
	await elsewhere('<p>Later, on the computer.</p>');
	await page.eval("window.dispatchEvent(new Event('focus'))");
	await wait(1500);
	check('back at a page left open, it shows what another device wrote since', (await editorText()).includes('Later, on the computer.'), await editorText());
	await page.eval("document.querySelector('[contenteditable=\"true\"]').focus(); document.execCommand('insertText', false, 'And on.')");
	await wait(2500);
	check('and goes on from there', /And on\..*Later|Later.*And on\./s.test(row('SELECT body FROM notes WHERE id = ?', note).body));
	await toNotes();
	await wait(1200);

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

	const pages = '/ /new /browse /browse?cat=movies /browse?cat=anime /browse?cat=manga /live /twitch /youtube /games /catasong /catasong/anime /games/movie /downloads /notes /notes/deleted /orders /wrapped /messages /export /import /import/list /entry/new /settings /settings/library /settings/online /settings/personalization /settings/playback /settings/services /settings/devices /settings/updates /?cat=friends /?cat=manga'.split(' ');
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
	check('locking a page leaves it open here', (await visit(`/notes/${note}`)).includes('And on.'));
	check('and opens no other locked page', !(await reads()));
	await visit(`/notes/${locked}?/lock`, {});
	check('nor does locking that one again', !(await reads()));
	const backedUp = async () => (await visit('/api/export?format=json')).includes('marmalade');
	check('nor has a full backup its words', !(await backedUp()));
	await visit(`/notes/${locked}?/unlock`, { pin: '4821' });
	check('the PIN opens it', await reads());
	check('and has the backup too', await backedUp());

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

	/* ---- a new PIN: from another device only with the one there is, which it then stays signed in with */

	const settle = async (action, fields) => {
		const answer = await fetch(`${base}/settings/devices?/${action}`, {
			method: 'POST',
			headers: { ...phone, origin: base, accept: 'application/json', cookie: `catalog_auth=${hash(`session:${row("SELECT value FROM settings WHERE key = 'pinHash'").value}`)}`, 'content-type': 'application/x-www-form-urlencoded', 'x-sveltekit-action': 'true' },
			body: new URLSearchParams(fields)
		});
		return { type: (await answer.json()).type, stays: answer.headers.getSetCookie().some((one) => one.startsWith('catalog_auth=') && !/max-age=0/i.test(one)) };
	};
	const refused = [await settle('savePin', { pin: '7777' }), await settle('savePin', { pin: '7777', current: '1111' }), await settle('removePin', {})];
	check('a phone that is only signed in can neither change nor remove the PIN', refused.every((one) => one.type === 'failure') && row("SELECT value FROM settings WHERE key = 'pinHash'").value === pin);
	const changed = await settle('savePin', { pin: '7777', current: '4821' });
	check('with the current one it can, and stays signed in', changed.type === 'success' && changed.stays && (await roku('7777', phone)) === 200);
}

await offlineRun({ library, work, test });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
