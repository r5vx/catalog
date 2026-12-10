import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { runInNewContext } from 'node:vm';
import { groupMangaTitles, mangaChapterKey, mangaChapterLabel, mangaHref, matchingChapter, matchingMangaCopy, useMangaCoverFallback } from '../../src/lib/manga.ts';

registerHooks({ resolve(specifier, context, nextResolve) {
	return nextResolve(['../manga', '../homeBackdrop', './electron-fetch', './mangaAtsumaru'].includes(specifier) ? specifier + '.ts' : specifier, context);
} });
const { baseAdaptationLogo, baseMangaAdaptation, localizedManga } = await import('../../src/lib/server/mangaIdentity.ts');
const logo = (file_path, vote_count) => ({ file_path, width: 500, height: 125, iso_639_1: 'en', vote_average: 7, vote_count });
const arcLogo = logo('/arc.png', 100);
const bleachLogo = logo('/21zm3sP3j6rmpbZR3j0quusRe6h.png', 0);
assert.ok(baseAdaptationLogo(269, 30984, 2, [arcLogo, bleachLogo])?.endsWith(bleachLogo.file_path));
assert.equal(baseAdaptationLogo(269, 30984, 2, [arcLogo]), null);
assert.equal(baseAdaptationLogo(269, 99999, 1, [bleachLogo]), null);
assert.ok(baseAdaptationLogo(1, 99999, 1, [arcLogo, bleachLogo])?.endsWith(arcLogo.file_path));
assert.ok(baseAdaptationLogo(1, 99999, 2, [arcLogo])?.endsWith(arcLogo.file_path));
assert.ok(baseAdaptationLogo(1, 99999, 1, [bleachLogo])?.endsWith(bleachLogo.file_path));
const blueLock = { ...bleachLogo, file_path: '/frZHsrVO7BjhfoHeWRBebKTU5u7.png' };
assert.ok(baseAdaptationLogo(137822, 131041, 1, [arcLogo, blueLock])?.endsWith(blueLock.file_path));
assert.equal(baseAdaptationLogo(137822, 131041, 1, [arcLogo]), null);
console.log('PASS reviewed base logo beats an arc logo; other matched anime use TMDB home logo');
const { atsuChapters, atsuPages, atsuTitles, atsuPageAsset } = await import('../../src/lib/server/mangaAtsumaru.ts');
const {
	dotChapters, fetchToonkotsuImage, parseToonkotsuCurl, readMangaDotData, toonkotsuAssetRequest, toonkotsuImageType, toonkotsuPages,
	toonkotsuSeries, toonkotsuTitles, weebChapters, weebLatestUpdates
} = await import('../../src/lib/server/mangaProviders.ts');

const onePiece = { source: 'weebcentral', id: '1', title: 'One Piece', year: 1997 };
const dot = { ...onePiece, source: 'mangadot', id: '41', title: 'ONE PIECE' };
assert.deepEqual(groupMangaTitles([onePiece, dot, { ...dot, id: '2', title: 'One Piece (Fan Color)' },
	{ ...dot, id: '3', year: 2023 }]).map(group => group.map(row => row.id)), [['1', '41'], ['2'], ['3']]);
console.log('PASS matching merges provider copies but keeps different years and editions separate');

const [atsu] = atsuTitles({ hits: [
	{ document: { id: 'sVC2A', title: 'ONE PIECE', year: 1997, poster: '/static/posters/art.jpg', isAdult: false } },
	{ document: { id: 'other', title: 'Not for browse', isAdult: true } }
] });
assert.equal(atsu.cover, 'https://cdn.atsu.moe/static/posters/art.jpg');
assert.equal(groupMangaTitles([onePiece, atsu])[0].length, 2);
assert.deepEqual(atsuChapters({ chapters: [
	{ id: 'short', number: 1, pageCount: 2 }, { id: '9L82jefe', number: 1, title: 'Chapter 1: Dawn', pageCount: 57 },
	{ id: 'empty', number: 2, pageCount: 0 }
] }), [{ id: '9L82jefe', number: 1, label: 'Chapter 1 · Dawn' }]);
const entries = [1, 0].map(number => ({ image: '/static/pages/sVC2A/9L82jefe/' + number + '.webp', number }));
const read = { readChapter: { id: '9L82jefe', pages: entries } };
assert.equal(atsuPages(read, 'sVC2A', '9L82jefe')[0].url, 'https://cdn.atsu.moe/static/pages/sVC2A/9L82jefe/0.webp');
assert.deepEqual(atsuPages(read, 'elsewhere', '9L82jefe'), []);
entries[0].image = 'https://example.test' + entries[0].image;
assert.deepEqual(atsuPages(read, 'sVC2A', '9L82jefe'), []);
const scan = 'df554f25-8cb3-4232-a40d-097c5d984587';
const avif = '/static/pages/' + scan + '/e4caa929-270a-427b-b825-4130b16c71ad/36e3bdfd445e39e4.avif';
assert.equal(atsuPages({ readChapter: { id: 'RgNUWM', scanlationMangaId: scan, pages: [{ image: avif, number: 0 }] } }, 'sVC2A', 'RgNUWM')[0].url,
	'https://cdn.atsu.moe' + avif);
assert.equal(atsuPageAsset(avif.slice('/static/pages/'.length)), 'https://cdn.atsu.moe' + avif);
assert.equal(atsuPageAsset('sVC2A/9L82jefe/0.webp'), 'https://cdn.atsu.moe/static/pages/sVC2A/9L82jefe/0.webp');
for (const path of ['../9L82jefe/0.webp', 'sVC2A/9L82jefe/0.webp?query', 'https://example.test/0.webp', 'sVC2A/9L82jefe/file.svg'])
	assert.equal(atsuPageAsset(path), null);
console.log('PASS Atsumaru matches the correct edition and only returns a complete, ordered page list from its CDN');

const weeb = weebChapters('<a href="/chapters/01M90J88AA6N6JJXB1K4ZKJSP8"><span><img></span><span><span>Chapter 2</span></span></a>' +
	'<a href="/chapters/01M8DD2S0DH4GNQ9WC2SBN0DXD"><span>Chapter 1.5</span></a>');
const chapters = dotChapters([
	{ id: 1, source: 'user', chapter_number: 1.5, language: 'fr', page_count: 99 },
	{ id: 2, source: 'user', chapter_number: 1.5, language: 'en', page_count: 3 },
	{ id: 3, source: 'user', chapter_number: 1.5, language: 'en', page_count: 20 }
]);
assert.equal(weeb[0].number, 1.5);
assert.equal(matchingChapter(chapters, weeb[0])?.id, '3:user');
assert.equal(matchingChapter(chapters, weeb[1]), undefined);
assert.equal(mangaChapterKey(weeb[0]), mangaChapterKey(chapters[0]));
assert.equal(readMangaDotData(JSON.stringify([{ _1: 2 }, 'pages/SearchPage', { _3: 4 }, 'data', { _5: 6 }, 'name', 'One Piece']), 'SearchPage').name, 'One Piece');
console.log('PASS chapter switching matches exact numbers and MangaDot filters non-English copies');

const toonId = 'wwy15s41a';
const toonChapter = toonId + '~x~i3u3qk76dm3r~ch1201';
const cover = '101cc2fe5987520d8f47790c75223e382f52f997.jpg';
const [toon] = toonkotsuTitles(`<article data-card="${toonId}"><img src="/api/cover/${toonId}/${cover}?s=256"><h3 class="card-name">One Piece</h3></article>`);
assert.equal(toon.cover, `/api/manga/toonkotsu/cover/${toonId}/${cover}`);
assert.equal(groupMangaTitles([onePiece, dot, toon])[0].length, 3);
const details = toonkotsuSeries(`<a href="/read/${toonChapter}"><span>Ch. 1201</span><span>Title</span></a>`, toon);
assert.deepEqual(details.chapters[0], { id: toonChapter, number: 1201, label: 'Chapter 1201 · Title' });
const older = toonId + '~x~m5sk4j633b7w~ch0001';
assert.deepEqual(toonkotsuSeries('', toon, [
	{ id: toonChapter, number: 1201, pages: 18, lang: 'en' },
	{ id: older, pages: 50, lang: 'en' },
	{ id: older.replace('~x~', '~y~'), pages: 60, lang: 'fr' }
]).chapters.map(row => row.number), [1, 1201]);
const flight = '43:' + JSON.stringify([['$', '$L57', toonChapter, { manga: { id: toonId }, chapter: { id: toonChapter, pages: 18 } }]]);
const html = '<script>self.__next_f.push([1,' + JSON.stringify(flight + '\n') + '])</script>';
const toonPages = toonkotsuPages(html, toonChapter, toonId);
assert.equal(toonPages.length, 18);
assert.equal(toonPages.at(-1).url, `/api/manga/toonkotsu/page/${toonChapter}/17`);
assert.equal(toonkotsuPages(html, toonChapter, 'wother123').length, 0);
assert.deepEqual(toonkotsuAssetRequest('page', toonChapter, '0'), { path: `/api/page/${toonChapter}/data/0`, referer: '/read/' + toonChapter });
assert.equal(toonkotsuAssetRequest('cover', toonId, '../bad.jpg'), null);
assert.equal(toonkotsuAssetRequest('page', 'https://example.org', '0'), null);
assert.equal(toonkotsuImageType(Buffer.from('ffd8ffe00000000000000000', 'hex')), 'image/jpeg');
assert.equal(toonkotsuImageType(Buffer.from('<html>challenge</html>')), null);
console.log('PASS Toonkotsu merges matching titles, parses reader pages, and only proxies validated image routes');

const jpeg = Buffer.from('ffd8ffe0000000000000000a', 'hex');
const cdn = 'https://i.cloudsstrservices.top/p/test-token?e=123&u=test&s=other%2Bsignature%3D';
assert.deepEqual(parseToonkotsuCurl(Buffer.concat([jpeg, Buffer.from('\n200 ')])), jpeg);
assert.deepEqual(parseToonkotsuCurl(Buffer.from('Redirect body\n302 ' + cdn)), { location: cdn });
assert.throws(() => parseToonkotsuCurl(Buffer.from('\n302 ')), /Toonkotsu HTTP 302/);

const nativeFetch = globalThis.fetch;
const request = toonkotsuAssetRequest('page', toonChapter, '1');
const upstream = 'https://toonkotsu.com' + request.path;
const redirect = location => new Response(null, { status: 302, headers: { location } });
try {
	const calls = [];
	globalThis.fetch = async (url, options) => {
		assert.equal(options.redirect, 'manual');
		calls.push(url);
		return url === upstream ? redirect(cdn) : new Response(jpeg);
	};
	assert.deepEqual(await fetchToonkotsuImage(request), jpeg);
	assert.deepEqual(calls, [upstream, cdn]);

	globalThis.fetch = async url => {
		assert.equal(url, upstream);
		return new Response(jpeg);
	};
	assert.deepEqual(await fetchToonkotsuImage(request), jpeg);

	for (const location of [
		'http://i.cloudsstrservices.top/p/test-token',
		'https://i.cloudsstrservices.top.evil.test/p/test-token',
		'https://i.cloudsstrservices.top:444/p/test-token',
		'https://other@i.cloudsstrservices.top/p/test-token',
		'https://i.cloudsstrservices.top/not-an-image',
		'https://127.0.0.1/p/test-token'
	]) {
		globalThis.fetch = async url => {
			assert.equal(url, upstream);
			return redirect(location);
		};
		await assert.rejects(fetchToonkotsuImage(request), /Untrusted Toonkotsu image redirect/);
	}

	calls.length = 0;
	globalThis.fetch = async url => {
		calls.push(url);
		return redirect(url === upstream ? cdn : 'https://127.0.0.1/p/another-token');
	};
	await assert.rejects(fetchToonkotsuImage(request), /Unexpected Toonkotsu CDN redirect/);
	assert.deepEqual(calls, [upstream, cdn]);
} finally {
	globalThis.fetch = nativeFetch;
}
console.log('PASS Toonkotsu accepts direct bytes or one approved HTTPS CDN redirect and rejects other targets');

const alias = { ...dot, title: 'Wan Pīsu', cover: '' };
const duplicate = { ...alias, id: '8' };
const metadata = { id: 30013, title: 'One Piece', names: ['One Piece', 'Wan Pīsu'], genres: [], authors: [] };
assert.equal(matchingMangaCopy([alias], 'One Piece', 1997, undefined, metadata), alias);
assert.equal(matchingMangaCopy([alias, duplicate], 'One Piece', 1997, undefined, metadata), undefined);
assert.equal(matchingMangaCopy([alias, duplicate], 'One Piece', 1997, 'mangadot:8', metadata), duplicate);
assert.equal(matchingMangaCopy([alias], 'One Piece', 2023, undefined, metadata), undefined);
assert.equal(matchingMangaCopy([alias], 'One Piece', 1997, 'mangadot:8', metadata), undefined);
assert.equal(mangaHref('One Piece', 1997, 'weebcentral', 'abc', undefined, 30013), '/manga/One%20Piece?year=1997&source=weebcentral&chapter=abc&meta=30013');
assert.deepEqual(dotChapters([{ id: 8, source: 'scan', chapter_number: 12, volume_number: 3, language: 'en', page_count: 8 }])[0],
	{ id: '8:scan', number: 12, label: 'Chapter 12', volume: 3 });
console.log('PASS manga metadata aliases preserve distinct years and editions; volume data is retained');

const release = '<article data-tip="One Piece"><a href="/series/01J76XYGKXFS7P02HGKV96W4D4/One-Piece">' +
	'<img src="https://temp.compsci88.com/cover/one-piece.jpg" alt="One Piece cover"></a>' +
	'<a href="/chapters/01M9B50YF9M0Q14VB7FNNBMV89"><span>Chapter 1201</span><time datetime="2026-12-08T15:40:44Z"></time></a></article>';
assert.deepEqual(weebLatestUpdates(release + release).map(item => item.label), ['Chapter 1201']);
console.log('PASS repeated upstream Recent Updates cards collapse to one chapter card');

const adapter = (id, english, year) => ({ id, title: { english }, startDate: { year } });
const arc = adapter(1, 'Example: Blood War', 2022);
const final = adapter(2, 'Example Final Season', 2023);
const base = adapter(3, 'Example', 2004);
assert.equal(baseMangaAdaptation(['Example'], [arc, final]), undefined);
assert.equal(baseMangaAdaptation(['Example'], [arc, final, base]), base);
const locale = (al, locale) => ({ id: 'match', attributes: { links: { al }, title: { 'ko-ro': 'Romanized' }, altTitles: [{ en: 'Localized' }] },
	relationships: [{ type: 'cover_art', attributes: { locale, fileName: 'cover.jpg' } }] });
assert.equal(localizedManga(10, [locale('11', 'en')]), null);
assert.deepEqual(localizedManga(10, [locale('10', 'ko')]), { id: 'match', title: 'Localized', cover: undefined });
assert.deepEqual(localizedManga(10, [locale('10', 'en')]), { id: 'match', title: 'Localized', cover: 'https://uploads.mangadex.org/covers/match/cover.jpg' });
assert.equal(mangaChapterLabel(7, 'Chapter 0: The Crossing'), 'Chapter 7 · The Crossing');
assert.equal(mangaChapterLabel(0, 'Chapter 0'), 'Chapter 0');
assert.equal(mangaChapterLabel(1.5, 'Chapter 1.5 · Extra'), 'Chapter 1.5 · Extra');
const img = { src: 'localized.jpg', getAttribute() { return this.src; }, setAttribute(_, src) { this.src = src; } };
useMangaCoverFallback(img, 'original.jpg');
assert.equal(img.src, 'original.jpg');
console.log('PASS exact base adaptation only, identity-checked English metadata, and real chapter numbering');

const require = createRequire(import.meta.url);
const capture = runInNewContext(readFileSync(new URL('manga-browser-capture.cjs', import.meta.url), 'utf8') + '\n({ sample, publicUrl, bundleSample })', {
	URL, require: name => name === 'electron' ? { app: { whenReady: () => new Promise(() => {}), on() {} } } : require(name)
});
const secret = 'NEVER_DISK_123';
const body = JSON.stringify({ headers: { Authorization: secret }, access_token: secret, cookie: secret,
	chapters: [{ title: 'sample', url: '/chapter/5?search=onepiece&sig=' + secret }] });
const baseUrl = 'https://kagane.org';
const json = capture.sample(body, 'application/json', baseUrl, 'kagane.org');
const htmlSample = capture.sample(`<img src="https://cdn.example/p/${secret}?token=${secret}"><script id="__NEXT_DATA__">${body}</script>`,
	'text/html', baseUrl, 'kagane.org');
assert(!JSON.stringify({ json, htmlSample }).includes(secret));
assert(JSON.stringify(htmlSample.nextData).includes('/chapter/5?search=[redacted]'));
assert(JSON.stringify(htmlSample.links).includes('cdn.example/p/[redacted]'));
console.log('PASS browser capture strips credentials and query values while retaining JSON and HTML structure');
const bundle = capture.bundleSample(`// ${secret}
	const headers = { authorization: "${secret}" };
	const blob = URL.createObjectURL(new Blob([${JSON.stringify(secret)}]));
	fetch("/reader/pages?key=${secret}&page=1");
	const label = \`private ${secret}\`;
`, baseUrl, 'kagane.org');
assert(!bundle.includes(secret));
assert(!bundle.includes('authorization'));
assert(bundle.includes('createObjectURL'));
assert(bundle.includes('/reader/pages?page=[redacted]'));
assert.equal(capture.publicUrl('blob:https://kagane.org/' + secret, baseUrl, 'kagane.org'), 'blob:[redacted]');
assert(!JSON.stringify(capture.sample('0:I' + body, 'text/x-component', baseUrl, 'kagane.org')).includes(secret));
console.log('PASS reader capture sanitizes bundle literals, React flight data, and blob URLs');
