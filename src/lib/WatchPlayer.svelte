<script lang="ts">
	import Icon from '$lib/Icon.svelte';
	import SelectMenu from '$lib/SelectMenu.svelte';
	import { catalogDesktop, opensYouTube, videoFromShare, youtubePage } from '$lib/youtubeDevice';
	import { discordPlayback, type DiscordActivity } from '$lib/discordPresence.svelte';
	import { youtubeCaptionId, youtubeCaptionOptions } from '$lib/youtubeCaptionOptions';
	import { releaseParts } from '$lib/release';
	import MoreButton from '$lib/MoreButton.svelte';
	import { fitOnScreen, fixedMenu } from '$lib/fitOnScreen';
	import { page } from '$app/state';
	import { afterNavigate, beforeNavigate, goto, invalidateAll, replaceState } from '$app/navigation';
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import Hls from 'hls.js';
	import { addReportContext, sendProblemReport } from '$lib/problemReport';
	import { fetchAheadLoader, fetchLandings, fetchNextStart, keepPlaylist, keptPlaylistLoader, recentPieces, stopFetchingAhead, waitingForRelayPiece } from '$lib/fetchAhead';
	import { keptVideo } from '$lib/phoneKeep.svelte';
import { lockWatchLandscape, unlockWatchOrientation } from '$lib/phoneApp';
	import BackBar from '$lib/BackBar.svelte';
	import { initialsOf, letterColor } from '$lib/avatarColor';
	import { p, pRandom } from '$lib/altText';
	import { nativeCopy, automaticEpisodeBudget, episodeChecks, matchesEpisodeCheck, episodeFailure, mayDownload, mergeLateEpisodes, ordinaryCopies, resolveCopies } from '$lib/sourceFallback';
	import { SvelteMap } from 'svelte/reactivity';
	import { animeInEnglish, bothLanguages, bytesOf, canPlayHevc, changedMovieCut, cutOf, movieCopyLabel, movieWarning, sameMovieCut, savedMovieCut, showsCuts, hasImaxLabel, inCatalogsWindow, isCinemaRecording, isFourK, isHdr, isHevcName, isImaxCopy, matchesAudio, movieCopyKey as copyKey, pickFile, playableHere } from '$lib/watch';
	import { streamInfoText } from '$lib/streamInfo';
	import { audioWanted, bestCopy, inWantedAudio, isSharpest, ownLanguage, siteOf, speaks, toMeasure, WEAK_MBPS, type Choosing, type LastCopy } from '$lib/copyChoice';
	import { cappedStartLevel, chooseStartLevel, clearAudioLevel, isDolbyAudioLevel, isHevcLevel, levelBelow as hlsLevelBelow, menuLevels, otherAudioLevel, playableLevelIndices, type LevelChoice } from '$lib/hlsStart';
	import { isTv, tvPlayer } from '$lib/tv';
	import { playerPrefs } from '$lib/playerPrefs';
	import { askOnce, A_WHILE } from '$lib/askOnce';
	import { SLEEP_MINUTES, setSleep, sleepingPlayer, sleepSoon, sleepTimer } from '$lib/sleepTimer.svelte';
	import { together, attachTogether, inCompany, nowPlaying, holdRoom, playerClosed, playsElsewhere, roomPaused, stepAside, type Playing, type RoomPlayer } from '$lib/watchTogether.svelte';
	import { matchTvFrameRate } from '$lib/tvFrameRate';
	import { tvPlaybackFacts } from '$lib/tvPlayback';
	import { StyledSubs, isStyledLine, onlyStyledLines } from '$lib/styledSubs';
	import { splitSigns } from '$lib/subtitleSigns';
	import { padActive, padPressedAt } from '$lib/gamepad';
	import { airsText } from '$lib/airs';
	import { extrasAfter, filmsBeside } from '$lib/inlineExtras';
	import { isUnnamed } from '$lib/seasonEpisodes';
	import type { Film } from '$lib/episodeList.svelte';
	import { isAfter } from '$lib/progress';
	import { qualityName } from '$lib/qualityName';
	import { isCredit, keptLines, srtBlocks } from '$lib/subtitleAds';
	import { PreviewStrip, keepPictures, keptPictures, askComputerForPictures, type StripVideo } from '$lib/previewStrip';
	import { SubtitleSync, type SpeechKey } from '$lib/subtitleSync';
	import { readSoundTrack, soundBetween, soundGivesWayTo, type SoundTrack } from '$lib/soundTrack';
	import { lyricCoverage, lyricCoverageRanks, savedSubtitleTiming, spoken, subtitleClockRate } from '$lib/subtitleAlign';
	import { subtitleText } from '$lib/subtitleText';
	import { MAX_VOLUME, createPlayerGain } from '$lib/playerGain';
	import { showNativeCaptions } from '$lib/nativeCaptions';
	import { bufferedThrough, promoteBufferedVideo } from '$lib/qualityPromotion';
	import { findAndKeepSkips, skipKeyOf, type Found } from '$lib/skipFinder';
	import { DownloadedSound } from '$lib/downloadedSound';
	import { withCreditRoll, withFound, closingCredits } from '$lib/skipMerge';
	import { rollPicture, rollStart, ROLL_LONGEST } from '$lib/creditRoll';
	import { ratePrompt } from '$lib/rateLater.svelte';
	import { keptPlayer, mediaOf, showKept } from '$lib/keptPlayer.svelte';
	import { canSignInHere, signInOutcome } from '$lib/signInWindow';
	import LiveStar from '$lib/LiveStar.svelte';
	import { EARLY_MS, bestChannel, channelsBestFirst, goesBy, offersLiveCaptions, whenText, type LiveGame } from '$lib/live';
	import { languageCodeOf, languageFromLabel, languageNameOf } from '$lib/i18n/languages';
	import type { Attachment } from 'svelte/attachments';
	import { plainSubText, safeSubHtml, toSrt, withoutCodes } from '$lib/subtitleFormats';
	import { cuesFromWords, wordsFromTokens } from '$lib/autoCaptionCues';
	import { fragmentFlags } from '$lib/subtitleFragments';
	import { storyDuringCues, storyAfterCues } from '$lib/skipStory';
	import { Copier, copyText } from '$lib/copyText.svelte';

	const pm = $derived(page.data.altMode);

	/**
	 * The address the player was opened with. Read once: the player can stay loaded, hidden, while
	 * another page is open (src/lib/keptPlayer.svelte.ts), and then page.url is that page's.
	 */
	const startParams = new URLSearchParams(untrack(() => keptPlayer.current?.search) ?? page.url.search);
	const playbackProfile = untrack(() => page.data.playbackProfile);
	const progressEndpoint = `/api/watch/progress?profile=${playbackProfile}`;
	/** Kept loaded, out of sight, while another page is open: paused, and deaf to the keyboard. */
	let { away = false }: { away?: boolean } = $props();

	/*
	 * The computer's mini player (electron/miniPlayer.cjs) is this page in a small window of its
	 * own (`mini=1`), started on the copy the big player had (`fid`). The big one waits, paused and
	 * saving nothing (`inMini`), and carries on where the mini player got to (`backFromMini`).
	 *
	 * Neither one loads in front of you. The mini window opens hidden (`handoff=1`) and gets its
	 * video ready, paused, while the big one plays on; it's shown once ready, at the very spot the
	 * big one got to (`catalogMiniGo`). The way back is the same: the big one gets that spot ready
	 * while the mini one plays on (`catalogPrepareBack`). Owner: closing and reloading was clunky.
	 */
	const miniMode = startParams.get('mini') === '1';
	/** Opened hidden, waiting for the big player to hand over (see above). */
	const openedHidden = miniMode && startParams.get('handoff') === '1';
	let miniWaiting = $state(openedHidden);
	/**
	 * Where the other player was, to the tenth of a second (`place`): the mini player starts right
	 * there, even in the end credits, where a saved place would start a film over. The big player
	 * too, when it's opened again on the mini player's video (another copy, or Back to Catalog from
	 * another page): Sing went back to its start from the credits that way (owner, 2026-12-03).
	 */
	let miniStartAt: number | null = Number(startParams.get('place')) > 0 ? Number(startParams.get('place')) : null;
	/** The big player's last picture, shown in the mini player until its video plays. */
	const MINI_STILL = 'catalog:miniStill';
	let miniStill = $state('');

	/**
	 * Live TV (/watch?live=<channel>&name=…&game=…, src/lib/live.ts): a channel plays in this same
	 * player, so it looks and works like everything else. Nothing is saved or looked up for it
	 * (its place, subtitles, skips, cast, auto-timing). The bar shows LIVE, or how far behind and
	 * "Go live"; the sources menu lists the game's other channels; captions the channel carries
	 * (CEA-608, which most American channels have) can be turned on in the subtitles menu.
	 */
	const liveRaw = startParams.get('live') ?? '';
	const livePluto = liveRaw.startsWith('pluto:') ? liveRaw : '';
	const liveMode = Number(liveRaw) > 0 || Boolean(livePluto);
	/** A finished game's card whose replay wasn't found: don't play whatever the channel shows now. */
	let liveEnded = $state(liveMode && startParams.get('ended') === '1');
	/**
	 * A replay of a past game (/watch?replay=<id>&name=…, sources/replays.ts; an official channel's is
	 * "channel:<its YouTube video>"): played here too, with seeking, like a film. Its place is kept under
	 * its name, and nothing is looked up for it. The sources menu lists its versions (its site's servers).
	 */
	const replayMode = Boolean(startParams.get('replay'));
	/** A phone, a tablet or a browser: a YouTube copy opens in YouTube itself there. */
	const inYouTube = typeof navigator !== 'undefined' && opensYouTube(navigator.userAgent);
	const desktopClient = typeof navigator !== 'undefined' && catalogDesktop(navigator.userAgent);
	const needsHandoff = (f: FileOption) => !nativeCopy(f) || Boolean(videoFromShare(f.shareKey) && !desktopClient);
	/**
	 * A download (/watch?download=<id>, src/lib/server/downloads.ts): its file on this computer,
	 * played with the subtitles saved with it. Like live and replays, nothing is looked up for it
	 * (it plays with no internet), but its place is kept, in Continue Watching too.
	 */
	const downloadMode = Boolean(startParams.get('download'));
	let downloaded = $state<{ id: number; kind: string; title: string; year: string; shareKey?: string | null; season: number; episode: number; poster: string | null; place: number; duration: number } | null>(null);
	/** Live, a replay or a download: Catalog's player without the library's parts. */
	const sportsMode = liveMode || replayMode || downloadMode;
	let replayVersions = $state<string[]>([]);
	let replayVersion = $state(0);
	/** The replay's picture (the site's), kept with its place for Continue Watching. */
	let replayPoster = '';
	let liveNow = $state({ id: Number(startParams.get('live')) || 0, name: startParams.get('name') ?? '' });
	let liveGame = $state<LiveGame | null>(null);
	let liveSaved = $state(false);
	/**
	 * A game opened before it's on (from the schedule, hours ahead): its start time and a countdown
	 * show instead of whatever the channel has on before it, with Watch the channel now and Save.
	 * It starts by itself once on (EARLY_MS before its time). Null once playing.
	 */
	let liveWaitFor = $state<number | null>(null);
	let liveClock = $state(Date.now());
	let liveWaitButton = $state<HTMLButtonElement | null>(null);
	$effect(() => {
		const start = liveWaitFor;
		if (start === null) return;
		const timer = setInterval(() => {
			liveClock = Date.now();
			if (start - EARLY_MS <= liveClock) watchLiveNow();
		}, 5_000);
		return () => clearInterval(timer);
	});
	// On a TV the highlight starts on Watch now, so OK does something.
	$effect(() => {
		if (tvMode && liveWaitButton) liveWaitButton.focus({ preventScroll: true });
	});
	async function watchLiveNow() {
		const waited = liveWaitFor !== null;
		liveWaitFor = null;
		// Waited for since it was on the schedule as upcoming: its channels asked again first. Which
		// channels carry a game is often only known near its start, so the one picked hours ahead
		// said "isn't on" once the game came on (a college basketball game, 2026-11-29).
		if (waited && liveGame) {
			const fresh = await fetch(`/api/live/game?id=${encodeURIComponent(liveGame.id)}`)
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null);
			if (fresh?.game?.channels?.length) {
				liveGame = fresh.game;
				const best = bestChannel(fresh.game);
				if (best && best.id !== liveNow.id && !fresh.game.channels.some((c: { id: number }) => c.id === liveNow.id)) {
					switchLiveChannel(best);
					return;
				}
			}
		}
		startLive();
	}
	/** The game's channels already tried this visit (one that wouldn't play moves on to the next). */
	const liveTried = new Set<number>();
	/** "Starts at 7:00 PM" / "Starts tomorrow 1:30 PM" / "Starts Wed 8:00 PM". */
	function startsText(start: number, now: number): string {
		const when = whenText({ sport: liveGame?.sport ?? 'other', start }, now);
		return /^\d/.test(when) ? `Starts at ${when}` : `Starts ${when.replace(/^Tomorrow/, 'tomorrow')}`;
	}
	/** "in 5 h 40 min" / "in 25 min". */
	function untilText(start: number, now: number): string {
		const minutes = Math.max(1, Math.round((start - now) / 60_000));
		const hours = Math.floor(minutes / 60);
		return hours ? `in ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `in ${minutes} min`;
	}
	/** The channel carries captions (found as it plays), and the ones heard so far. */
	let liveCaptions = $state(false);
	let liveCues: { start: number; end: number; text: string; top: boolean; auto?: boolean }[] = [];
	/**
	 * Live captions are typed by a person as the commentators talk, so they come a few seconds
	 * late, by however long that takes (measured on a CBS game: anywhere from on time to 8 s, about
	 * 2 s typically). Auto-timing can't follow that (tried, 2026-10-25: non-stop commentary and
	 * captions that stay up as they roll leave nothing to line up), so the delay set by hand for
	 * them is kept on this device for the next game.
	 */
	const LIVE_CAPTION_DELAY = 'catalog:liveCaptionDelay';
	/** The delay last set for the channel's own captions on this device (not the generated ones'). */
	function savedLiveCaptionDelay(): number {
		try {
			return Number(localStorage.getItem(LIVE_CAPTION_DELAY)) || 0;
		} catch {
			return 0;
		}
	}
	$effect(() => {
		const delay = subtitleDelay;
		if (!sportsMode || !liveCaptions || liveAutoOn) return;
		try {
			localStorage.setItem(LIVE_CAPTION_DELAY, String(delay));
		} catch {}
	});
	/*
	 * Live captions timed by their words (src/lib/liveCaptionTiming.ts): the computer hears the
	 * commentary (/caption-timer) and says how late the captions are, roughly within seconds of the
	 * channel opening and firmer as it hears more; asked every 3 s and put on as the delay, while the
	 * captions are on (hearing is work for the computer; a channel's last delay is kept). A delay
	 * changed by hand during the game wins; Reset hands it back. Live TV only (the owner's call: other
	 * auto-timing stays as it is until this has proved itself).
	 */
	let liveDelayByHand = false;
	let liveAutoDelay: number | null = null;
	/** "Timing captions to the commentary…" until the delay rests on enough of it (or a minute). */
	let timingLive = $state(false);
	$effect(() => {
		const delay = subtitleDelay;
		if (liveMode && liveAutoDelay !== null && delay !== liveAutoDelay) {
			liveDelayByHand = true;
			timingLive = false;
		}
	});
	$effect(() => {
		const channel = liveNow.id;
		// (Pluto's channels have no number: they aren't heard.)
		if (!liveMode || !liveCaptions || !subtitlesOn || !channel || liveAutoOn) return;
		const started = Date.now();
		const ask = () => {
			fetch(`/api/live/caption-delay?ch=${channel}`)
				.then((r) => (r.ok ? (r.json() as Promise<{ delay: number | null; matches: number }>) : null))
				.then((answer) => {
					if (!answer || liveNow.id !== channel || liveDelayByHand) return;
					timingLive = answer.matches < 15 && Date.now() - started < 60_000;
					if (answer.delay === null) return;
					const delay = Math.round(answer.delay * 10) / 10;
					liveAutoDelay = delay;
					if (subtitleDelay !== delay) subtitleDelay = delay;
				})
				.catch(() => {});
		};
		ask();
		const timer = setInterval(ask, 3000);
		return () => clearInterval(timer);
	});
	/** Seconds behind live. */
	let liveBehind = $state(0);
	let liveNoted = false;
	let liveRestarts = 0;
	/** Opened from another of Catalog's pages (so Back can return there), not straight from a link. */
	let cameFromApp = false;
	afterNavigate(({ from }) => {
		if (from) cameFromApp = true;
	});
	let requestedCut = Number(startParams.get('cut_fid'));
	let startFid: number | null = Number(startParams.get('fid')) || null;
	let inMini = $state(false);
	/** In Catalog's own window on the computer (not a phone's or a TV's browser). */
	const inDesktopApp = typeof navigator !== 'undefined' && /Electron\//.test(navigator.userAgent);

	interface Result {
		id: number;
		type: 'movie' | 'tv';
		title: string;
		posterUrl: string;
		info: string;
		/** Results found only on Showbox's search page have no id yet (it's looked up on picking). */
		slug?: string;
	}

	interface FileOption {
		fid: number;
		quality: string;
		name: string;
		size: string;
		/** Where it comes from when it isn't Showbox ("Aniwave"). */
		source?: string;
		/** What another source's file plays from. */
		shareKey?: string;
		/** "Japanese" or "English", when the source says. */
		audio?: string;
		unverifiedAudio?: boolean;
		pendingLink?: boolean;
		/** The language of a copy that isn't a dub, when the source says: only for the list's headings. */
		language?: string;
		/** Subtitles are part of the picture. */
		burnedIn?: boolean;
		/** HEVC video: left out where it can't be played. */
		hevc?: boolean;
		/** One part of a film told in parts (Memories' 1..3 on the anime sites); absent for a whole-film copy. */
		part?: number;
	}

	/**
	 * A streaming playlist rather than a whole file. Everything through Catalog's relay is one —
	 * 7Movies' H.264 copy has no ".m3u8" in its address.
	 */
	/*
	 * The computer's own player (Catalog's window, not a TV or a phone): its Showbox copy is
	 * downloaded onto the computer as it's watched (streamLink.ts), as 7Movies and Movy are. A TV or
	 * phone plays Showbox straight from Febbox, so the house Wi-Fi doesn't carry it twice.
	 */
	const aheadHere = () => inCatalogsWindow() && !isTv();
	function streamContext(at = 0) {
		const params = new URLSearchParams();
		if (aheadHere()) params.set('ahead', '1');
		if (at > 0) params.set('at', String(Math.floor(at)));
		for (const [name, value] of Object.entries(playerReportMedia())) {
			if (value !== undefined) params.set(name, String(value));
		}
		return params.size ? `&${params}` : '';
	}

	function playerReportMedia() {
		return {
			title: lastResolveArgs?.title ?? (videoTitle || startParams.get('title') || undefined),
			year: lastResolveArgs?.year || startParams.get('year') || undefined,
			season: activeEpisode?.season,
			episode: activeEpisode?.episode
		};
	}
	const isDashStream = (url: string) => /[?&]dash=1(?:&|$)/.test(url);
	const isPlaylist = (url: string) =>
		!isDashStream(url) &&
		(url.includes('.m3u8') ||
			(url.startsWith('/api/watch/relay') && !url.includes('&direct=1')) ||
			url.startsWith('/api/live/playlist'));

	/** Where a file plays from: its own source, or the episode's Showbox share. */
	const shareOf = (f: FileOption | null | undefined) => f?.shareKey || shareKey;

	/** Another source's English dub (Aniwave's "Dub"). */
	const isDub = (f: { audio?: string }) => f.audio === 'English';
	/** Catalog's language (Settings → Language) as copies name it ("Spanish"), '' for English: its dubs come before the rest. */
	let profileAudio = $state('');
	/** This profile's subtitle language ("Hindi"; Settings → Language), and whether they turn on by themselves when the audio isn't it. */
	let profileSubtitle = $state('English');
	let subtitlesWhenForeign = $state(false);
	let subtitlesEnglishToo = $state(true);
	/** A copy in the profile's dub language: labelled so ("Movy · Hindi"), or its file name says so ("…HINDI.Dual.Audio…"). */
	const isLanguageDub = (f: { audio?: string; name?: string }) => matchesAudio(f, profileAudio);

	/**
	 * The language picked for this show, by this profile (/api/watch/show-audio, asked as the title opens): it starts
	 * in it until another is picked. One choice for every anime put Dungeon Meshi E10 on the dub picked for Re:Zero
	 * (2026-10-30).
	 */
	let showAudio = $state('');
	function keepShowAudio(language: string) {
		const title = lastResolveArgs?.title;
		if (!title || !language || showAudio === language) return;
		showAudio = language;
		fetch('/api/watch/show-audio', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title, audio: language })
		}).catch(() => {});
	}
	/** Picked by hand, as a copy or a sound track: the show's from now on, and for an anime the next one's too. */
	function pickedLanguage(language: string) {
		keepShowAudio(language);
		if (isAnime && (language === 'Japanese' || language === 'English')) playerPrefs.animeAudio = language;
	}

	/** Known yet whether this is an anime, and its own language (/api/watch/is-anime). Until then, copies called "Japanese" say so. */
	const titleKnown = () => isAnime || originalLanguage !== '';
	const animeHere = () => isAnime || (!originalLanguage && currentFiles.some((f) => f.audio === 'Japanese'));
	const ownAudio = () => ownLanguage(originalLanguage, animeHere());
	/** The languages this title is wanted in, best first (copyChoice.ts). */
	const wantedAudio = () =>
		audioWanted({ picked: showAudio || keptSource()?.audio, catalog: profileAudio, original: ownAudio(), anime: animeHere(), dub: animeInEnglish() });
	/** Whether a copy has sound in this language; the best wanted one it has ('' for none of them); and the copies in the best one there are any in. */
	const hasSound = (f: FileOption, language: string) => speaks(f, language, ownAudio(), copyAudio);
	const soundOf = (f: FileOption) => wantedAudio().find((language) => hasSound(f, language)) ?? '';
	const inOurLanguage = (files: FileOption[]) => inWantedAudio(files, wantedAudio(), ownAudio(), copyAudio).files;

	/** One of Movy's servers' copies: which server ("Oakland"). */
	const movyServer = (file?: FileOption | null) => file?.shareKey?.match(/^movy:.*:@([a-z]+)$/)?.[1]?.replace(/^./, (letter) => letter.toUpperCase());
	const sourceLabel = (file?: FileOption | null) => movyServer(file) ? `Movy · ${movyServer(file)}` : file?.shareKey?.startsWith('channel:') && file.source && !file.source.startsWith('YouTube · ') && file.source !== 'YouTube (free)' ? `YouTube · ${file.source}` : file?.source ?? 'Showbox';

	function qualityRank(q?: string): number {
		if (!q) return 0;
		const s = q.toLowerCase();
		if (s.includes('2160') || s.includes('4k') || s.includes('uhd')) return 2160;
		const m = /(\d{3,4})p/.exec(s);
		if (m) return Number(m[1]);
		if (s.includes('hd')) return 720;
		return 0;
	}

	function sizeRank(size?: string): number {
		if (!size) return 0;
		const m = /([\d.]+)\s*(tb|gb|mb|kb)/i.exec(size);
		if (!m) return 0;
		const n = Number(m[1]);
		if (!Number.isFinite(n)) return 0;
		const u = m[2].toLowerCase();
		return u === 'tb' ? n * 1e12 : u === 'gb' ? n * 1e9 : u === 'mb' ? n * 1e6 : n * 1e3;
	}

	function fileGroupOf(f: FileOption): { key: string; label: string; order: number } {
		// One key per language: explicit audio and the original-language fallback must share
		// a bucket (two "Japanese audio" sections on Frieren, owner 2026-12-16). English comes
		// before the other languages so a big original-language group doesn't bury the dub.
		if (f.audio === 'English') return { key: 'lang:English', label: 'English dub', order: 2 };
		if (f.audio) return { key: `lang:${f.audio}`, label: `${f.audio} audio`, order: 3 };
		const sound = soundLabel(f);
		if (sound) return { key: 'dual', label: 'Dual / multi audio', order: 0 };
		// A source that names only itself ("7Movies", "Movy") still has the show's original sound
		// on anime: grouping those under "Other sources" just because their playlist doesn't tag
		// the single track was unhelpful (Frieren, owner 2026-12-16). Explicit audio, a learned
		// multi-track copy and copy-audio all win over this fallback.
		const language = f.language ?? copyAudio[copyKey(f)]?.[0] ?? (isAnime && originalLanguage ? languageName(originalLanguage, '') : '');
		if (language) return { key: `lang:${language}`, label: isAnime && language === 'English' ? 'English dub' : `${language} audio`, order: language === 'English' ? 2 : 3 };
		// A source that doesn't say is in English nearly every time (owner, 2026-12-13), except for anime,
		// where the same sites have either sound.
		return isAnime ? { key: 'default', label: 'Other sources', order: 4 } : { key: 'lang:English', label: 'English audio', order: 2 };
	}

	/** Qualities from different sources say "1080P" or "1080p"; show them all as "1080p". */
	const qualityText = (q?: string) => (q || 'HD').replace(/^(\d+)\s*P$/i, '$1p');

	/** "Part 2" for a part of a film told in parts (Memories on the anime sites), else ''. */
	const partPrefix = (f: FileOption) => (f.part ? `Part ${f.part}` : '');
	function fileRowLabel(f: FileOption, grouped: boolean): string {
		if (grouped && f.audio) {
			const parts = [partPrefix(f), qualityText(f.quality)].filter(Boolean);
			if (f.burnedIn) parts.push('burned-in subs');
			if (f.size) parts.push(f.size);
			return parts.join(' · ');
		}
		return fileLabel(f) || f.name;
	}

	const groupedFiles = $derived.by(() => {
		const buckets = new Map<string, { key: string; label: string; order: number; files: FileOption[] }>();
		for (const f of listedFiles) {
			const g = fileGroupOf(f);
			let bucket = buckets.get(g.key);
			if (!bucket) {
				bucket = { ...g, files: [] };
				buckets.set(g.key, bucket);
			}
			bucket.files.push(f);
		}
		const out = [...buckets.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
		for (const g of out) {
			g.files.sort((a, b) => {
				const qa = qualityRank(a.quality);
				const qb = qualityRank(b.quality);
				if (qa !== qb) return qb - qa;
				const pa = a.part ?? 0;
				const pb = b.part ?? 0;
				if (pa !== pb) return pa - pb;
				const ma = knownMbps(a);
				const mb = knownMbps(b);
				if (ma !== mb) return mb - ma;
				const sa = sizeRank(a.size);
				const sb = sizeRank(b.size);
				if (sa !== sb) return sb - sa;
				return sourceLabel(a).localeCompare(sourceLabel(b));
			});
		}
		return out;
	});

	/** "1080p · 2.1 GB", or for another source's file "Japanese audio" / "English dub"; "Part 2 · …" for a film in parts. */
	function fileLabel(f: FileOption): string {
		const base = (() => {
			if (f.audio === 'English') return 'English dub';
			if (f.audio) return f.burnedIn ? `${f.audio} audio · burned-in subs` : `${f.audio} audio`;
			const sound = soundLabel(f);
			const quality = qualityText(f.quality);
			const plain = f.hevc ? `${quality} · HEVC` : f.size ? `${quality} · ${f.size}` : quality;
			return sound ? `${plain} · ${sound}` : plain;
		})();
		return [partPrefix(f), base].filter(Boolean).join(' · ');
	}

	/*
	 * Copies with more than one language of sound (Re:Zero's Japanese + English dub) say so in the
	 * Files menu. What a copy really has is learned the first time it plays (its playlist lists the
	 * sound tracks) and kept in the library per copy (/api/watch/copy-audio), so every screen sees
	 * it after; before that, a name saying "dual" or "multi" shows as "Dual audio".
	 */
	let copyAudio = $state<Record<string, string[]>>({});
	/** A sound track's language, by its code or its name ("jpn", "Japanese 5.1"); '' when neither says. */
	const spokenIn = (track?: { lang?: string; name?: string }) => languageNameOf(track?.lang) || languageNameOf(track?.name);
	const languageName = (code: string, name: string) => spokenIn({ lang: code, name }) || name || code || 'Unknown';
	function soundLabel(f: FileOption): string {
		const known = copyAudio[copyKey(f)];
		if (known) {
			if (known.length < 2) return '';
			return known.length === 2 ? `${known[0]} + ${known[1]}` : `${known.length} languages`;
		}
		return bothLanguages(f) ? 'Dual audio' : '';
	}
	/** What the library keeps about these copies, asked once each: how sharp each is, and the languages of its sound. */
	const askedAbout = new Set<string>();
	let keptAnswers: Promise<unknown> = Promise.resolve();
	function askKept(files: FileOption[]): Promise<unknown> {
		const keys = files.map(copyKey).filter((k) => !askedAbout.has(k));
		if (!keys.length) return keptAnswers;
		for (const k of keys) askedAbout.add(k);
		const ask = (what: string) =>
			fetch(`/api/watch/${what}?keys=${encodeURIComponent(keys.join(','))}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
		keptAnswers = Promise.all([
			keptAnswers,
			ask('sharpness').then(mergeSharpness),
			ask('copy-audio').then((found: Record<string, string[]>) => void (copyAudio = { ...found, ...copyAudio }))
		]);
		return keptAnswers;
	}
	$effect(() => void askKept(currentFiles));
	/** The sound tracks a copy's playlist listed: kept for its Files menu entry, and to pick it by the next time. One alone counts when it says its language. */
	function noteCopyAudio(f: FileOption | null, tracks: { lang?: string; name?: string }[]) {
		if (!f || f.audio || liveMode || replayMode) return;
		const languages = [...new Set(tracks.length < 2 ? tracks.map(spokenIn).filter(Boolean) : tracks.map((t) => languageName(t.lang ?? '', t.name ?? '')))];
		const key = copyKey(f);
		const before = copyAudio[key];
		if (before && before.join('|') === languages.join('|')) return;
		copyAudio = { ...copyAudio, [key]: languages };
		fetch('/api/watch/copy-audio', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ key, languages })
		}).catch(() => {});
	}

	/*
	 * Some Showbox files only come in 360p (Madagascar's and Witch Hat Atelier's "1080p" files
	 * came as one 640×360 level, on Showbox's own site too) while others play in full — Febbox
	 * decides per file. Such a file is remembered for a day, so it isn't picked first again
	 * where another source has a better copy (7Movies' H.264 is 1080p).
	 */
	const LOW_ONLY = 'catalog:lowOnly:';
	// Once: on 2026-10-22 Febbox's daily limit made every file look 360p-only, and they were all
	// noted as such (see FEBBOX_OUT). Those notes go.
	try {
		if (!localStorage.getItem('catalog:lowOnlyCleared')) {
			for (const key of Object.keys(localStorage)) if (key.startsWith(LOW_ONLY)) localStorage.removeItem(key);
			localStorage.setItem('catalog:lowOnlyCleared', '1');
		}
	} catch {}
	function lowOnly(fid: number): boolean {
		try {
			return Date.now() - Number(localStorage.getItem(LOW_ONLY + fid) || 0) < 24 * 60 * 60 * 1000;
		} catch {
			return false;
		}
	}

	/*
	 * 4K files played for their 1080p (pickFile). One whose playlist turned out to have no 1080p
	 * isn't picked that way again (kept a week); the best plain 1080p file plays instead.
	 */
	const NO_1080 = 'catalog:no1080:';
	const no1080Seen = new Set<number>();
	function fourKOk(file: FileOption): boolean {
		if (no1080Seen.has(file.fid)) return false;
		try {
			return Date.now() - Number(localStorage.getItem(NO_1080 + file.fid) || 0) > 7 * 24 * 60 * 60 * 1000;
		} catch {
			return true;
		}
	}

	/** Playing a 4K Showbox file because 1080p was wanted (not because the 4K copy was picked by hand). */
	const fourKStandIn = (file: FileOption | null) => !!file && !file.source && isFourK(file) && preferredQuality === '1080p';

	/**
	 * True when someone picked a Resolution row by hand: don't auto-lower under them.
	 * (No navigator.connection.downlink gate on auto-starting 4K HEVC: Electron reports ~1.55 Mbps
	 * on a fast line, which left Doomsday on its low-quality 1080p H.264 level. guardHevcStart and
	 * noteSlowStop lower it if the line really can't keep up.)
	 */
	let levelPickedByHand = false;

	/**
	 * A 4K HEVC start that hasn't begun playing by the time this fires gets switched to the
	 * best H.264 level instead of leaving the loading spinner up forever (Doomsday on a line
	 * that can't carry the 9 Mbps 4K segments in time).
	 */
	let hevcStartTimer: ReturnType<typeof setTimeout> | undefined;
	function clearHevcStartGuard() {
		if (hevcStartTimer) {
			clearTimeout(hevcStartTimer);
			hevcStartTimer = undefined;
		}
	}
	function guardHevcStart(hls: Hls, chosen: number) {
		clearHevcStartGuard();
		if (!isHevcLevel(hls.levels[chosen])) return;
		hevcStartTimer = setTimeout(() => {
			hevcStartTimer = undefined;
			if (hlsInstance !== hls || !videoEl || videoEl.currentTime >= 0.2 || userPaused) return;
			const h264 = playableLevels.filter((i) => !isHevcLevel(hls.levels[i]));
			if (!h264.length) return;
			const safe = clearAudioLevel(hls.levels, h264, chooseStartLevel(hls.levels, h264, preferredQuality === '4K' ? '1080p' : preferredQuality));
			if (safe === chosen || !playableLevels.includes(safe)) return;
			notePlayerEvent(`4K HEVC level ${chosen} did not start; switching to level ${safe}`);
			hls.loadLevel = safe;
			setHlsLevel(safe);
			showQualityToast('Switching quality…', 3000);
		}, 18_000);
	}

	/** A 1080p level: 1920 wide or 1080 tall (wide films are 1920×800, IMAX ones 2050×1080), not 4K. */
	const is1080Level = (l: { width?: number; height?: number }) =>
		((l.width ?? 0) >= 1800 || (l.height ?? 0) >= 1000) && (l.width ?? 0) < 3200 && (l.height ?? 0) < 1500;

	/**
	 * A 4K stand-in with no 1080p level: noted, and the best plain 1080p file plays instead (true
	 * then: the rest of the start-up is skipped). Not when every level is 480p or less: that's
	 * Febbox holding the file back (showboxHeldBack), not the file.
	 */
	function leaveFourK(heights: number[]): boolean {
		const file = activeFile;
		if (!file || Math.max(0, ...heights) <= 480) return false;
		no1080Seen.add(file.fid);
		try { localStorage.setItem(NO_1080 + file.fid, String(Date.now())); } catch {}
		const plain = pickFile(
			currentFiles.filter((f) => !f.source && f.fid !== file.fid && fourKOk(f) && !knownForeign(f) &&
				// Never swap a proper copy for a cinema recording (Dune: Part Three, report #341).
				(isCinemaRecording(file.name) || !isCinemaRecording(f.name)) && canReplaceCut(file, f)),
			'1080p', wantedAudio()[0], () => false
		);
		appendDebug(`${isFourK(file) ? '4K' : '"1080p"'} file has no 1080p${plain?.quality === '1080p' ? ': another 1080p file' : ''}`);
		if (!plain || plain.quality !== '1080p') return false;
		setTimeout(() => changeToFile(plain, 'planned'), 0);
		return true;
	}

	/*
	 * A copy with sound in none of the languages wanted: another copy plays instead. Digger's only Showbox copies
	 * were cinema recordings dubbed in Russian, Ukrainian, Kazakh and Uzbek; "MULTi" in the name even put one first
	 * (a friend, 2026-11-16). The same for an anime's file with only the dub in it, for someone watching in Japanese.
	 * Only copies whose every track says its language (noteCopyAudio): an unlabelled one may be fine.
	 */
	const knownForeign = (f: FileOption) => titleKnown() && !soundOf(f);
	function leaveForeignOnly(): boolean {
		const file = activeFile;
		const heard = file ? copyAudio[copyKey(file)] : undefined;
		if (!file || file.audio || !heard?.length || handPickedSwitch === episodeSwitch || liveMode || replayMode || !knownForeign(file)) return false;
		foreignHeard = heard.join(', ');
		appendDebug(`only in ${foreignHeard}; wanted ${wantedAudio()[0] || 'another language'}`);
		return moveToLanguage();
	}

	/** The languages the last such copy had ("Russian"), and the copies tried instead for this title. */
	let foreignHeard = '';
	const triedForLanguage = new Set<string>();

	/**
	 * The next copy to try in place of one only in other languages; when none is left (or each one
	 * tried had nothing), says so and the copy playing carries on. Tried in turn: a copy that has
	 * nothing comes back here from changeToFile.
	 */
	function moveToLanguage(): boolean {
		const others = currentFiles.filter((f) => f !== activeFile && !knownEmpty(f) && !knownForeign(f) && !triedForLanguage.has(copyKey(f)));
		// A 4K Showbox file is only a stand-in for 1080p when there's no 1080p copy at all: don't
		// leave a playing copy for one (often HDR) while a plain copy is listed (report #352).
		const plain = preferredQuality === '1080p' ? others.filter((f) => f.source || !isFourK(f)) : others;
		const next = pickFor(plain.length ? plain : others);
		if (!next) {
			showQualityToast(foreignHeard === 'English' && showType === 'tv' ? ONLY_THE_DUB : `Only copies in ${foreignHeard} so far`);
			return false;
		}
		triedForLanguage.add(copyKey(next));
		showQualityToast(`That copy was only in ${foreignHeard}. ${next.source ? `Trying ${next.source}…` : 'Trying another copy…'}`);
		setTimeout(() => changeToFile(next, 'planned'), 0);
		return true;
	}

	/* --------------------------------------------------------------- how sharp each copy is */

	/*
	 * A copy's real sharpness, its picture's Mbps (src/lib/server/copySharpness.ts says why: every
	 * "1080p" of Diary of a Wimpy Kid: Dog Days looked like 720p, 2026-11-08). Shown in the Files
	 * menu, the sharpest marked; and a film whose Showbox copy is weak plays a clearly sharper copy
	 * with the same sound instead (checkSharper).
	 */
	type CopySharpness = { mbps: number; height: number; from: string };
	let copySharp = $state<Record<string, CopySharpness>>({});
	/** A copy's Mbps as the menu says it: not a first idea from its opening. */
	const knownMbps = (f: FileOption) => (copySharp[copyKey(f)]?.from === 'opening' ? 0 : (copySharp[copyKey(f)]?.mbps ?? 0));
	// A response can arrive after this player has already sampled 90 seconds.
	function mergeSharpness(found: Record<string, CopySharpness>) {
		for (const [key, sample] of Object.entries(found)) {
			const prior = copySharp[key];
			if (prior?.from === 'played' || (prior?.from === 'measured' && sample.from !== 'played')) continue;
			copySharp[key] = sample;
		}
	}

	/** Measures copies not known yet (the server loads two pieces of each), a few at a time. `share`: where Showbox's are, for another episode's. */
	const measuringSharp = new Map<string, Promise<unknown>>();
	/** Asked, and no answer: not waited for again. */
	const notMeasured = new Set<string>();
	async function measureCopies(files: FileOption[], limit = 6, share = shareKey): Promise<void> {
		const wanted = files.filter((f) => (copySharp[copyKey(f)]?.from ?? 'opening') === 'opening' && (f.shareKey || share)).slice(0, limit);
		const todo = wanted.filter((f) => !measuringSharp.has(copyKey(f)));
		if (todo.length) {
			const asked = fetch('/api/watch/sharpness', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ measure: todo.map((f) => ({ key: copyKey(f), shareKey: f.shareKey || share, fid: f.fid })) })
			})
				.then((r) => (r.ok ? r.json() : {}))
				.catch(() => ({}))
				.then((found: Record<string, CopySharpness>) => {
					for (const key of todo.map(copyKey)) {
						measuringSharp.delete(key);
						if (!found[key]) notMeasured.add(key);
					}
					mergeSharpness(found);
				});
			for (const f of todo) measuringSharp.set(copyKey(f), asked);
		}
		await Promise.all(wanted.map((f) => measuringSharp.get(copyKey(f))));
	}

	/** Waits for `work`, but no longer than this. */
	const atMost = (ms: number, work: Promise<unknown>) => Promise.race([work, new Promise((r) => setTimeout(r, ms))]);

	/** Waits for the picture to be playing with some buffer ahead, before a sharper copy can take over. */
	async function playbackUnderway(context: NonNullable<typeof lastResolveArgs>, atSwitch: number): Promise<boolean> {
		for (let i = 0; i < 80; i++) {
			if (lastResolveArgs !== context || episodeSwitch !== atSwitch || !streamUrl || problem) return false;
			const v = videoEl;
			if (v && streamHasPlayed && !v.paused && v.readyState >= 3 && v.currentTime > 0.5 && bufferedThrough(v, v.currentTime) >= 10) return true;
			await new Promise((r) => setTimeout(r, 250));
		}
		return false;
	}

	/**
	 * Sharpness measurements finish after the video is already playing: if another copy is clearly
	 * sharper, take it over without stopping the picture (promoteCopy). One not measured yet counts
	 * as its kind usually does (copyChoice.ts).
	 */
	async function upgradeWhenMeasured(context: NonNullable<typeof lastResolveArgs>, atSwitch: number): Promise<void> {
		if (!(await playbackUnderway(context, atSwitch))) return;
		if (lastResolveArgs !== context || episodeSwitch !== atSwitch || keptSite()) return;
		const current = activeFile;
		if (!current || handPickedFid === current.fid || handPickedSwitch === episodeSwitch) return;
		const best = bestCopy(candidates(currentFiles), choosing());
		if (!best || copyId(best) === copyId(current) || !knownMbps(best) || !canTakeOver(current, best)) return;
		await promoteCopy(current, best);
	}

	/**
	 * Watch, Continue Watching and an episode picked in the list start the sharpest copy, not the
	 * first source to answer: those measured already are used at once. The rest are measured in the
	 * background, so nothing waits on them before the picture comes up; a clearly sharper one takes
	 * over once it's playing (upgradeWhenMeasured). Not when a source was picked by hand.
	 */
	async function measureForStart(files: FileOption[], share = shareKey): Promise<void> {
		if (keptSite()) return;
		const how = choosing();
		const own = toMeasure(candidates(files), how);
		const todo = own.filter((f) => !knownMbps(f) && !notMeasured.has(copyKey(f)));
		if (!todo.length) return;
		const context = lastResolveArgs;
		const atSwitch = episodeSwitch;
		const measured = measureCopies(todo, 12, share);
		// (Where the show's last copy goes on, what that one had is known: less to wait for.)
		const last = how.last;
		const limit = last?.mbps && own.some((f) => siteOf(f) === siteOf(last)) ? 2500 : 5000;
		// Only a blink, for answers already in hand: the picture doesn't wait seconds for a bitrate probe.
		await atMost(120, measured);
		if (!context || !todo.some((f) => !knownMbps(f) && !notMeasured.has(copyKey(f)))) return;
		void (async () => {
			await atMost(limit, measured);
			// Out of time: those that are done.
			const late = todo.filter((f) => !knownMbps(f)).map(copyKey);
			if (late.length) await atMost(500, fetch(`/api/watch/sharpness?keys=${encodeURIComponent(late.join(','))}`).then((r) => r.json()).then(mergeSharpness).catch(() => {}));
			await upgradeWhenMeasured(context, atSwitch);
		})();
	}

	/** The Files menu opened: what's known, then the rest measured while it's open, those in the language being watched first. */
	async function sharpnessForMenu(): Promise<void> {
		const files = currentFiles;
		await askKept(files);
		// (The one playing too, while only its opening is known.)
		await measureCopies([...new Set([...inOurLanguage(files), ...files])].filter((f) => (!activeChoice || copyId(f) !== copyId(activeChoice) || copySharp[copyKey(f)]?.from === 'opening')));
		const movy = currentFiles.find(anyMovyServer);
		if (movy) void askMovyServers(movy);
	}

	/**
	 * Another copy (or episode) is playing: the one before stops being downloaded ahead. It went on for a
	 * quarter of an hour, so trying four copies of a film had four of them filling the line (2026-12-14).
	 * A little later, since a copy that doesn't start goes back to the one before.
	 */
	const copyIn = (address: string) => /[?&]copy=([^&]+)/.exec(address)?.[1] ?? '';
	let copyBefore = '';
	$effect(() => {
		const copy = copyIn(streamUrl);
		if (!copy || copy === copyBefore) return;
		const left = copyBefore;
		copyBefore = copy;
		if (left) setTimeout(() => {
			if (copyIn(streamUrl) !== left) fetch(`/api/watch/download-ahead?copy=${left}`, { method: 'PATCH' }).catch(() => {});
		}, 21_000);
	});

	/* --------------------------------------------------------------- Movy's servers */

	/*
	 * Movy plays the first of its servers that answers, which isn't always its best copy: Wildwood's was
	 * eight minutes short, with the whole film in 1080p on others (a friend's report, 2026-12-13).
	 * Its other servers are looked at while that one plays (src/lib/server/sources/movy.ts). Each is then a
	 * copy of its own in Sources, and a clearly better one takes over.
	 */
	const anyMovyServer = (f: FileOption) => /^movy:(tv|movie):\d+:\d+:\d+$/.test(f.shareKey ?? '');
	const askedMovy = new Set<string>();
	async function askMovyServers(file: FileOption): Promise<void> {
		const key = file.shareKey ?? '';
		if (askedMovy.has(key) || !currentFiles.some((f) => f.shareKey === key)) return;
		askedMovy.add(key);
		const episode = activeEpisode;
		let playlist = '';
		try {
			if (activeFile === file) playlist = new URL(streamUrl, location.origin).searchParams.get('u') ?? '';
		} catch {}
		type Copy = FileOption & { mbps: number; height: number };
		const found = await fetch(`/api/watch/movy-servers?${new URLSearchParams({ key, u: playlist })}`)
			.then((r) => (r.ok ? (r.json() as Promise<{ playing: string; better: string; sameLength: boolean; copies: Copy[] } | null>) : null))
			.catch(() => null);
		// (Another film or episode by now.)
		if (!found || episode !== activeEpisode || !currentFiles.some((f) => f.shareKey === key)) return;
		const own = `${key}:@${found.playing}`;
		const sharp: typeof copySharp = {};
		for (const copy of found.copies) if (copy.mbps) sharp[copy.shareKey === own ? key : copy.shareKey!] = { mbps: copy.mbps, height: copy.height, from: 'measured' };
		copySharp = { ...copySharp, ...Object.fromEntries(Object.entries(sharp).filter(([one]) => copySharp[one]?.from !== 'played')) };
		const added = found.copies.filter((copy, i) => copy.shareKey !== own && !currentFiles.some((f) => f.shareKey === copy.shareKey) &&
			found.copies.findIndex((one) => one.shareKey === copy.shareKey) === i);
		if (episode) episode.files = [...episode.files, ...added];
		else movieFiles = [...movieFiles, ...added];

		const better = found.better ? currentFiles.find((f) => f.shareKey === `${key}:@${found.better}`) : undefined;
		if (!better || activeFile?.shareKey !== key || !playableHere(better)) return;
		const before = activeFile;
		if (found.sameLength) {
			// A desktop can promote seamlessly to a second video; a TV can't afford two videos at
			// once, so near the start it reloads the same place on the better server instead.
			if (tvMode) {
				if (playedTo() < 120 && !inCompany() && (await changeToFile(better, 'planned'))) {
					showQualityToast('Switched to a sharper copy on Movy');
					return;
				}
			} else if (await promoteCopy(before, better, true)) return;
			if (activeFile !== before) return;
		} else if (playedTo() < 120 && !inCompany()) {
			// (A copy of another length is at another moment at the same time, which is nothing near the start.)
			if (await changeToFile(better, 'planned')) showQualityToast('Switched to a sharper copy on Movy');
			return;
		}
		showQualityToast(`Movy has a sharper copy (${copySharp[copyKey(better)]?.mbps ?? 0} Mbps) under Sources`);
	}
	$effect(() => {
		const file = activeFile;
		if (playing && file && anyMovyServer(file)) untrack(() => void askMovyServers(file));
	});

	/**
	 * The copy the "Sharpest" tag is on: the sharpest in the language being watched, when it stands out (a fifth
	 * more than the next). It stays there until another is a fifth sharper than it: worked out afresh with each new
	 * measurement, two copies close in speed traded the tag back and forth every few seconds (a friend's Files menu
	 * on an anime, 2026-11-14).
	 */
	let sharpestHeld = $state('');
	/** The copy the video last loaded (not state): a load of another one tells the room "switching copies". */
	let copyLoadedLast = '';
	const sharpestKey = $derived.by(() => {
		const measured = currentFiles.filter(knownMbps);
		if (measured.length < 2) return '';
		const known = inOurLanguage(measured).map((f) => ({ key: copyKey(f), mbps: knownMbps(f) })).sort((a, b) => b.mbps - a.mbps);
		if (known.length < 2) return '';
		const held = known.find((one) => one.key === sharpestHeld);
		if (held && known[0].mbps < held.mbps * 1.2) return held.key;
		if (known[0].mbps < known[1].mbps * 1.2) return '';
		return known[0].key;
	});
	$effect(() => {
		if (sharpestKey) sharpestHeld = sharpestKey;
	});

	/**
	 * The pieces of the copy playing, as they load: a minute and a half of them gives its real Mbps. Not
	 * the opening's or the credits': logos on black take next to nothing. Wildwood's sharpest copy read
	 * 2.6 Mbps from its first 24 s (it's 7.1), and the one cut short came out on top (2026-12-14). The
	 * opening only gives a first idea (`opening`), to notice a weak copy by: not shown, and never kept.
	 */
	let piecesMeasured = { key: '', bytes: 0, seconds: 0, height: 0, sent: false, opening: false };
	function measurePiece(frag: { type?: string; start?: number; duration?: number; stats?: { total?: number } }, height: number) {
		if (sportsMode || !activeFile || frag.type !== 'main') return;
		const key = copyKey(activeFile);
		const bytes = frag.stats?.total ?? 0;
		const seconds = frag.duration ?? 0;
		if (!bytes || !seconds) return;
		const at = frag.start ?? 0;
		const opening = !duration || at < Math.min(180, duration * 0.1);
		if (duration && at > duration * 0.92) return;
		// A new copy, or a sharper level of it (the first pieces can come at a lower one): starts again.
		if (piecesMeasured.key !== key || height > piecesMeasured.height || opening !== piecesMeasured.opening) piecesMeasured = { key, bytes: 0, seconds: 0, height, sent: false, opening };
		if (height < piecesMeasured.height || piecesMeasured.sent) return;
		piecesMeasured.bytes += bytes;
		piecesMeasured.seconds += seconds;
		if (piecesMeasured.seconds < (opening ? 24 : 90)) return;
		piecesMeasured.sent = true;
		const mbps = Math.round(((piecesMeasured.bytes * 8) / piecesMeasured.seconds / 1e6) * 10) / 10;
		if (opening) {
			if (!copySharp[key]) copySharp = { ...copySharp, [key]: { mbps, height, from: 'opening' } };
			return void checkSharper();
		}
		copySharp = { ...copySharp, [key]: { mbps, height, from: 'played' } };
		fetch('/api/watch/sharpness', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ key, mbps, height })
		}).catch(() => {});
		void checkSharper();
	}

	/** A copy picked by hand under Sources: Catalog never swaps that one for a sharper one. */
	let handPickedFid = 0;
	/** The film the sharper-copy check ran for (once per film and copy). */
	let sharperCheckedFor = '';

	/**
	 * A film playing Showbox's copy when that copy is weak (under 2.8 Mbps; a normal Febbox 1080p is
	 * about 3.4): another source's copy with the same sound, at least 3.5 Mbps and two fifths
	 * sharper, can take over once decoded and buffered, or is offered under Sources.
	 */
	async function checkSharper(): Promise<void> {
		const file = activeFile;
		if (showType !== 'movie' || sportsMode || !file || file.source || file.fid === handPickedFid) return;
		if (/^(720|480|360)/.test(preferredQuality)) return;
		const once = `${(lastResolveArgs?.title ?? '').toLowerCase()}|${file.fid}`;
		if (sharperCheckedFor === once) return;
		await askKept(currentFiles);
		let now = copySharp[copyKey(file)];
		if (!now || now.mbps >= WEAK_MBPS) return;
		sharperCheckedFor = once;
		// Weak by its opening alone: looked at further in, before anything is done about it.
		if (now.from === 'opening') {
			await measureCopies([file]);
			now = copySharp[copyKey(file)];
			if (activeFile !== file || now.from === 'opening' || now.mbps >= WEAK_MBPS) return;
		}
		const sound = file.audio ?? '';
		const others = currentFiles.filter((f) => f.source && playableHere(f) && !f.burnedIn && (f.audio ?? '') === sound);
		if (!others.length) return;
		await measureCopies(others);
		if (activeFile !== file) return;
		const best = sharperKnown(file, currentFiles);
		if (!best) return;
		appendDebug(`Showbox copy ${now.mbps} Mbps: ${best.f.source} ${best.s.mbps} Mbps`);
		if (await promoteCopy(file, best.f)) return;
		if (activeFile !== file) return;
		showQualityToast(`${best.f.source} has a sharper copy (${best.s.mbps} Mbps) under Sources`);
	}

	let prepared: { video: HTMLVideoElement; hls: Hls | null; url: string } | null = null;
	let promoting = false;
	let promotedSubtitleUrl = '';

	function trackLanguage(video: HTMLVideoElement, hls: Hls | null, file: FileOption): string {
		const native = (video as HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean; language: string }> }).audioTracks;
		const label = hls?.audioTracks[hls.audioTrack]?.lang || (native && Array.from(native).find((track) => track.enabled)?.language);
		const normalized = label ? languageName(label, '').toLowerCase() : '';
		if (normalized && !['un', 'und', 'unknown'].includes(normalized)) return normalized;
		return (file.audio || soundOf(file)).toLowerCase();
	}

	/** `sameSound`: the two are known to have the same, so it needn't be told from their tracks. */
	async function promoteCopy(before: FileOption, file: FileOption, sameSound = false): Promise<boolean> {
		if (!canTakeOver(before, file)) return false;
		const current = videoEl;
		const nextSlot = 1 - videoSlot;
		const next = videos[nextSlot];
		const originalHls = hlsInstance;
		const originalUrl = streamUrl;
		const originalNonce = streamNonce;
		const valid = () => videoEl === current && streamUrl === originalUrl && streamNonce === originalNonce &&
			activeFile === before && !changingQuality && !oldPicture && !away && !gainNode && !inCompany() &&
			!inPiP && !inMini && !document.hidden && document.fullscreenElement !== current;
		if (promoting || !current || !next || !valid() || !current.requestVideoFrameCallback || current.paused ||
			current.readyState < 3 || bufferedThrough(current, current.currentTime) < 10 || drmConfigs.has(shareOf(before))) return false;
		const language = trackLanguage(current, originalHls, before);
		if (!language && !sameSound) return false;
		promoting = true;
		let hls: Hls | null = null;
		let committed = false;
		let failed = false;
		try {
			const result = await linkFor([], file, undefined, true);
			if (!result.url || !valid() || drmConfigs.has(shareOf(file))) return false;
			// DASH is played by dash.js in the main player only (no HLS-style preload hand-over).
			if (isDashStream(result.url)) return false;
			next.preload = 'auto';
			next.muted = true;
			next.crossOrigin = 'anonymous';
			if (isPlaylist(result.url) && Hls.isSupported()) {
				hls = new Hls({ autoStartLoad: false, maxBufferLength: 20, maxMaxBufferLength: 30, backBufferLength: 10,
					enableWebVTT: false, enableIMSC1: false, renderTextTracksNatively: false });
				const player = hls;
				player.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal && !committed) failed = true; });
				player.once(Hls.Events.MANIFEST_PARSED, () => {
					player.startLevel = player.levels.length - 1;
					const track = player.audioTracks.findIndex(t => t.lang && languageName(t.lang, '').toLowerCase() === language);
					if (track >= 0) player.audioTrack = track;
					player.startLoad(current.currentTime);
				});
				player.once(Hls.Events.BUFFER_APPENDED, () => { if (!committed) next.currentTime = current.currentTime; });
				player.loadSource(withPieces(result.url));
				player.attachMedia(next);
			} else {
				next.addEventListener('loadedmetadata', () => { next.currentTime = current.currentTime; }, { once: true });
				next.src = result.url;
			}
			const sameAudio = () => sameSound || (trackLanguage(next, hls, file) === language && trackLanguage(current, originalHls, before) === language);
			return await promoteBufferedVideo(current, next, sameAudio, () => !failed && valid(), () => {
				const wasMuted = current.muted;
				next.volume = current.volume;
				current.muted = true;
				next.muted = wasMuted;
				prepared = { video: next, hls, url: result.url };
				promotedSubtitleUrl = result.url;
				activeChoice = file;
				activeQuality = file.quality;
				debugInfo = result.debug ?? '';
				streamUrl = result.url;
				videoSlot = nextSlot;
				current.pause();
				current.removeAttribute('src');
				if (!originalHls) current.load();
				committed = true;
				showQualityToast(`Switched to a sharper copy on ${file.source ?? 'Showbox'}`);
			});
		} catch {
			return false;
		} finally {
			promoting = false;
			if (!committed) {
				hls?.destroy();
				next.pause();
				next.removeAttribute('src');
				next.load();
			}
		}
	}

	/**
	 * Another source's copy with the same sound that's clearly sharper than a weak Showbox `file`
	 * (at least 3.5 Mbps and two fifths more), by what's measured of both; null when there's none
	 * or it isn't known yet.
	 */
	function sharperKnown(file: FileOption, files: FileOption[]): { f: FileOption; s: CopySharpness } | null {
		if (file.source || isImaxCopy(file) || isLanguageDub(file)) return null;
		const now = copySharp[copyKey(file)];
		if (!now || now.mbps >= WEAK_MBPS) return null;
		const need = Math.max(3.5, now.mbps * 1.4);
		return (
			files
				.filter((f) => f.source && playableHere(f) && !needsHandoff(f) && !f.burnedIn && (f.audio ?? '') === (file.audio ?? ''))
				.filter((f) => preferredQuality !== '1080p' || parseInt(file.quality) !== 1080 || !isFourK(f))
				.map((f) => ({ f, s: copySharp[copyKey(f)] }))
				.filter((c): c is { f: FileOption; s: CopySharpness } => Boolean(c.s) && c.s.mbps >= need && (c.s.height === 0 || c.s.height >= 700))
				.sort((a, b) => b.s.mbps - a.s.mbps)[0] ?? null
		);
	}
	/** The copy a film started on for being sharper (said once it plays). */
	let startedSharper: { f: FileOption; s: CopySharpness } | null = null;

	/**
	 * A Showbox file of 720p or more whose playlist has nothing above 480p. Switches to another
	 * source's copy if there is one (true then: the rest of the start-up is skipped).
	 */
	function showboxHeldBack(heights: number[]): boolean {
		if (handPickedSwitch === episodeSwitch) return false;
		const best = Math.max(0, ...heights);
		const file = activeFile;
		if (!file || file.source || (parseInt(file.quality) || 0) < 720 || !best || best > 480) return false;
		// (In the same language: never the dub in its place; same cut, so changeToFile accepts it.)
		const language = soundOf(file) || ownAudio();
		const better = pickFor(currentFiles.filter((f) => f.source && hasSound(f, language)
			&& (isCinemaRecording(file.name) || !isCinemaRecording(f.name)) && canReplaceCut(file, f)));
		appendDebug(`Showbox ${file.quality} file only streams ${best}p${better ? `: switching to ${better.source} ${better.quality}` : ''}`);
		// Why: Febbox's daily allowance (then every file is 360p for now), or this one file. Asked
		// alongside; the switch doesn't wait for it.
		fetch('/api/watch/febbox-flow')
			.then((r) => (r.ok ? (r.json() as Promise<{ out: boolean; resetsAt: number | null; account: string } | null>) : null))
			.catch(() => null)
			.then((flow) => {
				if (flow?.out) {
					try { localStorage.setItem(FEBBOX_OUT, `${flow.resetsAt ?? Date.now() + 3600_000}|${flow.account}`); } catch {}
					const hours = flow.resetsAt ? Math.round((flow.resetsAt - Date.now()) / 3600_000) : 0;
					showQualityToast(`Febbox's daily HD limit is used up. ${
						better ? `Playing ${better.source} instead.`
						: hours > 1 ? `Only 360p for about ${hours} more hours.`
						: hours === 1 ? 'Only 360p for about another hour.'
						: 'Only 360p for now.'
					}`);
					return;
				}
				try { localStorage.setItem(LOW_ONLY + file.fid, String(Date.now())); } catch {}
				showQualityToast(better ? `Showbox only has ${best}p of this one: playing ${better.source} in HD instead` : `Showbox only has ${best}p of this one`);
			});
		if (!better) return false;
		setTimeout(() => changeToFile(better, 'planned'), 0);
		return true;
	}

	/*
	 * Febbox gives each account so much fast video a day (10 GB free; src/lib/server/febboxFlow.ts),
	 * then only 360p until it resets. Until then Showbox isn't tried first where another source has
	 * an HD copy, and its files aren't remembered as 360p-only (they aren't). Kept as "until|account":
	 * signing in with another account starts afresh (it used to carry on for the old one's 14 hours).
	 */
	const FEBBOX_OUT = 'catalog:febboxOut';
	/** The Febbox account signed in on the computer (a short name from /api/watch/resolve). */
	let febboxAccount = '';
	const FEBBOX_ACCOUNT = 'catalog:febboxAccount';
	function febboxOut(): boolean {
		try {
			const [until, account] = (localStorage.getItem(FEBBOX_OUT) ?? '').split('|');
			return Date.now() < Number(until || 0) && account === febboxAccount;
		} catch {
			return false;
		}
	}

	/*
	 * Copies whose picture glitches (smeared or torn frames), marked by hand from the Files menu.
	 * Nothing finds these by itself: Re:Zero S3E4's "dual" Showbox file decoded with no errors and was
	 * still smeared (2026-11-18). Kept in the library (/api/watch/glitchy) for every screen.
	 */
	type Glitchy = { fid: number; kind: string; season: number; source: string };
	let glitchy = $state<Glitchy[]>([]);
	let glitchySaid = false;
	/** Marked itself, or a Showbox file of the same kind (name without its numbers) in the same season. */
	function isGlitchy(f: FileOption): boolean {
		const season = activeEpisode?.season ?? 0;
		return glitchy.some((g) =>
			g.source === (f.source ?? '') &&
			(f.source ? g.fid === f.fid && g.season === season : g.fid === f.fid || (g.season === season && g.kind === nameKind(f.name)))
		);
	}

	/** `list` without the ones that fail the test, unless that's all of them. */
	function rather<T>(list: T[], test: (one: T) => unknown): T[] {
		const some = list.filter(test);
		return some.length ? some : list;
	}

	/**
	 * The copies one is picked from: those that can start here, in the best language there are any in. Not one that had
	 * nothing a moment ago, a Showbox file known to come only in 360p (none of them while Febbox's daily limit is used
	 * up), or one marked "Picture glitching" (nor its kind for the rest of the season), unless nothing else is left.
	 */
	function candidates(files: FileOption[]): FileOption[] {
		files = rather(files.filter((f) => playableHere(f) && nativeCopy(f) && !needsHandoff(f)), (f) => loggedIn || f.source);
		files = inOurLanguage(rather(files, (f) => !knownEmpty(f)));
		files = rather(files, (f) => f.source || !(febboxOut() || lowOnly(f.fid)));
		const clean = rather(files, (f) => !isGlitchy(f));
		// Said once per visit, so it's clear why the usual copy isn't playing.
		if (clean.length < files.length && !glitchySaid) {
			glitchySaid = true;
			setTimeout(() => showQualityToast('Skipping the copy marked as glitching'), 1500);
		}
		return clean;
	}

	/** The copy this show was last watched on, which the computer says as it opens: goes by it until one plays here. */
	let lastCopy: (LastCopy & { season: number; episode: number }) | null = null;

	/** Whether what opens is free to start on any copy: none was asked for, and it isn't an episode that goes on on the one it was left on. */
	const startsAnywhere = (files: FileOption[]) => {
		const last = lastCopy;
		return isAuto && startFid === null && !['fid', 'copy', 'cut_fid'].some((asked) => startParams.has(asked)) &&
			!(last && last.season === activeEpisode?.season && last.episode === activeEpisode.episode && files.some((f) => savedOn(last, f)));
	};

	/** What the copy that plays by itself is picked by (copyChoice.ts). */
	const choosing = (): Choosing<FileOption> => ({
		languages: wantedAudio(),
		original: ownAudio(),
		movie: showType === 'movie' && !sportsMode,
		quality: preferredQuality,
		samples: copySharp,
		heard: copyAudio,
		last: activeChoice ? { fid: activeChoice.fid, shareKey: activeChoice.shareKey, mbps: knownMbps(activeChoice) } : lastCopy,
		showbox: keptShowboxCopy,
		has1080: (f) => fourKOk(f) && (showType !== 'movie' || !isImaxCopy(f) || !lowOnly(f.fid))
	});

	/** The copy that plays by itself: from the source picked by hand, where that goes on (keptSite), else the sharpest in the language it's wanted in. */
	const pickFor = (files: FileOption[]): FileOption | null => {
		// The mini player starts on the copy the big player had.
		if (startFid !== null) {
			const copy = startParams.get('copy');
			const start = files.find((f) => f.fid === startFid && (!copy || f.shareKey === copy) && playableHere(f));
			if (start) {
				startFid = null;
				return start;
			}
		}
		files = candidates(files);
		const how = choosing();
		const kept = keptSite();
		// (7Movies has two copies: the one picked, where it was noted. A kept AllAnime gives way to a copy that starts at once: it may ask for a check.)
		let same = files.filter((f) => kept && (f.source ?? '') === kept.source && !!f.burnedIn === kept.burnedIn && (kept.hevc === undefined || !!f.hevc === kept.hevc));
		if (same.some((f) => !f.part)) same = same.filter((f) => !f.part);
		if (same.length && !(kept?.source === 'AllAnime' && files.some((f) => f.source !== 'AllAnime' && f.source !== 'Nyaa'))) {
			return kept?.source ? same[0] : keptShowboxCopy(same) ?? pickFile(same, preferredQuality, '', how.has1080, how.movie);
		}
		const best = bestCopy(files, how);
		// A film that starts on a sharper copy than Showbox's says so (without what's measured: the one it would have been).
		startedSharper = null;
		if (how.movie && best?.source) {
			const usual = bestCopy(files, { ...how, samples: {} });
			if (usual && !usual.source && knownMbps(usual)) startedSharper = { f: best, s: copySharp[copyKey(best)] };
		}
		return best;
	};

	/*
	 * The copy picked by hand for a show or film, kept on this device. Its source goes on to the next episodes
	 * (`site`), unless it was just the sharpest one: then each episode's sharpest plays. For Showbox, which of its
	 * copies: many shows have two of each episode (Dungeon Meshi: both languages in one, Japanese alone in the
	 * other), and the kind picked by hand carries on to the next episodes. It's told by the file's
	 * name with the numbers taken out, or else by being the bigger or the smaller one.
	 */
	type KeptSource = {
		source: string;
		audio: string;
		burnedIn: boolean;
		hevc?: boolean;
		showbox?: { quality: string; name: string; larger: boolean; fid?: number };
		site?: boolean;
	};

	/** A file's name with its numbers taken out: "Danjon.meshi.s01e08.1080p.dual.mkv" → "danjon.meshi.#.#p.dual.mkv". */
	const nameKind = (name: string) => name.toLowerCase().replace(/s\d+\s*e\d+/g, '#').replace(/\d+/g, '#');

	/** The Showbox copy of the kind picked for this show last time, if one was. */
	function keptShowboxCopy(files: FileOption[]): FileOption | null {
		const kept = keptSource()?.showbox;
		if (!kept) return null;
		if (showType === 'movie' && hasCuts) return savedMovieCut(files, kept.fid) ?? null;
		// (Never back onto a cinema recording kept from before while a proper copy is listed.)
		const listed = files.filter((f) => !f.source && playableHere(f) && f.quality === kept.quality);
		const proper = listed.filter((f) => !isCinemaRecording(f.name));
		const own = proper.length ? proper : listed;
		const sameKind = own.find((f) => nameKind(f.name) === kept.name);
		if (sameKind || own.length < 2) return sameKind ?? null;
		const bySize = [...own].sort((a, b) => bytesOf(b.size) - bytesOf(a.size));
		return kept.larger ? bySize[0] : bySize[bySize.length - 1];
	}
	const keptSourceKey = () => `catalog:source:${(lastResolveArgs?.title ?? '').toLowerCase()}|${lastResolveArgs?.type ?? ''}|${lastResolveArgs?.year ?? ''}`;

	function keptSource(): KeptSource | null {
		try {
			return JSON.parse(localStorage.getItem(keptSourceKey()) ?? 'null');
		} catch {
			return null;
		}
	}

	/** The pick whose source goes on. (One kept by 4.19 or earlier, which didn't note that: only where sharpness can't have been why.) */
	function keptSite(): KeptSource | null {
		const kept = keptSource();
		return kept && (kept.site ?? (lastResolveArgs?.type === 'movie' || kept.burnedIn || kept.source === 'Nyaa')) ? kept : null;
	}

	function keepSource(file: FileOption, site = true) {
		try {
			// A part of a film told in parts (Memories' Part 2 on HiAnime) isn't made the source that
			// plays by itself next time: the whole film (or its first part if there's no whole copy) is.
			const wantSite = site && !file.part;
			if (file.source) {
				localStorage.setItem(keptSourceKey(), JSON.stringify({ source: file.source, audio: file.audio ?? '', burnedIn: !!file.burnedIn, hevc: !!file.hevc, site: wantSite }));
				return;
			}
			const own = currentFiles.filter((f) => !f.source && f.quality === file.quality);
			const larger = own.every((f) => bytesOf(f.size) <= bytesOf(file.size));
			const kept: KeptSource = { source: '', audio: '', burnedIn: false, showbox: { quality: file.quality, name: nameKind(file.name), larger, fid: file.fid }, site: wantSite };
			localStorage.setItem(keptSourceKey(), JSON.stringify(kept));
		} catch {}
	}

	/**
	 * A copy picked by hand: its language is the show's until another is picked, and its source goes on too, unless it
	 * was just the sharpest in that language (on one episode of Bleach that was AnimeSuge, on the next HiAnime: a
	 * friend, 2026-12-22).
	 */
	function rememberPick(file: FileOption) {
		const first = wantedAudio()[0];
		const language = file.audio || (hasSound(file, first) ? first : heardAudio() || ownAudio());
		// (A sound track picked before was for another language.)
		if (languageNameOf(preferredAudioName) !== language) preferredAudioName = '';
		if (isAnime || language !== first) pickedLanguage(language);
		keepSource(file, showType === 'movie' || !isSharpest(file, currentFiles.filter((f) => hasSound(f, language)), copySharp));
	}

	/**
	 * A link for this copy, or — when its source has nothing right now — for the next copy from
	 * another source (Aniwave, 7Movies) this device can play. Empty `url` if none answers.
	 */
	const BURNED_IN_WAIT = 6000;
	/**
	 * How long the picked copy's source is waited on before another source plays instead. Its own
	 * other copy may take over after 5 s, but a different source only once the picked one has
	 * failed or this long has passed: Re:Zero, watched on Showbox, started on Aniwave whenever
	 * Febbox was a few seconds slow (2026-10-26).
	 */
	const PICKED_SOURCE_WAIT = 15_000;
	/** A dubbed copy in the profile's language: Movy's dub servers take longer to answer (up to ~25 s). */
	const LANGUAGE_DUB_WAIT = 40_000;
	/** No copy answered in this long: the player stops waiting and says it couldn't play (linkFor). */
	const GIVE_UP_AFTER = 75_000;
	/** A Nyaa copy picked by hand: the debrid service is asked for up to 3 releases, each checked (sources/nyaa.ts). */
	const NYAA_WAIT = 70_000;
	/*
	 * Copies whose source had nothing for them when asked (by copyId), and when. "Keeps stopping to
	 * load" offered "Play on 7Movies" for SVU S28E4 while 7Movies had nothing for it (2026-10-30), and
	 * a missing piece could switch to such a copy too. Retry failed lookups after a minute.
	 */
	const linkAnswers = new SvelteMap<string, { at: number; found: boolean }>();
	function recentLink(f: FileOption) {
		const answer = linkAnswers.get(copyId(f));
		const lifetime = answer?.found ? 30 * 60_000 : 60_000;
		return answer && Date.now() - answer.at < lifetime ? answer.found : undefined;
	}
	const knownEmpty = (f: FileOption) => recentLink(f) === false;
	/*
	 * Sources that gave a link for this title (`<share key>|<source>`): their episode lists are no longer
	 * guesses, so the next episode waits for them as long as for any source. Alice (2020) was only on
	 * Movy, which takes 10–20 s to answer, and every next episode gave up after 12 s (a friend, 2026-12-11).
	 */
	const sourcesThatPlayed = new Set<string>();
	const playingCopy = (f: FileOption) => !!streamUrl && !oldPicture && !loadingEpisode && !problem && (activeFile ? copyId(activeFile) === copyId(f) : activeFileFid === f.fid);
	const needsLookup = (f: FileOption) => !playingCopy(f) && (f.unverifiedAudio || f.source === '7Movies' || f.source === 'Movy') && recentLink(f) === undefined;

	const drmConfigs = new Map<string, { licenseUrl: string }>();

	const NO_SOURCE = 'No source has this title right now.';
	/** What there is plays on another device, or in YouTube itself. */
	const elsewhereOnly = () => (inYouTube ? 'This source only plays in YouTube on this device.' : 'This source only plays in Catalog on the computer.');

	/** Where a YouTube copy starts: the saved/handed-over place (so the hidden player opens there, not at 0). */
	async function channelStartAt(): Promise<number> {
		if (seekAfterLoad > 5) return seekAfterLoad;
		if (miniStartAt !== null && miniStartAt > 5) return miniStartAt;
		if (videoEl && videoEl.currentTime > 5) return videoEl.currentTime;
		try {
			const s = showType === 'tv' && activeEpisode ? activeEpisode.season : 0;
			const e = showType === 'tv' && activeEpisode ? activeEpisode.episode : 0;
			const resp = await fetch(`/api/watch/progress?title=${encodeURIComponent(bareTitle())}&type=${showType}&season=${s}&episode=${e}`);
			const data = resp.ok ? await resp.json() : null;
			return data && data.currentTime > 5 && !(data.duration > 0 && data.currentTime / data.duration >= 0.95) ? data.currentTime : 0;
		} catch {
			return 0;
		}
	}

	/** A link for this copy (empty `url` when its source has nothing), noting the empty ones. */
	async function askCopy(copy: FileOption): Promise<{ url: string; debug?: string }> {
		if (needsHandoff(copy)) return { url: '', debug: `This ${copy.source ?? ''} source does not play in Catalog on this device.` };
		try {
			const at = videoFromShare(copy.shareKey) ? await channelStartAt() : 0;
			const resp = await fetch(`/api/watch/stream?share_key=${encodeURIComponent(shareOf(copy))}&fid=${copy.fid}${streamContext(at)}`, { signal: AbortSignal.timeout(GIVE_UP_AFTER) });
			let answer: { url: string; debug?: string; drm?: { licenseUrl: string } };
			if (resp.ok) answer = await resp.json();
			else {
				const text = (await resp.text().catch(() => '')).trim().replace(/\s+/g, ' ').slice(0, 160);
				answer = { url: '', debug: `stream link failed (HTTP ${resp.status})${text ? ': ' + text : ''}` };
			}
			if (resp.ok) linkAnswers.set(copyId(copy), { at: Date.now(), found: Boolean(answer.url) });
			if (answer.url && copy.source) sourcesThatPlayed.add(`${mainShareKey}|${copy.source}`);
			if (answer.drm) drmConfigs.set(shareOf(copy), answer.drm);
			return answer;
		} catch (error) {
			const timeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
			return { url: '', debug: timeout ? `stream link timed out after ${Math.round(GIVE_UP_AFTER / 1000)} s` : `stream link failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200) };
		}
	}
	/** A source gave nothing: "couldn't play", or why it couldn't when it's the site (server/reachable.ts): down, or not to be reached from here. */
	function cantPlay(source: string, debug: string | undefined): string {
		// A Nyaa copy the debrid service is still getting says how far along it is (sources/nyaa.ts).
		if (source === 'Nyaa' && debug && /is getting it|looking for people|waiting for someone|keeps looking/.test(debug)) return `${debug}.`;
		if (debug === 'verification-required') return `${source} asks for a security check first. Try another source.`;
		if (debug === 'site-down') return `${source}'s website isn't working right now. Try another source, or this one later.`;
		return debug === 'unreachable'
			? `Couldn't reach ${source}. Your internet provider may be blocking it.`
			: `${source} couldn't play this right now.`;
	}

	async function linkFor(files: FileOption[], file: FileOption, probes?: Promise<FileOption | null>[], onlyPicked = false, early?: { key: string; answer: ReturnType<typeof askCopy> }) {
		const mine = episodeSwitch;
		// The same audio: never the dub for the original, nor the original for an anime's dub. Any other dub that won't
		// play gives way to the title's own language.
		const language = soundOf(file);
		const original = animeHere() && language === 'English' ? language : ownAudio();
		const eligible = (f: FileOption) => playableHere(f) && !needsHandoff(f) && (loggedIn || !!f.source) && !knownEmpty(f) && (!language || hasSound(f, language) || hasSound(f, original));
		const sameAudio = files.filter(f => copyId(f) !== copyId(file) && eligible(f) && canReplaceCut(file, f))
			.sort((a, b) => Number(hasSound(b, language)) - Number(hasSound(a, language)));
		const showboxBest = file.source ? pickFile(sameAudio.filter(f => !f.source), preferredQuality, '', fourKOk, showType === 'movie') : null;
		const others = sameAudio.filter(f => f.source || !file.source || f === showboxBest);
		const got = await resolveCopies(file, others, {
			onlyPicked, ask: f => early?.key === copyId(f) ? early.answer : askCopy(f), key: copyId, current: () => mine === episodeSwitch,
			late: probes?.map(probe => probe.then(f => f && eligible(f) ? f : null)),
			grace: file.source === 'Nyaa' ? NYAA_WAIT : isLanguageDub(file) ? LANGUAGE_DUB_WAIT : PICKED_SOURCE_WAIT,
			limit: GIVE_UP_AFTER, burnedWait: BURNED_IN_WAIT,
			...(probes && !onlyPicked && !isLanguageDub(file) ? automaticEpisodeBudget([file, ...others], f => recentLink(f) === true || sourcesThatPlayed.has(`${mainShareKey}|${f.source}`)) : {})
		});
		if (got.url && mine === episodeSwitch && language && !hasSound(got.file, language)) showQualityToast(`No ${language} copy of this: playing it in its own language`);
		return got;
	}

	let checkingEpisode = $state<string[]>([]);
	let episodeLookup: AbortController | undefined;

	function stopEpisodeChecks() {
		episodeLookup?.abort();
		checkingEpisode = [];
	}
	onDestroy(stopEpisodeChecks);

	function checkEpisodeCopies(ep: Episode) {
		stopEpisodeChecks();
		const lookup = new AbortController();
		episodeLookup = lookup;
		const checks = episodeChecks(ep.vidfastCandidate, ep.files);
		checkingEpisode = checks.map(check => check.source);
		return checks.map(async check => {
			try {
				const reply = await fetch('/api/watch/prefetch', {
					method: 'POST', headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ share_key: check.shareKey, fids: [check.fid], check: true }),
					signal: AbortSignal.any([lookup.signal, AbortSignal.timeout(check.wait)])
				});
				if (!reply.ok) return null;
				const { copy }: { copy: FileOption | null } = await reply.json();
				if (lookup.signal.aborted || ep !== activeEpisode || !copy || !matchesEpisodeCheck(check, copy) || needsHandoff(copy)) return null;
				ep.files = [...ep.files.filter(f => f.source !== check.source), copy];
				return copy;
			} catch { return null; }
			finally {
				if (!lookup.signal.aborted) checkingEpisode = checkingEpisode.filter(name => name !== check.source);
			}
		});
	}

	function firstEpisodeCopy(probes: Promise<FileOption | null>[]) {
		return Promise.any(probes.map(async probe => {
			const copy = await probe;
			if (!copy) throw new Error('No episode copy');
			return copy;
		})).catch(() => null);
	}

	function episodeProblem(tried: string[], ep: Episode, timedOut = false) {
		return episodeFailure(ep, tried, timedOut, inYouTube && ep.files.some(needsHandoff));
	}

	interface Episode {
		specialKey?: string;
		vidfastCandidate?: string;
		season: number;
		episode: number;
		files: FileOption[];
		/** The share it plays from, when it comes from another Showbox entry for this show. */
		shareKey?: string;
		/** False for an episode TMDB lists but no source has (shown greyed out). */
		available?: boolean;
		/** Its name from another source: an OVA's own name in Specials, or when TMDB has none. */
		name?: string;
		airDate?: string | null;
		/** A special's length (minutes), and the film it's part of where TMDB has it as one. */
		runtime?: number | null;
		film?: number;
	}

	/**
	 * An episode's name. In Specials, Aniwave's OVAs carry their own names (TMDB numbers its
	 * specials differently); elsewhere TMDB's, with the source's own as a fallback.
	 */
	const nameOf = (ep: Episode): string | undefined =>
		ep.season === 0 ? (ep.name ?? episodeNames[ep.episode]) : (episodeNames[ep.episode] ?? ep.name);

	const playable = (ep: Episode | null | undefined): ep is Episode => Boolean(ep && ep.available !== false && (ep.files.length || ep.vidfastCandidate));

	interface SubOption {
		id: string;
		url: string;
		lang: string;
		language: string;
		fileName: string;
		source?: string;
		/** Turns itself on when nothing was chosen before (anime in Japanese). */
		default?: boolean;
		/** Not a subtitle: passing anime.nexus's human check gets its subtitles. */
		check?: boolean;
		dubTrack?: boolean;
		/** When its last line ends, in seconds (OpenSubtitles says): which cut it was made for. */
		lastAt?: number;
		/** For captions made from the audio: the copy+track key they were made for. */
		captionKey?: string;
	}

	/**
	 * The subtitles made for the cut that's playing go first. A film's copies can be different cuts:
	 * Deadpool 2 is 1:59 on Showbox's 1080p file but 2:14 on its 4K one and on 7Movies (the Super
	 * Duper Cut), and the other cut's subtitles can't be lined up (a friend: "they wouldn't sync at
	 * all"). A file whose last line comes after the end of the video (allowing for a film-speed
	 * difference) was made for a longer cut. Ending up to 16 minutes before the end is the usual
	 * credits; up to 35 is a long roll (The Fellowship of the Ring's Extended Edition has 20 minutes
	 * of fan-club names: its own subtitles end 28 minutes early, the cinema cut's 58, and the cinema
	 * ones went first, "20 minutes ahead", 2026-11-08). Only files that say when they end are moved,
	 * among themselves; the rest keep their place.
	 *
	 * A set joined from more than two parts counts one step worse: each join is a guess, and
	 * those CD splits are mostly old cinema-cut rips. The Two Towers' first pick was one of four
	 * parts whose numbers were wrong (its second part was the film's last hour) and "really bad"
	 * (a friend, 2026-11-16); its length looked right only by chance. Among equals, a file named
	 * like the copy playing (EXTENDED, RARBG, BluRay…) goes first, then single files, then fewer parts.
	 */
	function byCut(list: SubOption[], length: number): SubOption[] {
		if (!(length > 600)) return list;
		const parts = (s: SubOption) => Number(s.fileName.match(/\((\d+) parts joined\)$/)?.[1] ?? 1);
		const fits = (s: SubOption) => {
			const early = length - s.lastAt!;
			if (s.lastAt! > length * 1.05 + 60) return 3;
			const byLength = early <= 16 * 60 ? 0 : early <= 35 * 60 ? 1 : 2;
			return Math.min(3, byLength + (parts(s) > 2 ? 1 : 0));
		};
		// The copy's release words, leaving out the title's own ("the", "lord", "rings"…).
		const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
		const titleWords = new Set(words(videoTitle));
		const copyWords = new Set(words(activeFile?.name ?? '').filter((w) => !titleWords.has(w) && !/^(19|20)\d\d$/.test(w) && w !== 'mkv' && w !== 'mp4'));
		const named = (s: SubOption) => words(s.fileName).filter((w) => copyWords.has(w)).length;
		// Made for this very release (three of its words or more, "EXTENDED.1080p.BluRay.H264.AAC-RARBG"):
		// within a long credit roll it's as good as it gets. Return of the King's ended 16.3 minutes
		// early and went fifth, behind ones a few seconds apart from it after the halfway break.
		const rank = (s: SubOption) => (named(s) >= 3 && fits(s) <= 1 ? 0 : fits(s));
		const timed = list.filter((s) => s.lastAt);
		const ordered = [...timed].sort((a, b) => rank(a) - rank(b) || named(b) - named(a) || parts(a) - parts(b));
		let next = 0;
		return list.map((s) => (s.lastAt ? ordered[next++] : s));
	}

	/* --------------------------------------------------------------- content state */

	let loading = $state(true);
	let loadingStatus = $state('');
	/** Plain-English stage for problem reports (never the playful loadingStatus). */
	let loadingStage = $state('');
	let loadingSince = 0;
	/** Diagnostic wording for reports (not translated as screen text). */
	const diag = (text: string) => text;
	function noteLoading(stage: string) {
		loadingStage = stage;
		loadingSince = performance.now();
	}
	let problem = $state('');
	let debugInfo = $state('');
	/** What Stream info shows: the same notes, without Showbox's raw provider chatter (streamInfo.ts). */
	const shownDebugInfo = $derived(streamInfoText(debugInfo));
	/** Adds a note once: a repeated fatal error (three decoder failures in a row) is not said three times. */
	function appendDebug(note: string) {
		const text = note.trim();
		if (!text) return;
		const parts = debugInfo ? debugInfo.split(' | ') : [];
		if (!parts.includes(text)) debugInfo = debugInfo ? `${debugInfo} | ${text}` : text;
	}
	let streamUrl = $state('');
	let videoTitle = $state('');
	/** The title alone, without the episode after it ("Bleach S1E4"). */
	const bareTitle = () => videoTitle.replace(/ S\d+E\d+$/, '');
	let showType = $state<'movie' | 'tv'>('movie');
	let shareKey = $state('');
	/** The show's own share. `shareKey` follows the episode playing, which may come from another. */
	let mainShareKey = '';
	let needsLogin = $state(false);
	let loggedIn = $state(false);
	let watchPosterUrl = $state('');
	let hlsInstance: Hls | null = null;
	/** dash.js MediaPlayer for DASH copies (Movy): same video element, its own quality track. */
	let dashInstance: any = null;
	let dashAudioTracks: any[] = [];
	/** The last time the player was set up: what for, and (`video`/`resumeAt`/`at`) which episode and from where. */
	let lastPlayerLoad: { url: string; nonce: number; video: HTMLVideoElement; key: string; resumeAt: number; at: number } | null = null;

	let movieFiles = $state<FileOption[]>([]);
	let episodes = $state<Episode[]>([]);
	let seasons = $state<number[]>([]);
	let activeSeason = $state(1);
	let activeEpisode = $state<Episode | null>(null);
	let activeQuality = $state('');
	// Different cuts on one provider can share a file number. Track the provider key as well.
	let activeChoice = $state.raw<FileOption | null>(null);
	const activeFileFid = $derived(activeChoice?.fid ?? 0);
	let preferredQuality = $state(playerPrefs.quality);
	/** The episodes sidebar starts hidden after Watch: the Episodes button opens it. */
	let sidebarOpen = $state(false);

	/**
	 * An Android phone turns sideways while a video plays, then gives the screen back. In a browser's tab it may only
	 * turn in full screen, so going into full screen asks again (the fullscreenchange listener further down). It stays
	 * sideways there while the next episode loads.
	 */
	const turnsSideways = $derived.by(() => (Boolean(streamUrl) || isFullscreen) && !away && !miniMode && !tvMode && !downloadMode);
	$effect(() => {
		if (!turnsSideways) return;
		void lockWatchLandscape();
		return () => unlockWatchOrientation();
	});

	function toggleEpisodes() {
		sidebarOpen = !sidebarOpen;
		if (sidebarOpen) castOpen = false;
	}
	let loadingEpisode = $state(false);
	let changingQuality = $state(false);
	let qualityTimer: ReturnType<typeof setTimeout> | null = null;
	let prevStreamUrl = '';
	let previousChoice: FileOption | null = null;
	let prevQuality = '';
	let previousTime = 0;
	let previousPaused = false;
	let previousPicked = false;
	let previousDebug = '';
	let acceptCopy: (() => void) | null = null;

	function copyReady() {
		if (!acceptCopy || changingQuality) return;
		if (qualityTimer) clearTimeout(qualityTimer);
		qualityTimer = null;
		prevStreamUrl = '';
		const accept = acceptCopy;
		acceptCopy = null;
		accept();
	}

	function restoreCopy() {
		if (qualityTimer) clearTimeout(qualityTimer);
		qualityTimer = null;
		acceptCopy = null;
		handPickedSwitch = previousPicked ? episodeSwitch : -1;
		debugInfo = previousDebug;
		skipResume = false;
		streamNonce++;
		seekAfterLoad = previousTime;
		loadPaused = previousPaused;
		streamUrl = prevStreamUrl;
		activeChoice = previousChoice;
		activeQuality = prevQuality;
		prevStreamUrl = '';
	}
	let qualityToast = $state('');
	let qualityToastTimer: ReturnType<typeof setTimeout> | null = null;
	let glitchHint = $state(false);
	let glitchHintFor = '';
	let glitchHintTimer: ReturnType<typeof setTimeout> | null = null;
	function showGlitchHint() {
		const key = activeFile ? copyKey(activeFile) : streamUrl;
		if (!key || glitchHintFor === key || miniMode) return;
		glitchHintFor = key;
		glitchHint = true;
		if (glitchHintTimer) clearTimeout(glitchHintTimer);
		glitchHintTimer = setTimeout(() => { glitchHint = false; glitchHintTimer = null; }, 7000);
	}

	let febboxSubs = $state<SubOption[]>([]);
	/** Set by a cut switch; once the new cut's duration arrives, pick its matching subtitles. */
	let cutSubsPending = $state(false);
	let cutSubsOldDuration = 0;
	let cutSubsLanguage = '';
	let loadingSubs = $state(false);
	let activeSubFid = $state('');
	let activeSubUrl = $state('');
	let activeSubFileName = $state('');
	let activeSubLang = $state('');
	/** Their language by its plain name ("Portuguese"); '' when nothing says: a file of your own, or ones that came back with a saved place. */
	let activeSubLanguage = '';
	/** Captions being made from this copy's audio (server/autoCaptions.ts): for the copy+track they are for. */
	let autoCaption = $state<{ key: string; state: 'asked' | 'error'; progress: number; etaSeconds?: number; error?: string } | null>(null);
	let autoCaptionPoll: ReturnType<typeof setTimeout> | undefined;
	/** A job the viewer turned Off/chose another subtitle over: finish it, add its option, don't turn it on. */
	let autoCaptionDismissed = '';
	/** A subtitle file picked from the computer (Upload subtitle file), whole. */
	let uploadedSubText = '';
	let episodeNames = $state<Record<number, string>>({});

	interface CastMember { id: number; source?: 'tmdb' | 'anilist'; name: string; character: string; photo: string | null; age?: number }
	let castMembers = $state<CastMember[]>([]);
	let castOpen = $state(false);
	let loadingCast = $state(false);
	let castLang = $state<'auto' | 'sub' | 'dub'>('auto');
	let creditsTab = $state<'cast' | 'music'>('cast');
	let creditsChoice: HTMLElement | undefined = $state();
	let songCredits = $state<{ title: string; artist: string; at: string }[]>([]);
	/** The soundtrack album the songs come from, when no site lists them by scene. */
	let songCreditsAlbum = $state('');
	let songCreditsStatus = $state<'loading' | 'ready' | 'error'>('ready');

	$effect(() => {
		if (!castOpen || creditsTab !== 'music') return;
		const title = lastResolveArgs?.title ?? bareTitle();
		const year = lastResolveArgs?.year ?? '';
		const ep = showType === 'tv' ? activeEpisode : null;
		songCredits = [];
		songCreditsAlbum = '';
		songCreditsStatus = 'ready';
		if (!title || !year || (showType === 'tv' && !ep)) return;
		const params = new URLSearchParams({ mode: 'scenes', title, year });
		if (ep) {
			params.set('season', String(ep.season));
			params.set('episode', String(ep.episode));
			if (ep.airDate) params.set('date', ep.airDate);
			const overall = isAnime && episodeListWhole && ep.season > 0 ? overallEpisodeNumber(ep) : 0;
			if (overall) params.set('overall', String(overall));
		}
		const controller = new AbortController();
		songCreditsStatus = 'loading';
		fetch(`/api/music?${params}`, { signal: controller.signal })
			.then(response => { if (!response.ok) throw Error(); return response.json(); })
			.then(result => {
				if (controller.signal.aborted) return;
				songCredits = result.tracks;
				songCreditsAlbum = typeof result.album === 'string' ? result.album : '';
				songCreditsStatus = 'ready';
			})
			.catch(() => { if (!controller.signal.aborted) songCreditsStatus = 'error'; });
		return () => controller.abort();
	});

	async function toggleCredits() {
		castOpen = !castOpen;
		if (!castOpen) return;
		sidebarOpen = false;
		if (tvMode || padActive()) {
			await tick();
			creditsChoice?.focus({ preventScroll: true });
		}
	}

	function songStart(at: string): number | null {
		if (!/^\d{2}:[0-5]\d:[0-5]\d$/.test(at)) return null;
		return at.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
	}

	const timedSongCredits = $derived(songCredits.map(song => ({ ...song, start: songStart(song.at) })));
	const currentSongStart = $derived.by(() => {
		let latest = -1;
		for (const { start } of timedSongCredits) {
			if (start !== null && start <= currentTime && start > latest) latest = start;
		}
		return latest;
	});

	function jumpToSong(at: number) {
		if (!videoEl || switchingEpisode || !Number.isFinite(videoEl.duration) || at >= videoEl.duration) return;
		seekTo(at);
	}
	let preferredAudioName = $state('');
	/**
	 * How subtitles look, picked in the captions menu and kept on this device: the dark box behind
	 * them or plain white text with an outline, and their size.
	 */
	const SUB_LOOK = 'catalog:subLook';
	const SUB_SIZES = [
		{ key: 'small', label: 'S', rem: 1.15 },
		{ key: 'normal', label: 'M', rem: 1.4 },
		{ key: 'large', label: 'L', rem: 1.8 },
		{ key: 'huge', label: 'XL', rem: 2.3 }
	] as const;
	// `styled`: anime subtitles' signs and songs drawn as made (styledSubs.ts), or as plain lines.
	type SubLook = { box: boolean; size: string; bold: boolean; styled: boolean };
	let subLook = $state<SubLook>({ box: true, size: 'normal', bold: false, styled: true });
	try {
		const kept = JSON.parse(localStorage.getItem(SUB_LOOK) ?? 'null') as Partial<SubLook> | null;
		if (kept && typeof kept.box === 'boolean' && kept.size !== undefined && SUB_SIZES.some((s) => s.key === kept.size)) {
			subLook = { box: kept.box, size: kept.size, bold: kept.bold === true, styled: kept.styled !== false };
		}
	} catch {}
	function setSubLook(change: Partial<SubLook>) {
		subLook = { ...subLook, ...change };
		try {
			localStorage.setItem(SUB_LOOK, JSON.stringify(subLook));
		} catch {}
	}
	const subFontSize = $derived(`${SUB_SIZES.find((s) => s.key === subLook.size)?.rem ?? 1.4}rem`);

	/**
	 * Automatic subtitle timing (src/lib/subtitleSync.ts): on unless turned off in the captions
	 * menu, kept on this device. It hears the video and moves the delay to where the subtitles
	 * match the talking, part by part — only when it's sure.
	 */
	let subAutoSync = $state(playerPrefs.autoTiming);

	/** Reset: back to auto-timing's delay when it has one, else no delay. */
	function resetSubtitleDelay() {
		// Live: back to the delay heard from the commentary.
		if (liveMode && liveAutoDelay !== null) {
			liveDelayByHand = false;
			subtitleDelay = liveAutoDelay;
			return;
		}
		subDelayByHand = false;
		if (!(subAutoSync && subSync?.backToTiming())) subtitleDelay = 0;
	}
	/**
	 * The delay moved with the Timing buttons: auto-timing leaves it there from now on, for these
	 * subtitles on this copy, kept with the saved place (owner, 2026-11-16: it put it back). Reset
	 * and Retime hand it back to auto-timing; other subtitles, an episode or a copy start afresh.
	 */
	let subDelayByHand = $state(false);
	function moveDelayByHand(by: number) {
		// In a live channel a manual change wins over the commentary's automatic delay, even before
		// the first answer has arrived.
		if (liveMode) liveDelayByHand = true;
		if (!subDelayByHand && subAutoSync && subtitleRate !== 1) {
			const at = videoEl?.currentTime ?? 0;
			subtitleDelay = at - subTimeAt(at);
		}
		subDelayByHand = true;
		subtitleDelay = Math.round((subtitleDelay + by) * 10) / 10;
	}
	function toggleAutoSync() {
		subAutoSync = playerPrefs.autoTiming = !subAutoSync;
	}
	/** Retime (captions menu): auto-timing starts over on the subtitles showing, from 0 s. */
	function retimeSubs() {
		const hint = subSync?.listeningTiming;
		showCaptions = false;
		subtitleDelay = 0;
		subtitleRate = 1;
		subDelayByHand = false;
		// A sound track that couldn't be fetched before is tried again.
		soundTrackFailed = '';
		subSync?.retime();
		// The words are heard again too. Before, the player kept asking for the answer it already had
		// (every 10 s for up to 10 minutes after the subtitles went on) and put it back seconds after
		// Retime: The Hunger Games stayed out of time however often it was pressed (owner, 2026-12-04).
		wordAsked = '';
		wordRound++;
		if (subtitlesOn && subAutoSync && activeSubUrl) void askWordTiming(activeSubUrl, true, hint);
		clearTimeout(timingSubsTimer);
		timingSubs = timingHere();
		// Up to two minutes of being seen, asked for as it is (see timingNoteShows).
		timingSaidFor = timingKey();
		timingNoteLeft = 6_000;
	}
	/*
	 * Fit unless Fill is picked (owner, 2026-11-15: "fill is only good in some scenarios"; it crops
	 * the picture's edges). A phone held upright: always Fit. Fill cropped a film to a narrow strip
	 * of its middle there (2026-11-08). Sideways, the choice applies.
	 */
	let videoFit = $state(playerPrefs.fit);
	let portrait = $state(false);
	$effect(() => {
		const tall = window.matchMedia('(orientation: portrait)');
		const note = () => (portrait = tall.matches);
		note();
		tall.addEventListener('change', note);
		return () => tall.removeEventListener('change', note);
	});
	const shownFit = $derived(portrait ? 'contain' : videoFit);

	function chooseFit(fit: 'contain' | 'cover') {
		videoFit = playerPrefs.fit = fit;
	}



	let libraryEntryId = $state<number | null>(null);
	let libraryEntryStatus = $state('');
	/** Your rating of it (null: not rated), for "Rate it" when it's finished. */
	let libraryEntryRating = $state<number | null>(null);
	let libLastSeason = $state(0);
	let libLastEpisode = $state(0);
	let addingToLibrary = $state(false);
	let watchedEpisodeMap = $state<Map<string, number>>(new Map());
	let autoplayNext = $state(playerPrefs.autoplay);
	/** Paused by the sleep timer: says so until it's played again. */
	let slept = $state(false);
	let autoplayFired = false;
	/** Autoplay, unless the sleep timer stops at the end of this episode. */
	const goesOn = $derived(autoplayNext && !sleepTimer.atEnd && !slept);
	let skipResume = false;
	/** Opened with Start over (`over=1`, the TV's title page): the first video plays from its start, with its subtitles kept. */
	let startOver = startParams.get('over') === '1';
	let switchingEpisode = false;
	/** The video's address when the switch began: a different one playing means the next episode is on. */
	let switchFromSrc = '';
	/**
	 * The episode before is still in the video while another loads (its picture, its sound
	 * downloaded): hidden, and it won't play. It used to: pressing play while a new episode waited
	 * on Movy played the old one under the new one's name and "Loading episode".
	 */
	let oldPicture = $state(false);
	let refreshingStream = false;
	/** Bumped to reload the player even when a fresh link comes back identical. */
	let streamNonce = $state(0);
	/**
	 * Long video pieces come in short parts through the relay (relayPieces.ts). If a video in
	 * parts gets stuck or fails, it's reloaded with its pieces whole — exactly as before parts
	 * existed — for the rest of this visit, so the change can never leave a video worse off.
	 */
	let piecesWhole = false;
	const withPieces = (url: string) => (piecesWhole && url.startsWith('/api/watch/relay?') ? `${url}&whole=1` : url);
	let streamRefreshes = 0;
	let lastRefreshAt = 0;
	let stalledOut = $state(false);
	let stallTimer: ReturnType<typeof setInterval> | null = null;
	let stallSince = 0;
	/** Since when in this stall there's been enough loaded to play on with (0: there isn't). */
	let stallLoadedSince = 0;
	/** Steps taken past a stalled picture with plenty loaded (checkStall): 0–3. */
	let stallSteps = 0;
	let stallReloaded = false;
	let stallSeekNudged = false;
	let lastBytesAt = 0;
	let mediaRecoveredAt = 0;
	let nextPrefetchKey = '';
	let resolveFailed = $state(false);

	/** `mixed`: the story goes on over the song (see storyDuring). */
	interface SkipSegment { type: 'intro' | 'recap' | 'credits'; start: number; end: number; mixed?: boolean; }
	/** The skip sites' and what comparing sound found; `skipSegments` adds the credit roll seen in the pictures. */
	let skipBase = $state.raw<SkipSegment[]>([]);
	/** Where the black credit roll begins (lookForRoll below); null: none seen. */
	let creditRoll = $state<number | null>(null);
	// (Worked out afresh each time: the roll's first guess, from the few pictures there are at first, used to
	// stay for good. The Fellowship of the Ring's credits began minutes late, 2026-12-16.)
	const skipSegments = $derived.by(() => withCreditRoll(skipBase, creditRoll, duration));
	let skipLookupKey = '';
	let seekAfterLoad = 0;
	let restoreSub: { fileName: string; language: string; delay: number } | null = null;
	let resumeSeason = 0;
	let resumeEpisode = 0;
	let query = $state('');
	let results = $state<Result[]>([]);
	let searching = $state(false);
	let searched = $state(false);
	let resolving = $state(false);
	let isAuto = false;
	let lastResolveArgs = $state<{ title: string; type: string; year: string; tmdb?: string } | null>(null);
	let resolvedTmdbId = 0;
	const progressIdentity = () => ({ tmdbId: resolvedTmdbId, year: lastResolveArgs?.year ?? '' });

	let videos: (HTMLVideoElement | undefined)[] = $state([]);
	let videoSlot = $state(0);
	const videoEl = $derived(videos[videoSlot]);

	const seasonEpisodes = $derived(episodes.filter((ep) => ep.season === activeSeason));

	let allFilms = $state<Film[]>([]);
	const showFilms = $derived(filmsBeside(allFilms, episodes));
	/** An anime: its OVAs go between its episodes. */
	let showIsAnime = $state(false);
	let filmMenu = $state<{ x: number; y: number; film: Film } | null>(null);

	function shortFilmTitle(filmTitle: string): string {
		const base = (lastResolveArgs?.title ?? '').trim();
		if (!base) return filmTitle;
		const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
		const bn = norm(base);
		const fn = norm(filmTitle);
		if (fn.startsWith(bn) && filmTitle.length > base.length + 2) {
			// Find where the prefix ends in the original string by matching tokens.
			const baseWords = bn.split(' ').length;
			const parts = filmTitle.match(/[a-z0-9]+|[^a-z0-9]+/gi) ?? [];
			let seenWords = 0;
			let cut = 0;
			for (const part of parts) {
				cut += part.length;
				if (/[a-z0-9]/i.test(part)) {
					seenWords++;
					if (seenWords === baseWords) break;
				}
			}
			const rest = filmTitle.slice(cut).replace(/^[\s:–—-]+/, '').trim();
			if (rest.length >= 2) return rest[0].toUpperCase() + rest.slice(1);
		}
		return filmTitle;
	}

	/** Plays one of the show's films. (Without `auto` it's the search page, with the film's name in the box.) */
	const filmHref = (film: Film) =>
		`/watch?${new URLSearchParams({ title: film.title, type: 'movie', ...(film.year ? { year: String(film.year) } : {}), auto: '1' })}`;

	function openFilmMenu(event: MouseEvent, film: Film) {
		event.preventDefault();
		event.stopPropagation();
		epMenu = null;
		filmMenu = { x: Math.min(event.clientX, window.innerWidth - 210), y: Math.min(event.clientY, window.innerHeight - 160), film };
	}

	async function markFilm(film: Film, watched: boolean) {
		filmMenu = null;
		const show = (seen: boolean) => (allFilms = allFilms.map((f) => (f.id === film.id ? { ...f, watched: seen } : f)));
		show(watched);
		const kept = await fetch('/api/watch/progress', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				title: film.title,
				type: 'movie',
				watched,
				tmdbId: film.id,
				year: film.year ? String(film.year) : ''
			})
		}).catch(() => null);
		if (kept?.ok) return;
		show(!watched);
		showQualityToast("That didn't work. Try again.");
	}
	$effect(() => {
		const args = lastResolveArgs;
		allFilms = [];
		showIsAnime = false;
		if (!args || showType !== 'tv' || !args.title) return;
		let stale = false;
		const params = new URLSearchParams({ title: args.title, ...(args.year ? { year: args.year } : {}) });
		fetch(`/api/tv/films?${params}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((found: { anime: boolean; films: Film[] } | null) => {
				if (stale || !found) return;
				allFilms = found.films;
				showIsAnime = found.anime;
			})
			.catch(() => {});
		return () => {
			stale = true;
		};
	});

	const playerSeasons = $derived(showFilms.length && !seasons.includes(0) ? [...seasons, 0] : seasons);

	const extras = $derived.by(() => {
		if (activeSeason <= 0) return;
		const next = seasons.find((s) => s > activeSeason);
		return extrasAfter(seasonEpisodes, showFilms, episodes.filter((e) => e.season === 0), {
			anime: showIsAnime,
			nextSeason: episodes.find((e) => e.season === next && e.airDate)?.airDate,
			nameOf
		});
	});

	// HEVC copies only where this TV or computer can play them.
	// Showbox is optional (owner, 2026-11-04): not signed in to Febbox, its copies are left out
	// whenever another source has the title, so that one just plays; only a title nothing else has
	// keeps them (and asks for the sign-in).
	const currentFiles = $derived.by(() => {
		// (Each copy once: the same one twice in a list closes the player, "each_key_duplicate", as happened to
		// a friend with Jack and the Cuckoo-Clock Heart. So no list here that comes from outside goes by its names.)
		const seen = new Set<string>();
		const once = (f: FileOption) => {
			const id = `${f.fid}|${f.shareKey ?? ''}`;
			return !seen.has(id) && Boolean(seen.add(id));
		};
		const all = (showType === 'tv' && activeEpisode ? activeEpisode.files : movieFiles).filter((f) => nativeCopy(f) && playableHere(f) && once(f));
		const others = all.filter((f) => f.source);
		return loggedIn || !others.length ? all : others;
	});

	const hasCuts = $derived(showType === 'movie' && currentFiles.some(f => cutOf(f)));
	/** Cut names (Theatrical, Extended...) only when the copies really include more than one cut. */
	const cutLabels = $derived(showType === 'movie' && showsCuts(currentFiles));
	let inCinemas = $state(false);
	const cameraWarning = $derived(showType === 'movie' && !sportsMode && movieWarning(currentFiles, inCinemas));
	function canReplaceCut(before: FileOption, next: FileOption) {
		if (!hasCuts) return true;
		if (before.source && !cutOf(before)) return !cutOf(next);
		return sameMovieCut(before, next);
	}
	/**
	 * The same for a copy that takes over while the picture plays (promoteCopy): only two named cuts can
	 * differ. Other sources seldom name theirs; those are told apart by their length, which has to match.
	 */
	const canTakeOver = (before: FileOption, next: FileOption) => !cutOf(before) || !cutOf(next) || cutOf(before) === cutOf(next);

	/* --------------------------------------------------------------- player control state */

	let playing = $state(false);
	let currentTime = $state(0);
	let duration = $state(0);
	let volume = $state(1);
	let muted = $state(false);
	let bufferedEnd = $state(0);
	/**
	 * What the computer has downloaded of this episode (7Movies and Movy: episodeDownloads.ts), as
	 * time ranges, drawn as a lighter shade on the bar. A TV holds only a minute or two of video
	 * (its memory), so its own buffered part stops short; the computer can hold the whole episode,
	 * and this shows how far it can play without waiting on the source.
	 */
	let heldRanges = $state<{ start: number; end: number }[]>([]);
	/** For the stats: how much of it the computer has, and how many pieces it's downloading now. */
	let heldCount = $state({ held: 0, total: 0, going: 0 });
	let gainNode: ReturnType<typeof createPlayerGain> | undefined = $state.raw();
	let audioCtx: AudioContext | undefined;
	let audioSource: MediaElementAudioSourceNode | undefined;
	/** This video's sound can't go through the page's audio (another site's file without CORS): it would be silent there. */
	let soundBlocked = $state(false);
	const SPEEDS = [
		{ value: 0.25, label: '0.25x' },
		{ value: 0.5, label: '0.5x' },
		{ value: 0.75, label: '0.75x' },
		{ value: 1, label: 'Normal' },
		{ value: 1.25, label: '1.25x' },
		{ value: 1.5, label: '1.5x' },
		{ value: 1.75, label: '1.75x' },
		{ value: 2, label: '2x' }
	];
	/** The speed in an address: the big player's goes with it into the mini player, and back. */
	const speedIn = (params: URLSearchParams) => SPEEDS.find(({ value }) => String(value) === params.get('rate'))?.value ?? 1;
	let playbackRate = $state(speedIn(startParams));
	/** Watching together, everyone goes at normal speed. */
	const speed = $derived(inCompany() ? 1 : playbackRate);
	// It stays on for the next episode and in another copy: a video that loads begins at its `defaultPlaybackRate`.
	$effect(() => {
		for (const video of videos) if (video) video.defaultPlaybackRate = video.playbackRate = speed;
	});
	let brightness = $state(100);
	onMount(() => {
		const saved = Number(localStorage.getItem('catalog:video-brightness') ?? 100);
		if (Number.isFinite(saved)) brightness = Math.min(200, Math.max(50, Math.round(saved)));
	});
	function setBrightness(value: number) {
		brightness = Math.min(200, Math.max(50, Math.round(value)));
		try { localStorage.setItem('catalog:video-brightness', String(brightness)); } catch {}
	}
	let isFullscreen = $state(false);

	let showControls = $state(true);
	let controlsTimer: ReturnType<typeof setTimeout> | null = null;
	let cursorIdle = $state(false);
	let cursorTimer: ReturnType<typeof setTimeout> | null = null;
	/** When the mouse last moved over the player (performance.now()). */
	let lastPointerMove = 0;
	/** The window itself fills the screen (a browser's F11), as good as fullscreen for the cursor. */
	let windowFillsScreen = $state(false);
	let showSettings = $state(false);
	let showCaptions = $state(false);
	let feedbackOpen = $state(false);
	let feedbackText = $state('');
	let feedbackSending = $state(false);
	let feedbackStatus = $state('');
	let feedbackError = $state(false);
	let feedbackBox = $state<HTMLTextAreaElement | null>(null);
	/*
	 * On a TV the subtitles menu opens on what's picked (the subtitles on, else Off), not at its
	 * bottom: Up from the bar landed on the Look buttons, and every choice was a long way up.
	 */
	$effect(() => {
		if (!showCaptions || !tvMode) return;
		untrack(() =>
			tick().then(() => {
				const menu = document.querySelector<HTMLElement>('.popup-captions');
				const here = menu?.querySelector<HTMLElement>('.popup-item.active') ?? menu?.querySelector<HTMLElement>('button');
				here?.focus();
			})
		);
	});
	let showFilePicker = $state(false);
	// The menus at the bottom close the sources menu at the top, as it closes them.
	$effect(() => {
		if (showSettings || showCaptions) untrack(() => (showFilePicker = false));
	});
	let inPiP = $state(false);
	let seeking = $state(false);
	let seekPreview = $state(-1);
	let seekTarget = $state(-1);
	let buffering = $state(false);
	let isVideoSeeking = $state(false);
	let clickTimeout: ReturnType<typeof setTimeout> | null = null;
	let progressSaveTimer: ReturnType<typeof setInterval> | null = null;

	let progressBarEl: HTMLDivElement | undefined = $state();
	let playerPageEl: HTMLDivElement | undefined = $state();

	/**
	 * `text` is already-escaped HTML (only i/b/u survive); `top` came from an {\an8}-style tag; `song`: a song's words
	 * or a sign on screen (by its style in the file), not anyone talking; `fragment`: a positioned karaoke syllable,
	 * drawn only by libass, never as a plain caption line.
	 */
	interface Cue { start: number; end: number; text: string; top: boolean; song?: boolean; fragment?: boolean; }
	let subtitleCues = $state<Cue[]>([]);
	let subtitlesOn = $state(false);
	let subtitleDelay = $state(0);
	const captionVideo = $derived(desktopClient && !oldPicture && !problem ? youtubeCaptionId(streamUrl) : '');
	let youtubeSubs = $state.raw<ReturnType<typeof youtubeCaptionOptions>>([]);
	let findingYoutubeSubs = $state(false);
	let captionRetry = $state(0);
	let captionCheckedAt = 0;
	$effect(() => {
		const id = captionVideo;
		void captionRetry;
		youtubeSubs = [];
		findingYoutubeSubs = !!id;
		if (!id) return;
		const abort = new AbortController();
		fetch(`/api/youtube/hls/${id}/captions.json`, {method:'POST', headers:{'Content-Type':'application/json'}, signal:abort.signal})
			.then(async r => r.ok ? youtubeCaptionOptions(id, await r.json()) : [])
			.then(options => { if (!abort.signal.aborted && id === captionVideo) youtubeSubs = options; })
			.catch(() => {}).finally(() => { if (!abort.signal.aborted) { findingYoutubeSubs = false; captionCheckedAt = Date.now(); } });
		return () => {
			abort.abort();
			if (activeSubUrl.startsWith(`youtube-asr:${id}:`)) {
				noSubs();
			}
		};
	});

	/**
	 * A YouTube copy's whole length (src/routes/api/youtube/hls/[id]/[file]: length.json). Its
	 * playlists grow while the hidden YouTube window keeps the video, so the video's own length is
	 * only what's kept so far: the bar crept up a few seconds at a time (owner, 2026-11-26). The bar
	 * shows this instead, and the kept part as what's loaded.
	 */
	let youtubeKnown = $state({ id: '', length: 0 });
	const youtubeStreamId = $derived(youtubeCaptionId(streamUrl));
	const youtubeLength = $derived(youtubeKnown.id === youtubeStreamId ? youtubeKnown.length : 0);
	/** From where to where a YouTube copy's list goes, asked as it opens (any other video's: all of it). */
	async function youtubeListed(): Promise<{ from: number; until: number }> {
		const all = { from: 0, until: Infinity };
		const id = youtubeStreamId;
		if (!id) return all;
		const answer = await fetch(streamUrl.replace('main.m3u8', 'length.json')).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (!answer) return all;
		youtubeKnown = { id, length: answer.duration };
		return answer;
	}
	/** Whether a YouTube copy's list doesn't have this moment: it can begin part way, and ends where it's kept so far. */
	function youtubeWithout(target: number): boolean {
		const listed = youtubeStreamId && !startingVideo ? (hlsInstance?.levels[0]?.details?.fragments.filter((piece) => !piece.gap) ?? []) : [];
		if (!listed.length) return false;
		const end = listed.at(-1)!.end;
		return target < listed[0].start - 1 || (target > end - 1 && end < youtubeLength - 1);
	}
	/** A YouTube copy opened again to be watched from `target` on: the hidden YouTube window moves there. */
	function openYoutubeAt(target: number) {
		const length = youtubeLength || target + 5;
		const at = Math.max(0.1, Math.min(target, length - 5)); // (0 would mean "the saved place".)
		notePlayerEvent(`YouTube copy opened at ${fmt(at)}`);
		clearTimeout(jumpCheck);
		seekAfterLoad = at;
		seekTarget = (at / length) * 100;
		isVideoSeeking = true;
		loadPaused = userPaused;
		buffering = true;
		streamUrl = `/api/youtube/hls/${youtubeStreamId}/main.m3u8?at=${Math.floor(at)}`;
		streamNonce++;
	}
	/** Still coming in: its list grows, so preview pictures gathered from it would stop part way. */
	const youtubeComing = () => Boolean(youtubeStreamId && hlsInstance?.levels[0]?.details?.live);

	/** The video's length: a YouTube copy's whole length while it's still being kept, else the video's own. */
	function fullLength(): number {
		const own = videoEl?.duration ?? NaN;
		return youtubeLength > 0 && (!Number.isFinite(own) || own < youtubeLength) ? youtubeLength : own;
	}

	/** None showing, and none to turn on again: another video's, or none picked yet. */
	function noSubs() {
		subtitleCues = [];
		subtitlesOn = false;
		activeSubFid = activeSubUrl = activeSubFileName = activeSubLang = activeSubLanguage = '';
	}

	/** Subtitles off, by hand: they stay off for the show. */
	function captionsOffByHand() {
		subLoads++;
		pendingSub = null;
		subtitlesOn = false;
		// A caption job still being made must not turn captions back on after the viewer said Off.
		if (autoCaption?.state === 'asked') {
			autoCaptionDismissed = autoCaption.key;
			clearTimeout(autoCaptionPoll);
			autoCaptionPoll = undefined;
			autoCaption = null;
		}
		// (Also while the speech model is still loading: Off must cancel a starting live caption.)
		if (liveAutoOn || liveAutoState !== 'off') stopLiveCaptions();
		keepCaptionsOff(true);
	}

	/** Subtitles picked by hand: the show's next episodes start with the same kind. */
	async function chooseSub(sub: SubOption) {
		keepCaptionsOff(false);
		// Choosing a subtitle (or Off) ends live captions; a pending audio job no longer overrides the choice.
		if (liveAutoOn || liveAutoState !== 'off') stopLiveCaptions();
		if (sub.source !== 'Generated' && autoCaption?.state === 'asked') {
			autoCaptionDismissed = autoCaption.key;
			clearTimeout(autoCaptionPoll);
			autoCaptionPoll = undefined;
			autoCaption = null;
		}
		if (sub.check) return passNexusCheck();
		// Generated captions are already on the player's own clock: no leftover delay from another file.
		if (sub.source === 'Generated') {
			subtitleDelay = 0;
			subDelayByHand = false;
		}
		const loaded = await loadSub(sub);
		if (loaded) {
			keepShowSubs(sub);
			timeAfresh();
		} else if (loaded === false) showQualityToast(SUBS_UNREADABLE);
	}
	const SUBS_UNREADABLE = "Those subtitles couldn't be loaded. Try another.";

	/** For other subtitles: the delay of the ones before was for them. */
	function timeAfresh() {
		if (!subAutoSync) return;
		subtitleDelay = 0;
		subDelayByHand = false;
	}

	/** The C key: off, or on again with the ones there were, else the first in the list. */
	function toggleSubtitles() {
		if (subtitlesOn) return captionsOffByHand();
		if (subtitleCues.length) {
			subtitlesOn = true;
			return keepCaptionsOff(false);
		}
		const list = Object.values(subsByLanguage).flat().filter((sub) => !sub.check && !isSignsTrack(sub.fileName || ''));
		const first = (profileSubtitle === 'English' ? list.find((sub) => sub.default) : undefined) ?? list[0];
		if (first) void chooseSub(first);
		else if (youtubeSubs[0]) chooseYoutubeSub(youtubeSubs[0]);
		else openSubtitleMenu(); // (It says whether they're still being looked for.)
	}

	function openSubtitleMenu() {
		// An empty list is usually a lookup that failed; opening the menu asks again.
		if (febboxSubs.length === 0 && !loadingSubs) void fetchSubtitles();
		if (captionVideo && !findingYoutubeSubs && !youtubeSubs.length && Date.now() - captionCheckedAt > 30_000) captionRetry++;
		showCaptions = true;
		showSettings = false;
	}

	/* --------------------------------------------------------------- captions from the audio */

	/** Which copy these captions would be made for (a Showbox file's number, another copy's share key, or a replay). */
	function captionCopyKey(): string {
		// (A replay's versions are different edits with different timings: their captions stay apart.)
		if (replayMode) return `replay:${startParams.get('replay') ?? ''}:${replayVersion}`;
		const file = activeFile;
		return !file ? '' : file.source ? shareOf(file) : `fid:${file.fid}`;
	}

	/** Which sound track of it is playing (its language code, or "default"). */
	function captionAudioKey(): string {
		if (replayMode) return 'en';
		const raw = activeAudioLang() || activeFile?.audio || '';
		const code = languageCodeOf(raw) || raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
		return code || 'default';
	}

	/** The language the profile wants its subtitles in (Settings → Language). */
	function captionTargetCode(): string {
		return languageFromLabel(profileSubtitle)?.code ?? 'en';
	}

	/** The language spoken in what's playing, as best the player knows (for translating to the user's language). */
	function captionSourceCode(): string {
		if (replayMode) return 'en';
		return languageCodeOf(hearing()) || 'en';
	}

	const captionKeyHere = () => `${captionCopyKey()}|${captionAudioKey()}|${captionTargetCode()}`;

	/**
	 * Whether the hidden caption maker can hear this copy's sound track in full and write the
	 * captions in the profile's subtitle language: films, episodes and sports replays whose stream
	 * is a playlist (the sites' HLS replays, Internet Archive's Formula Replays races). A replay
	 * that is one MP4 file is heard live while it plays instead (startLiveCaptions below).
	 */
	function canMakeCaptions(): boolean {
		if (liveMode || downloadMode || !streamUrl) return false;
		if (replayMode) {
			const id = startParams.get('replay') ?? '';
			// (Internet Archive's one-file MP4 replays are huge uploads, some 6-10 GB, and stream with
			// `direct=1`: they are heard from what is playing instead, live captions below. Its HLS
			// replays (Formula Replays races) are playlists and can make captions in full like any.)
			return !videoFromShare(id) && (isPlaylist(streamUrl) || isDashStream(streamUrl));
		}
		return Boolean(activeFile && !activeFile.burnedIn);
	}

	function autoCaptionError(code?: string): string {
		if (code === 'no-speech' || code === 'No speech was found in this audio.') return 'No speech was found in this audio.';
		if (code === 'no-sound' || code === "This copy's sound can't be read for captions.") return "This copy's sound can't be read for captions.";
		if (code === 'unsupported') return 'Making captions needs Catalog on your computer.';
		return "Captions couldn't be made from this audio.";
	}

	/** The audio track hls.js is really playing (its URL on the master), for hearing the exact sound. */
	function captionRendition(): string | undefined {
		if (isDashStream(streamUrl)) return `dash:${hlsActiveAudio}`;
		if (!hlsInstance) return undefined;
		const playing = hlsInstance.audioTrack >= 0 ? hlsInstance.audioTrack : hlsActiveAudio;
		return hlsInstance.audioTracks[playing]?.url || hlsInstance.audioTracks[hlsActiveAudio]?.url || undefined;
	}

	const autoCaptionMakingHere = $derived(Boolean(autoCaption && autoCaption.state === 'asked' && autoCaption.key === captionKeyHere()));

	/** What the player and the subtitles menu say while captions are being made: share done, time left, when they turn on. */
	function autoCaptionStatus(): string {
		const one = autoCaption;
		if (!one) return '';
		const pct = Math.max(0, Math.floor(Number(one.progress) || 0));
		const eta = Math.max(0, Number(one.etaSeconds) || 0);
		if (eta >= 1) {
			const min = Math.max(1, Math.ceil(eta / 60));
			const at = new Date(Date.now() + eta * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			return `Making captions from the audio… ${pct}% · about ${min} min left · captions turn on by themselves around ${at}.`;
		}
		return `Making captions from the audio… ${pct}% · captions turn on by themselves when ready.`;
	}

	function addGeneratedSub(option: SubOption): SubOption {
		const sub: SubOption = { ...option, language: languageOf(option), fileName: option.fileName || option.language, captionKey: captionKeyHere() };
		if (!febboxSubs.some((s) => s.url === sub.url && s.captionKey === sub.captionKey)) febboxSubs = [...febboxSubs, sub];
		return sub;
	}

	async function startAutoCaptions() {
		if (!canMakeCaptions() || !streamUrl) return;
		const copy = captionCopyKey();
		const audioKey = captionAudioKey();
		const language = captionTargetCode();
		const audioLanguage = captionSourceCode();
		const key = `${copy}|${audioKey}|${language}`;
		autoCaptionDismissed = '';
		clearTimeout(autoCaptionPoll);
		autoCaptionPoll = undefined;
		autoCaption = { key, state: 'asked', progress: 0 };
		const answer = await fetch('/api/watch/auto-captions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				copy,
				audio: audioKey,
				language,
				audioLanguage,
				master: streamUrl,
				rendition: captionRendition(),
				show: replayMode ? (videoTitle || bareTitle()) : bareTitle(),
				title: videoTitle,
				duration: Number.isFinite(duration) ? duration : 0
			})
		})
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		if (autoCaption?.key !== key || captionKeyHere() !== key) return;
		if (answer?.option && (answer.state === 'known' || answer.state === 'done')) {
			autoCaption = null;
			await chooseSub(addGeneratedSub(answer.option));
			return;
		}
		if (answer?.state === 'asked') {
			autoCaption = { key, state: 'asked', progress: Number(answer.progress) || 0 };
			pollAutoCaptions(key, copy, audioKey, language);
			return;
		}
		autoCaption = { key, state: 'error', progress: 0, error: autoCaptionError(answer?.state === 'none' ? 'unsupported' : undefined) };
	}

	function pollAutoCaptions(key: string, copy: string, audioKey: string, language: string) {
		clearTimeout(autoCaptionPoll);
		const tick = async () => {
			if (autoCaption?.key !== key) return;
			if (captionKeyHere() !== key) {
				// Another copy/version is playing: check again shortly, and only fetch for this key.
				autoCaptionPoll = setTimeout(tick, 1500);
				return;
			}
			const query = new URLSearchParams({ copy, audio: audioKey, language });
			const state = await fetch(`/api/watch/auto-captions?${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
			if (autoCaption?.key !== key || captionKeyHere() !== key) return;
			if (state?.state === 'done' && state.option) {
				autoCaption = null;
				const option = addGeneratedSub(state.option);
				if (autoCaptionDismissed === key) return;
				await chooseSub(option);
				return;
			}
			if (state?.state === 'error') {
				autoCaption = { key, state: 'error', progress: 0, error: autoCaptionError(state.error) };
				return;
			}
			if (state?.state === 'asked') {
				autoCaption = { key, state: 'asked', progress: Number(state.progress) || autoCaption?.progress || 0, etaSeconds: Number(state.etaSeconds) || undefined };
				autoCaptionPoll = setTimeout(tick, 1500);
				return;
			}
			autoCaption = { key, state: 'error', progress: 0, error: autoCaptionError() };
		};
		autoCaptionPoll = setTimeout(tick, 1000);
	}

	/** Opening the Subtitles menu: an earlier generated file, or one being made, shows there. */
	async function syncAutoCaptions() {
		if (!canMakeCaptions()) return;
		const copy = captionCopyKey();
		const audioKey = captionAudioKey();
		const language = captionTargetCode();
		const key = `${copy}|${audioKey}|${language}`;
		if (autoCaption?.key === key && autoCaption.state === 'asked') {
			// Make sure a poll is actually running (a stopped timer must not freeze the status).
			if (!autoCaptionPoll) pollAutoCaptions(key, copy, audioKey, language);
			return;
		}
		const query = new URLSearchParams({ copy, audio: audioKey, language });
		const state = await fetch(`/api/watch/auto-captions?${query}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		if (captionKeyHere() !== key) return;
		if (state?.state === 'asked') {
			autoCaption = { key, state: 'asked', progress: Number(state.progress) || 0, etaSeconds: Number(state.etaSeconds) || undefined };
			pollAutoCaptions(key, copy, audioKey, language);
		} else if (state?.state === 'done' && state.option) {
			addGeneratedSub(state.option);
		} else if (state?.state === 'error' && state.error) {
			autoCaption = { key, state: 'error', progress: 0, error: autoCaptionError(state.error) };
		} else if (state?.state === 'idle' && autoCaption?.key === key) {
			autoCaption = null;
		}
	}

	/**
	 * Captions made for another copy or replay version never show here: generated options and a
	 * job status are tied to the copy+track (and version) they belong to.
	 */
	$effect(() => {
		const here = captionKeyHere();
		if (febboxSubs.some((s) => s.source === 'Generated' && s.captionKey && s.captionKey !== here)) {
			febboxSubs = febboxSubs.filter((s) => s.source !== 'Generated' || !s.captionKey || s.captionKey === here);
		}
		if (autoCaption && autoCaption.key !== here) {
			clearTimeout(autoCaptionPoll);
			autoCaptionPoll = undefined;
			autoCaption = null;
		}
	});

	$effect(() => {
		if (!showCaptions || !canMakeCaptions()) return;
		// Re-check when the audio track/copy/replay version changes while the menu stays open.
		captionKeyHere();
		untrack(() => void syncAutoCaptions());
	});

	/* --------------------------------------------------- live captions from the sound */

	/**
	 * Live channels and copies whose stream is one plain file (Internet Archive's MP4 replays)
	 * can't be fetched piece by piece for the caption maker above. Instead the player listens to
	 * the sound it is playing: its own audio graph hands over 5 s stretches, the computer's speech
	 * recognizer hears them (the same low-priority native worker) and the words show a moment
	 * later, like captions typed live. Off until asked for; stops when captions are turned off,
	 * another channel or version starts, or the player closes.
	 */
	let liveAutoState = $state<'off' | 'starting' | 'listening' | 'error'>('off');
	let liveAutoNote = $state('');
	let liveAutoProgress = $state(-1);
	let liveAutoOn = $state(false);
	let tapProc: ScriptProcessorNode | null = null;
	let tapSink: GainNode | null = null;
	let tapCarry: Float32Array[] = [];
	let tapCarryLen = 0;
	let tapChunkStart = 0;
	let liveQueue: { samples: Float32Array; start: number }[] = [];
	let liveSending = false;
	let liveAutoGen = 0;
	const LIVE_LISTEN_SECONDS = 4;

	/*
	 * Live channels on HLS: instead of waiting for the sound to pass through the player (which put
	 * captions a chunk behind the picture), the captions come from the channel's own stream a few
	 * segments ahead: the newest piece in its playlist is decoded, heard, and its words are put on
	 * the player's clock at that piece's place in the playlist. The player already sits a few
	 * segments behind the live edge (hls.js's live sync), so the captions are ready before the
	 * picture reaches them, without delaying what is playing. A stream whose pieces can't be read
	 * that way (a plain video file, a separated sound track, an unreadable playlist) falls back to
	 * hearing the playing sound, a short chunk behind.
	 */
	let liveAheadAbort: AbortController | null = null;
	let liveAheadRunning = false;
	let liveTapStarted = false;
	let liveAheadPieces = new Set<string>();
	const liveSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

	function livePlaylistAddress(): string {
		return `/api/live/playlist?ch=${encodeURIComponent(String(liveNow.id))}`;
	}

	/** Same relayed piece, even if one address is relative or its query was reordered. */
	function sameLivePiece(a: string, b: string): boolean {
		try {
			const ua = new URL(a, location.href);
			const ub = new URL(b, location.href);
			if (ua.href === ub.href) return true;
			const pa = ua.searchParams.get('u');
			const pb = ub.searchParams.get('u');
			return Boolean(pa && pb && pa === pb);
		} catch {
			return a === b;
		}
	}

	/** Where hls.js has put a piece in the player's clock (its fragment start and end). */
	function liveFragmentFor(url: string): { start: number; end: number } | null {
		for (const level of hlsInstance?.levels ?? []) {
			for (const frag of level.details?.fragments ?? []) {
				if (frag.gap || !Number.isFinite(frag.start) || !sameLivePiece(frag.url, url)) continue;
				return { start: frag.start, end: Number.isFinite(frag.end) ? frag.end : frag.start + frag.duration };
			}
		}
		return null;
	}

	/** The latest media time hls.js knows about the live playlist (where the next piece starts). */
	function liveWindowEnd(): number | null {
		let end: number | null = null;
		for (const level of hlsInstance?.levels ?? []) {
			for (const frag of level.details?.fragments ?? []) {
				if (Number.isFinite(frag.end) && (end === null || frag.end > end)) end = frag.end;
			}
		}
		return end;
	}

	/** Decode one live piece to 16 kHz mono sound, with the same TS/fMP4 handling as other sound. */
	async function decodeLivePiece(track: SoundTrack, piece: SoundTrack['pieces'][number], signal: AbortSignal): Promise<Float32Array | null> {
		const single: SoundTrack = {
			init: track.init,
			...(track.initRange ? { initRange: track.initRange } : {}),
			pieces: [{ ...piece, at: 0 }],
			duration: piece.length
		};
		const sound = await soundBetween(single, 0, piece.length, 16000, signal).catch(() => null);
		if (!sound?.samples.length || sound.samples.length < 1600) return null;
		return sound.samples;
	}

	async function transcribeLiveSamples(samples: Float32Array, gen: number, signal?: AbortSignal): Promise<{ tokens?: string[]; timestamps?: number[]; durations?: number[] } | null> {
		const body = samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength) as ArrayBuffer;
		const timeout = AbortSignal.timeout(15_000);
		const response = await fetch('/api/watch/auto-captions/live', {
			method: 'POST',
			headers: { 'Content-Type': 'application/octet-stream' },
			body,
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout
		}).catch(() => null);
		if (!response?.ok || gen !== liveAutoGen || !liveAutoOn) return null;
		return ((await response.json().catch(() => null)) as { tokens?: string[]; timestamps?: number[]; durations?: number[] } | null) ?? null;
	}

	/** Put words heard from a future piece on the player's clock where that piece will play. */
	function addAheadLiveCues(cues: { start: number; end: number; text: string }[], pieceStart: number) {
		const now = videoEl?.currentTime ?? pieceStart;
		const added: { start: number; end: number; text: string; top: boolean; auto: boolean }[] = [];
		for (const cue of cues) {
			const text = safeSubHtml(cue.text.trim());
			if (!text) continue;
			let start = pieceStart + cue.start;
			let end = pieceStart + cue.end;
			if (end <= now + 0.05) continue;
			if (start < now + 0.05) start = Math.max(pieceStart, now + 0.05);
			if (end < start + 0.8) end = start + 0.8;
			added.push({ start, end, text, top: false, auto: true });
		}
		if (!added.length) return;
		const at = videoEl?.currentTime ?? 0;
		liveCues = [...liveCues.filter((c) => c.end > at - 120), ...added].sort((a, b) => a.start - b.start);
		// The channel's own cues stay in liveCues for switching back; only the generated ones show now.
		subtitleCues = liveCues.filter((c) => c.auto);
		subtitlesOn = true;
		activeSubFileName = 'Auto-generated subtitles';
	}

	function startLiveAhead(gen: number) {
		if (liveAheadRunning || liveAheadAbort) return;
		liveAheadRunning = true;
		const control = new AbortController();
		liveAheadAbort = control;
		liveAheadPieces = new Set<string>();
		void (async () => {
			// `worked` counts pieces that were read and heard, with words or in silence: quiet
			// stretches are healthy and must not push the captions onto the lagging tap path.
			let worked = 0;
			let missed = 0;
			let lastWorked = Date.now();
			const fallbackAt = Date.now() + 9000;
			const giveUp = () =>
				!liveTapStarted &&
				((!worked && Date.now() >= fallbackAt && missed >= 2) || (worked > 0 && Date.now() - lastWorked > 20000));
			while (gen === liveAutoGen && liveAutoOn && !control.signal.aborted) {
				const track = await readSoundTrack(livePlaylistAddress(), AbortSignal.any([control.signal, AbortSignal.timeout(16_000)])).catch(() => null);
				if (gen !== liveAutoGen || !liveAutoOn || control.signal.aborted) return;
				if (!track?.pieces.length) {
					missed++;
					if (giveUp()) {
						startLiveTap(gen);
						return;
					}
					await liveSleep(2000);
					continue;
				}
				const fresh = track.pieces.filter((piece) => !liveAheadPieces.has(piece.url));
				for (const piece of track.pieces) liveAheadPieces.add(piece.url);
				// On the first pass only the newest piece matters: the older ones are being heard now.
				const todo = !worked && fresh.length > 1 ? fresh.slice(-1) : fresh;
				let after: number | null = null;
				for (const piece of todo) {
					if (gen !== liveAutoGen || !liveAutoOn || control.signal.aborted) return;
					let frag: { start: number; end: number } | null = null;
					const until = Date.now() + 5000;
					while (!frag && Date.now() < until && gen === liveAutoGen && liveAutoOn) {
						frag = liveFragmentFor(piece.url);
						if (!frag) await liveSleep(200);
					}
					if (!frag) {
						const edge: number | null = after ?? liveWindowEnd();
						if (edge === null) {
							missed++;
							continue;
						}
						frag = { start: edge, end: edge + piece.length };
					}
					after = frag.end;
					const samples = await decodeLivePiece(track, piece, AbortSignal.any([control.signal, AbortSignal.timeout(12_000)]));
					if (gen !== liveAutoGen || !liveAutoOn || control.signal.aborted) return;
					if (!samples) {
						missed++;
						continue;
					}
					// The live route takes up to 8 s per request; split longer HLS segments instead of
					// sending a payload it would refuse (which used to fail every piece on 10 s segments).
					const CHUNK = 8 * 16000;
					let anyHeard = false;
					let failedChunk = false;
					for (let from = 0; from < samples.length; from += CHUNK) {
						const part = samples.subarray(from, Math.min(samples.length, from + CHUNK));
						const heard = await transcribeLiveSamples(part, gen, control.signal);
						if (gen !== liveAutoGen || !liveAutoOn || control.signal.aborted) return;
						if (!heard) {
							failedChunk = true;
							break;
						}
						anyHeard = true;
						const offset = from / 16000;
						const words = wordsFromTokens(heard.tokens ?? [], heard.timestamps ?? [], heard.durations ?? [], offset);
						const cues = cuesFromWords(words, samples.length / 16000);
						if (cues.length) addAheadLiveCues(cues, frag.start);
					}
					if (failedChunk || !anyHeard) {
						missed++;
						continue;
					}
					// A piece heard cleanly is progress, whether it had speech or only music/silence.
					worked++;
					missed = 0;
					lastWorked = Date.now();
				}
				if (giveUp()) {
					startLiveTap(gen);
					return;
				}
				await liveSleep(2000);
			}
		})().catch(() => {
			if (gen === liveAutoGen && liveAutoOn && !liveTapStarted && !control.signal.aborted) startLiveTap(gen);
		}).finally(() => {
			// (A stopped session's loop can finish after another one has started: only clear our own.)
			if (liveAheadAbort === control) {
				liveAheadAbort = null;
				liveAheadRunning = false;
			}
		});
	}

	/** Fallback for streams that can't be read ahead: hear the playing sound in short chunks. */
	function startLiveTap(gen: number) {
		if (liveTapStarted || !videoEl) return;
		try {
			ensureGain();
			if (!audioCtx || !audioSource || !videoEl) throw new Error('sound-graph');
			const rate = audioCtx.sampleRate;
			const proc = audioCtx.createScriptProcessor(4096, 1, 1);
			const sink = audioCtx.createGain();
			sink.gain.value = 0;
			audioSource.connect(proc);
			proc.connect(sink);
			sink.connect(audioCtx.destination);
			liveTapStarted = true;
			tapProc = proc;
			tapSink = sink;
			tapCarry = [];
			tapCarryLen = 0;
			tapChunkStart = 0;
			liveQueue = [];
			liveSending = false;
			const want = Math.round(rate * LIVE_LISTEN_SECONDS);
			const mine = gen;
			proc.onaudioprocess = (event) => {
				if (mine !== liveAutoGen || !liveAutoOn) return;
				const v = videoEl;
				if (!v || v.paused || v.ended || v.readyState < 2) {
					tapCarry = [];
					tapCarryLen = 0;
					tapChunkStart = 0;
					return;
				}
				const now = v.currentTime;
				if (!tapCarryLen) tapChunkStart = now;
				else if (Math.abs(now - (tapChunkStart + tapCarryLen / rate)) > 1.6) {
					// A jump or a stall: the sound before it no longer lines up with the clock.
					tapCarry = [];
					tapCarryLen = 0;
					tapChunkStart = now;
				}
				const block = new Float32Array(event.inputBuffer.getChannelData(0));
				tapCarry.push(block);
				tapCarryLen += block.length;
				if (tapCarryLen < want) return;
				const all = new Float32Array(tapCarryLen);
				let at = 0;
				for (const part of tapCarry) {
					all.set(part, at);
					at += part.length;
				}
				const chunk = all.slice(0, want);
				const rest = all.slice(want);
				tapCarry = rest.length ? [rest] : [];
				tapCarryLen = rest.length;
				const start = tapChunkStart;
				tapChunkStart += want / rate;
				let sum = 0;
				for (let i = 0; i < chunk.length; i += 4) sum += chunk[i] * chunk[i];
				const rms = Math.sqrt(sum / Math.max(1, chunk.length / 4));
				if (rms < 0.0012) return;
				if (liveQueue.length >= 2) return; // behind: don't pile up old speech
				liveQueue.push({ samples: to16k(chunk, rate), start });
				void pumpLiveQueue();
			};
		} catch {
			liveTapStarted = false;
			if (gen === liveAutoGen && liveAutoOn) {
				stopLiveCaptions();
				liveAutoState = 'error';
				liveAutoNote = "Auto-generated subtitles couldn't start.";
			}
		}
	}

	function canLiveCaptions(): boolean {
		return offersLiveCaptions({
			playing: Boolean(streamUrl),
			download: downloadMode,
			live: liveMode,
			replay: replayMode,
			sharedReplay: Boolean(videoFromShare(startParams.get('replay') ?? '')),
			canMake: canMakeCaptions()
		});
	}

	/** 48 kHz (or 44.1) mono blocks to 16 kHz for the speech recognizer, averaging each output sample's span. */
	function to16k(samples: Float32Array, rate: number): Float32Array {
		if (rate === 16000) return samples;
		const count = Math.max(1, Math.round((samples.length * 16000) / rate));
		const out = new Float32Array(count);
		const step = rate / 16000;
		for (let i = 0; i < count; i++) {
			const from = Math.floor(i * step);
			const to = Math.min(samples.length, Math.max(from + 1, Math.floor((i + 1) * step)));
			let sum = 0;
			for (let j = from; j < to; j++) sum += samples[j];
			out[i] = sum / Math.max(1, to - from);
		}
		return out;
	}

	function addAutoLiveCues(cues: { start: number; end: number; text: string }[], chunkStart: number) {
		const nowAt = videoEl?.currentTime ?? chunkStart;
		let cursor = Math.max(chunkStart, nowAt - 0.15);
		const added: { start: number; end: number; text: string; top: boolean; auto: boolean }[] = [];
		for (const cue of cues) {
			const text = safeSubHtml(cue.text.trim());
			if (!text) continue;
			const absStart = chunkStart + cue.start;
			const absEnd = chunkStart + cue.end;
			const start = Math.max(absStart, cursor);
			const length = Math.min(4.5, Math.max(1.5, absEnd - absStart));
			const end = Math.max(absEnd, start + length);
			added.push({ start, end, text, top: false, auto: true });
			cursor = end + 0.05;
		}
		if (!added.length) return;
		const now = videoEl?.currentTime ?? 0;
		liveCues = [...liveCues.filter((c) => c.end > now - 120), ...added].sort((a, b) => a.start - b.start);
		// The channel's own cues stay in liveCues for switching back; only the generated ones show now.
		subtitleCues = liveCues.filter((c) => c.auto);
		subtitlesOn = true;
		activeSubFileName = 'Auto-generated subtitles';
	}

	async function pumpLiveQueue() {
		if (liveSending || !liveQueue.length || !liveAutoOn) return;
		liveSending = true;
		const gen = liveAutoGen;
		const item = liveQueue.shift()!;
		try {
			const body = item.samples.buffer.slice(item.samples.byteOffset, item.samples.byteOffset + item.samples.byteLength) as ArrayBuffer;
			const response = await fetch('/api/watch/auto-captions/live', {
				method: 'POST',
				headers: { 'Content-Type': 'application/octet-stream' },
				body,
				signal: AbortSignal.timeout(15_000)
			});
			if (!response.ok) throw new Error(`answered ${response.status}`);
			const heard = (await response.json()) as { tokens?: string[]; timestamps?: number[]; durations?: number[] };
			if (gen !== liveAutoGen || !liveAutoOn) return;
			const words = wordsFromTokens(heard.tokens ?? [], heard.timestamps ?? [], heard.durations ?? [], 0);
			const cues = cuesFromWords(words, item.samples.length / 16000);
			addAutoLiveCues(cues, item.start);
		} catch {}
		if (gen !== liveAutoGen) return;
		liveSending = false;
		if (liveQueue.length && liveAutoOn) void pumpLiveQueue();
	}

	function stopLiveCaptions() {
		liveAutoGen++;
		const listening = liveAutoOn || liveAutoState === 'listening';
		liveAutoOn = false;
		liveAutoState = 'off';
		liveAutoNote = '';
		liveAutoProgress = -1;
		liveAheadAbort?.abort();
		liveAheadAbort = null;
		liveAheadRunning = false;
		liveAheadPieces.clear();
		liveTapStarted = false;
		if (tapProc) {
			try {
				tapProc.onaudioprocess = null;
				audioSource?.disconnect(tapProc);
				tapProc.disconnect();
				tapSink?.disconnect();
			} catch {}
			tapProc = null;
			tapSink = null;
		}
		tapCarry = [];
		tapCarryLen = 0;
		tapChunkStart = 0;
		liveQueue = [];
		liveSending = false;
		if (!listening) return;
		liveCues = liveCues.filter((c) => !c.auto);
		const now = videoEl?.currentTime ?? 0;
		liveCues = liveCues.filter((c) => c.end > now - 300);
		if (activeSubFileName === 'Auto-generated subtitles') {
			if (liveCaptions) {
				// Back to the channel's own captions: the next cue from the stream restores the text.
				activeSubFileName = 'Captions from the channel';
				subtitleCues = liveCues.slice();
				subtitleDelay = savedLiveCaptionDelay();
				subDelayByHand = false;
				liveDelayByHand = false;
			} else if (liveCues.length) subtitleCues = liveCues.slice();
			else noSubs();
		} else if (subtitlesOn) subtitleCues = liveCues.slice();
	}

	/** Choose the channel's own captions again (from the menu while auto-generated subtitles are on). */
	function chooseChannelLiveCaptions() {
		if (liveAutoOn || liveAutoState !== 'off') stopLiveCaptions();
		const channel = liveCues.filter((c) => !c.auto);
		activeSubFid = '';
		activeSubUrl = '';
		activeSubLang = '';
		activeSubLanguage = '';
		activeSubFileName = 'Captions from the channel';
		subtitleCues = channel.slice();
		subtitlesOn = true;
		subtitleDelay = savedLiveCaptionDelay();
		subDelayByHand = false;
		liveDelayByHand = false;
		showCaptions = false;
		keepCaptionsOff(false);
	}

	async function startLiveCaptions() {
		if (!canLiveCaptions() || !videoEl || liveAutoOn || liveAutoState === 'starting') return;
		if (liveAutoState === 'error') liveAutoState = 'off';
		// (The model wait can be long; Off/another channel bumps liveAutoGen and ends this start.)
		const gen = ++liveAutoGen;
		liveAutoState = 'starting';
		liveAutoNote = 'Getting the speech model ready…';
		liveAutoProgress = -1;
		try {
			// The model downloads once, the first time; the status endpoint starts both download and load.
			let ready = false;
			for (let tries = 0; tries < 3600 && gen === liveAutoGen; tries++) {
				const state = (await fetch('/api/watch/auto-captions?model=1')
					.then((r) => (r.ok ? r.json() : null))
					.catch(() => null)) as { model?: string; progress?: number; worker?: string } | null;
				if (gen !== liveAutoGen) return;
				if (!state || state.model === 'error' || state.worker === 'error') throw new Error('speech-model');
				if (state.model === 'downloading') liveAutoProgress = Math.max(0, Math.min(99, Number(state.progress) || 0));
				else if (state.model === 'ready' && state.worker === 'ready') {
					ready = true;
					break;
				} else liveAutoProgress = -1;
				await new Promise((resolve) => setTimeout(resolve, 400));
			}
			if (gen !== liveAutoGen) return;
			if (!ready || !videoEl) throw new Error('speech-model');
			ensureGain();
			if (!audioCtx || !audioSource || !videoEl) throw new Error('sound-graph');
			if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
			// Off/another channel may have stopped this start while the audio context was resuming.
			if (gen !== liveAutoGen) return;
			// These captions come straight from the tapped sound (or ahead of it): no leftover timing.
			subtitleDelay = 0;
			subDelayByHand = false;
			liveDelayByHand = false;
			liveAutoDelay = null;
			timingLive = false;
			// Generated captions replace the channel's own captions while they are on; the channel's
			// cues stay kept (and keep coming in) so it can be chosen again from the menu.
			liveCues = liveCues.filter((c) => !c.auto);
			subtitleCues = [];
			activeSubFid = '';
			activeSubUrl = '';
			activeSubLang = '';
			activeSubLanguage = '';
			activeSubFileName = 'Auto-generated subtitles';
			subtitlesOn = true;
			liveAutoOn = true;
			liveAutoState = 'listening';
			liveAutoNote = '';
			liveAutoProgress = -1;
			showCaptions = false;
			keepCaptionsOff(false);
			liveAheadPieces = new Set<string>();
			liveTapStarted = false;
			// A live HLS channel (its playlist address, not a direct video file) is heard ahead of the
			// picture (see startLiveAhead); anything else hears the playing sound.
			if (liveMode && !livePluto && liveNow.id > 0 && streamUrl === livePlaylistAddress()) startLiveAhead(gen);
			else startLiveTap(gen);
		} catch {
			stopLiveCaptions();
			liveAutoState = 'error';
			liveAutoNote = "Auto-generated subtitles couldn't start.";
		}
	}

	onDestroy(() => stopLiveCaptions());

	function chooseYoutubeSub(sub: (typeof youtubeSubs)[number]) {
		if (!captionVideo || !sub.id.startsWith(`youtube-asr:${captionVideo}:`)) return;
		subLoads++; pendingSub = null; subsAuto = false;
		subtitleDelay = 0; subtitleRate = 1; subDelayByHand = false;
		keepCaptionsOff(false);
		showSub(sub, sub.cues);
		showCaptions = false;
	}

	let hlsAudioTracks = $state<{ id: number; name: string; lang: string; url: string }[]>([]);
	type NativeAudioTrack = { language: string; label: string; enabled: boolean };
	let hlsActiveAudio = $state(-1);
	let hlsLevels = $state<{ index: number; height: number; width: number; bitrate: number }[]>([]);
	/** The rows in the Resolution menu: playable heights only, one each, clear audio. */
	let resolutionChoices = $state<LevelChoice[]>([]);
	let hlsActiveLevel = $state(-1);
	let videoResolution = $state('');

	// Stopping to load again and again (three times in two minutes, not counting jumps): it asks
	// rather than deciding — a fresh link (a link can land on a slow server), a lower quality, or
	// keep going. Never changes the quality by itself.
	/** Levels that can play here (H.264), lowest first. */
	let playableLevels: number[] = [];
	let slowStops: number[] = [];
	/** What the "keeps stopping" box offers: a lower level (−1 when there's none). */
	let slowOffer = $state<{ lower: number; height: number; freshLink: boolean; other: FileOption | null; decoder?: boolean } | null>(null);
	/** When the picture decoder failed (last 2 minutes), and whether a lower quality was offered for it this video. */
	let decoderErrors: number[] = [];
	let decoderOffered = false;
	/** The copy the decoder errors were counted for: a switch starts the count over. */
	let decoderFor = '';
	/** "Keep loading" was picked for this video: not asked again. */
	let slowOfferDeclined = false;

	let pendingEpisodeSources = $state<string[]>([]);
	const autoProbing = new SvelteMap<string, string>();
	/** Lets the effect notice a probe finishing even when the source gave no answer to note. */
	let autoProbeTick = $state(0);
	const listedFiles = $derived(currentFiles.filter(f => playingCopy(f) || (!knownEmpty(f) && !needsLookup(f))));
	const lookups = $derived(currentFiles.filter(needsLookup));
	const pendingSourceNames = $derived([...new Set([
		...lookups.filter((f) => autoProbing.get(`${sourceLabel(f)}|${f.audio ?? ''}`) === copyId(f)).map(sourceLabel),
		...(showType === 'tv' ? pendingEpisodeSources : []),
		...(showType === 'tv' ? checkingEpisode : [])
	])]);

	$effect(() => {
		void autoProbeTick;
		// Don't ask every other source for a link while the chosen copy is loading its first
		// playlist: the parallel lookups starved it (Jyu-Oh-Sei HiAnime stuck at 0 bytes for 26 s,
		// reports 260/261, 2026-12-16). After playback, look them up two at a time.
		if (!streamHasPlayed || currentTime < 3) return;
		const toProbe = lookups;
		untrack(() => {
			const bySource = new Map<string, FileOption>();
			for (const f of toProbe) {
				const key = `${sourceLabel(f)}|${f.audio ?? ''}`;
				if (!bySource.has(key) && !autoProbing.has(key)) bySource.set(key, f);
			}
			const free = 2 - autoProbing.size;
			if (free <= 0) return;
			for (const [key, f] of [...bySource].slice(0, free)) {
				autoProbing.set(key, copyId(f));
				void askCopy(f).finally(() => {
					autoProbing.delete(key);
					autoProbeTick++;
				});
			}
		});
	});

	const copyId = (f: FileOption) => `${f.fid}|${f.shareKey ?? ''}`;
	const activeFile = $derived.by(() => {
		const choice = activeChoice;
		if (choice) return currentFiles.find(f => copyId(f) === copyId(choice)) ?? choice;
		return currentFiles.find(f => f.quality === activeQuality) ?? null;
	});
	const progressPct = $derived(duration > 0 ? (currentTime / duration) * 100 : 0);
	const displayPct = $derived(
		seekPreview >= 0 ? seekPreview
			: seekTarget >= 0 && Math.abs(progressPct - seekTarget) > 1 ? seekTarget
			: progressPct
	);
	const bufferedPct = $derived(duration > 0 ? (bufferedEnd / duration) * 100 : 0);
	/**
	 * How much slower the subtitles run than they were written (auto-timing found them made for
	 * another speed: DVD subtitles at 25 frames a second against a 23.976 film). 1 almost always.
	 */
	let subtitleRate = $state(1);
	/** Subtitle time showing at video time `t`. */
	const effectiveSubtitleRate = $derived(subtitleClockRate(subAutoSync, subDelayByHand, subtitleRate));
	const subTimeAt = (t: number) => (t - subtitleDelay) / effectiveSubtitleRate;
	/*
	 * The time captions go by: each picture's own time as it's shown (requestVideoFrameCallback).
	 * `currentTime` only moves when the browser says so, every 0.27 s (measured), so captions came
	 * up to a quarter second late on top of their timing (owner, 2026-10-30: "slow to appear").
	 */
	let frameClock = $state(0);
	$effect(() => {
		const video = videoEl;
		if (!video || !('requestVideoFrameCallback' in video)) return;
		let handle = 0;
		const onFrame = (_now: number, frame: VideoFrameCallbackMetadata) => {
			frameClock = frame.mediaTime;
			handle = video.requestVideoFrameCallback(onFrame);
		};
		handle = video.requestVideoFrameCallback(onFrame);
		return () => video.cancelVideoFrameCallback(handle);
	});
	// On the Fire TV: the TV's refresh rate matched to the video's frame rate (tvFrameRate.ts).
	$effect(() => {
		const video = videoEl;
		if (!video || !isTv()) return;
		return untrack(() => matchTvFrameRate(video));
	});
	/*
	 * Anime subtitles' signs and songs drawn over the video as their makers styled them
	 * (styledSubs.ts, libass): the whole .ass file is fetched (subtitle-styled) when the one
	 * showing has any; the talking stays in the player's own captions. Not on the TV.
	 */
	let styledShowing = $state(false);
	let styled: StyledSubs | null = null;
	const hasStyledCues = $derived(subtitleCues.some((c) => c.song));
	$effect(() => {
		const video = videoEl;
		const url = activeSubUrl;
		const lang = activeSubLang;
		const episode = activeEpisode;
		// (A Nyaa file's own track is drawn again once all of it has been read: inFileRead.)
		void inFileRead;
		if (!video || isTv() || !subtitlesOn || !subLook.styled || !url || !hasStyledCues) return;
		return untrack(() => {
			const renderer = new StyledSubs(video, subTimeAt, () => shownFit);
			let gone = false;
			const params = new URLSearchParams({ url });
			if (lang) params.set('lang', lang);
			if (showType === 'tv' && episode) {
				params.set('season', String(episode.season));
				params.set('episode', String(episode.episode));
			}
			const uploaded = url.startsWith('upload:') ? uploadedSubText : null;
			(uploaded !== null ? Promise.resolve(uploaded) : fetch(`/api/watch/subtitle-styled?${params}`).then((r) => (r.status === 200 ? r.text() : '')))
				.then(async (text) => {
					if (gone || !text) return;
					const { content, count } = onlyStyledLines(text);
					if (!count) return;
					await renderer.show(content);
					if (gone) return;
					styled = renderer;
					styledShowing = true;
				})
				.catch(() => {});
			return () => {
				gone = true;
				renderer.destroy();
				if (styled === renderer) styled = null;
				styledShowing = false;
			};
		});
	});
	// Paused, the timing moved or the picture's fit changed: drawn again at once.
	$effect(() => {
		void subtitleDelay;
		void subtitleRate;
		void subAutoSync;
		if (styledShowing) untrack(() => styled?.repaint());
	});
	$effect(() => {
		void shownFit;
		if (styledShowing) untrack(() => styled?.refit());
	});
	// (The frame's time unless it's from before a jump or another video, then the plain one.)
	const subClock = $derived(Math.abs(frameClock - currentTime) < 1 ? Math.max(frameClock, currentTime) : currentTime);
	const activeSubs = $derived(subtitlesOn ? subsAt(subTimeAt(subClock)) : { top: '', bottom: '' });
	/*
	 * A caption placed at the top ({\an8}) is where the player's notes show ("Subtitles re-timed to
	 * match", "Timing subtitles…"), and a note covered it (owner, 2026-11-19): while one is up, the
	 * notes sit just below it instead.
	 */
	let topSubEl = $state<HTMLElement | null>(null);
	let topSubHeight = $state(0);
	const toastTop = $derived(activeSubs.top && topSubEl && topSubHeight ? `${topSubEl.offsetTop + topSubHeight + 10}px` : null);

	/**
	 * Whether a credits part counts as this episode's closing credits here: inside the closing
	 * window (closingCredits) and with no post-credits story scene still to play (storyAfterCues:
	 * an ending song followed by its episode's epilogue is not closing credits; a preview, extra
	 * skit and production roll after the song is).
	 */
	function closingHere(seg: SkipSegment): boolean {
		return closingCredits(seg, duration) && !storyAfterCues(subtitleCues, seg, duration, subTimeAt);
	}
	// Closing credits (closingHere: a credits part ending within two minutes of the end, with no
	// story after it, which takes in a next-episode preview, an extra skit and a credit roll after
	// the ending song) bring Next Episode when they start. Unknown ones: only the last 40 s, so an
	// episode with no closing song (Dungeon Meshi E23) doesn't get it over its last scene.
	const inEndCredits = $derived(
		skipSegments.some((s) => closingHere(s) && currentTime >= s.start)
	);
	const endCreditsKnown = $derived(skipSegments.some((s) => closingHere(s)));
	const nearEnd = $derived(
		showType === 'tv' && duration > 0 && (inEndCredits || (!endCreditsKnown && duration - currentTime < 40)) && !loadingEpisode
	);
	const nextEp = $derived(nearEnd ? nextEpisode() : null);

	/*
	 * On the TV, as on Netflix: where the closing credits' start is known (anime), the next
	 * episode follows ten seconds into them; otherwise at the very end. The Next Episode button
	 * counts down to it and is highlighted when it appears, so OK plays it straight away.
	 */
	const creditsStart = $derived(
		skipSegments.find((s) => closingHere(s) && !storyDuring(s))?.start ?? null
	);
	const advanceAt = $derived(creditsStart !== null ? Math.min(duration, creditsStart + 10) : duration);

	/**
	 * Whether `at` is past the story: into the closing credits where they're known, else the last
	 * twentieth. A film's credits run 5 to 10 minutes or more, so "95%" came well into them, or
	 * before they started: The Hunger Games ended in its credits still kept as Now playing, with
	 * no "Rate it" (owner, 2026-12-04). Used for the end of anything: completed, Up next, the place
	 * saved, the rating, and whether the player is kept on leaving.
	 */
	function pastStory(at: number, length = fullLength()): boolean {
		if (!length || !isFinite(length)) return false;
		// (Credits found in the first half are someone's mistake.)
		if (creditsStart !== null && creditsStart > length * 0.5) return at >= creditsStart;
		return at >= length * 0.95;
	}
	const storyOver = $derived(duration > 0 && pastStory(currentTime, duration));
	const countdown = $derived(
		isTv() && goesOn && nextEp && advanceAt - currentTime <= 30 ? Math.max(0, Math.ceil(advanceAt - currentTime)) : null
	);
	const upcomingEp = $derived(showType === 'tv' ? nextEpisode() : null);

	const SKIP_LABELS: Record<SkipSegment['type'], string> = {
		intro: 'Skip Intro',
		recap: 'Skip Recap',
		credits: 'Skip Credits'
	};
	const activeSkip = $derived.by(() => {
		// Gone just before the part ends: skipping the last second or two isn't worth a button.
		const seg = skipSegments.find((s) => currentTime >= s.start && currentTime < s.end - 2);
		if (!seg) return null;
		// Closing credits are what "Next Episode" is for.
		if (nextEp && closingHere(seg)) return null;
		return seg;
	});
	// Left alone for 8 s, the skip button steps aside with the controls and comes back with them (a
	// mouse move). Not on a TV, where it's highlighted to be pressed.
	const activeSkipKey = $derived(activeSkip ? `${activeSkip.type}-${activeSkip.start}` : '');
	let skipQuietKey = $state('');
	$effect(() => {
		const key = activeSkipKey;
		if (!key || tvMode) return;
		const timer = setTimeout(() => (skipQuietKey = key), 8000);
		return () => clearTimeout(timer);
	});
	const skipTucked = $derived(activeSkipKey !== '' && skipQuietKey === activeSkipKey && !showControls);

	/* Subtitle languages. Sites name them differently ("Brazillian-portuguese", "European
	   Spanish", "spa", "es"), so each goes by a plain name. Only English shows unless
	   you add more under "More languages"; what you add shows for everything from then on. */
	function languageOf(sub: { lang?: string; language: string }): string {
		const known = languageNameOf(sub.lang) || languageNameOf(sub.language);
		if (known) return known;
		const word = (sub.language || 'Other').split(/[\s_\-(]+/).find((w) => !/^(european|latin|american|brazilian|brazillian|canadian)$/i.test(w)) ?? sub.language;
		return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
	}

	const SUB_LANGUAGES = 'catalog:subLanguages';
	let subLanguages = $state<string[]>(['English']);
	let showMoreLanguages = $state(false);

	function toggleSubLanguage(language: string) {
		subLanguages = subLanguages.includes(language)
			? subLanguages.filter((l) => l !== language)
			: [...subLanguages, language];
		try { localStorage.setItem(SUB_LANGUAGES, JSON.stringify(subLanguages)); } catch {}
	}

	/**
	 * The language the Audio and Subtitles lists lead with: this profile's audio language (Settings →
	 * Playback), else English; English comes next either way (owner, 2026-12-10: "english should be at
	 * the top … or whatever language they are set to"). Only the order: what plays is unchanged.
	 */
	const leadLanguage = $derived(profileAudio || 'English');
	/** Subtitles lead with the profile's subtitle language (Settings → Language), else as audio does. */
	const leadSubLanguage = $derived(profileSubtitle && profileSubtitle !== 'English' ? profileSubtitle : leadLanguage);
	function languageRank(name: string, lead = leadLanguage): number {
		const words = name.toLowerCase();
		if (words.startsWith(lead.toLowerCase()) || languageFromLabel(name)?.name === lead) return 0;
		if (words.startsWith('english') || /(^|[^a-z])(eng|en)([^a-z]|$)/.test(words)) return 1;
		return 2;
	}
	/** The audio tracks in that order (a stable sort: the rest keep the copy's own order). */
	const orderedAudioTracks = $derived([...hlsAudioTracks].sort((a, b) => languageRank(a.name) - languageRank(b.name)));

	/** Every language this video has subtitles in, the lead language and English first. */
	const subsByLanguageAll = $derived.by(() => {
		const groups: Record<string, SubOption[]> = {};
		for (const sub of orderByLyrics(febboxSubs)) {
			(groups[sub.language] ??= []).push(sub);
		}
		// Captions made from the audio go at the top of their language, above the five shown first.
		for (const list of Object.values(groups)) list.sort((a, b) => Number(b.source === 'Generated') - Number(a.source === 'Generated'));
		const entries = Object.entries(groups);
		entries.sort((a, b) => languageRank(a[0], leadSubLanguage) - languageRank(b[0], leadSubLanguage) || a[0].localeCompare(b[0]));
		return Object.fromEntries(entries);
	});

	/** The ones shown: English, the profile's own language, and any languages you've added. */
	const subsByLanguage = $derived(
		Object.fromEntries(Object.entries(subsByLanguageAll).filter(([language]) => subLanguages.includes(language) || language === leadLanguage || language === leadSubLanguage))
	);
	const otherLanguages = $derived(Object.keys(subsByLanguageAll).filter((l) => l !== 'English' && l !== leadLanguage && l !== leadSubLanguage));

	/* --------------------------------------------------------------- player control functions */

	function fmt(s: number): string {
		if (!isFinite(s) || s < 0) return '0:00';
		const h = Math.floor(s / 3600);
		const m = Math.floor((s % 3600) / 60);
		const sec = Math.floor(s % 60);
		return h > 0
			? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
			: `${m}:${String(sec).padStart(2, '0')}`;
	}

	/**
	 * Paused on purpose. Nothing that reloads the video (a fresh link, a hiccup) starts it again,
	 * and a paused video isn't "stuck".
	 */
	let userPaused = openedHidden;
	/** The next load stays paused (a fresh link fetched while paused; a hidden mini player). */
	let loadPaused = openedHidden;

	/** Paused as if by hand, or played again. */
	function holdVideo(paused: boolean) {
		userPaused = loadPaused = paused;
		if (paused) videoEl?.pause();
		// (The last copy's picture, there until the next one has loaded, doesn't play.)
		else if (!oldPicture) videoEl?.play().catch(() => {});
	}

	function togglePlay() {
		if (oldPicture) return;
		// (Pressed while it loads: it stays paused once it's here.)
		if (!videoEl || (!playing && buffering && !userPaused)) holdVideo(!userPaused);
		else holdVideo(!videoEl.paused);
	}

	/**
	 * The length jumps are worked out from. On a Fire TV (2026-11-26, House of Guinness S1E8):
	 * forward and back did nothing and every jump went to the start. That's what a length of 0
	 * does (scan stops at once, every target is capped at 0), so when the bar's length is missing
	 * the video's own is used.
	 */
	function lengthNow(): number {
		if (duration > 0 && Number.isFinite(duration)) return duration;
		const own = fullLength();
		if (own > 0 && Number.isFinite(own)) {
			notePlayerEvent(`length was ${duration}, used the video's ${fmt(own)}`);
			duration = own;
			return own;
		}
		return duration;
	}

	/**
	 * A jump that didn't land where it was aimed (back at the start, or nowhere), checked a few
	 * seconds later and sent as a problem report with what the player knew, so the next one says
	 * why without a photo of the screen.
	 */
	let jumpCheck: ReturnType<typeof setTimeout> | undefined;
	function checkJump(from: number, target: number) {
		clearTimeout(jumpCheck);
		if (Math.abs(target - from) < 5) return;
		const seenEvents = playerEvents.length;
		const epAtSchedule = episodeSwitch;
		jumpCheck = setTimeout(() => {
			if (!videoEl || switchingEpisode || loadingEpisode || scanDir || episodeSwitch !== epAtSchedule) return;
			// Another seek happened since this jump was scheduled: don't report the stale target.
			if (playerEvents.slice(seenEvents).some((e) => e.what.startsWith('jumped to '))) return;
			const at = videoEl.currentTime;
			if (Math.abs(at - target) < 30) return;
			const ranges = (r: TimeRanges) => Array.from({ length: Math.min(r.length, 6) }, (_, i) => `${fmt(r.start(i))}-${fmt(r.end(i))}`).join(', ');
			sendProblemReport(videoTitle || startParams.get('title') || 'A video', {
				error: `A jump didn't land: aimed at ${fmt(target)} from ${fmt(from)}, playing at ${fmt(at)}`,
				source: activeFile ? (activeFile.source ?? 'Showbox') : '',
				copy: activeFile?.name ?? '',
				quality: activeQuality,
				length: `bar ${duration}, video ${videoEl.duration}`,
				seekable: ranges(videoEl.seekable),
				buffered: ranges(videoEl.buffered),
				state: `ready ${videoEl.readyState}, network ${videoEl.networkState}, ${videoEl.paused ? 'paused' : 'playing'}, error ${videoEl.error?.code ?? 'none'}`,
				player: hlsInstance ? 'hls' : 'plain',
				stream: streamUrl.slice(0, 120),
				events: playerEvents.map((e) => e.what).slice(-10),
				kind: 'video'
			});
		}, 6000);
	}

	/*
	 * A jump made while the video is still finding where it was left: the jump wins. Back to the
	 * start while JoJo was loading on a Fire TV, then the saved place came in and put it back
	 * halfway (2026-11-29). Set to the video being started, and to where it was jumped to.
	 */
	let startingVideo: object | null = null;
	let jumpedWhileStarting: number | null = null;

	function seekTo(target: number) {
		if (!videoEl) return;
		if (startingVideo) jumpedWhileStarting = target;
		if (youtubeWithout(target)) return openYoutubeAt(target);
		const length = lengthNow();
		seekTarget = length > 0 ? (target / length) * 100 : 0;
		isVideoSeeking = true;
		checkJump(videoEl.currentTime, target);
		// A spot already loaded is a plain browser seek: restarting hls.js's loading there put its
		// stream controller back at the target while the media element was still seeking, and
		// on Showbox copies that seek then hung 13-19 s with 5 minutes buffered ahead (reports
		// #390, #392, #393, #395, #396). Only a jump to somewhere not loaded needs a fresh load.
		const loaded = bufferedAt(target, 0.5);
		if (hlsInstance && !loaded) hlsInstance.stopLoad();
		videoEl.currentTime = target;
		// Subtitles follow a plan whose delay can change partway through (another cut of an
		// intro/ending); after a skip across that point, use the new part's delay at once.
		subSync?.syncNow();
		if (hlsInstance && !loaded) hlsInstance.startLoad(target);
	}

	/*
	 * The arrows' 10-second skips: each press moves the bar and the time at once, but the video
	 * itself only goes there once the presses stop (JUMP_SETTLE_MS), unless the spot is already
	 * loaded. Held Left on a Fire TV sent about 30 jumps in 7 seconds from 11:38 back to 0:00, each
	 * one cancelling the pieces on their way and asking again; Aniwave's server answered 429 (too
	 * many requests) for the 0:00 piece and the TV sat 21 s with no picture (report #66, 2026-11-29).
	 * Owner's rule (2026-10-02): every press shows its own 10 s, never one big batched jump.
	 */
	const JUMP_SETTLE_MS = 400;
	let pendingJump: number | null = null;
	let jumpTimer: ReturnType<typeof setTimeout> | undefined;
	function skip(delta: number) {
		if (!videoEl) return;
		const length = lengthNow();
		const cap = length > 0.5 ? length - 0.5 : length;
		const target = Math.max(0, Math.min(cap, (pendingJump ?? videoEl.currentTime) + delta));
		clearTimeout(jumpTimer);
		const loaded = Array.from({ length: videoEl.buffered.length }, (_, i) => [videoEl!.buffered.start(i), videoEl!.buffered.end(i)]).some(
			([start, end]) => target >= start && target < end - 1
		);
		if (loaded && pendingJump === null) {
			seekTo(target);
			return;
		}
		pendingJump = target;
		seekTarget = length > 0 ? (target / length) * 100 : 0;
		isVideoSeeking = true;
		if (startingVideo) jumpedWhileStarting = target;
		jumpTimer = setTimeout(() => {
			const to = pendingJump;
			pendingJump = null;
			if (to !== null) seekTo(to);
		}, JUMP_SETTLE_MS);
	}
	onDestroy(() => clearHevcStartGuard());
	onDestroy(() => clearTimeout(jumpTimer));

	/** An intro or recap lands on its last second (owner: Skip Intro cut into the start of Dungeon Meshi's story). */
	const SKIP_LEAVES = 1;
	/** Where a part's Skip button goes. */
	function landingOf(seg: SkipSegment): number {
		const length = lengthNow();
		const cap = length > 0.5 ? length - 0.5 : length;
		// (Unless another part starts right there, a recap after the intro: its Skip shows at once.)
		const nextPart = skipSegments.some((s) => s !== seg && s.start > seg.start && Math.abs(s.start - seg.end) < 0.5);
		return Math.min(cap, seg.type === 'credits' || nextPart ? seg.end : seg.end - SKIP_LEAVES);
	}
	function skipSegment(seg: SkipSegment) {
		seekTo(Math.max(videoEl?.currentTime ?? 0, landingOf(seg)));
	}

	/*
	 * Where the Skip buttons ahead go, fetched before they're pressed: Skip Recap at the start of Wonder
	 * Man S1E5 loaded for 14 s (2026-12-14). By the computer when the video comes through it
	 * (server/episodeDownloads.ts `landingsOf`), else here (fetchAhead.ts). Only once the video has
	 * a little to play: it comes first.
	 */
	let landingsFor = '';
	function readyLandings() {
		if (!hlsInstance || !skipSegments.length || sportsMode || loadingEpisode || switchingEpisode || bufferedAhead() < 15) return;
		// (Closing credits go to the next episode, which has its own.)
		const ahead = skipSegments
			.filter((s) => s.end > currentTime + 12 && !closingHere(s))
			.map(landingOf);
		const key = `${streamUrl}|${ahead.map(Math.round).join()}`;
		const copy = copyIn(streamUrl);
		// (Straight from the video's own server they share its few downloads with what plays next.)
		if (!ahead.length || key === landingsFor || (!copy && bufferedAhead() < 30)) return;
		landingsFor = key;
		if (!copy) return fetchLandings(hlsInstance, ahead);
		fetch('/api/watch/download-ahead', {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ copy: decodeURIComponent(copy), landings: ahead })
		}).catch(() => {});
	}

	function toggleMute() {
		if (!videoEl) return;
		videoEl.muted = !videoEl.muted;
	}

	// (Sound read for timing subtitles and finding intros waits while the video does.)
	onDestroy(soundGivesWayTo(() => Boolean(videoEl && !videoEl.paused && (videoEl.seeking || videoEl.readyState < 3))));

	let subSync: SubtitleSync | null = null;
	/** A click or key press has happened (the page's audio may only start after one). */
	let pageActivated = $state(false);
	onMount(() => {
		const activated = () => (pageActivated = true);
		window.addEventListener('pointerdown', activated, { once: true, capture: true });
		window.addEventListener('keydown', activated, { once: true, capture: true });
		return () => {
			window.removeEventListener('pointerdown', activated, { capture: true });
			window.removeEventListener('keydown', activated, { capture: true });
		};
	});

	/** The sound track whose fetching failed: listened to as it plays instead. */
	let soundTrackFailed = $state('');

	// Auto-timing, while subtitles show and it's turned on. A video with its own sound track
	// (Showbox's, 7Movies' Orion) has the whole of it heard at once, even before playing; other
	// playlists are heard from the audio the player downloads anyway; a plain video file is
	// listened to as it plays.
	$effect(() => {
		const showing = subtitlesOn && subtitleCues.length > 0;
		const track = hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url ?? '';
		const playlist = Boolean(streamUrl && isPlaylist(streamUrl));
		const dash = Boolean(streamUrl && isDashStream(streamUrl));
		const failed = soundTrackFailed;
		// Heard from the player's own downloads (no separate sound track): from the start, even
		// before subtitles go on — it costs nothing, and the timing is ready when they do.
		const fromDownloads = playlist && (!track || track === failed);
		// Its own sound track: the first few minutes heard straight away too, so turning subtitles
		// on (or their download, which can take seconds) isn't waited on. (Not on a TV: the
		// computer does its hearing, once subtitles are on.)
		const ownTrack = (playlist && Boolean(track) && track !== failed && !isTv()) || (dash && failed !== 'dash' && !isTv());
		const wanted = (!sportsMode || downloadMode) && subAutoSync && !signsOnly && (showing || fromDownloads || ownTrack);
		const download = downloaded;
		untrack(() => {
			if (!wanted || !videoEl) return;
			if (!subSync) {
				subSync = new SubtitleSync(videoEl, () => subtitleCues, () => subtitleDelay, (first) => {
					// Fetched only while the video has plenty to play, so it never causes a stop. (The
					// first few minutes of sound are a megabyte or two: once it has a few seconds.)
					return !videoEl || videoEl.paused || bufferedAhead() > (first ? 8 : 30);
				});
				subSync.byHand = () => subDelayByHand;
				subSync.joins = partsOf;
				subSync.checkingWords = () => pendingWordRound === wordRound;
				subSync.onRate = (rate) => (subtitleRate = rate);
				subSync.onDelay = (delay, restored) => {
					subtitleDelay = delay;
					if (restored) return;
				};
				subSync.onMismatch = () => {
					// Timed by hand: whoever did it made them fit, so they're not swapped for others.
					if (subDelayByHand) return;
					// Made for this very copy (its release group in their name): kept. Auto-timing called The
					// Day of the Jackal E1's FLUX subtitles a mismatch on the FLUX copy and swapped them for
					// another release's, which were well out (2026-11-25).
					if (namedForCopy(activeSubFileName)) {
						notePlayerEvent('auto-timing heard a mismatch, but the subtitles are named for this copy: kept');
						return;
					}
					// (Told to the owner, where this Catalog is online and reports are on.)
					fetch('/api/online/report', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ kind: 'subtitles', title: videoTitle, details: { ...playerReportMedia(), subtitles: activeSubFileName, source: activeFile?.source ?? 'Showbox', copy: activeFile?.name ?? '', auto: subsAuto, timing: subSync?.mismatchInfo?.() ?? {} } })
					}).catch(() => {});
					timingSubs = false;
					switchToFittingSubs();
				};
				subSync.onFits = (fits) => {
					if (fits) timingSubs = false;
				};
				// For trying it out in a browser: what it found, and why.
				if (import.meta.env.DEV) (window as unknown as { subSync: SubtitleSync }).subSync = subSync;			}
			if (fromDownloads) {
				// What the player had already downloaded before this started (once: handed over again
				// each time the subtitles changed, it was heard twice over).
				if (subSync.useAppended()) {
					// What's heard is kept for this copy, and what was kept for it before is taken up first.
					const sync = subSync;
					const copy = activeFile ? (activeFile.source ? shareOf(activeFile) : activeFile.fid) : '';
					const language = activeAudioLang();
					// (Pieces arriving meanwhile go to it themselves.)
					const sofar = appendedSound.slice();
					(copy && !isTv() ? sync.keepAppendedAs(copy, language) : Promise.resolve()).then(() => {
						for (const piece of sofar) sync.hearAppended(piece.data, piece.at, piece.length, piece.isInit);
					});
				}
			} else if (download) {
				// A download: its sound track from this computer (mp4Sound.ts), so it times offline.
				subSync.wholeTrack = true;
				subSync.analyseTrack(`/api/downloads/${download.id}/sound?p=master`, '', 0);
			} else if (showing || ownTrack) {
				subSync.wholeTrack = showing;
				timeSoundTrack(track);
			}
			// The words too (English), now that there's timing to hand them to.
			if (showing && activeSubUrl) void askWordTiming(activeSubUrl);
		});
	});

	/*
	 * Copies of the audio pieces the player hands the browser (hls.js's BUFFER_APPENDING), for
	 * auto-timing without a separate sound track (subtitleSync.ts, `hearAppended`). Kept here
	 * until subtitles go on (separate audio pieces only, the last 150 — about 15 minutes).
	 */
	type AppendedSound = { data: Uint8Array; at: number; length: number; isInit: boolean };
	let appendedSound: AppendedSound[] = [];

	/*
	 * Which episode the pieces are of. After Next Episode (or autoplay) the last episode's kept
	 * pieces, and the ones its player still handed over before it closed, were heard as the new
	 * episode's sound: auto-timing compared one episode's talking with the next one's subtitles and
	 * said they didn't match (a friend's Reincarnated as a Sword, HiAnime, 2026-11-19).
	 */
	const episodeKey = (ep: Episode | null) => (ep ? `${ep.season}x${ep.episode}` : '');

	function noteAppendedSound(type: string, data: Uint8Array, frag: { start: number; duration: number } | null, forEpisode: string) {
		if (sportsMode || forEpisode !== episodeKey(activeEpisode)) return;
		if ((type !== 'audio' && type !== 'audiovideo') || !frag || !data || data.length < 8) return;
		const box = String.fromCharCode(data[4], data[5], data[6], data[7]);
		const piece = { data, at: frag.start, length: frag.duration, isInit: box === 'ftyp' || box === 'moov' };
		// (Not once this TV has stopped its own hearing: see noteStopStart.)
		if (tvHearingOff) return;
		if (subSync) subSync.hearAppended(piece.data, piece.at, piece.length, piece.isInit);
		downloadedSound?.add(piece.data, piece.at, piece.length, piece.isInit);
		// The format piece always (it's small); pieces of sound and picture together are too big to keep.
		if (piece.isInit) appendedSound = appendedSound.filter((p) => !p.isInit);
		else if (type !== 'audio') return;
		// A TV never hears a copy with its own sound track itself (the computer does, for Showbox's):
		// the last 150 sound pieces kept for that only took its memory.
		else if (isTv() && hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url) return;
		appendedSound.push({ ...piece, data: data.slice() });
		const pieces = appendedSound.filter((p) => !p.isInit);
		if (pieces.length > 150) appendedSound.splice(appendedSound.indexOf(pieces[0]), 1);
	}

	/** The language of the sound track playing (HLS's own table, DASH's, or the native one). */
	function activeAudioLang(): string {
		return hlsInstance?.audioTracks[hlsActiveAudio]?.lang || hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.lang || '';
	}

	/** `track`: the sound track playing (its address), there when the video has a separate one. */
	async function timeSoundTrack(track: string) {
		const sync = subSync;
		const dash = Boolean(streamUrl && isDashStream(streamUrl));
		const failedKey = dash ? 'dash' : track;
		if (!sync || !failedKey || failedKey === soundTrackFailed) return;
		// The same language's track is read, but never a Dolby one (the browser can't decode those).
		const language = activeAudioLang();
		const fid = activeFile && !activeFile.source ? activeFile.fid : 0;
		const keepKey: SpeechKey = fid || (activeFile?.source ? shareOf(activeFile) : '');
		const rendition = dash ? `dash:${hlsActiveAudio}` : track;
		if (isTv()) {
			// Every copy, not only Showbox's: a TV playing Aniwave's JoJo (its own sound track) had its
			// subtitles never timed, and "Timing subtitles…" stayed up for nothing (2026-11-29).
			// Heard before (by this or another screen, or by the computer for a TV): nothing to fetch.
			if (keepKey && (await sync.useKept(keepKey, language))) return;
			// A TV leaves the hearing to the computer, then picks up what it heard.
			if (keepKey) askComputerToHear(keepKey, language, track);
			return;
		}
		// Heard before, all of it or part (closed partway, or heard ahead as the episode before
		// played): timed from that at once, and only the rest is heard, kept as it goes.
		const kept = keepKey ? await sync.resumeKept(keepKey, language) : 'none';
		if (kept === 'all' || sync !== subSync) return;
		sync.analyseTrack(streamUrl, language, keepKey || 0, { keepAsItGoes: true, resume: kept === 'partial', rendition }).then((ok) => {
			if (!ok) soundTrackFailed = failedKey;
		});
	}

	/*
	 * English talking: the computer also times the subtitles by their words (Whisper hears a few
	 * stretches and finds each line's first words: src/lib/wordTiming.ts). The listening's fit
	 * applies while this runs; the words can refine it where they have evidence. Kept per copy
	 * and subtitle file, so a second watch has it at once. TVs ask too: the computer does the hearing.
	 */
	let wordAsked = '';
	let wordRound = 0;
	let pendingWordRound: number | null = null;
	type WordAnswer = { plan?: Parameters<SubtitleSync['useWordTiming']>[0]; finished?: boolean; done?: boolean };
	type WordReply = { state: string; answer?: WordAnswer | null };
	const wordEpisodeKey = () => JSON.stringify([lastResolveArgs?.title ?? bareTitle(), lastResolveArgs?.year, showType, episodeKey(activeEpisode)]);
	let wordEpisode = '';
	let wordSync: SubtitleSync | null = null;
	$effect(() => {
		const sub = activeSubUrl;
		const on = subtitlesOn && subAutoSync && !signsOnly;
		void hlsActiveAudio;
		if (!on || !sub) {
			wordAsked = '';
			wordSync = null;
			wordRound++;
			return;
		}
		untrack(() => void askWordTiming(sub));
	});
	/** `again`: Retime: the computer hears the words afresh, and the listening's timing goes on meanwhile. */
	async function askWordTiming(sub: string, again = false, timingHint = subSync?.listeningTiming) {
		const episode = wordEpisodeKey();
		if (wordEpisode !== episode) {
			wordEpisode = episode;
			wordAsked = '';
			wordRound++;
		}
		const sync = subSync;
		const selectedAudio = hlsInstance?.audioTracks[hlsActiveAudio];
		const dash = Boolean(streamUrl && isDashStream(streamUrl));
		const language = selectedAudio?.lang || hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.lang || '';
		const english = /^en/i.test(language) || (!language && !isAnime);
		const copy = activeFile ? (activeFile.source ? shareOf(activeFile) : String(activeFile.fid)) : '';
		const rendition = dash ? `dash:${hlsActiveAudio}` : selectedAudio?.url;
		if (!sync || !english || !copy || !streamUrl || !(isPlaylist(streamUrl) || dash) || liveMode || replayMode || sub.startsWith('upload:')) {
			// An answer still coming for the track before (another language picked) no longer applies.
			wordAsked = '';
			wordSync = null;
			wordRound++;
			return;
		}
		const audio = hlsActiveAudio;
		const key = JSON.stringify([copy, sub, audio, language]);
		if (!again && wordAsked === key && wordSync === sync) return;
		wordAsked = key;
		wordSync = sync;
		const round = ++wordRound;
		pendingWordRound = round;
		const current = () => subSync === sync && activeSubUrl === sub && hlsActiveAudio === audio && wordRound === round && wordEpisodeKey() === episode && subtitlesOn && subAutoSync && (activeFile ? (activeFile.source ? shareOf(activeFile) : String(activeFile.fid)) : '') === copy;
		try {
			const asked = await fetch('/api/watch/word-timing', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				signal: AbortSignal.timeout(12_000),
				body: JSON.stringify({ copy, sub, master: streamUrl, audio, language, duration, again, hint: timingHint, rendition })
			})
				.then((r): Promise<WordReply | null> | null => (r.ok ? r.json() : null))
				.catch(() => null);
			if (!asked || asked.state === 'none' || !current()) return;
			const accept = (answer?: WordAnswer | null) => {
				const done = Boolean(answer?.done || answer?.finished);
				if (answer?.plan || done) sync.useWordTiming(answer?.plan ?? null);
				return done;
			};
			if (accept(asked.answer)) return;
			const query = `copy=${encodeURIComponent(copy)}&sub=${encodeURIComponent(sub)}&language=${encodeURIComponent(language)}&audio=${audio}`;
			for (let i = 0; i < 64; i++) {
				await new Promise((r) => setTimeout(r, i < 6 ? 2000 : 10_000));
				if (!current()) return;
				const answer = await fetch(`/api/watch/word-timing?${query}`, { signal: AbortSignal.timeout(8000) })
					.then((r) => (r.ok ? r.json() : null))
					.then((d) => d?.answer)
					.catch(() => null);
				if (!current()) return;
				if (accept(answer)) return;
			}
		} finally {
			if (pendingWordRound === round) pendingWordRound = null;
		}
	}

	function askComputerToHear(key: SpeechKey, language: string, track: string) {
		const ep = showType === 'tv' ? activeEpisode : null;
		// Another source's copy: the computer hears the very playlist this TV plays (its address on
		// the computer), since only a Showbox file can be looked up again by its number.
		let stream = '';
		if (typeof key === 'string') {
			try {
				const url = new URL(streamUrl, location.href);
				if (url.origin === location.origin) stream = url.pathname + url.search;
			} catch {}
			// An outside playlist: the computer looks the same copy up by its share key.
		}
		fetch('/api/watch/speech/prepare', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				title: bareTitle(),
				type: showType,
				year: lastResolveArgs?.year ?? '',
				season: ep?.season ?? 0,
				episode: ep?.episode ?? 0,
				...(typeof key === 'number' ? { fid: key } : { copy: key, ...(stream ? { stream } : {}), fid: activeFile?.fid ?? 0 }),
				lang: language,
				// Heard from here first.
				from: videoEl?.currentTime ?? 0
			})
		}).catch(() => {});
		// The computer keeps what it has heard as it goes: taken every 10 seconds, more each time,
		// until it has all of it, for up to 15 minutes. (It looked for 3 minutes, and a laptop busy
		// with other TVs' jobs answered later: one TV's episode was never timed, 2026-10-31.)
		let tries = 0;
		const heardAs = isDashStream(streamUrl) ? `dash:${hlsActiveAudio}` : track;
		const look = setInterval(async () => {
			const current = isDashStream(streamUrl) ? `dash:${hlsActiveAudio}` : (hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url ?? '');
			if (++tries > 90 || !subSync || current !== heardAs || (await subSync.useKeptSoFar(key, language)) === 'all') clearInterval(look);
		}, 10_000);
	}

	/*
	 * Signs and on-screen text only ("English Signs", "Forced"), or a file with hardly any lines:
	 * not what's said, so auto-timing has nothing to line them up with and leaves them as they are.
	 * Re:Zero S3E1's "English Signs" is one line, the title card 86 minutes in: auto-timing worked
	 * on it for 20 s, and it looked like the captions never came (owner, 2026-11-01).
	 */
	const FEW_LINES = 15;
	const isSignsTrack = (name: string) => /(^|[^a-z])(signs?|forced)([^a-z]|$)/i.test(name);
	/** A Nyaa file's own subtitle track: made for this very file, so never retimed (sources/nyaa.ts). */
	const inFileTrack = $derived(activeSubUrl.startsWith('torrent:') || activeSubUrl.startsWith('youtube-asr:') || activeSubUrl.startsWith('auto:'));
	const signsOnly = $derived(
		subtitlesOn && (isSignsTrack(activeSubFileName) || (subtitleCues.length > 0 && subtitleCues.length < FEW_LINES) || inFileTrack)
	);

	// Moving the subtitles while it plays; listening as it plays when there's no sound track.
	// (That sound goes through the page's audio, as for turning the volume past 100%, which is
	// only started after a click or a key press, or the browser would keep it silent.)
	$effect(() => {
		const hasTrack = Boolean(streamUrl && (isPlaylist(streamUrl) || isDashStream(streamUrl))) || downloadMode;
		const wanted = subtitlesOn && subAutoSync && !signsOnly && (playing || hasTrack) && subtitleCues.length > 0;
		// Only a plain video file (not a playlist) is listened to as it plays.
		const listening = !(streamUrl && (isPlaylist(streamUrl) || isDashStream(streamUrl))) && playing;
		void pageActivated;
		untrack(() => {
			if (!wanted || !subSync) {
				subSync?.stop();
				return;
			}
			subSync.start();
			if (!listening) return;
			const activated =
				pageActivated ||
				((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive ?? true);
			if (!activated || soundBlocked) return;
			ensureGain();
			if (!audioCtx || !audioSource) return;
			if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
			// Heard before the volume boost, so turning it past 100% changes nothing.
			subSync.listen(audioCtx, audioSource);
		});
	});

	// The list came before the video's length was known: put in order once it is (byCut).
	$effect(() => {
		const length = duration;
		untrack(() => {
			const ordered = byCut(febboxSubs, length);
			if (ordered.some((s, i) => s !== febboxSubs[i])) febboxSubs = ordered;
		});
	});

	// Other subtitles: timed again from what's already been heard.
	$effect(() => {
		void subtitleCues;
		untrack(() => {
			subSync?.newCues();
		});
	});

	/**
	 * "Timing subtitles to the video" at the top while auto-timing works on subtitles just put on,
	 * until they fit, it says they don't match, or 15 seconds pass.
	 * Once for each subtitles on each copy: it came back after every stop to load (`playing` went
	 * false and true again), so a Fire TV said it three times through JoJo's opening (2026-11-29).
	 */
	let timingSubs = $state(false);
	const TIMING_NOTE_MS = 4_500;
	let timingSubsTimer: ReturnType<typeof setTimeout> | undefined;
	/** The subtitles and copy it was last said for (see above). */
	let timingSaidFor = '';
	const timingKey = () => `${activeSubUrl}|${activeFile ? (activeFile.source ? shareOf(activeFile) : activeFile.fid) : ''}|${episodeKey(activeEpisode)}`;
	/**
	 * Whether anything will time subtitles on this screen. A TV hears a video whose sound comes
	 * inside the picture itself, and leaves a separate sound track to the computer, which only hears
	 * Showbox's: a TV playing another source's copy with its own sound track (Aniwave's JoJo) never
	 * has its subtitles timed, so saying it is would be wrong.
	 */
	function timingHere(): boolean {
		if (!isTv() || downloadMode) return true;
		const track = hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url ?? '';
		const ownTrack = (Boolean(track) && track !== soundTrackFailed) || isDashStream(streamUrl);
		// Its own sound track: the computer hears it, for any copy (askComputerToHear).
		if (ownTrack) return Boolean(activeFile);
		return !tvHearingOff;
	}
	/** How long the note may still be seen for these subtitles (counted only while it shows). */
	let timingNoteLeft = TIMING_NOTE_MS;
	$effect(() => {
		const canTimeNow = playing || Boolean(streamUrl && (isPlaylist(streamUrl) || isDashStream(streamUrl))) || downloadMode;
		const wanted = subtitlesOn && subAutoSync && !signsOnly && subtitleCues.length > 0 && canTimeNow && (!sportsMode || downloadMode);
		void activeEpisode;
		untrack(() => {
			clearTimeout(timingSubsTimer);
			// Read once the effects above have handed the new subtitles over.
			timingSubsTimer = setTimeout(() => {
				const key = timingKey();
				if (timingSaidFor !== key) {
					timingNoteLeft = TIMING_NOTE_MS;
					timingSubs = wanted && !subSync?.fits && timingHere();
					if (timingSubs) timingSaidFor = key;
				} else if (!wanted) timingSubs = false;
				// The same subtitles as before: a pause and play (or a stop to load) neither brings
				// the note back nor starts its 15 s over (owner, 2026-12-03: paused, it stayed up).
			}, 0);
		});
	});
	onDestroy(() => clearTimeout(timingSubsTimer));

	/**
	 * Where the subtitles' first line is said, as they show (their delay added): the note waits
	 * for it. Through an opening with nobody talking there's nothing to time yet, and the note sat
	 * there the whole while (owner, 2026-12-03).
	 */
	const firstLineAt = $derived.by(() => {
		const first = spoken(subtitleCues)[0];
		return first ? first.start + subtitleDelay : 0;
	});
	/** The note is seen only while the video plays and the first line is near (see above). */
	const timingNoteShows = $derived(timingSubs && playing && currentTime >= firstLineAt - 3);
	$effect(() => {
		if (!timingNoteShows) return;
		// Up for 15 s of being seen at most: timing goes on out of sight, quietly moving the subtitles.
		// Two minutes of it through a scene with nobody talking was too long (2026-11-29).
		const shownAt = Date.now();
		const left = timingNoteLeft;
		const timer = setTimeout(() => {
			timingNoteLeft = 0;
			timingSubs = false;
		}, left);
		return () => {
			clearTimeout(timer);
			timingNoteLeft = Math.max(0, left - (Date.now() - shownAt));
		};
	});

	// Another episode: everything heard is for the last one. (Its sound track, if already
	// known, is started on again; otherwise that happens when its playlist arrives.)
	$effect(() => {
		void activeEpisode;
		untrack(() => {
			appendedSound = [];
			stopStarts = [];
			stopLoopSent = false;
			decoderErrors = [];
			decoderOffered = false;
			decoderFor = '';
			stuckReported = false;
			tvHearingOff = false;
			clearTimeout(autoCaptionPoll);
			autoCaption = null;
			subSync?.reset();
			if (subtitlesOn && subAutoSync) timeSoundTrack(hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url ?? '');
		});
	});

	onDestroy(() => void subSync?.close());
	onDestroy(() => clearTimeout(autoCaptionPoll));
	onDestroy(() => stopEnded('left'));
	$effect(() => {
		const seen = () => notePlayerEvent(document.hidden ? 'window hidden' : 'window shown');
		document.addEventListener('visibilitychange', seen);
		return () => document.removeEventListener('visibilitychange', seen);
	});

	function ensureGain() {
		if (gainNode || !videoEl || videoEl.readyState < 1) return;
		audioCtx = new AudioContext();
		audioSource = audioCtx.createMediaElementSource(videoEl);
		gainNode = createPlayerGain(audioCtx, audioSource, audioCtx.destination);
		gainNode.set(volume);
		videoEl.volume = 1;
		audioCtx.onstatechange = keepSoundGoing;
	}

	/*
	 * Once the sound goes through Web Audio (volume past 100%, auto-timing listening), the video
	 * plays only as fast as that path takes its sound: if it stops, the picture freezes without
	 * pausing (measured: 0 s played in 2 s while it was stopped). Switching the sound to a TV
	 * over HDMI or to Bluetooth headphones, or unplugging a device, can stop it (Streambert's
	 * "switching the sound to the TV froze playback"). So it's started again whenever it stops
	 * while a video plays: on its own change, on a sound device change, and every 2 s.
	 */
	function keepSoundGoing() {
		if (!audioCtx || audioCtx.state === 'running' || audioCtx.state === 'closed' || !videoEl || videoEl.paused) return;
		notePlayerEvent(`sound output stopped (${audioCtx.state}), started again`);
		audioCtx.resume().catch(() => {});
	}
	$effect(() => {
		const devices = navigator.mediaDevices;
		const changed = () => setTimeout(keepSoundGoing, 300);
		devices?.addEventListener('devicechange', changed);
		const timer = setInterval(keepSoundGoing, 2000);
		return () => {
			devices?.removeEventListener('devicechange', changed);
			clearInterval(timer);
		};
	});

	function applyVolume(v: number, unmute = true) {
		if (!videoEl) return;
		if (v > 1 && !soundBlocked) ensureGain();
		if (gainNode) {
			gainNode.set(soundBlocked ? Math.min(v, 1) : v);
			videoEl.volume = 1;
			if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
		} else videoEl.volume = Math.min(v, 1);
		if (unmute && v > 0) videoEl.muted = false;
	}

	/*
	 * The slider: its left half is 0–100%, its right half 100–400%, so ordinary volumes keep
	 * the fine control they had.
	 */
	const sliderOf = (v: number) => (v <= 1 ? v / 2 : 0.5 + (v - 1) / ((MAX_VOLUME - 1) * 2));
	const volumeOf = (p: number) => (p <= 0.5 ? p * 2 : 1 + (p - 0.5) * 2 * (MAX_VOLUME - 1));

	function setVol(e: Event) {
		if (!videoEl) return;
		const input = e.target as HTMLInputElement;
		const v = Math.round((soundBlocked ? +input.value : volumeOf(+input.value)) * 100) / 100;
		volume = v;
		applyVolume(v);
		keepVolume(v);
		placeVolTip(input);
	}

	/** Double-click the volume slider: back to 100%. */
	async function resetVol(e: Event) {
		if (!videoEl) return;
		const input = e.target as HTMLInputElement;
		volume = 1;
		if (muted) toggleMute();
		applyVolume(1);
		keepVolume(1);
		// (Once the slider has moved to 100%, so the percentage sits over its knob.)
		await tick();
		placeVolTip(input);
	}

	/*
	 * The percentage over the slider's knob while it's dragged (and a moment after). It sits in the
	 * volume group, not the slider, whose box is clipped so it can slide open.
	 */
	let volTip = $state<{ x: number; showing: boolean }>({ x: 0, showing: false });
	let volTipTimer: ReturnType<typeof setTimeout> | undefined;
	function placeVolTip(input: HTMLInputElement) {
		const group = input.closest('.vol-group');
		if (!group) return;
		const box = input.getBoundingClientRect();
		const thumb = 12;
		const x = box.left - group.getBoundingClientRect().left + thumb / 2 + (+input.value) * (box.width - thumb);
		volTip = { x, showing: true };
		clearTimeout(volTipTimer);
		volTipTimer = setTimeout(() => (volTip = { ...volTip, showing: volDragging }), 700);
	}
	let volDragging = false;
	function volDragStart(e: PointerEvent) {
		volDragging = true;
		placeVolTip(e.currentTarget as HTMLInputElement);
		const end = () => {
			volDragging = false;
			clearTimeout(volTipTimer);
			volTipTimer = setTimeout(() => (volTip = { ...volTip, showing: false }), 700);
			window.removeEventListener('pointerup', end);
			window.removeEventListener('pointercancel', end);
		};
		window.addEventListener('pointerup', end);
		window.addEventListener('pointercancel', end);
	}
	onDestroy(() => clearTimeout(volTipTimer));

	/** A slider moved with the mouse or a finger lets go of the keyboard: space and the arrows are the player's again. */
	const letsGo: Attachment<HTMLInputElement> = (slider) => {
		const held = () => window.addEventListener('pointerup', () => slider.blur(), { once: true });
		slider.addEventListener('pointerdown', held);
		return () => slider.removeEventListener('pointerdown', held);
	};

	/** Arrow keys: 10% at a time up to 100%, then 25%. */
	function stepVolume(up: boolean) {
		const step = up ? (volume >= 1 ? 0.25 : 0.1) : volume > 1 ? 0.25 : 0.1;
		const next = Math.round(Math.min(soundBlocked ? 1 : MAX_VOLUME, Math.max(0, volume + (up ? step : -step))) * 100) / 100;
		volume = next;
		applyVolume(next);
		keepVolume(next);
	}

	/*
	 * The volume set for a title, on this device: a show's goes on for all its episodes, however
	 * they're opened (100% is simply forgotten).
	 */
	const volumeKey = () => `catalog:volume:${bareTitle().toLowerCase()}`;
	let volumeSaveTimer: ReturnType<typeof setTimeout> | undefined;
	function keepVolume(v: number) {
		const key = volumeKey();
		clearTimeout(volumeSaveTimer);
		volumeSaveTimer = setTimeout(() => {
			try {
				if (Math.abs(v - 1) < 0.01) localStorage.removeItem(key);
				else localStorage.setItem(key, String(v));
			} catch {}
		}, 400);
	}

	/** A boost past 100% waiting for a click: before one, the page's audio would only play silence. */
	let pendingBoost = 0;
	let volumeFor = '';
	$effect(() => {
		const title = bareTitle();
		const el = videoEl;
		untrack(() => {
			if (!el || !title || title === volumeFor) return;
			const another = volumeFor !== '';
			volumeFor = title;
			let saved = NaN;
			try {
				saved = Number(localStorage.getItem(volumeKey()) ?? NaN);
			} catch {}
			if (!(saved >= 0 && saved <= MAX_VOLUME)) {
				// Another title opened here: the last one's volume doesn't carry over to it.
				if (another && volume !== 1) {
					pendingBoost = 0;
					volume = 1;
					applyVolume(1);
				}
				return;
			}
			const activated =
				pageActivated ||
				((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive ?? true);
			volume = saved;
			if (saved > 1 && !activated) {
				pendingBoost = saved;
				applyVolume(1);
			} else applyVolume(saved);
		});
	});
	$effect(() => {
		if (!pageActivated) return;
		untrack(() => {
			if (!pendingBoost) return;
			const v = pendingBoost;
			pendingBoost = 0;
			volume = soundBlocked ? Math.min(v, 1) : v;
			applyVolume(volume);
		});
	});

	function nativeAudioTracks(): NativeAudioTrack[] {
		return Array.from((videoEl as (HTMLVideoElement & { audioTracks?: ArrayLike<NativeAudioTrack> }) | undefined)?.audioTracks ?? []);
	}

	function audioTracks(): { lang?: string; name?: string; url?: string }[] {
		if (dashInstance) return dashAudioTracks.map((t: any) => ({ lang: t.lang, name: t.labels?.[0]?.text || t.lang || '' }));
		return hlsInstance?.audioTracks ?? nativeAudioTracks().map((t) => ({ lang: t.language, name: languageName(t.language, t.label) }));
	}

	/** The sound tracks for the menus, and the one that's playing. */
	function listAudioTracks(playing: number) {
		hlsAudioTracks = audioTracks().map((t, i) => ({ id: i, name: t.name || t.lang || `Track ${i + 1}`, lang: t.lang ?? '', url: t.url ?? '' }));
		hlsActiveAudio = playing;
	}

	function switchAudioTrack(id: number) {
		if (hlsInstance) hlsInstance.audioTrack = id;
		else if (dashInstance) {
			const track = dashAudioTracks[id];
			if (track) try { dashInstance.setCurrentTrack(track); } catch {}
		}
		else nativeAudioTracks().forEach((track, i) => (track.enabled = i === id));
		hlsActiveAudio = id;
	}

	function setAudioTrack(id: number) {
		const track = audioTracks()[id];
		if (!track) return;
		switchAudioTrack(id);
		preferredAudioName = track.name || track.lang || '';
		pickedLanguage(spokenIn(track));
		recheckSubsForAudio();
	}

	function setHlsLevel(index: number) {
		if (!hlsInstance) return;
		holdLevel(hlsInstance, index);
		hlsInstance.currentLevel = index;
		hlsActiveLevel = index;
	}

	/*
	 * Only this quality is ever played, until someone picks another. hls.js otherwise drops to a
	 * lower quality by itself when a piece fails, and from then on changes quality as it likes
	 * (the "quality changed" in the stop log). Never automatically: with nothing to switch to, a
	 * failed piece is fatal to hls.js, and the player's own recovery takes over (a fresh link, or
	 * the other copy at the same spot); constant stops offer "Lower quality" as a choice.
	 */
	function holdLevel(hls: Hls, level: number) {
		hls.autoLevelCapping = level;
		hls.config.minAutoBitrate = hls.levels[level]?.maxBitrate ?? 0;
	}

	/** The next playable quality below `level`, or -1. (By picture size/bitrate: 4K can be listed first.) */
	function levelBelow(level: number): number {
		return hlsInstance ? hlsLevelBelow(hlsInstance.levels, playableLevels, level) : -1;
	}

	/*
	 * Playing a second, stopping to load, playing a second, again and again (a family
	 * Fire TV, 2026-11-23, with "Timing subtitles to the video…" up the whole time). Every stop
	 * counts here, the player's own small steps past a stalled picture too, which the stop log and
	 * the box above leave out, and a rebuilt player doesn't start the count again: five in a minute
	 * is a loop. It's sent as a problem report, once per episode, with what was going on. On a TV,
	 * the TV's own hearing for auto-timing (a copy with its sound inside the picture) is stopped
	 * then: it's the one extra job the TV does while playing.
	 */
	let stopStarts: number[] = [];
	let stopLoopSent = false;
	/** The TV stopped its own hearing for this episode (see above). */
	let tvHearingOff = false;
	function noteStopStart() {
		const v = videoEl;
		if (!v || v.currentTime < 1 || loadingEpisode || switchingEpisode || changingQuality || userPaused) return;
		const now = performance.now();
		// The load after the remote or the mouse moved it is expected.
		if (now - lastInputAt < 3000) return;
		stopStarts = stopStarts.filter((t) => now - t < 60_000);
		stopStarts.push(now);
		if (stopStarts.length < 5 || stopLoopSent) return;
		stopLoopSent = true;
		// (A copy with its own sound track is heard by the computer for a TV, not by the TV.)
		const ownTrack = Boolean(hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url) || isDashStream(streamUrl);
		const tvHearing = isTv() && Boolean(subSync) && subAutoSync && !ownTrack && !tvHearingOff;
		sendProblemReport(videoTitle || startParams.get('title') || 'A video', {
			error: 'Keeps playing a moment and stopping to load',
			stopsInAMinute: stopStarts.length,
			...tvPlaybackFacts(),
			timingSubtitles: timingSubs,
			tvHearing,
			events: playerEvents.slice(-12).map((e) => `${Math.round((e.at - now) / 100) / 10}s ${e.what}`),
			...playbackNow(),
			...stopDetails(),
			copy: activeFile?.name ?? '',
			why: debugInfo.slice(0, 800),
			kind: liveMode ? 'live' : replayMode ? 'replay' : downloadMode ? 'download' : 'video'
		});
		if (tvHearing) {
			tvHearingOff = true;
			timingSubs = false;
			notePlayerEvent('stopped hearing for auto-timing on this TV (kept stopping to load)');
		}
	}

	/** A stop to load that wasn't caused by a jump: the third in two minutes brings up the choice. */
	function noteSlowStop() {
		if (!videoEl || isVideoSeeking || videoEl.currentTime < 5 || slowOffer || slowOfferDeclined) return;
		const now = performance.now();
		// (Right after a jump there's little loaded yet: a stop then says nothing about the server.)
		if (now - lastSeekAt < 10_000) return;
		slowStops = slowStops.filter((t) => now - t < 120_000);
		slowStops.push(now);
		if (slowStops.length < 3) return;
		slowStops = [];
		const at = hlsInstance ? (hlsInstance.loadLevel >= 0 ? hlsInstance.loadLevel : hlsInstance.currentLevel) : -1;
		const lower = at >= 0 ? levelBelow(at) : -1;
		// Auto-started 4K HEVC that keeps stopping: lower to clear-audio H.264 by itself rather than
		// sit buffering (a hand-picked 4K row still offers the choice instead).
		if (lower >= 0 && hlsInstance && at >= 0 && isHevcLevel(hlsInstance.levels[at]) && !levelPickedByHand) {
			setHlsLevel(clearAudioLevel(hlsInstance.levels, playableLevels, lower));
			showQualityToast('Switching quality…', 3000);
			return;
		}
		const freshLink = Boolean(activeFile?.fid && shareOf(activeFile));
		const other = otherSource();
		if (lower < 0 && !freshLink && !other) return;
		// Another source is offered once it has answered with a link (it may have nothing yet).
		slowOffer = { lower, height: lower >= 0 ? (hlsInstance?.levels[lower]?.height ?? 0) : 0, freshLink, other: null };
		if (other) {
			askCopy(other).then((answer) => {
				if (answer.url && slowOffer && !slowOffer.other) slowOffer = { ...slowOffer, other };
			});
		}
	}

	/*
	 * How playback is going, for the stats in the player and the log kept of every stop to load
	 * (Settings → Playback; src/lib/server/playbackLog.ts): each recent piece's own download speed
	 * and server, how much is loaded ahead, and what else Catalog is downloading meanwhile.
	 */
	const mbps = (bytes: number, ms: number) => Math.round(((bytes * 8) / Math.max(ms, 1) / 1000) * 10) / 10;
	function playbackNow() {
		const now = performance.now();
		const video = recentPieces.filter((p) => p.kind === 'video' && now - p.at < 60_000).slice(-6);
		const sound = recentPieces.filter((p) => p.kind === 'audio' && now - p.at < 60_000).slice(-6);
		const level = hlsInstance && hlsInstance.currentLevel >= 0 ? hlsInstance.levels[hlsInstance.currentLevel] : null;
		return {
			title: videoTitle,
			source: liveMode ? `Live TV · ${liveNow.name}` : replayMode ? 'Replay' : (activeFile?.source ?? 'Showbox'),
			quality: activeQuality,
			height: videoEl?.videoHeight ?? 0,
			tv: tvMode,
			position: Math.round(currentTime),
			mediaPosition: Math.round(videoEl?.currentTime ?? 0),
			aheadSeconds: Math.round(bufferedAhead()),
			needsMbps: level?.bitrate ? Math.round(level.bitrate / 100_000) / 10 : null,
			piecesMbps: video.map((p) => mbps(p.bytes, p.ms)),
			fromMemory: video.filter((p) => p.ahead).length,
			servers: [...new Set(video.map((p) => p.host))],
			// Pieces through this computer (a relayed playlist's pieces can come straight from their server).
			relayed: video.length ? video.some((p) => p.host === location.host) : streamUrl.startsWith('/api/watch/relay?'),
			previewsDownloading: strip?.busy ?? 0,
			hearingSound: subSync?.fetchingSound ?? false,
			// A separate sound track can run out on its own: both are kept, and how long each of
			// its last pieces took (they're small, so speeds say little).
			pictureAhead: trackRanges.video ? Math.round(aheadIn(trackRanges.video)) : null,
			soundAhead: trackRanges.audio ? Math.round(aheadIn(trackRanges.audio)) : null,
			soundPiecesSeconds: sound.map((p) => Math.round(p.ms / 100) / 10),
			// Downloaded onto the computer ahead (7Movies, Movy): how much, and how far past here.
			heldPercent: heldCount.total ? Math.round((heldCount.held / heldCount.total) * 100) : null,
			heldAhead: Math.round(Math.max(0, (heldRanges.find((r) => r.start <= currentTime + 1 && r.end > currentTime)?.end ?? currentTime) - currentTime)),
			heldGoing: heldCount.going
		};
	}

	/** The separate picture and sound tracks' loaded parts, as last added to. */
	let trackRanges: Partial<Record<string, TimeRanges>> = {};

	let lastStopLogged = 0;
	/** A stop to load under way: when it began and what was going on then. */
	let stopOpen: { since: number; seen: Record<string, unknown>; waiting: PieceWait | null } | null = null;
	let stopTimer: ReturnType<typeof setTimeout> | undefined;
	let streamHasFrame = false;
	let streamHasPlayed = $state(false);
	let streamSeekLoading = false;

	/*
	 * A stop to load, kept with what was going on (once every 20 seconds at most), once it's over:
	 * how long it lasted, and what the player was waiting for. Every stop used to say "No clear
	 * cause in the numbers": most kept were switches (another source, episode or a fresh link,
	 * logged as the old video was cleared, so all zeros), and the rest only had the pieces that
	 * had arrived, not the one that hadn't, nor the picture's own decoding.
	 */
	function stopStarted() {
		const v = videoEl;
		if (!v || stopOpen || isVideoSeeking || v.currentTime < 5 || performance.now() - lastStopLogged < 20_000) return;
		// A switch, not a stop.
		if (loadingEpisode || changingQuality || refreshingStream || switchingEpisode || !v.videoHeight) return;
		// The load after a jump is expected (even if an older part of the buffer is still around):
		// a real stall there is kept by watchJumpLoad after 8 s.
		if (performance.now() - lastSeekAt < 3000) return;
		const waiting = waitedPiece();
		stopOpen = { since: performance.now(), seen: { ...playbackNow(), ...stopDetails() }, waiting };
		clearTimeout(stopTimer);
		stopTimer = setTimeout(() => stopEnded('still'), 30_000);
	}

	/*
	 * The load after a jump is left out above, however long it took: Skip Intro on Dungeon Meshi
	 * E10 "loading for a while" left nothing in the log. One still loading 8 s after the jump is kept,
	 * counted from the jump.
	 */
	let jumpLoadTimer: ReturnType<typeof setTimeout> | undefined;
	function watchJumpLoad() {
		clearTimeout(jumpLoadTimer);
		const jumpedAt = lastSeekAt;
		jumpLoadTimer = setTimeout(() => {
			const v = videoEl;
			if (!v || stopOpen || lastSeekAt !== jumpedAt || v.paused || v.readyState >= 3) return;
			if (loadingEpisode || changingQuality || refreshingStream || switchingEpisode) return;
			stopOpen = { since: jumpedAt, seen: { ...playbackNow(), ...stopDetails(), afterJump: true }, waiting: waitedPiece() };
			clearTimeout(stopTimer);
			stopTimer = setTimeout(() => stopEnded('still'), 30_000);
		}, 8000);
	}
	onDestroy(() => clearTimeout(jumpLoadTimer));
	onDestroy(() => clearTimeout(jumpCheck));

	/*
	 * How long the video has stood still while it should be playing, however that came about. The stall watch
	 * counts from its own last step, and each step (loading restarted, a fresh link, a rebuilt player) starts it
	 * again, so a video stuck for good through all of them was never reported (tested 2026-11-23, and again
	 * 2026-12-27). Here only playing starts the count again, or nobody waiting: paused, hidden (a Fire TV with its
	 * screen off, report #339), the first loading screen (it has its own report) or the end.
	 *
	 * Sent once a fresh link has had 10 s to help, or after 45 s whatever was tried.
	 */
	const STILL_EVERY = 2000;
	let stillFor = 0;
	let stillAt = -1;
	/** The same, with the picture ready to play on: nothing's missing, the player itself is stuck. */
	let readyStillFor = 0;
	let readySteps = 0;
	/** Every seek starts a new place: the frozen watch must not count frames across a jump. */
	let seekSerial = 0;
	/** Jumps the viewer made (keys, remote, pointer): the still watch starts over from those. */
	let userSeekSerial = 0;
	let userSeekAt = 0;
	/** When unstickReady steps 0.1 s on: that seek is the player's own, so it keeps readySteps. */
	let ownStepAt = 0;
	onMount(() => {
		let checked = performance.now();
		let seenUserSeek = userSeekSerial;
		const timer = setInterval(() => {
			const v = videoEl;
			const now = performance.now();
			// (A sleeping computer's or a busy TV's late tick counts as one.)
			const passed = Math.min(now - checked, 2 * STILL_EVERY);
			checked = now;
			const userSeeked = userSeekSerial !== seenUserSeek;
			seenUserSeek = userSeekSerial;
			const moved = v ? v.currentTime - stillAt : 0;
			stillAt = v?.currentTime ?? -1;
			const nobodyWaits = !v || userPaused || document.hidden || loading || loadingEpisode || !streamUrl || v.ended || Boolean(problem) || sportsMode;
			// (Played on, not a jump and not a player put back at its place after a fresh link. At 0.25x
			// a full tick moves only 0.5 s, and a 0.1 s unstick step at 0x mustn't look like moving either.)
			const expected = v ? (passed / 1000) * Math.max(0.25, v.playbackRate) : 0;
			const movedOn = moved > Math.min(0.6, expected * 0.4) && moved < 2 + (passed / 1000) * 4;
			if (nobodyWaits || movedOn) {
				stillFor = readyStillFor = readySteps = 0;
				return;
			}
			// (Being changed over, or stopped by the system: neither waiting nor playing.)
			if (!v || v.paused || changingQuality || refreshingStream) return;
			// A jump by the viewer is not the player standing still: start over from the new place.
			// Rapid seeking used to build a "ready but not moving" step/decoder rebuild in the middle
			// of it. Internal seeks (a fresh-link landing) keep the still count, so a real stall is
			// still reported on time through its retries.
			if (userSeeked || (userSeekAt > 0 && now - userSeekAt < 1500) ||
				(v.seeking && (now - lastInputAt < 2000 || (padPressedAt() && now - padPressedAt() < 2000)))) {
				stillFor = readyStillFor = 0;
				return;
			}
			stillFor += passed;
			if (v.readyState >= 3 && !v.seeking) {
				readyStillFor += passed;
				unstickReady(v);
			} else {
				readyStillFor = 0;
				// The picture stopped with no 'waiting' event (a Fire TV, reports 325 and 327): the stall watch takes it from here.
				if (stillFor > 1000 && !stalledOut && !stallTimer) watchForStall();
			}
			if (stillFor > 45_000 || (stillFor > 25_000 && streamRefreshes > 0 && now - lastRefreshAt > 10_000)) reportStuck(stillFor);
		}, STILL_EVERY);
		return () => clearInterval(timer);
	});

	/**
	 * Everything is there and it still doesn't move. The stall watch lets go as soon as a video is ready, so nothing
	 * was tried at all (reports 325 and 327). A small step after 6 s, the decoder rebuilt after 10, then a fresh link:
	 * slower than the stall watch's, as a TV can take a few seconds to begin with all of it loaded.
	 */
	function unstickReady(v: HTMLVideoElement) {
		if (readySteps === 0 && readyStillFor > 6000) {
			readySteps = 1;
			notePlayerEvent('ready but not moving: stepped 0.1 s on');
			ownStepAt = performance.now();
			v.currentTime += 0.1;
		} else if (readySteps === 1 && readyStillFor > 10_000 && hlsInstance) {
			readySteps = 2;
			mediaRecoveredAt = performance.now();
			notePlayerEvent('ready but not moving: decoder rebuilt');
			const at = v.currentTime;
			reloadingByItself('picture decoder rebuilt', at);
			v.addEventListener('canplay', () => { if (!userPaused) v.play().catch(() => {}); }, { once: true });
			hlsInstance.recoverMediaError();
			if (at > 0) v.currentTime = at;
			watchForStall();
		} else if (readySteps < 3 && readyStillFor > (hlsInstance ? 20_000 : 10_000)) {
			readySteps = 3;
			notePlayerEvent('ready but not moving: a fresh link');
			refreshStream();
		}
	}

	/** `how`: it played again, it was still stopped after 30 s, or the video was left or changed. */
	function stopEnded(how: 'played' | 'still' | 'left') {
		const open = stopOpen;
		if (!open) return;
		stopOpen = null;
		clearTimeout(stopTimer);
		const now = performance.now();
		lastStopLogged = now;
		// The piece it was waiting for, if it has come since.
		const came = open.waiting ? pieceDone.get(open.waiting.key) : undefined;
		const report = {
			...open.seen,
			stoppedSeconds: Math.round((now - open.since) / 100) / 10,
			ended: how,
			resumedPosition: how === 'played' ? Math.round(videoEl?.currentTime ?? 0) : null,
			pieceCameAfter: came && open.waiting ? Math.round((came - open.waiting.since) / 100) / 10 : null
		};
		fetch('/api/watch/playback-log', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(report),
			keepalive: true
		}).catch(() => {});
	}

	/** hls.js's warnings, in words (the stop log shows them). */
	const PLAYER_WARNINGS: Record<string, string> = {
		bufferAppendNoProgress: "a piece wouldn't go in (damaged or starts late in this copy)",
		bufferAppendError: "a piece wouldn't go in",
		bufferAddCodecError: "this copy's picture or sound format can't be decoded here",
		bufferStalledError: 'the picture stalled',
		bufferNudgeOnStall: 'nudged past a stall',
		bufferSeekOverHole: 'skipped a hole in the video',
		bufferFullError: 'memory for the video was full',
		fragLoadTimeOut: 'a piece took too long to come',
		fragLoadError: "a piece didn't download",
		fragParsingError: "a piece couldn't be read",
		fragDecryptError: "a piece couldn't be unlocked",
		levelLoadTimeOut: 'the playlist took too long',
		levelLoadError: "the playlist didn't load",
		audioTrackLoadError: "the sound track's playlist didn't load",
		internalException: 'the player hit an error'
	};

	/** What happened in the 30 s before (see notePlayerEvent), newest last. */
	let playerEvents: { at: number; what: string }[] = [];
	let lastSeekAt = 0;
	// A page error while the player is open says what it was doing (problemReport.ts).
	$effect(() =>
		addReportContext('player', () => {
			const now = performance.now();
			return {
				...playerReportMedia(),
				source: activeFile?.source ?? (activeFile ? 'Showbox' : null),
				copy: activeFile?.name ?? null,
				events: playerEvents.slice(-10).map((e) => `-${((now - e.at) / 1000).toFixed(1)}s ${e.what}`)
			};
		})
	);

	function notePlayerEvent(what: string) {
		const now = performance.now();
		playerEvents = playerEvents.filter((e) => now - e.at < 30_000);
		// (The same warning several times in a row is one.)
		const last = playerEvents[playerEvents.length - 1];
		if (last?.what === what && now - last.at < 2000) last.at = now;
		else playerEvents.push({ at: now, what });
	}

	/** Pieces asked for and not here yet (by track), and when recent ones arrived. */
	type PieceWait = { key: string; kind: string; n: number; since: number };
	const piecesAsked = new Map<string, PieceWait>();
	const pieceDone = new Map<string, number>();
	let lastPieceAt = 0;
	const firstPieces = new Set<string>();
	const loadedMs = (stats: { loading: { start: number; end: number } }) => Math.round(stats.loading.end - stats.loading.start);
	function pieceAsked(frag: { type: string; sn: number | string }) {
		if (frag.sn === 'initSegment') {
			notePlayerEvent(`init segment requested (${frag.type})`);
			return;
		}
		if (typeof frag.sn !== 'number' || frag.type === 'subtitle') return;
		if (!firstPieces.has(frag.type)) {
			firstPieces.add(frag.type);
			notePlayerEvent(`first fragment requested (${frag.type} #${frag.sn})`);
		}
		const kind = frag.type === 'audio' ? 'sound' : 'picture';
		piecesAsked.set(kind, { key: `${kind}:${frag.sn}`, kind, n: frag.sn, since: performance.now() });
	}
	function pieceArrived(frag: { type: string; sn: number | string; stats: { loading: { start: number; end: number } } }) {
		if (frag.sn === 'initSegment') {
			notePlayerEvent(`init segment loaded (${frag.type}, ${loadedMs(frag.stats)} ms)`);
			return;
		}
		if (typeof frag.sn !== 'number' || frag.type === 'subtitle') return;
		const kind = frag.type === 'audio' ? 'sound' : 'picture';
		const key = `${kind}:${frag.sn}`;
		if (piecesAsked.get(kind)?.key === key) piecesAsked.delete(kind);
		lastPieceAt = performance.now();
		pieceDone.set(key, lastPieceAt);
		if (pieceDone.size > 40) pieceDone.delete(pieceDone.keys().next().value!);
	}
	/** The piece asked for longest ago and still not here. */
	function waitedPiece(): PieceWait | null {
		let oldest: PieceWait | null = null;
		for (const wait of piecesAsked.values()) if (!oldest || wait.since < oldest.since) oldest = wait;
		return oldest;
	}

	/** Frames drawn and dropped, every 2 s while playing (for whether the picture kept up). */
	let frameMarks: { at: number; total: number; dropped: number; corrupted: number }[] = [];
	function markFrames() {
		const quality = videoEl?.getVideoPlaybackQuality?.();
		if (!quality) return;
		const corrupted = (quality as VideoPlaybackQuality & { corruptedVideoFrames?: number }).corruptedVideoFrames ?? 0;
		const now = performance.now();
		frameMarks.push({ at: now, total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames, corrupted });
		if (frameMarks.length > 10) frameMarks.shift();
		if (videoEl && !videoEl.paused && !videoEl.seeking && !document.hidden && frameMarks.length >= 3) {
			const base = frameMarks[0];
			const dt = quality.totalVideoFrames - base.total;
			const dd = quality.droppedVideoFrames - base.dropped;
			const dc = corrupted - base.corrupted;
			if (dc >= 2 || (dt >= 40 && dd / dt >= 0.25)) showGlitchHint();
		}
	}

	/** What the stop log needs beyond the stats: the picture, the loaded parts, the moments before. */
	function stopDetails() {
		const v = videoEl!;
		const now = performance.now();
		const t = v.currentTime;
		// A hole in what's loaded where it stopped, just ahead or just behind (the browser won't
		// play over one; SVU's HEVC copy has pieces whose picture starts 2 s late).
		let gap: number | null = null;
		for (let i = 0; i < v.buffered.length; i++) {
			const start = v.buffered.start(i);
			const end = v.buffered.end(i);
			const before = i > 0 ? v.buffered.end(i - 1) : null;
			if (before !== null && start > t - 3 && start <= t + 2 && start - before > 0.1) {
				gap = Math.round((start - before) * 100) / 100;
				break;
			}
			if (start <= t && end > t + 0.3) continue;
			if (start > t - 0.1 && start - t < 2) {
				gap = Math.round((start - t) * 100) / 100;
				break;
			}
		}
		const tenAgo = frameMarks.find((m) => now - m.at <= 11_000);
		const quality = v.getVideoPlaybackQuality?.();
		const drawn = tenAgo && quality ? quality.totalVideoFrames - tenAgo.total : null;
		const dropped = tenAgo && quality ? quality.droppedVideoFrames - tenAgo.dropped : null;
		const level = hlsInstance?.levels[hlsInstance.currentLevel >= 0 ? hlsInstance.currentLevel : hlsInstance.loadLevel];
		const waiting = waitedPiece();
		return {
			phase: !streamHasFrame || !streamHasPlayed ? 'starting' : streamSeekLoading ? 'seek-loading' : 'stalled after playing',
			hevc: Boolean(activeFile?.hevc) || /^(hvc1|hev1)/.test(level?.videoCodec ?? ''),
			framesDrawn: drawn,
			framesDropped: dropped,
			gap,
			readyState: v.readyState,
			hidden: document.hidden,
			waitingFor: waiting ? { kind: waiting.kind, n: waiting.n, seconds: Math.round((now - waiting.since) / 100) / 10 } : null,
			lastPieceSecondsAgo: lastPieceAt ? Math.round((now - lastPieceAt) / 100) / 10 : null,
			before: playerEvents.filter((e) => now - e.at < 30_000).map((e) => ({ secondsBefore: Math.round((now - e.at) / 100) / 10, what: e.what }))
		};
	}

	/*
	 * The picture stuck while the sound plays on (friends' Deadpool, 2026-10-21: "the audio went
	 * out of time and the scene froze", again after reloading). A piece the browser can't decode
	 * stops the picture but not the clock or the sound, so the stall watch never noticed. Every
	 * 2 s while playing: if the clock has run 4 s and no new frames were drawn, the decoder is
	 * rebuilt in place and the sound put back with the picture; again within 2 minutes, a fresh
	 * link; a third time, it says so (switching source by itself could land at the wrong spot:
	 * other sources' copies are other cuts). Each is kept in the stop log.
	 */
	let frozenCheck: { frames: number; clock: number; seek: number } | null = null;
	let frozenRecoveries: number[] = [];

	function checkFrozenPicture() {
		markFrames();
		const v = videoEl;
		const quality = v?.getVideoPlaybackQuality?.();
		// Only while it should be drawing: playing, loaded, on screen, nothing else under way.
		if (!v || !quality || v.paused || v.seeking || isVideoSeeking || v.readyState < 3 || document.hidden || !hlsInstance || loadingEpisode || changingQuality || refreshingStream) {
			frozenCheck = null;
			return;
		}
		// A jump moves the clock without drawing frames: a fresh baseline after every seek, or
		// fast scrubbing looked like the clock running 4 s while the picture had frozen (report #376).
		const now = { frames: quality.totalVideoFrames, clock: v.currentTime, seek: seekSerial };
		if (!frozenCheck || frozenCheck.seek !== seekSerial || now.clock < frozenCheck.clock) {
			frozenCheck = now;
			return;
		}
		if (now.clock - frozenCheck.clock < 4) return;
		const frozen = now.frames - frozenCheck.frames < 3;
		frozenCheck = now;
		if (frozen) recoverFrozenPicture();
	}

	function recoverFrozenPicture() {
		if (!videoEl || !hlsInstance) return;
		const now = performance.now();
		frozenRecoveries = frozenRecoveries.filter((t) => now - t < 120_000);
		frozenRecoveries.push(now);
		fetch('/api/watch/playback-log', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...playbackNow(), ...stopDetails(), what: 'Picture froze while the sound played', recovery: frozenRecoveries.length }),
			keepalive: true
		}).catch(() => {});
		const at = videoEl.currentTime;
		if (frozenRecoveries.length === 1) {
			// The decoder rebuilt where it is; the seek lines the sound up with the picture again.
			mediaRecoveredAt = now;
			notePlayerEvent('decoder rebuilt (frozen picture)');
			reloadingByItself('picture decoder rebuilt', at);
			hlsInstance.recoverMediaError();
			seekAfterLoad = at;
			videoEl.currentTime = at;
		} else if (frozenRecoveries.length === 2 && isHdr(activeFile?.name) && copyInstead(true)) {
			// An HDR or Dolby Vision copy whose picture stopped again: Febbox's conversion of it, or the
			// computer's own HDR decoding, is what broke (VisionQuest on a friend's computer: sound,
			// a grey picture, 2026-12-06). A copy without HDR plays on from the same spot.
			frozenRecoveries = [];
			void moveToAnotherCopy('picture froze on an HDR copy', "This copy's picture stopped", true);
		} else if (frozenRecoveries.length === 2) {
			refreshStream();
		} else {
			frozenRecoveries = [];
			showQualityToast("This part won't play from here. Try another quality or source from the list.");
		}
	}

	$effect(() => {
		if (!playing || !streamUrl) return;
		frozenCheck = null;
		const timer = setInterval(checkFrozenPicture, 2000);
		return () => clearInterval(timer);
	});

	/*
	 * The browser's own player gave up on the video (its `error`): the sound device went away
	 * (headphones off, a monitor asleep), or something in a piece. hls.js only finds out when it next
	 * has a piece to add, and with five minutes loaded it has none for a while: The Boxtrolls stood at
	 * 0:06 for good, "audio render error" (a friend, 2026-12-14). Rebuilt where it is, at most four
	 * times in two minutes; then the usual way for a video that's stuck.
	 */
	let gaveUpAt: number[] = [];
	function browserGaveUp() {
		const v = videoEl;
		// (A plain file that won't start has its own way: see where it's set up.)
		if (!v?.error || !streamUrl || !(hlsInstance || streamHasPlayed)) return;
		const now = performance.now();
		const at = v.currentTime;
		notePlayerEvent(`the browser stopped the video (${v.error.code} ${v.error.message.slice(0, 80)})`);
		gaveUpAt = gaveUpAt.filter((t) => now - t < 120_000);
		gaveUpAt.push(now);
		if (!hlsInstance || gaveUpAt.length > 4) {
			refreshStream();
			return;
		}
		mediaRecoveredAt = now;
		reloadingByItself('the browser stopped the video', at);
		if (!userPaused) v.addEventListener('canplay', () => v.play().catch(() => {}), { once: true });
		hlsInstance.recoverMediaError();
		if (at > 0) v.currentTime = at;
		watchForStall();
	}

	/** The stats in the corner of the player (Settings → Playback stats), per device. */
	const STATS_KEY = 'catalog:playerStats';
	let showStats = $state(untrack(() => {
		try {
			return localStorage.getItem(STATS_KEY) === '1';
		} catch {
			return false;
		}
	}));
	let stats = $state<ReturnType<typeof playbackNow> | null>(null);
	$effect(() => {
		if (!showStats) return;
		stats = playbackNow();
		const timer = setInterval(() => (stats = playbackNow()), 1000);
		return () => clearInterval(timer);
	});
	function toggleStats() {
		showStats = !showStats;
		try {
			localStorage.setItem(STATS_KEY, showStats ? '1' : '0');
		} catch {}
	}

	/*
	 * The box offers one thing, the one most likely to help (it had five buttons, and stayed until one
	 * was pressed: owner, 2026-12-14): another source that has answered, else a lower quality, else a
	 * fresh link. The × keeps loading, and isn't asked again for this video.
	 */
	const slowFix = $derived.by((): { choice: 'fresh' | 'lower' | 'other'; label: string } | null => {
		const offer = slowOffer;
		if (!offer) return null;
		if (offer.other) return { choice: 'other', label: `Play on ${offer.other.source ?? 'Showbox'}` };
		if (offer.lower >= 0) return { choice: 'lower', label: `Lower quality (${qualityName(offer.height, hlsLevels[offer.lower]?.width)})` };
		return offer.freshLink ? { choice: 'fresh', label: 'Try a fresh link' } : null;
	});

	/** And it goes by itself once the video plays on: 5 s without a stop and some loaded ahead, or 10 s. */
	$effect(() => {
		if (!slowOffer) return;
		let playedOn = 0;
		const timer = setInterval(() => {
			const v = videoEl;
			if (!v || v.paused || v.seeking || v.readyState < 3) playedOn = 0;
			else playedOn += 0.5;
			if (playedOn >= 10 || (playedOn >= 5 && bufferedAhead() >= 10)) slowOffer = null;
		}, 500);
		return () => clearInterval(timer);
	});

	function slowChoice(choice: 'fresh' | 'lower' | 'other' | 'keep') {
		const offer = slowOffer;
		slowOffer = null;
		if (!offer) return;
		if (choice === 'fresh') refreshStream();
		else if (choice === 'lower' && offer.lower >= 0) setHlsLevel(hlsInstance ? clearAudioLevel(hlsInstance.levels, playableLevels, offer.lower) : offer.lower);
		else if (choice === 'other' && offer.other) changeToFile(offer.other);
		else slowOfferDeclined = true;
	}

	/*
	 * Another source's copy of this episode, for "Keeps stopping to load". When Movy's or 7Movies'
	 * server is slow over pieces it hasn't got yet (20 s to 4 minutes each, 2026-10-24: AHS S13E9 on
	 * one TV), a fresh link is the same server; another source carries on at once, from the same
	 * spot. Same language, and no subtitles in the picture unless that's what's playing; Showbox's
	 * first unless its daily allowance is used up.
	 */
	function otherSource(): FileOption | null {
		const playing = activeFile;
		if (!playing) return null;
		const same = (f: FileOption) => (f.source ?? 'Showbox') === (playing.source ?? 'Showbox');
		const language = hearing();
		const candidates = currentFiles.filter(
			(f) => !same(f) && playableHere(f) && hasSound(f, language) && !(f.burnedIn && !playing.burnedIn) && !knownEmpty(f)
		);
		const showbox = febboxOut() ? null : pickFile(candidates.filter((f) => !f.source), preferredQuality, '', fourKOk);
		return showbox ?? ordinaryCopies(candidates.filter(f => !needsHandoff(f))).find(f => f.source) ?? null;
	}

	// On a TV, the choice takes the highlight so the remote can answer it.
	let slowOfferEl: HTMLDivElement | undefined = $state();
	$effect(() => {
		if (tvMode && slowOfferEl) slowOfferEl.querySelector('button')?.focus({ preventScroll: true });
	});

	function toggleFS() {
		if (!playerPageEl) return;
		if (document.fullscreenElement) {
			document.exitFullscreen();
		} else if ((videoEl as any)?.webkitEnterFullscreen && !document.fullscreenEnabled) {
			(videoEl as any).webkitEnterFullscreen();
		} else {
			playerPageEl
				.requestFullscreen()
				// In a web browser, Escape comes to the page too (closing the chat box, not full screen);
				// holding it still leaves full screen. (The Catalog window does this in electron/main.cjs.)
				.then(() => (navigator as any).keyboard?.lock?.(['Escape'])?.catch?.(() => {}))
				.catch(() => {
					if ((videoEl as any)?.webkitEnterFullscreen) (videoEl as any).webkitEnterFullscreen();
				});
		}
	}

	let pipCanvas: HTMLCanvasElement | null = null;
	let pipVideo: HTMLVideoElement | null = null;
	let pipCtx: CanvasRenderingContext2D | null = null;
	let pipAnimFrame: number | null = null;
	let pipStream: MediaStream | null = null;
	let pipNative: HTMLVideoElement | null = null;
	let pipRun = 0;
	let pipOpening = $state(false);

	function drawPiPFrame() {
		if (!pipCanvas || !pipCtx || !videoEl) return;
		try {
		const vw = videoEl.videoWidth || 1280;
		const vh = videoEl.videoHeight || 720;
		if (pipCanvas.width !== vw) pipCanvas.width = vw;
		if (pipCanvas.height !== vh) pipCanvas.height = vh;

		// (The episode before, while the next one loads, is hidden here too.)
		if (oldPicture) {
			pipCtx.fillStyle = '#000';
			pipCtx.fillRect(0, 0, vw, vh);
		} else {
			pipCtx.drawImage(videoEl, 0, 0, vw, vh);
		}

		if (subtitlesOn && !oldPicture) {
			const subs = subsAt(subTimeAt(videoEl.currentTime || 0));
			const text = [plainSubText(subs.top), plainSubText(subs.bottom)].filter(Boolean).join('\n');
			if (text) {
				const lines = text.split('\n');
				const fontSize = Math.round(vh * 0.04);
				pipCtx.font = `${fontSize}px system-ui, sans-serif`;
				pipCtx.textAlign = 'center';
				pipCtx.textBaseline = 'bottom';
				const lineH = fontSize * 1.5;
				const padX = Math.round(fontSize * 1.1);
				const padY = Math.round(fontSize * 0.45);
				const widths = lines.map(l => pipCtx!.measureText(l).width);
				const maxW = Math.max(...widths);
				const boxW = maxW + padX * 2;
				const boxH = lines.length * lineH + padY * 2;
				const boxX = (vw - boxW) / 2;
				const boxY = vh * 0.92 - boxH;
				const r = Math.round(fontSize * 0.28);
				pipCtx.fillStyle = 'rgba(0,0,0,0.5)';
				pipCtx.beginPath();
				if (typeof pipCtx.roundRect === 'function') pipCtx.roundRect(boxX, boxY, boxW, boxH, r);
				else pipCtx.rect(boxX, boxY, boxW, boxH);
				pipCtx.fill();
				pipCtx.fillStyle = '#fff';
				pipCtx.shadowColor = 'rgba(0,0,0,0.9)';
				pipCtx.shadowBlur = 4;
				for (let i = 0; i < lines.length; i++) {
					const y = boxY + padY + (i + 1) * lineH;
					pipCtx.fillText(lines[i], vw / 2, y);
				}
				pipCtx.shadowBlur = 0;
			}
		}
			pipAnimFrame = requestAnimationFrame(drawPiPFrame);
		} catch (err) {
			console.error('PiP drawing failed:', err);
			if (pipVideo && document.pictureInPictureElement === pipVideo) void document.exitPictureInPicture().catch(() => {});
			cleanupPiP();
		}
	}

	/*
	 * The mini player shows a copy of the picture (drawn with the subtitles). Its buttons are the
	 * page's media controls (`setPiPActions`): play/pause work on the video, not the copy, and
	 * previous/next change episode, with the mini player staying open. (A live copy gets no
	 * play/pause button of its own, and Chromium's only skip button reads "Skip Ad", so there's no
	 * Skip Intro here.) The copy follows the video's play/pause too.
	 */
	function onPiPPause() {
		if (videoEl && !videoEl.paused) holdVideo(true);
	}

	function onPiPPlay() {
		if (videoEl?.paused) holdVideo(false);
	}

	/** This video's address, for the mini player or for coming back from it, on `fid` (and episode). */
	function watchAddress(extra: Record<string, string>, episode = activeEpisode, fid = activeFileFid): string {
		const rate: Record<string, string> = playbackRate === 1 ? {} : { rate: String(playbackRate) };
		// A replay or live channel keeps its own address (its id): rebuilt as a title, the mini player
		// played it as a film and saved a second "Movie" row beside the replay's (owner, 2026-11-26).
		if (sportsMode) {
			const params = new URLSearchParams(startParams);
			for (const key of ['mini', 'handoff', 'place', 'height', 'rate']) params.delete(key);
			for (const [key, value] of Object.entries({ ...rate, ...extra })) params.set(key, value);
			return `/watch?${params}`;
		}
		const args = lastResolveArgs;
		const params = new URLSearchParams({
			title: args?.title ?? bareTitle(),
			type: args?.type ?? showType,
			year: args?.year ?? '',
			auto: '1',
			fid: String(fid),
			...rate,
			...extra
		});
		if (args?.tmdb) params.set('tmdb', args.tmdb);
		else if (resolvedTmdbId) params.set('tmdb', showType + ':' + resolvedTmdbId);
		if (showType === 'movie' && activeFile && activeFile.fid === fid) {
			if (activeFile.shareKey) params.set('copy', activeFile.shareKey);
			if (savedMovieCut(currentFiles, fid, activeFile.shareKey)) {
				params.set('cut_fid', String(fid));
				if (activeFile.shareKey) params.set('cut_key', activeFile.shareKey);
			}
		}
		if (showType === 'tv' && episode) {
			params.set('resume_s', String(episode.season));
			params.set('resume_e', String(episode.episode));
		}
		return `/watch?${params}`;
	}

	/** Opens the computer's mini player here (false: not in the desktop app, so the browser's own). */
	async function openMiniPlayer(): Promise<boolean> {
		if (!videoEl) return false;
		// Its place saved first, and handed over to the tenth of a second: the mini player starts there.
		saveProgressSync();
		const place = Math.floor(videoEl.currentTime * 10) / 10;
		try {
			const still = stillOfPicture();
			if (still) localStorage.setItem(MINI_STILL, JSON.stringify({ still, place, duration: videoEl.duration, saved: Date.now() }));
		} catch {}
		// This one plays on while the mini player gets ready out of sight; it asks for the spot when
		// it's ready (handToMini).
		const resp = await fetch('/api/desktop/mini', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			// (And at the quality playing here: its pieces are then the ones the computer just fetched.)
			body: JSON.stringify({ open: watchAddress({ mini: '1', handoff: '1', place: String(place), height: String(hlsInstance?.levels[hlsInstance.currentLevel]?.height ?? '') }) })
		}).catch(() => null);
		return Boolean(resp?.ok);
	}

	/** The mini player is ready (or gave up waiting): this one stops here, and says where. */
	function handToMini(): { at: number; playing: boolean } | null {
		if (!videoEl) return null;
		const handed = { at: videoEl.currentTime, playing: !videoEl.paused };
		saveProgressSync();
		inMini = true;
		userPaused = true;
		videoEl.pause();
		hlsInstance?.stopLoad();
		return handed;
	}

	/** The big player's place now, for the hidden mini player to keep up with. */
	function placeNow(): number | null {
		return videoEl && !inMini ? videoEl.currentTime : null;
	}

	/**
	 * In the mini player, while hidden: its video is loaded from the big player's spot (`bigAt`) on.
	 * When the big one has played past what's loaded here, this one moves up to it.
	 */
	function miniReady(bigAt: number | null): boolean {
		const v = videoEl;
		if (!v || !miniWaiting || v.readyState < 1) return false;
		const target = bigAt ?? v.currentTime;
		const end = Number.isFinite(v.duration) ? v.duration : Infinity;
		const covered = aheadIn(v.buffered);
		if (target > v.currentTime + covered || target < v.currentTime - 1) {
			if (!v.seeking) v.currentTime = Math.min(target + 3, end - 1);
			return false;
		}
		return v.readyState >= 3 && !v.seeking && v.currentTime + covered >= Math.min(target + 6, end - 0.5);
	}

	/** In the mini player: shown now, from where the big one stopped (`at`), playing on if it was. */
	async function miniGo(handed: { at: number; playing: boolean } | null): Promise<boolean> {
		miniWaiting = false;
		miniStill = '';
		if (!videoEl || !handed) return false;
		if (miniStartAt !== null) miniStartAt = handed.at; // its video hasn't started loading yet
		const v = videoEl;
		if (Math.abs(v.currentTime - handed.at) > 0.05) v.currentTime = handed.at;
		if (handed.playing) holdVideo(false);
		// Shown once that spot's picture is up (a second at most).
		await new Promise<void>((done) => {
			const timer = setTimeout(done, 1000);
			const drawn = () => { clearTimeout(timer); done(); };
			if (v.readyState >= 2 && !v.seeking) return drawn();
			v.addEventListener('seeked', drawn, { once: true });
		});
		return true;
	}

	/** In the mini player, as Catalog's window takes over: stops here, and says where. */
	function miniStop(): { at: number; playing: boolean } | null {
		if (!videoEl) return null;
		const at = videoEl.currentTime;
		const playing = !videoEl.paused;
		saveProgressSync();
		userPaused = true;
		playsElsewhere(true);
		videoEl.pause();
		return { at, playing };
	}

	/**
	 * Back from the mini player, before this window shows: the spot it's at is loaded here, paused,
	 * while it plays on. False when this player can't take it there itself (another episode or copy).
	 */
	async function prepareBack(back: MiniBack | null): Promise<boolean> {
		if (!inMini || !videoEl || back?.at == null) return false;
		const episode = back.season ? episodes.find((e) => e.season === back.season && e.episode === back.episode) : activeEpisode;
		if (wentElsewhere(back) || (episode && episode !== activeEpisode) || differentMiniCopy(back) || youtubeWithout(back.at)) return false;
		const v = videoEl;
		// A few seconds on: where the mini player will be by the time this is ready.
		const at = Math.min(back.at + 2, Number.isFinite(v.duration) ? v.duration - 1 : back.at + 2);
		v.currentTime = at;
		hlsInstance?.startLoad(at);
		const until = performance.now() + 6000;
		while (performance.now() < until) {
			const end = Number.isFinite(v.duration) ? v.duration : Infinity;
			if (v.readyState >= 3 && !v.seeking && aheadIn(v.buffered) >= Math.min(8, end - v.currentTime - 0.5)) break;
			await new Promise((r) => setTimeout(r, 150));
		}
		return true;
	}

	/** The picture showing now, as a small JPEG (empty when there's none yet). */
	function stillOfPicture(): string {
		if (!videoEl?.videoWidth) return '';
		try {
			const canvas = document.createElement('canvas');
			canvas.width = Math.min(960, videoEl.videoWidth);
			canvas.height = Math.round((canvas.width * videoEl.videoHeight) / videoEl.videoWidth);
			canvas.getContext('2d')?.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
			return canvas.toDataURL('image/jpeg', 0.8);
		} catch {
			return '';
		}
	}

	/** In the mini player: the big player's last picture and time, until its own video plays. */
	onMount(() => {
		if (!miniMode) return;
		try {
			const handed = JSON.parse(localStorage.getItem(MINI_STILL) ?? 'null');
			localStorage.removeItem(MINI_STILL);
			if (!handed || Date.now() - handed.saved > 30_000 || handed.place !== miniStartAt) return;
			miniStill = handed.still;
			currentTime = handed.place;
			if (handed.duration > 0) duration = handed.duration;
		} catch {}
	});

	type MiniBack = { at: number | null; playing: boolean; season?: number; episode?: number; fid?: number; reopen?: boolean; path?: string };

	/** The mini player has gone on to what someone in the room started: another film or show. */
	const mediaAt = (address: string) => mediaOf(new URL(address, location.origin).searchParams);
	const wentElsewhere = (back: MiniBack | null) => Boolean(back?.path && mediaAt(back.path) !== mediaAt(watchAddress({})));

	function differentMiniCopy(back: MiniBack | null) {
		if (!back?.fid) return false;
		if (back.fid !== activeFileFid) return true;
		if (showType !== 'movie' || !back.path) return false;
		const key = new URL(back.path, location.origin).searchParams.get('copy');
		return !!key && key !== activeFile?.shareKey;
	}

	/**
	 * The mini player is done: back to it here, where it got to (or where it last saved). False when
	 * this player didn't open it: the app then opens the mini player's video itself.
	 */
	async function backFromMini(back: MiniBack | null): Promise<boolean> {
		if (!inMini) return false;
		inMini = false;
		if (back?.path) playbackRate = speedIn(new URL(back.path, location.origin).searchParams);
		// It went on to another episode, or another copy: this page opens that one.
		const episode = back?.season ? episodes.find((e) => e.season === back.season && e.episode === back.episode) : activeEpisode;
		const other = wentElsewhere(back);
		if (other || (episode && episode !== activeEpisode) || differentMiniCopy(back)) {
			if (away && !back?.reopen) return true;
			const place: Record<string, string> = episode && episode !== activeEpisode ? {} : back?.at ? { place: String(Math.floor(back.at * 10) / 10) } : {};
			location.href = (other || showType === 'movie') && back?.path?.startsWith('/watch?')
				? back.path : watchAddress(place, episode ?? activeEpisode, back?.fid || activeFileFid);
			return true;
		}
		if (!videoEl) return true;
		// Kept hidden while Catalog's window went to another page: Back to Catalog shows it again;
		// closed some other way, it stays out of sight, at the mini player's place.
		const reopen = away && Boolean(back?.reopen);
		if (reopen) showKept();
		const playOn = Boolean(back?.playing) && (!away || reopen);
		if (reopen && playOn) playOnReturn = true;
		let at = back?.at ?? null;
		if (at === null) {
			const s = activeEpisode?.season ?? 0;
			const e = activeEpisode?.episode ?? 0;
			const title = encodeURIComponent(bareTitle());
			const saved = await fetch(`/api/watch/progress?title=${title}&type=${showType}&season=${s}&episode=${e}`)
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null);
			at = saved?.currentTime ?? null;
		}
		if (at !== null) seekTo(at);
		else hlsInstance?.startLoad(-1);
		if (playOn && !away) {
			userPaused = false;
			videoEl.play().catch(() => {});
		}
		return true;
	}

	/**
	 * In the mini player: back to Catalog's window, playing on (or not, when it's closed). Back to
	 * Catalog also carries this video's address, for when Catalog's window is on another page now.
	 */
	function leaveMini(playOn: boolean) {
		saveProgressSync();
		fetch('/api/desktop/mini', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				back: videoEl?.currentTime ?? 0,
				playing: playOn && Boolean(videoEl && !videoEl.paused),
				season: activeEpisode?.season,
				episode: activeEpisode?.episode,
				fid: activeFileFid,
				reopen: playOn,
				path: watchAddress(videoEl?.currentTime ? { place: String(Math.floor(videoEl.currentTime * 10) / 10) } : {})
			}),
			keepalive: true
		}).catch(() => {});
	}

	// What electron/miniPlayer.cjs calls in each window.
	const miniCalls = {
		catalogBackFromMini: backFromMini,
		catalogHandToMini: handToMini,
		catalogPrepareBack: prepareBack,
		catalogPlaceNow: placeNow,
		catalogMiniReady: miniReady,
		catalogMiniGo: miniGo,
		catalogMiniStop: miniStop
	};
	onMount(() => {
		Object.assign(window, miniCalls);
	});

	/*
	 * One video at a time: something started in Catalog's window pauses the mini player, which
	 * otherwise played on over it (another episode opened from its title page).
	 */
	let playingChannel: BroadcastChannel | null = null;
	onMount(() => {
		if (typeof BroadcastChannel === 'undefined') return;
		playingChannel = new BroadcastChannel('catalog:playing');
		if (miniMode) {
			playingChannel.onmessage = () => {
				if (miniWaiting || !videoEl || videoEl.paused) return;
				saveProgressSync();
				userPaused = true;
				videoEl.pause();
			};
		}
	});
	onDestroy(() => playingChannel?.close());

	/*
	 * A video that wouldn't play ("Couldn't get a fresh link", "Couldn't load the episode"…): sent to the
	 * owner as a problem report, with which copy it was and what the source said (debugInfo), so a
	 * TV or phone that "isn't working" says why without anyone taking a photo of the screen.
	 */
	/** A message that isn't a fault (an episode not out yet): shown, never sent as a problem report. */
	let notAFault = '';
	$effect(() => {
		const said = problem;
		if (!said || said === notAFault) return;
		untrack(() =>
			sendProblemReport(videoTitle || startParams.get('title') || 'A video', {
				error: said,
				source: activeFile ? (activeFile.source ?? 'Showbox') : '',
				copy: activeFile?.name ?? '',
				quality: activeQuality,
				why: debugInfo.slice(0, 800),
				kind: liveMode ? 'live' : replayMode ? 'replay' : downloadMode ? 'download' : 'video',
				// Live: which channel, and which of the game's channels were tried ("isn't on" reports from a TV
				// didn't say, 2026-11-28).
				...(liveMode
					? {
							channel: liveNow.name || String(liveNow.id),
							gameChannels: liveGame ? liveGame.channels.map((c) => c.name) : [],
							triedChannels: [...liveTried],
							startsAt: liveGame ? new Date(liveGame.start).toISOString() : ''
						}
					: {})
			})
		);
	});

	/*
	 * Still on the loading screen after a minute (2026-11-22: a TV that "just kept loading
	 * forever"): sent as a problem report saying what it was waiting on. Nothing else is sent
	 * before a video has its link; once it has one, a start that never plays is in the stop log.
	 */
	const STUCK_AFTER = 60_000;
	/** When the current loading spell began (seconds for the whole wait, not just the latest stage). */
	let loadingStartedAt = 0;
	$effect(() => {
		const busy = loading || loadingEpisode;
		if (!busy) {
			loadingStartedAt = 0;
			return;
		}
		if (!loadingStartedAt) loadingStartedAt = performance.now();
		const started = loadingStartedAt;
		const timer = setTimeout(
			() =>
				untrack(() => {
					if ((!loading && !loadingEpisode) || problem) return;
					const now = performance.now();
					sendProblemReport(videoTitle || startParams.get('title') || 'A video', {
						error: 'Still loading after a minute',
						waitingOn: loadingStage || (loadingEpisode ? "the episode's link" : 'the first answer'),
						loadingSeconds: Math.round((now - started) / 100) / 10,
						stageSeconds: loadingSince ? Math.round((now - loadingSince) / 100) / 10 : null,
						hidden: typeof document !== 'undefined' ? document.hidden : null,
						online: navigator.onLine,
						loading,
						loadingEpisode,
						source: activeFile ? (activeFile.source ?? 'Showbox') : '',
						copy: activeFile?.name ?? '',
						quality: activeQuality,
						events: playerEvents.filter((e) => now - e.at < 30_000).slice(-12).map((e) => `${Math.round((e.at - now) / 100) / 10}s ${e.what}`),
						why: debugInfo.slice(0, 800),
						kind: liveMode ? 'live' : replayMode ? 'replay' : downloadMode ? 'download' : 'video'
					});
				}),
			STUCK_AFTER
		);
		return () => clearTimeout(timer);
	});
	onDestroy(() => {
		pipRun++;
		cleanupPiP();
		if (typeof window !== 'undefined') for (const name of Object.keys(miniCalls)) delete (window as unknown as Record<string, unknown>)[name];
	});

	const PIP_ACTIONS = ['play', 'pause', 'previoustrack', 'nexttrack'] as const;

	/** The mini player's buttons: on while it's open (previous/next only where there's one), else off. */
	function setPiPActions(on: boolean) {
		const session = navigator.mediaSession;
		if (!session) return;
		const handlers: Record<(typeof PIP_ACTIONS)[number], (() => void) | null> = {
			play: onPiPPlay,
			pause: onPiPPause,
			previoustrack: previousEpisode() ? () => { const ep = previousEpisode(); if (ep) playEpisode(ep); } : null,
			nexttrack: nextEpisode() ? () => { const ep = nextEpisode(); if (ep) playEpisode(ep); } : null
		};
		for (const action of PIP_ACTIONS) {
			try {
				session.setActionHandler(action, on ? handlers[action] : null);
			} catch {}
		}
	}

	function cleanupPiP() {
		setPiPActions(false);
		if (pipAnimFrame !== null) { cancelAnimationFrame(pipAnimFrame); pipAnimFrame = null; }
		const native = pipNative;
		pipNative = null;
		if (native && document.pictureInPictureElement === native) void document.exitPictureInPicture().catch(() => {});
		if (pipVideo) {
			pipVideo.removeEventListener('leavepictureinpicture', cleanupPiP);
			pipVideo.removeEventListener('pause', onPiPPause);
			pipVideo.removeEventListener('play', onPiPPlay);
			pipVideo.pause();
			pipVideo.srcObject = null;
			pipVideo.remove();
			pipVideo = null;
		}
		pipStream?.getTracks().forEach((track) => track.stop());
		pipStream = null;
			pipCanvas = null;
			pipCtx = null;
			inPiP = false;
			if (away) {
				playOnReturn = false;
				if (videoEl && !videoEl.paused) {
					userPaused = true;
					loadPaused = true;
					videoEl.pause();
				}
			}
		}

async function togglePiP() {
		if (!videoEl || pipOpening) return;
		const source = videoEl;
		if (inPiP) {
			++pipRun;
			pipOpening = true;
			try {
				if (document.pictureInPictureElement) await document.exitPictureInPicture().catch(() => {});
			} finally {
				cleanupPiP();
				pipOpening = false;
			}
			return;
		}

		pipOpening = true;
		const run = ++pipRun;
		try {
			if (inDesktopApp && !miniMode && (await openMiniPlayer())) return;
			if (run !== pipRun) return;

			const canvas = document.createElement('canvas');
			const vw = source.videoWidth || 1280;
			const vh = source.videoHeight || 720;
			canvas.width = vw;
			canvas.height = vh;
			const ctx = canvas.getContext('2d');
			if (!ctx) return;

			pipCanvas = canvas;
			pipCtx = ctx;
			drawPiPFrame();

			const stream = canvas.captureStream(30);
			pipStream = stream;
			const pv = document.createElement('video');
			pv.playsInline = true;
			pv.muted = true;
			pv.style.cssText = 'position:fixed;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
			document.body.appendChild(pv);
			pipVideo = pv;
			pv.srcObject = stream;
			await pv.play();
			if (run !== pipRun) return;
			pv.addEventListener('leavepictureinpicture', cleanupPiP);
			await pv.requestPictureInPicture();
			if (run !== pipRun || document.pictureInPictureElement !== pv) return;
			inPiP = true;
			pv.addEventListener('pause', onPiPPause);
			pv.addEventListener('play', onPiPPlay);
			if (source.paused) pv.pause();
			setPiPActions(true);
		} catch (err) {
			if (run !== pipRun) return;
			console.error('PiP failed:', err);
			cleanupPiP();
			try {
				await source.requestPictureInPicture();
				if (run !== pipRun) {
					if (document.pictureInPictureElement === source) await document.exitPictureInPicture().catch(() => {});
					return;
				}
				if (document.pictureInPictureElement !== source) return;
				pipNative = source;
				inPiP = true;
				setPiPActions(true);
				source.addEventListener('leavepictureinpicture', () => { if (pipNative === source) cleanupPiP(); }, { once: true });
			} catch {}
		} finally {
			if (run === pipRun) pipOpening = false;
		}
	}

	function onProgressDown(e: MouseEvent) {
		seeking = true;
		updateSeekPreview(e);
		const onMove = (ev: MouseEvent) => updateSeekPreview(ev);
		const onUp = (ev: MouseEvent) => {
			commitSeek(ev);
			seekPreview = -1;
			seeking = false;
			window.removeEventListener('mousemove', onMove);
			window.removeEventListener('mouseup', onUp);
		};
		window.addEventListener('mousemove', onMove);
		window.addEventListener('mouseup', onUp);
	}

	function updateSeekPreview(e: MouseEvent) {
		if (!progressBarEl) return;
		const rect = progressBarEl.getBoundingClientRect();
		seekPreview = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
		requestThumb(seekPreview);
	}

	/* --------------------------------------------------------------- scrubbing preview */

	/*
	 * Pictures above the progress bar while hovering, dragging or fast-forwarding, the way
	 * streaming apps do it (src/lib/previewStrip.ts). Pictures kept from before load the moment a
	 * video opens. The rest are gathered from the start, two at a time for the rough pass, and kept
	 * for next time. On the TV nothing is gathered (a second video would compete with the TV's
	 * own): the computer makes the strip instead, out of sight, and the TV picks it up as it comes.
	 * The computer also gets the next episode's ready. Until there's a picture, the poster shows.
	 */
	let hoverPct = $state(-1);
	let thumbCanvas: HTMLCanvasElement | undefined = $state();
	let strip: PreviewStrip | null = null;
	/** Which video the strip is for ("title|type|season|episode"). */
	let stripFor = '';
	/**
	 * The video the strip's pictures are of, as it was when the strip opened: what they're kept under.
	 * (They were kept under whatever the player was on by then, so the last ones of an episode went
	 * into the next one's: a scene of Wonder Man S1E3 in S1E4's credits, 2026-12-14.)
	 */
	let stripOf: StripVideo | null = null;
	let stripTimer: ReturnType<typeof setInterval> | undefined;
	const previewPct = $derived(seekPreview >= 0 ? seekPreview : hoverPct);

	/** The video playing, for its preview pictures: with its length, which says which cut it is. */
	const stripVideo = (): StripVideo | null =>
		videoTitle && duration > 0 && Number.isFinite(duration)
			? {
					title: bareTitle(),
					type: showType,
					season: showType === 'tv' ? (activeEpisode?.season ?? 0) : 0,
					episode: showType === 'tv' ? (activeEpisode?.episode ?? 0) : 0,
					length: Math.round(duration)
				}
			: null;

	const fromLibrary = () => Boolean(activeFile?.shareKey?.startsWith('loc:'));

	/** The small copy's address to gather from ('' for none). */
	async function findThumbSource(): Promise<string> {
		// The Library of Congress sends about 10 Mbps in all (sources/libraryOfCongress.ts): pictures
		// gathered from its pieces would hold up the film.
		if (fromLibrary() || youtubeComing()) return '';
		// Several qualities: the lowest of them, from the same playlist.
		if (hlsLevels.length > 1) return streamUrl;
		const file = activeFile;
		if (!file) return streamUrl;
		const ask = async (copy: FileOption) => {
			try {
				const resp = await fetch(`/api/watch/stream?share_key=${encodeURIComponent(shareOf(copy))}&fid=${copy.fid}${streamContext()}`);
				return resp.ok ? ((await resp.json()).url ?? '') : '';
			} catch {
				return '';
			}
		};
		if (file.source === '7Movies') {
			// Its H.264 pieces are ~20 MB each: Orion's 480p instead, where it plays.
			const orion = currentFiles.find((f) => f.source === '7Movies' && f.hevc);
			if (file.hevc) return streamUrl;
			return orion ? ask(orion) : '';
		}
		if (!file.source) {
			// Showbox's smallest file, when it's a smaller one (480p or less).
			const small = currentFiles
				.filter((f) => !f.source && f.fid !== file.fid && (parseInt(f.quality) || 9999) <= 480)
				.sort((a, b) => (parseInt(a.quality) || 0) - (parseInt(b.quality) || 0))[0];
			return small ? (await ask(small)) || streamUrl : streamUrl;
		}
		return streamUrl;
	}

	/** Keeps what was gathered here on the computer. */
	async function keepGathered() {
		const video = stripOf;
		if (!strip || !video) return;
		keepPictures(video, await strip.takeFresh());
	}

	/*
	 * Where the black credit roll begins (creditRoll), seen in the preview pictures of the end
	 * (creditRoll.ts). It's end credits (withCreditRoll), for every source and show: She-Hulk's
	 * rolls have different music each episode, so comparing sound never found them.
	 */
	const rollKinds = new Map<number, ReturnType<typeof rollPicture>>();
	let rollCanvas: OffscreenCanvas | null = null;
	function lookForRoll() {
		const s = strip;
		const length = duration;
		if (!s || !(length > 0) || sportsMode || typeof OffscreenCanvas === 'undefined') return;
		// (Not pictures past its end: a few kept for a longer copy can be in the strip, within ±10 s of its length.)
		const times = [...s.frames.keys()].filter((t) => t >= length - ROLL_LONGEST - 60 && t <= length).sort((a, b) => a - b);
		if (!times.length || length - times[times.length - 1] > 30) return;
		rollCanvas ??= new OffscreenCanvas(192, 108);
		const context = rollCanvas.getContext('2d', { willReadFrequently: true });
		if (!context) return;
		for (const t of times) {
			if (rollKinds.has(t)) continue;
			context.drawImage(s.frames.get(t)!, 0, 0, 192, 108);
			rollKinds.set(t, rollPicture(context.getImageData(0, 0, 192, 108).data));
		}
		const found = rollStart(times.map((t) => ({ at: t, kind: rollKinds.get(t) ?? null })), length);
		if (found !== creditRoll) creditRoll = found;
	}

	function closeStrip() {
		clearInterval(stripTimer);
		stripTimer = undefined;
		rollKinds.clear();
		creditRoll = null;
		if (strip) {
			const leaving = strip;
			const video = stripOf;
			leaving.takeFresh().then((frames) => video && keepPictures(video, frames)).finally(() => leaving.stop());
		}
		strip = null;
		stripOf = null;
		stripFor = '';
	}

	/** The strip for the video that just opened: kept pictures at once, then gathering. */
	async function openStrip() {
		const video = stripVideo();
		if (!video) return;
		const id = `${video.title}|${video.type}|${video.season}|${video.episode}|${Math.round(video.length / 10)}`;
		if (stripFor === id) return;
		closeStrip();
		stripFor = id;
		const kept = keptPictures(video);
		// (Only from a playlist: a download is one plain file, and reading it as one locked the page up.)
		const found = tvMode || downloadMode ? '' : await findThumbSource();
		const url = found && isPlaylist(found) ? found : '';
		if (stripFor !== id) return;
		// (Showbox's smallest file can be another cut of the film: its pictures would be off. Then
		// they're gathered from the copy that's playing.)
		const own = isPlaylist(streamUrl) && !youtubeComing() ? streamUrl : '';
		const s = new PreviewStrip(url, { copies: 2, ...(url && url !== own ? { length: video.length, instead: own } : {}) });
		// The video itself comes first: only while it has a little loaded ahead (or is paused).
		s.canGather = () => !videoEl || videoEl.paused || bufferedAhead() >= 10;
		s.playhead = () => videoEl?.currentTime ?? 0;
		let sinceKept = 0;
		s.onFrame = (t) => {
			drawThumb();
			// A picture of the last minutes: the credit roll looked for again.
			if (duration - t < ROLL_LONGEST + 60) lookForRoll();
			if (++sinceKept >= 15) {
				sinceKept = 0;
				keepGathered();
			}
		};
		strip = s;
		stripOf = video;
		await s.addSaved(await kept);
		drawThumb();
		lookForRoll();
		// Let initial playback fill its video + audio buffer first before preview fetches share the server's bandwidth.
		if (url) setTimeout(() => { if (strip === s) s.start(); }, 15_000);

		const year = lastResolveArgs?.year ?? '';
		if (tvMode && !fromLibrary()) {
			// The computer makes this one (from this copy), and the TV picks up its pictures as they're kept.
			askComputerForPictures({ ...video, year, fid: activeFile?.fid, share: activeFile?.source ? shareOf(activeFile) : undefined });
			stripTimer = setInterval(async () => {
				if (strip !== s || s.frames.size >= 150) return;
				await s.addSaved(await keptPictures(video));
				drawThumb();
				lookForRoll();
			}, 15000);
		}
		// The next episode's, ready for when it starts: from the copy it will most likely play (known by then, measureNext).
		const next = showType === 'tv' ? nextEpisode() : null;
		if (next) setTimeout(() => {
			if (strip !== s) return;
			const file = pickFor(next.files);
			askComputerForPictures({ ...video, season: next.season, episode: next.episode, length: 0, year, fid: file?.fid, share: file?.source ? file.shareKey : undefined });
		}, 90_000);
	}

	// A video opens (once its qualities and length are known): its strip.
	$effect(() => {
		void videoTitle;
		void activeEpisode;
		const lengthKnown = duration > 0;
		const levelsKnown = hlsLevels.length > 0 || !isPlaylist(streamUrl);
		if (!streamUrl || !videoTitle || !lengthKnown || (!levelsKnown && !tvMode)) return;
		untrack(() => openStrip());
	});

	onDestroy(() => closeStrip());

	let posterPicture: HTMLImageElement | null = null;
	let posterFor = '';

	/** The video's poster, for the preview until there's a picture. */
	function posterImage(): HTMLImageElement | null {
		if (!watchPosterUrl) return null;
		if (posterFor !== watchPosterUrl) {
			posterFor = watchPosterUrl;
			const img = new Image();
			img.onload = () => drawThumb();
			img.src = watchPosterUrl;
			posterPicture = img;
		}
		return posterPicture?.complete && posterPicture.naturalWidth ? posterPicture : null;
	}

	/** Shows the picture for where the mouse (or fast-forward) is: its own, the nearest, or the poster. */
	function drawThumb() {
		if (!thumbCanvas || previewPct < 0 || duration <= 0) return;
		const ctx = thumbCanvas.getContext('2d');
		if (!ctx) return;
		const { width, height } = thumbCanvas;
		const frame = strip?.pictureFor((previewPct / 100) * duration, 60) ?? null;
		if (frame) {
			ctx.drawImage(frame, 0, 0, width, height);
			return;
		}
		const poster = posterImage();
		ctx.fillStyle = '#111';
		ctx.fillRect(0, 0, width, height);
		if (poster) {
			// The middle of the poster, filling the box, dimmed.
			const sh = Math.min(poster.naturalHeight, (poster.naturalWidth * height) / width);
			ctx.globalAlpha = 0.55;
			ctx.drawImage(poster, 0, (poster.naturalHeight - sh) / 2.5, poster.naturalWidth, sh, 0, 0, width, height);
			ctx.globalAlpha = 1;
		}
	}

	/** Under the mouse: its picture (or the nearest) shows, and its own is fetched first if missing. */
	function requestThumb(pct: number) {
		if (duration <= 0) return;
		drawThumb();
		strip?.want((pct / 100) * duration);
	}

	function onProgressHover(e: MouseEvent) {
		if (!progressBarEl || seeking) return;
		const rect = progressBarEl.getBoundingClientRect();
		hoverPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
		requestThumb(hoverPct);
	}

	// The box is made afresh each time the mouse comes back (and redrawn as fast-forward moves).
	$effect(() => {
		void previewPct;
		if (thumbCanvas) drawThumb();
	});
	function commitSeek(e: MouseEvent) {
		if (!progressBarEl) return;
		const rect = progressBarEl.getBoundingClientRect();
		seekTo(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * lengthNow());
	}

	function showControlsBriefly() {
		showControls = true;
		scheduleHide();
	}

	function wakeCursor() {
		lastPointerMove = performance.now();
		cursorIdle = false;
		if (cursorTimer) clearTimeout(cursorTimer);
		cursorTimer = setTimeout(() => { cursorIdle = true; }, 3000);
	}

	// Any movement in the window wakes the controls, not only movement over the player's own body:
	// a friend's controls and subtitles didn't come up at the start of The Signal until the mouse
	// reached the timeline (2026-12-11), so something over the picture was taking the movement.
	// (The top bar and the controls keep their own handling: resting on them keeps them up.)
	$effect(() => {
		if (away || miniMode || tvMode || !playerPageEl) return;
		const page = playerPageEl;
		const moved = (event: PointerEvent) => {
			if (event.pointerType === 'touch') return;
			const target = event.target instanceof Element ? event.target : null;
			if (target && page.contains(target) && target.closest('.player-bar, .controls, .popup, .sidebar')) return;
			wakeCursor();
			showControlsBriefly();
		};
		window.addEventListener('pointermove', moved, { passive: true, capture: true });
		return () => window.removeEventListener('pointermove', moved, { capture: true });
	});

	function scheduleHide() {
		if (controlsTimer) clearTimeout(controlsTimer);
		controlsTimer = setTimeout(() => {
			if (playing && !showSettings && !showCaptions && !seeking) {
				showControls = false;
				// The cursor goes with them when the mouse hasn't moved: its own timer could be out of
				// step (a friend's cursor stayed in fullscreen with everything else gone, twice).
				if (performance.now() - lastPointerMove >= 2900) cursorIdle = true;
			}
		}, 3000);
	}

	function handleVideoClick() {
		showSettings = showCaptions = showFilePicker = false;
		if (clickTimeout) {
			clearTimeout(clickTimeout);
			clickTimeout = null;
			return;
		}
		clickTimeout = setTimeout(() => {
			clickTimeout = null;
			togglePlay();
		}, 250);
	}

	function handleVideoDblClick() {
		if (clickTimeout) {
			clearTimeout(clickTimeout);
			clickTimeout = null;
		}
		toggleFS();
	}

	/* --------------------------------------------------------------- on a TV */

	const tvMode = isTv();
	let tvFullscreenTried = false;

	/** The controls' first button, for when the remote's up or down brings them up. */
	function focusControls() {
		const button = playerPageEl?.querySelector<HTMLElement>('.controls button');
		button?.focus({ preventScroll: true });
	}

	onMount(() => {
		tvPlayer.playPause = () => {
			if (stopScan()) return;
			togglePlay();
			showControlsBriefly();
		};
		tvPlayer.closeMenu = closeOpenMenu;
		// On the computer (a game controller, src/lib/gamepad.ts): its shoulder buttons skip.
		if (!tvMode) {
			tvPlayer.seek = (seconds) => {
				skip(seconds);
				showControlsBriefly();
			};
			return;
		}
		// The TV app before 1.2 sends fast-forward and rewind as a 30-second skip.
		tvPlayer.seek = (seconds) => scan(seconds > 0 ? 1 : -1);
		tvPlayer.scan = scan;
		tvPlayer.stopScan = stopScan;
		tvPlayer.closeMenu = closeOpenMenu;
	});
	onDestroy(() => {
		tvPlayer.playPause = undefined;
		tvPlayer.seek = undefined;
		tvPlayer.scan = undefined;
		tvPlayer.stopScan = undefined;
		tvPlayer.closeMenu = undefined;
		clearInterval(scanTimer);
	});

	// Ten seconds into the closing credits, on to the next episode (unless it's paused).
	$effect(() => {
		if (!tvMode || !goesOn || !nextEp || creditsStart === null || autoplayFired || loadingEpisode || !playing) return;
		if (currentTime >= advanceAt - 0.25) {
			autoplayFired = true;
			playEpisode(nextEp);
		}
	});

	let nextEpButton: HTMLButtonElement | undefined = $state();
	$effect(() => {
		if (tvMode && nextEpButton) nextEpButton.focus({ preventScroll: true });
	});

	// On a TV, Skip Intro (or Recap, or Credits) takes the highlight when it appears, so OK
	// skips, as on Netflix — unless something in the controls is being used.
	let skipButton: HTMLButtonElement | undefined = $state();
	$effect(() => {
		if (!tvMode || !skipButton) return;
		const current = untrack(() => document.activeElement as HTMLElement | null);
		const using = current && current !== document.body && current.matches('button, a[href], input, select');
		if (using && current !== skipButton) return;
		skipButton.focus({ preventScroll: true });
	});

	/*
	 * Fast-forward and rewind on the remote: one press scans through the video by itself, faster
	 * with each press (8×, 16×, 32×, 64×), until play/pause or OK stops it there and plays on.
	 * Held down, the button repeats; repeats closer together than a third of a second count once.
	 */
	const SCAN_SPEEDS = [8, 16, 32, 64];
	let scanDir = $state(0);
	let scanLevel = $state(0);
	let scanTimer: ReturnType<typeof setInterval> | undefined;
	let lastScanPress = 0;

	function scan(direction: number) {
		if (!videoEl || !(lengthNow() > 0)) return;
		const now = Date.now();
		if (now - lastScanPress < 350) return;
		lastScanPress = now;
		const dir = direction > 0 ? 1 : -1;
		if (scanDir === dir) {
			scanLevel = Math.min(SCAN_SPEEDS.length - 1, scanLevel + 1);
		} else {
			if (!scanDir) seekPreview = (videoEl.currentTime / duration) * 100;
			scanDir = dir;
			scanLevel = 0;
			userPaused = true;
			videoEl.pause();
			clearInterval(scanTimer);
			scanTimer = setInterval(scanTick, 250);
		}
		showControlsBriefly();
	}

	function scanTick() {
		const end = Math.max(0, duration - 1);
		const at = Math.max(0, Math.min(end, (seekPreview / 100) * duration + scanDir * SCAN_SPEEDS[scanLevel] * 0.25));
		seekPreview = (at / duration) * 100;
		showControlsBriefly();
		if (at <= 0 || at >= end) stopScan();
	}

	/** No more scanning, and nothing jumped to: another episode is on its way. */
	function dropScan() {
		clearInterval(scanTimer);
		scanDir = 0;
		scanLevel = 0;
		seekPreview = -1;
	}

	/** Stops scanning and plays from where it got to. False if it wasn't scanning. */
	function stopScan(): boolean {
		if (!scanDir) return false;
		const target = (seekPreview / 100) * duration;
		dropScan();
		userPaused = false;
		seekTo(target);
		videoEl?.play().catch(() => {});
		showControlsBriefly();
		return true;
	}

	// When the controls fade, let go of the highlighted button so the arrows skip again (and
	// OK can't press a top-bar button nobody can see).
	$effect(() => {
		if ((!tvMode && !padActive()) || showControls) return;
		const current = document.activeElement as HTMLElement | null;
		if (current && current.closest('.controls, .player-bar') && playerPageEl?.contains(current)) current.blur();
	});

	// Fill the TV once it starts playing. (Needs the press that opened it to still count;
	// if not, the full-screen button in the controls does it.)
	$effect(() => {
		if (!tvMode || !playing || tvFullscreenTried || document.fullscreenElement) return;
		tvFullscreenTried = true;
		playerPageEl?.requestFullscreen().catch(() => {});
	});

	/** On a TV, with nothing in the controls highlighted: OK plays/pauses, up/down bring the controls. */
	function tvKey(e: KeyboardEvent): boolean {
		const current = document.activeElement as HTMLElement | null;
		// The progress bar highlighted: left and right skip 10 seconds, OK plays or pauses, and up
		// and down move on (src/lib/tv.ts has already moved the highlight for those).
		if (current?.classList.contains('progress-wrap')) {
			showControlsBriefly();
			if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
				e.preventDefault();
				skip(e.key === 'ArrowLeft' ? -10 : 10);
				return true;
			}
			if (e.key === 'Enter') {
				e.preventDefault();
				if (!stopScan()) togglePlay();
				return true;
			}
			return e.key.startsWith('Arrow');
		}
		// Only a real button (or link) counts as highlighted. Anything else holding focus — the
		// invisible layer over the video, the page itself — made OK bring up the controls again
		// and again instead of pausing, and kept them up.
		const onControl =
			current &&
			current !== document.body &&
			current.tagName !== 'VIDEO' &&
			!current.classList.contains('click-layer') &&
			current.matches('button:not([disabled]), a[href], input, select');
		if (current && !onControl && current !== document.body) current.blur();
		if (onControl) {
			// The highlight moves between the controls (src/lib/tv.ts); keep them up meanwhile.
			if (e.key.startsWith('Arrow') || e.key === 'Enter') {
				showControlsBriefly();
				return true;
			}
			return false;
		}
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			showControlsBriefly();
			focusControls();
			return true;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			if (!stopScan()) togglePlay();
			showControlsBriefly();
			return true;
		}
		return false; // left and right skip, as on a keyboard
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (away) return;
		if (!streamUrl) return;
		// (Taken, so the Catalog window doesn't also leave full screen: electron/main.cjs. Before the input check below:
		// the Download dialog's quality choices are inputs, and hold the focus.)
		if (e.key === 'Escape' && closeOpenMenu()) return e.preventDefault();
		if (feedbackOpen) return;
		if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
		if ((tvMode || padActive()) && tvKey(e)) return;
		if (e.key === 'Escape') {
			if (isFullscreen) {
				e.preventDefault();
				document.exitFullscreen().catch(() => {});
			}
			return;
		}
		if (e.ctrlKey || e.altKey || e.metaKey) return; // (Ctrl+F is a search, Alt+Left goes back.)
		switch (e.key.length === 1 ? e.key.toLowerCase() : e.key) {
			case ' ':
			case 'k':
				e.preventDefault();
				togglePlay();
				break;
			case 'ArrowLeft':
			case 'j':
				e.preventDefault();
				skip(-10);
				break;
			case 'ArrowRight':
			case 'l':
				e.preventDefault();
				skip(10);
				break;
			case 'ArrowUp':
				e.preventDefault();
				stepVolume(true);
				break;
			case 'ArrowDown':
				e.preventDefault();
				stepVolume(false);
				break;
			case 'f':
				toggleFS();
				break;
			case 'm':
				toggleMute();
				break;
			case 'c':
				toggleSubtitles();
				break;
		}
	}

	/* --------------------------------------------------------------- subtitle functions */

	/** Reads the first timestamp in a line, ignoring any cue settings after it. */
	function parseTimestamp(t: string): number {
		const m = t.match(/(?:(\d+):)?(\d+):(\d+)(?:[.,](\d+))?/);
		if (!m) return NaN;
		return +(m[1] ?? 0) * 3600 + +m[2] * 60 + +m[3] + +`0.${m[4] ?? 0}`;
	}

	/** One cue's raw text as display HTML. Null for lines that aren't readable text. */
	function cleanCue(raw: string): { text: string; top: boolean } | null {
		const tags = raw.match(/\{[^}]*\}/g) ?? [];
		// Vector drawings and karaoke syllables render as gibberish once their tags are gone.
		if (tags.some((t) => /\\p[1-9]|\\[kK][fo]?\d/.test(t))) return null;
		const top = tags.some((t) => /\\an[789]|\\a[567](?!\d)/.test(t));
		const text = raw
			.replace(/\{[^}]*\}/g, (block) =>
				(/\\i1(?!\d)/.test(block) ? '<i>' : '') +
				(/\\b1(?!\d)/.test(block) ? '<b>' : '') +
				(/\\i0(?!\d)/.test(block) ? '</i>' : '') +
				(/\\b0(?!\d)/.test(block) ? '</b>' : '')
			)
			.replace(/\\[Nn]/g, '\n')
			.replace(/\\h/g, ' ');
		if (isCredit(plainSubText(text).replace(/\s+/g, ' ').trim())) return null;
		// (A subtitle with an advert line in it goes whole: subtitleAds.ts keptLines.)
		const kept = keptLines(text.split('\n')).join('\n');
		return kept ? { text: safeSubHtml(kept), top } : null;
	}

	function parseSrt(text: string): Cue[] {
		if (text.includes('[Events]') || text.includes('Dialogue:')) return parseAss(text);

		const cues: Cue[] = [];
		const blocks = srtBlocks(text);
		for (const block of blocks) {
			const lines = block.split('\n');
			const timeIdx = lines.findIndex((l) => l.includes('-->'));
			if (timeIdx < 0) continue;
			const [s, e] = lines[timeIdx].split('-->').map(parseTimestamp);
			if (!isFinite(s) || !isFinite(e)) continue;
			const cue = cleanCue(lines.slice(timeIdx + 1).join('\n'));
			if (cue) cues.push({ start: s, end: e, ...cue });
		}
		// Signs that lost their place when the file was made go to the top, apart from the talking.
		return splitSigns(cues);
	}

	function parseAss(text: string): Cue[] {
		const parsed: { cue: Cue; style: string; raw: string; plain: string }[] = [];
		for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
			if (!line.startsWith('Dialogue:')) continue;
			const parts = line.substring(9).split(',');
			if (parts.length < 10) continue;
			const s = parseTimestamp(parts[1]);
			const e = parseTimestamp(parts[2]);
			if (!isFinite(s) || !isFinite(e)) continue;
			const raw = parts.slice(9).join(',');
			const cue = cleanCue(raw);
			// Songs' words and signs, by their style ("ED", "Song_Romaji", "Sign") or a placed line
			// (drawn over the video as made instead, when that's on: styledSubs.ts).
			const style = parts[3] ?? '';
			const song = isStyledLine(style, raw);
			if (!cue) continue;
			const plain = raw.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ').trim();
			parsed.push({ cue: { start: s, end: e, ...cue, ...(song ? { song } : {}) }, style, raw, plain });
		}
		// Positioned karaoke pieces (one cue per syllable, laid out across the screen and animated)
		// make no sense stacked as plain text: libass draws them, plain captions leave them out.
		const fragments = fragmentFlags(parsed.map((p) => ({ style: p.style, start: p.cue.start, end: p.cue.end, raw: p.raw, text: p.plain })));
		const cues = parsed.map((p, i) => (fragments[i] ? { ...p.cue, song: true, fragment: true } : p.cue));
		// Some files (anime.nexus's English CC) make every line bold; that's their style, not
		// emphasis, so it's dropped and the player's own subtitle style shows.
		const bold = cues.filter((c) => c.text.startsWith('<b>')).length;
		if (cues.length && bold / cues.length > 0.8) {
			for (const c of cues) c.text = c.text.replace(/<\/?b>/g, '');
		}
		return cues;
	}

	/** Every line showing at time `t`, split by position, with duplicate layers dropped. */
	function subsAt(t: number): { top: string; bottom: string } {
		const top: string[] = [];
		const bottom: string[] = [];
		for (const c of subtitleCues) {
			if (t < c.start || t >= c.end) continue;
			// Signs and songs drawn over the video as made: not again as text.
			if (c.song && styledShowing) continue;
			// Karaoke syllables only make sense in their positioned, animated layout (libass).
			if (c.fragment && !styledShowing) continue;
			const list = c.top ? top : bottom;
			if (!list.includes(c.text)) list.push(c.text);
		}
		return { top: top.join('\n'), bottom: bottom.join('\n') };
	}

	function uploadSubtitle() {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = '.srt,.vtt,.sub,.ass,.ssa';
		input.onchange = async () => {
			const file = input.files?.[0];
			if (!file) return;
			// (In whatever character set it was saved: "appêtit", not "app?tit".)
			const text = subtitleText(new Uint8Array(await file.arrayBuffer()), languageFromLabel(profileSubtitle)?.code);
			const cues = parseSrt(text);
			if (!cues.length) return showQualityToast(SUBS_UNREADABLE);
			subLoads++; pendingSub = null; subsAuto = false;
			keepCaptionsOff(false);
			showSub({ id: '', url: `upload:${file.name}:${Date.now()}`, lang: '', language: '', fileName: file.name }, cues);
			// The file itself, for drawing its signs and songs as made (it has no address to fetch).
			uploadedSubText = text;
			timeAfresh();
			showCaptions = false;
		};
		input.click();
	}

	/* --------------------------------------------------------------- file name tooltips */

	const FILE_TOKENS: Record<string, string> = {
		'2160p': '2160p — 4K Ultra HD resolution (3840×2160 pixels), the sharpest consumer video available',
		'1080p': '1080p — Full HD resolution (1920×1080 pixels), the standard for most streaming and Blu-rays',
		'720p': '720p — HD resolution (1280×720 pixels), decent quality at smaller file sizes',
		'480p': '480p — standard definition (640×480 pixels), DVD-era quality',
		'4K': '4K — Ultra HD resolution, four times the detail of 1080p',
		'UHD': 'UHD — Ultra High Definition, same as 4K (3840×2160)',
		'BluRay': 'BluRay — ripped directly from a Blu-ray disc, usually the highest quality source',
		'Bluray': 'BluRay — ripped directly from a Blu-ray disc, usually the highest quality source',
		'BRRip': 'BRRip — re-encoded from a Blu-ray rip, smaller file but some quality loss',
		'BDRip': 'BDRip — ripped from a Blu-ray disc, encoded to a smaller size',
		'WEBRip': 'WEBRip — screen-captured from a streaming service like Netflix or Disney+',
		'WEB': 'WEB — sourced from a streaming platform (Netflix, Amazon, etc.)',
		'HDRip': 'HDRip — ripped from an HD source, could be streaming or broadcast',
		'DVDRip': 'DVDRip — ripped from a DVD, limited to 480p resolution',
		'HDTV': 'HDTV — captured from an HD television broadcast',
		'REMUX': 'REMUX — lossless copy straight from the disc with zero re-encoding, biggest files but perfect quality',
		'H264': 'H.264 — the most widely used video codec, plays on virtually everything',
		'H265': 'H.265/HEVC — newer codec that halves file size compared to H.264 at the same quality',
		'x264': 'x264 — popular open-source H.264 encoder, known for reliable quality',
		'x265': 'x265 — open-source H.265/HEVC encoder, smaller files than x264 at similar quality',
		'HEVC': 'HEVC — High Efficiency Video Coding (H.265), cuts file size in half vs older codecs',
		'AVC': 'AVC — Advanced Video Coding, the technical name for H.264',
		'XviD': 'XviD — older MPEG-4 codec from the DVD-rip era, rarely used now',
		'VP9': 'VP9 — Google\'s video codec used heavily on YouTube',
		'AV1': 'AV1 — the newest video codec with the best compression, still gaining device support',
		'10bit': '10-bit — deeper color depth (1 billion colors vs 16 million), smoother gradients and fewer banding artifacts',
		'AAC': 'AAC — Advanced Audio Coding, the standard audio format for streaming and Apple devices',
		'AC3': 'AC3 — Dolby Digital 5.1 surround sound, the standard for DVDs and many Blu-rays',
		'EAC3': 'EAC3 — Dolby Digital Plus, an upgraded version of AC3 used by Netflix and streaming',
		'DTS': 'DTS — competing surround sound format to Dolby, common on Blu-rays',
		'FLAC': 'FLAC — lossless audio with no quality loss, larger files than AAC/MP3',
		'MP3': 'MP3 — the universal compressed audio format, small files but lossy',
		'Atmos': 'Dolby Atmos — 3D spatial audio that places sounds above and around you, needs compatible speakers',
		'TrueHD': 'Dolby TrueHD — lossless surround sound found on Blu-rays, bit-perfect audio',
		'OPUS': 'Opus — modern audio codec that beats AAC and MP3 at the same bitrate',
		'HDR': 'HDR — High Dynamic Range, brighter highlights and deeper blacks than standard video',
		'HDR10': 'HDR10 — the baseline HDR standard supported by all HDR TVs',
		'DV': 'Dolby Vision — premium HDR format with scene-by-scene optimization, needs a compatible display',
		'DoVi': 'Dolby Vision — premium HDR format with scene-by-scene optimization, needs a compatible display',
		'PROPER': 'PROPER — a corrected re-release that fixes problems in an earlier version',
		'REPACK': 'REPACK — repacked to fix a specific issue (bad audio, sync, etc.) in the first release',
		'EXTENDED': 'EXTENDED — the extended cut with extra scenes not in the theatrical release',
		'UNRATED': 'UNRATED — unrated version that was never submitted for a rating, may have additional content',
		'DC': "Director's Cut — the director's preferred version, often with restored or altered scenes",
		'IMAX': 'IMAX — filmed or formatted for IMAX, with a taller aspect ratio on select scenes',
		'REMASTERED': 'REMASTERED — remastered with improved picture/audio quality from the original elements',
		'mp4': 'MP4 — the most common video container, plays everywhere',
		'mkv': 'MKV — Matroska container, supports multiple audio/subtitle tracks in one file',
		'avi': 'AVI — an older Microsoft container format, limited feature support',
		'webm': 'WebM — Google\'s web-optimized container, used on YouTube',
		'm4v': 'M4V — Apple\'s variant of MP4, sometimes has DRM',
		'RARBG': 'RARBG — popular torrent site known for verified, high-quality uploads',
		'YTS': 'YTS/YIFY — release group known for very small file sizes with decent visual quality',
		'YIFY': 'YIFY — release group known for very small file sizes with decent visual quality',
		'FGT': 'FGT — release group that produces solid quality rips across many titles',
		'EVO': 'EVO — release group that specializes in early releases, often before official streaming dates',
		'SPARKS': 'SPARKS — release group known for high-quality Blu-ray encodes',
		'NTb': 'NTb — release group known for top-tier WEB-DL captures from streaming services',
		'FLUX': 'FLUX — release group specializing in high-quality streaming rips',
		'PSA': 'PSA — release group focused on efficient encodes that balance quality and file size',
		'GalaxyRG': 'GalaxyRG — active release group with a wide variety of movie and TV encodes',
		'ION10': 'ION10 — release group specializing in 10-bit encodes for better color depth',
		'tigole': 'Tigole — release group famous for the highest quality encodes, often with extras and commentary',
		'FraMeSToR': 'FraMeSToR — premium release group known for full REMUX and high-bitrate encodes',
		'ESiR': 'ESiR — release group producing quality x264 encodes, especially for older movies',
		'GalaxyTV': 'GalaxyTV — release group focused on TV series encodes',
		'AMIABLE': 'AMIABLE — release group known for high-quality Blu-ray encodes',
		'STUTTERSHIT': 'STUTTERSHIT — release group known for high-quality Blu-ray encodes',
		'QxR': 'QxR — release group producing efficient, high-quality encodes with small file sizes',
		'DDP5': 'DDP 5.1 — Dolby Digital Plus surround sound, used by most streaming platforms',
		'DDP': 'Dolby Digital Plus — enhanced Dolby audio used by Netflix and other streaming services',
		'SDR': 'SDR — Standard Dynamic Range, the traditional video format without HDR enhancements',
		'5.1': '5.1 surround sound — six audio channels: front left/center/right, rear left/right, and subwoofer',
		'7.1': '7.1 surround sound — eight audio channels for even more immersive audio',
		'2.0': '2.0 stereo — standard two-channel left/right audio',
	};

	function parseFileTokens(name: string): { text: string; tip: string }[] {
		const ext = name.match(/\.([a-z0-9]{2,4})$/i);
		const base = ext ? name.slice(0, -ext[0].length) : name;
		const extStr = ext ? ext[0] : '';
		const parts = base.split(/([.\-_\s\[\]\(\)])/);
		const tokens: { text: string; tip: string }[] = [];

		for (const part of parts) {
			if (!part) continue;
			if (/^[.\-_\s\[\]\(\)]$/.test(part)) {
				tokens.push({ text: part, tip: '' });
				continue;
			}
			const upper = part.toUpperCase();
			const found = Object.entries(FILE_TOKENS).find(([k]) => k.toUpperCase() === upper);
			if (found) {
				tokens.push({ text: part, tip: found[1] });
			} else if (/^\d{4}$/.test(part) && +part > 1900 && +part < 2100) {
				tokens.push({ text: part, tip: 'Year of release' });
			} else if (/^\d+\.\d+$/.test(part)) {
				tokens.push({ text: part, tip: `${part} audio channels` });
			} else {
				tokens.push({ text: part, tip: '' });
			}
		}

		if (extStr) {
			const extKey = extStr.slice(1).toLowerCase();
			const found = Object.entries(FILE_TOKENS).find(([k]) => k.toLowerCase() === extKey);
			tokens.push({ text: extStr, tip: found?.[1] ?? '' });
		}

		return tokens;
	}

	/* --------------------------------------------------------------- watch progress */

	let discordLast: DiscordActivity | null = null;
	$effect(() => {
		if (!page.data.discordPresence || !desktopClient) return;
		const playingProfile = page.data.playbackProfile === playbackProfile;
		const show = playingProfile && !away && !inMini && !miniWaiting && !loadingEpisode &&
			videoEl && streamUrl && streamHasPlayed && !videoEl.ended;
		let activity: DiscordActivity | null = null;
		if (show) {
			const ep = !liveMode && !replayMode && showType === 'tv' ? activeEpisode : null;
			const title = liveMode ? liveNow.name : downloaded?.title || bareTitle();
			const length = fullLength();
			const at = currentTime;
			const paused = !playing;
			const eligible = !paused && !liveMode && Number.isFinite(length) && length > at;
			const now = Date.now();
			activity = {
				kind: liveMode ? 'live' : 'video',
				title,
				paused,
				episode: ep ? `S${ep.season} E${ep.episode}${nameOf(ep) ? ` · ${nameOf(ep)}` : ''}`
					: downloaded?.kind === 'episode' ? `S${downloaded.season} E${downloaded.episode}` : undefined,
				poster: downloaded?.poster || (replayMode ? replayPoster : watchPosterUrl),
				...(eligible ? { start: now - at * 1000 / speed, end: now + (length - at) * 1000 / speed } : {})
			};
		}
		if (discordLast && activity && discordLast.kind === activity.kind && discordLast.title === activity.title &&
			discordLast.episode === activity.episode && discordLast.poster === activity.poster && discordLast.paused === activity.paused &&
			(discordLast.end === activity.end || (Math.abs((discordLast.start ?? 0) - (activity.start ?? 0)) < 2000 &&
				Math.abs((discordLast.end ?? 0) - (activity.end ?? 0)) < 2000))) return;
		if (discordLast || activity) discordPlayback.activity = discordLast = activity;
	});
	onDestroy(() => {
		if (discordLast) discordPlayback.activity = null;
	});

	function buildProgressBody(): string | null {
		if (acceptCopy) return null;
		if (page.data.playbackProfile !== playbackProfile) return null;
		// Between episodes the video is still the one before: its place isn't this episode's. (And
		// while the mini player plays, it's the one saving.)
		if (liveMode || !videoTitle || !videoEl || switchingEpisode || loadingEpisode || inMini || miniWaiting) return null;
		const ct = playedTo();
		const dur = fullLength();
		if (!dur || !isFinite(dur) || dur < 10 || ct < 3) return null;
		// Paused, or kept out of sight (Now playing in the corner): friends don't see it as watching
		// (owner, 2026-11-16). Saves go on every 10 s whatever it's doing, so each one says which.
		const paused = away || !videoEl || videoEl.paused || videoEl.ended;
		// A download: its own place (sent from here, as this runs on leaving too), and the title's.
		if (downloadMode) {
			if (!downloaded) return null;
			const d = downloaded;
			try {
				navigator.sendBeacon(`/api/downloads/${d.id}`, new Blob([JSON.stringify({ place: ct, duration: dur })], { type: 'application/json' }));
			} catch {}
			const type = d.kind === 'episode' ? 'tv' : d.kind === 'replay' ? 'replay' : 'movie';
			return JSON.stringify({ title: d.title, type, year: d.year, shareKey: d.shareKey ?? '', season: d.season, episode: d.episode, currentTime: ct, duration: dur, posterUrl: d.poster ?? '', paused });
		}
		// A replay keeps its place too (Continue Watching, Live TV's Recently watched), by its title.
		if (replayMode) return JSON.stringify({ title: videoTitle, type: 'replay', shareKey: startParams.get('replay'), season: 0, episode: 0, currentTime: ct, duration: dur, posterUrl: replayPoster, paused });
		// Marked completed here: saving its place would put it back in Continue Watching.
		if (markedDone && markedDone === progressKey()) return null;
		const baseTitle = bareTitle();
		const s = showType === 'tv' && activeEpisode ? activeEpisode.season : 0;
		const e = showType === 'tv' && activeEpisode ? activeEpisode.episode : 0;
		return JSON.stringify({
			title: baseTitle, type: showType, season: s, episode: e,
			// Into its closing credits: saved as the end, so it counts as watched everywhere
			// (Continue Watching, the next episode, a fresh start next time) rather than as one
			// left in the credits, which "95%" missed when they're long.
			currentTime: pastStory(ct, dur) ? dur : ct, duration: dur,
			subUrl: subtitlesOn && !/^(upload|youtube-asr):/.test(activeSubUrl) ? activeSubUrl : '',
			subDelay: subtitleDelay,
			// (Auto-timing's speed goes with its delay: one without the other is way out later in.)
			subRate: effectiveSubtitleRate,
			subByHand: subDelayByHand,
			subFileName: subtitlesOn ? activeSubFileName : '',
			posterUrl: watchPosterUrl,
			shareKey: shareOf(activeFile), fid: activeFileFid,
			...progressIdentity(),
			paused
		});
	}

	/*
	 * Back from the player on a TV: the place saved without holding the TV up. The waiting kind
	 * (saveProgressSync) froze the TV until the computer answered over the house's Wi-Fi, and only
	 * then did the title page start loading: about a second on Back (owner, 2026-11-29). The page
	 * no longer waits; it's asked again once the place is in, so its Resume is never the old one.
	 */
	function saveProgressLeaving() {
		const body = buildProgressBody();
		if (!body) return;
		// (Up next after it, as the waiting save had it: the order decides what Continue Watching shows.
		// Worked out now, while the player still has the episode.)
		const upNext = upNextBody();
		const sendUpNext = () => {
			if (upNext) navigator.sendBeacon(progressEndpoint, new Blob([upNext], { type: 'application/json' }));
		};
		fetch(progressEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true })
			.then((r) => {
				sendUpNext();
				if (r.ok && away) void invalidateAll();
			})
			.catch(sendUpNext);
	}

	function saveProgressSync() {
		const body = buildProgressBody();
		if (!body) return;
		try {
			const xhr = new XMLHttpRequest();
			xhr.open('POST', progressEndpoint, false);
			xhr.setRequestHeader('Content-Type', 'application/json');
			xhr.send(body);
		} catch {}
		noteUpNext();
	}

	function saveProgress() {
		const body = buildProgressBody();
		if (!body) return;
		// (As it's saved: once the answer is here the next episode may be the one playing, which was ticked for a moment.)
		const episode = activeEpisode;
		const seen = pastStory(playedTo()) ? 1 : playedTo() / fullLength();
		fetch(progressEndpoint, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body,
			keepalive: true
		}).then((r) => {
			if (!r.ok) return;
			if (episode) {
				const key = `${episode.season}-${episode.episode}`;
				if (seen > (watchedEpisodeMap.get(key) ?? 0)) watchedEpisodeMap = new Map(watchedEpisodeMap).set(key, seen);
			}
			if (activeEpisode !== episode) return;
			noteUpNext();
			askForRating();
		}).catch(() => {});
	}

	/*
	 * Finished a film, or a series' last episode there is: "Rate it", with the stars right there.
	 * Nobody opened a title's page, scrolled to Edit and saved just to rate it (2026-10-23: none of
	 * 438 titles had a rating). Once per visit, only for what's in the library and not yet rated,
	 * on the computer (not a TV, whose profiles' lists have no ratings, nor the mini player).
	 * Asked once the player is left (RatePrompt.svelte), not over the film's last scenes (Hurt
	 * Locker's came up before it ended, 2026-10-25): here it's only noted that 90% was watched.
	 */
	let ratingAsked = false;
	let rateWanted = false;

	function askForRating() {
		if (ratingAsked || tvMode || miniMode || !libraryEntryId || libraryEntryRating !== null || !videoEl) return;
		const length = fullLength();
		if (!length || !isFinite(length)) return;
		// Into the closing credits where they're known; else 90% of it.
		const watched = creditsStart !== null && creditsStart > length * 0.5 ? playedTo() >= creditsStart : playedTo() / length >= 0.9;
		if (!watched) return;
		if (showType === 'tv' && nextEpisode()) return;
		rateWanted = true;
	}

	/**
	 * Leaving the player: "Rate it" on the page that comes next, if it was watched. A film left in
	 * its credits is marked completed first, which adds it to the library when it isn't there yet:
	 * The Hunger Games was added a moment after it was left (2026-12-04), too late to be offered.
	 */
	async function offerRatingOnLeaving() {
		if (showType === 'movie' && storyOver) await filmFinished();
		askForRating();
		if (!rateWanted || ratingAsked || !libraryEntryId || libraryEntryRating !== null) return;
		ratingAsked = true;
		ratePrompt.offer = { entryId: libraryEntryId, title: bareTitle() };
	}

	function saveProgressBeacon() {
		const body = buildProgressBody();
		if (!body) return;
		navigator.sendBeacon(progressEndpoint, new Blob([body], { type: 'application/json' }));
		noteUpNext();
	}

	/*
	 * Most of an episode watched (the credits rolling): Continue Watching moves on to the next
	 * one, "Up next". It used to wait for the last frame, so stopping in the credits left the card
	 * on the episode just watched ("S2E17 · 97% · 0m left"). Sent again after every save of this
	 * episode, or that save would put this one back on top.
	 */
	function noteUpNext() {
		const payload = upNextBody();
		if (payload) navigator.sendBeacon(progressEndpoint, new Blob([payload], { type: 'application/json' }));
	}

	/** What noteUpNext sends (null: not near the end, or there's no next episode). */
	function upNextBody(): string | null {
		if (showType !== 'tv' || !videoEl || switchingEpisode || loadingEpisode) return null;
		const length = fullLength();
		if (!pastStory(playedTo(), length)) return null;
		const next = nextEpisode();
		return next && startOf(next);
	}

	/** An episode at its very start, as Continue Watching notes it, on the copy that will play where that's settled (measureNext): opened tomorrow, it starts on that one without looking at the rest first. */
	function startOf(next: Episode): string {
		const file = nextMeasured.done && nextMeasured.key === measuredAs(next) ? pickFor(next.files) : null;
		return JSON.stringify({
			title: bareTitle(), type: 'tv',
			season: next.season, episode: next.episode,
			currentTime: 0, duration: 0,
			posterUrl: watchPosterUrl,
			...progressIdentity(),
			...(file ? { fid: file.fid, shareKey: file.shareKey || next.shareKey || mainShareKey } : {})
		});
	}

	const playedTo = () => videoEl?.currentTime ?? 0;

	function startProgressSaving() {
		stopProgressSaving();
		progressSaveTimer = setInterval(saveProgress, 10000);
	}

	function stopProgressSaving() {
		if (progressSaveTimer) { clearInterval(progressSaveTimer); progressSaveTimer = null; }
	}

	/** `fid` and `shareKey`: the copy it was saved on (its subtitles' delay and speed were for that copy). */
	type SavedPlace = { at: number; subUrl?: string; subFileName?: string; subDelay?: number; subRate?: number; subByHand?: boolean; fid?: number; shareKey?: string };
	/** Whether this is that copy. (Another source's goes by its key as well: −20 is the number of three sources' copies.) */
	const savedOn = (place: { fid?: number; shareKey?: string }, file: FileOption) =>
		place.fid === file.fid && (file.fid > 0 || !place.shareKey || place.shareKey === file.shareKey);

	/**
	 * Where this video was left, in seconds (0: from the start), with the subtitles saved there. Asked for as soon
	 * as it's chosen, so it can start loading right there rather than at the start.
	 */
	async function savedPlace(): Promise<SavedPlace | null> {
		if (!videoTitle) return { at: 0 };
		const handedOver = miniStartAt;
		miniStartAt = null;
		if (skipResume) { skipResume = false; return { at: 0 }; }
		const baseTitle = bareTitle();
		const s = showType === 'tv' && activeEpisode ? activeEpisode.season : 0;
		const e = showType === 'tv' && activeEpisode ? activeEpisode.episode : 0;
		try {
			const resp = await fetch(`/api/watch/progress?title=${encodeURIComponent(baseTitle)}&type=${showType}&season=${s}&episode=${e}`);
			if (!resp.ok) return { at: 0 };
			const data = await resp.json();
			const place = (at: number): SavedPlace => ({
				at, subUrl: data?.subUrl, subFileName: data?.subFileName, subDelay: data?.subDelay, subRate: data?.subRate,
				subByHand: Boolean(data?.subByHand), fid: data?.fid, shareKey: data?.shareKey
			});
			if (handedOver !== null) return place(handedOver);
			if (!data) return { at: 0 };
			if (showType === 'movie' && activeFile && ((data.tmdbId && resolvedTmdbId && data.tmdbId !== resolvedTmdbId) ||
				changedMovieCut(currentFiles, activeFile, data))) {
				startOver = false;
				return { at: 0 };
			}
			let at = 0;
			const pct = data.duration > 0 ? data.currentTime / data.duration : 0;
			if (startOver) {
				startOver = false;
				return place(0);
			}
			// Seen to the end: from its start.
			if (data.currentTime > 5 && pct < 0.95) at = data.currentTime;
			// Left on another copy (a sharper one started this time): copies run a few seconds apart
			// (Wimpy Kid's Showbox and Movy, 7 s), so a little before, never after, where it was.
			if (at > 0 && data.fid && activeFile && !savedOn(data, activeFile)) at = Math.max(0, at - 10);
			return place(at);
		} catch {
			return { at: handedOver ?? 0 };
		}
	}

	/**
	 * The subtitles that were on, back on. Not plain subtitles over the English dub: they were on
	 * for Japanese audio (captions, which follow the dub, still come back).
	 */
	async function restoreSavedSubs(place: SavedPlace) {
		const forDub = /\bCC\b|SDH/i.test(place.subFileName ?? '');
		// Not over subtitles in the picture, nor for a show they were turned off for.
		if (activeFile?.burnedIn || captionsOffForShow()) return;
		// Whether English audio is a dub depends on this being anime (asked as it opened).
		await animeKnown;
		const sameCopy = !place.fid || !activeFile || savedOn(place, activeFile);
		const timing = savedSubtitleTiming(place, sameCopy);
		if (hearingDub() && forDub && place.subUrl?.startsWith('https://animetosho.net/')) {
			await fetchSubtitles({ fileName: place.subFileName ?? '', language: 'English', delay: timing.delay });
			if (timing.byHand) {
				subDelayByHand = true;
				subtitleDelay = timing.delay;
			}
			return;
		}
		if (place.subUrl && (!hearingDub() || (forDub && !/\b(japanese|jpn)\b/i.test(place.subFileName ?? '')))) {
			const listed = febboxSubs.find((s) => s.url === place.subUrl);
			const sub = listed ?? { id: '0', url: place.subUrl, lang: '', language: '', fileName: place.subFileName || '' };
			// Their delay and speed only on the copy they were saved on: another copy (a sharper one
			// started instead, 2026-11-09) is timed afresh by auto-timing.
			loadSub(sub).then(async (ok) => {
				if (ok && listed && !keptShowSubs()) keepShowSubs(listed);
				else if (ok) keepRestoredSubs();
				// Their speed with their delay, once they're in (new subtitles start auto-timing over at
				// speed 1). One episode came back at −49 s and speed 1 instead of 0.959: 90 s out.
				if (ok && subAutoSync && timing.rate !== 1 && !subSync?.fits) {
					await tick();
					if (!subDelayByHand && !subSync?.fits) subtitleRate = timing.rate;
				}
			});
			if (timing.byHand || timing.delay) subtitleDelay = timing.delay;
			// Timed by hand last time: still theirs.
			subDelayByHand = timing.byHand;
		}
	}

	/** For a plain video file (not a playlist): jumps to where it was left once it has loaded. */
	async function loadAndResumeProgress() {
		if (downloadMode) return;
		const video = videoEl;
		startingVideo = video ?? null;
		jumpedWhileStarting = null;
		const place = await savedPlace();
		const mine = startingVideo === video;
		// Jumped somewhere while the saved place was asked for, or before the video could go there: left there.
		const jumpedAlready = () => mine && jumpedWhileStarting !== null;
		const done = () => { if (startingVideo === video) startingVideo = null; };
		if (!place || !videoEl) return done();
		const seekTo = jumpedAlready() ? 0 : place.at;
		if (seekTo > 0) {
			if (videoEl.readyState >= 1) {
				videoEl.currentTime = seekTo;
				done();
			} else {
				videoEl.addEventListener('loadeddata', () => {
					if (videoEl && !jumpedAlready()) videoEl.currentTime = seekTo;
					done();
				}, { once: true });
			}
		} else done();
		restoreSavedSubs(place);
	}

	const hasStreamForStartup = $derived(Boolean(streamUrl));

	// A Vidfast manifest can arrive even when none of its pieces plays. Keep the deadline
	// across manifest retries, but discard it when the viewer changes episode or copy.
	$effect(() => {
		const file = activeFile;
		const episode = activeEpisode;
		// (Every source since 2026-12-14: My Neighbor Totoro on HiAnime, whose playlists didn't come,
		// stood at 0:00 through fresh link after fresh link. A TV's pieces come over Wi-Fi: longer.)
		if (away || !hasStreamForStartup || !file || problem || sportsMode || downloadMode) return;
		const name = file.source ?? 'Showbox';
		// (YouTube's has to be opened in a hidden window first: up to 48 s.)
		const patience = videoFromShare(file.shareKey) ? 55_000 : name === 'Vidfast' ? 25_000 : name === 'Animegg' ? 45_000 : isTv() ? 45_000 : 30_000;
		let since = performance.now();
		const timer = setInterval(() => {
			if (streamHasPlayed && streamHasFrame) { clearInterval(timer); return; }
			const now = performance.now();
			if (userPaused || document.hidden || (changingQuality && qualityTimer === null && prevStreamUrl)) { since = now; return; }
			// (Still coming, only slowly: as long again.)
			if (now - since < patience || (now - since < 2 * patience && now - lastBytesAt < 4000)) return;
			clearInterval(timer);
			clearStallWatch();
			void moveToAnotherCopy(`${name} sent no playable picture in ${Math.round((now - since) / 1000)} s`, `${name} didn't start`).then(() => {
				if (activeEpisode !== episode || activeFile !== file || away || (streamHasPlayed && streamHasFrame)) return;
				problem = `${name} didn't start. Try again, or pick another source.`;
				stalledOut = true;
			});
		}, 1000);
		return () => clearInterval(timer);
	});

	/*
	 * Live: a channel whose playlist opened but whose pieces never make a picture (OnDemand's Server
	 * 1 for NFL Network refused every piece, 2026-12-21) is moved on to the next of the game's
	 * channels after six seconds, and one whose playlist itself doesn't arrive in 22 s after that.
	 * hls.js didn't always call the error fatal (a channel switched to from the menu sat on the
	 * loading spinner for 20 s), and the next channel plays instead of waiting for the spinner.
	 */
	$effect(() => {
		if (!liveMode || !streamUrl) return;
		const url = streamUrl;
		const channel = liveNow.id;
		let manifestSeenAt = 0;
		const started = Date.now();
		const timer = setInterval(() => {
			if (streamUrl !== url || liveNow.id !== channel) return;
			if (userPaused || document.hidden) return;
			if ((videoEl?.currentTime ?? 0) > 0.25 || streamHasPlayed) { clearInterval(timer); return; }
			const ready = Boolean(hlsInstance && hlsInstance.levels?.length);
			if (ready && !manifestSeenAt) manifestSeenAt = Date.now();
			if (manifestSeenAt && Date.now() - manifestSeenAt > 6000) {
				clearInterval(timer);
				notePlayerEvent(`live channel ${liveNow.name || liveNow.id} showed no picture after its playlist loaded: trying the next channel`);
				refreshStream();
				return;
			}
			if (!manifestSeenAt && Date.now() - started > 22_000) {
				clearInterval(timer);
				notePlayerEvent(`live channel ${liveNow.name || liveNow.id} gave no playlist in 22 s: trying the next channel`);
				refreshStream();
			}
		}, 500);
		return () => clearInterval(timer);
	});

	/** Files that came at low quality and were given a fresh link (once each). */
	const lowQualityRetried = new Set<number>();

	/**
	 * A 720p-or-better file whose picture arrives at 480p or less: Showbox sometimes hands over a
	 * link held to low quality. A fresh one is fetched, once per file, so it never stays at 360p
	 * unless that's the file picked.
	 */
	function checkLowQuality() {
		const height = videoEl?.videoHeight ?? 0;
		const fileQuality = parseInt(activeFile?.quality ?? '') || 0;
		if (!activeFile || activeFile.source || fileQuality < 720 || !height || height > 480) return;
		// Held back a second time (or Febbox's limit already seen): another source, if there is one.
		if (lowQualityRetried.has(activeFile.fid) || lowOnly(activeFile.fid) || febboxOut()) {
			showboxHeldBack([height]);
			return;
		}
		lowQualityRetried.add(activeFile.fid);
		appendDebug(`low quality (${height}p): fresh link`);
		refreshStream();
	}

	/** Gets a brand-new link for the current file and picks up where it left off. Capped so it can't loop forever. */
	async function refreshStream() {
		notePlayerEvent('fresh link');
		// Live: the channel loaded again (its playlist asks for a fresh stream), a few times at most.
		if (sportsMode) {
			// A channel that has shown nothing since it was opened isn't on: said now, not after four more
			// tries of up to a minute each (NBC USA with nothing on loaded forever, 2026-11-15). One that
			// played and then got stuck is started again, a few times.
			const neverPlayed = liveMode && !((videoEl?.currentTime ?? 0) > 0);
			// (A YouTube copy has had most of a minute each time: once more is enough.)
			if (liveRestarts++ >= (neverPlayed ? 0 : youtubeStreamId ? 1 : 4)) {
				tellChannel(false);
				// A game on other channels too: the next of them, by itself, before saying it won't play.
				liveTried.add(liveNow.id);
				let next = liveGame ? channelsBestFirst(liveGame).find((c) => !liveTried.has(c.id)) : null;
				if (liveMode && !next && !liveGame && startParams.get('game')) {
					await loadLiveGame();
					next = liveGame ? channelsBestFirst(liveGame).find((c) => !liveTried.has(c.id)) : null;
				}
				if (liveMode && next) {
					notePlayerEvent(`channel ${liveNow.name || liveNow.id} wouldn't play: trying ${next.name}`);
					showQualityToast(`Trying ${next.name}…`);
					switchLiveChannel(next);
					return;
				}
				const said = liveMode
					? neverPlayed
						? "This channel isn't on right now. Try another channel, or try again later."
						: "This channel can't be played right now."
					: replayVersions.filter(Boolean).length > 1
						? "This replay can't be played right now. Try another version."
						: "This replay can't be played right now.";
				// A channel that's off the air on the site's end isn't Catalog's fault: shown, not
				// sent as a problem report (owner, 2026-12-11, UFC Fight Pass off).
				if (liveMode && neverPlayed) notAFault = said;
				problem = said;
				stalledOut = true;
				return;
			}
			if (replayMode) {
				seekAfterLoad = replayAt();
				// Its address may have run out (paused for hours): the second time, a new one.
				if (liveRestarts > 1 && !youtubeStreamId) return void startReplay(replayVersion, true);
			}
			streamNonce++;
			return;
		}
		if (refreshingStream) return;
		const fid = activeFile?.fid;
		const share = shareOf(activeFile);
		if (!fid || !share || !videoEl) return;

		const now = performance.now();
		if (now - lastRefreshAt > 120_000) streamRefreshes = 0;
		if (streamRefreshes >= 2) {
			// Fresh links didn't help: the episode's other copies before giving up. Lucky Luke on Vidfast
			// (2026-11-25): every piece refused (401) on three links in a row, then "keeps getting stuck".
			if (!liveMode && !replayMode && !downloadMode && !changingQuality && copyInstead()) {
				streamRefreshes = 0;
				void moveToAnotherCopy('fresh links kept failing', "This copy won't play");
				return;
			}
			clearStallWatch();
			stalledOut = true;
			problem = 'The video keeps getting stuck.';
			return;
		}
		streamRefreshes++;
		lastRefreshAt = now;
		if (hlsInstance?.levels.some((l) => l.details?.fragments.some((f) => f.url.includes('&part=')))) piecesWhole = true;

		refreshingStream = true;
		const savedTime = videoEl.currentTime || seekAfterLoad;
		reloadingByItself('fresh link', savedTime);
		try {
			const resp = await fetch(`/api/watch/stream?share_key=${encodeURIComponent(share)}&fid=${fid}&refresh=1${streamContext(savedTime)}`);
			if (!resp.ok) {
				const text = (await resp.text().catch(() => '')).trim().replace(/\s+/g, ' ').slice(0, 160);
				throw new Error(`HTTP ${resp.status}${text ? ': ' + text : ''}`);
			}
			const result = await resp.json();
			if (!result.url) throw new Error(result.debug ? String(result.debug).slice(0, 200) : diag('no link returned'));
			if (result.debug) debugInfo = result.debug;
			seekAfterLoad = savedTime;
			loadPaused = userPaused;
			streamUrl = result.url;
			streamNonce++;
		} catch (error) {
			const why = error instanceof Error ? error.message : String(error);
			appendDebug(diag(`fresh link failed: ${why}`).slice(0, 400));
			notePlayerEvent(`fresh link failed: ${why}`);
			clearStallWatch();
			stalledOut = true;
			problem = "Couldn't get a fresh link for this video.";
		} finally {
			refreshingStream = false;
		}
	}

	function retryStream() {
		if (sportsMode) {
			liveRestarts = 0;
			stalledOut = false;
			problem = '';
			liveTried.clear();
			if (liveMode && !liveGame) void loadLiveGame();
			if (replayMode) void startReplay(replayVersions[replayVersion] ? replayVersion : null, true);
			else streamNonce++;
			return;
		}
		stalledOut = false;
		problem = '';
		streamRefreshes = 0;
		refreshStream();
	}

	function markBytes() {
		lastBytesAt = performance.now();
	}

	function bufferedAhead(): number {
		return videoEl ? aheadIn(videoEl.buffered) : 0;
	}

	/** How far past the current spot `ranges` reach without a gap. */
	function aheadIn(ranges: TimeRanges): number {
		if (!videoEl) return 0;
		const t = videoEl.currentTime;
		for (let i = 0; i < ranges.length; i++) {
			if (ranges.start(i) <= t + 0.5 && ranges.end(i) > t) return ranges.end(i) - t;
		}
		return 0;
	}

	/** Whether `seconds` is loaded and at least `need` seconds past it are too. */
	function bufferedAt(seconds: number, need = 0.5): boolean {
		const v = videoEl;
		if (!v) return false;
		for (let i = 0; i < v.buffered.length; i++) {
			if (v.buffered.start(i) <= seconds && v.buffered.end(i) >= seconds + need) return true;
		}
		return false;
	}

	/** Watches a stall (or a start) and steps up: skip a gap, reopen the connection, then fetch a fresh link. */
	function watchForStall() {
		stallSince = performance.now();
		stallLoadedSince = bufferedAhead() > 3 ? stallSince : 0;
		stallSteps = 0;
		stallReloaded = false;
		stallSeekNudged = false;
		// (Every half second, so a stalled picture with plenty loaded is stepped past at 1.5 s.)
		if (!stallTimer) stallTimer = setInterval(checkStall, 500);
	}

	function clearStallWatch() {
		if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
	}

	/*
	 * Stuck loading for 20 s, wherever it is, the first seconds too (owner, 2026-11-23: a family Fire
	 * TV "plays 1 second and stops and infinitely buffers", and nothing was ever reported: the stop
	 * log and the other reports only count stops after the first 5 seconds). Sent once per episode,
	 * with what tells the likely causes apart: Match frame rate and what it did, the TV's browser
	 * version, what's loaded, the pieces waited for, and the player's last events.
	 */
	let stuckReported = false;
	function reportStuck(stuckFor: number) {
		if (stuckReported || !videoEl) return;
		// Backgrounded or paused by the viewer/TV is not a broken stream (report #339).
		if (typeof document !== 'undefined' && (document.hidden || userPaused)) return;
		stuckReported = true;
		const v = videoEl;
		const ranges: string[] = [];
		for (let i = 0; i < v.buffered.length; i++) ranges.push(`${v.buffered.start(i).toFixed(1)}-${v.buffered.end(i).toFixed(1)}`);
		const now = performance.now();
		sendProblemReport(videoTitle || startParams.get('title') || 'A video', {
			error: 'Stuck loading',
			stuckSeconds: Math.round(stuckFor / 1000),
			position: Math.round(v.currentTime * 10) / 10,
			loaded: ranges.join(', ') || 'nothing',
			readyState: v.readyState,
			networkState: v.networkState,
			videoError: v.error ? `${v.error.code} ${v.error.message}` : null,
			paused: v.paused,
			waitingFor: [...piecesAsked.values()].map((p) => `${p.kind} #${p.n} for ${Math.round((now - p.since) / 1000)} s`),
			...tvPlaybackFacts(),
			source: activeFile ? (activeFile.source ?? 'Showbox') : '',
			copy: activeFile?.name ?? '',
			quality: activeQuality,
			level: hlsInstance ? `${hlsInstance.currentLevel}/${hlsInstance.loadLevel} of ${hlsInstance.levels.length}` : dashInstance ? 'dash' : 'no hls',
			hidden: typeof document !== 'undefined' ? document.hidden : null,
			userPaused,
			loadingEpisode,
			changingQuality,
			refreshingStream,
			streamRefreshes,
			player: hlsInstance
				? (hlsInstance.levels.length ? 'hls' : diag('hls (no manifest yet)'))
				: dashInstance ? 'dash' : diag('plain media'),
			events: playerEvents.filter((e) => now - e.at < 30_000).slice(-15).map((e) => `${Math.round((e.at - now) / 100) / 10}s ${e.what}`),
			why: debugInfo.slice(0, 800)
		});
	}

	function checkStall() {
		if (!videoEl || loadingEpisode || changingQuality || refreshingStream) return;
		// Paused on purpose or backgrounded/hidden window (e.g. Fire TV screen off / switched app):
		// nothing downloading is normal, and a fresh link would start it playing.
		if (userPaused || (typeof document !== 'undefined' && document.hidden)) { clearStallWatch(); return; }
		// An ended video must never be play()ed: that starts it again from 0:00. Skip Credits on a
		// last episode jumped to the last half second, the episode ended, and a stall check still
		// running played it from the start (report #337).
		if (videoEl.ended) { clearStallWatch(); return; }
		if (videoEl.paused && videoEl.readyState >= 3 && !(duration > 0 && videoEl.currentTime >= duration - 3)) {
			// Ready to play, just sitting paused (e.g. autoplay hadn't started yet after track switch):
			// try play() instead of treating a buffered paused video as "Stuck loading".
			videoEl.play().catch(() => {});
			clearStallWatch();
			return;
		}
		if (!videoEl.paused && videoEl.readyState >= 3) { clearStallWatch(); return; }

		// Stuck in its last seconds: that's the end, not a broken link.
		if (duration > 0 && videoEl.currentTime >= duration - 3) {
			clearStallWatch();
			episodeEnded();
			return;
		}

		const now = performance.now();
		if (streamRefreshes > 0 && now - lastRefreshAt > 120_000) streamRefreshes = 0;
		const stuckFor = now - stallSince;
		// Silence on the wire, not slowness: a slow download still delivers bytes.
		// (Direct Archive/Library of Congress files can take 20-30 s to say hello; report only when
		// nothing is arriving and the retry had its chance, and only after 20 s for HLS.)
		const quietFor = now - Math.max(lastBytesAt, stallSince);
		const reportAfter = hlsInstance ? 20_000 : 45_000;
		// One silent recovery first (a fresh link): only report when it was already tried and the
		// fresh link is stuck too (reports #340, #345, #347 were all sent before the retry ran).
		const canRecover = Boolean(activeFile?.fid && shareOf(activeFile)) && !liveMode && !replayMode && !downloadMode && !changingQuality;
		const refreshedRecently = streamRefreshes > 0 && now - lastRefreshAt <= 120_000;
		const quietEnough = hlsInstance ? quietFor > 5000 : quietFor > 8000;
		// The Library of Congress direct MP4 can be evicted from Cloudflare's edge: when nothing
		// arrives in a few seconds, move straight to its always-available HLS playlist.
		if (!hlsInstance && activeFile?.source === 'Library of Congress' && quietFor > 6000 && streamRefreshes === 0 && canRecover) {
			notePlayerEvent('Library of Congress file slow to start: using its playlist');
			refreshStream();
			return;
		}
		// A stream that trickles bytes without ever becoming playable still deserves a report after a
		// minute (otherwise quietFor never grows and neither the report nor a retry below fires).
		const trickledOut = stuckFor > 60_000 && videoEl.readyState < 3 && (refreshedRecently || stuckFor > 90_000);
		if (!refreshingStream && ((stuckFor > reportAfter && quietEnough && (refreshedRecently || !canRecover)) || trickledOut)) reportStuck(stuckFor);

		// Stuck with plenty loaded ahead: the picture's decoder stalled, not the download (Warrior on
		// Movy, a friend 2026-11-18: 138 s loaded, stopped 6.7 s until the nudge, which used to wait
		// 6 s; that copy's pieces there were checked and are sound). A small step at 1.5 s, a bigger
		// one at 3.5 s, then the decoder rebuilt where it is. Counted from when there was enough to play on
		// with: counted from the start of the stop, a piece that took 4 s to come was stepped on the moment it
		// was here, before the video could go on by itself, and that jump stopped a slow TV a second time
		// (Will Trent on a Fire TV, reports 226 to 230, 2026-12-14).
		const loaded = bufferedAhead() > 3;
		stallLoadedSince = loaded ? stallLoadedSince || now : 0;
		const loadedFor = now - stallLoadedSince;
		if (loaded && !videoEl.seeking) {
			if (stallSteps === 0 && loadedFor > 1500) {
				stallSteps = 1;
				notePlayerEvent('stepped 0.1 s past a stalled picture');
				videoEl.currentTime = videoEl.currentTime + 0.1;
				return;
			}
			if (stallSteps === 1 && loadedFor > 3500) {
				stallSteps = 2;
				notePlayerEvent('stepped 0.5 s past a stalled picture');
				videoEl.currentTime = videoEl.currentTime + 0.5;
				return;
			}
			if (stallSteps === 2 && loadedFor > 6000 && hlsInstance && performance.now() - mediaRecoveredAt > 10_000) {
				stallSteps = 3;
				mediaRecoveredAt = performance.now();
				notePlayerEvent('decoder rebuilt after a stalled picture');
				hlsInstance.recoverMediaError();
				return;
			}
		}
		// (The computer is fetching the piece: asking again only joins the same download, and a fresh
		// link starts the whole video over.)
		if (waitingForRelayPiece()) return;
		// Stuck mid-seek (e.g. HLS fragment after a 10s jump never resolved): restart loading at the
		// exact seek position, and refresh the stream if still stuck. By the silence, not the time: 5 s
		// after the jump, whatever was coming, threw away a piece half here and started it over, each time
		// (South Park S1E5, a friend, and Wonder Man S1E5, 2026-12-14).
		if (videoEl.seeking && hlsInstance) {
			const asked = waitedPiece();
			// The browser's own seek stuck on a spot that is fully loaded: another tiny seek frees it.
			if (!stallSeekNudged && !asked && quietFor > 1200 && bufferedAt(videoEl.currentTime, 0.25)) {
				stallSeekNudged = true;
				stallSince = now;
				notePlayerEvent(`seek stuck with data loaded: nudged 0.1 s at ${fmt(videoEl.currentTime)}`);
				videoEl.currentTime = Math.min(duration > 0 ? duration : Infinity, videoEl.currentTime + 0.1);
				return;
			}
			if (!stallReloaded && quietFor > (asked ? 9000 : 4000)) {
				stallReloaded = true;
				stallSince = now;
				notePlayerEvent(`seek loading restarted at ${fmt(videoEl.currentTime)} after ${Math.round(quietFor / 1000)} s without bytes`);
				hlsInstance.stopLoad();
				hlsInstance.startLoad(videoEl.currentTime);
				return;
			}
			if (stallReloaded && quietFor > 12_000) {
				clearStallWatch();
				refreshStream();
				return;
			}
		}
		if (!stallReloaded && quietFor > 10_000 && hlsInstance) {
			stallReloaded = true;
			stallSince = now;
			notePlayerEvent(`loading restarted at ${fmt(videoEl.currentTime)} after ${Math.round(quietFor / 1000)} s without bytes`);
			hlsInstance.stopLoad();
			hlsInstance.startLoad(videoEl.currentTime);
			return;
		}
		// A plain file still receiving bytes isn't stuck: wait for silence (a slow Archive/LoC start
		// can take up to ~30 s to say hello; Library of Congress has its faster playlist swap above).
		// Once it has played, a 12 s silence is a real stall and gets a fresh link.
		// (Once it has played, a file that keeps trickling bytes without a playable picture is stuck too:
		// don't wait for silence forever. Before it plays, slow first bytes still get their time.)
		const plainNeedsRetry = !hlsInstance && (streamHasPlayed ? quietFor > 12_000 || stuckFor > 45_000 : stuckFor > 30_000 && quietFor > 15_000);
		if ((stallReloaded && quietFor > 12_000) || plainNeedsRetry) {
			clearStallWatch();
			refreshStream();
		}
	}

	/** Watched to the end: what the computer downloaded of it ahead can go. */
	let finishedCopy = '';
	function finishedDownload() {
		const copy = copyIn(streamUrl);
		if (!copy || copy === finishedCopy) return;
		finishedCopy = copy;
		fetch(`/api/watch/download-ahead?copy=${copy}`, { method: 'DELETE' }).catch(() => {});
	}

	/**
	 * The end of the video: its last frame played, or it stuck for good in its last few seconds
	 * (which used to fetch a fresh link and play the end again instead of moving on).
	 */
	function episodeEnded() {
		if (sportsMode) return;
		clearStallWatch();
		finishedDownload();
		playing = false;
		showControls = true;
		saveProgress();
		askForRating();
		const stopHere = sleepTimer.atEnd;
		if (stopHere) {
			setSleep(0);
			goToSleep();
		}
		const next = nextEpisode();
		if (showType === 'tv' && !next) {
			void autosyncFinished();
			noteCaughtUp();
		}
		if (showType === 'tv' && next) {
			navigator.sendBeacon(progressEndpoint, new Blob([startOf(next)], { type: 'application/json' }));
			// Only once the last frame has played — firing early cut off endings.
			if (autoplayNext && !stopHere && !autoplayFired && !loadingEpisode) {
				autoplayFired = true;
				playEpisode(next);
			}
		}
	}

	/** The pieces of the playing quality that are on the computer, as time ranges (see heldRanges). */
	async function readHeld() {
		const hls = hlsInstance;
		const level = hls ? hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : Math.max(0, hls.loadLevel)] : null;
		const pieces = level?.details?.fragments ?? [];
		const copy = pieces.length ? new URL(pieces[0].url, location.href).searchParams.get('copy') : null;
		if (!copy) {
			heldRanges = [];
			return;
		}
		const answer = await fetch(`/api/watch/download-ahead?copy=${encodeURIComponent(copy)}`)
			.then((r) => (r.ok ? (r.json() as Promise<{ held: number[]; total: number; going: number }>) : null))
			.catch(() => null);
		if (!answer || hls !== hlsInstance) return;
		const held = new Set(answer.held);
		heldCount = { held: answer.held.length, total: answer.total, going: answer.going };
		const ranges: { start: number; end: number }[] = [];
		for (const piece of pieces) {
			if (!held.has(Number(new URL(piece.url, location.href).searchParams.get('n')))) continue;
			const last = ranges[ranges.length - 1];
			if (last && piece.start - last.end < 0.5) last.end = piece.start + piece.duration;
			else ranges.push({ start: piece.start, end: piece.start + piece.duration });
		}
		heldRanges = ranges;
	}

	// Asked every few seconds while a copy that's downloaded ahead plays.
	$effect(() => {
		void activeFile;
		heldRanges = [];
		heldCount = { held: 0, total: 0, going: 0 };
		// (Every copy the computer downloads says so in its address. Showbox's wasn't shown here, so it
		// looked as if nothing of it was.)
		if (!copyIn(streamUrl)) return;
		const timer = setInterval(() => untrack(readHeld), 3000);
		return () => clearInterval(timer);
	});

	let downloadAheadKey = '';
	/** Sources whose next episode's first minutes are fetched ahead: their links take no check, and no account. */
	const STARTED_AHEAD = new Set(['Vidfast', 'Rive', 'Vixsrc', 'HydraHD', 'HiAnime', 'KickAssAnime']);
	/** The next episode the computer was asked to hear ahead (its file and language). */
	let nextHearKey = '';
	/** The next episode (Showbox) whose first pieces were fetched ahead. */
	let nextStartKey = '';

	/**
	 * The next Showbox episode's first pieces (its picture in the quality it will start in, and its
	 * sound), fetched a minute before this one ends and kept (fetchAhead `fetchNextStart`), so
	 * autoplay into it starts from memory. Only its link was fetched ahead before, and its first
	 * piece then took 3–7 s from Febbox's server (Dungeon Meshi, 2026-11-14). About 4 MB.
	 */
	async function keepNextStart(share: string, file: FileOption) {
		if (file.source === 'AllAnime' || share.startsWith('allanime:')) return;
		try {
			const link = await fetch(`/api/watch/stream?share_key=${encodeURIComponent(share)}&fid=${file.fid}${streamContext()}`).then((r) => (r.ok ? r.json() : null));
			const masterUrl: string = link?.url ?? '';
			if (!masterUrl || !/^https?:/.test(masterUrl)) return;
			const read = async (url: string) => {
				const text = await fetch(url).then((r) => (r.ok ? r.text() : ''));
				keepPlaylist(url, text);
				return text;
			};
			const master = await read(masterUrl);
			const lines = master.split(/\r?\n/);
			// The quality it will start in: the best H.264 one, as MANIFEST_PARSED picks.
			const levels: { bandwidth: number; h264: boolean; url: string }[] = [];
			lines.forEach((line, i) => {
				if (!line.startsWith('#EXT-X-STREAM-INF')) return;
				const uri = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
				if (uri) levels.push({ bandwidth: Number(/BANDWIDTH=(\d+)/.exec(line)?.[1]) || 0, h264: /avc[13]/.test(line), url: new URL(uri.trim(), masterUrl).href });
			});
			const usable = levels.some((l) => l.h264) ? levels.filter((l) => l.h264) : levels;
			const video = usable.sort((a, b) => a.bandwidth - b.bandwidth).at(-1);
			// Its sound: the language heard now, else the playlist's own pick.
			const language = hlsInstance?.audioTracks[hlsActiveAudio]?.lang ?? '';
			const sounds = lines.filter((l) => l.startsWith('#EXT-X-MEDIA') && l.includes('TYPE=AUDIO') && l.includes('URI="'));
			const sound = sounds.find((l) => language && l.includes(`LANGUAGE="${language}"`)) ?? sounds.find((l) => l.includes('DEFAULT=YES')) ?? sounds[0];
			const soundUrl = sound ? /URI="([^"]+)"/.exec(sound)?.[1] : undefined;
			const firstPiece = async (playlistUrl: string, kind: 'video' | 'audio') => {
				const rows = (await read(playlistUrl)).split(/\r?\n/);
				const at = rows.findIndex((l) => l.startsWith('#EXTINF'));
				const uri = at >= 0 ? rows.slice(at + 1).find((l) => l && !l.startsWith('#')) : undefined;
				// (And the small file the track opens with, which the player asks for before it.)
				const opening = /#EXT-X-MAP:.*URI="([^"]+)"/.exec(rows.join('\n'))?.[1];
				return uri
					? [
							...(opening ? [{ url: new URL(opening, playlistUrl).href, kind, seconds: 0 }] : []),
							{ url: new URL(uri.trim(), playlistUrl).href, kind, seconds: Number(/#EXTINF:([\d.]+)/.exec(rows[at])?.[1]) || 0 }
						]
					: [];
			};
			const pieces = await Promise.all([
				video ? firstPiece(video.url, 'video') : [],
				soundUrl ? firstPiece(new URL(soundUrl, masterUrl).href, 'audio') : []
			]);
			fetchNextStart(pieces.flat());
		} catch {}
	}
	/** The next episode whose copies were measured ahead (and how many it had then), and whether that's done. */
	let nextMeasured = { key: '', done: false };
	const measuredAs = (next: Episode) => `${next.season}:${next.episode}:${next.files.length}`;
	async function measureNext(next: Episode) {
		const mine = { key: measuredAs(next), done: false };
		nextMeasured = mine;
		await askKept(next.files);
		// (One at a time: the video playing comes first. Showbox's next file isn't asked just to be
		// measured: every link spends Febbox's daily allowance of files, report #353.)
		for (const file of keptSite() ? [] : toMeasure(candidates(next.files), choosing()).filter((f) => f.source).slice(0, 6)) {
			if (nextMeasured !== mine) return;
			await measureCopies([file], 1, next.shareKey || mainShareKey);
		}
		mine.done = true;
	}

	let nextLookedAt = 0;
	function prefetchNextEpisode() {
		// (Not only with a Showbox share: with Showbox down, 7Movies' and Movy's next links were
		// never fetched ahead, and Next Episode waited ~30 s on their lookups.)
		if (showType !== 'tv' || !videoEl || duration <= 0) return;
		// (Asked at every step of the clock; once every two seconds is plenty.)
		if (performance.now() - nextLookedAt < 2000) return;
		nextLookedAt = performance.now();
		const next = nextEpisode();
		if (!next) return;
		const remaining = duration - currentTime;
		// From a minute in, with enough loaded ahead: how sharp its copies are, so it starts on the sharpest at once.
		if (nextMeasured.key !== measuredAs(next) && currentTime >= 60 && bufferedAhead() >= Math.min(30, remaining - 2)) void measureNext(next);
		const file = pickFor(next.files);
		if (!file) return;
		const share = file.source ? shareOf(file) : next.shareKey || mainShareKey;
		const heard = hlsInstance?.audioTracks[hlsActiveAudio];
		// Captions on, timed automatically: the computer hears the next episode's sound now
		// (/speech-maker, as for a TV), so its subtitles are timed the moment it starts (owner: "pre
		// autotime the captions for the next episode"). Showbox copies only: the others' sound comes
		// inside their pictures, and is heard as they play. (Not before this one's sound track is known:
		// it was then heard twice, once under no language at all.)
		if (subtitlesOn && subAutoSync && !file.source && (heard || !hlsInstance?.audioTracks.length) && (currentTime >= duration * 0.5 || remaining <= 600)) {
			const language = heard?.lang ?? '';
			const hear = `${file.fid}|${language}`;
			if (hear !== nextHearKey) {
				nextHearKey = hear;
				fetch('/api/watch/speech/prepare', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						title: bareTitle(),
						type: 'tv',
						year: lastResolveArgs?.year ?? '',
						season: next.season,
						episode: next.episode,
						fid: file.fid,
						lang: language,
						from: 0
					})
				}).catch(() => {});
			}
		}
		// 7Movies' and Movy's next episode is downloaded onto the computer while this one plays
		// (episodeDownloads.ts), from a minute in: it then starts with nothing to wait for, on a TV too.
		// Showbox's on the computer's own player and the start of other sources', from halfway through.
		// (Whether or not this one is downloaded too: Wonder Man S1E4 wasn't, so nothing of S1E5 was
		// there when it began, 2026-12-14.)
		const half = currentTime >= duration * 0.5 || remaining <= 600;
		const early = file.source === 'Movy' || file.source === '7Movies';
		// (Not before it's known which copy that will be.)
		const settled = half || (nextMeasured.key === measuredAs(next) && nextMeasured.done);
		if (share && (early ? currentTime >= 60 && settled : half && (file.source ? STARTED_AHEAD.has(file.source) : aheadHere()))) {
			const ahead = `${share}:${file.fid}`;
			if (ahead !== downloadAheadKey) {
				downloadAheadKey = ahead;
				fetch('/api/watch/download-ahead', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						share_key: share,
						fid: file.fid,
						...(heard ? { sound: { lang: heard.lang, name: heard.name } } : {}),
						...(fourKStandIn(file) ? { height: 1080 } : {})
					})
				}).catch(() => {});
			}
		}
		// Another source's link is a few quick lookups, so it's fetched early and kept fresh
		// (asked again every four minutes; the server only re-fetches one that's getting old).
		// Showbox's waits until 3 minutes before the credits (or the end, when they aren't known) and
		// a minute is loaded ahead. (From the end alone, Hawkeye's long credits meant Next Episode at
		// their start found nothing fetched.) Febbox links are kept 15 minutes, so that's in time.
		let round = '';
		if (file.source) {
			if (currentTime < 20) return;
			round = `:${Math.floor(performance.now() / 240_000)}`;
		} else {
			const storyEnd = creditsStart !== null && creditsStart < duration ? creditsStart : duration;
			if (storyEnd - currentTime > 180) return;
			if (bufferedAhead() < Math.min(60, remaining - 2)) return;
		}
		if (!share) return;
		// Showbox, a minute from the end and loaded to it: the next one's first pieces as well.
		if (!file.source && !fourKStandIn(file) && nextStartKey !== `${share}:${file.fid}`) {
			const storyEnd = creditsStart !== null && creditsStart < duration ? creditsStart : duration;
			if (storyEnd - currentTime <= 75 && bufferedAhead() >= remaining - 2) {
				nextStartKey = `${share}:${file.fid}`;
				void keepNextStart(share, file);
			}
		}
		const key = `${share}:${file.fid}${round}`;
		if (key === nextPrefetchKey) return;
		nextPrefetchKey = key;
		fetch('/api/watch/prefetch', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ share_key: share, fids: [file.fid] })
		}).catch(() => {});
	}

	/**
	 * How much of what's on has actually played (jumping ahead doesn't count), so a film is only
	 * marked watched when it really was.
	 */
	let playedSeconds = 0;
	let playedFrom = -1;
	function countPlayed() {
		if (!videoEl || !playing || seeking || isVideoSeeking || switchingEpisode) {
			playedFrom = -1;
			return;
		}
		const t = videoEl.currentTime;
		const step = t - playedFrom;
		if (playedFrom >= 0 && step > 0 && step < 3) playedSeconds += step;
		playedFrom = t;
		if (playedSeconds >= 60) {
			noteStarted();
			keepHeardAudio();
		}
	}

	/**
	 * A minute really played: the library entry gets today as its Started date when it has none,
	 * and Want to watch becomes Watching (owner, 2026-11-18). With Autosync on, once per title.
	 */
	let startedFor: number | null = null;
	function noteStarted() {
		if (!autosync || !libraryEntryId || startedFor === libraryEntryId) return;
		startedFor = libraryEntryId;
		void tellLibrary({ action: 'started' }).then((answer) => (libraryEntryStatus = answer?.status ?? libraryEntryStatus));
	}

	/** Something to change on its entry in the library: what that answered, or null when it didn't work. */
	const tellLibrary = (change: object): Promise<{ status?: string } | null> =>
		fetch('/api/entries', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: libraryEntryId, ...change }), keepalive: true })
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);

	/*
	 * A hole of up to 3 s in the picture while the sound goes on. 7Movies' HEVC copy of SVU S28E3
	 * has pieces whose third frame repeats the keyframe's time, so the browser drops the keyframe
	 * and the 2 s of picture after it. The sound then played over a still picture with no sign of
	 * loading (2026-10-25). It's stepped over instead, but only once it has stayed a hole for 5 s
	 * (a piece still on its way fills in by then).
	 */
	/*
	 * The video going back by itself: a friend's films "every once in a while stop and go back a
	 * few seconds" (2026-10-25, on 3.5.0), and nothing in the player is meant to. A jump back of
	 * over a second with no click, key or touch just before is kept in the stop log, with what
	 * happened in the 30 s before it, to find which part did it.
	 */
	let lastPosition = 0;
	let lastInputAt = 0;
	$effect(() => {
		const touched = () => (lastInputAt = performance.now());
		for (const kind of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(kind, touched, { capture: true });
		return () => {
			for (const kind of ['pointerdown', 'keydown', 'wheel']) window.removeEventListener(kind, touched, { capture: true });
		};
	});
	/*
	 * The video reloaded by itself (a fresh link, the picture decoder rebuilt). Owner, 2026-11-03:
	 * after Catalog sat paused a while, coming back "reloads and goes back a couple seconds", which
	 * is confusing. Each of these reloads lands on the spot it left in a test video, so the cause
	 * isn't proven; what is done: the spot is noted before the reload, a landing behind it with no
	 * click or key from you is put back, a short notice says what happened, and the stop log
	 * keeps where it was and where it landed ("Reloaded by itself").
	 */
	let selfReload: { spot: number; why: string; at: number; afterPause: boolean } | null = null;
	/** When the video was last paused by you, and how long the last pause lasted. */
	let pausedAtWall = 0;
	let lastPauseMs = 0;
	let resumedAtWall = 0;
	const LONG_PAUSE = 5 * 60_000;
	function reloadingByItself(why: string, spot: number) {
		if (sportsMode || !videoEl || spot < 1) return;
		const now = Date.now();
		const afterPause = (userPaused && pausedAtWall > 0 && now - pausedAtWall >= LONG_PAUSE) ||
			(lastPauseMs >= LONG_PAUSE && now - resumedAtWall < 90_000);
		selfReload = { spot, why, at: performance.now(), afterPause };
		showQualityToast('Reloading the video…');
	}
	/** Once the reloaded video is ready: back to the spot if it landed behind it, and say so. */
	function checkReloadLanding() {
		const r = selfReload;
		const v = videoEl;
		if (!r || !v || v.seeking || v.readyState < 2) return;
		if (performance.now() - r.at > 120_000) { selfReload = null; return; }
		// Not placed yet (a reload starts at 0, then jumps to the spot).
		if (r.spot > 2 && v.currentTime < 1) return;
		selfReload = null;
		const landed = v.currentTime;
		const back = r.spot - landed;
		const putBack = back > 0.5 && lastInputAt < r.at;
		if (putBack) v.currentTime = r.spot;
		fetch('/api/watch/playback-log', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				...playbackNow(), ...stopDetails(), why: r.why,
				what: `Reloaded by itself at ${fmt(r.spot)}${r.afterPause ? ', after a long pause' : ''}.${back > 0.5 ? ` It landed at ${fmt(landed)}${putBack ? ' and was put back' : ''}.` : ''}`
			}),
			keepalive: true
		}).catch(() => {});
		showQualityToast(r.afterPause ? `Reloaded after the pause · still at ${fmt(r.spot)}` : `Video reloaded · still at ${fmt(r.spot)}`);
	}

	/**
	 * Who last set the video's place, so the stop log's "jumped to" says who moved it: you, code
	 * (where from), or the browser by itself. Two reports (2026-11-15: Coraline on Showbox, a Movy
	 * film) went back 1.6 and 4.8 s with minutes loaded, and nothing in the log said what moved it.
	 */
	let lastSetBy: { at: number; from: string } | null = null;
	$effect(() => {
		const v = videoEl;
		const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
		if (!v || !own?.get || !own.set) return;
		Object.defineProperty(v, 'currentTime', {
			configurable: true,
			get() {
				return own.get!.call(this);
			},
			set(value: number) {
				// The two calls before this one, as file:line (no addresses, nothing private).
				const from = (new Error().stack ?? '')
					.split('\n')
					.slice(2, 4)
					.map((line) => line.trim().replace(/^at\s+/, '').replace(/\(?[a-z]+:\/\/[^\s)]*\/([^/\s)]+)\)?/gi, '$1'))
					.join(' < ');
				lastSetBy = { at: performance.now(), from: from.slice(0, 160) };
				own.set!.call(this, value);
			}
		});
		return () => {
			delete (v as unknown as Record<string, unknown>).currentTime;
		};
	});
	function whoMoved(): string {
		const now = performance.now();
		// (A game controller's presses come as keys too: said apart, src/lib/gamepad.ts.)
		if (padPressedAt() && now - padPressedAt() < 2000) return 'controller';
		if (now - lastInputAt < 2000) return 'you';
		if (lastSetBy && now - lastSetBy.at < 250) return `code: ${lastSetBy.from}`;
		return 'the browser';
	}

	function noteJumpBack() {
		const v = videoEl;
		if (!v || loadingEpisode || switchingEpisode || inMini || performance.now() - lastInputAt < 2000) return;
		const back = lastPosition - v.currentTime;
		if (back < 1 || v.currentTime < 1) return;
		fetch('/api/watch/playback-log', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...playbackNow(), ...stopDetails(), what: `Went back ${Math.round(back * 10) / 10} s by itself (from ${fmt(lastPosition)})` }),
			keepalive: true
		}).catch(() => {});
	}

	/*
	 * A seam where two loaded parts of the picture meet (7Movies' HEVC, 2026-10-25). Each of its
	 * pieces starts with a few frames shown before its keyframe ("leading" ones, see
	 * pieceRepair.ts). When a piece is the first one loaded after a jump, the browser throws
	 * those frames away, so once the part before it is loaded too, a hole of a few frames is left
	 * there and the player skipped half a second over it. The picture from the hole on is loaded
	 * again (from this computer's copy), straight after the piece before it, so they stay. (Only
	 * from the hole to the end: taking out one piece takes the next one's leading frames with it.)
	 */
	const seamsMended = new Set<string>();
	function mendPictureSeam(hls: Hls, ranges: TimeRanges | undefined, appendedEnd: number) {
		if (!ranges) return;
		for (let i = 0; i + 1 < ranges.length; i++) {
			const end = ranges.end(i);
			const hole = ranges.start(i + 1) - end;
			if (hole <= 0.01 || hole > 0.3 || Math.abs(end - appendedEnd) > 0.5) continue;
			const key = end.toFixed(1);
			if (seamsMended.has(key)) return;
			seamsMended.add(key);
			notePlayerEvent(`loaded the picture after a ${hole.toFixed(2)} s seam again`);
			hls.trigger(Hls.Events.BUFFER_FLUSHING, { startOffset: end, endOffset: Infinity, type: 'video' });
			return;
		}
	}

	/*
	 * A piece the copy's server doesn't have: She-Hulk S1E1 on 7Movies, piece #6 (0:36–0:42),
	 * refused every time (502, through the relay and straight from the server alike) while every
	 * other piece came at once (2026-10-28). hls.js gave up on it after its tries, a fresh link
	 * brought the same hole back, and it waited for good. Now the episode's other copy plays on
	 * from the same spot (the owner's call: never skip those seconds). Only a copy in the same
	 * language, without subtitles in the picture (unless this one has them too), that plays here,
	 * and not one already left: the same source's other copy first. With none, a fresh link as before.
	 */
	type Piece = { sn: number | 'initSegment'; start: number; end: number; duration: number; type: string; level: number; url: string };
	/** The copies left this episode because their server was missing a piece (by fid and share). */
	const copiesLeft = new Set<string>();

	/** How many times in a row each piece's server refused it (an answer, not silence). */
	const piecesRefused = new Map<string, number>();
	/** Refused a third time while the video waits on it: not worth hls.js's last tries (another 12 s of nothing). */
	function pieceRefused(hls: Hls, frag: Piece, code: number) {
		if (typeof frag.sn !== 'number' || !(code >= 500 || code === 404)) return;
		const key = `${frag.type}:${frag.level}:${frag.sn}`;
		const times = (piecesRefused.get(key) ?? 0) + 1;
		piecesRefused.set(key, times);
		const v = videoEl;
		const waitingOnIt = v && v.currentTime >= frag.start - 1 && v.currentTime < frag.end;
		if (times === 3 && waitingOnIt) switchFromMissingPiece(frag);
	}

	/** The copy to play on from instead (null: none that's alike enough). */
	function copyInstead(plainOnly = false): FileOption | null {
		const now = activeFile;
		if (!now) return null;
		const hevc = (f: FileOption) => Boolean(f.hevc) || isHevcName(f.name);
		const alike = currentFiles.filter(
			(f) =>
				copyId(f) !== copyId(now) && canReplaceCut(now, f) &&
				(!plainOnly || (!isHdr(f.name) && !hevc(f))) &&
				!copiesLeft.has(copyId(f)) &&
				!knownEmpty(f) &&
				(f.audio ?? '') === (now.audio ?? '') &&
				(!f.burnedIn || Boolean(now.burnedIn)) &&
				// Showbox not while Febbox's daily allowance is used up.
				(f.source || !febboxOut())
		);
		let pool = ordinaryCopies(alike.filter(f => !needsHandoff(f)));
		// Never a 4K HDR stand-in for a copy that wasn't HDR while a plain copy is left, and a
		// plain H.264 copy before an HEVC one (the decoder just failed).
		const plain = pool.filter(f => !isHdr(f.name) || isHdr(now.name));
		if (plain.length) pool = plain;
		const avc = pool.filter(f => !hevc(f));
		if (avc.length) pool = avc;
		return pool.find(f => f.source === now.source) ?? pool[0] ?? null;
	}

	/** True when another copy is taking over (it plays on from the same spot). */
	function switchFromMissingPiece(frag: Piece): boolean {
		if (liveMode || downloadMode || replayMode || changingQuality || !activeFile) return false;
		if (!copyInstead()) return false;
		void moveToAnotherCopy(`piece #${frag.sn} missing on this copy's server`, 'This copy is missing a part on its server');
		return true;
	}

	/**
	 * The other copies in turn: one whose link doesn't come is left too, and the next is tried. Rings
	 * of Power S1E8 on a friend's Catalog (2026-11-25, three reports): Movy refused piece #1, Showbox
	 * gave no link, and the player stayed waiting on Movy's missing piece, then picked Showbox again.
	 */
	async function moveToAnotherCopy(why: string, told: string, plainOnly = false) {
		if (activeFile) copiesLeft.add(copyId(activeFile));
		for (let tries = 0; tries < 4; tries++) {
			const other = copyInstead(plainOnly);
			if (!other) {
				notePlayerEvent('no other copy gave a link');
				return;
			}
			const where = other.source ?? 'Showbox';
			notePlayerEvent(`${why}: switched to ${where}`);
			showQualityToast(`${told}: switched to ${where}`);
			// (Undefined: something else took over meanwhile, another episode or a pick by hand.)
			if ((await changeToFile(other, true)) !== false) return;
			copiesLeft.add(copyId(other));
		}
	}

	const holesSeen = new Map<string, number>();
	function stepOverPictureHole() {
		const v = videoEl;
		const ranges = trackRanges.video ?? v?.buffered;
		if (!v || !ranges || v.paused || v.seeking) return;
		const t = v.currentTime;
		const now = performance.now();
		for (let i = 0; i + 1 < ranges.length; i++) {
			const end = ranges.end(i);
			const next = ranges.start(i + 1);
			if (next - end <= 0.1 || next - end > 3 || next < t) continue;
			const key = end.toFixed(1);
			if (!holesSeen.has(key)) holesSeen.set(key, now);
			if (t > end - 0.4 && now - holesSeen.get(key)! >= 5000) {
				notePlayerEvent(`stepped over a ${(next - end).toFixed(1)} s hole in the picture`);
				v.currentTime = next + 0.05;
				return;
			}
		}
	}

	/**
	 * The next episode playing while the player still thinks it's switching (a Fire TV,
	 * House of Guinness S1E8, 2026-11-26: the bar read "/ 0:00", captions went, and every skip went
	 * to the start). A load that left early (a 4K file sent to a plain 1080p copy, Showbox held back
	 * at 360p for another source) never cleared it, and while it's set the length, the clock the
	 * captions follow and saving the place are all ignored. A new video playing ends the switch.
	 */
	function endStuckSwitch() {
		const v = videoEl;
		if (!switchingEpisode || !v || loadingEpisode || problem || v.paused || v.readyState < 3) return;
		if (!v.currentSrc || v.currentSrc === switchFromSrc) return;
		switchingEpisode = false;
		notePlayerEvent('the episode switch never finished: ended now it plays');
		duration = fullLength();
	}

	function onTimeUpdate() {
		if (videoEl && !videoEl.paused) {
			if (miniWaiting) miniWaiting = false;
			if (buffering && videoEl.readyState >= 3 && !videoEl.seeking) buffering = false;
		}
		endStuckSwitch();
		countPlayed();
		stepOverPictureHole();
		if (videoEl && !videoEl.seeking) lastPosition = videoEl.currentTime;
		if (videoEl && !seeking && !isVideoSeeking && !switchingEpisode) currentTime = videoEl.currentTime;
		// Playing with no length on the bar (its change came while an episode was still switching):
		// taken now, or jumps all go to the start.
		if (videoEl && !(duration > 0) && !videoEl.paused && !loadingEpisode && videoEl.currentTime > 0) lengthNow();
		if (replayMode) return;
		if (liveMode) {
			const edge = hlsInstance?.liveSyncPosition;
			liveBehind = edge ? Math.max(0, edge - currentTime) : 0;
			if (!liveNoted && currentTime > 1) {
				liveNoted = true;
				noteLiveWatching();
				liveVerdict = { channel: liveNow, from: currentTime, told: false };
			}
			if (liveVerdict && !liveVerdict.told && currentTime - liveVerdict.from >= 60) tellChannel(true);
			return;
		}
		if (currentTime >= 60) autosyncEpisode();
		if (storyOver || (duration > 0 && currentTime >= duration - Math.min(120, duration * 0.1))) {
			void autosyncFinished();
			noteCaughtUp();
		}
		if (storyOver) filmFinished();
		prefetchNextEpisode();
		readyLandings();
		autoSkipCheck();
		// "The video couldn't be loaded" while the video plays on: it goes once a few seconds more have played.
		if (loadProblemAt !== null && currentTime > loadProblemAt + 3) {
			if (problem === LOAD_PROBLEM) problem = '';
			loadProblemAt = null;
		}
	}
	const LOAD_PROBLEM = "The video couldn't be loaded. Try again, or pick another source.";
	/** Where the video was when LOAD_PROBLEM showed (null: not showing). */
	let loadProblemAt: number | null = null;

	function overallEpisodeNumber(ep: Episode): number {
		let n = ep.episode;
		for (const s of seasons) {
			if (s < 1 || s >= ep.season) continue;
			n += Math.max(0, ...episodes.filter((e) => e.season === s).map((e) => e.episode));
		}
		return n;
	}

	let skipFindStop: AbortController | null = null;

	/**
	 * Intro, recap and credits: AniSkip's (crowd-sourced, anime only), and what Catalog found
	 * itself by comparing this episode's sound with a neighbour's (src/lib/skipFinder.ts) — that's
	 * timed on this very file, so it wins where both have an answer.
	 */
	async function loadSkipTimes(ep: Episode, length: number) {
		const baseTitle = bareTitle();
		// Any copy, from any source: each is timed on its own (other sources' copies are often
		// other cuts, so another copy's times can't be borrowed).
		const file = activeFile;
		const copy = file ? skipKeyOf(file) : '';
		const key = `${baseTitle}:${ep.season}:${ep.episode}:${copy}`;
		if (key === skipLookupKey) return;
		skipLookupKey = key;
		skipBase = [];
		skipFindStop?.abort();
		const params = new URLSearchParams({
			title: baseTitle,
			year: lastResolveArgs?.year ?? '',
			episode: String(overallEpisodeNumber(ep)),
			duration: String(Math.round(length)),
			season: String(ep.season),
			number: String(ep.episode)
		});
		const [fromAniSkip, found] = await Promise.all([
			fetch(`/api/watch/skip-times?${params}`)
				.then((r) => (r.ok ? (r.json() as Promise<SkipSegment[]>) : []))
				.catch(() => [] as SkipSegment[]),
			copy ? keptSkips(copy) : Promise.resolve(null)
		]);
		if (key !== skipLookupKey) return;
		skipBase = withFound(fromAniSkip, found ?? []);
		// Not looked for yet: compared with a neighbouring episode once this one is playing well.
		// A TV asks the computer instead: it would compete with the TV's own video. The computer
		// can't hear what the TV downloads, though, so for a copy with its sound inside the picture
		// (Bleach on Aniwave) the TV does the light part itself: the computer works out the next
		// episode's intro and credits, and the TV finds that sound in its own downloads.
		// (Also another source's copy kept with an intro and no credits: the first build of this
		// only found credits once the end had downloaded, so many were kept without them.)
		const incomplete = Boolean(found && file?.source && !file.hevc && !found.some((s) => s.type === 'credits'));
		// A copy with its own sound track kept with no credits is compared once more, with more
		// episodes and more of the end (She-Hulk's were kept so before 2026-10-30).
		const againKey = `catalog:creditsAgain:${copy}`;
		let again = false;
		try {
			again = Boolean(found?.length && file && (!file.source || file.hevc) && !found.some((s) => s.type === 'credits') && !localStorage.getItem(againKey));
			if (again) localStorage.setItem(againKey, '1');
		} catch {}
		let tvHears = false;
		// A copy with its own sound track (Showbox, KickAssAnime, 7Movies' HEVC): on a TV the
		// computer compares its sound with the next episode's. Only a copy whose sound comes inside
		// the picture is heard from what this TV downloads.
		const ownTrack = Boolean(hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.url) || file?.source === 'KickAssAnime';
		if (again && file && copy && !isTv()) findSkipsFor(ep, file, key, copy, fromAniSkip, false, found);
		else if ((found === null || incomplete) && file && copy) {
			if (!isTv()) findSkipsFor(ep, file, key, copy, fromAniSkip, false, incomplete ? found : null);
			else if (!file.source || file.hevc || ownTrack) askComputerForSkips(ep, file, key, copy, fromAniSkip);
			else {
				tvHears = true;
				findSkipsFor(ep, file, key, copy, fromAniSkip, true, incomplete ? found : null);
			}
		}
		// A TV that won't look for them itself has no use for the sound kept for it (up to 12 minutes
		// of the start and 7 of the end, decoded: tens of MB on a TV with little memory, kept through
		// the opening of JoJo on a Fire TV, whose intro came from a database, 2026-11-29).
		if (isTv() && !tvHears && file && downloadedFor === skipKeyOf(file)) downloadedSound = null;
	}

	/** The intro and credits found for a copy before (null: not looked for yet). */
	function keptSkips(copy: string): Promise<SkipSegment[] | null> {
		return fetch(`/api/watch/skip-found?key=${encodeURIComponent(copy)}`)
			.then((r) => (r.ok ? r.json() : { segments: null }))
			.then((r) => r.segments as SkipSegment[] | null)
			.catch(() => null);
	}

	async function findSkipsFor(ep: Episode, file: FileOption, key: string, copy: string, fromAniSkip: SkipSegment[], onTv = false, known: SkipSegment[] | null = null) {
		const stop = new AbortController();
		skipFindStop = stop;
		const show = (found: SkipSegment[]) => {
			if (key === skipLookupKey) skipBase = withFound(fromAniSkip, found);
		};
		const found = await findAndKeepSkips({
			episodes,
			season: ep.season,
			episode: ep.episode,
			key: copy,
			quality: file.quality,
			master: streamUrl,
			mainShareKey,
			// The neighbour in the same language (Aniwave's dub copy says English).
			language: hlsInstance?.audioTracks[hlsInstance.audioTrack]?.lang || (file.audio === 'English' ? 'en' : isAnime ? 'ja' : ''),
			// A copy with its sound inside the picture is heard from what the player downloads.
			heard: file.source && downloadedFor === copy ? downloadedSound : null,
			onFound: show,
			referenceFrom: onTv ? (neighbour) => computerFindsSkipsOf(neighbour, neighbour.copy, stop.signal) : undefined,
			known: known?.filter((s): s is Found => s.type !== 'recap'),
			canFetch: () => !videoEl || bufferedAhead() > 30,
			signal: stop.signal
		}).catch(() => null);
		if (found) show(found);
	}

	/**
	 * A TV asks the computer for another episode's intro and credits (/skip-maker, from copies
	 * with separate sound tracks), then waits for them: up to 2 minutes. Null if they never came.
	 */
	async function computerFindsSkipsOf(other: { season: number; episode: number; files: { fid: number; source?: string; shareKey?: string; audio?: string }[] }, copy: string, signal: AbortSignal): Promise<Found[] | null> {
		const file = other.files.find((f) => skipKeyOf(f) === copy);
		if (!file) return null;
		fetch('/api/watch/skip-found/prepare', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title: bareTitle(), year: lastResolveArgs?.year ?? '', season: other.season, episode: other.episode, fid: file.fid, key: copy, lang: file.audio || '' })
		}).catch(() => {});
		for (let tries = 0; tries < 8 && !signal.aborted; tries++) {
			await new Promise((r) => setTimeout(r, 15_000));
			const found = await keptSkips(copy);
			// (Only an intro and credits are ever kept from comparing.)
			if (found !== null) return found.filter((s): s is Found => s.type !== 'recap');
		}
		return null;
	}

	/** A TV asks the computer to find them (/skip-maker), then looks again while it works. */
	function askComputerForSkips(ep: Episode, file: FileOption, key: string, copy: string, fromAniSkip: SkipSegment[]) {
		const baseTitle = bareTitle();
		const lang = hlsAudioTracks.find((t) => t.id === hlsActiveAudio)?.lang || file.audio || '';
		fetch('/api/watch/skip-found/prepare', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title: baseTitle, year: lastResolveArgs?.year ?? '', season: ep.season, episode: ep.episode, fid: file.fid, key: copy, lang })
		}).catch(() => {});
		// Check often enough that a first watch gets its intro/credits soon after the
		// computer finishes (it takes ~30–60 s: up to three comparisons), instead of only at
		// 30 s and 75 s.
		let tries = 0;
		const timer = setInterval(async () => {
			if (++tries > 18 || key !== skipLookupKey) return clearInterval(timer);
			const found = await keptSkips(copy);
			if (key !== skipLookupKey) return clearInterval(timer);
			if (found !== null) {
				clearInterval(timer);
				if (found.length) skipBase = withFound(fromAniSkip, found);
			}
		}, 10_000);
	}

	/*
	 * What the player downloads of a copy with its sound inside the picture (7Movies' H.264 copy,
	 * Movy, Aniwave), heard for finding its intro and credits (src/lib/downloadedSound.ts). Kept
	 * per copy, so a fresh link partway through doesn't throw away what was heard.
	 */
	let downloadedSound: DownloadedSound | null = null;
	let downloadedFor = '';

	function hearDownloadsOf(file: FileOption | null) {
		const copy = file?.source ? skipKeyOf(file) : '';
		if (copy === downloadedFor) return;
		downloadedFor = copy;
		downloadedSound = copy ? new DownloadedSound(() => videoEl?.duration ?? NaN) : null;
	}

	function handleBeforeUnload() {
		saveProgressBeacon();
	}

	beforeNavigate(() => {
		// Only when the player itself is left (kept hidden, every other page's navigation passes by).
		if (away) return;
		fetch('/api/watch/stream', { method: 'DELETE', keepalive: true }).catch(() => {});
		if (showType === 'tv' && storyOver) {
			void autosyncFinished();
			noteCaughtUp();
		}
		if (tvMode) saveProgressLeaving();
		else saveProgressSync();
		offerRatingOnLeaving();
	});

	/* --------------------------------------------------------------- watched episodes */

	async function fetchWatchedEpisodes() {
		if (showType !== 'tv' || !videoTitle) return;
		const baseTitle = bareTitle();
		const map = new Map<string, number>();
		try {
			const resp = await fetch(`/api/watch/progress?title=${encodeURIComponent(baseTitle)}&type=tv&episodes=1`);
			if (resp.ok) {
				const data = await resp.json() as { season: number; episode: number; pct: number }[];
				for (const row of data) map.set(`${row.season}-${row.episode}`, row.pct);
			}
		} catch {}
		// Fill in episodes before the library entry's tracked position
		if (libLastSeason > 0 && libLastEpisode > 0) {
			for (const ep of episodes) {
				const key = `${ep.season}-${ep.episode}`;
				if (map.has(key)) continue;
				if (isAfter({ season: libLastSeason, episode: libLastEpisode }, ep)) {
					map.set(key, 1.0);
				}
			}
		}
		watchedEpisodeMap = map;
	}

	/* --------------------------------------------------------------- episode list menu */

	let epMenu = $state<{ x: number; y: number; ep: Episode } | null>(null);

	/** Feedback written in the player goes straight to the owner's Problem reports, with what was playing. */
	function openFeedback() {
		showSettings = showCaptions = showFilePicker = false;
		feedbackStatus = '';
		feedbackError = false;
		feedbackOpen = true;
		tick().then(() => feedbackBox?.focus());
	}
	function closeFeedback() {
		feedbackOpen = false;
		feedbackStatus = '';
		feedbackError = false;
	}
	async function sendFeedback() {
		const message = feedbackText.trim().slice(0, 1000);
		if (!message || feedbackSending) return;
		feedbackSending = true;
		feedbackStatus = '';
		feedbackError = false;
		try {
			const res = await fetch('/api/online/report', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					explicit: true,
					kind: 'feedback',
					title: message.replace(/\s+/g, ' ').slice(0, 160),
					details: {
						message,
						page: '/watch',
						video: videoTitle || startParams.get('title') || '',
						...playerReportMedia(),
						mode: liveMode ? 'live' : replayMode ? 'replay' : downloadMode ? 'download' : 'video',
						source: activeFile?.source ?? '',
						copy: activeFile?.name ?? '',
						position: Math.round(currentTime),
						duration: Math.round(duration || 0)
					}
				})
			});
			const data = await res.json().catch(() => null);
			if (res.ok && data?.ok) {
				feedbackStatus = 'Report sent.';
				feedbackText = '';
			} else {
				feedbackStatus = data?.error || "Couldn't send the report right now.";
				feedbackError = true;
			}
		} catch {
			feedbackStatus = "Couldn't send the report right now.";
			feedbackError = true;
		} finally {
			feedbackSending = false;
		}
	}

	/** Escape, or the remote's Back, with a menu open: that menu closes, and the episode stays (true). */
	function closeOpenMenu(): boolean {
		if (feedbackOpen) closeFeedback();
		else if (epMenu || filmMenu || captionMenu) epMenu = filmMenu = captionMenu = null;
		else if (showDownloadMenu) showDownloadMenu = false;
		else if (showSettings || showCaptions || showFilePicker) {
			showSettings = showCaptions = showFilePicker = false;
		} else if (castOpen) castOpen = false;
		else return false;
		// The highlight was on something in the menu: back onto the player's buttons.
		if (!tvMode && !padActive()) return true;
		tick().then(() => {
			const lost = !document.activeElement || document.activeElement === document.body;
			if (lost) document.querySelector<HTMLElement>('.ctrl-row .ctrl-btn')?.focus({ preventScroll: true });
		});
		return true;
	}

	/** Right-click on the captions: the lines showing at that moment, to copy. */
	let captionMenu = $state<{ x: number; y: number; text: string } | null>(null);
	function openCaptionMenu(e: MouseEvent) {
		e.preventDefault();
		const text = plainSubText([activeSubs.top, activeSubs.bottom].filter(Boolean).join('\n')).trim();
		if (!text) return;
		captionMenu = { x: Math.min(e.clientX, window.innerWidth - 180), y: Math.min(e.clientY, window.innerHeight - 60), text };
	}
	async function copyCaption() {
		const text = captionMenu?.text ?? '';
		captionMenu = null;
		if (await copyText(text)) showQualityToast('Caption copied');
	}
	const infoCopier = new Copier();

	function openEpMenu(e: MouseEvent, ep: Episode) {
		e.preventDefault();
		epMenu = { x: Math.min(e.clientX, window.innerWidth - 230), y: Math.min(e.clientY, window.innerHeight - 200), ep };
	}

	/** What a greyed-out episode says: when it airs, or that no source has it. */
	function notAvailableText(ep: Episode): string {
		// Not aired yet, by the same rule the server lists episodes by (hasAired: from 06:00 UTC the
		// day after its US air date), so an episode airing tonight says when.
		if (ep.airDate && Date.now() < Date.parse(`${ep.airDate}T00:00:00Z`) + 30 * 60 * 60 * 1000) {
			return airsText(ep.airDate);
		}
		return 'Not available yet';
	}

	/** Ticks episodes on or off by hand. Shown straight away, saved behind. */
	async function markEps(list: Episode[], watched: boolean) {
		epMenu = null;
		if (!videoTitle || list.length === 0) return;
		// The furthest one ticked, and the one to go on with after it.
		const furthest = watched ? list.filter((ep) => ep.season > 0).reduce<Episode | null>((best, ep) => (best && isAfter(best, ep) ? best : ep), null) : null;
		const next = nextEpisode(furthest);
		const before = watchedEpisodeMap;
		const map = new Map(before);
		for (const ep of list) map.set(`${ep.season}-${ep.episode}`, watched ? 1 : 0);
		watchedEpisodeMap = map;
		const kept = await fetch('/api/watch/progress', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				title: bareTitle(),
				...progressIdentity(),
				episodes: list.map((ep) => ({ season: ep.season, episode: ep.episode })),
				next: next && { season: next.season, episode: next.episode },
				watched
			})
		}).catch(() => null);
		if (!kept?.ok) {
			watchedEpisodeMap = before;
			showQualityToast("That didn't work. Try again.");
			return;
		}
		if (!watched) return;
		// The library's "reached" moves up to the furthest one ticked (as Autosync does when
		// playing), and if nothing after it can be played the show is caught up.
		if (!furthest) return;
		noteCaughtUp(furthest);
		const ahead = isAfter(furthest, { season: libLastSeason, episode: libLastEpisode });
		if (libraryEntryId && ahead) {
			libLastSeason = furthest.season;
			libLastEpisode = furthest.episode;
			void tellLibrary({ action: 'update_progress', season: furthest.season, episode: furthest.episode });
		}
	}

	/** This one and every episode before it, earlier seasons included. (A special: the specials before it. They come last in the list, and one used to tick the whole show.) */
	function upTo(ep: Episode): Episode[] {
		const at = episodes.findIndex((one) => one.season === ep.season && one.episode === ep.episode);
		return episodes.slice(0, at + 1).filter((one) => (one.season === 0) === (ep.season === 0));
	}

	/** The next episode that can be played. The show's last episode doesn't run on into its specials. */
	function nextEpisode(current = activeEpisode): Episode | null {
		if (!current) return null;
		const idx = episodes.findIndex(ep => ep.season === current.season && ep.episode === current.episode);
		if (idx < 0) return null;
		const next = episodes.slice(idx + 1).find(playable) ?? null;
		if (next && next.season === 0 && current.season !== 0) return null;
		return next;
	}

	/** The playable episode before this one (specials aside, unless this is one). */
	function previousEpisode(): Episode | null {
		if (!activeEpisode) return null;
		const current = activeEpisode;
		const idx = episodes.findIndex(ep => ep.season === current.season && ep.episode === current.episode);
		if (idx <= 0) return null;
		const before = episodes.slice(0, idx).reverse().find(playable) ?? null;
		if (before && before.season === 0 && current.season !== 0) return null;
		return before;
	}

	async function addToLibraryQuick() {
		if (addingToLibrary || libraryEntryId) return;
		addingToLibrary = true;
		// (Adding a movie here marks it completed for this viewing.)
		await (showType === 'movie' ? markManually() : addPlaying());
		addingToLibrary = false;
		if (!libraryEntryId) showQualityToast("Couldn't add it. Try again.");
	}

	/** What's playing, into the library: a show as Watching at this episode, a film as Completed. Whether it was there `already`; null when it couldn't be added. */
	async function addPlaying(): Promise<{ already: boolean } | null> {
		const { season, episode } = activeEpisode?.season ? activeEpisode : {};
		const added = await fetch('/api/watch/add-to-library', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ title: bareTitle(), type: showType, ...progressIdentity(), season, episode })
		})
			.then((response) => (response.ok ? response.json() : null))
			.catch(() => null);
		if (!added?.id) return null;
		libraryEntryId = added.id;
		libraryEntryStatus = added.status;
		libLastSeason = added.lastSeason ?? 0;
		libLastEpisode = added.lastEpisode ?? 0;
		return added;
	}

	async function markCompletedByHand() {
		await markManually();
		if (libraryEntryStatus !== 'completed') showQualityToast("That didn't work. Try again.");
	}

	async function markEntryWatched(fromPlayback = false) {
		if (!libraryEntryId) return;
		try {
			if (!(await tellLibrary({ action: 'complete', fromPlayback }))) return;
			libraryEntryStatus = 'completed';
			// Done with it: out of Continue Watching too (owner, 2026-10-30: "if i finish a series and
			// mark it as completed it should leave continue watching"). Its place here isn't saved
			// again, which would bring it back; another episode played does.
			const baseTitle = bareTitle();
			markedDone = progressKey();
			await fetch(`/api/watch/progress?${new URLSearchParams({ title: baseTitle, type: showType, hide: '1' })}`, { method: 'DELETE' });
		} catch {}
	}
	/** The video marked completed here (`progressKey`): its place is no longer saved. */
	let markedDone = '';
	const progressKey = () =>
		`${bareTitle()}|${showType === 'tv' ? (activeEpisode?.season ?? 0) : 0}|${showType === 'tv' ? (activeEpisode?.episode ?? 0) : 0}`;

	function toggleAutoplay() {
		autoplayNext = playerPrefs.autoplay = !autoplayNext;
	}

	/**
	 * Auto-skip: intros, recaps and end credits are skipped without pressing anything. Closing
	 * credits (closingCredits) go straight to the next episode — the ending song, and any preview
	 * or skit after it; other credits are skipped past to the scene that follows them. Each is
	 * skipped once per episode, so going back into an intro on purpose lets it play. Only
	 * shows with known intro times (anime) have anything to skip.
	 */
	let autoSkip = $state(playerPrefs.autoSkip);
	const autoSkipped = new Set<string>();

	/**
	 * Whether the story carries on during an intro or ending: a database says so (`mixed`), or the
	 * subtitles have people talking in it (three lines or more, not counting the song's words, signs
	 * or sounds in brackets). Re:Zero S2E16's ending song plays over the episode's last scene, and
	 * auto-skip jumped straight to the next episode. Such a part is never skipped by itself, and the
	 * TV doesn't start the next episode partway into it.
	 */
	function storyDuring(seg: SkipSegment): boolean {
		return storyDuringCues(subtitleCues, seg, subTimeAt);
	}

	function toggleAutoSkip() {
		autoSkip = playerPrefs.autoSkip = !autoSkip;
	}

	function autoSkipCheck() {
		if (!autoSkip || !videoEl || videoEl.paused || seeking || isVideoSeeking || switchingEpisode || loadingEpisode) return;
		// Watching along with someone: their player skips, and the room brings this one with it. A skip
		// here was put back by the room a few seconds later, into a part already thrown away, and the
		// video stopped to load (a Fire TV, CSI: NY, reports 80 and 82, 2026-12-04/05).
		if (together.code && together.following) return;
		const seg = skipSegments.find(
			(s) => currentTime >= s.start && currentTime < s.end - 1
		);
		if (!seg) return;
		const key = `${skipLookupKey}|${seg.type}|${seg.start}`;
		if (autoSkipped.has(key)) return;
		autoSkipped.add(key);
		// Story over the song: watched, not skipped (the Skip button is still there).
		if (storyDuring(seg)) return;
		const next = nextEpisode();
		if (closingHere(seg) && next && playable(next)) {
			// (The sleep timer stops here: the credits play out, and it pauses at the end.)
			if (sleepTimer.atEnd) return;
			showQualityToast('Skipped the credits');
			playEpisode(next);
			return;
		}
		showQualityToast(seg.type === 'intro' ? 'Skipped the intro' : seg.type === 'recap' ? 'Skipped the recap' : 'Skipped the credits');
		skipSegment(seg);
	}

	/* ------------------------------------------------------------ the sleep timer (sleepTimer.svelte.ts) */

	function goToSleep() {
		slept = true;
		holdVideo(true);
		showControls = true;
		notePlayerEvent('paused by the sleep timer');
	}
	onMount(() => (sportsMode ? undefined : sleepingPlayer(goToSleep)));
	$effect(() => {
		if (playing) slept = false;
	});
	$effect(() => {
		if (inCompany()) untrack(() => setSleep(0));
	});

	/*
	 * Autosync keeps the library up to date as you watch a show:
	 *   - a minute into an episode, a show not in the library is added as watching, and the
	 *     entry's episode reached moves forward to this one (never back);
	 *   - finishing the show's last episode (no later one listed, not even one still to air)
	 *     marks it completed.
	 */
	let autosync = $state(playerPrefs.autosync);
	let autosyncedKey = '';
	let autosyncedEnd = '';

	function toggleAutosync() {
		autosync = playerPrefs.autosync = !autosync;
		if (autosync && currentTime >= 60) autosyncEpisode();
	}

	async function autosyncEpisode() {
		const ep = activeEpisode;
		if (!autosync || !ep || ep.season < 1 || showType !== 'tv') return;
		const key = `${videoTitle}:${ep.season}-${ep.episode}`;
		if (key === autosyncedKey) return;
		autosyncedKey = key;
		if (!libraryEntryId && !(await addPlaying())?.already) return;
		// A finished show with no episode noted (added by hand before episodes were kept: Chernobyl,
		// Completed since September) was seen to the end: any episode of it is a rewatch. Taken as a
		// newer episode, E1 set it Watching, and finishing E5 counted no rewatch (2026-10-28).
		const endUnknown = !libLastSeason && (libraryEntryStatus === 'completed' || libraryEntryStatus === 'caught_up');
		const ahead = !endUnknown && isAfter(ep, { season: libLastSeason, episode: libLastEpisode });
		// A show you'd watched, started again from earlier on: Rewatching. One you'd seen all of so
		// far, with a newer episode playing: Watching again.
		const status = !ahead && libraryEntryStatus === 'completed' ? 'rewatching' : ahead && (libraryEntryStatus === 'completed' || libraryEntryStatus === 'caught_up') ? 'watching' : '';
		if (status) {
			libraryEntryStatus = status;
			void tellLibrary({ action: 'status', status });
		}
		if (!ahead) return;
		libLastSeason = ep.season;
		libLastEpisode = ep.episode;
		await tellLibrary({ action: 'update_progress', season: ep.season, episode: ep.episode });
	}

	/** Near the end of the show's very last episode: completed. */
	async function autosyncFinished() {
		const ep = activeEpisode;
		// A film in the Specials tab ("Memory Snow · Movie"): the film itself is marked completed.
		if (autosync && ep && ep.season === 0 && showType === 'tv' && / · Movie$/.test(ep.name ?? '')) {
			const key = `${videoTitle}:film-${ep.episode}`;
			const ref = ep.files.find((f) => f.source === 'Aniwave')?.shareKey;
			if (key === autosyncedEnd || !ref) return;
			autosyncedEnd = key;
			fetch('/api/watch/finish-film', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ title: bareTitle(), year: lastResolveArgs?.year ?? '', ref })
			}).catch(() => {});
			return;
		}
		if (!autosync || !ep || ep.season < 1 || showType !== 'tv' || libraryEntryStatus === 'completed' || libraryEntryStatus === 'caught_up') return;
		const key = `${videoTitle}:${ep.season}-${ep.episode}`;
		if (key === autosyncedEnd) return;
		// The last episode out (one still to come but not out yet counts too: Caught up then).
		const later = episodes.some((e) => (e.season > ep.season || (e.season === ep.season && e.episode > ep.episode)) && e.available !== false);
		if (later) return;
		autosyncedEnd = key;
		await autosyncEpisode();
		await markShowFinished();
	}

	/** The end of the last episode out: Completed, or Caught up while the show is still going. */
	async function markShowFinished() {
		if (libraryEntryId) libraryEntryStatus = (await tellLibrary({ action: 'finished_show' }))?.status ?? libraryEntryStatus;
	}

	/**
	 * Near the end of an episode with nothing after it to play (the newest one out, or the show's
	 * last): caught up. The show leaves Continue Watching and comes back marked new when a later
	 * episode can be played (src/lib/server/newEpisodes.ts). Not while the list is short of
	 * Showbox's files, when "nothing after it" may not be so.
	 */
	let caughtUpKey = '';
	function noteCaughtUp(ep: Episode | null = activeEpisode) {
		if (!ep || ep.season < 1 || showType !== 'tv' || !episodeListWhole) return;
		const key = `${videoTitle}:${ep.season}-${ep.episode}`;
		if (key === caughtUpKey) return;
		const idx = episodes.findIndex((e) => e.season === ep.season && e.episode === ep.episode);
		if (idx < 0 || episodes.slice(idx + 1).some((e) => e.season > 0 && playable(e))) return;
		caughtUpKey = key;
		const title = bareTitle();
		fetch('/api/watch/caught-up', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			keepalive: true,
			body: JSON.stringify({ title, year: lastResolveArgs?.title === title ? lastResolveArgs.year : '', season: ep.season, episode: ep.episode })
		}).catch(() => {});
	}
	/** False while Showbox's files are missing from the episode list (Febbox refused just then). */
	let episodeListWhole = $state(true);

	async function refreshEpisodeSources(args: NonNullable<typeof lastResolveArgs>, pending: string[], tries = 0) {
		// Short wait first: the player's provisional list is answered from Showbox's folder while the
		// full list (other sources) is still being combined; asking again with resume_finish=1 picks
		// up that same combine as it finishes instead of starting a second lookup. A slow source
		// (Animegg's pages take half a minute) gets a few later tries too.
		await new Promise((resolve) => setTimeout(resolve, [1200, 3000, 5000, 8000, 10_000, 12_000][Math.min(tries, 5)]));
		if (lastResolveArgs !== args) return;
		const params = new URLSearchParams({ title: args.title, nostream: '1', resume_finish: '1' });
		if (args.type) params.set('type', args.type);
		if (args.year) params.set('year', args.year);
		if (args.tmdb) params.set('tmdb', args.tmdb);
		const data = await fetch(`/api/watch/resolve?${params}`, { signal: AbortSignal.timeout(60_000) })
			.then((r) => r.ok ? r.json() : null).catch(() => null);
		if (lastResolveArgs !== args) return;
		if (data?.episodes?.episodes && (!resolvedTmdbId || !data.tmdbId || data.tmdbId === resolvedTmdbId)) {
			seasons = mergeLateEpisodes(episodes, data.episodes.episodes as Episode[], pending);
			const stillPending: string[] = data.episodes.pendingSources ?? [];
			pending = pending.filter((source) => stillPending.includes(source));
			episodeListWhole = !data.showboxBusy && !data.episodes.partial;
		}
		pendingEpisodeSources = tries < 5 ? pending : [];
		if (pendingEpisodeSources.length) void refreshEpisodeSources(args, pendingEpisodeSources, tries + 1);
	}

	async function finishResumeSources(args: NonNullable<typeof lastResolveArgs>, params: URLSearchParams) {
		const query = new URLSearchParams(params);
		query.delete('resume_fast');
		query.delete('warm');
		query.set('resume_finish', '1');
		const data = await fetch(`/api/watch/resolve?${query}`, { signal: AbortSignal.timeout(60_000) })
			.then(r => r.ok ? r.json() : null).catch(() => null);
		if (lastResolveArgs !== args) return false;
		if (!data?.episodes?.episodes || data.shareKey !== mainShareKey || (data.tmdbId && resolvedTmdbId && data.tmdbId !== resolvedTmdbId)) {
			pendingEpisodeSources = [];
			return false;
		}
		const active = activeEpisode;
		const matches = (ep: Episode) => active?.season === ep.season && active.episode === ep.episode;
		const same = (data.episodes.episodes as Episode[]).find(matches);
		if (active && (!same || (same.shareKey || mainShareKey) !== shareKey)) {
			pendingEpisodeSources = [];
			return false;
		}
		episodes = (data.episodes.episodes as Episode[]).map(ep => active && ep === same ? Object.assign(active, ep) : ep);
		seasons = data.episodes.seasons;
		episodeListWhole = !data.showboxBusy && !data.episodes.partial;
		pendingEpisodeSources = data.episodes.pendingSources ?? [];
		if (pendingEpisodeSources.length) void refreshEpisodeSources(args, pendingEpisodeSources);
		return true;
	}

	/**
	 * A film started on Showbox's copy while the other sources (7Movies, Movy, the free sites) were
	 * still being listed: asks for that list once (`resume_finish=1`) and adds the copies that came
	 * in late to Sources, without disturbing the one playing. Their sharpness is measured after.
	 */
	async function finishMovieSources(args: NonNullable<typeof lastResolveArgs>): Promise<void> {
		const query = new URLSearchParams({ title: args.title, nostream: '1', resume_finish: '1' });
		if (args.type) query.set('type', args.type);
		if (args.year) query.set('year', args.year);
		if (args.tmdb) query.set('tmdb', args.tmdb);
		const answer = fetch(`/api/watch/resolve?${query}`, { signal: AbortSignal.timeout(60_000) })
			.then((r) => (r.ok ? r.json() : null)).catch(() => null);
		// (The copy just picked gets its stream first: the late list only adds to Sources.)
		for (let i = 0; i < 400 && lastResolveArgs === args && !streamUrl && !problem; i++) await new Promise((r) => setTimeout(r, 25));
		const data = await answer;
		if (lastResolveArgs !== args || showType !== 'movie' || !streamUrl || !Array.isArray(data?.files)) return;
		const here = new Set(movieFiles.map(copyId));
		const added = (data.files as FileOption[]).filter((f) => !here.has(copyId(f)));
		if (added.length) {
			movieFiles = [...movieFiles, ...added];
			const atSwitch = episodeSwitch;
			void (async () => {
				if (!(await playbackUnderway(args, atSwitch))) return;
				await measureCopies(added, 12, data.shareKey ?? shareKey);
				await upgradeWhenMeasured(args, atSwitch);
			})();
		}
		if (data.sharpness) {
			for (const [key, sample] of Object.entries(data.sharpness as Record<string, CopySharpness>)) {
				const prior = copySharp[key];
				if (!prior || (prior.from === 'opening' && sample.from !== 'opening')) copySharp[key] = sample;
			}
		}
		inCinemas = inCinemas || data.inCinemas === true;
	}

	/**
	 * A film watched to the end (the last twentieth, or into the credits) is marked completed,
	 * as a show is when its last episode ends: in the library, or added to it as completed if it
	 * isn't there yet (someone else's profile on the TV: their own list). Only with Autosync on,
	 * and only when most of it (70%) has actually played, so skipping to the end doesn't count.
	 */
	let filmMarked = '';
	/** The marking under way (adding it to the library takes a moment), for offerRatingOnLeaving. */
	let filmMarking: Promise<void> | null = null;
	// A manual completion during playback and the automatic credits check count only once.
	function markManually() {
		if (showType !== 'movie') return markEntryWatched();
		if (filmMarked === videoTitle) return filmMarking;
		filmMarked = videoTitle;
		filmMarking = markFilmFinished(false).finally(() => {
			if (libraryEntryStatus !== 'completed') filmMarked = '';
		});
		return filmMarking;
	}

	function filmFinished(): Promise<void> {
		if (showType === 'movie' && duration > 600 && currentTime >= duration * 0.95) finishedDownload();
		if (!autosync || showType !== 'movie' || duration < 600) return Promise.resolve();
		if (filmMarked === videoTitle) return filmMarking ?? Promise.resolve();
		if (playedSeconds < duration * 0.7) return Promise.resolve();
		const film = (filmMarked = videoTitle);
		filmMarking = markFilmFinished(true).then(() => {
			if (libraryEntryStatus === 'completed') return;
			// Catalog didn't answer: tried again in a moment, unless it turns out it got there after all.
			setTimeout(async () => {
				if (videoTitle !== film) return;
				await addPlaying();
				if (libraryEntryStatus !== 'completed') filmMarked = '';
			}, 15_000);
		});
		return filmMarking;
	}

	async function markFilmFinished(fromPlayback: boolean) {
		// One completion request lets the library save the status, count and date together. (One added just now is Completed.)
		if (libraryEntryId || (await addPlaying())?.already) await markEntryWatched(fromPlayback);
	}

	/* --------------------------------------------------------------- febbox subtitles */

	let subsKey = '';
	let subsInFlight = false;
	/** Whether the last lookup was for the English dub. */
	let subsForDub = false;
	/** The subtitles showing went on by themselves (not picked), so a change to the dub can take them off. */
	let subsAuto = false;
	/** Every subtitle file listed, not just the first five of each language. */
	let allSubsShown = $state(false);

	/*
	 * Captions turned off for a show stay off for it on this device: they don't come back on
	 * by themselves for the next episode (anime on the TV turns them on otherwise).
	 */
	const captionsOffKey = () => `catalog:captionsOff:${(lastResolveArgs?.title ?? '').toLowerCase()}`;
	function captionsOffForShow(): boolean {
		try {
			const wanted = playerPrefs.captions;
			return wanted === 'auto' ? localStorage.getItem(captionsOffKey()) === '1' : wanted === 'off';
		} catch {
			return false;
		}
	}
	/** Whether everything starts with captions, whatever its language: on a TV, and with "Always on". */
	const captionsForAll = () => tvMode || playerPrefs.captions === 'on';
	function keepCaptionsOff(off: boolean) {
		try {
			if (off) localStorage.setItem(captionsOffKey(), '1');
			else localStorage.removeItem(captionsOffKey());
		} catch {}
	}

	/*
	 * The subtitles last put on for a show (picked, or switched to because they fit), by name and
	 * language: each of its episodes starts with the same kind, however it's opened (the next
	 * button, Continue Watching, the episode list on a fresh page).
	 */
	type KeptSubs = { fileName: string; language: string };
	const showSubsKey = () => `catalog:showSubs:${(lastResolveArgs?.title ?? '').toLowerCase()}`;
	/**
	 * The show's subtitles as the library keeps them (/api/watch/show-subs): asked once per show.
	 * The browser's copy alone was lost with local storage, and a TV or phone never had it, so a
	 * show started again on a file timed for another release (2026-11-15).
	 */
	let librarySubs: { key: string; value: KeptSubs | null } | null = null;
	async function askLibrarySubs(): Promise<void> {
		const key = showSubsKey();
		const title = lastResolveArgs?.title ?? '';
		if (showType !== 'tv' || !title || librarySubs?.key === key) return;
		const value = await fetch(`/api/watch/show-subs?title=${encodeURIComponent(title)}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		librarySubs = { key, value: value?.fileName ? (value as KeptSubs) : null };
	}
	function keptShowSubs(): KeptSubs | null {
		// The library's first: it's the same on every screen. (Kept by the site's own words for the language until 2026-12-23.)
		const plainly = (kept: KeptSubs) => ({ fileName: kept.fileName, language: languageOf(kept) });
		if (librarySubs?.key === showSubsKey() && librarySubs.value) return plainly(librarySubs.value);
		try {
			const kept = JSON.parse(localStorage.getItem(showSubsKey()) ?? 'null');
			return kept?.fileName ? plainly(kept) : null;
		} catch {
			return null;
		}
	}
	/**
	 * Subtitles that came back with a saved place are the show's from then on, so its next episode opens with them on
	 * however it's opened: once the list says what language they are. (They were all kept as English, 2026-12-23.)
	 */
	function keepRestoredSubs() {
		const sub = !activeSubLanguage && subtitlesOn && febboxSubs.find((s) => s.url === activeSubUrl);
		if (!sub) return;
		activeSubLanguage = sub.language;
		if (!keptShowSubs()) keepShowSubs(sub);
	}
	function keepShowSubs(sub: SubOption) {
		if (showType !== 'tv' || !sub.fileName || sub.source === 'Generated') return;
		const kept = { fileName: sub.fileName, language: sub.language };
		librarySubs = { key: showSubsKey(), value: kept };
		try {
			localStorage.setItem(showSubsKey(), JSON.stringify(kept));
		} catch {}
		const title = lastResolveArgs?.title ?? '';
		if (title)
			void fetch('/api/watch/show-subs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, ...kept }) }).catch(() => {});
	}

	/** A subtitle file's release, like "bluray|reward" (empty when its name doesn't say). */
	function releaseOf(fileName: string): string {
		const name = fileName.replace(/\.(srt|vtt|ass|ssa|sub)$/i, '');
		const group = name.match(/-([A-Za-z0-9]+)(?:[-.](?:HI|SDH|CC))?$/)?.[1]?.toLowerCase() ?? '';
		const kind = name.match(/blu-?ray|web-?dl|webrip|hdtv|bdrip|dvdrip/i)?.[0].toLowerCase().replace('-', '') ?? '';
		return group ? `${kind}|${group}` : '';
	}

	/**
	 * The release group of the copy playing ("hone", "flux", "megusta"), from its file name; empty
	 * when the name doesn't say. A show's episodes on Showbox often come from different groups.
	 */
	function copyGroup(): string {
		const name = (activeFile?.name ?? '').replace(/\[[^\]]*\]/g, '').replace(/(\.\d+)?\.(mkv|mp4|avi|m4v|ts)$/i, '');
		const group = name.match(/-([A-Za-z0-9]+)\s*$/)?.[1]?.toLowerCase() ?? '';
		// "…WEB-DL.mkv" has no group, only the kind of copy.
		return /^(dl|rip|hd|hi|sdh|cc)$/.test(group) ? '' : group;
	}

	/** A subtitle file named with the playing copy's release group (made for that very copy). */
	function namedForCopy(fileName: string): boolean {
		const group = copyGroup();
		return Boolean(group) && fileName.toLowerCase().split(/[^a-z0-9]+/).includes(group);
	}

	/**
	 * A Showbox file's English audio track is only known once the video has loaded, after the
	 * subtitles were looked up: on a switch to or from the dub they're looked up again, and ones
	 * that went on by themselves for Japanese audio come off.
	 */
	function recheckSubsForAudio() {
		if (!videoTitle || hearingDub() === subsForDub) return;
		// (Where everything starts with captions they're picked again for the new audio instead.)
		if (subsAuto && (hearingDub() || captionsForAll())) {
			subtitlesOn = false;
			subsAuto = false;
		}
		fetchSubtitles();
	}

	/**
	 * The English dub or not: another source says (Aniwave), otherwise the audio track playing
	 * does — but only for anime. An English film's English audio isn't a dub: taking it for one
	 * left Madagascar 2's subtitles off when it was resumed (only captions come back over a dub).
	 */
	function hearingDub(): boolean {
		if (activeFile?.audio) return isDub(activeFile);
		if (!isAnime) return false;
		// Before a Showbox video has loaded its audio tracks: the language it will start in.
		const heard = heardAudio();
		return heard ? heard === 'English' : Boolean(activeFile && !activeFile.source && soundOf(activeFile) === 'English');
	}

	async function fetchSubtitles(autoMatch?: { fileName: string; language: string; delay: number }) {
		if (sportsMode) return;
		if (!videoTitle) return;
		// What the library remembers for this show, before choosing (a quick local ask, once a show).
		await askLibrarySubs();
		const baseTitle = bareTitle();
		const ep = showType === 'tv' ? activeEpisode : null;
		const dub = hearingDub();
		const dubCaptions = isAnime && dub;
		subsForDub = dub;
		const share = activeFile?.source ? shareOf(activeFile) : '';
		// The copy+track (and replay version) are part of the key: generated captions belong to one.
		const captionPart = `${captionCopyKey()}|${captionAudioKey()}|${captionTargetCode()}`;
		const key = `${baseTitle}:${showType}:${ep?.season ?? 0}:${ep?.episode ?? 0}:${dub ? 'dub' : ''}:${share}:${captionPart}`;
		// Two overlapping lookups used to race, and a throttled empty answer could wipe a good list.
		if (key === subsKey && !autoMatch && (subsInFlight || febboxSubs.length > 0)) return;
		subsKey = key;
		subsInFlight = true;
		loadingSubs = true;
		let list: SubOption[] = [];
		try {
			const params = new URLSearchParams({ title: baseTitle, type: showType });
			if (ep) {
				params.set('season', String(ep.season));
				params.set('episode', String(ep.episode));
			}
			if (lastResolveArgs?.year) params.set('year', lastResolveArgs.year);
			const subtitlesTmdb = lastResolveArgs?.tmdb || (resolvedTmdbId ? String(resolvedTmdbId) : '');
			if (subtitlesTmdb) params.set('tmdb', subtitlesTmdb);
			if (dub) params.set('audio', 'dub');
			if (share) params.set('share', share);
			const capCopy = captionCopyKey();
			if (capCopy) params.set('captionCopy', capCopy);
			const capAudio = captionAudioKey();
			if (capAudio) params.set('captionAudio', capAudio);
			params.set('captionLanguage', captionTargetCode());
			// Which Aniwave episode this is, so other sources line up even when Showbox numbers
			// the seasons its own way.
			const aniwaveRef = activeFile?.source === 'Aniwave' ? share : ep?.files.find((f) => f.source === 'Aniwave')?.shareKey;
			if (aniwaveRef) params.set('ref', aniwaveRef);
			const resp = await fetch(`/api/watch/subtitles?${params}`);
			if (resp.ok) list = await resp.json();
		} catch {}
		if (key !== subsKey) return;
		subsInFlight = false;
		febboxSubs = byCut(list.map((s) => ({
			...s,
			language: languageOf(s),
			fileName: s.fileName || s.language,
			...(s.source === 'Generated' ? { captionKey: captionPart } : {})
		})), duration);
		loadingSubs = false;
		keepRestoredSubs();

		// (Carried over from the episode before, or saved with its place: not over subtitles in the
		// picture, like every other way subtitles go on by themselves.)
		if (autoMatch && febboxSubs.length > 0 && !activeFile?.burnedIn) {
			const stripEp = (n: string) => n.replace(/\.?S\d+\.?E\d+\.?/i, '.').replace(/\.?E\d+\.?/i, '.');
			const prevPattern = stripEp(autoMatch.fileName);
			// A file named for another episode is never the right pick, even in the right language.
			const otherEpisode = (n: string) => {
				const m = n.match(/S(\d{1,2})[ .]?E(\d{1,3})/i);
				return Boolean(ep && m && (+m[1] !== ep.season || +m[2] !== ep.episode));
			};
			// Only the same language: a release's files are often named alike in every language
			// (She-Hulk E5's "…h264-KOGi.srt" was German as well as English, and the German went on).
			// (English ones over the English dub only when they were made for it; on Japanese audio,
			// captions made for the English dub ("English CC") aren't a fit and aren't picked.)
			const thisEpisode = febboxSubs.filter((s) => !s.check && !otherEpisode(s.fileName) &&
				(s.language !== 'English' || (dubCaptions ? s.dubTrack || s.default : !s.dubTrack)));
			const candidates = thisEpisode.filter((s) => !autoMatch.language || s.language === autoMatch.language);
			// The same release (Chernobyl's BluRay ones name each episode, so only "BluRay … -REWARD"
			// is alike), before any of the same language.
			const release = releaseOf(autoMatch.fileName);
			const sameRelease = release ? candidates.filter((s) => releaseOf(s.fileName) === release) : [];
			// Hearing-impaired ones ("-HI", SDH) only after hearing-impaired ones.
			const forHearing = (n: string) => /[-.](HI|SDH|CC)\b/i.test(n);
			// Made for the copy playing (its release group in the name) before anything like the last
			// episode's: each copy has its own timing. The Day of the Jackal's E2 is a FLUX copy and
			// E3 a HONE one; E2's FLUX subtitles carried over to E3 were well out, and the HONE ones,
			// first in the list, fit throughout (2026-11-25). The list is already in best-fit order.
			const forCopy = candidates.filter((s) => namedForCopy(s.fileName));
			const best = (dubCaptions ? candidates.find(s => s.default) : undefined)
				?? candidates.find(s => s.fileName === autoMatch.fileName)
				?? forCopy.find((s) => forHearing(s.fileName) === forHearing(autoMatch.fileName))
				?? forCopy[0]
				?? candidates.find(s => stripEp(s.fileName) === prevPattern)
				?? sameRelease.find((s) => forHearing(s.fileName) === forHearing(autoMatch.fileName))
				?? sameRelease[0]
				?? candidates.find(s => /S\d+[ .]?E\d+/i.test(s.fileName));
			// Nothing alike: the first of that language, then of the profile's, then English ones (unless
			// Settings → Language says not to); auto-timing times them, and one that won't download is passed over.
			const others = [profileSubtitle, ...(subtitlesEnglishToo ? ['English'] : [])];
			const tries = [...new Set([best, ...candidates, ...others.flatMap((language) => thisEpisode.filter((s) => s.language === language))])]
				.filter((s): s is SubOption => Boolean(s))
				.slice(0, 4);
			let match: SubOption | undefined;
			// One typed all in capitals is kept only if none of the others will do.
			let inCaps: SubOption | undefined;
			for (const sub of tries) {
				if (key !== subsKey || (subtitlesOn && !inCaps)) break;
				const loaded = await loadSub(sub);
				if (loaded === null) break;
				if (loaded && inCapitals(subtitleCues)) {
					inCaps ??= sub;
					continue;
				}
				if (loaded) {
					match = sub;
					break;
				}
			}
			if (!match && inCaps && key === subsKey && (activeSubUrl === inCaps.url || (await loadSub(inCaps)))) match = inCaps;
			if (match) {
				keepShowSubs(match);
				// Auto-timing works out this episode's own timing (the last one's was 11 s, this one's
				// 69 s); without it, the delay set by hand carries on.
				subtitleDelay = subAutoSync ? 0 : autoMatch.delay;
				if (subAutoSync) subDelayByHand = false;
				// Not picked for this episode: when auto-timing hears they don't fit, the others are tried.
				subsAuto = true;
			}
		} else if (!autoMatch && !subtitlesOn && !activeFile?.burnedIn && !captionsOffForShow() && showType === 'tv' && keptShowSubs() && (!hearingDub() || keptShowSubs()!.language !== 'English' || /\bCC\b|SDH/i.test(keptShowSubs()!.fileName))) {
			// An episode of a show subtitles were put on for, opened any way at all.
			subsKey = '';
			await fetchSubtitles({ ...keptShowSubs()!, delay: subtitleDelay });
		} else if (!autoMatch && !subtitlesOn && !activeFile?.burnedIn && !captionsOffForShow()) {
			// What starts with subtitles: anime in Japanese (the list marks the best English ones for it), and everything
			// on the TV or with captions "Always on", the dub too. Also any audio that isn't the profile's subtitle language,
			// with "turn subtitles on when the audio isn't it" (Settings → Language). Never over subtitles already in the
			// picture, nor for a show they were turned off for.
			const forAll = captionsForAll();
			if (showType === 'movie' && forAll) {
				await Promise.race([inspectLyrics(key), new Promise((r) => setTimeout(r, 2500))]);
				if (key !== subsKey || subtitlesOn || pendingSub || captionsOffForShow()) return;
			}
			const english = orderByLyrics(febboxSubs).filter((s) => !s.check && s.language === 'English' && (dubCaptions ? s.dubTrack || s.default : !s.dubTrack));
			const withLyrics = (s: SubOption) => lyricScores?.key === key && (lyricScores.scores[s.url] ?? 0) > 0;
			const marked = febboxSubs.find((s) => s.default && (dubCaptions || !s.dubTrack));
			// What's heard: the dub playing, else the title's own language.
			const heard = heardAudio() || (activeFile && isLanguageDub(activeFile) ? profileAudio : titleKnown() ? ownAudio() : '');
			const foreign = subtitlesWhenForeign && Boolean(heard) && heard !== profileSubtitle;
			if (forAll || foreign || (marked && !dub)) {
				// Where everything starts with them, captions first (they cover sounds too).
				const captions = (s: SubOption) => withLyrics(s) || /\bCC\b|SDH/i.test(s.fileName);
				const best = (list: SubOption[]) => (forAll ? [...list.filter(withLyrics), ...list.filter(captions), ...list] : list);
				// The profile's subtitle language, then English (unless Settings → Language says not to).
				const own = profileSubtitle === 'English' ? [] : orderByLyrics(febboxSubs).filter((s) => !s.check && s.language === profileSubtitle);
				const inEnglish = profileSubtitle === 'English' || subtitlesEnglishToo ? [...(marked ? [marked] : []), ...best(english)] : [];
				const tries = [...new Set([...best(own), ...inEnglish])].slice(0, 4);
				// Subtitles that run on well past the end of the video were timed for a longer copy
				// of it (Bleach's DVD ones on the TV version): they fall further behind as it plays,
				// so the next is tried, and the first one comes back if none fits.
				const fitsVideo = () => {
					const length = videoEl?.duration ?? NaN;
					const last = subtitleCues.reduce((most, cue) => Math.max(most, cue.end), 0);
					return !Number.isFinite(length) || last <= length + 8;
				};
				const video = videoEl;
				if (video && !Number.isFinite(video.duration)) {
					await new Promise<void>((resolve) => {
						video.addEventListener('durationchange', () => resolve(), { once: true });
						setTimeout(resolve, 8000);
					});
				}
				// Too long for the video, or typed all in capitals: kept only if none of the others will do.
				let tooLong: SubOption | null = null;
				for (const sub of tries) {
					if (key !== subsKey || (subtitlesOn && !tooLong)) break;
					const loaded = await loadSub(sub);
					if (loaded === null || captionsOffForShow()) break;
					if (!loaded) continue;
					subsAuto = true;
					if (fitsVideo() && !inCapitals(subtitleCues)) {
						tooLong = null;
						break;
					}
					tooLong ??= sub;
				}
				if (tooLong && key === subsKey && subsAuto && activeSubUrl !== tooLong.url && (await loadSub(tooLong))) subsAuto = true;
			}
		} else if (!autoMatch && subtitlesOn && !activeFile?.burnedIn && !/^(?:upload|youtube-asr):/.test(activeSubUrl) &&
			(!activeSubUrl || !febboxSubs.some((s) => s.url === activeSubUrl))) {
			// The copy changed to one with its own subtitle list (a film to one of its parts, or another
			// source): the file showing isn't in this list any more. Take its default for that language.
			const lang = activeSubLanguage || profileSubtitle || 'English';
			const same = febboxSubs.filter((s) => !s.check && s.language === lang);
			const pick = same.find((s) => s.default) ?? (hearingDub() ? same.find((s) => s.dubTrack) : same.find((s) => !s.dubTrack)) ?? same[0];
			if (pick && pick.url !== activeSubUrl) await loadSub(pick);
		}
	}

	/**
	 * After a switch to another cut the old subtitles belong to the other edit. Re-rank the list
	 * for the new video's length (byCut) and load the best one in the language that was showing.
	 */
	async function rechooseSubsForCut(length: number, wanted: string) {
		if (!subtitlesOn || !febboxSubs.length || activeFile?.burnedIn) return;
		febboxSubs = byCut(febboxSubs, length);
		const candidates = orderByLyrics(febboxSubs).filter((s) => !s.check && s.language === wanted).slice(0, 5);
		for (const sub of candidates) {
			if (sub.url === activeSubUrl) {
				// The same file is still the best fit for this cut.
				subDelayByHand = false;
				subtitleDelay = 0;
				return;
			}
			const loaded = await loadSub(sub);
			if (loaded === null) return;
			if (loaded) {
				subsAuto = true;
				subDelayByHand = false;
				subtitleDelay = 0;
				return;
			}
		}
	}

	$effect(() => {
		if (!cutSubsPending) return;
		if (!subtitlesOn) {
			cutSubsPending = false;
			return;
		}
		if (loadingSubs || !(duration > 600) || Math.abs(duration - cutSubsOldDuration) < 0.5) return;
		const length = duration;
		cutSubsPending = false;
		untrack(() => void rechooseSubsForCut(length, cutSubsLanguage));
	});

	let lyricScores = $state<{ key: string; scores: Record<string, number> } | null>(null);
	let lyricWork: { key: string; pending: Promise<void>; files: Map<string, Promise<Cue[] | null>> } | null = null;

	function orderByLyrics(list: SubOption[]): SubOption[] {
		if (!lyricScores || lyricScores.key !== subsKey) return list;
		const { scores } = lyricScores;
		const candidates = list.filter((s) => Object.hasOwn(scores, s.url));
		candidates.sort((a, b) => scores[b.url] - scores[a.url]);
		let next = 0;
		return list.map((s) => Object.hasOwn(scores, s.url) ? candidates[next++] : s);
	}

	function inspectLyrics(key: string): Promise<void> {
		if (showType !== 'movie' || !key) return Promise.resolve();
		if (lyricWork?.key === key) return lyricWork.pending;
		const candidates = [...new Map(febboxSubs.filter((s) =>
			!s.check && !s.default && s.language === 'English' && !isCinemaRecording(s.fileName)
		).map((s) => [s.url, s])).values()].slice(0, 24);
		if (candidates.length < 2) return Promise.resolve();
		const files = new Map<string, Promise<Cue[] | null>>();
		const coverage = new Map<string, ReturnType<typeof lyricCoverage>>();
		const deadline = AbortSignal.timeout(7500);
		let next = 0;
		const inspect = async () => {
			while (key === subsKey && !deadline.aborted && next < candidates.length) {
				const sub = candidates[next++];
				const file = downloadSub(sub, AbortSignal.any([deadline, AbortSignal.timeout(2500)]));
				files.set(sub.url, file);
				const cues = await file;
				if (cues?.length) coverage.set(sub.url, lyricCoverage(cues));
			}
		};
		const pending = Promise.all(Array.from({ length: 8 }, inspect)).then(() => {
			if (key === subsKey) lyricScores = { key, scores: Object.fromEntries(lyricCoverageRanks(coverage)) };
		});
		lyricWork = { key, pending, files };
		return pending;
	}

	$effect(() => {
		if (!showCaptions || loadingSubs || !febboxSubs.length) return;
		untrack(() => void inspectLyrics(subsKey));
	});

	let nexusChecking = $state(false);

	/**
	 * anime.nexus wants its human check before handing over its subtitles: its page opens in a
	 * window for that and closes by itself, then its subtitles join the list and the right one
	 * goes on (English CC on the dub, English otherwise).
	 */
	async function passNexusCheck() {
		const ep = activeEpisode;
		if (nexusChecking || !ep) return;
		nexusChecking = true;
		try {
			const resp = await fetch('/api/watch/nexus-check', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					title: bareTitle(),
					year: lastResolveArgs?.year ?? '',
					season: ep.season,
					episode: ep.episode,
					ref: ep.files.find((f) => f.source === 'Aniwave')?.shareKey
				})
			});
			const data = await resp.json();
			if (!data.ok || ep !== activeEpisode) return;
			subsKey = '';
			febboxSubs = [];
			await fetchSubtitles();
			const wanted = hearingDub() ? 'English CC' : 'English';
			const pick = febboxSubs.find((s) => s.source === 'anime.nexus' && s.fileName === wanted);
			if (pick) await loadSub(pick);
		} catch {
		} finally {
			nexusChecking = false;
		}
	}

	/**
	 * Auto-timing heard that the subtitles that went on by themselves don't fit this video
	 * (another episode's, another cut's): the others in that language are tried against the talking
	 * it has already heard, and the one that fits best goes on instead. Ones picked by hand stay.
	 */
	async function switchToFittingSubs() {
		const sync = subSync;
		const key = subsKey;
		if (!sync || !subsAuto) {
			showQualityToast("These subtitles don't match this video");
			return;
		}
		if (fitTriedFor !== key) {
			fitTried = new Set();
			fitTriedFor = key;
		}
		fitTried.add(activeSubUrl);
		// Others in the same language as the ones showing.
		const language = showingLanguage();
		const others = orderByLyrics(febboxSubs).filter((s) => !s.check && s.language === language && !fitTried.has(s.url) &&
			(!isAnime || (hearingDub() ? s.dubTrack || s.default : !s.dubTrack))).slice(0, 8);
		for (const sub of others) fitTried.add(sub.url);
		const downloaded = await Promise.all(others.map(async (sub) => ({ sub, cues: await downloadSub(sub) })));
		const usable = downloaded.filter((d): d is { sub: SubOption; cues: Cue[] } => Boolean(d.cues?.length));
		const index = usable.length ? await sync.bestOf(usable.map((d) => d.cues)) : -1;
		// Meanwhile another episode came on, or subtitles were picked by hand.
		if (key !== subsKey || !subsAuto || sync !== subSync) return;
		if (index < 0) {
			showQualityToast("These subtitles don't match this video");
			return;
		}
		sync.useChoice(index);
		showSub(usable[index].sub, usable[index].cues);
		keepShowSubs(usable[index].sub);
		subsAuto = true;
		showQualityToast('Switched to subtitles that match this video');
	}
	/** The subtitles already tried by `switchToFittingSubs` (their addresses), for `fitTriedFor`. */
	let fitTried = new Set<string>();
	let fitTriedFor = '';

	/**
	 * Downloads and shows a subtitle. False if it couldn't be had (the ones showing stay); null when
	 * another was asked for while it downloaded (that one goes on, even if this one arrives last).
	 */
	let subLoads = 0;
	let pendingSub: SubOption | null = null;
	async function loadSub(sub: SubOption): Promise<boolean | null> {
		showCaptions = false;
		const asked = ++subLoads;
		pendingSub = sub;
		const inspected = lyricWork?.key === subsKey ? await lyricWork.files.get(sub.url) : null;
		if (asked !== subLoads) return null;
		const cues = inspected ?? await downloadSub(sub);
		if (asked !== subLoads) return null;
		pendingSub = null;
		if (!cues) return false;
		subsAuto = false;
		showSub(sub, cues);
		return true;
	}

	/** The language of the subtitles showing; the profile's own when nothing says. */
	const showingLanguage = () => febboxSubs.find((s) => s.url === activeSubUrl)?.language || activeSubLanguage || profileSubtitle;

	function showSub(sub: SubOption, cues: Cue[]) {
		const joins = cueJoins.get(cues);
		shownJoins = joins ? { count: cues.length, first: cues[0]?.start ?? 0, joins } : null;
		subtitleCues = cues;
		subtitlesOn = true;
		activeSubFid = sub.id;
		activeSubUrl = sub.url;
		uploadedSubText = '';
		activeSubLang = sub.lang ?? '';
		activeSubLanguage = sub.language;
		activeSubFileName = sub.fileName || sub.language;
	}

	/**
	 * Subtitles typed all in capitals ("TO SLOW THE FLOW OF BLOOD. [GASPS]"), as old TV-broadcast
	 * captions are: Dexter's first CC file was. Picked by itself, the next one is tried instead.
	 */
	function inCapitals(cues: Cue[]): boolean {
		const letters = cues.map((cue) => plainSubText(cue.text)).join('').replace(/[^A-Za-z]/g, '');
		if (letters.length < 200) return false;
		return letters.replace(/[^A-Z]/g, '').length / letters.length > 0.8;
	}

	/** A subtitle's lines, or null if it couldn't be had. */
	async function downloadSub(sub: SubOption, signal?: AbortSignal): Promise<Cue[] | null> {
		try {
			// The show's name lets the file be kept on this PC while you're watching it.
			const params = new URLSearchParams({ url: sub.url, show: bareTitle() });
			// Its language: an older file's accented letters are read in that language's character set.
			if (sub.lang) params.set('lang', sub.lang);
			// Season packs are a zip of every episode; this says which one to take.
			if (showType === 'tv' && activeEpisode) {
				params.set('season', String(activeEpisode.season));
				params.set('episode', String(activeEpisode.episode));
			}
			const resp = await fetch(`/api/watch/subtitle-content?${params}`, { signal });
			if (!resp.ok) return null;
			const data = await resp.json();
			// No lines in it at all counts as not had (so the next one is tried).
			const cues = data.content ? parseSrt(data.content) : [];
			// A set joined from parts: where each later part begins, for auto-timing (`partsOf`).
			if (cues.length && Array.isArray(data.joins) && data.joins.length) cueJoins.set(cues, data.joins);
			// A Nyaa file's own track, read out of the file as it downloads (or Kitsunekko's picture subtitles,
			// read into text): shown now (even with no lines yet), and the rest put in as it comes.
			if (sub.url.startsWith('torrent:') || (sub.url.startsWith('kitsunekko:') && data.partial)) {
				if (data.partial) fillInFileLater(sub);
				else if (activeSubUrl === sub.url) inFileRead++;
				return cues;
			}
			if (cues.length) return cues;
		} catch {}
		return null;
	}

	/** A Nyaa file's own subtitles fully read: counted, so the styled signs are fetched again whole. */
	let inFileRead = $state(0);
	let inFileTimer: ReturnType<typeof setTimeout> | undefined;
	function fillInFileLater(sub: SubOption) {
		clearTimeout(inFileTimer);
		inFileTimer = setTimeout(async () => {
			if (activeSubUrl !== sub.url) return;
			const cues = await downloadSub(sub);
			if (cues && activeSubUrl === sub.url && cues.length > subtitleCues.length) subtitleCues = cues;
		}, 15_000);
	}
	onDestroy(() => clearTimeout(inFileTimer));
	/** Downloaded subtitles joined from parts, and where their later parts begin. */
	const cueJoins = new WeakMap<Cue[], number[]>();
	/** The subtitles showing, if joined from parts: told apart by their line count and first line. */
	let shownJoins: { count: number; first: number; joins: number[] } | null = null;
	/** Where the subtitles showing have their later parts (auto-timing times each on its own); [] for most. */
	const partsOf = () =>
		shownJoins && subtitleCues.length === shownJoins.count && subtitleCues[0]?.start === shownJoins.first ? shownJoins.joins : [];

	/* --------------------------------------------------------------- episode names */

	async function loadEpisodeNames(title: string, season: number) {
		// How many episodes come before this season, and how many it has: TMDB may number the
		// show as one long season (Re:Zero), and these find this season's stretch of it.
		const lastOf = (n: number) => Math.max(0, ...untrack(() => episodes).filter((e) => e.season === n).map((e) => e.episode));
		let before = 0;
		for (let n = 1; n < season; n++) before += lastOf(n);
		const params = new URLSearchParams({ title, season: String(season), before: String(before), count: String(lastOf(season)), tmdb: String(resolvedTmdbId || '') });
		try {
			// The episode picker asks for exactly this too: whoever is first, both get the one answer.
			const resp = await askOnce(`/api/watch/episode-names?${params}`, { keepFor: A_WHILE });
			if (resp.ok) episodeNames = await resp.json();
		} catch {}
	}

	let lastCastKey = '';

	async function loadCast(title: string, type: 'movie' | 'tv', season = 0, episode = 0, date = '', lang = '') {
		if (sportsMode) return;
		const key = JSON.stringify([title, type, resolvedTmdbId, lastResolveArgs?.year, season, episode, date, lang]);
		// Once per episode, even when the answer is empty — re-asking on empty looped forever.
		if (key === lastCastKey) return;
		lastCastKey = key;
		loadingCast = true;
		castMembers = [];
		let loaded = false;
		try {
			let url = `/api/watch/cast?title=${encodeURIComponent(title)}&type=${type}`;
			if (type === 'tv' && season > 0 && episode > 0) url += `&season=${season}&episode=${episode}`;
			if (resolvedTmdbId) url += `&tmdb=${resolvedTmdbId}`;
			if (date) url += `&date=${encodeURIComponent(date)}`;
			if (lang) url += `&lang=${encodeURIComponent(lang)}`;
			const resp = await fetch(url);
			if (resp.ok) {
				const members = await resp.json();
				if (key === lastCastKey) {
					castMembers = members;
					loaded = true;
				}
			}
		} catch {}
		if (key === lastCastKey) {
			loadingCast = false;
			if (!loaded) lastCastKey = '';
		}
	}

	/** Japanese original and animated (TMDB, via /api/watch/is-anime): starts in Japanese. */
	let isAnime = $state(false);
	/** Settles once it's known whether this is anime (asked as each title opens). */
	let animeKnown: Promise<boolean> = Promise.resolve(false);
	/** The title's original language ("en"), from the same answer; '' until known. */
	let originalLanguage = $state('');
	/** The language being heard, by the sound track playing or the copy's label; '' when neither says. */
	const heardAudio = () => spokenIn(hlsAudioTracks.find((t) => t.id === hlsActiveAudio)) || activeFile?.audio || '';
	/** The same, by what that copy is picked for when neither says: what another copy has to be in to be offered in its place. */
	const hearing = () => heardAudio() || (activeFile && soundOf(activeFile)) || ownAudio();
	const watchingDub = $derived.by(() => {
		if (activeFile?.audio === 'English') return true;
		if (activeFile?.audio === 'Japanese') return false;
		return heardAudio() === 'English';
	});
	const effectiveCastLang = $derived(isAnime && (castLang === 'dub' || (castLang === 'auto' && watchingDub)) ? 'en' : '');

	/** Puts the sound on the track picked by hand in this visit, by its name, else on the first wanted language there is. */
	function applyPreferredAudio() {
		const tracks = audioTracks();
		if (tracks.length < 2) return;
		const playing = hlsInstance?.audioTrack ?? hlsActiveAudio;
		const name = preferredAudioName.toLowerCase();
		let match = name ? tracks.findIndex((t) => (t.name || t.lang || '').toLowerCase() === name) : -1;
		// Until it's known whether the title is an anime or only has a Japanese dub: the file's own choice. (An anime's own
		// sites having it says enough.)
		const known = titleKnown() || animeHere() || showAudio || profileAudio || !tracks.some((t) => spokenIn(t) === 'Japanese');
		for (const language of match < 0 && known && !sportsMode ? wantedAudio() : []) {
			if (spokenIn(tracks[playing]) === language) return;
			match = tracks.findIndex((t) => spokenIn(t) === language);
			if (match >= 0) break;
		}
		if (match >= 0 && match !== playing) switchAudioTrack(match);
	}

	/**
	 * An anime watched for a minute with no language picked for it: the one it's in is its own from then on, whatever
	 * is picked for another anime later (Dungeon Meshi's E9 had only Japanese, and its E10 went to the dub picked for
	 * Re:Zero, 2026-10-30). Never the dub just because there was nothing else.
	 */
	function keepHeardAudio() {
		if (!isAnime || showAudio || profileAudio) return;
		const heard = heardAudio();
		if (heard === 'Japanese' || heard === wantedAudio()[0]) keepShowAudio(heard);
	}

	/*
	 * One click to watch a game (liveChannelPicks.ts): whether this channel played a minute, or
	 * wouldn't play, or was left for another within the minute. Leaving Live TV doesn't count.
	 */
	let liveVerdict: { channel: { id: number; name: string }; from: number; told: boolean } | null = null;
	function tellChannel(ok: boolean) {
		const verdict = liveVerdict;
		if (!liveMode || !verdict || verdict.told) return;
		verdict.told = true;
		fetch('/api/live/watched', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ...verdict.channel, ok, league: liveGame?.league ?? '', sport: liveGame?.sport ?? '' }),
			keepalive: true
		}).catch(() => {});
	}

	/** Live: the channel's playlist, at one address while the token behind it changes. */
	async function startLive() {
		if (liveAutoOn || liveAutoState !== 'off') stopLiveCaptions();
		timingLive = false;
		// Another channel picked within the minute: this one counts against.
		tellChannel(false);
		liveVerdict = { channel: liveNow, from: Infinity, told: false };
		loading = false;
		// A new channel starts playing, even when it replaces one the viewer had paused (and the
		// old video's pause while it was swapped out must not count as the viewer pausing this one).
		userPaused = false;
		loadPaused = false;
		liveDelayByHand = false;
		liveAutoDelay = null;
		timingLive = false;
		liveCaptions = false;
		liveCues = [];
		subtitleDelay = 0;
		subDelayByHand = false;
		noSubs();
		videoTitle = liveGame?.title ?? (liveNow.name || (livePluto ? 'Pluto TV' : `Channel ${liveNow.id}`));
		const wanted = liveNow.id;
		const key = livePluto || String(wanted);
		const playlist = `/api/live/playlist?ch=${encodeURIComponent(key)}`;
		if (livePluto) { streamUrl = playlist; return; }
		// DaddyLive's rebuilt site gives direct MP4 for some channels, which need a plain <video> URL
		// rather than hls.js. The probe is capped (the route answers from cache/at 3.5 s and carries
		// on behind), so a slow hidden-window lookup no longer holds Loading for half a minute.
		streamUrl = '';
		loading = true;
		noteLoading(`checking the live channel ${liveNow.name || liveNow.id}`);
		let direct = false;
		try {
			const probe = await fetch(`/api/live/direct?ch=${encodeURIComponent(key)}`, { method: 'HEAD', signal: AbortSignal.timeout(4500) }).catch(() => null);
			direct = probe?.status === 200;
		} catch {}
		if (liveNow.id !== wanted || livePluto) return;
		streamUrl = direct ? `/api/live/direct?ch=${encodeURIComponent(key)}` : playlist;
		loading = false;
		loadingStage = '';
	}

	/**
	 * A live channel or game is playing: Live TV's Recently watched, and Continue Watching (with
	 * the game's details so its card reopens the game and can offer its other channels).
	 */
	function noteLiveWatching() {
		if (!liveMode || !(liveNow.id > 0)) return;
		const game = liveGame
			? {
					id: liveGame.id,
					title: liveGame.title,
					sport: liveGame.sport,
					league: liveGame.league,
					start: liveGame.start,
					channels: liveGame.channels,
					...(liveGame.poster ? { poster: liveGame.poster } : {}),
					...(liveGame.art ? { art: liveGame.art } : {})
				}
			: null;
		fetch('/api/live/watched', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: liveNow.id, name: liveNow.name, ...(game ? { game } : {}) })
		}).catch(() => {});
	}

	/** The game it was opened for (its other channels), and whether that or the channel is saved. */
	async function loadLiveGame() {
		const id = startParams.get('game');
		const [found, kept] = await Promise.all([
			id ? fetch(`/api/live/game?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => null) : null,
			fetch('/api/live/saved', { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => null)
		]);
		const game: LiveGame | null = found?.game ?? null;
		liveGame = game;
		if (game) videoTitle = game.title;
		// (Saved under any of its sites' ids.)
		liveSaved = Boolean(game ? kept?.games?.some((id: string) => goesBy(game, id)) : kept?.channels?.includes(liveNow.id));
		// The channel started playing before its game details came: put the game on its card now.
		if (game && liveNoted) noteLiveWatching();
	}

	/** Where a replay is now, a reload under way or not. */
	const replayAt = () => videoEl?.currentTime || lastPlayerLoad?.resumeAt || 0;

	/**
	 * A replay: its versions, and the address of one (`version`; null: the first that plays —
	 * a game only hours old may not have its first one ready). `again`: the address it had stopped working.
	 */
	async function startReplay(version: number | null, again = false) {
		if ((liveAutoOn || liveAutoState !== 'off') && version !== null) stopLiveCaptions();
		if (version !== null) timingLive = false;
		const id = startParams.get('replay') ?? '';
		const video = videoFromShare(id);
		if (video && inYouTube) return location.replace(youtubePage(video));
		showFilePicker = false;
		problem = '';
		videoTitle = videoTitle || startParams.get('name') || 'Replay';
		const params = new URLSearchParams({ id });
		if (version !== null) params.set('v', String(version));
		if (again) params.set('again', '1');
		// Loading until its address is known (the search page showed meanwhile).
		if (!streamUrl) {
			loading = true;
			noteLoading(`finding the replay ${videoTitle}`);
		}
		const answer = await fetch(`/api/live/replay?${params}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		loading = false;
		loadingStage = '';
		if (!answer?.url) {
			problem = answer?.error ?? "This replay can't be found right now.";
			// (With the video still open, Retry is beside the message; without one the page has its own.)
			stalledOut = Boolean(streamUrl);
		}
		if (!answer) return;
		if (answer.replay?.title) videoTitle = answer.replay.title;
		replayPoster = answer.replay?.poster ?? '';
		replayVersions = answer.versions ?? [];
		if (!answer.url) return;
		replayVersion = answer.v ?? 0;
		// Only a condensed game so far (the whole one isn't ready): said, not passed off as the game.
		if (answer.condensed && !again) showQualityToast(`The full game isn't ready yet: this is a ${answer.condensed}-minute condensed version.`);
		if (!again) liveRestarts = 0;
		// Where it is, on another version of it; else where the other player was, or where it was left.
		seekAfterLoad = replayAt() > 5 ? replayAt() : (miniStartAt ?? answer.resumeAt ?? 0);
		miniStartAt = null;
		streamUrl = answer.url;
		streamNonce++; // (The same address is loaded again too.)
		if (again) return;
		// Watched lately (Live TV, Continue Watching), with what's needed to show and open it again.
		fetch('/api/live/watched', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ replay: id, title: videoTitle, poster: replayPoster || null, sport: answer.replay?.sport ?? 'other' })
		}).catch(() => {});
	}

	/** The address made for a download's copy kept on this phone (let go of when the player closes). */
	let keptUrl = '';
	onDestroy(() => {
		if (keptUrl) URL.revokeObjectURL(keptUrl);
	});

	/** A download: its file, its subtitles, and where it was left. */
	async function playDownload() {
		const id = startParams.get('download');
		noteLoading(`opening the download ${id ?? ''}`);
		const d = await fetch(`/api/downloads/${id}`)
			.then((r) => (r.ok ? r.json() : null))
			.catch(() => null);
		loading = false;
		loadingStage = '';
		if (!d || d.state !== 'done') {
			problem = d ? "That download isn't ready yet." : "Couldn't find that download.";
			return;
		}
		downloaded = d;
		const pad = (n: number) => String(n).padStart(2, '0');
		videoTitle = d.kind === 'episode' ? `${d.title} S${d.season}E${d.episode}` : d.title;
		if (d.place > 5 && !(d.duration > 0 && d.place / d.duration >= 0.95)) seekAfterLoad = d.place;
		// Kept on this phone (Downloads → Keep on this phone): played from the phone's own copy, in
		// this player like anything else. The computer's copy otherwise.
		const onPhone = await keptVideo(d.id);
		if (onPhone) {
			keptUrl = URL.createObjectURL(onPhone);
			streamUrl = keptUrl;
		} else streamUrl = `/api/downloads/${d.id}/file`;
		if (d.hasSubtitles) {
			const text = await fetch(`/api/downloads/${d.id}/subtitles`)
				.then((r) => (r.ok ? r.text() : ''))
				.catch(() => '');
			const cues = text ? parseSrt(text) : [];
			const name = d.kind === 'episode' ? `S${pad(d.season)}E${pad(d.episode)} subtitles` : 'Subtitles';
			if (cues.length) showSub({ id: 'download', url: '', lang: '', language: 'Subtitles', fileName: name }, cues);
		}
	}

	/*
	 * Watching together (src/lib/watchTogether.svelte.ts): in a room, this video's play, pause and
	 * skips are the room's, and the room's are this video's. Films and episodes only.
	 */
	onDestroy(playerClosed);
	/** What's playing, for the room and for friends. */
	const whatPlays = (): Playing => ({
		title: bareTitle(),
		type: showType === 'tv' ? 'tv' : 'movie',
		year: String(lastResolveArgs?.year ?? ''),
		season: showType === 'tv' ? (activeEpisode?.season ?? 0) : 0,
		episode: showType === 'tv' ? (activeEpisode?.episode ?? 0) : 0,
		// (Watch along opens the friend's name; the source here may spell it its own way.)
		asked: lastResolveArgs?.title
	});
	/** (Known or not, never how long: that changes a little while a video loads, and each time it joined the room anew.) */
	const lengthKnown = $derived(duration > 0);
	const roomPlayer: RoomPlayer = {
		playing: whatPlays,
		hold(paused) {
			// (Shown again just now: what the room does wins over going on by itself.)
			playOnReturn = false;
			holdVideo(paused);
		},
		move(to) {
			const length = lengthNow();
			seekTo(length > 0 ? Math.min(to, length - 1) : to);
		},
		note: (text) => showQualityToast(text),
		follow(room) {
			const there = episodes.find((ep) => ep.season === room.season && ep.episode === room.episode);
			if (!there || !playable(there)) return;
			showQualityToast(`${room.by} went to S${room.season}E${room.episode}`);
			void playEpisode(there);
		}
	};
	// Friends are told what this is (and the room to watch along in), again when the room changes.
	$effect(() => {
		const ready = Boolean(streamUrl) && lengthKnown;
		void together.code;
		void activeEpisode;
		if (!ready || inMini || miniWaiting || liveMode || replayMode || downloadMode) return;
		untrack(() => {
			if (bareTitle()) void nowPlaying(whatPlays(), !miniMode);
		});
	});
	/** Another page was opened over it since it was last in step. */
	let steppedAside = false;
	$effect(() => {
		const video = videoEl;
		const inRoom = together.code;
		const ready = Boolean(streamUrl) && lengthKnown;
		// (Handed to the mini player: its window is the one in step, from when it takes over.)
		const handed = inMini || miniWaiting;
		playsElsewhere(handed);
		void activeEpisode;
		if (!video || !inRoom || !ready || handed || liveMode || replayMode || downloadMode) return;
		if (away && !inPiP) {
			steppedAside = true;
			if (!video.paused) untrack(() => stepAside(whatPlays(), video.currentTime));
			return;
		}
		const back = steppedAside;
		steppedAside = false;
		return untrack(() => attachTogether(video, roomPlayer, back));
	});

	/*
	 * Downloading what's playing (Downloads, src/lib/server/downloads.ts), with the sound track and
	 * the subtitles showing, timed as they are now. Showbox's copy only as far as Febbox's daily
	 * allowance has room for it. Playing another source's copy (or a replay), its qualities of 720p
	 * and up are offered, each with its size worked out from its bit rate (lower only when it has
	 * nothing that good). Playing Showbox's, or one that may only be watched (YouTube's), the
	 * episode's copies from the other sources are offered, in their best quality.
	 */
	let showDownloadMenu = $state(false);
	/** The dialog's picks: which quality (index into downloadOptions), and which captions. */
	let downloadPick = $state(0);
	let downloadCaptions = $state<'none' | 'showing' | string>('none');
	const captionChoices = $derived([
		{ value: 'none', label: 'None' },
		...(subtitlesOn && subtitleCues.length ? [{ value: 'showing', label: activeSubFileName ? `The ones showing (${activeSubFileName})` : 'The ones showing' }] : []),
		...Object.entries(subsByLanguage).flatMap(([group, subs]) =>
			subs.filter((sub) => !sub.check).map((sub) => ({ value: sub.id, label: sub.fileName || sub.language, group, plain: Boolean(sub.fileName) }))
		)
	]);
	let downloadBusy = $state(false);
	const DOWNLOAD_AT_LEAST = 720;
	const playingShowbox = $derived(Boolean(!replayMode && activeFile && !activeFile.source));
	/** Playing a copy that's offered itself. */
	const playingOther = $derived(replayMode ? !videoFromShare(startParams.get('replay') ?? '') : Boolean(activeFile?.source && mayDownload(activeFile)));
	/**
	 * How much of Showbox's video may be downloaded right now (bytes; asked when the dialog opens):
	 * what's left of Febbox's daily allowance, less a share kept back for watching
	 * (src/lib/server/showboxDownloadRoom.ts). Null until known.
	 */
	let showboxRoom = $state<number | null>(null);
	const downloadChoices = $derived.by(() => {
		const heights = [...new Set(hlsLevels.map((l) => l.height).filter(Boolean))].sort((a, b) => b - a);
		const good = heights.filter((h) => h >= DOWNLOAD_AT_LEAST);
		return (good.length ? good : heights.slice(0, 1)).map((height) => {
			const bitrate = Math.max(...hlsLevels.filter((l) => l.height === height).map((l) => l.bitrate));
			return { height, name: qualityName(height, hlsLevels.find((l) => l.height === height)?.width), bytes: duration > 0 ? Math.round((bitrate * duration) / 8) : 0 };
		});
	});
	/** Playing a copy that isn't: the other sources' copies of it, in the language being heard. */
	const otherCopies = $derived.by(() => {
		if (playingOther || replayMode) return [];
		const language = hearing();
		const seen = new Set<string>();
		return currentFiles.filter((f) => {
			const key = `${f.source}|${f.audio ?? ''}|${f.burnedIn ? 1 : 0}`;
			if (!f.source || !mayDownload(f) || !playableHere(f) || !hasSound(f, language) || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	});
	/** What the dialog offers: the qualities of the copy playing, or the other sources' copies. */
	const downloadOptions = $derived<{ label: string; height: number; bytes: number; copy?: FileOption }[]>(
		playingOther
			? downloadChoices.length
				? downloadChoices.map((c) => ({ label: c.name, height: c.height, bytes: c.bytes }))
				: [{ label: 'Best quality', height: 0, bytes: 0 }]
			: [
					// Showbox's own copy, in the qualities that fit what's left of today's allowance.
					...downloadChoices
						.filter((c) => playingShowbox && c.bytes > 0 && showboxRoom !== null && c.bytes <= showboxRoom)
						.map((c) => ({ label: `Showbox · ${c.name}`, height: c.height, bytes: c.bytes })),
					...otherCopies.map((copy) => ({ label: `${copy.source} · Best quality${copy.burnedIn ? ' · Subtitles in the picture' : ''}`, height: 0, bytes: 0, copy }))
				]
	);
	/** Playing Showbox's copy and none of its qualities fits today's allowance: the dialog says so. */
	const showboxTooBig = $derived(playingShowbox && showboxRoom !== null && downloadChoices.length > 0 && !downloadChoices.some((c) => c.bytes > 0 && c.bytes <= (showboxRoom ?? 0)));
	function openDownload() {
		if (playingShowbox) {
			showboxRoom = null;
			fetch('/api/downloads/showbox-room')
				.then((r) => (r.ok ? (r.json() as Promise<{ bytes: number }>) : null))
				.catch(() => null)
				.then((room) => (showboxRoom = room?.bytes ?? 0));
		}
		downloadPick = 0;
		downloadCaptions = subtitlesOn && subtitleCues.length ? 'showing' : 'none';
		showDownloadMenu = true;
	}
	/** The captions picked, as SRT: the ones showing as they're timed now, or another one fetched. */
	async function captionsPicked(): Promise<string | null> {
		if (downloadCaptions === 'none') return null;
		if (downloadCaptions === 'showing') return subtitlesAsShown();
		const sub = febboxSubs.find((x) => x.id === downloadCaptions);
		const cues = sub ? await downloadSub(sub) : null;
		return cues ? srtOf(cues, 1, 0) : null;
	}

	// (Not on a TV or in the mini player: Downloads is a page of the computer's and phone's Catalog.)
	const canDownload = $derived(!liveMode && !downloadMode && !tvMode && !miniMode && duration > 0 && (playingOther || playingShowbox || otherCopies.length > 0));
	const sizeText = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);

	/** The subtitles showing, as SRT, at the times they show in this video. */
	function subtitlesAsShown(): string | null {
		if (!subtitlesOn || !subtitleCues.length) return null;
		return srtOf(subtitleCues, effectiveSubtitleRate, subtitleDelay);
	}

	/** Cues as SRT, `rate` and `delay` applied (top-of-screen lines marked so). */
	const srtOf = (cues: Cue[], rate: number, delay: number) =>
		toSrt(cues.map(({ start, end, text, top }) => ({ start: start * rate + delay, end: end * rate + delay, text: (top ? '{\\an8}' : '') + withoutCodes(text) })));

	/** `copy`: another source's copy than the one playing (which is Showbox's). */
	async function startDownload() {
		const option = downloadOptions[downloadPick];
		if (!option || downloadBusy) return;
		const { height, bytes, copy } = option;
		downloadBusy = true;
		const subtitles = await captionsPicked().catch(() => null);
		const without = !subtitles && downloadCaptions !== 'none';
		downloadBusy = false;
		showDownloadMenu = false;
		const file = copy ?? activeFile;
		const track = !copy && hlsInstance && hlsInstance.audioTrack >= 0 ? hlsInstance.audioTracks[hlsInstance.audioTrack] : null;
		const episode = !replayMode && showType === 'tv' ? activeEpisode : null;
		const body = {
			kind: replayMode ? 'replay' : episode ? 'episode' : 'film',
			title: replayMode ? videoTitle : bareTitle(),
			year: lastResolveArgs?.year ?? '',
			season: episode?.season ?? 0,
			episode: episode?.episode ?? 0,
			episodeName: episode ? (nameOf(episode) ?? null) : null,
			poster: (replayMode ? replayPoster : watchPosterUrl) || null,
			source: replayMode ? (replayVersions[replayVersion] ?? '') : (file?.source ?? ''),
			shareKey: replayMode ? null : shareOf(file),
			fid: replayMode ? null : file?.fid,
			replayId: replayMode ? startParams.get('replay') : null,
			replayVersion: replayMode ? replayVersion : null,
			height,
			audio: track ? `${track.lang ?? ''}|${track.name ?? ''}` : '',
			subtitles,
			estimate: bytes
		};
		const resp = await fetch('/api/downloads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
		const answer = await resp?.json().catch(() => null);
		// (Refused: it says why, such as Febbox's allowance used up.)
		if (!resp?.ok || !answer) return showQualityToast((resp?.status === 400 && answer?.message) || "Couldn't start the download", 7000);
		showQualityToast(answer.already ? 'Already in Downloads' : without ? "Downloading without captions: they couldn't be loaded." : 'Downloading: see Downloads');
	}

	/** Another channel showing the game: played here, the address following along. */
	function switchLiveChannel(channel: { id: number; name: string }) {
		showFilePicker = false;
		if (channel.id === liveNow.id) return;
		liveNow = { id: channel.id, name: channel.name };
		const params = new URLSearchParams(keptPlayer.current?.search);
		params.set('live', String(channel.id));
		params.set('name', channel.name);
		playingAt(params);
		liveNoted = false;
		liveRestarts = 0;
		problem = '';
		liveWaitFor = null;
		startLive();
	}

	/** The star: the game it was opened for, or the channel. Back as it was when it couldn't be saved. */
	async function toggleLiveSaved() {
		const saved = !liveSaved;
		liveSaved = saved;
		const what = liveGame ? { kind: 'game', game: liveGame } : { kind: 'channel', ...liveNow };
		const kept = await fetch('/api/live/saved', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...what, saved }) }).catch(() => null);
		if (kept?.ok) return;
		liveSaved = !saved;
		showQualityToast("That didn't work. Try again.");
	}

	/** Back to the live edge, after a pause or a jump back. */
	function goLive() {
		const at = hlsInstance?.liveSyncPosition;
		if (videoEl && at) videoEl.currentTime = at;
		userPaused = false;
		videoEl?.play().catch(() => {});
	}

	/** Captions the channel carries, as hls.js reads them out of the video: kept for the last few minutes. */
	function addLiveCues(cues: { startTime: number; endTime: number; text: string }[]) {
		for (const cue of cues) {
			// Escaped like every other subtitle (they're drawn as HTML): a channel's stream could put
			// a script in its captions otherwise (found 2026-11-16).
			const text = safeSubHtml(cue.text.trim());
			if (text) liveCues.push({ start: cue.startTime, end: cue.endTime, text, top: false });
		}
		const now = videoEl?.currentTime ?? 0;
		liveCues = liveCues.filter((c) => c.end > now - 300);
		const channel = liveCues.filter((c) => !c.auto);
		const firstChannel = !liveCaptions && channel.length > 0;
		if (firstChannel) liveCaptions = true;
		// Auto-generated subtitles stay on screen; the channel's cues are still kept so its row in
		// the Subtitles menu (and choosing it again) has them.
		if (liveAutoOn) return;
		subtitleCues = channel.slice();
		if (channel.length && (firstChannel || !activeSubFileName || activeSubFileName === 'Auto-generated subtitles')) {
			if (firstChannel) subtitleDelay = savedLiveCaptionDelay();
			activeSubFileName = 'Captions from the channel';
			// On where everything starts with captions, as other videos do.
			if (firstChannel && captionsForAll() && !captionsOffForShow()) subtitlesOn = true;
		}
	}

	function goBack() {
		fetch('/api/watch/stream', { method: 'DELETE', keepalive: true }).catch(() => {});
		if (isAuto) {
			history.back();
		} else if (downloadMode) {
			if (cameFromApp) history.back();
			else goto('/downloads');
		} else if (sportsMode) {
			// Live and replays came from Live TV, not from the search (which Back used to open).
			if (cameFromApp) history.back();
			else goto('/live');
		} else {
			backToSearch();
		}
	}

	function canPlayLoaded(stayPaused: boolean): boolean {
		return untrack(() => {
			if (userPaused) return false;
			if (away) {
				if (!stayPaused) playOnReturn = true;
				return false;
			}
			return !stayPaused;
		});
	}

	$effect(() => {
		if (!videoEl || !streamUrl) return;
		void streamNonce;
		const mediaEvents = new AbortController();
		const promoted = prepared?.video === videoEl && prepared.url === streamUrl ? prepared : null;
		prepared = null;
		clearTimeout(jumpLoadTimer);
		clearStallWatch();
		streamHasFrame = false;
		streamHasPlayed = false;
		streamSeekLoading = false;
		firstPieces.clear();
		notePlayerEvent('stream setup');
		untrack(() => {
			const previous = lastPlayerLoad;
			const reasons: string[] = [];
			if (previous) {
				if (previous.url !== streamUrl) reasons.push('source changed');
				if (previous.nonce !== streamNonce) reasons.push('reload requested');
				if (previous.video !== videoEl) reasons.push('media element changed');
				if (!reasons.length) reasons.push('effect reran');
			}
			/*
			 * The same episode set up again with no place to go to: it carries on where it was. Twice
			 * in a row, the second came while the video was still loading at 0:00, asked for the saved
			 * place and started VisionQuest S1E3 from the beginning at 40:38 (a friend's report #101,
			 * 2026-12-06). Not for Start over, a hand-over from the mini player, or a live game.
			 */
			const key = `${videoTitle}|${activeEpisode?.season ?? 0}|${activeEpisode?.episode ?? 0}`;
			// (An episode's number known only after it opened, "Show|0|0" then "Show|7|1", is still the same
			// one: South Park S7E1 went back to 0:06 after a jump to 16:24, report 167, 2026-12-10.)
			const sameOne = previous?.key === key || (previous?.key === `${videoTitle}|0|0` && Boolean(activeEpisode));
			if (sameOne && seekAfterLoad <= 0 && !startOver && !skipResume && miniStartAt === null && !liveMode) {
				const here = videoEl!.currentTime;
				const before = performance.now() - previous.at < 30_000 ? previous.resumeAt : 0;
				const keep = here > 5 ? here : before;
				if (keep > 5 && !(duration > 0 && keep >= duration - 5)) seekAfterLoad = keep;
			}
			notePlayerEvent(`${previous ? `player rebuilt (${reasons.join(', ')})` : 'player opened'} at ${fmt(videoEl!.currentTime)}; resume ${seekAfterLoad > 0 ? fmt(seekAfterLoad) : 'saved place'}`);
			lastPlayerLoad = { url: streamUrl, nonce: streamNonce, video: videoEl!, key, resumeAt: seekAfterLoad, at: performance.now() };
		});

		if (hlsInstance) {
			hlsInstance.destroy();
			hlsInstance = null;
		}
		if (dashInstance) {
			try { dashInstance.destroy(); } catch {}
			dashInstance = null;
		}
		dashAudioTracks = [];
		hlsLevels = [];
		resolutionChoices = [];
		hlsActiveLevel = -1;
		videoResolution = '';

		// (A YouTube copy opened at another place: the bar stays where it was put.)
		const elsewhere = untrack(() => (youtubeLength > 0 ? seekAfterLoad : 0));
		currentTime = elsewhere;
		duration = elsewhere > 0 ? untrack(() => youtubeLength) : 0;
		bufferedEnd = 0;
		playing = false;
		// A fresh link fetched while paused stays paused.
		const stayPaused = !promoted && (loadPaused || untrack(() => roomPaused(whatPlays())));
		loadPaused = false;
		// The copy this video is, for noting its sound tracks (untracked: not a reason to reload).
		const loadingCopy = untrack(() => activeFile);
		// In a watch-together room, this pause is the player's, not the person's: the others are told
		// why ("Ann paused" while a sharper copy loaded, owner 2026-11-15).
		untrack(() => {
			if (!together.code || !videoEl || videoEl.paused) return;
			const key = loadingCopy ? copyKey(loadingCopy) : '';
			holdRoom(!key || key === copyLoadedLast ? 'loading' : key === sharpestKey ? 'sharpest' : 'copy');
		});
		copyLoadedLast = loadingCopy ? untrack(() => copyKey(loadingCopy)) : '';
		soundBlocked = false;
		if (!promoted) {
			videoEl.autoplay = canPlayLoaded(stayPaused);
			// Let the old media go before pausing it (load() already leaves the element paused, at
			// readyState 0): pause() first fired onpause while the previous picture was still ready,
			// which set userPaused and left the next live channel sitting paused (switching channels
			// or failing over to the next one).
			videoEl.removeAttribute('src');
			videoEl.removeAttribute('crossorigin');
			videoEl.load();
			videoEl.pause();
		} else {
			playing = true;
			currentTime = videoEl.currentTime;
			duration = videoEl.duration;
			bufferedEnd = currentTime + bufferedThrough(videoEl, currentTime);
			buffering = false;
			streamHasFrame = streamHasPlayed = true;
		}
		const frameVideo = videoEl;
		const firstFrame = frameVideo.requestVideoFrameCallback?.(() => { streamHasFrame = true; });

		if (isPlaylist(streamUrl) && Hls.isSupported()) {
			// Where to start: the place a reload or a change of file was at, else where it was left
			// (asked for now, alongside the playlist). Nothing loads until it's known, so the first
			// piece fetched is the one at that place, in the quality that will play — before, the
			// start was fetched, then fetched again in another quality, then the place itself.
			const reloadAt = seekAfterLoad;
			seekAfterLoad = 0;
			// (untrack: what it reads mustn't make this effect run again and reload the video.)
			const placeSoon: Promise<SavedPlace | null> = liveMode || promoted
				? Promise.resolve(null)
				: reloadAt > 0
					? Promise.resolve({ at: reloadAt })
					: replayMode
						? Promise.resolve(null)
						: untrack(() => savedPlace());
			// (Its pieces come a couple ahead: src/lib/fetchAhead.ts says why.)
			let player: Hls | null = null;
			const drm = activeFile ? drmConfigs.get(shareOf(activeFile)) : undefined;
			const hls = promoted?.hls ?? new Hls({
				// (Live: its pieces are fetched as they appear, not ahead.)
				...(liveMode ? {} : { fLoader: fetchAheadLoader(() => player, markBytes), pLoader: keptPlaylistLoader() }),
				autoStartLoad: false,
				// Widevine DRM (Tubi): CastLabs Electron's CDM decrypts via hls.js's EME.
				...(drm ? {
					emeEnabled: true,
					drmSystems: { 'com.widevine.alpha': { licenseUrl: drm.licenseUrl } },
					licenseXhrSetup: (xhr: XMLHttpRequest, url: string) => {
						xhr.open('POST', url, true);
						xhr.setRequestHeader('Content-Type', 'application/octet-stream');
						xhr.setRequestHeader('customData', '');
					},
				} : {}),
				// Catalog draws its own subtitles: none of the browser's, from captions some videos
				// carry inside them or a subtitle track their playlist lists. Live: the captions a
				// channel carries are read, and drawn by Catalog like any subtitles (addLiveCues).
				enableCEA708Captions: sportsMode,
				renderTextTracksNatively: false,
				// Live: finding a channel's stream can take the computer half a minute.
				...(liveMode
					? // (One retry each: a channel that isn't on kept the page loading for minutes, 2026-11-15.
						// Each retry is asked on the channel's next player server, daddylive.ts liveTrouble.)
						// (One timeout retry; a network error is fatal at once: the playlist route has
						// already tried the channel's servers, so the channel itself is off and the next
						// one of the game's channels should start.)
						{ manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 25_000, maxLoadTimeMs: 35_000, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 } } } }
					: {}),
				// Live pieces: one quick retry, then the error is fatal so a channel whose video
				// server refuses its pieces (OnDemand's Server 1 for NFL Network did, 2026-12-21)
				// moves to the next of the game's channels in a couple of seconds instead of
				// sitting on the loading spinner for half a minute. Once a channel has played, a
				// fatal error reloads that channel a few times before leaving it (refreshStream).
				fragLoadPolicy: liveMode
					? {
							default: {
								maxTimeToFirstByteMs: 8000,
								maxLoadTimeMs: 30_000,
								timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 },
								errorRetry: { maxNumRetry: 1, retryDelayMs: 300, maxRetryDelayMs: 600 }
							}
						}
					: {
							default: {
								maxTimeToFirstByteMs: isTv() ? 12_000 : 5000,
								maxLoadTimeMs: 120_000,
								timeoutRetry: { maxNumRetry: 6, retryDelayMs: 0, maxRetryDelayMs: 0 },
								errorRetry: { maxNumRetry: 4, retryDelayMs: 1000, maxRetryDelayMs: 8000 }
							}
						},
				enableWebVTT: false,
				enableIMSC1: false,
				// How far ahead to load. hls.js takes the larger of maxBufferLength and what maxBufferSize
				// holds at the copy's bitrate. A TV was told 300 s whatever the copy: JoJo on Aniwave
				// (4.7 Mbps, 8-15 in the opening) asked for ~175 MB of video, more than a Fire TV's browser
				// holds (it topped out near a minute), so the TV sat at its memory limit through the
				// opening, stalled and then closed (2026-11-29). On a TV it's ~60 MB ahead: still
				// 300 s of a 1.6 Mbps copy (7Movies' HEVC), about 100 s of that JoJo. (For 7Movies and Movy the
				// computer downloads further ahead anyway: heldRanges.)
				maxBufferLength: isTv() ? 30 : 300,
				maxBufferSize: 60 * 1000 * 1000,
				maxMaxBufferLength: isTv() ? 300 : 600,
				// What's kept behind the spot, for jumping back without downloading again. On a TV 20 s:
				// a Fire TV has little memory, and 90 s of an opening at 8-15 Mbps was up to ~100 MB on
				// top of the minute ahead (JoJo on a Fire TV: stalls and then the app closing, 2026-11-29).
				// Further back comes again from the computer, which keeps what it relayed.
				backBufferLength: isTv() ? 20 : 90,
				maxBufferHole: 0.5,
				highBufferWatchdogPeriod: 2,
				nudgeMaxRetry: 5,
				liveSyncDurationCount: 3,
				enableWorker: true,
				startFragPrefetch: true,
				abrEwmaDefaultEstimate: 50_000_000,
				// A failed piece leaves the picked quality picked (holdLevel says why).
				preserveManualLevelOnError: true,
				xhrSetup: (xhr: XMLHttpRequest) => {
					xhr.addEventListener('progress', markBytes);
					try { xhr.setRequestHeader('Referer', 'https://www.febcloud.com/'); } catch {}
				}
			});
			hls.subtitleDisplay = false;
			startingVideo = liveMode || promoted ? null : hls;
			jumpedWhileStarting = null;
			appendedSound = [];
			trackRanges = {};
			holesSeen.clear();
			seamsMended.clear();
			piecesRefused.clear();
			// A stop under way ends with the video it was in.
			stopEnded('left');
			piecesAsked.clear();
			frameMarks = [];
			hls.on(Hls.Events.FRAG_LOADING, (_e, data) => pieceAsked(data.frag));
			hls.on(Hls.Events.FRAG_LOADED, (_e, data) => pieceArrived(data.frag));
			hls.on(Hls.Events.MANIFEST_LOADED, (_e, data) => notePlayerEvent(`manifest loaded (${loadedMs(data.stats)} ms)`));
			hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => notePlayerEvent(`level ${data.level} loaded (${loadedMs(data.stats)} ms)`));
			hls.on(Hls.Events.AUDIO_TRACK_LOADED, (_e, data) => notePlayerEvent(`audio track ${data.id} loaded (${loadedMs(data.stats)} ms)`));
			hls.on(Hls.Events.SUBTITLE_TRACK_LOADED, (_e, data) => notePlayerEvent(`subtitle track ${data.id} loaded (${loadedMs(data.stats)} ms)`));
			hls.on(Hls.Events.MEDIA_DETACHING, () => notePlayerEvent('hls media detached'));
			hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => {
				notePlayerEvent('sound track changed');
				// (The first track is picked after AUDIO_TRACKS_UPDATED, while hls.audioTrack is still -1: keep
				// the player's active audio id and the whole sound track in step.)
				listAudioTracks(hls.audioTrack);
			});
			// What was loaded being cleared (a quality or sound change does it): for the stop log.
			hls.on(Hls.Events.BUFFER_FLUSHING, (_e, data) =>
				notePlayerEvent(`cleared ${data.type ?? 'everything'} from ${fmt(data.startOffset)}${Number.isFinite(data.endOffset) ? ` to ${fmt(data.endOffset)}` : ''}`)
			);
			hls.on(Hls.Events.BUFFER_APPENDED, (_e, data) => {
				trackRanges = { ...trackRanges, ...data.timeRanges };
				if (data.type === 'video') mendPictureSeam(hls, data.timeRanges.video, data.frag.end);
			});
			// (untrack: reading the copy here made this effect run again the moment another episode
			// was picked, replaying the one before from its start under "Loading episode…".)
			if (!sportsMode) untrack(() => hearDownloadsOf(activeFile));
			else hls.on(Hls.Events.CUES_PARSED, (_e, data) => addLiveCues(data.cues as { startTime: number; endTime: number; text: string }[]));
			const forEpisode = untrack(() => episodeKey(activeEpisode));
			hls.on(Hls.Events.BUFFER_APPENDING, (_e, data) => noteAppendedSound(data.type, data.data, data.frag ?? null, forEpisode));
			if (!promoted) {
				hls.loadSource(withPieces(streamUrl));
				hls.attachMedia(videoEl);
			}
			hls.on(Hls.Events.FRAG_LOADED, markBytes);
			hls.on(Hls.Events.FRAG_LOADED, (_e, data) => {
				if (hls !== hlsInstance) return;
				const height = hls.levels[data.frag.level]?.height ?? 0;
				// Don't label the advertised HD copy with an adaptive startup level's bitrate.
				if (height && hls.levels.some(level => level.height > height && level.height <= 1100)) return;
				measurePiece(data.frag, height);
			});
			const onManifest = () => {
				hlsLevels = hls.levels.map((l, i) => ({
					index: i, height: l.height, width: l.width, bitrate: l.bitrate
				}));
				const lvlInfo = hls.levels.map((l: { height: number; width?: number; codecSet?: string; videoCodec?: string }) =>
					`${l.width ? `${l.width}×${l.height}` : `${l.height}p`}/${l.codecSet || l.videoCodec || '?'}`
				).join(', ');
				appendDebug(`hls: ${hls.levels.length} lvl (${lvlInfo}), ${hls.subtitleTracks.length} sub tracks`);
				slowStops = [];
				slowOffer = null;
				slowOfferDeclined = false;
				// (Not decoderErrors: a rebuilt player keeps counting, so the lower quality is still offered.)
				// A 4K file standing in for 1080p plays its 1080p level, never its 4K one.
				const standIn = untrack(() => fourKStandIn(activeFile));
				const heights = hls.levels.map((l) => l.height);
				// A Showbox file called 1080p whose playlist tops out lower (Erased's largest file was 720p
				// only, a friend's report 2026-12-06): another real 1080p file, unless this one was picked by hand.
				const soft1080 = untrack(() => !standIn && !!activeFile && !activeFile.source && activeFile.quality.toLowerCase() === '1080p' && preferredQuality === '1080p' && activeFile.fid !== handPickedFid);
				if (soft1080 && heights.some(Boolean) && !hls.levels.some(is1080Level) && untrack(() => leaveFourK(heights))) return;
				if (standIn && hls.levels.length <= 1 && heights.some(Boolean) && !hls.levels.some(is1080Level) && untrack(() => leaveFourK(heights))) return;
				if (promoted) {
					hlsActiveLevel = hls.currentLevel;
					playableLevels = hls.levels.map((_, i) => i);
				} else if (hls.levels.length > 1) {
					// (HEVC 4K levels are playable on devices that decode HEVC; elsewhere keep to H.264.)
					const canHevc = canPlayHevc();
					playableLevels = playableLevelIndices(hls.levels, canHevc);
					if (!playableLevels.length) playableLevels = hls.levels.map((_, i) => i);
					// (Its 1080p in H.264, or its HEVC 4K where decodable: one with neither sends it to a plain 1080p file.)
					const hd = standIn
						? playableLevels.filter((i) => is1080Level(hls.levels[i]) || (canHevc && isHevcLevel(hls.levels[i]) && (hls.levels[i].height ?? 0) >= 1500))
						: [];
					if (standIn && !hd.length && untrack(() => leaveFourK(heights))) return;
					// The mini player: the big player's quality (`height`), when this copy has it.
					const bigHeight = miniMode ? Number(startParams.get('height')) : 0;
					const same = bigHeight ? playableLevels.filter((i) => hls.levels[i].height === bigHeight) : [];
					const picked = same.length
						? same[same.length - 1]
						: chooseStartLevel(hls.levels, playableLevels, preferredQuality, { standIn, canHevc });
					levelPickedByHand = false;
					// Showbox lists each quality twice (AAC and Dolby E-AC-3); start on the AAC one, which every build decodes.
					const best = clearAudioLevel(hls.levels, playableLevels, picked);
					// Chosen before loading starts: no first piece in another quality to throw away.
					hls.startLevel = best;
					holdLevel(hls, best);
					hls.loadLevel = best;
					hlsActiveLevel = best;
					untrack(() => guardHevcStart(hls, best));
				} else {
					playableLevels = [];
					hlsActiveLevel = 0;
				}
				resolutionChoices = menuLevels(hls.levels, playableLevels);
				untrack(() => noteCopyAudio(loadingCopy, hls.audioTracks.length ? hls.audioTracks : hls.allAudioTracks));
				if (untrack(() => showboxHeldBack(hls.levels.map((l) => l.height)))) return;
				// A copy in none of the languages wanted (once the title's own is known): another copy.
				void animeKnown.then(() => {
					if (hlsInstance === hls) untrack(leaveForeignOnly);
				});
				videoEl?.addEventListener('loadedmetadata', checkLowQuality, { once: true });
				switchingEpisode = false;
				autoplayFired = false;
				if (canPlayLoaded(stayPaused)) videoEl?.play().catch(() => {});
				listAudioTracks(hls.audioTrack);
				if (!promoted) {
					applyPreferredAudio();
					recheckSubsForAudio();
				}
				if (promoted) return;
				Promise.all([placeSoon, untrack(youtubeListed)]).then(([place, listed]) => {
					if (hlsInstance !== hls) return; // another video took its place meanwhile
					const jumped = startingVideo === hls ? jumpedWhileStarting : null;
					if (startingVideo === hls) startingVideo = null;
					const at = jumped ?? place?.at ?? 0;
					if (jumped !== null) notePlayerEvent(`jumped to ${fmt(jumped)} while it was starting: the saved place is passed over`);
					// A YouTube copy's list without that place: opened there. (Once: it may be past the end.)
					if ((at < listed.from || at >= listed.until) && !streamUrl.endsWith(`?at=${Math.floor(at)}`)) openYoutubeAt(at);
					else {
						notePlayerEvent(`source starts at ${fmt(at)}`);
						hls.startLoad(at > 0 ? at : -1);
						if (at > 0 && videoEl) videoEl.currentTime = at;
					}
					if (place) restoreSavedSubs(place);
				});
			};
			if (!promoted) hls.on(Hls.Events.MANIFEST_PARSED, onManifest);
			hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
				listAudioTracks(hls.audioTrack);
				applyPreferredAudio();
				recheckSubsForAudio();
			});
			hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
				hlsActiveLevel = data.level;
				const height = hls.levels[data.level]?.height;
				notePlayerEvent(height ? `quality changed to ${qualityName(height, hls.levels[data.level]?.width)}` : 'quality changed');
			});
			hls.on(Hls.Events.ERROR, (_e, data) => {
				const errDetail = `${data.type}/${data.details}` +
					((data as any).response?.code ? ` http=${(data as any).response.code}` : '') +
					((data as any).reason ? ` reason=${(data as any).reason}` : '') +
					(data.url ? ` url=${data.url.substring(0, 120)}` : '');
				if (!data.fatal) {
					const failed = data.details === 'fragLoadError' ? 'error' : data.details === 'fragLoadTimeOut' ? 'timeout' : data.details === 'aborted' ? 'abort' : '';
					const piece = data.frag;
					const status = data.response?.code;
					const detail = failed ? ` (${failed}${piece ? ` ${piece.type} #${piece.sn}` : ''}${status ? ` HTTP ${status}` : ''})` : '';
					notePlayerEvent(`player: ${PLAYER_WARNINGS[data.details] ?? data.details}${detail}`);
					// Out of video at the spot: loading is started again from there. Not with plenty loaded
					// ahead: then the picture's decoder stalled, not the download (checkStall steps past it),
					// and starting again only cancels the pieces on their way. A Fire TV, JoJo S6E11
					// on Aniwave (2026-11-29): 52-60 s loaded, and the stalls in the opening came with
					// "aborted" pieces. (Nor while bytes are coming: it threw away the piece that had nearly
					// arrived and started it over, 2026-12-14.)
					if (data.details === 'bufferStalledError' && !waitingForRelayPiece() && bufferedAhead() < 3 && performance.now() - lastBytesAt > 4000) {
						hls.startLoad(-1);
					}
					if (data.type === 'networkError' && (data.details === 'fragLoadError' || data.details === 'fragLoadTimeOut')) {
						if ((data as any).response?.code === 403 || (data as any).response?.code === 410) {
							refreshStream();
						}
						const piece = (data as { frag?: Piece }).frag;
						if (piece && !liveMode && data.details === 'fragLoadError') pieceRefused(hls, piece, Number((data as any).response?.code) || 0);
					}
					return;
				}
				appendDebug(`fatal: ${errDetail}`);
				// A piece the server won't give: the episode's other copy plays on (see above). Only when
				// it said so (404 or a server error): a piece that was just slow (a timeout) gets a fresh
				// link below. Re:Zero S2E25 on Showbox switched copies "missing a part" when paused, while
				// the player loaded minutes ahead and auto-timing fetched the sound track (2026-10-31).
				const failedPiece = (data as { frag?: Piece }).frag;
				const refusedCode = Number((data as any).response?.code) || 0;
				const refused = data.details === 'fragLoadError' && (refusedCode >= 500 || refusedCode === 404);
				if (data.type === Hls.ErrorTypes.NETWORK_ERROR && refused && failedPiece && !prevStreamUrl && !liveMode && switchFromMissingPiece(failedPiece)) return;
				if (prevStreamUrl && !changingQuality) {
					acceptCopy = null;
					if (qualityTimer) { clearTimeout(qualityTimer); qualityTimer = null; }
					// The copy before was left because it was broken too: not gone back to, the copies
					// not tried yet are. Whalefall on a friend's Catalog (2026-12-02, reports #70/#71):
					// Vidfast refused piece #13, Movy refused it as well, and the player went back to
					// Vidfast, over and over, until "The video keeps getting stuck".
					const before = previousChoice;
					if (refused && before && copiesLeft.has(copyId(before))) {
						prevStreamUrl = '';
						changingQuality = false;
						if (copyInstead()) {
							void moveToAnotherCopy(`piece #${failedPiece?.sn ?? '?'} missing on this copy's server too`, 'This copy is missing a part too');
						} else {
							notePlayerEvent('every copy is missing this part');
							problem = 'Every copy of this is missing the part at ' + fmt(videoEl?.currentTime ?? 0) + ' on its server right now. Try again later, or skip past it.';
						}
						return;
					}
					const httpCode = (data as any).response?.code;
					showQualityToast("That file couldn't be played. Try a different one.");
					notePlayerEvent(`copy failed (${data.details}${httpCode ? ` http=${httpCode}` : ''}): returning to previous copy at ${fmt(previousTime)}`);
					restoreCopy();
					return;
				}
				// A decode hiccup isn't fixed by a new link (that's what made the family TV go through
				// "Reloading", fresh links and other sources, all failing the same way): hls.js rebuilds
				// the decoder in place, then again with the sound's format swapped. A copy that keeps
				// failing its picture (an x265 file's HEVC levels; Memories, report #356) gives way to a
				// plain H.264 copy at the same spot; only with none of those is a lower quality offered.
				if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
					const now = performance.now();
					const forCopy = activeFile ? copyId(activeFile) : '';
					if (decoderFor !== forCopy) {
						decoderFor = forCopy;
						decoderErrors = [];
						decoderOffered = false;
					}
					decoderErrors = decoderErrors.filter((t) => now - t < 120_000);
					decoderErrors.push(now);
					mediaRecoveredAt = now;
					const tries = decoderErrors.length;
					notePlayerEvent(`picture decoder failed (${errDetail}), ${tries} in 2 minutes`);
					// A level hls.js shouldn't have picked (no H.264 codec said), or a 4K HEVC level this
					// device can't decode smoothly: the safe playable one instead.
					const failedLevel = hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel;
					const failedHevc = failedLevel >= 0 && isHevcLevel(hls.levels[failedLevel]);
					if (tries === 1 && failedLevel >= 0 && (!playableLevels.includes(failedLevel) || failedHevc) && playableLevels.length) {
						const safePool = failedHevc ? playableLevels.filter((i) => !isHevcLevel(hls.levels[i])) : playableLevels;
						const pool = safePool.length ? safePool : playableLevels;
						const safe = clearAudioLevel(hls.levels, pool, chooseStartLevel(hls.levels, pool, preferredQuality));
						if (safe !== failedLevel) {
							notePlayerEvent(`level ${failedLevel} can't be decoded here: playing level ${safe}`);
							setHlsLevel(safe);
							reloadingByItself(diag('changed to a playable picture level after an error'), videoEl?.currentTime ?? 0);
							hls.recoverMediaError();
							return;
						}
					}
					// Report #405: the Dolby (E-AC-3) sound level's decoder couldn't be opened (`bufferAddCodecError`).
					// Switch to the same quality in another sound format on this copy before giving up on it.
					const audioTrouble = (data as { sourceBufferName?: string }).sourceBufferName === 'audio' ||
						/(^|[^a-z0-9])(ec-?3|eac-?3|ac-?3)([^a-z0-9]|$)/i.test(String((data as { mimeType?: string }).mimeType ?? '')) ||
						(failedLevel >= 0 && isDolbyAudioLevel(hls.levels[failedLevel]));
					if (tries === 1 && audioTrouble && failedLevel >= 0 && hls.levels.length > 1) {
						const allLevels = hls.levels.map((_, i) => i);
						const playable = playableLevels.length ? playableLevels : allLevels;
						const safe = otherAudioLevel(hls.levels, playable, failedLevel);
						if (safe >= 0 && safe !== failedLevel) {
							notePlayerEvent(`sound format on level ${failedLevel} can't be decoded here: playing level ${safe}`);
							setHlsLevel(safe);
							reloadingByItself(diag('changed to another sound format after an error'), videoEl?.currentTime ?? 0);
							hls.recoverMediaError();
							return;
						}
					}
					if (tries >= 2 && !liveMode && !replayMode && !downloadMode && copyInstead(true)) {
						void moveToAnotherCopy(diag(`picture decoder failed (${errDetail})`), 'This copy has picture trouble');
						return;
					}
					if (tries === 2) hls.swapAudioCodec();
					if (tries >= 3 && !decoderOffered) {
						decoderOffered = true;
						const lower = levelBelow(hls.loadLevel >= 0 ? hls.loadLevel : hls.currentLevel);
						sendProblemReport(videoTitle || startParams.get('title') || 'A video', {
							error: "The picture decoder kept failing",
							detail: errDetail,
							source: activeFile ? (activeFile.source ?? 'Showbox') : '',
							copy: activeFile?.name ?? '',
							quality: activeQuality,
							lowerOffered: lower >= 0,
							events: playerEvents.slice(-12).map((e) => `${Math.round((e.at - now) / 100) / 10}s ${e.what}`),
							why: debugInfo.slice(0, 800)
						});
						if (lower >= 0) slowOffer = { lower, height: hls.levels[lower]?.height ?? 0, freshLink: false, other: null, decoder: true };
					}
					reloadingByItself('picture decoder rebuilt after an error', videoEl?.currentTime ?? 0);
					hls.recoverMediaError();
					return;
				}
				// Another source's copy has its own share key: a fresh link works for it too. (Checking
				// the show's Showbox key here left 7Movies with "fragLoadTimeOut" for good while
				// Showbox was down, though the video went on playing.)
				if (sportsMode) {
					refreshStream();
					return;
				}
				if (!activeFile?.fid || !shareOf(activeFile)) {
					problem = LOAD_PROBLEM;
					loadProblemAt = videoEl?.currentTime ?? 0;
					return;
				}
				refreshStream();
			});
			hlsInstance = hls;			player = hls;
			if (promoted) untrack(onManifest);
		} else if (isDashStream(streamUrl)) {
			// Movy's VP9/Opus WebM DASH copies: dash.js drives the same video element, so Catalog's
			// controls, subtitles, audio choice, resume and progress stay on videoEl. Automatic
			// quality only for now. (An MPD cannot go through hls.js.)
			const url = streamUrl;
			const reloadAt = seekAfterLoad;
			seekAfterLoad = 0;
			const placeSoon: Promise<SavedPlace | null> = liveMode || promoted
				? Promise.resolve(null)
				: reloadAt > 0
					? Promise.resolve({ at: reloadAt })
					: replayMode
						? Promise.resolve(null)
						: untrack(() => savedPlace());
			void (async () => {
				try {
					const imported: any = await import('dashjs');
					const dashjs = imported.default ?? imported;
					if (streamUrl !== url || !videoEl || !dashjs) return;
					const player = dashjs.MediaPlayer().create();
					dashInstance = player;
					// dash.js requires initialize(video, source) before its updateSettings or
					// attachSource: without that it throws "MediaPlayer not initialized!".
					player.initialize(videoEl, url, false);
					player.updateSettings({
						streaming: {
							abr: { initialBitrate: { video: 6_000_000, audio: 128_000 } },
							buffer: { fastSwitchEnabled: true, bufferTimeAtTopQuality: 30, bufferTimeAtTopQualityLongForm: 30, longFormContentDurationThreshold: 600 },
							retryAttempts: { MPD: 2, MediaSegment: 3, InitializationSegment: 2 }
						},
						debug: { logLevel: dashjs.Debug.LOG_LEVEL_NONE }
					});
					player.on(dashjs.MediaPlayer.events.ERROR, (event: any) => {
						const error = event?.error ?? event;
						const message = error?.message ?? error?.code ?? 'error';
						notePlayerEvent(`dash: ${String(message).slice(0, 200)}`);
					});
					player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
						if (dashInstance !== player) return;
						notePlayerEvent('DASH manifest loaded');
						try {
							dashAudioTracks = player.getTracksFor('audio') ?? [];
							const currentTrack = player.getCurrentTrackFor('audio');
							listAudioTracks(Math.max(0, dashAudioTracks.findIndex((t: any) => (t.index ?? t.id) === (currentTrack?.index ?? currentTrack?.id))));
							applyPreferredAudio();
						} catch {}
						void placeSoon.then((place) => {
							if (dashInstance !== player) return;
							const at = reloadAt > 0 ? reloadAt : place?.at ?? 0;
							if (at > 0) player.seek(at);
							notePlayerEvent(`source starts at ${fmt(at)}`);
							if (place) restoreSavedSubs(place);
							switchingEpisode = false;
							autoplayFired = false;
							if (canPlayLoaded(stayPaused)) videoEl?.play().catch(() => {});
						});
					});
				} catch (e) {
					notePlayerEvent('DASH player could not start: ' + String(e).slice(0, 160));
				}
			})();
		} else if (promoted) {
			listAudioTracks(nativeAudioTracks().findIndex((t) => t.enabled));
		} else {
			// Try the CDN directly first. If it won't share its audio, retry this file through Catalog.
			const url = streamUrl;
			const video = videoEl;
			const crossSite = new URL(url, location.href).origin !== location.origin;
			const source = loadingCopy ? untrack(() => shareOf(loadingCopy)) : '';
			const relay = crossSite && source && loadingCopy && !isPlaylist(url)
				? `/api/watch/stream?media=1&share_key=${encodeURIComponent(source)}&fid=${loadingCopy.fid}` : '';
			// Internet Archive's file answers don't send CORS headers, so a crossOrigin=anonymous
			// video can wait at readyState 0 instead of failing over. Play Archive files through
			// Catalog from the start (same-origin, byte ranges kept); if that fails, try it directly.
			const throughCatalog = crossSite && source.startsWith('archive:') && Boolean(relay);
			const startedAt = throughCatalog ? relay : url;
			const current = () => videoEl === video && streamUrl === url;
			const playPlain = (address: string) => {
				video.src = address;
				if (canPlayLoaded(stayPaused)) video.play().catch(() => {});
			};
			if (crossSite) video.crossOrigin = 'anonymous';
			// Allow the plain-file audio retries below to replace a failed request first.
			video.addEventListener('error', () => setTimeout(() => {
				if (current() && video.error && prevStreamUrl && acceptCopy) {
					showQualityToast("That file couldn't be played. Try a different one.");
					restoreCopy();
				}
			}), { signal: mediaEvents.signal });
			// A plain file that fails before any fallback works used to go unreported until the stall watch.
			// A fresh link is tried first (like the HLS error path); only a copy with nothing to
			// refresh shows the problem. Hidden/paused errors wait until the screen is back.
			let plainErrorTimer: ReturnType<typeof setTimeout> | undefined;
			const plainError = () => {
				if (!current() || !video.error || video.readyState > 0 || problem || refreshingStream || hlsInstance || oldPicture || changingQuality) return;
				// Live, replays and downloads have their own next-channel/version logic.
				if (sportsMode || downloadMode) return;
				if (document.hidden || userPaused) {
					// Wait for the screen or playback to come back instead of polling forever in the background.
					const wake = () => {
						if (document.hidden || userPaused) return;
						clearTimeout(plainErrorTimer);
						plainErrorTimer = setTimeout(plainError, 2500);
					};
					document.addEventListener('visibilitychange', wake, { once: true, signal: mediaEvents.signal });
					video.addEventListener('play', wake, { once: true, signal: mediaEvents.signal });
					return;
				}
				const detail = diag(`media error ${video.error.code}: ${video.error.message || 'unknown'}`);
				appendDebug(detail);
				notePlayerEvent(`could not play the file (${detail})`);
				if (activeFile?.fid && shareOf(activeFile)) {
					refreshStream();
					return;
				}
				problem = LOAD_PROBLEM;
				loadProblemAt = video.currentTime || 0;
			};
			video.addEventListener('error', () => {
				clearTimeout(plainErrorTimer);
				plainErrorTimer = setTimeout(plainError, 2500);
				mediaEvents.signal.addEventListener('abort', () => clearTimeout(plainErrorTimer), { once: true });
			}, { signal: mediaEvents.signal });
			hlsAudioTracks = [];
			if (crossSite) {
				const nativeFallback = () => {
					if (!current() || video.readyState > 0 || gainNode) return;
					soundBlocked = true;
					if (volume > 1) volume = 1;
					video.removeAttribute('crossorigin');
					playPlain(url);
				};
				video.addEventListener('error', () => {
					if (!current() || video.src !== new URL(startedAt, location.href).href || video.readyState > 0) return;
					if (!relay) return nativeFallback();
					if (throughCatalog) {
						notePlayerEvent('media relay failed; trying Internet Archive directly');
						return nativeFallback();
					}
					notePlayerEvent('direct media refused; retrying through Catalog for audio');
					video.addEventListener('error', nativeFallback, { once: true, signal: mediaEvents.signal });
					playPlain(relay);
				}, { once: true, signal: mediaEvents.signal });
			}
			video.addEventListener('loadedmetadata', () => {
				if (!current()) return;
				listAudioTracks(nativeAudioTracks().findIndex((t) => t.enabled));
				applyPreferredAudio();
				switchingEpisode = false;
				autoplayFired = false;
				// (Its length came just before, while still switching, so it wasn't taken then:
				// the bar read "0:07 / 0:00".)
				if (videoEl) duration = fullLength();
				if (seekAfterLoad > 0) {
					const t = seekAfterLoad;
					seekAfterLoad = 0;
					if (videoEl) videoEl.currentTime = t;
				} else {
					loadAndResumeProgress();
				}
			}, { once: true, signal: mediaEvents.signal });
			playPlain(startedAt);
		}

		watchForStall();
		startProgressSaving();
		window.addEventListener('beforeunload', handleBeforeUnload);
		return () => {
			mediaEvents.abort();
			if (firstFrame !== undefined) frameVideo.cancelVideoFrameCallback(firstFrame);
		};
	});

	$effect(() => {
		const fills = () => (windowFillsScreen = innerWidth >= screen.width && innerHeight >= screen.height);
		fills();
		window.addEventListener('resize', fills);
		return () => window.removeEventListener('resize', fills);
	});

	$effect(() => {
		const video = videoEl;
		const onChange = () => {
			const before = isFullscreen;
			isFullscreen = !!document.fullscreenElement || !!(video as any)?.webkitDisplayingFullscreen;
			// Into or out of fullscreen with the mouse still: its idle time starts now.
			wakeCursor();
			// A phone turns sideways with it, and back to how it's held after (not for the manga reader's full screen).
			if (document.fullscreenElement && document.fullscreenElement === playerPageEl && !tvMode) void lockWatchLandscape();
			else if (before && !isFullscreen) unlockWatchOrientation();
		};
		document.addEventListener('fullscreenchange', onChange);
		video?.addEventListener('webkitbeginfullscreen', onChange);
		video?.addEventListener('webkitendfullscreen', onChange);
		return () => {
			document.removeEventListener('fullscreenchange', onChange);
			video?.removeEventListener('webkitbeginfullscreen', onChange);
			video?.removeEventListener('webkitendfullscreen', onChange);
		};
	});

	$effect(() => {
		if (inPiP) return () => cleanupPiP();
	});

	// Another episode in the mini player: previous/next are for that one now.
	$effect(() => {
		void activeEpisode;
		void episodes;
		untrack(() => {
			if (pipVideo) setPiPActions(true);
		});
	});

	$effect(() => {
		if (!videoEl) return;
		const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
			(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
		if (!isIOS) return;
		if (!subtitlesOn || subtitleCues.length === 0) return;
		const rate = effectiveSubtitleRate;
		const cues = subtitleCues.map(c => {
			const cue = new VTTCue(c.start * rate + subtitleDelay, c.end * rate + subtitleDelay, plainSubText(c.text));
			if (c.top) cue.line = 0;
			return cue;
		});
		return showNativeCaptions(videoEl, cues);
	});

	$effect(() => {
		const video = videoEl;
		if (!video) { videoResolution = ''; return; }
		const update = () => {
			if (video.videoWidth > 0) videoResolution = `${video.videoWidth}×${video.videoHeight}`;
		};
		video.addEventListener('loadeddata', update);
		video.addEventListener('resize', update);
		update();
		return () => {
			video.removeEventListener('loadeddata', update);
			video.removeEventListener('resize', update);
		};
	});

	$effect(() => {
		if (!playing) {
			showControls = true;
			if (controlsTimer) clearTimeout(controlsTimer);
		}
	});

	onDestroy(() => {
		if (typeof window === 'undefined') return;
		episodeSwitch++;
		if (hlsInstance) {
			hlsInstance.destroy();
			hlsInstance = null;
		}
		if (dashInstance) {
			try { dashInstance.destroy(); } catch {}
			dashInstance = null;
		}
		if (controlsTimer) clearTimeout(controlsTimer);
		if (cursorTimer) clearTimeout(cursorTimer);
		if (clickTimeout) clearTimeout(clickTimeout);
		clearStallWatch();
		if (qualityTimer) clearTimeout(qualityTimer);
		if (qualityToastTimer) clearTimeout(qualityToastTimer);
		stopProgressSaving();
		saveProgressBeacon();
		window.removeEventListener('beforeunload', handleBeforeUnload);
	});

	$effect(() => {
		if (streamUrl && videoTitle) {
			const keepSubtitles = promotedSubtitleUrl && streamUrl === promotedSubtitleUrl;
			promotedSubtitleUrl = '';
			if (keepSubtitles) return;
			const sub = restoreSub;
			restoreSub = null;
			untrack(() => fetchSubtitles(sub ?? undefined));
		}
	});

	$effect(() => {
		if (castOpen && streamUrl && videoTitle) {
			const baseTitle = bareTitle();
			const s = activeEpisode?.season ?? 0;
			const e = activeEpisode?.episode ?? 0;
			const date = activeEpisode?.airDate ?? '';
			const type = showType;
			const lang = effectiveCastLang;
			untrack(() => loadCast(baseTitle, type, s, e, date, lang));
		}
	});

	// The cast is fetched 8 s into each title or episode, so Credits opens at once: asked only on
	// opening, it took 3–4 s (every actor's birthday is looked up for their age), Mockingjay 2, 2026-12-11.
	$effect(() => {
		if (castOpen || miniMode || sportsMode || !streamUrl || !videoTitle) return;
		const baseTitle = bareTitle();
		const s = activeEpisode?.season ?? 0;
		const e = activeEpisode?.episode ?? 0;
		const date = activeEpisode?.airDate ?? '';
		const type = showType;
		const lang = effectiveCastLang;
		const timer = setTimeout(() => untrack(() => {
			if (castOpen) return;
			// …and the first faces, so the list doesn't open on empty circles.
			void loadCast(baseTitle, type, s, e, date, lang).then(() => {
				for (const member of castMembers.slice(0, 12)) if (member.photo) new Image().src = member.photo;
			});
		}), 8000);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (seekTarget >= 0 && Math.abs(progressPct - seekTarget) <= 1) seekTarget = -1;
	});

	$effect(() => {
		if (showType === 'tv' && videoTitle && activeSeason != null && episodes.length > 0) {
			const baseTitle = bareTitle();
			loadEpisodeNames(baseTitle, activeSeason);
		}
	});

	$effect(() => {
		const ep = activeEpisode;
		const length = duration;
		if (showType !== 'tv' || !ep || !streamUrl || length < 60) return;
		untrack(() => loadSkipTimes(ep, length));
	});

	$effect(() => {
		const q = query;
		if (!streamUrl && !needsLogin && !loading && liveWaitFor === null) {
			const timer = setTimeout(() => doSearch(q), 350);
			return () => clearTimeout(timer);
		}
	});

	function scrollToActiveEpisode() {
		tick().then(() => {
			setTimeout(() => {
				const active = document.querySelector('.ep-btn.playing');
				if (active) active.scrollIntoView({ block: 'center', behavior: 'instant' });
			}, 150);
		});
	}

	$effect(() => {
		const ep = activeEpisode;
		const _url = streamUrl;
		if (!ep) return;
		scrollToActiveEpisode();
	});

	/* --------------------------------------------------------------- content functions */

	onMount(async () => {
		try {
			const kept = JSON.parse(localStorage.getItem(SUB_LANGUAGES) ?? 'null');
			if (Array.isArray(kept) && kept.length) subLanguages = kept;
		} catch {}
		const title = startParams.get('title');
		isAuto = startParams.get('auto') === '1';
		const type = startParams.get('type') ?? '';
		const year = startParams.get('year') ?? '';
		resumeSeason = Number(startParams.get('resume_s') ?? 0);
		resumeEpisode = startParams.has('resume_s') ? Number(startParams.get('resume_e') ?? 0) : 0;

		if (downloadMode) {
			playDownload();
		} else if (liveMode) {
			if (liveEnded) {
				loading = false;
				videoTitle = liveNow.name || 'Live TV';
				problem = 'This game has ended and no replay was found yet.';
				void loadLiveGame();
			} else {
				const at = Number(startParams.get('at'));
				if (at && at - EARLY_MS > Date.now()) {
					loading = false;
					videoTitle = liveNow.name || `Channel ${liveNow.id}`;
					liveWaitFor = at;
				} else startLive();
				loadLiveGame();
			}
		} else if (replayMode) {
			startReplay(null);
		} else if (title && isAuto) {
			videoTitle = title;
			await resolve(title, type, year, startParams.get('tmdb') ?? undefined);
		} else if (title) {
			query = title;
			loading = false;
			doSearch(title);
		} else {
			loading = false;
		}
	});

	/** Times in a row Showbox was busy for this title (asked again, up to six times). */
	let busyTries = 0;
	/** Times in a row Showbox was refused for this title (auto-solve retried, up to three times). */
	let refusedTries = 0;
	let resolveRetryTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(resolveRetryTimer));

	/**
	 * Asks again for a title whose Showbox folder was busy, and adds Showbox's files to the
	 * lists when they come — without touching what's playing. Up to four tries.
	 */
	function fetchShowboxFilesLater(title: string, type: string, year: string, waitSeconds: number, tries = 0) {
		if (tries >= 4) return;
		const args = lastResolveArgs;
		setTimeout(async () => {
			if (!args || lastResolveArgs !== args) return;
			const params = new URLSearchParams({ title, nostream: '1' });
			if (type) params.set('type', type);
			if (year) params.set('year', year);
			if (args.tmdb) params.set('tmdb', args.tmdb);
			const data = await fetch(`/api/watch/resolve?${params}`)
				.then((r) => (r.ok ? r.json() : null))
				.catch(() => null);
			if (lastResolveArgs !== args) return;
			if (!data || data.error || data.showboxBusy) {
				fetchShowboxFilesLater(title, type, year, data?.showboxBusy || data?.retryIn || 60, tries + 1);
				return;
			}
			if (!shareKey && data.shareKey) shareKey = data.shareKey;
			if (!mainShareKey && data.shareKey) mainShareKey = data.shareKey;
			if (data.files) {
				const showbox = (data.files as FileOption[]).filter((f) => !f.source);
				if (!showbox.length) return;
				movieFiles = [...showbox, ...movieFiles.filter((f) => f.source)];
			} else if (data.episodes) {
				let added = 0;
				for (const fresh of data.episodes.episodes as Episode[]) {
					const showbox = fresh.files.filter((f) => !f.source);
					const mine = episodes.find((e) => e.season === fresh.season && e.episode === fresh.episode);
					if (mine) {
						if (!showbox.length || mine.files.some((f) => !f.source)) continue;
						mine.files = [...showbox, ...mine.files];
						if (fresh.shareKey) mine.shareKey = fresh.shareKey;
						mine.available = true;
					} else {
						episodes.push(fresh);
					}
					added++;
				}
				episodeListWhole = !data.episodes.partial;
				if (!added) return;
				seasons = data.episodes.seasons;
			}
			showQualityToast("Showbox's files are back in the list");
		}, waitSeconds * 1000);
	}

	async function resolve(title: string, type: string, year: string, tmdb?: string) {
		({ title, year } = releaseParts(title, year));
		loading = true;
		noteLoading(`searching for the title "${title}"`);
		loadingStatus = pm ? pRandom() : 'Searching for title…';
		problem = '';
		debugInfo = '';
		needsLogin = false;
		resolveFailed = false;
		stalledOut = false;
		stuckReported = false;
		streamRefreshes = 0;
		let retrying = false;
		// Another title: a delay timed by hand, the copy played and the sound track picked were for the one before (its
		// saved place says again).
		if (lastResolveArgs?.title !== title) {
			subDelayByHand = false;
			busyTries = 0;
			refusedTries = 0;
			activeChoice = null;
			preferredAudioName = '';
		}
		lastCopy = null;
		clearTimeout(resolveRetryTimer);
		lastResolveArgs = { title, type, year, tmdb };
		const args = lastResolveArgs;
		resolvedTmdbId = 0;
		stopEpisodeChecks();
		pendingEpisodeSources = [];
		// The language picked for this show, and whether it's an anime (asked alongside: the sound is put right when they answer).
		isAnime = false;
		showAudio = '';
		const showAudioSoon = fetch(`/api/watch/show-audio?${new URLSearchParams({ title })}`)
			.then((r) => (r.ok ? r.json() : {}))
			.then((r: { audio?: string }) => {
				if (lastResolveArgs?.title === title) showAudio = r.audio ?? '';
			})
			.catch(() => {});
		// Copies marked "Picture glitching" before (on any screen): not picked again.
		glitchy = [];
		glitchySaid = false;
		const glitchySoon = fetch(`/api/watch/glitchy?${new URLSearchParams({ title })}`)
			.then((r) => (r.ok ? r.json() : { copies: [] }))
			.then((r: { copies?: Glitchy[] }) => {
				if (lastResolveArgs?.title === title) glitchy = r.copies ?? [];
			})
			.catch(() => {});
		originalLanguage = '';
		triedForLanguage.clear();
		animeKnown = fetch(`/api/watch/is-anime?${new URLSearchParams({ title, type: type === 'movie' ? 'movie' : 'tv', year: year ?? '' })}`)
			.then((r) => (r.ok ? r.json() : { anime: false }))
			.then(async (r: { anime?: boolean; original?: string }) => {
				await showAudioSoon;
				if (lastResolveArgs?.title !== title) return false;
				isAnime = r.anime === true;
				originalLanguage = (r.original ?? '').toLowerCase();
				if (titleKnown()) {
					applyPreferredAudio();
					// Picked before this was known: English audio is the dub after all.
					recheckSubsForAudio();
				}
				return isAnime;
			})
			.catch(() => false);
		// Nothing of the last title's carries over (its subtitles stayed on after "Wrong one?").
		febboxSubs = [];
		subsKey = '';
		subsAuto = false;
		noSubs();

		try {
			// A series asks for no stream here; it fetches only the episode it ends up playing —
			// but the computer starts that episode's link meanwhile (warm=1), so asking for it
			// below picks up the one already on its way.
			const params = new URLSearchParams({ title, nostream: '1', warm: '1', playing: '1' });
			if (type === 'movie' && requestedCut) {
				params.set('cut_fid', String(requestedCut));
				const key = startParams.get('cut_key');
				if (key) params.set('cut_key', key);
			}
			if (type) params.set('type', type);
			if (year) params.set('year', year);
			if (tmdb) params.set('tmdb', tmdb);
			if (aheadHere()) params.set('ahead', '1');
			if (animeInEnglish()) params.set('dub', '1');
			// (Showbox's copies alone won't do to start on when another source's was picked by hand.)
			const elsewhere = Boolean(keptSite()?.source) || (startFid ?? 0) < 0;
			if (type === 'tv' && elsewhere) params.set('whole', '1');
			// (A film told to start on a particular copy waits for the full list too, so Showbox's
			// early partial answer can't stand in for the copy picked.)
			if (type === 'movie' && (startFid !== null || startParams.has('copy') || elsewhere)) params.set('whole', '1');
			if (resumeSeason >= 0 && resumeEpisode > 0) {
				params.set('resume_s', String(resumeSeason));
				params.set('resume_e', String(resumeEpisode));
				if (type === 'tv' && startFid === null && !elsewhere) params.set('resume_fast', '1');
			}

			const resp = await fetch(`/api/watch/resolve?${params}`, { signal: AbortSignal.timeout(90_000) });
			if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
			const data = await resp.json();

			if (data.error === 'busy' && busyTries < 6) {
				// Showbox found it, but Febbox won't list its files for a moment (and no other source
				// has it): asked again when Febbox allows, rather than giving up.
				busyTries++;
				noteLoading(`Showbox is busy; retrying the title lookup in ${data.retryIn} s`);
				loadingStatus = `Showbox is busy: trying again in ${data.retryIn} s…`;
				clearTimeout(resolveRetryTimer);
				retrying = true;
				resolveRetryTimer = setTimeout(() => {
					if (lastResolveArgs !== args) return;
					if (!streamUrl) resolve(title, type, year, tmdb);
					else { loading = false; loadingStatus = ''; loadingStage = ''; }
				}, data.retryIn * 1000);
				return;
			}
			busyTries = 0;
			if (data.error) {
				if (data.error === 'busy') {
					problem = 'Showbox is busy right now. Try again in a few minutes.';
				} else if (data.error === 'refused' && refusedTries < 3) {
					refusedTries++;
					noteLoading(`Showbox security check; retrying the title lookup in 20 s`);
					loadingStatus = `Showbox's security check is being handled, trying again in 20 s…`;
					clearTimeout(resolveRetryTimer);
					retrying = true;
					resolveRetryTimer = setTimeout(() => {
						if (lastResolveArgs !== args) return;
						if (!streamUrl) resolve(title, type, year, tmdb);
						else { loading = false; loadingStatus = ''; loadingStage = ''; }
					}, 20_000);
					return;
				} else if (data.error === 'not_found' || data.error === 'no_file') {
					problem = NO_SOURCE;
				} else if (data.error === 'no_link') problem = "This title can't be played right now.";
				else if (data.error === 'refused') problem = `Showbox is asking for a Cloudflare security check, and no other source had it. Pass it from this title's page in Catalog on the computer.`;
				else problem = 'Something went wrong.';
				loading = false;
				return;
			}
			refusedTries = 0;
			if (data.sourcesPartial) void finishMovieSources(args);

			videoTitle = data.title;
			showType = data.type;
			inCinemas = data.inCinemas === true;
			resolvedTmdbId = data.tmdbId ?? 0;
			playedSeconds = 0;
			playedFrom = -1;
			// The episodes sidebar stays closed after Watch until the Episodes button opens it.
			sidebarOpen = false;
			shareKey = data.shareKey;
			mainShareKey = data.shareKey;
			libraryEntryId = data.libraryEntry?.id ?? null;
			libraryEntryStatus = data.libraryEntry?.status ?? '';
			libraryEntryRating = data.libraryEntry?.rating ?? null;
			libLastSeason = data.libraryEntry?.lastSeason ?? 0;
			libLastEpisode = data.libraryEntry?.lastEpisode ?? 0;
			watchPosterUrl = data.posterUrl ?? '';
			noteLoading(data.episodes ? 'title found; waiting for the episode list and its sources' : 'title found; choosing a copy and its stream link');
			loadingStatus = pm ? pRandom() : (data.episodes ? 'Loading episodes…' : 'Getting stream…');

			if (data.files) movieFiles = data.files;
			// Showbox's folder couldn't be listed just now: another source plays meanwhile, and
			// Showbox's files join the list when Febbox lets them be asked for again.
			if (data.showboxBusy) fetchShowboxFilesLater(title, type, year, data.showboxBusy);
			episodeListWhole = !data.showboxBusy && !data.episodes?.partial;
			pendingEpisodeSources = data.episodes?.pendingSources ?? [];
			if (pendingEpisodeSources.length && !data.resumeShareKey) void refreshEpisodeSources(args, pendingEpisodeSources);

			let needsResume = false;
			if (data.episodes) {
				episodes = data.episodes.episodes;
				seasons = data.episodes.seasons;
				// The one asked for, else where the show goes on: the computer picks it (api/watch/resolve, opensOn).
				if (data.startAt) ({ season: resumeSeason, episode: resumeEpisode } = data.startAt);
				activeEpisode = episodes.find((ep) => ep.season === resumeSeason && ep.episode === resumeEpisode) ?? null;
				activeSeason = activeEpisode?.season ?? (seasons.includes(resumeSeason) ? resumeSeason : (seasons[0] ?? 0));
				needsResume = Boolean(activeEpisode) && activeEpisode !== episodes[0];
			}

			loggedIn = Boolean(data.hasToken);
			profileAudio = typeof data.audioLanguage === 'string' && data.audioLanguage !== 'English' ? data.audioLanguage : '';
			lastCopy = data.lastCopy ?? null;
			/** What's known of the title and these copies, and what was picked for it before: first, or the wrong one is picked. */
			const known = (files: FileOption[], ms: number) => atMost(ms, Promise.all([animeKnown, glitchySoon, askKept(files)]));
			profileSubtitle = typeof data.subtitleLanguage === 'string' && data.subtitleLanguage ? data.subtitleLanguage : 'English';
			subtitlesWhenForeign = data.subtitlesWhenForeign === true;
			subtitlesEnglishToo = data.subtitlesEnglishToo !== false;
			if (typeof data.febboxAccount === 'string') {
				febboxAccount = data.febboxAccount;
				// Another account than last time: files noted "360p only" may have been the last
				// account's used-up allowance (its links were still in use for a while). They go.
				try {
					if (localStorage.getItem(FEBBOX_ACCOUNT) !== febboxAccount) {
						for (const key of Object.keys(localStorage)) if (key.startsWith(LOW_ONLY)) localStorage.removeItem(key);
						localStorage.setItem(FEBBOX_ACCOUNT, febboxAccount);
					}
				} catch {}
			}

			if (data.debug) debugInfo = data.debug;

			if (data.episodes) {
				if (!playable(activeEpisode) && resumeEpisode > 0) {
					// Not out yet (SVU S28E7 picked on a TV a week before it aired): says when, and isn't reported.
					const airs = activeEpisode ? notAvailableText(activeEpisode) : '';
					if (airs.startsWith('Airs')) problem = notAFault = `S${resumeSeason}E${resumeEpisode} isn't out yet · ${airs}`;
					else problem = `No source has S${resumeSeason}E${resumeEpisode} right now.`;
					return;
				}
				const ep = activeEpisode;
				const mine = episodeSwitch;
				if (ep) shareKey = ep.shareKey || mainShareKey;
				let early: { key: string; answer: ReturnType<typeof askCopy> } | undefined;
				if (data.resumeShareKey && ep) {
					const finished = finishResumeSources(args, params);
					await known(ep.files, 1000);
					if (lastResolveArgs !== args || mine !== episodeSwitch || ep !== activeEpisode) return;
					// The saved Showbox file starts by its number while the full episode list and the other sources finish loading.
					const savedCopy = data.resumeFid ? ep.files.find((f) => f.fid === data.resumeFid) : null;
					const preferred = loggedIn && startFid === null && !keptSite()?.source && !febboxOut()
						? savedCopy ?? pickFor(ep.files) : null;
					if (preferred && preferred.fid > 0 && !preferred.source && shareOf(preferred) === data.resumeShareKey &&
						(!data.resumeFid || preferred.fid === data.resumeFid) &&
						!lowOnly(preferred.fid) && !isGlitchy(preferred) && !knownEmpty(preferred) && !knownForeign(preferred)) {
						videoTitle = `${data.title} S${ep.season}E${ep.episode}`;
						noteLoading(`resuming S${ep.season}E${ep.episode} from the saved copy (${preferred.source ?? 'Showbox'} ${preferred.quality})`);
						loadingStatus = pm ? p('alt:resuming') : `Resuming S${ep.season}E${ep.episode}…`;
						early = { key: copyId(preferred), answer: askCopy(preferred) };
						const answer = await Promise.race([early.answer, finished.then(() => null)]);
						if (lastResolveArgs !== args || mine !== episodeSwitch || ep !== activeEpisode) return;
						if (answer?.url) {
							activeQuality = preferred.quality;
							activeChoice = preferred;
							debugInfo = answer.debug ?? '';
							streamUrl = answer.url;
							sayIfOnlyDub(preferred);
							void finished.then(ok => { if (ok && lastResolveArgs === args && ep === activeEpisode) checkEpisodeCopies(ep); });
							return;
						}
					}
					if (!await finished) throw new Error(diag('saved copy sources did not finish'));
					if (lastResolveArgs !== args || mine !== episodeSwitch || ep !== activeEpisode) return;
				}
				if (ep) {
					await known(ep.files, 2500);
					if (startsAnywhere(ep.files)) await measureForStart(ep.files);
					if (lastResolveArgs !== args || mine !== episodeSwitch || ep !== activeEpisode) return;
				}
				const probes = ep ? checkEpisodeCopies(ep) : [];
				// Signed out of Febbox: another source's copy first. Picking Showbox's best copy and then
				// finding no sign-in said "Only Showbox has this" though HiAnime and the rest had the
				// episode (So I'm a Spider, So What?, a friend's Catalog, 2026-11-14).
				const others = ep && !data.hasToken ? ep.files.filter((f) => f.source) : [];
				let file = ep ? pickFor(others.length ? others : ep.files) : null;
				if (!file || (!data.hasToken && !file.source)) file = (await firstEpisodeCopy(probes)) ?? file;
				if (mine !== episodeSwitch || ep !== activeEpisode) return;
				if (!ep || !file) {
					problem = currentFiles.some(needsHandoff) ? elsewhereOnly() : NO_SOURCE;
					return;
				}
				videoTitle = `${data.title} S${ep.season}E${ep.episode}`;
				activeQuality = file.quality;
				activeChoice = file;
				// Another source's file needs no Febbox sign-in.
				if (!data.hasToken && !file.source) {
					needsLogin = true;
					return;
				}
				noteLoading(`finding a stream link for ${file.source ?? 'Showbox'} ${file.quality} (S${ep.season}E${ep.episode})`);
				loadingStatus = needsResume
					? (pm ? p('alt:resuming') : `Resuming S${ep.season}E${ep.episode}…`)
					: (pm ? pRandom() : 'Getting stream…');
				const got = await linkFor(ep.files, file, probes, false, early);
				if (mine !== episodeSwitch || ep !== activeEpisode) return;
				const url = got.url;
				// About the copy that plays: the first one looked up may have had nothing ("7Movies has
				// nothing for this right now" showed under Movy's stream).
				if (url || got.debug) debugInfo = got.debug ?? '';
				if (url) {
					activeQuality = got.file.quality;
					activeChoice = got.file;
					streamUrl = url;
					sayIfOnlyDub(got.file);
				} else {
					problem = episodeProblem(got.tried, ep, got.timedOut);
				}
				return;
			}

			// Resolve includes the saved samples so pressing Play never waits on a quality request.
			if (data.sharpness) copySharp = { ...copySharp, ...data.sharpness };
			// A film from another source (Aniwave): the version in the audio picked last, no sign-in.
			const cut = savedMovieCut(currentFiles, requestedCut || data.cutFid, requestedCut ? startParams.get('cut_key') ?? undefined : data.cutKey);
			if ((requestedCut || data.cutFid) && !cut) {
				problem = "That cut can't be played right now. Go back and pick another copy.";
				return;
			}
			if (cut && requestedCut) {
				if (startFid === null) keepSource(cut);
				startFid = null;
				requestedCut = 0;
			}
			await known(currentFiles, 2500);
			if (!cut && startsAnywhere(currentFiles)) await measureForStart(currentFiles);
			if (lastResolveArgs !== args) return;
			const film = startFid === null && cut ? cut : pickFor(currentFiles);
			if (film && hasCuts && !film.source) handPickedFid = film.fid;
			if (!film && currentFiles.some(needsHandoff)) {
				problem = elsewhereOnly();
				return;
			}
			// The server doesn't know this device's saved choices or missing 1080p levels.
			if (film && (film.source || film.fid !== data.fid || (hasCuts && !data.streamUrl) || (isImaxCopy(film) && !data.streamUrl && data.hasToken))) {
				activeQuality = film.quality;
				activeChoice = film;
				noteLoading(`finding a stream link for ${film.source ?? 'Showbox'} ${film.quality}`);
				const got = await linkFor(currentFiles, film);
				if (got.url) {
					activeQuality = got.file.quality;
					activeChoice = got.file;
					streamUrl = got.url;
					if (startedSharper && got.file === startedSharper.f) {
						showQualityToast(`Playing ${got.file.source}'s copy: sharper than Showbox's (${startedSharper.s.mbps} Mbps)`);
						appendDebug(`started on the sharper copy (${startedSharper.s.mbps} Mbps)`);
					}
				} else if (film.source) problem = cantPlay(film.source, got.debug);
				else problem = cantPlay('Showbox', got.debug);
				return;
			}

			// The mini player, on another Showbox copy than the one the computer fetched a link for.
			const start = startFid !== null ? currentFiles.find((f) => f.fid === startFid && !f.source) : null;
			if (start && start.fid !== data.fid) {
				startFid = null;
				const got = await linkFor(currentFiles, start);
				if (got.url) {
					activeQuality = got.file.quality;
					activeChoice = got.file;
					streamUrl = got.url;
					return;
				}
			}
			if (data.streamUrl) {
				streamUrl = data.streamUrl;
				const af = currentFiles.find((f) => f.fid === data.fid);
				activeQuality = af?.quality ?? currentFiles[0]?.quality ?? '';
				activeChoice = af ?? currentFiles[0] ?? null;
			} else {
				// Showbox gave no link (or there's no Febbox sign-in): another source's copy, in the
				// language it's wanted in. Signed out, this used to say "Only Showbox has this" straight
				// away though other sources had the film (a friend's Catalog, 2026-11-14).
				const other = pickFor(currentFiles.filter((f) => f.source));
				const got = other ? await linkFor(currentFiles, other) : null;
				if (got?.url) {
					activeQuality = got.file.quality;
					activeChoice = got.file;
					streamUrl = got.url;
				} else if (!data.hasToken) {
					needsLogin = true;
				} else if (film) {
					problem = "Showbox couldn't load this video. Try again, or pick another source.";
				} else {
					problem = NO_SOURCE;
				}
			}
		} catch (error) {
			const why = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
			appendDebug(diag(`title load failed: ${why}`).slice(0, 400));
			notePlayerEvent(`title load failed: ${why}`);
			problem = "Couldn't load that title.";
			resolveFailed = true;
		} finally {
			// A superseded lookup must not clear the newer one's loading state or stage (for the 60 s
			// report), and a busy/refused retry keeps its loading screen and stage until it runs.
			if (lastResolveArgs === args) {
				if (!retrying) {
					loading = false;
					loadingStatus = '';
					loadingStage = '';
				}
				fetchWatchedEpisodes();
			}
		}
	}

	const ONLY_THE_DUB = 'Only the English dub is available for this episode';
	/** The dub started for someone watching in Japanese: said when there's nothing else. */
	function sayIfOnlyDub(file: FileOption) {
		if (isDub(file) && wantedAudio()[0] !== 'English' && currentFiles.every((f) => isDub(f) || knownEmpty(f))) showQualityToast(ONLY_THE_DUB);
	}

	function showQualityToast(msg: string, ms = 4000) {
		if (qualityToastTimer) clearTimeout(qualityToastTimer);
		qualityToast = msg;
		qualityToastTimer = setTimeout(() => { qualityToast = ''; qualityToastTimer = null; }, ms);
	}

	/**
	 * Another copy of the same video: the subtitles' timing was for the copy before (Showbox's rip
	 * of Diary of a Wimpy Kid: Dog Days and Movy's were far apart, 2026-11-09; the owner had to
	 * press Retime). Back to no delay, and auto-timing starts on this copy, as Retime does. What was
	 * heard of the copy before is kept for it. Not for the same release in another quality (or
	 * another source's alike copy picked for a missing piece's sake: same name): those line up.
	 */
	function timeNewCopy(before: FileOption | null, next: FileOption) {
		if (!subAutoSync || liveMode) return;
		if (before && (before.source ?? '') === (next.source ?? '') && before.name && before.name === next.name) return;
		subSync?.reset();
		subtitleDelay = 0;
		subDelayByHand = false;
		if (next.burnedIn || !subtitlesOn || subtitleCues.length === 0) {
			clearTimeout(timingSubsTimer);
			timingSubs = false;
			return;
		}
		if (!playing && !(streamUrl && isPlaylist(streamUrl)) && !downloadMode) {
			clearTimeout(timingSubsTimer);
			timingSubs = false;
			return;
		}
		clearTimeout(timingSubsTimer);
		timingSubs = timingHere();
		// Up to two minutes of being seen, asked for as it is (see timingNoteShows).
		timingSaidFor = timingKey();
		timingNoteLeft = 6_000;
	}

	/** How often Catalog has changed the copy of what's playing. */
	let copyChanges = { of: '', times: 0 };

	/**
	 * True when the copy's link came and it's loading, false when it had none; undefined when it didn't try or something
	 * else took over. `byItself`: Catalog switched, not you: nothing is remembered. 'planned': one of its own rules did (the
	 * wrong language, a "1080p" file that isn't, Showbox held to 360p), not a copy that broke.
	 */
	async function changeToFile(file: FileOption, byItself: boolean | 'planned' = false): Promise<boolean | undefined> {
		if (byItself && activeFile && !canReplaceCut(activeFile, file)) return false;
		// (Other sources' copies share one fid across episodes: the episode before's isn't this one's.)
		if (!file || needsHandoff(file) || (streamUrl && activeChoice && copyId(file) === copyId(activeChoice) && !oldPicture && !changingQuality)) return;
		// A second selection can supersede a copy that has a URL but has never played.
		const restoring = Boolean(acceptCopy && prevStreamUrl);
		if (restoring) restoreCopy();
		const wasPicked = handPickedSwitch === episodeSwitch;
		const mine = ++episodeSwitch;
		if (wasPicked) handPickedSwitch = mine;
		acceptCopy = null;
		const forEpisode = activeEpisode;
		const stale = () => mine !== episodeSwitch || forEpisode !== activeEpisode;
		// Picked while the episode is still loading (waiting on a slow source): this takes over, and
		// the load's answer is dropped. The source menu used to do nothing then.
		const takingOver = loadingEpisode;
		if (takingOver) {
			loadingEpisode = false;
		}
		// A copy changed by Catalog, not you: sent as a report with why (the player's last events), once a
		// title, so "it keeps changing the file" says which rule did it (a friend's Erased, 2026-12-06).
		// (Not one of Movy's servers for another, or a rule doing its work: those are meant to happen, and came in as
		// problems all the same: Akira's and Bleach's, reports 342 and 346, 2026-12-27. A title changed three times is one.)
		const change = `${videoTitle}|${activeEpisode?.season ?? 0}|${activeEpisode?.episode ?? 0}`;
		if (byItself) copyChanges = { of: change, times: copyChanges.of === change ? copyChanges.times + 1 : 1 };
		if (byItself && activeFile && !liveMode && !movyServer(file) && (byItself !== 'planned' || copyChanges.times === 3)) {
			sendProblemReport(videoTitle || 'A video', {
				error: 'Changed copy by itself',
				times: copyChanges.times,
				from: `${activeFile.source ?? 'Showbox'} ${activeFile.name ?? ''} ${activeFile.quality}`.trim(),
				to: `${file.source ?? 'Showbox'} ${file.name ?? ''} ${file.quality}`.trim(),
				events: playerEvents.slice(-10).map((e) => e.what),
				why: debugInfo.slice(-400),
				kind: 'video'
			});
		}
		streamRefreshes = 0;
		if (stalledOut) { stalledOut = false; problem = ''; }
		if (qualityToast && !byItself) { qualityToast = ''; if (qualityToastTimer) { clearTimeout(qualityToastTimer); qualityToastTimer = null; } }

		// A failed or superseded selection must leave the playing copy's settings alone.
		function acceptSelection() {
			if (stale() || !activeChoice || copyId(activeChoice) !== copyId(file)) return;
			if (switchingCut) {
				playedSeconds = 0;
				playedFrom = -1;
			}
			if (file.burnedIn) subtitlesOn = false;
			if (!fresh && !switchingCut) timeNewCopy(previousChoice, file);
			if (byItself) return;
			preferredQuality = file.quality;
			handPickedFid = file.fid;
			handPickedSwitch = mine;
			rememberPick(file);
		}

		if (qualityTimer) { clearTimeout(qualityTimer); qualityTimer = null; }
		// Nothing to go back to, or carry on from, while the video still holds the episode before.
		const fresh = oldPicture;
		prevStreamUrl = fresh ? '' : streamUrl;
		previousChoice = activeChoice;
		prevQuality = activeQuality;
		changingQuality = true;
		const switchingCut = hasCuts && activeFile && cutOf(activeFile) !== cutOf(file);
		try {
			const data = await linkFor([], file, undefined, true);
			if (stale()) return;
			if (data.url) {
				// The previous video can advance while the source request is outstanding.
				previousPicked = wasPicked;
				previousDebug = debugInfo;
				if (!restoring || streamHasPlayed && !seekAfterLoad) {
					previousTime = fresh ? 0 : playedTo();
					previousPaused = byItself ? userPaused : !fresh && (videoEl?.paused ?? userPaused);
				}
				if (!byItself) handPickedSwitch = mine;
				oldPicture = false;
				if (switchingCut) skipResume = true;
				if (switchingCut && subtitlesOn && !file.burnedIn) {
					cutSubsLanguage = showingLanguage();
					cutSubsOldDuration = duration;
					cutSubsPending = true;
				}
				seekAfterLoad = switchingCut ? 0 : previousTime;
				loadPaused = previousPaused;
				notePlayerEvent(`copy changed${byItself ? ' automatically' : ' by you'} to ${file.source ?? 'Showbox'} ${file.quality} at ${fmt(seekAfterLoad)}`);
				streamUrl = data.url;
				streamNonce++;
				activeQuality = file.quality;
				activeChoice = file;
				acceptCopy = acceptSelection;
				// "… couldn't play this one" from a try before: this one has a link.
				problem = '';
				// (What's said about this copy, not about one tried before.)
				debugInfo = data.debug ?? '';
				qualityTimer = setTimeout(() => {
					if (stale()) return;
					qualityTimer = null;
					if (!prevStreamUrl) return;
					if ((videoEl?.readyState ?? 0) >= 2 && (streamHasPlayed || previousPaused || userPaused)) return copyReady();
					showQualityToast("That file couldn't be played. Try a different one.");
					notePlayerEvent(`copy did not start in 20 s: returning to previous copy at ${fmt(previousTime)}`);
					restoreCopy();
				}, 20000);
				return true;
			} else {
				prevStreamUrl = '';
				// Tried in place of a copy only in other languages, and it had nothing: the next one, or
				// "Only copies in Russian so far" (leaveForeignOnly), not "7Movies couldn't play this".
				if (byItself && triedForLanguage.has(copyKey(file))) {
					moveToLanguage();
					return;
				}
				const gone = !file.source && /No fid|File not found|Share not found|file does not exist|unavailable/i.test(data.debug ?? '');
				const said = file.source
					? cantPlay(file.source, data.debug)
					: gone
						? 'That Showbox copy is no longer available.'
						: data.debug
							? cantPlay('Showbox', data.debug)
							: "Showbox couldn't play this right now.";
				// Something still playing: it carries on, so a passing message, and the stream info
				// stays about it. (It was a red line that never went, and "7Movies has nothing for
				// this right now" under Movy's stream info.)
				if (fresh) {
					problem = said;
					if (data.debug) debugInfo = data.debug;
				} else showQualityToast(said);
				return false;
			}
		} catch (error) {
			if (stale()) return;
			prevStreamUrl = '';
			const why = error instanceof Error ? error.message : String(error);
			appendDebug(diag(`copy switch failed: ${why}`).slice(0, 400));
			if (fresh) problem = "Couldn't switch the quality.";
			else showQualityToast("Couldn't switch to that one.");
			return false;
		} finally {
			if (!stale()) {
				changingQuality = false;
				if (takingOver) fetchWatchedEpisodes();
			}
		}
	}

	/** Counts episode and copy changes: only the latest one's link is used. */
	let episodeSwitch = 0;
	let handPickedSwitch = -1;

	async function playEpisode(ep: Episode) {
		if ((ep === activeEpisode && !problem) || !playable(ep)) return;
		// Left nearly done (the credits skipped to here): its download can go.
		if (duration > 0 && currentTime >= duration * 0.9) finishedDownload();
		const mine = ++episodeSwitch;
		acceptCopy = null;
		// Another episode plays, whatever the one before was doing. A video that reaches its end is paused by the browser,
		// which counted as paused by hand and left the next one standing at 0:00 (4.14.0 to 4.19.0).
		slept = userPaused = loadPaused = false;
		// A skip still settling, or fast-forward on the remote, was for the episode before.
		clearTimeout(jumpTimer);
		pendingJump = null;
		dropScan();
		changingQuality = false;
		if (qualityTimer) { clearTimeout(qualityTimer); qualityTimer = null; }
		prevStreamUrl = '';
		subLoads++;
		subsKey = '';
		// Copies left for a missing piece were this episode's.
		copiesLeft.clear();
		if (!loadingEpisode && !oldPicture) saveProgress();
		// The episode before stops here and now. It used to play on while the next one's link was
		// fetched (Movy: up to 50 s), under the next one's name — and its place was saved as the
		// next one's (Dungeon Meshi E6 marked 98% watched from E5's position).
		// (Marked as switching first, or the pause would count as you pausing.)
		skipResume = true;
		switchingEpisode = true;
		switchFromSrc = videoEl?.currentSrc ?? '';
		oldPicture = true;
		videoEl?.pause();
		hlsInstance?.stopLoad();
		// Its pieces fetched ahead would only take the line from the next one's first piece.
		stopFetchingAhead();
		// The mini player stays open for the next episode (its next button is how it got here). Only
		// the browser's own one, showing the video itself, closes.
		if (inPiP && !pipVideo) cleanupPiP();
		lastCastKey = '';

		// Subtitles on carry on to the next episode, however they went on (owner: "if the user has
		// captions on in a previous episode … they are gonna want them on"). Ones that went on by
		// themselves don't go on over the dub, unless they're captions.
		const prevSub = pendingSub && !captionsOffForShow()
			? { fileName: pendingSub.fileName, language: pendingSub.language, delay: subtitleDelay }
			: subtitlesOn && activeSubFileName && (!subsAuto || !hearingDub() || /\bCC\b|SDH/i.test(activeSubFileName))
			? { fileName: activeSubFileName, language: showingLanguage(), delay: subtitleDelay }
			: undefined;
		pendingSub = null;

		activeEpisode = ep;
		loadingEpisode = true;
		noteLoading(`preparing copies of S${ep.season}E${ep.episode}`);
		const probes = checkEpisodeCopies(activeEpisode);
		if (ep.season !== activeSeason) activeSeason = ep.season;
		problem = '';
		stalledOut = false;
		streamRefreshes = 0;
		skipBase = [];
		skipLookupKey = '';
		const baseTitle = bareTitle();
		// Its name at the top straight away, as the episode list already shows.
		videoTitle = `${baseTitle} S${ep.season}E${ep.episode}`;
		// (What the library keeps about its copies was asked while the one before played: rarely a wait.)
		await atMost(400, askKept(ep.files));
		await measureForStart(ep.files, ep.shareKey || mainShareKey);
		if (mine !== episodeSwitch) return;
		let file = pickFor(ep.files);
		if (!file || (!loggedIn && !file.source)) file = (await firstEpisodeCopy(probes)) ?? file;
		if (mine !== episodeSwitch) return;
		if (!file || (!loggedIn && !file.source)) {
			loadingEpisode = false;
			loadingStage = '';
			problem = episodeProblem([], ep);
			return;
		}
		// From here on everything (stream, qualities, subtitles) uses this episode's share.
		shareKey = ep.shareKey || mainShareKey;

		// Started: Continue Watching shows this episode from now, even if it's left straight away
		// (a place already saved in it is kept).
		if (showType === 'tv') {
			fetch(progressEndpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ title: baseTitle, type: 'tv', season: ep.season, episode: ep.episode, currentTime: 0, duration: 0, posterUrl: watchPosterUrl, ...progressIdentity() }),
				keepalive: true
			}).catch(() => {});
		}

		currentTime = 0;
		duration = 0;
		bufferedEnd = 0;
		seekTarget = -1;
		seekPreview = -1;
		febboxSubs = [];
		noSubs();

		try {
			noteLoading(`finding a stream link for ${file.source ?? 'Showbox'} ${file.quality} (S${ep.season}E${ep.episode})`);
			const data = await linkFor(ep.files, file, probes);
			// Another episode was picked meanwhile: that one carries on, this answer is dropped.
			if (mine !== episodeSwitch) return;
			if (data.url) {
				oldPicture = false;
				streamUrl = data.url;
				streamNonce++;
				activeQuality = data.file.quality;
				activeChoice = data.file;
				// What's said about the copy that plays (the others' "nothing here" isn't about it).
				debugInfo = data.debug ?? '';
				sayIfOnlyDub(data.file);
				fetchSubtitles(prevSub);
			} else {
				problem = episodeProblem(data.tried, ep, data.timedOut);
				if (data.debug) debugInfo = data.debug;
			}
		} catch (error) {
			if (mine === episodeSwitch) {
				const why = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
				appendDebug(diag(`episode load failed: ${why}`).slice(0, 400));
				notePlayerEvent(`episode load failed: ${why}`);
				problem = "Couldn't load the episode.";
			}
		} finally {
			if (mine === episodeSwitch) {
				loadingEpisode = false;
				loadingStage = '';
				fetchWatchedEpisodes();
			}
		}
	}

	async function doSearch(q: string) {
		q = q.trim();
		if (!q) {
			results = [];
			searched = false;
			return;
		}
		searching = true;
		problem = '';
		try {
			const resp = await fetch(`/api/watch/search?q=${encodeURIComponent(q)}`);
			if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
			results = await resp.json();
			searched = true;
		} catch (error) {
			appendDebug(diag(`search failed: ${error instanceof Error ? error.message : String(error)}`).slice(0, 300));
			problem = "The search didn't work. Try again in a moment.";
		} finally {
			searching = false;
		}
	}

	async function watchResult(result: Result) {
		resolving = true;
		loadingStatus = pm ? pRandom() : 'Searching for title…';
		videoTitle = result.title;
		resumeSeason = resumeEpisode = 0;
		await resolve(result.title, result.type, '');
		resolving = false;
	}

	function wrongShow() {
		const searchTitle = lastResolveArgs?.title ?? bareTitle();
		if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
		streamUrl = '';
		videoTitle = '';
		problem = '';
		debugInfo = '';
		episodes = [];
		seasons = [];
		movieFiles = [];
		inCinemas = false;
		stopEpisodeChecks();
		activeEpisode = null;
		needsLogin = false;
		loading = false;
		query = searchTitle;
		isAuto = false;
		doSearch(searchTitle);
	}

	// Waits on the app's word, not popup.closed (Google's sign-in page makes it look closed early).
	async function loginToFebbox() {
		const asked = Date.now();
		const popup = window.open('https://www.febcloud.com/login', '_blank');
		if (!popup) {
			problem = "The sign-in window couldn't be opened";
			notAFault = problem;
			return;
		}
		const outcome = await signInOutcome('main', asked, popup);
		if (outcome?.result === 'closed') {
			problem = 'No account was added: the login window closed before Febbox logged in.';
			notAFault = problem;
			return;
		}
		const result = await fetch('/api/watch/sync-cookies', { method: 'POST' })
			.then((r) => r.json())
			.catch(() => null);
		if (result?.signedIn === false) {
			problem = "Febbox didn't log you in. Check the email and password, and try again.";
			// A sign-in problem; the video or its source isn't the fault (report #258).
			notAFault = problem;
			return;
		}
		if (lastResolveArgs) resolve(lastResolveArgs.title, lastResolveArgs.type, lastResolveArgs.year, lastResolveArgs.tmdb);
	}

	/* --------------------------------------------------------------- kept while away */

	// The window's title is set here, not by <svelte:head>: kept out of sight, the player mustn't
	// name the page that's open.
	$effect(() => {
		const title = `${videoTitle ? `${videoTitle} · ` : ''}Watch · Catalog`;
		if (!away) document.title = title;
	});

	/**
	 * Left or closed: friends stop seeing this as watching now (online.ts `noteStopped`). It stayed
	 * up minutes after, and the kept player waits half an hour (owner, 2026-11-15). The next saved
	 * place says it again when it's watched again.
	 */
	function sayStopped() {
		fetch('/api/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stopped' }), keepalive: true }).catch(() => {});
	}
	// (onMount's undo, not onDestroy: that also runs while the page is drawn on the server.)
	onMount(() => sayStopped);

	/** Playing (or about to) when it was left: plays on when it's shown again. */
	let playOnReturn = false;
	$effect(() => {
		const hidden = away;
		untrack(() => {
			if (hidden) {
				if (videoEl) videoEl.autoplay = false;
				if (videoTitle && !inPiP) sayStopped();
				playOnReturn = Boolean(videoEl && !videoEl.paused) || ((loading || resolving || loadingEpisode) && !userPaused);
				if (videoEl && !videoEl.paused && !inPiP) {
					userPaused = true;
					videoEl.pause();
				}
				showSettings = showCaptions = showFilePicker = false;
				if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
			} else if (playOnReturn) {
				playOnReturn = false;
				userPaused = false;
				loadPaused = false;
				videoEl?.play().catch(() => {});
			}
		});
	});

	// What the root layout needs to keep this player, and Now playing to name it.
	$effect(() => {
		const kept = keptPlayer.current;
		if (!kept) return;
		// (Not once it's into its closing credits: leaving then ends it, with no Now playing.)
		// (Nor another site's player: nothing here could pause it.)
		kept.keepable = !tvMode && !miniMode && !liveMode && !needsLogin && !storyOver && Boolean(streamUrl || loading || resolving);
		kept.title = bareTitle();
		kept.poster = watchPosterUrl;
		kept.season = showType === 'tv' ? (activeEpisode?.season ?? 0) : 0;
		kept.episode = showType === 'tv' ? (activeEpisode?.episode ?? 0) : 0;
	});

	/**
	 * The address says what's playing from now on, for Now playing, Back and a reload: they opened the episode the player
	 * had been opened on, two episodes later too.
	 */
	function playingAt(params: URLSearchParams) {
		const kept = keptPlayer.current;
		const search = `?${params}`;
		if (!kept || kept.search === search) return;
		kept.search = search;
		replaceState(`/watch${search}`, { ...page.state, watching: search });
	}
	// (Nor "from the start", or the mini player's place and speed, once it has begun.)
	$effect(() => {
		if (away || miniMode || sportsMode || !streamUrl) return;
		const ep = showType === 'tv' ? activeEpisode : null;
		untrack(() => {
			const params = new URLSearchParams(keptPlayer.current?.search);
			// (Found with the player's own search: it has no title.)
			if (!params.has('title')) return;
			for (const key of ['over', 'place', 'rate']) params.delete(key);
			if (ep && (params.get('resume_s') !== String(ep.season) || params.get('resume_e') !== String(ep.episode))) {
				params.set('resume_s', String(ep.season));
				params.set('resume_e', String(ep.episode));
				// (A copy picked was the other episode's.)
				for (const key of ['fid', 'copy', 'cut_fid', 'cut_key']) params.delete(key);
			}
			playingAt(params);
		});
	});

	function backToSearch() {
		streamUrl = '';
		videoTitle = '';
		problem = '';
		debugInfo = '';
		episodes = [];
		seasons = [];
		movieFiles = [];
		inCinemas = false;
		stopEpisodeChecks();
		activeEpisode = null;
		needsLogin = false;
		loading = false;
		noSubs();
		showSettings = false;
		showCaptions = false;
		febboxSubs = [];
		episodeNames = {};
	}
</script>

<svelte:window onkeydown={handleKeyDown} />

<!-- Where the video comes from, and the other copies (the top bar's, and the mini player's). -->
{#snippet filePicker()}
	<div class="file-pick-wrap">
		<button
			type="button"
			class="bar-btn file-pick-btn"
			onclick={() => {
				showFilePicker = !showFilePicker;
				// One menu open at a time (on a TV two at once were in each other's way).
				if (showFilePicker) showSettings = showCaptions = false;
				if (showFilePicker) void sharpnessForMenu();
			}}
		>
			{activeFile && playingCopy(activeFile) ? [showType === 'movie' ? movieCopyLabel(activeFile, cutLabels, inCinemas) : '', fileLabel(activeFile), sourceLabel(activeFile)].filter(Boolean).join(' · ') : 'Sources'}
			<Icon name="chevron-down" size={14} class={['file-arrow', showFilePicker && 'open']} />
		</button>
		{#if showFilePicker}
			<div class="popup popup-files" use:fixedMenu>
				{#if cameraWarning}<p class="file-warning" role="status">{cameraWarning}</p>{/if}
				{#each groupedFiles as group, gi (group.key)}
					<p class="popup-label" class:popup-group-sep={gi > 0}>{groupedFiles.length > 1 ? group.label : 'Sources'}</p>
					{#each group.files as f (copyId(f))}
						{#if inYouTube && videoFromShare(f.shareKey)}
							<a class="popup-item" href={youtubePage(videoFromShare(f.shareKey)!)} rel="external" onclick={() => videoEl?.pause()}>{sourceLabel(f)} · Open in YouTube</a>
						{:else if needsHandoff(f)}<span class="popup-item">{sourceLabel(f)} · Only on the computer</span>
						{:else}
						<button
							class="popup-item"
							class:active={playingCopy(f)}
							onclick={() => { changeToFile(f); showFilePicker = false; }}
						>
							{#if playingCopy(f)}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
							<span class="sub-name-row">
								<span class="sub-name-text">{[showType === 'movie' ? movieCopyLabel(f, cutLabels, inCinemas) : '', fileRowLabel(f, groupedFiles.length > 1)].filter(Boolean).join(' · ')}{#if knownMbps(f)}{' · '}<span class="copy-mbps" title={copySharp[copyKey(f)]?.from === 'played' ? 'Measured during playback' : 'An estimate, from parts of the video'}>{copySharp[copyKey(f)]?.from === 'played' ? '' : '≈ '}{knownMbps(f)} Mbps</span>{/if}</span>
								{#if sharpestKey === copyKey(f)}<span class="sub-source-badge sharpest">Sharpest</span>{/if}
								{#if hasImaxLabel(f.name)}<span class="sub-source-badge">IMAX</span>{/if}
								<span class="sub-source-badge">{sourceLabel(f)}</span>
							</span>
						</button>
						{/if}
					{/each}
				{/each}
				{#each pendingSourceNames as name (name)}
					<span class="popup-item checking-label" role="status"><span class="spin-inline" aria-hidden="true"></span><span class="sub-source-badge">{name}</span> Loading…</span>
				{/each}
			</div>
		{/if}
	</div>
{/snippet}


{#if streamUrl || needsLogin || liveWaitFor !== null}
	<!-- ============================================================= PLAYER VIEW -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="player-page"
		class:mini={miniMode}
		class:has-sidebar={!miniMode && (castOpen || (showType === 'tv' && seasons.length > 0 && sidebarOpen))}
		class:hide-cursor={(isFullscreen || windowFillsScreen) && cursorIdle && !showControls && playing}
		bind:this={playerPageEl}
		data-tv-player={streamUrl ? '' : undefined}
		onmousemove={wakeCursor}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="player-bar"
			class:bar-hidden={(isFullscreen || tvMode) && !showControls}
			onmouseenter={() => { showControls = true; if (controlsTimer) clearTimeout(controlsTimer); }}
			onmouseleave={scheduleHide}
		>
			<button type="button" class="bar-btn" onclick={goBack}><Icon name="arrow-left" size="1em" inline /> Back</button>
			<h1 class="player-title" data-no-translate>{videoTitle}</h1>

			{#if liveMode}
				{#if liveWaitFor === null}<span class="live-badge">LIVE</span>{/if}
				<!-- The game's channels, where the files would be. -->
				<div class="file-pick-wrap">
					<button
						type="button"
						class="bar-btn file-pick-btn"
						disabled={!liveGame || liveGame.channels.length < 2}
						onclick={() => {
							showFilePicker = !showFilePicker;
							if (showFilePicker) showSettings = showCaptions = false;
						}}
					>
						{liveNow.name || `Channel ${liveNow.id}`}
						{#if liveGame && liveGame.channels.length > 1}
							<Icon name="chevron-down" size={14} class={['file-arrow', showFilePicker && 'open']} />
						{/if}
					</button>
					{#if showFilePicker && liveGame}
						<div class="popup popup-files" use:fixedMenu>
							<p class="popup-label">Channels showing it</p>
							{#each liveGame.channels as channel}
								<button class="popup-item" class:active={liveNow.id === channel.id} onclick={() => switchLiveChannel(channel)}>
									{#if liveNow.id === channel.id}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
									<span class="sub-name-text">{channel.name}</span>
								</button>
							{/each}
						</div>
					{/if}
				</div>
				<span class="live-star"><LiveStar saved={liveSaved} label={videoTitle} onclick={toggleLiveSaved} /></span>
			{/if}

			{#if replayMode && replayVersions.length}
				<span class="live-badge replay-badge">REPLAY</span>
				<div class="file-pick-wrap">
					<button
						type="button"
						class="bar-btn file-pick-btn"
						disabled={replayVersions.filter(Boolean).length < 2}
						onclick={() => {
							showFilePicker = !showFilePicker;
							if (showFilePicker) showSettings = showCaptions = false;
						}}
					>
						{replayVersions[replayVersion] ?? 'Replay'}
						{#if replayVersions.filter(Boolean).length > 1}
							<Icon name="chevron-down" size={14} class={['file-arrow', showFilePicker && 'open']} />
						{/if}
					</button>
					{#if showFilePicker}
						<div class="popup popup-files" use:fixedMenu>
							<p class="popup-label">Versions</p>
							{#each replayVersions as label, at (at)}
								{#if label}
									<button class="popup-item" class:active={replayVersion === at} onclick={() => startReplay(at)}>
										{#if replayVersion === at}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
										<span class="sub-name-text">{label}</span>
									</button>
								{/if}
							{/each}
						</div>
					{/if}
				</div>
			{/if}

			<!-- Shown even with one file, so it always says where the video comes from. -->
			{#if currentFiles.length > 0}
				{@render filePicker()}
			{/if}

			{#if canDownload}
				<button type="button" class="bar-btn" class:active={showDownloadMenu} onclick={() => (showDownloadMenu ? (showDownloadMenu = false) : openDownload())}>Download</button>
			{/if}

			{#if !sportsMode}
				<button
					type="button"
					class="bar-btn cast-btn"
					class:active={castOpen}
					aria-expanded={castOpen}
					onclick={toggleCredits}
				>Credits</button>
			{/if}

			{#if showType === 'tv' && seasons.length > 0}
				<button
					type="button"
					class="bar-btn episodes-btn"
					onclick={toggleEpisodes}
				>{sidebarOpen ? (pm ? p('alt:Hide episodes') : 'Hide episodes') : (pm ? p('Episodes') : 'Episodes')}</button>
			{/if}

			<!-- (Autoplay, Auto-skip and Autosync are in the settings menu.) -->

			{#if sportsMode}
				<!-- (Nothing of the library's for a live channel or a replay.) -->
			{:else if !loggedIn && canSignInHere()}
				<button type="button" class="bar-btn login-btn" onclick={loginToFebbox}>Log in</button>
			{/if}

			{#if sportsMode}
				<!-- -->
			{:else if libraryEntryId}
				<a href="/entry/{libraryEntryId}" class="bar-btn in-library-btn">{pm ? p('alt:In library') : 'In library'}</a>
				{#if libraryEntryStatus && libraryEntryStatus !== 'completed'}
					<button type="button" class="bar-btn mark-watched-btn" onclick={markCompletedByHand}><Icon name="check" size="1em" inline /> Mark as completed</button>
				{/if}
			{:else}
				<button
					type="button"
					class="bar-btn add-btn"
					disabled={addingToLibrary}
					onclick={addToLibraryQuick}
				>{#if !addingToLibrary}<Icon name="plus" size="1em" />{/if}{addingToLibrary ? (pm ? p('alt:Adding…') : 'Adding…') : (pm ? p('Add to library') : 'Add to library')}</button>
			{/if}
		</div>

		{#if problem}
			<p class="player-error">
				{problem}
				{#if stalledOut}
					<button type="button" class="retry-btn" onclick={retryStream}>Retry</button>
				{/if}
			</p>
		{/if}

		<!-- The episode and cast lists count as the player too: their buttons sit in the top bar
			 right above them, and the bar has to stay up on the way there in full screen. -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="player-body"
			onmousemove={showControlsBriefly}
			ontouchstart={showControlsBriefly}
			onmouseleave={() => {
				if (playing && !showSettings && !showCaptions && !showFilePicker) showControls = false;
			}}
		>
			{#if showType === 'tv' && seasons.length > 0 && sidebarOpen && !miniMode}
				<aside class="sidebar">
					<!-- its own Hide, always showing (the top bar's goes with the controls) -->
					<div class="sidebar-head">
						<span class="sidebar-label">Episodes</span>
						<button type="button" class="sidebar-hide" onclick={toggleEpisodes} title="Hide the episode list">
							<Icon name="chevron-left" size={16} />
							Hide
						</button>
					</div>
					<div class="season-tabs">
						{#each playerSeasons as s (s)}
							<button
								type="button"
								class="season-tab"
								class:active={activeSeason === s}
								onclick={() => (activeSeason = s)}
							>{s === 0 ? 'Specials' : `S${s}`}</button>
						{/each}
					</div>
					<ul class="episode-list">
						{#if activeSeason === 0}
							{#each showFilms as film (film.id)}
								<li class="has-more ep-li">
									<a
										class="ep-btn ep-extra"
										class:watched={Boolean(film.watched)}
										href={filmHref(film)}
										oncontextmenu={(e) => openFilmMenu(e, film)}
									>
										<span class="ep-extra-tag">Movie</span>
										<span class="ep-name" title={film.title} data-no-translate>{shortFilmTitle(film.title)}</span>
										{#if film.year}<span class="ep-extra-year">{film.year}</span>{/if}
									</a>
									<MoreButton onopen={(e) => openFilmMenu(e, film)} label="Movie options" />
								</li>
							{/each}
						{/if}
						{#each seasonEpisodes as ep (`${ep.season}-${ep.episode}`)}
							{@const epPct = watchedEpisodeMap.get(`${ep.season}-${ep.episode}`) ?? 0}
							<li class="has-more ep-li">
								<button
									type="button"
									class="ep-btn"
									class:playing={activeEpisode === ep}
									class:watched={epPct >= 0.9}
									class:partial={epPct > 0.02 && epPct < 0.9}
									class:unavailable={!playable(ep)}
									title={playable(ep) ? undefined : notAvailableText(ep)}
									disabled={!playable(ep)}
									onclick={() => playEpisode(ep)}
									oncontextmenu={(e) => openEpMenu(e, ep)}
								>
									<span class="ep-num">E{ep.episode}</span>
									{#if nameOf(ep) && !isUnnamed(nameOf(ep)!)}
										<span class="ep-name" data-no-translate>{nameOf(ep)}</span>
									{/if}
									{#if !playable(ep)}
										<span class="ep-missing">{notAvailableText(ep)}</span>
									{/if}
								</button>
								<MoreButton onopen={(e) => openEpMenu(e, ep)} label="Episode options" />
							</li>
							{#each extras?.get(ep.episode) ?? [] as extra (extra.key)}
								<li class="has-more ep-li">
									{#if extra.kind === 'Movie'}
										<a
											class="ep-btn ep-extra"
											class:watched={Boolean(extra.film.watched)}
											href={filmHref(extra.film)}
											title="{extra.film.title} ({extra.year})"
											oncontextmenu={(e) => openFilmMenu(e, extra.film)}
										>
											<span class="ep-extra-tag">Movie</span>
											<span class="ep-name" data-no-translate>{shortFilmTitle(extra.film.title)}</span>
											<span class="ep-extra-year">{extra.year}</span>
										</a>
										<MoreButton onopen={(e) => openFilmMenu(e, extra.film)} label="Movie options" />
									{:else}
										{@const ovaPct = watchedEpisodeMap.get(`0-${extra.ep.episode}`) ?? 0}
										<button
											type="button"
											class="ep-btn ep-extra"
											class:playing={activeEpisode === extra.ep}
											class:watched={ovaPct >= 0.9}
											class:partial={ovaPct > 0.02 && ovaPct < 0.9}
											disabled={!playable(extra.ep)}
											onclick={() => playEpisode(extra.ep)}
											oncontextmenu={(e) => openEpMenu(e, extra.ep)}
											title="Watch OVA / Special ({extra.year})"
										>
											<span class="ep-extra-tag">Special</span>
											<span class="ep-name" data-no-translate={nameOf(extra.ep) && !isUnnamed(nameOf(extra.ep)!) ? '' : undefined}>{nameOf(extra.ep) ?? `Special ${extra.ep.episode}`}</span>
											<span class="ep-extra-year">{extra.year}</span>
										</button>
										<MoreButton onopen={(e) => openEpMenu(e, extra.ep)} label="OVA options" />
									{/if}
								</li>
							{/each}
						{/each}
					</ul>
				</aside>
				{#if epMenu}
					{@const ep = epMenu.ep}
					{@const seen = (watchedEpisodeMap.get(`${ep.season}-${ep.episode}`) ?? 0) >= 0.9}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<div class="ctx-backdrop" onclick={() => (epMenu = null)} oncontextmenu={(e) => { e.preventDefault(); epMenu = null; }}></div>
					<div class="ctx-menu ctx-dark" use:fitOnScreen style="left: {epMenu.x}px; top: {epMenu.y}px;">
						<button type="button" onclick={() => { epMenu = null; playEpisode(ep); }}>{ep.season || !nameOf(ep) ? `Play S${ep.season}E${ep.episode}` : `Play ${nameOf(ep)}`}</button>
						<hr />
						{#if seen}
							<button type="button" onclick={() => markEps([ep], false)}>Mark as not watched</button>
						{:else}
							<button type="button" onclick={() => markEps([ep], true)}>Mark as watched</button>
						{/if}
						{#if ep.season === activeSeason}
							<button type="button" onclick={() => markEps(upTo(ep), true)}>Mark watched up to here</button>
						{/if}
						<button type="button" onclick={() => markEps(episodes.filter((x) => x.season === ep.season), true)}>
							{ep.season ? `Mark season ${ep.season} watched` : 'Mark all specials watched'}
						</button>
						<hr />
						<button type="button" onclick={() => markEps(episodes.filter((x) => x.season === ep.season), false)}>
							{ep.season ? `Mark season ${ep.season} not watched` : 'Mark all specials not watched'}
						</button>
					</div>
				{/if}
				{#if filmMenu}
					{@const film = filmMenu.film}
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
					<div class="ctx-backdrop" onclick={() => (filmMenu = null)} oncontextmenu={(e) => { e.preventDefault(); filmMenu = null; }}></div>
					<div class="ctx-menu ctx-dark" use:fitOnScreen style="left: {filmMenu.x}px; top: {filmMenu.y}px;">
						<button type="button" onclick={() => { const f = film; filmMenu = null; window.location.assign(filmHref(f)); }}>
							Play {shortFilmTitle(film.title)}
						</button>
						<hr />
						{#if !film.completed}
							<button type="button" onclick={() => markFilm(film, !film.watched)}>{film.watched ? 'Mark as not watched' : 'Mark as watched'}</button>
							<hr />
						{/if}
						<button type="button" onclick={() => { const id = film.id; filmMenu = null; window.location.assign(`/title/tmdb/${encodeURIComponent(`movie:${id}`)}`); }}>
							View details
						</button>
					</div>
				{/if}
			{/if}

			<div class="video-area">
				{#if qualityToast}
						<div style:top={toastTop} class="quality-toast">{qualityToast}</div>
					{:else if timingNoteShows}
						<div style:top={toastTop} class="quality-toast timing-note">Timing subtitles to the video…</div>
					{:else if timingLive && subtitlesOn}
						<div style:top={toastTop} class="quality-toast timing-note">Timing captions to the commentary…</div>
					{:else if autoCaptionMakingHere}
						<div style:top={toastTop} class="quality-toast timing-note" role="status">{autoCaptionStatus()}</div>
					{/if}
					{#if glitchHint && !miniMode}
						<div class="glitch-hint" role="status">
							<span>This video file may have visual glitches.</span>
							{#if listedFiles.length > 1}
								<button
									type="button"
									class="glitch-hint-btn"
									onclick={() => {
										glitchHint = false;
										showControls = true;
										showFilePicker = true;
										void sharpnessForMenu();
									}}
								>Switch source</button>
							{/if}
							<button type="button" class="glitch-hint-close" aria-label="Dismiss" onclick={() => (glitchHint = false)}><Icon name="x" size={14} /></button>
						</div>
					{/if}
				{#snippet videoClicks()}
					<!-- click-to-play / double-click-fullscreen layer -->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<div
						class="click-layer"
						role="button"
						tabindex="-1"
						onclick={handleVideoClick}
						ondblclick={handleVideoDblClick}
					></div>
				{/snippet}
				{#snippet transport()}
					<!-- custom controls overlay -->
					<div class="controls" class:visible={showControls}>
						<!-- progress bar (on a TV it can be highlighted: left and right skip, up goes to Skip Intro / Next Episode when showing, else the top bar) -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<div
							class="progress-wrap"
							tabindex={tvMode ? 0 : undefined}
							data-tv-up=".skip-btn, .next-ep-btn || .player-bar button, .player-bar a"
							onmousedown={(e) => { if (!liveMode) onProgressDown(e); }}
							onmousemove={(e) => { if (!liveMode) onProgressHover(e); }}
							onmouseleave={() => (hoverPct = -1)}
						>
							{#if previewPct >= 0 && duration > 0}
								<div class="scrub-preview" style:left="clamp(84px, {previewPct}%, calc(100% - 84px))">
									<canvas bind:this={thumbCanvas} width="192" height="108"></canvas>
									<span class="scrub-time">{fmt((previewPct / 100) * duration)}</span>
								</div>
							{/if}
							<div class="progress-bar" bind:this={progressBarEl}>
								<!-- Downloaded onto the computer (lighter), under what the player holds itself. -->
								{#if duration > 0}
									{#each heldRanges as range}
										<div class="prog-held" style:left="{(range.start / duration) * 100}%" style:width="{((Math.min(range.end, duration) - range.start) / duration) * 100}%"></div>
									{/each}
								{/if}
								<div class="prog-buffered" style:width="{bufferedPct}%"></div>
								<!-- Intros and credits sit under the played part, so it shows how far into them you are. -->
								{#if duration > 0}
									{#each skipSegments as seg}
										<div
											class="prog-segment"
											style:left="{(seg.start / duration) * 100}%"
											style:width="{((Math.min(seg.end, duration) - seg.start) / duration) * 100}%"
										></div>
									{/each}
								{/if}
								<div class="prog-played" style:width="{liveMode ? 100 : displayPct}%"></div>
								{#if !liveMode}<div class="prog-handle" style:left="{displayPct}%" class:dragging={seeking}></div>{/if}
								<!-- Dragging or fast-forwarding: where you were, so it's easy to find again. -->
								{#if seekPreview >= 0 && duration > 0}
									<div class="prog-was" style:left="{progressPct}%">
										<span class="prog-was-time">{fmt(currentTime)}</span>
									</div>
								{/if}
							</div>
						</div>

						<!-- button row (on a TV, up goes from here to the progress bar, past Skip Intro sitting on it) -->
						<div class="ctrl-row" data-tv-up=".progress-wrap">
							<button class="ctrl-btn" onclick={togglePlay} title={playing ? 'Pause (k)' : 'Play (k)'}>
								{#if playing}
									<Icon name="pause" size={28} filled />
								{:else}
									<Icon name="play" size={28} filled />
								{/if}
							</button>

							<button class="ctrl-btn" onclick={() => skip(-10)} title="Back 10s">
								<Icon name="rotate-ccw" size={22}><text x="12" y="16" text-anchor="middle" font-size="8" font-weight="700" font-family="sans-serif" fill="currentColor" stroke="none">10</text></Icon>
							</button>

							<button class="ctrl-btn" onclick={() => skip(10)} title="Forward 10s">
								<Icon name="rotate-cw" size={22}><text x="12" y="16" text-anchor="middle" font-size="8" font-weight="700" font-family="sans-serif" fill="currentColor" stroke="none">10</text></Icon>
							</button>

							{#if miniMode && showType === 'tv' && previousEpisode()}
								<button
									class="ctrl-btn"
									disabled={loadingEpisode}
									onclick={() => { const ep = previousEpisode(); if (ep) playEpisode(ep); }}
									title="Previous episode"
								>
									<Icon name="skip-back" size={24} filled />
								</button>
							{/if}

							{#if upcomingEp}
								{@const next = upcomingEp}
								<button
									class="ctrl-btn"
									disabled={loadingEpisode}
									onclick={() => playEpisode(next)}
									title="Next episode: S{next.season}E{next.episode}"
								>
									<Icon name="skip-forward" size={24} filled />
								</button>
							{/if}

							<div class="vol-group">
								<button class="ctrl-btn" onclick={toggleMute} title={muted ? 'Unmute (m)' : 'Mute (m)'}>
									{#if muted || volume === 0}
										<Icon name="volume-off" size={22} />
									{:else if volume < 0.5}
										<Icon name="volume-low" size={22} />
									{:else}
										<Icon name="volume-high" size={22} />
									{/if}
								</button>
								<div class="vol-slider">
									<input type="range" {@attach letsGo} min="0" max="1" step="0.005" value={muted ? 0 : soundBlocked ? Math.min(volume, 1) : sliderOf(volume)} oninput={setVol} ondblclick={resetVol} onpointerdown={volDragStart} title={soundBlocked ? "This source can't go louder than 100%" : volTip.showing ? undefined : `Volume ${Math.round(volume * 100)}% (double-click for 100%)`} />
								</div>
								<span class="vol-tip" class:showing={volTip.showing} style:left="{volTip.x}px" aria-hidden="true">{muted ? 0 : Math.round(volume * 100)}%</span>
							</div>

							{#if liveMode}
								{#if liveBehind > 15}
									<button type="button" class="go-live" onclick={goLive} title="Back to live">{fmt(liveBehind)} behind · Go live</button>
								{:else}
									<span class="time-display live-now"><span class="live-dot"></span>Live</span>
								{/if}
							{:else}
								<span class="time-display">{fmt(seekPreview >= 0 ? seekPreview / 100 * duration : seekTarget >= 0 ? seekTarget / 100 * duration : currentTime)} / {fmt(duration)}</span>
							{/if}

							<div class="ctrl-spacer"></div>

								<!-- Subtitles, their timing and the audio track: one button, one menu (2026-11-15). -->
								<button
									class="ctrl-btn"
									class:active={subtitlesOn}
									onclick={() => (showCaptions ? (showCaptions = false) : openSubtitleMenu())}
									title="Subtitles and audio (c: subtitles on or off)"
								>
									<Icon name="captions" size={22} />
								</button>

								<button
									class="ctrl-btn"
									class:active={showSettings}
									onclick={() => { showSettings = !showSettings; showCaptions = false; }}
									title="Settings"
								>
									<Icon name="settings" size={22} />
								</button>

								<button class="ctrl-btn pip-btn" onclick={togglePiP} disabled={pipOpening} title="Picture in picture">
									<Icon name="pip" size={22} />

								</button>

							<button class="ctrl-btn fs-btn" onclick={toggleFS} title={isFullscreen ? 'Exit fullscreen (f)' : 'Fullscreen (f)'}>
								{#if isFullscreen}
									<Icon name="minimize" size={22} />
								{:else}
									<Icon name="maximize" size={22} />
								{/if}
							</button>
						</div>
					</div>
				{/snippet}
				{#if needsLogin}
					<div class="login-prompt">
						{#if canSignInHere()}
							<p>Only Showbox has this. Log in to Febbox (free) to watch it.</p>
							<button type="button" class="login-action" onclick={loginToFebbox}>
								Log in with Google
							</button>
						{:else}
							<p>Only Showbox has this. To watch it, log in to Febbox (free) on the computer, in Settings → Services.</p>
						{/if}
					</div>
				{:else}
					{#if loadingEpisode}
						<p class="player-status">Loading episode…</p>
					{/if}
					{#if liveWaitFor !== null}
						<div class="live-wait">
							<p class="live-wait-title">{liveGame?.title ?? videoTitle}</p>
							<p class="live-wait-when">
								{startsText(liveWaitFor, liveClock)} · {untilText(liveWaitFor, liveClock)}
							</p>
							<div class="live-wait-actions">
								<button type="button" class="btn btn-primary" bind:this={liveWaitButton} onclick={watchLiveNow}>{liveNow.name ? `Watch ${liveNow.name} now` : 'Watch now'}</button>
								<button type="button" class="btn" onclick={toggleLiveSaved}>{liveSaved ? 'Saved' : 'Save for later'}</button>
							</div>
							<p class="live-wait-note">Plays by itself when it starts</p>
						</div>
					{/if}

					{#if miniStill}<img class="mini-still" src={miniStill} alt="" />{/if}
					<!-- Shown at once while it gets the video ready behind this (electron/miniPlayer.cjs). -->
					{#if miniWaiting}<div class="mini-opening" role="status" aria-label="Opening the mini player"><span class="mini-spinner"></span></div>{/if}
					{#each [0, 1] as slot (slot)}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video
						bind:this={videos[slot]}
						playsinline
						style:object-fit={shownFit}
						style:filter={brightness === 100 ? undefined : `brightness(${brightness / 100})`}
						class:standby={slot !== videoSlot}
						aria-hidden={slot !== videoSlot}
						class:buffering={loadingEpisode || changingQuality}
						class:old-picture={oldPicture}
						onloadedmetadata={() => {
							if (videoSlot === slot && volume > 1 && !pendingBoost && !soundBlocked) applyVolume(volume, false);
						}}
						ontimeupdate={() => { if (videoSlot === slot) onTimeUpdate(); }}
						ondurationchange={() => {
							if (videoSlot !== slot) return;
							if (videoEl && !switchingEpisode) duration = fullLength();
						}}
						onplay={() => {
							if (videoSlot !== slot) return;
							// Never plays out of sight (a load finishing while another page is open); on coming back.
							if (away && !inPiP) {
								playOnReturn = true;
								videoEl?.pause();
								return;
							}
							if (oldPicture) {
								videoEl?.pause();
								return;
							}
							if (!miniMode) playingChannel?.postMessage('play');
							playing = true;
							if (pausedAtWall) {
								lastPauseMs = Date.now() - pausedAtWall;
								resumedAtWall = Date.now();
							}
							pausedAtWall = 0;
							userPaused = false;
							loadPaused = false;
							scheduleHide();
							if (pipVideo?.paused) pipVideo.play().catch(() => {});
						}}
						onpause={() => {
							if (videoSlot !== slot) return;
							// Paused by hand (media keys, picture-in-picture), not by a reload clearing the old video.
							if (videoEl && videoEl.readyState >= 2 && !switchingEpisode && !refreshingStream) {
								if (!userPaused || !pausedAtWall) pausedAtWall = Date.now();
								userPaused = true;
								if (!isVideoSeeking) buffering = false;
							}
							playing = false;
							showControls = true;
							saveProgress();
							if (pipVideo && !pipVideo.paused) pipVideo.pause();
						}}
						onvolumechange={() => {
							if (videoSlot !== slot) return;
							if (videoEl) {
								if (!gainNode && !pendingBoost && volume <= 1) volume = videoEl.volume;
								muted = videoEl.muted;
							}
						}}
						onprogress={() => {
							if (videoSlot !== slot) return;
							markBytes();
							if (videoEl && videoEl.buffered.length > 0)
								bufferedEnd = videoEl.buffered.end(videoEl.buffered.length - 1);
						}}
						onemptied={() => {
							if (videoSlot !== slot) return;
							notePlayerEvent('media element emptied');
							frameMarks = [];
							frozenCheck = null;
						}}
						onerror={() => { if (videoSlot === slot) browserGaveUp(); }}
						onwaiting={() => {
							if (videoSlot !== slot) return;
							buffering = true;
							noteStopStart();
							noteSlowStop();
							stopStarted();
							if (!stalledOut) watchForStall();
						}}
						oncanplay={() => {
							if (videoSlot !== slot) return;
							if (previousPaused || userPaused) copyReady();
							buffering = false;
							// Its own picture is ready: the big player's goes, playing or not (paused and moved,
							// the old one stayed over the video). Not the start's, before the jump to the place.
							if (!videoEl || videoEl.currentTime > 1) miniStill = '';
							checkReloadLanding();
						}}
						oncanplaythrough={() => {
							if (videoSlot !== slot) return;
							buffering = false;
						}}
						onplaying={() => {
							if (videoSlot !== slot) return;
							buffering = false;
							miniWaiting = false;
							miniStill = '';
							clearStallWatch();
							stopEnded('played');
							streamHasPlayed = true;
							if (!videoEl?.requestVideoFrameCallback) streamHasFrame = true;
							streamSeekLoading = false;
							copyReady();
						}}
						onseeking={() => {
							if (videoSlot !== slot) return;
							buffering = true;
							isVideoSeeking = true;
							streamSeekLoading = true;
							lastSeekAt = performance.now();
							seekSerial++;
							frozenCheck = null;
							const movedBy = whoMoved();
							if (movedBy === 'you' || movedBy === 'controller') {
								userSeekSerial++;
								userSeekAt = performance.now();
								stillFor = readyStillFor = 0;
								// The player's own 0.1 s unstick step keeps the rebuild steps counting.
								if (performance.now() - ownStepAt > 250) readySteps = 0;
								// A stop that was open before the viewer jumped belonged to the old place.
								if (stopOpen) {
									stopOpen = null;
									clearTimeout(stopTimer);
								}
							}
							watchJumpLoad();
							if (videoEl) notePlayerEvent(`jumped to ${fmt(videoEl.currentTime)} (${movedBy})`);
							noteJumpBack();
						}}
						onseeked={() => {
							if (videoSlot !== slot) return;
							buffering = false;
							isVideoSeeking = false;
							checkReloadLanding();
							// Paused, nothing else updates the bar after a jump (it waits for playback).
							if (videoEl && !seeking && !switchingEpisode) currentTime = videoEl.currentTime;
						}}
						onended={() => {
							if (videoSlot !== slot) return;
							streamHasPlayed = false;
							episodeEnded();
						}}
					>
						Your browser doesn't support video playback.
					</video>
					{/each}

					{#if inPiP}
						<div class="pip-placeholder">Playing in picture-in-picture</div>
					{:else if inMini}
						<div class="pip-placeholder">Playing in the mini player</div>
					{/if}

					{@render videoClicks()}

					<!-- fast-forward / rewind on the remote -->
					{#if scanDir}
						<div class="scan-badge"><Icon name={scanDir > 0 ? 'fast-forward' : 'rewind'} size="1em" filled inline /> {SCAN_SPEEDS[scanLevel]}×</div>
					{/if}

					<!-- buffering spinner -->
					{#if buffering && !loadingEpisode && !changingQuality}
						<div class="buffering-overlay">
							<div class="buffering-spinner"></div>
						</div>
					{/if}

					<!-- quality switch toast -->
					{#if changingQuality}
						<div class="quality-toast">Switching quality…</div>
					{/if}

					<!-- keeps stopping to load: asks what to do -->
					{#if slowOffer}
						<div class="slow-offer" bind:this={slowOfferEl}>
							<span>{slowOffer.decoder ? 'The picture keeps failing at this quality.' : 'Keeps stopping to load.'}</span>
							<!-- First, so the TV's highlight starts on it. -->
							{#if slowFix}<button type="button" onclick={() => slowFix && slowChoice(slowFix.choice)}>{slowFix.label}</button>{/if}
							<button type="button" class="slow-offer-close" aria-label="Keep loading" title="Keep loading" onclick={() => slowChoice('keep')}><Icon name="x" size={14} /></button>
						</div>
					{/if}

					{#if showStats && stats}
						<div class="playback-stats" aria-live="off">
							<div><span>Source</span>{stats.source} · {stats.height ? qualityName(stats.height, videoEl?.videoWidth) : stats.quality}{stats.relayed ? ' · through this computer' : ''}</div>
							<div><span>Loaded ahead</span>{stats.aheadSeconds} s</div>
							<div><span>On the computer</span>{stats.heldPercent === null ? 'not downloaded ahead' : `${stats.heldPercent}% of it · ${fmt(stats.heldAhead)} past here · ${stats.heldGoing} downloading`}</div>
							<div><span>Each piece</span>{stats.piecesMbps.length ? stats.piecesMbps.map((m) => `${m}`).join(' · ') + ' Mbps' : '—'}{stats.needsMbps ? ` · needs ${stats.needsMbps} Mbps` : ''}</div>
							<div><span>From memory</span>{stats.fromMemory} of the last {stats.piecesMbps.length}</div>
							<div><span>Server</span>{stats.servers.join(', ') || '—'}</div>
							<div><span>Also downloading</span>{[stats.previewsDownloading ? 'preview pictures' : '', stats.hearingSound ? 'sound for auto-timing' : ''].filter(Boolean).join(', ') || 'nothing'}</div>
						</div>
					{/if}

					<!-- subtitle overlay -->
					{#if !inPiP}
						<!-- cue text is escaped by safeSubHtml(), so only i/b/u tags can reach the page -->
						{#if activeSubs.top}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<div class="subtitle-display top" bind:this={topSubEl} bind:offsetHeight={topSubHeight} onclick={handleVideoClick} ondblclick={handleVideoDblClick} oncontextmenu={openCaptionMenu} class:plain={!subLook.box} class:bold={subLook.bold} style:font-size={subFontSize}>{@html activeSubs.top.replace(/\n/g, '<br>')}</div>
						{/if}
						{#if activeSubs.bottom}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<div class="subtitle-display" onclick={handleVideoClick} ondblclick={handleVideoDblClick} oncontextmenu={openCaptionMenu} class:plain={!subLook.box} class:bold={subLook.bold} style:font-size={subFontSize}>{@html activeSubs.bottom.replace(/\n/g, '<br>')}</div>
						{/if}
					{/if}
					{#if captionMenu}
						<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
						<div class="ctx-backdrop" onclick={() => (captionMenu = null)} oncontextmenu={(e) => { e.preventDefault(); captionMenu = null; }}></div>
						<div class="ctx-menu ctx-dark" use:fitOnScreen style="left: {captionMenu.x}px; top: {captionMenu.y}px;">
							<button type="button" onclick={copyCaption}>Copy caption</button>
						</div>
					{/if}

					<!-- Download: which quality, which captions (src/lib/server/downloads.ts) -->
					{#if showDownloadMenu}
						<div class="download-dialog" role="dialog" aria-label="Download">
							<p class="download-title">Download</p>
							<p class="download-label">Quality</p>
							<div class="download-options">
								{#each downloadOptions as option, i}
									<label class="download-option" class:on={downloadPick === i}>
										<input type="radio" name="download-quality" value={i} bind:group={downloadPick} />
										<span>{option.label}</span>
										{#if option.bytes}<span class="download-size">{sizeText(option.bytes)}</span>{/if}
									</label>
								{/each}
							</div>
							{#if playingShowbox && showboxRoom === null}
								<p class="download-label">Checking today's Febbox allowance…</p>
							{:else if showboxTooBig}
								<p class="download-label">Showbox's copy isn't offered now: it would use up today's Febbox allowance.</p>
							{/if}
							<p class="download-label">Captions</p>
							<SelectMenu fullWidth ariaLabel="Captions" value={downloadCaptions} options={captionChoices} onchange={(next) => (downloadCaptions = next)} />
							<div class="download-actions">
								<button type="button" class="download-cancel" onclick={() => (showDownloadMenu = false)}>Cancel</button>
								<button type="button" class="download-go" disabled={downloadBusy || !downloadOptions.length} onclick={startDownload}>{downloadBusy ? 'Getting captions…' : 'Download'}</button>
							</div>
						</div>
					{/if}

					<!-- skip intro / next episode -->
					{#if activeSkip || nextEp || sleepSoon() || slept}
						<div class="next-ep-overlay">
							{#if slept && !playing}
								<p class="sleep-note" role="status">Paused by the sleep timer</p>
							{:else if sleepSoon()}
								<button type="button" class="next-ep-btn" onclick={() => setSleep(0)}>
									<span class="next-ep-label">Pausing in {sleepTimer.left} s</span>
									<span class="next-ep-title">Keep watching</span>
								</button>
							{/if}
							{#if activeSkip}
								{@const seg = activeSkip}
								<button type="button" class="skip-btn" class:tucked={skipTucked} tabindex={skipTucked ? -1 : undefined} bind:this={skipButton} onclick={() => skipSegment(seg)}>{SKIP_LABELS[seg.type]}</button>
							{/if}
							{#if nextEp}
								<button type="button" class="next-ep-btn" bind:this={nextEpButton} onclick={() => playEpisode(nextEp)}>
									<span class="next-ep-label">
										{#if countdown !== null}
											Next episode in {countdown}
										{:else if goesOn && duration > 0 && (duration - currentTime) <= 0.5}
											Auto-playing…
										{:else if goesOn}
											{pm ? p('Next Episode') : 'Next Episode'} (auto)
										{:else}
											{pm ? p('Next Episode') : 'Next Episode'}
										{/if}
									</span>
									<span class="next-ep-title">S{nextEp.season}E{nextEp.episode}{nameOf(nextEp) ? ` — ${nameOf(nextEp)}` : ''}</span>
								</button>
							{/if}
						</div>
					{/if}

					<!-- the mini player's own: dragged by its top edge, back to Catalog and close in its corner -->
					{#if miniMode}
						<div class="mini-top" class:visible={showControls}>
							<span class="mini-title">{videoTitle}</span>
							{#if currentFiles.length > 0}{@render filePicker()}{/if}
							{#if !sportsMode}
								<button type="button" class="bar-btn cast-btn" class:active={castOpen} aria-expanded={castOpen} onclick={toggleCredits}>Credits</button>
							{/if}
							<button type="button" class="mini-btn" onclick={() => leaveMini(true)} title="Back to Catalog">
								<Icon name="external-link" size={18} />
							</button>
							<button type="button" class="mini-btn" onclick={() => leaveMini(false)} title="Close">
								<Icon name="x" size={18} />
							</button>
						</div>
					{/if}

					{@render transport()}

					<!-- settings popup -->
					{#if showSettings}
						<div class="popup popup-settings">
							<!--
								Moved here from the bar at the top (owner, 2026-11-15: it was clogged, and wrapped
								onto two rows over the picture). The show switches stay together.
							-->
							{#if showType === 'tv'}
								<p class="popup-label">This show</p>
								<button class="popup-item popup-switch" class:active={autoplayNext} aria-pressed={autoplayNext} onclick={toggleAutoplay}>
									<span class="switch-dot" aria-hidden="true"></span>Autoplay next episode
								</button>
								<button class="popup-item popup-switch" class:active={autoSkip} aria-pressed={autoSkip} onclick={toggleAutoSkip} title="Skips intros and end credits by itself">
									<span class="switch-dot" aria-hidden="true"></span>Auto-skip intros and credits
								</button>
								{#if !tvMode}
									<!-- (Not on the TV, as before: the library is the computer's.) -->
									<button class="popup-item popup-switch" class:active={autosync} aria-pressed={autosync} onclick={toggleAutosync} title="Adds the show to your library as you watch, keeps its episode up to date, and marks it completed after the last one">
										<span class="switch-dot" aria-hidden="true"></span>Autosync to library
									</button>
								{/if}
								<hr class="popup-divider" />
							{/if}
							{#if resolutionChoices.length > 1}
								<p class="popup-label">Resolution <span class="popup-hint" title="On a slow connection, a higher quality may stop to load">?</span></p>
								{#each resolutionChoices as lvl (lvl.index)}
									<button
										class="popup-item"
										class:active={hlsActiveLevel === lvl.index}
										onclick={() => { levelPickedByHand = true; setHlsLevel(lvl.index); showSettings = false; }}
									>
										{#if hlsActiveLevel === lvl.index}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
										{qualityName(lvl.height, lvl.width)}
										<span class="popup-sub">{lvl.bitrate > 1_000_000 ? `${(lvl.bitrate / 1_000_000).toFixed(1)} Mbps` : `${Math.round(lvl.bitrate / 1000)} kbps`}</span>
									</button>
								{/each}
							{:else if videoResolution}
								<!-- Only one to play: said the way the choices are (it read as if the copy had none). -->
								<p class="popup-label">Resolution</p>
								<p class="popup-item active"><span class="popup-check"><Icon name="check" size={14} /></span>{qualityName(videoEl?.videoHeight ?? 0, videoEl?.videoWidth)}<span class="popup-sub">{videoResolution}</span></p>
							{/if}
							<hr class="popup-divider" />
							<button class="popup-item" onclick={toggleStats}>Playback stats: {showStats ? 'On' : 'Off'}</button>
							{#if !inCompany()}
								<hr class="popup-divider" />
								<p class="popup-label">Speed</p>
								<!-- One row of small buttons: a line each took most of the menu (owner, 2026-11-14). -->
								<div class="speed-row">
									{#each SPEEDS as s (s.value)}
										<button
											type="button"
											class="speed-chip"
											class:active={playbackRate === s.value}
											aria-pressed={playbackRate === s.value}
											onclick={() => (playbackRate = s.value)}
										>
											{s.label.replace(/x$/, '×')}
										</button>
									{/each}
								</div>
							{/if}
							{#if !sportsMode && !inCompany()}
								<hr class="popup-divider" />
								<p class="popup-label">Sleep timer{#if sleepTimer.minutes}<span class="sleep-left">{Math.ceil(sleepTimer.left / 60)} min left</span>{/if}</p>
								<div class="speed-row">
									<button type="button" class="speed-chip" class:active={!sleepTimer.minutes && !sleepTimer.atEnd} aria-pressed={!sleepTimer.minutes && !sleepTimer.atEnd} onclick={() => setSleep(0)}>Off</button>
									{#each SLEEP_MINUTES as minutes (minutes)}
										<button type="button" class="speed-chip" class:active={sleepTimer.minutes === minutes} aria-pressed={sleepTimer.minutes === minutes} onclick={() => setSleep(minutes)}>{minutes} min</button>
									{/each}
									<button type="button" class="speed-chip" class:active={sleepTimer.atEnd} aria-pressed={sleepTimer.atEnd} onclick={() => setSleep('end')}>{showType === 'tv' ? 'End of episode' : 'End of movie'}</button>
								</div>
							{/if}
							<hr class="popup-divider" />
							<div class="brightness-head">
								<p class="popup-label">Brightness</p>
								<button type="button" class="brightness-reset" disabled={brightness === 100} onclick={() => setBrightness(100)}>Reset</button>
							</div>
							<div class="brightness-row">
								<input type="range" {@attach letsGo} min="50" max="200" step="5" value={brightness} aria-label="Brightness" oninput={(e) => setBrightness(Number(e.currentTarget.value))} />
								<span class="brightness-value">{brightness}%</span>
							</div>
							<hr class="popup-divider" />
							<p class="popup-label">Aspect ratio</p>
							<button class="popup-item" class:active={videoFit === 'contain'} onclick={() => chooseFit('contain')}>
								{#if videoFit === 'contain'}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
								Fit
								<span class="popup-sub">Black bars on sides</span>
							</button>
							<button class="popup-item" class:active={videoFit === 'cover'} onclick={() => chooseFit('cover')}>
								{#if videoFit === 'cover'}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
								Fill
								<span class="popup-sub">Fills the screen, edges may be cut off</span>
							</button>
							<hr class="popup-divider" />
							<p class="popup-label">Other</p>
							<button class="popup-item" onclick={openFeedback}>
								<Icon name="message-square" size={16} />
								Send feedback
							</button>
							<button class="popup-item" onclick={() => { wrongShow(); showSettings = false; }}>
								Wrong one?
								<span class="popup-sub">Go back to search results</span>
							</button>
							{#if shownDebugInfo || activeFile}
								<hr class="popup-divider" />
								<p class="popup-label">Stream info
									{#if shownDebugInfo}
										<button type="button" class="copy-debug-btn" onclick={() => infoCopier.copy(shownDebugInfo)}>{infoCopier.done ? 'Copied' : 'Copy'}</button>
									{/if}
								</p>
								{#if shownDebugInfo}
									<p class="popup-item popup-info file-name-info" data-no-translate>{shownDebugInfo}</p>
								{/if}
								{#if activeFile}
									<p class="popup-item popup-info file-name-info">{#each parseFileTokens(activeFile.name) as tok}{#if tok.tip}<span class="file-token" data-tip={tok.tip}>{tok.text}</span>{:else}{tok.text}{/if}{/each} ({activeFile.size ? `${activeFile.size} · ` : ''}{activeFile.source ?? 'Showbox'})</p>
								{/if}
							{/if}
						</div>
					{/if}

					<!-- captions popup -->
					{#if showCaptions}
						<div class="popup popup-captions">
							<!--
								Subtitles and audio in one menu (owner, 2026-11-15): the audio track and the
								subtitle timing had a button each on the bar. The TV had its timing here already.
							-->
							{#if hlsAudioTracks.length > 1}
								<p class="popup-label">Audio</p>
								{#each orderedAudioTracks as t (t.id)}
									<button class="popup-item" class:active={hlsActiveAudio === t.id} onclick={() => setAudioTrack(t.id)}>
										{#if hlsActiveAudio === t.id}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
										{t.name}
									</button>
								{/each}
								<hr class="popup-divider" />
							{/if}
							{#if subtitlesOn}
								<p class="popup-label">Timing</p>
								{#if tvMode}
									<div class="tv-delay">
										<button class="sub-delay-jump" onclick={() => moveDelayByHand(-0.5)}>Sooner −0.5s</button>
										<span class="sub-delay-value">{subtitleDelay > 0 ? '+' : ''}{subtitleDelay.toFixed(1)}s</span>
										<button class="sub-delay-jump" onclick={() => moveDelayByHand(0.5)}>Later +0.5s</button>
										{#if subtitleDelay !== 0}<button class="sub-delay-reset" onclick={resetSubtitleDelay}>Reset</button>{/if}
									</div>
								{:else}
									<div class="menu-delay">
										<button class="sub-delay-jump" onclick={() => moveDelayByHand(-5)} title="Show them 5 seconds sooner">−5s</button>
										<button class="sub-delay-jump" onclick={() => moveDelayByHand(-0.5)} title="Captions late: show them sooner">−0.5s</button>
										<span class="sub-delay-value" title="Below 0: before the audio. Above 0: after it.">{subtitleDelay > 0 ? '+' : ''}{subtitleDelay.toFixed(1)}s</span>
										<button class="sub-delay-jump" onclick={() => moveDelayByHand(0.5)} title="Captions early: show them later">+0.5s</button>
										<button class="sub-delay-jump" onclick={() => moveDelayByHand(5)} title="Show them 5 seconds later">+5s</button>
										<button class="sub-delay-reset" onclick={resetSubtitleDelay} title={subAutoSync ? 'Back to the auto-timing delay' : 'No delay'}>Reset</button>
									</div>
								{/if}
								<hr class="popup-divider" />
							{/if}
							<p class="popup-label">Subtitles</p>
							<button
								class="popup-item"
								class:active={!subtitlesOn}
								onclick={() => { captionsOffByHand(); showCaptions = false; }}
							>
								{#if !subtitlesOn}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
								Off
							</button>
							{#if liveMode && liveCaptions}
								{@const channelOn = subtitlesOn && !liveAutoOn && activeSubFileName === 'Captions from the channel'}
								<button class="popup-item" class:active={channelOn} onclick={chooseChannelLiveCaptions}>
									{#if channelOn}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
									<span class="sub-name-text">Captions from the channel</span>
								</button>
							{/if}
							{#if findingYoutubeSubs}<span class="popup-item" role="status">Checking YouTube captions…</span>{/if}
							{#each youtubeSubs as sub}
								<button class="popup-item" class:active={subtitlesOn && activeSubFid === sub.id} onclick={() => chooseYoutubeSub(sub)}>
									{#if subtitlesOn && activeSubFid === sub.id}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
									<span class="sub-name-text">{sub.fileName}</span><span class="sub-source-badge">YouTube</span>
								</button>
							{/each}
							{#if !liveMode && !liveAutoOn && subtitleCues.length > 0 && !activeSubUrl.startsWith('youtube-asr:')}
								<button
									class="popup-item"
									class:active={subtitlesOn}
									onclick={() => { subtitlesOn = true; showCaptions = false; keepCaptionsOff(false); }}
								>
									{#if subtitlesOn}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
									{activeSubFileName || 'Loaded subtitle'}
								</button>
							{/if}
							{#if sportsMode && !liveCaptions && !downloadMode && !findingYoutubeSubs && !youtubeSubs.length && !canMakeCaptions() && !canLiveCaptions() && liveAutoState !== 'listening' && liveAutoState !== 'starting'}
								<span class="popup-item" style="opacity:0.6;cursor:default">{liveMode ? 'No captions from this channel yet' : 'This replay has no captions'}</span>
							{/if}
							{#if febboxSubs.length > 0 || loadingSubs}
								<hr class="popup-divider" />
								{#if loadingSubs}
									<span class="popup-item" style="opacity:0.5;cursor:default">Finding subtitles…</span>
								{:else}
									{#each Object.entries(subsByLanguage) as [lang, subs] (lang)}
										<p class="sub-lang-label">{lang}</p>
										<!-- Five at first (and the one in use), so Look isn't a long scroll away. -->
										{#each allSubsShown ? subs : subs.filter((s, i) => i < (tvMode ? 3 : 5) || s.id === activeSubFid || s.source === 'Generated') as sub}
											<button
												class="popup-item"
												class:active={activeSubFid === sub.id && subtitlesOn}
												onclick={() => chooseSub(sub)}
												title={sub.fileName || sub.language}
											>
												{#if activeSubFid === sub.id && subtitlesOn}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
												<span class="sub-name-col">
													<span class="sub-name-row">
														<span class="sub-name-text">{sub.check && nexusChecking ? 'Waiting for anime.nexus…' : sub.fileName || sub.language}</span>
														{#if sub.source}<span class="sub-source-badge">{sub.source}</span>{/if}
													</span>
													{#if activeSubFid === sub.id && subtitlesOn && subtitleCues.length > 0 && subtitleCues.length < FEW_LINES}
														<span class="sub-note">Written text only · {subtitleCues.length} {subtitleCues.length === 1 ? 'line' : 'lines'} in this episode</span>
													{:else if isSignsTrack(sub.fileName || '')}
														<span class="sub-note">Written text only (signs, titles), not what's said</span>
													{/if}
												</span>
											</button>
										{/each}
									{/each}
									{#if !allSubsShown && Object.values(subsByLanguage).some((subs) => subs.length > (tvMode ? 3 : 5))}
										<button type="button" class="popup-item show-more-subs" onclick={() => (allSubsShown = true)}>
											<Icon name="chevron-down" size={14} />
											Show more
										</button>
									{/if}
								{/if}
							{/if}
							{#if !loadingSubs && otherLanguages.length > 0}
								<hr class="popup-divider" />
								<button class="popup-item more-languages" onclick={() => (showMoreLanguages = !showMoreLanguages)}>
									More languages
									<Icon name="chevron-down" size={14} class={['file-arrow', showMoreLanguages && 'open']} />
								</button>
								{#if showMoreLanguages}
									{#each otherLanguages as language (language)}
										<button class="popup-item language-option" class:active={subLanguages.includes(language)} onclick={() => toggleSubLanguage(language)}>
											{#if subLanguages.includes(language)}<span class="popup-check"><Icon name="check" size={14} /></span>{/if}
											{language}
										</button>
									{/each}
								{/if}
							{/if}
							{#if canMakeCaptions()}
								<hr class="popup-divider" />
								{#if autoCaption && autoCaption.key === captionKeyHere() && autoCaption.state === 'asked'}
									<span class="popup-item caption-status" role="status">{autoCaptionStatus()}</span>
								{:else if !febboxSubs.some((s) => s.source === 'Generated' && (!s.captionKey || s.captionKey === captionKeyHere()))}
									{#if autoCaption && autoCaption.key === captionKeyHere() && autoCaption.state === 'error'}
										<span class="popup-item caption-status" role="status">{autoCaption.error}</span>
									{/if}
									<button class="popup-item" onclick={() => void startAutoCaptions()}>
										<Icon name="file" size={16} style="flex:none;opacity:0.6" />
										Auto-generate {profileSubtitle} subtitles
									</button>
									<p class="caption-warning">Captions are made on this computer from the audio. A full film can take a few minutes, and they turn on by themselves when ready.</p>
								{/if}
							{/if}
							{#if canLiveCaptions() || liveAutoState === 'starting' || liveAutoState === 'listening'}
								<hr class="popup-divider" />
								{#if liveAutoState === 'starting'}
									<span class="popup-item" role="status">
										<Icon name="file" size={16} style="flex:none;opacity:0.6" />
										{liveAutoNote || 'Getting the speech model ready…'}{#if liveAutoProgress >= 0}{' '}{liveAutoProgress}%{/if}
									</span>
								{:else if liveAutoState === 'listening'}
									<button class="popup-item active" onclick={() => stopLiveCaptions()} title="Stop listening to the sound">
										<span class="popup-check"><Icon name="check" size={14} /></span>
										<Icon name="file" size={16} style="flex:none;opacity:0.6" />
										Auto-generated subtitles
									</button>
								{:else}
									{#if liveAutoState === 'error'}
										<span class="popup-item" role="status">{liveAutoNote || "Auto-generated subtitles couldn't start."}</span>
									{/if}
									<button class="popup-item" onclick={() => void startLiveCaptions()}>
										<Icon name="file" size={16} style="flex:none;opacity:0.6" />
										Auto-generate subtitles
									</button>
								{/if}
							{/if}
							<hr class="popup-divider" />
							<p class="popup-label">Look</p>
							{#if !sportsMode || downloadMode}
								<div class="sub-look">
									<button class="sub-delay-jump" class:on={subAutoSync} onclick={toggleAutoSync}>
										{subAutoSync ? 'Auto-timing: On' : 'Auto-timing: Off'}
									</button>
									{#if subAutoSync && subtitlesOn && subtitleCues.length > 0 && !signsOnly}
										<button class="sub-delay-jump" onclick={retimeSubs} title="Work out the timing again">Retime</button>
									{/if}
								</div>
							{/if}
							<div class="sub-look">
								<button class="sub-delay-jump" class:on={subLook.box} onclick={() => setSubLook({ box: !subLook.box })}>
									{subLook.box ? 'Dark box: On' : 'Dark box: Off'}
								</button>
								<button class="sub-delay-jump" class:on={subLook.bold} onclick={() => setSubLook({ bold: !subLook.bold })}>
									{subLook.bold ? 'Bold: On' : 'Bold: Off'}
								</button>
								{#if tvMode}
									<!-- One stop for the remote, not four small ones in a row: OK steps to the next size. -->
									<button class="sub-delay-jump" onclick={() => setSubLook({ size: SUB_SIZES[(SUB_SIZES.findIndex((x) => x.key === subLook.size) + 1) % SUB_SIZES.length].key })}>
										Size: {SUB_SIZES.find((x) => x.key === subLook.size)?.label ?? 'M'}
									</button>
								{:else}
									{#each SUB_SIZES as size (size.key)}
										<button class="sub-delay-jump" class:on={subLook.size === size.key} onclick={() => setSubLook({ size: size.key })}>{size.label}</button>
									{/each}
								{/if}
							</div>
							{#if !tvMode && hasStyledCues}
								<div class="sub-look">
									<button class="sub-delay-jump" class:on={subLook.styled} onclick={() => setSubLook({ styled: !subLook.styled })} title="Signs and songs drawn as the subtitles' makers styled them">
										{subLook.styled ? 'Signs and songs: Styled' : 'Signs and songs: Plain'}
									</button>
								</div>
							{/if}
							<!-- Not on the TV: there's no picking a file there. -->
							{#if !tvMode && !sportsMode}
								<hr class="popup-divider" />
								<button class="popup-item" onclick={uploadSubtitle}>
									<Icon name="file" size={16} style="flex:none;opacity:0.6" />
									Upload subtitle file
								</button>
							{/if}
						</div>
					{/if}
				{/if}
			</div>

			{#if castOpen}
				<aside class="sidebar cast-sidebar" aria-label="Credits">
					<div class="season-tabs credits-tabs" role="group" aria-label="Credit type">
						<button type="button" class="season-tab" class:active={creditsTab === 'cast'} aria-pressed={creditsTab === 'cast'} onclick={() => creditsTab = 'cast'} bind:this={creditsChoice}>Cast</button>
						<button type="button" class="season-tab" class:active={creditsTab === 'music'} aria-pressed={creditsTab === 'music'} onclick={() => creditsTab = 'music'}>Music</button>
					</div>
					{#if creditsTab === 'cast' && isAnime}
						<div class="season-tabs cast-lang-tabs" role="group" aria-label="Voice cast language">
							<button type="button" class="season-tab" class:active={effectiveCastLang !== 'en'} aria-pressed={effectiveCastLang !== 'en'} onclick={() => (castLang = 'sub')}>Original</button>
							<button type="button" class="season-tab" class:active={effectiveCastLang === 'en'} aria-pressed={effectiveCastLang === 'en'} onclick={() => (castLang = 'dub')}>English dub</button>
						</div>
					{/if}
					{#if creditsTab === 'music'}
						{#if songCreditsStatus === 'loading'}
							<p class="cast-loading" role="status">Loading music credits…</p>
						{:else if songCreditsStatus === 'error'}
							<p class="cast-loading" role="status">Music credits couldn't be loaded.</p>
						{:else if !songCredits.length}
							<p class="cast-loading" role="status">No music credits found.</p>
						{:else}
							{#if songCreditsAlbum}<p class="song-album">From the album {songCreditsAlbum}</p>{/if}
							<ul class="cast-list">
								{#each timedSongCredits as song}
									{@const start = song.start}
									<li class="song-credit" class:current={start === currentSongStart}>
										<div><strong data-no-translate>{song.title}</strong><div class="song-artist">{song.artist}</div></div>
										{#if start !== null}
											{#if videoEl && !loadingEpisode && Number.isFinite(duration) && start < duration}
												<button class="season-tab song-time" type="button" aria-label={`Go to ${song.title}, at ${fmt(start)}`} onclick={() => jumpToSong(start)}>{fmt(start)}</button>
											{:else}
												<span class="song-time">{fmt(start)}</span>
											{/if}
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
					{:else if loadingCast}
						<p class="cast-loading">{pm ? pRandom() : 'Loading cast…'}</p>
					{:else if castMembers.length === 0}
						<p class="cast-loading">No cast info found.</p>
					{:else}
						<ul class="cast-list">
							{#each castMembers as member}
								<li class="cast-item">
									<a href="/person/{member.source === 'anilist' ? 'anilist' : 'tmdb'}:{member.id}?back={encodeURIComponent(`/watch${keptPlayer.current?.search ?? ''}`)}" class="cast-link">
										<div class="cast-photo">
											{#if member.photo}
												<img src={member.photo} alt="" loading="lazy" />
											{:else}
												<span class="cast-fallback" style:background="linear-gradient(135deg, color-mix(in srgb, {letterColor(member.name)} 72%, #181a24), color-mix(in srgb, {letterColor(member.name)} 42%, #0c0d12))">{initialsOf(member.name)}</span>
											{/if}
										</div>
										<div class="cast-info">
											<span class="cast-top">
												<span class="cast-name" data-no-translate>{member.name}</span>
												{#if member.age !== undefined}<span class="cast-age" title="{member.name} was {member.age} when it came out">age {member.age}</span>{/if}
											</span>
											<span class="cast-char">{member.character}</span>
										</div>
									</a>
								</li>
							{/each}
						</ul>
					{/if}
				</aside>
			{/if}
		</div>

		{#if feedbackOpen}
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="feedback-overlay" onclick={(e) => { if (e.target === e.currentTarget) closeFeedback(); }}>
				<div class="feedback-box" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
					<div class="feedback-head">
						<strong id="feedback-title">Send feedback</strong>
						<button type="button" class="feedback-close" aria-label="Close" onclick={closeFeedback}><Icon name="x" size={18} /></button>
					</div>
					<p class="feedback-hint">Tell me what happened or what you think. Your title and player details are sent with it.</p>
					<textarea class="feedback-text" bind:this={feedbackBox} bind:value={feedbackText} maxlength="1000" rows="4" placeholder="Write your feedback..." aria-label="Your feedback"></textarea>
					{#if feedbackStatus}<p class="feedback-status" class:bad={feedbackError} role="status">{feedbackStatus}</p>{/if}
					<div class="feedback-actions">
						<button type="button" class="feedback-btn" onclick={closeFeedback}>{feedbackStatus && !feedbackError ? 'Close' : 'Cancel'}</button>
						<button type="button" class="feedback-btn primary" disabled={feedbackSending || !feedbackText.trim()} onclick={() => void sendFeedback()}>{feedbackSending ? 'Sending…' : 'Send feedback'}</button>
					</div>
				</div>
			</div>
		{/if}
	</div>
{:else if loading || resolving}
	<!-- ============================================================= LOADING -->
	<BackBar />
	<div class="loading-page">
		<div class="spinner"></div>
		<p>{loadingStatus || (pm ? pRandom() : videoTitle ? `Loading ${videoTitle}…` : 'Loading…')}</p>
	</div>
{:else}
	<!-- ============================================================= SEARCH VIEW -->
	<BackBar />

	{#if problem}
		<div class="problem-page">
			<p class="msg bad" role="alert">{problem}</p>
			{#if inYouTube && currentFiles.length === 1 && videoFromShare(currentFiles[0].shareKey)}
				<a href={youtubePage(videoFromShare(currentFiles[0].shareKey)!)} rel="external">Open in YouTube</a>
			{:else if currentFiles.length}
				{@render filePicker()}
			{/if}
			{#if resolveFailed && lastResolveArgs}
				{@const args = lastResolveArgs}
				<button type="button" class="btn" onclick={() => resolve(args.title, args.type, args.year, args.tmdb)}>Try again</button>
			{:else if replayMode}
				<button type="button" class="btn" onclick={() => startReplay(null)}>Try again</button>
			{:else if liveEnded}
				<button type="button" class="btn" onclick={() => { liveEnded = false; problem = ''; stalledOut = false; startLive(); }}>Watch now</button>
			{/if}
			{#if shownDebugInfo}
				<details class="debug-details">
					<summary>Details</summary>
					<pre class="debug-pre">{shownDebugInfo}</pre>
				</details>
			{/if}
		</div>
	{/if}

	{#if !problem}
		<header class="masthead"><h1>{pm ? p('alt:Watch') : 'Watch'}</h1></header>

		<div class="toolbar">
			<input
				type="search"
				placeholder={pm ? p('alt:Search for a movie or show…') : "Search for a movie or show…"}
				bind:value={query}
				aria-label={pm ? p('alt:Search for media') : "Search for media"}
			/>
		</div>

		{#if searching}
			<p class="muted searching">{pm ? pRandom() : 'Searching…'}</p>
		{:else if results.length > 0}
			<ul class="grid">
				{#each results as result}
					<li>
						<button type="button" class="card" disabled={resolving} onclick={() => watchResult(result)}>
							<div class="poster">
								{#if result.posterUrl}
									<img src={result.posterUrl} alt="" loading="lazy" />
								{:else}
									<span class="fallback" aria-hidden="true">?</span>
								{/if}
								<span class="kind">{result.type === 'tv' ? 'TV' : 'Movie'}</span>
							</div>
							<h3 class="name" data-no-translate>{result.title}</h3>
							<p class="sub faint">{result.info}</p>
						</button>
					</li>
				{/each}
			</ul>
		{:else if searched}
			<p class="empty-msg muted">Nothing found for that.</p>
		{:else if !startParams.get('title')}
			<div class="empty">
				<h2>Search for something to watch</h2>
				<p class="muted">Find a movie or show, then watch it right here.</p>
			</div>
		{/if}
	{/if}
{/if}

<style>
	/* On the TV: only what a remote needs. The TV's own remote does the volume, the picture is
	   always full screen, and Autosync keeps the library up to date by itself. */
	:global(html.tv) .in-library-btn,
	:global(html.tv) .mark-watched-btn,
	:global(html.tv) .add-btn,
	:global(html.tv) .vol-group,
	:global(html.tv) .pip-btn,
	:global(html.tv) .fs-btn {
		display: none;
	}

	/* The TV's subtitle timing, at the top of the captions menu: big enough to read across the room. */
	.tv-delay { display: flex; align-items: center; gap: 10px; padding: 6px 14px 10px; white-space: nowrap; }
	.tv-delay .sub-delay-jump { padding: 8px 14px; font-size: 0.95rem; border-radius: 16px; }
	.tv-delay .sub-delay-jump:focus { background: #fff; color: #000; outline: none; }
	.tv-delay .sub-delay-value { font-size: 1.05rem; min-width: 56px; }
	.tv-delay .sub-delay-reset { padding: 6px 12px; font-size: 0.85rem; }
	.tv-delay .sub-delay-reset:focus { border-color: #fff; color: #fff; outline: none; }

	/* --------------------------------------------------------- loading / search */
	.loading-page { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; padding: 120px 20px; text-align: center; color: var(--ink-soft); }
	.spinner { width: 36px; height: 36px; border: 3px solid var(--rule); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
	@keyframes spin { to { transform: rotate(360deg); } }
	.problem-page { display: flex; flex-direction: column; align-items: center; gap: 14px; padding: 60px 20px 30px; text-align: center; }
	.debug-details { max-width: 520px; width: 100%; text-align: left; }
	.debug-details summary { font-size: 0.82rem; color: var(--ink-faint); cursor: pointer; }
	.debug-pre { font-size: 0.76rem; color: var(--ink-faint); background: var(--sunk); border: 1px solid var(--rule); border-radius: var(--radius-sm); padding: 10px 12px; white-space: pre-wrap; word-break: break-all; margin-top: 6px; }
	.masthead { margin-bottom: 18px; }
	.masthead h1 { font-size: clamp(1.5rem, 4vw, 2rem); }
	.toolbar { margin-bottom: 20px; }
	.toolbar input { width: 100%; }
	.msg { border: 1px solid var(--accent); border-radius: var(--radius-sm); padding: 9px 13px; margin: 0 0 18px; font-size: 0.88rem; color: var(--accent); background: var(--surface); max-width: 480px; }
	.searching { margin: 24px 0; text-align: center; }
	.grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 24px 16px; }
	.card { display: flex; flex-direction: column; gap: 7px; width: 100%; padding: 0; background: none; border: none; text-align: left; cursor: pointer; }
	.card:disabled { opacity: 0.6; cursor: wait; }
	.poster { position: relative; aspect-ratio: 2 / 3; background: var(--surface-2); border: 1px solid var(--rule); border-radius: var(--radius); overflow: hidden; display: grid; place-items: center; transition: border-color 0.14s ease, transform 0.14s ease; }
	.card:hover .poster { border-color: var(--accent); transform: translateY(-2px); }
	.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.fallback { font-size: 1.8rem; opacity: 0.4; }
	.kind { position: absolute; top: 6px; left: 6px; font-size: 0.68rem; font-weight: 700; padding: 2px 6px; border-radius: var(--radius-sm); background: var(--sunk); color: var(--ink-soft); border: 1px solid var(--rule); text-transform: uppercase; }
	.name { font-family: var(--body); font-size: 0.9rem; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
	.sub { font-size: 0.78rem; margin: 0; }
	.empty { display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; padding: 72px 20px; border: 1px dashed var(--rule-firm); border-radius: var(--radius); }
	.empty h2 { font-size: 1.3rem; }
	.empty-msg { margin-top: 34px; text-align: center; }

	/* --------------------------------------------------------- player page (full viewport) */
	.player-page { position: fixed; inset: var(--titlebar-h, 0px) 0 0 0; display: flex; flex-direction: column; z-index: 100; background: #000; }

	/* ---------------------------------------------------------------- the mini player */
	/*
	 * Its own player, with every control the big one has (a friend found only mute, not the
	 * volume, and no subtitles: 2026-10-25), sized for a small window. The top bar is its own
	 * strip (title, the copy playing, back to Catalog, close); fullscreen and picture in picture
	 * are what the mini player already is.
	 */
	.player-page.mini .player-bar,
	.player-page.mini .player-error,
	.player-page.mini .pip-btn { display: none; }
	.player-page.mini .controls { padding: 18px 8px 4px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.6)); }
	.player-page.mini .ctrl-row { gap: 0; }
	.player-page.mini .ctrl-btn { padding: 4px; }
	.player-page.mini .vol-group:hover .vol-slider { width: 76px; padding-right: 4px; }
	.player-page.mini .vol-slider input[type='range'] { width: 70px; }
	/* Menus fit the window, and scroll when they're longer. */
	.player-page.mini .popup { bottom: 44px; right: 6px; max-height: calc(100vh - 84px); max-width: calc(100vw - 12px); min-width: 0; }
	.player-page.mini .popup-files.popup-files { top: calc(100% + 2px); bottom: auto; left: auto; right: 0; max-height: calc(100vh - 50px); max-width: calc(100vw - 16px); }
	.player-page.mini .mini-top .file-pick-wrap { -webkit-app-region: no-drag; }
	.player-page.mini .mini-top .file-pick-wrap { min-width: 0; max-width: 40%; }
	.player-page.mini .mini-top .file-pick-btn { max-width: 100%; overflow: hidden; white-space: nowrap; }
	.player-page.mini .mini-top .cast-btn { -webkit-app-region: no-drag; padding: 3px 6px; font-size: 0.74rem; }
	.player-page.mini .mini-top .file-pick-btn { padding: 3px 8px; font-size: 0.74rem; }
	@media (max-width: 430px) {
		.player-page.mini .time-display { display: none; }
	}
	.player-page.mini .time-display { font-size: 0.78rem; }
	.player-page.mini .subtitle-display { font-size: 0.95rem !important; }
	/* Near the bottom of the small window (80 px up was its middle); above the controls while they show. */
	.player-page.mini .subtitle-display { bottom: 10px; transition: bottom 0.2s ease; }
	.player-page.mini:has(.controls.visible) .subtitle-display { bottom: 52px; }
	.player-page.mini .subtitle-display.top { top: 40px; bottom: auto; }
	.player-page.mini .next-ep-overlay { transform: scale(0.75); transform-origin: bottom right; }
	/* The top edge moves the window (the buttons in it still click). */
	.mini-still { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; z-index: 2; pointer-events: none; }
	.mini-opening { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; background: rgba(0, 0, 0, 0.35); pointer-events: none; }
	.mini-spinner { width: 34px; height: 34px; border-radius: 50%; border: 3px solid rgba(255, 255, 255, 0.25); border-top-color: #fff; animation: mini-spin 0.8s linear infinite; }
	@keyframes mini-spin { to { transform: rotate(360deg); } }
	.mini-top {
		position: absolute; top: 0; left: 0; right: 0; height: 34px; z-index: 12;
		display: flex; align-items: center; gap: 4px; padding: 0 6px 0 10px;
		background: linear-gradient(rgba(0, 0, 0, 0.55), transparent);
		opacity: 0; transition: opacity 0.3s ease;
	}
	.mini-top.visible { opacity: 1; }
	/* The window is dragged by its title. It stays clear of the window's edges, where a drag
	   area would take the place of resizing. */
	.mini-title {
		flex: 1; min-width: 0; align-self: stretch; margin-top: 6px; line-height: 28px;
		font-size: 0.78rem; color: #ddd; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
		-webkit-app-region: drag;
	}
	.player-page.mini:fullscreen .mini-title { -webkit-app-region: no-drag; }
	.mini-btn {
		-webkit-app-region: no-drag;
		display: flex; align-items: center; justify-content: center;
		width: 28px; height: 28px; border: none; border-radius: 6px;
		background: transparent; color: #fff; cursor: pointer;
	}
	.mini-btn:hover { background: rgba(255, 255, 255, 0.15); }

	/* --------------------------------------------------------- top bar */
	/*
	 * Over the top of the picture, fading into it rather than a solid strip (owner, 2026-11-15: it
	 * felt unwatchable without full screen). Hidden with the controls while the video plays.
	 */
	.player-bar { position: absolute; top: 0; left: 0; right: 0; display: flex; align-items: center; gap: 8px; padding: 6px 14px 14px; background: linear-gradient(to bottom, rgba(0, 0, 0, 0.75), rgba(0, 0, 0, 0.45) 60%, transparent); z-index: 20; transition: opacity 0.3s ease, transform 0.3s ease; }
	.playback-stats {
		position: absolute;
		top: 64px;
		left: 16px;
		z-index: 15;
		padding: 10px 12px;
		border-radius: 8px;
		background: rgba(0, 0, 0, 0.72);
		color: #fff;
		font: 0.78rem/1.55 var(--mono);
		pointer-events: none;
		max-width: min(520px, calc(100% - 32px));
	}
	.playback-stats span {
		display: inline-block;
		min-width: 9.5em;
		opacity: 0.65;
	}
	/* Big enough to read in a photo of the TV, and below the "Keeps stopping" choice. */
	:global(html.tv) .playback-stats { top: 130px; font-size: 1.15rem; max-width: min(900px, calc(100% - 32px)); }
	.player-bar.bar-hidden { opacity: 0; pointer-events: none; transform: translateY(-100%); }
	.bar-btn { flex: none; font-size: 0.82rem; font-weight: 600; padding: 5px 12px; border-radius: var(--radius-sm); border: 1px solid rgba(255, 255, 255, 0.15); background: rgba(255, 255, 255, 0.06); color: #e0e0e0; cursor: pointer; text-decoration: none; white-space: nowrap; display: inline-flex; align-items: center; gap: 5px; }
	.bar-btn:hover { border-color: rgba(255, 255, 255, 0.3); color: #fff; }
	.cast-btn.active { color: var(--accent); border-color: var(--accent); }
	.player-title { flex: 1; font-size: 1rem; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #fff; }
	/* A game opened before it's on: when it starts, over the empty player. */
	.live-wait { position: absolute; inset: 0; z-index: 12; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; color: #fff; background: #000; }
	.live-wait-title { margin: 0; font-size: 1.5rem; font-weight: 600; }
	.live-wait-when { margin: 0; font-size: 1rem; opacity: 0.8; }
	.live-wait-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 8px; }
	.live-wait-note { margin: 4px 0 0; font-size: 0.82rem; opacity: 0.55; }
	:global(html.tv) .live-wait button:focus { outline: 3px solid #fff; outline-offset: 2px; }
	.player-error { position: absolute; top: 45px; left: 0; right: 0; z-index: 15; margin: 0; padding: 6px 16px; font-size: 0.82rem; color: var(--accent); background: rgba(24, 8, 11, 0.9); border-bottom: 1px solid rgba(255, 255, 255, 0.06); }
	.retry-btn { margin-left: 10px; padding: 2px 12px; font-size: 0.78rem; font-weight: 600; border: 1px solid var(--accent); border-radius: var(--radius-sm); background: none; color: var(--accent); cursor: pointer; }
	.retry-btn:hover { background: rgba(255, 255, 255, 0.06); }
	.quality-toast { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: 80; padding: 14px 28px; border-radius: 10px; background: rgba(0, 0, 0, 0.85); color: #fff; font-size: 1rem; text-align: center; pointer-events: none; animation: toast-fade 5s ease-in-out forwards; }
	@keyframes toast-fade { 0% { opacity: 0; } 8% { opacity: 1; } 80% { opacity: 1; } 100% { opacity: 0; } }
	.file-pick-wrap { position: relative; flex: none; }
	.file-pick-btn { font-weight: 600; display: inline-flex; align-items: center; gap: 4px; }
	:global(.file-arrow) { flex: none; opacity: 0.7; transition: transform 0.15s; }
	.more-languages :global(.file-arrow) { margin-left: auto; }
	/* "Show more" is an action, not another subtitle file: centered, bold and in the accent color
	   with a border of its own, so it isn't mistaken for the captions above it. */
	.show-more-subs {
		justify-content: center;
		gap: 6px;
		width: calc(100% - 24px);
		margin: 8px 12px 4px;
		padding: 7px 12px;
		border: 1px solid color-mix(in srgb, var(--accent, #e994c2) 55%, transparent);
		border-radius: 8px;
		background: color-mix(in srgb, var(--accent, #e994c2) 14%, transparent);
		color: var(--accent, #e994c2);
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.01em;
	}
	.show-more-subs:hover,
	.show-more-subs:focus-visible {
		background: color-mix(in srgb, var(--accent, #e994c2) 24%, transparent);
		border-color: var(--accent, #e994c2);
		color: var(--accent, #e994c2);
	}
	.language-option { padding-left: 28px; }
	:global(.file-arrow.open) { transform: rotate(180deg); }
	.popup-files.popup-files { position: absolute; top: calc(100% + 4px); left: auto; right: 0; bottom: auto; min-width: min(240px, calc(100vw - 16px)); max-width: min(440px, calc(100vw - 16px)); box-sizing: border-box; overflow: auto; z-index: 25; }
	.popup-files { scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.35) transparent; overscroll-behavior: contain; }
	.popup-files .popup-group-sep { margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255, 255, 255, 0.1); }
	.popup-files .file-warning { margin: 6px 8px 8px; padding: 8px 10px; border: 1px solid rgba(255, 255, 255, 0.1); border-left: 3px solid #d9a441; border-radius: 6px; background: rgba(255, 255, 255, 0.05); color: rgba(255, 255, 255, 0.78); font-size: 0.76rem; font-weight: 500; line-height: 1.4; white-space: normal; }
	.glitch-hint { position: absolute; right: 18px; bottom: 84px; z-index: 22; display: inline-flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 999px; background: rgba(16, 16, 18, 0.86); border: 1px solid rgba(255, 255, 255, 0.16); color: rgba(255, 255, 255, 0.92); font-size: 0.82rem; backdrop-filter: blur(10px); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); pointer-events: auto; }
	.glitch-hint-btn { padding: 4px 10px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.25); background: rgba(255, 255, 255, 0.14); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
	.glitch-hint-btn:hover { background: rgba(255, 255, 255, 0.24); }
	.glitch-hint-close { border: none; background: transparent; color: rgba(255, 255, 255, 0.65); font-size: 1rem; line-height: 1; padding: 0 2px; cursor: pointer; }
	.glitch-hint-close:hover { color: #fff; }
	/* The Download dialog, over the video. */
	.download-dialog { position: absolute; top: 60px; right: 16px; z-index: 30; width: min(360px, calc(100% - 32px)); max-height: calc(100% - 80px); overflow-y: auto; padding: 16px; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 10px; background: rgba(18, 18, 18, 0.97); color: #fff; display: flex; flex-direction: column; gap: 8px; }
	.download-title { margin: 0 0 4px; font-size: 1rem; font-weight: 700; }
	.download-label { margin: 6px 0 0; font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: rgba(255, 255, 255, 0.45); }
	.download-options { display: flex; flex-direction: column; gap: 4px; }
	.download-option { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 7px; cursor: pointer; font-size: 0.88rem; }
	.download-option.on { border-color: var(--accent); background: rgba(255, 255, 255, 0.05); }
	.download-option input { accent-color: var(--accent); margin: 0; }
	.download-size { margin-left: auto; color: rgba(255, 255, 255, 0.55); font-size: 0.8rem; }
	/* (Catalog's own dropdown in the dialog's dark, and its list over the edge instead of in a scroll of its own.) */
	.download-dialog { --surface: #1d1d1d; --surface-2: #262626; --hover: rgba(255, 255, 255, 0.08); --ink: #fff; --ink-soft: rgba(255, 255, 255, 0.8); --ink-faint: rgba(255, 255, 255, 0.55); --rule-firm: rgba(255, 255, 255, 0.15); }
	@media (min-height: 620px) {
		.download-dialog:has(:global(.select-list)) { overflow: visible; }
	}
	.download-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
	.download-actions button { padding: 7px 16px; border-radius: 7px; font: inherit; font-size: 0.86rem; font-weight: 600; cursor: pointer; }
	.download-cancel { border: 1px solid rgba(255, 255, 255, 0.2); background: none; color: #fff; }
	.download-go { border: 1px solid var(--accent); background: var(--accent); color: var(--accent-ink, #000); }
	.download-go:disabled { opacity: 0.6; cursor: default; }
	.popup-item.file-name-info { display: block; font-size: 0.72rem; white-space: normal; overflow-wrap: anywhere; user-select: text; }

	.episodes-btn { font-size: 0.78rem; }
	.login-btn { color: var(--accent); border-color: var(--accent); font-size: 0.78rem; }
	.add-btn { background: var(--good); color: #fff; border-color: var(--good); cursor: pointer; }
	.add-btn:hover { filter: brightness(1.12); color: #fff; }
	.add-btn:disabled { opacity: 0.6; cursor: wait; }
	.in-library-btn { color: var(--good); border-color: var(--good); text-decoration: none; }
	.in-library-btn:hover { background: rgba(255, 255, 255, 0.06); color: var(--good); }
	/* A switch in the settings menu (Autoplay, Auto-skip, Autosync): a dot that lights up when on. */
	.popup-switch .switch-dot { width: 10px; height: 10px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, 0.4); flex: none; }
	.popup-switch.active .switch-dot { background: var(--accent, #e994c2); border-color: var(--accent, #e994c2); }
	.mark-watched-btn { color: var(--accent); border-color: var(--accent); cursor: pointer; }
	.mark-watched-btn:hover { background: rgba(255, 255, 255, 0.06); }

	/* --------------------------------------------------------- player body */
	/* The video uses the whole screen, under the top bar (which hides while playing); only the
	   side panels start below the bar. */
	.player-body { display: flex; flex: 1; min-height: 0; }

	/* --------------------------------------------------------- sidebar */
	.sidebar { margin-top: 45px; width: 240px; flex: none; display: flex; flex-direction: column; background: rgba(0, 0, 0, 0.75); border-right: 1px solid rgba(255, 255, 255, 0.06); overflow: hidden; }
	.sidebar-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 8px 0 12px; }
	.sidebar-label { font-size: 0.78rem; font-weight: 600; color: rgba(255, 255, 255, 0.55); text-transform: uppercase; letter-spacing: 0.04em; }
	.sidebar-hide { display: flex; align-items: center; gap: 2px; padding: 4px 10px 4px 6px; font-size: 0.8rem; font-weight: 600; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: var(--radius-sm); background: rgba(255, 255, 255, 0.08); color: #fff; cursor: pointer; }
	.sidebar-hide:hover, .sidebar-hide:focus-visible { background: rgba(255, 255, 255, 0.18); }
	:global(html.tv) .sidebar-hide { padding: 8px 16px 8px 10px; font-size: 1rem; }
	.season-tabs { display: flex; flex-wrap: wrap; gap: 2px; padding: 8px 10px; border-bottom: 1px solid rgba(255, 255, 255, 0.06); }
	.season-tab { padding: 4px 10px; font-size: 0.76rem; font-weight: 600; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: var(--radius-sm); background: rgba(255, 255, 255, 0.04); color: rgba(255, 255, 255, 0.6); cursor: pointer; }
	.season-tab.active { background: var(--accent); color: #fff; border-color: var(--accent); }
	.season-tab:hover:not(.active) { border-color: rgba(255, 255, 255, 0.25); }
	.episode-list { list-style: none; margin: 0; padding: 4px 0; overflow-y: auto; flex: 1; }
	.ep-btn { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 14px; border: none; background: none; color: rgba(255, 255, 255, 0.8); cursor: pointer; text-align: left; font-size: 0.84rem; }
	.ep-btn:hover { background: rgba(255, 255, 255, 0.06); }
	.ep-btn.playing { background: rgba(217, 122, 131, 0.15); color: var(--accent); }
	.ep-btn.watched { color: rgba(255, 255, 255, 0.45); border-left: 3px solid var(--good, #4caf50); background: rgba(76, 175, 80, 0.07); }
	.ep-btn.ep-extra { text-decoration: none; align-items: baseline; }
	.ep-extra-tag { flex-shrink: 0; min-width: 2.8em; padding: 1px 5px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.22); background: rgba(255, 255, 255, 0.07); color: rgba(255, 255, 255, 0.78); font-size: 0.62rem; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; text-align: center; }
	.ep-btn.watched .ep-extra-tag { border-color: rgba(76, 175, 80, 0.45); color: rgba(255, 255, 255, 0.5); }
	.ep-extra-year { flex-shrink: 0; margin-left: auto; font-size: 0.72rem; color: rgba(255, 255, 255, 0.42); }
	.ep-btn.partial { border-left: 3px solid var(--accent); }
	.ep-btn:disabled { opacity: 0.5; cursor: wait; }
	.ep-num { font-weight: 700; min-width: 2.2em; }
	.ep-li { position: relative; }
	.ep-btn.unavailable { opacity: 0.4; cursor: default; }
	.ep-btn.unavailable:hover { background: none; }
	.ep-missing { margin-left: auto; font-size: 0.72rem; white-space: nowrap; }

	/* --------------------------------------------------------- cast sidebar */
	.cast-sidebar { padding: 0; }
	.credits-tabs .season-tab, .song-time { min-height: 32px; }
	.song-credit { display: flex; align-items: start; justify-content: space-between; gap: 8px; padding: 8px 12px; font-size: 0.88rem; overflow-wrap: anywhere; }
	.song-credit strong { color: #fff; font-weight: 700; }
	.song-credit.current { background: rgba(255, 105, 180, 0.16); }
	.song-artist { color: rgba(255, 255, 255, 0.65); }
	.song-album { font-size: 0.78rem; color: rgba(255, 255, 255, 0.5); padding: 10px 14px 0; margin: 0; }
	.song-time { flex: none; white-space: nowrap; }
	:global(html.tv) .credits-tabs .season-tab, :global(html.tv) .song-time { min-height: 42px; font-size: 1rem; }
	.cast-loading { font-size: 0.8rem; color: rgba(255, 255, 255, 0.4); padding: 16px 14px; margin: 0; }
	.cast-list { list-style: none; margin: 0; padding: 4px 0; overflow-y: auto; flex: 1; }
	.cast-item { display: flex; align-items: center; gap: 12px; padding: 10px 14px; }
	.cast-photo { width: 48px; height: 64px; border-radius: 6px; overflow: hidden; flex: none; background: rgba(255, 255, 255, 0.06); display: grid; place-items: center; }
	.cast-photo img { width: 100%; height: 100%; object-fit: cover; }
	.cast-fallback { width: 100%; height: 100%; display: grid; place-items: center; font-size: 0.78rem; font-weight: 700; letter-spacing: 0.04em; color: #fff; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.35); }
	.cast-info { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
	.cast-name { font-size: 0.88rem; font-weight: 600; color: rgba(255, 255, 255, 0.85); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	/* The name, with the age they were when it came out at the far end. */
	.cast-top { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
	.cast-age { margin-left: auto; flex-shrink: 0; font-size: 0.72rem; color: rgba(255, 255, 255, 0.4); font-variant-numeric: tabular-nums; }
	.cast-char { font-size: 0.76rem; color: rgba(255, 255, 255, 0.4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.cast-sidebar { border-right: none; border-left: 1px solid rgba(255, 255, 255, 0.06); }
	.cast-link { display: flex; align-items: center; gap: 10px; text-decoration: none; color: inherit; width: 100%; }
	.cast-item:hover { background: rgba(255, 255, 255, 0.06); }
	.cast-item:hover .cast-name { color: var(--accent); }

	/* --------------------------------------------------------- video area */
	.video-area { position: relative; flex: 1; background: #000; min-height: 0; min-width: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
	.player-page.hide-cursor, .player-page.hide-cursor * { cursor: none !important; }

	/* Force a consistent GPU compositor layer on <video> and subtitles so Windows DirectComposition
	   doesn't flip-flop the video in/out of a hardware overlay (1-frame vertical jump) as captions appear. */
	.video-area video { width: 100%; height: 100%; display: block; outline: none; transform: translateZ(0); }
	.video-area video.buffering { opacity: 0.3; }
	/* Signs and songs drawn as made (styledSubs.ts): over the picture, under the captions and controls. */
	.video-area :global(canvas.styled-subs) { z-index: 4; pointer-events: none; }
	.video-area video.old-picture { opacity: 0; }
	.video-area video.standby { position: absolute; inset: 0; opacity: 0; pointer-events: none; }
	.player-status { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; font-size: 0.9rem; color: #888; z-index: 1; }

	.login-prompt { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; color: #aaa; font-size: 0.95rem; text-align: center; padding: 40px 20px; width: 100%; }
	.login-action { font-size: 0.95rem; font-weight: 600; padding: 10px 28px; border-radius: var(--radius-sm); border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; }
	.login-action:hover { filter: brightness(1.12); }

	/* --------------------------------------------------------- click layer */
	.click-layer { position: absolute; inset: 0; z-index: 1; cursor: pointer; }

	/* --------------------------------------------------------- subtitle overlay */
	.subtitle-display { position: absolute; bottom: 80px; left: 10%; right: 10%; text-align: center; color: #fff; font-size: 1.4rem; line-height: 1.5; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9), 0 0 10px rgba(0, 0, 0, 0.7); z-index: 5; background: rgba(0, 0, 0, 0.5); padding: 6px 16px; border-radius: 4px; width: fit-content; margin: 0 auto; transform: translateZ(0); }
	.subtitle-display.top { top: 60px; bottom: auto; }
	/* No box: white text with a dark outline all round, so it reads on any picture. */
	.subtitle-display.bold { font-weight: 700; }
	.subtitle-display.plain { background: none; padding: 0 16px; text-shadow: 0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000, 0 2px 8px rgba(0, 0, 0, 0.8); }
	.sub-look { display: flex; align-items: center; gap: 6px; padding: 4px 14px 8px; flex-wrap: wrap; }
	.sub-look .sub-delay-jump.on { background: rgba(255, 255, 255, 0.3); }
	.sub-look .sub-delay-jump:focus { background: #fff; color: #000; outline: none; }
	:global(html.tv) .sub-look .sub-delay-jump { padding: 8px 14px; font-size: 0.95rem; border-radius: 16px; }
	/* On a TV: a narrow panel down the right, under a third of the screen, one choice per line, so
	   the remote goes straight up and down it. It covered most of the screen (owner, 2026-11-29). */
	:global(html.tv) .popup-captions { right: 2vw; bottom: 64px; width: 30vw; min-width: 260px; max-width: 30vw; max-height: min(62vh, calc(100vh - 140px)); padding: 6px 0; scroll-padding: 40px 0; }
	:global(html.tv) .popup-captions .popup-item { padding: 6px 14px; font-size: 0.8rem; }
	:global(html.tv) .popup-captions .popup-item:focus { outline: none; background: #fff; color: #000; }
	:global(html.tv) .popup-captions .popup-item:focus .sub-source-badge { color: #000; }
	:global(html.tv) .popup-captions .sub-look,
	:global(html.tv) .popup-captions .tv-delay { flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: 4px; padding: 4px 14px 6px; white-space: normal; }
	:global(html.tv) .popup-captions .sub-look .sub-delay-jump,
	:global(html.tv) .popup-captions .tv-delay .sub-delay-jump,
	:global(html.tv) .popup-captions .tv-delay .sub-delay-reset { padding: 6px 12px; font-size: 0.8rem; border-radius: 6px; text-align: left; }
	:global(html.tv) .popup-captions .tv-delay .sub-delay-value { padding: 2px 0; font-size: 0.8rem; }
	:global(html.tv) .popup-captions :focus { outline-offset: -2px; }

	/* --------------------------------------------------------- PiP placeholder */
	.pip-placeholder { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--ink-faint); font-size: 1.1rem; pointer-events: none; z-index: 2; background: #000; }

	/* --------------------------------------------------------- controls overlay */
	.controls { position: absolute; bottom: 0; left: 0; right: 0; padding: 40px 16px 14px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.85)); opacity: 0; transition: opacity 0.3s ease; pointer-events: none; z-index: 10; }
	.controls.visible { opacity: 1; pointer-events: auto; }

	/* --------------------------------------------------------- progress bar */
	.progress-wrap { position: relative; padding: 8px 0; cursor: pointer; outline: none; }
	/* Highlighted with the remote: thicker, with its handle showing. */
	.progress-wrap:focus .progress-bar { height: 8px; box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.85); }
	.progress-wrap:focus .prog-handle { opacity: 1; }
	.prog-was { position: absolute; top: -6px; bottom: -6px; width: 3px; margin-left: -1.5px; border-radius: 2px; background: #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55); pointer-events: none; z-index: 2; }
	.prog-was-time { position: absolute; top: calc(100% + 4px); left: 50%; transform: translateX(-50%); padding: 1px 6px; border-radius: 4px; background: rgba(0, 0, 0, 0.8); color: #fff; font-size: 0.7rem; font-weight: 600; white-space: nowrap; }
	/* The picture of where the mouse is on the bar, with its time. */
	.scrub-preview { position: absolute; bottom: calc(100% + 6px); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 4px; pointer-events: none; z-index: 3; }
	.scrub-preview canvas { width: 168px; height: 94.5px; border-radius: 4px; border: 2px solid rgba(255, 255, 255, 0.85); background: #111; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6); }
	.scrub-time { padding: 2px 7px; border-radius: 4px; background: rgba(0, 0, 0, 0.8); color: #fff; font-size: 0.8rem; font-variant-numeric: tabular-nums; }
	.progress-bar { position: relative; height: 3px; background: rgba(255, 255, 255, 0.2); border-radius: 2px; transition: height 0.1s; }
	.progress-wrap:hover .progress-bar { height: 5px; }
	.prog-held { position: absolute; top: 0; bottom: 0; background: rgba(255, 255, 255, 0.13); pointer-events: none; }
	.prog-buffered { position: absolute; top: 0; left: 0; bottom: 0; background: rgba(255, 255, 255, 0.25); border-radius: inherit; pointer-events: none; }
	.prog-played { position: absolute; top: 0; left: 0; bottom: 0; background: var(--accent, #e994c2); border-radius: inherit; pointer-events: none; }
	.prog-segment { position: absolute; top: 0; bottom: 0; background: rgba(255, 210, 90, 0.8); pointer-events: none; }
	.prog-handle { position: absolute; top: 50%; width: 14px; height: 14px; background: var(--accent, #e994c2); border-radius: 50%; transform: translate(-50%, -50%); pointer-events: none; opacity: 0; transition: opacity 0.15s; }
	.prog-handle.dragging { opacity: 1; }
	.progress-wrap:hover .prog-handle { opacity: 1; }

	/* --------------------------------------------------------- control row */
	.ctrl-row { display: flex; align-items: center; gap: 4px; }
	.ctrl-btn { background: none; border: none; color: rgba(255, 255, 255, 0.85); padding: 6px; cursor: pointer; border-radius: 4px; display: flex; align-items: center; justify-content: center; flex: none; transition: color 0.15s, background 0.15s; }
	.ctrl-btn:hover { color: #fff; background: rgba(255, 255, 255, 0.1); }
	.ctrl-btn.active { color: var(--accent, #e994c2); }

	.vol-group { display: flex; align-items: center; gap: 0; position: relative; }
	/* The percentage over the knob while dragging (it follows the knob, and fades after letting go). */
	.vol-tip { position: absolute; bottom: calc(100% + 6px); transform: translateX(-50%); padding: 3px 7px; border-radius: 5px; background: rgba(18, 18, 18, 0.92); color: #fff; font-size: 0.75rem; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 0.15s ease; }
	.vol-tip.showing { opacity: 1; }
	.vol-slider { width: 0; overflow: hidden; transition: width 0.2s ease; padding-right: 0; }
	.vol-group:hover .vol-slider { width: 138px; padding-right: 8px; }
	.vol-slider input[type='range'] { width: 130px; height: 4px; -webkit-appearance: none; appearance: none; background: rgba(255, 255, 255, 0.25); border-radius: 2px; outline: none; cursor: pointer; vertical-align: middle; }
	.vol-slider input[type='range']::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; background: #fff; border-radius: 50%; cursor: pointer; border: none; }

	.time-display { font-size: 0.8rem; color: rgba(255, 255, 255, 0.75); white-space: nowrap; font-variant-numeric: tabular-nums; padding: 0 6px; user-select: none; }
	.ctrl-spacer { flex: 1; }

	/* --------------------------------------------------------- popups (settings / captions) */
	/* No background blur over the video anywhere here: on a Mac it stopped menus redrawing while
	   subtitles changed underneath (they vanished until the mouse went over them). Own layer too. */
	.popup { transform: translateZ(0); position: absolute; bottom: 60px; right: 16px; background: rgba(18, 18, 18, 0.96); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; padding: 8px 0; min-width: 190px; max-width: min(420px, calc(100vw - 16px)); max-height: 400px; max-height: min(400px, calc(100dvh - 180px)); overflow-y: auto; z-index: 20; }
	.popup-label { display: flex; align-items: center; font-size: 0.68rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: rgba(255, 255, 255, 0.4); margin: 0; padding: 8px 16px 4px; }
	.checking-label { gap: 7px; }
	.spin-inline { display: inline-block; width: 10px; height: 10px; border: 1.5px solid rgba(255,255,255,0.4); border-right-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite; flex: none; }
	.popup-item { display: flex; align-items: center; gap: 8px; padding: 7px 16px; font-size: 0.84rem; color: rgba(255, 255, 255, 0.8); cursor: pointer; border: none; background: none; width: 100%; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.popup-item:hover { background: rgba(255, 255, 255, 0.08); }
	.popup-item.active { color: var(--accent, #e994c2); }
	.popup-item.caption-status { white-space: normal; align-items: flex-start; cursor: default; line-height: 1.35; }
	.popup-item.caption-status:hover { background: none; }
	.caption-warning { margin: 0; padding: 2px 16px 8px; font-size: 0.72rem; line-height: 1.35; color: rgba(255, 255, 255, 0.5); }
	.popup-check { display: inline-flex; flex: none; }
	.popup-sub { font-size: 0.72rem; color: rgba(255, 255, 255, 0.35); margin-left: auto; }
	.popup-hint { font-size: 0.65rem; color: rgba(255, 255, 255, 0.3); cursor: help; border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 50%; width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; margin-left: 4px; }
	.copy-debug-btn { margin-left: auto; padding: 1px 8px; border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 4px; background: none; color: rgba(255, 255, 255, 0.5); font-size: 0.65rem; cursor: pointer; }
	.copy-debug-btn:hover { color: #fff; border-color: rgba(255, 255, 255, 0.4); }
	.popup-info { cursor: default; font-size: 0.85rem; color: rgba(255, 255, 255, 0.5); }
	.popup-divider { border: none; border-top: 1px solid rgba(255, 255, 255, 0.08); margin: 6px 0; }

	/* Speed: a row of small buttons, the one playing at in the accent colour. */
	.speed-row { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 12px 6px; }
	.speed-chip { padding: 4px 8px; border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 6px; background: none; color: rgba(255, 255, 255, 0.8); font-size: 0.78rem; cursor: pointer; font-variant-numeric: tabular-nums; }
	.speed-chip:hover, .speed-chip:focus-visible { background: rgba(255, 255, 255, 0.08); }
	.speed-chip.active { color: var(--accent, #e994c2); border-color: var(--accent, #e994c2); }
	.sleep-left { margin-inline-start: 8px; color: var(--accent, #e994c2); font-variant-numeric: tabular-nums; }
	.sleep-note { margin: 0; padding: 10px 16px; border-radius: 8px; background: rgba(0, 0, 0, 0.78); color: #fff; font-size: 0.9rem; }
	.brightness-head { display: flex; align-items: center; justify-content: space-between; padding-right: 12px; }
	.brightness-head .popup-label { margin-bottom: 0; }
	.brightness-reset { border: 0; background: none; color: rgba(255, 255, 255, 0.58); font: inherit; font-size: 0.72rem; cursor: pointer; }
	.brightness-reset:hover:not(:disabled) { color: #fff; }
	.brightness-reset:disabled { opacity: 0.35; cursor: default; }
	.brightness-row { display: flex; align-items: center; gap: 9px; padding: 4px 12px 7px; }
	.brightness-row input { flex: 1; min-width: 0; accent-color: var(--accent, #e994c2); }
	.brightness-value { width: 3.1em; text-align: right; font-size: 0.76rem; color: rgba(255, 255, 255, 0.72); font-variant-numeric: tabular-nums; }

	/* --------------------------------------------------------- file name tooltips */
	.file-token { position: relative; cursor: help; text-decoration: underline; text-decoration-style: dotted; text-decoration-color: rgba(255, 255, 255, 0.3); text-underline-offset: 2px; }
	.file-token:hover { text-decoration-color: rgba(255, 255, 255, 0.6); }
	.file-token:hover::after { content: attr(data-tip); position: absolute; top: calc(100% + 6px); left: 50%; transform: translateX(-50%); white-space: normal; max-width: 300px; width: max-content; text-align: center; background: rgba(0, 0, 0, 0.95); color: #ddd; padding: 5px 10px; border-radius: 4px; font-size: 0.72rem; font-weight: 400; pointer-events: none; z-index: 100; border: 1px solid rgba(255, 255, 255, 0.12); }

	/* --------------------------------------------------------- episode names */
	.ep-name { flex: 1; min-width: 0; font-weight: 400; font-size: 0.78rem; color: rgba(255, 255, 255, 0.55); line-height: 1.4; }
	.ep-btn.playing .ep-name { color: var(--accent); opacity: 0.8; }

	/* --------------------------------------------------------- subtitle language groups */
	.sub-lang-label { font-size: 0.7rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: rgba(255, 255, 255, 0.5); margin: 0; padding: 6px 16px 2px; }
	.sub-name-col { display: flex; flex-direction: column; flex: 1; min-width: 0; }
	.sub-name-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
	.sub-note { font-size: 0.68rem; color: rgba(255, 255, 255, 0.4); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.sub-name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
	.copy-mbps { color: rgba(255, 255, 255, 0.55); }
	.sub-source-badge.sharpest { color: var(--accent, #f29ac2) !important; border-color: currentColor; }
	.sub-source-badge { flex: none; font-size: 0.62rem; padding: 1px 5px; border-radius: 3px; background: rgba(255, 255, 255, 0.08); color: rgba(255, 255, 255, 0.4) !important; text-transform: uppercase; letter-spacing: 0.03em; border: 1px solid rgba(255, 255, 255, 0.1); }

	/* --------------------------------------------------------- subtitle delay (in the subtitles and audio menu) */
	.menu-delay { display: flex; align-items: center; gap: 6px; padding: 4px 14px 8px; white-space: nowrap; }
	.sub-delay-jump { padding: 4px 8px; font-size: 0.72rem; font-weight: 600; background: rgba(255, 255, 255, 0.1); border: none; border-radius: 12px; color: white; cursor: pointer; }
	.sub-delay-jump:hover { background: rgba(255, 255, 255, 0.2); }
	.sub-delay-value { font-size: 0.82rem; font-variant-numeric: tabular-nums; min-width: 48px; text-align: center; color: rgba(255, 255, 255, 0.85); }
	.sub-delay-reset { background: none; border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 4px; color: rgba(255, 255, 255, 0.6); font-size: 0.72rem; padding: 2px 8px; cursor: pointer; }
	.sub-delay-reset:hover { color: white; border-color: rgba(255, 255, 255, 0.4); }

	/* --------------------------------------------------------- buffering spinner */
	.buffering-overlay { position: absolute; inset: 0; display: grid; place-items: center; z-index: 4; pointer-events: none; }
	.slow-offer { position: absolute; top: 60px; left: 50%; transform: translateX(-50%); z-index: 30; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: center; padding: 8px 12px; border-radius: 8px; background: rgba(0, 0, 0, 0.85); color: rgba(255, 255, 255, 0.9); font-size: 0.85rem; max-width: calc(100% - 32px); }
	.slow-offer button { border: 1px solid rgba(255, 255, 255, 0.25); background: rgba(255, 255, 255, 0.1); color: #fff; border-radius: 6px; padding: 5px 10px; font-size: 0.82rem; cursor: pointer; }
	.slow-offer button:hover, .slow-offer button:focus { background: rgba(255, 255, 255, 0.25); }
	.slow-offer .slow-offer-close { border-color: transparent; background: none; padding: 2px 8px; font-size: 1.05rem; line-height: 1.2; }
	.slow-offer .slow-offer-close:hover, .slow-offer .slow-offer-close:focus { background: rgba(255, 255, 255, 0.2); }
	.quality-toast { position: absolute; top: 60px; left: 50%; transform: translateX(-50%); padding: 6px 16px; border-radius: 6px; background: rgba(0, 0, 0, 0.75); color: rgba(255, 255, 255, 0.85); font-size: 0.82rem; z-index: 9; pointer-events: none; }
	/* Stays while auto-timing works (the toasts fade after 5 s). */
	.quality-toast.timing-note { animation: none; }

	.scan-badge { position: absolute; top: 50%; left: 50%; z-index: 9; transform: translate(-50%, -50%); padding: 14px 26px; border-radius: 10px; background: rgba(0, 0, 0, 0.7); color: #fff; font-size: 2rem; font-weight: 700; pointer-events: none; }
	:global(html.tv) .next-ep-btn:focus { border-color: #fff; background: #fff; color: #000; outline: none; }
	.next-ep-overlay { position: absolute; bottom: 100px; right: 24px; z-index: 8; display: flex; flex-direction: column; align-items: flex-end; gap: 10px; animation: fadeSlideIn 0.4s ease; }
	.skip-btn { padding: 11px 22px; border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 6px; background: rgba(0, 0, 0, 0.75); color: #fff; font-size: 0.95rem; font-weight: 600; cursor: pointer; transition: background 0.2s, border-color 0.2s, opacity 0.3s; }
	.skip-btn:hover { background: rgba(30, 30, 30, 0.95); border-color: var(--accent); }
	.skip-btn.tucked { opacity: 0; pointer-events: none; transition: opacity 0.6s; }
	.next-ep-btn { display: flex; flex-direction: column; gap: 4px; padding: 14px 22px; border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 6px; background: rgba(0, 0, 0, 0.75); color: #fff; cursor: pointer; transition: background 0.2s, border-color 0.2s, opacity 0.3s; }
	.next-ep-btn:hover { background: rgba(30, 30, 30, 0.95); border-color: var(--accent); }
	.next-ep-label { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: rgba(255, 255, 255, 0.6); }
	.next-ep-title { font-size: 0.95rem; font-weight: 600; }
	@keyframes fadeSlideIn { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; transform: translateX(0); } }

	.buffering-spinner { width: 48px; height: 48px; border: 4px solid rgba(255, 255, 255, 0.15); border-top-color: rgba(255, 255, 255, 0.8); border-radius: 50%; animation: spin 0.8s linear infinite; }

	/* --------------------------------------------------------- feedback dialog */
	.feedback-overlay {
		position: absolute;
		inset: 0;
		z-index: 60;
		display: grid;
		place-items: center;
		padding: 16px;
		background: rgba(0, 0, 0, 0.58);
	}
	.feedback-box {
		width: min(460px, 100%);
		max-height: calc(100% - 24px);
		overflow: auto;
		padding: 14px 16px;
		border: 1px solid rgba(255, 255, 255, 0.14);
		border-radius: 12px;
		background: rgba(18, 18, 18, 0.98);
		color: #fff;
		box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
	}
	.feedback-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
	.feedback-head strong { font-size: 1rem; }
	.feedback-close { display: grid; place-items: center; padding: 4px; border: 0; border-radius: 6px; background: none; color: rgba(255, 255, 255, 0.65); cursor: pointer; }
	.feedback-close:hover { color: #fff; background: rgba(255, 255, 255, 0.1); }
	.feedback-hint { margin: 8px 0 10px; font-size: 0.78rem; line-height: 1.4; color: rgba(255, 255, 255, 0.62); }
	.feedback-text {
		display: block;
		width: 100%;
		box-sizing: border-box;
		min-height: 96px;
		padding: 9px 10px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.06);
		color: #fff;
		font: inherit;
		font-size: 0.88rem;
		line-height: 1.4;
		resize: vertical;
	}
	.feedback-text::placeholder { color: rgba(255, 255, 255, 0.35); }
	.feedback-text:focus { outline: none; border-color: var(--accent, #e994c2); }
	.feedback-status { margin: 8px 0 0; font-size: 0.8rem; color: rgba(255, 255, 255, 0.75); }
	.feedback-status.bad { color: #ff8a80; }
	.feedback-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
	.feedback-btn { padding: 7px 12px; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 7px; background: rgba(255, 255, 255, 0.06); color: #fff; font: inherit; font-size: 0.82rem; cursor: pointer; }
	.feedback-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.12); }
	.feedback-btn.primary { border-color: var(--accent, #e994c2); background: var(--accent, #e994c2); color: #1a1115; font-weight: 700; }
	.feedback-btn.primary:hover:not(:disabled) { filter: brightness(1.05); }
	.feedback-btn:disabled { opacity: 0.45; cursor: default; }

	/* --------------------------------------------------------- responsive */
	@media (max-width: 1000px) {
		.player-bar { flex-wrap: wrap; gap: 6px; }
		.player-bar .bar-btn { padding: 4px 8px; }
		.player-bar .file-pick-wrap { min-width: 0; max-width: 100%; }
		.player-bar .file-pick-btn { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
	}

	/* A rotated phone: the same one-line top bar, so it never stacks over the controls or list. */
	@media (pointer: coarse) and (max-height: 600px) {
		.popup:not(.popup-files) { max-height: min(400px, calc(100dvh - 150px)); }
		.player-bar { flex-wrap: nowrap; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; gap: 5px; padding: 5px 8px 10px; }
		.player-bar::-webkit-scrollbar { display: none; }
		.player-title { flex: 1 1 80px; font-size: 0.84rem; }
		.bar-btn { padding: 4px 8px; font-size: 0.74rem; }
		.sidebar { width: 190px; max-height: none; }
	}

	/* A phone held upright: the bar scrolls sideways on one line instead of stacking over the
	   episode list, and the list sits below the bar instead of under it. */
	@media (max-width: 700px) {
		.player-bar { flex-wrap: nowrap; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; gap: 5px; padding: 5px 8px 10px; }
		.player-bar::-webkit-scrollbar { display: none; }
		.player-title { order: 0; flex: 1 1 80px; width: auto; font-size: 0.86rem; }
		.bar-btn { padding: 4px 8px; font-size: 0.74rem; }
		.sidebar { width: 180px; }
	}

	@media (max-width: 560px) {
		.popup:not(.popup-files) { max-width: calc(100vw - 16px); max-height: min(400px, calc(100dvh - 150px)); }
		.player-title { order: 0; width: auto; flex: 1 1 70px; font-size: 0.84rem; }
		.add-btn { margin-left: 0; flex: 0 0 auto; text-align: center; }
		.player-body { flex-direction: column; }
		.sidebar { width: 100%; max-height: 180px; border-right: none; border-bottom: 1px solid rgba(255, 255, 255, 0.06); }
		/* The time gets a line of its own above the buttons (the spacer breaks the line): beside them, the last ones
		   (picture in picture, full screen) were past the screen's edge on a phone. */
		.player-page:not(.mini) .controls { padding: 40px 8px 12px; }
		.player-page:not(.mini) .ctrl-row { flex-wrap: wrap; justify-content: space-between; gap: 0; }
		.player-page:not(.mini) .ctrl-row :is(.time-display, .go-live) { order: -2; }
		.player-page:not(.mini) .ctrl-spacer { order: -1; flex: 0 0 100%; }
		.player-page:not(.mini) .popup:not(.popup-files) { bottom: 84px; right: 8px; }
		.player-page:not(.mini):has(.controls.visible) .subtitle-display:not(.top) { bottom: 100px; }
	}
	@media (max-width: 350px) {
		.player-page:not(.mini) .ctrl-btn { padding: 4px; }
	}
	/* (A phone's own buttons set the volume. The slider would open at a tap on Mute and push the last buttons down.) */
	@media (max-width: 560px) and (hover: none) {
		.player-page:not(.mini) .vol-slider { display: none; }
	}

	/* Live TV in the player. */
	.live-badge {
		flex: none;
		padding: 2px 8px;
		border-radius: 4px;
		background: #d92d3a;
		color: #fff;
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.06em;
	}
	.live-star :global(.star) { color: rgba(255, 255, 255, 0.85); }
	.live-star :global(.star.saved) { color: var(--star); }
	.live-star :global(.star:hover) { background: rgba(255, 255, 255, 0.15); }
	.replay-badge { background: #4a5a52; }
	.live-now { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; }
	.live-dot { width: 8px; height: 8px; border-radius: 50%; background: #d92d3a; }
	.go-live {
		padding: 4px 10px;
		border: 1px solid rgba(255, 255, 255, 0.4);
		border-radius: 4px;
		background: transparent;
		color: #fff;
		font: inherit;
		font-size: 0.82rem;
		cursor: pointer;
	}
	.go-live:hover, .go-live:focus-visible { background: rgba(255, 255, 255, 0.15); }
</style>
