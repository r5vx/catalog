/**
 * Live TV as it's seen, on made-up schedules in a library copy: the computer's page, a phone's, the TV's with its
 * remote, the player's star, and an official channel's replay, which comes from YouTube a piece at a time (the hidden
 * YouTube player is a stand-in, with a test picture made by ffmpeg the first time).
 *
 *   npm run build                                                  (with CATALOG_DB on a throwaway library)
 *   node scripts/dev/live-page-test.mjs <a library copy> <scratch folder>
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { offlineRun, wait } from './offline-run.mjs';

const [from, work] = process.argv.slice(2).map((path) => path && resolve(path));
if (!from || !work || /AppData[\\/]Roaming[\\/]Catalog/i.test(from)) throw new Error('A library copy and a scratch folder, please');
const folder = join(work, 'live');
const library = join(folder, 'library.db');
mkdirSync(folder, { recursive: true });
for (const end of ['', '-wal', '-shm']) rmSync(library + end, { force: true });
rmSync(join(folder, 'youtube'), { recursive: true, force: true });
copyFileSync(from, library);

// --- What's on ---

const HOUR = 3600_000;
const now = Date.now();
const later = now + 3 * HOUR;
const logo = (letters, color) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#fff"/><text x="50" y="66" font-size="44" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="${color}">${letters}</text></svg>`).toString('base64')}`;
const team = (name, nick, letters, color, ...more) => ({ names: [name.toLowerCase(), nick, ...more], nick, art: { name, logo: logo(letters, color), color } });
const game = (id, sport, league, title, start, ...channels) => ({ id, sport, league, title, start, channels: channels.map(([number, name]) => ({ id: number, name })) });
const ESPN = [44, 'ESPN USA'];
const ESPN2 = [45, 'ESPN2 USA'];
const ABC = [51, 'ABC USA'];
const DAZN = [777, 'DAZN 1 Germany'];
const replay = (id, sport, league, title, date) => ({ id, sport, league, title, date, poster: null, page: `https://replays.test/${id}` });
const OFFICIAL = 'channel:madeUpVide0';
const HIGHLIGHT = { ...replay(OFFICIAL, 'basketball', 'Made-up League', 'Reds vs Blues', '2026-12-20'), page: '', upload: 'FULL GAME: Reds vs Blues' };
const KEPT = {
	'live-channels': [ESPN, ESPN2, ABC, [130, 'Sky Sports Main Event UK'], DAZN].map(([id, name]) => ({ id, name, sporty: name !== 'ABC USA' })),
	'live-schedule': { games: [
		game('nba-now', 'basketball', 'NBA', 'Los Angeles Lakers vs Boston Celtics', now - HOUR, ESPN, ESPN2, ABC, DAZN),
		game('nba-later', 'basketball', 'NBA', 'Miami Heat vs New York Knicks', later, ESPN),
		game('nba-over', 'basketball', 'NBA', 'Chicago Bulls vs Denver Nuggets', now - 2 * HOUR, ESPN2),
		game('nfl-now', 'football', 'NFL', 'Kansas City Chiefs vs Buffalo Bills', now - HOUR, ABC),
		game('bundesliga', 'soccer', 'Germany - Bundesliga', 'FC Bayern München vs Borussia Dortmund', now - HOUR / 2, DAZN)
	] },
	'cdn-schedule': { games: [game('cdn-1', 'basketball', 'NBA', 'LA Lakers vs Celtics', now - HOUR + 300_000, [100_044, 'ESPN'])], pages: [[100_044, 'https://cdn.test/espn']] },
	'tvapp-schedule': { games: [game('app-1', 'hockey', 'NHL', 'Boston Bruins vs New York Rangers', now - HOUR, [2_000_001, 'TheTVApp'])], pages: [] },
	'streamfree-schedule': { games: [game('free-1', 'basketball', 'NBA', 'Boston Celtics @ Los Angeles Lakers', now - HOUR, [3_000_001, 'StreamFree'])], pages: [] },
	'ondemand-schedule': {
		games: [game('demand-1', 'football', 'NFL', 'Buffalo Bills vs Kansas City Chiefs', now - HOUR, [4_000_002, 'OnDemand'])],
		channels: [{ id: 4_000_001, name: 'NFL Network', sport: 'football', country: 'USA' }], pages: []
	},
	'espn-teams4:basketball/nba': [
		team('Los Angeles Lakers', 'lakers', 'LA', '#552583', 'la lakers'), team('Boston Celtics', 'celtics', 'BC', '#007a33'), team('Miami Heat', 'heat', 'MH', '#98002e'),
		team('New York Knicks', 'knicks', 'NY', '#f58426'), team('Chicago Bulls', 'bulls', 'CB', '#ce1141'), team('Denver Nuggets', 'nuggets', 'DN', '#0e2240')
	],
	'espn-teams4:football/nfl': [team('Kansas City Chiefs', 'chiefs', 'KC', '#e31837'), team('Buffalo Bills', 'bills', 'BB', '#00338d')],
	'espn-teams4:hockey/nhl': [team('Boston Bruins', 'bruins', 'B', '#fcb514'), team('New York Rangers', 'rangers', 'NY', '#0038a8')],
	'espn-teams4:soccer/ger.1': [team('Bayern Munich', 'bayern', 'FCB', '#dc052d', 'bayern munich', 'munich'), team('Borussia Dortmund', 'dortmund', 'BVB', '#fde100')],
	'live-replays-recent': [
		replay('aaaaaaaaaaaa', 'soccer', 'LaLiga', 'Atlético Madrid vs Türkgücü München', new Date(now).toISOString().slice(0, 10)),
		replay('bbbbbbbbbbbb', 'basketball', 'NBA', 'Los Angeles Lakers vs Minnesota Timberwolves', new Date(now - 24 * HOUR).toISOString().slice(0, 10))
	],
	// (A channel upload found by newReplays.ts, as the real app has: a current official channel
	// replay among the newest ones, so the first page of Replays has a channel card.)
	'replays-new': {
		rows: [{ videoId: 'madeUpVide0', channel: 'NFL', uploadTitle: 'FULL GAME: Reds vs Blues', date: new Date(now - 24 * HOUR).toISOString().slice(0, 10), sport: 'football', seconds: 7200 }],
		seen: [],
		checkedAt: now
	},
	'yt-listing-v1|madeUpVide0': 'listed'
};
const played = (score, state, shortDetail, start, ...names) => ({
	date: new Date(start).toISOString(),
	competitions: [{ status: { type: { state, shortDetail } }, competitors: names.map((displayName, i) => ({ team: { displayName }, score: score[i] })) }]
});
const answers = [
	['basketball/nba/scoreboard', { events: [
		played(['88', '91'], 'in', '5:20 - 3rd', now - HOUR, 'Los Angeles Lakers', 'Boston Celtics'), played(['101', '99'], 'post', 'Final', now - 2 * HOUR, 'Chicago Bulls', 'Denver Nuggets')
	] }],
	['youtube.com/oembed', { type: 'video', title: HIGHLIGHT.upload, author_name: 'Made-up League' }]
];

const db = new DatabaseSync(library, { timeout: 10_000 });
const run = (sql, ...values) => db.prepare(sql).run(...values);
const saved = (kind) => db.prepare('SELECT key FROM live_saved WHERE profile = 0 AND kind = ? ORDER BY key').all(kind).map((row) => row.key);
db.exec("DELETE FROM settings WHERE key LIKE 'online%' OR key LIKE 'febbox%' OR key LIKE 'debrid%' OR key IN ('ownerSessionHash', 'stremioAddons', 'inventoryOn', 'omdbApiKey', 'uiLanguage', 'watchRegion', 'tailscaleWithCatalog')");
run("INSERT INTO settings (key, value) VALUES ('watchRegion', 'US')");
db.exec("DELETE FROM live_saved; DELETE FROM watch_progress WHERE type = 'replay'; DELETE FROM watch_order_cache WHERE key IN ('live-channel-picks', 'replays-new') OR key LIKE 'live-try|%'");
for (const [key, value] of Object.entries(KEPT)) run('INSERT OR REPLACE INTO watch_order_cache (key, value, saved_at) VALUES (?, ?, ?)', key, JSON.stringify(value), Date.now());
const watched = (kind, key, name, data = null) => run("INSERT INTO live_saved (profile, kind, key, name, data, saved_at) VALUES (0, ?, ?, ?, ?, datetime('now'))", kind, String(key), name, data && JSON.stringify(data));
watched('recent', ...ESPN2);
watched('replay', 'bbbbbbbbbbbb', 'Los Angeles Lakers vs Minnesota Timberwolves', KEPT['live-replays-recent'][1]);
watched('replay', OFFICIAL, HIGHLIGHT.title, HIGHLIGHT);
run(`INSERT INTO watch_progress (profile, title, type, season, episode, "current_time", duration, updated_at) VALUES (0, 'Los Angeles Lakers vs Minnesota Timberwolves', 'replay', 0, 0, 1800, 7200, datetime('now'))`);

// --- The hidden YouTube player: two minutes of a test picture, kept five seconds at a time ---

const media = join(work, 'media-youtube');
if (!existsSync(join(media, 'audio.m3u8'))) {
	mkdirSync(media, { recursive: true });
	const make = (name, ...how) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', ...how, '-t', '120', '-f', 'hls', '-hls_time', '5', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', `${name}-init0.mp4`, '-hls_segment_filename', `${name}-%d.m4s`, `${name}.m3u8`], { cwd: media });
	make('video', 'testsrc2=s=320x180:r=12', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '60', '-keyint_min', '60', '-sc_threshold', '0');
	make('audio', 'sine=frequency=300:sample_rate=48000', '-vn', '-c:a', 'aac', '-b:a', '48k');
}
/** [start, length, file, 0] of every piece of a track. */
const pieces = Object.fromEntries(['video', 'audio'].map((kind) => {
	let at = 0;
	return [kind, [...readFileSync(join(media, `${kind}.m3u8`), 'utf8').matchAll(/#EXTINF:([\d.]+),\s*(\S+)/g)].map(([, length, file]) => [(at += Number(length)) - Number(length), Number(length), file, 0])];
}));
const youtube = {
	/** What it was told, and how far it goes on by itself (`stops`: no further than this for now; `fails`: why not at all). */
	told: [],
	stops: Infinity,
	fails: '',
	kept: { video: new Set(), audio: new Set() },
	at: 0,
	timer: null,
	write(error = null) {
		const track = (kind) => ({ mime: kind === 'video' ? 'video/mp4; codecs="avc1.42c00d"' : 'audio/mp4; codecs="mp4a.40.2"', inits: [{ file: `${kind}-init0.mp4`, height: 180 }], pieces: pieces[kind].filter((_, i) => this.kept[kind].has(i)) });
		const all = [...this.kept.video].length === pieces.video.length;
		writeFileSync(join(this.dir, 'index.json'), JSON.stringify({ id: 'madeUpVide0', duration: 120, end: 0, done: all, error, height: 180, best: 180, video: track('video'), audio: track('audio'), log: [] }));
	},
	keep() {
		if (this.at >= Math.min(this.stops, 120)) return;
		for (const kind of ['video', 'audio']) for (const [i, [start, length, file]] of pieces[kind].entries()) {
			if (start + length <= this.at + 0.1 || start >= this.at + 5 - 0.1 || this.kept[kind].has(i)) continue;
			copyFileSync(join(media, file), join(this.dir, file));
			this.kept[kind].add(i);
		}
		this.at += 5;
		this.write();
	},
	/** The server's messages to the desktop app. */
	message(said) {
		if (said?.type !== 'youtube-capture' || said.captionsOnly || said.resumeOnly) return;
		youtube.told.push(said.from);
		youtube.dir = join(said.dir, said.id);
		mkdirSync(youtube.dir, { recursive: true });
		for (const kind of ['video', 'audio']) copyFileSync(join(media, `${kind}-init0.mp4`), join(youtube.dir, `${kind}-init0.mp4`));
		if (youtube.fails) return youtube.write(youtube.fails);
		youtube.write();
		youtube.at = Math.floor(said.from / 5) * 5;
		clearInterval(youtube.timer);
		youtube.timer = setInterval(() => youtube.keep(), 250);
	}
};

const COMPUTER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Catalog/4.19.0 Chrome/140.0.0.0 Electron/38.8.6 Safari/537.36';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';
const TV = 'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 CatalogTV/1.0';

let failed = 0;
await offlineRun({
	library,
	work: folder,
	answers,
	desktop: youtube.message,
	test: async (page, base) => {
		async function until(expression, description = expression, seconds = 8) {
			for (let i = 0; i < seconds * 10; i++) {
				if (await page.eval(expression).catch(() => false)) return;
				await wait(100);
			}
			throw new Error(`Waited in vain: ${description}`);
		}
		/** The page shows it at once; on a busy computer it's in the library a moment later. */
		async function savedSoon(kind, want) {
			for (let i = 0; i < 80 && String(saved(kind)) !== String(want); i++) await wait(100);
			assert.deepEqual(saved(kind), want);
		}
		async function check(label, test) {
			try {
				await test();
				console.log(`ok   ${label}`);
			} catch (error) {
				failed++;
				console.log(`FAIL ${label}: ${error.message}`);
				await page.shot(join(folder, `failed-${failed}.png`)).catch(() => {});
			}
		}
		const asDevice = (userAgent) => page.send('Emulation.setUserAgentOverride', { userAgent });
		const connection = (offline) => page.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		// (What's asked every minute while a page is open is asked every second here.)
		await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'const every = window.setInterval; window.setInterval = (what, ms, ...more) => every(what, ms === 60000 ? 1000 : ms, ...more);' });
		const open = async (path, seen) => {
			await page.nav(`${base}${path}`);
			await until(`location.pathname + location.search === ${JSON.stringify(path)} && document.readyState === 'complete' && Boolean(${seen})`, `${path}: ${seen}`, 15);
			await wait(300);
		};
		/** Each list on the page: its heading, and its games' or channels' names. */
		const lists = () => page.eval("Object.fromEntries([...document.querySelectorAll('.live section')].filter((one) => one.querySelector('h2') && !one.matches('.picker')).map((one) => [one.querySelector('h2').textContent.trim(), [...one.querySelectorAll('li .title, li .name')].map((x) => x.textContent.trim())]))");
		const texts = (selector) => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((one) => one.innerText.trim().replace(/\\s+/g, ' '))`);
		const press = (selector, text) => page.eval(`(() => { const one = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => ${text === undefined ? 'true' : `x.innerText.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)})`}); if (!one) throw new Error('No ' + ${JSON.stringify(`${text ?? ''} (${selector})`)}); one.click(); })()`);
		const GAME = (title) => `[...document.querySelectorAll('li.game')].find((one) => one.innerText.includes(${JSON.stringify(title)}))`;
		const menuOf = async (what) => {
			await page.eval(`${what}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 300 }))`);
			await until("document.querySelector('.ctx-menu')");
			return texts('.ctx-menu button');
		};
		const pick = async (what, line) => {
			await menuOf(what);
			await press('.ctx-menu button', line);
			await until("!document.querySelector('.ctx-menu')");
		};
		const tidy = "document.documentElement.scrollWidth <= innerWidth";

		await asDevice(COMPUTER);
		await page.size(1360, 900);
		await check('the first time it asks what to show, and keeps what was ticked while the schedule renews itself', async () => {
			await open('/live', "document.querySelector('.picker .pick')");
			await press('.pick', 'Basketball');
			await press('.pick', 'Hockey');
			await wait(2500); // (The scores were asked for twice meanwhile.)
			assert.deepEqual(await texts('.pick.on'), ['Basketball', 'Hockey']);
			await press('.picker button', 'Every sport');
			await until("!document.querySelector('.picker')");
			await savedSoon('sports', ['picked']);
		});
		await check('every game once, from all five sites, the ones of this country', async () => {
			const seen = await lists();
			assert.deepEqual(Object.keys(seen), ['Recently watched', 'Football', 'Basketball', 'Hockey']);
			assert.deepEqual(seen.Basketball, ['Los Angeles Lakers vs Boston Celtics', 'Miami Heat vs New York Knicks', 'Chicago Bulls vs Denver Nuggets']);
			assert.deepEqual([seen.Football, seen.Hockey], [['Kansas City Chiefs vs Buffalo Bills'], ['Boston Bruins vs New York Rangers']]);
			assert.ok(await page.eval(tidy), 'nothing wider than the window');
			await page.shot(join(folder, 'live.png'));
		});
		await check('its score, and every channel showing it', async () => {
			assert.match(await page.eval(`${GAME('Lakers vs Boston')}.querySelector('.when').innerText.replace(/\\s+/g, ' ')`), /88–91 5:20 - 3rd/);
			await press('.ch.more', '+3');
			assert.deepEqual(await texts('.ch'), ['ABC USA', 'OnDemand', 'ESPN USA', 'ESPN2 USA', 'ABC USA', 'DAZN 1 Germany', 'ESPN', 'StreamFree', 'Fewer', 'ESPN USA', 'ESPN2 USA', 'TheTVApp']);
		});
		await check('one sport: on now, later, and just ended', async () => {
			await press('.sports .chip', 'Basketball');
			await until("document.querySelectorAll('.live section').length === 3");
			const tomorrow = new Date(later).getDate() !== new Date(now).getDate();
			assert.deepEqual(await lists(), { 'On now': ['Los Angeles Lakers vs Boston Celtics'], [tomorrow ? 'Tomorrow' : 'Later today']: ['Miami Heat vs New York Knicks'], 'Just ended': ['Chicago Bulls vs Denver Nuggets'] });
			await press('.sports .chip', 'All');
		});
		await check('the star saves a game, and goes back when it couldn’t be saved', async () => {
			await page.eval(`${GAME('Miami Heat')}.querySelector('.star').click()`);
			await until("[...document.querySelectorAll('h2')].some((one) => one.textContent === 'Saved for later')");
			await savedSoon('game', ['nba-later']);
			await connection(true);
			await page.eval(`${GAME('Boston Bruins')}.querySelector('.star').click()`);
			await until("document.querySelector('.notice-line')", 'the line that says so');
			assert.equal(await page.eval(`${GAME('Boston Bruins')}.querySelector('.star').getAttribute('aria-pressed')`), 'false');
			await connection(false);
			assert.deepEqual(saved('game'), ['nba-later']);
		});
		await check('right-click: its channels, save, its teams; a favorite team gets its own list', async () => {
			assert.deepEqual(await menuOf(GAME('Lakers vs Boston')), [
				'Watch on ESPN USA', 'Watch on ESPN2 USA', 'Watch on ABC USA', 'Watch on DAZN 1 Germany', 'Watch on ESPN', 'Watch on StreamFree', 'Save for later', 'Favorite Los Angeles Lakers', 'Favorite Boston Celtics', 'More basketball'
			]);
			await page.shot(join(folder, 'live-menu.png'));
			await press('.ctx-menu button', 'Favorite Los Angeles Lakers');
			await until("[...document.querySelectorAll('h2')].some((one) => one.textContent === 'Your teams')");
			assert.deepEqual((await lists())['Your teams'], ['Los Angeles Lakers vs Boston Celtics']);
			await savedSoon('team', ['Los Angeles Lakers']);
		});
		await check('another country’s game only when they’re wanted, or searched for, with or without its accents', async () => {
			assert.equal(await page.eval(`Boolean(${GAME('Bayern')})`), false);
			await press('.country-switch');
			await until(`Boolean(${GAME('Bayern')})`);
			await press('.country-switch');
			await until(`!${GAME('Bayern')}`);
			const search = (typed) => page.eval(`(() => { const box = document.querySelector('.live input[type=search]'); box.value = ${JSON.stringify(typed)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
			await search('munchen');
			await until(`Boolean(${GAME('Bayern')})`);
			assert.deepEqual(await texts('.games .title'), ['FC Bayern München vs Borussia Dortmund']);
			await search('dazn football'); // (Bayern's is soccer.)
			await until("!document.querySelector('.games .title')");
			await search('');
		});
		await check('the channels, this country’s first, with what they’re showing', async () => {
			await press('.tabs button', 'Channels');
			await until("document.querySelector('.channels .name')");
			assert.deepEqual(await lists(), { 'Live games on now': ['ABC USA', 'ESPN USA', 'ESPN2 USA'], 'Other channels': ['NFL Network'] });
			await page.eval("[...document.querySelectorAll('.channels .channel')].find((one) => one.innerText.includes('NFL Network')).querySelector('.star').click()");
			await wait(400);
			assert.deepEqual(saved('channel'), ['4000001']);
			await page.shot(join(folder, 'live-channels.png'));
		});
		await check('Saved: the games, the channels, and what was watched, which its x takes off', async () => {
			await press('.tabs button', 'Saved');
			assert.deepEqual(await lists(), { Games: ['Miami Heat vs New York Knicks'], Channels: ['NFL Network'], 'Recently watched': ['ESPN2 USA'] });
			await press('.channel .remove');
			await until("![...document.querySelectorAll('h2')].some((one) => one.textContent === 'Recently watched')");
			await wait(200);
			assert.deepEqual(saved('recent'), []);
			await press('.tabs button', 'Schedule');
			assert.deepEqual((await texts('.replay')).sort(), ['Los Angeles Lakers vs Minnesota Timberwolves 90 min left · Replay', 'Reds vs Blues Watched · Replay']);
		});
		await check('replays: the sites’ own first, searched without accents; a channel’s plays in the player here', async () => {
			await press('.tabs button', 'Replays');
			await until("document.querySelectorAll('.replays .replay').length > 10", 'replays', 20);
			const cards = await texts('.replays .replay');
			assert.match(cards[0], /^LALIGA Atlético Madrid vs Türkgücü München \w{3}, \w{3} \d+$/i);
			assert.match(cards[1], /^NBA Los Angeles Lakers vs Minnesota Timberwolves /i);
			// The NFL team archive (nfl-video) sits among the newest games as site replays; the channel
			// uploads follow it. The first channel upload opens the menu with Play and Open on YouTube.
			const channelAt = await page.eval("[...document.querySelectorAll('.replays .replay')].findIndex((one) => one.getAttribute('href').startsWith('/watch?replay=channel%3A'))");
			assert.ok(channelAt >= 2, 'a channel replay among the cards: ' + channelAt);
			assert.deepEqual((await menuOf(`document.querySelectorAll('.replays .replay')[${channelAt}]`)).map((line) => line.replace(/^(More from ).+/, '$1…')), ['Play', 'Open on YouTube', 'More from …', 'Copy link']);
			await page.key('Escape');
			await page.shot(join(folder, 'live-replays.png'));
			await page.eval("(() => { const box = document.querySelector('.live input[type=search]'); box.value = 'turkgucu'; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
			await until("document.querySelectorAll('.replays .replay').length === 1", 'the one replay');
		});
		await check('a sport picked in Replays stays off the schedule, and clicking it again takes it off', async () => {
			await page.eval("(() => { const box = document.querySelector('.live input[type=search]'); box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); })()");
			await until("document.querySelectorAll('.replays .replay').length > 10", 'all replays again', 20);
			await press('.sports .chip', 'Soccer');
			await until("document.querySelector('.sports .chip.on')?.innerText.trim().startsWith('Soccer')");
			await wait(300);
			await press('.tabs button', 'Schedule');
			await until("[...document.querySelectorAll('.live section h2')].some((one) => one.textContent === 'Basketball')", 'the schedule is not filtered to soccer');
			assert.ok(await page.eval("document.querySelector('.sports .chip.on')?.innerText.trim().startsWith('All')"), 'Schedule stays on All');
			await press('.tabs button', 'Replays');
			await until("document.querySelector('.replays .replay')");
			assert.ok(await page.eval("document.querySelector('.sports .chip.on')?.innerText.trim().startsWith('Soccer')"), 'Replays keeps its own sport');
			await press('.sports .chip', 'Soccer');
			await until("document.querySelector('.sports .chip.on')?.innerText.trim().startsWith('All')", 'clicking the picked sport again takes it off');
		});

		await asDevice(PHONE);
		await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
		await page.size(390, 844, true);
		await page.cookie('catalog_profile', '0', base);
		await check('on a phone: nothing wider than it, and ⋯ opens the menu', async () => {
			// (Opened again, the page is on the tab it was left on.)
			await open('/live', "document.querySelector('.replays')");
			await press('.tabs button', 'Schedule');
			await until(GAME('Boston Bruins'));
			assert.ok(await page.eval(tidy), 'nothing wider than the screen');
			const [x, y, seen] = await page.eval(`(() => { const one = ${GAME('Boston Bruins')}.querySelector('button.more:not(.ch)'); one.scrollIntoView({ block: 'center' }); const { x, y, width, height } = one.getBoundingClientRect(); return [x + width / 2, y + height / 2, Number(getComputedStyle(one).opacity)]; })()`);
			assert.ok(seen > 0.5, 'it shows');
			await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
			await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await until("document.querySelector('.ctx-menu')");
			assert.ok((await texts('.ctx-menu button')).includes('Favorite Boston Bruins'));
			assert.ok(await page.eval("(() => { const { left, right, bottom } = document.querySelector('.ctx-menu').getBoundingClientRect(); return left >= 0 && right <= innerWidth && bottom <= innerHeight; })()"), 'inside the screen');
			await page.shot(join(folder, 'phone-menu.png'));
			await page.eval("document.querySelector('.ctx-backdrop').click()");
			await page.eval('scrollTo(0, 0)');
			await page.shot(join(folder, 'phone.png'));
		});
		await check('there an official channel’s replay opens in YouTube', async () => {
			await press('.tabs button', 'Replays');
			await until("document.querySelectorAll('.replays .replay').length > 10", 'replays', 20);
			const phoneCards = await page.eval("(() => { const cards = [...document.querySelectorAll('.replays .replay')]; return { youtube: cards.some((one) => one.href.startsWith('https://www.youtube.com/watch?v=')), columns: getComputedStyle(document.querySelector('.replays')).gridTemplateColumns.split(' ').length }; })()");
			assert.equal(phoneCards.youtube, true, 'an official channel replay opens in YouTube');
			assert.equal(phoneCards.columns, 2, 'two replay cards a row on a phone');
			assert.ok(await page.eval(tidy), 'nothing wider than the screen');
		});

		await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
		await asDevice(TV);
		await page.size(960, 540);
		const lit = () => page.eval("(() => { const one = document.activeElement; return (one?.closest('[data-tv-item]') ?? one)?.innerText.trim().replace(/\\s+/g, ' ') ?? ''; })()");
		const goTo = (selector, text) => page.eval(`(() => { const one = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.innerText.includes(${JSON.stringify(text)})); if (!one) throw new Error('No ' + ${JSON.stringify(text)}); one.focus(); })()`);
		const tvLists = () => page.eval("[...document.querySelectorAll('.content .title, .content .name')].map((one) => one.textContent.trim())");
		await check('on a TV: what’s on now, favorites first; its menu button opens the game’s box', async () => {
			await open('/tv/live', "document.querySelector('.content .game')");
			assert.deepEqual(await tvLists(), ['Los Angeles Lakers vs Boston Celtics', 'Kansas City Chiefs vs Buffalo Bills', 'Boston Bruins vs New York Rangers']);
			assert.ok(await page.eval(tidy), 'nothing wider than the screen');
			await page.shot(join(folder, 'tv.png'));
			await goTo('.game', 'Boston Bruins');
			await page.key('m');
			await until("document.querySelector('.sheet .actions .action')");
			assert.deepEqual(await texts('.sheet .action'), ['Watch on TheTVApp', 'Save', 'Favorite Boston Bruins', 'Favorite New York Rangers']);
			assert.equal(await lit(), 'Watch on TheTVApp');
			await page.shot(join(folder, 'tv-game.png'));
			await press('.sheet .action', 'Save');
			await until("[...document.querySelectorAll('.sheet .action')].some((one) => one.innerText.trim() === 'Saved')");
			await wait(200);
			assert.deepEqual(saved('game'), ['app-1', 'nba-later']);
			await page.key('Escape');
			await until("!document.querySelector('.sheet')");
			assert.match(await lit(), /Boston Bruins/);
		});
		await check('OK plays it, and Back comes back to its card', async () => {
			await page.key('Enter');
			await until("location.pathname === '/watch'");
			assert.match(await page.eval('location.search'), /live=2000001.*game=app-1/);
			await wait(500);
			await page.eval('history.back()');
			await until("location.pathname === '/tv/live' && Boolean(document.querySelector('.content .game'))");
			await until("document.activeElement?.innerText?.includes('Boston Bruins')", 'the highlight on the card');
		});
		await check('a view whose chip goes away goes back to On now', async () => {
			await press('.chips .chip', 'Recently watched');
			await until("document.querySelector('.content h2')?.textContent === 'Recently watched'");
			await goTo('.content .game', 'Timberwolves');
			await page.key('m');
			await until("[...document.querySelectorAll('[data-tv-sheet] [data-tv-item], .tv-menu [data-tv-item]')].length >= 3", 'its menu');
			await page.shot(join(folder, 'tv-recent.png'));
			await page.eval("[...document.querySelectorAll('[data-tv-item]')].find((one) => one.innerText.includes('Clear Recently watched')).click()");
			await until("document.querySelector('.content h2')?.textContent === 'On now'", 'On now');
			assert.deepEqual([saved('recent'), saved('replay')], [[], []]);
			watched('replay', OFFICIAL, HIGHLIGHT.title, HIGHLIGHT);
		});
		await check('a team off the favorites, from its own list', async () => {
			await press('.chips .chip', 'Your teams');
			await until("document.querySelector('.content h2')?.textContent === 'Your teams'");
			await goTo('.content .game', 'Lakers');
			await page.key('m');
			await until("document.querySelector('.sheet .action')");
			await press('.sheet .action', 'Los Angeles Lakers');
			await until("document.querySelector('.content h2')?.textContent === 'On now'", 'On now');
			await page.key('Escape');
			await until("!document.querySelector('.sheet')");
			assert.ok(await lit(), 'something is highlighted');
			await wait(200);
			assert.deepEqual(saved('team'), []);
		});
		await check('which sports show, picked with the remote', async () => {
			await press('.chip.add');
			await until("document.querySelector('.pick-list .pick')");
			assert.equal(await lit(), 'Football');
			await page.key('Enter');
			await until("document.querySelector('.pick.on')");
			await page.shot(join(folder, 'tv-sports.png'));
			await press('.pick-actions .action', 'Done');
			await until("!document.querySelector('.pick-list')");
			assert.deepEqual(await tvLists(), ['Kansas City Chiefs vs Buffalo Bills']);
			await wait(200);
			run("DELETE FROM live_saved WHERE kind = 'sports'");
			run("INSERT INTO live_saved (profile, kind, key, name, data, saved_at) VALUES (0, 'sports', 'picked', 'Sports', '[]', datetime('now'))");
		});

		await check('search on the TV finds replays too, old NFL games among them', async () => {
			await press('.chips .chip', 'Search');
			await until("document.querySelector('.keyboard .key')");
			for (const letter of 'patriots') {
				await page.eval(`(() => { const one = [...document.querySelectorAll('.keyboard .key')].find((key) => key.textContent.trim() === ${JSON.stringify(letter.toUpperCase())}); one?.click(); })()`);
				await wait(60);
			}
			await until("document.querySelector('.results h2')?.textContent === 'Replays'", 'the Replays heading');
			await until("[...document.querySelectorAll('.results .replays .replay')].some((one) => /patriots/i.test(one.innerText))", 'replays for patriots', 20);
			const found = await page.eval("[...document.querySelectorAll('.results .replays .replay')].map((one) => one.innerText.replace(/\\s+/g, ' ').trim())");
			assert.ok(found.some((line) => /patriots/i.test(line)), found.slice(0, 3).join(' | '));
			// The whole archive is behind the search: hundreds of Patriots games, and the Roku's search gets them too.
			const counts = await page.eval("fetch('/api/live/replays?q=patriots&offset=0').then((r) => r.json()).then((data) => data.counts.football)");
			assert.ok(counts > 100, 'archive games for patriots: ' + counts);
			const roku = await page.eval("fetch('/api/roku/replays?q=patriots').then((r) => r.json())");
			assert.ok(roku.items?.length >= 20 && roku.items.every((one) => one.replay && one.label), 'Roku replay search: ' + roku.items?.length);
			const rokuLive = await page.eval("fetch('/api/roku/live').then((r) => r.json())");
			const replayRow = rokuLive.rows?.find((row) => row.label === 'Replays');
			assert.ok(replayRow?.items?.some((one) => String(one.replay).startsWith('channel:')), 'Roku Replays row has channel replays');
		});

		await asDevice(COMPUTER);
		await page.size(1360, 900);
		await check('the player waits for a game that isn’t on yet, and saves it', async () => {
			run("DELETE FROM live_saved WHERE kind = 'game'");
			await open(`/watch?live=44&name=ESPN+USA&game=nba-later&at=${later}`, "document.querySelector('.live-wait')");
			await until("document.querySelector('.live-wait-title')?.textContent === 'Miami Heat vs New York Knicks'");
			const button = "[...document.querySelectorAll('.live-wait button')].at(-1).textContent.trim()";
			assert.equal(await page.eval(button), 'Save for later');
			await press('.live-wait button', 'Save for later');
			await until(`${button} === 'Saved'`);
			await wait(300);
			assert.deepEqual(saved('game'), ['nba-later']);
			await connection(true);
			await press('.live-wait button', 'Saved');
			await until("document.querySelector('.quality-toast')", 'the message');
			assert.equal(await page.eval(button), 'Saved');
			await connection(false);
			await page.shot(join(folder, 'player-waiting.png'));
		});

		const video = () => page.eval(`(() => {
			const v = [...document.querySelectorAll('video')].find((one) => !one.classList.contains('standby'));
			return { at: v?.currentTime ?? 0, paused: v?.paused ?? true, bar: document.querySelector('.time-display')?.textContent.trim() ?? '', problem: document.querySelector('.player-error')?.textContent.trim() ?? '' };
		})()`);
		const plays = async (least, most, what) => {
			let seen = null;
			for (let i = 0; i < 150; i++) {
				seen = await video().catch(() => seen);
				if (seen && seen.at > least && seen.at < most && !seen.paused && !seen.problem) return seen;
				await wait(100);
			}
			throw new Error(`${what}: ${JSON.stringify(seen)}`);
		};
		const place = () => db.prepare(`SELECT "current_time" AS at, duration, share_key AS id FROM watch_progress WHERE profile = 0 AND type = 'replay' AND title = 'Reds vs Blues'`).get();
		const REPLAY = `/watch?${new URLSearchParams({ replay: OFFICIAL, name: 'Reds vs Blues' })}`;
		await check('a channel’s replay plays from its start while the rest comes in, with its whole length', async () => {
			youtube.stops = 40;
			await open(REPLAY, "document.querySelector('video')");
			const seen = await plays(0.5, 15, 'from the start');
			assert.match(seen.bar, /\/ 2:00$/);
			assert.deepEqual(youtube.told, [0]);
			assert.equal(await page.eval("[...document.querySelectorAll('.player-page button')].some((one) => /download/i.test(one.title + one.innerText))"), false, 'nothing to download');
			await page.shot(join(folder, 'player-replay.png'));
		});
		await check('a jump past what’s kept so far opens it there', async () => {
			const at = await page.eval("(() => { const { x, y, width, height } = document.querySelector('.progress-wrap').getBoundingClientRect(); return [x + width * 0.75, y + height / 2]; })()");
			await page.click(...at);
			youtube.stops = Infinity;
			await plays(89, 100, 'from 1:30');
			assert.ok(youtube.told.at(-1) >= 74 && youtube.told.at(-1) <= 80, `asked for from ${youtube.told.at(-1)}`);
			assert.match((await video()).bar, /\/ 2:00$/);
		});
		await check('its place is kept, and it goes on there', async () => {
			await page.nav(`${base}/live`);
			await until("location.pathname === '/live'");
			await wait(800);
			const kept = place();
			assert.ok(kept?.at > 85 && kept.at < 110, JSON.stringify(kept));
			assert.deepEqual([kept.id, Math.round(kept.duration)], [OFFICIAL, 120]);
			await open(REPLAY, "document.querySelector('video')");
			await plays(kept.at - 6, kept.at + 8, 'from where it was left');
		});
		await check('one that won’t start says why, with a way to try again', async () => {
			await page.nav(`${base}/live`); // (The player keeps its place as it's left.)
			await wait(800);
			clearInterval(youtube.timer);
			rmSync(join(folder, 'youtube'), { recursive: true, force: true });
			youtube.kept = { video: new Set(), audio: new Set() };
			run("DELETE FROM watch_progress WHERE type = 'replay'");
			youtube.fails = "YouTube didn't start this video in time.";
			await open(REPLAY, "document.body.innerText.includes(\"YouTube didn't start this video in time.\")");
			await page.shot(join(folder, 'player-problem.png'));
			youtube.fails = '';
			await press('button', 'Try again');
			await plays(0.5, 15, 'after trying again');
		});
		await check('on a TV too', async () => {
			await asDevice(TV);
			await page.size(960, 540);
			await open(REPLAY, "document.querySelector('video')");
			await plays(0.5, 120, 'on the TV');
		});
		clearInterval(youtube.timer);
		const own = page.problems.filter((one) => !/ERR_INTERNET_DISCONNECTED|cut off|Failed to load resource|Failed to fetch/i.test(String(one)));
		if (own.length) failed++, console.log('FAIL errors on the page:', own.slice(0, 5));
	}
});
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
