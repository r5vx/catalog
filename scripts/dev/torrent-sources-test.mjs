/**
 * The torrenting sources, offline: debrid ranking and the four services' calls, Stremio addons,
 * and Nyaa's release-name parsing, candidate and file choices and picks. No network, no running
 * Catalog, no real keys.
 *   node scripts/dev/torrent-sources-test.mjs
 */
import assert from 'node:assert/strict';
import * as nodeCrypto from 'node:crypto';
import { loadTs } from './load-ts.mjs';

process.env.CATALOG_DEBRID_TEST_BASE = 'https://debrid.test';
process.env.CATALOG_TORRENTIO_BASE = 'https://torrentio.test';

let settings = {};
const cache = new Map();
let tmdb = async () => null;
const imdbSlot = (what) => ({ season: what.season, episode: what.episode });
const queries = {
	getOrderCache: (key) => cache.get(key) ?? null,
	saveOrderCache: (key, value, at) => {
		if (!at) cache.delete(key);
		else cache.set(key, { value, at });
	}
};
const languages = loadTs('src/lib/i18n/languages.ts');
const realDebrid = loadTs('src/lib/server/sources/debrid.ts', {
	'node:crypto': nodeCrypto,
	'../settings': { readSettings: () => settings, updateSettings: (patch) => Object.assign(settings, patch) },
	'../metadata/tmdb': { tmdbGet: (...args) => tmdb(...args) },
	'../episodeOrder': { imdbEpisodeOf: imdbSlot },
	'../db/queries': queries,
	'../../watch': { isImaxCopy: ({ name }) => /IMAX/i.test(name) },
	'../../dates': { shortDate: (value) => new Date(value).toDateString() }
});
const trustedHosts = [];
const realAddons = loadTs('src/lib/server/sources/addons.ts', {
	'node:crypto': nodeCrypto,
	'../settings': { readSettings: () => settings, updateSettings: (patch) => Object.assign(settings, patch) },
	'../metadata/tmdb': { tmdbGet: (...args) => tmdb(...args), toResult: () => null },
	'../episodeOrder': { imdbEpisodeOf: imdbSlot },
	'../db/queries': queries,
	'../relayHosts': { trustAddonHost: (url, headers) => trustedHosts.push({ url, headers }) },
	'./debrid': realDebrid
});
let subtitlesRead = null;
let mkvLinkInfo = async () => null;
let parsedTorrentFiles = [];
const realNyaa = loadTs('src/lib/server/sources/nyaa.ts', {
	'../db/queries': queries,
	'../settings': { readSettings: () => settings },
	'../metadata/tmdb': { tmdbGet: (...args) => tmdb(...args) },
	'../mkv': {
		isTextTrack: (t) => !t.picture,
		isPictureTrack: (t) => Boolean(t.picture),
		playable: () => ({ ok: true, why: '' }),
		subtitleFile: () => ({ text: '' })
	},
	'../pictureSubs': { cuesToSrt: () => '', readMkvPictures: async () => [] },
	'../linkFile': { linkInfo: (...args) => mkvLinkInfo(...args), linkSubtitles: async () => subtitlesRead },
	'../pageText': { decodeText: (value) => value },
	'../../i18n/languages': languages,
	'./debrid': realDebrid,
	'parse-torrent': { __esModule: true, default: async () => ({ files: parsedTorrentFiles }) }
});

/* ------------------------------------------------ fake network */
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const textRes = (body) => new Response(body, { status: 200 });
let route = async () => {
	throw new Error('unexpected fetch');
};
globalThis.fetch = (input, init) => route(String(input), init);
const urlOf = (input) => new URL(String(input));
const jsonBody = (init) => {
	if (init?.body instanceof FormData) return Object.fromEntries(init.body.entries());
	return new URLSearchParams(String(init?.body ?? ''));
};

/* ================================================ debrid: ranking */
{
	const { releaseFrom, ranked } = realDebrid;
	const hash = 'a'.repeat(40);
	const stream = (title, extra = {}) => ({
		infoHash: hash,
		name: 'Torrentio\n1080p',
		title,
		behaviorHints: { filename: 'Movie.2020.mkv' },
		fileIdx: 2,
		...extra
	});
	const base = releaseFrom(stream('Movie.2020.1080p.BluRay.x264.AAC\n👤 12 💾 2.5 GB ⚙️ YTS'));
	assert.equal(base.otherLanguages, false);
	assert.equal(base.quality, '1080p');
	assert.equal(base.gb, 2.5);
	assert.equal(base.seeders, 12);
	assert.equal(base.filename, 'Movie.2020.mkv');
	assert.equal(base.fileIdx, 2);
	assert.equal(base.name, 'Movie.2020.1080p.BluRay.x264.AAC');
	assert.equal(releaseFrom({ infoHash: 'nope' }), null);

	// 🇺🇸, 🇬🇧 and 🇯🇵 are English/Japanese, not "other languages".
	assert.equal(releaseFrom(stream('Movie.2020.1080p.AAC 🇺🇸')).otherLanguages, false);
	assert.equal(releaseFrom(stream('Movie.2020.1080p.AAC 🇬🇧')).otherLanguages, false);
	assert.equal(releaseFrom(stream('Movie.2020.1080p.AAC 🇯🇵')).otherLanguages, false);
	assert.equal(releaseFrom(stream('Movie.2020.1080p.AAC 🇮🇳')).otherLanguages, true);
	assert.equal(releaseFrom(stream('Movie.2020.1080p.Multi Audio')).otherLanguages, true);
	assert.equal(releaseFrom(stream('Movie.2020.1080p.Dual Audio')).otherLanguages, true);

	const rel = (name, extra = {}) => ({ hash, fileIdx: null, filename: `${name}.mkv`, name, quality: '1080p', gb: 2, seeders: 10, otherLanguages: false, ...extra });
	const names = (list) => list.map((r) => r.name);
	const list = [
		rel('A.1080p.x264.AAC', { seeders: 5 }),
		rel('B.1080p.x264.DDP5.1', { seeders: 100 }),
		rel('C.1080p.x264.DTS', { seeders: 100 }),
		rel('D.1080p.REMUX.AAC', { seeders: 100 }),
		rel('E.2160p.HDR.DV.x265.AAC', { seeders: 100, quality: '2160p' }),
		rel('O.2160p.DV.x265.AAC', { seeders: 99, quality: '2160p' }),
		rel('F.1080p.DV.HDR.x265.AAC', { seeders: 1 }),
		rel('G.1080p.x265.AAC', { seeders: 50 }),
		rel('H.1080p.x264.AAC.ITA', { seeders: 50, otherLanguages: true }),
		rel('I.1080p.x264.AAC', { seeders: 50, gb: 30 }),
		rel('J.1080p.x264.AAC', { seeders: 3 }),
		rel('K.720p.x264.AAC', { seeders: 100, quality: '720p' }),
		rel('L.1080p.x264.AAC', { seeders: 99, quality: '' }),
		rel('M.1080p.x264.AAC.15GB', { seeders: 99, gb: 15 }),
		rel('N.2160p.x265.AAC.41GB', { seeders: 99, quality: '2160p', gb: 41 }),
		// An IMAX other-language release would outscore this plain English AV1 one, but stays after it.
		rel('Q.1080p.AV1', { seeders: 100 }),
		rel('R.IMAX.1080p.x265.AAC.ITA', { seeders: 100, otherLanguages: true })
	];
	const ordered = names(ranked(list, '1080p', 'movie'));
	assert.deepEqual(ordered, [
		'M.1080p.x264.AAC.15GB', 'A.1080p.x264.AAC', 'J.1080p.x264.AAC', 'G.1080p.x265.AAC', 'F.1080p.DV.HDR.x265.AAC',
		'K.720p.x264.AAC', 'Q.1080p.AV1', 'R.IMAX.1080p.x265.AAC.ITA', 'H.1080p.x264.AAC.ITA'
	]);
	assert.ok(!ordered.includes('B.1080p.x264.DDP5.1') && !ordered.includes('C.1080p.x264.DTS') && !ordered.includes('D.1080p.REMUX.AAC') && !ordered.includes('I.1080p.x264.AAC') && !ordered.includes('E.2160p.HDR.DV.x265.AAC'));
	// Unlabelled addon streams may fill the 1080p copy only when allowed, after the labelled ones.
	const unlabelled = names(ranked(list, '1080p', 'movie', true));
	assert.ok(unlabelled.includes('L.1080p.x264.AAC'));
	assert.ok(unlabelled.indexOf('L.1080p.x264.AAC') > unlabelled.indexOf('K.720p.x264.AAC'));
	assert.ok(unlabelled.indexOf('L.1080p.x264.AAC') < unlabelled.indexOf('Q.1080p.AV1'));
	assert.ok(unlabelled.indexOf('L.1080p.x264.AAC') < unlabelled.indexOf('R.IMAX.1080p.x265.AAC.ITA'));
	assert.ok(!names(ranked(list, '1080p', 'movie')).includes('L.1080p.x264.AAC'));
	const uhd = names(ranked(list, '2160p', 'movie'));
	assert.deepEqual(uhd, ['E.2160p.HDR.DV.x265.AAC'], 'DV without HDR and over-size 4K are left out');
	console.log('Debrid release parsing and ranking passed.');
}

/* ================================================ Stremio addons */
{
	const { addonBase, readAddon, addonStreams, addonStream, addonListPage } = realAddons;
	assert.equal(addonBase('https://addon.test/abc/manifest.json?token=xyz'), 'https://addon.test/abc?token=xyz');
	assert.equal(addonBase('stremio://addon.test/abc/manifest.json?token=xyz'), 'https://addon.test/abc?token=xyz');
	assert.equal(addonBase('https://addon.test/abc/'), 'https://addon.test/abc');
	assert.equal(addonBase('ftp://addon.test/manifest.json'), null);

	let asked = [];
	route = async (input) => {
		const url = urlOf(input);
		asked.push(url.href);
		assert.equal(url.href, 'https://addon.test/abc/manifest.json?token=xyz');
		return jsonRes({
			id: 'configured',
			name: 'Configured',
			resources: ['stream', { name: 'catalog', types: ['movie'] }],
			types: ['movie', 'series'],
			idPrefixes: ['tt'],
			catalogs: [{ type: 'movie', id: 'list:1', name: 'Picked', extra: [{ name: 'skip' }] }]
		});
	};
	const read = await readAddon('https://addon.test/abc/manifest.json?token=xyz');
	assert.ok(read.addon, 'the configured addon is read');
	assert.equal(read.addon.base, 'https://addon.test/abc?token=xyz');
	assert.equal(read.addon.name, 'Configured');
	assert.equal(read.addon.movies && read.addon.shows, true);
	assert.equal(read.addon.catalogs[0].id, 'list:1');
	assert.equal(read.addon.catalogs[0].pages, true);
	const addon = read.addon;

	tmdb = async (path) => (path.includes('external_ids') ? { imdb_id: 'tt0903747' } : null);
	asked = [];
	route = async (input) => {
		asked.push(urlOf(input).href);
		return jsonRes({ streams: [] });
	};
	await addonStreams(addon, { type: 'tv', id: 1396, season: 2, episode: 3 });
	assert.deepEqual(asked, ['https://addon.test/abc/stream/series/tt0903747:2:3.json?token=xyz'], 'episode ids keep literal colons, with the query after .json');
	asked = [];
	await addonStreams({ ...addon, ids: 'tmdb' }, { type: 'tv', id: 1396, season: 2, episode: 3 });
	assert.deepEqual(asked, ['https://addon.test/abc/stream/series/tmdb:1396:2:3.json?token=xyz']);

	// A full stream: query kept, ready AAC/x264 first, downloading stream left out.
	settings = {
		stremioAddons: JSON.stringify([
			{ ...addon, key: 'a1b2c3d4', streams: true, movies: true, shows: true }
		])
	};
	tmdb = async () => ({ imdb_id: 'tt0816692' });
	asked = [];
	route = async (input) => {
		const url = urlOf(input);
		asked.push(url.href);
		assert.equal(url.href, 'https://addon.test/abc/stream/movie/tt0816692.json?token=xyz');
		return jsonRes({
			streams: [
				{ name: '[RD download]\n1080p', title: 'Film.1080p.x264.AAC', url: 'https://files.test/downloading.mp4' },
				{ name: '[RD+] Addon\n1080p', title: 'Film.1080p.x264.DTS\n👤 9', url: 'https://files.test/dts.mp4' },
				{ name: '[RD+] Addon\n1080p', title: 'Film.1080p.x264.AAC 🇺🇸\n👤 4 💾 1 GB', url: 'https://files.test/good.mp4' }
			]
		});
	};
	const stream = await addonStream('addon:a1b2c3d4:1080p:movie:157336:0:0');
	assert.equal(stream.url, 'https://files.test/good.mp4');

	asked = [];
	tmdb = async () => null;
	route = async (input) => {
		asked.push(urlOf(input).href);
		return jsonRes({ metas: [] });
	};
	await addonListPage('addon~a1b2c3d4~movie~list:1', 1);
	assert.deepEqual(asked, ['https://addon.test/abc/catalog/movie/list:1.json?token=xyz'], 'catalog ids keep colons and the query');
	console.log('Stremio addon links, queries and colons passed.');
}

/* ================================================ Nyaa parsing and selection */
{
	const { readName, candidatesFor, fileFor } = realNyaa;
	const single = readName('[SubsPlease] Sousou no Frieren - 05 (1080p) [C2544FB4].mkv');
	assert.equal(single.episode, 5);
	assert.equal(single.range, null);
	assert.equal(single.season, null);
	assert.equal(single.numbered, false);
	assert.equal(single.batch, false);

	// Season tags in brackets are still seasons.
	for (const [title, season] of [
		['[neoDESU] Sousou no Frieren - 05 [Season 2] (1080p)', 2],
		['[Judas] Sousou no Frieren - 05 (Season 02) [1080p]', 2],
		['[Group] Sousou no Frieren [S02] - 05 (1080p)', 2],
		['[Erai-raws] Sousou no Frieren 2nd Season - 04 [1080p]', 2],
		['[Group] Sousou no Frieren S02E05 (1080p)', 2]
	]) {
		const n = readName(title);
		assert.equal(n.season, season, title);
	}
	const batch2 = readName('[Judas] Sousou no Frieren (Season 02) - 01-12 [1080p]');
	assert.equal(batch2.season, 2);
	assert.deepEqual(batch2.range, [1, 12]);
	assert.equal(batch2.episode, null);

	const v2 = readName('[Group] Sousou no Frieren - 05v2 (1080p).mkv');
	assert.equal(v2.episode, 5);
	assert.equal(v2.version, 2);

	// Film titles ending in a number: a trailing number alone isn't an episode for a film.
	const ocean = readName("Ocean's 11 (2001) [1080p].mkv");
	assert.equal(ocean.episode, 11);
	assert.equal(ocean.numbered, true);
	const jjk = readName('[Group] Jujutsu Kaisen 0 (2021) [1080p BD].mkv');
	assert.equal(jjk.episode, 0);
	assert.equal(jjk.numbered, true);
	const suzume = readName('Suzume.2022.2160p.WEB-DL.x265.AAC.mkv');
	assert.equal(suzume.episode, null);
	assert.equal(suzume.range, null);
	assert.equal(suzume.numbered, false);
	const bare = readName('05.mkv');
	assert.equal(bare.episode, 5);
	assert.equal(bare.numbered, true);

	const rel = (id, title, extra = {}) => ({ id, title, seeders: 10, bytes: 1e9, trusted: true, remake: false, hash: String(id).padStart(40, 'a').slice(-40), ...extra });
	const names = ['sousou no frieren'];
	const show = (season, episode) => ({ type: 'tv', id: 1, season, episode });
	const s2ep5 = rel(1, '[neoDESU] Sousou no Frieren - 05 [Season 2] (1080p) [ABCD].mkv');
	assert.equal(candidatesFor([s2ep5], names, show(1, 5), 0).length, 0, 'a [Season 2] release is not a season 1 episode');
	const picked2 = candidatesFor([s2ep5], names, show(2, 5), 28);
	assert.equal(picked2.length, 1);
	assert.equal(picked2[0].single, true);
	const batchRel = rel(2, '[Judas] Sousou no Frieren (Season 02) - 01-12 [1080p].mkv');
	assert.equal(candidatesFor([batchRel], names, show(2, 5), 28)[0].single, false);
	assert.equal(candidatesFor([batchRel], names, show(1, 5), 0).length, 0);
	// Absolute episode numbers count from season 1 when the show has earlier seasons.
	const abs = rel(3, '[Group] Sousou no Frieren - 33 (1080p).mkv');
	assert.equal(candidatesFor([abs], names, show(2, 5), 28).length, 1);
	// An explicit season 1 episode is not season 2's episode 5.
	const s1e5 = rel(4, '[Group] Sousou no Frieren S01E05 (1080p).mkv');
	assert.equal(candidatesFor([s1e5], names, show(2, 5), 28).length, 0);
	// What can't play here (10-bit H.264) and what nobody shares are left out.
	const tenBit = rel(5, '[Group] Sousou no Frieren - 05 (1080p 10bit x264 AAC).mkv');
	assert.equal(candidatesFor([tenBit], names, show(1, 5), 0).length, 0);
	const noSeeders = rel(6, '[Group] Sousou no Frieren - 05 (1080p x264 AAC).mkv', { seeders: 0 });
	assert.equal(candidatesFor([noSeeders], names, show(1, 5), 0).length, 0);

	const movie = { type: 'movie', id: 1, season: 0, episode: 0 };
	const oceanRel = rel(10, "Ocean's 11 (2001) [1080p x264 AAC].mkv");
	assert.equal(candidatesFor([oceanRel], ['ocean s 11'], movie, 0).length, 1, "Ocean's 11 is a film, not episode 11");
	const zeroRel = rel(11, '[Group] Jujutsu Kaisen 0 (2021) [1080p BD x265 AAC].mkv');
	assert.equal(candidatesFor([zeroRel], ['jujutsu kaisen 0'], movie, 0).length, 1, 'Jujutsu Kaisen 0 is a film, not episode 0');
	const filmBatch = rel(12, '[Group] Jujutsu Kaisen 0 (01-12) [1080p].mkv');
	assert.equal(candidatesFor([filmBatch], ['jujutsu kaisen 0'], movie, 0).length, 0, 'a numbered batch is not a film');

	// Torrent file choices: folder seasons, absolute numbers, specials, bare "05.mkv".
	const files = [
		{ path: 'Sousou no Frieren S01/[Group] Sousou no Frieren - 05.mkv', name: '[Group] Sousou no Frieren - 05.mkv', length: 100 },
		{ path: 'Sousou no Frieren S02/[Group] Sousou no Frieren - 05.mkv', name: '[Group] Sousou no Frieren - 05.mkv', length: 200 },
		{ path: 'Sousou no Frieren S02/[Group] Sousou no Frieren - 06.mkv', name: '[Group] Sousou no Frieren - 06.mkv', length: 200 },
		{ path: 'Sousou no Frieren S02/NCOP.mkv', name: 'NCOP.mkv', length: 300 },
		{ path: 'Sousou no Frieren S02/05.mkv', name: '05.mkv', length: 50 }
	];
	assert.equal(fileFor(files, show(2, 5), 0), 1, 'season folder picks the season 2 file');
	assert.equal(fileFor(files, show(1, 5), 0), 0, 'season folder picks the season 1 file');
	const absoluteFiles = [
		{ path: 'Batch/[Group] Sousou no Frieren - 05.mkv', name: '[Group] Sousou no Frieren - 05.mkv', length: 100 },
		{ path: 'Batch/[Group] Sousou no Frieren - 33.mkv', name: '[Group] Sousou no Frieren - 33.mkv', length: 300 }
	];
	assert.equal(fileFor(absoluteFiles, show(2, 5), 28), 1, 'absolute numbering in a multi-season batch');
	const bareFiles = [
		{ path: 'S2/04.mkv', name: '04.mkv', length: 100 },
		{ path: 'S2/05.mkv', name: '05.mkv', length: 300 }
	];
	assert.equal(fileFor(bareFiles, show(2, 5), 0), 1, 'bare numbered files');
	const specials = [
		{ path: 'S2/05.mkv', name: '05.mkv', length: 100 },
		{ path: 'Specials/05.mkv', name: '05.mkv', length: 999 }
	];
	assert.equal(fileFor(specials, show(2, 5), 0), 0, 'specials are never the episode');
	console.log('Nyaa release names, candidates and file picks passed.');
}

/* ================================================ Nyaa stale picks and subtitle languages */
{
	const { nyaaStream, nyaaFileSubtitles } = realNyaa;
	const key = 'tb-key';
	settings = { debridService: 'torbox', debridKey: key, nyaa: '1' };
	const account = realDebrid.debridAccountKey('torbox', key);
	const hash = 'c'.repeat(40);
	const pickKey = `nyaa-pick|${account}|nyaa:tv:1:1:5`;
	// A pick whose file was marked bad: next ask must clear it and search, not call the service.
	cache.set(pickKey, { value: { hash, file: 0, name: 'x.mkv', release: 'Old', url: 'https://cdn.test/old.mkv', at: Date.now() }, at: Date.now() });
	cache.set(`nyaa-bad|${account}|${hash}:0`, { value: 'cannot play', at: Date.now() });
	const asked = [];
	tmdb = async (path) => (path === '/tv/1' ? { name: 'Frieren', alternative_titles: { results: [] } } : null);
	route = async (input, init) => {
		const url = urlOf(input);
		asked.push(url.href);
		assert.equal(url.hostname, 'nyaa.si', 'no debrid call for a bad picked file');
		return textRes('<rss><channel></channel></rss>');
	};
	const stale = await nyaaStream('nyaa:tv:1:1:5');
	assert.equal(stale.url, '');
	assert.match(stale.why, /Nyaa has nothing for this/);
	assert.equal(cache.get(pickKey), undefined, 'the failed pick is dropped');
	assert.ok(asked.every((url) => url.startsWith('https://nyaa.si/')));

	// Embedded subtitle track languages become proper two-letter codes and English names.
	const subKey = `nyaa-pick|${account}|nyaa:movie:5:0:0`;
	cache.set(subKey, { value: { hash, file: 0, name: 'f.mkv', release: 'F', url: 'https://cdn.test/f.mkv', at: Date.now() }, at: Date.now() });
	subtitlesRead = {
		info: {
			tracks: [
				{ number: 1, language: 'pol', name: '', picture: false },
				{ number: 2, language: 'eng', name: '', picture: false },
				{ number: 3, language: 'ger', name: 'Signs', picture: false },
				{ number: 4, language: 'spa', name: 'Forced', picture: false }
			]
		},
		reader: { done: true, lines: [] }
	};
	const subs = await nyaaFileSubtitles('nyaa:movie:5:0:0');
	assert.deepEqual(
		subs.map((s) => [s.language, s.lang, Boolean(s.default)]),
		[
			['English', 'en', true],
			['Polish', 'pl', false],
			['German', 'de', false],
			['Spanish', 'es', false]
		]
	);
	console.log('Nyaa stale picks and subtitle languages passed.');
}

/* ================================================ Nyaa: search, .torrent, file choice, debrid pick and saved link */
{
	const { nyaaStream } = realNyaa;
	const key = 'tb-key';
	settings = { debridService: 'torbox', debridKey: key, nyaa: '1' };
	const hash = '6'.repeat(40);
	const episodeFile = '[SubsPlease] Ranking of Kings - 01 (1080p) [ABCD1234].mkv';
	const rss = `<rss><channel><item>
		<title>[SubsPlease] Ranking of Kings - 01 (1080p) [ABCD1234].mkv</title>
		<guid isPermaLink="true">https://nyaa.si/view/4242</guid>
		<link>https://nyaa.si/download/4242.torrent</link>
		<nyaa:seeders>42</nyaa:seeders>
		<nyaa:size>1.4 GiB</nyaa:size>
		<nyaa:trusted>Yes</nyaa:trusted>
		<nyaa:remake>No</nyaa:remake>
		<nyaa:infoHash>${hash}</nyaa:infoHash>
	</item></channel></rss>`;
	parsedTorrentFiles = [{ path: `Ranking of Kings/${episodeFile}`, name: episodeFile, length: 1000 }];
	mkvLinkInfo = async () => ({ tracks: [] });
	tmdb = async (path) => (path === '/tv/77' ? { name: 'Ranking of Kings', alternative_titles: { results: [] }, seasons: [{ season_number: 1, episode_count: 23 }] } : null);
	const calls = [];
	let uploads = 0;
	route = async (input, init = {}) => {
		const url = urlOf(input);
		calls.push(`${init.method ?? 'GET'} ${url.hostname}${url.pathname}`);
		if (url.hostname === 'nyaa.si') {
			if (url.pathname === '/') return textRes(rss);
			if (url.pathname === '/download/4242.torrent') return new Response('fake-torrent');
		}
		if (url.hostname === 'debrid.test') {
			if (url.pathname === '/tb/torrents/createtorrent') {
				assert.ok(init.body instanceof FormData);
				const form = jsonBody(init);
				assert.equal(form.magnet, `magnet:?xt=urn:btih:${hash}`);
				assert.equal(form.add_only_if_cached, undefined, 'Nyaa gets uncached releases when nobody has them');
				uploads++;
				return jsonRes({ success: true, data: { torrent_id: 303, hash, auth_id: 'x' } });
			}
			if (url.pathname === '/tb/torrents/mylist') {
				assert.equal(url.searchParams.get('id'), '303');
				return jsonRes({
					success: true,
					data: {
						id: 303,
						download_finished: true,
						download_present: true,
						files: [{ id: 5, name: `Ranking of Kings/${episodeFile}`, short_name: episodeFile, size: 1000 }]
					}
				});
			}
			if (url.pathname === '/tb/torrents/requestdl') {
				assert.equal(url.searchParams.get('torrent_id'), '303');
				assert.equal(url.searchParams.get('file_id'), '5');
				return jsonRes({ success: true, data: 'https://cdn.test/ranking-01.mkv' });
			}
		}
		return jsonRes({ error: 'unexpected address' }, 404);
	};
	const first = await nyaaStream('nyaa:tv:77:1:1');
	assert.equal(first.url, 'https://cdn.test/ranking-01.mkv');
	assert.equal(first.name, '[SubsPlease] Ranking of Kings - 01 (1080p) [ABCD1234].mkv');
	assert.equal(uploads, 1);
	const callsAfter = calls.length;
	// Its debrid link is kept: a second play doesn't search or ask again.
	const second = await nyaaStream('nyaa:tv:77:1:1');
	assert.equal(second.url, 'https://cdn.test/ranking-01.mkv');
	assert.equal(calls.length, callsAfter);
	// A new link (the old one ran out) asks the service for the same picked torrent, not a new upload.
	const fresh = await nyaaStream('nyaa:tv:77:1:1', true);
	assert.equal(fresh.url, 'https://cdn.test/ranking-01.mkv');
	assert.equal(uploads, 1);
	console.log('Nyaa full pick flow passed.');
}

/* ================================================ TorBox: multipart create, cached-only and duplicates */
{
	const { debridStream, getOnDebrid } = realDebrid;
	const key = 'tb-key';
	settings = { debridService: 'torbox', debridKey: key, nyaa: '1' };
	tmdb = async (path) => (path.includes('external_ids') ? { imdb_id: 'tt0816692' } : null);
	const hashA = 'a'.repeat(40);
	const hashB = 'b'.repeat(40);
	const torrentio = [
		{ infoHash: hashA, name: 'Torrentio\n1080p', title: 'Film.1080p.x264.AAC 🇺🇸\n👤 20 💾 2 GB', behaviorHints: { filename: 'Film.A.mkv' }, fileIdx: 0 },
		{ infoHash: hashB, name: 'Torrentio\n1080p', title: 'Film.1080p.x265.AAC 🇬🇧\n👤 10 💾 2 GB', behaviorHints: { filename: 'Film.B.mkv' }, fileIdx: 0 }
	];
	const calls = [];
	let duplicate = false;
	const itemFiles = [{ id: 7, name: 'Folder/Film.A.mkv', short_name: 'Film.A.mkv', size: 2e9 }];
	const created = [];
	route = async (input, init = {}) => {
		const url = urlOf(input);
		calls.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`);
		if (url.hostname === 'torrentio.test') return jsonRes({ streams: torrentio });
		assert.equal(url.hostname, 'debrid.test');
		const auth = new Headers(init.headers).get('authorization');
		assert.equal(auth, `Bearer ${key}`);
		if (url.pathname === '/tb/torrents/checkcached') {
			return jsonRes({ success: true, data: [{ hash: hashA }] });
		}
		if (url.pathname === '/tb/torrents/createtorrent') {
			assert.ok(init.body instanceof FormData, 'TorBox create goes as multipart/form-data');
			const form = jsonBody(init);
			assert.equal(form.magnet, `magnet:?xt=urn:btih:${hashA}`);
			assert.equal(form.allow_zip, 'false');
			created.push(form);
			if (duplicate) return jsonRes({ success: false, error: 'DUPLICATE_ITEM', detail: 'This torrent already exists' }, 409);
			return jsonRes({ success: true, data: { torrent_id: 101, hash: hashA, auth_id: 'x' } });
		}
		if (url.pathname === '/tb/torrents/mylist') {
			const id = url.searchParams.get('id');
			if (id === '101') return jsonRes({ success: true, data: { id: 101, hash: hashA, download_finished: true, download_present: true, files: itemFiles } });
			// The whole list (when a duplicate add is looked up again).
			return jsonRes({ success: true, data: [{ id: 101, hash: hashA, download_finished: true, download_present: true, files: itemFiles }] });
		}
		if (url.pathname === '/tb/torrents/requestdl') {
			assert.equal(url.searchParams.get('token'), key);
			assert.equal(url.searchParams.get('torrent_id'), '101');
			assert.equal(url.searchParams.get('file_id'), '7');
			return jsonRes({ success: true, data: 'https://cdn.test/film-a.mkv' });
		}
		return jsonRes({ success: false, error: 'ENDPOINT_NOT_FOUND' }, 404);
	};
	const first = await debridStream('debrid:1080p:movie:157336:0:0');
	assert.equal(first.url, 'https://cdn.test/film-a.mkv');
	assert.equal(created.length, 1);
	assert.equal(created[0].add_only_if_cached, 'true', 'the cached copy probe adds only cached torrents');
	assert.equal(created[0].add_only_if_cached === undefined, false);
	// Cached: the second call doesn't ask again.
	const before = calls.length;
	assert.equal((await debridStream('debrid:1080p:movie:157336:0:0')).url, 'https://cdn.test/film-a.mkv');
	assert.equal(calls.length, before);
	// After the link's kept time (or fresh): a duplicate add still plays the copy already on the account.
	duplicate = true;
	const again = await debridStream('debrid:1080p:movie:157336:0:0', true);
	assert.equal(again.url, 'https://cdn.test/film-a.mkv');
	assert.ok(calls.some((one) => one.includes('/tb/torrents/mylist') && !one.includes('id=')), 'duplicate item looked up in the list');

	// getOnDebrid (Nyaa): multipart without cached-only, progress then ready with a file.
	const hashC = 'd'.repeat(40);
	const torrentRelease = { hash: hashC, fileIdx: 1, filename: 'Episode.mkv', name: 'Episode', quality: '', gb: 0, seeders: 0, otherLanguages: false };
	let phase = 'getting';
	const created2 = [];
	calls.length = 0;
	route = async (input, init = {}) => {
		const url = urlOf(input);
		calls.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`);
		if (url.pathname === '/tb/torrents/createtorrent') {
			assert.ok(init.body instanceof FormData);
			const form = jsonBody(init);
			assert.equal(form.magnet, `magnet:?xt=urn:btih:${hashC}`);
			assert.equal(form.add_only_if_cached, undefined);
			created2.push(form);
			return jsonRes({ success: true, data: { torrent_id: 202 } });
		}
		if (url.pathname === '/tb/torrents/mylist') {
			if (phase === 'getting') return jsonRes({ success: true, data: { id: 202, progress: 0.25, seeds: 4, download_finished: false, download_present: false, download_state: 'downloading' } });
			return jsonRes({
				success: true,
				data: {
					id: 202,
					progress: 1,
					download_finished: true,
					download_present: true,
					download_state: 'cached',
					files: [
						{ id: 1, name: 'Folder/Sample.mkv', short_name: 'Sample.mkv', size: 5 },
						{ id: 2, name: 'Folder/Episode.mkv', short_name: 'Episode.mkv', size: 500 }
					]
				}
			});
		}
		if (url.pathname === '/tb/torrents/requestdl') {
			assert.equal(url.searchParams.get('torrent_id'), '202');
			assert.equal(url.searchParams.get('file_id'), '2');
			return jsonRes({ success: true, data: 'https://cdn.test/episode.mkv' });
		}
		return jsonRes({ success: false, error: 'ENDPOINT_NOT_FOUND' }, 404);
	};
	const getting = await getOnDebrid(torrentRelease, 'torbox', key);
	assert.equal(getting.url, null);
	assert.match(getting.why, /25%/);
	phase = 'ready';
	const ready = await getOnDebrid(torrentRelease, 'torbox', key);
	assert.equal(ready.url, 'https://cdn.test/episode.mkv');
	assert.equal(created2.length, 1, 'the same torrent is not created again');
	console.log('TorBox multipart create, cached-only, duplicates and getOnDebrid passed.');
}

/* ================================================ Real-Debrid: duplicate/active reuse and chosen file link */
{
	const { debridStream, getOnDebrid } = realDebrid;
	const key = 'rd-key';
	settings = { debridService: 'realdebrid', debridKey: key };
	tmdb = async (path) => (path.includes('external_ids') ? { imdb_id: 'tt0816692' } : null);
	const hash1 = 'e'.repeat(40);
	const hash2 = 'f'.repeat(40);
	const torrentio = [
		{ infoHash: hash1, name: 'Torrentio\n1080p', title: 'Film.1080p.x264.AAC\n👤 20', behaviorHints: { filename: 'Film.R1.mkv' }, fileIdx: 0 },
		{ infoHash: hash2, name: 'Torrentio\n1080p', title: 'Film.1080p.x264.AAC\n👤 10', behaviorHints: { filename: 'Film.R2.mkv' }, fileIdx: 0 }
	];
	const calls = [];
	let existingStatus = 'downloaded';
	let firstActive = true;
	let unrestricted = '';
	route = async (input, init = {}) => {
		const url = urlOf(input);
		calls.push(`${init.method ?? 'GET'} ${url.pathname}`);
		if (url.hostname === 'torrentio.test') return jsonRes({ streams: torrentio });
		assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${key}`);
		if (url.pathname === '/rd/torrents/addMagnet') {
			const form = jsonBody(init);
			if (firstActive) {
				firstActive = false;
				assert.equal(form.get('magnet'), `magnet:?xt=urn:btih:${hash1}`);
				return jsonRes({ error: 'This torrent is already active', error_code: 33 }, 400);
			}
			assert.equal(form.get('magnet'), `magnet:?xt=urn:btih:${hash2}`);
			return jsonRes({ id: 'NEW2', uri: '' }, 201);
		}
		if (url.pathname === '/rd/torrents') {
			// First release already on the account; second is fetched only when the first isn't ready.
			return jsonRes(existingStatus === 'downloaded' ? [{ id: 'EXIST', hash: hash1 }, { id: 'NEW2', hash: hash2 }] : [{ id: 'EXIST', hash: hash1 }]);
		}
		if (url.pathname === '/rd/torrents/info/EXIST') {
			return jsonRes({
				id: 'EXIST',
				status: existingStatus,
				progress: existingStatus === 'downloaded' ? 100 : 30,
				seeders: 3,
				files: [
					{ id: 1, path: '/Other.mkv', bytes: 10, selected: 0 },
					{ id: 2, path: '/Extra.mkv', bytes: 20, selected: 0 },
					{ id: 3, path: '/Film.R1.mkv', bytes: 30, selected: 1 }
				],
				links: ['https://real-debrid.com/d/LINK_FILM']
			});
		}
		if (url.pathname === '/rd/torrents/info/NEW2') {
			return jsonRes({ id: 'NEW2', status: 'downloaded', files: [{ id: 1, path: '/Film.R2.mkv', bytes: 30, selected: 1 }], links: ['https://real-debrid.com/d/LINK2'] });
		}
		if (url.pathname === '/rd/unrestrict/link') {
			unrestricted = jsonBody(init).get('link') ?? '';
			return jsonRes({ download: `https://cdn.test/${unrestricted.split('/').pop()}.mkv` });
		}
		if (url.pathname.startsWith('/rd/torrents/delete/')) return new Response(null, { status: 204 });
		return jsonRes({ error: 'unknown_ressource', error_code: 7 }, 404);
	};
	const played = await debridStream('debrid:1080p:movie:157336:0:0');
	assert.equal(played.url, 'https://cdn.test/LINK_FILM.mkv');
	assert.equal(unrestricted, 'https://real-debrid.com/d/LINK_FILM');
	assert.ok(!calls.some((one) => one.startsWith('DELETE')), "an existing account torrent is never deleted");
	assert.ok(!calls.some((one) => one.includes('selectFiles')), 'a selected file is not selected again');

	// An existing torrent that isn't ready yet is left alone; the next release is added and plays.
	existingStatus = 'downloading';
	firstActive = true;
	const calls2 = [];
	calls2.push(...calls);
	const next = await debridStream('debrid:1080p:movie:157336:0:0', true);
	assert.equal(next.url, 'https://cdn.test/LINK2.mkv');
	const deletes = calls.slice(calls2.length).filter((one) => one.startsWith('DELETE'));
	assert.ok(!deletes.some((one) => one.includes('EXIST')), "another download on the account isn't deleted");

	// getOnDebrid: an active torrent already there is reused; the chosen file's own link is unlocked.
	const hash3 = '1'.repeat(40);
	const release = { hash: hash3, fileIdx: 1, filename: 'Film.R3.mkv', name: 'Film.R3', quality: '', gb: 0, seeders: 0, otherLanguages: false };
	const calls3 = [];
	let added = false;
	route = async (input, init = {}) => {
		const url = urlOf(input);
		calls3.push(`${init.method ?? 'GET'} ${url.pathname}`);
		if (url.pathname === '/rd/torrents/addMagnet') return jsonRes({ error: 'This torrent is already active', error_code: 33 }, 400);
		if (url.pathname === '/rd/torrents') return jsonRes([{ id: 'OLD3', hash: hash3 }]);
		if (url.pathname === '/rd/torrents/info/OLD3') {
			added = true;
			return jsonRes({ id: 'OLD3', status: 'downloaded', files: [{ id: 1, path: '/Film.R3.mkv', bytes: 30, selected: 1 }], links: ['https://real-debrid.com/d/OLD3'] });
		}
		if (url.pathname === '/rd/unrestrict/link') {
			assert.equal(jsonBody(init).get('link'), 'https://real-debrid.com/d/OLD3');
			return jsonRes({ download: 'https://cdn.test/old3.mkv' });
		}
		return jsonRes({ error: 'unknown_ressource', error_code: 7 }, 404);
	};
	const reused = await getOnDebrid(release, 'realdebrid', key);
	assert.equal(reused.url, 'https://cdn.test/old3.mkv');
	assert.ok(added);
	console.log('Real-Debrid active reuse and chosen links passed.');
}

/* ================================================ AllDebrid: ownership and unlock in place */
{
	const { debridStream, getOnDebrid } = realDebrid;
	const key = 'ad-key';
	settings = { debridService: 'alldebrid', debridKey: key };
	tmdb = async (path) => (path.includes('external_ids') ? { imdb_id: 'tt0816692' } : null);
	const hashes = ['2'.repeat(40), '3'.repeat(40), '4'.repeat(40)];
	const torrentio = [
		{ infoHash: hashes[0], name: 'Torrentio\n1080p', title: 'Film.1080p.x264.AAC\n👤 30', behaviorHints: { filename: 'Film.A.mkv' }, fileIdx: 0 },
		{ infoHash: hashes[1], name: 'Torrentio\n1080p', title: 'Film.1080p.x264.AAC\n👤 20', behaviorHints: { filename: 'Film.B.mkv' }, fileIdx: 0 },
		{ infoHash: hashes[2], name: 'Torrentio\n1080p', title: 'Film.1080p.x264.AAC\n👤 10', behaviorHints: { filename: 'Film.C.mkv' }, fileIdx: 0 }
	];
	const calls = [];
	const deleted = [];
	let nextId = 56;
	let uploads = 0;
	const filesFor = (hash) => [{ n: 'Film.mkv', s: 100, l: `https://alldebrid.com/f/${hash}` }];
	route = async (input, init = {}) => {
		const url = urlOf(input);
		calls.push(`${init.method ?? 'GET'} ${url.pathname}${url.search}`);
		if (url.hostname === 'torrentio.test') return jsonRes({ streams: torrentio });
		assert.equal(url.searchParams.get('agent'), 'catalog');
		assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${key}`);
		if (url.pathname === '/ad/v4.1/magnet/status') {
			const id = url.searchParams.get('id');
			if (id) return jsonRes({ status: 'success', data: { magnets: [{ id: Number(id), statusCode: 1 }] } });
			return jsonRes({ status: 'success', data: { magnets: [{ id: 55, statusCode: 1 }] } });
		}
		if (url.pathname === '/ad/v4/magnet/upload') {
			uploads++;
			const hash = (jsonBody(init).get('magnets[]') ?? '').match(/btih:([a-f0-9]{40})/i)?.[1] ?? '';
			if (hash === hashes[0]) return jsonRes({ status: 'success', data: { magnets: [{ id: 55, hash, ready: false }] } });
			const id = nextId++;
			return jsonRes({ status: 'success', data: { magnets: [{ id, hash, ready: hash === hashes[2] }] } });
		}
		if (url.pathname === '/ad/v4/magnet/delete') {
			deleted.push(url.searchParams.get('id'));
			return jsonRes({ status: 'success', data: { message: 'deleted' } });
		}
		if (url.pathname === '/ad/v4/magnet/files') {
			const list = url.searchParams.getAll('id[]');
			const hash = list[0] === '55' ? hashes[0] : hashes[2];
			return jsonRes({ status: 'success', data: { magnets: [{ id: Number(list[0]), files: [{ n: 'Folder', e: filesFor(hash) }] }] } });
		}
		if (url.pathname === '/ad/v4/link/unlock') {
			const link = url.searchParams.get('link');
			return jsonRes({ status: 'success', data: { link: `${link.replace('alldebrid.com/f/', 'cdn.test/')}.mp4` } });
		}
		return jsonRes({ status: 'error', error: { code: '404', message: 'no such address' } }, 404);
	};
	const played = await debridStream('debrid:1080p:movie:157336:0:0');
	assert.equal(played.url, `https://cdn.test/${hashes[2]}.mp4`);
	assert.deepEqual(deleted, ['56'], "the user's own magnet (55) is kept; only the newly added miss (56) is deleted");
	assert.equal(uploads, 3);

	// A ready Nyaa pick unlocks its existing magnet; asking again doesn't upload it anew.
	const hash5 = '5'.repeat(40);
	const release = { hash: hash5, fileIdx: 0, filename: 'Film.E.mkv', name: 'Film.E', quality: '', gb: 0, seeders: 0, otherLanguages: false };
	let uploadCount = 0;
	let statusId = '';
	route = async (input, init = {}) => {
		const url = urlOf(input);
		assert.equal(url.searchParams.get('agent'), 'catalog');
		if (url.pathname === '/ad/v4/magnet/upload') {
			uploadCount++;
			return jsonRes({ status: 'success', data: { magnets: [{ id: 88, hash: hash5, ready: true }] } });
		}
		if (url.pathname === '/ad/v4.1/magnet/status') {
			statusId = url.searchParams.get('id') ?? '';
			return jsonRes({ status: 'success', data: { magnets: [{ id: 88, statusCode: 4, status: 'Ready' }] } });
		}
		if (url.pathname === '/ad/v4/magnet/files') {
			assert.deepEqual(url.searchParams.getAll('id[]'), ['88']);
			return jsonRes({ status: 'success', data: { magnets: [{ id: 88, files: [{ n: 'Film.E.mkv', s: 100, l: 'https://alldebrid.com/f/E' }] }] } });
		}
		if (url.pathname === '/ad/v4/link/unlock') {
			return jsonRes({ status: 'success', data: { link: 'https://cdn.test/E.mp4' } });
		}
		return jsonRes({ status: 'error', error: { code: '404', message: 'no such address' } }, 404);
	};
	assert.equal((await getOnDebrid(release, 'alldebrid', key)).url, 'https://cdn.test/E.mp4');
	assert.equal((await getOnDebrid(release, 'alldebrid', key)).url, 'https://cdn.test/E.mp4');
	assert.equal(uploadCount, 1, 'the remembered magnet is unlocked in place, not uploaded again');
	assert.equal(statusId, '88');
	console.log('AllDebrid ownership and in-place unlock passed.');
}

console.log('\nAll torrent source tests passed.');
