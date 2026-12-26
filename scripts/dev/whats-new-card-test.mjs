/**
 * The card after an update (src/lib/server/whatsNewCard.ts): each line says which part of the app it's about, once per version.
 *   node scripts/dev/whats-new-card-test.mjs
 */
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const card = (changes, { seen = '9.0.0', entries = 3 } = {}) => loadTs('src/lib/server/whatsNewCard.ts', {
	'./updater': { appVersion: () => '9.1.0' },
	'./whatsnew': { whatsNew: () => [{ version: '9.1.0', title: 'A name', changes }] },
	'./db': { db: { prepare: () => ({ get: () => ({ n: entries }) }) } }
}).whatsNewCard(seen);

const player = { kind: 'new', area: 'Player', items: ['Faster.', 'Louder.'] };
const plain = { kind: 'new', area: null, items: ['Something else.'] };
const fixed = { kind: 'fixed', area: 'Manga', items: ['The button works.'] };
assert.deepEqual(card([player, plain, fixed]).lines, [{ area: 'Player', text: 'Faster.' }, { area: 'Player', text: 'Louder.' }, { area: null, text: 'Something else.' }], 'the New ones, each with its part of the app');
assert.deepEqual(card([fixed]).lines, [{ area: 'Manga', text: 'The button works.' }], 'only fixes: those');
assert.equal(card([player], { seen: '9.1.0' }), null, 'once');
assert.equal(card([player], { seen: '', entries: 0 }), null, 'not for a new install');
const many = card([{ kind: 'new', area: 'Home', items: Array.from({ length: 8 }, (_, i) => `${i}`) }]);
assert.deepEqual([many.lines.length, many.more], [5, 3]);
console.log("What's new after an update: every line says what it's about");
