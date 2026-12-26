import { json, error } from '@sveltejs/kit';
import { downloadKindOf, finishedWith, landingsOf, leftCopy, piecesHeld } from '$lib/server/episodeDownloads';
import { downloadCopyAhead, neverAhead, START_PIECES } from '$lib/server/downloadAheadAsk';
import type { RequestHandler } from './$types';

/**
 * Videos downloaded onto this computer ahead of the player (episodeDownloads.ts says why).
 */

/**
 * Which pieces of a copy (?copy=<copy>~<quality>, as the relay names a quality's playlist) are on
 * this computer: the player's bar shows them as a lighter shade past what it holds itself.
 */
export const GET: RequestHandler = async ({ url }) => {
	return json(piecesHeld(url.searchParams.get('copy') ?? '') ?? { held: [], total: 0, going: 0 });
};

/** Watched to the end (?copy=<share key>): its download goes a few minutes after nobody's playing it. */
export const DELETE: RequestHandler = async ({ url }) => {
	finishedWith(url.searchParams.get('copy') ?? '');
	return json({ ok: true });
};

/** Another copy is playing instead of this one (?copy=<copy>). */
export const PATCH: RequestHandler = async ({ url }) => {
	leftCopy(url.searchParams.get('copy') ?? '');
	return json({ ok: true });
};

/** Where the Skip buttons of the video playing would land, in seconds: { copy, landings }. */
export const PUT: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const landings = Array.isArray(body?.landings) ? body.landings.map(Number).filter((at: number) => Number.isFinite(at) && at > 0) : [];
	if (typeof body?.copy !== 'string' || !body.copy) return error(400, 'Which copy?');
	landingsOf(body.copy, landings.slice(0, 8));
	return json({ ok: true });
};

/**
 * The next episode, downloaded while this one plays, so it starts with nothing to wait for:
 * { share_key, fid, sound, height } of the copy the player will play, the sound track heard now and,
 * for a 4K file playing as 1080p, the tallest picture it will take. Answers at once; the
 * downloading goes on here (downloadAheadAsk.ts).
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const shareKey = typeof body?.share_key === 'string' ? body.share_key : '';
	const fid = Number(body?.fid);
	// (A Showbox copy: a Febbox share key and its file number. How much of it: episodeDownloads.ts `reachOf`.)
	const kind = downloadKindOf(shareKey);
	const showbox = fid > 0 && !kind && !neverAhead(shareKey);
	if (!shareKey || !fid || neverAhead(shareKey) || (!kind && !showbox)) return error(400, 'Not a copy that is downloaded ahead');
	const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 80) : '');
	void downloadCopyAhead(shareKey, fid, {
		showbox,
		// (The sources that are quick once asked: only its start, as it may well never be watched.)
		most: kind === 'other' ? START_PIECES : 0,
		sound: { lang: text(body?.sound?.lang), name: text(body?.sound?.name) },
		height: Number(body?.height) || undefined
	});
	return json({ ok: true });
};
