import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { linesIn } from './i18n-load.mjs';
import { loadTs as loadFile } from './load-ts.mjs';
import { askAs } from '../../src/lib/server/askAs.ts';
import * as release from '../../src/lib/release.ts';
import * as watchType from '../../src/lib/watchType.ts';
import { videoFromShare } from '../../src/lib/youtubeDevice.ts';

// Run with node --test scripts/dev/roku-check.mjs. Mock upstream responses, not the Roku routes.
// (What the computer says is in English here, unless a test asks for another language.)
const loadTs = (file, mocks) => loadFile(file, { '$lib/server/rokuWords': { rokuSay: async () => (line) => line }, ...mocks });

function route(name, mocks = {}) {
	return loadTs(`src/routes/api/roku/${name}/+server.ts`, mocks).GET;
}

test('the Roku gets a word for what it says, and none for the names of its nodes', async () => {
	// (createChild(loc("Group")) with a word for "Group" made no node, and the next line stopped the app.)
	const lines = (await import('../../src/lib/i18n/rokuLines.ts')).default;
	const names = ['Group', 'Label', 'Poster', 'Rectangle', 'Font', 'Timer', 'Video', 'Scene', 'Task', 'ContentNode'];
	assert.deepEqual(lines.filter((line) => names.includes(line) || /Bold$/.test(line)), []);
	for (const file of readdirSync('roku/components').filter((name) => name.endsWith('.brs')))
		assert.doesNotMatch(readFileSync(`roku/components/${file}`, 'utf8'), /(createChild|CreateObject|lookFont)\(loc\(|loc\("[A-Za-z]+Bold"/, `${file} translates the name of a node or a font`);
	const german = new Set(Object.keys((await import('../../src/lib/i18n/words/de.ts')).default).map((line) => line.toLowerCase()));
	const same = ['Catalog', 'YouTube'];
	assert.deepEqual(lines.filter((line) => !german.has(line.toLowerCase()) && !same.includes(line)), []);
});

test('hello sends only the resolved public look and preserves Roku update states', async () => {
	const { rokuLook } = loadTs('src/lib/rokuLook.ts', {
		'./accent': await import('../../src/lib/accent.ts'),
		'./customTheme': await import('../../src/lib/customTheme.ts')
	});
	const { ROKU_APP_VERSION } = await import('../../src/lib/rokuApp.ts');
	let installing = true;
	const settings = { theme: 'custom', accentColor: ' #121212 ', customTheme: '{"paper":"#ABCDE1","ink":"invalid"}', pinHash: 'not-public' };
	const hello = route('hello', {
		'node:os': { hostname: () => 'test-pc' },
		'$lib/server/settings': { readSettings: () => settings },
		'$lib/rokuApp': { ROKU_APP_VERSION },
		'$lib/rokuLook': { rokuLook },
		'$lib/server/rokuInstall': { updateRokuIfOld: async (address) => {
			assert.equal(address, '192.168.0.42');
			return installing;
		} }
	});
	const event = { getClientAddress: () => '192.168.0.42' };
	const pending = await (await hello(event)).json();
	assert.equal(pending.updating, true);
	assert.equal(pending.rokuApp, undefined);
	assert.equal(pending.pin, true);
	assert.doesNotMatch(JSON.stringify(pending), /not-public/);
	assert.equal(pending.look.paper, '#abcde1');
	assert.equal(pending.look.ink, '#e7ede9');
	assert.equal(pending.look.accent, '#121212');
	assert.equal(pending.look.accentInk, '#ffffff');
	installing = false;
	settings.theme = 'light';
	settings.accentColor = 'invalid';
	const ready = await (await hello(event)).json();
	assert.equal(ready.updating, undefined);
	assert.equal(ready.rokuApp, ROKU_APP_VERSION);
	assert.match(ready.rokuAppHow, /Remember it/);
	assert.equal(ready.look.theme, 'light');
	assert.equal(ready.look.paper, '#f1f3f1');
	assert.equal(ready.look.accent, rokuLook({}).accent);
	assert.equal(rokuLook({ theme: 'black' }).paper, '#000000');
});

const base = 'http://catalog.test';
const cookie = 'catalog_profile=2; catalog_auth=synthetic-token';
const requestAt = (path) => {
	const url = new URL(path, base);
	return { url, request: new Request(url, { headers: { cookie, 'user-agent': 'CatalogTV/1.0 (Roku)' } }) };
};

test('Continue Watching warms and resumes the saved Alice release or requests a release choice', async () => {
	const tiles = loadTs('src/lib/tv/tiles.ts', {
		'$lib/watchType': {}, '$lib/airs': {}, '$lib/constants': { statusLabel: (status) => status }
	});
	const saved = {
		title: 'Alice', type: 'tv', season: 1, episode: 6, currentTime: 67, duration: 3000,
		href: '/watch?title=Alice&type=tv&resume_s=1&resume_e=6', releaseYear: '2020', tmdbId: 97267
	};
	const mocks = {
		'$lib/release': release,
		'$lib/constants': { isWatched: () => false },
		'$lib/server/db/queries': { tvLibrary: () => [] },
		'$lib/server/nextAirs': { withNextAir: items => items },
		'$lib/server/continueWatching': { continueWatchingWithPosters: async () => [saved, { ...saved, needsRelease: true }, { ...saved, title: 'Nobody knows', type: 'movie', tmdbId: 0 }] },
		'$lib/server/tvLinks': { continueTitleLink: item => item.needsRelease || !item.tmdbId ? null : { source: 'tmdb', id: 'tv:97267' } },
		'$lib/server/metadata': { browseShelves: async () => [] },
		'$lib/server/contentVisibility': { contentVisibility: () => ({ hideManga: false, hideAnime: false }) },
		'$lib/server/tvBrowse': {}, '$lib/tv/tiles': tiles
	};
	const rows = route('rows', mocks);
	const inGerman = route('rows', { ...mocks, '$lib/server/rokuWords': { rokuSay: () => linesIn('de') } });
	const result = await (await rows(requestAt('/api/roku/rows'))).json();
	const [resume, ambiguous, unknown] = result.rows[0].tiles;
	const selection = { title: 'Alice', type: 'tv', year: '2020', tmdb: 'tv:97267', season: 1, episode: 6 };
	assert.deepEqual(resume.warm, selection);
	assert.deepEqual(resume.go, { place: 'play', ...selection });
	assert.equal(ambiguous.warm, null);
	assert.deepEqual(ambiguous.go, { place: 'search', query: 'Alice' });
	assert.deepEqual(ambiguous.actions.map((one) => one.label), ['Remove from Continue watching'], 'which one it is has to be picked first');
	const [completed] = unknown.actions;
	assert.deepEqual([completed.label, completed.calls[0].path, completed.calls[0].body.result.title], ['Mark as watched', '/api/entries', 'Nobody knows'], 'one without a number goes in by its name');
	assert.equal(completed.calls.length, 2, 'and off the row');
	// In German, all of it but the title; what it starts in the background stays as it was.
	const [row] = (await (await inGerman(requestAt('/api/roku/rows'))).json()).rows;
	assert.equal(row.label, 'Weiterschauen');
	assert.equal(row.tiles[0].title, 'Alice');
	assert.equal(row.tiles[0].meta, 'S1E6 · noch 49 Min.');
	assert.deepEqual(row.tiles[0].actions.map((one) => one.label), ['Als abgeschlossen markieren', 'Aus Weiterschauen entfernen']);
	assert.deepEqual(row.tiles[0].warm, selection);
});

test('subtitles start in the profile’s language, captions first, then in English unless it says not to', async () => {
	const { subtitlesToTry } = loadTs('src/lib/server/rokuCaptions.ts', {
		'node:crypto': {}, '$lib/subtitleFormats': {}, '$lib/subtitleAds': {}, '$lib/subtitleAlign': {}, './heardSpeech': {}, './audioLanguage': {}, '$lib/i18n/languages': languages
	});
	const sub = (language, fileName, more = {}) => ({ url: fileName, language, fileName, ...more });
	const list = [sub('Spanish', 'es.srt', { default: true }), sub('English', 'en.srt'), sub('English', 'en.SDH.srt'), sub('German', 'de.srt'), sub('German', 'de.CC.srt'), sub('ger', 'de2.srt')];
	const tried = (prefs) => subtitlesToTry(list, languages.subtitleLanguages({ ...languages.DEFAULT_PREFS, ...prefs })).map((one) => one.fileName);
	assert.deepEqual(tried({}), ['en.SDH.srt', 'en.srt']);
	assert.deepEqual(tried({ app: 'de' }), ['de.CC.srt', 'de.srt', 'de2.srt', 'en.SDH.srt']);
	assert.deepEqual(tried({ app: 'de', subtitlesEnglishToo: false }), ['de.CC.srt', 'de.srt', 'de2.srt']);
	assert.deepEqual(tried({ app: 'de', subtitles: 'en' }), ['en.SDH.srt', 'en.srt']);
	assert.deepEqual(tried({ app: 'ko', subtitlesEnglishToo: false }), []);
});

const file = { fid: -1, source: 'Test source', shareKey: 'test:tv:42:1:1', quality: '1080p' };
const seasonOne = { season: 1, episode: 1, files: [file] };
const seasonTwo = { season: 2, episode: 1, files: [file] };

const languages = await import('../../src/lib/i18n/languages.ts');
const fallback = loadTs('src/lib/sourceFallback.ts');
const watch = loadTs('src/lib/watch.ts', {
	'./i18n/languages': languages,
	'./sourceFallback': fallback
});
const choice = loadTs('src/lib/copyChoice.ts', {
	'./i18n/languages': languages, './sourceFallback': fallback, './watch': watch
});

/** `anime`, `picked` (the language picked for the show) and `samples` (each copy's Mbps) are what the copy is chosen by; `noLink`: copies with nothing to play. */
function playback(t, { title = 'Fixture', resolved = title, tmdbId, libraryEntry, files, inCinemas, cutFid, saved = null, episodes = [seasonOne, seasonTwo], address = '/api/test/media.m3u8', debug, playlist, anime = false, picked = '', samples = {}, lastCopy = null, noLink = [] } = {}) {
	const fetched = [];
	const probed = [];
	const kept = [];
	const original = anime ? 'Japanese' : 'English';
	t.mock.method(globalThis, 'fetch', async (addressToFetch, options) => {
		const url = new URL(addressToFetch);
		fetched.push({ url, cookie: new Headers(options.headers).get('cookie') });
		if (url.pathname === '/api/watch/resolve') return Response.json({ title: resolved, tmdbId, libraryEntry, files, inCinemas, cutFid, shareKey: files ? 'movie-folder' : undefined, episodes: { episodes }, lastCopy });
		if (url.pathname === '/api/watch/stream') return Response.json({ url: noLink.includes(url.searchParams.get('share_key')) ? '' : address, debug });
		if (url.pathname === '/api/watch/strip/prepare') return Response.json({});
		if (url.href === base + address && playlist) return new Response(playlist);
		return new Response('#EXTM3U\n#EXTINF:15,\npiece.ts\n');
	});
	const play = route('play', {
		'$lib/server/askAs': { askAs },
		'$lib/youtubeDevice': { videoFromShare },
		'$lib/server/online': { reportProblem: () => {} },
		'$lib/server/reportScreen': { reportScreen: () => ({}) },
		'$lib/server/db/queries': { getWatchProgress: () => saved },
		'$lib/release': release,
		'$lib/sourceFallback': fallback,
		'$lib/copyChoice': choice,
		'$lib/server/copySharpness': { measureAhead: async () => {} },
		'$lib/server/likelyCopy': {
			choosingFor: async (_title, type, _year, { last }) => () => ({
				languages: choice.audioWanted({ picked, catalog: 'English', original, anime }), original, anime, movie: type === 'movie', last, samples, heard: {}
			}),
			keepShowAudio: (_title, language) => kept.push(language)
		},
		'$lib/watchType': watchType,
		'$lib/watch': watch,
		'$lib/server/settings': { readSettings: () => ({}) },
		'$lib/server/tvEpisodes': { seasonEpisodes: () => Promise.resolve([{ episode: 1, runtime: 42 }]) },
		'$lib/server/rokuQualities': {
			rokuScreen: () => ({ height: 1080, fps1080: 60 }),
			qualitiesAt: async (...args) => { probed.push(args); return [2500, 1500]; }
		}
	});
	return { play: async (query = '') => (await play(requestAt(`/api/roku/play?title=${encodeURIComponent(title)}&${query}`))).json(), fetched, probed, kept };
}

test('an anime plays its sharpest copy in the language picked for it, as in the computer’s player', async t => {
	const copy = (source, fid, sound) => ({ source, fid, quality: '1080p', name: source, size: '', audio: sound === 'sub' ? 'Japanese' : 'English', shareKey: `${source.toLowerCase()}:show:1:${sound}` });
	const showbox = { fid: 5, quality: '1080p', size: '1 GB', name: 'Show.S01E01.1080p.dual.mkv' };
	const suge = copy('AnimeSuge', -21, 'sub'), hianime = copy('HiAnime', -6, 'sub'), dub = copy('HiAnime', -7, 'dub');
	const samples = Object.fromEntries([['fid:5', 1.9], [suge.shareKey, 5.1], [hianime.shareKey, 2.6], [dub.shareKey, 6.4]].map(([key, mbps]) => [key, { mbps, height: 1080, from: 'measured' }]));
	const given = { anime: true, samples, episodes: [{ ...seasonOne, shareKey: 'show-folder', files: [showbox, hianime, dub, suge] }] };

	let roku = playback(t, given);
	let plan = await roku.play();
	assert.equal(plan.shareKey, suge.shareKey);
	assert.equal(plan.anime, true); // (Japanese sound and English subtitles on.)
	assert.equal(roku.fetched[0].url.searchParams.get('whole'), '1');

	// Its video isn't there: the next in Japanese, never the dub, however sharp that is.
	roku = playback(t, { ...given, noLink: [suge.shareKey] });
	plan = await roku.play();
	assert.equal(plan.anime, true);
	assert.ok(!roku.fetched.some(({ url }) => url.searchParams.get('share_key') === dub.shareKey));

	// The dub picked for this show before.
	plan = await playback(t, { ...given, picked: 'English' }).play();
	assert.equal(plan.shareKey, dub.shareKey);
	assert.equal(plan.anime, false);

	// Picked in the player's Source menu: the show's language from then on. (A fresh link for the one playing isn't a pick.)
	roku = playback(t, given);
	const menu = `fid=${dub.fid}&copy=${encodeURIComponent(dub.shareKey)}`;
	assert.equal((await roku.play(menu + '&refresh=1')).shareKey, dub.shareKey);
	assert.deepEqual(roku.kept, []);
	assert.equal((await roku.play(menu)).shareKey, dub.shareKey);
	assert.deepEqual(roku.kept, ['English']);
});

test('Roku resumes the saved movie cut and respects an explicit switch', async t => {
	const files = ['Theatrical', 'Extended'].map((cut, i) => ({ fid: i + 1, quality: '1080p', size: '4 GB', name: `Fellowship.${cut}.mkv` }));
	const { play, fetched } = playback(t, { title: 'Fellowship', tmdbId: 120, libraryEntry: { id: 72 }, files, cutFid: 2, saved: { fid: 2, currentTime: 3600, duration: 13000 } });
	const query = 'type=movie&tmdb=movie:120';
	const plan = await play(query);
	assert.equal(plan.fid, 2);
	assert.equal(plan.libraryEntryId, 72);
	assert.match(plan.copies[1].label, /Extended/);
	assert.equal(plan.start, 3600);
	assert.equal(plan.cut, 'Extended');
	const switched = await play(query + '&fid=1');
	assert.equal(switched.fid, 1);
	assert.equal(switched.start, 0);
	assert.equal(switched.cut, 'Theatrical');
	assert.equal(fetched.find(r => r.url.pathname.endsWith('/resolve')).url.searchParams.get('tmdb'), '120');
	assert.match((await play(query + '&fid=3')).error, /unavailable/);
});

test('Roku does not replace a failed extended cut with theatrical', async t => {
	const files = ['Theatrical', 'Extended'].map((name, i) => ({ fid: i + 1, name, quality: '1080p' }));
	const { play, fetched } = playback(t, { files, address: '' });
	assert.ok((await play('type=movie&fid=2')).error);
	const tries = fetched.filter(r => r.url.pathname.endsWith('/stream'));
	assert.deepEqual(tries.map(r => r.url.searchParams.get('fid')), ['2']);
});

test('Roku warns about unlabeled HD copies during the cinema window', async t => {
	const files = [{ fid: 1, name: 'Vidfast', quality: 'HD' }];
	const { play } = playback(t, { files, inCinemas: true });
	assert.match((await play('type=movie')).warning, /may be camera recordings/);
});

test('Roku clears the CAM warning on a WEB release outside the cinema window', async t => {
	const files = [{ fid: 1, quality: '1080p', name: 'Sunrise.camrip.1080p' }];
	const { play, fetched } = playback(t, { files });
	assert.match((await play('type=movie')).warning, /camera recordings/);
	files.push({ fid: 2, quality: '1080p', name: 'Sunrise.WEB.1080p' });
	assert.equal((await play('type=movie')).warning, undefined);
	assert.equal(fetched.filter(r => r.url.pathname.endsWith('/stream')).at(-1).url.searchParams.get('fid'), '2');
});

test('play the requested episode; never substitute another for an unavailable selection', async (t) => {
	const { play, fetched } = playback(t, { episodes: [{ ...seasonOne, season: 0 }, seasonOne, seasonTwo, { ...seasonTwo, episode: 2, available: false }] });
	assert.equal((await play('season=2&episode=1')).season, 2);
	assert.equal((await play('season=0&episode=1')).season, 0);
	assert.equal((await play()).season, 1);
	fetched.length = 0;
	assert.match((await play('season=2&episode=2')).error ?? '', /episode/i);
	assert.ok(!fetched.some(({ url }) => url.pathname === '/api/watch/stream'));
});

test('Alice S1E6 rejects a different series, episode and stalled source, retaining the selected release', async (t) => {
	const files = [
		{ ...file, shareKey: 'vidrift:tv:494:1:6:avc' },
		{ ...file, shareKey: 'movy:tv:300398:1:5' },
		{ ...file, source: 'Vidfast', shareKey: 'vidfast:tv:300398:1:6' },
		{ ...file, source: 'Rive', shareKey: 'rive:tv:300398:1:6' }
	];
	const { play, fetched } = playback(t, { title: 'Alice', resolved: 'Alice (2026)', tmdbId: 300398, episodes: [{ season: 1, episode: 6, files }] });
	const plan = await play('year=2026&tmdb=300398&season=1&episode=6&skipSource=Vidfast');
	assert.equal(plan.source, 'Rive');
	assert.equal(plan.episode, 6);
	assert.equal(new URL(plan.subtitles).searchParams.get('tmdb'), '300398');
	assert.equal(fetched.find(r => r.url.pathname.endsWith('/resolve')).url.searchParams.get('tmdb'), '300398');
	assert.deepEqual(fetched.filter(r => r.url.pathname.endsWith('/stream')).map(r => r.url.searchParams.get('share_key')), ['rive:tv:300398:1:6']);
	assert.match((await play('year=1976&tmdb=494&season=1&episode=6')).error, /different show/);
});

test('a similarly named show cannot replace Alice', async t => {
	const { play, fetched } = playback(t, { title: 'Alice', resolved: 'Alice & Steve', episodes: [{ ...seasonOne, episode: 6 }] });
	assert.match((await play('season=1&episode=6')).error, /different show/);
	assert.ok(!fetched.some(r => r.url.pathname.endsWith('/stream')));
});

test('reject malformed episode coordinates before resolving playback', async (t) => {
	const { play, fetched } = playback(t);
	for (const query of ['episode=invalid', 'episode=-1', 'episode=1.5', 'season=Infinity&episode=1']) {
		await assert.rejects(play(query), { status: 400, message: 'Invalid episode.' });
	}
	assert.equal(fetched.length, 0);
});

test('direct MKV with a signed URL stays direct and does not use HLS probes', async (t) => {
	const address = 'https://media.test/show.MKV?sig=fixture';
	const { play, probed, fetched } = playback(t, { address });
	const plan = await play();
	assert.equal(plan.url, address);
	assert.equal(plan.format, 'mkv');
	assert.equal(plan.bif, null);
	assert.equal(probed.length, 0);
	assert.ok(fetched.every(({ url }) => url.origin === base));
});

test('an opaque download can use the resolved filename', async (t) => {
	const address = 'https://media.test/download/123';
	const { play } = playback(t, { address, debug: 'Fixture - 01.mkv' });
	assert.equal((await play()).format, 'mkv');
});

test('provider HLS stays direct and neither Roku probe forwards the Catalog cookie', async (t) => {
	const address = 'https://media.test/hls/fixture.m3u8';
	const { play, probed, fetched } = playback(t, { address });
	const plan = await play();
	assert.equal(plan.url, address);
	assert.equal(plan.format, 'hls');
	assert.deepEqual(plan.headers, []);
	assert.equal(probed[0][1].cookie, undefined);
	assert.equal(fetched.find(({ url }) => url.origin !== base)?.cookie, null);
	assert.equal(fetched.find(({ url }) => url.pathname === '/api/watch/resolve')?.cookie, cookie);
});

test('Catalog HLS keeps the profile cookie and bandwidth fallback', async (t) => {
	const { play, probed, fetched } = playback(t, {
		playlist: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\nhttps://media.test/child.m3u8\n'
	});
	const plan = await play();
	assert.equal(plan.url, base + '/api/test/media.m3u8');
	assert.equal(plan.format, 'hls');
	assert.equal(probed[0][1].cookie, cookie);
	assert.equal(fetched.find(({ url }) => url.hostname === 'media.test').cookie, null);
	assert.deepEqual(plan.qualities, [2500, 1500]);
});

test('Showbox HLS still gets the Roku AAC wrapper', async (t) => {
	const address = 'https://cdn.shegu.net/a/master.m3u8';
	const { play } = playback(t, { address, episodes: [{ ...seasonOne, files: [{ ...file, source: undefined }] }] });
	const plan = await play();
	assert.equal(new URL(plan.url).pathname, '/api/roku/hls');
	assert.equal(new URL(plan.fallback).searchParams.get('all'), '1');
});

test('a wrapped media playlist resolves its segments and URI attributes against the upstream playlist', async (t) => {
	t.mock.method(globalThis, 'fetch', async () => new Response('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:10,\nchunk.m4s\n'));
	const getPlaylist = route('hls');
	for (const all of ['', '&all=1']) {
		const response = await getPlaylist(requestAt(`/api/roku/hls?u=https://cdn.shegu.net/a/index.m3u8${all}`));
		assert.equal(await response.text(), '#EXTM3U\n#EXT-X-MAP:URI="https://cdn.shegu.net/a/init.mp4"\n#EXTINF:10,\nhttps://cdn.shegu.net/a/chunk.m4s\n');
	}
});

test('the Showbox wrapper still excludes Dolby variants and resolves AAC audio URLs', async (t) => {
	t.mock.method(globalThis, 'fetch', async () => new Response([
		'#EXTM3U',
		'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",URI="aac.m3u8"',
		'#EXT-X-STREAM-INF:BANDWIDTH=3000000,CODECS="avc1,ec-3"',
		'dolby.m3u8',
		'#EXT-X-STREAM-INF:BANDWIDTH=2200000,CODECS="avc1,mp4a.40.2",AUDIO="aac"',
		'best.m3u8',
		'#EXT-X-STREAM-INF:BANDWIDTH=1100000,CODECS="avc1,mp4a.40.2",AUDIO="aac"',
		'lower.m3u8'
	].join('\n')));
	const getPlaylist = route('hls');
	const path = '/api/roku/hls?u=https://cdn.shegu.net/a/index.m3u8';
	const text = await (await getPlaylist(requestAt(path))).text();
	assert.match(text, /https:\/\/cdn\.shegu\.net\/a\/aac.m3u8/);
	assert.match(text, /https:\/\/cdn\.shegu\.net\/a\/best.m3u8/);
	assert.doesNotMatch(text, /dolby.m3u8|lower.m3u8/);
	assert.match(await (await getPlaylist(requestAt(path + '&all=1'))).text(), /https:\/\/cdn\.shegu\.net\/a\/lower.m3u8/);
});
