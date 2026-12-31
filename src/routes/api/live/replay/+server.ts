import { error, json } from '@sveltejs/kit';
import { findReplay, replayAnswer, replayName, type ReplayAnswer } from '$lib/server/replayAnswer';
import { getWatchProgress } from '$lib/server/db/queries';
import { qualitiesAt, rokuScreen } from '$lib/server/rokuQualities';
import { rokuSay } from '$lib/server/rokuWords';
import { channelStream } from '$lib/server/sources/channels';
import { videoFromShare } from '$lib/youtubeDevice';
import type { RequestHandler } from './$types';

/** A relay address that hands over one video file (`direct=1`) rather than an HLS playlist. */
const isDirectUrl = (url: string) => {
	try {
		return new URL(url, 'http://x').searchParams.get('direct') === '1';
	} catch {
		return /[?&]direct=1(?:&|$)/.test(url);
	}
};

/**
 * One replay for the player and the Roku (?id=): its name here, where this profile left it, and an address to play.
 * One of the sites' (server/replayAnswer.ts): its versions that play, and the address of one (&v=<which>), the full
 * game first; &again=1: the address it had stopped working. An official channel's ("channel:<video>") plays through
 * the computer's YouTube, from where it was left.
 */
export const GET: RequestHandler = async ({ url, request }) => {
	const replay = await findReplay(url.searchParams.get('id') ?? '');
	if (!replay) return error(404, "That replay isn't listed any more.");
	const { page: _page, upload: _upload, about: _about, ...shown } = replay;
	const title = replayName(replay);
	const kept = getWatchProgress(title, 'replay', 0, 0);
	const resumeAt = kept && kept.duration > 0 && kept.currentTime > 5 && kept.currentTime / kept.duration < 0.95 ? Math.round(kept.currentTime) : 0;

	const fromRoku = /CatalogTV\/.*Roku/.test(request.headers.get('user-agent') ?? '');
	let answer: ReplayAnswer;
	let qualities: number[] = [];
	if (videoFromShare(replay.id)) {
		// (A Roku starts better with more of it ready, as its YouTube videos do.)
		const opened = await channelStream(replay.id, resumeAt, fromRoku ? 12 : undefined);
		answer = { versions: ['YouTube'], ...(opened.url ? { v: 0, url: opened.url } : { error: opened.why }) };
	} else {
		const asked = url.searchParams.get('v');
		answer = await replayAnswer(replay, asked === null ? null : Number(asked), url.searchParams.has('again'));
		// The Roku: held at the replay's best quality it can show (MinBandwidth, kbps), the next ones to
		// step down to if that won't start (server/rokuQualities.ts). Left to itself it dropped to a blurry
		// one now and then, and came back (a college football replay, 2026-11-08).
		if (fromRoku && answer.url && !isDirectUrl(answer.url)) {
			const cookie = request.headers.get('cookie') ?? '';
			qualities = await qualitiesAt(new URL(answer.url, url.origin).href, cookie ? { cookie } : {}, rokuScreen(request));
		}
	}
	// Direct MP4s (Internet Archive's full games) must not be sent to the Roku as HLS; and the
	// Roku shows what it's told as it comes, so its texts are translated here.
	const format = answer.url && isDirectUrl(answer.url) ? 'mp4' : 'hls';
	if (answer.error && fromRoku) answer = { ...answer, error: (await rokuSay())(answer.error) };
	return json({ ...answer, format, replay: { ...shown, title }, resumeAt, minBandwidth: qualities.length > 1 ? qualities[0] : 0, qualities });
};
