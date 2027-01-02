/**
 * Manga: what's asked of AniList and what's kept when it doesn't answer, Continue reading and the library, chapters
 * downloaded from each site, and Browse's filters. AniList and the reading sites are stand-ins:
 *   node scripts/dev/manga-test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { loadTs } from './load-ts.mjs';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const manga = await import('../../src/lib/manga.ts');
const homeBackdrop = await import('../../src/lib/homeBackdrop.ts');
const types = await import('../../src/lib/server/metadata/types.ts');
const mangaIdentity = await import('../../src/lib/server/mangaIdentity.ts');
const DAY = 24 * 60 * 60 * 1000;
const soon = (ms) => new Promise((done) => setTimeout(done, ms));

/* ------------------------------------------------ AniList */

/** A manga as AniList gives it. */
const row = (id, more = {}) => ({
	id, title: { english: `Manga ${id}`, romaji: `Manga ${id}`, native: null }, synonyms: [], startDate: { year: 2010 }, coverImage: { large: `https://s4.anilist.co/file/${id}.jpg` },
	genres: [], status: 'FINISHED', countryOfOrigin: 'JP', chapters: 100, isAdult: false, relations: { edges: [] }, ...more
});

/** The app's manga details with its own kept answers; `answer` is AniList: what it says to a question, or a Response. */
function details(answer, kept = {}) {
	const store = new Map(Object.entries(kept));
	const asked = [];
	globalThis.fetch = async (address, { body }) => {
		assert.equal(String(address), 'https://graphql.anilist.co', 'only AniList is asked');
		const question = JSON.parse(body);
		asked.push(question);
		const said = await answer(question);
		if (said instanceof Error) throw said;
		return said instanceof Response ? said : Response.json({ data: said });
	};
	const queries = {
		getOrderCache: (key) => store.get(key),
		saveOrderCache: (key, value, at) => store.set(key, { value: JSON.parse(JSON.stringify(value)), at })
	};
	const module = loadTs('src/lib/server/mangaMetadata.ts', {
		'../manga': manga,
		'../homeBackdrop': homeBackdrop,
		'./kept': loadTs('src/lib/server/kept.ts', { './db/queries': queries }),
		'./metadata/anilistNodes': loadTs('src/lib/server/metadata/anilistNodes.ts', { '../noAnswer': { noteNoAnswer: () => {} } }),
		'./metadata/types': types,
		'./metadata/tmdb': { hasTmdbKey: () => false, tmdbGet: async () => null },
		'./mangaIdentity': mangaIdentity,
		'./db/queries': queries
	});
	return { ...module, asked, store };
}
/** Details kept some days ago, under their number. */
const keptBefore = (ids, days) => Object.fromEntries(ids.map((id) => [`manga-meta-v4|${id}`, { value: { manga: { id, title: `Old ${id}`, names: [`Old ${id}`], authors: [], genres: [] } }, at: Date.now() - days * DAY }]));

{
	const ids = Array.from({ length: 70 }, (_, i) => i + 1);
	const { mangaDetailsSoon, asked, store } = details(({ variables }) => ({ Page: { media: variables.ids.map((id) => row(id)) } }), keptBefore(ids, 40));
	const shown = await Promise.all(ids.map((id) => mangaDetailsSoon(`Manga ${id}`, 2010, id)));
	assert.ok(shown.every((item, i) => item.title === `Old ${ids[i]}`), "a list shows what's kept, however old, without waiting");
	await soon(50);
	assert.deepEqual(asked.map(({ variables }) => variables.ids.length), [50, 20], 'and asks for all of it again in as few questions as AniList takes');
	assert.ok(ids.every((id) => store.get(`manga-meta-v4|${id}`).value.manga.title === `Manga ${id}`), 'each gets its own answer');
	await Promise.all(ids.map((id) => mangaDetailsSoon(`Manga ${id}`, 2010, id)));
	await soon(20);
	assert.equal(asked.length, 2, 'once a day');
}
{
	const { mangaMetadata, asked, store } = details(() => new Error('no connection'), keptBefore([5], 40));
	assert.equal((await mangaMetadata('Manga 5', 2010, 5))?.title, 'Old 5', "what was kept stays when AniList doesn't answer");
	assert.equal(await mangaMetadata('Never seen', 2010, 6), null);
	assert.equal(store.has('manga-meta-v4|6'), false, "no answer isn't kept as one");
	assert.equal(asked.length, 2, "and isn't followed by a second question by its name");
}
{
	let busy = true;
	const { mangaMetadata, filteredManga, asked } = details(({ variables }) =>
		busy ? new Response('{}', { status: 429, headers: { 'Retry-After': '1' } }) : { Page: { media: (variables.ids ?? [8]).map((id) => row(id)), pageInfo: { hasNextPage: false } } });
	const highest = { query: '', genre: '', kind: '', status: '', yearFrom: 0, yearTo: 0, sort: 'rating', page: 1 };
	assert.equal(await filteredManga(highest), null, 'told to wait, nothing comes');
	assert.equal(asked.length, 1);
	assert.equal(await filteredManga(highest), null);
	assert.equal(asked.length, 1, "and AniList is left alone while it's asked to be");
	busy = false;
	await soon(1050);
	assert.equal((await filteredManga(highest)).results.length, 1, 'asked again once it may be: an empty answer was remembered for half an hour');
	busy = true;
	const opened = mangaMetadata('Manga 9', 2010, 9);
	await soon(300);
	busy = false;
	assert.equal((await opened)?.title, 'Manga 9', "a manga's own page waits a second or two rather than showing nothing");
}
{
	const { mangaMetadata, asked, store } = details(({ variables }) => (variables.ids ? { Page: { media: [] } } : { Page: { media: [row(11, { title: { english: 'Something else', romaji: null, native: null } })] } }));
	assert.equal(await mangaMetadata('Unheard of', 2020), null);
	assert.equal(await mangaMetadata('Unheard of', 2020), null);
	assert.equal(asked.length, 1, "that AniList doesn't have it is kept too");
	assert.equal(await mangaMetadata('Unheard of', 2020, 12), null);
	assert.deepEqual(asked.slice(1).map(({ variables }) => Object.keys(variables)[0]), ['ids', 'title'], 'a number it no longer has: looked for by name');
	assert.ok(store.has('manga-meta-v4|12'));
}
{
	const named = [2003, 2011, 2012].map((year, i) => row(20 + i, { title: { english: 'Twins', romaji: null, native: null }, startDate: { year } }));
	const { mangaMetadata } = details(() => ({ Page: { media: named } }));
	assert.equal((await mangaMetadata('Twins', 2012)).id, 22, 'the one of its year');
	assert.equal((await mangaMetadata('Twins', 2002)).id, 20, 'or of the year beside it');
	assert.equal(await mangaMetadata('Twins', 1990), null, "but not another manga's");
	assert.equal((await mangaMetadata('Twins')).id, 20);
}
{
	const { mangaForAnime } = details(({ query, variables }) => ({
		Media: variables.id === 1 ? { relations: { edges: [
			{ relationType: 'ADAPTATION', node: { id: 30, type: 'MANGA', format: 'MANGA', title: { english: 'The comic of it' } } },
			{ relationType: 'SOURCE', node: { id: 31, type: 'MANGA', format: 'NOVEL', title: { english: 'The novel' } } }
		] } } : null
	}));
	assert.deepEqual(await mangaForAnime('Show', 1), { id: 30, title: 'The comic of it', year: undefined }, 'the manga of an anime, not the novel');
	assert.equal(await mangaForAnime('Show', 2), null);
}
{
	const { mangaFranchise } = details(() => ({ Page: { media: [row(1), row(2), row(3, { title: { english: 'Manga 1: Side stories' } }), row(4, { title: { english: 'Manga 1 one-shot' }, format: 'ONE_SHOT' })] } }));
	const cards = await mangaFranchise({ id: 1, title: 'Manga 1', related: [{ id: 3, title: 'Manga 1: Side stories' }] });
	assert.deepEqual(cards.map(({ id, relation }) => [id, relation]), [[4, 'One-shot']], 'its spin-offs, but none twice');
}

/* ------------------------------------------------ Continue reading and the library */

{
	const db = new DatabaseSync(':memory:');
	const sites = [];
	const wanted = [];
	const known = { 'One Piece': { id: 1, title: 'One Piece', cover: 'https://s4.anilist.co/file/op.jpg', names: [], kind: 'Manga' }, Finished: { id: 2, title: 'Finished', chapters: 12, names: [], kind: 'Manga' } };
	const progress = loadTs('src/lib/server/mangaProgress.ts', {
		'./db': { db },
		'./profile': { currentProfile: () => 0 },
		'../constants': { WATCHED_SQL: "('completed', 'rewatching', 'caught_up')" },
		'../manga': manga,
		'./mangaCatalog': { mangaCopyLookups: (title) => (sites.push(title), []), mangaCover: async () => undefined },
		'./mangaIdentity': mangaIdentity,
		'./mangaMetadata': { mangaDetailsSoon: async (title, year, id) => (wanted.push([title, id]), known[title] ?? null) }
	});
	const read = (title, chapter, finished, art = {}) => progress.saveMangaProgress(title, 2000, undefined, { chapter: `number:${chapter}`, source: 'weebcentral', edition: 'x', page: 3, finished: Number(finished) }, { label: `Chapter ${chapter}`, ...art });
	read('One Piece', 5, false, { metadata: 1 });
	read('Its own cover', 1, true, { cover: 'https://temp.compsci88.com/cover/1.webp' });
	read('Finished', 11, true);
	const row = async (title) => (await progress.continueReading()).find((one) => one.title === title);
	assert.equal((await row('One Piece')).cover, 'https://s4.anilist.co/file/op.jpg');
	assert.equal((await row('One Piece')).metaId, 1, 'its number goes along, so the newest chapter is looked up by it');
	assert.equal((await row('Its own cover')).cover, 'https://temp.compsci88.com/cover/1.webp', "the cover kept from reading it, where AniList doesn't know it");
	assert.ok(!sites.includes('Its own cover'), "and the reading sites aren't asked for one");
	assert.ok(sites.includes('Finished'), 'only for a manga without any');
	const status = async (title) => (await progress.mangaLibraryEntries()).find((one) => one.title === title).status;
	assert.equal(await status('Finished'), 'watching', "a chapter's end isn't the manga's");
	read('Finished', 12, true);
	assert.equal(await status('Finished'), 'completed', 'its last chapter is');
	read('Finished', 12, false);
	assert.equal(await status('Finished'), 'completed', 'and looking at it again changes nothing');
	assert.ok(wanted.some(([title, id]) => title === 'One Piece' && id === 1));
	progress.addManga('Finished', 2000, undefined, 2, 'completed');
	progress.addManga('Next One', 2001, undefined, 3, 'planned');
	const readKeys = progress.mangaReadKeys();
	assert.ok(readKeys.names.has('finished') && readKeys.ids.has(2), 'finished manga are known as read');
	assert.ok(!readKeys.names.has('next one') && !readKeys.ids.has(3), 'want-to-read manga are not');
}
assert.equal(manga.readToTheEnd({ chapter: 'number:12', finished: 1 }, undefined), false, 'still coming out: caught up at most');
assert.equal(manga.readToTheEnd({ chapter: 'label:extra', finished: 1 }, 12), false);
assert.equal(manga.readToTheEnd(undefined, 12), false);

/* ------------------------------------------------ the Continue reading button */

{
	const chapter = (number, site) => ({ id: `${site}-${number}`, number, label: `Chapter ${number}` });
	const listed = (site, numbers) => ({ title: { source: site, id: `${site}-copy`, title: 'Some Manga' }, chapters: numbers.map((n) => chapter(n, site)), pieces: [] });
	/** Where it goes: `sites` are the chapters each site lists (null: it doesn't answer), `history` what was read, newest first. */
	async function opens(sites, history, query = '') {
		const { load } = loadTs('src/routes/manga/[title]/+page.server.ts', {
			'$lib/back': await import('../../src/lib/back.ts'),
			'$lib/manga': manga,
			'$lib/server/mangaCatalog': {
				isMangaSource: (value) => typeof value === 'string' && Object.hasOwn(manga.mangaSources, value),
				mangaCopyLookups: () => Object.keys(sites).map((source) => ({ source, copy: Promise.resolve({ source }) })),
				mangaCover: async () => undefined,
				mangaPages: async () => [{ url: '/1.jpg' }],
				mangaSeries: async ({ source }) => { if (!sites[source]) throw new Error('down'); return listed(source, sites[source]); },
				pickBestSeries: (found) => found[0] ?? null
			},
			'$lib/server/mangaMetadata': { mangaChapterTitles: async () => ({}), mangaFranchise: async () => [], mangaHeroArt: async () => null, mangaMetadata: async () => null },
			'$lib/server/mangaProgress': { mangaLibraryStatus: () => null, mangaProgress: () => history },
			'$lib/server/online': { isHiddenFromFriends: () => false, onlineSwitches: () => ({}) },
			'$lib/server/profile': { currentProfile: () => 0 },
			'$lib/server/settings': { readSettings: () => ({}) }
		});
		const went = await load({ params: { title: 'Some Manga' }, url: new URL(`http://x/manga/Some%20Manga?resume=1${query}`), setHeaders: () => {} }).then(() => null, (said) => said);
		return went?.location ? new URL(went.location, 'http://x').searchParams.get('chapter') : went;
	}
	const place = (number, finished, source = 'weebcentral', edition = `${source}-copy`) => ({ chapter: `number:${number}`, finished: Number(finished), source, edition, page: 3 });
	const site = '&source=weebcentral';
	assert.equal(await opens({ weebcentral: [1, 2, 3] }, [place(2, false)], site), 'weebcentral-2', 'the chapter left halfway');
	assert.equal(await opens({ weebcentral: [1, 2, 3] }, [place(2, true)], site), 'weebcentral-3', 'the one after a finished one');
	assert.equal(await opens({ weebcentral: [1, 2, 3] }, [place(3, true)], site), 'weebcentral-3', 'all read: the newest one opens again, where the button did nothing (4.19.1)');
	assert.equal(await opens({ weebcentral: [1, 2, 3] }, [place(2, false, 'weebcentral', 'an older copy')], site), 'weebcentral-2', 'a site that lists the manga anew keeps the place, not back to chapter 1');
	assert.equal(await opens({ weebcentral: null, atsumaru: [1, 2, 3] }, [place(2, true)], site), 'atsumaru-3', "a site that doesn't answer: on at another one");
	assert.equal(await opens({ weebcentral: [], atsumaru: [1, 2, 3] }, [place(2, true)], site), 'atsumaru-3', 'or one that lists nothing any more');
	assert.equal(await opens({ weebcentral: [1, 2, 4, 5] }, [place(3, true)], site), 'weebcentral-4', "a chapter that's no longer listed: the next one that is");
	assert.equal(await opens({ weebcentral: [1, 2] }, [place(9, true)], site), 'weebcentral-2');
	assert.equal(await opens({ atsumaru: [1, 2] }, [place(1, true, 'a site from before')]), 'atsumaru-2');
	assert.equal(await opens({ atsumaru: [1, 2] }, []), 'atsumaru-1', 'nothing read yet: the first one');
	assert.equal((await opens({ weebcentral: null }, [place(1, true)], site)).status, 502, 'no site at all: said so');

	// Sites that number chapters differently: Weeb Central lists "Episode 15" with no number of its own.
	const wordsOpen = async (sites, history, query = '') => {
		const { load } = loadTs('src/routes/manga/[title]/+page.server.ts', {
			'$lib/back': await import('../../src/lib/back.ts'),
			'$lib/manga': manga,
			'$lib/server/mangaCatalog': {
				isMangaSource: (value) => typeof value === 'string' && Object.hasOwn(manga.mangaSources, value),
				mangaCopyLookups: () => Object.keys(sites).map((source) => ({ source, copy: Promise.resolve({ source }) })),
				mangaCover: async () => undefined,
				mangaPages: async () => [{ url: '/1.jpg' }],
				mangaSeries: async ({ source }) => { if (!sites[source]) throw new Error('down'); return { title: { source, id: `${source}-copy`, title: 'Some Manga' }, chapters: sites[source].map((label, i) => ({ id: `${source}-${i}`, number: /^Chapter /.test(label) ? Number(label.slice(8)) : null, label })), pieces: [] }; },
				pickBestSeries: (found) => found[0] ?? null
			},
			'$lib/server/mangaMetadata': { mangaChapterTitles: async () => ({}), mangaFranchise: async () => [], mangaHeroArt: async () => null, mangaMetadata: async () => null },
			'$lib/server/mangaProgress': { mangaLibraryStatus: () => null, mangaProgress: () => history },
			'$lib/server/online': { isHiddenFromFriends: () => false, onlineSwitches: () => ({}) },
			'$lib/server/profile': { currentProfile: () => 0 },
			'$lib/server/settings': { readSettings: () => ({}) }
		});
		const went = await load({ params: { title: 'Some Manga' }, url: new URL(`http://x/manga/Some%20Manga?resume=1${query}`), setHeaders: () => {} }).then(() => null, (said) => said);
		return went?.location ? new URL(went.location, 'http://x').searchParams.get('chapter') : went;
	};
	const episodes = ['Episode 14', 'Episode 15', 'Episode 16', 'Episode 17'];
	assert.equal(await wordsOpen({ weebcentral: episodes }, [place(15, false)], site), 'weebcentral-1', 'a numbered place on a site that lists "Episode 15" opens Episode 15');
	assert.equal(await wordsOpen({ weebcentral: episodes }, [place(15, true)], site), 'weebcentral-2', 'and goes on to Episode 16 after it is finished');
	assert.equal(await wordsOpen({ atsumaru: ['Chapter 14', 'Chapter 15', 'Chapter 16'] }, [{ chapter: 'label:episode 15', finished: 1, source: 'weebcentral', edition: 'weebcentral-copy' }]), 'atsumaru-2', 'a saved "Episode 15" opens Chapter 16 on a site that numbers its chapters');
	assert.equal(await wordsOpen({ atsumaru: ['Chapter 14', 'Chapter 15', 'Chapter 16'] }, [{ chapter: 'label:episode 15', finished: 0, source: 'weebcentral', edition: 'weebcentral-copy' }]), 'atsumaru-1', 'or Chapter 15 when it was left halfway');
	// (A newer place on another site must not hide the place on the site it is read on now.)
	const cross = [{ chapter: 'number:50', finished: 1, source: 'atsumaru', edition: 'atsumaru-copy' }, { chapter: 'number:15', finished: 1, source: 'weebcentral', edition: 'weebcentral-copy' }];
	assert.equal(await wordsOpen({ weebcentral: episodes }, cross, site), 'weebcentral-2', "the selected site's own place comes before another site's chapter 50");
}

/* ------------------------------------------------ downloads */

const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
/** The names in a .zip made without compression, from its list at the end. */
function namesIn(bytes) {
	const zip = Buffer.from(bytes);
	const names = [];
	for (let at = zip.indexOf(Buffer.from([0x50, 0x4b, 1, 2])); at >= 0 && zip.readUInt32LE(at) === 0x02014b50; at += 46 + zip.readUInt16LE(at + 28)) names.push(zip.toString('utf8', at + 46, at + 46 + zip.readUInt16LE(at + 28)));
	return names;
}
{
	const own = [];
	const outside = [];
	const saved = [];
	const pages = {
		one: ['https://site.example/1.png', '/api/manga/mangadot/a/b/2', '/api/manga/atsumaru/x/3', '/api/manga/toonkotsu/page/9/4'],
		gone: ['/api/manga/mangadot/a/b/1', '/api/manga/mangadot/a/b/lost', '/api/manga/mangadot/a/b/blocked', '/api/manga/mangadot/a/b/late'],
		'12.1': ['/api/manga/mangadot/a/b/1']
	};
	globalThis.fetch = async (address) => (outside.push(String(address)), new Response(webp));
	let late = 0;
	const ask = async (address) => {
		own.push(address);
		if (address.endsWith('lost')) return new Response('no', { status: 502 });
		if (address.endsWith('blocked')) return new Response('<html>Are you a robot?</html>');
		if (address.endsWith('late') && !late++) throw new TypeError('fetch failed');
		return new Response(jpg);
	};
	const { GET, POST } = loadTs('src/routes/api/manga/download/+server.ts', {
		'node:fs/promises': { mkdir: async () => {}, writeFile: async (path, bytes) => void saved.push({ path, bytes }) },
		'node:os': { homedir: () => 'C:\\Users\\me' },
		'node:path': (await import('node:path')).win32,
		'$lib/server/profile': { onThisComputer: ({ here }) => here },
		'$lib/server/mangaCatalog': {
			isMangaSource: (value) => Object.hasOwn(manga.mangaSources, value),
			mangaCopyOn: async (source, title) => (title === 'Nowhere' ? undefined : { source, title }),
			mangaPages: async (copy, chapter) => pages[chapter]?.map((url) => ({ url })) ?? null,
			mangaSeries: async () => ({ chapters: [{ id: 'one', label: 'Chapter 1 · Start: "now"' }, { id: 'gone', label: 'Chapter 2' }], pieces: [{ id: '12.1', label: 'Chapter 12.1' }] })
		},
		'$lib/server/mangaMetadata': { mangaMetadata: async () => null },
		'$lib/server/mangaProviders': loadTs('src/lib/server/mangaProviders.ts', {
			'node:child_process': { execFile: () => {} }, 'node:path': await import('node:path'), 'node:util': { promisify: (work) => work }, '../manga': manga, './electron-fetch': {}, './mangaAtsumaru': {}, './pageText': loadTs('src/lib/server/pageText.ts')
		})
	});
	const get = (query) => GET({ url: new URL(`http://x/api/manga/download?title=Some+Manga&source=mangadot&${query}`), fetch: ask, here: true });
	const post = (body, here = true) => POST({ request: new Request('http://x/api/manga/download', { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body) }), fetch: ask, here });
	const refused = async (work, status) => assert.equal(await work.then(() => 0, (problem) => problem.status), status);

	const whole = await get('chapter=one');
	assert.deepEqual(namesIn(await whole.arrayBuffer()), ['001.webp', '002.jpg', '003.jpg', '004.jpg'], "every site's pages come, MangaDot's too, each named after what it is");
	assert.deepEqual(outside, ['https://site.example/1.png'], "a page of another site is asked for there, Catalog's own through the request");
	assert.equal(whole.headers.get('x-missing-pages'), '0');
	assert.equal(decodeURIComponent(whole.headers.get('content-disposition').split("UTF-8''")[1]), 'Some Manga - Chapter 1 · Start now.cbz');

	own.length = 0;
	const some = await get('chapter=gone&format=zip');
	assert.deepEqual(namesIn(await some.arrayBuffer()), ['001.jpg', '004.jpg'], "a page that doesn't come is left out, and so is a site's error page");
	assert.equal(own.filter((address) => address.endsWith('lost')).length, 2, 'each is asked for twice');
	assert.equal(some.headers.get('x-missing-pages'), '2', "and how many are missing is said");
	assert.match(some.headers.get('content-disposition'), /Chapter 2 \(2 pages missing\)\.zip/);

	const several = await (await post({ title: ' Some Manga ', source: 'mangadot', chapters: ['one', 'gone', '12.1'], format: 'cbz', saveDir: 'D:\\Comics' })).json();
	assert.equal(several.savedPath, 'D:\\Comics\\Some Manga - Chapter 1 · Start now to Chapter 12.1 (3 chapters) (2 pages missing).cbz');
	assert.deepEqual([several.pageCount, several.missing], [7, 2]);
	assert.ok(namesIn(saved.at(-1).bytes).includes('Chapter 12.1/001.jpg'), 'a piece of a chapter has its name, not a number of the site');
	assert.equal((await (await post({ title: 'Some Manga', source: 'mangadot', chapters: ['one'], saveDir: 'D:\\Comics' }, false)).json()).savedPath, 'C:\\Users\\me\\Downloads\\Catalog Manga\\Some Manga - Chapter 1 · Start now.cbz', "another device can't pick the folder");
	await refused(post({ title: 'Some Manga', source: 'mangadot', chapters: Array(26).fill('one') }), 400);
	await refused(post({ title: 'Some Manga', source: 'elsewhere', chapters: ['one'] }), 400);
	await refused(post({ title: 'Nowhere', source: 'mangadot', chapters: ['one'] }), 404);

	const page = await get('chapter=one&page=0');
	assert.equal(page.headers.get('content-type'), 'image/webp', "one page by Catalog's own address, for the long picture and a phone");
	await refused(get('chapter=one&page=99'), 502);
	await refused(get('chapter=gone&page=2'), 502);

	const picture = (bytes, name = 'x.jpg') => {
		const form = new FormData();
		form.set('picture', new Blob([bytes]), name);
		form.set('title', 'Some Manga');
		form.set('label', '../../Chapter 1 (1 of 2)');
		form.set('saveDir', 'D:\\Comics');
		return form;
	};
	assert.equal((await (await post(picture(jpg))).json()).savedPath, 'D:\\Comics\\Some Manga - ....Chapter 1 (1 of 2).jpg');
	const before = saved.length;
	await refused(post(picture(Buffer.from('@echo off'), 'start.bat')), 415);
	assert.equal(saved.length, before, 'nothing but a picture is saved');
}

/* ------------------------------------------------ Browse */

{
	const asked = [];
	globalThis.fetch = async (address) => {
		const url = new URL(address);
		if (url.pathname.endsWith('/manga/tag')) return Response.json({ data: ['Action', 'Horror', 'Long Strip'].map((name, i) => ({ id: `tag-${i}`, attributes: { name: { en: name } } })) });
		asked.push(url);
		return Response.json({ data: [], total: 0 });
	};
	const { mangaDexBrowsePage } = loadTs('src/lib/server/mangaDexBrowse.ts', { '$lib/manga': manga });
	const browse = (more) => mangaDexBrowsePage({ query: '', genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [], kind: '', status: '', yearFrom: 0, yearTo: 0, sort: '', page: 1, adult: false, ...more });
	await browse({ excludeGenres: ['Horror'] });
	assert.ok(asked.at(-1).searchParams.getAll('excludedTags[]').includes('tag-1'), 'a genre left out');
	assert.equal(await browse({ excludeTags: ['Regression'] }), null, "one MangaDex doesn't have is AniList's to leave out");
	assert.equal(await browse({ status: 'NOT_YET_RELEASED' }), null, 'so is what isn’t out yet');
	await browse({ status: 'FINISHED' });
	assert.deepEqual(asked.at(-1).searchParams.getAll('status[]'), ['completed']);
}

/* ---- MangaDex demographics, tag aliases and caching (owner: Josei then Clear all) ---- */
{
	const calls = [];
	let failCovers = true;
	const mangaRow = {
		id: '11111111-1111-1111-1111-111111111111',
		attributes: { title: { en: 'Josei Story' }, altTitles: [], description: {}, originalLanguage: 'ja', contentRating: 'safe', year: 2024, tags: [] },
		relationships: [{ type: 'cover_art', attributes: { fileName: 'latest.jpg' } }]
	};
	globalThis.fetch = async (address) => {
		const url = new URL(address);
		calls.push(url);
		if (url.pathname === '/manga/tag') {
			return Response.json({ data: [
				{ id: 't-action', attributes: { name: { en: 'Action' } } },
				{ id: 't-vr', attributes: { name: { en: 'Virtual Reality' } } },
				{ id: 't-cook', attributes: { name: { en: 'Cooking' } } }
			] });
		}
		if (url.pathname === '/cover') {
			if (failCovers) return new Response('', { status: 503 });
			return Response.json({ data: [] });
		}
		if (url.pathname === '/manga') return Response.json({ data: [mangaRow], total: 1 });
		return Response.json({ data: [], total: 0 });
	};
	const { mangaDexBrowsePage } = loadTs('src/lib/server/mangaDexBrowse.ts', { '$lib/manga': manga });
	const browse = (more) => mangaDexBrowsePage({ query: '', genre: '', genres: [], excludeGenres: [], tags: [], excludeTags: [], kind: '', status: '', yearFrom: 0, yearTo: 0, sort: '', page: 1, adult: false, ...more });
	const mangaCall = () => calls.filter((u) => u.pathname === '/manga').at(-1);
	const josei = await browse({ tags: ['Josei'] });
	assert.ok(josei && josei.results.length === 1, 'Josei is answered by MangaDex, not AniList');
	assert.deepEqual(mangaCall().searchParams.getAll('publicationDemographic[]'), ['josei']);
	for (const [name, expected] of [['Shounen', 'shounen'], ['Shoujo', 'shoujo'], ['Seinen', 'seinen']]) {
		calls.length = 0;
		assert.ok(await browse({ tags: [name] }), name);
		assert.deepEqual(mangaCall().searchParams.getAll('publicationDemographic[]'), [expected], name);
	}
	assert.equal(await browse({ excludeTags: ['Josei'] }), null, 'excluding a demographic is still AniList’s');
	calls.length = 0;
	assert.ok(await browse({ tags: ['Josei', 'Shounen'] }));
	assert.deepEqual(mangaCall().searchParams.getAll('publicationDemographic[]'), ['josei', 'shounen']);
	calls.length = 0;
	assert.ok(await browse({ tags: ['Virtual World'] }));
	assert.deepEqual(mangaCall().searchParams.getAll('includedTags[]'), ['t-vr'], 'Virtual World maps to MangaDex Virtual Reality');
	assert.ok(await browse({ tags: ['Food'] }));
	assert.deepEqual(mangaCall().searchParams.getAll('includedTags[]'), ['t-cook'], 'Food maps to MangaDex Cooking');
	// Volume 1 cover API failing: the page still shows (default cover) and is cached briefly,
	// so asking again doesn’t hit the network or wait for covers again.
	failCovers = true;
	calls.length = 0;
	const first = await browse({ tags: ['Action'] });
	assert.ok(first?.results.length);
	assert.ok(calls.some((u) => u.pathname === '/cover'), 'tried Volume 1 covers');
	assert.equal(first.results[0].posterUrl, '/api/manga/cover?id=11111111-1111-1111-1111-111111111111&file=latest.jpg&size=256', 'falls back to MangaDex’s own cover');
	const before = calls.length;
	const again = await browse({ tags: ['Action'] });
	assert.equal(calls.length, before, 'the page with incomplete covers is still cached');
	assert.equal(again.results[0].key, first.results[0].key);
}

console.log('manga: what AniList is asked, Continue reading, downloads and Browse all as they should be');
process.exit();
