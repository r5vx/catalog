/**
 * The speech recognizer used for captions made from a copy's own sound track (autoCaptions.ts).
 *
 * The old in-page Whisper tiny.en workers were small but inaccurate (tiny.en heard "0.00: Not",
 * "Nives, Chow") and took minutes for a film while using three cores. This uses NVIDIA's Parakeet
 * TDT 0.6B v3 transducer through sherpa-onnx in a child process below normal priority: about
 * 0.75 s per 30 s stretch on four threads one at a time, or 0.4 s each with four stretches decoded
 * at once on the same recognizer (a two-hour film in about 100 s, memory around 1.8 GB while it
 * works), and the game or video playing beside it keeps the CPU. v3 hears 25 languages (English,
 * Spanish, French, German, Italian, Portuguese, Russian and more), working out which is spoken.
 * The model (about 641 MB) is downloaded once into the app's data folder; the hidden /caption-maker
 * page still fetches and decodes the copy's sound, and sends each 30 s stretch here to be heard.
 *
 * The browser page falls back to its Whisper worker when this can't run (no native module, no
 * download, a computer without the model) or when the audio is in a language Parakeet doesn't hear.
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dataDir } from './db';

const MODEL_REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
// Pinned commit: the exact-size check would otherwise fail if the repo's main branch is updated.
const MODEL_REVISION = '1b9656b62082e659d631466eedad15e7fa75b2e0';
const MIRROR = 'https://hf-mirror.com';
const HUGGING_FACE = 'https://huggingface.co';
const MODEL_FILES = [
	{ name: 'tokens.txt', size: 93_939 },
	{ name: 'encoder.int8.onnx', size: 653_312_901 },
	{ name: 'decoder.int8.onnx', size: 11_845_274 },
	{ name: 'joiner.int8.onnx', size: 6_355_277 }
] as const;
const TOTAL_BYTES = MODEL_FILES.reduce((sum, file) => sum + file.size, 0);
const MB = 1024 * 1024;

export const asrModelDir = () => process.env.CATALOG_ASR_MODEL_DIR || join(dataDir, 'models', 'parakeet-06b-v3');
export const ASR_MODEL_SIZE_MB = Math.round(TOTAL_BYTES / MB);

/*
 * How much of the computer the recognizer may use. Four 30 s stretches at once on one recognizer
 * was fastest on a 16-thread machine (396 ms each with eight threads, 426 ms with four); a smaller
 * computer gets fewer at once. Every batch stretch goes through `batchSlots`, while a live caption
 * stretch (five seconds, while a channel plays) is heard straight away beside them.
 */
const cpuCount = () => {
	try {
		return Math.max(1, availableParallelism());
	} catch {
		return 4;
	}
};
export function asrThreads(): number {
	const fromEnv = Number(process.env.CATALOG_ASR_THREADS) || 0;
	if (fromEnv > 0) return Math.max(1, Math.min(16, Math.floor(fromEnv)));
	const cpu = cpuCount();
	return Math.max(2, Math.min(8, Math.floor(cpu / 2))) || 4;
}
export function asrConcurrency(): number {
	const fromEnv = Number(process.env.CATALOG_ASR_CONCURRENCY) || 0;
	if (fromEnv > 0) return Math.max(1, Math.min(6, Math.floor(fromEnv)));
	const cpu = cpuCount();
	return Math.max(1, Math.min(4, Math.floor(cpu / 4)));
}

let batchActive = 0;
const batchWaiting: (() => void)[] = [];
function takeBatchSlot(): Promise<void> {
	if (batchActive < asrConcurrency()) {
		batchActive++;
		return Promise.resolve();
	}
	return new Promise<void>((resolve) => batchWaiting.push(resolve));
}
function releaseBatchSlot(): void {
	const next = batchWaiting.shift();
	// The slot passes straight to the next waiter; only an empty line gives it back.
	if (next) next();
	else batchActive = Math.max(0, batchActive - 1);
}

// The exact sizes matter: a truncated or error-page file that only met a rough minimum used to
// be renamed into place and then failed every load, with no fresh download ever tried.
const modelReady = () =>
	MODEL_FILES.every((file) => {
		try {
			return statSync(join(asrModelDir(), file.name)).size === file.size;
		} catch {
			return false;
		}
	});

type Download = { started: number; bytes: number; file: string };
let download: Download | null = null;
let downloadWork: Promise<void> | null = null;
let downloadError: { at: number; message: string } | null = null;

function fileUrl(base: string, name: string) {
	return `${base}/${MODEL_REPO}/resolve/${MODEL_REVISION}/${encodeURIComponent(name)}?download=true`;
}

async function fetchModelFile(name: string, expected: number, onBytes: (bytes: number) => void): Promise<void> {
	const dir = asrModelDir();
	mkdirSync(dir, { recursive: true });
	const dest = join(dir, name);
	const part = `${dest}.part`;
	let lastProblem = 'no answer';
	for (let attempt = 0; attempt < 3; attempt++) {
		if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
		const base = attempt === 1 ? MIRROR : HUGGING_FACE;
		try {
			const answer = await fetch(fileUrl(base, name), {
				headers: { 'User-Agent': 'Catalog/4 (speech model download; https://github.com/r5vx/catalog)' },
				signal: AbortSignal.timeout(20 * 60_000)
			});
			if (!answer.ok || !answer.body) throw new Error(`answered ${answer.status}`);
			const length = Number(answer.headers.get('content-length') ?? 0);
			// (With Content-Encoding, Content-Length is the compressed size, not the bytes read.)
			const encoded = answer.headers.get('content-encoding');
			if (length > 0 && !encoded && length !== expected) throw new Error(`wrong-size ${length}`);
			let bytes = 0;
			// (pipeline closes the file and settles on write errors too: a full disk no longer
			// leaves an unhandled stream error or waits forever for drain.)
			const counted = new Transform({
				transform(chunk: Buffer, _encoding, done) {
					bytes += chunk.length;
					if (bytes > expected) {
						done(new Error('too-long-download'));
						return;
					}
					onBytes(bytes);
					done(null, chunk);
				}
			});
			await pipeline(Readable.fromWeb(answer.body as any), counted, createWriteStream(part));
			if (bytes !== expected) throw new Error(`short-download ${bytes}/${expected}`);
			renameSync(part, dest);
			return;
		} catch (error) {
			lastProblem = String((error as Error)?.message || error);
			try {
				rmSync(part, { force: true });
			} catch {}
			onBytes(0);
		}
	}
	throw new Error(lastProblem);
}

/** The v2 (English-only) folder is no longer used: delete it once v3 is here, to get its 630 MB back. */
function removeOldModel(): void {
	if (process.env.CATALOG_ASR_MODEL_DIR) return;
	try {
		rmSync(join(dataDir, 'models', 'parakeet-06b-v2'), { recursive: true, force: true });
	} catch {}
}

/** Start downloading the model if it isn't here yet (a no-op when it is, or when a download is under way). */
export function ensureAsrModel(): Promise<void> {
	if (modelReady()) {
		removeOldModel();
		return Promise.resolve();
	}
	if (downloadWork) return downloadWork;
	if (downloadError && Date.now() - downloadError.at < 30_000) return Promise.reject(new Error(downloadError.message));
	downloadError = null;
	download = { started: Date.now(), bytes: 0, file: MODEL_FILES[0].name };
	downloadWork = (async () => {
		let completed = 0;
		for (const file of MODEL_FILES) {
			if (existsSync(join(asrModelDir(), file.name))) {
				try {
					if (statSync(join(asrModelDir(), file.name)).size === file.size) {
						completed += file.size;
						download!.bytes = completed;
						continue;
					}
				} catch {}
			}
			download!.file = file.name;
			await fetchModelFile(file.name, file.size, (bytes) => {
				if (download) download.bytes = completed + bytes;
			});
			completed += file.size;
			download!.bytes = completed;
		}
		removeOldModel();
	})().catch((error) => {
		downloadError = { at: Date.now(), message: String((error as Error)?.message || error).slice(0, 200) };
		throw error;
	}).finally(() => {
		download = null;
		downloadWork = null;
	});
	return downloadWork;
}

/* -------------------------------------------------------------- the native worker */

type WorkerReply = { type?: string; id?: number | string; text?: string; tokens?: string[]; timestamps?: number[]; durations?: number[]; error?: string };
let worker: ChildProcess | null = null;
let workerReady = false;
let workerLoading: Promise<void> | null = null;
let workerError: string | null = null;
let workerErrorAt = 0;
/** Whether a worker failure is worth retrying quietly (timeout/crash) rather than reported at once. */
let workerRetryable = false;
/** Consecutive quiet retries: after two, report the failure so the browser fallback/error is reached. */
let workerRetries = 0;
const WORKER_RETRY_MOST = 2;
const WORKER_RETRY_MS = 3000;
const WORKER_ERROR_MS = 30_000;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (value: WorkerReply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function workerEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	try {
		const platform = process.platform === 'win32' ? 'win' : process.platform;
		const pkg = `sherpa-onnx-${platform}-${process.arch}/package.json`;
		let dir: string | null = null;
		for (const from of [join(process.cwd(), 'package.json'), import.meta.url]) {
			try {
				dir = dirname(createRequire(from).resolve(pkg));
				break;
			} catch {}
		}
		if (dir) {
			dir = dir.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
			if (process.platform === 'darwin') env.DYLD_LIBRARY_PATH = [dir, env.DYLD_LIBRARY_PATH].filter(Boolean).join(':');
			if (process.platform === 'linux') env.LD_LIBRARY_PATH = [dir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
		}
	} catch {}
	return env;
}

function workerPath() {
	return process.env.CATALOG_ASR_WORKER || join(process.env.CATALOG_APP_ROOT || process.cwd(), 'electron', 'asr-worker.cjs');
}

function clearIdle() {
	if (idleTimer) clearTimeout(idleTimer);
	idleTimer = null;
}

function stopWorker(reason = 'stopped') {
	clearIdle();
	const old = worker;
	worker = null;
	workerReady = false;
	workerLoading = null;
	for (const [id, one] of waiting) {
		clearTimeout(one.timer);
		one.reject(new Error(reason));
		waiting.delete(id);
	}
	if (old) {
		try {
			old.kill();
		} catch {}
	}
}

function armIdle() {
	clearIdle();
	idleTimer = setTimeout(() => stopWorker('idle'), 180_000);
	idleTimer.unref?.();
}

/** Record a retryable failure, capping quiet retries so clients reach error/fallback promptly. */
function workerErrorRetryable(message: string): void {
	workerRetryable = workerRetries < WORKER_RETRY_MOST;
	if (workerRetryable) workerRetries++;
	workerError = workerRetryable ? message : `${message} (retried)`;
	workerErrorAt = Date.now();
}

function startWorker(): Promise<void> {
	if (workerReady && worker && worker.connected) return Promise.resolve();
	if (workerLoading) return workerLoading;
	// A worker that just failed to start (missing native module, a platform it doesn't build for)
	// stays failed for a while: the page then hears stretches with its browser worker instead of
	// every status poll trying to start it afresh.
	const cooldown = workerRetryable ? WORKER_RETRY_MS : WORKER_ERROR_MS;
	if (workerError && Date.now() - workerErrorAt < cooldown) return Promise.reject(new Error(workerError));
	workerError = null;
	workerErrorAt = 0;
	workerRetryable = false;
	const child = fork(workerPath(), [], {
		env: workerEnv(),
		stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
		serialization: 'advanced'
	});
	worker = child;
	workerReady = false;
	child.on('message', (message: WorkerReply) => {
		if (!message || typeof message !== 'object') return;
		if (message.type === 'ready' && message.id == null) {
			workerReady = true;
			workerRetries = 0;
			armIdle();
			return;
		}
		const id = Number(message.id);
		const one = waiting.get(id);
		if (!one) return;
		if (message.type === 'ready') return;
		waiting.delete(id);
		clearTimeout(one.timer);
		if (message.type === 'error') one.reject(new Error(message.error || 'speech-engine-error'));
		else one.resolve(message);
	});
	child.on('error', (error) => {
		workerError = String(error?.message || error);
		workerErrorAt = Date.now();
		workerRetryable = false;
		if (worker === child) stopWorker(workerError);
	});
	child.on('exit', () => {
		if (worker === child) {
			const failed = !workerReady;
			stopWorker('speech-worker-stopped');
			if (failed) {
				if (!workerError) workerError = 'The speech worker stopped.';
				workerErrorAt = Date.now();
				workerErrorRetryable('The speech worker stopped.');
			}
		}
	});
	workerLoading = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			workerRetryable = workerRetries < WORKER_RETRY_MOST;
			if (workerRetryable) workerRetries++;
			workerError = workerRetryable
				? 'The speech model took too long to load.'
				: 'The speech model failed to load after retrying.';
			workerErrorAt = Date.now();
			if (worker === child) stopWorker('speech-model-timeout');
			reject(new Error(workerError));
		}, 120_000);
		const onMessage = (message: WorkerReply) => {
			if (message?.type === 'ready' && message.id === 'load') {
				cleanup();
				workerReady = true;
				workerError = null;
				workerRetries = 0;
				armIdle();
				resolve();
			} else if (message?.type === 'error' && message.id === 'load') {
				cleanup();
				workerError = message.error || 'The speech worker could not start.';
				workerErrorAt = Date.now();
				workerRetryable = false;
				if (worker === child) stopWorker(workerError);
				reject(new Error(workerError));
			}
		};
		const onGone = () => {
			cleanup();
			reject(new Error(workerError || 'The speech worker stopped.'));
		};
		const cleanup = () => {
			clearTimeout(timer);
			child.off('message', onMessage);
			child.off('exit', onGone);
			child.off('error', onGone);
		};
		child.on('message', onMessage);
		child.on('exit', onGone);
		child.on('error', onGone);
		try {
			child.send({
				type: 'load',
				id: 'load',
				modelDir: asrModelDir(),
				threads: asrThreads()
			});
		} catch (error) {
			cleanup();
			reject(error as Error);
		}
	}).finally(() => {
		workerLoading = null;
	});
	return workerLoading;
}

export type AsrState = {
	model: 'absent' | 'downloading' | 'ready' | 'error';
	progress: number;
	downloadedMB: number;
	totalMB: number;
	worker: 'stopped' | 'loading' | 'ready' | 'error';
	/** Stretches the page may send at once for a batch job (its parallel requests). */
	concurrency: number;
	error?: string;
};

/** Where things stand: the page shows this while the model downloads and loads. */
export function asrState(): AsrState {
	let model: AsrState['model'];
	let progress = 0;
	if (modelReady()) {
		model = 'ready';
		progress = 100;
	} else if (download) {
		model = 'downloading';
		progress = Math.max(0, Math.min(99, Math.floor((download.bytes / TOTAL_BYTES) * 100)));
	} else if (downloadError) model = 'error';
	else model = 'absent';
	const downloadedMB = download ? Math.round(download.bytes / MB) : model === 'ready' ? Math.round(TOTAL_BYTES / MB) : 0;
	let workerState: AsrState['worker'] = worker === null ? 'stopped' : workerReady ? 'ready' : 'loading';
	let error: string | undefined;
	if (model === 'error') error = 'speech-model-download';
	if (workerError && !workerLoading) {
		if (workerRetryable) {
			// A timeout or crash is retried in the background; the page keeps waiting for it.
			workerState = 'loading';
		} else {
			error = 'speech-worker-start';
			workerState = 'error';
		}
	}
	return { model, progress, downloadedMB, totalMB: Math.round(TOTAL_BYTES / MB), worker: workerState, concurrency: asrConcurrency(), ...(error ? { error } : {}) };
}

/**
 * Make sure the model is here and loaded (a no-op when ready). The status poll calls this so the
 * hidden caption page sees the download and load happen.
 */
export function prepareAsr(): void {
	if (!modelReady()) {
		if (!downloadWork && !(downloadError && Date.now() - downloadError.at < 30_000)) {
			ensureAsrModel().then(() => startWorker().catch(() => {})).catch(() => {});
		}
		return;
	}
	removeOldModel();
	const cooldown = workerRetryable ? WORKER_RETRY_MS : WORKER_ERROR_MS;
	if (workerError && Date.now() - workerErrorAt < cooldown) return;
	if (!workerReady && !workerLoading) startWorker().catch(() => {});
}

export type AsrResult = { text: string; tokens: string[]; timestamps: number[]; durations: number[] };

/**
 * Hear one stretch (16 kHz mono, at most about 30 s). Batch jobs (the caption maker) run up to
 * `asrConcurrency()` at once; a live stretch (`priority: 'live'`) is heard straight away beside
 * them instead of waiting behind a film's stretches.
 */
let liveActive = 0;
const liveWaiting: (() => void)[] = [];
function takeLiveSlot(): Promise<void> {
	if (liveActive < 2) {
		liveActive++;
		return Promise.resolve();
	}
	return new Promise<void>((resolve) => liveWaiting.push(resolve));
}
function releaseLiveSlot(): void {
	const next = liveWaiting.shift();
	if (next) next();
	else liveActive = Math.max(0, liveActive - 1);
}

export async function transcribeAsr(samples: Float32Array, sampleRate = 16000, priority: 'batch' | 'live' = 'batch'): Promise<AsrResult> {
	if (priority === 'live') await takeLiveSlot();
	else await takeBatchSlot();
	try {
		await ensureAsrModel();
		await startWorker();
		const child = worker;
		if (!child || !child.connected) throw new Error(workerError || 'speech-worker-stopped');
		clearIdle();
		const id = nextId++;
		const reply = await new Promise<WorkerReply>((resolve, reject) => {
			const timer = setTimeout(() => {
				waiting.delete(id);
				reject(new Error('speech-timeout'));
			}, priority === 'live' ? 30_000 : 120_000);
			timer.unref?.();
			waiting.set(id, { resolve, reject, timer });
			try {
				child.send({
					type: 'transcribe',
					id,
					modelDir: asrModelDir(),
					threads: asrThreads(),
					sampleRate,
					samples
				});
			} catch (error) {
				clearTimeout(timer);
				waiting.delete(id);
				reject(error as Error);
			}
		});
		armIdle();
		return {
			text: String(reply.text ?? ''),
			tokens: Array.isArray(reply.tokens) ? reply.tokens : [],
			timestamps: Array.isArray(reply.timestamps) ? reply.timestamps : [],
			durations: Array.isArray(reply.durations) ? reply.durations : []
		};
	} finally {
		// A timed-out or failed send must not leave the loaded worker (~1.8 GB) without an idle timer.
		if (workerReady && worker?.connected) armIdle();
		if (priority === 'live') releaseLiveSlot();
		else releaseBatchSlot();
	}
}

process.once('exit', () => stopWorker('exiting'));
