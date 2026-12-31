/**
 * Inventory (src/lib/server/inventory.ts) on a scratch database, offline: taking in TMDB's export,
 * ranking, keeping answers, the counts (including the worker's), historical days, title lists,
 * missing titles, searches with LIKE characters, rechecks and closing/reopening the database.
 *   node scripts/dev/inventory-test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { loadTs } from './load-ts.mjs';

const dir = mkdtempSync(join(tmpdir(), 'catalog-inventory-'));
const settings = {};
const localDate = (d = new Date()) => d.toLocaleDateString('en-CA');
const today = localDate();
const yesterday = localDate(new Date(Date.now() - 86_400_000));
const utcDay = new Date().toISOString().slice(0, 10);

const realFetch = globalThis.fetch;
let fetchImpl = async () => {
	throw new Error('unexpected fetch');
};
globalThis.fetch = (input, init) => fetchImpl(String(input), init);

let inv;
let conn;
try {
	inv = loadTs('src/lib/server/inventory.ts', {
		'node:sqlite': await import('node:sqlite'),
		'node:child_process': { spawn: () => { throw new Error('spawn is not used in this test'); } },
		'node:zlib': await import('node:zlib'),
		'node:readline': await import('node:readline'),
		'node:stream': await import('node:stream'),
		'node:net': await import('node:net'),
		'node:worker_threads': await import('node:worker_threads'),
		'node:fs': await import('node:fs'),
		'node:path': await import('node:path'),
		'./db': { dbPath: join(dir, 'library.db') },
		'./settings': { readSettings: () => settings, updateSettings: (patch) => Object.assign(settings, patch) },
		'./availability': { inventoryCheck: async () => 'no' },
		'./siteRefusals': { rateLimitedFor: () => 0 },
		'./sources/official': { works: [] }
	});

	/* ------------------------------------------------ taking in TMDB's export */
	const movieLines =
		[
			JSON.stringify({ id: 101, original_title: 'Alpha', popularity: 10, adult: false, video: false }),
			JSON.stringify({ id: 102, original_title: 'Beta', popularity: 20, adult: false, video: false })
		].join('\n') + '\n';
	const tvLines = [JSON.stringify({ id: 201, original_name: 'Gamma Show', popularity: 5, adult: false, video: false })].join('\n') + '\n';
	const gz = (text) => new Response(gzipSync(Buffer.from(text)), { status: 200 });
	fetchImpl = async (input) => {
		const url = String(input);
		if (url.includes('movie_ids_')) return gz(movieLines);
		if (url.includes('tv_series_ids_')) return gz(tvLines);
		throw new Error(`unexpected address ${url}`);
	};
	assert.equal(await inv.takeInExport(), true, 'the export is taken in');
	conn = new DatabaseSync(join(dir, 'inventory', 'inventory.db'));
	conn.exec('PRAGMA busy_timeout = 5000');
	const metaOf = () => Object.fromEntries(conn.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
	let meta = metaOf();
	assert.equal(meta.export_day, utcDay);
	assert.equal(meta.export_movie, '2');
	assert.equal(meta.export_tv, '1');
	const ranks = () => Object.fromEntries(conn.prepare("SELECT kind || ':' || id AS k, rank FROM titles ORDER BY rank").all().map((r) => [r.k, r.rank]));
	// Films and shows woven together by each kind's own place: Beta (1/2), Alpha (2/2), Gamma (1/1); ties go by kind and id.
	assert.deepEqual(ranks(), { 'movie:102': 1, 'movie:101': 2, 'tv:201': 3 });

	// A failed download on a newer day leaves the previous export day, metadata and ranks untouched.
	meta = metaOf();
	conn.exec("UPDATE meta SET value = '2000-01-01' WHERE key = 'export_day'");
	const beforeRanks = ranks();
	let attempts = 0;
	fetchImpl = async (input) => {
		const url = String(input);
		if (url.includes('movie_ids_')) return gz(movieLines.replace('Alpha', 'Should Not Land'));
		if (url.includes('tv_series_ids_')) {
			attempts++;
			return new Response('', { status: 404 });
		}
		throw new Error(`unexpected address ${url}`);
	};
	assert.equal(await inv.takeInExport(), false, 'a half-failed export is not taken in');
	assert.equal(attempts, 4, 'it tried today and the three days before');
	assert.equal(metaOf().export_day, '2000-01-01', 'the old export day stays');
	assert.deepEqual(ranks(), beforeRanks, 'ranks stay as they were');
	assert.equal(conn.prepare("SELECT title FROM titles WHERE id = 101").get().title, null, 'nothing from the failed download was written');
	// An empty file from TMDB is refused rather than taken as a day with no titles.
	fetchImpl = async (input) => (String(input).includes('movie_ids_') ? gz(movieLines) : gz(''));
	await assert.rejects(() => inv.takeInExport(), /couldn't be downloaded/);
	assert.equal(metaOf().export_day, '2000-01-01');
	assert.deepEqual(ranks(), beforeRanks);
	const restore = conn.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
	for (const key of ['export_day', 'export_movie', 'export_tv', 'rank_way']) restore.run(key, meta[key]);
	fetchImpl = async () => {
		throw new Error('unexpected fetch');
	};

	/* ------------------------------------------------ fixture data */
	const putTitle = conn.prepare(`INSERT INTO titles (kind, id, original_title, popularity, adult, video, first_listed, last_listed, rank, title, date, votes, anime, imdb, details, details_at)
		VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(kind, id) DO UPDATE SET original_title = excluded.original_title, rank = excluded.rank, title = excluded.title, date = excluded.date,
			votes = excluded.votes, anime = excluded.anime, details = excluded.details, details_at = excluded.details_at`);
	const old = '2026-01-01T00:00:00.000Z';
	const fresh = new Date().toISOString();
	putTitle.run('movie', 101, 'Alpha', 10, '2025-01-01', utcDay, 1, 'Film One', '2020-01-01', 100, 0, 'tt101', 'ok', fresh);
	putTitle.run('movie', 102, 'Beta', 20, '2025-01-01', utcDay, 2, 'Film Two', '2021-02-02', 50, 0, 'tt102', 'ok', fresh);
	putTitle.run('tv', 201, 'Gamma Show', 5, '2025-01-01', utcDay, 3, 'Show Three', '2022-03-03', 30, 1, 'tt201', 'ok', fresh);
	putTitle.run('movie', 103, 'Original Only', 1, '2025-01-01', utcDay, 4, null, '2019-01-01', 0, 0, null, null, null);
	putTitle.run('movie', 104, 'No Date', 1, '2025-01-01', utcDay, 5, 'No Date', '', 0, 0, null, 'ok', old);
	putTitle.run('movie', 105, 'Recently Asked No Date', 1, '2025-01-01', utcDay, 6, 'New No Date', '', 0, 0, null, 'ok', fresh);
	putTitle.run('movie', 106, 'Puzzle 100%', 1, '2025-01-01', utcDay, 7, 'Puzzle 100%', '2020-05-05', 10, 0, null, 'ok', fresh);
	putTitle.run('movie', 107, 'Unknown Original', 1, '2025-01-01', utcDay, 8, null, '2020-06-06', 0, 0, null, 'ok', fresh);

	const putPresence = conn.prepare(`INSERT INTO presence (source, kind, id, state, first_yes, last_yes, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(source, kind, id) DO UPDATE SET state = excluded.state, first_yes = excluded.first_yes, last_yes = excluded.last_yes, checked_at = excluded.checked_at`);
	const yes = '2026-01-11';
	const p = (source, kind, id, state, first = state === 'yes' ? yes : null, last = state === 'yes' ? today : null) => putPresence.run(source, kind, id, state, first, last, fresh);
	// Film One: on Showbox, 7Movies, Movy and Tubi.
	p('Showbox', 'movie', 101, 'yes', yes, today);
	p('7Movies', 'movie', 101, 'yes', today, today);
	p('Movy', 'movie', 101, 'yes', yes, today);
	p('Tubi', 'movie', 101, 'yes', today, today);
	// Film Two: the 5 major sources checked it and only 7Movies has it, copy-protected.
	p('Showbox', 'movie', 102, 'no');
	p('7Movies', 'movie', 102, 'listed', null, null);
	p('Movy', 'movie', 102, 'no');
	p('Vidfast', 'movie', 102, 'no');
	p('Vixsrc', 'movie', 102, 'no');
	// Show Three: on Vixsrc.
	p('Vixsrc', 'tv', 201, 'yes', today, today);
	// Original Only (no TMDB title yet): on Tubi.
	p('Tubi', 'movie', 103, 'yes', today, today);
	p('Movy', 'movie', 103, 'no');
	// Puzzle 100%: checked by Movy only.
	p('Movy', 'movie', 106, 'no');
	// Unknown Original (no TMDB title but rank/date): all five checked, no copy.
	for (const s of ['Showbox', '7Movies', 'Movy', 'Vidfast', 'Vixsrc']) p(s, 'movie', 107, s === '7Movies' ? 'listed' : 'no', null, null);
	// A source no longer in Catalog: ignored everywhere, past days too.
	p('Aniwave', 'movie', 101, 'yes', yes, today);

	const putChange = conn.prepare('INSERT INTO changes (source, kind, id, day, state) VALUES (?, ?, ?, ?, ?)');
	putChange.run('Showbox', 'movie', 101, yes, 'yes');
	putChange.run('Movy', 'movie', 101, yes, 'yes');
	putChange.run('Showbox', 'movie', 102, yes, 'yes');
	putChange.run('Showbox', 'movie', 102, '2026-01-12', 'no');
	putChange.run('Aniwave', 'movie', 101, yes, 'yes');
	const putDaily = conn.prepare('INSERT INTO daily (day, source, has, checked) VALUES (?, ?, ?, ?)');
	putDaily.run(yes, 'Showbox', 2, 2);
	putDaily.run(yes, 'Movy', 1, 1);
	putDaily.run(yes, '7Movies', 0, 3);
	putDaily.run(yes, 'Any source', 2, 3);
	putDaily.run(yesterday, 'Showbox', 1, 2);
	putDaily.run(yesterday, 'Any source', 1, 2);
	const putSize = conn.prepare('INSERT INTO catalog_sizes (day, source, what, n) VALUES (?, ?, ?, ?)');
	putSize.run('2026-01-01', 'Tubi', 'movies', 10);
	putSize.run('2026-01-01', 'NFB', 'movies', 5);
	putSize.run(today, 'Tubi', 'movies', 12); // (NFB didn't report today: its last known count stays.)

	/* ------------------------------------------------ details still to ask (no-date titles come back after a week) */
	const details = inv.nextDetails(10).map((t) => `${t.kind}:${t.id}`);
	assert.deepEqual(details, ['movie:103', 'movie:104'], 'never-asked titles and no-date titles older than a week, never a recently asked one');

	/* ------------------------------------------------ keeping answers and flips */
	inv.keep('TestKeep', { kind: 'movie', id: 999 }, 'no');
	assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM changes WHERE source = 'TestKeep'").get().n, 0, 'a first no is not a flip');
	inv.keep('TestKeep', { kind: 'movie', id: 999 }, 'yes');
	assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM changes WHERE source = 'TestKeep'").get().n, 1);
	inv.keep('TestKeep', { kind: 'movie', id: 999 }, 'yes');
	assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM changes WHERE source = 'TestKeep'").get().n, 1, 'yes again is not a flip');
	const kept = conn.prepare("SELECT state, first_yes, last_yes FROM presence WHERE source = 'TestKeep' AND kind = 'movie' AND id = 999").get();
	assert.deepEqual([kept.state, kept.first_yes, kept.last_yes], ['yes', today, today]);
	// A skip after a yes ends that yes in history too.
	inv.keep('TestKeep', { kind: 'movie', id: 999 }, 'skip');
	const changes = conn.prepare("SELECT day, state FROM changes WHERE source = 'TestKeep' AND kind = 'movie' AND id = 999 ORDER BY rowid").all().map((r) => r.state);
	assert.deepEqual(changes, ['yes', 'no'], 'skip after yes records the end of the yes');
	inv.keep('TestKeep', { kind: 'movie', id: 998 }, 'yes');
	inv.keep('TestKeep', { kind: 'movie', id: 998 }, 'listed');
	assert.deepEqual(conn.prepare("SELECT state FROM changes WHERE source = 'TestKeep' AND id = 998 ORDER BY rowid").all().map((r) => r.state), ['yes', 'no']);
	conn.exec("DELETE FROM presence WHERE source = 'TestKeep'; DELETE FROM changes WHERE source = 'TestKeep'");

	/* ------------------------------------------------ missing lists */
	const major = inv.inventoryMissing({ maxRank: 1000, checked: 'major' });
	assert.deepEqual(major.rows.map((r) => r.id), [102, 107], 'Film Two and Unknown Original are missing on all five major sources');
	assert.equal(major.rows[0].title, 'Film Two');
	assert.equal(major.rows[0].checkedCount, 5);
	assert.equal(major.rows[1].title, 'Unknown Original', 'the original TMDB name is shown while details are not in yet');
	const anyMissing = inv.inventoryMissing({ maxRank: 1000, checked: 'any' });
	assert.deepEqual(anyMissing.rows.map((r) => r.id), [102, 106, 107]);
	assert.deepEqual(inv.inventoryMissing({ maxRank: 1000, checked: 'any', search: '%' }).rows.map((r) => r.id), [106], '% in a search is literal');
	assert.deepEqual(inv.inventoryMissing({ maxRank: 1000, checked: 'any', search: '_' }).rows, [], '_ in a search is literal');
	assert.deepEqual(inv.inventoryMissing({ maxRank: 1000, checked: 'major', search: 'original' }).rows.map((r) => r.id), [107], 'search matches the original name');

	/* ------------------------------------------------ today's report (counts made in the worker) */
	const report = await inv.inventoryReport(today);
	const any = report.sources.find((s) => s.source === 'Any source');
	assert.ok(any, 'Any source is listed');
	assert.deepEqual([any.has, any.asked, any.films, any.shows], [3, 6, 2, 1], 'three titles found (Film One, Original Only, Show Three), six checked');
	assert.ok(!report.sources.some((s) => s.source === 'Aniwave'), 'a gone source is left out');
	const source = (name) => report.sources.find((s) => s.source === name);
	assert.deepEqual([source('Showbox').has, source('Showbox').asked], [1, 3]);
	assert.deepEqual([source('7Movies').has, source('7Movies').asked, source('7Movies').listed], [1, 3, 2]);
	assert.deepEqual([source('Movy').has, source('Movy').asked], [1, 5]);
	assert.deepEqual([source('Tubi').has, source('Tubi').asked], [2, 2]);
	assert.deepEqual([source('Vixsrc').has, source('Vixsrc').asked], [1, 3]);
	assert.deepEqual([source('Vidfast').has, source('Vidfast').asked], [0, 2]);
	assert.equal(report.counting, false);
	assert.equal(report.titles.lookedUp, 7, 'seven titles have their TMDB details');
	assert.equal(report.titles.eligible, 5, 'released titles with details in the top scope');
	assert.equal(report.titles.eligibleAnime, 1);
	assert.equal(report.titles.eligibleAnimeTv, 1);
	assert.equal(report.bands.length, 1);
	assert.deepEqual([report.bands[0].asked, report.bands[0].has], [6, 3]);
	const sizeOf = (r, name) => r.sizes.find((s) => s.source === name && s.what === 'movies')?.n;
	assert.equal(sizeOf(report, 'Tubi'), 12);
	assert.equal(sizeOf(report, 'NFB'), 5, 'a catalog that did not report today keeps its last known size');

	/* ------------------------------------------------ titles list */
	const list = inv.inventoryList({ source: 'any', day: today });
	assert.equal(list.total, 3);
	assert.deepEqual(list.rows.map((r) => r.title), ['Film One', 'Show Three', 'Original Only'], 'the title falls back to the original name while details are missing');
	assert.equal(list.rows[0].sources, '7Movies, Movy, Showbox, Tubi');
	assert.equal(list.rows[0].firstSeen, yes);
	assert.equal(list.rows[0].lastSeen, today);
	assert.deepEqual(inv.inventoryList({ source: 'any', day: today, search: 'original' }).rows.map((r) => r.id), [103], 'searching finds a title by its original name');
	const movyList = inv.inventoryList({ source: 'Movy', day: today });
	assert.equal(movyList.total, 1);
	assert.equal(movyList.rows[0].id, 101);

	/* ------------------------------------------------ a past day */
	const past = await inv.inventoryReport(yes);
	const pastAny = past.sources.find((s) => s.source === 'Any source');
	assert.deepEqual([pastAny.has, pastAny.asked, pastAny.films, pastAny.shows], [2, 3, 2, 0]);
	assert.deepEqual([past.sources.find((s) => s.source === 'Showbox').has, past.sources.find((s) => s.source === 'Showbox').asked], [2, 2]);
	assert.deepEqual([past.sources.find((s) => s.source === 'Movy').has, past.sources.find((s) => s.source === 'Movy').asked], [1, 1]);
	// A source looked for that day with nothing found is still listed.
	assert.deepEqual([past.sources.find((s) => s.source === '7Movies').has, past.sources.find((s) => s.source === '7Movies').asked], [0, 3]);
	assert.ok(!past.sources.some((s) => s.source === 'Aniwave'), 'gone sources are left out of past days too');
	assert.equal(sizeOf(past, 'Tubi'), 10, 'a past day shows the sizes known on that day');
	const pastList = inv.inventoryList({ source: 'Showbox', day: yes });
	assert.deepEqual(pastList.rows.map((r) => r.id), [101, 102]);
	assert.equal(pastList.rows[0].firstSeen, yes, 'a past day list still shows when the title was first found');
	const nextDay = inv.inventoryList({ source: 'Showbox', day: '2026-01-12' });
	assert.deepEqual(nextDay.rows.map((r) => r.id), [101], 'after its no change Film Two is gone that day');
	const pastCsv = inv.inventoryCsv({ source: 'Showbox', day: yes });
	assert.ok(pastCsv.startsWith('\uFEFF'), 'the CSV carries the UTF-8 mark for Excel');
	assert.match(pastCsv, /Film One/);
	assert.match(pastCsv, /Film Two/);

	/* ------------------------------------------------ recheck and close/reopen */
	const rechecked = inv.recheckSource('Movy');
	assert.equal(rechecked, 5);
	assert.equal(conn.prepare("SELECT COUNT(*) AS n FROM presence WHERE source = 'Movy' AND checked_at = '1970-01-01T00:00:00.000Z'").get().n, 5);

	inv.closeInventory();
	// The module was closed before: its next call reopens the database, and its saved statements must not be stale.
	settings.inventoryScope = 'all';
	assert.equal(inv.inventoryStatus().scope, 'all', 'the scope saved before a scan starts is reported');
	inv.keep('TestKeep', { kind: 'movie', id: 997 }, 'yes');
	assert.equal(conn.prepare("SELECT state FROM presence WHERE source = 'TestKeep' AND id = 997").get().state, 'yes');
	conn.exec("DELETE FROM presence WHERE source = 'TestKeep'; DELETE FROM changes WHERE source = 'TestKeep'");

	console.log('Inventory export, keeping, reports, worker counts, lists, missing, searches, recheck and reopen passed.');
} finally {
	globalThis.fetch = realFetch;
	try {
		inv?.closeInventory();
	} catch {}
	try {
		conn?.close();
	} catch {}
	rmSync(dir, { recursive: true, force: true });
}
