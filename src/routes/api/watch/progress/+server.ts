import { json, error, type RequestHandler } from '@sveltejs/kit';
import { releaseParts, tmdbIdFromCopy } from '$lib/release';
import { noteWatching, notePaused, freshenProgress, syncSoon } from '$lib/server/online';
import { noteWatchedTime } from '$lib/server/watchDays';
import { currentProfile } from '$lib/server/profile';
import type { Place } from '$lib/progress';
import { markEpisodes, saveWatchProgress, getWatchProgress, listAllWatchProgress, listAllWatchProgressFull, clearAllWatchProgress, deleteWatchProgress, deleteTitleProgress, hideFromContinueWatching, forgetLiveContinue, watchedEpisodesForTitle } from '$lib/server/db/queries';

const safeTmdbId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
const safeYear = (title: string, value: unknown) => releaseParts(title).year || (/^\d{4}$/.test(String(value ?? '')) ? String(value) : '');

export const GET: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title')?.trim();
	const type = url.searchParams.get('type') ?? 'movie';
	const season = Number(url.searchParams.get('season') ?? 0);
	const episode = Number(url.searchParams.get('episode') ?? 0);

	if (url.searchParams.get('all') === '1') {
		return json(listAllWatchProgressFull());
	}

	if (url.searchParams.get('debug') === '1') {
		return json(listAllWatchProgress());
	}

	if (!title) return error(400, 'Missing title');

	if (url.searchParams.get('episodes') === '1') {
		// (The ticks in the player's list, with what was watched on the person's other computers. A title's page passes
		// fresh=0: what's known here is enough, and it mustn't wait.)
		if (url.searchParams.get('fresh') !== '0') await freshenProgress(currentProfile());
		return json(watchedEpisodesForTitle(title));
	}

	const progress = getWatchProgress(title, type, season, episode);
	return json(progress);
};

export const POST: RequestHandler = async ({ request }) => {
	const profile = new URL(request.url).searchParams.get('profile');
	if (profile !== null && profile !== String(currentProfile())) return error(409, 'The active profile changed');
	// A phone leaving the player mid-save drops the request: that's not a server fault.
	const body = await request.json().catch(() => null);
	if (!body || typeof body !== 'object') return error(400, 'Missing title');
	if (body.assignLegacy === true) return error(410, 'Progress assignment has been removed');
	const { title, type, season, episode, currentTime, duration, subUrl, subDelay, subFileName, posterUrl, shareKey, fid, subRate } = body;

	if (!title) return error(400, 'Missing title');

	const t = type ?? 'movie';
	const s = season ?? 0;
	const e = episode ?? 0;
	const ct = currentTime ?? 0;
	const d = duration ?? 0;

	const identity = t === 'movie' || t === 'tv';
	const tmdbId = identity ? safeTmdbId(body.tmdbId) || tmdbIdFromCopy(String(shareKey ?? ''), t) : 0;
	const year = identity ? safeYear(String(title), body.year) : '';
	// Watched on a phone with no connection, `at` that time (phoneKeep.svelte.ts): old news if it was watched here since. It
	// knows nothing of subtitles, so the ones kept here stay, and friends don't see it as playing now.
	if (Number(body.at) > 0) {
		const here = getWatchProgress(title, t, s, e);
		if (here?.updatedAt && Date.parse(`${here.updatedAt.replace(' ', 'T')}Z`) > Number(body.at)) return json({ ok: true, newer: true });
		saveWatchProgress(title, t, s, e, ct, d, here?.subUrl, here?.subDelay, here?.subFileName, '', '', 0, here?.subRate, here?.subByHand, tmdbId, year);
		syncSoon(currentProfile());
		return json({ ok: true });
	}
	saveWatchProgress(title, t, s, e, ct, d, subUrl ?? '', subDelay ?? 0, subFileName ?? '', posterUrl ?? '', shareKey ?? '', fid ?? 0, Number(subRate) || 1, body.subByHand === true, tmdbId, year);
	// The minutes watched each day, for Wrapped.
	if (d > 0) noteWatchedTime({ title: String(title), type: String(t), season: Number(s) || 0, episode: Number(e) || 0 }, Number(ct) || 0);
	// Friends see what's playing (Catalog online, when it's on and sharing is), only while it plays.
	if (body.paused === true) notePaused(currentProfile());
	else if (d > 0) noteWatching(currentProfile(), { title: String(title), type: t, season: Number(s) || 0, episode: Number(e) || 0, poster: String(posterUrl ?? '') });
	return json({ ok: true });
};

/** Mark episodes (or a movie) watched or not, by hand. `next`: the episode to go on with after them. */
export const PATCH: RequestHandler = async ({ request }) => {
	const sent = await request.json().catch(() => null);
	if (!sent || typeof sent !== 'object') return error(400, 'Missing title or episodes');
	const { title, type, episodes, watched, next, tmdbId, year } = sent;
	if (type === 'movie' && title) {
		if (watched) {
			saveWatchProgress(String(title), 'movie', 0, 0, 100, 100, undefined, 0, undefined, undefined, undefined, undefined, undefined, undefined, safeTmdbId(tmdbId), safeYear(String(title), year));
		} else {
			deleteWatchProgress(String(title), 'movie', 0, 0);
		}
		syncSoon(currentProfile());
		return json({ ok: true });
	}
	const isEpisode = (one: unknown): one is Place => Number.isInteger((one as Place)?.season) && Number.isInteger((one as Place)?.episode);
	if (!title || !Array.isArray(episodes) || episodes.length > 10_000 || !episodes.every(isEpisode)) return error(400, 'Missing title or episodes');
	markEpisodes(String(title), episodes, Boolean(watched), safeTmdbId(tmdbId), safeYear(String(title), year), isEpisode(next) ? next : null);
	syncSoon(currentProfile());
	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ url }) => {
	const title = url.searchParams.get('title')?.trim();
	if (title) {
		const type = url.searchParams.get('type') ?? 'movie';
		if (url.searchParams.get('hide') === '1') {
			// (A live channel or game is a live_saved card, not a watch_progress row.)
			if (type === 'live') forgetLiveContinue(url.searchParams.get('live')?.trim() || title);
			else hideFromContinueWatching(title, type);
		} else if (url.searchParams.get('all_episodes') === '1') {
			deleteTitleProgress(title, type);
		} else {
			const season = Number(url.searchParams.get('season') ?? 0);
			const episode = Number(url.searchParams.get('episode') ?? 0);
			deleteWatchProgress(title, type, season, episode);
		}
	} else {
		clearAllWatchProgress();
	}
	return json({ ok: true });
};
