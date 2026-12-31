/**
 * YouTube's own captions, without playing the video: the Android app's player answer lists the
 * caption tracks, and each track's timed-text address returns the cues. Unlike the watch page's
 * timed-text address (which now comes back empty) and `get_transcript` (which wants bot attestation),
 * this answers quickly and also works for YouTube Movies' DRM-protected uploads, whose captions are
 * ordinary timed text.
 */
import { withoutCodes } from '$lib/subtitleFormats';

export type CaptionCue = { start: number; end: number; text: string };
export type CaptionTrack = { lang: string; cues: CaptionCue[] };

const ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip';
const ANDROID_CLIENT = { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 30, osName: 'Android', osVersion: '11', hl: 'en', gl: 'US' };
const TTL = 6 * 60 * 60_000;
const MISS_TTL = 30 * 60_000;
const cache = new Map<string, { at: number; ttl: number; tracks: CaptionTrack[] | null }>();
const pending = new Map<string, Promise<CaptionTrack[] | null>>();

const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? '';

function cleanText(raw: string): string {
	return withoutCodes(
		raw
			.replace(/<br\s*\/?>/gi, ' ')
			.replace(/<[^>]*>/g, ' ')
	)
		.replace(/\s+/g, ' ')
		.trim();
}

/** srv3 (`<p t d>`) or legacy (`<text start dur>`) timed text, or JSON3, as cues on the video's clock. */
export function parseTimedText(body: string): CaptionCue[] {
	if (!body || body.length > 8_000_000) return [];
	const cues: CaptionCue[] = [];
	const json = body.trimStart().startsWith('{');
	if (json) {
		try {
			const events = JSON.parse(body).events;
			if (Array.isArray(events)) {
				for (const e of events) {
					if (!e || !Number.isSafeInteger(e.tStartMs) || e.tStartMs < 0 || !Number.isSafeInteger(e.dDurationMs) || e.dDurationMs <= 0 || !Array.isArray(e.segs)) continue;
					const text = cleanText(e.segs.map((s: { utf8?: string }) => (typeof s?.utf8 === 'string' ? s.utf8 : '')).join(''));
					if (text) cues.push({ start: e.tStartMs / 1000, end: (e.tStartMs + e.dDurationMs) / 1000, text });
				}
			}
		} catch {
			return [];
		}
	} else {
		for (const m of body.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
			const t = Number(attr(m[1], 't'));
			const d = Number(attr(m[1], 'd'));
			const text = cleanText(m[2]);
			if (Number.isFinite(t) && Number.isFinite(d) && t >= 0 && d > 0 && text) cues.push({ start: t / 1000, end: (t + d) / 1000, text });
		}
		if (!cues.length) {
			for (const m of body.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
				const start = Number(attr(m[1], 'start'));
				const dur = Number(attr(m[1], 'dur'));
				const text = cleanText(m[2]);
				if (Number.isFinite(start) && Number.isFinite(dur) && start >= 0 && dur > 0 && text) cues.push({ start, end: start + dur, text });
			}
		}
	}
	cues.sort((a, b) => a.start - b.start || a.end - b.end);
	// Timed captions sometimes overlap a little: one line at a time, in order.
	for (let i = 1; i < cues.length; i++) cues[i - 1].end = Math.min(cues[i - 1].end, cues[i].start);
	return cues.filter((cue) => cue.end > cue.start);
}

async function fetchTrack(lang: string, baseUrl: string): Promise<CaptionTrack | null> {
	try {
		const response = await fetch(baseUrl, {
			headers: { 'User-Agent': ANDROID_UA, 'Accept-Language': 'en-US,en;q=0.9' },
			signal: AbortSignal.timeout(7000)
		});
		if (!response.ok) return null;
		const cues = parseTimedText(await response.text());
		return cues.length ? { lang, cues } : null;
	} catch {
		return null;
	}
}

async function discover(id: string): Promise<CaptionTrack[] | null> {
	let data: {
		captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: { baseUrl?: string; languageCode?: string; kind?: string }[] } };
	};
	try {
		const response = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'User-Agent': ANDROID_UA },
			body: JSON.stringify({ context: { client: ANDROID_CLIENT }, videoId: id, contentCheckOk: true, racyCheckOk: true }),
			signal: AbortSignal.timeout(7000)
		});
		if (!response.ok) return null;
		data = await response.json();
	} catch {
		return null;
	}
	const raw = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
	if (!Array.isArray(raw)) return [];
	const usable = raw.filter(
		(track): track is { baseUrl: string; languageCode: string; kind?: string } =>
			typeof track?.baseUrl === 'string' &&
			/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(track.languageCode ?? '') &&
			track.kind !== 'forced'
	);
	// English first, then what else the video offers, one track per language; a handful is plenty.
	const ordered = [...usable.filter((track) => /^en\b/i.test(track.languageCode)), ...usable.filter((track) => !/^en\b/i.test(track.languageCode))];
	const picked: typeof usable = [];
	const seen = new Set<string>();
	for (const track of ordered) {
		const lang = track.languageCode.toLowerCase();
		if (seen.has(lang)) continue;
		seen.add(lang);
		picked.push(track);
		if (picked.length >= 4) break;
	}
	if (!picked.length) return [];
	const answers = await Promise.all(picked.map((track) => fetchTrack(track.languageCode.toLowerCase(), track.baseUrl)));
	const tracks = answers.filter((track): track is CaptionTrack => Boolean(track));
	// Some tracks loaded? Keep those. None loaded but tracks were listed: a failed lookup, not "no captions".
	return tracks.length ? tracks : null;
}

/** The video's caption tracks (English first), cached 6 hours; [] when it lists none, null when YouTube didn't answer. */
export async function youtubeTranscriptTracks(id: string): Promise<CaptionTrack[] | null> {
	if (!/^[\w-]{6,20}$/.test(id)) return null;
	const hit = cache.get(id);
	if (hit && Date.now() - hit.at < hit.ttl) return hit.tracks;
	const running = pending.get(id);
	if (running) return running;
	const job = discover(id)
		.then((tracks) => {
			if (tracks) cache.set(id, { at: Date.now(), ttl: tracks.length ? TTL : MISS_TTL, tracks });
			if (cache.size > 200) cache.delete(cache.keys().next().value!);
			return tracks;
		})
		.catch(() => null)
		.finally(() => pending.delete(id));
	pending.set(id, job);
	return job;
}
