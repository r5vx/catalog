// Finding a film's credit roll in its preview pictures (src/lib/creditRoll.ts, skipMerge.ts), on made-up
// pictures: node scripts/dev/credit-roll-test.mjs   (no Catalog, nothing from the internet)
import assert from 'node:assert/strict';
import { rollStart, rollTail } from '../../src/lib/creditRoll.ts';
import { withCreditRoll, withFound } from '../../src/lib/skipMerge.ts';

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
