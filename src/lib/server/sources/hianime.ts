/**
 * HiAnime: another place for anime, alongside Aniwave: Japanese audio with English subtitles
 * (Catalog's own, not in the picture) and the English dub, up to 1080p.
 *
 * HiAnime's own player (zokoanime.video) is asked straight away by MyAnimeList number and
 * episode: the numbering AniSkip uses, worked out from TMDB's by the same chain
 * (`malEpisodeOf` in metadata/skiptimes.ts). So nothing is searched for and seasons don't need
 * lining up by name.
 *
 * The player's page carries its setup in `window.__P`: base64 of JSON, XORed with
 * "otaku-embed-v1" (how ani-cli reads it; found in Streambert, 2026-11-04). In it: the master
 * playlist and the subtitle files. The video servers (hls.dramahot.top on 2026-11-04) only
 * answer their player (Referer https://zokoanime.video/), so the relay fetches them, as for
 * Aniwave. Measured: Frieren E1 sub and dub, 360p/720p/1080p, about 3 s from asking.
 */
import { getOrderCache, saveOrderCache } from '../db/queries';
import { trustVideoHost } from '../relayHosts';
import { noteNoAnswer, noAnswerSince } from '../noAnswer';
import { noteRefusal, REFUSING_STATUS, sourceFetch } from '../siteRefusals';
import type { FileOption } from '../showbox';

const PLAYER = 'https://zokoanime.video';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const KEY = Buffer.from('otaku-embed-v1');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** What HiAnime's video servers expect to be asked with. */
export const HIANIME_HEADERS = { 'User-Agent': UA, Referer: `${PLAYER}/`, Origin: PLAYER };

export type HianimeKind = 'sub' | 'dub';

export const hianimeShareKey = (mal: number, episode: number, kind: HianimeKind) => `hianime:${mal}:${episode}:${kind}`;

export function parseHianimeShareKey(shareKey: string): { mal: number; episode: number; kind: HianimeKind } | null {
	const m = /^hianime:(\d+):(\d+):(sub|dub)$/.exec(shareKey);
	return m ? { mal: Number(m[1]), episode: Number(m[2]), kind: m[3] as HianimeKind } : null;
}

export interface HianimeStream {
	url: string;
	/** Subtitle files the player offers (English, sometimes more). */
	tracks: { label: string; file: string }[];
}

/** The first playlist address anywhere in the setup. */
function findPlaylist(value: unknown): string | null {
	if (typeof value === 'string') return /\.m3u8/i.test(value) ? value : null;
	if (Array.isArray(value)) {
		for (const v of value) {
			const found = findPlaylist(v);
			if (found) return found;
		}
	} else if (value && typeof value === 'object') {
		for (const v of Object.values(value)) {
			const found = findPlaylist(v);
			if (found) return found;
		}
	}
	return null;
}

/**
 * Its page for an episode it hasn't got. It used to come as a 404; now as an ordinary page that says 404
 * (2026-12-14), which counted as no answer: episodes it hasn't got were listed all the same.
 */
const notThere = (page: string) => /class="code">\s*404\b|couldn't find anything to play/i.test(page);

async function ask(mal: number, episode: number, kind: HianimeKind): Promise<HianimeStream | null> {
	let page: Response;
	try {
		page = await sourceFetch('HiAnime', `${PLAYER}/stream/mal/${mal}/${episode}/${kind}`, {
			headers: { 'User-Agent': UA, Accept: 'text/html' },
			timeout: 15_000
		});
	} catch {
		noteNoAnswer('HiAnime');
		return null;
	}
	if (!page.ok) {
		if (REFUSING_STATUS.has(page.status)) noteRefusal('HiAnime');
		if (page.status !== 404) noteNoAnswer('HiAnime');
		return null;
	}
	const text = await page.text();
	const blob = /window\.__P="([^"]*)"/.exec(text)?.[1];
	if (!blob) {
		if (!notThere(text)) noteNoAnswer('HiAnime');
		return null;
	}
	const bytes = Buffer.from(blob, 'base64');
	for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY[i % KEY.length];
	let setup: { subtitles?: { src?: string; label?: string; lang?: string }[] } & Record<string, unknown>;
	try {
		setup = JSON.parse(bytes.toString('utf8'));
	} catch {
		noteNoAnswer('HiAnime');
		return null;
	}
	const url = findPlaylist(setup)?.replace(/\\\//g, '/');
	if (!url || !/^https:\/\//.test(url)) {
		noteNoAnswer('HiAnime');
		return null;
	}
	trustVideoHost(url, 'hianime');
	const tracks = (Array.isArray(setup.subtitles) ? setup.subtitles : [])
		.filter((s) => typeof s?.src === 'string' && /^https:\/\//.test(s.src))
		.map((s) => {
			trustVideoHost(s.src!, 'hianime');
			return { label: String(s.label || s.lang || 'English'), file: s.src! };
		});
	return { url, tracks };
}

/** Links are kept 15 minutes (as other sources'); asked once at a time per episode and version. */
const known = new Map<string, { at: number; result: Promise<HianimeStream | null> }>();

export function hianimeStream(mal: number, episode: number, kind: HianimeKind, fresh = false): Promise<HianimeStream | null> {
	const key = hianimeShareKey(mal, episode, kind);
	const hit = known.get(key);
	if (hit && !fresh && Date.now() - hit.at < 15 * MINUTE) return hit.result;
	const result = ask(mal, episode, kind).catch(() => null);
	known.set(key, { at: Date.now(), result });
	result.then((r) => {
		// (Only when this failed answer is still the one kept: a fresh call may have replaced it.)
		if (!r && known.get(key)?.result === result) known.delete(key);
	});
	return result;
}

/** Started ahead of time (the next episode, a hovered Watch button). */
export function warmHianimeStream(mal: number, episode: number, kind: HianimeKind): void {
	void hianimeStream(mal, episode, kind);
}

const dubCaptionsKnown = new Map<string, { at: number; own: boolean }>();

/**
 * Whether HiAnime's dub player has captions of its own for this episode. Its sub and dub players
 * often hand back the very same English file (the translation made for the Japanese audio:
 * Frieren, Memories), and some dubs give only a signs track; neither is a dub caption. Only a
 * different, full-length track counts (Attack on Titan's dub: "[NARRATOR] ...").
 */
export async function hianimeHasDubCaptions(mal: number, episode: number): Promise<boolean> {
	const key = `${mal}:${episode}`;
	const kept = dubCaptionsKnown.get(key);
	if (kept && Date.now() - kept.at < HOUR) return kept.own;
	let own = false;
	try {
		const [sub, dub] = await Promise.all([hianimeStream(mal, episode, 'sub'), hianimeStream(mal, episode, 'dub')]);
		const subFile = sub?.tracks?.[0]?.file ?? '';
		const dubFile = dub?.tracks?.[0]?.file ?? '';
		if (dubFile) {
			const read = async (url: string) => {
				if (!url) return '';
				const resp = await fetch(url, { headers: HIANIME_HEADERS, signal: AbortSignal.timeout(8000) });
				return resp.ok ? (await resp.text()).replace(/\r/g, '').trim() : '';
			};
			const [subText, dubText] = await Promise.all([read(subFile), read(dubFile)]);
			const dubCues = (dubText.match(/-->/g) ?? []).length;
			const subCues = (subText.match(/-->/g) ?? []).length;
			own = dubCues >= 20 && (subCues < 20 || (dubText !== subText && dubCues >= subCues * 0.5));
		}
	} catch {
		own = false;
	}
	dubCaptionsKnown.set(key, { at: Date.now(), own });
	return own;
}

/**
 * Whether HiAnime has this MyAnimeList entry (and its dub), by asking for its first episode.
 * Kept 12 hours in the library, so an episode list asks once per season and version.
 */
export async function hianimeHas(mal: number, kind: HianimeKind): Promise<boolean> {
	const key = `hianime-has|${mal}|${kind}`;
	const kept = getOrderCache(key);
	const since = Date.now();
	if (kept && since - kept.at < (kept.value === true ? 12 * HOUR : 10 * MINUTE)) return kept.value === true;
	const stream = await hianimeStream(mal, 1, kind);
	// A refusal of the whole site (it didn't answer) isn't kept: asked again next time.
	if (stream || (!noAnswerSince('HiAnime', since) && await siteAnswers())) saveOrderCache(key, Boolean(stream), Date.now());
	return Boolean(stream);
}

/**
 * Whether HiAnime has this one episode: true, false (its player says 404), or null when that
 * can't be told (the site didn't answer).
 */
async function hasEpisode(mal: number, episode: number, kind: HianimeKind): Promise<boolean | null> {
	try {
		const page = await sourceFetch('HiAnime', `${PLAYER}/stream/mal/${mal}/${episode}/${kind}`, {
			headers: { 'User-Agent': UA, Accept: 'text/html' },
			timeout: 10_000
		});
		if (page.status === 404) return false;
		const text = page.ok ? await page.text() : '';
		if (/window\.__P="/.test(text)) return true;
		if (notThere(text)) return false;
		if (REFUSING_STATUS.has(page.status)) noteRefusal('HiAnime');
	} catch {
		// A timeout leaves the episode count unknown.
	}
	noteNoAnswer('HiAnime');
	return null;
}

/**
 * How many episodes of this MyAnimeList entry HiAnime has, counting up from episode 1, looked at
 * up to `upTo`. HiAnime can have only the start of a show: Jungle King Taa-chan has episode 1 of
 * 50, so episode 50 was listed, picked, and the player waited on nothing (2026-11-15). Found by
 * asking the last episode needed, then halving (about 6 asks for 50 episodes), and kept: a whole
 * entry 12 hours, one whose end was found 3 hours (a show still coming out gets more).
 * When HiAnime doesn't answer, `upTo` (as before: tried when played).
 */
export async function hianimeEpisodeCount(mal: number, kind: HianimeKind, upTo: number): Promise<number> {
	const key = `hianime-count|${mal}|${kind}`;
	const kept = getOrderCache(key) as { at: number; value: { upTo: number; count: number } } | undefined;
	let low = 1;
	if (kept?.value && typeof kept.value.count === 'number') {
		const { upTo: keptUpTo, count } = kept.value;
		const ended = count < keptUpTo;
		const age = Date.now() - kept.at;
		if (ended && age < 3 * HOUR) return count;
		if (!ended && age < 12 * HOUR) {
			if (upTo <= count) return upTo;
			low = count;
		}
	}
	if (upTo <= low) return upTo;
	const last = await hasEpisode(mal, upTo, kind);
	if (last === null) return upTo;
	let count = upTo;
	if (!last) {
		// `low` is there, `high` isn't.
		let high = upTo;
		while (high - low > 1) {
			const middle = Math.floor((low + high) / 2);
			const there = await hasEpisode(mal, middle, kind);
			if (there === null) return upTo;
			if (there) low = middle;
			else high = middle;
		}
		count = low;
	}
	saveOrderCache(key, { upTo, count }, Date.now());
	return count;
}

async function siteAnswers(): Promise<boolean> {
	try {
		const r = await sourceFetch('HiAnime', `${PLAYER}/`, { headers: { 'User-Agent': UA }, timeout: 8000 });
		return r.status < 500;
	} catch {
		return false;
	}
}

/** One episode's copies on HiAnime: Japanese audio (subtitles are Catalog's own) and the dub, as it has them. */
export function hianimeCopies(mal: number, episode: number, has: { sub: boolean; dub: boolean }, parts = 1): FileOption[] {
	const list: FileOption[] = [];
	const multi = parts > 1 ? { part: episode } : {};
	if (has.sub) {
		const name = parts > 1 ? `HiAnime · Part ${episode} · Japanese audio` : 'HiAnime · Japanese audio';
		list.push({ fid: -6, quality: '1080p', name, size: '', source: 'HiAnime', audio: 'Japanese', shareKey: hianimeShareKey(mal, episode, 'sub'), ...multi });
	}
	if (has.dub) {
		const name = parts > 1 ? `HiAnime · Part ${episode} · English dub` : 'HiAnime · English dub';
		list.push({ fid: -7, quality: '1080p', name, size: '', source: 'HiAnime', audio: 'English', shareKey: hianimeShareKey(mal, episode, 'dub'), ...multi });
	}
	return list;
}
