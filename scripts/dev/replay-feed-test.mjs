import assert from 'node:assert/strict';
import { mergeReplayFeed, replayFeedPage } from '../../src/lib/server/sources/replayFeed.js';

const recent = [
	{ from: 'recent', id: 'recent-new', sport: 'soccer', title: 'Recent final', line: 'League', date: '2026-11-28', poster: null },
	{ from: 'recent', id: 'recent-tie', sport: 'soccer', title: 'Recent tie', line: 'League', date: '2026-11-27', poster: null }
];
const channels = [
	{ from: 'channel', id: 'channel-tie', sport: 'soccer', title: 'Channel tie', line: 'Channel League', date: '2026-11-27', poster: null },
	{ from: 'channel', id: 'esports-valorant', sport: 'esports', game: 'Valorant', title: 'Valorant final', line: 'VCT', channel: 'VCT', date: '2026-11-26', poster: null },
	{ from: 'channel', id: 'esports-cs', sport: 'esports', game: 'Counter-Strike 2', title: 'CS final', line: 'BLAST', channel: 'BLAST', date: '2026-11-25', poster: null }
];

const merged = mergeReplayFeed(recent, channels);
assert.deepEqual(merged.items.map((item) => item.id), ['recent-new', 'recent-tie', 'channel-tie', 'esports-valorant', 'esports-cs']);
assert.equal(merged.counts.soccer, 3);
assert.equal(merged.counts.esports, 2);
assert.deepEqual(merged.games, { Valorant: 1, 'Counter-Strike 2': 1 });
assert.deepEqual(mergeReplayFeed(recent, channels, { sport: 'esports' }).items.map((item) => item.id), ['esports-valorant', 'esports-cs']);
const valorant = mergeReplayFeed(recent, channels, { sport: 'esports', game: 'Valorant' });
assert.deepEqual(valorant.items.map((item) => item.id), ['esports-valorant']);
assert.equal(valorant.counts.soccer, 3);
assert.equal(valorant.games['Counter-Strike 2'], 1);
const searched = mergeReplayFeed(recent, channels, { sports: ['soccer'], q: 'channel' });
assert.deepEqual(searched.items.map((item) => item.id), ['channel-tie']);
assert.equal(searched.counts.soccer, 1);

const pageRecent = Array.from({ length: 24 }, (_, i) => ({
	from: 'recent',
	id: `recent-${String(i).padStart(2, '0')}`,
	sport: 'soccer',
	title: `Replay ${i}`,
	line: 'League',
	date: `2026-12-${String(24 - i).padStart(2, '0')}`,
	poster: null
}));
const pageChannel = [{ from: 'channel', id: 'channel-page-two', sport: 'soccer', title: 'Older replay', line: 'Channel', date: '2026-11-30', poster: null }];
const pageItems = mergeReplayFeed(pageRecent, pageChannel).items;
const firstPage = replayFeedPage(pageItems, 0);
assert.equal(firstPage.items.length, 24);
assert.equal(firstPage.next, 24);
const secondPage = replayFeedPage(pageItems, firstPage.next);
assert.equal(secondPage.items[0].from, 'channel');
assert.equal(secondPage.next, null);

console.log('Replay feed tests passed.');
