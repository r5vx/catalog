/**
 * Watching together and whispers: this Catalog's own room with nobody in it, a friend who joins, pauses, talks and
 * leaves, the server gone for a moment, the mini player's window, invites, the Messages page, watching along, a look at
 * another page, and the TV's Friends screen. The friends are only
 * their requests to a local copy of the friends server (friends-server.mjs), the show doesn't exist
 * (made-up-show.mjs): nothing goes out.
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/rooms-test.mjs <a library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { friendsServer } from './friends-server.mjs';
import { madeUpShow } from './made-up-show.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'rooms');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
{
	const db = new DatabaseSync(library, { timeout: 10_000 });
	db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key IN ('ownerSessionHash', 'inventoryOn', 'uiLanguage', 'tailscaleWithCatalog')");
	db.close();
}
const friends = await friendsServer({ library, folder });

const file = (episode) => ({ fid: 500 + episode, quality: '1080p', size: '1.2 GB', name: `Room.Show.S01E0${episode}.1080p.mkv` });
const madeUp = await madeUpShow({
	work,
	answers: {
		'/api/watch/resolve': (query) => ({
			title: query.get('title'), tmdbId: 0, showboxId: 1, type: 'tv', shareKey: 'room-share', streamUrl: '', fid: 501, hasToken: true, febboxAccount: 'test',
			episodes: { episodes: [1, 2, 3].map((episode) => ({ season: 1, episode, available: true, name: `Part ${episode}`, files: [file(episode)] })), seasons: [1] },
			lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: { season: 1, episode: Number(query.get('resume_e')) || 1 }, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': () => ({ anime: false, original: 'en' }),
		'/api/watch/stream': (query) => ({ url: madeUp.link('dual', query.get('fid')) }),
		'/api/watch/sharpness': () => ({})
	}
});

const player = (title, more = {}) => `/watch?${new URLSearchParams({ title, type: 'tv', year: '2004', auto: '1', resume_s: '1', resume_e: '1', ...more })}`;
const what = (title, episode, playing, position) => ({ title, type: 'tv', year: '2004', season: 1, episode, playing, position });
const TV = 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1.0';

let failed = 0;
/** Ann's own room, later on. */
let theirs = '';
try {
	await offlineRun({
		library,
		work: folder,
		async test(page, base) {
			await madeUp.into(page);
			await friends.into(page);
			// (The look for drift comes every second here, not every five.)
			await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'const every = window.setInterval; window.setInterval = (what, ms, ...more) => every(what, ms === 5000 ? 1000 : ms, ...more);' });
			await page.size(1400, 860);
			const until = async (ok, description, seconds = 12) => {
				for (let i = 0; i < seconds * 10; i++) {
					const now = await (typeof ok === 'string' ? page.eval(ok) : ok()).catch(() => false);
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
			const api = (path, body) => page.eval(`fetch(${JSON.stringify(path)}, ${body ? `{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }` : '{}'}).then((r) => r.json())`);
			const press = (words) => page.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return Boolean(b); })()`);
			const here = (words) => `document.body.innerText.includes(${JSON.stringify(words)})`;
			const says = (words, seconds) => until(here(words), `“${words}”`, seconds);
			const video = () => page.eval(`(() => { const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby')); return v ? { at: v.currentTime, paused: v.paused, rate: v.playbackRate } : null; })()`);
			const room = () => page.eval("localStorage.getItem('catalog:room') ?? ''");
			const space = () => page.key('k', 'KeyK');
			const button = (words) => `[...document.querySelectorAll('button')].some((one) => one.offsetParent && one.textContent.trim() === ${JSON.stringify(words)})`;
			/** What the player's menu offers, opened for a moment. */
			const menu = async () => {
				const gear = `document.querySelector('.player-page [aria-label="Settings"], .player-page button[title="Settings"]')`;
				await page.eval(`${gear}.click()`);
				await until("document.querySelector('.popup-settings')", 'the settings menu');
				const labels = await page.eval("[...document.querySelectorAll('.popup-settings .popup-label')].map((one) => one.firstChild.textContent.trim())");
				await page.eval(`${gear}.click()`);
				return labels;
			};
			/** Types into the box of the corner (or the page) and sends it. */
			const say = async (words) => {
				await page.type(words);
				await page.key('Enter');
			};
			const placeholder = () => page.eval("document.querySelector('.corner .box input')?.placeholder ?? ''");

			await page.nav(`${base}/settings`);
			await api('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
			const [ann, ben, cleo] = [await friends.person('Ann'), await friends.person('Ben'), await friends.person('Cleo')];
			const mine = await api('/api/online/c/friends/code', {});
			for (const one of [ann, ben]) {
				await one.ask('friends/add', { code: mine.code });
				await api('/api/online/c/friends/answer', { from: one.id, yes: true });
			}
			const robin = (await api('/api/online/c/friends')).me.id;

			await page.nav(`${base}${player('Room Show')}`);
			let now = await madeUp.playing(page, 1);
			assert.ok(now.at > 0.5, JSON.stringify(now));
			const code = await until(room, 'a room of its own');

			await check('a room with nobody else in it takes nothing away: speed and sleep timer', async () => {
				const offers = await menu();
				assert.ok(offers.includes('Speed') && offers.includes('Sleep timer'), offers.join(', '));
				await page.eval("document.querySelector('.player-page [aria-label=\"Settings\"], .player-page button[title=\"Settings\"]').click()");
				await until("document.querySelector('.popup-settings')", 'the settings menu');
				await press('1.5×');
				await press('30 min');
				await page.eval("document.querySelector('.player-page [aria-label=\"Settings\"], .player-page button[title=\"Settings\"]').click()");
				assert.equal((await video()).rate, 1.5);
			});
			await check('a friend joins: said, back to normal speed, and no timer to pause everyone', async () => {
				assert.equal((await ann.ask(`rooms/${code}/join`, {})).status, 200);
				await says('Ann joined');
				assert.equal((await video()).rate, 1);
				const offers = await menu();
				assert.ok(!offers.includes('Speed') && !offers.includes('Sleep timer'), offers.join(', '));
			});
			await check('they pause and play: so does this one, at their place', async () => {
				await ann.ask(`rooms/${code}/state`, what('Room Show', 1, false, 30), 'PUT');
				await says('Ann pressed pause');
				assert.ok(Math.abs((await video()).at - 30) < 1 && (await video()).paused, JSON.stringify(await video()));
				await ann.ask(`rooms/${code}/state`, what('Room Show', 1, true, 30), 'PUT');
				await until(async () => !(await video()).paused, 'playing again');
			});
			await check('a pause here right after their play is told to them, and stays', async () => {
				await space();
				await until(async () => !(await ann.ask(`rooms/${code}`)).state.playing, 'paused in the room');
				await wait(1300);
				assert.ok((await video()).paused);
				await space();
				await until(async () => (await ann.ask(`rooms/${code}`)).state.playing, 'playing in the room');
			});
			await check('they say something in the room: Enter answers everyone in it', async () => {
				await ann.ask('messages', { room: code, text: 'Hello in here' });
				await says('Hello in here');
				await page.key('Enter');
				await until(async () => (await placeholder()) === 'Message the group', 'the box, to the group');
				await say('Hello Ann');
				await until(async () => (await ann.ask(`rooms/${code}?msg=`)).chat.history.some((one) => one.text === 'Hello Ann'), 'the answer in the room');
				await page.key('Escape');
			});
			await check('another friend whispers: Enter answers them, and it counts as read', async () => {
				await ben.ask('messages', { to: robin, text: 'Only for you' });
				await says('Only for you');
				await page.shot(join(folder, 'whisper.png'));
				await page.key('Enter');
				await until(async () => (await placeholder()) === 'Whisper to Ben', `the box, to Ben (${await placeholder()})`);
				await say('Only for Ben');
				await until(async () => (await ben.ask(`messages/with/${robin}`)).messages.some((one) => one.text === 'Only for Ben'), 'the answer with Ben');
				await page.key('Escape');
				assert.equal((await api('/api/online/c/messages/threads')).unread, 0);
			});
			await check('the friends server is away for a moment: a pause here stays, and reaches them after', async () => {
				await friends.stop();
				await space();
				await wait(1500);
				assert.ok((await video()).paused);
				await friends.start();
				await until(async () => !(await ann.ask(`rooms/${code}`)).state.playing, 'paused in the room');
				await space();
				await until(async () => (await ann.ask(`rooms/${code}`)).state.playing, 'playing in the room');
			});
			await check('the last one leaves: said, and the speed picked is back', async () => {
				await ann.ask(`rooms/${code}/leave`, {});
				await says('Ann left the room');
				assert.equal((await video()).rate, 1.5);
				assert.equal(await room(), code);
			});
			await check('an invite to a room that has ended says so', async () => {
				await ben.ask('messages', { to: robin, text: 'Watch together with me: room ZZZZZZ' });
				await until("Boolean(document.querySelector('.join-invite'))", 'its Join button');
				await page.eval("document.querySelector('.join-invite').click()");
				await until(`document.querySelector('.notice-line')?.innerText.includes('No such room')`, 'why it did not work');
				assert.equal(await room(), code);
			});

			await check('the mini player is in the same room, in step', async () => {
				await ann.ask(`rooms/${code}/join`, {});
				await ann.ask(`rooms/${code}/state`, what('Room Show', 1, true, 2), 'PUT');
				madeUp.slow(500);
				await page.size(480, 270);
				await page.nav(`${base}${player('Room Show', { mini: '1' })}`);
				now = await madeUp.playing(page, 1, { quiet: true });
				assert.ok(now.at > 0.5, JSON.stringify(now));
				// (A place that isn't loaded yet: once it was, the player played it again.)
				await ann.ask(`rooms/${code}/state`, what('Room Show', 1, false, 80), 'PUT');
				await until(async () => (await video()).paused && Math.abs((await video()).at - 80) < 1, 'paused at 1:20');
				await wait(3000);
				assert.ok((await video()).paused && Math.abs((await video()).at - 80) < 1, JSON.stringify(await video()));
				madeUp.slow(0);
				assert.ok((await ann.ask(`rooms/${code}`)).people.some((one) => one.id === robin));
			});
			await check('they start something else: the mini player goes along, and stays small', async () => {
				await ann.ask(`rooms/${code}/state`, what('Another Show', 1, true, 20), 'PUT');
				await until("location.search.includes('title=Another+Show')", 'the other show');
				assert.ok(await page.eval("new URLSearchParams(location.search).get('mini') === '1'"));
				now = await madeUp.playing(page, 1, { quiet: true });
				assert.ok(now.at > 15 && (await page.eval("Boolean(document.querySelector('.player-page.mini, .mini'))")), JSON.stringify(now));
				await ann.ask('messages', { room: code, text: 'Seen in the small window' });
				await says('Seen in the small window');
				await page.shot(join(folder, 'mini.png'));
			});
			await check('the big window leaves the room: so has the mini player', async () => {
				// (The other window's change, as the browser tells of it.)
				await page.eval(`localStorage.removeItem('catalog:room'); window.dispatchEvent(new StorageEvent('storage', { key: 'catalog:room' }))`);
				await ann.ask(`rooms/${code}/state`, what('Another Show', 1, false, 60), 'PUT');
				await wait(1300);
				assert.equal((await video()).paused, false);
			});

			await page.size(1400, 860);
			friends.db((db) => {
				const add = db.prepare("INSERT INTO messages (from_account, to_account, room, body, at) VALUES (?, ?, '', ?, ?)");
				for (let i = 1; i <= 90; i++) add.run(i % 3 ? ben.id : robin, i % 3 ? robin : ben.id, `Line ${i}`, Date.now() - (100 - i) * 60_000);
			});
			const lines = () => page.eval("document.querySelectorAll('.talk .lines li:not(.older)').length");
			await check('Messages: a new whisper joins the conversation, without a pop-up over it', async () => {
				await page.nav(`${base}/messages?with=${ben.id}`);
				await until(async () => (await lines()) === 60, 'the newest sixty');
				await until('Boolean(window.news)', 'listening for news');
				await wait(500);
				await ben.ask('messages', { to: robin, text: 'Right here' });
				await until(async () => (await lines()) === 61, 'the new line');
				assert.equal(await page.eval("document.querySelectorAll('.corner .shown li').length"), 0);
				await until(async () => (await api('/api/online/c/messages/threads')).unread === 0, 'read');
				assert.ok(await page.eval("(() => { const l = document.querySelector('.talk .lines'); return l.scrollHeight - l.scrollTop - l.clientHeight < 5; })()"), 'the newest line in sight');
			});
			await check('older messages stay when a new one comes, and so does the place read', async () => {
				await press('Older messages');
				await until(async () => (await lines()) > 61, 'the older ones');
				const before = await lines();
				await page.eval("document.querySelector('.talk .lines').scrollTop = 100");
				await ben.ask('messages', { to: robin, text: 'And another' });
				await until(async () => (await lines()) === before + 1, 'the new line');
				assert.ok(Math.abs((await page.eval("document.querySelector('.talk .lines').scrollTop")) - 100) < 5);
				await page.shot(join(folder, 'messages.png'));
			});
			await check('Watch along with someone whose room has ended says so, and stays', async () => {
				await ann.ask('presence', { ...what('Room Show', 1, true, 0), poster: '', room: 'YYYYYY' }, 'PUT');
				await page.nav(`${base}/?cat=friends`);
				await until(button('Watch along'), 'Watch along');
				await press('Watch along');
				await until(`document.querySelector('.notice-line')?.innerText.includes('No such room')`, 'why it did not work');
				assert.equal(await page.eval('location.pathname'), '/');
			});
			await check('and with someone who is in one goes to their place, and follows', async () => {
				theirs = (await ann.ask('rooms', what('Room Show', 2, true, 40))).code;
				await ann.ask('presence', { ...what('Room Show', 2, true, 0), poster: '', room: theirs }, 'PUT');
				await page.nav(`${base}/?cat=friends`);
				// (The list from before is shown first.)
				await says('S1E2');
				await press('Watch along');
				now = await madeUp.playing(page, 2);
				assert.ok(now.at > 38 && now.title.includes('E2'), JSON.stringify(now));
				await space();
				await until(async () => (await video()).paused, 'paused here');
				await until(async () => !(await video()).paused, 'back with them');
				assert.equal((await ann.ask(`rooms/${theirs}`)).state.by, 'Ann');
			});
			await check('in a room by its code: gone to another page they hear why, can go on, and it comes back in step', async () => {
				await page.eval('history.back()');
				await until(button('Stop watching along'), 'the Friends page');
				await press('Stop watching along');
				await until("document.querySelector('[aria-label=\"Room code\"]')", 'the box for a code');
				await page.eval("document.querySelector('[aria-label=\"Room code\"]').focus()");
				await say(theirs);
				// (Left halfway here: the place it opens at isn't told to the room.)
				await api('/api/watch/progress', { title: 'Room Show', type: 'tv', season: 1, episode: 2, year: '2004', currentTime: 70, duration: 100 });
				await ann.ask(`rooms/${theirs}/state`, what('Room Show', 2, true, 20), 'PUT');
				await until("[...document.querySelectorAll('a')].some((one) => one.textContent.trim() === 'Join in')", 'Join in');
				await page.eval("[...document.querySelectorAll('a')].find((one) => one.textContent.trim() === 'Join in').click()");
				await until(async () => (await page.eval('location.pathname')) === '/watch' && !(await video()).paused, 'playing');
				await until(async () => Math.abs((await video()).at - 23) < 5, `where they are (${JSON.stringify(await video())})`);
				assert.equal((await ann.ask(`rooms/${theirs}`)).state.by, 'Ann');
				await page.eval('history.back()');
				await until(async () => (await ann.ask(`rooms/${theirs}`)).state.waiting === 'is on another page', 'why it stopped here');
				await ann.ask(`rooms/${theirs}/state`, what('Room Show', 2, true, 60), 'PUT');
				await wait(1300);
				assert.ok((await video()).paused && (await ann.ask(`rooms/${theirs}`)).state.playing);
				await page.eval('history.forward()');
				await until(async () => !(await video()).paused && (await video()).at > 60, 'playing where they are');
				await wait(500);
				assert.equal((await ann.ask(`rooms/${theirs}`)).state.by, 'Ann');
			});

			await check('the friends server is away: said, not “No friends yet”, and it carries on when it is back', async () => {
				await friends.stop();
				await page.nav(`${base}/messages`);
				await says("The server couldn't be reached");
				assert.equal(await page.eval(here('No friends yet')), false);
				await friends.start();
				await until("document.querySelectorAll('.threads li').length === 2", 'both friends', 20);
			});

			await page.send('Emulation.setUserAgentOverride', { userAgent: TV });
			await page.size(960, 540);
			await page.cookie('catalog_profile', '0', base);
			await cleo.ask('friends/add', { code: mine.code });
			await check("TV: a yes that wasn't saved isn't said to be one", async () => {
				await page.nav(`${base}/tv/friends`);
				await says('Cleo');
				await friends.stop();
				await press('Accept');
				await says("The server couldn't be reached");
				assert.equal(await page.eval(here('is your friend now')), false);
				assert.ok(await page.eval(here('Cleo')), 'still asked');
				await friends.start();
				await press('Accept');
				await says('Cleo is your friend now');
				await page.shot(join(folder, 'tv.png'));
			});
			await check('TV: Back closes the box for a code, not the screen', async () => {
				await page.eval("[...document.querySelectorAll('[data-tv-item]')].find((one) => one.textContent.includes('Add a friend')).click()");
				await says('Their code');
				await page.key('Escape');
				await until(`!${here('Their code')}`, 'the box closed');
				assert.equal(await page.eval('location.pathname'), '/tv/friends');
				await until("document.activeElement?.closest('[data-tv-item]')?.textContent.includes('Add a friend')", 'the highlight where it was');
			});
			await check('no errors on the pages', async () => assert.deepEqual(page.problems, []));
		}
	});
} finally {
	await friends.stop();
	madeUp.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
