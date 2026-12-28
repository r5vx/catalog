/**
 * The rule for which copy plays by itself, and in which language (src/lib/copyChoice.ts), on made-up copies:
 *   node scripts/dev/copy-picking-test.mjs
 * copy-choice-test.mjs plays the same rule in the real player.
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const { audioWanted, bestCopy, inWantedAudio, isSharpest, ownLanguage, sharpestCopy, siteOf, speaks, toMeasure } = await import('../../src/lib/copyChoice.ts');

/* ------------------------------------------------ the language */

const wanted = (how, languages, why) => assert.deepEqual(audioWanted(how), languages, why);
const anime = { anime: true, original: 'Japanese' };
wanted({ catalog: 'English', ...anime }, ['Japanese'], 'an anime starts in Japanese');
wanted({ catalog: '', ...anime }, ['Japanese']);
wanted({ catalog: 'English', original: 'English' }, ['English'], 'anything else in English');
wanted({ catalog: 'English', original: 'Korean' }, ['English', 'Korean'], 'then in its own language');
wanted({ catalog: 'English', ...anime, dub: true }, ['English', 'Japanese'], 'the dub, when that was picked last');
wanted({ catalog: 'English', ...anime, picked: 'Japanese', dub: true }, ['Japanese', 'English'], 'the show’s own choice first');
wanted({ catalog: 'English', ...anime, picked: 'English' }, ['English', 'Japanese'], 'the dub until another is picked');
wanted({ catalog: 'Spanish', ...anime }, ['Spanish', 'English', 'Japanese'], 'Catalog’s own language, then English');
wanted({ catalog: 'Spanish', ...anime, picked: 'Japanese' }, ['Japanese', 'Spanish', 'English']);
wanted({ catalog: 'English', original: 'Korean', picked: 'Korean' }, ['Korean', 'English']);
assert.deepEqual(['ja', 'ko', 'uk', 'cn', '', 'xx'].map((code) => ownLanguage(code)), ['Japanese', 'Korean', 'Ukrainian', 'Chinese', 'English', 'English']);
assert.equal(ownLanguage('', true), 'Japanese');

const copy = (source, audio, name = source) => ({ fid: source ? -6 : 101, quality: '1080p', size: '', name, ...(source ? { source, shareKey: `${source}:${audio}` } : {}), ...(audio ? { audio } : {}) });
const showbox = copy('', '', 'Bleach.S01E01.1080p.mkv');
const dual = { ...showbox, fid: 102, name: 'Bleach.S01E01.1080p.dual.mkv' };
const sub = copy('HiAnime', 'Japanese');
const dub = copy('HiAnime', 'English');
const suge = copy('AnimeSuge', 'Japanese');
const heard = (languages) => ({ 'fid:101': languages, 'fid:102': languages });

assert.equal(speaks(sub, 'Japanese', 'Japanese'), true);
assert.equal(speaks(dub, 'Japanese', 'Japanese'), false);
assert.equal(speaks(showbox, 'Japanese', 'Japanese'), true, 'a copy that doesn’t say is in the title’s own language');
assert.equal(speaks(showbox, 'English', 'Japanese'), false);
assert.equal(speaks(showbox, 'English', 'English'), true);
assert.equal(speaks(dual, 'English', 'Japanese'), true, '“dual” has both');
assert.equal(speaks(dual, 'Japanese', 'Japanese'), true);
assert.equal(speaks(dual, 'English', 'Japanese', heard([])), false, 'unless it had one track when it played');
assert.equal(speaks(showbox, 'English', 'Japanese', heard(['Japanese', 'English'])), true, 'what it had when it played counts');
assert.equal(speaks(dual, 'Japanese', 'Japanese', heard(['English'])), false);
assert.equal(speaks(showbox, 'English', 'English', heard(['Russian', 'Ukrainian', 'Kazakh', 'Uzbek'])), false, 'any language’s name counts');
assert.equal(speaks(showbox, 'Japanese', 'Japanese', heard(['Stereo'])), true, 'a track’s name that isn’t a language says nothing');
assert.equal(speaks({ ...showbox, name: 'Film.HINDI.Dual.Audio.mkv' }, 'Hindi', 'English'), true);

const all = [showbox, sub, dub, suge];
assert.deepEqual(inWantedAudio(all, ['Japanese'], 'Japanese'), { files: [showbox, sub, suge], language: 'Japanese' });
assert.deepEqual(inWantedAudio(all, ['English', 'Japanese'], 'Japanese'), { files: [dub], language: 'English' });
assert.deepEqual(inWantedAudio([dub], ['Japanese'], 'Japanese'), { files: [dub], language: '' }, 'nothing in it: all of them, and no language');
assert.equal(inWantedAudio([sub], ['Spanish', 'English', 'Japanese'], 'Japanese').language, 'Japanese');

/* ------------------------------------------------ how sharp */

const rates = (...pairs) => Object.fromEntries(pairs.map(([file, mbps, height = 1080, from = 'measured']) => [file.shareKey ?? `fid:${file.fid}`, { mbps, height, from }]));
const japanese = [showbox, sub, suge];
const sharpest = (first, samples, before) => sharpestCopy(first, japanese, samples, before);
assert.equal(sharpest(showbox, {}), showbox, 'nothing measured: the usual pick');
assert.equal(sharpest(showbox, rates([showbox, 1.9], [sub, 2.6], [suge, 5.1])), suge);
assert.equal(sharpest(suge, rates([suge, 4], [sub, 4.4])), suge, 'not for a tenth more');
assert.equal(sharpest(suge, rates([suge, 2.1], [sub, 4.4])), sub);
assert.equal(sharpest(showbox, rates([sub, 3.2])), showbox, 'an unmeasured one counts as its kind usually does');
assert.equal(sharpest(showbox, rates([sub, 4.4])), sub);
assert.equal(sharpest(suge, rates([sub, 4.4]), 5.1), suge, 'or as what it had an episode ago');
assert.equal(sharpest(showbox, rates([showbox, 3], [sub, 9, 720])), showbox, 'never 720p for its Mbps');
assert.equal(sharpest(showbox, rates([showbox, 3, 720], [sub, 1.6])), sub, 'but 1080p over 720p');
assert.equal(sharpest(showbox, rates([showbox, 1.9], [sub, 9, 1080, 'opening'])), showbox, 'an opening’s Mbps says nothing');
const unsaid = { ...sub, quality: 'HD', shareKey: 'movy:x' };
assert.equal(sharpestCopy(unsaid, [unsaid, suge], rates([unsaid, 7.1, 0], [suge, 1.6])), unsaid, 'the one playing keeps its Mbps when its height isn’t known');
const uhd = { ...showbox, fid: 103, quality: '2160p' };
assert.equal(sharpestCopy(uhd, [uhd, sub], rates([uhd, 14, 2160], [sub, 1.6])), uhd, 'a weak copy doesn’t beat a 4K file’s 1080p');
for (const flag of [{ burnedIn: true }, { pendingLink: true }, { quality: '2160p' }, { name: 'Bleach.CAM' }, { source: 'Nyaa' }]) {
	const other = { ...sub, ...flag };
	assert.equal(sharpestCopy(showbox, [showbox, other], rates([showbox, 1.9], [other, 9])), showbox, JSON.stringify(flag));
}

assert.equal(isSharpest(suge, japanese, rates([suge, 5.1], [sub, 2.6])), true);
assert.equal(isSharpest(sub, japanese, rates([suge, 5.1], [sub, 2.6])), false);
assert.equal(isSharpest(suge, japanese, rates([suge, 5.1])), false, 'nothing to compare it with: the source was picked');
assert.equal(isSharpest({ ...suge, quality: '2160p' }, japanese, rates([suge, 15], [sub, 2.6])), false, '4K was picked');

/* ------------------------------------------------ both */

const choose = (files, how = {}) => bestCopy(files, { languages: ['Japanese'], original: 'Japanese', ...how });
assert.equal(siteOf(suge), 'AnimeSuge');
assert.equal(siteOf(showbox), '');
assert.equal(choose(all), showbox, 'nothing known: Showbox’s');
assert.equal(choose([dub, sub, suge]), sub);
assert.equal(choose([dub]), dub, 'the dub when there’s nothing else');
assert.equal(choose(all, { samples: rates([showbox, 1.9], [sub, 2.6], [suge, 5.1], [dub, 9]) }), suge, 'never the dub for being sharper');
assert.equal(choose(all, { languages: ['English', 'Japanese'], samples: rates([suge, 5.1], [dub, 1.6]) }), dub);
assert.equal(choose(all, { last: suge }), suge, 'the source goes on');
assert.equal(choose(all, { last: suge, samples: rates([suge, 2.1], [sub, 4.4]) }), sub, 'until another is clearly sharper');
assert.equal(choose([showbox, sub], { last: suge }), showbox, 'or it doesn’t have the episode');
assert.equal(choose(all, { last: { ...showbox, mbps: 1.9 }, samples: rates([sub, 2.6]) }), sub, 'a show whose Showbox files are weak: the next one counts as weak');
assert.equal(choose([showbox, dual], { showbox: (files) => files.find((file) => file.fid === 101) }), showbox, 'the kind of file picked for the show');
assert.equal(choose([showbox, dual]), dual);
assert.equal(choose([{ ...showbox, quality: '720p' }, suge], { quality: '720p', samples: rates([suge, 9]) }).quality, '720p', '720p asked for');
assert.equal(choose([uhd, suge], { quality: '4K', samples: rates([suge, 9]) }), uhd, '4K asked for');
assert.equal(choose(all, { quality: 'HD', samples: rates([suge, 5.1]) }), suge, 'a copy called “HD” was picked: sharpness still counts');
const youtube = { ...sub, source: 'YouTube · Muse Asia', shareKey: 'channel:abc' };
assert.equal(choose([youtube, suge]), suge, 'YouTube only when nothing else has it');
assert.equal(choose([youtube, dub]), youtube, 'but before the dub');
// AnimeSuge lists both sounds for every episode of a long show, unchecked (Bleach).
const guess = { ...suge, unverifiedAudio: true };
assert.equal(choose([guess, dub]), guess, 'a copy not checked yet, before the dub');
assert.equal(choose([guess, sub]), sub, 'but after one that’s known to be there');
assert.equal(choose([guess, sub], { last: suge }), guess, 'and first when its source was playing until now');
assert.equal(choose([guess, sub], { samples: rates([guess, 5.1], [sub, 2.6]) }), guess, 'or once it’s measured: then it’s there');

// A paid copy plays before the free sites' until it turns out weaker, and is never looked up just to measure it.
const debrid = { ...sub, fid: -10, source: 'Real-Debrid', audio: undefined, shareKey: 'debrid:1080p:tv:1:1:1' };
assert.equal(choose([debrid, sub, suge], { samples: rates([suge, 5.1], [sub, 2.6]) }), debrid);
assert.equal(choose([debrid, sub, suge], { samples: rates([debrid, 1.8], [suge, 5.1]) }), suge);
assert.equal(choose([youtube, { ...youtube, shareKey: 'channel:def' }], { samples: rates([{ shareKey: 'channel:def' }, 9]) }), youtube, 'YouTube isn’t compared');

const rare = [showbox, dual, sub, dub, guess, { ...sub, shareKey: 'x:1', burnedIn: true }, { ...sub, shareKey: 'x:2', source: 'AllAnime' }];
const japaneseOnly = { languages: ['Japanese'], original: 'Japanese' };
assert.deepEqual(toMeasure(rare, japaneseOnly), [dual, sub, guess], 'measured: its language only, one of Showbox’s files');
assert.deepEqual(toMeasure([sub, dub], japaneseOnly), [], 'nothing to choose between');
assert.deepEqual(toMeasure([debrid, sub, suge], japaneseOnly), [], 'nothing would take a paid copy’s place');
assert.deepEqual(toMeasure([debrid, sub, suge], { ...japaneseOnly, samples: rates([debrid, 1.8]) }), [sub, suge], 'unless it’s known to be weak');
assert.deepEqual(toMeasure([youtube, { ...youtube, shareKey: 'channel:def' }], japaneseOnly), [], 'looking a YouTube copy up starts it');
assert.deepEqual(toMeasure(rare, { ...japaneseOnly, quality: '720p' }), [], '720p asked for');

const film = (files, samples, how = {}) => bestCopy(files, { languages: ['English'], original: 'English', movie: true, samples, ...how });
const vidfast = { fid: -8, quality: 'HD', name: 'Vidfast', size: '', source: 'Vidfast', shareKey: 'vidfast:movie:1:0:0' };
const spanish = { ...vidfast, source: 'Movy', audio: 'Spanish', shareKey: 'movy:movie:1:0:0:es' };
assert.equal(film([showbox, vidfast], rates([showbox, 3.2], [vidfast, 6.3])), vidfast);
assert.equal(film([showbox, spanish], rates([showbox, 3.2], [spanish, 6.3])), showbox, 'never another language for being sharper');
assert.equal(film([showbox, vidfast], rates([vidfast, 1.6])), showbox, 'a weak copy measured first doesn’t beat an unmeasured one');
assert.equal(film([showbox, vidfast], rates([vidfast, 6.3])), vidfast);
// The Internet Archive's upload of a newer film waits for all the others, also one not asked yet (Fight Club, 2026-12-27).
const { uploadsLast } = await import('../../src/lib/archiveMatch.ts');
const upload = { fid: -91, quality: '', name: 'Fight Club', size: '', source: 'Internet Archive', shareKey: 'archive:tmdb:550' };
const unasked = { fid: -4, quality: 'HD', name: '7Movies', size: '', source: '7Movies', shareKey: 'vidrift:movie:550:0:0:avc', pendingLink: true };
assert.equal(film(uploadsLast([upload, vidfast], 1999), {}).source, 'Vidfast');
assert.equal(film(uploadsLast([upload, unasked], 1999), {}).source, '7Movies');
assert.equal(film(uploadsLast([upload], 1999), {}).source, 'Internet Archive', 'when there is nothing else');
assert.equal(film(uploadsLast([upload, vidfast], 1940), {}).source, 'Internet Archive', 'an old film may start on it');
// A last-resort upload stays last even when its bitrate measures sharper.
const uploadLast = { ...upload, lastResort: true };
assert.equal(film([uploadLast, vidfast], rates([uploadLast, 9], [vidfast, 3])), vidfast, 'measured sharpness never promotes a last-resort upload');
const subLast = { ...sub, lastResort: true };
assert.equal(sharpestCopy(showbox, [showbox, subLast], rates([showbox, 1.9], [subLast, 9])), showbox, 'nor on a show');
assert.deepEqual(toMeasure([showbox, subLast], { languages: ['Japanese'], original: 'Japanese' }), [showbox], 'and it is not measured');
// A film told in parts (Memories): a whole-film copy plays by default, not Part 1 (the 40-minute segment),
// and parts aren't measured ahead or taken over for sharpness while a whole-film copy is listed.
const part1 = { fid: -6, quality: '1080p', name: 'HiAnime · Part 1 · Japanese audio', size: '', source: 'HiAnime', shareKey: 'hianime:1462:1:sub', audio: 'Japanese', part: 1 };
const wholeFilm = { fid: -4, quality: 'HD', name: '7Movies', size: '', source: '7Movies', shareKey: 'vidrift:movie:42994:0:0:avc' };
const japaneseFilm = (files, samples = {}) => bestCopy(files, { languages: ['Japanese'], original: 'Japanese', movie: true, samples });
assert.equal(japaneseFilm([part1, wholeFilm]), wholeFilm, 'a whole-film copy is chosen over Part 1 of a film told in parts');
assert.equal(japaneseFilm([part1]), part1, 'a part still plays when it is all there is');
assert.deepEqual(toMeasure([part1], { languages: ['Japanese'], original: 'Japanese' }), [], 'a part is not measured ahead');
assert.equal(japaneseFilm([part1, wholeFilm], { 'hianime:1462:1:sub': { mbps: 9, height: 1080, from: 'played' } }), wholeFilm, 'a sharp part never takes over from the whole film');
console.log('The language a title starts in, and its sharpest copy in it: passed.');
