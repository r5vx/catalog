<script lang="ts">
	import { onMount } from 'svelte';
	import { soundBetween, soundCovers, soundTrackFor } from '$lib/soundTrack';
	import {
		cuesFromWords,
		dropBoundaryRepeats,
		ownStretch,
		trimLeadingSilence,
		wordsFromChunks,
		wordsFromTokens,
		wrapCaption,
		type CaptionWord,
		type CaptionCue,
		type WhisperWord
	} from '$lib/autoCaptionCues';
	import { PARAKEET_LANGUAGES, translationStages, type TranslationStage } from '$lib/captionLanguages';
	import { toSrt } from '$lib/subtitleFormats';
	import type { AutoCaptionJob as Job } from '$lib/server/autoCaptions';

	/**
	 * Making captions from a copy's sound track (src/lib/server/autoCaptions.ts), in a window
	 * nobody sees. It fetches the copy's sound track (soundTrack.ts), decodes each 30 s stretch and
	 * has it heard by the native Parakeet recognizer on this computer (src/lib/server/asr.ts, a
	 * low-priority child process of the server; the model is downloaded once). Recognized tokens
	 * become words on the video's clock (autoCaptionCues.ts) and then subtitle cues.
	 *
	 * Stretches overlap by 3 s (27 s apart) so a word at a cut is heard with its whole context by
	 * one of them; each stretch keeps only the words it owns and the word at the seam is kept once.
	 *
	 * The native recognizer hears several stretches at once (asrConcurrency, up to four), and sound
	 * for several stretches is fetched and decoded together in a batch, the next batch while one is
	 * being heard. Words are folded back in clock order whatever order the answers come in.
	 *
	 * If the native recognizer cannot run here (no model download, a platform it doesn't support),
	 * the page hears stretches with the old in-browser whisper-tiny.en worker instead, one stretch
	 * at a time. It closes itself a minute after the last job.
	 */
	const RATE = 16000;
	const SPAN = 30;
	const STEP = 27;
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
	let status = $state('Starting.');
	let downloadPct = $state(-1);
	type WorkerReply = { kind?: 'ready'; id?: number; chunks?: WhisperWord[]; translations?: string[]; error?: string };
	type Engine = 'native' | 'whisper';
	type FallbackModel = 'tiny' | 'tiny-multi';

	let engine: Engine | null = null;
	/** How many stretches the native worker takes at once (from the server's model state). */
	let modelConcurrency = 1;
	/** The browser Whisper worker, opened only when the native recognizer can't hear this language or run. */
	let fallbackWorker: Worker | null = null;
	let fallbackWorkerModel: FallbackModel | null = null;
	let fallbackLoading: Promise<Worker> | null = null;
	let fallbackLoadingModel: FallbackModel | null = null;
	let fallbackQueue: Promise<unknown> = Promise.resolve();
	let fallbackSeq = 0;
	let translateSeq = 0;

	function fallbackCount(): number {
		const cores = navigator.hardwareConcurrency || 4;
		const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8;
		return Math.max(1, Math.min(2, Math.floor(cores / 4), Math.floor(memory / 4)));
	}

	/** Throw a dead worker away so the next call opens a fresh one instead of hanging on it. */
	function dropFallback(worker: Worker | null): void {
		if (!worker) return;
		if (fallbackWorker === worker) {
			fallbackWorker = null;
			fallbackWorkerModel = null;
		}
		try {
			worker.terminate();
		} catch {}
	}

	function getFallbackWorker(model: FallbackModel = 'tiny'): Promise<Worker> {
		if (fallbackWorker && fallbackWorkerModel === model) return Promise.resolve(fallbackWorker);
		if (fallbackWorker && fallbackWorkerModel !== model) dropFallback(fallbackWorker);
		if (fallbackLoading && fallbackLoadingModel === model) return fallbackLoading;
		let loading: Promise<Worker>;
		loading = (async () => {
			const worker = new Worker(new URL('../../lib/captionWorker.ts', import.meta.url), { type: 'module' });
			try {
				await new Promise<void>((resolve, reject) => {
					const timer = setTimeout(() => done(new Error('The speech model took too long to load.')), 120_000);
					const done = (error?: Error) => {
						clearTimeout(timer);
						worker.removeEventListener('message', onMessage);
						worker.removeEventListener('error', onError);
						if (error) reject(error);
						else resolve();
					};
					const onMessage = (event: MessageEvent<WorkerReply>) => {
						if (event.data?.kind === 'ready') done(event.data.error ? new Error(String(event.data.error)) : undefined);
					};
					const onError = (event: ErrorEvent) => done(new Error(event.message || 'The caption worker could not start.'));
					worker.addEventListener('message', onMessage);
					worker.addEventListener('error', onError);
					worker.postMessage({ kind: 'ready', model });
				});
			} catch (error) {
				worker.terminate();
				throw error;
			}
			// A worker that dies while idle between stretches must not stay cached until a full timeout.
			worker.addEventListener('error', () => dropFallback(worker));
			worker.addEventListener('messageerror', () => dropFallback(worker));
			fallbackWorker = worker;
			fallbackWorkerModel = model;
			return worker;
		})().finally(() => {
			if (fallbackLoading === loading) {
				fallbackLoading = null;
				fallbackLoadingModel = null;
			}
		});
		fallbackLoading = loading;
		fallbackLoadingModel = model;
		return loading;
	}

	function hearWithWhisper(worker: Worker, samples: Float32Array, id: number, model: FallbackModel, language: string): Promise<WhisperWord[]> {
		return new Promise((resolve, reject) => {
			let settled = false;
			const finish = (error: Error | null, chunks?: WhisperWord[]) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				worker.removeEventListener('message', onMessage);
				worker.removeEventListener('error', onError);
				if (error) {
					// A worker that errored or stopped answering can't be reused.
					dropFallback(worker);
					reject(error);
				} else resolve(chunks ?? []);
			};
			const timer = setTimeout(() => finish(new Error('speech-timeout')), 180_000);
			const onMessage = (event: MessageEvent<WorkerReply>) => {
				const data = event.data;
				if (data?.id !== id) return;
				if (data.error) finish(new Error(String(data.error)));
				else finish(null, (data.chunks ?? []).filter((chunk) => chunk.timestamp?.[0] != null));
			};
			const onError = (event: ErrorEvent) => finish(new Error(event.message || 'caption-worker-error'));
			worker.addEventListener('message', onMessage);
			worker.addEventListener('error', onError);
			try {
				worker.postMessage({ id, audio: samples.buffer, model, ...(model === 'tiny-multi' && language ? { language } : {}) }, [samples.buffer]);
			} catch (error) {
				finish(error as Error);
			}
		});
	}

	/** One batch of captions translated by a short-lived Opus-MT worker. */
	function askTranslate(worker: Worker, texts: string[], stage: TranslationStage, id: number): Promise<string[]> {
		return new Promise((resolve, reject) => {
			let settled = false;
			const finish = (error: Error | null, translations?: string[]) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				worker.removeEventListener('message', onMessage);
				worker.removeEventListener('error', onError);
				if (error) reject(error);
				else resolve(translations ?? []);
			};
			const timer = setTimeout(() => finish(new Error('translation-timeout')), 300_000);
			const onMessage = (event: MessageEvent<WorkerReply>) => {
				if (event.data?.id !== id) return;
				if (event.data.error) finish(new Error(String(event.data.error)));
				else finish(null, event.data.translations ?? []);
			};
			const onError = (event: ErrorEvent) => finish(new Error(event.message || 'translation-worker-error'));
			worker.addEventListener('message', onMessage);
			worker.addEventListener('error', onError);
			worker.postMessage({ kind: 'translate', id, texts, from: stage.from, to: stage.to });
		});
	}

	/** Translate captions through each stage (a new worker per stage/model, so memory is let go after). */
	async function translateCues(
		job: Job,
		cues: CaptionCue[],
		stages: TranslationStage[],
		onProgress: (done: number, total: number, stage: number, stageCount: number) => void
	): Promise<CaptionCue[] | null> {
		let texts = cues.map((cue) => cue.text.replace(/\s+/g, ' ').trim());
		const total = texts.length;
		for (let s = 0; s < stages.length; s++) {
			const worker = new Worker(new URL('../../lib/captionWorker.ts', import.meta.url), { type: 'module' });
			try {
				const translated: string[] = [];
				for (let i = 0; i < total; i += 10) {
					if (!(await current(job))) return null;
					const batch = texts.slice(i, i + 10);
					const got = await askTranslate(worker, batch, stages[s], ++translateSeq);
					for (let k = 0; k < batch.length; k++) translated.push(got[k]?.trim() || texts[i + k]);
					onProgress(Math.min(total, i + batch.length), total, s, stages.length);
				}
				texts = translated;
			} finally {
				worker.terminate();
			}
		}
		return cues.map((cue, i) => ({ ...cue, text: wrapCaption(texts[i] ?? cue.text) }));
	}

	/** Wait until the native recognizer is downloaded and loaded, or settle on the browser fallback. */
	async function chooseEngine(stopped: () => boolean, keepAlive?: () => Promise<void>): Promise<Engine> {
		let misses = 0;
		let keptAt = 0;
		for (let tries = 0; tries < 2400 && !stopped(); tries++) {
			if (keepAlive && Date.now() - keptAt > 1000) {
				keptAt = Date.now();
				await keepAlive();
			}
			const state = (await fetch('/api/watch/auto-captions?model=1')
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null)) as
				| { model?: string; progress?: number; downloadedMB?: number; totalMB?: number; worker?: string; concurrency?: number; error?: string }
				| null;
			if (stopped()) return 'whisper';
			if (!state) {
				if (++misses >= 8) return 'whisper';
				await sleep(500);
				continue;
			}
			misses = 0;
			if (state.model === 'error' || state.worker === 'error') return 'whisper';
			if (state.model === 'ready') {
				if (state.worker === 'ready') {
					modelConcurrency = Math.max(1, Math.min(6, Number(state.concurrency) || 1));
					return 'native';
				}
				status = 'Loading the speech model.';
				await sleep(300);
				continue;
			}
			if (state.model === 'downloading') {
				status = 'Downloading the speech model…';
				downloadPct = Math.max(0, Math.min(99, Number(state.progress) || 0));
			} else {
				status = 'Getting the speech model ready…';
				downloadPct = -1;
			}
			await sleep(400);
		}
		return 'whisper';
	}

	onMount(() => {
		let stop = false;
		let claimed: Job | null = null;
		let activeJob: Job | null = null;
		const reportFailure = (detail: string) => {
			const jobs = [claimed, activeJob].filter((one, at, all): one is Job => Boolean(one) && all.indexOf(one) === at);
			claimed = null;
			activeJob = null;
			for (const job of jobs) void tell(job, { error: 'failed', detail });
		};
		(async () => {
			status = 'Loading the speech model.';
			// Claim the waiting job first: if the engine can't start, the server hears about it
			// straight away instead of leaving the viewer waiting on a job nobody is working on.
			const first = await fetch('/api/watch/auto-captions?work=1')
				.then((r) => (r.ok ? r.json() : { job: null }))
				.then((d) => (d.job as Job | null) ?? null)
				.catch(() => null);
			claimed = first;
			const keepAlive = async () => {
				if (!claimed) {
					// The first look missed a job (or the window was already open): claim one now.
					const waiting = await fetch('/api/watch/auto-captions?work=1')
						.then((r) => (r.ok ? r.json() : { job: null }))
						.then((d) => (d.job as Job | null) ?? null)
						.catch(() => null);
					if (waiting) claimed = waiting;
				} else if (!(await current(claimed))) claimed = null;
			};
			const firstSource = first?.audioLanguage || first?.language || 'en';
			// Parakeet hears 25 languages itself; others are heard by the browser's Whisper.
			if (first && !PARAKEET_LANGUAGES.has(firstSource)) engine = 'whisper';
			else engine = await chooseEngine(() => stop, keepAlive);
			if (stop) {
				reportFailure('stopped');
				return;
			}
			if (engine === 'whisper') {
				status = 'Loading the speech model.';
				const model: FallbackModel = firstSource === 'en' ? 'tiny' : 'tiny-multi';
				const worker = await getFallbackWorker(model).catch(() => null);
				if (!worker) engine = null;
			}
			if (stop) {
				reportFailure('stopped');
				return;
			}
			if (!engine) {
				if (claimed) await tell(claimed, { error: 'failed', detail: 'engine' });
				claimed = null;
				throw new Error('The speech worker could not start.');
			}
			status = 'Ready.';
			let idleSince = Date.now();
			let nextJob: Job | null = claimed;
			claimed = null;
			while (!stop) {
				let job: Job | null = nextJob;
				nextJob = null;
				if (!job) {
					job = await fetch('/api/watch/auto-captions?work=1')
						.then((r) => (r.ok ? r.json() : { job: null }))
						.then((d) => (d.job as Job | null) ?? null)
						.catch(() => null);
				}
				if (!job) {
					if (Date.now() - idleSince > 60_000) break;
					await sleep(2000);
					continue;
				}
				activeJob = job;
				const heartbeat = setInterval(() => {
					const currentJob = activeJob;
					if (!currentJob) return;
					const query = new URLSearchParams({ key: currentJob.key, generation: currentJob.generation });
					void fetch('/api/watch/auto-captions?' + query).catch(() => {});
				}, 30_000);
				try {
					await work(job).catch((error) => tell(job, { error: 'failed', detail: String(error) }));
				} finally {
					clearInterval(heartbeat);
					if (activeJob?.generation === job.generation) activeJob = null;
				}
				idleSince = Date.now();
			}
		})()
			.catch(async (e) => {
				status = `Failed: ${e}`;
				reportFailure(String(e));
			})
			.finally(() => {
				reportFailure('closed');
				fallbackWorker?.terminate();
				fallbackWorker = null;
				fallbackWorkerModel = null;
				fallbackLoading = null;
				fallbackLoadingModel = null;
				if (!new URLSearchParams(location.search).has('stay')) window.close();
			});
		return () => {
			stop = true;
			reportFailure('closed');
			fallbackWorker?.terminate();
			fallbackWorker = null;
			fallbackWorkerModel = null;
			fallbackLoading = null;
			fallbackLoadingModel = null;
		};
	});

	function tell(job: Job, body: { content?: string; error?: string; detail?: string; progress?: number }) {
		return fetch('/api/watch/auto-captions', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ key: job.key, generation: job.generation, ...body }),
			keepalive: true
		}).catch(() => {});
	}

	async function current(job: Job): Promise<boolean> {
		const query = new URLSearchParams({ key: job.key, generation: job.generation });
		const result = await fetch(`/api/watch/auto-captions?${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		return result?.current !== false;
	}

	const loudEnough = (samples: Float32Array) => {
		let sum = 0;
		for (let i = 0; i < samples.length; i += 4) sum += samples[i] * samples[i];
		return Math.sqrt(sum / Math.max(1, samples.length / 4)) > 0.0015;
	};

	/** The native recognizer hears one stretch. Throws when it isn't available any more. */
	async function hearNative(job: Job, samples: Float32Array) {
		const query = new URLSearchParams({ key: job.key, generation: job.generation });
		const body = samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength) as ArrayBuffer;
		const response = await fetch(`/api/watch/auto-captions/chunk?${query}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/octet-stream' },
			body
		}).catch(() => null);
		if (!response) throw new Error('no answer');
		if (response.status === 409) return null;
		if (!response.ok) throw new Error('engine-answer');
		return (await response.json()) as { text?: string; tokens?: string[]; timestamps?: number[]; durations?: number[] };
	}

	/**
	 * Hear one stretch with the browser Whisper worker, trimming its leading silence. The worker
	 * has one pipeline and runs one stretch at a time: calls are queued even when the native
	 * engine fails midway and several lanes switch to Whisper together.
	 */
	function hearFallback(samples: Float32Array, at: number, model: FallbackModel, language: string): Promise<CaptionWord[]> {
		const run = fallbackQueue.then(async () => {
			const worker = await getFallbackWorker(model);
			const trimmed = trimLeadingSilence(samples, RATE);
			// (Copied: the worker takes ownership of the buffer.)
			const copy = trimmed.samples.slice();
			const chunks = await hearWithWhisper(worker, copy, ++fallbackSeq, model, language);
			return chunks.length ? wordsFromChunks(chunks, at + trimmed.skipped) : [];
		});
		fallbackQueue = run.catch(() => {});
		return run;
	}

	async function work(job: Job) {
		status = `Making captions ${job.title}`;
		const target = job.language || 'en';
		const source = job.audioLanguage || target;
		const stages = translationStages(source, target);
		if (!stages) return tell(job, { error: 'no-translation' });
		const useNative = engine === 'native' && PARAKEET_LANGUAGES.has(source);
		const whisperModel: FallbackModel = source === 'en' ? 'tiny' : 'tiny-multi';
		const whisperLanguage = source === 'en' ? '' : source;
		const speechShare = stages.length ? 85 : 99;
		// The copy's sound track: an HLS audio rendition or a DASH audio set. A copy whose sound is
		// only inside its picture pieces keeps its subtitles, without generated ones.
		const track = await soundTrackFor(job.master, source || 'en', AbortSignal.timeout(20_000), job.rendition).catch(() => null);
		if (!track?.pieces.length) return tell(job, { error: 'no-sound' });
		const duration = track.duration || job.duration || 0;
		const step = useNative ? STEP : SPAN;
		const starts: number[] = [];
		for (let at = 0; at < duration - 0.25; at += step) {
			if (Math.min(duration, at + SPAN) - at >= 0.5) starts.push(at);
		}
		if (!starts.length) return tell(job, { error: 'no-speech' });
		const total = starts.length;
		const concurrency = useNative ? Math.max(1, Math.min(modelConcurrency, 4)) : 1;
		// A batch is two waves of stretches: its sound is decoded in one go, and the next batch's
		// sound is fetched and decoded while this batch is being heard.
		const batchSize = Math.max(1, concurrency * 2);
		const heardByIndex: (CaptionWord[] | undefined)[] = new Array(total);
		let finished = 0;
		let reported = -1;
		let progressWork: Promise<unknown> = Promise.resolve();
		const noteFinished = () => {
			finished++;
			// One decimal place: enough for a steady time-left estimate early on. Translation
			// (when the audio's language isn't the captions' language) takes the last share.
			const pct = Math.min(speechShare, Math.round((finished / total) * speechShare * 10) / 10);
			if (pct === reported) return;
			reported = pct;
			progressWork = progressWork.then(() => tell(job, { progress: pct }));
		};
		type Prepared = { part: Float32Array | null; offset: number; ok: boolean };
		/** Fetch and decode one 30 s stretch on its own (used when a batch decode came out short). */
		const prepareOne = async (at: number): Promise<Prepared> => {
			if (!(await current(job))) return { part: null, offset: at, ok: false };
			const to = Math.min(duration, at + SPAN);
			const sound = await soundBetween(track, at, to, RATE, AbortSignal.timeout(30_000)).catch(() => null);
			if (sound && sound.samples.length && soundCovers(sound, RATE)) {
				const skip = Math.max(0, Math.round((at - sound.at) * RATE));
				const want = Math.min(Math.round((to - at) * RATE), sound.samples.length - skip);
				if (want >= RATE * 0.5) {
					const slice = sound.samples.slice(skip, skip + want);
					if (loudEnough(slice)) return { part: slice, offset: sound.at + skip / RATE, ok: true };
				}
			}
			return { part: null, offset: at, ok: true };
		};
		/** Fetch and decode the sound for a run of stretches together, then slice each one out. */
		const prepareBatch = async (first: number, count: number): Promise<Prepared[] | null> => {
			if (!(await current(job))) return null;
			const from = starts[first];
			const through = Math.min(duration, starts[first + count - 1] + SPAN);
			// A long batch gets more time: each piece has its own tries inside soundBetween.
			const sound = await soundBetween(track, from, through, RATE, AbortSignal.timeout(90_000)).catch(() => null);
			if (sound && sound.samples.length && soundCovers(sound, RATE)) {
				const parts: Prepared[] = [];
				for (let i = 0; i < count; i++) {
					const at = starts[first + i];
					const to = Math.min(duration, at + SPAN);
					const skip = Math.max(0, Math.round((at - sound.at) * RATE));
					const want = Math.min(Math.round((to - at) * RATE), sound.samples.length - skip);
					if (skip >= 0 && want >= RATE * 0.5) {
						const slice = sound.samples.slice(skip, skip + want);
						if (loudEnough(slice)) {
							parts.push({ part: slice, offset: sound.at + skip / RATE, ok: true });
							continue;
						}
					}
					parts.push({ part: null, offset: at, ok: true });
				}
				return parts;
			}
			// The batch didn't decode whole (a refuse piece, a short decode): try each stretch alone
			// so one bad piece only costs its own seconds, not the whole run.
			if (!(await current(job))) return null;
			const oneByOne: Prepared[] = [];
			for (let i = 0; i < count; i++) {
				const one = await prepareOne(starts[first + i]);
				if (!one.ok) return null;
				oneByOne.push(one);
			}
			return oneByOne;
		};
		let ahead: Promise<Prepared[] | null> | null = prepareBatch(0, Math.min(batchSize, total));
		for (let first = 0; first < total; first += batchSize) {
			const batchPromise = ahead!;
			const nextFirst = first + batchSize;
			ahead = nextFirst < total ? prepareBatch(nextFirst, Math.min(batchSize, total - nextFirst)) : null;
			const parts = await batchPromise;
			if (!parts) return;
			const count = Math.min(batchSize, total - first);
			let cursor = 0;
			let aborted = false;
			const lane = async () => {
				while (!aborted) {
					const i = cursor++;
					if (i >= count) return;
					const index = first + i;
					const one = parts[i];
					if (!one?.ok) {
						aborted = true;
						return;
					}
					if (!one.part) {
						noteFinished();
						continue;
					}
					const at = starts[index];
					if (!(await current(job))) {
						aborted = true;
						return;
					}
					let heard: CaptionWord[] = [];
					let fromNative = false;
					if (useNative && engine === 'native') {
						try {
							const answer = await hearNative(job, one.part);
							if (!answer) {
								aborted = true;
								return;
							}
							heard = wordsFromTokens(answer.tokens ?? [], answer.timestamps ?? [], answer.durations ?? [], at);
							fromNative = true;
						} catch {
							// The native engine stopped midway: carry on with the browser worker.
							engine = 'whisper';
						}
					}
					if (!fromNative) {
						try {
							heard = await hearFallback(one.part, at, whisperModel, whisperLanguage);
						} catch (error) {
							// Don't save captions with silent holes where the fallback gave up.
							aborted = true;
							throw error;
						}
					}
					// Only the stretch's own part: the next stretch hears its last seconds again, with the
					// context before and after them, and that copy is kept (words at the seam kept once).
					heardByIndex[index] = ownStretch(heard, at, Math.min(step, duration - at));
					noteFinished();
				}
			};
			await Promise.all(Array.from({ length: Math.min(concurrency, count) }, lane));
			if (aborted) return;
		}
		await progressWork;
		if (!(await current(job))) return;
		// Fold the heard stretches back in clock order (answers came back in whatever order they finished).
		const words: CaptionWord[] = [];
		for (let index = 0; index < total; index++) {
			const heard = heardByIndex[index];
			if (heard?.length) words.push(...dropBoundaryRepeats(words, heard));
		}
		const cues = cuesFromWords(words, duration || job.duration);
		if (!cues.length) return tell(job, { error: 'no-speech' });
		let finalCues: CaptionCue[] = cues;
		if (stages.length) {
			const translated = await translateCues(job, cues, stages, (done, count, stageIndex, stageCount) => {
				const pct = Math.min(99, Math.round((85 + 14 * ((stageIndex + done / count) / stageCount)) * 10) / 10);
				if (pct === reported) return;
				reported = pct;
				progressWork = progressWork.then(() => tell(job, { progress: pct }));
			});
			if (!translated) return;
			finalCues = translated;
			await progressWork;
			if (!(await current(job))) return;
		}
		const srt = toSrt(finalCues);
		await tell(job, { content: srt });
	}
</script>

<svelte:head><title>Making captions · Catalog</title></svelte:head>

<p>{status}{#if downloadPct >= 0}{' '}{downloadPct}%{/if}</p>
