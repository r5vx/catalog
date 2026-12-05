// Offline after the fixtures and optional Whisper model are downloaded.
// node scripts/dev/caption-timing/profile.mjs audio.f32 subtitles.srt [--words]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-node';
import ts from 'typescript';

const [sound, subtitle, ...flags] = process.argv.slice(2);
const here = new URL('../../../', import.meta.url);
const get = path => readFileSync(new URL(path, here), 'utf8');
const src = 'src/lib/subtitleTiming.worker.ts';
const modelStart = performance.now();
const session = await ort.InferenceSession.create(new URL('static/vad/silero_vad.onnx', here).pathname,
	{ intraOpNumThreads: 1, interOpNumThreads: 1 });
const modelMs = performance.now() - modelStart;
const make = source => {
	const fn = source.slice(source.indexOf('async function probabilities'), source.indexOf('function record('));
	const code = ts.transpileModule(fn, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
	return new Function('ort', 'model', 'RATE', 'SAMPLES', 'CONTEXT', `${code}\nreturn probabilities;`)(ort, () => session, 16000, 512, 64);
};
const prev = make(execFileSync('git', ['show', `HEAD:${src}`], { cwd: here, encoding: 'utf8' }));
const next = make(get(src));
const oldAlign = execFileSync('git', ['show', 'HEAD:src/lib/subtitleAlign.ts'], { cwd: here, encoding: 'utf8' });
const moduleUrl = script => 'data:text/javascript,' + encodeURIComponent(ts.transpileModule(script,
	{ compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText);
const ads = moduleUrl(get('src/lib/subtitleAds.ts'));
const align = moduleUrl(get('src/lib/subtitleAlign.ts'));
const [old, current, words] = await Promise.all([
	import(moduleUrl(oldAlign)), import(align),
	import(moduleUrl(get('src/lib/wordTiming.ts').replace("from './subtitleAds'", `from ${JSON.stringify(ads)}`).replace("from './subtitleAlign'", `from ${JSON.stringify(align)}`)))
]);
const raw = readFileSync(sound);
const audio = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
const cues = words.parseCues(readFileSync(subtitle, 'utf8'));
const ms = () => performance.now();
const runs = [];
// Warm the model before comparing, then switch the order halfway through.
await next(audio.subarray(0, 8192), new Float32Array(256), new Float32Array(64));
for (const [label, vad, align] of [['old', prev, old], ['new', next, current], ['new', next, current], ['old', prev, old]]) {
	const at = ms();
	const out = await vad(audio, new Float32Array(256), new Float32Array(64));
	const hearing = ms() - at;
	if (runs[0]) {
		assert.deepEqual(out.probs, runs[0].probs);
		assert.deepEqual(out.previous, runs[0].previous);
	}
	const fitAt = ms();
	const fit = align.fitDelays(out.probs, align.spoken(cues));
	const scoring = ms() - fitAt;
	runs.push({ probs: out.probs, previous: out.previous });
	console.log(JSON.stringify({ label, modelMs, audioSeconds: audio.length / 16000, cues: cues.length, hearing, scoring, fits: fit?.fits }));
}
if (flags.includes('--words')) {
	const { env, pipeline } = await import('@huggingface/transformers');
	env.cacheDir = process.env.CATALOG_PROFILE_MODELS || env.cacheDir;
	const loadAt = ms();
	const hear = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base.en', { dtype: 'q8' });
	const load = ms() - loadAt;
	const at = ms();
	const points = [];
	for (const begin of words.stretchesToHear(cues, audio.length / 16000, 10, 30)) {
		const result = await hear(audio.subarray(begin * 16000, (begin + 30) * 16000), { return_timestamps: 'word' });
		points.push(...words.matchWords(cues, result.chunks.filter(c => c.timestamp[0] != null).map(c => ({ w: c.text, at: begin + c.timestamp[0] })), begin, begin + 30));
	}
	console.log(JSON.stringify({ whisperModelMs: load, whisperAndMatchMs: ms() - at, matches: points.length, fit: words.planFromMatches(points, audio.length / 16000) }));
}
