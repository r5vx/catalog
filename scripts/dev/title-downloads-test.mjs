/**
 * Downloads from a title's page: which copy, in which language, and with which captions
 * (src/lib/server/titleDownloads.ts and downloadCaptions.ts), on made-up copies:
 *   node scripts/dev/title-downloads-test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { loadTs } from './load-ts.mjs';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const choice = await import('../../src/lib/copyChoice.ts');
const languages = await import('../../src/lib/i18n/languages.ts');
const subtitleAds = await import('../../src/lib/subtitleAds.ts');
const subtitleFormats = await import('../../src/lib/subtitleFormats.ts');
const release = await import('../../src/lib/release.ts');

/* ------------------------------------------------ which copy */

const from = (site) => ({ [`parse${site}ShareKey`]: (key) => key.startsWith(`${site.toLowerCase()}:`) });
const showbox = (audio, name = 'Show.S01E01.1080p.mkv') => ({ fid: 101, quality: '1080p', size: '2 GB', name, audio });
const other = (site, audio, more = {}) => ({ fid: -6, quality: '1080p', size: '', name: site, source: site, shareKey: `${site.toLowerCase()}:${audio}`, audio, ...more });

/** What's asked for and what goes into Downloads: `prefs` is Settings → Language, `picked` the language picked for the show. */
function downloads({ found, anime = false, original = anime ? 'Japanese' : 'English', prefs = {}, picked = '', samples = {} }) {
	const started = [];
	const asked = [];
	const chosen = { ...languages.DEFAULT_PREFS, ...prefs };
	const { titleDownloads, downloadTitle } = loadTs('src/lib/server/titleDownloads.ts', {
		'$lib/copyChoice': choice,
		'$lib/i18n/languages': languages,
		'./ownFetch': { ownFetch: async (path) => {
			asked.push(new URL(path, 'http://x'));
			return Response.json(path.startsWith('/api/watch/resolve') ? found : { 1: 'Named by TMDB' });
		} },
		'./audioLanguage': { languagePrefs: () => chosen, subtitleLanguageName: () => languages.languageByCode(languages.subtitleLanguage(chosen)).name },
		'../release': release,
		'./downloads': { startDownload: (ask) => (started.push(ask), { id: started.length, already: false }) },
		'./db/queries': { findDownload: (kind, title, year, season, episode) => (episode === 9 ? { id: 1 } : null) },
		'./likelyCopy': {
			lastCopyOf: () => null,
			choosingFor: async (title, type, year, { dub }) => () => ({
				languages: choice.audioWanted({ picked, catalog: languages.languageByCode(chosen.app).name, original, anime, dub }), original, anime, movie: type === 'movie', samples, heard: {}
			})
		},
		'./sources/aniwave': from('Aniwave'), './sources/hianime': from('Hianime'), './sources/vidrift': from('Vidrift'),
		'./sources/movy': from('Movy'), './sources/vidfast': from('Vidfast'), './sources/libraryOfCongress': from('Loc')
	});
	return { titleDownloads, downloadTitle, started, asked };
}
const page = { title: 'Show', type: 'tv', year: '2020', tmdb: 'tv:7', dub: false };
const show = (...files) => ({ title: 'Show', type: 'tv', tmdbId: 7, episodes: { episodes: [{ season: 1, episode: 1, files }] } });
/** The copy that goes into Downloads for a show's one episode, or null. */
async function got(files, how = {}, ask = {}) {
	const { downloadTitle, started } = downloads({ found: show(...files), ...how });
	await downloadTitle({ ...page, poster: null, episodes: ['1:1'], height: 0, captions: true, ...ask });
	return started[0] ? { copy: started[0].shareKey, audio: started[0].audio, captions: started[0].captions } : null;
}
const sub = other('Hianime', 'Japanese');
const dub = other('Hianime', 'English');
const anime = { anime: true };

assert.equal((await got([showbox('Japanese'), dub, sub], anime))?.copy, 'hianime:Japanese', 'an anime comes in Japanese');
assert.equal(await got([showbox('Japanese'), dub], anime), null, 'never the dub in its place, when only Showbox has the Japanese');
assert.equal((await got([dub], anime))?.copy, 'hianime:English', "the dub when that's all there is anywhere");
assert.equal((await got([sub, dub], { ...anime, picked: 'English' }))?.copy, 'hianime:English', 'the language picked for the show');
assert.equal((await got([sub, dub], anime, { dub: true }))?.copy, 'hianime:English', 'and for anime on this device');
assert.equal((await got([other('Movy', 'German'), other('Vidrift', '')], { prefs: { app: 'de' } }))?.copy, 'movy:German', "Catalog's own language");
assert.equal((await got([showbox('German'), other('Vidrift', '')], { prefs: { app: 'de' } }))?.copy, 'vidrift:', 'else its own sound');
assert.equal((await got([showbox('English'), other('Vidrift', '')], { original: 'Korean' }))?.audio, 'Korean|', "a Korean show in Korean, when only Showbox has the dub");
const burned = other('Aniwave', 'Japanese', { burnedIn: true });
assert.equal((await got([burned, sub], anime))?.copy, 'hianime:Japanese', 'without subtitles in the picture');
assert.equal((await got([burned], anime))?.copy, 'aniwave:Japanese');
assert.equal((await got([other('Vidrift', '', { hevc: true })]))?.copy, 'vidrift:', "HEVC when there's nothing else");
assert.equal((await got([other('Vidrift', '', { hevc: true }), other('Movy', '')]))?.copy, 'movy:');
const sharper = { 'movy:': { mbps: 6, height: 1080, from: 'measured' }, 'vidrift:': { mbps: 2, height: 1080, from: 'measured' } };
assert.equal((await got([other('Vidrift', ''), other('Movy', '')], { samples: sharper }))?.copy, 'movy:', 'the sharpest');
assert.equal(await got([showbox('English')]), null, "never Showbox's");
console.log('PASS the copy to download is the one that would play, in the same language');

assert.deepEqual((await got([dub, sub], { ...anime, prefs: { app: 'de' } }))?.captions, { languages: ['de', 'en'], dub: true, tmdb: 7 });
assert.deepEqual((await got([sub], { ...anime, prefs: { subtitles: 'es', subtitlesEnglishToo: false } }))?.captions, { languages: ['es'], dub: false, tmdb: 7 });
assert.equal((await got([sub], anime, { captions: false }))?.captions, null);
console.log('PASS captions are asked for in the language of whoever asked');

{
	const found = show(sub);
	found.episodes.episodes = [[0, 1], [1, 1], [1, 9], [2, 1], [2, 2]].map(([season, episode]) => ({ season, episode, files: episode === 2 ? [showbox('Japanese')] : [sub] }));
	const { titleDownloads, downloadTitle, started, asked } = downloads({ found, anime: true, prefs: { app: 'fr' } });
	assert.deepEqual(await titleDownloads(page), {
		found: true, type: 'tv', captions: 'French',
		episodes: [[1, 1, true, false], [1, 9, true, true], [2, 1, true, false], [2, 2, false, false]].map(([season, episode, can, already]) => ({ season, episode, can, already }))
	});
	assert.equal(asked.length, 1, 'the list asks nobody for episode names');
	assert.equal(asked[0].searchParams.get('tmdb'), 'tv:7', "by its number: a remake isn't mixed up with it");
	assert.deepEqual(await downloadTitle({ ...page, poster: null, episodes: ['2:1', '2:2'], height: 720, captions: false }), { added: 1, already: 0, none: 1 });
	assert.equal(started[0].episodeName, 'Named by TMDB');
	assert.deepEqual(['season', 'before', 'count', 'tmdb'].map((name) => asked.at(-1).searchParams.get(name)), ['2', '2', '2', '7']);
	console.log('PASS a show lists each episode, and the ones picked go in with their names');
}

/* ------------------------------------------------ its captions */

const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello there.\n';
const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}Good{\\i0} morning,\\Nall.\n';
async function captions(list, files, wish = { languages: ['en'], dub: false, tmdb: 7 }, more = {}) {
	const asked = [];
	const { fetchCaptions } = loadTs('src/lib/server/downloadCaptions.ts', {
		'./ownFetch': { ownFetch: async (path) => {
			const url = new URL(path, 'http://x');
			asked.push(url);
			return Response.json(url.pathname === '/api/watch/subtitles' ? list : { content: files[url.searchParams.get('url')] ?? '', partial: url.searchParams.get('url') === 'half' });
		} },
		'$lib/subtitleFormats': subtitleFormats,
		'./rokuCaptions': loadTs('src/lib/server/rokuCaptions.ts', {
			'node:crypto': {}, '$lib/subtitleFormats': subtitleFormats, '$lib/subtitleAds': subtitleAds, '$lib/subtitleAlign': {}, '$lib/i18n/languages': languages, './audioLanguage': {}, './heardSpeech': {}
		})
	});
	const text = await fetchCaptions({ kind: 'episode', title: 'Show', year: '2020', season: 1, episode: 4, shareKey: 'hianime:x', captions: wish && JSON.stringify(wish), ...more });
	return { text, asked };
}
const line = (language, url, fileName = url, more = {}) => ({ language, url, fileName, ...more });

{
	const { text, asked } = await captions([line('English', 'signs', 'English Signs'), line('English', 'official', 'English', { default: true }), line('English', 'fan.srt')], { official: ass, 'fan.srt': srt, signs: ass });
	assert.equal(text, '1\n00:00:01,500 --> 00:00:03,000\nGood morning,\nall.\n', "an anime's official ones, though they're a styled file");
	const list = Object.fromEntries(asked[0].searchParams);
	assert.deepEqual(list, { title: 'Show', type: 'tv', year: '2020', tmdb: '7', share: 'hianime:x', language: 'en', audio: '', season: '1', episode: '4' });
}
assert.equal((await captions([line('English', 'a'), line('English', 'half'), line('English', 'b')], { a: '', half: srt, b: srt })).text, srt, 'the next when one is empty or only half read');
assert.equal((await captions([line('English', 'signs', 'English Signs')], { signs: ass })).text, null, 'none rather than only the signs');
{
	const both = [line('English', 'en'), line('German', 'de')];
	const german = { languages: ['de', 'en'], dub: true, tmdb: 0 };
	const { text, asked } = await captions(both, { en: srt, de: `${srt}\n2\n00:00:05,000 --> 00:00:06,000\nJa.\n` }, german);
	assert.match(text, /Ja\./, 'their own language first');
	assert.deepEqual([asked[0].searchParams.get('language'), asked[0].searchParams.get('audio'), asked[0].searchParams.get('tmdb')], ['de', 'dub', '']);
	assert.equal((await captions([line('English', 'en')], { en: srt }, german)).text, srt, 'then English');
	assert.equal((await captions([line('English', 'en')], { en: srt }, { ...german, languages: ['de'] })).text, null, 'unless they said not to');
	assert.equal((await captions(both, { en: srt }, null)).text, srt, 'one asked for before this was kept: English');
}
console.log('PASS captions come in that language, anime’s official ones too');
