import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { gameLookup } from '../../src/lib/gameLookup.ts';
import { filmSearch, revealTitle } from '../../src/lib/server/catasong/filmSearch.ts';
import { filmCredits, filmHints } from '../../src/lib/server/catasong/filmHints.ts';
import { cycleChoices, recordPick } from '../../src/lib/server/catasong/cycle.ts';
import { judgeFilm } from '../../src/lib/server/catasong/filmPlay.ts';
import { rankAnimeNames, rankSongMatches, searchWords } from '../../src/lib/gameSearch.ts';
import { encode } from 'jpeg-js';
import { frameSignature, rankFrames, sampleFrames } from '../../src/lib/server/catasong/frameOrder.ts';
import { capsGallery, capsMatches, loadCapsIndex } from '../../src/lib/server/catasong/screencaps.ts';
import { recentHighScores } from '../../src/lib/gameHighScores.ts';

const feedLevels = [{ value: 'hard', label: 'Hard' }];
const feedGenres = [{ key: 'rap', label: 'Rap' }];
const boards = ['freeze|hard', 'catasong-day|rap|typed', 'anisong|hard|choice', 'freeze-day', 'catasong|rap|choice', 'freeze|old'];
const friend = { id: 'ann', name: 'Ann', avatar: 0,
	bests: Object.fromEntries(boards.map((key, i) => [key, i + 1])),
	bestAt: Object.fromEntries(boards.map((key, i) => [key, i + 1])) };
const feed = recentHighScores([
	friend,
	{ id: 'ben', name: 'Ben', avatar: 0, bests: { 'freeze-day': 10 } },
	{ id: 'cam', name: 'Cam', avatar: 0, bests: { 'freeze-day': 0 }, bestAt: { 'freeze-day': 100 } }
], feedLevels, feedLevels, feedGenres);
assert.deepEqual(feed.map((item) => item.board), [
	{ game: 'catasong', daily: false, genre: 'rap', mode: 'choice' },
	{ game: 'freeze', daily: true },
	{ game: 'anisong', level: 'hard', mode: 'choice' },
	{ game: 'catasong', daily: true, genre: 'rap', mode: 'typed' },
	{ game: 'freeze', daily: false, level: 'hard' }
]);
assert.equal(feed[3].settings, 'Daily · Rap · Type it');
assert.equal(feed[3].score, 2);
assert.equal(feed[3].at, 2);
assert.equal(feed[3].friend.name, 'Ann');
assert.equal(recentHighScores([friend, { ...friend, id: 'second' }], feedLevels, feedLevels, feedGenres).length, 5);
console.log('Leaderboard: recent friend records, exact board settings, old-server fallback and five-score limit passed.');

const answerCredits = filmCredits({
	credits: { crew: [{ id: 7, job: 'Director' }, { id: 11, job: 'Director' }, { id: 9, job: 'Producer' }] },
	production_companies: [{ id: 4 }, { id: 4 }, {}]
}, 2);
assert.deepEqual(answerCredits, { directorIds: [7, 11], studioIds: [4], collection: 2 });
assert.deepEqual(filmHints(answerCredits, filmCredits({
	credits: { crew: [{ id: 11, job: 'Director' }] }, production_companies: [{ id: 4 }]
}, null)), ['director', 'studio']);
assert.deepEqual(filmHints(answerCredits, filmCredits({ production_companies: [{ id: 4 }] }, null)), ['studio']);
assert.deepEqual(filmHints(answerCredits, filmCredits({ credits: { crew: [{ id: 7, job: 'Director' }] } }, 2)), ['director']);
assert.deepEqual(filmHints(answerCredits, filmCredits({
	credits: { crew: [{ id: 7, job: 'Producer' }, { id: 9, job: 'Director' }] }
}, 2)), []);
assert.deepEqual(filmHints(answerCredits, null), []);
console.log('Freeze Frame: shared directors and production companies, multiple hints and missing credits passed.');

const movieGuess = (id) => ({ id, title: `Film ${id}`, year: null });
const emptyPlay = () => ({ tries: [], done: false, won: false });
let releaseClues;
const heldClues = new Promise((resolve) => { releaseClues = resolve; });
const ongoingPlay = emptyPlay();
let streak = 98;
const submit = async (id) => {
	if (await judgeFilm(1, movieGuess(id), ongoingPlay, 6, () => heldClues)) streak++;
};
const lateMiss = submit(2);
await Promise.all([submit(1), submit(1)]);
releaseClues({ series: true, hints: ['director'] });
await lateMiss;
assert.equal(streak, 99);
assert.deepEqual(ongoingPlay, { tries: [], done: true, won: true });
const lastTry = emptyPlay();
for (let i = 0; i < 5; i++) assert.equal(await judgeFilm(1, null, lastTry, 6, () => heldClues), false);
assert.deepEqual(await Promise.all([
	judgeFilm(1, movieGuess(2), lastTry, 6, () => heldClues),
	judgeFilm(1, movieGuess(2), lastTry, 6, () => heldClues)
]), [true, false]);
assert.equal(lastTry.tries.length, 6);
console.log('Freeze Frame: stale wrong/repeated guesses never score a finished round twice.');

const wholePool = Array.from({ length: 175 }, (_, id) => id + 1);
let cycle = { seen: [] };
for (const id of wholePool) {
	const { choices, reset } = cycleChoices(wholePool, (value) => value, cycle);
	assert.equal(reset, false);
	assert.equal(choices[0], id);
	cycle = recordPick(cycle, id, reset);
	if (id === 101) cycle = JSON.parse(JSON.stringify(cycle));
}
assert.deepEqual(cycleChoices(wholePool, (value) => value, cycle, false), { choices: [], reset: false });
const nextCycle = cycleChoices(wholePool, (value) => value, cycle);
assert.equal(nextCycle.reset, true);
assert.equal(nextCycle.choices.includes(175), false);
assert.deepEqual(recordPick(cycle, nextCycle.choices[0], nextCycle.reset), { seen: [1], last: 1 });
assert.deepEqual(cycleChoices([175], (value) => value, cycle), { choices: [175], reset: true });
assert.deepEqual(cycleChoices([1, 175, 176], (value) => value, cycle), { choices: [176], reset: false });
console.log('Endless games: 175 unique picks, saved history, growth and exhaustion rules passed.');

const jpg = (rgb) => encode({ width: 16, height: 16, data: Uint8Array.from({ length: 16 * 16 * 4 }, (_, i) => [...rgb, 255][i % 4]) }, 90).data;
const scenery = frameSignature(jpg([22, 64, 90]));
const portrait = frameSignature(jpg([210, 175, 142]));
const promo = frameSignature(jpg([70, 80, 10]));
assert.ok(scenery && portrait && promo);
assert.equal(frameSignature(new Uint8Array([1, 2, 3])), null);
assert.deepEqual(sampleFrames(Array.from({ length: 10 }, (_, i) => i), 6), [1, 2, 3, 4, 5, 6, 7, 8]);
assert.deepEqual(rankFrames([
	{ address: 'promo', signature: promo }, { address: 'portrait', signature: portrait },
	{ address: 'scenery', signature: scenery }
], promo, 3), ['scenery', 'portrait', 'promo']);
assert.deepEqual(rankFrames([{ address: 'missing', signature: null }, { address: 'known', signature: scenery }], null, 2), ['known', 'missing']);
console.log('Freeze Frame: gallery edges trimmed; scenery opens, portrait and backdrop-like clues follow; missing thumbnails fall back.');

const film = (id, title, year = 1977, vote_count = 100) => ({ id, title, release_date: `${year}-01-01`, vote_count });
const distracting = Array.from({ length: 10 }, (_, i) => film(100 + i, `Documentary on interstellar wars ${i}`));
const franchise = [film(11, 'Star Wars', 1977, 5), film(1891, 'The Empire Strikes Back', 1980, 14000),
	{ ...film(1892, 'Return of the Jedi', 1983, 12000), original_title: 'Star Wars: Return of the Jedi' }];
const upstream = [...distracting, ...franchise];
const before = [...upstream].sort((a, b) => Number(b.vote_count >= 50) - Number(a.vote_count >= 50)).slice(0, 8);
assert.ok(before.every((item) => !franchise.includes(item)));
assert.deepEqual((await filmSearch('star wars', async () => upstream)).slice(0, 2).map((item) => item.id), [11, 1892]);
assert.deepEqual((await filmSearch('The Thing (1982)', async (query) => {
	assert.equal(query, 'The Thing');
	return [film(1, 'The Thing', 2011), film(2, 'The Thing', 1982)];
})).map((item) => item.id), [2, 1]);
assert.equal((await filmSearch('Blade Runner 2049', async (query) => query.endsWith('2049') ?
	[film(3, 'Blade Runner 2049', 2017)] : [film(4, 'Blade Runner', 1982)]))[0].id, 3);
assert.equal((await filmSearch('wall-e', async (query) => query === 'wall·e' ? [film(5, 'WALL·E', 2008)] : []))[0].id, 5);
assert.equal(await filmSearch('star wars', async () => null), null);
assert.deepEqual(await filmSearch('no film', async () => []), []);
const avengers = film(24428, 'The Avengers', 2012, 30000);
const sequels = Array.from({ length: 12 }, (_, i) => film(300 + i, `Avengers: Part ${i + 2}`, 2015, 100000));
assert.equal((await filmSearch('avengers', async () => [...sequels, avengers]))[0].id, avengers.id);
assert.equal((await filmSearch('avengers', async (query) => query === 'the avengers' ? [avengers] : sequels))[0].id, avengers.id);
const releasedAvengers = await filmSearch('avengers', async (query) => query === 'the avengers' ? [avengers] : [
	film(99, 'Avengers', 2016, 1), film(98, 'Avengers: Secret Wars', 2099, 70000),
	{ ...film(97, 'Avengers: Doomsday'), release_date: '' }, ...sequels
]);
assert.equal(releasedAvengers[0].id, avengers.id);
assert.ok(!releasedAvengers.some(({ id }) => id === 98 || id === 97));
assert.equal((await filmSearch('The Avengers', async (query) => query === 'Avengers' ? [avengers] : []))[0].id, avengers.id);
assert.equal((await filmSearch('samouraï', async () => [film(1, 'Le Samouraï', 1967), film(2, 'Samouraï Returns', 2020)]))[0].id, 1);

const raiders = film(85, 'Raiders of the Lost Ark', 1981, 10000);
const temple = film(87, 'Indiana Jones and the Temple of Doom', 1984, 8000);
const collection = { id: 84, name: 'Indiana Jones Collection' };
const collections = {
	lookup: async (name) => ['Indiana Jones', 'jones'].includes(name)
		? [collection, { id: 12, name: 'Bridget Jones Collection' }] : [],
	members: async (id) => {
		assert.equal(id, 84);
		return [raiders, temple];
	}
};
const movieLookup = async (name) => name === 'Indiana Jones' ? [temple] : [];
assert.deepEqual((await filmSearch('Indiana Jones', movieLookup, collections)).map(({ id }) => id), [87, 85]);
assert.deepEqual((await filmSearch('Indiania Jones', movieLookup, collections)).map(({ id }) => id), [85, 87]);
assert.equal((await filmSearch('Indiana Jones 1981', movieLookup, collections))[0].id, 85);
const official = 'Indiana Jones and the Raiders of the Lost Ark';
assert.equal((await filmSearch(official, async (name) => name === official ? [raiders] : [], collections))[0].id, 85);
assert.equal(revealTitle(raiders.title, collection.name, [{ iso_3166_1: 'US', title: official }]), official);
assert.equal(revealTitle(raiders.title, collection.name, [{ iso_3166_1: 'FR', title: official }]), raiders.title);
assert.equal(revealTitle(raiders.title, collection.name), raiders.title);
assert.deepEqual((await filmSearch('Indiana Jones', movieLookup, { ...collections, members: async () => null })).map(({ id }) => id), [87]);
const makingOf = { ...film(110, 'Indiana Jones: Making the Trilogy', 2003, 1000), genre_ids: [99], video: true };
const indianaClutter = Array.from({ length: 12 }, (_, i) => ({ ...makingOf, id: 110 + i }));
const indianaResults = await filmSearch('Indiana Jones', async () => [temple, ...indianaClutter], collections);
assert.deepEqual(indianaResults.slice(0, 2).map(({ id }) => id), [temple.id, raiders.id]);
const skyfall = film(37724, 'Skyfall', 2012, 15000);
const spectre = film(206647, 'Spectre', 2015, 10000);
const bond = { id: 645, name: 'James Bond Collection' };
const bondOptions = {
	lookup: async (name) => ['james bond', 'bond', '007'].includes(name) ? [bond] : [],
	aliases: async () => ['007 シリーズ', 'James Bond 007 - Saga'],
	members: async () => [skyfall, spectre]
};
for (const query of ['james bond', 'bond', '007']) {
	assert.deepEqual((await filmSearch(query, async () => [], bondOptions)).map(({ id }) => id), [skyfall.id, spectre.id]);
}
const bondClutter = [
	film(700, 'James Bond', 2015, 7), film(701, 'James Bond', 1999, 3),
	{ ...film(702, 'James Bond: For Real', 2006, 141), runtime: 31 },
	film(703, '#007', 2022, 0), { ...film(704, '007 Stage Dedication', 2020, 75), video: true }
];
for (const query of ['james bond', '007']) {
	assert.deepEqual((await filmSearch(query, async () => bondClutter, bondOptions)).slice(0, 2).map(({ id }) => id),
		[skyfall.id, spectre.id]);
}
assert.equal((await filmSearch('example', async () => [film(801, 'Example'), film(802, 'Example')], undefined, ({ id }) => id === 802))[0].id, 802);
for (const [query, id] of [['bond skyfall', skyfall.id], ['james bond skyfall', skyfall.id], ['007 spectre', spectre.id]]) {
	assert.deepEqual((await filmSearch(query, async () => [], bondOptions)).map((movie) => movie.id), [id]);
}
assert.deepEqual(await filmSearch('007', async () => [], { ...bondOptions, aliases: async () => ['Agent 0007'] }), []);
assert.equal(revealTitle(skyfall.title, bond.name, [{ iso_3166_1: 'US', title: '007: Skyfall' }]), 'Skyfall');
assert.equal(revealTitle(spectre.title, bond.name, [{ iso_3166_1: 'US', title: '007 Spectre' }]), 'Spectre');
console.log('Freeze Frame: Bond collection, translated 007 alias, title suffix and canonical reveals passed.');
console.log('Freeze Frame: collection members, franchise typo, release year, alternate-title candidate and grounded reveal passed.');

const caps = 'https://movie-screencaps.com';
const galleryUrl = caps + '/the-night-walker-1964/';
const image = (n) => `https://i0.wp.com/imgs.screencaps.us/196/4-nightwalker/full/nightwalker-${n}.jpg?ssl=1`;
const galleryPage = (n) => `<h1 class="entry-title">The Night Walker (1964)</h1><a href="${galleryUrl}page/10">10</a>
	<a href="${image(n)}">frame</a><a href="${image(n)}">duplicate</a>
	<a href="${image(n)}&w=320">thumbnail</a><a href="https://example.com/full/frame.jpg">untrusted</a>`;
const fixture = new Map([
	[caps + '/sitemap_index.xml', `<loc>${caps}/post-sitemap.xml</loc><loc>${caps}/post-sitemap2.xml</loc>`],
	[caps + '/post-sitemap.xml', `<urlset><loc>${galleryUrl}</loc><loc>${caps}/night-walker-1964-4k/</loc></urlset>`],
	[caps + '/post-sitemap2.xml', `<urlset><loc>${caps}/the-night-walker-2020/</loc><loc>${caps}/about/</loc></urlset>`],
	[galleryUrl, galleryPage(1)], ...[2, 5, 8].map((n) => [galleryUrl + 'page/' + n, galleryPage(n)])
]);
const originalFetch = globalThis.fetch;
let activeCaps = 0, maxCaps = 0;
try {
	globalThis.fetch = async (url) => {
		maxCaps = Math.max(maxCaps, ++activeCaps);
		await delay(1);
		activeCaps--;
		return new Response(fixture.get(url), { status: fixture.has(url) ? 200 : 404 });
	};
	const galleries = await loadCapsIndex();
	assert.deepEqual(galleries.map(({ year }) => year).sort(), [1964, 2020]);
	const gallery = await capsGallery(galleries.find(({ year }) => year === 1964));
	assert.ok(capsMatches(gallery, ['Night Walker'], 1964));
	assert.ok(!capsMatches(gallery, ['The Night Walker'], 2020));
	assert.deepEqual(await gallery.frames(), [image(2), image(5), image(8)]);
	assert.equal(maxCaps, 2);
	fixture.delete(galleryUrl + 'page/5');
	assert.deepEqual(await gallery.frames(), []);
} finally {
	globalThis.fetch = originalFetch;
}
console.log('Freeze Frame: article ranking and fallback; gallery editions, remakes, full-size frames, film order, concurrency and missing-page fallback passed.');

const track = (id, title, artist = 'A-ha', artistId = 1) => ({ id, title, artist, artistId });
const songs = Array.from({ length: 20 }, (_, i) => track(i, `Take On Me Cover ${i}`));
songs.push(track(20, 'Take On Me (Remaster)'), track(21, 'Take On Me'), track(22, 'Take On Me', 'Other', 2));
const dedupeTitle = (title) => title.toLowerCase().split(' (')[0];
const songMatches = rankSongMatches(songs, 'take on me', dedupeTitle);
assert.equal(songMatches.length, 12);
assert.deepEqual(songMatches.slice(0, 2).map(({ id }) => id), [21, 22]);
assert.ok(!songMatches.some(({ id }) => id === 20));
assert.equal(rankSongMatches(songs, 'a-ha take on me', dedupeTitle)[0].id, 21);
assert.deepEqual(rankSongMatches([], 'take on me', dedupeTitle), []);

const names = Array.from({ length: 20 }, (_, i) => ({ id: i, name: `Pokemon Adventures ${i}`, other: null }));
names.push({ id: 20, name: 'Pocket Monsters', other: 'Pokémon' }, { id: 21, name: 'Monsters', other: null });
const index = names.map((entry) => ({ entry, title: searchWords(entry.name), alias: searchWords(entry.other ?? '') }));
const anime = rankAnimeNames(index, 'pokemon');
assert.equal(anime.length, 12);
assert.equal(anime[0].id, 20);
assert.deepEqual(rankAnimeNames(index, 'none'), []);

const served = [];
const published = [];
const lookup = gameLookup((query, signal) => new Promise((resolve) => served.push({ query, signal, resolve })),
	(value) => published.push(value), 0);
lookup.search('star');
await delay(5);
lookup.search('s');
assert.ok(served[0].signal.aborted);
served[0].resolve(['stale after clear']);
lookup.search('star wars');
await delay(5);
lookup.search('star wars');
await delay(5);
served[2].resolve(['latest']);
served[1].resolve(['older same query']);
await delay(5);
assert.deepEqual(published, [['latest']]);
lookup.search('dismissed');
await delay(5);
lookup.cancel();
served[3].resolve(['stale after escape']);
await delay(5);
assert.deepEqual(published, [['latest']]);
console.log('Game search: movie, song and anime ranking, expanded results, year, punctuation, outage, cancellation and out-of-order results passed.');
