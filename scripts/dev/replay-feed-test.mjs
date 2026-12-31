import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (id, context, next) => next(/^\.{1,2}\//.test(id) && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const { mergeReplayFeed, prepareReplays } = await import('../../src/lib/server/sources/replayFeed.ts');

const item = (from, id, date, more) => ({ from, id, sport: 'soccer', kind: 'League', title: id, line: '', date, poster: null, channel: 'League', ...more });
const recent = [
	item('recent', 'recent-tie', '2026-11-27', { title: 'Recent tie' }),
	item('recent', 'recent-new', '2026-11-28', { title: 'Recent final' }),
	item('recent', 'recent-second-tie', '2026-11-27', { title: 'Second tie' })
];
const channels = prepareReplays([
	item('channel', 'esports-cs', '2026-11-25', { sport: 'esports', kind: 'Counter-Strike 2', title: 'CS final', channel: 'BLAST' }),
	item('channel', 'channel-tie', '2026-11-27', { title: 'Channel tie', line: 'Channel League' }),
	item('channel', 'esports-valorant', '2026-11-26', { sport: 'esports', kind: 'Valorant', title: 'Valorant final', channel: 'VCT' })
]);
const ids = (filters) => mergeReplayFeed(recent, channels, filters).items.map((one) => one.id);

// Newest first; on one day the sites' own first, in the order they came.
assert.deepEqual(ids(), ['recent-new', 'recent-tie', 'recent-second-tie', 'channel-tie', 'esports-valorant', 'esports-cs']);
const all = mergeReplayFeed(recent, channels);
assert.deepEqual(all.counts, { soccer: 4, esports: 2 });
assert.deepEqual(all.games, { Valorant: 1, 'Counter-Strike 2': 1 });
assert.deepEqual(ids({ sport: 'esports' }), ['esports-valorant', 'esports-cs']);
// A game picked: the chips still count every sport and game.
const valorant = mergeReplayFeed(recent, channels, { sport: 'esports', game: 'Valorant' });
assert.deepEqual(valorant.items.map((one) => one.id), ['esports-valorant']);
assert.equal(valorant.counts.soccer, 4);
assert.equal(valorant.games['Counter-Strike 2'], 1);
// Asked again, the kept answer is the same.
assert.deepEqual(ids({ sport: 'esports', game: 'Valorant' }), ['esports-valorant']);
const searched = mergeReplayFeed(recent, channels, { sports: ['soccer'], q: 'channel' });
assert.deepEqual(searched.items.map((one) => one.id), ['channel-tie']);
assert.equal(searched.counts.soccer, 1);

// The search doesn't mind accents or capitals, on either side, and knows a sport by its name.
const munich = prepareReplays([
	item('channel', 'munich', '2026-11-20', { title: 'FC Bayern München vs Atlético Madrid', channel: 'Bundesliga' }),
	item('channel', 'race', '2026-11-19', { sport: 'motorsport', title: 'Le Mans', channel: '24 Heures du Mans' })
]);
const found = (q) => mergeReplayFeed([], munich, { q }).items.map((one) => one.id);
assert.deepEqual(found('munchen atletico'), ['munich']);
assert.deepEqual(found('MÜNCHEN'), ['munich']);
assert.deepEqual(found('bundesliga soccer'), ['munich']);
assert.deepEqual(found('motorsport'), ['race']);
assert.deepEqual(found('hamburg'), []);

// What isn't a game doesn't get in; a whole one that also says "highlights" does.
const { notAGame } = await import('../../src/lib/server/sources/replayRules.ts');
const skipped = (uploadTitle, sport = 'basketball') => notAGame({ uploadTitle, sport, seconds: 3600 });
for (const title of ['#6 TIMBERWOLVES vs #3 LAKERS | FULL SERIES HIGHLIGHTS | 2025 #NBAPlayoffs', 'Chasing History: 2025 NBA Finals | MINI-MOVIE', 'Lakers vs Celtics | Game Preview']) assert.ok(skipped(title), title);
for (const title of ['Lakers vs Celtics | FULL GAME | Christmas Day 2025', 'Full Game Highlights and FULL GAME: Bulls vs Jazz']) assert.ok(!skipped(title), title);

// The two NFL archive data files (built by scripts/build-football-archive.mjs and
// scripts/build-nfl-video-archive.mjs): present, with every team's seasons and the Patriots' games.
import { readFileSync } from 'node:fs';
const football = JSON.parse(readFileSync('data/football-archive.json', 'utf8'));
const nflVideo = JSON.parse(readFileSync('data/nfl-video-archive.json', 'utf8'));
assert.ok(Array.isArray(football) && football.length > 2000, 'pre-2009 NFL games: ' + football.length);
assert.ok(Array.isArray(nflVideo) && nflVideo.length > 1500, 'nfl-video team archive games: ' + nflVideo.length);
assert.ok(football.filter((r) => /patriots/i.test(r.uploadTitle)).length > 200, 'Patriots games in Pro Football Archive');
assert.ok(nflVideo.filter((r) => /patriots/i.test(r.title)).length > 120, 'Patriots games in the nfl-video archive');
assert.ok(football.every((r) => r.videoId && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.sport === 'football' && r.game === 'NFL'));
assert.ok(nflVideo.every((r) => r.id && r.page?.startsWith('https://nfl-video.com/') && r.sport === 'football' && r.title && (r.date || r.about)));
const nflTitles = nflVideo.map((r) => r.title);
assert.ok(!nflTitles.some((t) => /Hard Knocks|America's Game|ManningCast|joins/i.test(t)), 'no TV shows or clips in the NFL archive');

// Internet Archive sports replays (scripts/build-archive-sports.mjs): complete MP4 events and
// Formula Replays' HLS race uploads, across the whole Sports Videos collection.
const sportArchive = JSON.parse(readFileSync('data/archive-sports.json', 'utf8'));
const SPORTS = new Set(['soccer', 'football', 'basketball', 'baseball', 'hockey', 'tennis', 'fighting', 'motorsport', 'cricket', 'golf', 'rugby', 'olympics', 'other']);
assert.ok(Array.isArray(sportArchive) && sportArchive.length >= 6000, 'archive sports replays: ' + sportArchive.length);
assert.ok(sportArchive.filter((r) => r.sport === 'soccer').length >= 500, 'soccer matches');
assert.ok(sportArchive.filter((r) => r.sport === 'football').length >= 500, 'American football games');
assert.ok(sportArchive.filter((r) => r.sport === 'baseball').length >= 200, 'baseball games');
assert.ok(sportArchive.filter((r) => r.sport === 'basketball').length >= 500, 'basketball games');
assert.ok(sportArchive.filter((r) => r.sport === 'hockey').length >= 100, 'hockey games');
assert.ok(sportArchive.filter((r) => r.sport === 'fighting').length >= 2000, 'wrestling shows and boxing');
assert.ok(sportArchive.filter((r) => r.sport === 'fighting' && r.league !== 'Boxing').length >= 2000, 'wrestling events');
assert.ok(sportArchive.filter((r) => r.league === 'Boxing').length >= 50, 'boxing fights');
assert.ok(sportArchive.filter((r) => r.sport === 'motorsport').length >= 100, 'races');
assert.ok(sportArchive.some((r) => /^archive:[^:]+:[0-9a-f]{8}$/.test(r.id)), 'multi-game tapes give each game its own card');
assert.ok(sportArchive.filter((r) => r.sport === 'motorsport' && /\.m3u8$/i.test(r.archive.files[0].name)).length >= 5, 'Formula Replays HLS races');
assert.ok(sportArchive.filter((r) => r.sport === 'cricket').length >= 2);
assert.ok(sportArchive.some((r) => /World Cup 2022 Final/.test(r.title)));
assert.ok(sportArchive.some((r) => /Superbike/.test(r.title)));
assert.ok(sportArchive.every((r) => r.id.startsWith('archive:') && r.page.startsWith('https://archive.org/details/') && r.archive?.id && r.archive.files.length === 1));
assert.equal(new Set(sportArchive.map((r) => r.id)).size, sportArchive.length, 'one card per upload');
assert.ok(sportArchive.every((r) => SPORTS.has(r.sport) && r.title && r.archive.files[0].label));
assert.ok(sportArchive.every((r) => /\.(?:mp4|m3u8)$/i.test(r.archive.files[0].name) && r.archive.files[0].seconds >= 10 * 60));
assert.ok(!sportArchive.some((r) => /pre[- ]?match|post[- ]?match|first[-_ ]?half|second[-_ ]?half|highlights?|practice|qualifying|\bfp\d|tales from|roast of/i.test(r.archive.files[0].name)), 'no partial/pre-match/clip files');
assert.ok(!sportArchive.some((r) => /tales from|roast of|backyard|dokumentation|8 man football|practice|qualifying/i.test(r.title)), 'no shows or practice sessions');
assert.ok(sportArchive.some((r) => r.date === '2022-12-19' && r.league === 'FIFA World Cup'));
assert.ok(sportArchive.some((r) => r.league === 'UEFA Champions League'));
assert.ok(sportArchive.some((r) => r.sport === 'motorsport' && /Grand Prix Race$/.test(r.title)), 'Formula Replays races named by place');

console.log('Replay feed tests passed.');
