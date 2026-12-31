/**
 * Pure helpers for matching Internet Archive TV collections and their episode files:
 * whether a collection title is the show, which season it names, how an episode file is
 * numbered, and whether a file's name carries a TMDB episode's title. Kept free of imports
 * from the server (only archiveMatch's text helpers) so scripts can test them directly.
 */
import { excerpt, titleKey, titleTokens, titleVariants, yearsIn } from './archiveMatch.ts';

/** The show's names as token strings, also without a leading article ("Transformers" for "The Transformers"). */
export function nameVariants(name: string): string[] {
	const out = new Set(titleVariants(name));
	for (const variant of [...out]) {
		const words = variant.split(' ');
		if (words.length > 1 && /^(?:the|a|an)$/.test(words[0]) && words.slice(1).some((word) => /[a-z]{3}/i.test(word))) out.add(words.slice(1).join(' '));
	}
	return [...out];
}

/** Words a collection title may add around a show's name without becoming another show. */
const AROUND = new Set(
	`the a an of and to in with only all complete completed completa full entire whole tv television series show shows cartoon cartoons
	anime collection collections box set season seasons episode episodes ep eps e s part parts pt vol volume volumes disc discs disk disks dvd dvds
	dvdrip bluray blu ray bdrip brrip bd web webdl dl webrip rip hdtv hdrip hd fhd uhd sd hq nf amzn dsnp hulu hmax atvp p k fps
	hevc avc av1 x264 x265 h264 h265 h 10bit 8bit bit aac ac3 dts ddp dd opus mp4 mkv avi mov remaster remastered restored restoration
	uncut uncensored unedited english eng en dub dubbed sub subs subbed subtitle subtitles subtitled dual multi audio original language languages
	run upscale upscaled ai high quality version versions widescreen fullscreen first second third fourth fifth sixth seventh final pilot
	pd public domain colorized colourized colored colourised special specials bonus extras extra featurettes featurette classic classics
	dvdrip dvdripped xvid divx vhs vhsrip hdrip webdl webrip bluray bdrip 480p 720p 1080p 1080 720 480 2160p 2160 4k uhd hdr 60fps 30fps
	theatrical extended edition cut reissue restored remaster laserdisc animated animation`.split(/\s+/)
);
const NUMBERED = /^(?:\d+|\d+(?:st|nd|rd|th)|\d+p|\d+k|\d+fps|s\d{1,2}|e\d{1,3}|ep\d{1,3}|s\d{1,2}e\d{1,3}|\d{1,2}x\d{1,3})$/i;

/**
 * Whether an upload's title is the show's name with nothing more than the season, quality and so on around
 * it. Having the name in it somewhere isn't enough: Friends took "Thomas & Friends", and NCIS an upload of
 * The Invisible Man. Punctuation and accents are folded, apostrophes join ("Hogan's" = "Hogans"), and runs
 * of single letters can read as a word ("M*A*S*H" = "MASH", "P.I." = "PI").
 */
export function isShowUploadTitle(upload: string, names: string[]): boolean {
	const said = titleTokens(upload);
	if (!said.length) return false;
	for (const name of names) {
		if (!name || !name.trim()) continue;
		for (const variant of nameVariants(name)) {
			const target = variant.split(' ');
			if (!target.length) continue;
			for (let i = 0; i + target.length <= said.length; i++) {
				if (!target.every((word, j) => said[i + j] === word)) continue;
				const rest = [...said.slice(0, i), ...said.slice(i + target.length)];
				if (rest.every((word) => AROUND.has(word) || NUMBERED.test(word))) return true;
			}
		}
	}
	return false;
}

/** The years an upload's title writes ("(1965-1966)", "1984-1990", "[1957 - 1963]"). */
export function uploadTitleYears(title: string): number[] {
	return yearsIn(title);
}

/** The one season an upload's title names ("Season 2", "S02", "Series 3"), when it is just one. */
export function seasonOfUploadTitle(title: string): number | undefined {
	const said = new Set(
		[...title.matchAll(/\b(?:season|series|s)\.?\s*0?(\d{1,2})\b(?!\s*(?:-|–|to|and|&)\s*\d)/gi)].map((match) => Number(match[1]))
	);
	return said.size === 1 ? [...said][0] : undefined;
}

export type ParsedEpisodeFile = {
	season: number;
	episodes: number[];
	part?: string;
	label: string;
	/** Just a number with no title words: may be a tape numbering rather than an episode's. */
	bare?: boolean;
	/** Numbered before the title, counting the whole series ("Green Acres - 001 - ...", "UFO.01.Title"). */
	overall?: boolean;
	/** A bonus/extras folder or file, not an episode. */
	extra?: boolean;
	/** Episode number as written, before any series-wide numbering is worked out. */
	written?: number;
};

/** Whether a folder path says bonus/extras rather than episodes. */
export const extraFolder = (folder: string) => /\b(?:bonus|extras?|featurettes?|behind the scenes|interviews?|promos?|trailers?)\b/i.test(folder);

const EXTRA_FILE = /\b(?:extras?|featurettes?|behind the scenes|making of|interviews?|trailers?|teasers?|promos?|previews?|deleted scenes?|bloopers?|gag reel|commentary|samples?|bonus|credits?)\b/i;

function trimLabel(text: string): string {
	let out = text.replace(/^[\s._:\-–—|]+|[\s._:\-–—|]+$/g, '').replace(/\s+/g, ' ').trim();
	for (let i = 0; i < 2; i++) {
		const wrapped = /^[([\"']([^()[\]]+)[)\]\"']$/.exec(out);
		if (!wrapped) break;
		out = wrapped[1].trim();
	}
	return out;
}

function seasonFromFolder(folder: string): number | undefined {
	if (!folder) return undefined;
	if (folder.split('/').some((part) => /^specials?$/i.test(part.trim()))) return 0;
	const named = /\b(?:Season|Series)\s*0?(\d{1,2})\b/i.exec(folder) ?? /(?:^|\/)S0?(\d{1,2})(?:[ /_-]|$)/i.exec(folder);
	if (named) return Number(named[1]);
	// A bare numeric folder ("MASH/1/01x01 ..." or "MASH/Season 1" already handled).
	const numeric = /(?:^|\/)0?(\d{1,2})(?:\/|$)/.exec(folder.replace(/\/+$/, ''));
	return numeric ? Number(numeric[1]) : undefined;
}

/** Labels for a file's episode number: after the code when there is one, otherwise the base. */
function labelAfter(base: string, _start: number, end: number): string {
	const rest = trimLabel(base.slice(end));
	return rest || trimLabel(base) || base.trim();
}

/**
 * Reads an episode's season/episode number from an Archive file name/path.
 *
 * Handles "S01E02", "01x02", "Season 1 Episode 2", "S1 Ep2" anywhere; a leading number in a
 * season folder ("Season 1/02 - Title", "Season 4/27. Title"); and a show-prefixed number
 * ("Show - 001 - Title", "UFO.01.Identified") checked against the show's names. A file with
 * only "Ep 03 Title" or "03 - Title" gets `season = only`.
 */
export function parseEpisodeFile(fileName: string, only = 1, showNames: string[] = []): ParsedEpisodeFile | null {
	const clean = fileName.replace(/\.ia\.mp4$/i, '').replace(/\.mp4$/i, '').replace(/_\d+kb$/i, '');
	const parts = clean.split('/');
	const base = parts.pop() ?? clean;
	const folder = parts.join('/');
	const folderSeason = seasonFromFolder(folder);
	const extra = extraFolder(folder) || EXTRA_FILE.test(base);
	const range = (start: number, end: number) => {
		const eps: number[] = [];
		for (let n = start; n <= Math.min(end, start + 4); n++) eps.push(n);
		return eps;
	};
	const episodeRange = (season: number, start: number, end: number) =>
		season === 0 && start === 0 ? range(1, Math.max(1, end)) : range(start, end);

	// 1. "S01E02", "S1 Ep2", "Season 1 Episode 2", "01x02" (anywhere, even after the show's name).
	// A range's end must be a whole number, not the year or quality in "- 1080p" / "- 2024".
	const sx = /(?:^|[^0-9A-Za-z]|[a-z]{2})S(?:eason)?\s*0?(\d{1,2})\s*[._\- ]*\s*E(?:p(?:isode)?)?\.?\s*0?(\d{1,3})(?:v\d+)?(?:\s*-\s*(?:E(?:p(?:isode)?)?\.?\s*)?0?(\d{1,3})(?![0-9A-Za-z]))?/i.exec(base);
	if (sx) {
		const season = Number(sx[1]);
		const start = Number(sx[2]);
		const end = sx[3] ? Number(sx[3]) : start;
		return { season, episodes: episodeRange(season, start, end), label: labelAfter(base, sx.index, sx.index + sx[0].length), extra };
	}
	// "1x02", "01x02-03" anywhere (not inside a resolution like "1920x1080").
	const nx = /(?:^|[^0-9])(\d{1,2})\s*[xX]\s*0?(\d{1,3})(?:v\d+)?(?:\s*-\s*0?(\d{1,3})(?![0-9A-Za-z]))?(?![0-9A-Za-z])/.exec(base);
	if (nx) {
		const offset = nx[0].length - nx[0].replace(/^[^0-9]/, '').length;
		const season = Number(nx[1]);
		const start = Number(nx[2]);
		const end = nx[3] ? Number(nx[3]) : start;
		return { season, episodes: episodeRange(season, start, end), label: labelAfter(base, nx.index + offset, nx.index + nx[0].length), extra };
	}

	// "Powerpuff Girls - 01,01 - Insect Inside - Powerpuff Bluff" (season,episode with a comma).
	const comma = /(?:^|[^0-9])(\d{1,2})\s*,\s*0?(\d{1,3})(?![0-9])/.exec(base);
	if (comma) {
		const offset = comma[0].length - comma[0].replace(/^[^0-9]/, '').length;
		const season = Number(comma[1]);
		const episode = Number(comma[2]);
		if (episode >= 1 || (season === 0 && episode === 0)) {
			return { season, episodes: [season === 0 && episode === 0 ? 1 : episode], label: labelAfter(base, comma.index + offset, comma.index + comma[0].length), extra };
		}
	}

	// 2. A leading episode number: "Season 1/02 - Title", "Episode 3 Title", "03 - Title", "(3) Title".
	const leading = /^(?:(?:ep(?:isode)?\.?)\s*)?\(?0?(\d{1,3})\)?([A-Za-z])?(?:[\s._:\---]+(.*))?$/i.exec(base);
	if (leading) {
		const number = Number(leading[1]);
		if (number >= 0 && number <= 999) {
			const part = leading[2]?.toUpperCase();
			const rest = trimLabel(leading[3] ?? '');
			const label = part ? `Part ${part}${rest ? `: ${rest}` : ''}` : rest || base.trim();
			const season = folderSeason ?? only;
			return {
				season,
				episodes: [season === 0 && number === 0 ? 1 : number],
				part,
				label,
				bare: !/^ep/i.test(base) && !rest,
				extra
			};
		}
	}

	// 3. Show-prefixed number: "Green Acres - 001 - Title", "UFO.01.Identified", "Show 02 Title".
	// Only when the text before the number is the show's own name (so "Part 01" or a year is not taken for one).
	const prefixed = /^(.+?)[\s._\---]+(?:ep(?:isode)?\.?\s*)?0?(\d{1,3})(?:v\d+)?(?:[\s._\---]+(.+))?$/i.exec(base);
	if (prefixed) {
		const prefix = trimLabel(prefixed[1]);
		const number = Number(prefixed[2]);
		if (prefix && number >= 0 && number <= 999 && showNames.length && isShowUploadTitle(prefix, showNames) &&
			!/(?:^|[\s._\-])(?:part|parts|pt|vol|volume|vols|disc|discs|disk|disks|dvd|dvds|chapter|chapters|book|cd)\s*$/i.test(prefix)) {
			const rest = trimLabel(prefixed[3] ?? '');
			const season = folderSeason ?? only;
			return {
				season,
				episodes: [season === 0 && number === 0 ? 1 : number],
				label: rest || base.trim(),
				overall: true,
				written: number,
				extra
			};
		}
	}
	return null;
}

const NAME_STOP = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'at', 'for', 'with', 'part', 'episode', 'ep', 'pt', 'vol']);

/** Whether an episode file's name carries that TMDB episode's title ("EntertheLoneRanger", "Mr. Big", "Breakaway"). */
export function episodeNameMatches(fileName: string, episodeName: string): boolean {
	const all = titleTokens(episodeName);
	const target = all.filter((word) => word.length > 1 && !NAME_STOP.has(word) && !/^\d+$/.test(word));
	if (!target.length) return false;
	const base = fileName.split('/').pop() ?? fileName;
	const compactFile = titleTokens(base).join('');
	const compactTarget = all.join('');
	if (compactTarget.length >= 4 && compactFile.includes(compactTarget)) return true;
	const fileWords = new Set(titleTokens(base));
	const hits = target.filter((word) => fileWords.has(word)).length;
	if (target.length <= 2) return hits === target.length;
	return hits >= Math.ceil(target.length * 0.6);
}

/** Exposed for tests and the series parser. */
export const parseExtras = (name: string) => EXTRA_FILE.test(name);
export { excerpt, titleKey };
