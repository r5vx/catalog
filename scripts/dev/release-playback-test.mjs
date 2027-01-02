// Offline: isolated database and provider responses, no running Catalog or provider needed.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
// (The replay tests below use their own empty archive lists: no real sports-replays.json or
// NFL team archive games among the fixtures.)
const dataDir = join(dir, 'data');
mkdirSync(dataDir, { recursive: true });
for (const name of ['sports-replays.json', 'football-archive.json', 'nfl-video-archive.json', 'archive-sports.json']) writeFileSync(join(dataDir, name), '[]');
process.env.CATALOG_DATA = dataDir;
process.env.CATALOG_DB = join(dir, 'test.db');
const lib = new URL('../../src/lib/', import.meta.url);
const source = path => new URL(path + '.ts', lib).href;
const stubs = new Map(Object.entries({
	'copyText.svelte': 'export const copyText=async()=>true;',
	'server/electron-fetch': `export const electronMovyFind = async (...args) => globalThis.find(...args);
		export const electronFetch = async () => ({ status: 0, body: '', error: 'not in Electron' });
		export const electronSolveTurnstile = async (...args) => globalThis.verificationWindow(...args);`,
	// (The hidden YouTube player has kept `officialSeconds` of every video: under 4 it doesn't start. The real file has its own: youtube-copy-test.mjs.)
	'server/youtube': `export const inDesktopApp=()=>true, isVideoId=()=>true, readIndex=()=>null, startCapture=()=>null;
		export const openVideo=async(id,{at=0}={})=>(globalThis.officialSeconds??0)>=4
			? {url:'/api/youtube/hls/'+id+'/main.m3u8'+(at?'?at='+Math.floor(at):''),why:'',index:{duration:6000,height:1080},from:0}
			: {url:'',why:"YouTube didn't start this video in time.",from:0};`,
	'server/metadata/tmdb': 'export const tmdbGet=async(path,params)=>globalThis.publisherTmdb ? globalThis.publisherTmdb(path,params) : ({results:globalThis.hits}), fetchAlternativeTitles=async()=>[], toResult=()=>null;',
	'server/metadata/details': 'export const fetchDetails=async()=>({ year:null });',
	'server/metadata/anilist':'export const fetchRomajiTitle=async()=>null, toResult=()=>null;',
	'server/metadata':'export const searchAll=async()=>[];',
	'server/combinedEpisodes': `import * as real from '${source('server/combinedEpisodes')}?real'; export const tmdbShow=(...args)=>globalThis.episodeLookup ? real.tmdbShow(...args) : globalThis.series(...args), unasked=()=>[], unaskedSetup=()=>"fixture", discoverEpisodes=(...args)=>globalThis.episodeLookup ? real.discoverEpisodes(...args) : undefined, combineEpisodes=async (...args)=>globalThis.episodeLookup ? real.combineEpisodes(...args) : globalThis.list(args[1],args[3]);`,
	'server/showbox': `export { bestMatch } from '${source('server/showbox')}?real'; export const searchShowbox=async()=>globalThis.showbox??[], getFebboxLink=()=>null, extractShareKey=()=>null, deadShowboxFile=()=>false, listEpisodes=(url)=>globalThis.episodeLookup?.("Febbox",url), listMovieFiles=()=>[], getStreamUrl=async()=>null, resolveSlugId=()=>0; export class FebboxRefused extends Error{}`,
	'server/febboxList':'export const febboxListing=()=>null; export class FebboxRefused extends Error{}',
	'server/febboxAccounts':'export const febboxAccountsName=()=>"", accountsToUse=()=>[], noteHeldBack=()=>{};',
	'server/settings':'export const readSettings=()=>globalThis.fixtureSettings ?? {}, onFebboxAccountChange=()=>{}, updateSettings=patch=>globalThis.fixtureSettingsWrite?.(patch);',
	'server/db': `export { db, dbPath } from '${source('server/db/index')}';`,
	'server/audioLanguage':'export const audioLanguage=()=>null, dubLanguage=()=>globalThis.catalogIn ?? "en", audioLanguageName=code=>({ en:"English", es:"Spanish" })[code] ?? "", languagePrefs=()=>({ subtitlesWhenForeign:false, subtitlesEnglishToo:true });',
	'server/animeFilm':'export const isAnimeFilm=async()=>false, filmLanguage=async()=>null, keptLanguage=async()=>null;',
	'server/copySharpness':'export const measureAhead=()=>{}, keptSharpness=()=>globalThis.sharpness ?? {};',
	'server/downloadAheadAsk':'export const downloadLikelyAhead=()=>{},stopLikelyAhead=()=>{},readyShowboxStart=()=>{};',
	'server/sources/aniwave':'export const aniwaveStream=()=>null, parseAniwaveShareKey=()=>null;',
	'server/sources/nyaa':`export const nyaaOn=()=>Boolean(globalThis.nyaaOnFixture), nyaaCopy=(what)=>globalThis.nyaaOnFixture ? [{ fid: -60, quality: '1080p', name: 'Nyaa', size: '', source: 'Nyaa', shareKey: 'nyaa:' + what.type + ':' + what.id + ':' + what.season + ':' + what.episode }] : [];`,
	'watch':`export { bestMeasuredMovie, bothLanguages, isCinemaRecording, playableHere, movieCopyKey, hasImaxLabel, isFourK, isImaxCopy, matchesAudio, movieCopyLabel, movieCut, savedMovieCut, sameMovieCut, movieWarning, cinemaOnlyMessage } from '${source('watch')}?real'; export const pickFile=files=>files[0], PREFERRED_QUALITY="1080p";`,
	'server/sources': `
		const list = (name, episodes) => globalThis.episodeLookup?.(name, episodes) ?? new Map();
		export const aniwaveFiles = async () => list('Aniwave');
		export const animeSeriesStarts = async () => [];
		export { episodesBefore } from '${source('server/sources/index')}';
		export const kaaFiles = async () => list('KickAssAnime');
		export const hianimeFiles = async (_, title, episodes) => list('HiAnime', episodes);
		export const allanimeFiles = async () => list('AllAnime');
		export const allanimeCheckFiles = allanimeFiles;
		export const anipmFiles = async () => list('AniPM');
		export const animesugeFiles = async () => list('AnimeSuge');
		export const anidreamFiles = async () => list('AniDream');
		import { fanymeFiles as keptFanyme } from '${source('fanyme')}';
		export const fanymeFiles = async show => show.id === 34708 ? keptFanyme(show.id) : list('Fanyme');
		const noFilm = async () => null;
		export { noFilm as aniwaveFilm, noFilm as hianimeFilm, noFilm as kaaFilm, noFilm as anipmFilm, noFilm as animesugeFilm, noFilm as fanymeFilm };
	`,
	...Object.fromEntries(['vidrift','movy','xumo','plex','pluto'].map(name=>['server/sources/'+name,`export const on${name[0].toUpperCase()+name.slice(1)}=async()=>false, ${name}Stream=()=>null, ${name}Film=()=>null, with${name[0].toUpperCase()+name.slice(1)}=(list,files)=>globalThis.episodeLookup ? [...list,...files] : list;${name==='movy'?'export const movyDubCopy=()=>null, parseMovyShareKey=()=>null, movyCopy=()=>({source:"Movy"});':name==='vidrift'?'export const vidriftCopies=()=>[], checkVidrift=async()=>"no";':`export const ${name}Files=async()=>globalThis.episodeLookup?.("${name}") ?? new Map();`}`])),
	'server/sources/hianime': 'export const hianimeHas=async()=>false;',
	'server/sources/animegg': `import { animeggFiles } from '${source('animegg')}';
		export const animeggSeriesFiles = async show => globalThis.episodeLookup ? globalThis.episodeLookup('Animegg') ?? new Map() : animeggFiles(show.id);`,
	'server/sources/archive': `export { archiveMovies, archiveStream, hasArchiveSeries, titleIsTheShow } from '${source('server/sources/archive')}?real'; export const archiveSeriesFiles=async()=>new Map();`,
	'server/sources/arte': 'export const arteFiles=async()=>new Map(), arteFilm=async()=>[];',
	'server/sources/nfb': 'export const nfbFiles=async()=>new Map(), nfbFilm=async()=>[];',
	'server/sources/tubi': 'export const onTubi=async()=>false, tubiFilm=async()=>[], tubiFiles=async()=>new Map(), withTubi=list=>list;',
	// (What a Roku is told goes through here, into its profile's language.)
	'server/rokuWords': 'export const rokuSay=async()=>line=>`Roku: ${line}`, rokuCountry=()=>name=>name;',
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
	if(id === '$app/navigation') return {shortCircuit:true,url:'data:text/javascript,export const goto=()=>{},invalidateAll=()=>{}'};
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
// Nothing here asks an outside site: what a source without a stand-in asks is refused, and named at the end. (The
// Internet Archive was asked for real until 2026-12-23, so this passed or failed with how fast it answered.)
const askedOutside = new Set();
globalThis.fetch = async (input) => {
	const address = String(input?.url ?? input);
	// (HydraHD's own page: no servers there. The badges of every show here ask for it.)
	if (address.startsWith('https://hydrahd.app/ajax/')) return new Response('');
	askedOutside.add(address.slice(0, 120));
	throw new TypeError(`Not asked in a test: ${address}`);
};
{
	// Exercise the actual user-facing verification window without opening a browser or touching a profile.
	const { EventEmitter } = await import('node:events');
	const main = readFileSync(new URL('../../electron/main.cjs', import.meta.url), 'utf8');
	// A 403 on the actual episode must finish before the outer deadline, even
	// when an embedded document loaded successfully and a timer fires later.
	let windowUnderTest, expire, retryPage;
	const findRive = runInNewContext(main.slice(main.indexOf('function findOnRiveNow('), main.indexOf('/* ------------------------------------------------- AllAnime')) + '\nfindOnRiveNow', {
		URL, Buffer, RIVE_OWN: /^rivestream\.st$/, noteSiteCheck() {},
		// (The check on Rive's site comes before its window: passed at once here.)
		autoSolveSession: async () => ({ passed: true }), cfSetupCDPSolver: () => () => {}, stealthEvasionScript: () => '',
		setTimeout(fn, delay) {
			if (delay === 42000) expire = fn;
			else retryPage = fn;
			return fn;
		},
		clearTimeout(fn) { if (retryPage === fn) retryPage = undefined; },
		createRiveWindow() {
			windowUnderTest = {
				webContents: Object.assign(new EventEmitter(), { debugger: Object.assign(new EventEmitter(), { sendCommand: async () => ({}) }) }),
				isDestroyed() { return Boolean(this.closed); }, destroy() { this.closed = true; }, async loadURL() {}
			};
			return windowUnderTest;
		}
	});
	const episode = 'https://rivestream.st/watch?type=tv&id=209867&season=1&episode=1';
	/** A lookup, once its window is there. */
	const riveLookup = async (...given) => {
		const lookup = findRive(episode, ...given);
		await new Promise((resolve) => setImmediate(resolve));
		return { lookup };
	};
	for (const [status, expected] of [[403, 'refused'], [429, 'rate limited'], [502, 'load failed'], [522, 'host timed out (522)'], [200, 'timeout']]) {
		const { lookup } = await riveLookup(() => {});
		windowUnderTest.webContents.emit('did-frame-navigate', {}, 'https://fixture.invalid/', 200);
		windowUnderTest.webContents.emit('did-navigate', {}, episode, status);
		// (A 403 can be the check's own page: waited for, to the end.)
		assert.equal(windowUnderTest.isDestroyed(), status !== 200 && status !== 403);
		expire();
		assert.equal((await lookup).error, expected);
		assert.equal(windowUnderTest.webContents.debugger.listenerCount('message'), 0);
	}
	for (const nextStatus of [200, 522, null]) {
		const { lookup } = await riveLookup(() => {});
		const contents = windowUnderTest.webContents;
		const response = { url: episode, status: 403, headers: { 'Cf-Mitigated': 'challenge' } };
		contents.debugger.emit('message', {}, 'Network.responseReceived', { type: 'Document', response });
		contents.emit('did-navigate', {}, episode, 403);
		assert.ok(!windowUnderTest.isDestroyed());
		if (nextStatus) contents.emit('did-navigate', {}, episode, nextStatus);
		if (nextStatus === 200) {
			contents.debugger.emit('message', {}, 'Network.responseReceived', {
				response: { url: 'https://fixture.invalid/video.m3u8', status: 200 }
			});
		}
		expire();
		const result = await lookup;
		if (nextStatus === 200) assert.equal(result.url, 'https://fixture.invalid/video.m3u8');
		else assert.equal(result.error, nextStatus === 522 ? 'host timed out (522)' : 'refused');
		assert.ok(windowUnderTest.isDestroyed());
	}
	// A stalled HTTP 200 can reload once. A real candidate suppresses that retry.
	for (const stalled of [true, false]) {
		let stop, reloads = 0;
		const offered = [];
		const { lookup } = await riveLookup(cancel => { stop = cancel; }, url => offered.push(url));
		const contents = windowUnderTest.webContents;
		contents.getURL = () => episode;
		contents.executeJavaScript = async () => {};
		contents.reload = () => { reloads++; contents.emit('dom-ready'); };
		contents.emit('did-navigate', {}, episode, 200);
		contents.emit('dom-ready');
		if (stalled) retryPage();
		const urls = ['https://fixture.invalid/a.m3u8', 'https://fixture.invalid/b.m3u8'];
		const body = JSON.stringify({ data: { sources: urls.map(url => ({ url })) } });
		contents.debugger.sendCommand = async () => ({ body: Buffer.from(body).toString('base64'), base64Encoded: true });
		const response = { url: 'https://rivestream.st/api/backendfetch?requestID=tvVideoProvider', status: 200 };
		contents.debugger.emit('message', {}, 'Network.responseReceived', { requestId: 'tv', response });
		contents.debugger.emit('message', {}, 'Network.loadingFinished', { requestId: 'tv' });
		await new Promise(resolve => setImmediate(resolve));
		assert.deepEqual(offered, urls);
		retryPage?.();
		assert.equal(reloads, stalled ? 1 : 0);
		stop(true);
		await lookup;
		assert.equal(retryPage, undefined);
	}
	{
		let selected = '';
		const menu = { title: 'Arcturus (1080p)', click() {} };
		const option = {
			title: 'Horizon (1080p)', innerText: 'Horizon (1080p) HD', getClientRects: () => [{}],
			getAttribute: name => name === 'role' ? 'option' : null,
			click() { selected = 'visible'; }
		};
		const hidden = { ...option, innerText: option.title, getClientRects: () => [], click() { selected = 'hidden'; } };
		const document = {
			body: { innerText: 'Video Load Error' },
			querySelector: selector => !selected && selector.includes('Direct Server') ? menu : null,
			querySelectorAll: selector => selector.includes('[role="option"]') ? [hidden, option] : [hidden]
		};
		const selector = main.slice(main.indexOf('async function selectRivePlayback('), main.indexOf('/* ------------------------------------------------- AllAnime'));
		await runInNewContext(selector + '\nselectRivePlayback()', { document, setTimeout: fn => fn() });
		assert.equal(selected, 'visible');
		selected = '';
		option.title = 'Arcturus (720p)';
		await runInNewContext(selector + '\nselectRivePlayback()', { document, setTimeout: fn => fn() });
		assert.equal(selected, 'visible', 'a failed resolution must not exclude all options on that server');
	}
	let poll, limit, win, windows = 0;
	class Window extends EventEmitter {
		constructor(options) {
			super();
			windows++;
			assert.equal(options.webPreferences.partition, 'persist:rive');
			this.webContents = Object.assign(new EventEmitter(), {
				id: windows, isLoading: () => false, setAudioMuted() {}, setWindowOpenHandler() {},
				executeJavaScript: async () => JSON.stringify({ title: this.title, html: 'x'.repeat(2200), host: 'rivestream.st' })
			});
			win = this;
		}
		isDestroyed() { return Boolean(this.closed); }
		destroy() { this.closed = true; this.emit('closed'); }
		async loadURL(url) { this.url = url; }
	}
	const check = runInNewContext(main.slice(main.indexOf('const siteChecks = new Map()'), main.indexOf('/* ------------------------------------------------- movy.sx')) + '\npassSiteCheck', {
		BrowserWindow: Window, URL, riveSession() {}, noteSiteCheck() {},
		setInterval(fn) { poll = fn; }, setTimeout(fn) { limit = fn; }, clearInterval() {}, clearTimeout() {}
	});
	const url = 'https://rivestream.st/watch?type=movie&id=695721';
	const first = check('Rive', url);
	assert.equal(check('Rive', url), first);
	assert.equal(windows, 1);
	win.title = 'Just a moment...';
	win.webContents.emit('did-navigate', {}, win.url, 403);
	await poll();
	assert.ok(!win.closed);
	win.title = 'Rive';
	win.webContents.emit('did-navigate', {}, url.replace('695721', '1'), 200);
	await poll();
	assert.ok(!win.closed);
	win.webContents.emit('did-navigate', {}, win.url, 200);
	await poll();
	assert.equal((await first).passed, true);
	const cancelled = check('Rive', url);
	win.destroy();
	assert.equal((await cancelled).passed, false);
	const expired = check('Rive', url);
	limit();
	assert.equal((await expired).passed, false);
	assert.equal((await check('Rive', 'https://example.com/')).passed, false);
	assert.equal(windows, 3);
	const hostTimeout = check('Rive', episode);
	assert.equal(win.url, episode);
	win.webContents.emit('did-navigate', {}, episode, 403);
	win.webContents.emit('did-navigate', {}, episode, 522);
	assert.ok(win.closed);
	assert.equal((await hostTimeout).reason, 'host timed out (522)');
	console.log('Rive verification window shares one manual check, verifies the selected page and handles cancellation and timeout.');
}
{
	const { fanymeFiles, fanymeFilm } = await get('server/sources/index');
	const { fanymePlayer } = await get('fanyme');
	const { noAnswerSince } = await get('server/noAnswer');
	const originalFetch = globalThis.fetch;
	const show = { id: 990911, name: 'Yokohama Shopping Log', originalName: 'Yokohama Kaidashi Kikou', anime: true,
		seasons: [{ number: 1, count: 2, airDate: '1998-05-21', name: 'Season 1' }] };
	const item = (slug, title, type, year, episodesCount) => ({ slug, title, type, year, episodesCount });
	const right = item('fixture-yokohama', 'Yokohama Kaidashi Kikou', 'OVA', 1998, 2);
	const film = item('fixture-silent-voice', 'Koe no Katachi', 'MOVIE', 2016, 1);
	const wrong = [item('fixture-wrong-year', right.title, 'OVA', 2002, 2), item('fixture-music', right.title, 'MUSIC', 1998, 2)];
	const requested = [];
	const html = (data) => {
		const json = JSON.stringify(data);
		return new Response([json.slice(0, 70), json.slice(70)].map(chunk => `<script>self.__next_f.push(${JSON.stringify([1, chunk])})</script>`).join(''));
	};
	let blocked = true;
	try {
		globalThis.fetch = async input => {
			const url = new URL(input);
			if (url.origin !== 'https://fanyme.net') throw new Error('Offline fixture');
			const { pathname } = url;
			if (pathname === '/catalog/all') {
				const query = url.searchParams.get('search');
				const page = Number(url.searchParams.get('page'));
				if (query === 'Fanyme Retry Fixture') return blocked
					? new Response('<html>Service unavailable</html>', { status: 503 }) : html({ items: [], currentPage: 1, totalPages: 1 });
				if (query === 'A Silent Voice') return html({ items: [film, item('fixture-film-tv', film.title, 'TV', 2016, 1)], currentPage: 1, totalPages: 1 });
				return html({ items: page === 1 ? wrong : [right], currentPage: page, totalPages: 2 });
			}
			requested.push(pathname);
			const entry = pathname.startsWith(`/anime/${right.slug}`) ? right : pathname.startsWith(`/anime/${film.slug}`) ? film : null;
			assert.ok(entry, `unexpected release: ${pathname}`);
			const episodes = Array.from({ length: entry.episodesCount }, (_, i) => ({ number: i + 1, slug: `ep-${i + 1}`, servers: [
				{ subType: 'SUB', embedUrl: 'https://flixcloud.cc/e/123456789abc?v=2&autoPlay=true' },
				{ subType: 'DUB', embedUrl: i ? 'https://other.example/e/wrong' : 'https://flixcloud.cc/e/123456789abc?v=2&autoPlay=true&a=1' }
			] }));
			if (entry === right) episodes[1].servers = pathname.endsWith('/ep-2') ? [
				{ subType: 'SUB', embedUrl: 'https://aniembed.se/e/501/2?lang=sub&autoplay=1' },
				{ subType: 'DUB', embedUrl: 'https://aniembed.se/e/502/2?lang=dub&autoplay=1' }
			] : [];
			const listing = { slug: entry.slug, anilistId: 501, episodes, alternativeTitles: entry === film ? ['A Silent Voice'] : ['Yokohama Shopping Log'] };
			return html(pathname.includes('/episode/') ? { initialAnime: listing } : { anime: listing });
		};
		const eps = await fanymeFiles(show, show.name, 1000);
		assert.deepEqual([...eps.keys()], ['1-1', '1-2']);
		const { resolveFanymeListing } = await get('server/sources/fanyme');
		const listed = eps.get('1-2').files[0].shareKey;
		assert.equal(listed, 'fanyme:listed:fixture-yokohama:ep-2');
		assert.ok(!requested.some(path => path.endsWith('/ep-2')));
		const resolved = await resolveFanymeListing(listed);
		assert.deepEqual(resolved.map(copy => copy.audio), ['Japanese']);
		assert.equal(fanymePlayer(resolved[0].shareKey).player, 'https://aniembed.se/e/501/2?lang=sub&autoplay=1');
		assert.equal(fanymePlayer(eps.get('1-2').files[0].shareKey).page, 'https://fanyme.net/anime/fixture-yokohama/episode/ep-2');
		const movie = await fanymeFilm('A Silent Voice', '2016', true);
		assert.deepEqual(movie?.map(copy => copy.audio), ['Japanese', 'English']);
		assert.match(fanymePlayer(movie[1].shareKey).player, /&a=1$/);
		assert.ok(requested.every(path => !/wrong-year|fixture-music|fixture-film-tv/.test(path)));
		const { searchFanyme } = await get('server/sources/fanyme');
		const since = Date.now();
		await searchFanyme('Fanyme Retry Fixture');
		assert.ok(noAnswerSince('Fanyme', since));
		blocked = false;
		assert.deepEqual(await searchFanyme('Fanyme Retry Fixture'), []);
	} finally { globalThis.fetch = originalFetch; }
	console.log('Fanyme series, film, aliases, release identity, paginated listings and retry passed.');
}
{
	const { bestMeasuredMovie, pickFile, changedMovieCut, movieCopyLabel, movieCut, movieCutChoices, savedMovieCut, sameMovieCut, isCinemaRecording, movieWarning, cinemaOnlyMessage } = await import(source('watch') + '?real');
	const { resolveCopies } = await get('sourceFallback');
	const native = { name: 'Movie.1080p.WEB', quality: '1080p', size: '4 GB' };
	const otherHD = { ...native, source: 'Debrid' };
	const uhd = { name: 'Movie.2160p.BluRay', quality: '2160p', size: '20 GB' };
	const imax = { ...native, name: 'Movie.IMAX.1080p' };
	const imax4k = { ...uhd, name: 'Movie.IMAX.2160p' };
	const spanish = { ...native, name: 'Movie.Spanish.1080p' };
	const french = { ...otherHD, audio: 'French' };
	const base = { ...native, fid: 7289831 };
	const ready = { ...otherHD, shareKey: 'vidfast:movie:695721:0:0', source: 'Vidfast', fid: -10 };
	const rates = {
		'fid:7289831': { mbps: 3.2, height: 1080, from: 'played' },
		[ready.shareKey]: { mbps: 6.3, height: 1080, from: 'measured' }
	};
	assert.equal(bestMeasuredMovie(base, [base, ready], {}), base);
	assert.equal(bestMeasuredMovie(base, [base, ready], rates), ready);
	assert.equal(bestMeasuredMovie(ready, [base, ready], rates), ready);
	const cam = { ...base, name: 'Sunrise.camrip.1080p', fid: 53183764 };
	// Doomsday's leaked 4K Showbox file: DCPRip is a digital cinema copy, not a camera recording.
	const dcp4k = { ...base, name: 'Avengers.Doomsday.2026.DCPRip.SDR.2160p-SOFCJ.mkv', quality: '2160p', size: '30.26 GB', fid: 54067314 };
	const dcp1080 = { ...base, name: 'Avengers Doomsday 2026 1080p DCPRip HEVC x265-RMTeam.mkv', quality: '1080p', size: '1.85 GB', hevc: true, fid: 54067316 };
	assert.equal(isCinemaRecording(dcp4k.name), false, 'DCPRip is not a camera recording');
	assert.equal(isCinemaRecording(dcp1080.name), false);
	assert.equal(movieCopyLabel(dcp4k, false, true), 'DCPRip', 'a named DCPRip is not labelled CAMRip while in cinemas');
	assert.equal(movieCopyLabel(dcp1080, true, true), 'Theatrical · DCPRip');
	assert.equal(movieCopyLabel(dcp4k, false, false), 'DCPRip');
	assert.equal(movieCopyLabel(cam, false, true), 'CAMRip', 'a camrip is still CAMRip');
	assert.equal(pickFile([dcp4k, dcp1080], '1080p', '', undefined, true), dcp4k, 'without HEVC hardware, the 4K copy stands in for 1080p');
	const dcpPlayable = { ...dcp1080, hevc: false };
	assert.equal(pickFile([dcp4k, dcpPlayable], '1080p', '', undefined, true), dcpPlayable, 'with HEVC playable, the 1080p copy is chosen');
	assert.equal(movieWarning([]), undefined);
	assert.equal(movieWarning([cam]), cinemaOnlyMessage);
	assert.equal(movieWarning([cam, { ...ready, pendingLink: true }]), cinemaOnlyMessage);
	assert.equal(movieWarning([cam, ready]), undefined);
	const unknown = { ...ready, name: 'Vidfast', quality: 'HD' };
	assert.match(movieWarning([cam, unknown]), /may be camera recordings/);
	assert.match(movieWarning([unknown], true), /may be camera recordings/);
	assert.match(movieWarning([cam], true, true), /may be camera recordings/);
	assert.match(movieWarning([cam, ready], true), /may be camera recordings/);
	assert.equal(movieWarning([unknown]), undefined);
	for (const source of ['HydraHD', 'Movy', 'Vidfast']) {
		assert.match(movieWarning([{ ...unknown, source, name: source }], true), /may be camera recordings/);
	}
	assert.equal(movieWarning([cam, { ...ready, unverifiedAudio: true }]), cinemaOnlyMessage);
	assert.equal(movieWarning([cam, { ...ready, name: 'Movie.BluRay.1080p' }]), undefined);
	// A DCPRip is a digital cinema copy, not a camera recording (Doomsday's 4K file while in cinemas).
	const dcp = { ...ready, name: 'Avengers.Doomsday.2026.DCPRip.SDR.2160p-SOFCJ.mkv' };
	assert.equal(movieWarning([dcp], true), undefined);
	assert.equal(movieWarning([dcp, { ...ready, name: 'Avengers Doomsday 2026 1080p DCPRip HEVC x265-RMTeam.mkv' }], true), undefined);
	assert.equal(movieWarning([dcp]), undefined);
	assert.equal(movieCopyLabel(dcp, false), 'DCPRip');
	assert.equal(movieCopyLabel(dcp, false, true), 'DCPRip');
	assert.equal(pickFile([cam, ready], '1080p', '', undefined, true), ready);
	assert.equal(pickFile([cam], '1080p', '', undefined, true), cam);
	assert.equal(isCinemaRecording('Fellowship.1080p.WEB.ts'), false);
	for (const tag of ['HDTS', 'TS', 'TC', 'CAM', 'CAMRIP', 'HD.CAM', 'HQCAM', 'HDTC', 'TELESYNC', 'Telecine', 'DVDSCR', 'SCR', 'Screener', 'R5', 'C1NEM4']) {
		assert.ok(isCinemaRecording(`Sunrise.${tag}.1080p.mkv`), tag);
	}
	const theatrical = { ...base, name: 'The.Fellowship.of.the.Ring.2001.Theatrical.1080p.mkv' };
	const extended = { ...base, fid: 2121, name: 'Extended Edition/Fellowship.2001.1080p.mkv' };
	const editions = [theatrical, extended, { ...extended, fid: 2122, quality: '720p' }, ready];
	assert.deepEqual(movieCutChoices(editions), [theatrical, extended]);
	assert.equal(movieCopyLabel(theatrical, true), 'Theatrical');
	assert.equal(movieCopyLabel(extended, true), 'Extended');
	assert.equal(movieCopyLabel(base, true), 'Theatrical');
	assert.equal(movieCut("Movie.Director's.Cut.mkv"), 'Director’s cut');
	assert.deepEqual(movieCutChoices([base, ready]), []);
	assert.equal(savedMovieCut(editions, extended.fid), extended);
	assert.equal(savedMovieCut(editions, 9999), undefined);
	assert.equal(changedMovieCut(editions, theatrical, extended), true);
	assert.equal(changedMovieCut(editions, editions[2], extended), false);
	const alternate = { ...ready, name: 'Fellowship.Extended.1080p' };
	assert.deepEqual(movieCutChoices([theatrical, alternate]), [theatrical, alternate]);
	assert.equal(savedMovieCut([alternate], alternate.fid, alternate.shareKey), alternate);
	assert.equal(savedMovieCut([alternate], alternate.fid, 'wrong'), undefined);
	const otherCut = { ...alternate, name: theatrical.name, shareKey: 'another-edition' };
	assert.equal(savedMovieCut([otherCut, alternate], alternate.fid, alternate.shareKey), alternate);
	assert.equal(changedMovieCut([otherCut, alternate], otherCut, alternate), true);
	assert.equal(changedMovieCut([otherCut, alternate], alternate, alternate), false);
	assert.equal(sameMovieCut(extended, theatrical), false);
	assert.equal(sameMovieCut(extended, ready), false);
	assert.equal(sameMovieCut(extended, editions[2]), true);
	const sunrise = ['HydraHD', 'Movy', 'Vidfast', 'Vixsrc', '7Movies'].map((source, i) => ({
		...ready, source, fid: -20 - i, shareKey: `${source === '7Movies' ? 'vidrift' : source.toLowerCase()}:movie:1300968:0:0`
	}));
	const samples = Object.fromEntries(sunrise.map((file, i) => [file.shareKey, {
		mbps: [7.1, 7.1, 7.1, 1.6, 1.4][i], height: [800, 0, 800, 720, 480][i], from: 'measured'
	}]));
	samples['fid:53183764'] = { mbps: 12, height: 1080, from: 'played' };
	assert.equal(bestMeasuredMovie(cam, [cam], samples), cam);
	assert.equal(bestMeasuredMovie(cam, [cam, ...sunrise], samples), sunrise[2]);
	assert.equal(bestMeasuredMovie(cam, [...sunrise].reverse(), samples), sunrise[2]);
	assert.equal(bestMeasuredMovie(cam, sunrise.slice(0, 2), samples), sunrise[0]);
	const highRate4K = { ...base, ...uhd };
	const sampledHD = { ...ready, quality: 'HD' };
	assert.equal(bestMeasuredMovie(highRate4K, [highRate4K, sampledHD], {
		...rates, 'fid:7289831': { mbps: 10, height: 1080, from: 'played' }
	}), sampledHD);
	for (const flag of [{ pendingLink: true }, { burnedIn: true }, { quality: '2160p' }]) {
		assert.equal(bestMeasuredMovie(base, [base, { ...ready, ...flag }], rates), base);
	}
	assert.equal(bestMeasuredMovie(imax, [imax, ready], rates), imax);
	for (const patch of [{ height: 720 }, { from: 'opening' }, { mbps: 2 }]) {
		assert.equal(bestMeasuredMovie(base, [ready], { ...rates, [ready.shareKey]: { ...rates[ready.shareKey], ...patch } }), base);
	}
	assert.equal(pickFile([uhd, native], '1080p'), native);
	assert.equal(pickFile([uhd, otherHD], '1080p'), otherHD);
	assert.equal(pickFile([imax4k, otherHD], '1080p', '', undefined, true), imax4k);
	assert.equal(pickFile([uhd, native], '2160p'), uhd);
	assert.equal(pickFile([imax4k, native], '1080p', '', undefined, true), imax4k);
	assert.equal(pickFile([imax4k, imax], '1080p', '', undefined, true), imax);
	assert.equal(pickFile([uhd, native], '1080p', '', file => file !== native), uhd);
	assert.equal(pickFile([imax4k, spanish], '1080p', 'Spanish', undefined, true), spanish);
	assert.equal(pickFile([imax4k, french], '1080p', 'French', undefined, true), french);
	assert.equal(pickFile([{ ...imax4k, name: 'Movie.IMAX.HDCAM' }, native], '1080p', '', undefined, true), native);
	const beta = { source: 'AniPM', audio: 'Japanese', shareKey: 'anipm-beta:ramen-tenshi-pretty-menma-7882:1:sub' };
	const normal = { source: 'AniPM', audio: 'English', shareKey: 'anipm:settlar:811:1:dub' };
	const slow = { source: 'AllAnime', audio: 'Japanese', shareKey: 'allanime:fixture' };
	assert.equal(pickFile([slow, normal], '1080p', 'Japanese'), normal);
	assert.equal(pickFile([slow, beta], '1080p'), slow);
	assert.equal(pickFile([beta, normal], '1080p'), normal);
	assert.equal(pickFile([beta], '1080p'), null);
	assert.equal(pickFile([slow], '1080p'), slow);
	const tentative = { ...normal, source: 'AnimeSuge', audio: 'Japanese', unverifiedAudio: true };
	assert.equal(pickFile([tentative, normal], '1080p', 'Japanese'), normal);
	assert.equal(pickFile([tentative, beta], '1080p'), tentative);
	assert.equal(pickFile([tentative], '1080p'), tentative);
	const { fanymeFiles } = await get('fanyme');
	const { animeggFiles } = await get('animegg');
	const backups = fanymeFiles(34708);
	assert.equal(backups.size, 9);
	assert.deepEqual([...animeggFiles(79287).keys()], ['1-1', '1-2']);
	// (Fanyme and Animegg play in Catalog's own player since Patches 104 and 159.)
	const siteOnly = [beta, { shareKey: 'hydrahd-alfa:tv:209867:1:1' }, { shareKey: 'hydrahd-hydra1:tv:209867:1:1' }];
	assert.equal(pickFile(siteOnly, '1080p'), null);
	assert.equal(pickFile([...siteOnly, slow], '1080p'), slow);
	for (const file of siteOnly) {
		const options = {
			ask: async f => { assert.equal(f, normal); return { url: 'video' }; },
			key: f => f.shareKey, current: () => true, grace: 1, limit: 200, burnedWait: 1
		};
		const hand = await resolveCopies(file, [], { ...options, onlyPicked: true });
		assert.deepEqual(hand.tried, []);
		assert.equal(hand.url, '');
		const fallback = await resolveCopies(file, [normal], { ...options, late: Promise.resolve(file) });
		assert.equal(fallback.file, normal);
		assert.equal(fallback.url, 'video');
	}
	for (const view of ['WatchPlayer.svelte', 'TitleTrailer.svelte']) {
		assert.doesNotMatch(readFileSync(new URL(view, lib), 'utf8'), /<(iframe|webview)\b|catalogFrameControl/);
	}
	// Exercise Watch's actual selection and rollback handlers with controlled media events.
	{
		const watch = readFileSync(new URL('WatchPlayer.svelte', lib), 'utf8');
		const section = (from, to) => watch.slice(watch.indexOf(from), watch.indexOf(to, watch.indexOf(from)));
		const handlers = section('function copyReady()', 'let qualityToast =') +
			section('async function changeToFile(', '/** Counts episode and copy changes');
		const original = { fid: 1, shareKey: 'original', quality: '720p' };
		const next = { fid: 2, shareKey: 'new', source: 'AllAnime', quality: '1080p', audio: 'English', burnedIn: true };
		const saved = [];
		let timeout;
		const state = {
			activeFile: original, activeChoice: original, activeQuality: original.quality, streamUrl: 'old',
			activeEpisode: {}, episodeSwitch: 1, handPickedSwitch: -1, streamNonce: 0,
			oldPicture: false, changingQuality: false, loadingEpisode: false, stalledOut: false,
			prevStreamUrl: '', acceptCopy: null, qualityToast: '', qualityTimer: null, hasCuts: false,
			previousTime: 0, previousPaused: false, previousPicked: false, previousDebug: '', previousChoice: null,
			prevQuality: '', skipResume: false, streamRefreshes: 0, loadPaused: false, seekAfterLoad: 0,
			preferredQuality: '', handPickedFid: 0, problem: '',
			subtitlesOn: true, userPaused: false, debugInfo: 'working', videoEl: { paused: false, readyState: 0 },
			needsHandoff: () => false, copyId: file => file.shareKey, playedTo: () => 123,
			linkFor: async () => ({ url: '' }), cantPlay: () => 'failed', showQualityToast() {},
			setTimeout: fn => (timeout = fn), clearTimeout: () => { timeout = null; },
			notePlayerEvent() {}, fmt: String, timeNewCopy: () => saved.push('timed'),
			rememberPick: file => saved.push(file.shareKey), videoTitle: 'A show', copyChanges: { of: '', times: 0 }
		};
		const { changeToFile, copyReady } = runInNewContext(ts.transpile(handlers, {
			target: ts.ScriptTarget.ES2022
		}) + '\n({changeToFile, copyReady})', state);
		assert.equal(await changeToFile(next), false);
		assert.equal(state.streamUrl, 'old');
		state.linkFor = async () => ({ url: 'new' });
		assert.equal(await changeToFile(next), true);
		assert.equal(state.streamUrl, 'new');
		assert.deepEqual(saved, []);
		timeout();
		copyReady();
		assert.equal(state.streamUrl, 'old');
		assert.equal(state.activeChoice, original);
		assert.equal(state.activeQuality, '720p');
		assert.equal(state.seekAfterLoad, 123);
		assert.equal(state.subtitlesOn, true);
		assert.equal(state.handPickedSwitch, -1);
		assert.deepEqual(saved, []);
		state.videoEl.paused = true;
		assert.equal(await changeToFile(next), true);
		assert.equal(state.loadPaused, true);
		copyReady();
		copyReady();
		assert.equal(state.subtitlesOn, false);
		assert.deepEqual(saved, ['timed', 'new']);
		assert.equal(timeout, null);
	}
	const { mergeLateEpisodes } = await get('sourceFallback');
	const active = { season: 0, episode: 1, specialKey: 'short', files: [slow] };
	const rows = [active];
	const late = [
		{ season: 1, episode: 2, files: [normal] },
		{ season: 0, episode: 1, specialKey: 'ova', files: [normal] },
		{ season: 0, episode: 2, specialKey: 'short', files: [beta, normal] }
	];
	for (let pass = 0; pass < 2; pass++) {
		assert.deepEqual(mergeLateEpisodes(rows, late, ['AniPM']), [1, 0]);
		assert.equal(rows[1], active);
		assert.deepEqual(rows.map(row => row.files), [[normal], [slow, normal], [normal]]);
		assert.equal(rows[2].episode, 2);
	}
	console.log('Audio, IMAX, native playback, blocked site players and late episodes passed.');
}
{
	globalThis.$state = value => value;
	const { followRoute, keptPlayer, letGo } = await get('keptPlayer.svelte');
	delete globalThis.$state;
	const follow = (search, profile = 0, watching) => followRoute(new URL(search, 'http://localhost'), watching, profile);
	const first = '/watch?title=Same&year=1984&type=movie';
	follow(first);
	const original = keptPlayer.current;
	original.keepable = true;
	follow('/browse');
	follow(first + '&tmdb=movie:123');
	assert.equal(keptPlayer.current, original);
	follow(first + '&cut_fid=2');
	assert.notEqual(keptPlayer.current, original);
	const extended = keptPlayer.current;
	follow(first + '&cut_fid=1');
	assert.notEqual(keptPlayer.current, extended);
	const theatrical = keptPlayer.current;
	follow(first + '&over=1');
	assert.notEqual(keptPlayer.current, theatrical);
	const startOver = keptPlayer.current;
	follow('/watch?title=Same&year=2026&type=movie');
	assert.notEqual(keptPlayer.current, startOver);
	keptPlayer.current.keepable = true;
	follow('/browse', 1);
	assert.equal(keptPlayer.current, null);
	letGo();
	// Opened on episode 1 and gone on to episode 2 by itself.
	const episode = (number) => `/watch?title=Show&year=1984&type=tv&resume_s=1&resume_e=${number}`;
	const now = episode(2).slice('/watch'.length);
	follow(episode(1));
	const goesOn = keptPlayer.current;
	Object.assign(goesOn, { keepable: true, season: 1, episode: 2, search: now });
	follow(episode(1), 0, now);
	assert.equal(keptPlayer.current, goesOn);
	follow(episode(1));
	assert.equal(keptPlayer.current, goesOn, 'the page’s data asked for again isn’t opening it again');
	for (const back of [[episode(2)], [episode(1), 0, now]]) {
		follow('/person/tmdb:1');
		follow(...back);
		assert.equal(keptPlayer.current, goesOn, 'Now playing, and Back');
	}
	follow('/person/tmdb:1');
	follow(episode(1));
	assert.notEqual(keptPlayer.current, goesOn, 'episode 1 picked by hand is episode 1');
	letGo();
	follow('/person/tmdb:1');
	follow(episode(1), 0, now);
	assert.equal(keptPlayer.current.search, now, 'let go meanwhile: Back opens episode 2');
	letGo();
	console.log('Kept player reuses the same release but not remakes, Start over, or another profile, and goes along with the episodes.');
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
				return Response.json({ data: { download_finished: true, download_present: true, files: [{ id: 1, name: 'Fixture.mp4', size: 100 }] } });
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
	// Nyaa on: an anime no site lists still gets every (aired) episode, with its Nyaa copy.
	const { combineEpisodes } = await import(source('server/combinedEpisodes') + '?real');
	const before = globalThis.episodeLookup;
	globalThis.nyaaOnFixture = true;
	globalThis.episodeLookup = async () => new Map();
	try {
		const show = { id: 991233, name: 'Nyaa alone', anime: true, seasons: [{ number: 1, count: 3 }, { number: 2, count: 1 }] };
		const dated = [[show.seasons[0], new Map([[1, '2020-01-01'], [2, '2020-01-08'], [3, '2999-01-01']])], [show.seasons[1], new Map()]];
		const discovery = Promise.resolve({
			show,
			lists: [new Map(), dated, Array.from({ length: 8 }, () => new Map())],
			pendingListings: new Set(),
			kickass: new Map(),
			kickassPending: () => false,
			partial: () => false
		});
		const list = await combineEpisodes({ seasons: [], episodes: [], qualities: [] }, show.name, 0, '2020', undefined, discovery);
		assert.deepEqual(list.seasons, [1, 2]);
		const summary = list.episodes.map((e) => [e.season, e.episode, e.available === false, e.files.filter((f) => f.shareKey?.startsWith('nyaa:')).map((f) => f.shareKey), e.files.at(-1)?.shareKey?.startsWith('nyaa:') ?? false]);
		assert.deepEqual(summary, [
			[1, 1, false, ['nyaa:tv:991233:1:1'], true],
			[1, 2, false, ['nyaa:tv:991233:1:2'], true],
			[1, 3, true, [], false],
			[2, 1, false, ['nyaa:tv:991233:2:1'], true]
		]);
		console.log('Nyaa fills an anime no streaming site has (unaired episodes wait).');
	} finally {
		delete globalThis.nyaaOnFixture;
		if (before === undefined) delete globalThis.episodeLookup;
		else globalThis.episodeLookup = before;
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
const { SITES, probeStatus, siteState } = await get('server/reachable');
const realFetch = globalThis.fetch;
const requests = [];
let bodiesCancelled = 0;
globalThis.fetch = async (url, options) => {
	requests.push(url);
	assert.equal(options.redirect, 'manual');
	assert.ok(options.signal instanceof AbortSignal);
	if (url === SITES.Movy) throw new TypeError('No HTTP response');
	const status = url === SITES.YouTube ? 302 : url === SITES.NFB ? 504 : 403;
	return new Response(new ReadableStream({ cancel() { bodiesCancelled++; } }), { status });
};
try {
	assert.equal(SITES.YouTube, 'https://www.youtube.com/robots.txt');
	assert.equal(await siteState('YouTube'), 'up');
	assert.equal(await siteState('YouTube'), 'up');
	assert.equal(await siteState('7Movies'), 'up'); // A refusal still means the site answered.
	assert.equal(await siteState('NFB'), 'down');
	// Test a failed fetch before siteState's separate TLS connection attempt.
	assert.equal(await probeStatus(SITES.Movy, 5000), 0);
	assert.equal(await probeStatus(SITES.Tubi, 5000), 403);
	assert.deepEqual(requests, [SITES.YouTube, SITES['7Movies'], SITES.NFB, SITES.Movy, SITES.Tubi]);
	assert.equal(bodiesCancelled, 4);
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
			for (const version of [2, 3]) saveOrderCache(`catasong-day${version}|${date}|${genre}`, answer, clock);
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
			// An Archive title search that hangs must not hold up the film when Wikidata already linked a copy.
			if (target.pathname === '/advancedsearch.php') {
				return new Promise((_, reject) => {
					const stop = () => reject(new DOMException('Aborted', 'AbortError'));
					if (init.signal.aborted) stop();
					else init.signal.addEventListener('abort', stop, { once: true });
				});
			}
			assert.equal(target.pathname, '/download/Night.Of.The.Living.Dead_1080p/complete.mp4');
			assert.equal(init.headers.Range, 'bytes=0-0');
			return new Response('', { status: 206, headers: { 'Content-Type': 'video/mp4' } });
		};
		assert.deepEqual(await discoveredFilmCopies(10331, 'Night of the Living Dead', '1990'), []);
		const [found] = await Promise.race([
			discoveredFilmCopies(10331, 'Night of the Living Dead', '1968'),
			new Promise((_, reject) => setTimeout(() => reject(new Error('waited for the Archive search')), 1000))
		]);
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
				// A rejected Wikidata candidate triggers a separate Archive search.
				if (target.pathname === '/advancedsearch.php') return Response.json({ response: { docs: [] } });
				assert.ok(target.pathname.startsWith('/download/'));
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
{
	const actualFetch = globalThis.fetch;
	const asked = [];
	globalThis.publisherTmdb = () => ({ id: 991001, title: 'Collection Film', release_date: '1960-05-01', runtime: 100, imdb_id: 'tt0991001' });
	try {
		globalThis.fetch = async (url) => {
			const target = new URL(url);
			if (target.hostname === 'query.wikidata.org') return Response.json({ results: { bindings: [] } });
			if (target.pathname === '/advancedsearch.php') return Response.json({ response: { docs: [{ identifier: 'box-set', title: 'Collection Film (1960)', year: '1960' }] } });
			if (target.pathname === '/metadata/box-set') return Response.json({
				metadata: { mediatype: 'movies', title: 'Collection Film (1960)', year: '1960' },
				files: [
					{ name: 'Other Movie.mp4', format: 'MPEG4', length: '6000', height: '1080' },
					{ name: 'Collection Film.mp4', format: 'MPEG4', length: '6000', height: '480' }
				]
			});
			if (target.pathname === '/download/box-set/Collection%20Film.mp4') {
				asked.push(target.pathname);
				return new Response('', { status: 206, headers: { 'Content-Type': 'video/mp4' } });
			}
			assert.fail('unexpected fetch ' + target.href);
		};
		const copies = await discoveredFilmCopies(991001, 'Collection Film', '1960');
		assert.equal(copies.length, 1);
		assert.equal(discoveredArchiveStream(copies[0].shareKey, copies[0].fid), 'https://archive.org/download/box-set/Collection%20Film.mp4');
		assert.deepEqual(asked, ['/download/box-set/Collection%20Film.mp4']);
		console.log('Archive: a collection upload plays the file named after the film, not a taller film beside it.');
	} finally {
		globalThis.fetch = actualFetch;
		delete globalThis.publisherTmdb;
	}
}
{
	// A failed Archive search must not be cached as a one-hour miss; the next look asks and caches a clean miss.
	const actualFetch = globalThis.fetch;
	let searches = 0;
	globalThis.publisherTmdb = () => ({ id: 991002, title: 'Retry Film', release_date: '1963-02-01', runtime: 90 });
	try {
		globalThis.fetch = async (url) => {
			const target = new URL(url);
			if (target.hostname === 'query.wikidata.org') return Response.json({ results: { bindings: [] } });
			if (target.pathname === '/advancedsearch.php') {
				searches++;
				return searches === 1
					? Response.json({ error: 'busy' }, { status: 503 })
					: Response.json({ response: { docs: [] } });
			}
			assert.fail('unexpected fetch ' + target.href);
		};
		assert.deepEqual(await discoveredFilmCopies(991002, 'Retry Film', '1963'), []);
		assert.equal(searches, 1, 'the busy search stops after its first failure');
		assert.deepEqual(await discoveredFilmCopies(991002, 'Retry Film', '1963'), []);
		assert.equal(searches, 3, 'the failed search is retried (qualified + broad)');
		assert.deepEqual(await discoveredFilmCopies(991002, 'Retry Film', '1963'), []);
		assert.equal(searches, 3, 'a clean miss is cached');
		console.log('Archive: a failed search is not cached as a miss, a clean one is.');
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
	{
		db.exec('SAVEPOINT movie_dates');
		const today = q.localToday();
		const categoryId = q.categoryIdForSlug('movies');
		const first = q.insertEntry({ categoryId, title: 'First viewing', status: 'watching', source: 'tmdb', sourceId: 'movie:72' });
		assert.equal(q.findEntryByTitle('First viewing', '', 'movie', 72).id, first);
		assert.equal(q.findEntryByTitle('First viewing', '', 'movie', 73), null);
		q.setTitleStatus(first, 'completed', true);
		assert.equal(q.getEntry(first).finishedOn, today);
		assert.deepEqual(q.getEntry(first).rewatchDates, []);
		q.setTitleStatus(first, 'completed', true);
		assert.deepEqual(q.getEntry(first).rewatchDates, [today]);
		q.setTitleStatus(first, 'completed');
		assert.equal(q.getEntry(first).rewatches, 1);

		const original = '2021-05-01';
		const film = q.insertEntry({ categoryId, title: 'Older film', finishedOn: original, rewatches: 3 });
		assert.deepEqual(q.getEntry(film).rewatchDates, []);
		q.setEntryFields(film, { status: 'rewatching' });
		q.setTitleStatus(film, 'completed', true);
		assert.equal(q.getEntry(film).status, 'completed');
		assert.equal(q.getEntry(film).rewatches, 4);
		assert.deepEqual(q.getEntry(film).rewatchDates, [today]);
		q.incrementRewatches(film);
		assert.deepEqual(q.getEntry(film).rewatchDates, [today, today]);
		assert.deepEqual(q.setEntryFields(film, { rewatches: 4 }).rewatchDates, [today]);
		assert.deepEqual(q.setEntryFields(film, { rewatches: 3 }).rewatchDates, []);
		assert.deepEqual(q.setEntryFields(film, { rewatches: 4 }).rewatchDates, [today]);
		assert.equal(q.getEntry(film).finishedOn, original);

		const unknown = q.insertEntry({ categoryId, title: 'Undated film', status: 'rewatching' });
		assert.equal(q.setEntryFields(unknown, { status: 'completed' }).finishedOn, null);
		assert.deepEqual(q.getEntry(unknown).rewatchDates, [today]);
		const series = q.insertEntry({ categoryId: q.categoryIdForSlug('tv'), title: 'Series' });
		q.incrementRewatches(series);
		assert.equal(q.getEntry(series).rewatches, 1);
		assert.deepEqual(q.getEntry(series).rewatchDates, [today]);
		// A show: finished again with a new season dates it anew; a rewatch counts once, whichever way it ends, and leaves that day.
		const show = q.insertEntry({ categoryId: q.categoryIdForSlug('tv'), title: 'Show', status: 'watching', finishedOn: original });
		const says = () => (({ status, rewatches, finishedOn, rewatchDates }) => [status, rewatches, finishedOn, rewatchDates.length].join(' '))(q.getEntry(show));
		q.setTitleStatus(show, 'caught_up');
		assert.equal(says(), `caught_up 0 ${today} 0`);
		db.prepare('UPDATE entries SET finished_on = ? WHERE id = ?').run(original, show);
		let count = 0;
		for (const end of [
			() => q.setTitleStatus(show, 'caught_up'), () => q.setTitleStatus(show, 'completed', true), () => q.setEntryFields(show, { status: 'caught_up' }),
			() => q.setEntryFields(show, { status: 'completed' }), () => q.incrementRewatches(show), () => q.incrementRewatches(show, 'caught_up')
		]) {
			q.setTitleStatus(show, 'rewatching');
			end();
			const { status, rewatches, finishedOn, rewatchDates } = q.getEntry(show);
			assert.ok(['completed', 'caught_up'].includes(status));
			assert.deepEqual([rewatches, finishedOn, rewatchDates.length], [++count, original, count]);
		}
		assert.equal(q.getEntry(show).status, 'caught_up');
		q.setTitleStatus(show, 'rewatching');
		q.setEntryFields(show, { status: 'watching' });
		assert.equal(q.getEntry(show).rewatches, count, 'given up on: no rewatch');
		db.exec('ROLLBACK TO movie_dates; RELEASE movie_dates');
		console.log('PASS first watches, dated rewatches of movies and shows, manual corrections and legacy counts');
	}
	{
		const { waitForListing, noAnswerSince } = await get('server/noAnswer');
		const since = Date.now();
		await waitForListing('Fixture timeout', new Promise(() => {}), 5);
		assert.ok(noAnswerSince('Fixture timeout', since));
		await waitForListing('Fixture empty', Promise.resolve(), 1000);
		assert.ok(!noAnswerSince('Fixture empty', since));
		assert.deepEqual(await waitForListing('Fixture film', Promise.resolve(['file']), 1000), ['file']);
		assert.equal(await waitForListing('Fixture error', Promise.reject(new Error('offline')), 1000), undefined);
		assert.ok(noAnswerSince('Fixture error', since));
		const { keptList } = await get('server/sources/keptList');
		const absent = keptList({ name: 'Fixture index', key: 'fixture-index', maxAge: 1000,
			make: async () => { throw new Error('simulated outage'); }, load: value => value });
		assert.equal(await absent.within(1000), null);
		assert.ok(noAnswerSince('Fixture index', since));
		assert.ok(!q.getOrderCache('fixture-index'));
		const { anipmFiles, animesugeFiles, allanimeFiles } = await get('server/sources/index');
		// A stalled OVA query must not suppress a confirmed main season or save a partial placement.
		const series = { id: 991256, name: 'Late Extras', anime: true, seasons: [
			{ number: 1, name: 'Season 1', count: 2, airDate: '2023-09-29' }
		] };
		const savedFetch = globalThis.fetch;
		let finishExtras, bootRequests = 0;
		const extras = new Promise(resolve => { finishExtras = resolve; });
		try {
			globalThis.fetch = async input => {
				const url = new URL(input);
				if (url.pathname.endsWith('/991256')) {
					bootRequests++;
					return Response.json({ availability: { sub: true, dub: true }, settlarSelection: 'fixture', core: { episodes: [1, 2] } });
				}
				const query = url.searchParams.get('q');
				if (query === 'Late Extras OVA') await extras;
				return Response.json({ items: query === series.name ? [{ id: series.id, type: 'TV', title: query, year: 2023 }] : [] });
			};
			let timedOut = false;
			const badge = await anipmFiles(series, series.name, 1000, () => { timedOut = true; }, true);
			assert.equal(timedOut, false);
			assert.equal(badge.get('1-1').files.length, 2);
			const watch = await anipmFiles(series, series.name, 50, () => { timedOut = true; });
			assert.ok(timedOut);
			assert.equal(watch.get('1-2').files.length, 2);
			assert.equal(bootRequests, 1);
			assert.ok(!q.getOrderCache('anipm-placed-v9|991256'));
		} finally {
			finishExtras();
			await new Promise(resolve => setImmediate(resolve));
			globalThis.fetch = savedFetch;
		}
		const before = globalThis.fetch;
		const show = { id: 991231, name: 'Sample', anime: true, seasons: [] };
		let failed = true;
		let pending = 0;
		try {
			globalThis.fetch = async input => {
				const url = new URL(input);
				const query = url.searchParams.get('q');
				if (url.pathname === '/api/anime/search') {
					if (query === 'Sample Specials' && failed) return Response.json({ unexpected: true });
					if (query === 'A Standalone Extra') return Response.json({ items: [
						{ id: 103, type: 'Special', title: query, year: 2012 },
						{ id: 104, type: 'Special', title: query, year: 2018 }
					] });
					const items = [
						{ id: 100, type: 'OVA', title: 'Sample OVA' },
						{ id: 101, type: 'OAD', title: 'Unrelated Sample' }
					];
					if (query === 'Sample Specials') items.push({ id: 102, type: 'TV Special', title: 'Sample Bonus' });
					return Response.json({ items });
				}
				if (url.pathname.endsWith('/100')) return Response.json({
					availability: { dub: true }, core: { episodes: [1, 3] },
					anipmPackages: { episodes: { 3: { sub: true, dub: false } } }
				});
				if (/\/(102|103|104)$/.test(url.pathname)) return Response.json({ availability: { sub: true } });
				if (url.pathname === '/api/show/long/episodes') {
					const number = Number(url.searchParams.get('page'));
					return Response.json({
						pages: [...Array.from({ length: 12 }, (_, i) => ({ number: i + 1 })), 13, '14', { number: '15' }],
						result: [{ slug: `episode-${number}`, episode_number: number }]
					});
				}
				if (url.pathname === '/ajax/episode/list/106') return Response.json({
					result: Array.from({ length: 14 }, (_, i) => `<a data-num="${i + 1}" data-ids="id${i + 1}"></a>`).join('')
				});
				if (url.pathname === '/ajax/episode/list/105') return Response.json({
					result: '<a data-num="1" data-ids="one"></a><a data-ids="two" data-num="2"></a>'
				});
				if (url.pathname === '/ajax/server/list') {
					const audio = url.searchParams.get('servers') === 'one' ? 'dub' : 'sub';
					return Response.json({ result: `<div class="server-type" data-type="${audio}" data-link-id="video"></div>` });
				}
				throw new Error('Unexpected fixture URL ' + url.pathname);
			};
			const initial = await anipmFiles(show, show.name, 1000, () => pending++);
			assert.equal(pending, 1);
			assert.equal(initial.size, 2);
			assert.ok(!q.getOrderCache('anipm-placed-v9|991231'));
			failed = false;
			const retried = await anipmFiles(show, show.name, 1000);
			assert.deepEqual([...retried.values()].map(row => row.files.map(f => f.audio)), [['English'], ['Japanese'], ['Japanese']]);
			assert.equal(new Set([...retried.values()].map(row => row.specialKey)).size, 3);
			const spinOff = { ...show, id: 991233, name: 'Parent', seasons: [{ number: 0, count: 1 }] };
			q.saveOrderCache('tv-season3|991233|0', [
				{ episode: 1, name: 'A Standalone Extra', runtime: 24, airDate: '2012-08-01' }
			], Date.now());
			const standalone = await anipmFiles(spinOff, spinOff.name, 1000);
			assert.equal(standalone.size, 1);
			const special = [...standalone.values()][0];
			assert.equal(special.specialKey, '991233:0:1');
			assert.deepEqual(special.files.map(f => f.shareKey), ['anipm:settlar:103:1:sub']);
			q.saveOrderCache('animesuge-placed-v7|991231', [{ key: 'fixture', showId: 105, season: 0, label: 'Sample OVA' }], Date.now());
			const suge = await animesugeFiles(show, show.name, 1000);
			assert.deepEqual([...suge.values()].map(row => row.files.map(f => f.audio)), [['English'], ['Japanese']]);
			q.saveOrderCache('animesuge-placed-v7|991231', [{ key: 'long', showId: 106, season: 1, offset: 0 }], Date.now());
			const long = await animesugeFiles(show, show.name, 1000);
			assert.equal(long.size, 14);
			assert.equal(long.get('1-14').files.length, 1);
			assert.deepEqual(long.get('1-7').files.map(f => f.unverifiedAudio), [true, true]);
			const { kaaEpisodes } = await get('server/sources/kickassanime');
			assert.deepEqual((await kaaEpisodes('long')).map(ep => ep.number), Array.from({ length: 15 }, (_, i) => i + 1));
			q.saveOrderCache('allanime-placed-v4|991231', [{ key: 'sample', showId: 'sample', season: 1, offset: 0 }], Date.now());
			q.saveOrderCache('allanime-show2|sample', { sub: 2, dub: 1, subEpisodes: [1, 4], dubEpisodes: [4] }, Date.now());
			const sparse = await allanimeFiles(show, show.name, 1000);
			assert.deepEqual([...sparse.keys()], ['1-1', '1-4']);
			assert.equal(sparse.get('1-4').files.length, 2);
		} finally {
			globalThis.fetch = before;
		}
		console.log('Real anime placement, incomplete lookup retry, sparse numbering and per-episode audio passed.');
	}
	{
		// How the sites' answers are read: a wrong reading left every anime's list unfinished, or a whole site out (2026-12-15).
		const { noAnswerSince } = await get('server/noAnswer');
		const { animesugeListing } = await get('server/sources/animesuge');
		const { kaaEpisodes, searchKaa } = await get('server/sources/kickassanime');
		const { searchAllanime, allanimeStream, checkAllanime } = await get('server/sources/allanime');
		const before = globalThis.fetch;
		const asked = [];
		try {
			globalThis.fetch = async (input) => {
				const url = new URL(input);
				asked.push(url.hostname + url.pathname);
				if (url.pathname === '/ajax/episode/list/300') return Response.json({ result:
					'<a href="#" title="18" data-num="18" data-mal="21" data-slug="1" data-sub="1" data-dub="0" data-ids="a">1</a>' +
					'<a href="#" title="Full" data-num="Full" data-mal="21" data-slug="2" data-sub="1" data-dub="1" data-ids="b">2</a>' });
				if (url.pathname === '/api/show/fixture/episodes') return Response.json({ current_page: 1, pages: [] });
				if (url.pathname === '/api/fsearch') return Response.json({ maxPage: 1, result: [
					{ slug: 'there', title: 'There', type: 'tv', year: 2020, locales: ['ja-JP'] }, { slug: 'named-only', title: 'Named only', type: 'tv', year: 2020, locales: [] }] });
				if (url.hostname === 'api.allanime.day') return Response.json({ data: { shows: { edges: [{ _id: 'x', name: 'Fixture', type: 'TV', malId: '48583',
					availableEpisodesDetail: { sub: ['2', '1'], dub: [] }, airedStart: { year: 2022, month: 0, date: 9 } }] } } });
				throw new Error('Unexpected fixture URL ' + url);
			};
			const since = Date.now();
			const { mal, episodes } = await animesugeListing(300);
			assert.equal(mal, 21);
			assert.deepEqual([...episodes], [[1, { ids: 'a', sub: true, dub: false }], [2, { ids: 'b', sub: true, dub: true }]]);
			assert.deepEqual(await kaaEpisodes('fixture', 'en-US'), []);
			assert.ok(!noAnswerSince('KickAssAnime', since) && !noAnswerSince('AnimeSuge', since));
			assert.deepEqual((await searchKaa('fixture')).map((e) => e.slug), ['there']);
			const [titleResults, watchResults] = await Promise.all([searchAllanime('fixture'), searchAllanime('Fixture')]);
			assert.equal(titleResults, watchResults);
			const [found] = titleResults;
			assert.deepEqual([found.start, found.mal, found.subEpisodes, found.sub, found.dub], ['2022-01-09', 48583, [2, 1], 2, 0]);
			assert.equal(asked.filter((url) => url.startsWith('api.allanime.day')).length, 1);
			let windows = 0;
			globalThis.verificationWindow = () => {
				windows++;
				return { solved: false };
			};
			// Refused either way, the episode's own page is asked in a hidden window before giving up (Patch 104).
			const pages = [];
			globalThis.find = (page) => { pages.push(page); return { error: 'not in Electron' }; };
			for (const message of ['NEED_CAPTCHA', 'AA_CRYPTO_MISSING']) {
				globalThis.fetch = async () => Response.json({ errors: [{ message }] });
				const blocked = await allanimeStream('allanime:fixture:1:sub');
				assert.equal(blocked.url, '');
				assert.match(blocked.why, /AA_CRYPTO_MISSING/);
			}
			assert.deepEqual(pages, Array(2).fill('https://mkissa.to/anime/fixture/p-1-sub'));
			const settings = globalThis.fixtureSettings;
			try {
				globalThis.fixtureSettings = { autoSolve: '0' };
				const manual = 'allanime:fixture:2:sub';
				assert.equal(await checkAllanime([{ shareKey: manual }]), 'Cloudflare check failed');
				globalThis.fetch = async () => Response.json({ errors: [{ message: 'NEED_CAPTCHA' }] });
				assert.equal(await checkAllanime([{ shareKey: manual }]), 'verification required');
				assert.equal(windows, 0);
				assert.equal((await allanimeStream(manual)).url, '');
				assert.equal(windows, 1);
			} finally {
				globalThis.fixtureSettings = settings;
				delete globalThis.verificationWindow;
				delete globalThis.find;
			}
			const mp4 = 'https://fixture.invalid/episode.mp4';
			const opening = new Uint8Array(512);
			globalThis.fetch = async url => String(url) === mp4 ? new Response(opening) : Response.json({
				data: { episode: { sourceUrls: [{ sourceUrl: mp4, sourceName: 'Fixture' }] } }
			});
			const files = [{ shareKey: 'allanime:fixture:3:sub' }];
			assert.equal(await checkAllanime(files), 'video unavailable');
			opening.set(Buffer.from('ftyp'), 4);
			assert.equal(await checkAllanime(files), 'yes');
			const broken = 'https://fixture.invalid/unavailable.mp4';
			let failures = 0;
			globalThis.fetch = async url => {
				if (String(url) === mp4) return new Response(opening);
				if (String(url) === broken) {
					failures++;
					return new Response('<html>Unavailable</html>'.padEnd(512));
				}
				const sourceUrls = [broken, broken, mp4].map(sourceUrl => ({ sourceUrl, sourceName: 'Fixture' }));
				return Response.json({ data: { episode: { sourceUrls } } });
			};
			assert.equal((await allanimeStream('allanime:fixture:4:sub')).url, mp4);
			assert.equal(failures, 1);
			globalThis.fetch = async () => Response.json({ data: { episode: { sourceUrls: [] } } });
			assert.equal((await allanimeStream('allanime:fixture:1:sub')).why, 'AllAnime has nothing for this right now');
		} finally { globalThis.fetch = before; }
		console.log('AnimeSuge, KickAssAnime and AllAnime answers are read as they come now.');
	}
	{
		const { arrangeSpecials, filmCopiesOfShow } = await get('server/sources/specials');
		const keep = (key, value) => q.saveOrderCache(key, value, Date.now());
		const series = (name, start, votes) => ({ name, original: '', key: 'fixture saga', start, votes });
		keep('series-named2|fixture saga', [series('fixture saga', '1993-01-01', 90), series('fixture saga', '2012-10-06', 1700), series('fixture saga next', '2020-01-01', 50)]);
		keep('show-films4|990001', [
			{ id: 71, title: 'Fixture Saga: Winter Tale', year: 2014, date: '2014-12-01' },
			{ id: 72, title: 'Fixture Saga: Bonus Stage', year: 2019, date: '2019-03-14' }]);
		keep('show-backdrops|990001', ['https://image.tmdb.org/t/p/w300/a.jpg']);
		const special = (episode, name, airDate, runtime = 24) => ({ episode, name, airDate, runtime, still: `still-${episode}`, overview: null });
		keep('tv-season3|990001|0', [
			special(1, 'First Notebook', '2013-12-09'), special(2, 'Sudden Guest', '2014-04-09'), special(3, 'Distress', '2014-08-08'),
			special(4, 'No Regrets (1)', '2014-12-09'), special(5, 'No Regrets (2)', '2015-04-09'),
			special(6, 'Red Stream', '2019-04-25', 50), special(7, 'Watch Out', '2019-04-25', 50)]);
		keep('tv-season3|990001|1', [special(1, 'Start', '2012-10-06'), special(2, 'Goes on', '2026-07-25'), special(3, 'Ends', '2026-08-01')]);
		const facts = (mal, english, episodes, start, end, more = {}) => keep(`anime-release|mal:${mal}`, {
			mal, anilist: mal, english, romaji: '', names: [english], film: false, season: false, episodes, minutes: 25, start, end, year: Number(start.slice(0, 4)), picture: null, ...more });
		facts(11, 'Fixture Saga OVA', 3, '2013-12-09', '2014-08-08');
		facts(12, 'Fixture Saga: No Regrets', 2, '2014-12-09', '2015-04-09');
		facts(13, 'Fixture Saga', 7, '2000-05-25', '2002-10-25');
		facts(14, 'Fixture Saga: Winter Tale', 1, '2014-12-01', '2014-12-01', { film: true, minutes: 100 });
		facts(15, 'Fixture Saga 3 -BONUS STAGE-', 2, '2019-03-14', '2019-03-14', { minutes: 50 });
		facts(16, 'Fixture Saga: The Last War', 2, '2026-07-25', '2026-08-01', { season: true });
		facts(17, 'Fixture Saga: Side Stories', 2, '2017-01-01', '2017-06-01', { minutes: 9 });
		const site = (source, releases) => {
			const list = new Map();
			releases.forEach(([mal, name, parts, more = {}], i) => {
				const release = { mal, names: [name], year: null, film: false, count: 0, ...more };
				for (const part of parts) list.set(`0-${source}${i}:${part}`, { files: [{ fid: -1, source, shareKey: `${source}:${name}:${part}` }], specialKey: `${source}:${name}:${part}`, release, part });
			});
			return list;
		};
		const show = { id: 990001, name: 'Fixture Saga', anime: true, seasons: [{ number: 0, name: 'Specials', count: 7, airDate: null }, { number: 1, name: 'Season 1', count: 3, airDate: '2012-10-06' }] };
		const rows = await arrangeSpecials(show, [
			site('A', [[11, 'Fixture Saga OAD', [1, 2, 3]], [12, 'Gaiden', [1, 2]], [13, 'Old OVA', [1, 2, 3, 4, 5, 6, 7]], [14, 'Winter', [1], { film: true }], [15, 'Bonus', [1, 2]], [16, 'Last War', [1, 2]]]),
			site('B', [[11, 'Fixture Saga OVA', [1, 2, 3, 4, 5]], [undefined, 'Fixture Saga: No Regrets', [1, 2], { year: 2014 }], [17, 'Extras', [1, 2]], [undefined, 'Fixture Saga Next Special', [1], { year: 2020 }]])
		], new Map(), [{ season: 1, dates: new Map([[1, '2012-10-06'], [2, '2026-07-25'], [3, '2026-08-01']]) }]);
		const told = rows.sort((a, b) => a.season - b.season || a.episode - b.episode).map((r) => [r.season, r.episode, r.name, r.files.map((f) => f.source).join('')]);
		assert.deepEqual(told, [
			[0, 1, 'First Notebook', 'AB'], [0, 2, 'Sudden Guest', 'AB'], [0, 3, 'Distress', 'AB'],
			// B has these two as episodes 4 and 5 of its OVA, and by themselves with no number to go by.
			[0, 4, 'No Regrets (1)', 'ABB'], [0, 5, 'No Regrets (2)', 'ABB'],
			[0, 6, 'Red Stream', 'A'], [0, 7, 'Watch Out', 'A'],
			[0, 8, 'Side Stories · Episode 1', 'B'], [0, 9, 'Side Stories · Episode 2', 'B'],
			// A season filed with the specials.
			[1, 2, undefined, 'A'], [1, 3, undefined, 'A']
		]);
		assert.deepEqual(rows.filter((r) => r.film).map((r) => [r.episode, r.film]), [[6, 72], [7, 72]]);
		assert.deepEqual(filmCopiesOfShow(71).map((f) => f.shareKey), ['A:Winter:1']);
		assert.ok(rows.filter((r) => r.season === 0).every((r) => r.still));
		console.log('Specials: one row each under TMDB numbers; films, seasons, spin-offs and an older series of the name go where they belong.');
	}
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
	const row = { kind: 'film', title: 'Fixture remake', year: '1984', season: 0, episode: 0, episodeName: null, poster: null, source: 'fixture', shareKey: null, fid: null, replayId: null, replayVersion: null, height: 0, audio: '', hasSubtitles: false, captions: '', estimate: 0 };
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
		const { selectedTmdbId } = await get('watchType');
		assert.equal(selectedTmdbId('movie', 'movie:378064'), 378064);
		assert.equal(selectedTmdbId('movie', 'tv:378064'), 0);
		assert.equal(selectedTmdbId('tv', '34708'), 34708);
		const { fromLibrary, fromLibraryCard, playHref } = await get('tv/tiles');
		const special = new URL(playHref('Genshiken', 'tv', 2004, 0, 3, false, 'tv:34708'), 'https://fixture.invalid');
		assert.equal(special.searchParams.get('resume_s'), '0');
		assert.equal(special.searchParams.get('resume_e'), '3');
		assert.equal(special.searchParams.get('tmdb'), 'tv:34708');
		assert.ok(!playHref('Genshiken', 'tv', 2004).includes('resume_s'));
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
		// An old row without a release or a TMDB number keeps its place when this very release (by its TMDB number) is opened.
		const legacyPlain = 'Undated same name fixture';
		q.saveWatchProgress(legacyPlain, 'movie', 0, 0, 140, 600, '', 0, '', '', '', 0, 1, false, 77, '');
		assert.equal(q.progressIdentityForRelease(legacyPlain, 'movie', '2016'), undefined, 'no release known: not taken by name alone');
		assert.equal(q.progressIdentityForRelease(legacyPlain, 'movie', '2016', 77).title, legacyPlain, 'the same TMDB number recovers it');
		assert.equal(q.progressIdentityForRelease(legacyPlain, 'movie', '2016', 88), undefined, 'another remake does not');
		assert.equal(q.leftAt('movie', [legacyPlain], 2016, true, 77)?.currentTime, 140, 'the title page resumes it');
		assert.equal(q.leftAt('movie', [legacyPlain], 2016, true, 88), null, 'and another remake starts fresh');
		q.deleteTitleProgress(legacyPlain, 'movie');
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
	const collision = { id: 1, title: 'Alice & Steve', info: '2026', type: 'tv' };
	assert.equal(bestMatch([collision], 'Alice', 'tv', '2026', true), null);
	assert.equal(seriesHit([{ id: 1, name: collision.title, first_air_date: '2026-01-01' }], 'Alice', '2026'), null);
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
		q.saveOrderCache('tmdb-show5|cold fixture|2016', {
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
				case 'AniPM': return new Map([
					['1-1', { files: files(-2) }],
					['0-1', { files: files(-21), specialKey: 'ova', tmdbEpisode: 1 }],
					['0-2', { files: files(-22), specialKey: 'short', tmdbEpisode: 2 }]
				]);
				case 'xumo': await wait(key, 100); return new Map([['1-1', files(-3)], ['1-2', files(-7)]]);
				case 'KickAssAnime': await wait(key, 210); return new Map([['1-1', { files: files(-4) }]]);
				case 'hianime-identity': return identity ??= wait(key, 80);
				case 'HiAnime':
					assert.equal(episodes.find(ep => ep.season === 2 && ep.episode === 1)?.overall, 3);
					await (identity ??= wait('hianime-identity', 80));
					await wait(key, 110);
					return new Map([['1-1', files(-5)]]);
				case 'AniDream': return new Map([
					['1-1', { files: files(-6) }],
					['0-1', { files: files(-23), specialKey: 'short' }],
					['0-2', { files: files(-24), specialKey: 'bonus' }]
				]);
				default: return new Map();
			}
		};
		globalThis.publisherTmdb = async endpoint => {
			assert.match(endpoint, /^\/tv\/999998\/season\/[12]$/);
			await wait('air-dates', 40);
			return {episodes:[{episode_number:1, air_date:'2020-01-01'}]};
		};
		try {
			const { combineEpisodes } = await import(source('server/combinedEpisodes') + '?real');
			globalThis.episodeLookup = async key => {
				if (key === 'AnimeSuge') throw new Error('fixture outage');
				if (key === 'AniPM') return new Map([
					['1-2', { files: [{ source: key, fid: -19, quality: 'HD' }] }],
					['2-1', { files: [{ source: key, fid: -19, quality: 'HD' }] }]
				]);
				return new Map();
			};
			const show = { id: 991232, name: 'Anime alone', anime: true, seasons: [{ number: 1, count: 3 }, { number: 2, count: 1 }] };
			const dated = show.seasons.map(s => [s, new Map([[1, '2999-01-01']])]);
			const discovery = Promise.resolve({
				show, lists: [new Map(), dated, Array.from({ length: 8 }, () => new Map())],
				pendingListings: new Set(['Plex']), kickass: new Map(), kickassPending: () => false, partial: () => false
			});
			const onlyAnime = await combineEpisodes({ seasons: [], episodes: [], qualities: [] }, show.name, 0, '2016', undefined, discovery);
			assert.ok(onlyAnime.partial);
			assert.deepEqual(onlyAnime.pendingSources, ['Plex', 'AnimeSuge']);
			assert.equal(onlyAnime.episodes.find(e => e.season === 1 && e.episode === 2)?.files[0]?.source, 'AniPM');
			assert.ok(!onlyAnime.episodes.some(e => e.season === 2));
			globalThis.episodeLookup = episodeLookup;
			const baseline = performance.now();
			await episodeLookup('Febbox');
			await Promise.all([episodeLookup('AniPM'), episodeLookup('xumo'), globalThis.publisherTmdb('/tv/999998/season/1')]);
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
			assert.deepEqual(list.episodes[0].files.filter(f => f.fid).map(f => f.fid), [42,-3,-5,-4,-2,-6]);
			const specials = list.episodes.filter(ep => ep.season === 0);
			assert.deepEqual(specials.map(ep => [ep.episode, ...ep.files.map(f => f.fid)]), [[1,-21], [2,-22,-23], [3,-24]]);
			assert.equal(list.episodes[0].airDate, '2020-01-01');
			assert.match(response.headers.get('server-timing'), /febbox-list;dur=.*kickassanime-list;dur=.*hianime-identity;dur=.*hianime-list;dur=/);
			console.log(`Cold resolve fixture: ${sequentialMs.toFixed(0)} ms serial-stage control → ${parallelMs.toFixed(0)} ms through /resolve; numbering and source order unchanged.`);
			await wait('baseline-stream', 30);
			const baselineURL = performance.now() - started;

			const resumeRequest = (name, fid, share) => {
				q.saveOrderCache(`tmdb-show5|${name.toLowerCase()}|2016`, {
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

				/*
				 * The player opened from cold: Showbox's copies at once, while the other sources are still asked. Not where
				 * another copy may be the one to play: the show left on another source or on a weak copy of Showbox's, a
				 * Catalog in another language, nobody signed in to Febbox, or a copy picked by hand elsewhere (whole=1).
				 */
				const watched = [1, 1, 1199, 1200], halfway = [1, 1, 300, 1200], next = [2, 1, 0, 0];
				const openings = [
					{ name:'Opened New', early:true },
					{ name:'Opened New in Spanish', catalogIn:'es' },
					{ name:'Opened New Signed Out', token:'' },
					{ name:'Opened With a Pick Elsewhere', whole:true },
					{ name:'Opened After Showbox', left:[watched, 'fixture-share', 42], early:true },
					{ name:'Opened After a Weak Copy', left:[watched, 'fixture-share', 42], mbps:1.9 },
					{ name:'Opened After a Good Copy', left:[watched, 'fixture-share', 42], mbps:3.4, early:true },
					{ name:'Opened Halfway on a Weak Copy', left:[halfway, 'fixture-share', 42], mbps:1.9, early:true },
					{ name:'Opened With the Next Noted', left:[next, 'fixture-share', 43], mbps:1.9, early:true },
					{ name:'Opened With the Next Noted Elsewhere', left:[next, 'animesuge:fixture:2-1:sub', -21] },
					{ name:'Opened After Another Source', left:[watched, 'animesuge:fixture:1-1:sub', -21] },
					{ name:'Another Episode After a Weak Copy', left:[halfway, 'fixture-share', 42], mbps:1.9, asked:[2, 1] }
				];
				for (const { name, early = false, catalogIn, token = 'fixture-only', whole, left, mbps, asked } of openings) {
					const url = resumeRequest(name, 0, '');
					q.deleteWatchProgress(name, 'tv', 1, 1);
					for (const given of ['resume_s', 'resume_e', 'resume_fast', 'warm']) url.searchParams.delete(given);
					url.searchParams.set('playing', '1');
					if (whole) url.searchParams.set('whole', '1');
					if (asked) { url.searchParams.set('resume_s', String(asked[0])); url.searchParams.set('resume_e', String(asked[1])); }
					if (left) q.saveWatchProgress(name, 'tv', ...left[0], '', 0, '', '', left[1], left[2], 1, false, 999998, '2016');
					globalThis.catalogIn = catalogIn;
					globalThis.fixtureSettings = { ...previousSettings, febboxToken: token };
					globalThis.sharpness = mbps ? { 'fid:42': { mbps }, 'fid:43': { mbps } } : undefined;
					events.length = 0;
					const answer = await (await GET({ url })).json();
					assert.equal(answer.episodes.partial === true, early, name);
					assert.equal(events.includes('HiAnime:end'), !early, name);
					assert.equal(answer.lastCopy?.shareKey ?? '', left?.[1] ?? '', name);
					if (early) {
						assert.deepEqual(answer.episodes.episodes.map(ep => ep.files.map(f => f.fid)), [[42], [43]], name);
						// (The rest is still being looked up: waited for, so the next one starts from nothing.)
						url.searchParams.set('resume_finish', '1');
						assert.deepEqual((await (await GET({ url })).json()).episodes, list, name);
					} else assert.deepEqual(answer.episodes, list, name);
					q.deleteTitleProgress(name, 'tv');
				}
				console.log(`Opened from cold, ${openings.length} ways: Showbox’s copies come first only where one of them is the copy to play.`);

				/*
				 * The episode it opens on (`startAt`): the one asked for, else where it was left, the next one that plays after one
				 * that was finished, where the library says it is (`upTo`), or the start. The show has S1E1, S1E2, S2E1 and three
				 * specials that play.
				 */
				globalThis.fixtureSettings = { ...previousSettings, febboxToken: 'fixture-only' };
				const seen = [1199, 1200], half = [300, 1200], upNext = [0, 0];
				const starts = [
					{ name:'Never Played', at:[1, 1] },
					{ name:'Left Halfway', left:[[2, 1, half]], at:[2, 1] },
					{ name:'Another Asked For', left:[[2, 1, half]], asked:[1, 1], at:[1, 1] },
					{ name:'Finished With a Next', left:[[1, 1, seen]], at:[1, 2] },
					{ name:'Finished a Season', left:[[1, 2, seen]], at:[2, 1] },
					{ name:'Finished With the Next Noted', left:[[1, 1, seen], [2, 1, upNext]], at:[2, 1] },
					{ name:'Finished the Last', left:[[2, 1, seen]], status:'watching', at:[2, 1] },
					{ name:'Finished and Completed', left:[[2, 1, seen]], status:'completed', at:[1, 1] },
					{ name:'Finished a Special', left:[[1, 1, half], [0, 3, seen]], at:[1, 1] },
					{ name:'Finished Only a Special', left:[[0, 3, seen]], at:[1, 1] },
					{ name:'A Special Halfway', left:[[1, 1, seen], [0, 2, half]], at:[0, 2] },
					{ name:'Watched Again', left:[[1, 1, seen], [2, 1, seen], [1, 1, half]], status:'completed', at:[1, 1] },
					{ name:'Watched Again With the Next Noted', left:[[1, 1, seen], [2, 1, seen], [1, 1, seen], [2, 1, upNext]], status:'rewatching', at:[2, 1] },
					{ name:'Up To in the Library', upTo:[2, 1], status:'paused', at:[2, 1] },
					{ name:'Up To the First', upTo:[1, 1], status:'planned', at:[1, 1] },
					{ name:'Up To One That Isnt There', upTo:[7, 3], status:'watching', at:[1, 1] },
					{ name:'Completed With a Season Since', upTo:[1, 2], status:'completed', at:[2, 1] },
					{ name:'Completed to the Last', upTo:[2, 1], status:'completed', at:[1, 1] },
					{ name:'Caught Up in the Library', upTo:[2, 1], status:'caught_up', at:[2, 1] },
					{ name:'Played Since', left:[[1, 2, half]], upTo:[2, 1], status:'watching', at:[1, 2] }
				];
				for (const { name, left = [], asked, status, upTo = [null, null], at } of starts) {
					const url = resumeRequest(name, 0, '');
					q.deleteTitleProgress(name, 'tv');
					for (const given of ['resume_s', 'resume_e', 'resume_fast', 'warm']) url.searchParams.delete(given);
					url.searchParams.set('playing', '1');
					url.searchParams.set('whole', '1');
					if (asked) { url.searchParams.set('resume_s', String(asked[0])); url.searchParams.set('resume_e', String(asked[1])); }
					for (const [season, episode, [place, length]] of left) {
						// (Each a while after the one before; "up next" in the same second.)
						if (length) db.prepare("UPDATE watch_progress SET updated_at = datetime(updated_at, '-10 minutes') WHERE title = ?").run(name);
						q.saveWatchProgress(name, 'tv', season, episode, place, length, '', 0, '', '', '', 0, 1, false, 999998, '2016');
					}
					if (status) db.prepare('INSERT INTO entries(category_id,title,year,status,source,source_id,last_season,last_episode,created_at,updated_at) VALUES ((SELECT id FROM categories LIMIT 1),?,2016,?,?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)').run(name, status, 'tmdb', 'tv:999998', ...upTo);
					const { startAt } = await (await GET({ url })).json();
					assert.deepEqual([startAt.season, startAt.episode], at, name);
					q.deleteTitleProgress(name, 'tv');
					db.prepare('DELETE FROM entries WHERE title = ?').run(name);
				}
				console.log(`Opened ${starts.length} ways: on the episode asked for, where the show was left or the library says it is, the next one, or the first.`);

				// "Up next" gives an episode the copy it will play on. One left halfway keeps its own: its subtitles are timed for that.
				q.saveWatchProgress('Kept Copy Fixture', 'tv', 1, 1, 0, 0, '', 0, '', '', 'fixture-share', 42);
				assert.equal(q.getWatchProgress('Kept Copy Fixture', 'tv', 1, 1).fid, 42);
				q.saveWatchProgress('Kept Copy Fixture', 'tv', 1, 1, 300, 1200, '', 1.5, '', '', 'fixture-share', 43);
				q.saveWatchProgress('Kept Copy Fixture', 'tv', 1, 1, 0, 0, '', 0, '', '', 'animesuge:fixture:1-1:sub', -21);
				const keptCopy = q.getWatchProgress('Kept Copy Fixture', 'tv', 1, 1);
				assert.deepEqual([keptCopy.currentTime, keptCopy.fid, keptCopy.shareKey, keptCopy.subDelay], [300, 43, 'fixture-share', 1.5]);
				q.deleteTitleProgress('Kept Copy Fixture', 'tv');
			} finally {
				delete globalThis.catalogIn;
				delete globalThis.sharpness;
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
	const { publisherMatches, officialMovies, officialFile, works, placeEpisode } = await get('server/sources/official');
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
	globalThis.publisherTmdb = path => path === '/movie/795530' ? languageLessons : { results: [{ ...languageLessons, id: 900795530 }] };
	assert.deepEqual(await officialMovies(languageLessons.title, '2021', 900795530), []);
	globalThis.publisherTmdb = path => path === '/movie/795530' ? languageLessons : { results: [languageLessons] };
	assert.ok((await officialMovies(languageLessons.title, '2021', languageLessons.id)).some(w => w.shareKey === 'channel:NVKlJ1KqGBU'));
	globalThis.publisherTmdb = p => p === '/search/tv'
		? { results: [{ id: 43020, name: 'Continuum', first_air_date: '2012-05-27' }] }
		: p === '/tv/43020'
			? { id: 43020, name: 'Continuum', first_air_date: '2012-05-27', seasons: [{ season_number: 1 }, { season_number: 2 }] }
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
	const partialShow={id:8,name:'Alphablocks',seasons:[{number:1,count:2,airDate:'2010-01-01'}]};
	const beforePlaying=await channelFiles(partialShow,100);
	assert.equal(beforePlaying.get('1-2')?.[0].shareKey,'channel:'+alphabet.videoId);
	assert.equal(beforePlaying.has('1-1'),false);
	globalThis.series=async()=>partialShow;
	availabilityNow('Alphablocks','tv','2010',8);await new Promise(setImmediate);
	const badges=availabilityNow('Alphablocks','tv','2010',8).sources.filter(s=>s.name.startsWith('YouTube'));
	assert.deepEqual(badges,[{name:'YouTube',state:'listed',tmdb:'tv:8'}]);
	const { GET: status } = await import('../../src/routes/api/watch/available/+server.ts');
	const statusOn = async (ua, tmdb = 'tv:8') => (await status({url:new URL('http://fixture.invalid/?now=1&title=Alphablocks&type=tv&year=2010&tmdb='+tmdb),request:new Request('http://fixture.invalid',{headers:{'user-agent':ua}})})).json();
	assert.equal((await statusOn('Electron/40')).available,true);
	// A phone or a browser opens it in YouTube; a TV has no YouTube to open.
	for (const ua of ['iPhone','Mozilla/5.0 (Linux; Android 15) Chrome/140','Mozilla/5.0 (Windows NT 10.0) Firefox/140']) assert.equal((await statusOn(ua)).available,true);
	assert.notEqual((await statusOn('CatalogTV/1')).available,true);
	// Same title and year, different ID. Let the second lookup finish independently.
	availabilityNow('Alphablocks', 'tv', '2010', 9);
	await new Promise(setImmediate);
	assert.ok(!(await statusOn('Electron/40','tv:9')).sources.some(s=>s.name==='YouTube'));
	assert.equal((await statusOn('Electron/40', 'tv:8')).available, true);
	globalThis.series = async () => ({ ...partialShow, id: 34708, name: 'Genshiken', anime: true });
	const { INVENTORY_SOURCES, inventoryCheck } = await get('server/availability');
	assert.ok(INVENTORY_SOURCES.includes('Fanyme'));
	assert.ok(INVENTORY_SOURCES.includes('Animegg'));
	assert.equal(await inventoryCheck('Animegg', 'tv', 34708, 'Genshiken', '2004', true), 'yes');
	assert.equal(await inventoryCheck('Animegg', 'movie', 34708, 'Genshiken', '2004', true), 'no');
	assert.equal(await inventoryCheck('Animegg', 'tv', 34708, 'Genshiken', '2004', false), 'skip');
	assert.equal(await inventoryCheck('Fanyme', 'tv', 34708, 'Genshiken', '2004', true), 'yes');
	assert.equal(await inventoryCheck('Fanyme', 'movie', 34708, 'Genshiken', '2004', false), 'skip');
	const { ALL_SOURCES } = await get('sourceList');
	assert.equal(ALL_SOURCES.find(s => s.name === 'Fanyme')?.domain, 'fanyme.net');
	availabilityNow('Genshiken', 'tv', '2004', 34708);
	await new Promise(setImmediate);
	const specialsStatus = async (agent, id = 34708) => {
		const url = new URL(`http://fixture.invalid/?now=1&title=Genshiken&type=tv&year=2004&tmdb=tv:${id}`);
		const request = new Request(url, { headers: { 'user-agent': agent } });
		return (await status({ url, request })).json();
	};
	// Both play in Catalog's own player, so on every device.
	for (const agent of ['Electron/40', 'Android', 'iPhone', 'CatalogTV/1.14 (Fire TV)', 'CatalogTV/1.1.6 (Roku)']) {
		const answer = await specialsStatus(agent);
		assert.equal(answer.available, true);
		for (const name of ['Fanyme', 'Animegg']) assert.equal(answer.sources.find(s => s.name === name)?.state, 'yes');
	}
	availabilityNow('Genshiken', 'tv', '2004', 8);
	await new Promise(setImmediate);
	assert.ok(!(await specialsStatus('Android', 8)).sources.some(s => s.name === 'Fanyme'));
	assert.equal((await specialsStatus('Android')).sources.find(s => s.name === 'Fanyme')?.state, 'yes');
	globalThis.episodeLookup = key => key === 'Fanyme' ? new Map([['1-2', { files: [{ source: key, shareKey: 'fanyme:listed:last-provider:ep-02' }] }]]) : new Map();
	try {
		// The availability fixture delegates tmdbShow to real metadata during lookup.
		q.saveOrderCache('tmdb-show-id2|991234', { id: 991234, name: 'Last Provider', anime: true,
			seasons: [{ number: 1, count: 2, airDate: '2005-01-01' }] }, Date.now());
		availabilityNow('Last Provider', 'tv', '2005', 991234);
		await new Promise(setImmediate);
		const answer = availabilityNow('Last Provider', 'tv', '2005', 991234);
		const only = answer.sources.find(s => s.name === 'Fanyme');
		assert.equal(only?.state, 'yes');
		assert.equal(only?.pilotListed, false);
		assert.equal(answer.available, true);
		assert.deepEqual(answer.sources.filter(s => s.state === 'yes').map(s => s.name), ['Fanyme']);
		const url = new URL('http://fixture.invalid/?now=1&title=Last+Provider&type=tv&year=2005&tmdb=tv:991234');
		for (const agent of ['Electron/40', 'Android', 'CatalogTV/1.14 (Fire TV)']) {
			const request = new Request(url, { headers: { 'user-agent': agent } });
			const deviceAnswer = await (await status({ url, request })).json();
			assert.equal(deviceAnswer.available, true);
			assert.equal(deviceAnswer.sources.find(s => s.name === 'Fanyme').state, 'yes');
		}
	} finally {
		delete globalThis.episodeLookup;
		globalThis.series = async () => partialShow;
	}
	const {compile}=await import('svelte/compiler');
	const {render}=await import('svelte/server');
	const js=compile(readFileSync(new URL('SourceChecks.svelte',lib),'utf8'),{filename:'SourceChecks.svelte',generate:'server'}).js.code.replace(/from ['"]svelte\/internal\/server['"]/g,`from '${import.meta.resolve('svelte/internal/server')}'`).replace(/from ['"]\.\/sourceList['"]/g,`from '${source('sourceList')}'`).replace(/from ['"]\.\/watchCheck['"]/g,`from '${source('watchCheck')}'`).replace(/import (\w+)(?:,\s*\{([^}]*)\})?\s*from\s*['"](?:\.|\$lib)\/\w+\.svelte['"];?/g, (_, name, more = '') => [name, ...more.split(',').map(n => n.trim()).filter(Boolean)].map(n => `const ${n}=()=>null;`).join(''));
	const {default:Chips}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
	{
		const sources = [{ name: 'HydraHD', state: 'unanswered', reason: 'playlist unavailable', alfaMaintenance: true }];
		const { body } = render(Chips, { props: { sources, title: 'Frieren', series: true, season: 1, episode: 1 } });
		assert.match(body, /HydraHD<\/span> · no video, its server is under maintenance/);
	}
	for (const [state, reason, label] of [
		['refused', undefined, 'blocked'], ['refused', 'rate limited', 'rate limited'],
		['unanswered', 'timeout', 'timed out'], ['unanswered', 'load failed', 'load failed'],
		['unanswered', 'host timed out (522)', 'timed out']
	]) {
		const sources = [{ name: 'Rive', tmdb: 'tv:209867', state, reason }];
		const { body } = render(Chips, { props: { sources, title: 'Frieren', series: true, season: 1, episode: 1 } });
		assert.ok(body.includes(`Rive</span> · ${label}`));
		assert.doesNotMatch(body, /✓|Solving automatically/);
		const link = new URL(body.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&'), 'http://fixture.invalid');
		assert.equal(link.pathname, '/api/sources/open');
		assert.equal(link.searchParams.get('tmdb'), 'tv:209867');
		assert.equal(link.searchParams.get('episode'), '1');
	}
	const {body}=render(Chips,{props:{sources:[...badges,{name:'Showbox',state:'yes'}],series:true}});
	assert.equal((body.match(/<li /g)||[]).length,2);
	assert.match(body,/YouTube</);assert.doesNotMatch(body,/<details|<summary|<a\s|Check and play|matched episodes/i);

	q.saveOrderCache('yt-listing-v1|'+alphabet.videoId,'unavailable',Date.now());
	assert.equal((await channelFiles(partialShow,100)).has('1-2'),false);
	q.saveOrderCache('yt-listing-v1|'+alphabet.videoId,'listed',Date.now());
	assert.equal(placeEpisode(alphabet,[1,2].map(episode=>({season:1,episode,name:'A-Z'}))),undefined);
	assert.equal(placeEpisode({...alphabet,episodeTitle:'Another name'},[{season:1,episode:2,name:'A-Z'}]),undefined);
	assert.deepEqual(await publisherMatches('Alphablocks',2010,'tv','tv:9'),[]);
	const { channelReplay, channelReplayFeed } = await get('server/sources/publisherReplays');
	const { isPublisherReplay } = await get('server/sources/replayRules');
	const { mergeReplayFeed } = await get('server/sources/replayFeed');
	const match = works.find((w) => w.videoId === 'G3zxz-ewBxc');
	assert.ok(isPublisherReplay(match));
	assert.ok(!isPublisherReplay({ ...match, uploadTitle: 'Full match highlights' }));
	assert.ok(!isPublisherReplay({ ...match, title: 'Date unresolved' }));
	const channels = (filters) => mergeReplayFeed([], channelReplayFeed(), filters).items;
	assert.ok(channels({ sport: 'soccer', q: 'Netherlands Japan' }).some((item) => item.id === match.videoId));
	assert.equal(channels({ sport: 'tennis', q: 'Netherlands Japan' }).length, 0);
	const replay = channelReplay(match.videoId);
	assert.deepEqual([replay.id, replay.sport, replay.league, replay.upload], ['channel:' + match.videoId, 'soccer', match.channel, match.uploadTitle]);
	assert.equal(channelReplay(alphabet.videoId), null); // an episode, not a replay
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
		globalThis.officialSeconds = 12;
		for(const [file,video] of [[film.files[0],id],[tvFiles[0],alphabet.videoId]]) {
			assert.equal(file.shareKey,'channel:'+video);
			assert.equal((await channelStream(file.shareKey)).url,`/api/youtube/hls/${video}/main.m3u8`);
		}
		assert.equal((await channelStream('channel:' + id, 600)).url, `/api/youtube/hls/${id}/main.m3u8?at=600`);
		globalThis.officialSeconds = 3;
		assert.deepEqual(await channelStream('channel:' + id), { url: '', why: "YouTube didn't start this video in time." });
		globalThis.officialSeconds = 12;

		// A Roku's YouTube video: its address, or why not.
		const roku = 'CatalogTV/1.1 Roku';
		const playOnRoku = await get('../routes/api/youtube/play/+server');
		const rokuVideo = (query) => playOnRoku.GET({ url: new URL('http://fixture.invalid/?' + query) });
		assert.deepEqual(await (await rokuVideo('v=' + id)).json(), { url: `/api/youtube/hls/${id}/main.m3u8`, duration: 6000, height: 1080 });
		globalThis.officialSeconds = 0;
		const refused = await rokuVideo('v=' + id);
		assert.deepEqual([refused.status, (await refused.json()).error], [502, "Roku: YouTube didn't start this video in time."]);
		globalThis.officialSeconds = 12;

		// Replays, as the player and the Roku ask for them. (The sites' list is kept, so no site is asked.)
		const lakers = { sport: 'basketball', league: 'NBA', title: 'Lakers vs Wolves', poster: null };
		q.saveOrderCache('live-replays-recent', [
			{ ...lakers, id: 'game-two', date: '2026-12-20', page: 'https://basketball-video.com/two' },
			{ ...lakers, id: 'game-one', date: '2026-11-02', page: 'https://basketball-video.com/one' },
			{ id: 'game-new', sport: 'football', league: 'NFL', title: 'Bears vs Packers', date: '2026-12-20', poster: null, page: 'https://nfl-video.com/new' }
		], Date.now());
		// (The replay sites' own pages: without a video on them; or no answer at all.)
		const youtubeOnly = globalThis.fetch;
		let siteAnswers = true;
		globalThis.fetch = async (url) => {
			if (!/^https:\/\/(basketball|nfl)-video\.com\//.test(url)) return youtubeOnly(url);
			if (!siteAnswers) throw new Error('No connection');
			return new Response('<html></html>');
		};
		const replayApi = await get('../routes/api/live/replay/+server');
		const openReplay = async (id, ua = 'Electron/40') => (await replayApi.GET({ url: new URL('http://fixture.invalid/?' + new URLSearchParams({ id })), request: new Request('http://fixture.invalid', { headers: { 'user-agent': ua } }) })).json();
		const watched = await get('../routes/api/live/watched/+server');
		const played = async (id, title, seconds) => {
			await watched.POST({ request: new Request('http://fixture.invalid', { method: 'POST', body: JSON.stringify({ replay: id, title, poster: null, sport: 'soccer' }) }) });
			q.saveWatchProgress(title, 'replay', 0, 0, seconds, 6000, '', 0, '', '', id);
		};
		// An official channel's: from its start, then from where it was left, on the Roku too; and why, when it doesn't start.
		const own = `channel:${match.videoId}`;
		const first = await openReplay(own);
		assert.deepEqual([first.url, first.resumeAt, first.versions, first.replay.id], [`/api/youtube/hls/${match.videoId}/main.m3u8`, 0, ['YouTube'], own]);
		await played(own, first.replay.title, 600);
		for (const ua of ['Electron/40', roku]) {
			const again = await openReplay(own, ua);
			assert.deepEqual([again.url, again.resumeAt, again.qualities], [`/api/youtube/hls/${match.videoId}/main.m3u8?at=600`, 600, []]);
		}
		globalThis.officialSeconds = 0;
		const stuck = await openReplay(own);
		assert.deepEqual([stuck.url, stuck.error, stuck.replay.title], [undefined, "YouTube didn't start this video in time.", first.replay.title]);
		assert.equal((await openReplay(own, roku)).error, "Roku: YouTube didn't start this video in time.");
		globalThis.officialSeconds = 12;
		// The same two teams, twice in a season: each game keeps its own place.
		assert.equal((await openReplay('game-one')).replay.title, 'Lakers vs Wolves');
		await played('game-one', 'Lakers vs Wolves', 900);
		assert.deepEqual((({ replay, resumeAt }) => [replay.title, resumeAt])(await openReplay('game-one')), ['Lakers vs Wolves', 900]);
		assert.deepEqual((({ replay, resumeAt }) => [replay.title, resumeAt])(await openReplay('game-two')), ['Lakers vs Wolves (Dec 20, 2026)', 0]);
		await played('game-two', 'Lakers vs Wolves (Dec 20, 2026)', 1200);
		assert.equal((await openReplay('game-two')).resumeAt, 1200);
		assert.equal((await openReplay('game-one')).resumeAt, 900);
		// One that has left the sites' list is still found by who watched it; one nobody watched isn't.
		const { findReplay, replayAnswer } = await get('server/replayAnswer');
		q.noteReplayWatched('game-gone', 'Bears vs Lions', { id: 'game-gone', sport: 'football', league: 'NFL', title: 'Bears vs Lions', date: '2026-10-04', poster: null, page: 'https://nfl-video.com/gone' });
		assert.equal((await findReplay('game-gone')).page, 'https://nfl-video.com/gone');
		assert.equal(await findReplay('game-never'), null);
		await assert.rejects(() => openReplay('game-never'), (e) => e.status === 404);
		// An Archive MP4 row without a stored length is known playable as it is: don't read the whole video as a playlist.
		{
			const prior = globalThis.fetch;
			let directReads = 0;
			globalThis.fetch = async (url) => {
				if (/archive\.org\/download/.test(String(url))) directReads++;
				return prior(url);
			};
			try {
				const archiveReplay = { id: 'archive:fixture:12345678', sport: 'football', league: 'NFL', title: 'Archive Fixture', date: '2026-10-04', poster: null, page: '',
					archive: { id: 'fixture-item', files: [{ name: 'Full match.mp4', label: 'Full match' }] } };
				const answered = await replayAnswer(archiveReplay, null, true);
				assert.equal(directReads, 0, 'a direct Archive file does not need a playlist probe');
				assert.match(answered.url, /^\/api\/watch\/relay\?u=.*&direct=1$/);
				assert.equal(answered.versions[0], 'Full match \u00b7 Internet Archive');
			} finally {
				globalThis.fetch = prior;
			}
		}

		// Live TV's Replays: one list of both kinds, without the ones YouTube no longer has.
		const { GET: feed } = await import('../../src/routes/api/live/replays/+server.ts');
		const replays = async (filters) => (await feed({ url: new URL('http://fixture.invalid/?' + new URLSearchParams(filters)) })).json();
		assert.deepEqual((await replays({ sport: 'football', q: 'bears packers' })).items[0], { id: 'game-new', sport: 'football', kind: 'NFL', title: 'Bears vs Packers', line: 'Sun, Dec 20', channel: 'NFL', poster: null });
		// (Neither of these two had a video on its page just now: not listed for an hour.)
		assert.ok(!(await replays({ q: 'lakers wolves' })).items.some((item) => item.id.startsWith('game-')));
		// A site that doesn't answer says nothing about its video: that one stays in the list.
		siteAnswers = false;
		assert.equal((await openReplay('game-new')).error, "This replay can't be found right now.");
		assert.equal((await replays({ sport: 'football', q: 'bears packers' })).items[0].id, 'game-new');
		siteAnswers = true;
		assert.equal((await openReplay('game-new')).error, 'This replay has no video on its page.');
		assert.notEqual((await replays({ sport: 'football', q: 'bears packers' })).items[0]?.id, 'game-new');
		const shown = (await replays({ sport: 'soccer', q: 'Netherlands Japan' })).items.find((item) => item.id === own);
		assert.deepEqual([shown.kind, shown.poster], [match.channel, `https://i.ytimg.com/vi/${match.videoId}/hqdefault.jpg`]);
		q.saveOrderCache('yt-listing-v1|' + match.videoId, 'unavailable', Date.now());
		assert.ok(!(await replays({ sport: 'soccer', q: 'Netherlands Japan' })).items.some((item) => item.id === own));
		response = 404;
		assert.equal((await openReplay(own)).error, 'This video is no longer public.');
		console.log('Replays: one way for both kinds, each game with its own place, and still found once it has left the list.');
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
	const { resolveCopies, automaticEpisodeBudget, UNCONFIRMED_WAIT, episodeFailure, episodeChecks, matchesEpisodeCheck } = await get('sourceFallback');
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
	const run=(first,rest,ask,opts={})=>resolveCopies(first,rest,{ask,key:f=>f.shareKey,current:()=>true,grace:20,limit:100,burnedWait:1,...opts});
	let attempts=[];const answer=(success)=>async f=>{attempts.push(f);return {url:f===success?'stream':''}};
	const checks = episodeChecks('vidfast:tv:209867:1:29', [vidfast]);
	assert.deepEqual(checks.map(c => c.shareKey), ['rive:tv:209867:1:29', 'hydrahd:tv:209867:1:29']);
	assert.deepEqual(episodeChecks(undefined, []), []);
	const alfa = { source: 'HydraHD', shareKey: 'hydrahd-alfa:tv:209867:1:29' };
	assert.ok(!matchesEpisodeCheck(checks[1], alfa));
	assert.ok(!matchesEpisodeCheck(checks[1], { ...alfa, shareKey: 'hydrahd-hydra1:tv:209867:1:29' }));
	assert.ok(!matchesEpisodeCheck(checks[1], { ...alfa, shareKey: 'hydrahd-hydra1:tv:209867:1:2' }));
	assert.ok(matchesEpisodeCheck(checks[1], checks[1]));
	assert.equal(matchesEpisodeCheck(checks[1], { ...alfa, shareKey: 'hydrahd-alfa:tv:209867:2:1' }), false);
	assert.equal(matchesEpisodeCheck(checks[0], alfa), false);
	const late = [Promise.resolve(vidfast), Promise.resolve(null), Promise.resolve(alfa), Promise.resolve(checks[1])];
	assert.equal((await run(movy, [], answer(checks[1]), { late })).file, checks[1]);
	assert.deepEqual(attempts, [movy, vidfast, checks[1]]);
	attempts = [];
	assert.equal((await run(movy,[yt,plex],answer(plex))).file,plex);assert.ok(!attempts.includes(yt));
	attempts=[];assert.equal((await run(movy,[yt],answer(yt))).file,yt);assert.deepEqual(attempts,[movy,yt]);
	attempts=[];assert.equal((await run(yt,[plex],answer(yt),{onlyPicked:true})).file,yt);assert.deepEqual(attempts,[yt]);
	attempts=[];const failed=await run(movy,[yt,plex],answer(null));assert.equal(failed.url,'');assert.deepEqual(failed.tried,['Movy','Plex',yt.source]);
	attempts=[];assert.equal((await run(movy,[yt],answer(vidfast),{late:new Promise(r=>setTimeout(()=>r(vidfast),5))})).file,vidfast);assert.deepEqual(attempts,[movy,vidfast]);
	attempts=[];assert.equal((await run(yt,[],answer(vidfast),{late:Promise.resolve(vidfast)})).file,vidfast);assert.deepEqual(attempts,[vidfast]);
	attempts=[];assert.equal((await run(yt,[],answer(yt))).file,yt);assert.deepEqual(attempts,[yt]);
	attempts=[];assert.equal((await run(yt,[plex],answer(yt))).file,yt);assert.deepEqual(attempts,[yt]);
	attempts=[];const explicitMiss=await run(yt,[plex],answer(plex),{onlyPicked:true});
	assert.equal(explicitMiss.url,'');assert.deepEqual(attempts,[yt]);
	const hang=()=>new Promise(()=>{}), slow=copy('AllAnime');
	attempts=[];const afterTimeout=await run(movy,[slow,yt],f=>{attempts.push(f);return f===yt?Promise.resolve({url:'official'}):hang()});
	assert.equal(afterTimeout.file,yt);assert.deepEqual(attempts,[movy,slow,yt]);
	// An empty result from the second lookup must not suppress an outstanding primary.
	const timedOut=await run(movy,[],hang,{limit:25,late:hang()});assert.equal(timedOut.timedOut,true);
	assert.match(episodeFailure({season:2,episode:2},timedOut.tried,true,false),/in time for S2E2\. Tried: Movy\./);
	assert.match(episodeFailure({season:2,episode:2},[],false,true),/^S2E2 can't be played right now\..*Open it in YouTube, under Sources\.$/);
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
	const {noteSourceAnswer, sourceHasNot, sourceUnsure, sourceHas} = await get('server/sourceAnswers');
	{
		const { hydrahdPage, checkHydrahd, hydrahdStream, hydrahdShareKey, confirmedHydrahd, forgetHydrahdPlaylist } = await get('server/sources/hydrahd');
		const { inventoryCheck } = await get('server/availability');
		const episode = { type: 'tv', id: 209867, season: 1, episode: 1 };
		const key = hydrahdShareKey(episode);
		q.saveOrderCache('source-answer|HydraHD|tv:209867:1:1', false, Date.now());
		assert.equal(sourceHasNot('HydraHD', episode), false);
		const previous = globalThis.fetch;
		const search = 'https://hydrahd.app/index.php?menu=search&query=Frieren';
		const title = "Frieren: Beyond Journey's End";
		globalThis.fetch = async url => new Response(url === search
			? `<a href="/watchseries/frieren-online-free" title="${title} online free">`
			: '{ "t": "209867", "s": "1", "e": "1" }');
		assert.equal(await hydrahdPage(title, episode), 'https://hydrahd.app/watchseries/frieren-online-free/season/1/episode/1');
		assert.equal(await hydrahdPage(title, { ...episode, episode: 2 }), search);
		assert.equal(await hydrahdPage(title, { ...episode, id: 999 }), search);
		assert.equal(await hydrahdPage(title, { ...episode, season: 0 }), search);
		let lists = 0;
		const hosts = ['one.invalid', 'two.invalid', 'three.invalid', 'four.invalid'];
		globalThis.fetch = async url => {
			if (url === 'https://fixture.invalid/hydra.m3u8') return new Response('#EXTM3U\n#EXTINF:4,\nsegment.ts');
			if (url === 'https://fixture.invalid/segment.ts') return new Response(new Uint8Array(512).fill(71));
			if (url === 'https://fixture.invalid/rejected.m3u8') return new Response('Forbidden', { status: 403 });
			if (url === 'https://fixture.invalid/error.m3u8') return new Response('<html>Oops</html>');
			if (String(url).includes('t=209867')) lists++;
			return new Response(hosts.map(host => `<div data-link="https://${host}/"></div>`).join(''));
		};
		try {
			const attempts = [];
			let cancelled = false;
			const playlist = 'https://fixture.invalid/hydra.m3u8';
			globalThis.find = (url, signal) => {
				attempts.push(new URL(url).hostname);
				if (attempts.length === 1) return new Promise(resolve => {
					signal.addEventListener('abort', () => {
						cancelled = true;
						resolve({ error: 'cancelled' });
					});
				});
				return { url: playlist };
			};
			const replies = await Promise.all(Array.from({ length: 100 }, () => hydrahdStream(key)));
			assert.ok(replies.every(url => url === playlist));
			assert.ok(cancelled);
			assert.deepEqual(attempts, hosts.slice(0, 2));
			assert.equal(confirmedHydrahd(episode).length, 1);
			assert.equal(await hydrahdStream(key), playlist);
			assert.equal(lists, 1);
			assert.deepEqual(confirmedHydrahd({ ...episode, episode: 2 }), []);
			const { trustVideoHost, trustedVideoHost } = await import(source('server/relayHosts') + '?real');
			const shared = new URL(playlist);
			trustVideoHost(shared, 'hydrahd');
			trustVideoHost(shared, 'rive');
			assert.equal(trustedVideoHost(shared, key), 'hydrahd');
			assert.equal(trustedVideoHost(shared, `${key}~v1`), 'hydrahd');
			assert.equal(trustedVideoHost(shared, 'rive:tv:209867:1:1'), 'rive');
			assert.equal(trustedVideoHost(new URL('https://unlisted.invalid/'), key), null);
			forgetHydrahdPlaylist(key, 'https://fixture.invalid/old.m3u8');
			assert.equal(confirmedHydrahd(episode).length, 1);
			forgetHydrahdPlaylist(key, playlist);
			assert.equal(confirmedHydrahd(episode).length, 0);
			assert.equal(await hydrahdStream(key), playlist);
			const badge = () => availabilityNow('Frieren', 'tv', '2023', episode.id).sources.find(s => s.name === 'HydraHD');
			globalThis.find = () => ({ error: 'timeout' });
			badge();
			await new Promise(setImmediate);
			assert.equal(badge()?.state, 'yes');
			assert.equal(badge()?.tmdb, 'tv:209867');
			const validFetch = globalThis.fetch;
			globalThis.fetch = async url => String(url).endsWith('segment.ts') ? new Response('', { status: 401 }) : validFetch(url);
			globalThis.find = (_page, _signal, site) => site === 'hydrahd' ? { url: playlist } : { error: 'timeout' };
			assert.equal(await hydrahdStream(key, true), null);
			assert.deepEqual(confirmedHydrahd(episode), []);
			assert.ok(sourceHas('HydraHD', episode), 'prior evidence remains historical');
			assert.notEqual(badge()?.state, 'yes');
			await new Promise(setImmediate);
			assert.equal(badge()?.state, 'unanswered');
			assert.equal(badge()?.reason, 'video refused');
			globalThis.fetch = validFetch;
			const beforeReopen = lists;
			assert.equal(badge()?.state, 'unanswered');
			assert.equal(lists, beforeReopen);
			const reopen = () => availabilityNow('Frieren', 'tv', '2023', episode.id, true).sources;
			const otherBadges = rows => rows.filter(s => !['AniPM', 'Rive', 'HydraHD'].includes(s.name));
			const preserved = otherBadges(availabilityNow('Frieren', 'tv', '2023', episode.id).sources);
			assert.equal(reopen().find(s => s.name === 'HydraHD')?.state, 'checking');
			assert.deepEqual(otherBadges(reopen()), preserved);
			await new Promise(setImmediate);
			assert.equal(badge()?.state, 'yes');
			assert.equal(lists, beforeReopen + 1, 'concurrent visits share a single retry');
			assert.equal(confirmedHydrahd(episode)[0].shareKey, key);
			forgetHydrahdPlaylist(key, playlist);
			const movie = { type: 'movie', id: 695721, season: 0, episode: 0 };
			let tries = 0;
			globalThis.find = () => { tries++; return { error: 'timeout' }; };
			assert.equal(await inventoryCheck('HydraHD', 'movie', movie.id, 'Fixture', '2023', false), 'no answer');
			assert.equal(tries, hosts.length);
			assert.ok(sourceUnsure('HydraHD', movie));
			const candidates = ['https://fixture.invalid/rejected.m3u8', 'https://fixture.invalid/error.m3u8', '', playlist];
			globalThis.find = () => ({ url: candidates.shift() });
			assert.equal(await hydrahdStream(hydrahdShareKey(movie)), playlist);
			assert.equal(candidates.length, 0);
			assert.ok(sourceHas('HydraHD', movie));
			const other = { ...episode, episode: 2 };
			const otherKey = hydrahdShareKey(other);
			const alfa = 'https://www.1src.org/embed/tv/209867/1/2';
			globalThis.fetch = async url => String(url).startsWith('https://hydrahd.app/')
				? new Response(`<div data-link="https://1src.org/players/tvplayer.php"></div><div data-link="https://vidup.to/"></div><div data-link="${alfa}"></div>`)
				: validFetch(url);
			const order = [];
			globalThis.find = page => {
				order.push(page);
				return page === alfa ? { url: '', embedded: true } : { error: 'timeout' };
			};
			assert.equal(await hydrahdStream(otherKey), null);
			assert.equal(order[0], alfa);
			assert.deepEqual(confirmedHydrahd(other), []);
			assert.deepEqual(confirmedHydrahd(episode), []);
			globalThis.find = page => page === alfa ? { url: '', embedded: true } : { url: playlist };
			assert.equal(await hydrahdStream(otherKey, true), playlist);
			assert.equal(confirmedHydrahd(other)[0].shareKey, otherKey);
			const maintenance = { ...episode, episode: 3 };
			globalThis.fetch = async url => String(url).startsWith('https://hydrahd.app/')
				? new Response('<div data-link="https://hydrahd.app/ajax/update.html"><p>Alfa</p></div><div data-link="https://vidup.to/"></div>')
				: validFetch(url);
			const backups = [];
			globalThis.find = page => { backups.push(page); return { error: 'timeout' }; };
			assert.equal((await checkHydrahd(maintenance)).alfaMaintenance, true);
			assert.deepEqual(backups, ['https://vidup.to/']);
			const hydraOne = 'https://ythd.org/embed/209867/1-3/';
			globalThis.fetch = async url => String(url).startsWith('https://hydrahd.app/')
				? new Response(`<div data-link="https://vidup.to/"></div><div data-link="${hydraOne}"><p>Hydra1</p></div>`)
				: validFetch(url);
			backups.length = 0;
			globalThis.find = page => {
				backups.push(page);
				return page === hydraOne ? { embedded: true, url: '' } : { error: 'timeout' };
			};
			assert.equal((await checkHydrahd(maintenance)).url, null);
			assert.deepEqual(backups, [hydraOne, 'https://vidup.to/']);
			assert.deepEqual(confirmedHydrahd(maintenance), []);
			globalThis.find = () => ({ url: playlist });
			assert.deepEqual(await checkHydrahd(maintenance, true), { url: playlist });
			globalThis.fetch = validFetch;
			const { playerPlaylist } = await get('server/sources/playerPlaylist');
			let stopped = false;
			globalThis.find = (page, signal, site, dub, { onPlaylist }) => new Promise(resolve => {
				signal.addEventListener('abort', () => { stopped = true; resolve({ error: 'cancelled' }); });
				onPlaylist('https://fixture.invalid/rejected.m3u8');
				onPlaylist(playlist);
			});
			const signal = AbortSignal.timeout(2000);
			assert.equal((await playerPlaylist('https://rivestream.st/', 'rive', {}, signal)).url, playlist);
			assert.ok(stopped);
			globalThis.find = () => ({ url: playlist });
			globalThis.fetch = async url => String(url) === playlist ? new Response('#EXTM3U\n#EXTINF:4,\nsegment.ts') : new Response('', { status: 401 });
			for (const [host, site] of [['airflix1.com', 'hydrahd'], ['vidup.to', 'hydrahd'], ['rivestream.st', 'rive']]) {
				assert.equal((await playerPlaylist(`https://${host}/`, site, {}, signal)).error, 'video refused');
			}
			for (const bad of [new Uint8Array(512), 'Access denied'.padEnd(512), '<html>error</html>'.padEnd(512), 'short', '#EXTM3U'.padEnd(512)]) {
				globalThis.fetch = async url => new Response(String(url) === playlist ? '#EXTM3U\n#EXTINF:4,\nsegment.ts' : bad);
				assert.equal((await playerPlaylist('https://vidup.to/', 'hydrahd', {}, signal)).error, 'playlist unavailable');
			}
			// A readable master only counts if the selected HD variant and its video work.
			for (const status of [401, 403, 404, 200]) {
				const asked = [];
				globalThis.fetch = async (url, options) => {
					asked.push([new URL(url).pathname, options.headers.Origin]);
					if (String(url) === playlist) return new Response([
						'#EXTM3U', '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360', 'low.m3u8',
						'#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080', 'hd/media.m3u8'
					].join('\n'));
					if (String(url).endsWith('/hd/media.m3u8')) return new Response('#EXTM3U\n#EXTINF:4,\nfirst.ts');
					return new Response(new Uint8Array(512).fill(71), { status });
				};
				const origin = 'https://vidup.to';
				const result = await playerPlaylist('https://ythd.org/', 'hydrahd', { Origin: origin }, signal);
				assert.equal(result.url, status === 200 ? playlist : '');
				if (status !== 200) assert.equal(result.error, status === 404 ? 'playlist unavailable' : 'video refused');
				assert.deepEqual(asked, ['/hydra.m3u8', '/hd/media.m3u8', '/hd/first.ts'].map(path => [path, origin]));
			}
		} finally {
			globalThis.fetch = previous;
		}
		console.log('HydraHD shares requests, falls back while stalled, cancels losers and recovers after a timeout.');
	}
	{
		const { checkRive, riveShareKey, riveStream, confirmedRive } = await get('server/sources/rive');
		const { inventoryCheck } = await get('server/availability');
		const { refusedLately } = await get('server/siteRefusals');
		const movie = { type: 'movie', id: 695721, season: 0, episode: 0 };
		const key = 'source-answer|Rive|movie:695721';
		q.saveOrderCache(key, false, Date.now());
		assert.equal(sourceHasNot('Rive', movie), false);
		let attempts = 0;
		globalThis.find = () => { attempts++; return { error: 'refused' }; };
		const ask = () => riveStream(riveShareKey(movie));
		assert.deepEqual(await Promise.all([ask(), ask()]), [null, null]);
		assert.equal(attempts, 1);
		assert.ok(refusedLately('Rive') && sourceUnsure('Rive', movie));
		const frieren = { type: 'tv', id: 209867, season: 1, episode: 1 };
		const blocked = [];
		globalThis.find = url => {
			blocked.push(url);
			return { error: blocked.length === 1 ? 'refused' : 'timeout' };
		};
		const results = await Promise.all(Array.from({ length: 100 }, () => checkRive(frieren)));
		assert.ok(results.every(result => result.state === 'refused' && !result.url));
		assert.deepEqual(blocked, ['https://rivestream.st/watch?type=tv&id=209867&season=1&episode=1']);
		assert.ok(sourceUnsure('Rive', frieren));
		q.saveOrderCache('source-answer|Rive|tv:209867:1:1', 'unsure', Date.now() - 61_000);
		assert.equal(sourceHasNot('Rive', frieren), false);
		assert.equal((await checkRive(frieren)).reason, 'timeout');
		q.saveOrderCache(key, 'unsure', Date.now() - 61_000);
		assert.equal(sourceHasNot('Rive', movie), false);
		globalThis.find = () => ({ error: 'timeout' });
		assert.equal(await ask(), null);
		assert.ok(sourceUnsure('Rive', movie));
		assert.equal(await inventoryCheck('Rive', 'movie', movie.id, 'Fixture', '2023', false), 'no answer');
		globalThis.find = () => ({ error: 'refused' });
		assert.equal(await inventoryCheck('Rive', 'movie', movie.id, 'Fixture', '2023', false), 'refused');
		const pages = [];
		globalThis.find = url => {
			pages.push(url);
			return pages.length === 1 ? { error: 'load failed' } : { url: 'https://fixture.invalid/video.m3u8' };
		};
		const previous = globalThis.fetch;
		let reads = 0;
		globalThis.fetch = async (url, options) => {
			assert.equal(options.headers.Origin, 'https://rivestream.st');
			reads++;
			if (url === 'https://fixture.invalid/segment.ts') return new Response(new Uint8Array(512).fill(71));
			return new Response('#EXTM3U\n#EXTINF:4,\nsegment.ts');
		};
		assert.ok((await Promise.all(Array.from({ length: 100 }, ask))).every(Boolean));
		assert.equal(reads, 2, '100 callers share one playlist and one segment check');
		assert.deepEqual(pages, Array(2).fill('https://rivestream.st/watch?type=movie&id=695721'));
		let limited = 0;
		globalThis.find = () => { limited++; return { error: 'rate limited' }; };
		assert.equal(await riveStream('rive:tv:123:0:3'), null);
		assert.equal(limited, 1);
		assert.equal((await checkRive(frieren)).reason, 'rate limited');
		globalThis.find = () => ({ error: 'host timed out (522)' });
		assert.equal((await checkRive(frieren)).reason, 'host timed out (522)');
		globalThis.find = () => ({ url: 'https://fixture.invalid/video.m3u8' });
		assert.equal((await checkRive(frieren)).state, 'yes');
		assert.ok(await riveStream('rive:tv:123:0:3'));
		assert.ok(!refusedLately('Rive') && sourceHas('Rive', movie));
		assert.equal(confirmedRive(movie).length, 1);
		globalThis.fetch = async () => new Response('Forbidden', { status: 403 });
		assert.equal((await checkRive(movie, true)).reason, 'playlist unavailable');
		assert.equal(confirmedRive(movie).length, 0);
		assert.equal(await ask(), null);
		// A rejected refresh removes the URL but preserves evidence of earlier coverage.
		assert.ok(sourceHas('Rive', movie));
		const unseen = { ...frieren, episode: 2 };
		assert.equal((await checkRive(unseen)).state, 'no answer');
		assert.ok(sourceUnsure('Rive', unseen));
		assert.equal(confirmedRive(unseen).length, 0);
		globalThis.fetch = previous;
		console.log('Rive shared refusals, old misses, timeout, retry and confirmed playback passed.');
	}
	{
		const { fetchSubtitlesForTitle } = await import(source('server/showbox-subs') + '?real');
		const release = { showId: 300398, year: '2026' };
		const row = (file, parent, episode = '6') => ({ SubFileName: file, SubDownloadLink: 'https://fixture.invalid/' + file,
			SubLanguageID: 'eng', SeriesIMDBParent: parent, SeriesSeason: '1', SeriesEpisode: episode });
		globalThis.publisherTmdb = async path => ({ imdb_id: path.includes('/300398/') ? 'tt0111' : 'tt0222' });
		globalThis.toshoFetch = async url => {
			if (url.includes('gestdown')) return Response.json({ shows: [{ name: 'Alice & Steve' }] });
			if (url.includes('imdbid-')) return Response.json([]);
			return Response.json([row('Alice.S01E06.srt', '111'), row('Alice.S01E05.srt', '111', '5'),
				row('Alice.1976.S01E06.srt', '222'), row('Alice.and.Steve.S01E06.srt'),
				row('Alice.in.Borderland.S01E06.srt'), row('Losing.Alice.S01E06.srt'), row('Unidentified.srt')]);
		};
		const captions = async which => (await fetchSubtitlesForTitle('Alice', 'tv', 1, 6, which)).map(s => s.fileName);
		assert.deepEqual(await captions(release), ['Alice.S01E06.srt']);
		assert.deepEqual(await captions({ showId: 494, year: '1976' }), ['Alice.1976.S01E06.srt']);
		console.log('Caption name fallback isolates Alice by series, episode and release.');
		// OpenSubtitles stops at a hundred files in every language together: the profile's own language is asked for by itself.
		const asked = [];
		globalThis.toshoFetch = async url => {
			if (url.includes('gestdown')) return Response.json({ shows: [] });
			asked.push(url.split('/search/')[1]);
			const code = /sublanguageid-(\w+)/.exec(url)?.[1];
			return Response.json(Array.from({ length: code ? 8 : 100 }, (_, i) => ({ ...row(`Alice.S01E06.${code ?? 'all'}.${i}.srt`, '111'), SubLanguageID: code ?? 'dan' })));
		};
		const inGerman = await fetchSubtitlesForTitle('Alice', 'tv', 1, 6, { ...release, language: 'de' });
		assert.deepEqual(asked.sort(), ['episode-6/imdbid-0111/season-1', 'episode-6/imdbid-0111/season-1/sublanguageid-eng', 'episode-6/imdbid-0111/season-1/sublanguageid-ger']);
		const each = language => inGerman.filter(s => s.language === language).length;
		assert.deepEqual([each('English'), each('German'), each('Danish')], [8, 8, 5]);
		console.log('Subtitles are asked for in the profile’s own language too, and all of those kept.');
	}
	const s1={type:'tv',id:hot.id,season:1,episode:1};noteSourceAnswer('Movy',s1,false);
	assert.ok(sourceHasNot('Movy',s1));assert.ok(!sourceHasNot('Movy',{...s1,episode:2}));assert.ok(!sourceHasNot('Movy',{...s1,season:0}));
	noteSourceAnswer('Movy',s1,true);assert.ok(!sourceHasNot('Movy',s1));
	const scopeChips=render(Chips,{props:{series:true,sources:[{name:'Plex',state:'yes',pilotListed:false},{name:'Xumo Play',state:'yes',pilotListed:true}]}}).body;
	assert.match(scopeChips, /later episodes/);
	assert.match(scopeChips, /This source lists the show\. Some episodes may be missing\./);
	const sevenMoviesChip = state => render(Chips, { props: { sources: [
		{ name: 'Plex', state: 'yes' }, { name: '7Movies', state }
	] } }).body;
	const unanswered = sevenMoviesChip('unanswered');
	assert.match(unanswered, /7Movies.*no answer/s);
	assert.doesNotMatch(unanswered, /refused|blocking/i);
	assert.match(sevenMoviesChip('refused'), /7Movies.*refused/s);
	const {mixWeekly}=await get('mixWeekly');const groups=[['film1','film2'],['show1','film2'],[],['anime1','anime2']].map(g=>g.map(href=>({href})));
	assert.deepEqual(mixWeekly(groups,5).map(x=>x.href),['film1','show1','anime1','film2','anime2']);
	assert.deepEqual([...askedOutside], [], 'an outside site was asked');
} finally {db.close();rmSync(dir,{recursive:true,force:true});}
console.log('Release identity, legacy progress isolation, posters and TV links, curated source chips, Vidfast evidence, weekly rotation and official video availability passed.');
process.exit(0); // availability checks keep their short-lived UI snapshot on a timer
