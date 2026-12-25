/**
 * Settings → Library → Restore a backup, on a copy of a library in a hidden browser:
 *   node scripts/dev/restore-test.mjs <library copy> <scratch folder>
 * Needs a build. Backs the copy up, changes it, and restores it: everything back as it was, the settings
 * never touched, a safety copy that undoes it, and nothing changed by a file that isn't whole.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { offlineRun, wait } from './offline-run.mjs';

const [from, scratch] = process.argv.slice(2);
if (!from || !scratch) throw new Error('Say which library copy, and a scratch folder.');
const work = join(resolve(scratch), 'restore');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const library = join(work, 'library.db');
copyFileSync(from, library);

let passed = 0;
let failed = 0;
const check = (name, ok, got) => {
	if (ok) passed++;
	else failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` · ${JSON.stringify(got).slice(0, 400)}`}`);
};

/** Our own look at the file, beside the server's. */
const look = (work) => {
	const db = new DatabaseSync(library, { timeout: 10_000 });
	try {
		return work(db);
	} finally {
		db.close();
	}
};
const settings = () => look((db) => JSON.stringify(db.prepare('SELECT * FROM settings ORDER BY key').all()));
const triggers = () => look((db) => JSON.stringify(db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all()));

look((db) => {
	db.exec(`
		INSERT OR REPLACE INTO settings (key, value) VALUES ('restore-test', 'mine');
		INSERT INTO profiles (id, name, color) VALUES (7, 'Robin', '#5b8def');
		INSERT INTO profile_titles (profile, source, source_id, title, category, status) VALUES (7, 'tmdb', 'tv:1', 'A show', 'tv', 'watching');
		UPDATE watch_progress SET share_key = 'here-only', fid = 5, sub_delay = 1.5;
	`);
	// Nothing for Catalog to look up by itself meanwhile (src/lib/server/backfill.ts): that would count as a change.
	db.exec(`
		UPDATE entries SET details_checked_at = COALESCE(details_checked_at, created_at), scores_checked_at = COALESCE(scores_checked_at, created_at);
		DELETE FROM entry_cast WHERE ord = 0 AND person_id > (SELECT MIN(person_id) FROM entry_cast one WHERE one.entry_id = entry_cast.entry_id AND one.ord = 0);
	`);
});

await offlineRun({
	library,
	work,
	async test(page, base) {
		const backupNow = async () => (await fetch(`${base}/api/export?format=json`)).json();
		/** A backup as text, without its time and which fixes ran: the same twice when nothing changed. */
		const same = ({ exportedAt, oneTimeFixes, ...rest }) => JSON.stringify(rest);
		const put = async (body, headers = {}) => {
			const response = await fetch(`${base}/api/restore`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
			return { status: response.status, ...(await response.json()) };
		};
		const post = async (pass, headers = {}) => {
			const response = await fetch(`${base}/api/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ pass }) });
			return { status: response.status, ...(await response.json()) };
		};
		const safety = () => (existsSync(join(work, 'backups')) ? readdirSync(join(work, 'backups')) : []).filter((one) => one.startsWith('library-before-restore-'));

		const first = await backupNow();
		check('the backup has the library in it', first.entries.length > 0 && first.profiles.length === 1 && !('settings' in first));
		const triggersBefore = triggers();

		/* ---- the library changes afterwards */
		look((db) => {
			const some = db.prepare('SELECT id, source, source_id, title FROM entries LIMIT 40').all();
			for (const { id } of some.slice(1)) db.prepare('DELETE FROM entries WHERE id = ?').run(id);
			db.prepare("UPDATE entries SET title = 'Changed since', rating = 1, status = 'dropped' WHERE id = ?").run(some[0].id);
			db.prepare("INSERT INTO entries (category_id, title, status, created_at, updated_at) SELECT category_id, 'Added since', 'completed', created_at, updated_at FROM entries LIMIT 1").run();
			db.exec("DELETE FROM notes; DELETE FROM profiles; DELETE FROM profile_titles; DELETE FROM watch_progress WHERE rowid % 2; UPDATE watch_progress SET \"current_time\" = 1");
			const gone = some.find((one, at) => at && one.source_id);
			db.prepare('INSERT OR REPLACE INTO library_removed (profile, source, source_id, removed_at) VALUES (0, ?, ?, ?)').run(gone.source, gone.source_id, Date.now());
		});
		const changed = await backupNow();
		const before = settings();
		check('changed since', same(changed) !== same(first));

		/* ---- files that aren't a whole backup */
		const text = JSON.stringify(first);
		const copy = () => JSON.parse(text);
		const wrong = {
			'half a file': text.slice(0, text.length / 2),
			'not JSON': 'hello',
			'a list': '[]',
			'a share file': await (await fetch(`${base}/api/export?format=share`)).text(),
			'no titles in it at all': { ...copy(), entries: undefined },
			'nothing in it': { categories: [], entries: [], tags: [], entryTags: [] },
			'the same title number twice': { ...copy(), entries: [...first.entries, first.entries[0]] },
			'a title without a name': { ...copy(), entries: first.entries.map((one, at) => (at ? one : { ...one, title: null })) },
			'a title on a shelf that isn’t there': { ...copy(), entries: first.entries.map((one, at) => (at ? one : { ...one, category_id: 9999 })) },
			'a row that isn’t one': { ...copy(), notes: ['x'] },
			'from a newer Catalog': { ...copy(), formatVersion: 2 }
		};
		for (const [what, file] of Object.entries(wrong)) {
			const answer = await put(file);
			check(`refused: ${what}`, answer.status === 400 && answer.error && !answer.pass, answer);
		}
		check('nothing changed by any of them', same(await backupNow()) === same(changed) && !safety().length);

		/* ---- who may */
		check('not from a phone', (await put('{}', { 'x-forwarded-for': '10.0.0.5' })).status === 403 && (await post('x', { 'x-forwarded-for': '10.0.0.5' })).status === 403);
		check('not without picking a file first', (await post('nonsense')).status === 409);

		/* ---- the page */
		const file = join(work, 'my backup.json');
		// A settings table slipped into the file: never read.
		writeFileSync(file, JSON.stringify({ ...first, settings: [{ key: 'restore-test', value: 'theirs' }] }));
		const open = async () => {
			await page.nav(`${base}/settings/library?tab=backup`);
			for (let i = 0; i < 60 && !(await page.eval(`!!document.querySelector('input[type=file]')`).catch(() => false)); i++) await wait(150);
			await wait(500);
		};
		const choose = async (path) => {
			const { result } = await page.send('Runtime.evaluate', { expression: `document.querySelector('input[type=file][accept*=json]')` });
			await page.send('DOM.setFileInputFiles', { files: [path], objectId: result.result.objectId });
			for (let i = 0; i < 60 && !(await page.eval(`!!document.querySelector('.found, .msg.bad')`)); i++) await wait(150);
		};
		const press = (label) => page.eval(`(() => { const b = [...document.querySelectorAll('button')].filter((one) => one.textContent.trim() === ${JSON.stringify(label)}).pop(); b?.click(); return !!b; })()`);
		for (const [width, height, phone] of [[1440, 1000, false], [390, 844, true]]) {
			await page.size(width, height, phone);
			await open();
			await choose(file);
			await wait(300);
			await page.shot(join(work, `restore-${width}.png`));
			check(`nothing wider than the page at ${width}`, await page.eval('document.documentElement.scrollWidth <= innerWidth'));
		}
		const shown = await page.eval(`document.querySelector('.found table').innerText`);
		check('what is in it, beside what is here', shown.includes(first.entries.length.toLocaleString('en-US')) && shown.includes(changed.entries.length.toLocaleString('en-US')), shown);
		check('asks first', (await press('Restore this backup')) && (await wait(300), await page.eval(`!!document.querySelector('[role=alertdialog]')`)));
		await press('Cancel');
		await wait(200);
		check('Cancel changes nothing', same(await backupNow()) === same(changed));
		if (!(await page.eval(`!!document.querySelector('.found')`))) await choose(file);
		await press('Restore this backup');
		await wait(300);
		await press('Restore');
		for (let i = 0; i < 80 && !(await page.eval(`!!document.querySelector('.msg.good, .msg.bad')`)); i++) await wait(150);
		check('says it is done', await page.eval(`!!document.querySelector('.msg.good')`), await page.eval(`document.querySelector('.msg')?.innerText`));

		/* ---- the library afterwards */
		check('everything is back as it was', same(await backupNow()) === same(first));
		check('the settings were never touched', settings() === before);
		check('titles keep the day they were watched', JSON.stringify((await backupNow()).entries.map((one) => one.watched_at)) === JSON.stringify(first.entries.map((one) => one.watched_at)));
		check('its own rules are all still there', triggers() === triggersBefore);
		const copies = look((db) => db.prepare("SELECT COUNT(*) AS n, SUM(share_key = 'here-only') AS kept FROM watch_progress").get());
		check('which copy played last stays, where it is still known', copies.kept > 0 && copies.kept < copies.n, copies);
		check('a title that is back is not down as removed', look((db) => db.prepare('SELECT COUNT(*) AS n FROM library_removed r JOIN entries e USING (source, source_id)').get().n) === 0);
		check('the library file is whole', look((db) => Object.values(db.prepare('PRAGMA integrity_check').get())[0]) === 'ok');
		check('two safety copies: the file and a backup', safety().length === 2, safety());

		/* ---- undoing it */
		const undo = join(work, 'backups', safety().find((one) => one.endsWith('.json')));
		await open();
		await choose(undo);
		await press('Restore this backup');
		await wait(300);
		await press('Restore');
		for (let i = 0; i < 80 && !(await page.eval(`!!document.querySelector('.msg.good, .msg.bad')`)); i++) await wait(150);
		check('the safety copy undoes it', same(await backupNow()) === same(changed));

		/* ---- no safety copy, no restore */
		rmSync(join(work, 'backups'), { recursive: true, force: true });
		writeFileSync(join(work, 'backups'), 'in the way');
		const pass = (await put(text)).pass;
		check('without a safety copy nothing is restored', (await post(pass)).status === 500 && same(await backupNow()) === same(changed));
		rmSync(join(work, 'backups'), { force: true });

		/* ---- an older backup, from before progress and profiles were in it */
		const older = Object.fromEntries(['exportedAt', 'formatVersion', 'categories', 'entries', 'tags', 'entryTags', 'notes', 'people', 'entryCast'].map((key) => [key, first[key]]));
		const progress = JSON.stringify((await backupNow()).watchProgress);
		check('an older backup goes in', (await post((await put(older)).pass)).status === 200);
		const now = await backupNow();
		check('and what it never had stays', now.entries.length === first.entries.length && JSON.stringify(now.watchProgress) === progress);

		check('the library still opens', (await (await fetch(`${base}/?library=1`)).text()).includes('class="card'));
		check('no errors on any page', !page.problems.length, page.problems);
	}
});
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
