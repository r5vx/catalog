/**
 * "Recently used" under every place a picture is picked (src/lib/server/recentPictures.ts): one taken away can be picked
 * again, the same file isn't kept twice, at most eight, and a profile's own are that profile's. After a build:
 *   node scripts/dev/recent-pictures-test.mjs <library copy> <scratch folder>
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { offlineRun, wait } from './offline-run.mjs';

const [library, work] = process.argv.slice(2);
if (!library || !work) throw new Error('A library copy and a scratch folder, please');
// (In a folder of its own: its pictures are kept beside the library.)
const home = join(work, 'home');
rmSync(home, { recursive: true, force: true });
mkdirSync(home, { recursive: true });
copyFileSync(library, join(home, 'library.db'));
const files = () => (existsSync(join(home, 'media')) ? readdirSync(join(home, 'media')) : []);

/** A plain picture of one color. */
function picture(color, w = 64, h = 64) {
	const part = (type, data) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc32(body), body.length + 4);
		return out;
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(w, 0);
	head.writeUInt32BE(h, 4);
	head[8] = 8;
	head[9] = 2;
	const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from(color)))]);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), part('IEND', Buffer.alloc(0))]);
}

let bad = 0;
const check = (what, ok, more = '') => {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  ${JSON.stringify(more)}`}`);
	if (!ok) bad++;
};

await offlineRun({
	library: join(home, 'library.db'), work,
	async test(page, base) {
		const send = async (kind, color, name = 'a.png') => {
			const form = new FormData();
			form.set('file', new File([picture(color)], name, { type: 'image/png' }));
			if (kind) form.set('kind', kind);
			return (await fetch(`${base}/api/media`, { method: 'POST', body: form, headers: { origin: base } }).then((r) => r.json())).url;
		};
		const recent = async (kind) => (await fetch(`${base}/api/media/recent?kind=${kind}`).then((r) => r.json())).pictures;
		const act = (action, fields) => {
			const form = new FormData();
			for (const [key, value] of Object.entries(fields)) form.set(key, value);
			return fetch(`${base}/settings/personalization?/${action}`, { method: 'POST', body: form, headers: { origin: base, 'x-sveltekit-action': 'true' } }).then((r) => r.json());
		};
		const until = async (code, ms = 10_000) => {
			for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await page.eval(code).catch(() => false)) return true;
			return false;
		};
		await page.size(1500, 950);
		const shown = (kind) => page.eval(`[...document.querySelectorAll('.recent li.${kind} .use img')].map((i) => new URL(i.src).pathname)`);

		/* ---------------- the background, through the page itself */
		await act('removeBackground', {});
		const before = await recent('background');
		const red = await send('background', [200, 30, 30]);
		check('one sent is on the list', (await recent('background'))[0] === red);
		check('the same file again is the same one', (await send('background', [200, 30, 30], 'b.png')) === red);
		await act('saveBackground', { image: red, dim: '50', blur: '0' });
		await page.nav(`${base}/settings/personalization`);
		await until("document.querySelector('main')");
		await wait(1200);
		check("the one in use isn't offered", !(await shown('background')).includes(red), await shown('background'));
		await act('removeBackground', {});
		await page.nav(`${base}/settings/personalization?again`);
		check('taken away, it is', await until(`[...document.querySelectorAll('.recent li.background img')].some((i) => i.src.endsWith('${red}'))`), await shown('background'));
		await page.eval("document.querySelector('.recent li.background').scrollIntoView({ block: 'center' })");
		await wait(300);
		await page.shot(join(work, 'background.png'));
		await page.eval(`[...document.querySelectorAll('.recent li.background')].find((li) => li.querySelector('img').src.endsWith('${red}')).querySelector('.use').click()`);
		check('one click has it back', await until(`!document.querySelector('.recent li.background img[src$="${red}"]')`) && (await fetch(`${base}/settings/personalization`).then((r) => r.text())).includes(red));

		/* ---------------- no more than eight, the oldest go */
		for (let n = 0; n < 9; n++) await send('logo', [n * 20, 90, 120]);
		check('eight at most', (await recent('logo')).length === 8, await recent('logo'));
		const icon = await send('icon', [10, 200, 90]);
		check('each place has its own', (await recent('icon')).includes(icon) && !(await recent('logo')).includes(icon));
		const kept = files().length;
		await fetch(`${base}/api/media/recent`, { method: 'DELETE', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ kind: 'background', url: red }) });
		check("taken off the list, a background's file stays (it may be in use)", !(await recent('background')).includes(red) && files().length === kept);

		/* ---------------- a profile's picture: only here to be picked again */
		const face = await send('avatar', [240, 200, 20]);
		check("a profile picture's file is marked as only for this", /\/recent-/.test(face) && files().some((f) => face.endsWith(f)), face);
		for (let n = 0; n < 8; n++) await send('avatar', [n * 25, 10, 10]);
		check('off the list, its file is gone', !files().some((f) => face.endsWith(f)) && (await recent('avatar')).length === 8);
		const note = await send('', [1, 2, 3]);
		check("a note's picture is on no list", Boolean(note) && !(await Promise.all(['background', 'logo', 'icon', 'avatar', 'banner', 'page'].map(recent))).flat().includes(note));
		check('an address from elsewhere is refused', (await fetch(`${base}/api/media/recent?kind=notes`)).status === 400);
		await page.size(390, 844, true);
		await page.nav(`${base}/settings/personalization?phone`);
		await until("document.querySelector('.layout-card')");
		await page.eval("[...document.querySelectorAll('.layout-card')].find((b) => b.querySelector('.layout-label')?.textContent.trim() === 'Picture').click()");
		check('logo recents show under Picture on a phone', await until("document.querySelector('.recent li.logo')"), await page.eval("document.body.innerText.slice(0, 200)"));
		await page.eval("document.querySelector('.recent').scrollIntoView({ block: 'center' })");
		await wait(300);
		await page.shot(join(work, 'phone.png'));
		check('nothing is wider than a phone', await page.eval('document.documentElement.scrollWidth <= innerWidth'));
		check('there were none to begin with, or real ones', before.every((one) => one.startsWith('/media/')), before);
		check('no errors on any page', !page.problems.length, page.problems.slice(0, 3));
	}
});
console.log(bad ? `${bad} failed` : 'Recently used pictures: all as it should be');
process.exit(bad ? 1 : 0);
