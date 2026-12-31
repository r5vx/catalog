/**
 * Whether an Internet Archive upload is the film a TMDB entry says it is.
 *
 * The Archive is user uploads: a title search can return another film with a longer name
 * ("Resident Evil: Retribution" for "Resident Evil" 2026), a same-named film from another
 * year, or the right upload under a title padded with its year, cast, language or edition
 * ("Charade (1963) Cary Grant & Audrey Hepburn ..."). Title, a year, and the file's length
 * all have to agree before a copy is offered.
 * Kept free of imports so scripts/dev/archive-match-test.mjs can test it directly.
 */
export type ArchiveFilm = {
	title?: string;
	original_title?: string;
	alternative_titles?: string[];
	release_date?: string;
	runtime?: number;
	imdb_id?: string;
};
export type ArchiveMetaLike = {
	title?: unknown;
	year?: unknown;
	date?: unknown;
	description?: unknown;
	identifier?: unknown;
	imdb?: unknown;
	'external-identifier'?: unknown;
	runtime?: unknown;
};

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>' };
function decodeEntities(value: string): string {
	return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
		if (body[0] === '#') {
			const code = body[1]?.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		}
		return ENTITIES[body.toLowerCase()] ?? whole;
	});
}

/** Lower-case, accent-free text for comparing names (é -> e, æ -> ae, ß -> ss, entities decoded). */
export function foldText(value: string): string {
	let text = decodeEntities(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
	return text
		.replace(/ß/g, 'ss')
		.replace(/æ/g, 'ae')
		.replace(/œ/g, 'oe')
		.replace(/ø/g, 'o')
		.replace(/đ/g, 'd')
		.replace(/ł/g, 'l')
		.replace(/þ/g, 'th')
		.replace(/ð/g, 'd');
}

export const name = (value: string) => decodeEntities(value).normalize('NFKC').toLowerCase().trim();

/** Letters and numbers only, one space between words, accents folded. */
export const titleKey = (title: string) => foldText(title).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Words of a title: apostrophes join ("Hogan's" -> "hogans"), "&" reads as "and", accents folded. */
export function titleTokens(value: string): string[] {
	const text = foldText(value).replace(/['’`]/g, '').replace(/&/g, ' and ');
	return text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

/** The title's words, plus runs of single letters read together ("M*A*S*H" -> "mash", "P.I." -> "pi"). */
export function titleVariants(value: string): string[] {
	const tokens = titleTokens(value);
	if (!tokens.length) return [];
	const keys = [tokens.join(' ')];
	if (tokens.filter((word) => word.length === 1).length > 1) {
		const joined: string[] = [];
		for (let i = 0; i < tokens.length; ) {
			if (tokens[i].length === 1) {
				let j = i;
				while (j < tokens.length && tokens[j].length === 1) j++;
				joined.push(tokens.slice(i, j).join(''));
				i = j;
			} else {
				joined.push(tokens[i++]);
			}
		}
		const compact = joined.join(' ');
		if (compact !== keys[0]) keys.push(compact);
	}
	return keys;
}

export const excerpt =
	/\b(?:trailers?|teasers?|clips?|excerpts?|previews?|featurettes?|samples?|review|reviews|commentar(?:y|ies)|behind the scenes|making of|interviews?|podcasts?)\b/i;

/** From before 1964: mostly out of copyright, so the Internet Archive is where it belongs, often in the best copy there is. */
export const oldEnoughForArchive = (year: number) => year > 0 && year < 1964;

/** The copies with the Internet Archive's uploads of a newer title at the end, marked: they're played when nothing else is left. */
export function uploadsLast<T extends { source?: string }>(files: T[], year: number): (T & { lastResort?: boolean })[] {
	const upload = (file: T) => file.source === 'Internet Archive' && !oldEnoughForArchive(year);
	return [...files.filter((file) => !upload(file)), ...files.filter(upload).map((file) => ({ ...file, lastResort: true }))];
}

export function filmDurationMatches(runtime: number, seconds: number): boolean {
	if (!(runtime > 0) || !Number.isFinite(seconds) || seconds <= 0) return false;
	// TMDB rounds shorts to whole minutes, even when the original is only a few frames long.
	if (runtime <= 1) return seconds < 90;
	// Different cuts, silent frame rates, PAL speed and trailers/adds around the feature give several minutes' slack;
	// an extended cut can run up to a quarter longer, while a short excerpt or a different film is far outside.
	const minutes = runtime * 60;
	if (seconds >= minutes) return seconds <= minutes * 1.25 + 180;
	return minutes - seconds <= Math.max(minutes * 0.12, 180);
}

/** Every plausible four-digit year written in a value ("1926,1927", ["1962", "1962-71"], "1963-12-05"). */
export function yearsIn(value: unknown): number[] {
	const found: number[] = [];
	const add = (text: string) => {
		// "Film.1920x1080.mp4" holds a resolution, not the year 1920.
		const withoutResolutions = text.replace(/\b\d{3,4}\s*[x×]\s*\d{3,4}(?:p\d*)?\b/gi, ' ');
		for (const match of withoutResolutions.matchAll(/(^|[^0-9])((?:18|19|20)\d{2})(?![0-9])/g)) {
			const year = Number(match[2]);
			if (year >= 1800 && year <= 2100 && !found.includes(year)) found.push(year);
		}
	};
	if (Array.isArray(value)) for (const one of value) add(String(one ?? ''));
	else if (value !== undefined && value !== null) add(String(value));
	return found;
}

/** The upload's year: its metadata year/date, else a four-digit year written in its title. */
export function archiveYear(meta: ArchiveMetaLike): number {
	const fromMeta = yearsIn(meta.year);
	if (fromMeta.length) return fromMeta[0];
	const fromDate = yearsIn(meta.date);
	if (fromDate.length) return fromDate[0];
	const fromTitle = yearsIn(meta.title);
	if (fromTitle.length) return fromTitle[0];
	return 0;
}

/** A substantially different title never passes by having the right film's name as its first words. */
const CONNECTORS = /^(?:the|a|an|of|and|or)$/;
const wordsOf = (key: string) => key.split(' ').filter((word) => Boolean(word) && !CONNECTORS.test(word));
const sameWords = (a: string[], b: string[]) => a.length === b.length && a.every((word, i) => word === b[i]);

const RELEASE_TAGS =
	/\b(?:full movie|full film|complete|completed|hd|uhd|4k|1080p|720p|480p|576p|360p|dvd|dvdrip|bluray|blu ray|bdrip|brrip|webrip|web dl|webdl|hdtv|xvid|divx|x264|x265|h264|h265|remastered?|restor(?:ed|ation)|colou?rized|uncut|unrated|raw|ws|widescreen|fullscreen|hindi|english|japanese|dubbed|dub|subbed|subs?|subtitles?|subtitled|multi|dual audio|public domain|pd|classic)\b/gi;

const stripReleaseTags = (text: string) => text.replace(RELEASE_TAGS, ' ').replace(/\s+/g, ' ').trim();

/** Drop bracketed asides and parentheses ("(1963)", "(complete & clearer)") and untangle the spacing. */
function withoutBrackets(text: string): string {
	return text.replace(/[[(][^\])]*[\])]/g, ' ').replace(/[[\](){}]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "The Hunger Games - 2012", "Suzume (2022)", "[Eng dub] Suzume (2022)" -> the film's own name. */
export function cleanArchiveTitle(archiveTitle: string): string {
	return titleKey(withoutBrackets(stripReleaseTags(decodeEntities(archiveTitle))));
}

const YEAR_TOKEN = /(^|[^0-9])((?:18|19|20)\d{2})(?![\p{L}\p{N}])/gu;

/**
 * The names an upload's title may be called, as normalised word keys:
 * - the whole title with bracketed asides and edition/quality words removed,
 * - the title before (or after) a year that agrees with the film's ("Charade (1963) Cary Grant ..."),
 * - every bracketed alternate title ("Le Voyage Dans La Lune (A Trip to the Moon)"),
 * - each side of a dual-language title ("... - Das Testament des Dr. Mabuse", "Aka ...").
 * A year split only happens for the film's own year (give or take two), so the 1963 "Charade"
 * never stands in for a 1994 release whose title happens to quote the older year.
 */
export function archiveTitleKeys(archiveTitle: string, filmYear = 0, film?: ArchiveFilm): string[] {
	if (!archiveTitle) return [];
	const decoded = decodeEntities(archiveTitle);
	const keys: string[] = [];
	const filmKeys = film ? new Set(filmTitleKeys(film)) : null;
	const add = (text: string) => {
		const cleaned = withoutBrackets(text);
		if (!cleaned) return;
		const pieces = cleaned.split(/\s+(?:-|–|—|\/|\||aka|a\.k\.a\.?)\s+/i);
		// A dash/slash is either a dual-language title (both sides are the film's names) or an
		// aside ("Resident Evil - Retribution"). Keep a side alone only when the split is safe,
		// so a prefix cannot pass for the title of a longer, different film.
		let split = pieces.length > 1;
		if (split && filmKeys) {
			split = pieces.every((piece) => {
				const trimmed = piece.replace(/^[\s,.;:!?'"–—-]+|[\s,.;:!?'"–—-]+$/g, '').trim();
				if (!trimmed) return true;
				const stripped = stripReleaseTags(trimmed);
				if (!stripped || /^\d{4}$/.test(stripped)) return true;
				return [...titleVariants(trimmed), ...titleVariants(stripped)].some((key) => filmKeys.has(key));
			});
		}
		const candidates = [cleaned, ...(split ? pieces : [])];
		for (const piece of candidates) {
			const trimmed = piece.replace(/^[\s,.;:!?'"–—-]+|[\s,.;:!?'"–—-]+$/g, '').trim();
			if (!trimmed) continue;
			for (const variant of titleVariants(trimmed)) if (variant) keys.push(variant);
			for (const variant of titleVariants(stripReleaseTags(trimmed))) if (variant) keys.push(variant);
		}
	};
	add(decoded);
	if (filmYear > 0) {
		for (const match of decoded.matchAll(YEAR_TOKEN)) {
			const year = Number(match[2]);
			if (Math.abs(year - filmYear) > 2) continue;
			const yearStart = (match.index ?? 0) + match[1].length;
			const before = decoded.slice(0, yearStart);
			// A different year before this one ("Charade (1963) 1994 Restoration") means the prefix belongs to
			// the other film, not simply this name with a note after it.
			const clashes = [...before.matchAll(YEAR_TOKEN)].some((other) => Math.abs(Number(other[2]) - filmYear) > 2);
			if (!clashes && withoutBrackets(before).replace(/[\s,.;:!?|??-]+$/g, '').trim()) add(before);
			const after = decoded.slice(yearStart + match[2].length);
			if (!clashes && !withoutBrackets(before).replace(/[\s,.;:!?|??-]+$/g, '').trim() && withoutBrackets(after).trim()) add(after);
		}
	}
	// "Saving Private Ryan (Magyar + English) + ..." -> the name before its first bracketed note.
	const firstNote = decoded.search(/[([{]/);
	// Not when a bracketed year there names another release ("Charade (1963) 1994 Restoration").
	const noteClash = filmYear > 0 && firstNote > 0 && [...decoded.slice(firstNote).matchAll(YEAR_TOKEN)].some((one) => Math.abs(Number(one[2]) - filmYear) > 2);
	if (firstNote > 0 && !noteClash) add(decoded.slice(0, firstNote));
	for (const match of decoded.matchAll(/[([{]([^)\]}]+)[)\]}]/g)) {
		const inside = match[1].trim();
		if (!inside || /^(?:\d{1,2}\s*(?:x|ep?)|s\d)/i.test(inside)) continue;
		add(inside);
	}
	return [...new Set(keys)];
}

/** The film's own names (title, original title and other names TMDB lists), as normalised word keys. */
export function filmTitleKeys(film: ArchiveFilm): string[] {
	const keys: string[] = [];
	const alternatives = Array.isArray(film.alternative_titles) ? film.alternative_titles : [];
	for (const title of [film.title, film.original_title, ...alternatives]) {
		if (!title || !title.trim()) continue;
		for (const variant of titleVariants(title)) keys.push(variant);
	}
	return [...new Set(keys)];
}


function containsWords(haystack: string[], needle: string[]): boolean {
	return needle.length > 0 && haystack.some((_, i) => i + needle.length <= haystack.length && needle.every((word, j) => haystack[i + j] === word));
}

/**
 * Whether a file's name mentions the film's title (word boundaries kept, connecting words ignored).
 * Camel-case and underscore names ("NightOfTheLivingDead_PS3") become words first.
 */
export function titleMentionsFilm(text: string, film: ArchiveFilm): boolean {
	const spaced = text
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
	const tokens = titleTokens(spaced).flatMap((word) => {
		const split = /^(.*\D)(\d+)$/.exec(word);
		return split ? [split[1], split[2]] : [word];
	});
	if (!tokens.length) return false;
	const coreTokens = tokens.filter((word) => !CONNECTORS.test(word));
	return filmTitleKeys(film).some((key) => {
		const full = key.split(' ').filter(Boolean);
		if (!full.length || full.join('').length < 4) return false;
		if (containsWords(tokens, full)) return true;
		const core = wordsOf(key);
		if (!core.length || core.join('').length < 4) return false;
		if (containsWords(coreTokens, core)) return true;
		// A lower-case run without separators ("nightofthelivingdead") is safe only when the
		// whole token is the title, never when the title is a substring of an unrelated word.
		const compact = full.join('');
		const coreCompact = core.join('');
		return tokens.some((token) => token === compact || token === coreCompact);
	});
}

function titleKeysMatch(candidate: string, film: ArchiveFilm): boolean {
	if (!candidate) return false;
	const words = wordsOf(candidate);
	if (!words.length) return false;
	return filmTitleKeys(film).some((key) => sameWords(words, wordsOf(key)));
}

/**
 * Does the upload title say exactly the film's name (allowing a trailing year and "the/a/of/and"
 * style connecting words, a year with cast/edition notes after it, a translation in brackets or
 * a dual-language title)? Extra words before the year - "Retribution" - are another film.
 */
export function looseTitleMatch(archiveTitle: string, film: ArchiveFilm, filmYear = Number(film.release_date?.slice(0, 4)) || 0): boolean {
	if (!archiveTitle || excerpt.test(archiveTitle)) return false;
	const keys = archiveTitleKeys(archiveTitle, filmYear, film);
	for (const key of keys) {
		if (titleKeysMatch(key, film)) return true;
		// A trailing year when no film year was given: "The Hunger Games - 2012".
		const words = key.split(' ');
		if (!filmYear && /^(?:18|19|20)\d{2}$/.test(words[words.length - 1] ?? '') && titleKeysMatch(words.slice(0, -1).join(' '), film)) return true;
	}
	return false;
}

/** Years an upload itself gives: metadata year/date, the identifier and extra texts (file names, description), and its title. */
export function archiveEvidenceYears(meta: ArchiveMetaLike, film?: ArchiveFilm, extra: string[] = []): number[] {
	const years = new Set<number>();
	const add = (list: number[]) => list.forEach((year) => years.add(year));
	add(yearsIn(meta.year));
	add(yearsIn(meta.date));
	add(yearsIn(meta.identifier));
	add(yearsIn(metaText(meta.description)));
	for (const text of extra) add(yearsIn(text));
	// A year in the title that is part of the film's own name ("1917", "Blade Runner 2049") is not a release year.
	const own = new Set(film ? titleTokens(`${film.title ?? ''} ${film.original_title ?? ''}`) : []);
	for (const year of yearsIn(meta.title)) if (!own.has(String(year))) years.add(year);
	return [...years];
}

/** Whether an upload's own year agrees with the film's (close enough for festival/premiere-year differences). */
export function archiveYearsMatch(meta: ArchiveMetaLike, film: ArchiveFilm, extra: string[] = []): boolean {
	const filmYear = Number(film.release_date?.slice(0, 4));
	if (!filmYear) return false;
	const years = archiveEvidenceYears(meta, film, extra);
	return years.some((year) => Math.abs(year - filmYear) <= 2);
}

function metaText(value: unknown): string {
	if (Array.isArray(value)) return value.map((one) => String(one ?? '')).join(' ');
	return value === undefined || value === null ? '' : String(value);
}

/** Does the upload's metadata or description cite this IMDb title? */
export function archiveImdbMatches(meta: ArchiveMetaLike, imdbId: string | undefined, extra: string[] = []): boolean {
	if (!imdbId || !/^tt\d{7,10}$/i.test(imdbId)) return false;
	const wanted = imdbId.toLowerCase();
	const corpus = [metaText(meta.imdb), metaText(meta['external-identifier']), metaText(meta.description), ...extra].join(' ').toLowerCase();
	for (const match of corpus.matchAll(/\btt\d{7,10}\b/g)) if (match[0] === wanted) return true;
	return false;
}

/**
 * The Wikidata-linked path: the upload is known to be the film (an IMDb/TMDB id links to it),
 * so only the title and the presence of a matching year are checked here.
 */
export function matchesArchiveTitle(meta: ArchiveMetaLike, film: ArchiveFilm): boolean {
	const year = film.release_date?.slice(0, 4);
	const filmYear = Number(year);
	const title = typeof meta.title === 'string' ? titleKey(meta.title) : '';
	if (!filmYear || !title) return false;
	const dateYears = [...yearsIn(meta.year), ...yearsIn(meta.date)];
	if (dateYears.length && !dateYears.includes(filmYear)) return false;
	const hasDate = dateYears.length > 0;
	return [film.title, film.original_title].some((candidate) => {
		const key = titleKey(candidate ?? '');
		if (!key) return false;
		if ((title === key && hasDate) || title === `${key} ${year}`) return true;
		const credit = typeof meta.title === 'string' && /^(.*?)\s*\((\d{4})\)\s+(?:starring|directed by)\s+(.+)$/i.exec(meta.title);
		return Boolean(credit && credit[2] === year && titleKey(credit[1]) === key && !excerpt.test(titleKey(credit[3])));
	});
}

/**
 * Identity check for an upload found by an Archive title search (not linked from Wikidata).
 * Same-titled films from other years have the same name and often almost the same length, so
 * some year has to agree (metadata, identifier, file names, or a year in the title). A wrong
 * year is never this film.
 */
export function archiveSearchTitleMatches(meta: ArchiveMetaLike, film: ArchiveFilm, extra: string[] = []): boolean {
	if (typeof meta.title !== 'string' || !meta.title) return false;
	const filmYear = Number(film.release_date?.slice(0, 4));
	if (!filmYear) return false;
	if (!archiveYearsMatch(meta, film, extra)) return false;
	const keys = archiveTitleKeys(meta.title, filmYear, film);
	return keys.some((key) => titleKeysMatch(key, film));
}
