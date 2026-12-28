// Run with: node scripts/dev/archive-match-test.mjs
// Internet Archive uploads are found by title search; these guard against another film with the
// same first words or the same name from another year being offered as the film.
import assert from 'node:assert/strict';
import { oldEnoughForArchive, archiveSearchTitleMatches, archiveYear, filmDurationMatches, looseTitleMatch, matchesArchiveTitle } from '../../src/lib/archiveMatch.ts';

const film = (title, release_date, runtime, original_title = title) => ({ title, original_title, release_date, runtime });

// The wrong-film case from the 2026-12-21 reports: Resident Evil (2026) met Resident Evil: Retribution.
const residentEvil = film('Resident Evil', '2026-09-16', 94);
assert.equal(archiveSearchTitleMatches({ title: 'Resident Evil: Retribution' }, residentEvil), false);
assert.equal(archiveSearchTitleMatches({ title: 'Resident Evil: Retribution', year: '2012' }, residentEvil), false);
assert.equal(archiveSearchTitleMatches({ title: 'Resident Evil: Retribution', year: '2026' }, residentEvil), false);
assert.equal(archiveSearchTitleMatches({ title: 'Resident Evil (2026)', year: '2026' }, residentEvil), true);
assert.equal(archiveSearchTitleMatches({ title: 'Resident Evil: Retribution' }, { ...residentEvil, title: 'Resident Evil: Retribution' }), false, 'no year at all is not a match');

// Same-name films from another year, and uploads that never say a year.
const smith = film('Mr. & Mrs. Smith', '2005-06-07', 120);
assert.equal(archiveSearchTitleMatches({ title: 'Mr. & Mrs. Smith ( 2005)', year: '2005-06-09' }, smith), true);
assert.equal(archiveSearchTitleMatches({ title: 'Mr & Mrs Smith (DVD)' }, smith), false);
assert.equal(archiveSearchTitleMatches({ title: 'Mr. & Mrs. Smith (Complete TV Series) 1996', year: '1996' }, smith), false);
assert.equal(archiveSearchTitleMatches({ title: 'Mr. & Mrs. Smith (1941)', year: '1941' }, smith), false);
const adoration = film('Adoration', '2013-05-15', 100);
assert.equal(archiveSearchTitleMatches({ title: 'Adoration' }, adoration), false);
assert.equal(archiveSearchTitleMatches({ title: 'Adoration', year: '2008' }, adoration), false);
assert.equal(archiveSearchTitleMatches({ title: 'Adoration (2013)', year: '2013' }, adoration), true);

// Good matches that write the year outside the brackets, or add a language tag or connectors.
assert.equal(archiveSearchTitleMatches({ title: 'The Hunger Games - 2012' }, film('The Hunger Games', '2012-03-21', 142)), true);
assert.equal(archiveSearchTitleMatches({ title: 'The Hunger Games: The Ballad Of Songbirds Snakes (2023)', year: '2023' }, film('The Hunger Games: The Ballad of Songbirds & Snakes', '2023-11-15', 157)), true);
assert.equal(archiveSearchTitleMatches({ title: '[Eng dub]「Suzume」 (2022)' }, film('Suzume', '2022-11-11', 122)), true);
assert.equal(archiveSearchTitleMatches({ title: 'The Odyssey (2026)' }, film('The Odyssey', '2026-07-17', 173)), true);
assert.equal(archiveSearchTitleMatches({ title: 'Toy Story 5 (2026)' }, film('Toy Story 5', '2026-06-19', 102)), true);
assert.equal(archiveSearchTitleMatches({ title: 'Spider-Man: Brand New Day (2026)' }, film('Spider-Man: Brand New Day', '2026-07-31', 145)), true);

// Same words in another order or an added word are a different film.
assert.equal(looseTitleMatch('Retribution: Resident Evil', residentEvil), false);
assert.equal(looseTitleMatch('Resident Evil Retribution', residentEvil), false);
assert.equal(looseTitleMatch('Resident Evil: Retribution', residentEvil), false);
assert.equal(looseTitleMatch('Resident Evil FULL MOVIE', residentEvil), true, 'edition words are fine; the year check decides');
assert.equal(looseTitleMatch('Resident Evil trailer', residentEvil), false);
assert.equal(looseTitleMatch('Toy Story', film('Toy Story 5', '2026-06-19', 102)), false);
assert.equal(looseTitleMatch('The Movie', film('Movie', '2026-01-01', 90)), true, 'a/the/of/and are connecting words');

// Wikidata-linked copies keep the stricter original check.
assert.equal(matchesArchiveTitle({ title: 'His Girl Friday', year: '1940' }, film('His Girl Friday', '1940-01-11', 92)), true);
assert.equal(matchesArchiveTitle({ title: 'His Girl Friday' }, film('His Girl Friday', '1940-01-11', 92)), false);

// Upload years: metadata year/date first, then a year in the title.
assert.equal(archiveYear({ title: '[Eng dub]「Suzume」 (2022)' }), 2022);
assert.equal(archiveYear({ title: 'Mr & Mrs Smith (DVD)' }), 0);
assert.equal(archiveYear({ title: 'The Hunger Games - 2012' }), 2012);
assert.equal(archiveYear({ title: 'Adoration', year: '2008-05-01' }), 2008);

// File length has to agree with TMDB's whole-minute runtime (existing rule).
assert.equal(filmDurationMatches(96, 5752), true);
assert.equal(filmDurationMatches(96, 1190), false);
assert.equal(filmDurationMatches(1, 3.08), true);
assert.equal(filmDurationMatches(0, 300), false);
assert.equal(filmDurationMatches(120, 6904), true);
assert.equal(filmDurationMatches(94, 5760), true, 'Retribution would pass by length alone');

// Uploads come first only of what's old enough to belong there (Fight Club and Chernobyl started in 480p, 2026-12-27).
assert.deepEqual([1926, 1940, 1963, 1964, 1999, 2019, 0, NaN].map(oldEnoughForArchive), [true, true, true, false, false, false, false, false]);

console.log('archive-match-test: all assertions passed');
