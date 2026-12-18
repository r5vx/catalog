/**
 * Rive (rivestream.st): films and TV by TMDB id, season and episode.
 * Its watch page tries servers in order (RIVEN, SEVYN, HERON, HERA, ASTRON, RIONA, FAYE,
 * and more as they add them). The first one that has the title plays it as HLS.
 *
 * Like Movy, its video only comes through its own page, so the desktop app opens that page
 * out of sight and notes the playlist its player asks for (electron/main.cjs, `findOnRiveNow`,
 * in the same queue as Movy/Vidfast). Successful answers are kept five minutes.
 * Its video servers need rivestream.st as Referer, so the video goes through Catalog's relay.
 * Only in the desktop app: elsewhere (npm run dev) Rive never has anything.
 */
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileOption } from '../showbox';
import { playerPlaylist } from './playerPlaylist';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';
import type { SourceCheck } from '../../watchCheck';
import { noteNoAnswer, waitForListing } from '../noAnswer';
import { answeredAgain, noteRefusal } from '../siteRefusals';

const RIVE_LOG = join(tmpdir(), 'catalog-source-debug.log');
function rLog(msg: string): void {
	try { appendFileSync(RIVE_LOG, `${new Date().toISOString()} [rive] ${msg}\n`); } catch {}
}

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

export const rivePage = (what: What) =>
	what.type === 'tv'
		? `${SITE}/watch?type=tv&id=${what.id}&season=${what.season}&episode=${what.episode}`
		: `${SITE}/watch?type=movie&id=${what.id}`;

const known = new Map<string, { at: number; url: string }>();
type Lookup = { url: string; state: 'yes' | 'refused' | 'no answer'; reason?: SourceCheck['reason'] };
const asking = new Map<string, Promise<Lookup>>();
const POSITIVE = 5 * MINUTE;
// Include time queued behind other sources, the Cloudflare check, the page's startup and the
// provider rotation. A retry at 30 s was cut off just as PrimeVids answered (2026-12-16),
// then the next attempt succeeded from Citadel in 9.5 s; the later budget lets that first
// attempt's late answer validate instead of failing after half a minute.
const LOOKUP_BUDGET = 45_000;

export function confirmedRive(what: What): FileOption[] {
	const kept = known.get(riveShareKey(what));
	return kept?.url && Date.now() - kept.at < POSITIVE ? [riveCopy(what)] : [];
}

export function forgetRivePlaylist(shareKey: string, url: string): void {
	if (known.get(shareKey)?.url === url) known.delete(shareKey);
}

export async function riveStream(shareKey: string, fresh = false): Promise<string | null> {
	const what = parseRiveShareKey(shareKey);
	return what ? (await checkRive(what, fresh)).url || null : null;
}

/** Refusal belongs to the individual lookup, even with several titles open at once. */
export function checkRive(what: What, fresh = false): Promise<Lookup> {
	const shareKey = riveShareKey(what);
	const kept = known.get(shareKey);
	if (kept && !fresh && Date.now() - kept.at < POSITIVE) return Promise.resolve({ url: kept.url, state: 'yes' });
	if (kept) known.delete(shareKey);
	const under = asking.get(shareKey);
	if (under) return under;
	const controller = new AbortController();
	// A refusal is already an answer. A second request used to run out the
	// clock and turn Frieren's HTTP 403 into a generic timeout.
	const page = rivePage(what);
	rLog(`checkRive ${shareKey} page=${page}`);
	const deadline = Date.now() + LOOKUP_BUDGET;
	const retryDelay = 1500;
	const lookup = playerPlaylist(page, 'rive', RIVE_HEADERS, controller.signal).then(async first => {
		rLog(`checkRive first attempt: url=${first.url || '(none)'} error=${first.error || '(none)'}`);
		if (first.url || first.error !== 'load failed' || deadline - Date.now() <= retryDelay + 1000) return first;
		rLog(`checkRive retrying after ${retryDelay}ms`);
		await new Promise(resolve => setTimeout(resolve, retryDelay));
		if (controller.signal.aborted) return first;
		return playerPlaylist(page, 'rive', RIVE_HEADERS, controller.signal);
	});
	const result = waitForListing('Rive', lookup, LOOKUP_BUDGET)
		.then((reply): Lookup => {
			if (!reply) controller.abort();
			if (reply?.url) {
				const { url } = reply;
				rLog(`checkRive ${shareKey} → OK url=${url}`);
				answeredAgain('Rive');
				trustVideoHost(url, 'rive');
				known.set(shareKey, { at: Date.now(), url });
				noteSourceAnswer('Rive', what, true);
				return { url, state: 'yes' };
			}
			const refused = reply?.error === 'refused' || reply?.error === 'rate limited';
			if (refused) noteRefusal('Rive');
			else noteNoAnswer('Rive');
			if (reply?.error !== 'cancelled') noteSourceAnswer('Rive', what, 'unsure');
			const error = reply ? reply.error : 'timeout';
			rLog(`checkRive ${shareKey} → FAIL error=${error}`);
			const reason = error === 'rate limited' || error === 'timeout' || error === 'load failed' || error === 'host timed out (522)' ||
				error === 'playlist unavailable' || error === 'video refused' ? error : undefined;
			return { url: '', state: refused ? 'refused' : 'no answer', reason };
		})
		.finally(() => asking.delete(shareKey));
	asking.set(shareKey, result);
	return result;
}
