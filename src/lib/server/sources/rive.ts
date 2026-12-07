/**
 * Rive (rivestream.st): films and TV by TMDB id, season and episode.
 * Its watch page tries servers in order (RIVEN, SEVYN, HERON, HERA, ASTRON, RIONA, FAYE,
 * and more as they add them). The first one that has the title plays it as HLS.
 *
 * Like Movy, its video only comes through its own page, so the desktop app opens that page
 * out of sight and notes the playlist its player asks for (electron/main.cjs, `findOnRiveNow`,
 * in the same queue as Movy/Vidfast: two lookups at once). Answers are kept five minutes.
 * Its video servers need rivestream.st as Referer, so the video goes through Catalog's relay.
 * Only in the desktop app: elsewhere (npm run dev) Rive never has anything.
 */
import type { FileOption } from '../showbox';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';

const SITE = 'https://rivestream.st';
const MINUTE = 60 * 1000;

export const RIVE_HEADERS = { Referer: `${SITE}/`, Origin: SITE };

type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number };

export function riveShareKey(what: What): string {
	return `rive:${what.type}:${what.id}:${what.season}:${what.episode}`;
}

export function parseRiveShareKey(shareKey: string): What | null {
	const m = shareKey.match(/^rive:(tv|movie):(\d+):(\d+):(\d+)$/);
	if (!m) return null;
	return { type: m[1] as 'tv' | 'movie', id: Number(m[2]), season: Number(m[3]), episode: Number(m[4]) };
}

export function riveCopy(what: What): FileOption {
	return { fid: -12, quality: 'HD', name: 'Rive', size: '', source: 'Rive', shareKey: riveShareKey(what) };
}

const pageFor = (what: What) =>
	what.type === 'tv'
		? `${SITE}/watch?type=tv&id=${what.id}&season=${what.season}&episode=${what.episode}`
		: `${SITE}/watch?type=movie&id=${what.id}`;

const known = new Map<string, { at: number; url: string | null }>();
const asking = new Map<string, Promise<string | null>>();
const POSITIVE = 5 * MINUTE;
const NEGATIVE = 30 * MINUTE;

export function confirmedRive(what: What): FileOption[] {
	const kept = known.get(riveShareKey(what));
	return kept?.url && Date.now() - kept.at < POSITIVE ? [riveCopy(what)] : [];
}

export function riveStream(shareKey: string, fresh = false): Promise<string | null> {
	const what = parseRiveShareKey(shareKey);
	if (!what) return Promise.resolve(null);
	const kept = known.get(shareKey);
	if (kept && !fresh) {
		const age = Date.now() - kept.at;
		if (kept.url ? age < POSITIVE : age < NEGATIVE) return Promise.resolve(kept.url);
	}
	const under = asking.get(shareKey);
	if (under) return under;
	const result = electronMovyFind(pageFor(what), undefined, 'rive')
		.then(({ url, error }) => {
			if (url) {
				trustVideoHost(url, 'rive');
				known.set(shareKey, { at: Date.now(), url });
				noteSourceAnswer('Rive', what, true);
				return url;
			}
			if (error !== 'cancelled') {
				known.set(shareKey, { at: Date.now(), url: null });
				noteSourceAnswer('Rive', what, false);
			}
			return null;
		})
		.finally(() => asking.delete(shareKey));
	asking.set(shareKey, result);
	return result;
}
