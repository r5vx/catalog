import { json, error } from '@sveltejs/kit';
import { downloadSubtitleWhole, isScrambled, joinsOf } from '$lib/server/showbox-subs';
import { slimSubtitle } from '$lib/server/subtitleFonts';
import { keepStyled } from '$lib/server/styledSubtitles';
import { forgetSubtitle, savedSubtitle, saveSubtitle } from '$lib/server/db/queries';
import { fileSubtitleText } from '$lib/server/sources/nyaa';
import { kitsunekkoText } from '$lib/server/sources/kitsunekko';
import { hasPlaylistSubtitles, playlistSubtitleText } from '$lib/server/sources/playlistSubtitles';
import { youtubeTranscriptTracks } from '$lib/server/youtubeTranscript';
import { toSrt } from '$lib/subtitleFormats';
import type { RequestHandler } from './$types';

/**
 * Whether a download is really subtitles: SRT/VTT timings, or ASS lines. (MicroDVD ones are SRT by now: subtitleText.ts.)
 * OpenSubtitles' download server answered with its own error page instead, as an ordinary
 * success ("Sorry. We have problem with network connection to database server", 2026-10-17):
 * that page was kept as Madagascar's subtitles, which then showed nothing — even once
 * OpenSubtitles was back.
 */
const isSubtitles = (text: string) => /-->|^\s*Dialogue:/m.test(text);

/**
 * A subtitle file's text. Kept on this PC (for `show`) the first time, so it loads instantly
 * after that; kept copies go once the show is done with (forgetFinishedSubtitles).
 * `content` is empty when it couldn't be had — never something that isn't subtitles.
 */
export const GET: RequestHandler = async ({ url }) => {
	const subUrl = url.searchParams.get('url');
	if (!subUrl) return error(400, 'Missing url');
	// Which episode to take out of a season-pack zip.
	const season = Number(url.searchParams.get('season')) || undefined;
	const episode = Number(url.searchParams.get('episode')) || undefined;
	const show = url.searchParams.get('show')?.trim();
	// Its language, for a file saved in an older character set (subtitleText.ts).
	const lang = url.searchParams.get('lang')?.trim() || undefined;

	// Captions made from the copy's own sound track (server/autoCaptions.ts), kept in saved_subtitles.
	if (subUrl.startsWith('auto:')) {
		const content = slimSubtitle(savedSubtitle(subUrl) ?? '');
		return json({ content: isSubtitles(content) ? content : '' });
	}

	// YouTube's own captions for a matched upload (server/youtubeTranscript.ts): English first.
	if (subUrl.startsWith('youtube-caption:')) {
		const [, videoId, ...rest] = subUrl.split(':');
		const wanted = rest.join(':').toLowerCase();
		const tracks = await youtubeTranscriptTracks(videoId).catch(() => null);
		const track = tracks?.find((one) => one.lang.toLowerCase() === wanted);
		const content = track?.cues.length ? slimSubtitle(toSrt(track.cues)) : '';
		return json({ content: isSubtitles(content) ? content : '' });
	}

	// A subtitle track inside a Nyaa file (sources/nyaa.ts): read out of it as it downloads, so it
	// may not be all there yet (`partial`: the player asks again). Kept only once it's whole.
	if (subUrl.startsWith('torrent:')) {
		const inFile = await fileSubtitleText(subUrl);
		const content = slimSubtitle(inFile?.text ?? '');
		return json({ content: isSubtitles(content) ? content : '', partial: !inFile?.complete });
	}

	// Kitsunekko (sources/kitsunekko.ts): picture subtitles are read into text, and what's read so
	// far comes back with `partial` (the player asks again). Kept there once whole.
	if (subUrl.startsWith('kitsunekko:')) {
		const found = await kitsunekkoText(subUrl);
		const content = slimSubtitle(found?.text ?? '');
		return json({ content: isSubtitles(content) ? content : '', partial: Boolean(found) && !found?.complete });
	}

	// A season pack holds every episode, so its copy is only reused for the same episode.
	const key = season && episode ? `${subUrl}#${season}x${episode}` : subUrl;
	// A set joined from parts: where each part begins goes with it (`joins`, seconds), kept beside
	// it, so auto-timing can time the parts one by one. One kept before that was known is fetched again.
	const joined = subUrl.startsWith('joined:');
	const keptJoins = joined ? savedSubtitle(`${key}#joins`) : '';
	const kept = savedSubtitle(key);
	if (kept && isSubtitles(kept) && !isScrambled(kept) && (!joined || keptJoins)) return json({ content: kept, ...(joined ? { joins: JSON.parse(keptJoins!) } : {}) });
	// An error page (or a scrambled file) kept by mistake before: thrown away, and fetched again.
	if (kept) forgetSubtitle(key);

	// ARTE's and NFB's own are read from the video's playlist (sources/playlistSubtitles.ts).
	const whole = hasPlaylistSubtitles(subUrl.split('#')[0])
		? await playlistSubtitleText(subUrl).catch(() => '')
		: await downloadSubtitleWhole(subUrl, season, episode, lang);
	// The whole file too, if it has signs or songs to draw (subtitle-styled): no second download.
	if (whole && isSubtitles(whole)) keepStyled(key, whole);
	const content = slimSubtitle(whole);
	if (!content || !isSubtitles(content)) return json({ content: '' });
	const joins = joined ? joinsOf(subUrl) : [];
	if (show) {
		saveSubtitle(key, show, content);
		if (joined) saveSubtitle(`${key}#joins`, show, JSON.stringify(joins));
	}
	return json({ content, ...(joined ? { joins } : {}) });
};
