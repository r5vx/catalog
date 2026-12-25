// node scripts/dev/episode-order-test.mjs
import assert from 'node:assert/strict';
import { extrasAfter, inlineFilmDate } from '../../src/lib/inlineExtras.ts';
import { catalogSeason, imdbEpisodeForCatalog, imdbEpisodeOf, malChainEpisodeOf, overlappingSeasonSlots, tmdbSeasonOf } from '../../src/lib/server/episodeOrder.ts';

const seasons = (...counts) => counts.map((count, i) => ({ number: i + 1, count }));
const episodes = (...counts) => seasons(...counts).flatMap(({ number, count }) =>
	Array.from({ length: count }, (_, i) => ({ season: number, episode: i + 1 }))
);

const tmdb = seasons(26, 7, 11, 11, 8);
const listed = episodes(26, 18, 11, 11, 8);
const slots = overlappingSeasonSlots(listed, tmdb);
assert.equal(slots.size, 11);
assert.deepEqual(slots.get('2-8'), { season: 3, episode: 1 });
assert.deepEqual(slots.get('2-18'), { season: 3, episode: 11 });
assert.equal(slots.has('2-7'), false);
assert.equal(slots.has('4-1'), false);

const other = overlappingSeasonSlots(episodes(4, 9, 3, 4, 2), seasons(4, 2, 3, 4, 2));
assert.deepEqual(other.get('2-3'), { season: 3, episode: 1 });
assert.deepEqual(other.get('2-9'), { season: 4, episode: 4 });
assert.equal(overlappingSeasonSlots(episodes(26, 18, 10, 11, 8), tmdb).size, 0);
assert.equal(overlappingSeasonSlots(episodes(26, 18), tmdb).size, 0);
assert.equal(overlappingSeasonSlots(episodes(25, 25, 16, 19), seasons(85)).size, 0);
assert.equal(overlappingSeasonSlots(episodes(26, 7, 11, 11, 8), tmdb).size, 0);
console.log('PASS overlapping complete seasons fold into their original slots without guessing at partial or split seasons');

const id = 85937;
assert.deepEqual([0, 1, 2, 3, 4, 5].map((season) => catalogSeason(id, season)), [0, 1, null, 2, 3, 4]);
assert.deepEqual([0, 1, 2, 3, 4].map((season) => tmdbSeasonOf(id, season)), [0, 1, 3, 4, 5]);
assert.deepEqual(imdbEpisodeOf({ id, season: 3, episode: 1 }), { id, season: 2, episode: 8 });
assert.deepEqual(imdbEpisodeOf({ id, season: 5, episode: 1 }), { id, season: 4, episode: 1 });
assert.deepEqual(imdbEpisodeForCatalog('tt9335498', 2, 1), { season: 2, episode: 8 });
assert.equal(malChainEpisodeOf(id, 3, 34), 27);
assert.equal(malChainEpisodeOf(id, 4, 45), 38);
assert.equal(malChainEpisodeOf(123, 3, 34), 34);
assert.deepEqual(imdbEpisodeOf({ id: 123, season: 3, episode: 1 }), { id: 123, season: 3, episode: 1 });
console.log('PASS four-season display, TMDB story arcs, and IMDb episode coordinates are kept separate');

const swordsmith = inlineFilmDate({ year: 2023, date: '2023-02-03' });
const hashira = inlineFilmDate({ year: 2024, date: '2024-02-02' });
assert.ok(swordsmith > '2022-02-13' && swordsmith < '2023-04-09');
assert.ok(hashira > '2023-06-18' && hashira < '2024-05-12');
assert.equal(inlineFilmDate({ year: 2023 }), '2023-07-01');
assert.equal(inlineFilmDate({ year: null }), null);
console.log('PASS advance-screening films stay before their upcoming arcs when exact release dates are known');

{
	const weekly = (...days) => days.map((airDate, i) => ({ season: 1, episode: i + 1, name: `Part ${i + 1}`, airDate }));
	const season = weekly('2020-01-05', '2020-01-12', '2020-01-19', '2020-01-26');
	const film = (id, date, title = `The Film ${id}`) => ({ id, title, date, year: Number(date.slice(0, 4)) });
	const special = (episode, airDate, name, runtime = 24) => ({ season: 0, episode, airDate, name, runtime });
	const placed = (episodes, films, specials = [], how = {}) =>
		Object.fromEntries([...extrasAfter(episodes, films, specials, { anime: true, nameOf: (ep) => ep.name, ...how })].map(([after, list]) => [after, list.map((one) => one.key)]));

	assert.deepEqual(placed(season, [film(1, '2020-01-20'), film(2, '2020-01-12'), film(3, '2020-01-01')]), { 3: ['film-1'], 2: ['film-2'] }, 'after the latest episode by then; one from before the season isn’t its');
	assert.deepEqual(placed(season, [film(1, '2021-06-01'), film(2, '2020-02-01')], [special(1, '2020-05-01', 'A Quiet Day')]), { 4: ['film-2', 'sp-1', 'film-1'] }, 'after the season, by the day they came out');
	assert.deepEqual(placed(season, [film(1, '2021-06-01'), film(2, '2020-02-01')], [], { nextSeason: '2021-01-10' }), { 4: ['film-2'] }, 'up to the next season');
	assert.deepEqual(placed(season, [film(1, '2023-01-27')]), {}, 'or three years, without one');
	assert.deepEqual(placed(weekly('2020-01-05', '2020-01-12', null, '2022-01-01'), [film(1, '2021-01-01'), film(2, '2020-03-01')]), { 2: ['film-2'] }, 'never into a gap in the dates');
	assert.deepEqual(placed(weekly(null, null), [film(1, '2020-01-20')]), {});
	assert.deepEqual(placed([], [film(1, '2020-01-20')]), {});

	const bits = [
		special(1, '2020-01-13', 'A Day at the Beach'), special(2, '2020-01-13', 'Recap: The Story So Far'), special(3, '2020-01-13', 'A Short', 4),
		special(4, '2020-01-20', 'Memory of Snow'), special(5, '2020-01-26', 'Part 4'), special(6, null, 'Undated')
	];
	assert.deepEqual(placed(season, [film(9, '2020-01-20', 'The Show: Memory of Snow')], bits), { 2: ['sp-1'], 3: ['film-9'] }, 'no recaps, no shorts, nothing twice');
	assert.deepEqual(placed(season, [], bits, { anime: false }), {}, 'only an anime’s specials');
	const [one] = extrasAfter(season, [film(1, '2020-01-20')], [], { anime: true, nameOf: (ep) => ep.name }).get(3);
	assert.deepEqual([one.kind, one.film.id, one.year], ['Movie', 1, '2020']);
	console.log('PASS films and OVAs go after the episode that came out before them');
}
