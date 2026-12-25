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
console.log('PASS reviews from the web: the right title only, spoilers marked, each site asked once');
