/**
 * Multilingual additions: MangaDex (languages, chapter feeds, page images), MangaDex's place in a
 * manga's sources, the Audio setting beside Catalog's language, and TDTChannels' live channels.
 * All from stand-in answers; nothing is asked of the sites.  node scripts/dev/multilang-test.mjs
 */
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const manga = await import('../../src/lib/manga.ts');
const languages = await import('../../src/lib/i18n/languages.ts');

/* ------------------------------------------------ MangaDex locales and links */

assert.deepEqual(manga.mangaDexLocales('es'), ['es-la', 'es'], 'Latin American Spanish chapters first, then Spain');
assert.deepEqual(manga.mangaDexLocales('ES'), ['es-la', 'es']);
assert.deepEqual(manga.mangaDexLocales('es-la'), ['es-la', 'es']);
assert.deepEqual(manga.mangaDexLocales('pt-BR'), ['pt-br', 'pt'], 'Brazil first, then Portugal');
assert.deepEqual(manga.mangaDexLocales('zh-cn'), ['zh', 'zh-hk']);
assert.deepEqual(manga.mangaDexLocales('fr'), ['fr']);
assert.deepEqual(manga.mangaDexLocales(''), ['en']);
assert.equal(manga.mangaDexLanguageName('es-la'), 'Spanish (Latin American)');
assert.equal(manga.mangaDexLanguageName('pt-br'), 'Portuguese (Brazil)');
assert.equal(manga.mangaDexLanguageName('tr'), 'Turkish');
const href = manga.mangaHref('Frieren', 2020, 'mangadex', undefined, 'mangadex:abc', 118586, 'es-la');
const hrefUrl = new URL('http://catalog' + href);
assert.deepEqual([hrefUrl.searchParams.get('source'), hrefUrl.searchParams.get('edition'), hrefUrl.searchParams.get('lang')], ['mangadex', 'mangadex:abc', 'es-la']);
console.log('MangaDex locales, names and links');

/* ------------------------------------------------ MangaDex provider */

{
	const mdId = '11111111-2222-3333-4444-555555555555';
	const mdId2 = '22222222-2222-4222-8222-222222222222';
	const chFallback = '12121212-0000-4000-8000-000000000007';
	const chA = 'aaaaaaaa-0000-4000-8000-000000000001';
	const chB = 'bbbbbbbb-0000-4000-8000-000000000002';
	const chExt = 'cccccccc-0000-4000-8000-000000000003';
	const chSide = 'dddddddd-0000-4000-8000-000000000004';
	const chEn = 'eeeeeeee-0000-4000-8000-000000000005';
	const chRetry = 'ffffffff-0000-4000-8000-000000000006';
	const mdCoverFile = 'cover-file.jpg';
	const calls = [];
	const feedCalls = [];
	const atHomeCalls = [];
	const imageCalls = [];
	const hashA = '0123456789abcdef0123456789abcdef';
	const hashR1 = '11111111111111111111111111111111';
	const hashR2 = '22222222222222222222222222222222';
	const imageBytes = new Uint8Array(32).fill(7);
	const row = (id, attributes, relationships = []) => ({ id, type: 'chapter', attributes, relationships });
	const chapterAttr = (language, chapter, title, pages, more = {}) => ({
		chapter, title, pages, translatedLanguage: language, publishAt: '2025-03-01T00:00:00+00:00', volume: '14', ...more
	});
	const mdFetch = async (address, init = {}) => {
		const url = new URL(String(address));
		const headers = init.headers ?? {};
		if (url.hostname === 'api.mangadex.org') {
			calls.push({ url: url.href, ua: headers['User-Agent'] ?? headers['user-agent'] });
			if (url.pathname === '/manga') {
				assert.equal(url.searchParams.get('title'), 'Frieren');
				assert.equal(url.searchParams.get('limit'), '12');
				assert.deepEqual(url.searchParams.getAll('contentRating[]'), ['safe', 'suggestive']);
				return Response.json({ data: [{
					id: mdId,
					attributes: {
						title: { 'ja-ro': 'Sousou no Frieren' },
						altTitles: [{ en: "Frieren: Beyond Journey's End" }, { en: '  ' }],
						description: { en: 'A [mage](https://example.test) **travels** with *friends*.' },
						year: 2020,
						tags: [{ attributes: { name: { en: 'Long Strip' } } }],
						availableTranslatedLanguages: ['en']
					},
					relationships: [{ type: 'cover_art', attributes: { fileName: mdCoverFile } }]
				}] });
			}
			if (url.pathname === `/manga/${mdId}`) {
				return Response.json({ data: {
					id: mdId,
					attributes: {
						title: { 'ja-ro': 'Sousou no Frieren' },
						altTitles: [{ en: "Frieren: Beyond Journey's End" }],
						description: { en: 'Détail **synopsis** de Frieren.' },
						year: 2020,
						tags: [{ attributes: { name: { en: 'Long Strip' } } }],
						availableTranslatedLanguages: ['pt-br', 'tr', 'es-la', 'en', 'zh-hk']
					},
					relationships: [{ type: 'cover_art', attributes: { fileName: 'detail-cover.jpg' } }]
				} });
			}
			if (url.pathname === `/manga/${mdId2}`) {
				return Response.json({ data: {
					id: mdId2,
					attributes: {
						title: { en: 'Fallback Test' }, altTitles: [], description: {}, year: 2021, tags: [],
						availableTranslatedLanguages: ['en', 'fr', 'de']
					},
					relationships: []
				} });
			}
			if (url.pathname === `/manga/${mdId2}/feed`) {
				const locale = url.searchParams.get('translatedLanguage[]');
				feedCalls.push(`${mdId2}:${locale}`);
				if (locale === 'de') {
					return Response.json({ total: 1, data: [row(chFallback, chapterAttr('de', '1', 'Kapitel eins', 6, { publishAt: null, volume: null }))] });
				}
				return Response.json({ total: 0, data: [] });
			}
			if (url.pathname === `/manga/${mdId}/feed`) {
				assert.equal(url.searchParams.get('limit'), '500');
				assert.deepEqual(url.searchParams.getAll('contentRating[]'), ['safe', 'suggestive', 'erotica', 'pornographic']);
				const locale = url.searchParams.get('translatedLanguage[]');
				feedCalls.push(locale);
				if (locale === 'es-la') {
					return Response.json({ total: 5, data: [
						row(chA, chapterAttr('es-la', '140', 'El baile', 20)),
						row(chB, chapterAttr('es-la', '140', 'El baile', 22, { volume: '14' })),
						row(chExt, chapterAttr('es-la', '141', 'External', 24, { externalUrl: 'https://mangadex.org/chapter/x' })),
						row(chSide, chapterAttr('es-la', '', 'Side story', 8, { volume: null, publishAt: null })),
						row('99999999-0000-4000-8000-000000000009', chapterAttr('en', '99', 'Wrong language', 12))
					] });
				}
				if (locale === 'en') {
					return Response.json({ total: 1, data: [row(chEn, chapterAttr('en', '1', 'The Journey', 10, { publishAt: '2024-01-02T00:00:00+00:00', volume: null }))] });
				}
				return Response.json({ total: 0, data: [] });
			}
			if (url.pathname === `/at-home/server/${chB}`) {
				atHomeCalls.push(chB);
				return Response.json({ baseUrl: 'https://uploads.mangadex.org/', chapter: { hash: hashA, data: ['p1.png', 'p2.png'], dataSaver: ['s1.jpg'] } });
			}
			if (url.pathname === `/at-home/server/${chEn}`) {
				atHomeCalls.push(chEn);
				return Response.json({ baseUrl: 'https://uploads.mangadex.org', chapter: { hash: hashA, data: ['en1.png'], dataSaver: [] } });
			}
			if (url.pathname === `/at-home/server/${chRetry}`) {
				atHomeCalls.push(chRetry);
				const first = atHomeCalls.filter((one) => one === chRetry).length === 1;
				return Response.json({ baseUrl: 'https://uploads.mangadex.org', chapter: { hash: first ? hashR1 : hashR2, data: ['page.png'], dataSaver: [] } });
			}
			throw new Error(`Unexpected MangaDex API address: ${url.href}`);
		}
		if (url.hostname === 'uploads.mangadex.org') {
			imageCalls.push({ url: url.href, headers });
			if (url.pathname === `/data/${hashR1}/page.png`) return new Response('no', { status: 403 });
			return new Response(imageBytes, { status: 200, headers: { 'content-type': 'image/png; charset=binary' } });
		}
		throw new Error(`Unexpected address: ${url.href}`);
	};
	globalThis.fetch = mdFetch;
	const providers = loadTs('src/lib/server/mangaProviders.ts', {
		'node:child_process': { execFile: () => {} },
		'node:path': { join: (...parts) => parts.join('/') },
		'node:util': { promisify: (fn) => fn },
		'../manga': manga,
		'./electron-fetch': { electronClearanceCookies: async () => [], electronSiteFetch: async () => null, electronSiteFetchBytes: async () => null, electronSitePage: async () => null, electronSitePageFetch: async () => null },
		'./mangaAtsumaru': { atsuChapters: () => [], atsuPages: () => [], atsuTitles: () => [] },
		'./pageText': { decodeText: (text) => text }
	});

	// Search: Catalog's own User-Agent, the English title from altTitles, markdown taken out of the blurb.
	const found = await providers.searchMangaSource('mangadex', 'Frieren');
	assert.equal(found.length, 1);
	const hit = found[0];
	assert.equal(hit.source, 'mangadex');
	assert.equal(hit.id, mdId);
	assert.equal(hit.title, "Frieren: Beyond Journey's End");
	assert.equal(hit.description, 'A mage travels with friends.');
	assert.equal(hit.year, 2020);
	assert.equal(hit.longStrip, true);
	assert.equal(hit.cover, `/api/manga/cover?id=${mdId}&file=${encodeURIComponent(mdCoverFile)}&size=512`);
	assert.equal(calls[0].ua, 'Catalog/1.0 (+https://github.com/r5vx/catalog)', 'MangaDex refuses a browser User-Agent from a script');

	// A title by id, for pinned editions; a bad id asks nothing.
	const callsBefore = calls.length;
	const byId = await providers.mangaDexTitleById(mdId);
	assert.deepEqual([byId?.id, byId?.title], [mdId, "Frieren: Beyond Journey's End"]);
	assert.equal(await providers.mangaDexTitleById('not-an-id'), null);
	assert.equal(calls.length, callsBefore + 1, 'only the valid id was asked for');

	// Spanish chapters: es-la first, duplicate chapter keeps the longer copy, external chapter and
	// other languages left out, an unnumbered chapter keeps its title.
	const base = { source: 'mangadex', id: mdId, title: 'Frieren', cover: '' };
	const es = await providers.mangaSourceSeries({ ...base, lang: 'es' });
	assert.equal(es.title.lang, 'es-la');
	assert.deepEqual(es.title.languages, ['en', 'zh-hk', 'pt-br', 'es-la', 'tr'], 'English first, then alphabetically, for the picker');
	assert.equal(es.title.description, 'Détail synopsis de Frieren.');
	assert.equal(es.title.cover, `/api/manga/cover?id=${mdId}&file=detail-cover.jpg&size=512`);
	assert.deepEqual(es.chapters.map((c) => [c.id, c.number, c.label, c.pages, c.volume, c.out]), [
		[chB, 140, 'Chapter 140 · El baile', 22, 14, '2025-03-01'],
		[chSide, null, 'Side story', 8, undefined, undefined]
	]);
	assert.deepEqual(feedCalls, ['es-la'], 'the first locale with chapters is used, and its empty fallbacks are not asked');
	const feedCount = feedCalls.length;
	await providers.mangaSourceSeries({ ...base, lang: 'es' });
	assert.equal(feedCalls.length, feedCount, 'a chapter feed that just answered is kept');

	// Dutch has no chapters here: English is the fallback.
	const nl = await providers.mangaSourceSeries({ ...base, lang: 'nl' });
	assert.equal(nl.title.lang, 'en');
	assert.deepEqual(nl.chapters.map((c) => [c.id, c.number, c.label, c.volume, c.out]), [[chEn, 1, 'Chapter 1 · The Journey', undefined, '2024-01-02']]);
	assert.deepEqual(feedCalls.slice(feedCount), ['nl', 'en']);
	assert.equal(es.chapters.length, 2, 'the earlier series was not changed');

	// English and French are external-only here: the first listed language with chapters (German) is shown.
	const editions = await providers.mangaSourceSeries({ source: 'mangadex', id: mdId2, title: 'Fallback Test', cover: '', lang: 'en' });
	assert.equal(editions.title.lang, 'de');
	assert.deepEqual(editions.chapters.map((c) => [c.id, c.number, c.label, c.pages]), [[chFallback, 1, 'Chapter 1 · Kapitel eins', 6]]);
	assert.deepEqual(editions.title.languages, ['en', 'fr', 'de'], 'the picker still starts with English, then alphabetical by name');
	assert.deepEqual(feedCalls.filter((one) => one.startsWith(mdId2)).map((one) => one.slice(mdId2.length + 1)), ['en', 'fr', 'de']);

	// Pages and pictures through Catalog's proxy; the at-home server is kept.
	const pages = await providers.mangaSourcePages(es.title, es.chapters[0]);
	assert.deepEqual(pages.map((p) => p.url), [`/api/manga/mangadex/${chB}/0`, `/api/manga/mangadex/${chB}/1`]);
	const picture = await providers.mangaDexImage(chB, 1);
	assert.equal(picture?.type, 'image/png');
	assert.deepEqual([...picture.bytes], [...imageBytes]);
	assert.equal(atHomeCalls.filter((one) => one === chB).length, 1, 'pages and pictures share one at-home answer');
	assert.equal(imageCalls.at(-1).url, `https://uploads.mangadex.org/data/${hashA}/p2.png`);
	assert.equal(imageCalls.at(-1).headers['User-Agent'], 'Catalog/1.0 (+https://github.com/r5vx/catalog)');
	assert.equal(imageCalls.at(-1).headers.Referer, 'https://mangadex.org/');
	assert.equal(await providers.mangaDexImage(chB, 9), null, 'past the last page');
	assert.equal(await providers.mangaDexImage('not-a-uuid', 0), null);
	assert.equal(await providers.mangaSourcePages({ ...es.title, id: 'nope' }, es.chapters[0]).then((p) => p.length), 0);

	// An image server that refuses the first at-home server: one fresh at-home answer, then the picture.
	const retryBefore = atHomeCalls.filter((one) => one === chRetry).length;
	const retried = await providers.mangaDexImage(chRetry, 0);
	assert.deepEqual([...retried.bytes], [...imageBytes]);
	assert.equal(atHomeCalls.filter((one) => one === chRetry).length - retryBefore, 2);
	assert.deepEqual(imageCalls.slice(-2).map((c) => new URL(c.url).pathname), [`/data/${hashR1}/page.png`, `/data/${hashR2}/page.png`]);

	await assert.rejects(() => providers.mangaSourceSeries({ ...base, id: 'not-a-uuid' }), /Invalid MangaDex manga/);
	await assert.rejects(() => providers.mangaSourceSeries({ ...base, id: '99999999-9999-4999-8999-999999999999' }), (error) => error.message === 'MangaDex unavailable');
	console.log('MangaDex search, feed languages, fallback, pages and images');
}

/* ------------------------------------------------ MangaDex among the manga sources */

{
	const mdId = '11111111-2222-3333-4444-555555555555';
	let prefs = { ...languages.DEFAULT_PREFS };
	const calls = [];
	const providers = {
		mangaDexTitleById: async (id) => (id === mdId ? { source: 'mangadex', id, title: 'Frieren', cover: '', year: 2020 } : null),
		searchMangaSource: async (source, query) => {
			calls.push([source, query]);
			if (source === 'mangadex') return [{ source: 'mangadex', id: 'search-hit', title: query, cover: '' }];
			if (source === 'weebcentral') return [{ source: 'weebcentral', id: 'w1', title: query, cover: '' }];
			return [];
		},
		mangaSourceSeries: async () => { throw new Error('not used here'); },
		mangaSourcePages: async () => []
	};
	const catalog = loadTs('src/lib/server/mangaCatalog.ts', {
		'../manga': manga,
		'../i18n/languages': languages,
		'./audioLanguage': { languagePrefs: () => prefs },
		'./kept': { remembered: (fn) => fn },
		'./mangaProviders': providers
	});

	assert.equal(catalog.defaultMangaLanguage(), 'en');
	prefs = { ...prefs, subtitles: 'es' };
	assert.equal(catalog.defaultMangaLanguage(), 'es', 'the subtitle language, when set apart');
	prefs = { ...prefs, app: 'de', subtitles: '' };
	assert.equal(catalog.defaultMangaLanguage(), 'de', 'else Catalog’s own language');

	// A pinned MangaDex card opens that MangaDex entry, in the chapter language asked for.
	let searched = calls.length;
	const pinned = await catalog.mangaCopyOn('mangadex', 'Frieren', undefined, `mangadex:${mdId}`, undefined, 'es');
	assert.deepEqual([pinned?.id, pinned?.lang], [mdId, 'es']);
	assert.equal(calls.length, searched, 'a pinned entry is fetched by id, not searched by name');
	const pinnedDefault = await catalog.mangaCopyOn('mangadex', 'Frieren', undefined, `mangadex:${mdId}`, undefined);
	assert.equal(pinnedDefault.lang, 'de', 'without a language, the profile’s own');
	const named = await catalog.mangaCopyOn('mangadex', 'Some Manga', undefined, undefined, undefined, 'fr');
	assert.deepEqual([named?.id, named?.lang], ['search-hit', 'fr'], 'found by name and stamped with the language');
	const other = await catalog.mangaCopyOn('weebcentral', 'Some Manga', undefined, `mangadex:${mdId}`, undefined, 'fr');
	assert.equal(other?.source, 'weebcentral');
	assert.equal('lang' in other, false, 'other sites have one language to show');
	prefs = { ...prefs, subtitles: 'pt' };
	const namedDefault = await catalog.mangaCopyOn('mangadex', 'Some Manga', undefined, undefined, undefined);
	assert.equal(namedDefault.lang, 'pt');
	const lookups = (await Promise.all(catalog.mangaCopyLookups('Some Manga', undefined, `mangadex:${mdId}`, undefined, 'es').map(async (one) => ({ source: one.source, copy: await one.copy }))));
	assert.equal(lookups.length, Object.keys(manga.mangaSources).length);
	assert.deepEqual(lookups.find((one) => one.source === 'mangadex')?.copy?.lang, 'es');

	// Which site's chapters the page opens on.
	const chapters = (count, from = 1) => Array.from({ length: count }, (_, i) => ({ id: `c${from + i}`, number: from + i, label: `Chapter ${from + i}` }));
	const series = (source, lang, count) => ({
		title: { source, id: `${source}-${lang ?? 'one'}`, title: 'X', cover: '', ...(lang ? { lang } : {}) },
		chapters: chapters(count), pieces: []
	});
	const picked = (list) => catalog.pickBestSeries(list)?.title.id;
	assert.equal(picked([series('weebcentral', undefined, 100), series('mangadex', 'es', 10)]), 'mangadex-es', 'the profile’s Spanish chapters beat a longer English list');
	assert.equal(picked([series('weebcentral', undefined, 100), series('mangadex', 'es', 5)]), 'mangadex-es', 'five chapters are enough to count as a real Spanish copy');
	assert.equal(picked([series('weebcentral', undefined, 100), series('mangadex', 'es', 4)]), 'weebcentral-one', 'two stray chapters do not');
	assert.equal(picked([series('weebcentral', undefined, 100), series('mangadex', 'en', 110)]), 'mangadex-en', 'English MangaDex competes by length like the others');
	assert.equal(picked([series('mangadex', 'en', 100), series('weebcentral', undefined, 100)]), 'weebcentral-one', 'a tie goes to the site’s order (Weeb Central first)');
	assert.equal(catalog.pickBestSeries([]), null);
	console.log('MangaDex copies, the profile’s manga language, and which site’s chapters open');
}

/* ------------------------------------------------ Audio language */

{
	const store = new Map();
	const db = {
		getOrderCache: (key) => store.get(key),
		saveOrderCache: (key, value, at) => store.set(key, { value: JSON.parse(JSON.stringify(value)), at })
	};
	let who = 0;
	const audio = loadTs('src/lib/server/audioLanguage.ts', {
		'./db/queries': db,
		'./profile': { currentProfile: () => who },
		'./sources/movy': { MOVY_DUB_NAMES: { es: 'Spanish', fr: 'French', de: 'German', hi: 'Hindi' } },
		'$lib/i18n/languages': languages
	});
	assert.equal(languages.DEFAULT_PREFS.audio, '', 'Audio starts as Catalog’s language');
	assert.equal(audio.dubLanguage(), 'en');
	assert.equal(audio.audioLanguage(), '', 'English has no Movy dub copy');
	audio.saveLanguagePrefs({ app: 'de' });
	assert.deepEqual([audio.dubLanguage(), audio.audioLanguage()], ['de', 'de'], 'left on Same as Catalog, it follows the app language');
	audio.saveLanguagePrefs({ audio: 'es' });
	assert.deepEqual([audio.dubLanguage(), audio.audioLanguage()], ['es', 'es'], 'a picked audio language comes first');
	assert.equal(audio.audioLanguageName(audio.dubLanguage()), 'Spanish');
	audio.setAudioLanguage('fr');
	assert.deepEqual([audio.dubLanguage(), audio.audioLanguage()], ['fr', 'fr']);
	audio.setAudioLanguage('');
	assert.equal(audio.dubLanguage(), 'de', 'an empty Audio setting follows Catalog’s language again');
	audio.saveLanguagePrefs({ app: 'ja', audio: 'pt' });
	assert.deepEqual([audio.dubLanguage(), audio.audioLanguage(), audio.audioLanguageName(audio.dubLanguage())], ['pt', '', 'Portuguese'], 'any language can be chosen, even one Movy has no dub for');
	audio.setAudioLanguage('not-a-language');
	assert.equal(audio.dubLanguage(), 'ja', 'an unknown language is ignored');
	who = 7;
	audio.saveLanguagePrefs({ audio: 'hi' });
	assert.deepEqual([audio.dubLanguage(7), audio.audioLanguage(7), audio.dubLanguage(0)], ['hi', 'hi', 'ja'], 'each profile has its own');
	store.set('audio-language|9', { value: 'fr', at: 1 });
	who = 9;
	assert.deepEqual([audio.dubLanguage(), audio.audioLanguage()], ['en', ''], 'an older saved audio choice does not override the Audio setting');
	audio.saveLanguagePrefs({ subtitles: 'es' });
	assert.equal(audio.subtitleLanguageName(), 'Spanish');
	const read = languages.readPrefs({ app: 'fr', audio: 'es', subtitles: 'de', dub: 'it' });
	assert.deepEqual([read.app, read.audio, read.subtitles, read.dub], ['fr', 'es', 'de', 'it']);
	assert.equal(languages.readPrefs({ app: 'fr', audio: 'nope' }).audio, '');
	console.log('Audio setting: per profile, a picked language first, else Catalog’s own');
}

/* ------------------------------------------------ TDTChannels live channels */

function dbFor(store) {
	return {
		getOrderCache: (key) => store.get(key),
		saveOrderCache: (key, value, at) => store.set(key, { value: JSON.parse(JSON.stringify(value)), at })
	};
}
const tdtSource = (store, fetchImpl) => {
	globalThis.fetch = fetchImpl;
	return loadTs('src/lib/server/sources/tdtchannels.ts', {
		'../db/queries': dbFor(store),
		'$lib/live': { sportOf: () => null }
	}).tdtChannels;
};

{
	const option = (url, format = 'm3u8', more = {}) => ({ format, url, res: null, lang: null, ...more });
	const tdtJson = {
		countries: [
			{ name: 'Spain', ambits: [
				{ name: 'Generalistas', channels: [
					{ name: 'La 1', options: [
						option('https://rtve.test/la1.m3u8'),
						option('https://mpd.test/la1.mpd', 'mpd'),
						option('https://ads.test/la1.m3u8?x=[LMT]'),
						option('https://rtve.test/la1.m3u8'),
						option('http://insecure.test/la1.m3u8')
					] },
					{ name: 'No stream', options: [option('https://youtube.test/live', 'youtube')] }
				] },
				{ name: 'Cataluña', channels: [
					{ name: '3Cat', options: [
						option('https://cat.test/0.m3u8'),
						option('https://cat.test/[X].m3u8'),
						...Array.from({ length: 6 }, (_, i) => option(`https://cat.test/${i + 1}.m3u8`)),
						option('https://cat.test/0.m3u8')
					] }
				] }
			] },
			{ name: 'International', ambits: [
				{ name: 'Int. Europa', channels: [
					{ name: 'DW English', options: [option('https://dw.test/live/index.m3u8')] },
					{ name: 'La 1', options: [option('https://int.test/la1.m3u8')] }
				] }
			] }
		]
	};
	const asked = [];
	let fetched = 0;
	const fetchOk = async (address, init = {}) => {
		fetched++;
		asked.push({ address: String(address), headers: init.headers ?? {} });
		return Response.json(tdtJson);
	};
	const store = new Map();
	const tdt = tdtSource(store, fetchOk);
	assert.deepEqual(await tdt.games(100), [], 'TDTChannels has channels only, no games');
	assert.equal(fetched, 1);
	assert.deepEqual([asked[0].address, asked[0].headers.Referer, asked[0].headers['User-Agent'].startsWith('Mozilla/5.0')], ['https://www.tdtchannels.com/lists/tv.json', 'https://www.tdtchannels.com/', true]);

	const channels = await tdt.channels();
	assert.equal(tdt.waiting(), false);
	assert.deepEqual(
		channels.map((c) => [c.name, c.country]).sort(),
		[['3Cat', 'Spain'], ['DW English', 'International'], ['La 1', 'International'], ['La 1', 'Spain']],
		'each country’s channels as their own, the same name twice in two countries'
	);
	assert.equal(new Set(channels.map((c) => c.id)).size, 4);
	assert.ok(channels.every((c) => c.id >= 5_000_000 && c.id < 6_000_000));
	const of = (name, country) => channels.find((c) => c.name === name && c.country === country);
	const la1 = of('La 1', 'Spain');
	const intl = of('La 1', 'International');
	const cat = of('3Cat', 'Spain');
	assert.ok(la1 && intl && cat && of('DW English', 'International'));
	assert.ok(la1.id !== intl.id, 'the two La 1s have their own numbers');
	assert.equal(await tdt.games(100).then(() => fetched), 1, 'the list is kept six hours');

	const link = await tdt.link(la1.id);
	assert.equal(link.url, 'https://rtve.test/la1.m3u8', 'the cleanest https playlist only (bracketed ad URLs, http and other formats left out)');
	assert.equal(link.headers.Referer, 'https://www.tdtchannels.com/');
	assert.ok(link.until > Date.now() + 9 * 60_000 && link.until <= Date.now() + 10 * 60_000);
	tdt.trouble(la1.id);
	assert.equal((await tdt.link(la1.id)).url, 'https://rtve.test/la1.m3u8', 'a channel with one server stays on it');
	assert.equal((await tdt.link(intl.id)).url, 'https://int.test/la1.m3u8');

	// A channel with several servers: the next one after each trouble, up to six, then back to the first.
	const seen = [];
	for (let i = 0; i < 7; i++) {
		seen.push((await tdt.link(cat.id)).url);
		if (i < 6) tdt.trouble(cat.id);
	}
	assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 0].map((i) => `https://cat.test/${i}.m3u8`));
	assert.equal(tdt.lists(la1.id), true);
	assert.equal(tdt.lists(intl.id), true);
	const unused = Array.from({ length: 2000 }, (_, i) => 5_000_000 + i).find((id) => !channels.some((c) => c.id === id));
	assert.equal(tdt.lists(unused), false);
	assert.equal(await tdt.link(unused), null);
	assert.equal(tdt.state().channels, 4);
	assert.equal(tdt.state().trouble, '');
	assert.ok(tdt.state().updatedAt > 0);
	assert.equal(fetched, 1);

	// The same list again: the same channel numbers, so saved and recent channels keep working after a restart or list refresh.
	let again = 0;
	const tdtAgain = tdtSource(new Map(), async () => (again++, Response.json(tdtJson)));
	await tdtAgain.games(100);
	assert.equal(again, 1);
	assert.deepEqual((await tdtAgain.channels()).map((c) => [c.id, c.name, c.country]), channels.map((c) => [c.id, c.name, c.country]));

	// Kept in the library: a fresh start has the channels before (or without) asking the site.
	let keptAsked = 0;
	const kept = tdtSource(store, async () => { keptAsked++; throw new TypeError('offline'); });
	assert.deepEqual(await kept.games(100), []);
	assert.equal(keptAsked, 0, 'kept and fresh: the site is not asked');
	assert.deepEqual((await kept.channels()).map((c) => [c.id, c.name, c.country]), channels.map((c) => [c.id, c.name, c.country]));
	assert.equal((await kept.link(cat.id)).url, 'https://cat.test/0.m3u8', 'a fresh copy starts again at the first server');

	// An old kept list and the site down: the old channels still show, and the site is asked at most once a minute.
	const stale = new Map([['tdt-channels-v1', {
		value: { rows: [{ id: 5_000_123, name: 'Old channel', country: 'Spain', urls: ['https://old.test/live.m3u8', 'https://old2.test/live.m3u8'] }] },
		at: Date.now() - 7 * 60 * 60_000
	}]]);
	let tries = 0;
	const offline = async () => { tries++; throw new TypeError('offline'); };
	const old = tdtSource(stale, offline);
	assert.deepEqual(await old.games(100), []);
	assert.equal(tries, 1);
	assert.deepEqual((await old.channels()).map((c) => [c.id, c.name, c.country]), [[5_000_123, 'Old channel', 'Spain']]);
	assert.equal(old.state().trouble, 'offline');
	assert.equal((await old.link(5_000_123)).url, 'https://old.test/live.m3u8');
	old.trouble(5_000_123);
	assert.equal((await old.link(5_000_123)).url, 'https://old2.test/live.m3u8');
	await old.games(100);
	assert.equal(tries, 1, 'a minute’s rest after a failed ask');

	// A list with nothing usable in it says why.
	let emptyTries = 0;
	const empty = tdtSource(new Map(), async () => (emptyTries++, Response.json({ countries: [] })));
	assert.deepEqual(await empty.games(100), []);
	assert.deepEqual(await empty.channels(), []);
	assert.equal(empty.state().trouble, 'no channels in the list');
	assert.equal(empty.state().channels, 0);
	assert.equal(await empty.link(5_000_001), null);
	await empty.games(100);
	assert.equal(emptyTries, 1);
	console.log('TDTChannels: Spain and International channels, their clean playlists, kept and retried in turn');
}

/* ------------------------------------------------ Weeb Central and Toonkotsu current site formats */

{
	const priorFetch = globalThis.fetch;
	const searches = [];
	globalThis.fetch = async (address) => {
		const url = new URL(String(address));
		if (url.hostname === 'weebcentral.com' && url.pathname === '/search/data') {
			const text = url.searchParams.get('text') ?? '';
			searches.push(text);
			if (text === 'Mieruko-chan') return new Response('<div role="alert" class="alert alert-warning"><span>No results found</span></div>');
			if (text === 'Mieruko chan') return new Response('<article class="bg-base-300 flex gap-4 p-4"><a href="https://weebcentral.com/series/01J76XYD3082FSG4AVMFK52KCD/Mieruko-chan"><img src="https://temp.compsci88.com/cover/fallback/01J76XYD3082FSG4AVMFK52KCD.jpg" alt="Mieruko-chan cover"></a></article>');
			return new Response('<div role="alert"><span>No results found</span></div>');
		}
		throw new Error(`unexpected fetch ${url.href}`);
	};
	try {
		const providers = loadTs('src/lib/server/mangaProviders.ts', {
			'node:child_process': { execFile: () => {} },
			'node:path': { join: (...parts) => parts.join('/') },
			'node:util': { promisify: (fn) => fn },
			'../manga': manga,
			'./electron-fetch': { electronClearanceCookies: async () => [], electronSiteFetch: async () => null, electronSiteFetchBytes: async () => null, electronSitePage: async () => null, electronSitePageFetch: async () => null },
			'./mangaAtsumaru': { atsuChapters: () => [], atsuPages: () => [], atsuTitles: () => [] },
			'./pageText': { decodeText: (text) => text }
		});
		const weebFound = await providers.searchMangaSource('weebcentral', 'Mieruko-chan');
		assert.deepEqual(searches, ['Mieruko-chan', 'Mieruko chan'], 'punctuation-cleared search is tried when the literal query finds nothing');
		assert.equal(weebFound[0]?.id, '01J76XYD3082FSG4AVMFK52KCD/Mieruko-chan');

		const cards = providers.toonkotsuSearchTitles({
			items: [
				{ id: 'w70xnn4ax', title: 'Mieruko-chan', cover: 'bb4e8530108cb2451fa72dd2d790d12ec5331c68.jpg', year: 2018, originalLanguage: 'ja', tagNames: ['Comedy'] },
				{ id: 'bad', title: 'Ignored' },
				{ id: 'wceqw7p67', title: 'Mieruko-chan Official Comic Anthology', cover: '', year: 2021 }
			]
		});
		assert.deepEqual(cards.map((one) => [one.id, one.title, one.year, one.cover]), [
			['w70xnn4ax', 'Mieruko-chan', 2018, '/api/manga/toonkotsu/cover/w70xnn4ax/bb4e8530108cb2451fa72dd2d790d12ec5331c68.jpg'],
			['wceqw7p67', 'Mieruko-chan Official Comic Anthology', 2021, '']
		]);
		const series = providers.toonkotsuSeries(
			'<meta property="og:description" content="A girl sees ghosts."><img src="https://img.toonkotsu.com/api/cover/w70xnn4ax/ed-e-8d55a3c4.webp?s=512">',
			{ source: 'toonkotsu', id: 'w70xnn4ax', title: 'Mieruko-chan', cover: '' },
			[
				{ id: 'w70xnn4ax~x~4iugw74pjwd5~ch0001', number: '1', pages: 17, date: '2018-11-27T00:00:00.000Z' },
				{ id: 'w70xnn4ax~x~blwdpx4dz4fb~ch0001', number: '1', pages: 17, alt: true },
				{ id: 'w70xnn4ax~x~jogtg6ulvg3r~ch0074', number: '74', volume: '15', pages: 30, date: '2026-11-23T00:00:00.000Z' }
			]
		);
		assert.equal(series.title.description, 'A girl sees ghosts.');
		assert.equal(series.title.cover, '/api/manga/toonkotsu/cover/w70xnn4ax/ed-e-8d55a3c4.webp');
		assert.deepEqual(series.chapters.map((one) => [one.id, one.number, one.pages, one.volume, one.out]), [
			['w70xnn4ax~x~4iugw74pjwd5~ch0001', 1, 17, undefined, '2018-11-27'],
			['w70xnn4ax~x~jogtg6ulvg3r~ch0074', 74, 30, 15, '2026-11-23']
		], 'alt uploads are skipped, and chapter pages/volume/date are kept');
		assert.ok(providers.toonkotsuAssetRequest('cover', 'w70xnn4ax', 'ed-e-8d55a3c4.webp'));
		assert.equal(providers.pictureType(Buffer.from('000000186674797061766966', 'hex')), 'image/avif');
		console.log('Manga sources: Weeb Central punctuation fallback and Toonkotsu JSON/chapter/cover formats passed');
	} finally {
		globalThis.fetch = priorFetch;
	}
}

/* ------------------------------------------------ Toonkotsu through /browse page fetches and the image CDN */

{
	const priorFetch = globalThis.fetch;
	const originalPlatform = process.platform;
	if (originalPlatform !== 'win32') Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
	globalThis.fetch = async (address) => { throw new Error(`unexpected network fetch ${address}`); };
	const calls = { warm: [], text: [], page: [], bytes: [] };
	const icon = Buffer.from('000000186674797061766966', 'hex');
	const chapterId = 'w70xnn4ax~x~4iugw74pjwd5~ch0001';
	const bodyFor = (url) => {
		if (url.includes('/api/browse')) return JSON.stringify({ items: [{ id: 'w70xnn4ax', title: 'Mieruko-chan', cover: 'bb4e8530108cb2451fa72dd2d790d12ec5331c68.jpg', year: 2018 }] });
		if (url.includes('/api/chapters/w70xnn4ax')) return JSON.stringify({ chapters: [
			{ id: chapterId, number: '1', pages: 17, date: '2018-11-27T00:00:00.000Z' },
			{ id: 'w70xnn4ax~x~blwdpx4dz4fb~ch0001', number: '1', pages: 17, alt: true },
			{ id: 'w70xnn4ax~x~jogtg6ulvg3r~ch0074', number: '74', volume: '15', pages: 30 }
		] });
		if (url === 'https://toonkotsu.com/manga/w70xnn4ax') return '<meta property="og:description" content="A girl sees ghosts."><img src="https://img.toonkotsu.com/api/cover/w70xnn4ax/ed-e-8d55a3c4.webp?s=512">';
		return null;
	};
	const loadProviders = (electron, execFile = (_cmd, _args, _opts, cb) => cb(new Error('curl refused'))) => loadTs('src/lib/server/mangaProviders.ts', {
		'node:child_process': { execFile },
		'node:path': { join: (...parts) => parts.join('/') },
		'node:util': { promisify: (fn) => (...args) => new Promise((resolve, reject) => fn(...args, (error, value) => error ? reject(error) : resolve(value))) },
		'../manga': manga,
		'./electron-fetch': electron,
		'./mangaAtsumaru': { atsuChapters: () => [], atsuPages: () => [], atsuTitles: () => [] },
		'./pageText': { decodeText: (text) => text }
	});
	const electron = {
		electronClearanceCookies: async () => ({ cookies: [{ domain: '.toonkotsu.com', value: 'cf-cookie' }], userAgent: 'test-agent' }),
		// The app's background session lookup is refused here; the /browse page's own fetch is what answers.
		electronSiteFetch: async (url) => { calls.text.push(url); return { status: 403, body: '<title>Just a moment...</title>', challenged: true }; },
		electronSiteFetchBytes: async (url) => { calls.bytes.push(url); return { status: 403, bytes: Buffer.from('Just a moment'), challenged: true, contentType: 'text/html' }; },
		electronSitePage: async (url, autoSolve, urgent) => {
			calls.warm.push([url, autoSolve, urgent]);
			return { status: 200, body: '<html>Browse</html>', challenged: false };
		},
		electronSitePageFetch: async (baseUrl, url, headers, method, body, autoSolve) => {
			calls.page.push([baseUrl, url, headers?.Accept, autoSolve]);
			const text = bodyFor(url);
			return text === null ? { status: 404, body: 'not found', challenged: false } : { status: 200, body: text, challenged: false };
		}
	};
	try {
		const providers = loadProviders(electron);
		const found = await providers.searchMangaSource('toonkotsu', 'Mieruko-chan');
		assert.deepEqual(calls.page[0], ['https://toonkotsu.com/browse', 'https://toonkotsu.com/api/browse?q=Mieruko-chan', 'application/json', true],
			'search uses the /api/browse JSON through a fetch made in the protected /browse page');
		assert.deepEqual(found.map((one) => [one.id, one.title, one.cover]), [['w70xnn4ax', 'Mieruko-chan', '/api/manga/toonkotsu/cover/w70xnn4ax/bb4e8530108cb2451fa72dd2d790d12ec5331c68.jpg']]);

		const series = await providers.mangaSourceSeries(found[0]);
		assert.equal(series.title.description, 'A girl sees ghosts.');
		assert.equal(series.title.cover, '/api/manga/toonkotsu/cover/w70xnn4ax/ed-e-8d55a3c4.webp');
		assert.deepEqual(series.chapters.map((one) => [one.number, one.pages, one.volume]), [[1, 17, undefined], [74, 30, 15]]);
		assert.deepEqual(calls.page.slice(1).map((one) => one[1]).sort(), [
			'https://toonkotsu.com/api/chapters/w70xnn4ax?lang=en',
			'https://toonkotsu.com/manga/w70xnn4ax'
		], 'the title page and chapter list are fetched inside /browse');
		assert.ok(calls.page.slice(1).every((one) => one[0] === 'https://toonkotsu.com/browse' && one[3] === true));

		const beforePages = calls.page.length;
		const pages = await providers.mangaSourcePages(series.title, series.chapters[0]);
		assert.equal(pages.length, 17);
		assert.deepEqual(pages.map((one) => one.url), Array.from({ length: 17 }, (_, index) => `/api/manga/toonkotsu/page/${chapterId}/${index}`));
		assert.equal(calls.page.length, beforePages, 'a chapter whose API row has its page count does not fetch the reader page');

		// The image CDN: a page URL redirects to the page CDN, whose picture is returned; no app session needed.
		const image = await (async () => {
			const curlProvider = loadProviders(electron, (_cmd, args, _opts, cb) => {
				const url = args[args.length - 1];
				if (url === `https://img.toonkotsu.com/api/page/${chapterId}/data/0`) cb(null, { stdout: Buffer.from('\n302 https://i.cloudsstrservices.top/p/AbC123') });
				else if (url === 'https://i.cloudsstrservices.top/p/AbC123') cb(null, { stdout: Buffer.concat([icon, Buffer.from('\n200 ')]) });
				else cb(new Error(`unexpected curl ${url}`));
			});
			return curlProvider.fetchToonkotsuImage(curlProvider.toonkotsuAssetRequest('page', chapterId, '0'));
		})();
		assert.equal(providers.pictureType(image), 'image/avif');
		const cover = await (async () => {
			const curlProvider = loadProviders(electron, (_cmd, args, _opts, cb) => {
				const url = args[args.length - 1];
				if (url === 'https://img.toonkotsu.com/api/cover/w70xnn4ax/ed-e-8d55a3c4.webp?s=512') cb(null, { stdout: Buffer.concat([icon, Buffer.from('\n200 ')]) });
				else cb(new Error(`unexpected curl ${url}`));
			});
			return curlProvider.fetchToonkotsuImage(curlProvider.toonkotsuAssetRequest('cover', 'w70xnn4ax', 'ed-e-8d55a3c4.webp'));
		})();
		assert.equal(providers.pictureType(cover), 'image/avif');

		// An unexpected redirect target is refused, and the app-session fallback warms /browse before its retry.
		const cold = { warmed: false };
		let warm = 0;
		const fallbackProvider = loadProviders({
			...electron,
			electronSitePage: async (url, autoSolve, urgent) => {
				warm++; cold.warmed = true;
				assert.deepEqual([url, autoSolve, urgent], ['https://toonkotsu.com/browse', true, true]);
				return { status: 200, body: '<html>Browse</html>', challenged: false };
			},
			electronSiteFetchBytes: async () => cold.warmed
				? { status: 200, bytes: icon, challenged: false, contentType: 'image/avif' }
				: { status: 403, bytes: Buffer.from('Just a moment'), challenged: true, contentType: 'text/html' }
		}, (_cmd, args, _opts, cb) => {
			const url = args[args.length - 1];
			if (url === `https://img.toonkotsu.com/api/page/${chapterId}/data/1`) cb(null, { stdout: Buffer.from('\n302 https://evil.test/p/x') });
			else cb(new Error(`unexpected curl ${url}`));
		});
		const fallbackImage = await fallbackProvider.fetchToonkotsuImage(fallbackProvider.toonkotsuAssetRequest('page', chapterId, '1'));
		assert.equal(fallbackProvider.pictureType(fallbackImage), 'image/avif');
		assert.equal(warm, 1, 'images retry through the app session after /browse is warmed');

		// A page still on the tkv gate answers the API with HTML: one more /browse page load gets the JSON.
		let gateTries = 0;
		const retryProvider = loadProviders({
			...electron,
			electronSitePageFetch: async (baseUrl, url) => {
				gateTries++;
				if (gateTries === 1) return { status: 200, body: '<html><script>document.cookie="tkv=1; path=/"</script><p>Please turn on JavaScript to read here.</p></html>', challenged: false };
				return { status: 200, body: bodyFor(url), challenged: false };
			}
		});
		const retried = await retryProvider.searchMangaSource('toonkotsu', 'Mieruko-chan');
		assert.equal(gateTries, 2, 'the cookie-gate HTML answer is not taken for a JSON result; the /browse fetch is retried once');
		assert.equal(retried[0]?.id, 'w70xnn4ax');
		console.log('Toonkotsu: protected /browse page fetches (search, series, chapters), chapter page counts and CDN images passed');
	} finally {
		globalThis.fetch = priorFetch;
		if (originalPlatform !== 'win32') Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true });
	}
}

console.log('multilingual: MangaDex, the Audio setting and TDTChannels all as they should be');
process.exit();
