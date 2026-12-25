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
	if (url.hostname === 'graphql.anilist.co' && JSON.parse(options?.body ?? '{}').query?.includes('media(type: MANGA')) {
		const { variables = {} } = JSON.parse(options.body);
		if (variables.search === 'Fixture outage') return new Response(null, { status: 503 });
		const second = variables.page === 2;
		const page = { media: [{
			id: second ? 56 : 55, title: { english: second ? 'Fixture Next Manga' : 'Fixture Manga' }, synonyms: [], startDate: { year: 2016 },
			coverImage: {}, genres: [], countryOfOrigin: 'JP', isAdult: false
		}], pageInfo: { hasNextPage: !second && !variables.search } };
		return Response.json({ data: { Page: page, trending: page, popular: page, newest: page, manhwa: page } });
	}
	if (url.hostname !== 'api.themoviedb.org') return new Response(null, { status: 503 });

	const page = Number(url.searchParams.get('page')) || 1;
	if (url.pathname === '/3/search/multi') return Response.json({ results: [movie(11, 'Fixture Film')] });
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
