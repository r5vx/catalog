// Which titles count as one you have (src/lib/titleFinder.ts): on a person's page and a list a friend sent.
// node scripts/dev/title-finder-test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const { titleFinder } = await import('../../src/lib/titleFinder.ts');

const tmdb = (title, year, id, categorySlug = id.startsWith('tv:') ? 'tv' : 'movies') => ({ title, year, source: 'tmdb', sourceId: id, categorySlug });
const anilist = (title, year, id) => ({ title, year, source: 'anilist', sourceId: id, categorySlug: 'anime' });

const find = titleFinder([
	tmdb('The Lion King', 1994, 'movie:8587'), tmdb('Frozen', 2013, 'movie:109445'), tmdb('The Interview', 2014, 'movie:228967'), tmdb('Rocky', 1976, 'movie:1366'),
	tmdb('Attack on Titan', 2013, 'tv:1429', 'anime'), tmdb('Hunter x Hunter', 2011, 'tv:46298', 'anime'), tmdb('Your Name.', 2016, 'movie:372058', 'anime'),
	tmdb('Monster', 2003, 'movie:504'), tmdb('Spirited Away', 2001, 'movie:129')
]);
const found = (wanted) => find(wanted)?.title ?? null;

assert.equal(found(tmdb('Le Roi Lion', '1994', 'movie:8587')), 'The Lion King', "by TMDB's number, whatever it's called");
assert.equal(found(tmdb('The Lion King', '2019', 'movie:420818')), null);
assert.equal(found(tmdb('The Interview', '1998', 'movie:36095')), null);
assert.equal(found(tmdb('Frozen II', '2019', 'movie:330457')), null);
assert.equal(found(tmdb('Rocky II', '1979', 'movie:1367')), null);
console.log("PASS TMDB's titles go by their number: a remake or a sequel is another one");

assert.equal(found(anilist('Attack on Titan', '2013', '16498')), 'Attack on Titan');
assert.equal(found(anilist('Attack on Titan Season 3', '2018', '99147')), 'Attack on Titan');
assert.equal(found(anilist('Attack on Titan Final Season', '2020', '110277')), 'Attack on Titan');
assert.equal(found(anilist('Hunter x Hunter (2011)', '2011', '11061')), 'Hunter x Hunter');
assert.equal(found(anilist('Hunter x Hunter', '1999', '136')), null, 'the older version of the show');
assert.equal(found(anilist('Your Name.', '2016', '21519')), 'Your Name.');
assert.equal(found(anilist('Monster', '2004', '19')), null, 'a film with the same name');
assert.equal(found(anilist('Attack on Titan', '2012', '16498')), 'Attack on Titan', "a year apart: New Year's");
console.log('PASS an anime on AniList is found among titles from TMDB, by its name and year');

const kept = [anilist('Mob Psycho 100 II', 2019, '101338'), anilist('Fruits Basket (2019)', 2019, '105334'), tmdb('Dune', 2021, 'movie:438631'), { title: 'Home videos', year: null, source: 'manual', sourceId: null, categorySlug: 'movies' }];
const seasons = titleFinder(kept, true);
assert.equal(seasons(anilist('Mob Psycho 100', '2016', '21507'))?.sourceId, '101338', 'any season of the show');
assert.equal(titleFinder(kept)(anilist('Mob Psycho 100', '2016', '21507')), undefined, "a friend's other season is one to add");
assert.equal(seasons(tmdb('Mob Psycho 100', '2016', 'tv:67075', 'anime'))?.sourceId, '101338');
assert.equal(seasons(anilist('Fruits Basket', '2001', '120')), undefined, 'the older version of the show');
assert.equal(seasons({ title: 'Dune', year: 1984 }), undefined);
assert.equal(seasons({ title: 'Dune', year: 2021 })?.sourceId, 'movie:438631', 'an old file without numbers');
assert.equal(seasons({ title: 'Dune' })?.sourceId, 'movie:438631');
assert.equal(seasons({ title: 'Home Videos!', source: 'manual', year: 1999 })?.title, 'Home videos');
console.log('PASS titles kept from AniList, and ones with no number at all');
