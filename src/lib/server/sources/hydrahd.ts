/**
 * HydraHD (hydrahd.app): films and TV by TMDB id, season and episode.
 * Its /ajax endpoints return a list of embed servers. The first working one is loaded in
 * a hidden Electron window (electron/main.cjs, `findOnHydrahdNow`, like Movy/Rive) to
 * intercept its HLS playlist. Answers are kept five minutes.
 * Only in the desktop app: elsewhere (npm run dev) HydraHD never has anything.
 */
import type { FileOption } from '../showbox';
import { electronMovyFind } from '../electron-fetch';
import { trustVideoHost } from '../relayHosts';
import { noteSourceAnswer } from '../sourceAnswers';

const SITE = 'https://hydrahd.app';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MINUTE = 60 * 1000;

export const HYDRAHD_HEADERS = { 'User-Agent': UA, Referer: 'https://vidup.to/', Origin: 'https://vidup.to' };

type What = { type: 'tv' | 'movie'; id: number; season: number; episode: number };

export function hydrahdShareKey(what: What): string {
	return `hydrahd:${what.type}:${what.id}:${what.season}:${what.episode}`;
}

export function parseHydrahdShareKey(shareKey: string): What | null {
	const m = shareKey.match(/^hydrahd:(tv|movie):(\d+):(\d+):(\d+)$/);
	if (!m) return null;
	return { type: m[1] as 'tv' | 'movie', id: Number(m[2]), season: Number(m[3]), episode: Number(m[4]) };
}

export function hydrahdCopy(what: What): FileOption {
	return { fid: -20, quality: 'HD', name: 'HydraHD', size: '', source: 'HydraHD', shareKey: hydrahdShareKey(what) };
}

/** Preferred embed hosts: vidup.to serves standard HLS; others use WASM encryption. */
const PREFER = ['vidup.to', 'www.vidy.st', 'play.xpass.top', 'embedmaster.link', 'www.1src.org'];

/** Fetch the AJAX endpoint and return usable embed URLs, best first. */
async function pickEmbeds(what: What): Promise<string[]> {
	const url =
		what.type === 'tv'
			? `${SITE}/ajax/tv_0.php?i=&t=${what.id}&s=${what.season}&e=${what.episode}`
			: `${SITE}/ajax/mov_0.php?i=&t=${what.id}`;
	try {
		const response = await fetch(url, {
			headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: `${SITE}/`, 'User-Agent': UA },
			signal: AbortSignal.timeout(15000)
		});
		if (!response.ok) return [];
		const html = await response.text();
		const links: string[] = [];
		for (const m of html.matchAll(/data-link="([^"]+)"/g)) {
			const link = m[1].replace(/&amp;/g, '&');
			if (link.startsWith('http') && !link.includes('premium')) links.push(link);
		}
		if (!links.length) return [];
		const sorted: string[] = [];
		for (const host of PREFER) {
			const found = links.find((l) => l.includes(host));
			if (found) sorted.push(found);
		}
		for (const link of links) {
			if (!sorted.includes(link)) sorted.push(link);
		}
		return sorted;
	} catch {
		return [];
	}
}

const known = new Map<string, { at: number; url: string | null }>();
const asking = new Map<string, Promise<string | null>>();
const POSITIVE = 5 * MINUTE;
const NEGATIVE = 30 * MINUTE;

export function confirmedHydrahd(what: What): FileOption[] {
	const kept = known.get(hydrahdShareKey(what));
	return kept?.url && Date.now() - kept.at < POSITIVE ? [hydrahdCopy(what)] : [];
}

export function hydrahdStream(shareKey: string, fresh = false): Promise<string | null> {
	const what = parseHydrahdShareKey(shareKey);
	if (!what) return Promise.resolve(null);
	const kept = known.get(shareKey);
	if (kept && !fresh) {
		const age = Date.now() - kept.at;
		if (kept.url ? age < POSITIVE : age < NEGATIVE) return Promise.resolve(kept.url);
	}
	const under = asking.get(shareKey);
	if (under) return under;
	const result = resolveStream(what, shareKey);
	asking.set(shareKey, result);
	return result;
}

async function resolveStream(what: What, shareKey: string): Promise<string | null> {
	try {
		const embeds = await pickEmbeds(what);
		/** One of its servers' pages opened and played nothing: the only "no" there is. */
		let looked = false;
		for (const embed of embeds.slice(0, 5)) {
			const { url, error } = await electronMovyFind(embed, undefined, 'hydrahd');
			if (url) {
				trustVideoHost(url, 'hydrahd');
				known.set(shareKey, { at: Date.now(), url });
				noteSourceAnswer('HydraHD', what, true);
				return url;
			}
			if (error === 'cancelled') return null;
			if (error === 'timeout') looked = true;
		}
		// (It names the same servers for anything, even a film that doesn't exist: none at all means it
		// didn't answer, and a lookup that failed isn't a "no".)
		if (!looked) {
			noteSourceAnswer('HydraHD', what, 'unsure');
			return null;
		}
		known.set(shareKey, { at: Date.now(), url: null });
		noteSourceAnswer('HydraHD', what, false);
		return null;
	} finally {
		asking.delete(shareKey);
	}
}
