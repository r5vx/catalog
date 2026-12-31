import { json, error } from '@sveltejs/kit';
import { fetchSubtitlesForTitle, type SubtitleOption } from '$lib/server/showbox-subs';
import { releaseParts } from '$lib/release';
import { tmdbShow } from '$lib/server/combinedEpisodes';
import { imdbEpisodeOf, malChainEpisodeOf, tmdbSeasonOf } from '$lib/server/episodeOrder';
import { subtitleEpisodeMatches } from '$lib/server/subtitleEpisode';
import { nexusSubtitlesFor, tmdbEpisodeOfAniwave, episodesBefore, aniwaveExtra } from '$lib/server/sources';
import { aniwaveStream, aniwaveSubIsClean, parseAniwaveShareKey } from '$lib/server/sources/aniwave';
import { hianimeStream, hianimeHasDubCaptions, parseHianimeShareKey } from '$lib/server/sources/hianime';
import { toshoSubtitles, toshoFilmSubtitles, toshoFilmPartSubtitles, keepSeasonSubtitles, releaseHasEnglishDub, type ToshoSubtitle } from '$lib/server/sources/animetosho';
import { fetchRomajiTitle } from '$lib/server/metadata/anilist';
import { languagePrefs } from '$lib/server/audioLanguage';
import { languageByCode, subtitleLanguage } from '$lib/i18n/languages';
import { isAnimeFilm } from '$lib/server/animeFilm';
import { isCinemaRecording } from '$lib/watch';
import { nyaaFileSubtitles, parseNyaaShareKey } from '$lib/server/sources/nyaa';
import { kitsunekkoSubtitles } from '$lib/server/sources/kitsunekko';
import { parseXumoShareKey, xumoSubtitles } from '$lib/server/sources/xumo';
import { parseTubiShareKey, tubiSubtitles } from '$lib/server/sources/tubi';
import { hasPlaylistSubtitles, playlistSubtitles } from '$lib/server/sources/playlistSubtitles';
import { autoCaptionOption } from '$lib/server/autoCaptions';
import { cachedYouTubeMovies, youtubeMoviesSoon } from '$lib/server/sources/youtubeMovies';
import { youtubeTranscriptTracks } from '$lib/server/youtubeTranscript';
import { videoFromShare } from '$lib/youtubeDevice';
import type { RequestHandler } from './$types';

/**
 * `default`: turns itself on when nothing was chosen before.
 * `check`: not a subtitle — anime.nexus wants its human check before it hands over its list.
 */
type Option = SubtitleOption & { default?: boolean; check?: boolean; dubTrack?: boolean };

const ANIWAVE_LANGUAGES: Record<string, string> = {
	ENG: 'English', ARA: 'Arabic', FRE: 'French', GER: 'German', ITA: 'Italian',
	POL: 'Polish', POR: 'Portuguese', RUS: 'Russian', SPA: 'Spanish'
};

/** Gives up on `work` after `ms`, answering `fallback`; the work carries on and is kept for next time. */
const within = <T>(work: Promise<T>, ms: number, fallback: T) =>
	Promise.race([work, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

/**
 * Subtitles for what's playing. For anime, the official English ones come first, found by
 * themselves: on Japanese audio "English" (on by default), on the English dub "English CC",
 * which follows the dub's words. They come from AnimeTosho (Crunchyroll's own tracks), or from
 * anime.nexus when it has captions for the dub or AnimeTosho lacks an English translation. Then OpenSubtitles and the rest, then the
 * player's own (Aniwave S-Sub).
 */
export const GET: RequestHandler = async ({ url }) => {
	const { title, year } = releaseParts(url.searchParams.get('title') ?? '', url.searchParams.get('year') ?? '');
	const type = (url.searchParams.get('type') ?? 'movie') as 'movie' | 'tv';
	const season = Number(url.searchParams.get('season') ?? 0) || undefined;
	const episode = Number(url.searchParams.get('episode') ?? 0) || undefined;
	const selection = (url.searchParams.get('tmdb') ?? '').replace(/^(?:movie|tv):/, '');
	const selectedId = /^\d{1,10}$/.test(selection) ? Number(selection) : 0;
	const dub = url.searchParams.get('audio') === 'dub';
	const share = parseAniwaveShareKey(url.searchParams.get('share') ?? '');
	const ref = parseAniwaveShareKey(url.searchParams.get('ref') ?? '');
	const shareParam = url.searchParams.get('share') ?? '';
	const hianimeShare = parseHianimeShareKey(shareParam);
	// A film told in parts on an anime site (Memories: Part 1-3 on HiAnime, AniPM, AnimeSuge,
	// Animegg): which part is playing, so that part's subtitles are offered and no other's.
	const partMatch = hianimeShare?.episode
		?? /^(?:anipm:(?:(?:anilist|settlar):)?\d+|animesuge:\d+):(\d+):(?:sub|dub)$/.exec(shareParam)?.[1]
		?? /^animegg:series:[^:]+:(\d+):(?:sub|dub)$/.exec(shareParam)?.[1];
	const filmPart = type === 'movie' ? Number(partMatch) || 0 : 0;
	// A Nyaa file's own subtitle tracks (sources/nyaa.ts), first and on by themselves: they're made
	// for that very file, so they're never retimed.
	const nyaaShare = shareParam;
	// Xumo Play's captions for its copy (sources/xumo.ts) the same way: timed to that very copy.
	const inFileSoon = parseNyaaShareKey(nyaaShare)
		? within(nyaaFileSubtitles(nyaaShare).catch(() => []), 25_000, [])
		: parseXumoShareKey(nyaaShare)
			? within(xumoSubtitles(nyaaShare).catch(() => []), 10_000, [])
			: parseTubiShareKey(nyaaShare)
				? within(tubiSubtitles(nyaaShare).catch(() => []), 10_000, [])
				// ARTE's and NFB's, listed in the video's own playlist (NFB's takes a moment to find).
				: hasPlaylistSubtitles(nyaaShare)
					? within(playlistSubtitles(nyaaShare).catch(() => []), 25_000, [])
					: Promise.resolve([]);

	if (!title) return error(400, 'Missing title');

	// A later season's year isn't when the show started, so without the year if that finds nothing.
	let show = type === 'tv' ? await tmdbShow(title, year, selectedId) : null;
	if (type === 'tv' && year && !show && !selectedId) {
		const series = await tmdbShow(title, '');
		if (series?.anime) show = series;
	}
	// (A download's are asked for by this computer, for someone else maybe: the language comes along.)
	const language = languageByCode(url.searchParams.get('language'))?.code ?? subtitleLanguage(languagePrefs());
	const release = { year, showId: selectedId || show?.id, original: show?.original, name: show?.name, language };
	// An anime film: it plays from Aniwave (Re:Zero's Memory Snow), or TMDB knows it's Japanese
	// animation (Akira, whose English and romaji names are both "Akira": AniList has no other name
	// to give, so AniList alone made it no anime and its subtitles did not come on by themselves,
	// 2026-12-26). AniList's word is only for when TMDB doesn't answer (AniList alone made The
	// Odyssey, 2026, an anime).
	const [filmRomaji, tmdbAnime]: [string | null, boolean | null] =
		type === 'movie'
			? await Promise.all([fetchRomajiTitle(title).catch(() => null), isAnimeFilm(title, year).catch(() => null)])
			: [null, null];
	const animeFilm = type === 'movie' && (Boolean(share) || Boolean(hianimeShare) || /^(?:anipm|animesuge|animegg):/.test(shareParam) || tmdbAnime === true || (Boolean(filmRomaji) && tmdbAnime === null));
	const anime = Boolean(show?.anime) || animeFilm;
	// A film also free on YouTube's own Movies channel has YouTube's captions (even when that upload
	// is DRM-protected and plays on another copy): no need to make captions from the sound.
	let youtubeMovieSubsSoon: Promise<Option[]> | null = null;
	const youtubeMovieSubsFor = () => (youtubeMovieSubsSoon ??= (async (): Promise<Option[]> => {
		if (type !== 'movie' || !selectedId || dub || filmPart > 0 || animeFilm || videoFromShare(shareParam)) return [];
		try {
			// The title page's check usually already asked YouTube Movies and kept the answer (a few
			// seconds ago). Opened straight into the player, that lookup may still be under way: wait
			// briefly for it (and for a fresh check) so the captions YouTube already has are offered
			// at once, instead of only after something was generated from the sound.
			const movies = cachedYouTubeMovies(selectedId) ?? (await youtubeMoviesSoon(title, year, selectedId, 2200));
			const match = movies.find((row) => !row.drm) ?? movies[0];
			if (!match) return [];
			const tracks = await within(youtubeTranscriptTracks(match.videoId).catch(() => null), 6000, null);
			const track = tracks?.find((one) => /^en\b/i.test(one.lang)) ?? tracks?.[0];
			if (!track?.cues.length) return [];
			const lang = track.lang.split('-')[0].toLowerCase();
			let language = lang === 'en' ? 'English' : lang;
			try { language = new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) || language; } catch {}
			return [{
				id: `youtube-${match.videoId}-${track.lang}`,
				url: `youtube-caption:${match.videoId}:${track.lang}`,
				lang,
				language,
				fileName: `${language} (auto-generated)`,
				source: 'YouTube'
			}];
		} catch {
			return [];
		}
	})());

	// anime.nexus goes by TMDB's numbering; Showbox's can differ (Re:Zero), so the episode is
	// found through its Aniwave copy when there is one.
	const aniwaveRef = share ?? ref;
	const tmdbSeason = show && season ? tmdbSeasonOf(show.id, season) : season;
	const reordered = show && season && episode && tmdbSeason && tmdbSeason !== season
		? { season: tmdbSeason, episode }
		: null;
	const tmdb = reordered ?? (show && aniwaveRef ? await tmdbEpisodeOfAniwave(show, title, aniwaveRef.id, aniwaveRef.episode) : null);
	const releaseSlot = show && reordered ? imdbEpisodeOf({ id: show.id, ...reordered }) : { season, episode };
	const nexusSeason = tmdb?.season ?? season;
	const nexusEpisode = tmdb?.episode ?? episode;
	const getNexus = () => show && anime && nexusSeason && nexusEpisode
		? within(nexusSubtitlesFor(show, title, nexusSeason, nexusEpisode), 25000, [])
		: Promise.resolve([]);
	const nexusForDub = dub ? getNexus() : null;

	// A film in the show's Specials (Re:Zero's Memory Snow): looked up as that film, by its own
	// name, everywhere ("season 0" finds other episodes' subtitles).
	const extra = show && anime && url.searchParams.get('season') === '0' && ref ? await aniwaveExtra(show, title, ref.id) : null;

	// The other sites are asked straight away, alongside.
	const playerTracksSoon = share?.kind === 'ssub'
		? aniwaveStream(share.id, share.episode, 'ssub').then((s) => s?.tracks ?? [])
		: hianimeShare
			? hianimeStream(hianimeShare.mal, hianimeShare.episode, hianimeShare.kind).then((s) => s?.tracks ?? [])
			: Promise.resolve([]);
	// HiAnime's dub player often hands back the sub's own English file (Frieren, Memories), which
	// isn't a caption for the dub. Only a distinct, full track counts (hianimeHasDubCaptions).
	const hianimeOwnDubSoon = dub && hianimeShare?.kind === 'dub'
		? hianimeHasDubCaptions(hianimeShare.mal, hianimeShare.episode).catch(() => false)
		: Promise.resolve(false);
	// Subtitle sites mostly number episodes the TMDB way (Bleach S6E13 is episode 122 there), so a
	// show the player numbers its own way is asked for under both.
	const othersSoon = extra?.film
		? fetchSubtitlesForTitle(extra.name, 'movie', undefined, undefined, { language })
		: Promise.all([
				fetchSubtitlesForTitle(title, type, releaseSlot.season, releaseSlot.episode, release),
				!reordered && tmdb && (tmdb.season !== season || tmdb.episode !== episode)
					? fetchSubtitlesForTitle(title, type, tmdb.season, tmdb.episode, release).catch(() => [])
					: Promise.resolve([]),
				// Not a series anywhere (One Piece Heroines: a one-episode special to AniList, a film
				// to everyone else): asked for as the film too.
				type === 'tv' && !show && !selectedId && (episode ?? 1) === 1
					? fetchSubtitlesForTitle(title, 'movie', undefined, undefined, { language }).catch(() => [])
					: Promise.resolve([])
			]).then(([ours, theirs, asFilm]) => {
				const all = [...ours];
				for (const s of [...theirs, ...asFilm]) if (!all.some((o) => o.url === s.url)) all.push(s);
				return all;
			});

	// The official English subtitles: AnimeTosho first — it never asks for a check, so they're
	// there without a human check — and anime.nexus for the dub or if AnimeTosho lacks an English
	// translation. Slower answers are kept for next time. AnimeTosho goes by the release names,
	// which number seasons the way the player does; the rest of the season's are kept on this PC
	// in the background.
	let tosho: ToshoSubtitle[] = [];
	/** Tracks picked for one part of a film told in parts: the film's newest translation, matching the dub. */
	let partTosho = new Set<string>();
	if (extra?.film) {
		tosho = await within(toshoFilmSubtitles([extra.name]), 8000, []);
	} else if (show && anime && season && episode) {
		const romaji = await fetchRomajiTitle(title).catch(() => null);
		const names = [...new Set([title, show.name, ...(romaji ? [romaji] : [])])];
		// Its number counting from the show's first episode, which long shows' releases go by.
		const overall = tmdb ? episodesBefore(show, tmdb.season) + tmdb.episode : undefined;
		const releaseSeason = releaseSlot.season ?? season;
		const releaseEpisode = releaseSlot.episode ?? episode;
		tosho = await within(toshoSubtitles(names, releaseSeason, releaseEpisode, overall), 16000, []);
		// Only the episodes the season has left (TMDB's count): past the end it searched for two that
		// don't exist, ~45 AnimeTosho searches as Re:Zero S2E25, the season's last, opened (2026-10-31).
		const seasonSize = tmdb ? show.seasons.find((s) => s.number === tmdb.season)?.count : undefined;
		const left = tmdb && seasonSize ? Math.max(0, seasonSize - tmdb.episode) : undefined;
		keepSeasonSubtitles(title, names, releaseSeason, releaseEpisode, overall, left);
	} else if (animeFilm) {
		const filmNames = [...new Set([title, ...(filmRomaji ? [filmRomaji] : [])])];
		// With the year too: a film's title ("Memories") is also the name of episodes of other
		// shows, and AnimeTosho's newest 75 answers push its own releases out.
		const withYear = year ? filmNames.map((n) => `${n} ${year}`) : [];
		const toshoNames = [...new Set([...withYear, ...filmNames])];
		if (filmPart > 0) {
			// A film in parts (Memories' three segments): each part's own subtitle file from a
			// multi-file release (Sav1or's has the revised translation the dub was made from),
			// not the whole film's old translation.
			const parts = await within(toshoFilmPartSubtitles(toshoNames, filmPart), 15000, []);
			partTosho = new Set(parts.map((t) => t.url));
			// Only if there's no per-part file: a whole-film file can't be timed to one part.
			const single = parts.length ? [] : await within(toshoFilmSubtitles(toshoNames), 8000, []);
			tosho = [...parts, ...single.filter((s) => !partTosho.has(s.url))];
		} else {
			tosho = await within(toshoFilmSubtitles(toshoNames), 10000, []);
		}
	}
	const nexusAnswer = nexusForDub ? await nexusForDub
		: tosho.some((s) => s.label === 'English') ? [] : await getNexus();

	// Kitsunekko (sources/kitsunekko.ts), only when nothing official was found: old shows' fan
	// subtitles, picture ones read into text (Jungle King Tar-chan's English is only that).
	let fromKitsunekko: Option[] = [];
	if (!tosho.length && !(Array.isArray(nexusAnswer) && nexusAnswer.length) && show && anime && season && episode) {
		const romaji = await fetchRomajiTitle(title).catch(() => null);
		const names = [...new Set([title, show.name, ...(romaji ? [romaji] : [])])];
		const overall = tmdb ? episodesBefore(show, tmdb.season) + tmdb.episode : episodesBefore(show, season) + episode;
		fromKitsunekko = await within(kitsunekkoSubtitles(names, reordered ? overall : episode, overall).catch(() => []), 10_000, []);
	}

	const [playerTracks, kept, hianimeOwnDub] = await Promise.all([playerTracksSoon, othersSoon, hianimeOwnDubSoon]);
	const metadataSlot = tmdb ?? (show && season && episode && show.seasons.some((s) => s.number === season && s.count >= episode)
		? { season, episode }
		: null);
	const imdbSlot = show && metadataSlot ? imdbEpisodeOf({ id: show.id, ...metadataSlot }) : null;
	const overall = show && metadataSlot && metadataSlot.season > 0
		? episodesBefore(show, metadataSlot.season) + metadataSlot.episode : null;
	const absolute = overall !== null && show && metadataSlot
		? [overall, malChainEpisodeOf(show.id, metadataSlot.season, overall)] : [];
	const matchesEpisode = ({ fileName }: Option) => {
		if (!show || !season || !episode || !metadataSlot || !imdbSlot || extra?.film) return true;
		return subtitleEpisodeMatches(fileName, [{ season, episode }, metadataSlot, imdbSlot], absolute,
			{ id: show.id, season: metadataSlot.season, arcs: show.seasons });
	};
	// Copies: the lists are kept between requests, and marking one `default` here mustn't carry
	// over to the next (the Japanese-audio pick showed as on for the dub).
	// Subtitles made for a recording from the cinema (CAM, TS, HDTS…, and c1nem4/SUNSCREEN's
	// pre-release rips) go last: they're timed to another version of the film. Venom 2's top one
	// was 22 s out for its first 20 minutes; the BluRay and WEB ones fit throughout.
	// (And screeners sent out before release: Deadpool 2's "HQ DVDScr" was second in its list.)
	const fromCinema = (s: Option) => isCinemaRecording(s.fileName);
	// Which part of a film told in parts a subtitle file names: "Ep.3", "Memories2", "Stink Bomb"...
	// A whole-film file (0) doesn't fit one part (Memories' segments are separate videos on the anime sites).
	const namedPart = (name: string): number => {
		const m = /\bS\d{1,2}E(\d{1,3})\b/i.exec(name) ?? /\b(?:Ep|Episode)\.?\s*0?(\d{1,3})\b/i.exec(name) ?? /\bMemories\s*[-_.]?\s*0?([1-9])(?!\d)/i.exec(name);
		if (m) return Number(m[1]);
		if (/memories/i.test(title)) {
			if (/magnetic[ ._-]*rose/i.test(name)) return 1;
			if (/stink[ ._-]*bomb/i.test(name)) return 2;
			if (/cannon[ ._-]*fod/i.test(name)) return 3;
		}
		return 0;
	};
	const otherFiles: Option[] = kept
		.filter(matchesEpisode)
		.filter((s) => filmPart <= 0 || namedPart(s.fileName) === filmPart)
		.map((s) => ({ ...s, default: undefined }))
		.sort((a, b) => Number(fromCinema(a)) - Number(fromCinema(b)));
	// A whole-film copy of a film told in parts (Memories on 7Movies): a file naming just one
	// part ("Ep.3 Cannon Fodder", "Memories1 - Magnetic Rose") is not the whole film, so leave
	// those out when whole-film files are there (they used to be picked first, showing the
	// third segment's lines over the start of the film).
	const wholeFilmOnly = type === 'movie' && filmPart <= 0 &&
		otherFiles.some((s) => !namedPart(s.fileName) && s.language === 'English');
	const others: Option[] = wholeFilmOnly ? otherFiles.filter((s) => !namedPart(s.fileName)) : otherFiles;

	const nexus = nexusAnswer === 'check' ? [] : nexusAnswer;
	const english = (label: string) => /^english/i.test(label);
	// Dub: the captions that follow the dub first. Japanese audio: the plain translation first.
	const rank = (label: string) => {
		const order = dub ? ['english cc', 'english', 'english signs'] : ['english', 'english cc', 'english signs'];
		const at = order.indexOf(label.toLowerCase());
		return at >= 0 ? at : english(label) ? 3 : 4;
	};

	const fromNexus: Option[] = [...nexus]
		.sort((a, b) => rank(a.label) - rank(b.label))
		.map((s, i) => ({
			id: `nexus-${i}-${s.src.split('/').pop()}`,
			url: s.src,
			lang: s.lang,
			language: english(s.label) ? 'English' : s.label,
			fileName: s.label,
			source: 'anime.nexus',
			dubTrack: s.label.toLowerCase() === 'english cc'
		}));

	const fromTosho: Option[] = [...tosho]
		.sort((a, b) => rank(a.label) - rank(b.label))
		.map((t, i) => ({
			id: `tosho-${i}-${t.url.split('/').pop()}`,
			url: t.url,
			lang: t.lang,
			language: 'English',
			fileName: t.label,
			source: 'AnimeTosho',
			// The revised translation of a film told in parts is the one the English dub follows.
			dubTrack: t.label === 'English CC' || (dub && partTosho.has(t.url))
		}));

	const fromPlayer: Option[] = playerTracks.map((t, i) => ({
		id: `${hianimeShare ? 'hianime' : 'aniwave'}-${i}`,
		url: t.file,
		lang: t.label.toLowerCase(),
		language: ANIWAVE_LANGUAGES[t.label.toUpperCase()] ?? t.label,
		fileName: `${hianimeShare ? 'HiAnime' : 'Aniwave'} ${t.label}`,
		source: hianimeShare ? 'HiAnime' : 'Aniwave',
		// Only HiAnime's own dub captions (not the sub's file served again, nor a signs-only track).
		dubTrack: Boolean(dub && hianimeShare?.kind === 'dub' && hianimeOwnDub)
	}));
	/** The revised translation of the part of a film told in parts: it goes first and on, on sub and dub. */
	const partBest = filmPart > 0 ? fromTosho.filter((s) => partTosho.has(s.url)) : [];

	// Only when nothing official was found by itself: passing anime.nexus's check (like a
	// sign-in) gets its subtitles, offered first since they're the best there is then.
	const askCheck: Option[] =
		nexusAnswer === 'check'
			? [{ id: 'nexus-check', url: '', lang: 'en', language: 'English', fileName: 'Get anime.nexus subtitles', source: 'anime.nexus', check: true }]
			: [];

	// English made for the Japanese release, by its name: "…S01E06.JAPANESE.WEBRip.NF.en[cc].srt" is
	// Netflix's English for the Japanese audio, timed to it. On Japanese audio it comes first (and
	// goes on by itself); on the dub it's never taken for the dub's captions.
	const madeForJapanese = (s: Option) => s.language === 'English' && /(^|[^a-z])(japanese|jpn)([^a-z]|$)/i.test(s.fileName);
	const japaneseRelease = anime && !dub ? others.filter(madeForJapanese) : [];

	// CC or SDH only describes the captions; it doesn't say which audio they follow. The ones
	// marked dubTrack do: HiAnime's own dub captions, a film part's revised translation, or a
	// named English CC track. They go first on the dub and the first turns on by itself.
	const officialCaptions = [...partBest, ...[...fromNexus, ...fromTosho, ...fromPlayer].filter((s) => s.dubTrack && !partBest.includes(s))];
	const markedCaptions = dub ? others.filter((s) =>
		s.language === 'English' && /\b(?:CC|SDH)\b/i.test(s.fileName) &&
		releaseHasEnglishDub(s.fileName) && !madeForJapanese(s)) : [];
	for (const s of markedCaptions) s.dubTrack = true;
	const rest = others.filter((s) => !markedCaptions.includes(s) && !japaneseRelease.includes(s));
	const otherPlayer = fromPlayer.filter((s) => !(dub && s.dubTrack));

	// On Japanese audio, captions made for the English dub ("English CC") and signs-only files
	// aren't the plain translation: they go after the full subtitles, and are never picked by
	// themselves (report #385–#389: "English CC" was the default over the Japanese audio).
	const isSigns = (s: Option) => /(^|[^a-z])(signs?|forced)([^a-z]|$)/i.test(s.fileName);
	const official = [...fromTosho, ...fromNexus].filter((s) => !partBest.includes(s));
	const officialPlain = official.filter((s) => !s.dubTrack);
	const officialFull = officialPlain.filter((s) => !isSigns(s));
	const officialSigns = officialPlain.filter(isSigns);
	const officialDub = official.filter((s) => s.dubTrack);
	// Aniwave's own subtitle server often doesn't answer, so its files go last.
	const list: Option[] = [...partBest, ...askCheck, ...japaneseRelease, ...(dub ? officialCaptions.filter((s) => !partBest.includes(s)) : []), ...markedCaptions,
		...officialFull, ...fromKitsunekko.filter(matchesEpisode), ...rest, ...(dub ? officialSigns : [...officialSigns, ...officialDub]), ...otherPlayer];

	// Anime in Japanese: subtitles on from the start, the best English there is. (The player
	// moves on to the next English one if this one won't download.)
	// Not over a picture that already has them (Aniwave's burned-in Japanese version; a "Sub" copy
	// whose subtitles are tracks in its playlist has a clean picture: aniwaveSubIsClean).
	const inFile: Option[] = await inFileSoon;
	// Already-answered in-file subtitles shouldn't wait on a cold YouTube Movies lookup.
	const youtubeMovieSubs = inFile.length ? [] : await youtubeMovieSubsFor();
	// Captions already made from this copy's own sound track (autoCaptions.ts): offered again
	// (under the copy, audio track and language they were made for) without being made twice.
	const captionLang = languageByCode(url.searchParams.get('captionLanguage'))?.code ?? language;
	const generated = autoCaptionOption(url.searchParams.get('captionCopy') ?? '', captionLang, url.searchParams.get('captionAudio') ?? '') as Option | null;
	if (inFile.length) {
		if (inFile.some((s) => s.default)) for (const s of list) delete s.default;
		const all = [...inFile, ...youtubeMovieSubs, ...list];
		return json(generated ? [...all, generated] : all);
	}

	const burnedIn = share?.kind === 'sub' && !(await aniwaveSubIsClean(share.id).catch(() => false));
	if (anime && dub && officialCaptions[0]) officialCaptions[0].default = true;
	if (anime && !dub && !burnedIn) {
		const usable = list.filter((s) => !s.check);
		const fullEnglish = usable.filter((s) => s.language === 'English' && !s.dubTrack && !isSigns(s));
		const pick =
			partBest[0] ??
			japaneseRelease[0] ??
			usable.find((s) => (s.source === 'anime.nexus' || s.source === 'AnimeTosho') && s.fileName === 'English' && !s.dubTrack) ??
			fullEnglish.find((s) => s.source !== 'Aniwave') ??
			fullEnglish[0];
		if (pick) pick.default = true;
	}

	const all = [...youtubeMovieSubs, ...list];
	return json(generated ? [...all, generated] : all);
};
