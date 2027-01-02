import { languageFromLabel, nameMentions } from './i18n/languages';
import { nativeCopy, ordinaryCopies } from './sourceFallback';

/** The quality the player reaches for first. */
export const PREFERRED_QUALITY = '1080p';

type Pickable = { pendingLink?: boolean; lastResort?: boolean; quality: string; size: string; name?: string; source?: string; audio?: string; hevc?: boolean; burnedIn?: boolean; unverifiedAudio?: boolean; part?: number;
	/** A cut the resolver worked out from its measured length (e.g. Theatrical), when the name has no tag. */
	cut?: string };

let hevcAnswer: boolean | null = null;

/** Whether this TV or computer can play HEVC video (7Movies' Orion copies). */
export function canPlayHevc(): boolean {
	if (hevcAnswer === null) {
		try {
			hevcAnswer =
				typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"');
		} catch {
			hevcAnswer = false;
		}
	}
	return hevcAnswer;
}

/** A copy this device can play: anything but HEVC where HEVC can't be played. */
export const playableHere = (file: { hevc?: boolean }) => !file.hevc || canPlayHevc();

/** A profile dub can be labelled on the source or in the file name. */
export function matchesAudio(file: Pick<Pickable, 'audio' | 'name'>, audio: string): boolean {
	if (!audio) return false;
	if (file.audio) return file.audio === audio;
	const language = languageFromLabel(audio);
	return Boolean(language && nameMentions(language, file.name));
}

export type MovieCopy = Pickable & { fid: number; shareKey?: string };
/** What's kept about a copy (how sharp it is, its sound) is under this: Showbox's file number, or another source's share key. (A Showbox file's own share key is its folder's, the same for a whole show.) */
export const movieCopyKey = (f: { fid: number; shareKey?: string; source?: string }) => ((f.source || f.fid < 0) && f.shareKey) || `fid:${f.fid}`;

// On equal measurements prefer a clean Showbox file, then a known resolution and a stable source order.
function movieTieRank(file: MovieCopy, height: number): number {
	if (!file.source) return 0;
	const order = ['Vidfast', 'Movy', 'HydraHD', 'Rive', 'Vixsrc', '7Movies'];
	const index = order.indexOf(file.source);
	return (height ? 1 : 2 + order.length) + (index < 0 ? order.length : index);
}

/** Rank already measured copies at startup, all in the language it's wanted in (copyChoice.ts). Never wait for a probe or compare opening credits. */
export function bestMeasuredMovie<T extends MovieCopy>(
	first: T, files: T[], samples: Record<string, { mbps: number; height: number; from: string }>
): T {
	if (isImaxCopy(first) && !isCinemaRecording(first.name)) return first;
	let best = first;
	let rate = 0;
	let rank = Infinity;
	// Apply the same checks to the starting file. Even a high-bitrate CAM is still a CAM.
	for (const file of [first, ...files]) {
		if (file.pendingLink || file.unverifiedAudio || file.burnedIn || file.part || !playableHere(file)) continue;
		if (file !== first && file.lastResort) continue;
		if (isFourK(file) || isCinemaRecording(file.name)) continue;
		const sample = samples[movieCopyKey(file)];
		if (!sample || sample.from === 'opening' || !sample.mbps) continue;
		// Allow a cropped widescreen 1080p encode, but never promote a 720p stream on bitrate alone.
		const height = sample.height || parseInt(file.quality);
		if (!(height > 720 && height <= 1100)) continue;
		const tie = movieTieRank(file, sample.height);
		const winsTie = tie < rank || (tie === rank && movieCopyKey(file) < movieCopyKey(best));
		if (sample.mbps > rate || (sample.mbps === rate && winsTie)) {
			best = file;
			rate = sample.mbps;
			rank = tie;
		}
	}
	return best;
}

/** A 4K file by its quality label ("2160p"). */
export const isFourK = (file: { quality: string }) => (parseInt(file.quality) || 0) >= 2160;

/**
 * Within the requested language, prefer an eligible IMAX movie, then the
 * requested quality. Use Showbox's size and audio ranking to break ties.
 *
 * Prefer a native 1080p release over a 4K downscale, which can look dark even
 * when the file doesn't say HDR. The player remembers copies missing a 1080p level.
 */
export function pickFile<T extends Pickable>(files: T[], wanted: string, audio = '', fourK: (file: T) => boolean = () => true, movie = false): T | null {
	files = files.filter(f => nativeCopy(f) && playableHere(f));
	// A film told in parts on the anime sites (Memories): a whole-film copy plays instead when there is one.
	if (files.some((f) => !f.part)) files = files.filter((f) => !f.part);
	const confirmed = files.filter(f => !f.unverifiedAudio);
	files = ordinaryCopies(confirmed.length ? confirmed : files);
	if (!files.length) return null;
	// Explicit picks and profile dubs have already narrowed the choices. An
	// implicit anime language should not force a manual check or torrent.
	const instant = files.filter(f => f.source !== 'AllAnime' && f.source !== 'Nyaa');
	if (instant.length) files = instant;
	const preferred = files.filter(f => matchesAudio(f, audio));
	if (preferred.length) files = preferred;
	if (movie) {
		// (An upload that's kept for last isn't what's ready: a proper source not asked yet goes before it.)
		const ready = files.filter(f => !f.pendingLink && !f.lastResort && !f.unverifiedAudio && !isCinemaRecording(f.name));
		if (ready.length) files = ready;
	}
	if (movie && parseInt(wanted) >= 1080) {
		const named = files.filter((f) => isImaxCopy(f) &&
			(f.source || wanted.toLowerCase() !== '1080p' || fourK(f)));
		if (named.length) files = named;
	}
	// A native copy can be on a different source from the 4K release.
	if (wanted.toLowerCase() === '1080p' && files.some(isFourK)) {
		const native = files.filter((f) => parseInt(f.quality) === 1080 && !isCinemaRecording(f.name) &&
			(f.source || fourK(f)));
		if (native.length) files = native;
	}
	const showbox = files.filter((f) => !f.source);
	// No Showbox copy: the language asked for; failing that, never the English dub unless it was
	// asked for (someone watching in Japanese isn't switched to it just because it's listed first).
	// Of those, one without subtitles in the picture first: Aniwave's burned-in copy came before
	// HiAnime's clean one just by being listed first (owner, 2026-11-15).
	if (!showbox.length) {
		// (Only among copies known to be in that audio: a 7Movies or Movy copy listed without being
		// checked has no audio said, and isn't preferred over a copy that's really there.)
		const langOk = files.filter((f) => audio === 'English' || f.audio !== 'English');
		const pool = langOk.length ? langOk : files;
		return pool.find(f => !f.burnedIn) ?? pool[0];
	}
	// Of the wanted quality: one with both languages first, then the largest. (It took the first
	// one listed: Dungeon Meshi E8 lists a 503 MB single-file copy before its 2.45 GB one. Then
	// "largest" alone put Re:Zero S2 on its 1.67 GB Japanese-only copy, past the 458 MB "dual"
	// one with the English dub that was being watched, 2026-10-24.)
	// Never a recording made in a cinema (TELESYNC, CAM…) while a proper copy is listed: every copy
	// streams at the same rate (Febbox makes its own 1080p), so the source is what you see. Brand New
	// Day's largest 1080p file was a TELESYNC, picked over the WEB ones (2026-11-06).
	const proper = showbox.filter((f) => !isCinemaRecording(f.name));
	const pool = proper.length ? proper : showbox;
	const best = (list: T[]) =>
		[...list].sort((a, b) => Number(bothLanguages(b)) - Number(bothLanguages(a)) || bytesOf(b.size) - bytesOf(a.size))[0];
	// (For 1080p, not a file known to stream at less, noted by the player for a week: `fourK` says
	// so for 1080p files too. A friend's Erased kept starting on its largest "1080p" file, 720p only.)
	const exactAll = pool.filter((f) => f.quality.toLowerCase() === wanted.toLowerCase());
	const exactOk = wanted.toLowerCase() === '1080p' ? exactAll.filter((f) => fourK(f)) : exactAll;
	const exact = exactOk.length ? exactOk : exactAll;
	if (wanted.toLowerCase() === '1080p') {
		if (exactOk.length) return best(exactOk);
		const standIns = pool.filter((f) => isFourK(f) && fourK(f));
		if (standIns.length) {
			const sdr = standIns.filter((f) => !isHdr(f.name));
			return best(sdr.length ? sdr : standIns);
		}
	}
	if (exact.length) return best(exact);
	const top = Math.max(...pool.map((f) => parseInt(f.quality) || 0));
	return best(pool.filter((f) => (parseInt(f.quality) || 0) === top));
}

/**
 * A recording made in a cinema, or a screener sent out before release, by its file name: CAM, TS,
 * TELESYNC, HDTS, TC, SCR, R5… (and c1nem4/SUNSCREEN's pre-release rips). Video copies and subtitles
 * alike. (R5 subtitles are loosely timed, two speakers to a line: Ice Age 3's came first in the list
 * and auto-timing took 20 minutes to fit them, 2026-11-07.)
 */
export function isCinemaRecording(name?: string): boolean {
	// .ts is also a transport stream extension. A TS tag before the extension still counts.
	const stem = name?.replace(/\.ts$/i, '') ?? '';
	return /(^|[^a-z])(?:(?:hd|hq)?[ ._-]?(?:cam(?:rip)?|ts|tc|telesync|telecine)|scr|dvdscr|screener|r5)([^a-z]|$)|c1nem4|sunscreen/i.test(stem);
}

/** Explicit release tags in a name: Extended, Theatrical, Director's cut... (see cutOf for length-inferred cuts). */
export function movieCut(name = ''): string {
	const words = name.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
	if (/\bextended\b/.test(words)) return 'Extended';
	if (/\btheatrical\b/.test(words)) return 'Theatrical';
	if (/\bdirectors? cut\b/.test(words)) return 'Director’s cut';
	if (/\bfinal cut\b/.test(words)) return 'Final cut';
	if (/\bunrated\b/.test(words)) return 'Unrated';
	if (/\buncut\b/.test(words)) return 'Uncut';
	return '';
}

/** The file's cut: its explicit name tag, else the one the resolver inferred from its measured length. */
export function cutOf(file: Pickable): string {
	return movieCut(file.name) || file.cut || '';
}

/**
 * Whether copies should say which cut they are. A film with one copy (or several copies of the
 * same cut) shows no cut name; only when the list really offers more than one edit. The menu's
 * copy rows then add the cut before the quality and source, so "Extended" or "Theatrical" tells
 * the choices apart.
 */
export function showsCuts(files: Pickable[]): boolean {
	const cuts = new Set<string>();
	for (const file of files) {
		// An untagged copy shows as Theatrical when cut names are shown (movieCopyLabel), so it
		// belongs to that same cut here: six unlabelled copies (or one with an inferred Theatrical
		// cut beside an untagged one) are still one cut, not two.
		cuts.add(cutOf(file) || 'Theatrical');
		if (cuts.size > 1) return true;
	}
	return false;
}

/**
 * A copy ripped from a cinema's Digital Cinema Package (DCP), not filmed with a camera.
 * (Doomsday's 4K Showbox file: "DCPRip.SDR.2160p", 30.26 GB, genuinely 3840x1608 HEVC.)
 */
export function isDcpRip(name?: string): boolean {
	return /(^|[^a-z0-9])dcp(?:[ ._-]?rip)?([^a-z0-9]|$)/i.test(name ?? '');
}

/**
 * A copy's label: its cut when cut names are shown (`showCut`; "Theatrical" when it has none), and
 * CAMRip when that applies. `showCut` is false for a film whose copies are all one cut, so
 * a single-cut title never prints "Theatrical" on every row (even when the resolver filled in the
 * cut from its measured length).
 */
export function movieCopyLabel(file: Pickable, showCut: boolean, cinemaLikely = false): string {
	const cut = showCut ? cutOf(file) || 'Theatrical' : '';
	// While a film is only in cinemas, even a provider-named copy (just "7Movies", "Movy") is a
	// recording or a screener in practice. The title's warning says so; the copy rows should
	// say so too, not leave only a filename tag for Showbox. A named DCPRip is a cinema copy
	// too, but a digital one, not a camera recording (Doomsday's leaked 4K file).
	const tag = isDcpRip(file.name) ? 'DCPRip' : isCinemaRecording(file.name) || cinemaLikely ? 'CAMRip' : '';
	return [cut, tag].filter(Boolean).join(' · ');
}

/** Resume only the actual file that was saved, in the current release's list. */
export function savedMovieCut<T extends MovieCopy>(files: T[], fid?: number, shareKey?: string): T | undefined {
	if (!fid || !files.some(f => cutOf(f))) return;
	return files.find(f => f.fid === fid && !f.pendingLink && !f.unverifiedAudio && !isCinemaRecording(f.name) &&
		(f.source ? Boolean(shareKey && f.shareKey === shareKey && cutOf(f)) : fid > 0));
}

/** When the cut is unspecified, only the original file is a confirmed match. */
export function sameMovieCut(selected: MovieCopy, file: MovieCopy): boolean {
	const cut = cutOf(selected);
	return cut ? cutOf(file) === cut : movieCopyKey(selected) === movieCopyKey(file);
}

/** A timestamp and its subtitle offset belong to one edit of the film. */
export function changedMovieCut(files: MovieCopy[], selected: MovieCopy, saved: { fid?: number; shareKey?: string }): boolean {
	if (!saved.fid || !files.some(f => cutOf(f))) return false;
	const previous = files.find(f => f.fid === saved.fid && (!f.source || f.shareKey === saved.shareKey));
	if (!previous) return Boolean(cutOf(selected));
	return cutOf(previous) !== cutOf(selected);
}

export function movieCutChoices(files: MovieCopy[]): MovieCopy[] {
	const available = files.filter(f => (!f.source || (f.shareKey && cutOf(f))) &&
		!f.pendingLink && !f.unverifiedAudio && playableHere(f) && !isCinemaRecording(f.name));
	const cuts = new Set(available.map(f => cutOf(f)));
	if (cuts.size < 2) return [];
	return [...cuts].flatMap(cut => {
		const file = pickFile(available.filter(f => cutOf(f) === cut), PREFERRED_QUALITY, '', undefined, true);
		return file ? [file] : [];
	});
}

export const cinemaOnlyMessage = 'Only camera recordings or screeners found so far.';

const possibleCinemaMessage = 'These copies may be camera recordings. No home release confirmed yet.';

/** A provider name, HD resolution or bitrate says nothing about how a movie was recorded. */
export function movieWarning(files: Pickable[], inCinemas = false, anotherCopy = false): string | undefined {
	const ready = files.filter(f => !f.pendingLink && !f.unverifiedAudio && playableHere(f));
	const marked = ready.filter(f => isCinemaRecording(f.name));
	if (marked.length && marked.length === ready.length && !anotherCopy) return cinemaOnlyMessage;
	// A DCPRip is a digital copy from a cinema projector, not a camera recording (Doomsday's 4K file).
	if (!marked.length && ready.some(f => isDcpRip(f.name))) return;
	if (inCinemas) return possibleCinemaMessage;
	if (!marked.length) return;
	const homeCopy = ready.some(f => !isCinemaRecording(f.name) &&
		/\b(?:web(?:[ ._-]?(?:dl|rip))?|blu[ ._-]?ray|b[rd]rip|dvd(?:rip)?|hdtv)\b/i.test(f.name?.replaceAll('_', ' ') ?? ''));
	if (!homeCopy) return possibleCinemaMessage;
}

export const hasImaxLabel = (name?: string) => /(^|[^a-z0-9])imax([^a-z0-9]|$)/i.test(name ?? '');

/** A named Full HD or better IMAX release, not a cinema recording. */
export const isImaxCopy = ({ name, quality }: Pick<Pickable, 'name' | 'quality'>) =>
	parseInt(quality) >= 1080 && hasImaxLabel(name) && !isCinemaRecording(name);

/** A copy whose name says it's HDR or Dolby Vision ("HDR10+", "DV", "DoVi", "HLG"). */
export const isHdr = (name: string | undefined) => /(^|[^a-z])(hdr\d*\+?|dv|dovi|dolby.?vision|hlg)([^a-z]|$)/i.test(name ?? '');

/** A copy whose name says its picture is HEVC (x265): harder to decode than H.264 (x264). */
export const isHevcName = (name: string | undefined) => /(^|[^a-z0-9])(x265|h\.?265|hevc|hvc1|hev1)([^a-z0-9]|$)/i.test(name ?? '');

/** A copy whose name says it has more than one language ("….1080p.dual.mkv", "Dual-Audio", "Multi"). */
export const bothLanguages = (file: { name?: string }) => /(^|[^a-z])(dual|multi)([^a-z]|$)/i.test(file.name ?? '');

/** "503.66 MB", "2.45 GB" → bytes (0 when it can't be read). */
export function bytesOf(size: string): number {
	const match = /([\d.]+)\s*([KMGT]?)B/i.exec(size ?? '');
	if (!match) return 0;
	return parseFloat(match[1]) * 1024 ** ' KMGT'.indexOf(match[2].toUpperCase() || ' ');
}

/**
 * Catalog's own window on the computer it runs on, not a TV or a phone: its video can come through
 * the computer and be downloaded there as it's watched (server/streamLink.ts, `ahead`).
 */
export const inCatalogsWindow = () =>
	typeof location !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && !/CatalogTV\//.test(navigator.userAgent);

/** Japanese or the English dub: the one last picked for an anime on this device (also Settings → Playback). */
export const ANIME_AUDIO = 'catalog:animeAudio';
export function animeInEnglish(): boolean {
	try {
		return localStorage.getItem(ANIME_AUDIO) === 'English';
	} catch {
		return false;
	}
}

/** When each title was last warmed up: again after 10 minutes, as links last 15 (a TV stays open for days). */
const warmed = new Map<string, number>();
const WARM_AGAIN_MS = 10 * 60 * 1000;
let lastWarmKey = '';
let moviePreview: Promise<MovieCopy[]> = Promise.resolve([]);

/**
 * Finds a title and starts its video link in the background, so opening it is near-instant:
 * asked exactly as the player will ask (same title, type and year, so it fills the same
 * server caches), with `warm=1` so the computer also starts the link for the episode the player
 * will start (the one given, else where it was left off). Films get theirs as part of the lookup.
 */
export type WarmTitle = { title: string; type: string; year?: number | string | null; season?: number; episode?: number; tmdb?: string };
export async function warmUpTitle(item: WarmTitle) {
	const key = `${item.title}:${item.type}:${item.year ?? ''}:${item.tmdb ?? ''}:${item.season ?? ''}:${item.episode ?? 0}`;
	// A different title replaces the opening being preloaded. Re-select it on return.
	const recent = Date.now() - (warmed.get(key) ?? 0);
	const skip = item.type === 'movie' ? lastWarmKey === key && recent < 4 * 60_000 : recent < WARM_AGAIN_MS;
	lastWarmKey = key;
	if (skip) return item.type === 'movie' ? moviePreview : [];
	warmed.set(key, Date.now());
	const result = previewFiles(item).catch(() => {
		warmed.delete(key);
		return [];
	});
	if (item.type === 'movie') moviePreview = result;
	return result;
}

async function previewFiles(item: WarmTitle): Promise<MovieCopy[]> {
	const params = new URLSearchParams({ title: item.title, nostream: '1', warm: '1', preview: '1' });
	if (item.type) params.set('type', item.type);
	if (item.year) params.set('year', String(item.year));
	if (item.tmdb) params.set('tmdb', item.tmdb);
	if (inCatalogsWindow()) params.set('ahead', '1');
	if (animeInEnglish()) params.set('dub', '1');
	if (item.type === 'tv' && item.season !== undefined && item.season >= 0 && item.episode) {
		params.set('resume_s', String(item.season));
		params.set('resume_e', String(item.episode));
	}
	const resp = await fetch(`/api/watch/resolve?${params}`);
	if (!resp.ok) throw new Error();
	if (item.type !== 'movie') return [];
	const answer = await resp.json();
	if (answer.error) throw new Error();
	const files: MovieCopy[] = answer.files ?? [];
	return files.filter(f => (answer.hasToken || f.source) && playableHere(f));
}

/**
 * Warms a title up once the pointer (or the TV's highlight) has rested on its Watch button for
 * a moment, so sweeping past buttons doesn't look up each one. `stop` when it moves off.
 */
export function warmWhenResting(wait: number) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		start(item: Parameters<typeof warmUpTitle>[0]) {
			clearTimeout(timer);
			timer = setTimeout(() => warmUpTitle(item), wait);
		},
		stop() {
			clearTimeout(timer);
			timer = undefined;
		}
	};
}
