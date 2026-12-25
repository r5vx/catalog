// Every right-click menu's look, and the theme-song switch, on a library copy: a pretend friend with a song on a local
// copy of the friends server (meeting-local.mjs), in a hidden Edge. Only TMDB's small answers go out. About 35 seconds.
//   npm run build                                                   (with CATALOG_DB on a throwaway library)
//   node scripts/dev/menus-test.mjs <a library copy> <scratch folder>
// Leaves pictures in <scratch>/menus (the library's own notes show in some: delete them after).
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offlineRun, wait } from './offline-run.mjs';
const [from, S] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !S || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const folder = join(S, 'menus'); rmSync(folder, { recursive: true, force: true }); mkdirSync(folder, { recursive: true });
const library = join(folder, 'library.db');
copyFileSync(from, library);
const meetingPort = process.env.CATALOG_TEST_MEETING_PORT ?? '8787';
const server = `http://127.0.0.1:${meetingPort}`;
const run = (script, ...args) => spawn(process.execPath, [join(repo, 'scripts/dev', script), ...args], { stdio: 'inherit' });
const meeting = run('meeting-local.mjs', repo, join(folder, 'meeting.db'), meetingPort);
await new Promise((d) => run('meeting-local-prep.mjs', library, server).on('exit', d));
const db = new DatabaseSync(library, { timeout: 10_000 });
db.prepare("DELETE FROM settings WHERE key IN ('febboxToken','febboxMore','tailscaleWithCatalog','publicNetworkOk')").run();
const entry = db.prepare("SELECT id FROM entries WHERE source='tmdb' LIMIT 1").get()?.id;
db.close();
let failed = 0;
const check = (n, ok, more = '') => (ok || failed++, console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}${ok ? '' : ' · ' + JSON.stringify(more)}`));
try {
	await offlineRun({ library, work: S, test: async (page, base) => {
		const api = (path, body) => page.eval(`fetch(${JSON.stringify(path)}, ${body ? `{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }` : '{}'}).then((r) => r.json())`);
		const right = (sel) => page.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => { const b = x.getBoundingClientRect(); return b.width && b.top >= 0 && b.top < innerHeight - 60; }); if (!e) return null; const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + Math.min(b.width / 2, 200), clientY: b.top + Math.min(b.height / 2, 120) })); return true; })()`);
		const menu = () => page.eval(`(() => { const m = document.querySelector('.ctx-menu'); if (!m) return null; const s = getComputedStyle(m), b = m.getBoundingClientRect(); return { text: m.innerText.split('\\n').map((x) => x.trim()).filter(Boolean), radius: s.borderRadius, pos: s.position, inside: b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, checks: [...m.querySelectorAll('[aria-checked]')].map((x) => x.innerText.trim() + '=' + x.getAttribute('aria-checked')) }; })()`);
		const see = async (name, sel, url, pause = 2200) => {
			if (url) { await page.nav(base + url); await wait(pause); }
			const found = await right(sel); await wait(250);
			const m = await menu();
			check(`${name}: menu`, Boolean(m && m.radius === '12px' && m.pos === 'fixed' && m.inside), { found, m });
			check(`${name}: no stray symbols`, Boolean(m) && !m.text.some((t) => /[▶✓↻★☆]/.test(t)), m?.text);
			console.log('     ', JSON.stringify(m?.text), JSON.stringify(m?.checks));
			await page.shot(join(folder, name + '.png'));
			await page.key('Escape'); await wait(100);
			check(`${name}: Escape closes it`, !(await menu()));
			// So does a right-click beside it, which opens nothing.
			await right(sel); await wait(150);
			check(`${name}: opens again`, Boolean(await menu()));
			await page.eval(`document.querySelector('.ctx-backdrop')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`); await wait(100);
			check(`${name}: closes`, !(await menu()));
			return m;
		};
		await page.size(1400, 880);
		await page.nav(`${base}/settings`); await wait(1200);
		await api('/api/online', { action: 'connect', join: 'LOCALTEST', name: 'Robin' });
		const { house, key } = await fetch(`${server}/v1/houses`, { method: 'POST', body: JSON.stringify({ join: 'LOCALTEST', name: 'Ann' }) }).then((r) => r.json());
		const ask = (path, body, method = body ? 'POST' : 'GET') => fetch(`${server}/v1/${path}`, { method, headers: { Authorization: `Bearer ${house}.${key}`, 'X-Catalog-Profile': '0', 'X-Catalog-Name': 'Ann' }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
		const id = (await ask('friends')).me.id;
		const mine = await api('/api/online/c/friends/code', {});
		await ask('friends/add', { code: mine.code });
		const code = (await ask('friends/code', {})).code;
		await api('/api/online/c/friends/add', { code });
		console.log('look', JSON.stringify(await ask('profile', { nameStyle: { profileSong: { title: 'Test song', artist: 'Someone', youtubeId: 'dQw4w9WgXcQ' } } }, 'PUT')).slice(0, 200));

		await page.nav(`${base}/friends/${id}`); await wait(2500);
		const bar = await page.eval(`document.querySelector('.action-bar')?.innerText`);
		check('no theme song button on the profile', bar && !/theme songs/i.test(bar), bar);
		await page.shot(join(folder, 'profile.png'));
		const song = await see('song', '.song-slot');
		check('song autoplay starts off', song?.checks?.includes('Play songs when a profile opens=false'), song);
		await right('.song-slot'); await wait(150);
		await page.eval(`[...document.querySelectorAll('.ctx-menu button')].find((b) => /Play songs/.test(b.innerText))?.click()`); await wait(150);
		check('picking it turns it on', (await page.eval(`localStorage.getItem('catalog:profile-music')`)) === '1');
		await page.eval(`document.querySelector('.more-wrap button')?.click()`); await wait(250);
		const more = await menu();
		check('the … menu shows it ticked', more?.checks?.includes('Play theme songs when a profile opens=true'), more);
		await page.shot(join(folder, 'more.png'));
		await page.eval(`localStorage.removeItem('catalog:profile-music')`);

		await see('library', '.card, article', '/?library=1');
		await see('home', '.hero, [class*=hero]', '/new', 3500);
		await see('nav', 'nav.tabs a', '/?library=1');
		await see('browse-heading', '.masthead', '/browse?cat=movies', 3500);
		await see('browse-card', '.browse-layout [class*=poster]', null);
		if (entry) await see('entry', '.hero-backdrop, header', `/entry/${entry}`);
		await see('notes', '.card, .note, li', '/notes');
		await page.eval(`document.documentElement.dataset.theme = 'light'`);
		await see('light', '.card, .note, li', null);
		await page.eval(`document.body.insertAdjacentHTML('beforeend', '<div class="ctx-menu ctx-dark" id="dark" style="left:700px;top:300px"><button>Play S1E2</button><hr><button>Mark as watched</button><button>Mark watched up to here</button><hr><button>Mark season 1 not watched</button></div>')`);
		await wait(200); await page.shot(join(folder, 'dark-on-light.png'));
		await page.size(390, 844, true);
		await see('phone-library', '.card, article', '/?library=1');
		await page.size(1400, 880);
		await see('manga', '[class*=card], li', '/browse?cat=comics');
		console.log('page errors', page.problems.slice(0, 5));
	} });
} finally { meeting.kill(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
