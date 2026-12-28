/**
 * What goes wrong is told to the owner by itself (Settings → Online → Problem reports), once each: a server answer that
 * says "that didn't work", an error page, a click that couldn't be saved, manga pages that stay empty, a download that
 * failed, an update that didn't install; and what isn't a fault stays quiet. A friends server of its own; nothing goes out.
 *   npm run build                                             (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/told-problems-test.mjs <a library copy> <scratch folder>
 */
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { friendsServer } from './friends-server.mjs';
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

let failed = 0;
const check = (name, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` · ${JSON.stringify(more).slice(0, 900)}`}`));
const told = () => friends.db((d) => d.prepare('SELECT title, body FROM reports ORDER BY id').all());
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
			check('a busy site, the player’s own lookups and a missing page are no reports', told().length === quiet, told().slice(quiet));
			console.log('     told:', told().map((one) => one.title).join(' | '));
		}
	});
} finally {
	await friends.stop();
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
