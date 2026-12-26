/**
 * "From the web" under the comments (src/lib/server/webReviews.ts): only ever about that very title. The sites are
 * stand-ins, nothing goes out:
 *   node scripts/dev/web-reviews-test.mjs
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { loadTs } from './load-ts.mjs';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const searchKey = await import('../../src/lib/searchKey.ts');
const plainWriting = await import('../../src/lib/server/plainWriting.ts');

/** The sites as they'd answer, and what was asked of them. */
function sites({ tmdb = {}, imdb = {}, search = [], anilist = null, mal = {}, malByName = null }) {
	const asked = [];
	globalThis.fetch = async (_url, { body }) => {
		const { variables } = JSON.parse(body);
		asked.push(variables.id ? `imdb ${variables.id}` : `imdb "${variables.name}"`);
		return Response.json({ data: variables.id ? { title: imdb[variables.id] ?? null } : { mainSearch: { edges: search.map((entity) => ({ node: { entity } })) } } });
	};
	const { webReviews } = loadTs('src/lib/server/webReviews.ts', {
		'$lib/searchKey': searchKey,
		'./plainWriting': plainWriting,
		'./kept': loadTs('src/lib/server/kept.ts', { './db/queries': {} }),
		'./metadata/tmdb': { tmdbGet: async (path, more) => (asked.push(`tmdb ${path}${more.page ? ` page ${more.page}` : ''}`), tmdb[path] ?? null) },
		'./metadata/jikan': { jikan: async (path) => (asked.push(`mal ${path}`), mal[path] ?? null) },
		'./metadata/music': { malIdOf: async (what) => (asked.push(`mal "${what.title}" ${what.year}`), malByName) },
		'./metadata/anilistNodes': { askAniList: async (_query, variables) => (asked.push(`anilist ${JSON.stringify(variables)}`), anilist && { Media: anilist }) }
	});
	return { webReviews, asked };
}
const said = (id, words, more = {}) => ({ node: { id, author: { nickName: `Reader ${id}` }, authorRating: 8, submissionDate: '2020-05-01', summary: { originalText: words }, ...more } });
const film = (name, year, words, type = 'movie') => ({ titleText: { text: name }, originalTitleText: { text: name }, releaseYear: { year }, titleType: { id: type }, reviews: { edges: [said(`rw-${year}-${type}`, words)] } });
const words = (reviews) => reviews.map((one) => one.body);

/* ------------------------------------------------ a film by its number */
{
	const { webReviews, asked } = sites({
		tmdb: {
			'/movie/603': {
				title: 'The Matrix', release_date: '1999-03-30', external_ids: { imdb_id: 'tt0133093' },
				reviews: { total_pages: 1, results: [{ id: 'a', author: '', content: '**Great**', created_at: 'no day', author_details: { username: 'ann', rating: 11 } }] }
			}
		},
		imdb: { tt0133093: { reviews: { edges: [said('rw1', 'He is the one', { spoiler: true }), said('rw2', 'Whoa')] } } }
	});
	const found = await webReviews('movie', '603', 'The Matrix');
	assert.deepEqual(words(found), ['He is the one', 'Great', 'Whoa'], 'both sites by turns, without the marks of their formatting');
	assert.deepEqual(found.map((one) => one.spoiler), [true, false, false], 'a spoiler is marked as one');
	assert.deepEqual([found[1].author, found[1].rating, found[1].at], ['ann', null, 0], 'no made-up rating or day');
	assert.equal(found[0].rating, 8);
	await webReviews('movie', '603', 'The Matrix');
	assert.deepEqual(asked, ['tmdb /movie/603', 'imdb tt0133093'], 'asked once, then kept');
}

/* ------------------------------------------------ nobody wrote about it: not another film's reviews */
{
	const { webReviews, asked } = sites({
		tmdb: { '/movie/7': { title: 'Heat', release_date: '2025-01-01', external_ids: { imdb_id: 'tt7' }, reviews: { results: [] } } },
		imdb: { tt7: { reviews: { edges: [] } } },
		search: [film('Heat', 1995, 'Pacino!')]
	});
	assert.deepEqual(await webReviews('movie', '7', 'Heat'), []);
	await webReviews('movie', '7', 'Heat');
	assert.deepEqual(asked, ['tmdb /movie/7', 'imdb tt7', 'tmdb /movie/7', 'imdb tt7'], 'none found: asked again next time, never by name');
}

/* ------------------------------------------------ no number there yet: the one of that name and year */
{
	const named = (kind, date, search) => {
		const [title, day] = kind === 'tv' ? ['name', 'first_air_date'] : ['title', 'release_date'];
		return sites({ tmdb: { [`/${kind}/8`]: { [title]: 'Clayface', [day]: date, external_ids: { imdb_id: null } } }, search }).webReviews(kind, '8', 'Clayface');
	};
	const both = [film('Clayface', 1998, 'The old one'), film('Clay Face', 2026, 'The series', 'tvSeries'), film('Clay-Face', 2026, 'The new one')];
	assert.deepEqual(words(await named('movie', '2026-09-11', both)), ['The new one'], 'by name and year');
	assert.deepEqual(words(await named('tv', '2026-02-01', both)), ['The series'], 'a show is not a film');
	assert.deepEqual(await named('movie', '2015-01-01', both), [], 'none of that year');
	assert.deepEqual(await named('movie', '', both), [], 'no day known: not guessed');
}

/* ------------------------------------------------ shows nobody reviewed: MyAnimeList only for anime */
{
	const show = (more) => ({ tmdb: { '/tv/9': { name: 'Ordinary', first_air_date: '2021-04-01', original_language: 'en', genres: [{ id: 18 }], ...more } }, malByName: 5, mal: { 'anime/5/reviews': { data: [{ mal_id: 1, review: 'Nice', score: 9, is_spoiler: true }] } } });
	const plain = sites(show({}));
	assert.deepEqual(await plain.webReviews('tv', '9', 'Ordinary'), []);
	assert.ok(!plain.asked.some((one) => one.startsWith('mal')), 'an ordinary show is not looked for among anime');
	const anime = sites(show({ original_language: 'ja', genres: [{ id: 16 }] }));
	const found = await anime.webReviews('tv', '9', 'Ordinary');
	assert.deepEqual([words(found), found[0].source, found[0].spoiler], [['Nice'], 'MyAnimeList', true]);
	assert.ok(anime.asked.includes('mal "Ordinary" 2021'), 'an anime is, by name and year');
}

/* ------------------------------------------------ anime and manga */
{
	const anilist = { idMal: 21, title: { romaji: 'Wan Pīsu', english: 'One Piece', native: 'ワンピース' }, synonyms: ['OP'], reviews: { nodes: [{ id: 4, summary: 'Long', score: 87, createdAt: 1_600_000_000, user: { name: 'zoro' } }] } };
	const mal = { 'manga/21/reviews': { data: [{ mal_id: 3, review: 'Very long', score: 10, date: '2020-01-01' }] }, 'anime/21/reviews': { data: [] } };
	const byNumber = sites({ anilist, mal });
	assert.deepEqual(words(await byNumber.webReviews('manga', '13', 'Anything')), ['Long', 'Very long']);
	assert.deepEqual(byNumber.asked, ['anilist {"id":13}', 'mal manga/21/reviews'], "MyAnimeList's by the number AniList knows, not by name");
	assert.equal((await sites({ anilist, mal }).webReviews('anime', '13', ''))[0].rating, 9);
	assert.equal((await sites({ anilist, mal }).webReviews('manga', '', 'One Piece')).length, 2, 'a manga known by name');
	assert.equal((await sites({ anilist, mal }).webReviews('manga', '', 'ワンピース · Colored')).length, 2, 'in its own language, and an edition of it');
	const another = sites({ anilist, mal });
	assert.deepEqual(await another.webReviews('manga', '', 'One Punch-Man'), [], "not the closest one's");
	assert.equal(another.asked.length, 1);
}

/* ------------------------------------------------ nothing to go by */
{
	const { webReviews, asked } = sites({});
	for (const [kind, id, name] of [['', '603', 'x'], ['movie', '', 'x'], ['movie', '603/../4', 'x'], ['anime', '', 'x'], ['manga', '', '']]) assert.deepEqual(await webReviews(kind, id, name), []);
	assert.deepEqual(asked, []);
}
/* ------------------------------------------------ readers' comments on the manga sites */
{
	const manga = await import('../../src/lib/manga.ts');
	const pageText = await import('../../src/lib/server/pageText.ts');
	const id = (n) => `01M0MT7VJ3E8812BTWJMPH${n}`;
	const one = (n, words, likes) => `<article id="comment-${id(n)}" x-data><a href="https://weebcentral.com/users/abc/profiles"><span tabindex="0" class="x">Ann &amp; Ben</span></a><time datetime="2026-08-22T13:23:24.355Z"></time><p class="text-sm whitespace-pre-wrap" style="x">${words}</p><section x-data="{ likes: ${likes}, }"></section>`;
	const asked = [];
	const page = { 'c15': one('1111', 'Chapter &lt;3<br>two lines', 4) + one('2222', 'https://static.klipy.com/ii/x.gif', 9) + one('3333', '<spoiler>He lives</spoiler>', 7) + '<article id="comment-view-more-container" hx-get="https://weebcentral.com/comments/contents/c15?cursor=2026-07&amp;content_type=chapter">' };
	const listed = { atsumaru: [{ id: 'a15', number: 15, label: 'Chapter 15' }, { id: 'a16', number: 16, label: 'Chapter 16' }], weebcentral: [{ id: 'c15', number: null, label: 'Episode 15' }, { id: 'c1', number: null, label: 'S2 Episode 15' }] };
	const { mangaComments, sameChapter } = loadTs('src/lib/server/mangaComments.ts', {
		'../manga': manga, './pageText': pageText, './plainWriting': plainWriting,
		'./kept': loadTs('src/lib/server/kept.ts', { './db/queries': {} }),
		'./mangaMetadata': { mangaMetadata: async () => null },
		'./mangaCatalog': { mangaCopyOn: async (source) => ({ source, id: 'series/name' }), mangaSeries: async ({ source }) => ({ chapters: listed[source], pieces: [] }) },
		'./mangaProviders': {
			atsuJson: async (path, more) => (asked.push(more.chapterId ?? more.sectionId ?? more.mangaId), path.endsWith('getCommentSection') ? { section: { id: 's', commentCount: 2 } }
				: { comments: [{ id: '1', content: 'Same here', score: 5, createdAt: 1, user: { usernameDisplay: 'Robin' }, replies: [{ id: '2', content: 'Yes', score: 1 }] }, { id: '3', content: 'Gone', removed: true }], nextCursor: null }),
			weebText: async (path) => (asked.push(path), path.includes('cursor') ? one('4444', 'Older', 0) : (page.c15))
		}
	});
	const found = await mangaComments({ title: 'A manga', chapter: { number: 15, label: 'Chapter 15' } });
	assert.deepEqual(words(found), ['He lives', 'Same here', 'Chapter <3\ntwo lines', 'Older'], 'most liked first, from both sites, none that were only a picture');
	assert.deepEqual(found.map((c) => c.spoiler), [true, false, false, false]);
	assert.deepEqual([found[2].author, words(found[1].replies)], ['Ann & Ben', ['Yes']]);
	assert.deepEqual(asked.sort(), ['/comments/contents/c15?content_type=chapter', '/comments/contents/c15?cursor=2026-07&content_type=chapter', 'a15', 's'], "that chapter's only");
	assert.deepEqual(await mangaComments({ title: 'A manga', chapter: { number: 99, label: 'Chapter 99' } }), [], "a chapter neither has: nothing, not another's");
	assert.equal(sameChapter(listed.atsumaru, { number: null, label: 'Episode 16' }).id, 'a16', '"Episode 16" there is chapter 16 here');
	assert.equal(sameChapter([...listed.atsumaru, { id: 'x', number: null, label: 'Ep. 16' }], { number: null, label: 'Episode 16' }), undefined, 'two that could be it: neither');
}
console.log('PASS reviews from the web: the right title only, spoilers marked, each site asked once');
