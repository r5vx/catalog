/**
 * What goes wrong is told to the owner by itself (Settings → Online → Problem reports), once each: a server answer that
 * says "that didn't work", an error page, a click that couldn't be saved, manga pages that stay empty, a download that
 * failed, an update that didn't install; and what isn't a fault stays quiet. A friends server of its own; nothing goes out.
 *   npm run build                                             (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/told-problems-test.mjs <a library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { friendsServer } from './friends-server.mjs';
import { madeUpShow } from './made-up-show.mjs';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'told');
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
// (Before the friends server points the copy at itself: its prep writes onlineUrl into these settings.)
{
	const db = new DatabaseSync(library);
	db.exec("DELETE FROM downloads; DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'hideManga', 'hideAnime', 'hiddenBrowse')");
	db.close();
}
const friends = await friendsServer({ library, folder });
const FEEDBACK_TITLE = 'Feedback Show';
let madeUp;
madeUp = await madeUpShow({
	work: folder,
	answers: {
		'/api/watch/resolve': (query) => ({
			title: FEEDBACK_TITLE, tmdbId: 0, showboxId: 1, type: 'tv', shareKey: 'fb-share', streamUrl: '', fid: 1, hasToken: true, febboxAccount: 'test',
			episodes: {
				episodes: [{ season: 1, episode: 1, available: true, name: 'Feedback One', files: [{ fid: 1, quality: '1080p', size: '1 GB', name: 'Feedback.Show.S01E01.1080p.mkv' }] }],
				seasons: [1]
			},
			lastCopy: null, audioLanguage: 'English', subtitleLanguage: 'English', subtitlesWhenForeign: false, subtitlesEnglishToo: true,
			posterUrl: '', libraryEntry: null, startAt: { season: 1, episode: Number(query.get('resume_e')) || 1 }, showboxBusy: 0, fromShowbox: true, showboxStandIn: false
		}),
		'/api/watch/is-anime': () => ({ anime: false, original: 'en' }),
		'/api/watch/stream': (query) => ({ url: madeUp.link('one', query.get('share_key')) }),
		'/api/watch/sharpness': () => ({})
	}
});

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` · ${JSON.stringify(more).slice(0, 900)}`}`));
const told = () => friends.db((d) => d.prepare('SELECT title, kind, body FROM reports ORDER BY id').all());
const toldOf = async (what, tries = 40) => {
	for (let i = 0; i < tries; i++) {
		const found = told().filter((one) => what.test(one.title));
		if (found.length) return found;
		await wait(250);
	}
	return [];
};

try {
	await offlineRun({
		library,
		work,
		desktop: () => {},
		test: async (page, base) => {
			const send = (path, body, method = 'POST') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
			await page.nav(`${base}/settings/personalization`);
			await wait(1500);
			await send('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });

			// A phone leaving the player while its place is being saved drops the request. Not a server fault.
			const port = Number(new URL(base).port);
			const dropped = connect(port, '127.0.0.1');
			dropped.on('error', () => {});
			dropped.write(`POST /api/watch/progress HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"title"`);
			await wait(250);
			dropped.destroy();
			const broken = await fetch(`${base}/api/watch/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{"title"' });
			await wait(800);
			check('a dropped progress save is no report, and malformed JSON is a 400', broken.status === 400 && !told().some((one) => /watch\/progress/.test(one.title + one.body)), told());

			// (Manga's sites are cut off here: Browse's manga answers 502.)
			for (let i = 0; i < 3; i++) await fetch(`${base}/api/browse?cat=comics&page=2`);
			const answers = await toldOf(/^Server error: \/api\/browse/);
			check("an answer that says it didn't work", answers.length === 1, told());
			check('with what it said', /502/.test(answers[0]?.body ?? '') && /manga/.test(answers[0]?.body ?? ''), answers);

			await fetch(`${base}/manga/Nothing%20Like%20It?source=mangadex&chapter=abc`, { headers: { accept: 'text/html' } });
			await page.nav(`${base}/manga/Nothing%20Like%20It?source=mangadex&chapter=abc`);
			const pages = await toldOf(/^Server error: \/manga/);
			await wait(1500);
			check('an error page, once', pages.length === 1 && told().filter((one) => /^Server error: \/manga/.test(one.title)).length === 1, told().map((one) => one.title));

			await send('/api/downloads', { kind: 'film', title: 'A film nobody has', year: '2020', source: '7Movies', shareKey: 'vidrift:movie:1:0:0', fid: -1, height: 1080 });
			check('a download that failed', (await toldOf(/^Download failed: A film nobody has/, 160)).length === 1, told().map((one) => one.title));

			// A click whose answer is no. (The refusals people cause themselves stay quiet.)
			await page.nav(`${base}/settings/personalization`);
			await wait(1500);
			const clickAnswered = (status) => page.eval(`(async () => {
				const real = window.fetch;
				window.fetch = (input, init) => String(input).includes('/api/tabs') ? Promise.resolve(Response.json({ message: 'No' }, { status: ${status} })) : real(input, init);
				const row = [...document.querySelectorAll('label, button, .toggle, [role=switch]')].find((one) => /Hide manga everywhere/.test(one.textContent + (one.getAttribute('aria-label') ?? '')));
				(row?.querySelector('input, [role=switch], button') ?? row)?.click();
				await new Promise((done) => setTimeout(done, 700));
				window.fetch = real;
				return Boolean(row);
			})()`);
			check('(the switch is there)', await clickAnswered(429));
			await clickAnswered(400);
			const clicks = await toldOf(/^A click didn't work/);
			check("a click that couldn't be saved, not one that was refused", clicks.length === 1 && /400/.test(clicks[0].body), clicks);

			const quiet = told().length;
			await fetch(`${base}/api/catasong?q=x`).catch(() => {});
			await fetch(`${base}/api/watch/link?fid=1&share=x`).catch(() => {});
			await fetch(`${base}/api/nothing-here`).catch(() => {});
			await wait(1500);
			check("a busy site, the player's own lookups and a missing page are no reports", told().length === quiet, told().slice(quiet));

			// Feedback written while watching: it sits quietly in the player's Settings menu, away from the controls.
			await madeUp.into(page);
			await page.nav(`${base}/watch?${new URLSearchParams({ title: FEEDBACK_TITLE, type: 'tv', year: '2004', auto: '1', resume_s: '1', resume_e: '1' })}`);
			let playerReady = false;
			for (let i = 0; i < 120 && !playerReady; i++) {
				playerReady = await page.eval(`Boolean(document.querySelector('.player-page button[title="Settings"]'))`).catch(() => false);
				if (!playerReady) await wait(200);
			}
			check('the player opens with its options menu button (not a feedback button on the controls)', playerReady && await page.eval(`!document.querySelector('.player-page button[title="Send feedback"]')`));
			await page.eval(`document.querySelector('.player-page button[title="Settings"]').click()`);
			await wait(150);
			check('Send feedback is in the player options menu', await page.eval(`Boolean([...document.querySelectorAll('.player-page .popup .popup-item')].find((one) => one.textContent.trim() === 'Send feedback'))`));
			await page.eval(`[...document.querySelectorAll('.player-page .popup .popup-item')].find((one) => one.textContent.trim() === 'Send feedback').click()`);
			await wait(150);
			const emptyDisabled = await page.eval(`(() => {
				const box = document.querySelector('.feedback-box');
				const send = box && [...box.querySelectorAll('button')].find((one) => one.textContent.trim() === 'Send feedback');
				return Boolean(box?.querySelector('textarea') && send?.disabled);
			})()`);
			check('the feedback box opens with Send disabled while empty', emptyDisabled);
			const typed = 'The subtitles are one second late on this episode.';
			await page.eval(`(() => {
				const t = document.querySelector('.feedback-box textarea');
				const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
				set.call(t, ${JSON.stringify(typed)});
				t.dispatchEvent(new Event('input', { bubbles: true }));
				t.dispatchEvent(new Event('change', { bubbles: true }));
			})()`);
			await wait(100);
			const sentClick = await page.eval(`(() => {
				const send = [...document.querySelectorAll('.feedback-box button')].find((one) => one.textContent.trim() === 'Send feedback');
				if (!send || send.disabled) return false;
				send.click();
				return true;
			})()`);
			check('Send feedback sends the typed note', sentClick);
			let sentSeen = false;
			let feedbackRow = null;
			for (let i = 0; i < 60 && !sentSeen; i++) {
				sentSeen = await page.eval("Boolean(document.querySelector('.feedback-status')?.textContent?.includes('Report sent.'))").catch(() => false);
				feedbackRow = told().find((one) => one.kind === 'feedback' && one.title.includes('The subtitles are one second late'));
				if (!sentSeen || !feedbackRow) {
					sentSeen = false;
					await wait(200);
				}
			}
			check('the feedback box says it was sent', sentSeen);
			check('the owner gets a feedback report with the message and player details', Boolean(feedbackRow) && /The subtitles are one second late/.test(feedbackRow.body) && /Feedback Show/.test(feedbackRow.body) && /Feedback\.Show\.S01E01/.test(feedbackRow.body) && /"position"/.test(feedbackRow.body), feedbackRow);
			console.log('     told:', told().map((one) => one.title).join(' | '));
		}
	});
} finally {
	madeUp.close();
	await friends.stop();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
