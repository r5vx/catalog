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

console.log('Replay feed tests passed.');
