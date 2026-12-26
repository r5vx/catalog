import { json } from '@sveltejs/kit';
import { noteSpeechAsked, noteSpeechOutcome, readSpeech, speechIsPartial } from '$lib/server/heardSpeech';
import type { RequestHandler } from './$types';

/** Asked lately (Showbox file or copy + language → when): another TV, or the same one again, doesn't queue it twice. */
const asked = new Map<string, number>();
const ASKED_FOR = 15 * 60 * 1000;

/**
 * Asks the computer to hear an episode's sound track itself, in a window out of sight
 * (electron/main.cjs, page /speech-maker), so a TV can auto-time subtitles without doing that
 * work. Body: { title, type, year, season, episode, fid, lang, from }: `from` is where the TV is,
 * heard first. Nothing if it's heard already (all of it), or was asked for in the last 15 minutes.
 * Another source's copy (Aniwave, HiAnime…) instead of `fid`: `copy` (its share key, what's
 * heard is kept under) and `stream`, the playlist the TV plays, as a path on this computer.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const title = String(body?.title ?? '').trim();
	const fid = Number(body?.fid);
	const copy = typeof body?.copy === 'string' && body.copy.length <= 300 ? body.copy : '';
	// Only Catalog's own addresses (its relay), never somewhere else.
	const stream = typeof body?.stream === 'string' && body.stream.startsWith('/api/') && body.stream.length < 4000 ? body.stream : '';
	const lang = String(body?.lang ?? '');
	// A copy whose playlist is not on this computer (an external HLS address): the computer looks
	// its stream up again by the share key, as /speech-maker does when `stream` is absent.
	const copyWithFid = copy && (stream || (Number.isInteger(fid) && fid !== 0));
	const speechKey = copyWithFid ? copy : Number.isInteger(fid) && fid > 0 ? fid : null;
	if (!title || speechKey === null || !process.send) return json({ asked: false });
	if (readSpeech(speechKey, lang) && !speechIsPartial(speechKey, lang)) return json({ asked: false, done: true });
	const key = `${speechKey}|${lang}`;
	if (Date.now() - (asked.get(key) ?? 0) < ASKED_FOR) return json({ asked: false, already: true });
	asked.set(key, Date.now());
	noteSpeechAsked(speechKey, lang);
	const params = new URLSearchParams({
		title,
		type: body.type === 'tv' ? 'tv' : 'movie',
		year: String(body.year ?? ''),
		season: String(Number(body.season) || 0),
		episode: String(Number(body.episode) || 0),
		...(typeof speechKey === 'number' ? { fid: String(speechKey) } : { copy: speechKey, ...(stream ? { stream } : {}), fid: String(fid) }),
		lang,
		from: String(Math.max(0, Math.round(Number(body.from) || 0)))
	});
	process.send({ type: 'make-strip', path: `/speech-maker?${params}` });
	return json({ asked: true });
};

/** /speech-maker saying it ended without hearing anything: { fid or copy, lang, outcome }. */
export const PUT: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const fid = Number(body?.fid);
	const copy = typeof body?.copy === 'string' && body.copy.length <= 300 ? body.copy : '';
	if (copy) noteSpeechOutcome(copy, String(body?.lang ?? ''), String(body?.outcome ?? ''));
	else if (Number.isInteger(fid) && fid > 0) noteSpeechOutcome(fid, String(body?.lang ?? ''), String(body?.outcome ?? ''));
	return json({ ok: true });
};
