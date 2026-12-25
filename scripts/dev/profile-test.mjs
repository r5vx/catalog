/**
 * Someone's profile and your own (src/routes/friends/[id]): nothing of one person's page turns up on the next one's, a
 * theme song goes on while the page renews itself, the editor saves with its Save button only, what was changed on
 * another computer is what shows, and songs are kept for everyone in the house. With a local copy of the friends
 * server (friends-server.mjs) and songs made by ffmpeg; nothing goes out but TMDB's small answers.
 *
 *   npm run build                                                     (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/profile-test.mjs <a library copy> <scratch folder>
 * Leaves pictures of a friend's page and the editor's tabs in <scratch>/profile.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { friendsServer } from './friends-server.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'profile');
rmSync(folder, { recursive: true, force: true });
const songs = join(folder, 'profile-songs');
mkdirSync(songs, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);

const make = (name, ...how) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', ...how, name], { cwd: folder });
make('hum.webm', 'sine=frequency=220:sample_rate=48000', '-t', '40', '-c:a', 'libopus', '-b:a', '96k', '-vbr', 'off');
for (const [name, colors] of [['banner', 'c0=0x223a66:c1=0xd9738f'], ['page', 'c0=0x1d4d4f:c1=0x8fbf7f']]) make(`${name}.jpg`, `gradients=s=1400x560:${colors}:x0=0:y0=0:x1=1400:y1=560:n=2`, '-frames:v', '1', '-update', '1');
const picture = (name) => `data:image/jpeg;base64,${readFileSync(join(folder, `${name}.jpg`)).toString('base64')}`;
/** A song is there once its file is: what the hidden player leaves behind. */
const keep = (song) => copyFileSync(join(folder, 'hum.webm'), join(songs, `${song}.webm`));
const kept = (song) => existsSync(join(songs, `${song}.webm`));

const db = new DatabaseSync(library);
const titles = db.prepare("SELECT 'tmdb:' || source_id AS key, title, CAST(year AS TEXT) AS year, poster_url AS poster, substr(source_id, 1, instr(source_id, ':') - 1) AS type FROM entries WHERE source = 'tmdb' AND poster_url LIKE 'https://image.tmdb.org%' ORDER BY type, id").all();
db.close();
const [films, shows] = ['movie', 'tv'].map((type) => titles.filter((one) => one.type === type));

const friends = await friendsServer({ library, folder });
/** What the desktop app's hidden player was told. */
const told = [];
let failed = 0;
try {
	await offlineRun({
		library,
		work: folder,
		desktop: (message) => message?.type === 'profile-music' && told.push(message),
		answers: [['youtubei/v1/search', { contents: [['RobSong0001', 'Morning Hum'], ['AnnSong0001', 'Evening Hum']].map(([videoId, title]) => ({ videoRenderer: { videoId, lengthText: { simpleText: '0:40' }, title: { simpleText: title }, ownerText: { simpleText: 'The Hummers' } } })) }]],
		async test(page, base) {
			await page.size(1300, 1000);
			// (Every sound a page starts can be counted.)
			await page.send('Page.addScriptToEvaluateOnNewDocument', {
				source: `{ const Real = window.Audio; window.sounds = []; window.Audio = function (address) { const one = new Real(address); window.sounds.push(Object.assign(one, { made: address })); return one; }; window.Audio.prototype = Real.prototype; }`
			});
			const until = async (ok, description, seconds = 15) => {
				for (let i = 0; i < seconds * 10; i++) {
					const now = await (async () => (typeof ok === 'string' ? page.eval(ok) : ok()))().catch(() => false);
					if (now) return now;
					await wait(100);
				}
				throw new Error(`Waited in vain: ${description}`);
			};
			const check = async (label, test) => {
				try {
					await test();
					console.log(`ok   ${label}`);
				} catch (error) {
					failed++;
					console.log(`FAIL ${label}: ${error.message}`);
					await page.shot(join(folder, `failed-${failed}.png`)).catch(() => {});
				}
			};
			const api = (path, body, method = body ? 'POST' : 'GET') => page.eval(`fetch(${JSON.stringify(path)}, ${body ? `{ method: '${method}', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }` : `{ method: '${method}' }`}).then((r) => r.json())`);
			const press = (words, inside = 'document') => page.eval(`(() => { const b = [...${inside}.querySelectorAll('button')].find((b) => b.offsetParent && b.innerText.trim().startsWith(${JSON.stringify(words)})); b?.click(); return Boolean(b); })()`);
			const text = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
			const there = (selector) => page.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
			/** To another page as a click on a link does, with nothing loaded anew. */
			const go = async (href) => {
				await page.eval(`(() => { const a = Object.assign(document.createElement('a'), { href: ${JSON.stringify(href)} }); document.body.append(a); a.click(); a.remove(); })()`);
				await until(`location.pathname === ${JSON.stringify(href.split('?')[0])}`, href);
			};
			const profileOf = async (person) => {
				await go(`/friends/${person.id}`);
				await until(async () => (await text('.profile h1')) === (person.called ?? person.name), `${person.name}'s page`);
			};
			/** How often a song was started since the page was loaded, and which one can be heard now. */
			const started = (song) => page.eval(`window.sounds.filter((one) => one.made.includes('${song}')).length`);
			const heard = () => page.eval(`window.sounds.filter((one) => !one.paused && one.currentTime > 0).map((one) => one.src.split('/').pop().split('?')[0]).join()`);
			const type = async (selector, words) => {
				await page.eval(`(() => { const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.select?.(); })()`);
				await page.type(words);
			};
			const tab = (words) => press(words, "document.querySelector('.edit-tabs')");
			const editing = () => there('.edit');
			const edit = async () => {
				if (!(await editing())) await press('Edit profile');
				await until(editing, 'the editor');
			};

			await page.nav(`${base}/settings`);
			await until("document.readyState === 'complete'", 'Settings');
			await api('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
			const [ann, ben] = [await friends.person('Ann'), await friends.person('Ben')];
			const befriend = async (one) => {
				await one.ask('friends/add', { code: (await api('/api/online/c/friends/code', {})).code });
				await api('/api/online/c/friends/answer', { from: one.id, yes: true });
			};
			await befriend(ann);
			await befriend(ben);
			await ann.ask('friends/add', { code: ben.code });
			await ben.ask('friends/answer', { from: ann.id, yes: true });
			const robin = { id: (await api('/api/online/c/friends')).me.id, name: 'Robin' };

			const song = (youtubeId, more = {}) => ({ title: `${youtubeId.slice(0, 3)}'s Hum`, artist: 'The Hummers', youtubeId, ...more });
			for (const one of ['AnnSong0001', 'BenSong0001', 'RobSong0001']) keep(one);
			await ann.ask('seen', { reset: true, add: [...films.slice(0, 14), ...shows.slice(0, 10)].map((one, i) => ({ ...one, rating: 10 - Math.floor(i / 4), status: 'completed' })) }, 'PUT');
			await ann.ask('activity', { items: [...shows.slice(0, 2), ...films.slice(0, 6)].map((one, i) => ({ ...one, rating: null, at: Date.now() - (i + 1) * 5 * 3_600_000, ...(one.type === 'tv' ? { season: 1, episode: 4, fromSeason: 1, fromEpisode: 1 } : {}) })), stats: { months: [3, 0, 5, 2, 7, 1, 4, 9, 2, 0, 6, 4], end: '2026-12', genre: 'Drama', decade: '2010s', avg: 8.1 } }, 'PUT');
			const annsLook = { font: 'fraunces', effect: 'gradient', colors: ['#ff7eb3', '#7afcff'], panel: { style: 'glass', shape: 'pill' }, profileSong: song('AnnSong0001', { style: 'cassette' }), appLook: { theme: 'dark', accent: '#7afcff' } };
			await ann.ask('profile', { bio: 'Slow films, fast noodles.', color: '#3b82f6', favorites: films.slice(0, 5), nameStyle: annsLook, banner: picture('banner') }, 'PUT');
			await ben.ask('profile', { bio: 'Mostly cartoons.', color: '', favorites: [], nameStyle: { font: '', effect: 'solid', colors: [], profileSong: song('BenSong0001') } }, 'PUT');
			await ann.ask('presence', { title: 'The Long Show', type: 'tv', year: '2019', season: 1, episode: 4, poster: '' }, 'PUT');

			await page.eval("localStorage.setItem('catalog:profile-music', '1')");
			await page.nav(`${base}/friends/${ann.id}`);
			await until(async () => (await heard()) === 'AnnSong0001', 'her song', 25);
			await page.size(1300, 1900);
			await wait(1200);
			await page.shot(join(folder, 'friend.png'));
			await page.size(390, 1900, true);
			await wait(700);
			await page.shot(join(folder, 'friend-phone.png'));
			await page.size(1300, 1000);

			await check("a friend's page: what they watch, and their song", async () => {
				assert.match(await text('.now'), /^Watching The Long Show S1E4$/);
				assert.equal(await text('.bio'), 'Slow films, fast noodles.');
			});
			await check('a nickname begun for one friend is not there for the next', async () => {
				await page.eval("document.querySelector('.more-wrap button').click()");
				await press('Set nickname');
				await until("document.querySelector('input[aria-label=\"Nickname\"]')", 'the box');
				await type('input[aria-label="Nickname"]', 'Annie');
				await profileOf(ben);
				assert.ok(!(await there('input[aria-label="Nickname"]')));
				await until(async () => (await heard()) === 'BenSong0001', "Ben's song, and only his");
			});
			await check('seen before, a page renews itself, and the song plays on', async () => {
				const before = await started('AnnSong0001');
				await profileOf(ann);
				await until(async () => (await heard()) === 'AnnSong0001', 'her song');
				await wait(2500);
				assert.equal((await started('AnnSong0001')) - before, 1);
			});
			await check('a nickname saved leaves the song alone too', async () => {
				const before = await started('AnnSong0001');
				await page.eval("document.querySelector('.more-wrap button').click()");
				await press('Set nickname');
				await until("document.querySelector('input[aria-label=\"Nickname\"]')", 'the box');
				await type('input[aria-label="Nickname"]', 'Annie');
				await press('Save', "document.querySelector('.profile header')");
				await until(async () => (await text('.profile h1')) === 'Annie', 'the nickname');
				ann.called = 'Annie';
				await wait(1500);
				assert.equal(await text('.real-name'), 'Ann');
				assert.equal(await started('AnnSong0001'), before);
				assert.equal(await heard(), 'AnnSong0001');
			});
			await check('another page: no song', async () => {
				await go('/new');
				await until(async () => (await heard()) === '', 'silence');
			});

			/* ---------------------------------------------------------- your own */

			await page.nav(`${base}/friends/me?edit=1`);
			await until(editing, 'the editor', 25);
			await check('Enter in the search for favorites adds the first one found', async () => {
				await tab('Favorites');
				await type('input[aria-label="Find a favorite"]', 'The Matrix');
				await until("document.querySelector('.edit .found li')", 'what was found');
				await page.key('Enter');
				await until("document.querySelectorAll('.edit .picked li').length === 1", 'it among the favorites');
				assert.ok(await editing());
			});
			await check('Enter on a slider or a tick box leaves the editor open', async () => {
				await edit();
				const before = (await ann.ask(`people/${robin.id}/profile`)).favorites.length;
				await tab('Banner');
				await page.eval("document.querySelector('.edit input[type=\"checkbox\"]').focus()");
				await page.key('Enter');
				await wait(800);
				assert.ok(await editing());
				assert.equal((await ann.ask(`people/${robin.id}/profile`)).favorites.length, before, 'nothing sent');
			});
			const findSong = async () => {
				await tab('Theme song');
				await type('.song-search-bar input', 'morning hum');
				await page.key('Enter');
				await until("document.querySelector('.song-results li')", 'songs');
			};
			await check('Cancel stops a song being tried', async () => {
				await edit();
				await findSong();
				await page.eval("document.querySelector('.song-thumb-btn').click()");
				await until(async () => (await heard()) === 'RobSong0001', 'it playing');
				await press('Cancel', "document.querySelector('.edit')");
				await until(async () => !(await editing()), 'the editor closed');
				await wait(300);
				assert.equal(await heard(), '');
			});
			await check('Save sends all of it', async () => {
				await edit();
				await tab('About');
				await type('.edit textarea', 'Up early.');
				await tab('Banner');
				await press('Whole background');
				await press('Dark', "document.querySelector('[aria-label=\"What sits behind your name\"]')");
				await tab('Name');
				await press('One color');
				await findSong();
				await press('Use', "document.querySelector('.song-results')");
				await until("document.querySelector('.song-now')", 'the song picked');
				await page.eval("[...document.querySelectorAll('.look-card')].find((one) => one.querySelector('.look-name').textContent === 'Vinyl').click()");
				await tab('Favorites');
				await until(async () => !(await press('Remove', "document.querySelector('.edit .picked')")), 'none left');
				await type('input[aria-label="Find a favorite"]', 'The Matrix');
				await until("document.querySelector('.edit .found li')", 'what was found');
				await press('The Matrix', "document.querySelector('.edit .found')");
				await press('Save changes');
				await until(async () => !(await editing()), 'the editor closed');
				const seen = await ann.ask(`people/${robin.id}/profile`);
				assert.deepEqual([seen.bio, seen.favorites.length, seen.nameStyle.bannerFill, seen.nameStyle.panel, seen.nameStyle.colors.length, seen.nameStyle.profileSong.youtubeId, seen.nameStyle.profileSong.style], ['Up early.', 1, true, { style: 'dark' }, 1, 'RobSong0001', 'vinyl']);
				assert.ok(seen.nameStyle.appLook, "this computer's look goes with it");
				assert.ok(await there('.song-player.style-vinyl'));
			});

			/** Robin's look as another computer of theirs would leave it. */
			const elsewhere = (change) =>
				friends.db((server) => {
					const look = JSON.parse(server.prepare('SELECT name_style FROM looks WHERE account = ?').get(robin.id).name_style);
					change(look, server);
					server.prepare('UPDATE looks SET name_style = ? WHERE account = ?').run(JSON.stringify(look), robin.id);
				});
			await check('what another computer took away stays away', async () => {
				elsewhere((look) => (delete look.profileSong, delete look.panel, delete look.bannerFill));
				await page.nav(`${base}/friends/${robin.id}`);
				await until("document.querySelector('.profile h1')", 'your page');
				await wait(2000);
				assert.ok(!(await there('.song-player')), 'the song');
				assert.ok(!(await there('.profile header.has-banner')), 'the color behind it all');
				assert.equal(await page.eval("document.querySelector('.id-box').dataset.panel"), 'blur');
			});
			await check('the editor opens with what another computer saved, not with what was kept here', async () => {
				elsewhere((look) => (look.colors = ['#12c2e9', '#f64f59'], look.effect = 'gradient'));
				await page.nav(`${base}/friends/${robin.id}?edit=1`);
				await until(editing, 'the editor', 25);
				await press('Save changes');
				await until(async () => !(await editing()), 'the editor closed');
				assert.deepEqual((await ann.ask(`people/${robin.id}/profile`)).nameStyle.colors, ['#12c2e9', '#f64f59']);
			});
			const behind = () => page.eval("document.querySelector('.page-background')?.style.backgroundImage ?? ''");
			await check('a page background shows at once, and the newer one of another computer', async () => {
				await edit();
				await tab('Page background');
				await page.eval(`(async () => {
					const file = new File([await fetch(${JSON.stringify(picture('page'))}).then((r) => r.blob())], 'page.jpg', { type: 'image/jpeg' });
					const sent = new DataTransfer();
					sent.items.add(file);
					const box = document.querySelector('.edit input[type="file"]');
					box.files = sent.files;
					box.dispatchEvent(new Event('change', { bubbles: true }));
				})()`);
				await until(async () => /\/media\//.test(await behind()), 'the picture behind the page');
				await press('Save changes');
				await until(async () => !(await editing()), 'the editor closed');
				assert.match(await behind(), /\/media\//);
				elsewhere((look, server) => {
					look.pageBg.rev += 1000;
					server.prepare("UPDATE look_pictures SET image = ?, rev = ? WHERE account = ? AND kind = 'profile'").run(picture('banner'), look.pageBg.rev, robin.id);
				});
				await page.nav(`${base}/friends/${robin.id}`);
				await until(async () => /look-picture/.test(await behind()), 'the newer one');
			});
			await check('someone who is no friend any more: their page closes', async () => {
				await page.nav(`${base}/friends/${ben.id}`);
				await until(async () => (await text('.profile h1')) === 'Ben', "Ben's page");
				await ben.ask(`friends/${robin.id}`, undefined, 'DELETE');
				await page.nav(`${base}/friends/${ben.id}`);
				await until("!document.querySelector('.profile') && document.body.innerText.includes('Not a friend')", 'why it is not there');
			});

			/* ---------------------------------------------------------- the editor's tabs */

			await api('/api/online/c/profile', { bio: 'Up early, home late.', color: '#8b5cf6', favorites: films.slice(5, 8), nameStyle: { font: 'pacifico', effect: 'gradient', colors: ['#f6d365', '#fda085'], shimmer: true, panel: { style: 'tint', shape: 'bubble' }, profileSong: song('RobSong0001', { style: 'ipod' }), pageBg: { dim: 40, blur: 2 } }, banner: picture('banner'), pageBackground: picture('page') }, 'PUT');
			await page.nav(`${base}/friends/${robin.id}`);
			await until("document.querySelector('.song-player')", 'your page');
			await page.size(1300, 1900);
			await wait(1500);
			await page.shot(join(folder, 'mine.png'));
			await check("a song being tried leaves the profile's own player still", async () => {
				await edit();
				await findSong();
				await page.eval("document.querySelectorAll('.song-thumb-btn')[1].click()");
				await until(async () => (await heard()) === 'AnnSong0001', 'it playing');
				await wait(2000);
				assert.equal(await page.eval("document.querySelector('[role=\"slider\"][aria-label=\"Song position\"]').getAttribute('aria-valuenow')"), '0');
				await press('Cancel', "document.querySelector('.edit')");
				await until(async () => !(await editing()), 'the editor closed');
			});
			await edit();
			for (const [name, words] of [['about', 'About'], ['name', 'Name'], ['banner', 'Banner'], ['background', 'Page background'], ['song', 'Theme song'], ['favorites', 'Favorites']]) {
				await tab(words);
				await wait(700);
				await page.shot(join(folder, `edit-${name}.png`));
			}
			await page.size(390, 2300, true);
			for (const [name, words] of [['song', 'Theme song'], ['banner', 'Banner']]) {
				await tab(words);
				await wait(700);
				await page.shot(join(folder, `edit-${name}-phone.png`));
			}
			await page.size(1300, 1000);

			/* ---------------------------------------------------------- songs for the whole house */

			await api('/api/profile-language', { app: 'de' });
			await check('in German a friend is said to be watching, not you', async () => {
				await page.nav(`${base}/?cat=friends`);
				const card = () => page.eval("[...document.querySelectorAll('.friends li, .friends article, .friends .card')].map((one) => one.innerText.replace(/\\s+/g, ' ')).find((one) => one.includes('The Long Show')) ?? ''");
				await until(async () => /The Long Show/.test(await card()), "Ann's card");
				await until(async () => !/Watching/.test(await card()), 'it in German');
				assert.ok(/Schaut/.test(await card()) && !/Schaue ich/.test(await card()), await card());
				await page.nav(`${base}/friends/${ann.id}`);
				await until(async () => /The Long Show/.test((await text('.now')) ?? '') && !/Watching/.test(await text('.now')), 'her page in German');
				assert.equal(await text('.now'), 'Schaut The Long Show S1E4');
			});
			await api('/api/profile-language', { app: 'en' });

			const { id: cleo } = await api('/api/profiles', { action: 'add', name: 'Cleo' });
			const dev = await friends.person('Dev');
			await dev.ask('profile', { bio: '', color: '', favorites: [], nameStyle: { font: '', effect: 'solid', colors: [], profileSong: song('DevSong0001') } }, 'PUT');
			keep('DevSong0001');
			const as = async (profile) => {
				await page.headers(profile ? { 'x-forwarded-for': '192.168.1.77' } : {});
				await page.cookie('catalog_profile', String(profile), base);
			};
			const songsAsked = async () => {
				await page.nav(`${base}/?cat=friends`);
				await until("document.querySelector('.friends') && !document.body.innerText.includes('…')", 'the Friends page').catch(() => {});
				await wait(1500);
			};
			await check("two in the house: neither's Friends page throws away songs of the other's friends", async () => {
				await as(cleo);
				await page.nav(`${base}/new`);
				await until("document.readyState === 'complete'", 'Home');
				await befriend(dev);
				await songsAsked();
				assert.ok(kept('AnnSong0001') && kept('DevSong0001'), "after Cleo's");
				await as(0);
				await songsAsked();
				assert.ok(kept('AnnSong0001') && kept('DevSong0001'), "after Robin's");
			});
			await check('Play on a phone, before the song is kept: fetched, then heard there and not on the computer', async () => {
				await dev.ask('profile', { bio: '', color: '', favorites: [], nameStyle: { font: '', effect: 'solid', colors: [], profileSong: song('DevSong0002') } }, 'PUT');
				await as(cleo);
				await page.nav(`${base}/new`);
				await until("document.readyState === 'complete'", 'Home');
				await page.eval("localStorage.setItem('catalog:profile-music', '0')");
				told.length = 0;
				await profileOf(dev);
				await until("document.querySelector('.song-player')", 'the song');
				await page.eval("document.querySelector('.song-slot button[aria-label=\"Play profile song\"]').click()");
				await wait(1200);
				/** (Fetching ahead is no sound: 'cache' and 'prefetch'.) */
				const what = () => [...new Set(told.map((one) => one.action))].filter((one) => one !== 'prefetch').join();
				assert.equal(what(), 'cache');
				keep('DevSong0002');
				await until(async () => (await heard()) === 'DevSong0002', 'it on the phone');
				await go('/new');
				await wait(600);
				assert.equal(await heard(), '');
				assert.equal(what(), 'cache');
			});
			const errors = page.problems.filter((one) => /pageerror|exception|Uncaught/i.test(one));
			assert.deepEqual(errors, []);
		}
	});
} finally {
	await friends.stop();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
