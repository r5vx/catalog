// A friend's code asks them instead of adding them at once, through the real pages and a local copy of the
// friends server (meeting-local.mjs). Nothing goes out but TMDB's small answers.
//   npm run build                                                   (with CATALOG_DB on a throwaway library)
//   node scripts/dev/friend-requests-test.mjs <a library copy> <scratch folder>
// Leaves pictures of the Friends page in <scratch>/friends.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { friendsServer } from './friends-server.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'friends');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
const friends = await friendsServer({ library, folder });
const { person } = friends;

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` · ${JSON.stringify(more)}`}`));

try {
	await offlineRun({
		library,
		work,
		test: async (page, base) => {
			const api = (path, body) => page.eval(`fetch(${JSON.stringify(path)}, ${body ? `{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }` : '{}'}).then((r) => r.json())`);
			const text = () => page.eval('document.querySelector("main")?.innerText ?? document.body?.innerText ?? ""');
			const press = (words) => page.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return Boolean(b); })()`);
			const open = async () => (await page.nav(`${base}/?cat=friends`), await wait(2500));
			const waitFor = async (ok, tries = 50) => {
				for (let i = 0; i < tries; i++) {
					if (await ok().catch(() => false)) return true;
					await wait(200);
				}
				return false;
			};
			await page.size?.(1440, 900);
			await page.nav(`${base}/settings`);
			await wait(1500);
			await api('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
			const [ann, ben, cleo, dev, eli] = [await person('Ann'), await person('Ben'), await person('Cleo'), await person('Dev'), await person('Eli')];
			const mine = await api('/api/online/c/friends/code', {});

			// They type this one's code: asked, not added.
			const asked = await ann.ask('friends/add', { code: mine.code });
			check('a code asks them, and says nothing an older Catalog reads as added', asked.friends === false && asked.asked === 'Robin' && !('name' in asked), asked);
			await ben.ask('friends/add', { code: mine.code });
			check('nobody is a friend yet', (await ann.ask('friends')).friends.length === 0);
			check('who asked sees who they wait for', (await ann.ask('friends')).sent?.[0]?.name === 'Robin');
			const cards = (await api('/api/notifications')).items;
			check('a card about each, once', cards.filter((c) => c.kind === 'friend').length === 2, cards);
			await ann.ask('friends/add', { code: mine.code });
			check('asking twice is one card', (await api('/api/notifications')).items.filter((c) => c.from.name === 'Ann').length === 1);
			check("an older Catalog isn't sent a card it can't read", !(await ann.ask('notifications?lists=1')).items.some((c) => c.kind === 'friend'));

			await page.nav(`${base}/new`);
			await wait(3000);
			check('Home says who wants to be friends', /wants to be friends/.test(await text()));
			await open();
			check('both are on the Friends page', /Friend requests/i.test(await text()) && /Ann/.test(await text()) && /Ben/.test(await text()));
			const addFriends = await page.eval(`[...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.textContent.trim() === 'Add a friend').length`);
			check('with no friends yet, one Add a friend button (not a second pink one below)', addFriends === 1, addFriends);
			await page.shot(join(folder, 'requests.png'));
			check('Accept', await press('Accept'));
			await wait(1200);
			check('Decline', await press('Decline'));
			await wait(1200);
			const after = await api('/api/online/c/friends');
			check('one friend, no requests left', after.friends.length === 1 && after.requests.length === 0, after);
			check('their cards are gone from Home', !(await api('/api/notifications')).items.some((c) => c.kind === 'friend'));

			const robinId = after.me.id;

			// This one types theirs.
			await press('Add a friend');
			await wait(900);
			await page.eval(`(() => { const i = document.querySelector('.adding input'); i.value = ${JSON.stringify(cleo.code)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
			await wait(200);
			check('Send request', await press('Send request'));
			await wait(1200);
			check('says it was sent, and who is waited for', /Request sent to Cleo/.test(await text()) && /Waiting for an answer/.test(await text()), await text());
			await page.shot(join(folder, 'sent.png'));
			check('Take back', await press('Take back'));
			await wait(1000);
			check('taken back on their side', (await cleo.ask('friends')).requests.length === 0);
			await cleo.ask('friends/add', { code: mine.code });
			const both = await api('/api/online/c/friends/add', { code: cleo.code });
			check('both asked: friends at once', both.friends === true && both.name === 'Cleo', both);

			// A fuller page, for its looks.
			for (const one of [dev, eli]) {
				await one.ask('friends/add', { code: mine.code });
				await api('/api/online/c/friends/answer', { from: one.id, yes: true });
			}
			friends.db((db) => {
				const status = db.prepare('INSERT OR REPLACE INTO status (account, status, seen) VALUES (?, ?, ?)');
				status.run(ann.id, 'online', Date.now());
				status.run(cleo.id, 'away', Date.now());
				db.prepare('INSERT OR REPLACE INTO presence (account, what, at) VALUES (?, ?, ?)').run(ann.id, JSON.stringify({ title: 'A show with a rather long name to fit', type: 'tv', year: '2020', season: 2, episode: 5, poster: '', room: '' }), Date.now());
			});
			// (Whichever of the two was declined asks again; Ann is let in, so someone is watching something.)
			await ann.ask('friends/add', { code: mine.code });
			await api('/api/online/c/friends/answer', { from: ann.id, yes: true });
			// What Ann watched lately, so the Friends page has a feed to show.
			await ann.ask('activity', { items: [{ key: 'tmdb:movie:603', title: 'The Matrix', year: '1999', type: 'movie', poster: '', rating: 8, at: Date.now() }] }, 'PUT');

			// Friends' recommendations and replies stay in the Friends page history after Home clears them.
			await ann.ask('recommendations', { to: robinId, tkey: 'tmdb:movie:603', title: 'The Matrix', href: '/title/tmdb/movie%3A603', note: 'Watch this' });
			await api('/api/comments', { tkey: 'tmdb:movie:603', body: 'Robin started this' });
			const thread = await ann.ask(`comments?tkey=${encodeURIComponent('tmdb:movie:603')}`);
			const parent = thread.comments.find((one) => one.body === 'Robin started this');
			const voteBody = { title: 'The Matrix', poster: '', href: '/title/tmdb/movie%3A603' };
			await ann.ask(`comments/${parent.id}/vote`, voteBody);
			const liked = await api('/api/notifications?all=1');
			const like = liked.items.find((one) => one.kind === 'like');
			check('a like on your comment notifies you', like?.note === 'Robin started this' && like?.title === 'The Matrix' && like?.href === '/title/tmdb/movie%3A603' && like?.from?.name === 'Ann', liked);
			await ann.ask(`comments/${parent.id}/vote`, voteBody);
			const unliked = await api('/api/notifications?all=1');
			check('taking the like back removes its notification', !unliked.items.some((one) => one.kind === 'like'), unliked);
			await ann.ask(`comments/${parent.id}/vote`, voteBody);
			await ann.ask('comments', { tkey: 'tmdb:movie:603', body: 'Reply from Ann', parentId: parent.id, title: 'The Matrix', href: '/title/tmdb/movie%3A603' });
			const keptBefore = await api('/api/notifications?all=1');
			const rec = keptBefore.items.find((one) => one.kind === 'recommend' && one.note === 'Watch this');
			const reply = keptBefore.items.find((one) => one.kind === 'reply' && one.note === 'Reply from Ann');
			const keptLike = keptBefore.items.find((one) => one.kind === 'like' && one.note === 'Robin started this');
			check('history lists recommendation, reply and like before clearing, not marked cleared', rec?.cleared === false && reply?.cleared === false && keptLike?.cleared === false, keptBefore);
			check('clear all on Home', (await api('/api/notifications', { clear: true })).ok === true);
			const home = await api('/api/notifications');
			const history = await api('/api/notifications?all=1');
			check('cleared cards leave Home', !home.items.some((one) => one.id === rec?.id || one.id === reply?.id || one.id === keptLike?.id), home);
			check('cleared cards stay in Friends history, marked cleared', history.items.some((one) => one.id === rec?.id && one.cleared === true) && history.items.some((one) => one.id === reply?.id && one.cleared === true) && history.items.some((one) => one.id === keptLike?.id && one.cleared === true), history);

			await ben.ask('friends/add', { code: mine.code });
			await api('/api/online/c/friends/add', { code: (await person('Fay')).code });
			await open();
			const fullText = await text();
			check('Friends page shows the cleared recommendation, reply and like', /From friends & replies/.test(fullText) && /The Matrix/.test(fullText) && /Watch this/.test(fullText) && /Reply from Ann/.test(fullText) && /liked your comment on/.test(fullText) && /Cleared from Home/.test(fullText), fullText);
			await page.shot(join(folder, 'full.png'));
			for (const theme of ['light', 'sepia']) {
				await page.eval(`document.documentElement.dataset.theme = '${theme}'`);
				await wait(300);
				await page.shot(join(folder, `${theme}.png`));
			}
			await page.size?.(390, 844);
			await wait(500);
			check('no sideways scroll on a phone', await page.eval('document.documentElement.scrollWidth <= innerWidth + 1'));
			await page.shot(join(folder, 'phone.png'));
			check('no errors on the pages', page.problems.length === 0, page.problems);
			await page.size?.(1440, 900);
			await open();
			await waitFor(() => page.eval("Boolean(document.querySelector('.feed .who'))"));
			const who = await page.eval(`(() => { const a = document.querySelector('.feed .who'); return a ? { href: a.getAttribute('href'), text: a.innerText.trim() } : null; })()`);
			check('a username in Friends watched lately links to their profile', who?.href === `/friends/${ann.id}` && /Ann/.test(who?.text ?? ''), who);
			await page.eval("document.querySelector('.feed .who')?.click()");
			const onProfile = await waitFor(() => page.eval(`location.pathname === '/friends/${ann.id}'`));
			check('clicking that username opens their profile', onProfile, await page.eval('location.pathname'));
			await open();

			// What friends sent stays on Home while their server doesn't answer.
			const until = async (ok) => {
				for (let i = 0; i < 60 && !(await ok()); i++) await wait(250);
				return ok();
			};
			// Right-click a card in the Friends history and delete it permanently.
			await page.size?.(1440, 900);
			const openedMenu = await page.eval(`(() => {
				const card = [...document.querySelectorAll('.history .card')].find((el) => el.innerText.includes('Watch this'));
				if (!card) return false;
				card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 240, clientY: 240, button: 2 }));
				return true;
			})()`);
			await until(() => page.eval("Boolean([...document.querySelectorAll('.ctx-menu button')].find((b) => b.innerText.trim() === 'Delete permanently'))"), 'the card right-click menu');
			check('right-click opens Delete permanently', openedMenu);
			check('delete permanently from the right-click menu', await press('Delete permanently'));
			await wait(1000);
			const afterCardDelete = await api('/api/notifications?all=1');
			check('right-click delete removes the card from Friends and the server', !afterCardDelete.items.some((one) => one.id === rec?.id) && !/Watch this/.test(await text()), afterCardDelete);
			// The trash button on a card deletes it permanently too.
			const clickedTrash = await page.eval(`(() => {
				const card = [...document.querySelectorAll('.history .card')].find((el) => el.innerText.includes('liked your comment on'));
				const button = card?.querySelector('.delete-btn');
				button?.click();
				return Boolean(button);
			})()`);
			check('visible trash button on a Friends history card', clickedTrash);
			await wait(1000);
			const afterTrash = await api('/api/notifications?all=1');
			check('trash delete removes the like notification from the server', !afterTrash.items.some((one) => one.id === keptLike?.id), afterTrash);
			await ann.ask('recommendations', { to: robinId, tkey: 'tmdb:movie:604', title: 'The Reloaded', href: '/title/tmdb/movie%3A604', note: 'Another pick' });
			await open();
			check('a new recommendation appears in Friends history with Mark all read', await until(async () => /The Reloaded/.test(await text()) && /Mark all read/.test(await text())), await text());
			check('Mark all read in Friends history', await press('Mark all read'));
			await wait(800);
			const readBack = (await api('/api/notifications?all=1')).items.find((one) => one.title === 'The Reloaded');
			check('marked read at the meeting point and still not cleared', readBack?.seen === true && readBack?.cleared === false, readBack);
			await ann.ask('recommendations', { to: robinId, tkey: 'tmdb:movie:605', title: 'Home Delete', href: '/title/tmdb/movie%3A605', note: 'Remove me' });
			await page.nav(`${base}/new`);
			check('a new recommendation is on Home', await until(async () => /Remove me/.test(await text()), 'the Home notice'));
			const openedHomeMenu = await page.eval(`(() => {
				const card = [...document.querySelectorAll('.notif-card')].find((el) => el.innerText.includes('Remove me'));
				if (!card) return false;
				card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300, button: 2 }));
				return true;
			})()`);
			await until(() => page.eval("Boolean([...document.querySelectorAll('.ctx-menu button')].find((b) => b.innerText.trim() === 'Delete permanently'))"), 'the Home notice menu');
			check('right-click on a Home notice opens Delete permanently', openedHomeMenu);
			check('delete permanently from Home', await press('Delete permanently'));
			await wait(1000);
			const afterHomeDelete = await api('/api/notifications?all=1');
			check('Home right-click delete removes the notification on the server', !afterHomeDelete.items.some((one) => one.title === 'Home Delete') && !/Remove me/.test(await text()), afterHomeDelete);
			await (await person('Gus')).ask('friends/add', { code: mine.code });
			await page.nav(`${base}/new`);
			const asksOnHome = async () => /Gus\s+wants to be friends/.test(await text());
			check('a new request is on Home', await until(asksOnHome));
			await friends.stop();
			check("with the friends server away Catalog says so, not that there's nothing", (await page.eval("fetch('/api/notifications').then((r) => r.status)")) === 503);
			const goTo = async (path) => {
				await page.eval(`(() => { const a = document.createElement('a'); a.href = ${JSON.stringify(path)}; document.querySelector('.app').append(a); a.click(); a.remove(); })()`);
				await until(() => page.eval(`location.pathname === ${JSON.stringify(path)}`));
				await wait(1500);
			};
			await goTo('/downloads');
			await goTo('/new');
			check('and the request is still on Home', await asksOnHome(), await text());
			await friends.start();

			// "Show friends my library" turned off while the friends server can't be reached: taken back as soon as it can.
			const robin = (await api('/api/online/c/friends')).me.id;
			const shared = () => friends.db((db) => db.prepare('SELECT count(*) AS n FROM seen WHERE account = ?').get(robin).n);
			await api('/api/online', { action: 'switches', share: true });
			check('turned on: friends have the library at once', await until(() => shared() > 0));
			await friends.stop();
			await api('/api/online', { action: 'switches', share: false });
			await wait(1000);
			await friends.start();
			check('turned off with the server away: still there', shared() > 0);
			await api('/api/online', { action: 'hideTitle', title: 'A show', hidden: true });
			check('and gone at the next look', await until(() => shared() === 0), shared());
		}
	});
} finally {
	await friends.stop();
}
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
