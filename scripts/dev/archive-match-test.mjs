// Run with: node scripts/dev/archive-match-test.mjs
// Internet Archive uploads are found by title search; these guard against another film with the
// same first words or the same name from another year being offered as the film.
import assert from 'node:assert/strict';
import { oldEnoughForArchive, archiveSearchTitleMatches, archiveYear, filmDurationMatches, looseTitleMatch, matchesArchiveTitle, titleMentionsFilm, yearsIn } from '../../src/lib/archiveMatch.ts';
import { episodeNameMatches, isShowUploadTitle, parseEpisodeFile, seasonOfUploadTitle } from '../../src/lib/archiveTitles.ts';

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
assert.equal(looseTitleMatch('Resident Evil - Retribution', residentEvil), false);
assert.equal(archiveSearchTitleMatches({ title: 'Resident Evil - Retribution', year: '2026' }, residentEvil), false);
assert.equal(looseTitleMatch('Toy Story', film('Toy Story 5', '2026-06-19', 102)), false);
assert.equal(looseTitleMatch('The Movie', film('Movie', '2026-01-01', 90)), true, 'a/the/of/and are connecting words');

// Wikidata-linked copies keep the stricter original check.
assert.equal(matchesArchiveTitle({ title: 'His Girl Friday', year: '1940' }, film('His Girl Friday', '1940-01-11', 92)), true);
assert.equal(matchesArchiveTitle({ title: 'His Girl Friday' }, film('His Girl Friday', '1940-01-11', 92)), false);
assert.equal(matchesArchiveTitle({ title: 'His Girl Friday', year: ['1939', '1940'] }, film('His Girl Friday', '1940-01-11', 92)), true);
assert.equal(matchesArchiveTitle({ title: 'His Girl Friday', year: ['1939'] }, film('His Girl Friday', '1940-01-11', 92)), false);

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


// Internet Archive titles carry cast lists, alternate-language names, bracketed notes and remaster years.
const charade = film('Charade', '1963-12-05', 113);
assert.equal(archiveSearchTitleMatches({ title: 'Charade ( 1963) Cary Grant & Audrey Hepburn Comedy Mystery Thriller', date: '1963-12-05' }, charade), true);
assert.equal(archiveSearchTitleMatches({ title: 'The General (complete & clearer) (1926)', year: '1926,1927' }, film('The General', '1926-12-31', 79)), true);
assert.equal(archiveSearchTitleMatches({ title: 'Nosferatu, eine Symphonie des Grauens (A Symphony of Horror)', year: '1922' }, film('Nosferatu', '1922-03-04', 94, 'Nosferatu, eine Symphonie des Grauens')), true);
assert.equal(archiveSearchTitleMatches({ title: 'Le Voyage Dans La Lune (A Trip to the Moon) - 1902 - Georges Méliès', year: '1902' }, film('A Trip to the Moon', '1902-09-01', 15, 'Le Voyage dans la Lune')), true);
assert.equal(archiveSearchTitleMatches({ title: 'The Testament of Dr. Mabuse - Das Testament des Dr. Mabuse (restored) (1933, Fritz Lang)', date: '1933' }, film('The Testament of Dr. Mabuse', '1933-05-01', 122, 'Das Testament des Dr. Mabuse')), true);
assert.equal(archiveSearchTitleMatches({ title: 'THE MAN WHO LAUGHS - 1928 REMASTER' }, film('The Man Who Laughs', '1928-04-27', 110)), true);
assert.equal(archiveSearchTitleMatches({ title: 'Freaks.[ 1932]. DVDRip. Xvi D FRAGMENT' }, film('Freaks', '1932-02-12', 64)), true);
assert.equal(archiveSearchTitleMatches({ title: '"The Hunchback of Notre Dame" (1923) starring Lon Chaney and Patsy Ruth Miller', year: '1923' }, film('The Hunchback of Notre Dame', '1923-09-02', 113)), true);
assert.equal(archiveSearchTitleMatches({ title: 'Saving Private Ryan (Magyar + English)+ Magyar Felirat HU: Infó', date: '1998-09-17' }, film('Saving Private Ryan', '1998-07-24', 169)), true);
assert.equal(archiveSearchTitleMatches({ title: 'Charade', description: 'Released in 1963' }, charade), true, 'a year in the description is evidence');
assert.deepEqual(yearsIn('Film.1920x1080.mp4'), []);
assert.equal(archiveSearchTitleMatches({ title: 'The General', year: '2020' }, film('The General', '1920-12-31', 79), ['The.General.1920x1080.mp4']), false, 'a resolution is not a release year');
assert.equal(archiveSearchTitleMatches({ title: 'Amelie (2001)', year: '2001' }, film('Amélie', '2001-04-25', 122)), true);
assert.equal(archiveSearchTitleMatches({ title: 'MASH (1970)', year: '1970' }, film('M*A*S*H', '1970-01-25', 116)), true);
// A different year quoted before the real one is not a note after this film's title.
assert.equal(archiveSearchTitleMatches({ title: 'Charade (1963) 1994 Restoration', date: '1994-01-01' }, film('Charade', '1994-01-01', 100)), false);
// A collection upload's file is the one naming the film, not merely another file of similar length.
const benHur = film('Ben-Hur', '1959-11-18', 212);
assert.equal(titleMentionsFilm('Ben-Hur (1959', benHur), true);
assert.equal(titleMentionsFilm('Ver Los Diez Mandamientos (1956)', benHur), false);
assert.equal(titleMentionsFilm('NightOfTheLivingDead_PS3', film('Night of the Living Dead', '1968-10-01', 96)), true);
assert.equal(titleMentionsFilm('Something.mp4', film('The Thing', '1982-06-25', 109)), false);
assert.equal(titleMentionsFilm('Bathroom.mp4', film('The Room', '2003-09-03', 99)), false);
assert.equal(titleMentionsFilm('Alienation.mp4', film('Alien', '1979-05-25', 117)), false);
assert.equal(titleMentionsFilm('The.Thing.1982.1080p.mp4', film('The Thing', '1982-06-25', 109)), true);
assert.equal(titleMentionsFilm('TheThing1982.mp4', film('The Thing', '1982-06-25', 109)), true);
assert.equal(titleMentionsFilm('NightOfTheLivingDead1968', film('Night of the Living Dead', '1968-10-01', 96)), true);
assert.equal(titleMentionsFilm('nightofthelivingdead_1968', film('Night of the Living Dead', '1968-10-01', 96)), true);
// An extended cut may run up to a quarter longer, while a shortened clip is still refused.
assert.equal(filmDurationMatches(110, 7975), true);
assert.equal(filmDurationMatches(110, 5000), false);

// Archive TV collection parsing: show titles, season folders, overall numbering and episode names.
assert.equal(isShowUploadTitle('The Lone Ranger TV Show', ['The Lone Ranger']), true);
assert.equal(isShowUploadTitle('Bonanza public domain episodes', ['Bonanza']), true);
assert.equal(isShowUploadTitle('MASH complete series', ['M*A*S*H']), true);
assert.equal(isShowUploadTitle("M*A*S*H* Full Series Multi Audio and Subs", ['M*A*S*H']), true);
assert.equal(isShowUploadTitle('M*A*S*H: NOT Full Series (No Laugh Track)', ['M*A*S*H']), false);
assert.equal(isShowUploadTitle('The New Perry Mason', ['Perry Mason']), false);
assert.equal(isShowUploadTitle('Thomas & Friends', ['Friends']), false);
assert.equal(isShowUploadTitle('Transformers Season 1 1984 (1080p)', ['The Transformers']), true);
assert.equal(isShowUploadTitle('Powerpuff Girls (Complete Series)', ['The Powerpuff Girls']), true);
assert.equal(isShowUploadTitle('Chip \'n Dale Rescue Rangers Vol. 1 (Laserdisc)', ["Chip 'n' Dale: Rescue Rangers"]), true);
assert.equal(seasonOfUploadTitle('The Addams Family (Season 1)'), 1);
assert.equal(seasonOfUploadTitle('The Twilight Zone 1959 S02'), 2);
assert.equal(seasonOfUploadTitle('Season 1-5 Complete'), undefined);
const parsedEp = (name, only = 1, names = []) => { const p = parseEpisodeFile(name, only, names); return p ? [p.season, p.episodes, p.label, Boolean(p.overall), Boolean(p.bare)] : null; };
assert.deepEqual(parsedEp('Get Smart S01E01 (Mr. Big).mp4'), [1, [1], 'Mr. Big', false, false]);
assert.deepEqual(parsedEp('s01e01_EntertheLoneRanger.mp4'), [1, [1], 'EntertheLoneRanger', false, false]);
assert.deepEqual(parsedEp('Bonanza s01e19.mp4'), [1, [19], 'Bonanza s01e19', false, false]);
assert.deepEqual(parsedEp('BonanzaS02e02.mp4'), [2, [2], 'BonanzaS02e02', false, false]);
assert.deepEqual(parsedEp("S01 E01-E02  Brother's Keeper, PILOT.mp4"), [1, [1, 2], "Brother's Keeper, PILOT", false, false]);
assert.deepEqual(parsedEp('The Twilight Zone (1959) - S01e01 - Where Is Everybody (1080P).mp4'), [1, [1], 'Where Is Everybody (1080P)', false, false]);
assert.deepEqual(parsedEp('MASH/1/01x01 Pilot.mp4'), [1, [1], 'Pilot', false, false]);
assert.deepEqual(parsedEp('Season 4/27. The Walls Of Night.mp4'), [4, [27], 'The Walls Of Night', false, false]);
assert.deepEqual(parsedEp('Green Acres Season 2/Green Acres - 033 - Wings Over Hooterville.mp4', 1, ['Green Acres']), [2, [33], 'Wings Over Hooterville', true, false]);
assert.deepEqual(parsedEp('UFO.01.Identified.mp4', 1, ['UFO']), [1, [1], 'Identified', true, false]);
assert.deepEqual(parsedEp('Powerpuff Girls - 01,01 - Insect Inside - Powerpuff Bluff.mp4'), [1, [1], 'Insect Inside - Powerpuff Bluff', false, false]);
assert.deepEqual(parsedEp('Dexter_s_Laboratory_S01E01.mp4'), [1, [1], 'Dexter_s_Laboratory_S01E01', false, false]);
assert.equal(parseEpisodeFile('The Rifleman - Day of the Hunter.mp4', 1, ['The Rifleman']), null);
// Quality/year suffixes after a code are not episode ranges.
assert.deepEqual(parsedEp('Show - S01E01 - 1080p.mp4'), [1, [1], '1080p', false, false]);
assert.deepEqual(parsedEp('Show.S01E01-720p.mp4'), [1, [1], '720p', false, false]);
assert.deepEqual(parsedEp('Show 1x01-720p.mp4'), [1, [1], '720p', false, false]);
assert.deepEqual(parsedEp('Show - S01E01 - 2024.mp4'), [1, [1], '2024', false, false]);
// Specials folders and S00E00 map to season 0's first special, and "Part N"/"Disc N"/"Vol N" are not episodes.
assert.deepEqual(parsedEp('Show/Specials/01 - Christmas Special.mp4'), [0, [1], 'Christmas Special', false, false]);
assert.deepEqual(parsedEp('Show S00E00.mp4'), [0, [1], 'Show S00E00', false, false]);
assert.equal(parsedEp('Show - Part 1.mp4', 1, ['Show']), null);
assert.equal(parsedEp('Show - Part 2.mp4', 1, ['Show']), null);
assert.equal(parsedEp('Show - Disc 1.mp4', 1, ['Show']), null);
assert.equal(parsedEp('Show - Vol 1.mp4', 1, ['Show']), null);
assert.equal(episodeNameMatches('s01e01_EntertheLoneRanger.mp4', 'Enter the Lone Ranger'), true);
assert.equal(episodeNameMatches('Get Smart S01E01 (Mr. Big).mp4', 'Mr. Big'), true);
assert.equal(episodeNameMatches('Bonanza s01e19.mp4', 'The Gunmen'), false);
assert.equal(episodeNameMatches('GRANNYS_GARDEN.mp4', "Granny's Garden"), true);
console.log('archive-match-test: extended title, collection and TV parsing assertions passed');

console.log('archive-match-test: all assertions passed');
