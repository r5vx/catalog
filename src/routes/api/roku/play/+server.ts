import { selectedTmdbId } from '$lib/watchType';
import type { Place } from '$lib/progress';
import { expandedSeriesName, releaseParts, tmdbIdFromCopy } from '$lib/release';
import { videoFromShare } from '$lib/youtubeDevice';
import { nativeCopy, resolveCopies } from '$lib/sourceFallback';
import { error, json } from '@sveltejs/kit';
import { getWatchProgress } from '$lib/server/db/queries';
import { changedMovieCut, cutOf, hasImaxLabel, isFourK, movieCopyLabel, savedMovieCut, sameMovieCut, showsCuts, movieWarning } from '$lib/watch';
import { bestCopy, speaks, toMeasure, type LastCopy } from '$lib/copyChoice';
import { askAs } from '$lib/server/askAs';
import { choosingFor, keepShowAudio } from '$lib/server/likelyCopy';
import { measureAhead } from '$lib/server/copySharpness';
import { readSettings } from '$lib/server/settings';
import { rokuSay } from '$lib/server/rokuWords';
import { seasonEpisodes } from '$lib/server/tvEpisodes';
import { qualitiesAt, rokuScreen } from '$lib/server/rokuQualities';
import { reportProblem } from '$lib/server/online';
import { reportScreen } from '$lib/server/reportScreen';
import type { RequestHandler } from './$types';

/**
 * What the Roku plays (roku/README.md): ?title=&type=tv|movie&year=&season=&episode=. Found the
 * way Catalog's own player finds it (/api/watch/resolve, then /api/watch/stream), asked as the
 * Roku (its PIN cookie and profile), with the copy picked the same way (copyChoice.ts): the
 * sharpest in the language picked for it. If a copy's link can't be had, the next one's.
 *
 * Answers the video's address and the headers it needs, where to start (where it was left,
 * unless that was the end), the next episode, and whether it plays in Japanese (that sound
 * track, and English subtitles on, as in Catalog's player). The Roku saves its place with
 * /api/watch/progress, as the player does.
 */
type FileOption = { fid: number; quality: string; name: string; size: string; source?: string; shareKey?: string; audio?: string; hevc?: boolean; burnedIn?: boolean; cut?: string };
type Episode = { season: number; episode: number; vidfastCandidate?: string; files: FileOption[]; shareKey?: string; available?: boolean; name?: string };
const hasVideo = (f: FileOption) => !videoFromShare(f.shareKey) && nativeCopy(f);

export const GET: RequestHandler = async ({ url, request }) => {
	const { title, year } = releaseParts(url.searchParams.get('title') ?? '', url.searchParams.get('year') ?? '');
	const type = url.searchParams.get('type') === 'movie' ? 'movie' : 'tv';
	const selected = type === 'tv' ? Number(url.searchParams.get('tmdb')?.replace(/^tv:/, '') ?? 0) : selectedTmdbId(type, url.searchParams.get('tmdb'));
	if (!Number.isSafeInteger(selected) || selected < 0) return error(400, 'Invalid show.');
	const skipSource = url.searchParams.get('skipSource');
	const wanted = { season: Number(url.searchParams.get('season') ?? 0), episode: Number(url.searchParams.get('episode') ?? 0) };
	// A fresh link (the last one stopped working on the Roku).
	const fresh = url.searchParams.get('refresh') === '1';
	if (!title) return error(400, 'What to play?');
	if (type === 'tv' && (![wanted.season, wanted.episode].every(Number.isSafeInteger) || wanted.season < 0 || wanted.episode < 0)) {
		return error(400, 'Invalid episode.');
	}

	// Couldn't be played: said on the Roku, and sent to the owner as a problem report too.
	const say = await rokuSay();
	const cantPlay = (message: string, why: Record<string, unknown> = {}) => {
		const name = type === 'tv' && wanted.episode ? `${title} S${wanted.season}E${wanted.episode}` : title;
		reportProblem('error', `Roku: ${name}`.slice(0, 160), { ...reportScreen(request), error: message, ...why });
		return json({ error: say(message) });
	};

	const { ask: askCatalog, headersFor } = askAs({ request, url });
	// Leave room inside the Roku task's two-minute limit for another copy and playlist inspection.
	const deadline = AbortSignal.timeout(100_000);
	const deadlineAt = Date.now() + 100_000;
	const ask = <T>(path: string, ms = 40_000) => askCatalog<T>(path, { ms, until: [deadline, request.signal] });

	// (The whole list, not Showbox's copies first: the Roku can't add the others to its Source menu later on, nor move to one.)
	const params = new URLSearchParams({ title, type, nostream: '1', playing: '1', whole: '1' });
	if (year) params.set('year', year);
	if (selected) params.set('tmdb', String(selected));
	if (wanted.season || wanted.episode) params.set('resume_s', String(wanted.season));
	if (wanted.episode) params.set('resume_e', String(wanted.episode));
	const found = await ask<{
		title: string; tmdbId?: number; inCinemas?: boolean; libraryEntry?: { id: number }; cutFid?: number; cutKey?: string; shareKey?: string;
		files?: FileOption[]; episodes?: { episodes: Episode[] }; lastCopy?: (LastCopy & { season: number; episode: number }) | null; startAt?: Place | null; posterUrl?: string; error?: string;
	}>(`/api/watch/resolve?${params}`);
	if (!found || found.error) return cantPlay("Couldn't find that to play.", { why: found?.error ?? 'no answer from the title lookup' });
	if (type === 'movie' && selected && found.tmdbId !== selected) return cantPlay('The source returned a different movie.');
	const resolved = releaseParts(found.title);
	if (type === 'tv' && ((selected && found.tmdbId !== selected) || expandedSeriesName(title, resolved.title) ||
		(year && resolved.year && resolved.year !== year))) {
		return cantPlay('The source returned a different show.', { selected, found: found.tmdbId });
	}
	const playable = (found.episodes?.episodes ?? []).filter((ep) => ep.available !== false && ep.files.some(hasVideo));
	// The one asked for, else where the show goes on. (Only Play without an episode can fall back to the first.)
	const opening = wanted.episode > 0 ? wanted : found.startAt;
	const episode =
		type === 'tv'
			? playable.find((ep) => ep.season === opening?.season && ep.episode === opening.episode) ??
				(wanted.episode > 0 ? undefined : playable.find((ep) => ep.season > 0) ?? playable[0])
			: null;
	if (type === 'tv' && !episode) return cantPlay(wanted.episode > 0 ? 'That episode can’t be played right now.' : 'No episode of that can be played right now.');
	// The player may renumber episodes. The probe on its row retains the original TMDB coordinates.
	const slot = episode?.vidfastCandidate?.split(':').slice(3, 5).join(':') || `${episode?.season}:${episode?.episode}`;
	const listed = (episode?.files ?? found.files ?? []).filter((f) => {
		if (f.hevc || !hasVideo(f) || (f.source ?? 'Showbox') === skipSource) return false;
		const id = tmdbIdFromCopy(f.shareKey ?? '', type);
		if (!id) return true;
		if (!episode) return !found.tmdbId || id === found.tmdbId;
		const match = /:tv:\d+:(\d+:\d+)/.exec(f.shareKey ?? '');
		return (!found.tmdbId || id === found.tmdbId) && match?.[1] === slot;
	});
	if (!listed.length) return cantPlay('No compatible copy is available for this selection.');
	// Showbox is optional: not signed in to Febbox, its copies go whenever another source has it
	// (the same as the computer's and Fire TV's player).
	const others = listed.filter((f) => f.source);
	const files = readSettings().febboxToken || !others.length ? listed : others;

	// The copy Catalog's player would pick first, then the rest.
	// (Never a 4K file for its 1080p: the Roku picks its quality itself and would play the 4K.)
	// A copy picked in the player's menu (?fid=&copy=) comes first; the rest only if it won't play.
	const pickedFid = url.searchParams.get('fid');
	const pickedCopy = url.searchParams.get('copy') ?? '';
	const byHand = pickedFid !== null ? files.find((f) => String(f.fid) === pickedFid && (!pickedCopy || (f.shareKey ?? '') === pickedCopy || !f.source)) : undefined;
	const hd = files.filter((f) => !isFourK(f));
	const automatic = hd.length ? hd : files;
	const how = await choosingFor(title, type, year, { id: selected, last: found.lastCopy });
	const mainShare = episode?.shareKey || found.shareKey || '';
	if (type === 'movie' && pickedFid && !byHand) return cantPlay('That file is unavailable.');
	const resumed = type === 'movie' && !byHand ? savedMovieCut(files, found.cutFid, found.cutKey) : undefined;
	if (!byHand && found.cutFid && !resumed) return cantPlay('That cut is unavailable on this device.');
	// Copies not measured yet (the title's page makes a start on it) are measured now, for a few seconds at most, unless
	// the episode goes on on the copy it was left on.
	const last = found.lastCopy;
	const left = last && last.season === episode?.season && last.episode === episode.episode && files.some((f) => f.fid === last.fid && (f.fid > 0 || f.shareKey === last.shareKey));
	if (!byHand && !resumed && !left) await Promise.race([measureAhead(toMeasure(automatic, how(automatic)), mainShare), new Promise((late) => setTimeout(late, 5000))]);
	const rule = how(files);
	const first = byHand ?? resumed ?? bestCopy(automatic, rule);
	const hears = (f: FileOption, language: string) => speaks(f, language, rule.original, rule.heard);
	const language = first ? (rule.languages.find((one) => hears(first, one)) ?? first.audio ?? '') : '';
	// Picked by hand: the show's language from now on. (A fresh link for the one playing isn't a pick.)
	if (byHand && !fresh && language && language !== rule.languages[0]) keepShowAudio(title, language);
	// The same audio, as in Catalog's player (linkFor): never the dub for an anime's Japanese, nor the other way round.
	// Any other dub that won't play gives way to the title's own language.
	const instead = rule.anime && language === 'English' ? language : rule.original;
	const hasCuts = type === 'movie' && files.some(f => cutOf(f));
	// Only name a cut when the copies are really different edits; one copy (or several of one cut) shows none.
	const cutLabels = hasCuts && showsCuts(files);
	const selectedCut = hasCuts && first && (!first.source || cutOf(first)) ? first : null;
	const remaining = files.filter(f => f !== first && (selectedCut ? sameMovieCut(selectedCut, f) : !hasCuts || !cutOf(f)) && (!language || hears(f, language) || hears(f, instead)))
		.sort((a, b) => Number(hears(b, language)) - Number(hears(a, language)) || Number(isFourK(a)) - Number(isFourK(b)));
	const order = first ? [first, ...remaining] : remaining;
	// How long the episode is (TMDB), to turn down another source's copy that's some other video:
	// Movy answered The Odyssey (1968)'s 50-minute first episode with a 2-hour film (2026-11-08).
	const tmdbShow = found.tmdbId || Number(/:tv:(\d+):/.exec(listed.find((f) => /:tv:\d+:/.test(f.shareKey ?? ''))?.shareKey ?? '')?.[1] ?? 0);
	const runtime = type === 'tv' && episode && tmdbShow ? ((await seasonEpisodes(tmdbShow, episode.season).catch(() => [])).find((e) => e.episode === episode.episode)?.runtime ?? 0) : 0;
	let wrongVideo = false;
	const tryOrder = order.slice(0, 8);
	const keyOf = (file: FileOption) => `${file.shareKey || mainShare}|${file.fid}`;
	/**
	 * Find a copy's link and check it can play. Errors (no link, a different video, a dead host)
	 * reject so resolveCopies moves to the next copy: on a Roku the old strictly sequential loop
	 * (four copies, up to 45 s each, inside a 100 s budget) gave up before reaching a free copy
	 * later in the list when Showbox's four files did not answer.
	 */
	const streamAsk = async (file: FileOption) => {
		const share = file.shareKey || mainShare;
		if (!share) return { url: '', debug: 'No share key' };
		const streamParams = new URLSearchParams(params);
		streamParams.set('share_key', share);
		streamParams.set('fid', String(file.fid));
		if (fresh && file === first) streamParams.set('refresh', '1');
		const stream = await ask<{ url?: string; debug?: string }>(`/api/watch/stream?${streamParams}`, 45_000);
		if (!stream?.url) return { url: '', debug: stream?.debug };
		const address = URL.parse(stream.url, url.origin);
		if (!address || !['http:', 'https:'].includes(address.protocol)) return { url: '' };
		// Movy's DASH copies are marked on Catalog's relay URL; Roku's Video node plays DASH.
		const format: StreamFormat = address.searchParams.get('dash') === '1'
			? 'dash'
			: formatOf(address.pathname) ?? (address.origin !== url.origin ? formatOf(stream.debug ?? '') : undefined) ?? 'hls';
		// Far longer than the episode (more than double, and 10 minutes over): another video.
		if (runtime > 0 && file.source && format === 'hls') {
			const length = await playlistLength(address, headersFor, deadline);
			if (length > runtime * 60 * 2 + 600) {
				wrongVideo = true;
				return { url: '', debug: 'The only copy found of this episode is a different video.' };
			}
		}
		return { url: address.href, format };
	};
	// The copy the player chose first gets a short head start; then the others are raced, as in
	// Catalog's own player (sourceFallback.ts resolveCopies). Only 8 copies are ever considered.
	const picked = first && tryOrder.includes(first) ? first : tryOrder[0];
	let chosen: { file: FileOption; url: URL; format: StreamFormat } | null = null;
	if (picked) {
		const winner = await resolveCopies(picked, tryOrder.filter((file) => file !== picked), {
			ask: streamAsk,
			key: keyOf,
			current: () => !deadline.aborted && !request.signal.aborted,
			grace: 6_000,
			limit: Math.max(500, deadlineAt - Date.now()),
			burnedWait: 0
		});
		if (winner.url) chosen = { file: winner.file, url: new URL(winner.url, url.origin), format: (winner as { format?: StreamFormat }).format ?? 'hls' };
	}
	if (!chosen) return cantPlay(wrongVideo ? 'The only copy found of this episode is a different video.' : "That can't be played right now.", { copiesTried: tryOrder.slice(0, 4).map((f) => `${f.source ?? 'Showbox'} ${f.quality}`) });

	const season = episode?.season ?? 0;
	const number = episode?.episode ?? 0;
	const saved = getWatchProgress(found.title, type, season, number);
	const reset = type === 'movie' && saved && ((saved.tmdbId && found.tmdbId && saved.tmdbId !== found.tmdbId) ||
		changedMovieCut(files, chosen.file, saved));
	const start = !reset && saved && saved.duration > 0 && saved.currentTime > 10 && saved.currentTime / saved.duration < 0.95 ? Math.floor(saved.currentTime) : 0;
	const at = episode ? playable.indexOf(episode) : -1;
	// Its number counted from the show's first episode (how AniSkip counts), for /api/roku/skips.
	// Counted from every episode row, not only playable ones: a previous season with no copies here
	// still had its episodes, and skipping them made the count too low.
	const everyEpisode = found.episodes?.episodes ?? [];
	let overall = number;
	for (const s of new Set(everyEpisode.map((ep) => ep.season))) {
		if (s < 1 || s >= season) continue;
		overall += Math.max(0, ...everyEpisode.filter((ep) => ep.season === s).map((ep) => ep.episode));
	}
	const next = at >= 0 ? (playable.slice(at + 1).find((ep) => ep.season > 0 || episode!.season === 0) ?? null) : null;
	// Showbox's own video server wants Febbox's Referer (what the desktop app and the TV app add).
	const fromShowbox = !chosen.file.source && chosen.url.origin !== url.origin;
	const shareKey = chosen.file.shareKey || mainShare;
	const { format } = chosen;
	// Showbox's own playlist goes through /api/roku/hls: its top quality with AAC sound only (the
	// ec-3 one it was held to played on no Roku: every title "finished" at once). One quality, so
	// no MinBandwidth for it.
	const plainShowbox = fromShowbox && format === 'hls';
	const address = plainShowbox ? new URL(`/api/roku/hls?${new URLSearchParams({ u: chosen.url.href })}`, url.origin).href : chosen.url.href;
	// The qualities it can show, best first (server/rokuQualities.ts): held at the first, the rest to
	// step down to if that won't start.
	const qualities = format === 'hls' && !plainShowbox ? await qualitiesAt(chosen.url.href, headersFor(chosen.url), rokuScreen(request)) : [];
	const minBandwidth = qualities.length > 1 ? qualities[0] : 0;
	// Its subtitles (/api/roku/captions; an older Roku app reads this address itself), unless they're part of the picture.
	const subtitles = new URLSearchParams({ title: found.title, type, year, share: chosen.file.source ? shareKey : '' });
	if (episode) {
		if (found.tmdbId) subtitles.set('tmdb', String(found.tmdbId));
		subtitles.set('season', String(season));
		subtitles.set('episode', String(number));
	}

	// The next episode's copies are measured once this one is well under way, as Catalog's player does.
	if (next) setTimeout(() => void measureAhead(toMeasure(next.files.filter(hasVideo), how(next.files)), next.shareKey || found.shareKey), 90_000).unref();

	// Preview pictures while fast-forwarding (/api/roku/bif, from the computer's for this copy):
	// the computer is asked to make them now if it hasn't, without waiting, so nothing starts later.
	const which = { title: found.title, type, season: String(season), episode: String(number), fid: String(chosen.file.fid), share: shareKey };
	const bif = format === 'hls' ? new URL(`/api/roku/bif?${new URLSearchParams(which)}`, url.origin).href : null;
	if (bif) {
		void askCatalog('/api/watch/strip/prepare', { body: { ...which, year, share: chosen.file.source ? shareKey : undefined } });
	}

	// Every copy, for the player menu's Source (as the Fire TV's lists them).
	const copies = files.map((f) => ({
		fid: f.fid,
		copy: f.shareKey ?? '',
		cut: hasCuts ? cutOf(f) : undefined,
		label: say([f.source ?? 'Showbox', type === 'movie' ? movieCopyLabel(f, cutLabels) : '', f.quality, hasImaxLabel(f.name) ? 'IMAX' : '', f.audio, f.size].filter(Boolean).join(' · '))
	}));

	// What the Roku falls back to when it can't play Showbox's one quality: its playlist with all
	// its AAC qualities. (Other sources step down `qualities` instead.)
	const fallback = plainShowbox ? `${address}&all=1` : null;

	return json({
		url: address,
		fallback,
		copies,
		cutFid: selectedCut ? chosen.file.fid : undefined,
		cut: hasCuts ? cutOf(chosen.file) : undefined,
		warning: say((type === 'movie' && movieWarning(files, found.inCinemas)) || '') || undefined,
		format,
		minBandwidth,
		qualities,
		bif,
		headers: fromShowbox ? ['Referer: https://www.febcloud.com/'] : [],
		title: found.title,
		tmdbId: found.tmdbId,
		libraryEntryId: type === 'movie' ? found.libraryEntry?.id : undefined,
		type,
		year,
		season,
		episode: number,
		episodeName: episode?.name ?? '',
		source: chosen.file.source ?? 'Showbox',
		shareKey,
		fid: chosen.file.fid,
		overall,
		// What the computer's own intro-and-credits finding keeps it under (skipKeyOf).
		copy: chosen.file.source ? shareKey : String(chosen.file.fid),
		poster: found.posterUrl ?? '',
		start,
		anime: language === 'Japanese' && hears(chosen.file, language),
		subtitles: chosen.file.burnedIn ? null : new URL(`/api/roku/subtitles?${subtitles}`, url.origin).href,
		next: next ? { season: next.season, episode: next.episode } : null
	});
};

type StreamFormat = 'hls' | 'mp4' | 'mkv' | 'dash';

function formatOf(name: string): StreamFormat | undefined {
	if (/\.m3u8$/i.test(name)) return 'hls';
	if (/\.(mp4|m4v|mov)$/i.test(name)) return 'mp4';
	if (/\.mkv$/i.test(name)) return 'mkv';
	if (/\.mpd$/i.test(name)) return 'dash';
}

/** A playlist's length in seconds (its first quality's pieces added up); 0 when it can't be read. */
async function playlistLength(address: URL, headersFor: (url: URL) => Record<string, string>, deadline: AbortSignal): Promise<number> {
	try {
		const read = async (at: URL) => {
			const r = await fetch(at, { headers: headersFor(at), signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]) });
			return { text: r.ok ? await r.text() : '', base: r.url || at.href };
		};
		let { text, base } = await read(address);
		if (/#EXT-X-STREAM-INF/.test(text)) {
			const next = text.split('\n').find((l) => l.trim() && !l.startsWith('#'));
			text = next ? (await read(new URL(next.trim(), base))).text : '';
		}
		return [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
	} catch {
		return 0;
	}
}
