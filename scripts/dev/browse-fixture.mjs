// Made-up answers in place of TMDB's and AniList's, loaded in front of the server by browse-test.mjs.
const fetchLocal = globalThis.fetch;
const movie = (id, title) => ({
	id, title, media_type: 'movie', release_date: '2016-06-01', vote_count: 420,
	popularity: 10, vote_average: 7, genre_ids: [18], original_language: 'en', poster_path: '/fixture.jpg'
});
const titles = new Map();

globalThis.fetch = async (input, options) => {
	const url = new URL(typeof input === 'object' && 'url' in input ? input.url : input);
	if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return fetchLocal(input, options);
	if (url.hostname === 'graphql.anilist.co') {
		const { query = '', variables = {} } = JSON.parse(options?.body ?? '{}');
		if (query.includes('media(type: MANGA')) {
			if (variables.search === 'Fixture outage') return new Response(null, { status: 503 });
			const second = variables.page === 2;
			const page = { media: [{
				id: second ? 56 : 55, title: { english: second ? 'Fixture Next Manga' : 'Fixture Manga' }, synonyms: [], startDate: { year: 2016 },
				coverImage: {}, genres: [], countryOfOrigin: 'JP', isAdult: false
			}], pageInfo: { hasNextPage: !second && !variables.search } };
			return Response.json({ data: { Page: page, trending: page, popular: page, newest: page, manhwa: page } });
		}
		if (query.includes('media(type: ANIME') && (query.includes('tag_in') || query.includes('genre_in'))) {
			const vars = JSON.parse(options?.body ?? '{}').variables ?? {};
			const tags = Array.isArray(vars.tagIn) ? vars.tagIn : [];
			const genres = Array.isArray(vars.genreIn) ? vars.genreIn : [];
			const all = [
				{ id: 901, title: { romaji: 'Isekai Fixture', english: 'Isekai Fixture' }, startDate: { year: 2024 }, episodes: 12, duration: 24, format: 'TV', popularity: 1000, averageScore: 80, coverImage: { large: '/fixture.jpg' }, description: 'An isekai fixture.', tags: ['Isekai', 'Time Skip'] },
				{ id: 902, title: { romaji: 'Action Fixture', english: 'Action Fixture' }, startDate: { year: 2023 }, episodes: 24, duration: 24, format: 'TV', popularity: 900, averageScore: 78, coverImage: { large: '/fixture.jpg' }, description: 'An action fixture.', tags: ['Action'] }
			];
			const media = all.filter((m) => (!tags.length || tags.some((t) => m.tags.includes(t))) && (!genres.length || genres.some((g) => g === 'Action' ? m.id === 902 : false))).map(({ tags: _tags, ...rest }) => rest);
			return Response.json({ data: { Page: { pageInfo: { hasNextPage: false }, media } } });
		}
		if (query.includes('recommendations(')) {
			return Response.json({ data: { Media: {
				id: Number(variables.id) || 21,
				title: { english: 'Fixture Anime Source', romaji: null },
				recommendations: { nodes: [{
					rating: 90,
					mediaRecommendation: {
						id: 9901, title: { english: 'Fixture Anime Rec', romaji: null }, startDate: { year: 2021 },
						format: 'TV', coverImage: { large: '/fixture.jpg' }, isAdult: false, genres: ['Action']
					}
				}] }
			} } });
		}
		return new Response(null, { status: 503 });
	}
	if (url.hostname !== 'api.themoviedb.org') return new Response(null, { status: 503 });

	const page = Number(url.searchParams.get('page')) || 1;
	if (url.pathname === '/3/search/multi') return Response.json({ results: [movie(11, 'Fixture Film'), {
		id: 77, name: 'Fixture Anime', media_type: 'tv', first_air_date: '2020-01-01', vote_count: 420,
		popularity: 10, vote_average: 7, genre_ids: [16], original_language: 'ja', poster_path: '/fixture.jpg'
	}] });
	if (/^\/3\/movie\/\d+\/credits$/.test(url.pathname)) {
		return Response.json({ cast: [{ id: 42, name: 'Fixture Actor' }] });
	}
	const id = Number(url.pathname.match(/^\/3\/movie\/(\d+)$/)?.[1]);
	if (id) return Response.json({ ...movie(id, titles.get(id) ?? 'Fixture Film'), credits: { cast: [] }, runtime: 83 });
	if (/^\/3\/(discover|trending)\/movie(?:\/week)?$/.test(url.pathname)) {
		if (url.searchParams.get('vote_count.gte') === '40') {
			return Response.json({
				total_pages: 500,
				results: Array.from({ length: 20 }, (_, i) => movie(100_000 + (page - 1) * 20 + i, `Fixture random film ${page}-${i}`))
			});
		}
		const genre = Number(url.searchParams.get('with_genres')) || 0;
		const result = movie(1000 + genre * 1000 + page, `Fixture shelf ${genre} page ${page}`);
		titles.set(result.id, result.title);
		return Response.json({ results: [result] });
	}
	return Response.json({ results: [] });
};
