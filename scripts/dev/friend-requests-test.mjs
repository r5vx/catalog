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
			const text = () => page.eval('document.querySelector("main")?.innerText ?? document.body.innerText');
			const press = (words) => page.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(words)}); b?.click(); return Boolean(b); })()`);
			const open = async () => (await page.nav(`${base}/?cat=friends`), await wait(2500));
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
			await page.shot(join(folder, 'requests.png'));
			check('Accept', await press('Accept'));
			await wait(1200);
			check('Decline', await press('Decline'));
			await wait(1200);
			const after = await api('/api/online/c/friends');
			check('one friend, no requests left', after.friends.length === 1 && after.requests.length === 0, after);
			check('their cards are gone from Home', !(await api('/api/notifications')).items.some((c) => c.kind === 'friend'));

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
			await ben.ask('friends/add', { code: mine.code });
			await api('/api/online/c/friends/add', { code: (await person('Fay')).code });
			await open();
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

			// What friends sent stays on Home while their server doesn't answer.
			const until = async (ok) => {
				for (let i = 0; i < 60 && !(await ok()); i++) await wait(250);
				return ok();
			};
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
