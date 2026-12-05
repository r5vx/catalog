// node scripts/dev/caption-timing/alignment-test.mjs (no network or media files)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';

registerHooks({
	resolve(id, ctx, next) {
		if (id === './db/queries' && ctx.parentURL?.endsWith('/server/wordTiming.ts')) return {
			shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
				const cache = new Map();
				export const forgetOrderCache = key => cache.delete(key);
				export const getOrderCache = key => cache.get(key);
				export const saveOrderCache = (key, value) => cache.set(key, { value });
			`)
		};
		if (id.startsWith('$lib/')) return { shortCircuit: true, url: new URL(`../../../src/lib/${id.slice(5)}.ts`, import.meta.url).href };
		if (id.startsWith('./') && !id.includes('.', 2) && ctx.parentURL?.endsWith('.ts')) id += '.ts';
		return next(id, ctx);
	},
	load(url, ctx, next) {
		if (!url.endsWith('.ts')) return next(url, ctx);
		return { shortCircuit: true, format: 'module', source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
			compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
		}).outputText };
	}
});
const { bestShift, cueTiming, delayAt, fitDelays, FRAME, lyricLineCount, lyricCoverage, lyricCoverageRanks, savedSubtitleTiming, subtitleClockRate, timingAt } = await import('../../../src/lib/subtitleAlign.ts');
const { matchWords, planFromMatches } = await import('../../../src/lib/wordTiming.ts');
const { SubtitleSync } = await import('../../../src/lib/subtitleSync.ts');
const { askWordTiming, currentWordJob, keepWordAnswer, nextWordJob, wordAnswer } = await import('../../../src/lib/server/wordTiming.ts');
const { soundBetween, soundCovers } = await import('../../../src/lib/soundTrack.ts');

let seed = 732;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const cues = [];
const speech = new Float32Array(Math.ceil(700 / FRAME));
for (let t = 8; t < 680;) {
	const end = t + 1 + 3 * random();
	cues.push({ start: t, end });
	speech.fill(1, Math.round((t + 2.4) / FRAME), Math.round((end + 2.4) / FRAME));
	t = end + 0.4 + 5 * random();
}
const voicePlan = fitDelays(speech, cues);
assert.ok(voicePlan?.fits && Math.abs(voicePlan.steps[0].delay - 2.4) < 0.15);
assert.ok(Math.abs(bestShift(speech, cues, 0, speech.length, -3, 3).shift - 2.4) < 0.15);
assert.equal(lyricLineCount([
	{ start: 1, end: 2, text: '<i>♪ I am still standing ♪</i>' },
	{ start: 2, end: 3, text: '♪ [MUSIC PLAYING] ♪' },
	{ start: 3, end: 4, text: 'He is singing.' }
]), 1);
const songCue = (i, text) => ({ start: i * 2, end: i * 2 + 1, text });
const captionCounts = [1412, 1482, 1510, 1520, 1600, 1630, 1670, 1735, 1644, 1550, 1600, 1740, 1982, 1636, 1651, 2408];
const songs = new Map(captionCounts.map((count, i) => [i, lyricCoverage(Array.from({ length: count }, (_, row) =>
	songCue(row, i === 15 && row < 712 ? '♪ I am still standing ♪' : 'Spoken or unmarked lyrics.'))) ]));
const ranks = lyricCoverageRanks(songs);
assert.deepEqual([...ranks].filter(([, rank]) => rank).sort((a, b) => b[1] - a[1]), [[15, 2], [12, 1]]);
assert.ok(!fitDelays(new Float32Array(speech.length).fill(NaN), cues)?.fits);
const points = Array.from({ length: 28 }, (_, i) => ({ t: 140 * i, off: i % 7 ? 0.1 : 4 }));
const words = planFromMatches(points);
assert.equal(words.steps[0].delay, 0.1);
assert.equal(words.agree, 24);
assert.equal(planFromMatches(points.slice(0, 6)), null);

for (const rate of [25 / 24, 25 / 23.976, 24 / 23.976, 23.976 / 24]) {
	const drift = Array.from({ length: 16 }, (_, i) => {
		const t = i * 80;
		return { t, off: 0.3 + t * (rate - 1) + (i % 7 ? 0 : 2) };
	});
	const plan = planFromMatches(drift, 2000);
	assert.ok(plan && Math.abs(plan.rate - rate) < 1e-6, `wrong rate for ${rate}`);
	assert.equal(plan.steps[0].delay, 0.3);
}

for (const shift of [25, 35, -25, -35]) {
	const cut = 1250;
	const track = new Float32Array(Math.ceil(1750 / FRAME));
	const lines = [];
	for (let t = 12; t < 1700;) {
		const end = t + 0.6 + 2 * random();
		if (end < cut - 45 || t > cut + 45) {
			lines.push({ start: t, end });
			const off = t > cut ? shift : 0;
			track.fill(1, Math.round((t + off) / FRAME), Math.round((end + off) / FRAME));
		}
		t = end + 0.2 + 6 * random();
	}
	const plan = fitDelays(track, lines);
	assert.ok(plan?.fits, `late cut ${shift} did not fit`);
	assert.equal(delayAt(plan.steps, 1000), 0);
	assert.equal(delayAt(plan.steps, 1600), shift);
	assert.equal(plan.steps.length, 2, `late cut ${shift} must jump once`);
	track.fill(NaN, Math.round(700 / FRAME), Math.round(1000 / FRAME));
	assert.equal(timingAt(fitDelays(track, lines), 840), null, 'unheard audio must not be timed');
}
const sparse = Array.from({ length: 10 }, (_, i) => ({ t: (i < 5 ? 800 : 1200) + i, off: i < 5 ? -1 : -2.1 }));
assert.equal(planFromMatches(sparse, 8500)?.fits ?? false, false, 'two sparse clusters do not show drift');
const wordCut = planFromMatches(Array.from({ length: 24 }, (_, i) => ({
	t: [100, 200, 500, 600][Math.floor(i / 6)] + (i % 6), off: i < 12 ? 0 : 8
})), 800);
assert.deepEqual(wordCut?.steps, [{ from: 0, delay: 0 }, { from: 357, delay: 8 }]);
assert.equal(timingAt(wordCut, 357), null, 'word fit must not extrapolate through the unheard gap');
const loneCluster = Array.from({ length: 24 }, (_, i) => ({
	t: [100, 200, 500, 600][Math.floor(i / 6)] + (i % 6), off: i >= 18 ? 8 : 0
}));
assert.deepEqual(planFromMatches(loneCluster, 800)?.steps, [{ from: 0, delay: 0 }], 'one offset cluster cannot establish a cut');
const hint = { fits: true, clear: 1, rate: 1.04, steps: [{ from: 0, delay: 20 }] };
assert.deepEqual(matchWords([{ start: 500, end: 502, text: 'It sounds right' }], [
	{ w: 'it', at: 540 }, { w: 'sounds', at: 540.2 }, { w: 'right', at: 540.4 }
], 535, 565, hint), [{ t: 500, off: 40 }]);
assert.equal(cueTiming({ ...hint, rate: 1, steps: [{ from: 0, delay: 10 }, { from: 100, delay: 20 }] }, 90).delay, 20);
assert.deepEqual(savedSubtitleTiming({ subByHand: true, subDelay: 0, subRate: 1.04 }, true), { byHand: true, delay: 0, rate: 1 });
assert.equal(subtitleClockRate(true, true, 1.04), 1);

const oldSend = process.send;
process.send = () => true;
try {
	const args = ['copy', '/caption', 'master', 'en', 4000, 0];
	const read = () => wordAnswer(args[0], args[1], args[3], args[5]);
	assert.equal(askWordTiming(...args), 'asked');
	const first = nextWordJob();
	assert.ok(first?.started);
	assert.equal(keepWordAnswer(first.key, first.generation, { plan: words, points, matches: points.length, heard: 90, finished: false }), true);
	assert.ok(read()?.plan);
	assert.equal(askWordTiming(...args, true), 'asked');
	assert.equal(read(), null);
	assert.equal(currentWordJob(first.key, first.generation), false);
	const second = nextWordJob();
	assert.notEqual(second.generation, first.generation);
	assert.equal(keepWordAnswer(first.key, first.generation, { plan: words, points, matches: 28, heard: 300, finished: true }), false);
	assert.equal(keepWordAnswer(second.key, second.generation, { plan: words, points: [], matches: 0, heard: 300, finished: false, done: true }), true);
	assert.equal(read()?.plan, null, 'never fall back to the rejected stored plan');
	assert.equal(read()?.done, true);
	assert.equal(askWordTiming(...args), 'asked');
	assert.ok(nextWordJob(), 'incomplete ended jobs do not block new requests');
} finally {
	if (oldSend) process.send = oldSend;
	else delete process.send;
}

const oldFetch = globalThis.fetch;
const binary = Uint8Array.of(0, 0, 0, 0x3c, 0x6d, 0x6f, 0x6f, 0x66);
globalThis.OfflineAudioContext = class {
	async decodeAudioData(buffer) {
		assert.deepEqual(new Uint8Array(buffer), binary);
		return { length: 16000, numberOfChannels: 1, getChannelData: () => new Float32Array(16000) };
	}
};
try {
	const track = { init: null, duration: 1, pieces: [{ url: 'binary', at: 0, length: 1 }] };
	globalThis.fetch = async () => new Response(binary);
	assert.ok(soundCovers(await soundBetween(track, 0, 1, 16000), 16000));
	assert.ok(!soundCovers({ expected: 1, samples: new Float32Array(8000) }, 16000));
	let aborted = false;
	globalThis.fetch = async (url, { signal }) => {
		if (url === 'page') return new Response('  <!doctype html><title>Error</title>');
		return new Promise((_, reject) => signal.addEventListener('abort', () => {
			aborted = true;
			reject(signal.reason);
		}, { once: true }));
	};
	await assert.rejects(soundBetween({ ...track, pieces: [
		{ url: 'page', at: 0, length: 1 }, { url: 'waiting', at: 1, length: 1 }
	] }, 0, 2, 16000), /with a page/);
	assert.equal(aborted, true);
} finally {
	globalThis.fetch = oldFetch;
	delete globalThis.OfflineAudioContext;
}

let worker;
class TestWorker {
	constructor() { worker = this; }
	postMessage(message) { if (message.kind === 'cues') this.round = message.round; }
	reply(plan, heard) { this.onmessage({ data: { kind: 'plan', plan, heard, round: this.round } }); }
	terminate() {}
}
globalThis.Worker = TestWorker;
const video = { duration: 3427, currentTime: 100 };
let rate = 1, delay = 0, warnings = 0, pending = true;
const sync = new SubtitleSync(video, () => cues, () => delay, () => false);
sync.checkingWords = () => pending;
sync.onDelay = value => { delay = value; };
sync.onRate = value => { rate = value; };
sync.onMismatch = () => warnings++;
sync.start();
try {
	const local = { fits: true, clear: 1, rate: 1, steps: [{ from: 0, delay: -1.6 }], coverage: [{ from: 90, to: 110 }] };
	worker.reply({ ...local, coverage: [{ from: 0, to: 90 }] }, 661);
	assert.equal(delay, 0, 'a confident fit outside the playhead region must not apply');
	worker.reply(local, 661);
	assert.equal(delay, -1.6, 'a covered speech fit applies immediately while the word job is pending');
	worker.reply({ ...local, steps: [{ from: 0, delay: -1.7 }] }, 700);
	assert.equal(delay, -1.7, 'a later listening fit can refine the delay');
	sync.useWordTiming({ ...local, steps: [{ from: 0, delay: -1.2 }] });
	assert.equal(delay, -1.2, 'a covered word fit replaces the listening fit');
	sync.useWordTiming(null);
	assert.equal(delay, -1.7, 'withdrawn word timing falls back to the covered speech fit');
	worker.reply(null, 700);
	assert.equal(delay, 0);
	sync.newCues();
	const mismatch = { steps: [], fits: false };
	worker.reply(mismatch, 3000);
	assert.equal(warnings, 0, 'a speech mismatch must wait for the word check');
	sync.useWordTiming({ ...words, coverage: undefined });
	pending = false;
	worker.reply(mismatch, 3200);
	assert.equal(warnings, 0);
	assert.equal(delay, 0.1);
	sync.useWordTiming(null);
	assert.equal(delay, 0, 'final rejection withdraws partial timing');
	worker.reply({ ...hint, coverage: undefined }, 100);
	assert.equal(rate, 1.04);
	assert.equal(delay, 20);
	worker.reply(null, 100);
	assert.equal(rate, 1);
	assert.equal(delay, 0, 'null VAD result resets automatic timing');
	sync.newCues();
	video.duration = 0;
	worker.reply(mismatch, 5);
	assert.equal(warnings, 0, 'unknown duration cannot count as a fully analysed video');
	video.duration = 3427;
	worker.reply(mismatch, 3000);
	worker.reply(mismatch, 3200);
	assert.equal(warnings, 1, 'a supported mismatch is still reported, once');
} finally { sync.destroy(); }
console.log('Timing: known offset, silence, word consensus, four frame rates, pending verdict and genuine mismatch passed.');
console.log('Timing: covered speech fits apply while the word job is pending; later fits refine them, coverage gaps stay untimed.');
console.log('Timing: late cuts (±25/35 s), coverage, sparse evidence, word step and hint, Retime generations, manual zero, null VAD, binary sniff and sibling abort passed.');

if (process.argv[2]) {
	const { words: rows } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
	const model = plan => plan ? { rate: plan.rate, steps: plan.steps } : null;
	let changed = 0, bounded = 0, withoutPoints = 0;
	for (const [i, row] of rows.entries()) {
		const kept = JSON.parse(row.value);
		const plan = kept.points ? planFromMatches(kept.points, kept.duration) : null;
		if (!kept.points) withoutPoints++;
		if (plan?.coverage) bounded++;
		const before = model(kept.plan), after = model(plan);
		if (JSON.stringify(before) === JSON.stringify(after)) continue;
		changed++;
		const key = row.key.match(/^word-timing\|v2\|([\da-f]{8})/)?.[1] ?? 'legacy';
		console.log(JSON.stringify({ row: i + 1, key, points: kept.points?.length ?? 0, before, after }));
	}
	console.log(`Replay: ${rows.length} rows; ${changed} changed rate/steps/verdict, ${bounded} fitted with coverage, ${withoutPoints} without points.`);
}
