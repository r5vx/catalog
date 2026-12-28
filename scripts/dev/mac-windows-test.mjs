/**
 * macOS: background helper windows must stay truly hidden. macOS brings an off-screen shown
 * window on screen (and into the Dock/Mission Control), which is how Rive's hidden lookup kept
 * opening its verification page and then playing the title. No helper may create a shown
 * off-screen window, and the automatic Cloudflare solver must never reveal its window by itself
 * on macOS when its auto-click fails.
 *   node scripts/dev/mac-windows-test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const main = readFileSync('electron/main.cjs', 'utf8');
const solver = readFileSync('electron/turnstileSolver.cjs', 'utf8');
for (const file of ['electron/main.cjs', 'electron/turnstileSolver.cjs', 'electron/playerWatch.cjs']) {
	execFileSync(process.execPath, ['--check', file]);
}

// unseenWindow: show:false on macOS at any position; off-screen parked only on Windows/Linux.
const block = main.match(/function unseenWindow\(x = -32000, y = -32000\) \{[\s\S]*?\n\}/);
assert.ok(block, 'unseenWindow exists in electron/main.cjs');
const unseen = (platform) => new Function('process', `${block[0]}; return unseenWindow;`)({ platform });
assert.deepEqual(unseen('darwin')(), { show: false }, 'macOS: helper window is hidden, not parked off-screen');
assert.deepEqual(unseen('darwin')(-9999, -9999), { show: false }, 'macOS: a custom off-screen spot is still just hidden');
assert.deepEqual(unseen('win32')(), { show: true, x: -32000, y: -32000 }, 'Windows still parks the helper off-screen');

// No raw off-screen shown helper left in main.cjs (they must all go through unseenWindow).
assert.equal(/show:\s*true[^}]*\bx:\s*-/s.test(main), false, 'no shown window parked at a negative x outside unseenWindow');
assert.equal(/show:\s*true[^}]*\by:\s*-/s.test(main), false, 'no shown window parked at a negative y outside unseenWindow');
assert.ok((main.match(/\.\.\.unseenWindow\(/g) ?? []).length >= 4, 'session auto-solve, Rive, MKissa and Febbox helpers use unseenWindow');
// Background helper variables are never shown directly (only the main window, explicit sign-in/source pages and the update notice are).
assert.equal(/\b(?:win|hidden|ctxWin)\.show\s*\(/.test(main), false, 'background helper windows in main.cjs are never shown');

// Automatic Cloudflare checks: hidden on macOS; a failed auto-click never pops the window/overlay up on macOS.
assert.match(solver, /show:\s*!autoSolve \|\| !unseenOnMac/, 'automatic turnstile window starts hidden on macOS');
assert.match(solver, /if \(process\.platform === 'darwin'\) return;/, 'separate auto-solve window is never parked/shown on macOS');
assert.ok((solver.match(/check kept hidden on macOS/g) ?? []).length >= 2, 'both automatic solver fallbacks stay hidden on macOS');
assert.match(solver, /if \(unseenOnMac && autoSolve\) \{[\s\S]*?check kept hidden on macOS[\s\S]*?return gaveUp/, 'generic solver fails hidden on macOS instead of showing');
assert.match(solver, /if \(process\.platform === 'darwin'\) \{[\s\S]*?check kept hidden on macOS[\s\S]*?return failed/, 'MKissa/AllAnime solver fails hidden on macOS instead of showing');

console.log('ok   macOS helper windows stay hidden; automatic checks never reveal a window on macOS');
