/**
 * Captions made from the audio itself (src/routes/caption-maker), for a copy with no usable
 * subtitles: an English dub whose only subtitle files are translated for the Japanese audio, a
 * film released with no English file at all, or a sports replay whose broadcast has no captions.
 * The copy's own sound track is heard in stretches by the native speech recognizer
 * (src/lib/server/asr.ts: Parakeet 0.6B through sherpa-onnx in a low-priority child process,
 * downloaded once; the hidden page falls back to its in-browser Whisper worker when that can't
 * run). The finished SRT is kept with the saved subtitles under `auto:<hash>`, so it turns up in
 * the Subtitles menu again (and on another screen) without being made twice.
 *
 * Jobs go to the hidden page the way word timing's do (electron/main.cjs opens /caption-maker).
 * The page fetches the same copy's sound track (soundTrack.ts: HLS audio, DASH audio set, or the
 * sound inside a muxed playlist), sends each stretch to be heard, and sends progress and the
 * finished SRT back here. Live channels and single-file (MP4) replays can't be fetched piece by
 * piece: WatchPlayer taps their playing sound instead and sends 5 s stretches to
 * /api/watch/auto-captions/live (live captions from the sound).
 */
import { createHash, randomUUID } from 'node:crypto';
import { savedSubtitle, saveSubtitle } from './db/queries';
import { languageByCode, languageCodeOf } from '$lib/i18n/languages';

export type AutoCaptionJob = {
	key: string;
	generation: string;
	copy: string;
	master: string;
	/** The language the captions are made in: the profile's subtitle language. */
	language: string;
	/** The language spoken in the audio track being heard, for translating to `language`. */
	audioLanguage: string;
	/** Picks one of several sound tracks of a copy (a fid's audio number, or its language code). */
	audio: string;
	rendition?: string;
	show: string;
	title: string;
	duration: number;
	asked: number;
	started?: number;
	/** Last time the hidden page was seen working on this job (progress or a current check). */
	seen?: number;
};

export type AutoCaptionOption = {
	id: string;
	url: string;
	lang: string;
	language: string;
	fileName: string;
	source: 'Generated';
};

export type AutoCaptionState = {
	state: 'idle' | 'asked' | 'done' | 'error' | 'none';
	progress?: number;
	/** Roughly how many seconds are left, from how fast the stretches have gone so far. */
	etaSeconds?: number;
	option?: AutoCaptionOption;
	error?: string;
};

const PREFIX = 'auto:';
const JOB_LIFE = 45 * 60 * 1000;
const JOB_STALE = 3 * 60 * 1000;
/** A job nobody's hidden page claimed in this long never found a worker: don't hold it for 45 minutes. */
const UNSTARTED_LIFE = 60 * 1000;
const ERROR_LIFE = 30 * 60 * 1000;

const jobs = new Map<string, AutoCaptionJob>();
const progress = new Map<string, number>();
const errors = new Map<string, { at: number; message: string }>();
/** The last time-left estimate for each job and the progress it was worked out at. */
const etas = new Map<string, { done: number; seconds: number | undefined }>();
/** Last time the hidden caption-maker page asked for work or checked in. */
let pageSeen = 0;

/**
 * A job nobody is working on may wait behind a long one (a full film takes a couple of minutes).
 * Only count an unstarted job as abandoned once the hidden page isn't alive to claim it.
 */
function jobStale(job: AutoCaptionJob, now: number): boolean {
	if (now - job.asked > JOB_LIFE) return true;
	if (job.started) return now - (job.seen ?? job.started) > JOB_STALE;
	const busy = [...jobs.values()].some((other) =>
		other !== job && other.started && now - (other.seen ?? other.started) <= JOB_STALE
	);
	if (busy || (pageSeen > 0 && now - pageSeen <= 10_000)) return false;
	return now - job.asked > UNSTARTED_LIFE;
}

const codeOf = (language: string) => languageCodeOf(language) || language.trim().toLowerCase().slice(0, 8);
const languageTitle = (code: string) => languageByCode(code)?.name ?? (code === 'en' ? 'English' : code);
const cleanAudio = (audio: string) => audio.trim().toLowerCase().replace(/[^a-z0-9_.:-]/g, '').slice(0, 80) || 'default';
const cleanCopy = (copy: string) => copy.trim().slice(0, 500);

/** The saved-subtitle address of a copy's generated captions: copy, language and audio track. */
export function autoCaptionUrl(copy: string, language: string, audio: string): string {
	const hash = createHash('sha1').update(JSON.stringify([cleanCopy(copy), codeOf(language) || 'en', cleanAudio(audio)])).digest('hex').slice(0, 24);
	return `${PREFIX}${hash}`;
}

// One cue is a complete caption file too (a short clip with a single spoken line).
const validCaptions = (text: string) => /(?:^|\n)\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}/.test(text);

export function autoCaptionOption(copy: string, language: string, audio: string): AutoCaptionOption | null {
	if (!copy) return null;
	const code = codeOf(language) || 'en';
	const url = autoCaptionUrl(copy, code, audio);
	const content = savedSubtitle(url);
	if (!content || !validCaptions(content)) return null;
	const title = languageTitle(code);
	return { id: `auto-${url.slice(5, 17)}`, url, lang: code, language: title, fileName: `Auto-generated ${title} subtitles`, source: 'Generated' };
}

/** Start making captions for a copy, in the user's subtitle language, unless made already or under way. */
export function askAutoCaptions(input: {
	copy: string;
	master: string;
	language: string;
	audioLanguage?: string;
	audio: string;
	rendition?: string;
	show: string;
	title: string;
	duration: number;
}): { state: 'known' | 'asked' | 'none'; progress?: number; option?: AutoCaptionOption } {
	const copy = cleanCopy(input.copy);
	const master = input.master.trim();
	const audio = cleanAudio(input.audio);
	if (!copy || !master) return { state: 'none' };
	const language = codeOf(input.language) || 'en';
	const audioLanguage = codeOf(input.audioLanguage ?? '') || language;
	const url = autoCaptionUrl(copy, language, audio);
	const option = autoCaptionOption(copy, language, audio);
	if (option) return { state: 'known', option };
	if (typeof process.send !== 'function') return { state: 'none' };
	const now = Date.now();
	for (const [key, old] of jobs) {
		if (jobStale(old, now)) jobs.delete(key);
	}
	const active = jobs.get(url);
	const stale = active ? jobStale(active, now) : false;
	if (active && !stale && now - active.asked <= JOB_LIFE) {
		if (!active.started) {
			active.master = master;
			active.rendition = input.rendition ?? active.rendition;
			active.duration = input.duration || active.duration;
			if (input.show) active.show = input.show;
		}
		process.send({ type: 'caption-maker' });
		return { state: 'asked', progress: progress.get(url) ?? 0 };
	}
	errors.delete(url);
	etas.delete(url);
	progress.set(url, 0);
	jobs.set(url, {
		key: url,
		generation: randomUUID(),
		copy,
		master,
		language,
		audioLanguage,
		audio,
		rendition: input.rendition || undefined,
		show: input.show || input.title || 'Generated captions',
		title: input.title || input.show || '',
		duration: Number(input.duration) > 0 ? Number(input.duration) : 0,
		asked: now
	});
	process.send({ type: 'caption-maker' });
	return { state: 'asked', progress: 0 };
}

/** What a screen waiting for captions of a copy should show. */
export function autoCaptionState(copy: string, language: string, audio: string): AutoCaptionState {
	if (!copy) return { state: 'idle' };
	const languageCode = codeOf(language) || 'en';
	const url = autoCaptionUrl(copy, languageCode, audio);
	const option = autoCaptionOption(copy, languageCode, audio);
	if (option) return { state: 'done', option, progress: 100 };
	const now = Date.now();
	const active = jobs.get(url);
	if (active && now - active.asked <= JOB_LIFE) {
		if (!jobStale(active, now)) {
			const done = progress.get(url) ?? 0;
			const etaSeconds = etaOf(active, done);
			return { state: 'asked', progress: done, ...(etaSeconds ? { etaSeconds } : {}) };
		}
		// Its hidden page never claimed it, or stopped checking in: fail it so the viewer can ask again.
		errors.set(url, { at: now, message: 'interrupted' });
	}
	// (A job whose hidden page closed, or that never started, doesn't stay "being made" for ever.)
	if (active) {
		jobs.delete(url);
		progress.delete(url);
		etas.delete(url);
	}
	const failed = errors.get(url);
	if (failed && now - failed.at <= ERROR_LIFE) return { state: 'error', error: failed.message };
	return { state: 'idle' };
}

/** The next job for the hidden /caption-maker page, oldest first. */
export function nextAutoCaptionJob(): AutoCaptionJob | null {
	const now = Date.now();
	pageSeen = now;
	for (const [key, job] of jobs) {
		const stale = now - job.asked <= JOB_LIFE && jobStale(job, now);
		if (now - job.asked > JOB_LIFE || stale) {
			jobs.delete(key);
			progress.delete(key);
			etas.delete(key);
			if (stale) errors.set(key, { at: now, message: 'interrupted' });
		}
	}
	const job = [...jobs.values()].find((one) => !one.started) ?? null;
	if (job) {
		job.started = now;
		job.seen = now;
	}
	return job;
}

export function currentAutoCaptionJob(key: string, generation: string): boolean {
	const job = jobs.get(key);
	if (!job || !generation || job.generation !== generation) return false;
	// The hidden page checks the job is current before each stretch: that is its heartbeat.
	const now = Date.now();
	job.seen = now;
	pageSeen = now;
	return true;
}

/**
 * Seconds still to go: elapsed time divided by the share done so far, minus what has passed.
 * Stretches finish a wave at a time, so the answer is kept until the share done changes; worked
 * out on every poll, the same progress counted up (14, 15, 16 s...) while a wave was still going.
 */
function etaOf(job: AutoCaptionJob, done: number): number | undefined {
	const kept = etas.get(job.key);
	if (kept && kept.done === done) return kept.seconds;
	let seconds: number | undefined;
	if (job.started && done >= 0.5 && done < 100) {
		const elapsed = Date.now() - job.started;
		if (elapsed >= 1500) {
			const whole = elapsed / (done / 100);
			seconds = Math.max(1, Math.round((whole - elapsed) / 1000));
		}
	}
	etas.set(job.key, { done, seconds });
	return seconds;
}

export function noteAutoCaptionProgress(key: string, generation: string, value: number): boolean {
	if (!currentAutoCaptionJob(key, generation)) return false;
	const done = Math.max(0, Math.min(99, Number(value) || 0));
	progress.set(key, Math.round(done * 10) / 10);
	return true;
}

/** The hidden page finished: keep a non-empty SRT, or remember why none was made. */
export function finishAutoCaption(key: string, generation: string, content: string | null, error?: string): boolean {
	if (!currentAutoCaptionJob(key, generation)) return false;
	const job = jobs.get(key)!;
	jobs.delete(key);
	etas.delete(key);
	if (!content || !validCaptions(content)) {
		progress.delete(key);
		// A code (not a sentence): the screen turns it into words in its own language.
		errors.set(key, { at: Date.now(), message: (error || 'no-speech').slice(0, 200) });
		return false;
	}
	saveSubtitle(key, job.show, content.trim() + '\n');
	progress.set(key, 100);
	errors.delete(key);
	return true;
}
