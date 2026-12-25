/**
 * Every page as a picture, at the size of each kind of screen, to look Catalog over by eye. Says which pages
 * threw an error, are wider than the screen, or show a picture that didn't load. On a library copy, in a hidden
 * Edge, offline (what other sites would say is missing: those rows stay empty).
 *
 *   npm run build                                                   (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/page-tour.mjs <a library copy> <scratch folder> [--size=desktop|tablet|phone|tv]
 *                                  [--pages=/settings,/new] [--theme=light] [--lang=de] [--screens=2] [--port=5297]
 *                                  [--words]   (no pictures: every line the pages show, in words.json)
 *                                  [--family]  (as someone else in the house, on their own phone or tablet)
 *                                  [--names]   (no pictures: which names of titles and people get translated)
 *
 * Leaves <scratch>/tour-<size>/sheet-1.png and on: several pages each, their addresses above them. Sizes can run
 * at the same time, each on its own --port (30 apart). A line that --words finds in English and again with
 * --lang=de is a name, or was never translated. --names gives every title and person a translation, ⟦so⟧, and says
 * where one shows: a name in a line of Catalog's takes the hole {t}, by itself it's marked data-no-translate.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';

const args = process.argv.slice(2);
const option = (name, usual) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? usual;
const [from, work] = args.filter((a) => !a.startsWith('--')).map((path) => resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const port = Number(option('port', '5297'));
const size = option('size', 'desktop');
/** Its width and height, and how many go beside and under each other on a sheet 1560 wide. */
const [width, height, across, down] = { desktop: [1440, 900, 2, 3], tablet: [820, 1180, 3, 2], phone: [390, 844, 5, 2], tv: [960, 540, 2, 3] }[size];
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const folder = join(work, `tour-${size}${option('name', '')}`);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);

// The friends server, so everything with friends in it is there.
const meetingPort = port + 3490;
const run = (script, ...rest) => spawn(process.execPath, [join(repo, 'scripts/dev', script), ...rest], { stdio: 'ignore' });
const meeting = run('meeting-local.mjs', repo, join(folder, 'meeting.db'), String(meetingPort));
await new Promise((done) => run('meeting-local-prep.mjs', library, `http://127.0.0.1:${meetingPort}`).on('exit', done));
const db = new DatabaseSync(library, { timeout: 10_000 });
db.prepare("DELETE FROM settings WHERE key IN ('febboxToken','febboxMore','tailscaleWithCatalog','publicNetworkOk')").run();
if (option('theme', '')) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('theme', ?)").run(option('theme', ''));
// (A note of keys and passwords has no place in a picture.)
db.prepare("DELETE FROM notes WHERE title LIKE '%key%' OR title LIKE '%password%'").run();
const first = (sql) => db.prepare(sql).get() ?? {};
const entry = (slug, more = '') => first(`SELECT e.id, e.source, e.source_id FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.source = 'tmdb' AND c.slug = '${slug}' ${more} LIMIT 1`);
const [film, show, anime] = [entry('movies'), entry('tv'), entry('anime')];
const note = first('SELECT id FROM notes ORDER BY length(body) DESC').id;
const person = first('SELECT person_id AS id FROM entry_cast GROUP BY person_id ORDER BY count(*) DESC').id;
if (!first('SELECT id FROM my_lists').id) {
	db.prepare("INSERT INTO my_lists (id, name, about, ranked, created_at, updated_at) VALUES ('tour', 'Rainy day films', 'For a day inside.', 1, 1, 1)").run();
	const titles = db.prepare("SELECT source || ':' || source_id AS key, title, year, poster_url AS poster FROM entries WHERE poster_url IS NOT NULL LIMIT 9").all();
	titles.forEach((one, i) => db.prepare("INSERT INTO my_list_titles (list, key, title, year, poster, place, added_at) VALUES ('tour', ?, ?, ?, ?, ?, 1)").run(one.key, one.title, String(one.year ?? ''), one.poster, i));
}
const list = first('SELECT id FROM my_lists').id;
// Someone else in the house, with a list of their own.
const family = args.includes('--family');
if (family) {
	db.prepare("INSERT INTO profiles (id, name, color) VALUES (77, 'Sam', '#7aa2f7')").run();
	db.exec(`INSERT INTO profile_titles (profile, source, source_id, title, year, category, poster_url, overview, status, updated_at)
		SELECT 77, e.source, e.source_id, e.title, e.year, c.slug, e.poster_url, e.overview, CASE e.id % 3 WHEN 0 THEN 'planned' WHEN 1 THEN 'watching' ELSE 'completed' END, datetime('now', '-' || e.id || ' hours')
		FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.source_id IS NOT NULL AND e.poster_url IS NOT NULL ORDER BY e.id LIMIT 14`);
}
const names = args.includes('--names');
const nameList = (process.env.CATALOG_NAMES = join(folder, 'names.txt'));
if (names) {
	const own = ['entries.title', 'watch_progress.title', 'notes.title', 'my_lists.name', 'my_list_titles.title', 'my_watch_orders.name', 'note_tags.name', 'people.name', 'entry_cast.character', 'live_saved.name', 'manga_added.title', 'profiles.name'].flatMap((one) => {
		const [table, column] = one.split('.');
		return db.prepare(`SELECT DISTINCT ${column} AS name FROM ${table} WHERE length(${column}) BETWEEN 2 AND 110`).all().map((row) => row.name.replace(/\s+/g, ' ').trim());
	});
	// (Not "1917", a year everywhere else, and not YouTube, a page of Catalog's as well.)
	writeFileSync(nameList, [...own.filter((name) => /\p{L}{2}/u.test(name) && name !== 'YouTube'), 'Ann', 'Robin', ''].join('\n'));
}
db.close();
const id = (one) => encodeURIComponent(one.source_id);

const TV = ['/tv', '/tv/new', '/tv/library', '/tv/browse/movies', '/tv/browse/tv', '/tv/browse/anime', '/tv/search', '/tv/friends', '/tv/live', '/tv/youtube', '/tv/twitch', '/tv/profiles', '/tv/profiles/edit',
	'/tv/settings', '/tv/settings/connect', '/tv/settings/updates', `/tv/title/tmdb/${id(film)}`, `/tv/title/tmdb/${id(show)}`, `/tv/title/tmdb/${id(anime)}`];
const PAGES = ['/new', '/?library=1', '/?cat=movies', '/?cat=manga', '/?cat=friends', '/?view=all', '/?q=star',
	'/browse', '/browse?cat=movies', '/browse?cat=tv', '/browse?cat=anime', '/browse?cat=comics', '/browse?cat=actors', '/browse?q=dune',
	`/entry/${film.id}`, `/entry/${show.id}`, `/entry/${anime.id}`, `/entry/${film.id}?edit=1`, '/title/tmdb/movie%3A438631', '/title/tmdb/tv%3A1396', '/entry/new', '/entry/manual', `/person/${person}`,
	'/notes', `/notes/${note}`, `/notes/${note}/history`, '/notes/deleted', `/lists/${list}`, '/lists/new', '/orders', '/orders/mcu', '/messages', '/profiles', '/wrapped',
	'/live', '/youtube', '/twitch', '/downloads', '/games', '/games/movie', '/catasong', '/catasong/anime', '/manga/Berserk',
	'/settings', '/settings/language', '/settings/personalization', '/settings/playback', '/settings/services', '/settings/online', '/settings/library', '/settings/devices', '/settings/updates', '/settings/owner',
	'/import', '/import/list', '/export', '/phone', '/welcome', '/login', '/skip-maker', '/speech-maker', '/strip-maker', '/caption-timer', '/word-timer', '/no-such-page'];
const pages = option('pages', '') ? option('pages', '').split(',') : size === 'tv' ? TV : PAGES;
const screens = Number(option('screens', '2'));

/** In the page: how tall and wide it is, and what's wrong that can be told without looking. */
const FACTS = `(() => {
	const page = document.scrollingElement;
	const broken = [...document.images].filter((img) => img.complete && !img.naturalWidth && img.getClientRects().length && getComputedStyle(img).visibility !== 'hidden').length;
	return { tall: page.scrollHeight, wide: page.scrollWidth - innerWidth, broken, at: location.pathname + location.search };
})()`;

/** In the page: every line it shows and every hint, except names and what people wrote. */
const WORDS = `(() => {
	const skip = 'script, style, noscript, textarea, [data-plain], [data-no-translate], [translate="no"], code, pre, .note-body, .chat-body';
	const found = new Set();
	const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let node = walk.nextNode(); node; node = walk.nextNode()) if (!node.parentElement?.closest(skip)) found.add(node.nodeValue.replace(/\\s+/g, ' ').trim());
	for (const el of document.querySelectorAll('[placeholder], [title], [aria-label]')) if (!el.closest('[data-no-translate], [translate="no"]')) for (const name of ['placeholder', 'title', 'aria-label']) found.add((el.getAttribute(name) ?? '').trim());
	return [...found].filter((line) => /[A-Za-z]{2}/.test(line));
})()`;
/** In the page: where a name's "translation" shows, right-click menus included. */
const LEAKS = `(async () => {
	const found = [];
	const look = (text, el, what = '') => {
		if (!text?.includes('⟦')) return;
		const up = [];
		for (let one = el; one && one !== document.body && up.length < 3; one = one.parentElement) up.unshift(one.tagName.toLowerCase() + [...one.classList].filter((name) => !name.startsWith('svelte-')).map((name) => '.' + name).join(''));
		found.push(up.join(' ') + what + ': ' + text.replace(/\\s+/g, ' ').trim());
	};
	const all = (root) => {
		const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walk.nextNode(); node; node = walk.nextNode()) look(node.nodeValue, node.parentElement);
		for (const el of root.querySelectorAll('[placeholder], [title], [aria-label]')) for (const name of ['placeholder', 'title', 'aria-label']) look(el.getAttribute(name), el, ' [' + name + ']');
	};
	look(document.title, null, 'the window');
	all(document.body);
	const tried = new Set();
	const pressed = (el) => el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
	for (const el of document.querySelectorAll('main a, main li, main article, main button')) {
		const kind = el.tagName + el.className;
		if (tried.size >= 16 || tried.has(kind) || !el.getClientRects().length) continue;
		tried.add(kind);
		pressed(el);
		await new Promise((done) => setTimeout(done, 40));
		const menu = document.querySelector('.ctx-menu');
		if (menu) all(menu);
		pressed(document.querySelector('.ctx-backdrop'));
		await new Promise((done) => setTimeout(done, 20));
	}
	return found;
})()`;
const wordsOnly = args.includes('--words');
const leaks = new Map();
const words = {};

const shots = [];
await offlineRun({
	library, work: folder, port, edgePort: port + 4147, first: names ? join(repo, 'scripts/dev/tour-names.mjs') : null,
	test: async (page, base) => {
		const post = (path, body) => page.eval(`fetch(${JSON.stringify(path)}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
		await page.nav(`${base}/settings`);
		await wait(1000);
		await post('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
		if (option('lang', '') || names) await post('/api/profile-language', { app: option('lang', 'de') });
		/** How many names the page's dictionary has. */
		let given = 0;
		const namesNow = () => readFileSync(nameList, 'utf8').split('\n').filter(Boolean);
		if (names) {
			const chunks = join(repo, 'build', 'client', '_app', 'immutable', 'chunks');
			const line = readFileSync(join(repo, 'src', 'lib', 'i18n', 'words', `${option('lang', 'de')}.ts`), 'utf8').match(/"Watch together": "(.+)"/)[1];
			const dictionary = readdirSync(chunks).find((name) => name.endsWith('.js') && readFileSync(join(chunks, name), 'utf8').includes(`"Watch together":\`${line}`));
			page.change(dictionary, (text) => {
				const all = namesNow();
				given = all.length;
				return text.replace('{', `{${all.map((name) => `${JSON.stringify(name)}:${JSON.stringify(`⟦${name}⟧`)},`).join('')}`);
			});
		}
		if (family) await page.headers({ 'x-forwarded-for': '192.168.1.77' });
		if (size === 'tv' || family) await page.cookie('catalog_profile', family ? '77' : '0', base);
		if (size === 'tv') await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1' });
		const touch = size === 'phone' || size === 'tablet';
		await page.size(width, height, touch);
		// (A finger, no mouse: what only shows under a mouse has to show some other way.)
		if (touch) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
		for (const path of pages) {
			const before = page.problems.length;
			await page.nav(base + path);
			// Until its pictures are there and nothing new came for a moment, 7 seconds at most.
			const settled = async () => {
				let calm = 0;
				for (let i = 0, last = ''; i < 28 && calm < 4; i++) {
					await wait(250);
					const now = await page.eval(`document.readyState + document.body?.innerText.length + [...document.images].filter((img) => !img.complete && img.loading !== 'lazy').length`).catch(() => '');
					calm = now === last ? calm + 1 : 0;
					last = now;
				}
			};
			await settled();
			if (names) {
				// (Names that came after the page had its dictionary: once more, with them.)
				if (namesNow().length > given) {
					await page.nav(base + path);
					await settled();
				}
				for (const one of await page.eval(LEAKS).catch((err) => [String(err)])) leaks.set(one, [...(leaks.get(one) ?? []), path]);
				continue;
			}
			const facts = await page.eval(FACTS).catch((err) => ({ tall: height, wide: 0, broken: 0, at: String(err) }));
			const wrong = [facts.wide > 0 && `${facts.wide} px wider than the screen`, facts.broken && `${facts.broken} broken pictures`, ...page.problems.slice(before).map((one) => one.split('\n')[0])].filter(Boolean);
			console.log(`${path}${facts.at !== path ? ` → ${facts.at}` : ''} · ${facts.tall} px tall${wrong.length ? `\n   ${wrong.join('\n   ')}` : ''}`);
			if (wordsOnly) words[path] = await page.eval(WORDS).catch(() => []);
			for (let screen = 0; !wordsOnly && screen < screens && (screen === 0 || facts.tall > height * screen + 80); screen++) {
				if (screen) await page.eval(`scrollTo(0, ${screen * (height - 60)})`).then(() => wait(700));
				const file = `${String(shots.length).padStart(3, '0')}.png`;
				await page.shot(join(folder, file));
				shots.push({ file, said: `${path}${screen ? ` (${screen + 1})` : ''}` });
			}
		}
		// Several to a sheet, by the same browser.
		await page.send('Fetch.disable');
		const each = across * down;
		for (let sheet = 0; sheet * each < shots.length; sheet++) {
			const cells = shots.slice(sheet * each, (sheet + 1) * each).map(({ file, said }) => `<figure><figcaption>${said.replace(/&/g, '&amp;')}</figcaption><img src="${file}"></figure>`).join('');
			writeFileSync(join(folder, 'sheet.html'), `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#888;display:grid;grid-template-columns:repeat(${across},1fr);gap:4px;font:600 13px system-ui}figure{margin:0}figcaption{padding:2px 6px;background:#ffd;color:#000}img{width:100%;display:block}</style>${cells}`);
			const cell = Math.round((1560 / across) * (height / width)) + 25;
			await page.size(1560, cell * Math.min(down, Math.ceil(Math.min(each, shots.length - sheet * each) / across)));
			await page.nav(pathToFileURL(join(folder, 'sheet.html')).href);
			await wait(900);
			await page.shot(join(folder, `sheet-${sheet + 1}.png`));
		}
	}
});
meeting.kill();
if (names) {
	for (const [line, where] of [...leaks].sort()) console.log(`FAIL ${line} · ${[...new Set(where)].slice(0, 3).join(' ')}`);
	console.log(`${leaks.size ? `${leaks.size} names were translated` : 'ok   no name was translated'} on ${pages.length} pages, of ${readFileSync(nameList, 'utf8').split('\n').length} names`);
	process.exit(leaks.size ? 1 : 0);
}
if (wordsOnly) writeFileSync(join(folder, 'words.json'), JSON.stringify(words, null, '\t'));
console.log(wordsOnly ? `${Object.values(words).flat().length} lines in ${join(folder, 'words.json')}` : `${shots.length} pictures in ${folder}`);
