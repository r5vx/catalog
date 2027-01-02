/**
 * Comments under a title and "Recommend to a friend": the friends server's comments and the ones on this computer kept
 * apart, what's refused or can't be reached is said, and nothing begun on one title turns up on the next. With a local
 * copy of the friends server (friends-server.mjs); nothing goes out but TMDB's small answers.
 *
 *   npm run build                                                     (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/comments-test.mjs <a library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { friendsServer } from './friends-server.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'comments');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
const inLibrary = (work) => {
	const db = new DatabaseSync(library, { timeout: 10_000 });
	try {
		return work(db);
	} finally {
		db.close();
	}
};
const friends = await friendsServer({ library, folder });

const [MATRIX, RELOADED] = ['/title/tmdb/movie%3A603', '/title/tmdb/movie%3A604'];
const tkey = 'tmdb:movie:603';
const review = (id, text, spoiler) => ({ node: { id, author: { nickName: `Reader ${id}` }, authorRating: 8, submissionDate: '2020-05-01', spoiler, summary: { originalText: text } } });
let failed = 0;
try {
	await offlineRun({
		library,
		work: folder,
		answers: [['graphql.imdb.com', { data: { title: { reviews: { edges: [review('rw1', 'He was dead all along', true), review('rw2', 'Long. '.repeat(120), false)] } } } }]],
		async test(page, base) {
			await page.size(1300, 900);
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
			/** The comment with these words, as it's drawn; '' when it isn't there. */
			const item = (words) => `[...document.querySelectorAll('.cs-item')].findLast((one) => one.innerText.includes(${JSON.stringify(words)}))`;
			const shown = (words) => page.eval(`${item(words)}?.innerText.replace(/\\s+/g, ' ') ?? ''`);
			const press = (words, inside = 'document') => page.eval(`(() => { const b = [...${inside}.querySelectorAll('button')].find((b) => b.offsetParent && b.innerText.trim() === ${JSON.stringify(words)}); b?.click(); return Boolean(b); })()`);
			const kept = () => inLibrary((db) => db.prepare('SELECT count(*) AS n FROM local_comments WHERE tkey = ?').get(tkey).n);
			const votes = () => inLibrary((db) => db.prepare('SELECT count(*) AS n FROM local_comment_votes').get().n);
			const box = () => page.eval("document.querySelector('.cs-composer textarea')?.value ?? null");
			const write = async (words) => {
				await page.eval("document.querySelector('.cs-composer textarea').focus()");
				await page.type(words);
			};
			/** To another page as a click on a link does, with nothing loaded anew. */
			const go = async (href) => {
				await page.eval(`(() => { const a = Object.assign(document.createElement('a'), { href: ${JSON.stringify(href)} }); document.body.append(a); a.click(); a.remove(); })()`);
				await until(`location.pathname === ${JSON.stringify(decodeURI(href))} || location.pathname === ${JSON.stringify(href)}`, href);
				await comments();
			};
			const comments = async () => {
				await until("(document.querySelector('.comments-shell')?.scrollIntoView(), document.querySelector('.comments-shell'))", 'the comments');
				await until("!document.querySelector('.comments-shell').innerText.includes('Loading')", 'them loaded', 25);
			};

			// (Written before this Catalog went online; it has the number the friends server's first one gets too.)
			await page.nav(`${base}/settings`);
			assert.deepEqual(await api('/api/comments', { tkey, body: 'Kept on this computer' }), { ok: true });
			await api('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
			const ann = await friends.person('Ann');
			const mine = await api('/api/online/c/friends/code', {});
			await ann.ask('friends/add', { code: mine.code });
			await api('/api/online/c/friends/answer', { from: ann.id, yes: true });

			await page.nav(`${base}${MATRIX}`);
			await comments();
			await check('one written before going online is still there, marked', async () => {
				const mine = await shown('Kept on this computer');
				assert.ok(mine.includes('You') && mine.includes('Only on this computer'), mine);
			});
			await check('a comment is posted, and answered', async () => {
				await write('A fine film');
				await press('Post');
				await until(() => shown('A fine film'), 'it on the page');
				assert.equal(await box(), '');
				const { comments: there } = await ann.ask(`comments?tkey=${tkey}`);
				assert.deepEqual(there.map((one) => [one.id, one.body, one.name]), [[1, 'A fine film', 'Robin']]);
				await ann.ask('comments', { tkey, body: 'I agree', parentId: 1 });
				await ann.ask('comments', { tkey, body: 'So much', parentId: 1 });
				await press('Newest');
				await until(async () => /A fine film.*I agree.*So much/.test(await shown('A fine film')), 'the answers under it, in the order they were said');
			});
			await check('a vote goes to the comment it was given to', async () => {
				await page.eval(`${item('A fine film')}.closest('.cs-feed > .cs-item').querySelector('.cs-act').click()`);
				await until(async () => (await ann.ask(`comments?tkey=${tkey}`)).comments.find((one) => one.id === 1).votes === 1, 'the vote on the server');
				assert.equal(votes(), 0);
			});
			await check('web reviews\' View on links are quiet text links, not pill buttons', async () => {
				await until("document.querySelectorAll('.cs-site-btn').length > 0", 'the web review links');
				const links = await page.eval(`[...document.querySelectorAll('.cs-site-btn')].map((a) => { const s = getComputedStyle(a); return { text: a.innerText.trim(), href: a.href, border: s.borderTopWidth, background: s.backgroundColor, radius: s.borderRadius, decoration: s.textDecorationLine, weight: Number(s.fontWeight) }; })`);
				assert.ok(links.length >= 1, JSON.stringify(links));
				for (const look of links) {
					assert.match(look.text, /^View on \S+/);
					assert.match(look.href, /^https:\/\//);
					assert.equal(look.border, '0px', JSON.stringify(look));
					assert.equal(look.background, 'rgba(0, 0, 0, 0)', JSON.stringify(look));
					assert.equal(look.radius, '0px', JSON.stringify(look));
					assert.equal(look.decoration, 'none', JSON.stringify(look));
					assert.ok(look.weight <= 500, JSON.stringify(look));
				}
			});
			await page.shot(join(folder, 'comments.png'));
			await check('deleting one asks first, and leaves the others alone', async () => {
				const remove = () => press('Delete', `${item('A fine film')}.closest('.cs-feed > .cs-item')`);
				await remove();
				await until("document.body.innerText.includes('Delete this comment?')", 'the question');
				await press('Cancel');
				await wait(400);
				assert.ok(await shown('A fine film'));
				await remove();
				await until("document.body.innerText.includes('Delete this comment?')", 'the question');
				await press('Delete', "document.querySelector('[role=\"dialog\"], [role=\"alertdialog\"], .dialog, dialog')");
				await until(async () => !(await shown('A fine film')), 'it gone');
				assert.ok(!(await ann.ask(`comments?tkey=${tkey}`)).comments.some((one) => one.id === 1));
				assert.ok((await shown('Kept on this computer')) && (await shown('I agree')), 'the one on this computer, and the answers');
			});
			await check('the friends server is away: said, and what was written stays to be sent', async () => {
				await friends.stop();
				try {
					await write('Sent later');
					await press('Post');
					await until(async () => (await page.eval("document.querySelector('.cs-err')?.innerText ?? ''")) === "The server couldn't be reached", 'why it was not posted');
					assert.equal(await box(), 'Sent later');
					assert.equal(kept(), 1, 'not kept here as if it were posted');
					await press('Top');
					await until("[...document.querySelectorAll('.cs-muted')].some((one) => one.innerText.includes(\"The server couldn't be reached\"))", 'why the others are not there');
					assert.ok(await shown('Kept on this computer'));
				} finally {
					await friends.start();
				}
				await press('Try again', "document.querySelector('.comments-shell')");
				await until(() => shown('I agree'), 'the others back');
			});
			await check('a review that gives the story away waits for a click, a long one is cut short', async () => {
				assert.ok(!(await shown('He was dead all along')));
				await page.eval("document.querySelector('.web-feed .cs-spoiler').click()");
				await until(() => shown('He was dead all along'), 'it after the click');
				const long = async () => (await shown('Long. Long.')).length;
				const before = await long();
				await press('Read more', item('Long. Long.'));
				await until(async () => before < 500 && (await long()) > 700, `all of the long one (${before})`);
			});

			const recommend = async () => {
				await page.eval("document.querySelector('.rec-wrap > button').click()");
				await until("document.querySelector('.rec-send')", 'who to send it to');
			};
			await check('another title: nothing begun on the last one comes along', async () => {
				await recommend();
				await press('Send', "document.querySelector('.rec-pop')");
				await until("document.querySelector('.rec-send').disabled", 'sent');
				await page.eval(`${item('I agree')}.querySelector('.cs-act:nth-child(2)').click()`);
				assert.ok(await page.eval("Boolean(document.querySelector('.cs-reply-banner'))"));
				await go(RELOADED);
				assert.equal(await box(), '');
				assert.ok(!(await page.eval("Boolean(document.querySelector('.cs-reply-banner, .cs-err, .rec-pop'))")));
				await recommend();
				assert.equal(await page.eval("document.querySelector('.rec-send').disabled"), false);
				await press('Send', "document.querySelector('.rec-pop')");
				await until("document.querySelector('.rec-send').disabled", 'sent too');
				assert.deepEqual((await ann.ask('notifications')).items.map((one) => one.href).sort(), [MATRIX, RELOADED].map(decodeURIComponent).sort());
				await page.shot(join(folder, 'recommend.png'));
				await page.key('Escape');
			});
			await check('and back there, the comment begun is still in the box', async () => {
				await go(MATRIX);
				assert.equal(await box(), 'Sent later');
				await press('Post');
				await until(() => shown('Sent later'), 'it posted now');
			});
			await check('not online: comments stay on this computer, and can be voted on and deleted there', async () => {
				await api('/api/online', { action: 'disconnect' });
				await page.nav(`${base}${MATRIX}`);
				await comments();
				assert.ok(!(await shown('I agree')) && !(await page.eval("document.querySelector('.comments-shell').innerText.includes('reached')")));
				await page.eval(`${item('Kept on this computer')}.querySelector('.cs-act').click()`);
				await until(() => votes() === 1, 'the vote here');
				await press('Delete', item('Kept on this computer'));
				await until("document.body.innerText.includes('Delete this comment?')", 'the question');
				await press('Delete', "document.querySelector('[role=\"dialog\"], [role=\"alertdialog\"], .dialog, dialog')");
				await until(() => kept() === 0 && votes() === 0, 'both gone here');
				await page.eval("document.querySelector('.rec-wrap > button').click()");
				await until("document.querySelector('.rec-pop')?.innerText.includes('Connect Catalog Online')", 'why there is nobody to send it to');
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
