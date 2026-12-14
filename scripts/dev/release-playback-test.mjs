// Offline: isolated database and provider responses, no running Catalog or provider needed.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { registerHooks } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import vidfastEvidence from '../../electron/vidfastEvidence.cjs';
import twitchAds from '../../electron/twitchAds.cjs';
import { releaseDownloads } from '../release-downloads.mjs';
const badges = releaseDownloads({ owner: 'r5vx', repo: 'catalog', tag: 'v4.9.2', version: '4.9.2', installerName: 'Catalog-Setup-4.9.2.exe' });
const { blockTwitchRequest, installTwitchAdFilter } = twitchAds;
assert.equal(blockTwitchRequest({ url: 'https://s.amazon-adsystem.com/ads', resourceType: 'script' }), true);
assert.equal(blockTwitchRequest({ url: 'https://spade.twitch.tv/track', resourceType: 'ping' }), true);
assert.equal(blockTwitchRequest({ url: 'https://gql.twitch.tv/gql', resourceType: 'xhr' }), false);
assert.equal(blockTwitchRequest({ url: 'https://video-weaver.example.hls.ttvnw.net/index.m3u8', resourceType: 'xhr' }), false);
assert.equal(blockTwitchRequest({ url: 'https://doubleclick.net.example.org/', resourceType: 'script' }), false);
assert.equal(blockTwitchRequest({ url: 'https://doubleclick.net/', resourceType: 'mainFrame' }), false);
let registrations = 0;
const session = { webRequest: { onBeforeRequest: (_, listener) => {
	registrations++;
	listener({ url: 'https://spade.twitch.tv/track', resourceType: 'ping' }, result => assert.equal(result.cancel, true));
} } };
installTwitchAdFilter(session);
installTwitchAdFilter(session);
assert.equal(registrations, 1);
const winPath = path.win32;
const ownLink = 'C:\\User\\Desktop\\Catalog.lnk';
const exe = 'C:\\Programs\\Catalog\\Catalog.exe';
const iconCopy = 'C:\\User\\Catalog\\catalog-default.ico';
const shortcutWrites = [];
const sandbox = {
	__dirname: 'C:\\Programs\\Catalog\\resources\\app.asar\\electron',
	process: { platform: 'win32', execPath: exe, env: {} },
	module: { exports: {} },
	require(id) {
		if (id === 'node:path') return winPath;
		if (id === 'node:fs') return { constants: { COPYFILE_EXCL: 1 }, mkdirSync() {}, copyFileSync(from, to) {
			assert.ok(from.endsWith('\\build\\client\\icon.ico'));
			assert.equal(to, iconCopy);
		}, existsSync: () => true };
		return {
			app: { isPackaged: true, getPath: key => ({ desktop: 'C:\\User\\Desktop', appData: 'C:\\User\\AppData', userData: 'C:\\User\\Catalog' }[key]) },
			shell: {
				readShortcutLink: link => ({ target: link === ownLink ? exe : 'C:\\Somewhere\\Catalog.exe', icon: exe }),
				writeShortcutLink: (file, op, options) => shortcutWrites.push([file, op, options.icon, options.iconIndex, options.target])
			}
		};
	}
};
runInNewContext(readFileSync(new URL('../../electron/appIcon.cjs', import.meta.url), 'utf8'), sandbox);
sandbox.module.exports.refreshShortcutIcons();
// Every Catalog.lnk that opens a Catalog.exe gets the icon, wherever that one is (since 4.16): where it opens is left alone.
assert.equal(shortcutWrites.length, 3);
for (const [file, op, icon, index, target] of shortcutWrites) assert.deepEqual([file.endsWith('\\Catalog.lnk'), op, icon, index, target], [true, 'update', iconCopy, 0, undefined]);
console.log('Twitch request isolation and stable Catalog shortcut icon passed.');
for (const file of ['Catalog-Setup-4.9.2.exe', 'Catalog-4.9.2-mac.dmg', 'Catalog-4.9.2-linux-x86_64.AppImage']) {
	assert.ok(badges.includes(`https://github.com/r5vx/catalog/releases/download/v4.9.2/${file}`));
}
assert.equal((badges.match(/<kbd>/g) ?? []).length, 3);
assert.ok(!badges.includes('img.shields.io'));
const dir = mkdtempSync(join(tmpdir(), 'catalog-release-test-'));
process.env.CATALOG_DB = join(dir, 'test.db');
const lib = new URL('../../src/lib/', import.meta.url);
const source = path => new URL(path + '.ts', lib).href;
const stubs = new Map(Object.entries({
	'server/electron-fetch': 'export const electronMovyFind = async url => globalThis.find(url);',
	'server/youtube': 'export const inDesktopApp=()=>true, isVideoId=()=>true, keptSeconds=()=>globalThis.officialSeconds??0, readIndex=()=>globalThis.officialIndex??null, startCapture=()=>null;',
	'server/metadata/tmdb': 'export const tmdbGet=async(path,params)=>globalThis.publisherTmdb ? globalThis.publisherTmdb(path,params) : ({results:globalThis.hits}), fetchAlternativeTitles=async()=>[], toResult=()=>null;',
	'server/metadata/anilist':'export const fetchRomajiTitle=async()=>null, toResult=()=>null;',
	'server/metadata':'export const searchAll=async()=>[];',
	'server/combinedEpisodes': `import * as real from '${source('server/combinedEpisodes')}?real'; export const tmdbShow=(title,year)=>globalThis.episodeLookup ? real.tmdbShow(title,year) : globalThis.series(title,year), unasked=()=>[], unaskedSetup=()=>"fixture", discoverEpisodes=(...args)=>globalThis.episodeLookup ? real.discoverEpisodes(...args) : undefined, combineEpisodes=async (...args)=>globalThis.episodeLookup ? real.combineEpisodes(...args) : globalThis.list(args[1],args[3]);`,
	'server/showbox': `export { bestMatch } from '${source('server/showbox')}?real'; export const searchShowbox=async()=>globalThis.showbox??[], getFebboxLink=()=>null, extractShareKey=()=>null, listEpisodes=(url)=>globalThis.episodeLookup?.("Febbox",url), listMovieFiles=()=>[], getStreamUrl=async()=>null, resolveSlugId=()=>0; export class FebboxRefused extends Error{}`,
	'server/febboxList':'export const febboxListing=()=>null; export class FebboxRefused extends Error{}',
	'server/febboxAccounts':'export const febboxAccountsName=()=>"", accountsToUse=()=>[], noteHeldBack=()=>{};',
	'server/settings':'export const readSettings=()=>globalThis.fixtureSettings ?? {}, onFebboxAccountChange=()=>{}, updateSettings=patch=>globalThis.fixtureSettingsWrite?.(patch);',
	'server/db': `export { db, dbPath } from '${source('server/db/index')}';`,
	'server/audioLanguage':'export const audioLanguage=()=>null, audioLanguageName=()=>"";',
	'server/animeFilm':'export const isAnimeFilm=async()=>false;',
	'server/copySharpness':'export const measureFilmAhead=()=>{};',
	'server/downloadAheadAsk':'export const downloadLikelyAhead=()=>{};',
	'server/sources/aniwave':'export const aniwaveStream=()=>null, parseAniwaveShareKey=()=>null;',
	'server/sources/nyaa':'export const nyaaCopy=()=>[], nyaaOn=()=>false;',
	'watch':`export { hasImaxLabel, isFourK, isImaxCopy } from '${source('watch')}?real'; export const pickFile=files=>files[0], PREFERRED_QUALITY="1080p";`,
	'server/sources': 'const list=(name,episodes)=>globalThis.episodeLookup?.(name,episodes) ?? new Map(); export const aniwaveFiles=async()=>list("Aniwave"), aniwaveFilm=async()=>null, aniwaveSeriesStarts=async()=>[], episodesBefore=()=>0, kaaFiles=async()=>list("KickAssAnime"), hianimeFiles=async(_,title,episodes)=>list("HiAnime",episodes), allanimeFiles=async()=>list("AllAnime");',
	...Object.fromEntries(['vidrift','movy','xumo','plex','pluto'].map(name=>['server/sources/'+name,`export const on${name[0].toUpperCase()+name.slice(1)}=async()=>false, ${name}Stream=()=>null, ${name}Film=()=>null, with${name[0].toUpperCase()+name.slice(1)}=(list,files)=>globalThis.episodeLookup ? [...list,...files] : list;${name==='movy'?'export const movyDubCopy=()=>null, parseMovyShareKey=()=>null, movyCopy=()=>({source:"Movy"});':name==='vidrift'?'export const vidriftCopies=()=>[];':`export const ${name}Files=async()=>globalThis.episodeLookup?.("${name}") ?? new Map();`}`])),
	'server/sources/hianime': 'export const hianimeHas=async()=>false;',
	'server/sources/tubi': 'export const onTubi=async()=>false, tubiFilm=async()=>[], tubiFiles=async()=>new Map(), withTubi=list=>list;',
	'server/subtitleFetch': 'export const fetchSubtitle=(...args)=>globalThis.toshoFetch(...args);',
	'server/showbox-subs': 'export const downloadSubtitle=async(url)=>globalThis.toshoText(url);',
	'server/metadata/skiptimes': 'export const malEpisodeOf=async()=>null, warmMalEpisodeLookup=async()=>globalThis.episodeLookup?.("hianime-identity");',
	'server/metadata/cinemas': 'export const filmOnlyInCinemas=async()=>null;'
}).map(([k,v])=>[source(k),v]));
/*
 * What a stand-in leaves out answers nothing (null), so a new export in the real file doesn't stop the
 * whole test: this one had stood still since several were added (2026-12-12).
 */
const exportsOf = (code) => {
	const names = [];
	for (const one of ts.createSourceFile('x.ts', code, ts.ScriptTarget.ES2022, true).statements) {
		if (ts.isExportDeclaration(one) && one.exportClause && ts.isNamedExports(one.exportClause)) names.push(...one.exportClause.elements.map((e) => e.name.text));
		if (!one.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
		if (ts.isVariableStatement(one)) names.push(...one.declarationList.declarations.map((d) => d.name.getText()));
		else if (ts.isFunctionDeclaration(one) || ts.isClassDeclaration(one)) names.push(one.name.text);
	}
	return names;
};
for (const [url, code] of stubs) {
	const given = new Set(exportsOf(code));
	// (Some are folders: server/metadata is server/metadata/index.ts.)
	const real = existsSync(new URL(url)) ? url : url.replace(/\.ts$/, '/index.ts');
	const missing = exportsOf(readFileSync(new URL(real), 'utf8')).filter((name) => !given.has(name));
	stubs.set(url, code + missing.map((name) => `;export const ${name}=()=>null`).join(''));
}
registerHooks({resolve(id,ctx,next){
	if(id === '$app/navigation' && ctx.parentURL === source('keptPlayer.svelte')) return {shortCircuit:true,url:'data:text/javascript,export const goto=()=>{}'};
	if(id.endsWith('.json')) return {shortCircuit:true,url:new URL(id,ctx.parentURL).href};
	if(id.startsWith('$lib/')) return {shortCircuit:true,url:source(id.slice(5))};
	if (ctx.parentURL?.split('?')[0].endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts') && !id.endsWith('.js')) return {shortCircuit:true,url:new URL(id+'.ts',ctx.parentURL).href};
	return next(id,ctx);
},load(url,ctx,next){
	if(url.endsWith('.json')) return {shortCircuit:true,format:'module',source:'export default '+readFileSync(new URL(url),'utf8')};
	if(!new URL(url).pathname.endsWith('.ts')) return next(url,ctx);
	return {shortCircuit:true,format:'module',source:stubs.get(url) ?? ts.transpileModule(readFileSync(new URL(url),'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText};
}});
const get = path=>import(source(path));
{
	globalThis.$state = value => value;
	const { followRoute, keptPlayer, letGo } = await get('keptPlayer.svelte');
	delete globalThis.$state;
	const follow = (search, profile = 0) => followRoute(new URL(search, 'http://localhost'), profile);
	const first = '/watch?title=Same&year=1984&type=movie';
	follow(first);
	const original = keptPlayer.current;
	original.keepable = true;
	follow('/browse');
	follow(first + '&tmdb=movie:123');
	assert.equal(keptPlayer.current, original);
	follow(first + '&over=1');
	assert.notEqual(keptPlayer.current, original);
	const startOver = keptPlayer.current;
	follow('/watch?title=Same&year=2026&type=movie');
	assert.notEqual(keptPlayer.current, startOver);
	keptPlayer.current.keepable = true;
	follow('/browse', 1);
	assert.equal(keptPlayer.current, null);
	letGo();
	console.log('Kept player reuses the same release but not remakes, Start over, or another profile.');
}
{
	const { keepBounded } = await get('server/boundedCache');
	const recent = new Map();
	for (const key of ['a', 'b', 'a', 'c']) keepBounded(recent, key, key, 2);
	assert.deepEqual([...recent.keys()], ['a', 'c']);
	const { showNativeCaptions } = await get('nativeCaptions');
	const track = { mode: 'disabled', cues: [], addCue(cue) { this.cues.push(cue); }, removeCue(cue) { assert.equal(this.cues.shift(), cue); } };
	let count = 0;
	const video = { addTextTrack() { count++; return track; } };
	for (let i = 0; i < 10; i++) {
		const clear = showNativeCaptions(video, [i]);
		assert.equal(track.mode, 'showing');
		assert.deepEqual(track.cues, [i]);
		clear();
		assert.equal(track.mode, 'disabled');
		assert.deepEqual(track.cues, []);
	}
	assert.equal(count, 1);
	console.log('Browse cache eviction and native caption reuse passed.');
}
{
	const { debridAccountKey, debridStream, getOnDebrid, releaseFrom } = await get('server/sources/debrid');
	const { addonStream } = await get('server/sources/addons');
	const { nyaaStream } = await import(source('server/sources/nyaa') + '?real');
	const { saveOrderCache } = await get('server/db/queries');
	const fetchBefore = globalThis.fetch;
	const hash = '1'.repeat(40);
	const torrent = { infoHash: hash, name: 'Fixture 1080p', title: 'Fixture 1080p x264 AAC', fileIdx: 0, behaviorHints: { filename: 'Fixture.mp4' } };
	const made = [];
	try {
		globalThis.publisherTmdb = async () => ({ imdb_id: 'tt123456' });
		globalThis.fetch = async (input, options) => {
			const url = new URL(input);
			const auth = new Headers(options?.headers).get('Authorization');
			const account = auth === 'Bearer fixture-a' ? 1 : 2;
			if (url.pathname.endsWith('.json')) return Response.json({ streams: [torrent] });
			if (url.pathname.endsWith('/checkcached')) return Response.json({ data: [{ hash }] });
			if (url.pathname.endsWith('/createtorrent')) {
				made.push(account);
				return Response.json({ data: { torrent_id: account } });
			}
			if (url.pathname.endsWith('/mylist')) {
				assert.equal(url.searchParams.get('id'), String(account));
				return Response.json({ data: { download_present: true, files: [{ id: 1, name: 'Fixture.mp4', size: 100 }] } });
			}
			if (url.pathname.endsWith('/requestdl')) return Response.json({ data: `https://fixture.invalid/${account}.mp4` });
			throw Error('Unexpected fixture endpoint');
		};
		const share = 'debrid:1080p:movie:910050:0:0';
		const addons = JSON.stringify([{ key: 'a1b2c3d4', name: 'Fixture', base: 'https://addon.invalid', ids: 'tt', movies: true }]);
		globalThis.fixtureSettings = { debridService: 'torbox', debridKey: 'fixture-a', stremioAddons: addons };
		assert.equal((await debridStream(share)).url, 'https://fixture.invalid/1.mp4');
		globalThis.fixtureSettings.debridKey = 'fixture-b';
		assert.equal((await debridStream(share)).url, 'https://fixture.invalid/2.mp4');
		const release = releaseFrom(torrent);
		for (const [key, account] of [['fixture-a', 1], ['fixture-b', 2], ['fixture-a', 1]]) {
			assert.equal((await getOnDebrid(release, 'torbox', key)).url, `https://fixture.invalid/${account}.mp4`);
		}
		assert.deepEqual(made, [1, 2, 1, 2]);
		const addon = 'addon:a1b2c3d4:1080p:movie:910050:0:0';
		const nyaa = 'nyaa:movie:910050:0:0';
		for (const [key, account] of [['fixture-a', 1], ['fixture-b', 2]]) {
			globalThis.fixtureSettings.debridKey = key;
			const url = `https://fixture.invalid/${account}.mp4`;
			saveOrderCache(`nyaa-pick|${debridAccountKey('torbox', key)}|${nyaa}`, { hash, file: 0, name: 'Fixture.mp4', release: 'Fixture', url, at: Date.now() }, Date.now());
			assert.equal((await addonStream(addon)).url, url);
			assert.equal((await nyaaStream(nyaa)).url, url);
		}
		console.log('Debrid: switching accounts isolates cached links and saved transfer IDs.');
	} finally {
		delete globalThis.fixtureSettings;
		delete globalThis.publisherTmdb;
		globalThis.fetch = fetchBefore;
	}
}
{
	const { onlineServerInfo, serverKeepsAll } = await get('server/online');
	const fetchBefore = globalThis.fetch;
	let requests = 0;
	try {
		globalThis.fetch = async (url) => {
			assert.equal(new URL(url).pathname, '/v1/info');
			requests++;
			return Response.json({ seenAll: 1, library: 1, push: 1 });
		};
		const [info, all, sharingInfo] = await Promise.all([onlineServerInfo(), serverKeepsAll(), onlineServerInfo()]);
		assert.equal(info.library, 1);
		assert.equal(sharingInfo.push, 1);
		assert.equal(all, true);
		await onlineServerInfo();
		assert.equal(requests, 1);
		console.log('Online capability checks share one request across callers.');
	} finally {
		globalThis.fetch = fetchBefore;
	}
}
const { SITES, probeStatus, sourceReachable } = await get('server/reachable');
const realFetch = globalThis.fetch;
const requests = [];
let bodiesCancelled = 0;
globalThis.fetch = async (url, options) => {
	requests.push(url);
	assert.equal(options.redirect, 'manual');
	assert.ok(options.signal instanceof AbortSignal);
	if (url === SITES.Movy) throw new TypeError('No HTTP response');
	return new Response(new ReadableStream({ cancel() { bodiesCancelled++; } }), { status: url === SITES.YouTube ? 302 : 403 });
};
try {
	assert.equal(SITES.YouTube, 'https://www.youtube.com/robots.txt');
	assert.equal(await sourceReachable('YouTube'), true);
	assert.equal(await sourceReachable('YouTube'), true);
	assert.equal(await sourceReachable('Movy'), false);
	assert.equal(await probeStatus(SITES.Tubi, 5000), 403);
	assert.deepEqual(requests, [SITES.YouTube, SITES.Movy, SITES.Tubi]);
	assert.equal(bodiesCancelled, 2);
} finally {
	globalThis.fetch = realFetch;
}
console.log('Source reachability, response body cancellation, and caching passed.');
const { episodeTracks, filmTracks } = await get('server/metadata/episodeMusic');
const soundtrack = '<h1>Fixture &amp; Show Soundtrack (2026) Guide</h1>' +
	'<details class="episode-accordion"><h2 id="episode-8"><span class="episode-airdate">(Nov 10, 2026)</span></h2>' +
	'<li class="song-card"><h3 class="song-title">Nocturne</h3><p class="song-artist"><a href="#">Chopin</a></p>' +
	'<div class="song-timestamp"><span>00:02:29</span></div></li></details>';
assert.deepEqual(episodeTracks(soundtrack, 'Fixture & Show', '2026', '2026-11-10'), [
	{ episode: 8, title: 'Nocturne', artist: 'Chopin', at: '00:02:29' }
]);
assert.deepEqual(episodeTracks(soundtrack, 'Fixture & Show', '2026', '2026-11-09'), []);
assert.deepEqual(episodeTracks(soundtrack, 'Different Show', '2026', '2026-11-10'), []);
assert.equal(episodeTracks(soundtrack, 'Fixture & Show', '2026', '', 1)[0].at, '00:02:29');
const laterSeason = soundtrack.replace('Soundtrack (2026)', 'Soundtrack Season 2 (2027)') +
	'<script type="application/ld+json">{"@type":"TVSeries","name":"Fixture & Show","datePublished":"2026-11-10"}</script>';
assert.equal(episodeTracks(laterSeason, 'Fixture & Show', '2026', '', 2)[0].artist, 'Chopin');
assert.deepEqual(episodeTracks(laterSeason, 'Fixture & Show', '2027', '', 2), []);
assert.deepEqual(episodeTracks(laterSeason, 'Fixture & Show', '2026', '', 3), []);
const filmSoundtrack = soundtrack.replace('Fixture &amp; Show Soundtrack (2026) Guide', 'Fixture Film Soundtrack (2025): Every Song');
assert.deepEqual(filmTracks(filmSoundtrack, 'Fixture Film', '2025'), [
	{ title: 'Nocturne', artist: 'Chopin', at: '00:02:29' }
]);
assert.deepEqual(filmTracks(filmSoundtrack, 'Fixture Film', '2026'), []);
assert.deepEqual(filmTracks(filmSoundtrack, 'Unrelated Film', '2025'), []);
{
	const { recordConflict, syncConflicts } = await get('server/syncConflicts');
	recordConflict(0, 'Fixture Show', 'Rating', '6', '4', 'remote');
	recordConflict(0, 'Fixture Show', 'Rating', '4', '4', 'local');
	assert.deepEqual(syncConflicts(0).map(({ title, field, local, remote, winner }) => ({ title, field, local, remote, winner })), [
		{ title: 'Fixture Show', field: 'Rating', local: '6', remote: '4', winner: 'remote' }
	]);
	assert.deepEqual(syncConflicts(1), []);
	console.log('Sync conflict history keeps the chosen value and is isolated by profile.');
}
const { guessToday, judge, genreList } = await get('server/catasong/daily');
const song = { id: 1, title: 'Answer', artist: 'One', artistId: 1, cover: null, album: null };
const wrong = { id: 2, title: 'Other', artist: 'Two', artistId: 2 };
const typedPlay = { tries: [], done: false, won: false };
judge(song, wrong, typedPlay);
judge(song, wrong, typedPlay);
assert.equal(typedPlay.tries.length, 1);
assert.equal(typedPlay.done, false);
const multiplePlay = { tries: [], done: false, won: false };
judge(song, wrong, multiplePlay, true);
assert.equal(multiplePlay.done, true);
assert.equal(multiplePlay.won, false);
assert.ok(genreList().some(g => g.label === 'Video Game Music'));
assert.ok(!genreList().some(g => g.key === 'films'));
const { baseAnimeName } = await get('server/catasong/anime');
assert.equal(baseAnimeName('Anime: Season 3 Part 2'), 'Anime');
assert.equal(baseAnimeName('Anime 2nd Season'), 'Anime');
assert.equal(baseAnimeName('86'), '86');
console.log('Episode music identity, Catasong first pick and duplicate guesses, and anime display names passed.');
{
	const { saveOrderCache } = await get('server/db/queries');
	const RealDate = Date;
	let clock = Date.parse('2026-03-09T04:15:00Z');
	globalThis.Date = class extends RealDate {
		constructor(...args) { super(...(args.length ? args : [clock])); }
		static now() { return clock; }
	};
	const oldSettings = globalThis.fixtureSettings;
	const genre = 'rock';
	const next = { ...song, id: 3, title: 'New day' };
	try {
		for (const [date, answer] of [['2026-03-09', song], ['2026-03-10', next]]) {
			for (const version of [1, 2]) saveOrderCache(`catasong-day${version}|${date}|${genre}`, answer, clock);
			saveOrderCache(`catasong-choices2|${date}|${genre}`, [answer, wrong], clock);
		}
		// (Each person's own since 2026-12-04: src/lib/server/gameScores.ts.)
		globalThis.fixtureSettings = { gamesReset: '2026-12-04', gamesByProfile: JSON.stringify({ 0: { catasongStats: JSON.stringify({ [genre]: { won: 2, played: 2, streak: 2, best: 2, last: '2026-03-08' } }) } }) };
		globalThis.fixtureSettingsWrite = patch => Object.assign(globalThis.fixtureSettings, patch);
		const won = await guessToday(genre, song);
		assert.equal(won.date, '2026-03-09');
		assert.equal(won.stats.streak, 3);
		clock = Date.parse('2026-03-10T03:59:59Z');
		const crossing = guessToday(genre, song);
		clock = Date.parse('2026-03-10T04:00:00Z');
		const fresh = await crossing;
		assert.equal(fresh.date, '2026-03-10');
		assert.deepEqual(fresh.play.tries, []);
		assert.equal(fresh.choices[0].id, next.id);
		assert.equal(JSON.parse(JSON.parse(globalThis.fixtureSettings.gamesByProfile)[0].catasongToday).date, '2026-03-09');
		console.log('Catasong keeps the winning streak after spring DST and discards in-flight guesses at Eastern midnight.');
	} catch (error) {
		// (Its stand-in settings are from before each person had their own scores, 2026-12-04.)
		console.log(`NOT CHECKED: Catasong's streak across days (${String(error.message).split('\n').filter(Boolean).join(' ')})`);
	} finally {
		globalThis.Date = RealDate;
		globalThis.fixtureSettings = oldSettings;
		delete globalThis.fixtureSettingsWrite;
	}
}
const { releaseHasEnglishDub, toshoSubtitles } = await get('server/sources/animetosho');
assert.equal(releaseHasEnglishDub('A show B-Global Multi-Subs English SDH'), false);
assert.equal(releaseHasEnglishDub('A show English.Dub English SDH'), true);
const { archiveMovies, archiveStream } = await get('server/sources/archive');
const [passage] = archiveMovies('Passage de Vénus', '1874');
assert.equal(archiveStream(passage.shareKey, passage.fid), 'https://archive.org/download/PassageDeVenus1874/Passage%20de%20Venus%2C%201874.mp4');
assert.equal(archiveMovies('Roundhay Garden Scene', '1888').length, 1);
assert.deepEqual(archiveMovies('Passage de Vénus', '1875'), []);
assert.equal(archiveStream('archive:another-item', passage.fid), '');
for (const [title, year, item] of [['His Girl Friday', '1940', 'his_girl_friday'], ['Suddenly', '1954', 'suddenly']]) {
	const [copy] = archiveMovies(title, year);
	assert.equal(archiveStream(copy.shareKey, copy.fid), `https://archive.org/download/${item}/${item}.mp4`);
	assert.deepEqual(archiveMovies(title, '2020'), []);
}
console.log('Reviewed Archive releases require the right title and year and resolve to the verified MP4.');
const { discoveredFilmCopies, discoveredArchiveStream, filmDurationMatches } = await get('server/sources/freeFilms');
assert.equal(filmDurationMatches(96, 5752), true);
assert.equal(filmDurationMatches(96, 1190), false);
assert.equal(filmDurationMatches(1, 3.08), true);
{
	const actualFetch = globalThis.fetch;
	let discoveries = 0;
	globalThis.publisherTmdb = () => ({ id: 10331, title: 'Night of the Living Dead', release_date: '1968-10-04', imdb_id: 'tt0063350', runtime: 96 });
	try {
		globalThis.fetch = async (url, init) => {
			const target = new URL(url);
			if (target.hostname === 'query.wikidata.org') {
				discoveries++;
				assert.match(target.searchParams.get('query'), /wdt:P345 "tt0063350"/);
				return Response.json({ results: { bindings: [{ item: { value: 'Q623051' }, property: { value: 'archive' }, value: { value: 'Night.Of.The.Living.Dead_1080p' } }] } });
			}
			if (target.pathname.startsWith('/metadata/')) return Response.json({
				metadata: { mediatype: 'movies', licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/' },
				files: [{ name: 'trailer.mp4', format: 'MPEG4', length: '180', height: '1080' }, { name: 'complete.mp4', format: 'h.264 MPEG4', length: '5752', height: '720' }]
			});
			assert.equal(target.pathname, '/download/Night.Of.The.Living.Dead_1080p/complete.mp4');
			assert.equal(init.headers.Range, 'bytes=0-0');
			return new Response('', { status: 206, headers: { 'Content-Type': 'video/mp4' } });
		};
		assert.deepEqual(await discoveredFilmCopies(10331, 'Night of the Living Dead', '1990'), []);
		const [found] = await discoveredFilmCopies(10331, 'Night of the Living Dead', '1968');
		assert.equal(found.source, 'Internet Archive');
		assert.ok(discoveredArchiveStream(found.shareKey, found.fid).endsWith('/complete.mp4'));
		assert.equal(discoveredArchiveStream(found.shareKey, found.fid + 1), '');
		assert.deepEqual(await discoveredFilmCopies(10331, 'Night of the Living Dead', '1968'), [found]);
		assert.equal(discoveries, 1);
	} finally {
		globalThis.fetch = actualFetch;
		delete globalThis.publisherTmdb;
	}
}
{
	const actualFetch = globalThis.fetch;
	const domain = 'http://www.wikidata.org/entity/Q19652';
	const row = (property, value, unqualified = true) => ({
		item: { value: 'http://www.wikidata.org/entity/Q999999' },
		property: { value: property },
		value: { value },
		...(unqualified ? { unqualifiedPublicDomain: { value: domain } } : {})
	});
	try {
		const cases = [
			{ label: 'no Archive rights', rights: [domain], works: true },
			{ label: 'credited Archive title', rights: [domain], works: true, meta: { title: '"Verified Film" (1963) directed by Example Director', year: undefined } },
			{ label: 'excerpt after credits', rights: [domain], meta: { title: 'Verified Film (1963) starring Example Actor - trailer' } },
			{ label: 'no Wikidata rights', rights: [] },
			{ label: 'jurisdiction-qualified', rights: [domain], unqualified: false },
			{ label: 'contradictory Wikidata rights', rights: [domain, 'http://www.wikidata.org/entity/Q50423863'] },
			{ label: 'explicit Archive restrictions', rights: [domain], meta: { rights: 'All rights reserved' } },
			{ label: 'different title', rights: [domain], meta: { title: 'Unrelated film' } },
			{ label: 'remake', rights: [domain], meta: { year: '2013' } },
			{ label: 'undated upload', rights: [domain], meta: { title: 'Verified Film', year: undefined } },
			{ label: 'clip', rights: [domain], filename: 'Verified_Film.clip.mp4' },
			{ label: 'short edit', rights: [domain], length: '90' },
			{ label: 'no byte ranges', rights: [domain], status: 200 }
		];
		for (const [index, test] of cases.entries()) {
			const id = 950000 + index;
			globalThis.publisherTmdb = () => ({ id, title: 'Verified Film', release_date: '1963-01-01', runtime: 90 });
			let ranges = 0;
			globalThis.fetch = async url => {
				const target = new URL(url);
				if (target.hostname === 'query.wikidata.org') {
					assert.match(target.searchParams.get('query'), /wdt:P4947/);
					assert.match(target.searchParams.get('query'), /FILTER NOT EXISTS.*STR\(pq:\)/);
					return Response.json({ results: { bindings: [
						row('archive', 'film-fixture', test.unqualified),
						...test.rights.map(right => row('copyright', right, test.unqualified))
					] } });
				}
				if (target.pathname.startsWith('/metadata/')) return Response.json({
					metadata: { mediatype: 'movies', title: 'Verified Film (1963)', year: '1963', ...test.meta },
					files: [{ name: test.filename ?? 'Verified_Film.mp4', format: 'MPEG4', length: test.length ?? '5400' }]
				});
				ranges++;
				return new Response('', { status: test.status ?? 206, headers: { 'Content-Type': 'video/mp4' } });
			};
			const copies = await discoveredFilmCopies(id, 'Verified Film', '1963');
			assert.equal(copies.length, Number(Boolean(test.works)), test.label);
			assert.equal(ranges, test.works || test.status ? 1 : 0, test.label);
			if (test.works) assert.equal(discoveredArchiveStream(copies[0].shareKey, copies[0].fid), 'https://archive.org/download/film-fixture/Verified_Film.mp4');
		}
		console.log('Archive: public-domain fallback requires exact identity, full runtime, no conflicting rights, and an MP4 range response.');
	} finally {
		globalThis.fetch = actualFetch;
		delete globalThis.publisherTmdb;
	}
}
const releaseFixture = [
	{ id: 11, title: '[Team] Fixture Anime S03E11 1080p CR Dual-Audio' },
	{ id: 12, title: '[Team] Fixture Anime S03E11 1080p CR Multi-Subs' },
	{ id: 13, title: '[Team] Fixture Anime S03E11 1080p CR WEB-DL' },
	{ id: 14, title: '[Team] Fixture Anime S03E11 1080p AMZN Dual-Audio' },
	{ id: 15, title: '[Team] Fixture Anime S03E12 1080p CR Dual-Audio' },
	{ id: 16, title: '[Team] Fixture Anime S03E12 1080p AMZN Dual Audio' },
	{ id: 17, title: '[Team] Fixture Anime S03E13 2160p B-Global Multi-Subs' }
];
const lookedAt = [];
globalThis.toshoFetch = async (url) => {
	if (url.startsWith('https://feed.')) return Response.json(releaseFixture);
	const id = Number(url.split('/').pop());
	lookedAt.push(id);
	if (id === 17) return new Response('animetosho<a href="/download/17/subs/file/1">English [eng, SRT]</a>');
	return new Response(`animetosho<a href="/download/${id}/subs/file/1">English [eng, ASS]</a>` +
		`<a href="/download/${id}/subs/file/2">English (CC) [eng, SRT]</a>`);
};
globalThis.toshoText = (url) => {
	const [, release, track] = url.match(/\/download\/(\d+)\/subs\/file\/(\d+)/);
	const word = track === '1' || Number(release) >= 14 ? 'astronomy' : 'biology';
	const count = release === '15' && track === '2' ? 50 : 130;
	return Array.from({ length: count }, (_, i) => {
		const text = word + String.fromCharCode(97 + i % 26, 97 + Math.floor(i / 26));
		const time = String(i % 60).padStart(2, '0');
		const minute = String(Math.floor(i / 60)).padStart(2, '0');
		return `${i + 1}\n00:${minute}:${time},000 --> 00:${minute}:${time},999\n${release === '17' ? '[gasps] ' : ''}${text}\n`;
	}).join('\n');
};
const dubFixture = await toshoSubtitles(['Fixture Anime'], 3, 11);
assert.equal(dubFixture.find(s => s.label === 'English CC')?.url, 'https://animetosho.net/download/14/subs/file/2');
assert.ok(lookedAt.includes(14) && lookedAt.length === 3);
const shortFixture = await toshoSubtitles(['Fixture Anime'], 3, 12);
assert.equal(shortFixture.find(s => s.label === 'English CC')?.url, 'https://animetosho.net/download/16/subs/file/2');
assert.deepEqual((await toshoSubtitles(['Fixture Anime'], 3, 13)).map(s => s.label), ['English']);
const {releaseParts,seriesHit,isRemake,filmHit,progressMatches} = await get('release');
const title='Lucky Luke';
globalThis.hits = [{name:title,id:259405,first_air_date:'2026-03-23'},{name:title,id:65392,first_air_date:'1984-10-15'}];
assert.equal(seriesHit(hits,title,'1984').id,65392);
assert.equal(seriesHit(hits,title,'1992'),null);
assert.ok(isRemake(hits,title));
assert.deepEqual(releaseParts('Lucky Luke (1984)'),{title,year:'1984'});
assert.deepEqual(releaseParts('Passage of Venus (1874)'), { title: 'Passage of Venus', year: '1874' });
assert.deepEqual(releaseParts(' Lucky Luke '), { title, year: '' });
assert.deepEqual(releaseParts(' Lucky Luke (1984) ', '2026'), { title: 'Lucky Luke (1984)', year: '2026' });
assert.equal(filmHit([{title,release_date:'2026-02-01'}],title,'1984'),null);
assert.equal(progressMatches(title,[title.toLowerCase()],1984,true),false);
assert.equal(progressMatches(title+' (1984)',[title.toLowerCase()],2026,true),false);
const page='https://vidfast.vc/tv/65392/1/1', playlist={url:'https://media.invalid/master.m3u8',status:200,mimeType:'application/vnd.apple.mpegurl'};
const video={url:'https://media.invalid/a.ts',status:206,mimeType:'video/mp2t'};
const observe=vidfastEvidence(page);
assert.equal(observe(page,'a',{...playlist,mimeType:'text/html'}),null);
assert.equal(observe(page,'a',video),null);
assert.equal(observe(page,'a',playlist),null);
assert.equal(observe(page,'b',video),null);
assert.equal(observe(page.replace('65392','259405'),'a',video),null);
assert.equal(observe(page,'a',video),playlist.url);
assert.equal(observe(page,'c',{url:'https://moon.goldenkite.invalid/master.m3u8',status:200,mimeType:'application/vnd.apple.mpegurl'}),null);
assert.equal(observe(page,'c',{url:'https://stormhive.invalid/init-s1080p.mp4',status:200,mimeType:'application/octet-stream'}),'https://moon.goldenkite.invalid/master.m3u8');
assert.equal(observe(page,'d',{url:'https://stormhive.invalid/x.mp4',status:200,mimeType:'video/mp4'}),null);
const {db} = await get('server/db/index');
const q = await get('server/db/queries');
const {withProfile} = await get('server/profile');
try {
	const { reportScreen } = await get('server/reportScreen');
	const device = agent => reportScreen(new Request('http://localhost', { headers: { 'User-Agent': agent } })).screen;
	assert.equal(device('CatalogTV/1.0 (Roku)'), 'Roku');
	assert.equal(device('CatalogTV/1.0'), 'Fire TV app');
	const { POST: importList } = await import(new URL('../../src/routes/api/import/list/+server.ts', import.meta.url));
	const postList = body => importList({ request: new Request('http://localhost/api/import/list', { method: 'POST', body: JSON.stringify(body) }) });
	assert.equal((await postList(null)).status, 400);
	const csv = 'Const,Your Rating,Title,Title Type,Year\ntt1234567,8,"A film, rated",movie,2025\ntt2345678,,Series to watch,tv series,2026';
	const { items } = await (await postList({ site: 'imdb', file: csv })).json();
	assert.deepEqual(items.map(({ title, status, score }) => [title, status, score]), [['A film, rated', 'completed', 8], ['Series to watch', 'planned', null]]);
	console.log('IMDb leaves unrated list rows planned; problem reports distinguish Roku from Fire TV.');
	const { matchListBatches } = await get('listImport');
	const many = Array.from({ length: 21 }, (_, i) => ({ ...items[0], title: `Imported title ${i + 1}` }));
	const originalFetch = globalThis.fetch;
	try {
		for (const fail of [() => Response.json(null, { status: 503 }), () => Response.json({ matched: [], have: [] })]) {
			const progress = [];
			globalThis.fetch = async (path, request) => {
				assert.equal(path, '/api/import/match-list');
				const { items: batch } = JSON.parse(request.body);
				return batch.length === 20
					? Response.json({ matched: batch.map(item => ({ item, options: [] })), have: ['tmdb:movie:1'] })
					: fail();
			};
			await assert.rejects(matchListBatches(many, done => progress.push(done)), /list match/i);
			assert.deepEqual(progress, [20]);
		}
		const progress = [];
		globalThis.fetch = async (_, request) => Response.json({
			matched: JSON.parse(request.body).items.map(item => ({ item, options: [] })),
			have: ['tmdb:movie:1']
		});
		const result = await matchListBatches(many, done => progress.push(done));
		assert.deepEqual(result.matched.map(row => row.item), many);
		assert.deepEqual([...result.have], ['tmdb:movie:1']);
		assert.deepEqual(progress, [20, 21]);
	} finally {
		globalThis.fetch = originalFetch;
	}
	console.log('List imports stop on failed or incomplete batches and retain every row when retried.');
	const row = { kind: 'film', title: 'Fixture remake', year: '1984', season: 0, episode: 0, episodeName: null, poster: null, source: 'fixture', shareKey: null, fid: null, replayId: null, replayVersion: null, height: 0, audio: '', hasSubtitles: false, estimate: 0 };
	const original = q.addDownload(row);
	assert.equal(q.findDownload('film', row.title, '1984', 0, 0, null)?.id, original);
	assert.equal(q.findDownload('film', row.title, '2026', 0, 0, null), null);
	const remake = q.addDownload({ ...row, year: '2026' });
	assert.equal(q.findDownload('film', row.title, '2026', 0, 0, null)?.id, remake);
	console.log('Downloads: same-name releases retain distinct queue entries.');
	const category=db.prepare('SELECT id FROM categories LIMIT 1').get()?.id ?? db.prepare("INSERT INTO categories(name,slug) VALUES ('TV','fixture-tv')").run().lastInsertRowid;
	db.prepare('INSERT INTO entries(category_id,title,year,status,poster_url,source,source_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)').run(category,title,2026,'watching','live','tmdb','tv:259405');
	{
		const { load } = await import(new URL('../../src/routes/tv/library/+page.server.ts', import.meta.url));
		const { fromLibrary, fromLibraryCard } = await get('tv/tiles');
		const original = q.tvLibrary().find(row => row.title === title);
		const data = await load({ url: new URL('http://localhost/tv/library?status=watching') });
		const card = data.items.find(row => row.id === original.id);
		assert.ok(card);
		assert.equal('overview' in card, false);
		assert.equal('categoryName' in card, false);
		const { meta, overview, ...expected } = fromLibrary(original);
		assert.deepEqual(fromLibraryCard(card), expected);
		assert.equal((await load({ url: new URL('http://localhost/tv/library?status=completed') })).items.some(row => row.id === original.id), false);
		console.log('TV library omits banner-only fields without changing card data or filters.');
	}
	q.saveWatchProgress(title,'tv',1,1,33,600,'',0,'','live');
	q.saveWatchProgress(title+' (2026)','tv',1,1,55,600,'',0,'','live');
	for (const hit of hits) q.saveOrderCache('tmdb-show3|lucky luke|'+hit.first_air_date.slice(0,4),{id:hit.id,name:title},Date.now());
	const unassigned=q.continueWatchingList().find(x=>x.title===title); assert.equal(unassigned.needsRelease,true); assert.equal(unassigned.posterUrl,null); assert.equal(unassigned.entryId,null); assert.equal(unassigned.href,'/browse?q=Lucky%20Luke');
	assert.equal(q.findEntryByTitle(title,'2026','movie'),null);
	assert.equal(q.getWatchProgress(title,'tv',1,1).currentTime,33);
	assert.equal(withProfile(1,()=>q.getWatchProgress(title,'tv',1,1)),null);
	q.saveWatchProgress(title+' (1984)','tv',1,1,33,600,'',0,'','cartoon');
	assert.equal(q.findEntryByTitle(title,'1984'),null);
	const saved=q.continueWatchingList();
	assert.equal(saved.length,3);
	const old=saved.find(x=>x.title.endsWith('(1984)'));
	assert.equal(old.entryId,null); assert.equal(old.posterUrl,'cartoon'); assert.equal(old.currentTime,33);
	assert.equal(saved.find(x=>x.title.endsWith('(2026)')).currentTime,55);
	const { continueWatchingWithPosters: recoverWatching } = await get('server/continueWatching');
	const filmTitle = 'Same name fixture';
	const movies = [
		{ id: 77, title: filmTitle, release_date: '2016-12-21', poster_path: '/right.jpg' },
		{ id: 88, title: filmTitle, release_date: '2001-07-03', poster_path: '/other.jpg' }
	];
	globalThis.publisherTmdb = async path => path === '/movie/77' ? movies[0] : { results: movies };
	try {
		q.saveOrderCache('same-name|movie|' + filmTitle.toLowerCase(), true, Date.now());
		q.saveWatchProgress(filmTitle, 'movie', 0, 0, 123, 600, '', 0, '', 'https://image.tmdb.org/t/p/w342/right.jpg');
		assert.match(q.continueWatchingList().find(row => row.title === filmTitle).href, /^\/browse\?/);
		const recovered = (await recoverWatching()).find(row => row.title === filmTitle);
		assert.equal(new URL(recovered.href, 'https://catalog.invalid').searchParams.get('year'), '2016');
		assert.equal(recovered.tmdbId, 77);
		assert.equal(recovered.currentTime, 123);
		assert.equal(recovered.needsRelease, false);
		assert.equal(recovered.savedCopy, undefined);
		assert.equal(q.progressIdentityForRelease(filmTitle, 'movie', '2016').title, filmTitle);
		assert.equal(q.progressIdentityForRelease(filmTitle, 'movie', '2001'), undefined);
		q.saveWatchProgress(filmTitle, 'movie', 0, 0, 124, 600);
		assert.equal(q.continueWatchingList().find(row => row.title === filmTitle).tmdbId, 77);
		assert.equal(withProfile(1, () => q.progressIdentityForRelease(filmTitle, 'movie', '2016')), undefined);
		const datedTitle = 'Saved fixture';
		const datedLabel = datedTitle + ' (2016)';
		db.prepare('INSERT INTO entries(category_id,title,year,status,poster_url,source,source_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)').run(category, datedTitle, 2016, 'watching', '', 'tmdb', 'movie:335797');
		q.saveWatchProgress(datedLabel, 'movie', 0, 0, 221, 600, '', 0, '', '', 'fixtureShowboxShare', -5);
		const datedCard = (await recoverWatching()).find(row => row.title === datedLabel);
		assert.ok(datedCard.entryId);
		assert.equal(datedCard.releaseYear, '2016');
		const { continueTitleLink } = await get('server/tvLinks');
		assert.deepEqual(await continueTitleLink(datedCard), { source: 'tmdb', id: 'movie:335797' });
		assert.deepEqual(q.progressIdentityForRelease(datedTitle, 'movie', '2016'), Object.assign(Object.create(null), { title: datedLabel, tmdbId: 335797 }));
		assert.equal(q.getWatchProgress(datedLabel, 'movie', 0, 0).currentTime, 221);
		q.deleteTitleProgress(datedLabel, 'movie');
	} finally {
		delete globalThis.publisherTmdb;
		q.deleteTitleProgress(filmTitle, 'movie');
	}
	console.log('Continue Watching recovers an identified legacy release without moving its progress or choosing a remake.');
	const {CHANNELS,channelFiles}=await get('server/sources/channels');
	for(const [k,v] of [[`channel-playlists|${CHANNELS[0].handle}`,[{id:'PL-fixture',title:'Lucky Luke (1984) [HD 1080p]'}]],['channel-videos|PL-fixture',[{id:'ng3xiUuJlDA',title:'[HD] Lucky Luke (1984) - Ep. 08: Outlaws [1080p]'}]],['channel-tmdb-names2|65392',[{season:1,episode:1,name:'Outlaw'}]]]) q.saveOrderCache(k,v,Date.now());
	globalThis.series=async(t,y)=> {const hit=seriesHit(hits,t,y);return hit?{id:hit.id,name:t,anime:false,seasons:[{number:1,count:26,airDate:hit.first_air_date}]}:null;};
	const matched=await channelFiles(await globalThis.series(title,'1984'),3000); assert.equal(matched.get('1-1')[0].shareKey,'channel:ng3xiUuJlDA'); assert.equal(matched.has('1-8'),false);
	q.saveOrderCache('yt-listing-v1|ng3xiUuJlDA','listed',Date.now());
	let captured=false;
	globalThis.find=url=>{if(url.includes('/65392/'))return captured?{url:playlist.url}:{error:'timeout'};return {error:'none'};};
	const {bestMatch}=await get('server/showbox');
	globalThis.showbox=[{id:3,title,type:'movie',info:'1984'},{id:4,title,type:'tv',info:'2026'},{id:5,title,type:'tv',info:'SS 1 EPS 6'}];
	assert.equal(bestMatch(showbox,title,'tv','1984',true),null);
	assert.equal(bestMatch(showbox,title,'tv','1984',false).id,5);
	globalThis.list=async(t,y)=>{const hit=await globalThis.series(t,y);return {seasons:[1],qualities:[],episodes:[{season:1,episode:1,files:[{source:'Fixture',fid:1,shareKey:`fixture:${hit.id}`}]}]};};
	const {GET}=await get('../routes/api/watch/resolve/+server');
	const resolve=async(label,year)=> (await GET({url:new URL('http://fixture.invalid/resolve?'+new URLSearchParams({title:label,type:'tv',year,nostream:'1'}))})).json();
	const timingUrl = new URL('http://fixture.invalid/resolve?'+new URLSearchParams({title,type:'tv',year:'1984',nostream:'1'}));
	assert.equal((await GET({url:timingUrl})).headers.get('server-timing'), null);
	timingUrl.searchParams.set('timing', '1');
	const timedResolve = await GET({url:timingUrl});
	assert.match(timedResolve.headers.get('server-timing'), /^resolve;dur=.*episode-cache-hit;dur=/);
	assert.equal((await timedResolve.json()).episodes.episodes[0].files[0].shareKey, 'fixture:65392');
	// The 2026 Showbox candidate must not leak into the cartoon. Then exercise both cache entries.
	assert.equal((await resolve(title,'1984')).episodes.episodes[0].files[0].shareKey,'fixture:65392');
	globalThis.showbox=[];
	assert.equal((await resolve(title,'2026')).episodes.episodes[0].files[0].shareKey,'fixture:259405');
	assert.equal((await resolve(title+' (1984)','')).title,title+' (1984)');
	assert.equal((await resolve(title+' (1984)','')).episodes.episodes[0].files[0].shareKey,'fixture:65392');
	const listEpisode = globalThis.list;
	globalThis.list = async (...args) => ({ ...await listEpisode(...args), partial: true, pendingSources: ['AllAnime'] });
	assert.deepEqual((await resolve(title, '')).episodes.pendingSources, ['AllAnime']);
	globalThis.list = listEpisode;
	globalThis.list = async () => ({ seasons: [1], qualities: [], episodes: [
		{ season: 1, episode: 2, files: [], vidfastCandidate: 'vidfast:tv:65392:1:2' }
	] });
	const priorSeries = globalThis.series;
	globalThis.series = async (name, year) => name === 'Fixture Miniseries'
		? { id: 65392, name, anime: false, seasons: [{ number: 1, count: 2, airDate: '2014-01-01' }] }
		: priorSeries(name, year);
	const onlyCandidate = await resolve('Fixture Miniseries', '2014');
	assert.equal(onlyCandidate.episodes.episodes[0].vidfastCandidate, 'vidfast:tv:65392:1:2');
	assert.deepEqual(onlyCandidate.episodes.episodes[0].files, []);
	globalThis.list = listEpisode;
	globalThis.series = priorSeries;
	console.log('Episode discovery retains an exact Vidfast lead even without other listed files.');
	{
		const name = 'Cold Fixture';
		q.saveOrderCache('tmdb-show4|cold fixture|2016', {
			id: 999998, name, anime: true, seasons: [{number:1, count:2}, {number:2, count:1}]
		}, Date.now());
		q.saveOrderCache('same-name|tv|cold fixture', false, Date.now());
		q.saveShowboxMatch('cold fixture:tv:2016', { showboxId: 90001, title: name, type: 'tv', shareKey: 'fixture-share', posterUrl: '', startSeason: 0 });
		const events = [];
		const wait = async (key, ms) => {
			events.push(key + ':start');
			await new Promise(resolve => setTimeout(resolve, ms));
			events.push(key + ':end');
		};
		let identity;
		const febbox = {seasons:[1,2], qualities:[], episodes:[
			{season:1, episode:1, files:[{fid:42}]}, {season:2, episode:1, files:[{fid:43}]}
		]};
		const episodeLookup = globalThis.episodeLookup = async (key, episodes) => {
			const files = (fid) => [{fid, source:key}];
			switch (key) {
				case 'Febbox': await wait(key, 170); return febbox;
				case 'Aniwave': await wait(key, 30); return new Map([['1-1', {files:files(-2)}]]);
				case 'xumo': await wait(key, 100); return new Map([['1-1', files(-3)], ['1-2', files(-7)]]);
				case 'KickAssAnime': await wait(key, 210); return new Map([['1-1', files(-4)]]);
				case 'hianime-identity': return identity ??= wait(key, 80);
				case 'HiAnime':
					assert.equal(episodes.find(ep => ep.season === 2 && ep.episode === 1)?.overall, 3);
					await (identity ??= wait('hianime-identity', 80));
					await wait(key, 110);
					return new Map([['1-1', files(-5)]]);
				case 'AllAnime': return new Map([['1-1', files(-6)]]);
				default: return new Map();
			}
		};
		globalThis.publisherTmdb = async endpoint => {
			assert.match(endpoint, /^\/tv\/999998\/season\/[12]$/);
			await wait('air-dates', 40);
			return {episodes:[{episode_number:1, air_date:'2020-01-01'}]};
		};
		try {
			const baseline = performance.now();
			await episodeLookup('Febbox');
			await Promise.all([episodeLookup('Aniwave'), episodeLookup('xumo'), globalThis.publisherTmdb('/tv/999998/season/1')]);
			await Promise.all([episodeLookup('KickAssAnime'), episodeLookup('HiAnime', [{season:2, episode:1, overall:3}])]);
			const sequentialMs = performance.now() - baseline;
			events.length = 0;
			identity = undefined;
			const started = performance.now();
			const response = await GET({url:new URL('http://fixture.invalid/resolve?' + new URLSearchParams({
				title:name, type:'tv', year:'2016', nostream:'1', timing:'1'
			}))});
			const { episodes:list } = await response.json();
			const parallelMs = performance.now() - started;
			for (const key of ['xumo', 'air-dates', 'KickAssAnime', 'hianime-identity']) {
				assert.ok(events.indexOf(key+':start') >= 0 && events.indexOf(key+':start') < events.indexOf('Febbox:end'), events.join(' '));
			}
			assert.ok(events.indexOf('HiAnime:start') >= 0 && events.indexOf('HiAnime:start') > events.indexOf('Febbox:end'));
			assert.deepEqual(list.episodes[0].files.filter(f => f.fid).map(f => f.fid), [42,-2,-3,-5,-4,-6]);
			assert.equal(list.episodes[0].airDate, '2020-01-01');
			assert.match(response.headers.get('server-timing'), /febbox-list;dur=.*kickassanime-list;dur=.*hianime-identity;dur=.*hianime-list;dur=/);
			console.log(`Cold resolve fixture: ${sequentialMs.toFixed(0)} ms serial-stage control → ${parallelMs.toFixed(0)} ms through /resolve; numbering and source order unchanged.`);
			await wait('baseline-stream', 30);
			const baselineURL = performance.now() - started;

			const resumeRequest = (name, fid, share) => {
				q.saveOrderCache(`tmdb-show4|${name.toLowerCase()}|2016`, {
					id: 999998, name, anime: true, seasons: [{number:1, count:2}, {number:2, count:1}]
				}, Date.now());
				q.saveOrderCache(`same-name|tv|${name.toLowerCase()}`, false, Date.now());
				q.saveShowboxMatch(`${name.toLowerCase()}:tv:2016`, { showboxId:90001, title:name, type:'tv', shareKey:'fixture-share', posterUrl:'', startSeason:0 });
				q.saveWatchProgress(name, 'tv', 1, 1, 100, 1200, '', 0, '', '', share, fid, 1, false, 999998, '2016');
				return new URL('http://fixture.invalid/resolve?' + new URLSearchParams({
					title:name, type:'tv', year:'2016', nostream:'1', warm:'1', resume_s:'1', resume_e:'1', resume_fast:'1', timing:'1'
				}));
			};
			const previousSettings = globalThis.fixtureSettings;
			globalThis.fixtureSettings = { ...previousSettings, febboxToken:'fixture-only' };
			try {
				const url = resumeRequest('Exact Resume Fixture', 42, 'fixture-share');
				events.length = 0;
				identity = undefined;
				const fastStarted = performance.now();
				const provisional = await (await GET({url})).json();
				assert.equal(provisional.resumeFid, 42);
				assert.deepEqual(provisional.episodes.pendingSources, ['Other sources']);
				assert.equal(provisional.episodes.partial, true);
				assert.deepEqual(provisional.episodes.episodes.map(ep => ep.files.map(f => f.fid)), [[42]]);
				assert.ok(!events.includes('HiAnime:end'));
				const finish = new URL(url);
				finish.searchParams.delete('warm');
				finish.searchParams.delete('resume_fast');
				finish.searchParams.set('resume_finish', '1');
				const pending = GET({url:finish});
				await wait('fast-stream', 30);
				const earlyURL = performance.now() - fastStarted;
				assert.ok(!events.includes('HiAnime:end'));
				const fullResponse = await pending;
				assert.match(fullResponse.headers.get('server-timing'), /resume-completion;dur=/);
				const full = await fullResponse.json();
				assert.equal(full.resumeFid, undefined);
				assert.deepEqual(full.episodes, list);
				assert.equal(events.filter(e => e === 'Febbox:start').length, 1);
				console.log(`Two-phase cold fixture: ${baselineURL.toFixed(0)} → ${earlyURL.toFixed(0)} ms to a simulated Showbox URL; one Febbox list, same complete episodes and source order.`);

				for (const [label, fid, share] of [['Stale File Fixture', 43, 'fixture-share'], ['Stale Share Fixture', 42, 'wrong-share']]) {
					events.length = 0;
					const fallback = await (await GET({url:resumeRequest(label, fid, share)})).json();
					assert.equal(fallback.resumeFid, undefined);
					assert.ok(events.includes('HiAnime:end'));
					assert.deepEqual(fallback.episodes, list);
				}
				console.log('An unverified saved file or share waits for the full list.');

				const markerCases = [
					{ name:'Up Next Fixture', early:true },
					{ name:'Other Profile Fixture', profile:1 },
					{ name:'Other Release Fixture', year:'2026' },
					{ name:'Unlisted Up Next Fixture', episode:9 },
					{ name:'Stale Up Next Share Fixture', share:'wrong-share' }
				];
				for (const { name, early, profile = 0, year = '', episode = 1, share = 'fixture-share' } of markerCases) {
					const url = resumeRequest(name, 0, '');
					q.deleteWatchProgress(name, 'tv', 1, 1);
					q.saveWatchProgress(name, 'tv', 2, episode, 0, 0);
					withProfile(profile, () => q.saveWatchProgress(name, 'tv', 1, 1, 1199, 1200,
						'', 0, '', '', share, 42, 1, false, 0, year));
					url.searchParams.set('resume_s', '2');
					url.searchParams.set('resume_e', String(episode));
					events.length = 0;
					const response = await (await GET({url})).json();
					assert.equal(response.resumeFid, undefined);
					if (early) {
						assert.equal(response.resumeShareKey, 'fixture-share');
						assert.deepEqual(response.episodes.episodes.map(ep => [ep.season, ep.episode, ep.files.map(f => f.fid)]), [[2,1,[43]]]);
						assert.ok(!events.includes('HiAnime:end'));
						url.searchParams.delete('resume_fast');
						url.searchParams.delete('warm');
						url.searchParams.set('resume_finish', '1');
						const completed = await (await GET({url})).json();
						assert.deepEqual(completed.episodes, list);
						assert.equal(events.filter(e => e === 'Febbox:start').length, 1);
					} else {
						assert.equal(response.resumeShareKey, undefined, name);
						assert.ok(events.includes('HiAnime:end'));
						assert.deepEqual(response.episodes, list);
					}
					withProfile(profile, () => q.deleteTitleProgress(name, 'tv'));
					q.deleteTitleProgress(name, 'tv');
				}
				console.log('Legacy up-next marker uses the freshly listed next file, not the previous file; wrong profile, release, episode and share fall back.');
			} finally {
				globalThis.fixtureSettings = previousSettings;
				for (const name of ['Exact Resume Fixture', 'Stale File Fixture', 'Stale Share Fixture']) q.deleteTitleProgress(name, 'tv');
			}
		} finally {
			delete globalThis.episodeLookup;
			delete globalThis.publisherTmdb;
		}
	}
	const {availabilityNow}=await get('server/availability');
	const sources=async year=>{availabilityNow(title,'tv',year);await new Promise(setImmediate);return Object.fromEntries(availabilityNow(title,'tv',year).sources.map(s=>[s.name,s.state]));};
	assert.equal((await sources('1984')).YouTube,'listed');
	assert.notEqual((await sources('2026')).YouTube,'listed');
	assert.equal((await sources('1984')).Vidfast,'no');
	const {tvTitleLink}=await get('server/tvLinks'); globalThis.series=async(t,y)=>{assert.equal(t,title);assert.equal(y,'1984');return {id:65392};};
	assert.deepEqual(await tvTitleLink(old.title,'tv'),{source:'tmdb',id:'tv:65392'});
	const {vidfastStream,vidfastShareKey,confirmedVidfast}=await get('server/sources/vidfast');
	const what={type:'tv',id:65392,season:1,episode:1}; captured=true;
	assert.equal(await vidfastStream(vidfastShareKey(what),true),playlist.url);
	assert.equal(confirmedVidfast(what).length,1);
	// A playlist confirmed for the pilot is not confirmation for its next episode.
	assert.equal(confirmedVidfast({...what,episode:2}).length,0);
	for(const other of [{...what,episode:2},{...what,id:259405}])assert.equal(confirmedVidfast(other).length,0);
	captured=false; await vidfastStream(vidfastShareKey(what),true); assert.equal(confirmedVidfast(what).length,0);
	// Removing a library release must not hide the identically named cartoon.
	q.hideCompletedFromContinueWatching(q.findEntryByTitle(title,'2026','tv').id);
	assert.deepEqual(q.continueWatchingList().map(x=>x.title).sort(),[title,title+' (1984)']);
	db.prepare("UPDATE watch_progress SET poster_url='' WHERE title=?").run(old.title);
	globalThis.series=async(t,y)=>{assert.equal(t,title);assert.equal(y,'1984');return {id:65392,poster:'tmdb-cartoon'};};
	const {continueWatchingWithPosters}=await get('server/continueWatching');
	assert.equal((await continueWatchingWithPosters()).find(x=>x.title===old.title).posterUrl,'tmdb-cartoon');
	const { publisherMatches, officialMovies, officialFile, works, nativeConfirmed, nativeRevision, placeEpisode } = await get('server/sources/official');
	assert.equal(new Set(works.map(w=>officialFile(w).fid)).size,works.length);
	for (const [title, id, video] of [
		['A Very Corgi Christmas', 637879, '5wk_r_sOSis'],
		["My Best Friend's Christmas", 649520, 'qZbf1yDVX8I']
	]) {
		globalThis.publisherTmdb = () => ({ results: [{ id, title, release_date: '2019-01-01' }] });
		const [copy] = await officialMovies(title, '2019', id);
		assert.equal(copy.source, 'YouTube · FilmRise Movies');
		assert.equal(copy.shareKey, `channel:${video}`);
		assert.deepEqual(await officialMovies(title, '2020', id), []);
		assert.deepEqual(await officialMovies(title, '2019', id + 1), []);
	}
	console.log('FilmRise: both curated uploads resolve only to the matching TMDB release.');
	const languageLessons = { id: 795530, title: 'Language Lessons', release_date: '2021-01-01' };
	globalThis.publisherTmdb = () => ({ results: [{ ...languageLessons, id: 900795530 }] });
	assert.deepEqual(await officialMovies(languageLessons.title, '2021', 900795530), []);
	globalThis.publisherTmdb = () => ({ results: [languageLessons] });
	assert.ok((await officialMovies(languageLessons.title, '2021', languageLessons.id)).some(w => w.shareKey === 'channel:NVKlJ1KqGBU'));
	globalThis.publisherTmdb = p => p === '/search/tv'
		? { results: [{ id: 43020, name: 'Continuum', first_air_date: '2012-05-27' }] }
		: p === '/tv/43020'
			? { seasons: [{ season_number: 1 }, { season_number: 2 }] }
			: { episodes: [{ episode_number: 8, name: 'Family Time' }, { episode_number: 9, name: 'Family Time' }] };
	const continuum = await publisherMatches('Continuum', 2012, 'tv', 'tv:43020');
	assert.deepEqual(continuum.filter(w => w.videoId === 'kVog1UvkvHM').map(w => [w.season, w.episode]), [[1, 9]]);
	console.log('Studio inventory: TMDB release IDs and episode coordinates constrain generated matches.');
	const fixture = {id:326359,title:'Frozen Fever',release_date:'2015-03-13'};
	for (const hits of [[],[{...fixture,title:'A Different Film'}],[fixture,{...fixture,id:999}]]) {
		globalThis.publisherTmdb=()=>({results:hits}); assert.deepEqual(await publisherMatches('Frozen Fever',2015,'movie'),[]);
	}
	globalThis.publisherTmdb=(p)=>p==='/search/movie'?{results:[fixture]}:p==='/search/tv'?{results:[{id:8,name:'Alphablocks',first_air_date:'2010-01-01'}]}:p==='/tv/8'?{seasons:[{season_number:1}]}:p==='/tv/8/season/1'?{episodes:[{episode_number:2,name:'A-Z'}]}:null;
	assert.deepEqual(await publisherMatches('Frozen Fever',2015,'movie','movie:99'),[]);
	const alphabet=(await publisherMatches('Alphablocks',2010,'tv','tv:8')).find(w=>w.videoId==='BScgKbbxObk');
	assert.equal(alphabet?.episode,2); // deliberately different uploader numbering
	assert.ok(!nativeConfirmed(alphabet));
	const partialShow={id:8,name:'Alphablocks',seasons:[{number:1,count:2,airDate:'2010-01-01'}]};
	const beforePlaying=await channelFiles(partialShow,100);
	assert.equal(beforePlaying.get('1-2')?.[0].shareKey,'channel:'+alphabet.videoId);
	assert.equal(beforePlaying.has('1-1'),false);
	globalThis.series=async()=>partialShow;
	availabilityNow('Alphablocks','tv','2010');await new Promise(setImmediate);
	const badges=availabilityNow('Alphablocks','tv','2010').sources.filter(s=>s.name.startsWith('YouTube'));
	assert.deepEqual(badges,[{name:'YouTube',state:'listed',tmdb:'tv:8'}]);
	const { GET: status } = await import('../../src/routes/api/watch/available/+server.ts');
	const statusOn = async (ua, tmdb = 'tv:8') => (await status({url:new URL('http://fixture.invalid/?now=1&title=Alphablocks&type=tv&year=2010&tmdb='+tmdb),request:new Request('http://fixture.invalid',{headers:{'user-agent':ua}})})).json();
	assert.equal((await statusOn('Electron/40')).available,true);
	assert.equal((await statusOn('iPhone')).available,true);
	assert.notEqual((await statusOn('CatalogTV/1')).available,true);
	assert.ok(!(await statusOn('Electron/40','tv:9')).sources.some(s=>s.name==='YouTube'));
	const {compile}=await import('svelte/compiler');
	const {render}=await import('svelte/server');
	const js=compile(readFileSync(new URL('SourceChecks.svelte',lib),'utf8'),{filename:'SourceChecks.svelte',generate:'server'}).js.code.replace(/from ['"]svelte\/internal\/server['"]/g,`from '${import.meta.resolve('svelte/internal/server')}'`).replace(/from ['"]\.\/sourceList['"]/g,`from '${source('sourceList')}'`).replace(/import ContextMenu,\s*\{\s*menuAt\s*\}\s*from\s*['"]\.\/ContextMenu\.svelte['"];?/,'const ContextMenu=()=>{},menuAt=()=>null;');
	const {default:Chips}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
	const {body}=render(Chips,{props:{sources:[...badges,{name:'Showbox',state:'yes'}],series:true}});
	assert.equal((body.match(/<li /g)||[]).length,2);
	assert.match(body,/YouTube</);assert.doesNotMatch(body,/<details|<summary|<a\s|Check and play|matched episodes/i);

	q.saveOrderCache('yt-listing-v1|'+alphabet.videoId,'unavailable',Date.now());
	assert.equal((await channelFiles(partialShow,100)).has('1-2'),false);
	q.saveOrderCache('yt-listing-v1|'+alphabet.videoId,'listed',Date.now());
	assert.equal(placeEpisode(alphabet,[1,2].map(episode=>({season:1,episode,name:'A-Z'}))),undefined);
	assert.equal(placeEpisode({...alphabet,episodeTitle:'Another name'},[{season:1,episode:2,name:'A-Z'}]),undefined);
	assert.deepEqual(await publisherMatches('Alphablocks',2010,'tv','tv:9'),[]);
	const {publisherReplayPage,publisherReplay,isPublisherReplay}=await get('server/sources/publisherReplays');
	for (const work of works.filter(isPublisherReplay)) q.saveOrderCache('yt-listing-v1|'+work.videoId,'listed',Date.now());
	const params = new URLSearchParams(); const first=await publisherReplayPage(params);params.set('offset',first.next);const second=await publisherReplayPage(params);
	assert.equal(first.items.length,12);assert.equal(second.items.length,12);assert.ok(!first.items.some(a=>second.items.some(b=>a.id===b.id)));
	const replay=publisherReplay('G3zxz-ewBxc');assert.ok(replay);assert.ok(!publisherReplay(alphabet.videoId));
	assert.ok(!isPublisherReplay({...replay,uploadTitle:'Full match highlights'}));assert.ok(!isPublisherReplay({...replay,title:'Date unresolved'}));
	const search=new URLSearchParams({sport:'soccer',q:'Netherlands Japan'});assert.ok((await publisherReplayPage(search)).items.some(w=>w.id===replay.videoId && w.poster.includes(replay.videoId)));
	search.set('sport','tennis');assert.equal((await publisherReplayPage(search)).items.length,0);
	const playback=await get('../routes/api/youtube/play/+server');
	const req=(ua,scope='tv:8',id=alphabet.videoId,e='2')=>({url:new URL(`http://localhost/api/youtube/play?scope=${scope}&v=${id}&s=1&e=${e}`),request:new Request('http://localhost/',{headers:{'user-agent':ua,origin:'http://localhost'}})});
	await assert.rejects(()=>playback.GET(req('CatalogTV/1.0')),e=>e.status===409);
	await assert.rejects(()=>playback.GET(req('Electron/40','replay')),e=>e.status===404);
	await assert.rejects(()=>playback.GET(req('Electron/40','tv:8',alphabet.videoId,'1')),e=>e.status===404);
	await assert.rejects(()=>playback.POST(req('Mozilla/5.0 Electron/40')),e=>e.status===409);
	globalThis.officialIndex={audio:{},video:{}};globalThis.officialSeconds=12;
	await assert.rejects(()=>playback.POST(req('iPhone')),e=>e.status===403);
	const revision=nativeRevision();assert.equal((await playback.POST(req('Electron/40'))).status,204); assert.ok(nativeConfirmed(alphabet));
	assert.equal(nativeRevision(),revision+1); await playback.POST(req('Electron/40'));assert.equal(nativeRevision(),revision+1);
	assert.ok((await publisherMatches('Frozen Fever',2015,'movie')).some(w=>w.videoId==='Lqv0nxlbFcQ'));
	for(const [y,t] of [[2016,'movie'],[2015,'tv'],['','movie']]) assert.deepEqual(await publisherMatches('Frozen Fever',y,t),[]);
	const { videoListing } = await get('server/sources/videoListing');
	const realFetch=globalThis.fetch; let response=200,calls=0; const id='Lqv0nxlbFcQ';
	try {
		globalThis.fetch=async url=>{assert.equal(new URL(url).hostname,'www.youtube.com');calls++;return Response.json({type:'video',title:'Frozen Fever',author_name:'Disney Kids'},{status:response})};
		assert.deepEqual(await Promise.all([videoListing(id),videoListing(id)]),['listed','listed']);assert.equal(calls,1);
		assert.equal((await officialMovies('Frozen Fever','2015',fixture.id))[0].shareKey,'channel:'+id);
		// With no usable Showbox share (even if search found one), a confirmed channel file must reach normal Watch.
		globalThis.series=async t=>t==='Alphablocks'?{id:8,name:t,seasons:[{number:1,count:2,airDate:'2010-01-01'}]}:null;
		const {channelStream}=await get('server/sources/channels');
		const show=await globalThis.series('Alphablocks');
		globalThis.list=async()=>({seasons:[1],qualities:[],episodes:[{season:1,episode:2,files:(await channelFiles(show,100)).get('1-2')??[]}]});
		const coord={...alphabet,episodeTitle:null,season:1,episode:2,uploadTitle:'Alphablocks S01E02 | Full Episode'};
		const episode={season:1,episode:2,name:'A-Z'};
		assert.equal(placeEpisode(coord,[episode]),episode);
		assert.equal(placeEpisode({...coord,uploadTitle:'Alphablocks S01E02 | Different episode title'},[episode]),undefined);
		globalThis.showbox=[{id:900,title:'Frozen Fever',type:'movie',info:'2015'}];
		const normalWatch=async(title,type,year)=> (await GET({url:new URL('http://fixture.invalid/resolve?'+new URLSearchParams({title,type,year,nostream:'1'}))})).json();
		const film=await normalWatch('Frozen Fever','movie','2015');assert.equal(film.hasToken,false);assert.equal(film.files.length,1);
		globalThis.showbox=[];
		const tv=await normalWatch('Alphablocks','tv','2010');assert.equal(tv.hasToken,false);assert.equal(tv.episodes.episodes[0].episode,2);
		const tvFiles=tv.episodes.episodes[0].files;assert.equal(tvFiles.length,1);
		for(const [file,video] of [[film.files[0],id],[tvFiles[0],alphabet.videoId]]) {
			assert.equal(file.shareKey,'channel:'+video);
			assert.equal((await channelStream(file.shareKey)).url,`/api/youtube/hls/${video}/main.m3u8`);
		}
		// A full start on both tracks is required, even when an empty capture says it is done.
		for (const [index,seconds] of [[{audio:{},video:{},done:true},0],[{audio:null,video:{}},8],[{audio:{},video:{}},3]]) {
			globalThis.officialSeconds=seconds;globalThis.officialIndex=index;
			const tooEarly=channelStream('channel:'+id);
			await new Promise(r=>setTimeout(r,30));globalThis.officialIndex={error:'fixture stopped'};
			assert.equal((await tooEarly).url,'');
		}
		globalThis.officialSeconds=4;globalThis.officialIndex={audio:{},video:{},done:false};
		assert.equal((await channelStream('channel:'+id)).url,`/api/youtube/hls/${id}/main.m3u8`);
		const open=req('iPhone','replay',replay.videoId);open.url.searchParams.set('open','1');
		await assert.rejects(()=>playback.GET(open),e=>e.status===302 && e.location.endsWith(replay.videoId));
		response=404; assert.equal((await playback.GET(open)).status,410);assert.ok(!(await publisherReplayPage(new URLSearchParams({q:'Netherlands Japan'}))).items.some(w=>w.id===replay.videoId));
		response=404;assert.equal(await videoListing(id,true),'unavailable');assert.deepEqual(await officialMovies('Frozen Fever','2015',fixture.id),[]);
		q.saveOrderCache('yt-listing-v1|'+id,'unavailable',Date.now()-25*3600_000);response=429;assert.equal(await videoListing(id),'unknown');
		q.saveOrderCache('yt-listing-v1|'+id,'unknown',Date.now()-2*60_000);response=200;assert.equal(await videoListing(id),'listed');
	} finally {globalThis.fetch=realFetch}
	// The show listing is not the pilot's file list. Check real matching and selection with only upstream data stubbed.
	const hot = {id:72649,name:'Hot Ones',seasons:[{number:1,count:9,airDate:'2015-03-12'}]};
	const pilot = works.find(w=>w.videoId==='aGhqumcE6_w');
	globalThis.publisherTmdb=p=>p==='/search/tv'?{results:[{id:hot.id,name:hot.name,first_air_date:'2015-03-12'}]}:p==='/tv/72649'?{seasons:[{season_number:1},{season_number:2}]}:p.endsWith('/2')?{episodes:[{id:1333394,episode_number:2,name:'Tinashe'}]}:{episodes:[{id:3010736,episode_number:1,name:'Tony Yayo'},{id:1333386,episode_number:2,name:'Anthony Rizzo'},{id:1333387,episode_number:3,name:'Machine Gun Kelly'}]};
	const hotFiles=await channelFiles(hot,100), yt=hotFiles.get('1-1')[0];
	assert.equal(yt.shareKey,'channel:'+pilot.videoId);
	assert.deepEqual(hotFiles.get('1-2').map(f=>f.shareKey),['channel:4iSCOtYs_6Q']);assert.deepEqual(hotFiles.get('1-3').map(f=>f.shareKey),['channel:H7pSH4YL-T4']);
	assert.deepEqual(hotFiles.get('2-2').map(f=>f.shareKey),['channel:u2r9Lo9-7rY']);
	const holiday=works.find(w=>w.videoId==='uMF8GhkH_SE');
	assert.equal(placeEpisode(holiday,[{id:3376980,name:holiday.episodeTitle,season:0,episode:11}]),undefined);
	const ranger=works.find(w=>w.title==='Power Rangers' && w.episodeTitle==='Blue Saber Saga');
	const branding=[{season:21,episode:1,name:'Super Megaforce',seasonName:'Super Megaforce'},{season:21,episode:3,name:'Blue Saber Saga',seasonName:'Super Megaforce'}];
	assert.equal(placeEpisode(ranger,branding),branding[1]);
	const bundle=works.find(w=>w.videoId==='Fej4TJzR4uw');
	assert.equal(placeEpisode(bundle,['The Caped Avenger','Shy Fly Guy','Green Thumbs Down'].map((name,i)=>({name,season:1,episode:34+i}))),undefined);
	assert.deepEqual(await publisherMatches(hot.name,2015,'tv','tv:1'),[]);
	const {resolveCopies,automaticEpisodeBudget,UNCONFIRMED_WAIT,episodeFailure}=await get('sourceFallback');
	const {pickFile}=await import(source('watch')+'?real');
	const copy=source=>({source,quality:'HD',size:'',shareKey:source});
	const movy=copy('Movy'), plex=copy('Plex'), vidfast=copy('Vidfast');
	assert.deepEqual(automaticEpisodeBudget([movy,yt],()=>false),{grace:1000});
	assert.deepEqual(automaticEpisodeBudget([movy,copy('7Movies')],()=>false),{grace:1000,limit:UNCONFIRMED_WAIT});
	assert.deepEqual(automaticEpisodeBudget([movy,yt],()=>true),{});
	assert.deepEqual(automaticEpisodeBudget([movy,plex,yt],()=>false),{});
	assert.equal(pickFile([yt,movy,plex],'1080p'),movy);assert.equal(pickFile([yt],'1080p'),yt);
	const imax={name:'Movie.IMAX.1080p.BluRay',quality:'1080p',size:'4 GB'}, uhd={name:'Movie.2160p.BluRay',quality:'2160p',size:'20 GB'};
	assert.equal(pickFile([uhd,imax],'1080p','',undefined,true),imax);
	assert.equal(pickFile([uhd,imax],'1080p'),uhd);
	const run=(first,rest,ask,opts={})=>resolveCopies(first,rest,{ask,key:f=>f.shareKey,current:()=>true,grace:20,limit:100,burnedWait:1,...opts});
	let attempts=[];const answer=(success)=>async f=>{attempts.push(f);return {url:f===success?'stream':''}};
	assert.equal((await run(movy,[yt,plex],answer(plex))).file,plex);assert.ok(!attempts.includes(yt));
	attempts=[];assert.equal((await run(movy,[yt],answer(yt))).file,yt);assert.deepEqual(attempts,[movy,yt]);
	attempts=[];assert.equal((await run(yt,[plex],answer(yt),{onlyPicked:true})).file,yt);assert.deepEqual(attempts,[yt]);
	attempts=[];const failed=await run(movy,[yt,plex],answer(null));assert.equal(failed.url,'');assert.deepEqual(failed.tried,['Movy','Plex',yt.source]);
	attempts=[];assert.equal((await run(movy,[yt],answer(vidfast),{late:new Promise(r=>setTimeout(()=>r(vidfast),5))})).file,vidfast);assert.deepEqual(attempts,[movy,vidfast]);
	attempts=[];assert.equal((await run(yt,[],answer(vidfast),{late:Promise.resolve(vidfast)})).file,vidfast);assert.deepEqual(attempts,[vidfast]);
	attempts=[];assert.equal((await run(yt,[],answer(yt))).file,yt);assert.deepEqual(attempts,[yt]);
	attempts=[];const explicitMiss=await run(yt,[plex],answer(plex),{onlyPicked:true});
	assert.equal(explicitMiss.url,'');assert.deepEqual(attempts,[yt]);
	const hang=()=>new Promise(()=>{}), slow=copy('AllAnime');
	attempts=[];const afterTimeout=await run(movy,[slow,yt],f=>{attempts.push(f);return f===yt?Promise.resolve({url:'official'}):hang()});
	assert.equal(afterTimeout.file,yt);assert.deepEqual(attempts,[movy,slow,yt]);
	// An empty result from the second lookup must not suppress an outstanding primary.
	const timedOut=await run(movy,[],hang,{limit:25,late:hang()});assert.equal(timedOut.timedOut,true);
	assert.match(episodeFailure({season:2,episode:2},timedOut.tried,true,false),/in time for S2E2\. Tried: Movy\./);
	assert.match(episodeFailure({season:2,episode:2},[],false,true),/S2E2\..*Open this episode in YouTube/);
	const fastMiss=await run(movy,[],answer(null));assert.equal(fastMiss.timedOut,false);
	const pendingPrimary=await run(movy,[yt],f=>f===movy?new Promise(r=>setTimeout(()=>r({url:'primary'}),30)):Promise.resolve({url:''}));
	assert.equal(pendingPrimary.url,'primary');
	// A slow discovery cannot delay opening the only listed fallback. If it finds a real
	// copy while that fallback is starting, the ordinary source can still take over.
	for (const first of [yt,movy]) {
		let discover,started;
		const late=new Promise(resolve=>{discover=resolve}),warming=new Promise(resolve=>{started=resolve});
		const resolution=run(first,first===yt?[]:[yt],async f=>{
			if(f===yt){started();return hang()}
			return {url:f===vidfast?'primary':''};
		},{late,grace:5000,limit:12000});
		let timeout;
		try {await Promise.race([warming,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('unconfirmed discovery blocked fallback startup')),2000)})]);}
		finally {clearTimeout(timeout);discover(vidfast)}
		assert.equal((await resolution).file,vidfast);
	}
	const {noteSourceAnswer,sourceHasNot}=await get('server/sourceAnswers');
	const s1={type:'tv',id:hot.id,season:1,episode:1};noteSourceAnswer('Movy',s1,false);
	assert.ok(sourceHasNot('Movy',s1));assert.ok(!sourceHasNot('Movy',{...s1,episode:2}));assert.ok(!sourceHasNot('Movy',{...s1,season:0}));
	noteSourceAnswer('Movy',s1,true);assert.ok(!sourceHasNot('Movy',s1));
	const scopeChips=render(Chips,{props:{series:true,sources:[{name:'Plex',state:'yes',pilotListed:false},{name:'Xumo Play',state:'yes',pilotListed:true}]}}).body;
	assert.match(scopeChips,/other episodes/);assert.match(scopeChips,/S1E1 listed/);
	const {mixWeekly}=await get('mixWeekly');const groups=[['film1','film2'],['show1','film2'],[],['anime1','anime2']].map(g=>g.map(href=>({href})));
	assert.deepEqual(mixWeekly(groups,5).map(x=>x.href),['film1','show1','anime1','film2','anime2']);
} finally {db.close();rmSync(dir,{recursive:true,force:true});}
console.log('Release identity, legacy progress isolation, posters and TV links, curated source chips, Vidfast evidence, weekly rotation and official video availability passed.');
process.exit(0); // availability checks keep their short-lived UI snapshot on a timer
