/**
 * Which copy of a title plays when none is picked by hand, and in which language. The player, the Roku
 * (/api/roku/play) and the title lookup (/api/watch/resolve) all go by this, so each starts the same one.
 *
 * The rule (a friend, 2026-12-22: "always go to the sharpest video of whatever language you choose … until you
 * switch to English and it does the same thing"): the language picked for the show, in its sharpest copy, on every
 * episode and after closing and reopening.
 */
import { languageNameOf } from './i18n/languages';
import { ordinaryCopies, youtubeCopy } from './sourceFallback';
import { bestMeasuredMovie, bothLanguages, isCinemaRecording, isFourK, matchesAudio, movieCopyKey, pickFile, playableHere, PREFERRED_QUALITY, type MovieCopy } from './watch';

/** What's known of how sharp each copy is (server/copySharpness.ts), and of its sound tracks, by movieCopyKey(). */
export type Samples = Record<string, { mbps: number; height: number; from: string }>;
export type Heard = Record<string, string[]>;
/** The copy playing until now, or when the show was last watched, and its Mbps where that's known. */
export type LastCopy = { fid: number; shareKey?: string; mbps?: number };

export type Choosing<T> = {
	/** audioWanted(), and the title's own language. */
	languages: string[];
	original: string;
	movie?: boolean;
	quality?: string;
	samples?: Samples;
	heard?: Heard;
	/** Its source goes on until another copy is clearly sharper. */
	last?: LastCopy | null;
	/** One of Showbox's files, where a kind of them was picked for the show. */
	showbox?: (files: T[]) => T | null;
	/** False for a 1080p or 4K file known to have no 1080p in it. */
	has1080?: (file: T) => boolean;
};

/* ------------------------------------------------ the language */

/** A title's own language, by its TMDB code ("ko"). English when nobody knows. */
export const ownLanguage = (code: string, anime = false) => (anime ? 'Japanese' : languageNameOf(code) || 'English');

/**
 * The languages a title is wanted in, best first: the one picked by hand for it, then Catalog's own, then English
 * (owner, 2026-12-20), then the title's own (`original`). On a Catalog in English an anime is wanted in Japanese,
 * unless this device starts anime in the dub (`dub`): 4.19.0 put English first there too, and everyone who watched
 * in Japanese got the dub.
 */
export function audioWanted({ picked = '', catalog = '', original = '', anime = false, dub = false }): string[] {
	const own = catalog && catalog !== 'English' ? [catalog, 'English'] : [anime && !dub ? 'Japanese' : 'English'];
	return [...new Set([picked, ...own, original].filter(Boolean))];
}

/** Whether a copy has sound in `language`: by its tracks when it last played, its label or its name. */
export function speaks(file: MovieCopy, language: string, original: string, heard: Heard = {}): boolean {
	const known = heard[movieCopyKey(file)];
	const tracks = (known ?? []).map(languageNameOf);
	if (tracks.includes(language)) return true;
	// (A track named "Stereo" says nothing about its language.)
	if (tracks.length && tracks.every(Boolean)) return false;
	if (file.audio) return file.audio === language;
	// Nothing said: the title's own language. "Dual" has English besides, unless it had only one track when it played.
	return matchesAudio(file, language) || language === original || (language === 'English' && bothLanguages(file) && known?.length !== 0);
}

/** The copies in the first of `languages` there are any in. None in any of them: all of them, and `language` is ''. */
export function inWantedAudio<T extends MovieCopy>(files: T[], languages: string[], original: string, heard?: Heard): { files: T[]; language: string } {
	for (const language of languages) {
		const own = files.filter((file) => speaks(file, language, original, heard));
		if (own.length) return { files: own, language };
	}
	return { files, language: '' };
}

/* ------------------------------------------------ how sharp */

/** The source a copy is from, the same for all its episodes ("animesuge"). '' for Showbox's files. */
export const siteOf = (copy: { fid: number; shareKey?: string }) => (copy.fid < 0 ? (copy.shareKey ?? '').split(':')[0] : '');

/** From a paid debrid account, or an addon that may use one: each look at one can add to that account. */
const paid = (file: MovieCopy) => /^(debrid|addon):/.test(file.shareKey ?? '');

/** Never picked for being sharp: not checked yet, subtitles in the picture, a cinema recording, 4K made smaller, YouTube, a torrent, or a site that may ask for a check. */
const passedOver = (file: MovieCopy) =>
	Boolean(file.pendingLink || file.burnedIn || file.lastResort || file.part) || !playableHere(file) || isFourK(file) || isCinemaRecording(file.name) || youtubeCopy(file) || file.source === 'AllAnime' || file.source === 'Nyaa';

/** A copy's measured Mbps: 0 when it's 720p or less (never better for its Mbps), null when it isn't known. `unsaid`: the height to go by when neither its video nor its source says. */
function rateOf(file: MovieCopy, samples: Samples, unsaid = 0): number | null {
	const sample = samples[movieCopyKey(file)];
	const height = sample?.height || parseInt(file.quality) || unsaid;
	if (!sample?.mbps || sample.from === 'opening' || height > 1100) return null;
	return height > 720 ? sample.mbps : 0;
}

/** What a copy counts as until it's measured: Showbox's are about 3 Mbps, the other sites' middle one about 2, a paid one's far more. */
const usualMbps = (file: MovieCopy) => (paid(file) ? 6 : file.source ? 2 : 3);
/** One of Showbox's under this (a normal Febbox 1080p is about 3.4) is weak. */
export const WEAK_MBPS = 2.8;
/** How much sharper another copy has to be. Less can't be seen, and two close ones would trade places every episode. */
const CLEARLY = 1.2;

/** The sharpest copy measured, or `first` unless another is clearly sharper. `firstMbps`: what `first` had an episode ago, when it isn't measured itself. */
export function sharpestCopy<T extends MovieCopy>(first: T, files: T[], samples: Samples, firstMbps = 0): T {
	let best = first;
	let need = (rateOf(first, samples, 1080) ?? (firstMbps || usualMbps(first))) * CLEARLY;
	for (const file of files) {
		if (file === first || passedOver(file)) continue;
		const rate = rateOf(file, samples) ?? 0;
		if (!rate || rate < need || (best !== first && rate === need)) continue;
		best = file;
		need = rate;
	}
	return best;
}

/** Whether a copy picked by hand is just the sharpest measured of these: then it's sharpness that was picked, not its source. */
export function isSharpest(file: MovieCopy, files: MovieCopy[], samples: Samples): boolean {
	const own = passedOver(file) ? 0 : (rateOf(file, samples, 1080) ?? 0);
	const others = files.filter((one) => movieCopyKey(one) !== movieCopyKey(file) && !passedOver(one)).map((one) => rateOf(one, samples, 1080) ?? 0);
	return own > 0 && others.some(Boolean) && others.every((rate) => rate <= own);
}

/* ------------------------------------------------ both */

/** The copies in the best language there is one in, without YouTube's unless that's all there is. */
const ownCopies = <T extends MovieCopy>(files: T[], how: Choosing<T>) => ordinaryCopies(inWantedAudio(files, how.languages, how.original, how.heard).files);

/** The one to start with: from the source playing until now, else Showbox's file of the kind picked for the show, else pickFile()'s. */
function usualCopy<T extends MovieCopy>(own: T[], { last, showbox, movie, quality = PREFERRED_QUALITY, has1080 = () => true }: Choosing<T>): T | null {
	const site = last && !movie ? siteOf(last) : '';
	const same = site ? own.filter((file) => siteOf(file) === site && !passedOver(file)) : [];
	return same.find((file) => file.fid === last?.fid) ?? same[0] ?? showbox?.(own) ?? pickFile(own, quality, '', has1080, movie);
}

/** 720p or less asked for, or 4K where there is a 4K file: that's what plays, however sharp another is. */
const askedFor = (first: MovieCopy, quality = PREFERRED_QUALITY) => /^(720|480|360)/.test(quality) || (/^(4k|2160)/i.test(quality) && isFourK(first));

/** The copy that plays: in the best language there is one in, the sharpest. */
export function bestCopy<T extends MovieCopy>(files: T[], how: Choosing<T>): T | null {
	const { samples = {}, has1080 = () => true, last } = how;
	const own = ownCopies(files, how);
	const first = usualCopy(own, how);
	if (!first || askedFor(first, how.quality)) return first;
	if (!how.movie) return sharpestCopy(first, own, samples, last && siteOf(last) === siteOf(first) ? last.mbps : 0);
	const best = bestMeasuredMovie(first, own.filter(has1080), samples);
	// (The usual one not measured yet: only a copy clearly sharper than its kind takes its place.)
	return rateOf(first, samples) === null && !passedOver(first) && (rateOf(best, samples) ?? 0) < usualMbps(first) * CLEARLY ? first : best;
}

/** The copies to measure before one is picked: that language's, and only one of Showbox's files (each link comes out of Febbox's daily allowance). None when there's nothing to choose between. */
export function toMeasure<T extends MovieCopy>(files: T[], how: Choosing<T>): T[] {
	const own = ownCopies(files, how);
	const first = usualCopy(own, how);
	if (!first || own.length < 2 || askedFor(first, how.quality) || (paid(first) && !rateOf(first, how.samples ?? {}))) return [];
	const showbox = usualCopy(own.filter((file) => !file.source), how);
	return own.filter((file) => (file.source || file === showbox) && !passedOver(file) && !paid(file));
}
