// Finding a film's credit roll in its preview pictures (src/lib/creditRoll.ts, skipMerge.ts), on made-up
// pictures: node scripts/dev/credit-roll-test.mjs   (no Catalog, nothing from the internet)
import assert from 'node:assert/strict';
import { rollStart, rollTail } from '../../src/lib/creditRoll.ts';
import { withCreditRoll, withFound, closingCredits, betterFound, wholeCredits, CLOSING_CREDITS_TAIL } from '../../src/lib/skipMerge.ts';

/** Pictures of a film `length` long: story in color, names from `from`, every `step` (`rough` before `close`). */
function film(length, from, { step = 10, close = 0, rough = 60, at = {} } = {}) {
	const out = [];
	for (let t = 0; t < length; t += t >= close ? step : rough) out.push({ at: t, kind: at[t] !== undefined ? at[t] : t >= from ? 'names' : null });
	return out;
}
const test = (name, run) => (run(), console.log('ok  ', name));
const near = (got, wanted, by) => assert.ok(got !== null && Math.abs(got - wanted) <= by, `${got}, not about ${wanted}`);

const FELLOWSHIP = 228 * 60; // The Extended Edition, 3:48
test('17 minutes of names at the end of a 3:48 film', () => near(rollStart(film(FELLOWSHIP, FELLOWSHIP - 17 * 60), FELLOWSHIP), FELLOWSHIP - 17 * 60, 10));
test('28 minutes of them', () => near(rollStart(film(FELLOWSHIP, FELLOWSHIP - 28 * 60), FELLOWSHIP), FELLOWSHIP - 28 * 60, 10));
test('with only the end looked at closely so far', () =>
	near(rollStart(film(FELLOWSHIP, FELLOWSHIP - 17 * 60, { close: FELLOWSHIP - 9 * 60 }), FELLOWSHIP), FELLOWSHIP - 17 * 60, 65));
test('two drawings in color in a row inside it', () => {
	const start = FELLOWSHIP - 17 * 60;
	near(rollStart(film(FELLOWSHIP, start, { at: { [start + 300]: null, [start + 310]: null } }), FELLOWSHIP), start, 10);
});
test('the first guess gives way to a better one', () => {
	const base = [];
	assert.equal(withCreditRoll(base, FELLOWSHIP - 300, FELLOWSHIP)[0].start, FELLOWSHIP - 300);
	assert.equal(withCreditRoll(base, FELLOWSHIP - 1020, FELLOWSHIP)[0].start, FELLOWSHIP - 1020);
});
test('20 dark minutes of a 45-minute episode are no roll', () => assert.equal(rollStart(film(2700, 1500), 2700), null));
test('25 mostly black minutes with few names are no roll', () => {
	const pictures = film(FELLOWSHIP, FELLOWSHIP - 25 * 60).map((p, i) => (p.kind && i % 3 ? { ...p, kind: 'black' } : p));
	assert.equal(rollStart(pictures, FELLOWSHIP), null);
});
test("Hawkeye S1E1: the night scene before the roll isn't part of it", () => {
	const length = 48 * 60 + 40;
	const at = {};
	for (let t = 2570; t <= 2630; t += 10) at[t] = 'names';
	at[2640] = null;
	for (let t = 2650; t < 2700; t += 10) at[t] = 'black';
	near(rollStart(film(length, 2700, { at }), length), 2700, 10);
});
test('an ordinary roll of 8 minutes', () => near(rollStart(film(7200, 6720), 7200), 6720, 10));
test('Wonder Man S1E6: visual credits correct a late database and remove the false early credits', () => {
	// E6 is 2045.833s. TheIntroDB credits start at 1851.633; the roll's first names frame is
	// 1833.333. The sound finder also guessed 1739-1785.9 from a repeated part of the audio.
	const database = [{ type: 'credits', start: 1851.633, end: 2045.833 }];
	const found = [{ type: 'credits', start: 1739, end: 1785.9 }];
	const merged = withFound(database, found);
	assert.equal(merged.length, 1);
	const corrected = withCreditRoll(merged, 1833.333, 2045.833);
	assert.deepEqual(corrected, [{ type: 'credits', start: 1833.333, end: 2045.833 }]);
});
test('visual roll leaves earlier confirmed credits alone', () => {
	const base = [{ type: 'credits', start: 1800, end: 2045.833 }];
	assert.deepEqual(withCreditRoll(base, 1833.333, 2045.833), base);
});
test('how much of the end is looked at closely', () => {
	assert.equal(rollTail(2700), 540);
	assert.equal(rollTail(FELLOWSHIP), 35 * 60);
});

// Bleach E143 (KickAssAnime, 1515.8 s): ending song 1329.6–1418.9, then next-episode preview,
// skit and production credit roll to the end (97 s later). It is closing credits, so the TV's
// Next Episode starts at the ending song and skips that whole tail.
const BLEACH_E143 = 1515.82;
assert.equal(closingCredits({ type: 'credits', start: 1329.6, end: 1418.9 }, BLEACH_E143), true);
assert.equal(CLOSING_CREDITS_TAIL, 120);
// 7Movies' E143 copy, same ending.
assert.equal(closingCredits({ type: 'credits', start: 1325.4, end: 1418.8 }, 1516), true);
// Standard anime ending song with a 15 s preview after it.
assert.equal(closingCredits({ type: 'credits', start: 1320, end: 1400 }, 1415), true);
// She-Hulk E2 (1665 s): animated credits 23:47–24:27, then a 53 s scene, then the black roll
// 25:20–27:45. The animated credits end 198 s before the end, so they are not closing credits
// and the scene after them still plays; the black roll is.
assert.equal(closingCredits({ type: 'credits', start: 1427, end: 1467 }, 1665), false);
assert.equal(closingCredits({ type: 'credits', start: 1520, end: 1665 }, 1665), true);
assert.equal(closingCredits({ type: 'intro', start: 1320, end: 1500 }, 1515), false);
// Bleach E143 found by sound: comparing with E144 first gave only the 38 s production credit
// roll at the very end; comparing with E142 gave the 89 s ending song and the intro. The longer
// credits part wins, the intro is added, and the 89 s ending song counts as whole.
const tailRoll = [{ type: 'credits', start: 1474.5, end: 1515.6 }];
const endingSong = [{ type: 'intro', start: 0.9, end: 106.5 }, { type: 'credits', start: 1329.6, end: 1418.9 }];
assert.equal(wholeCredits(tailRoll), false);
assert.equal(wholeCredits(endingSong), true);
assert.deepEqual(betterFound(tailRoll, endingSong), endingSong);
assert.deepEqual(betterFound(tailRoll, [{ type: 'credits', start: 1476, end: 1515.7 }]), tailRoll, 'a shorter credits part never replaces');
assert.deepEqual(betterFound(endingSong, tailRoll), endingSong, 'a later shorter part never replaces the ending song');
assert.deepEqual(betterFound([], endingSong), endingSong);
