<script lang="ts">
	import { onMount } from 'svelte';
	import { soundBetween, soundCovers, soundTrackFor } from '$lib/soundTrack';
	import { cueTiming, fitDelays, speechOf, spoken, type DelayPlan } from '$lib/subtitleAlign';
	import { matchWords, parseCues, planFromMatches, stretchesToHear, type HeardWord, type Point } from '$lib/wordTiming';
	import type { WordJob as Job } from '$lib/server/wordTiming';

	/**
	 * The computer timing subtitles by their words, in a window nobody sees (electron/main.cjs opens it
	 * when a screen asks /api/watch/word-timing; src/lib/wordTiming.ts says why). For each job: the
	 * copy's own sound track, up to ten 30-second stretches with dialogue, heard by
	 * Whisper (base.en, the model live captions use), and each subtitle's first three words found in
	 * what was heard. An answer after every stretch once enough agree; kept in the library. The
	 * stretch nearest the start of the job comes first. Closes a minute after the last job.
	 *
	 * Whisper runs in one single-thread Web Worker (src/lib/captionWorker.ts, the caption maker's),
	 * made for each job and terminated after it: the old 4-thread pipeline on this page held over a
	 * gigabyte idle and grew past 2.5 GB (report #377). Its model stays in the browser cache, so the
	 * next job's worker loads it from there, and the hidden page holds only a little memory between jobs.
	 */

	let status = $state('Starting…');
	const RATE = 16000;
	const SPAN = 30;
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
	type Hear = (audio: Float32Array, options: object) => Promise<{ chunks?: { text: string; timestamp: [number, number | null] }[] }>;
	type WorkerReply = { kind?: 'ready'; id?: number; chunks?: { text: string; timestamp: [number, number | null] }[]; error?: string };
	const transcripts = new Map<string, { at: number; seconds: number; said: HeardWord[] }>();

	function openSpeechWorker(stopped: () => boolean): Promise<Worker | null> {
		if (stopped()) return Promise.resolve(null);
		const worker = new Worker(new URL('../../lib/captionWorker.ts', import.meta.url), { type: 'module' });
		return new Promise<Worker>((resolve, reject) => {
			const timer = setTimeout(() => finish(new Error('The speech model took too long to load.')), 120_000);
			const finish = (error?: Error) => {
				clearTimeout(timer);
				worker.removeEventListener('message', onMessage);
				worker.removeEventListener('error', onError);
				if (error) reject(error);
				else resolve(worker);
			};
			const onMessage = (event: MessageEvent<WorkerReply>) => {
				if (event.data?.kind === 'ready') finish(event.data.error ? new Error(String(event.data.error)) : undefined);
			};
			const onError = (event: ErrorEvent) => finish(new Error(event.message || 'The speech worker could not start.'));
			worker.addEventListener('message', onMessage);
			worker.addEventListener('error', onError);
			worker.postMessage({ kind: 'ready' });
		}).catch((error) => {
			worker.terminate();
			throw error;
		});
	}

	function hearWith(worker: Worker): (audio: Float32Array) => Promise<{ chunks?: { text: string; timestamp: [number, number | null] }[] }> {
		let nextId = 0;
		return (audio) => new Promise((resolve, reject) => {
			const id = ++nextId;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const cleanup = () => {
				clearTimeout(timer);
				worker.removeEventListener('message', onMessage);
				worker.removeEventListener('error', onError);
			};
			const onMessage = (event: MessageEvent<WorkerReply>) => {
				const data = event.data;
				if (data?.id !== id) return;
				cleanup();
				if (data.error) reject(new Error(String(data.error)));
				else resolve({ chunks: data.chunks ?? [] });
			};
			const onError = (event: ErrorEvent) => {
				cleanup();
				reject(new Error(event.message || 'The speech worker stopped.'));
			};
			// A stretch silently stuck in the worker must not hold the job for half an hour.
			timer = setTimeout(() => {
				cleanup();
				reject(new Error('speech-timeout'));
			}, 180_000);
			worker.addEventListener('message', onMessage);
			worker.addEventListener('error', onError);
			// A copy: the caller's samples may span more than one 30 s stretch, and transferring detaches.
			const copy = audio.slice();
			worker.postMessage({ id, audio: copy.buffer }, [copy.buffer]);
		});
	}

	onMount(() => {
		let stop = false;
		let active: Worker | null = null;
		(async () => {
			let idleSince = Date.now();
			while (!stop) {
				const job: Job | null = await fetch('/api/watch/word-timing?work=1')
					.then((r) => (r.ok ? r.json() : { job: null }))
					.then((d) => d.job)
					.catch(() => null);
				if (!job) {
					if (Date.now() - idleSince > 60_000) break;
					await sleep(2000);
					continue;
				}
				status = 'Loading the speech model…';
				active = await openSpeechWorker(() => stop).catch((e) => {
					// The job was claimed before the model could load: report it failed instead of
					// leaving the window stuck on a job it will never be offered again.
					void tell(job, null, 0, 0, false, `failed: ${e}`, undefined, undefined, true);
					return null;
				});
				if (!active) {
					if (stop) break;
					idleSince = Date.now();
					await sleep(2000);
					continue;
				}
				if (stop) break;
				let speech = hearWith(active);
				const hear: Hear = async (audio) => {
					try {
						if (!active) throw new Error('speech-worker-stopped');
						return await speech(audio);
					} catch (error) {
						if (stop) throw error;
						// The worker died: let the next stretch start a fresh one instead of hanging on it.
						active?.terminate();
						active = null;
						const fresh = await openSpeechWorker(() => stop).catch(() => null);
						if (fresh) {
							active = fresh;
							speech = hearWith(fresh);
						}
						throw error;
					}
				};
				status = 'Ready.';
				await work(hear, job).catch((e) => tell(job, null, 0, 0, false, `failed: ${e}`, undefined, undefined, true));
				// Release the whole WASM heap with the worker; the next job reloads the cached model.
				active?.terminate();
				active = null;
				idleSince = Date.now();
			}
		})()
			.catch((e) => (status = `Failed: ${e}`))
			.finally(() => {
				active?.terminate();
				active = null;
				if (!new URLSearchParams(location.search).has('stay')) window.close();
			});
		return () => {
			stop = true;
			active?.terminate();
			active = null;
		};
	});

	function tell(job: Job, plan: unknown, matches: number, heard: number, finished: boolean, why?: string, points?: Point[], duration?: number, done = finished) {
		return fetch('/api/watch/word-timing', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ key: job.key, generation: job.generation, plan, matches, heard, finished, done, why, points, duration })
		}).catch(() => {});
	}

	async function current(job: Job): Promise<boolean> {
		const query = new URLSearchParams({ key: job.key, generation: job.generation });
		const result = await fetch(`/api/watch/word-timing?${query}`).then((r) => r.ok ? r.json() : null).catch(() => null);
		return result?.current !== false;
	}

	async function listeningHint(job: Job, cues: Parameters<typeof spoken>[0]): Promise<DelayPlan | null> {
		if (job.hint) return job.hint;
		const query = new URLSearchParams(/^\d+$/.test(job.copy) ? { fid: job.copy } : { copy: job.copy });
		query.set('lang', job.language);
		const bytes = await fetch(`/api/watch/speech?${query}`, { signal: AbortSignal.timeout(3000) })
			.then((response) => response.ok ? response.arrayBuffer() : null).catch(() => null);
		return bytes ? fitDelays(speechOf(new Uint8Array(bytes)), spoken(cues)) : null;
	}

	async function work(hear: Hear, job: Job) {
		status = `Timing ${job.key}`;
		const text = await fetch(`/api/watch/subtitle-content?url=${encodeURIComponent(job.sub)}&lang=en`)
			.then((r) => (r.ok ? r.json() : { content: '' }))
			.then((d) => String(d.content ?? ''))
			.catch(() => '');
		const cues = parseCues(text);
		if (cues.length < 20) return tell(job, null, 0, 0, Boolean(cues.length), 'no subtitles', undefined, undefined, true);
		// The copy's own sound track (a separate one: Showbox's, or a DASH copy's audio set).
		// Copies with the sound inside the picture's pieces keep the listening's timing.
		const track = await soundTrackFor(job.master, job.language || 'en', AbortSignal.timeout(12_000), job.rendition).catch(() => null);
		if (!track) return tell(job, null, 0, 0, false, 'no separate sound track available', undefined, undefined, true);
		const duration = track.duration || job.duration || cues[cues.length - 1].end;
		const trackKey = track.init ?? track.pieces[0]?.url ?? '';
		const hint = await listeningHint(job, cues);
		const positioned = cues.map((cue) => {
			const timing = cueTiming(hint, cue.start);
			return timing ? { ...cue, start: cue.start * timing.rate + timing.delay } : cue;
		});
		// (A short film gets fewer stretches of the full 30 s: ten needed five minutes, and anything
		// shorter found no stretch at all and was never word-timed.)
		const parts = Math.max(1, Math.min(10, Math.floor(duration / SPAN)));
		const windows = stretchesToHear(positioned, duration, parts, SPAN);
		// Test distant scenes first to distinguish a fixed offset from drift.
		const planned = [...new Set([windows[0], windows[Math.floor(windows.length / 2)], windows.at(-1), ...windows])].filter((n): n is number => n !== undefined);
		let stretches = planned;
		const points = new Map<number, Point>();
		let heard = 0;
		let heardWindows = 0;

		/**
		 * One stretch heard and matched; false when its sound didn't load, decoded short, or Whisper
		 * failed on it. Such a stretch used to count as heard with nothing in it: The Hunger Games
		 * (2026-12-04) kept 2 of 10 stretches, 7 minutes apart, and a speed worked out from those two
		 * put its subtitles more and more early as the film went on.
		 */
		async function hearStretch(from: number): Promise<boolean> {
			const segments = track!.pieces.filter((piece) => piece.at < from + SPAN && piece.at + piece.length > from);
			if (!segments.length) return false;
			const key = JSON.stringify([job.copy, job.audio, trackKey, segments[0].at, segments.at(-1)!.at, duration]);
			let transcript = job.again ? undefined : transcripts.get(key);
			if (!transcript) {
				const sound = await soundBetween(track!, from, from + SPAN, RATE, AbortSignal.timeout(25_000)).catch(() => null);
				if (!sound || !soundCovers(sound, RATE)) return false;
				const { at, samples } = sound;
				const said: HeardWord[] = [];
				for (let s = 0; s + 3 * RATE <= samples.length; s += 30 * RATE) {
					const part = samples.subarray(s, Math.min(samples.length, s + 30 * RATE));
					const result = await hear(part, { return_timestamps: 'word' }).catch(() => undefined);
					if (result === undefined) return false;
					for (const c of result.chunks ?? []) if (c.timestamp[0] != null) said.push({ w: c.text.trim(), at: at + s / RATE + c.timestamp[0] });
				}
				transcript = { at, seconds: samples.length / RATE, said };
				transcripts.set(key, transcript);
				if (transcripts.size > 50) transcripts.delete(transcripts.keys().next().value!);
			}
			const { at, seconds, said } = transcript;
			for (const point of matchWords(cues, said, at, at + seconds, hint)) {
				if (!points.has(point.t)) points.set(point.t, point);
			}
			heard += seconds;
			heardWindows++;
			return true;
		}

		const missed: number[] = [];
		for (const [i, from] of stretches.entries()) {
			if (!(await current(job))) return;
			if (!(await hearStretch(from))) {
				missed.push(from);
				continue;
			}
			const plan = planFromMatches([...points.values()], duration);
			// An answer as soon as there's one (from three stretches on, so a fluke can't be first).
			if (plan && heardWindows >= 3 && i < stretches.length - 1) await tell(job, plan, points.size, Math.round(heard), false, undefined, [...points.values()], duration);
		}
		// The stretches that failed, once more after a pause (a busy server).
		if (missed.length) {
			await sleep(5000);
			for (const from of missed.splice(0)) {
				if (!(await current(job))) return;
				if (!(await hearStretch(from))) missed.push(from);
			}
		}
		let final = planFromMatches([...points.values()], duration);
		// A wrong or missing listening hint can put every first stretch on other dialogue: then hear
		// a few stretches chosen without the hint (where the subtitle lines are, and evenly across
		// the video) before giving up. Match words anywhere in what was heard (matchWords), so these
		// recover offsets the listening could not follow.
		if (!final && heardWindows > 0) {
			const near = (a: number, b: number) => Math.abs(a - b) < SPAN * 0.75;
			const fallbackParts = Math.max(1, Math.min(8, Math.floor(duration / SPAN)));
			const fallbacks = [
				...stretchesToHear(cues, duration, fallbackParts, SPAN),
				...Array.from({ length: 8 }, (_, i) => Math.max(0, Math.min(duration - SPAN, ((i + 0.5) * duration) / 8 - SPAN / 2)))
			].filter((n) => n >= 0 && Number.isFinite(n) && !planned.some((p) => near(p, n)));
			const unique: number[] = [];
			for (const n of fallbacks) if (!unique.some((u) => near(u, n))) unique.push(n);
			stretches = unique.slice(0, 8);
			for (const [i, from] of stretches.entries()) {
				if (!(await current(job))) return;
				if (await hearStretch(from)) {
					final = planFromMatches([...points.values()], duration);
					if (final && i < stretches.length - 1) await tell(job, final, points.size, Math.round(heard), false, undefined, [...points.values()], duration);
				}
			}
			final = planFromMatches([...points.values()], duration);
		}
		// Kept as done only when most stretches were heard; otherwise the next watch asks again.
		const enough = heardWindows >= Math.min(planned.length || 1, Math.max(3, Math.ceil((planned.length || 1) * 0.6)));
		const why = final ? undefined : !planned.length ? 'subtitles too sparse' : !heardWindows ? 'no audio available' : 'too few words matched';
		await tell(job, final, points.size, Math.round(heard), enough, missed.length ? `${why ?? 'timed'}; ${missed.length} of ${planned.length} stretches not heard` : why, [...points.values()], duration, true);
	}
</script>

<svelte:head><title>Word timer · Catalog</title></svelte:head>

<p>{status}</p>
