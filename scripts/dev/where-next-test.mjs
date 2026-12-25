/**
 * Where a show goes on (src/lib/server/db/queries.ts): what Continue Watching and Watch open after an episode is
 * stopped, finished, watched again or ticked by hand, where a title's page says it was left,
 * and which of two computers' places counts (src/lib/progress.ts).
 *   node scripts/dev/where-next-test.mjs
 * On a library of its own, made for the test.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = mkdtempSync(join(tmpdir(), 'catalog-where-next-'));
process.env.CATALOG_DB = join(folder, 'library.db');
const lib = new URL('../../src/lib/', import.meta.url);
registerHooks({
	resolve(id, context, next) {
		const file = id.startsWith('$lib/') ? new URL(id.slice(5), lib).href : id;
		return next(/^(\.{1,2}\/|file:)/.test(file) && !/\.\w+$/.test(file) ? `${file}.ts` : file, context);
	}
});
const { db } = await import('../../src/lib/server/db/index.ts');
const { continueWatchingList, getWatchProgress, hideFromContinueWatching, leftAt, markEpisodes, noteCaughtUp, saveWatchProgress, watchedEpisodesForTitle, whereLeft } = await import('../../src/lib/server/db/queries.ts');
const { whichPlace } = await import('../../src/lib/progress.ts');

const SHOW = 'Many Places', LONG = 2400;
/** Some time goes by: what's saved from here on is later. */
const later = () => {
	for (const [table, column] of [['watch_progress', 'updated_at'], ['continue_hidden', 'hidden_at'], ['caught_up', 'finished_at']]) {
		db.exec(`UPDATE ${table} SET ${column} = datetime(${column}, '-10 minutes')`);
	}
};
/** The player got this far (0 to 1) in an episode. */
const plays = (season, episode, far) => {
	later();
	saveWatchProgress(SHOW, 'tv', season, episode, far * LONG, LONG);
};
/** It ended: finished, and the next one waits ("up next" is saved without a length). */
const ends = (season, episode, next) => {
	plays(season, episode, 1);
	if (next) saveWatchProgress(SHOW, 'tv', next[0], next[1], 0, 0);
};
const ticks = (places, watched = true, next = null) => {
	later();
	markEpisodes(SHOW, places.map(([season, episode]) => ({ season, episode })), watched, 0, '', next && { season: next[0], episode: next[1] });
};
const again = () => {
	for (const table of ['watch_progress', 'continue_hidden', 'caught_up', 'entries']) db.exec(`DELETE FROM ${table}`);
};
/** "S1E2 25%", "S1E3 up next", "S1E3 watched", or "" when it isn't on Continue Watching. */
const card = () => {
	const item = continueWatchingList().find((one) => one.title === SHOW);
	if (!item) return '';
	return `S${item.season}E${item.episode} ${item.done ? 'watched' : item.duration ? `${Math.round((item.currentTime / item.duration) * 100)}%` : 'up next'}`;
};
const left = () => {
	const place = whereLeft(SHOW);
	return place && `S${place.season}E${place.episode}${place.done ? ' done' : ''}`;
};
/** Where an episode starts when it's opened. */
const starts = (season, episode) => (getWatchProgress(SHOW, 'tv', season, episode)?.currentTime ?? 0) / LONG;
const seen = () => watchedEpisodesForTitle(SHOW).filter((one) => one.pct >= 0.9).map((one) => `S${one.season}E${one.episode}`).sort().join(' ');
const is = (wanted, why) => assert.deepEqual([card(), left()], wanted, why);

try {
	is(['', null], 'never played');
	plays(1, 1, 0.25);
	is(['S1E1 25%', 'S1E1']);
	assert.equal(starts(1, 1), 0.25);
	ends(1, 1, [1, 2]);
	is(['S1E2 up next', 'S1E2'], 'the next one waits, though both were saved in the same second');
	assert.equal(starts(1, 1), 0, 'one that was finished plays from its start');
	assert.equal(seen(), 'S1E1', 'and keeps its tick');
	plays(1, 2, 0.92);
	is(['S1E2 92%', 'S1E2'], 'its last minutes can still be watched');
	assert.equal(starts(1, 2), 0.92);
	ends(1, 2);
	is(['S1E2 watched', 'S1E2 done'], 'finished, with nothing after it known here');
	noteCaughtUp(SHOW, '', 1, 2);
	is(['', 'S1E2 done'], 'caught up: off Continue Watching');
	console.log('PASS an episode stopped halfway, finished, and the last one there is');

	again();
	for (const episode of [1, 2, 3]) ends(1, episode, episode < 3 ? [1, episode + 1] : null);
	plays(1, 1, 0.3);
	is(['S1E1 30%', 'S1E1'], 'the first one again');
	assert.equal(starts(1, 1), 0.3);
	ends(1, 1, [1, 2]);
	is(['S1E2 up next', 'S1E2'], 'watched again, the next one waits as if it had never been played');
	assert.equal(starts(1, 2), 0);
	assert.equal(seen(), 'S1E1 S1E2 S1E3', 'and all of them keep their ticks');
	plays(1, 2, 0.5);
	is(['S1E2 50%', 'S1E2']);
	assert.equal(starts(1, 2), 0.5);
	ends(1, 2, [1, 3]);
	noteCaughtUp(SHOW, '', 1, 3);
	is(['S1E3 up next', 'S1E3'], 'caught up at this one before: it still has to be watched this time');
	ends(1, 3);
	is(['', 'S1E3 done']);
	console.log('PASS watching a show another time');

	again();
	plays(0, 4, 1);
	assert.equal(left(), null, "a special that's been seen isn't where a show was left");
	plays(2, 1, 0.4);
	plays(0, 5, 0.5);
	is(['S0E5 50%', 'S0E5'], 'one that was stopped halfway is');
	plays(0, 5, 1);
	assert.equal(left(), 'S2E1');
	console.log('PASS specials between the episodes');

	again();
	ticks([[1, 1], [1, 2], [2, 1], [2, 2], [2, 3]], true, [2, 4]);
	is(['S2E4 up next', 'S2E4'], 'ticked up to S2E3');
	ticks([[1, 2]], true, [1, 3]);
	is(['S2E4 up next', 'S2E4'], 'an old one ticked: the show stays where it is');
	ticks([[2, 2]], false);
	is(['S2E4 up next', 'S2E4']);
	assert.equal(seen(), 'S1E1 S1E2 S2E1 S2E3');
	ticks([[1, 9]], false);
	assert.equal(getWatchProgress(SHOW, 'tv', 1, 9), null, 'one that was never played has nothing to take back');
	ticks([[0, 1]], true, null);
	is(['S2E4 up next', 'S2E4'], 'a special ticked');
	ticks([[2, 4], [2, 5]], true, null);
	is(['S2E5 watched', 'S2E5 done'], 'the last one ticked');
	again();
	ticks([[0, 1]], true, null);
	assert.equal(card(), '', "a special ticked puts no show there that wasn't");
	again();
	ticks([[1, 1]], true, null);
	assert.equal(card(), '', 'nor does ticking all there is');
	const add = (status, season = null, episode = null) => db.prepare("INSERT INTO entries (category_id, title, status, source, source_id, last_season, last_episode, created_at, updated_at) VALUES ((SELECT id FROM categories WHERE slug = 'tv'), ?, ?, 'tmdb', 'tv:7', ?, ?, '2026-12-23', '2026-12-23')").run(SHOW, status, season, episode);
	for (const [status, wanted] of [['watching', 'S1E2 up next'], ['paused', ''], ['completed', ''], ['dropped', ''], ['planned', 'S1E2 up next']]) {
		again();
		add(status);
		ticks([[1, 1]], true, [1, 2]);
		assert.equal(card(), wanted, `ticked with the library saying ${status}`);
	}
	plays(1, 2, 0.1);
	assert.equal(card(), 'S1E2 10%');
	console.log('PASS episodes ticked by hand');

	/** What its page says, by TMDB's number: "S2E4", "S2E4 watched", or "" for a show that starts at the top. */
	const page = () => {
		const at = leftAt('tv', ['Another Name', SHOW], 2020, false, 7);
		return at ? `S${at.season}E${at.episode}${at.done ? ' watched' : ''}` : '';
	};
	again();
	assert.equal(page(), '', 'not in the library, never played');
	for (const [status, season, episode, wanted] of [
		['paused', 9, 2, 'S9E2'],
		['planned', 6, 4, 'S6E4'],
		['watching', null, 5, 'S1E5'],
		['planned', 1, 1, ''],
		['watching', null, null, ''],
		['completed', 6, 25, ''],
		['caught_up', 1, 13, '']
	]) {
		again();
		add(status, season, episode);
		assert.equal(page(), wanted, `never played, and the library says ${status}, S${season}E${episode}`);
	}
	add('watching', 9, 2);
	ends(1, 1, [1, 2]);
	assert.equal(page(), 'S1E2', 'played here since: that counts');
	hideFromContinueWatching(SHOW, 'tv');
	is(['', 'S1E2']);
	assert.equal(page(), 'S1E2', 'taken off Continue Watching: its page still says where it goes on');
	ends(1, 2);
	hideFromContinueWatching(SHOW, 'tv');
	assert.equal(page(), '', 'and seen to the end: from the top');
	console.log("PASS where a title's page says it was left");

	const place = (far, minute, again = 0) => ({ place: far * LONG, duration: LONG, again, updated: `2026-12-23 18:${String(minute).padStart(2, '0')}:00` });
	for (const [ours, theirs, counts, why] of [
		[place(0.6, 1), place(0.2, 9), 'ours', 'the farther one, though saved earlier'],
		[place(0.2, 9), place(0.6, 1), 'theirs'],
		[place(0.5, 1), place(0.5, 9), 'same'],
		[place(1, 1), place(0.1, 9, 1), 'theirs', 'watched again there since'],
		[place(0.1, 9, 1), place(1, 1), 'ours'],
		[place(0.1, 1, 1), place(1, 9), 'theirs', 'and seen to the end there since'],
		[place(1, 9), place(0.1, 1, 1), 'ours'],
		[place(0.3, 9, 1), place(0.6, 1, 1), 'theirs', 'watched again on both: the farther one'],
		[place(1, 1), place(1, 9, 1), 'theirs', 'its turn again there'],
		[place(1, 1, 1), place(0.2, 9, 1), 'theirs', 'its turn on both, begun there'],
		[place(0.2, 9, 1), place(1, 1, 1), 'ours'],
		[{ ...place(0, 1), duration: 0 }, place(0.3, 9), 'theirs', 'up next here, begun there']
	]) assert.equal(whichPlace(ours, theirs), counts, why ?? `${counts}: ${JSON.stringify([ours, theirs])}`);
	console.log("PASS which of two computers' places counts");
} finally {
	db.close();
	rmSync(folder, { recursive: true, force: true });
}
