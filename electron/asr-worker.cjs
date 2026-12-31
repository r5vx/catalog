/*
 * Captions made from a copy's sound track, heard by a native speech model (src/lib/server/asr.ts).
 *
 * A small child process forked by the server, running below normal priority so a game or video
 * on the same computer keeps the CPU it needs. It loads NVIDIA's Parakeet TDT 0.6B v3 transducer
 * (through sherpa-onnx, int8, about 641 MB, downloaded once by the server), which hears 25
 * languages and works out which is spoken, and transcribes stretches of 16 kHz mono sound as they
 * arrive. The server speaks to it over the IPC channel.
 *
 * Several stretches are decoded at once on the one recognizer: its native decode releases the
 * event loop and ONNX Runtime runs concurrent decodes safely, which nearly halves the time a
 * film's captions take (measured 2026-12-30: 751 ms per 30 s stretch one at a time, 426 ms with
 * four at once). The server decides how many the computer can take; the cap here is only a guard.
 */
'use strict';

const os = require('node:os');
const path = require('node:path');

try {
	// Keep the desktop responsive while a film is being heard: other processes come first.
	os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL);
} catch {}

let recognizer = null;
let loading = null;
let working = 0;
const waiting = [];
/** Safety cap on decodes running at once; the server keeps its own, lower limit. */
const MAX_WORKING = 8;
let idleSince = Date.now();

function send(message) {
	try {
		if (process.connected) process.send(message);
	} catch {}
}

function loadSdk() {
	// On macOS/Linux the platform library sits beside the addon; make sure the loader can find it
	// when it wasn't on the library path at launch.
	for (const name of ['DYLD_LIBRARY_PATH', 'LD_LIBRARY_PATH']) {
		const key = process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH';
		if (name !== key) continue;
		try {
			const platform = process.platform === 'win32' ? 'win' : process.platform;
			const pkg = `sherpa-onnx-${platform}-${process.arch}/package.json`;
			let dir = path.dirname(require.resolve(pkg));
			dir = dir.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
			const old = process.env[name] || '';
			if (!old.split(path.delimiter).includes(dir)) process.env[name] = old ? `${dir}${path.delimiter}${old}` : dir;
		} catch {}
	}
	return require('sherpa-onnx-node');
}

function loadModel(modelDir, threads) {
	if (recognizer) return Promise.resolve(recognizer);
	if (loading) return loading;
	loading = (async () => {
		const sherpa = loadSdk();
		const cpu = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
		const wanted = threads > 0 ? threads : Math.floor(cpu / 2);
		const count = Math.max(1, Math.min(wanted || 4, Math.max(2, Math.floor(cpu / 2)), 8));
		recognizer = new sherpa.OfflineRecognizer({
			featConfig: { sampleRate: 16000, featureDim: 80 },
			modelConfig: {
				transducer: {
					encoder: path.join(modelDir, 'encoder.int8.onnx'),
					decoder: path.join(modelDir, 'decoder.int8.onnx'),
					joiner: path.join(modelDir, 'joiner.int8.onnx')
				},
				tokens: path.join(modelDir, 'tokens.txt'),
				numThreads: count,
				provider: 'cpu',
				debug: 0,
				modelType: 'nemo_transducer'
			},
			decodingMethod: 'greedy_search'
		});
		return recognizer;
	})();
	loading.catch(() => (loading = null));
	return loading;
}

async function decode(modelDir, threads, samples, sampleRate) {
	const rec = await loadModel(modelDir, threads);
	const stream = rec.createStream();
	stream.acceptWaveform({ samples, sampleRate: sampleRate || 16000 });
	const result = await rec.decodeAsync(stream);
	return {
		text: String(result?.text ?? ''),
		tokens: Array.isArray(result?.tokens) ? result.tokens : [],
		timestamps: Array.isArray(result?.timestamps) ? result.timestamps : [],
		durations: Array.isArray(result?.durations) ? result.durations : []
	};
}

process.on('message', (message) => {
	if (!message || typeof message !== 'object') return;
	idleSince = Date.now();
	if (message.type === 'load') {
		loadModel(String(message.modelDir || ''), Number(message.threads) || 0)
			.then(() => send({ type: 'ready', id: message.id }))
			.catch((error) => send({ type: 'error', id: message.id, error: String(error?.message || error) }));
		return;
	}
	if (message.type === 'transcribe') {
		const id = message.id;
		const samples = message.samples instanceof Float32Array
			? message.samples
			: Array.isArray(message.samples)
				? Float32Array.from(message.samples)
				: new Float32Array(message.samples || 0);
		const modelDir = String(message.modelDir || '');
		const threadCount = Number(message.threads) || 0;
		const sampleRate = Number(message.sampleRate) || 16000;
		const run = () => {
			working++;
			// (Each decode makes its own stream; the shared recognizer runs them side by side.)
			const job = decode(modelDir, threadCount, samples, sampleRate);
			job.then((result) => send({ type: 'result', id, ...result }))
				.catch((error) => send({ type: 'error', id, error: String(error?.message || error) }))
				.finally(() => {
					working--;
					while (working < MAX_WORKING && waiting.length) waiting.shift()();
				});
		};
		if (working < MAX_WORKING) run();
		else waiting.push(run);
	}
});

process.on('disconnect', () => process.exit(0));

// Leave after a couple of quiet minutes: the model stays on disk, the process and its memory don't.
const idleTimer = setInterval(() => {
	if (!recognizer || Date.now() - idleSince > 150_000) process.exit(0);
}, 15_000);
idleTimer.unref?.();
