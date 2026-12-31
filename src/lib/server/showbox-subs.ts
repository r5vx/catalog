import { fetchImdbId, fetchEnglishTitle, tmdbGet } from './metadata/tmdb';
import { normalizeTitle } from './metadata/types';
import { releaseParts } from '../release';
import { slimSubtitle } from './subtitleFonts';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import xz from 'xz-decompress';
import { subtitleText } from '$lib/subtitleText';
import { toSrt, type TimedLine } from '$lib/subtitleFormats';
import { languageNameOf, type LanguageCode } from '$lib/i18n/languages';
import { trustedVideoHost } from './relayHosts';
import { HIANIME_HEADERS } from './sources/hianime';
import { fetchSubtitle } from './subtitleFetch';

const OS_REST = 'https://rest.opensubtitles.org/search';
const GESTDOWN_API = 'https://api.gestdown.info';
const UA = 'Catalog v1.0';

/** OpenSubtitles' own codes; every other one is a language's usual one ("ger"). */
const OS_NAMES: Record<string, string> = {
	pob: 'Portuguese (BR)', pom: 'Portuguese (MZ)', spl: 'Spanish (LA)', spn: 'Spanish (EU)',
	zht: 'Chinese (Traditional)', zhe: 'Chinese (Bilingual)', zhc: 'Chinese (Cantonese)', mne: 'Montenegrin'
};
const langName = (code: string) => OS_NAMES[code] ?? (languageNameOf(code) || code);

/** What OpenSubtitles calls each of Catalog's languages: Brazil's and Latin America's before Portugal's and Spain's, as in the app's own words. */
const OS_CODES: Record<LanguageCode, string[]> = {
	en: [], es: ['spl', 'spa'], fr: ['fre'], de: ['ger'], pt: ['pob', 'por'], it: ['ita'], hi: ['hin'],
	ja: ['jpn'], ko: ['kor'], zh: ['chi', 'zht'], ar: ['ara'], ru: ['rus'], tl: ['tgl']
};

export interface SubtitleOption {
	id: string;
	url: string;
	lang: string;
	language: string;
	fileName: string;
	source?: string;
	/**
	 * When its last line ends, in seconds (OpenSubtitles says, as SubLastTS). Which cut it was made
	 * for: Deadpool 2's cinema version ends at 1:53:30, its Super Duper Cut at 2:13:50.
	 */
	lastAt?: number;
}

/** `language`: the profile's subtitle language (Settings → Language), asked for by itself beside English. */
type SubtitleRelease = { year?: string; showId?: number; name?: string; original?: string; language?: LanguageCode };

interface OSResult {
	SeriesIMDBParent?: string;
	MovieName?: string;
	IDSubtitleFile?: string;
	SubDownloadLink?: string;
	SubLanguageID?: string;
	SubFileName?: string;
	SubFormat?: string;
	SeriesSeason?: string;
	SeriesEpisode?: string;
	SubLastTS?: string;
	/** The subtitle a file belongs to: a set split in parts (one per CD or DVD) shares it. */
	IDSubtitle?: string;
	/** Which part this file is, and of how many ("1" of "2"). */
	SubActualCD?: string;
	SubSumCD?: string;
}

type ProviderResult = { options: SubtitleOption[]; ok: boolean };
const osAsks = new Map<string, Promise<{ rows: OSResult[]; ok: boolean }>>();
function queryOS(path: string): Promise<{ rows: OSResult[]; ok: boolean }> {
	const under = osAsks.get(path);
	if (under) return under;
	const job = (async () => {
		try {
			const resp = await fetchSubtitle(`${OS_REST}/${path}`, {
				headers: { 'User-Agent': UA },
				redirect: 'manual',
				signal: AbortSignal.timeout(12000)
			});
			if (!resp.ok) return { rows: [], ok: false };
			const rows = await resp.json();
			return { rows: Array.isArray(rows) ? rows as OSResult[] : [], ok: true };
		} catch {
			return { rows: [], ok: false };
		}
	})().finally(() => osAsks.delete(path));
	osAsks.set(path, job);
	return job;
}


/** The episode number alone also matches every spin-off and remake in a text search. */
function seriesSubtitleMatches(row: OSResult, title: string, release: SubtitleRelease, imdbId: string | null, byId: boolean) {
	const expected = Number(imdbId?.replace(/^tt/, ''));
	const parent = Number(String(row.SeriesIMDBParent ?? '').replace(/^tt/, ''));
	if (expected && parent && expected !== parent) return false;
	const names = [title, release.name, release.original].filter((s): s is string => !!s).map(normalizeTitle);
	const quoted = /^"([^"]+)"/.exec(row.MovieName ?? '')?.[1];
	const prefix = /^(.*?)[ ._\-]+(?:s\d{1,2}[ ._\-]*e\d+|\d{1,2}x\d+)/i.exec(row.SubFileName ?? '')?.[1];
	const identified = byId || !!(expected && parent === expected);
	for (const label of [quoted, prefix]) {
		if (!label) continue;
		const plain = normalizeTitle(label);
		const year = / (19\d\d|20\d\d)$/.exec(plain)?.[1];
		const base = year && !names.includes(plain) ? plain.slice(0, -5) : plain;
		if (base !== plain && release.year && release.year !== year) return false;
		if (names.includes(base)) continue;
		// An ID lookup can return a localized filename, but a longer title using the query is a collision.
		if (!identified || names.some(name => name && ` ${base} `.includes(` ${name} `))) return false;
	}
	return identified || !!quoted || !!prefix || names.includes(normalizeTitle(row.MovieName ?? ''));
}

async function queryGestdown(
	title: string,
	type: 'movie' | 'tv',
	release: SubtitleRelease,
	season?: number,
	episode?: number
): Promise<ProviderResult> {
	if (type !== 'tv' || !season || !episode) return { options: [], ok: true };
	try {
		const q = title.replace(/[^a-zA-Z0-9 ]/g, ' ').trim();
		const resp = await fetchSubtitle(`${GESTDOWN_API}/shows/search/${encodeURIComponent(q)}`, {
			signal: AbortSignal.timeout(8000)
		});
		if (!resp.ok) return { options: [], ok: false };
		const data = await resp.json();
		const shows = data?.shows;
		if (!Array.isArray(shows) || shows.length === 0) return { options: [], ok: true };

		// Only a show by the same name, not just the first answer: "ERASED" was given the subtitles of
		// "Erased: WW2's Heroes of Color" (a friend's report, 2026-11-19). A name in brackets after it
		// ("Reincarnated as a Sword (Tensei shitara ken deshita)", a year) doesn't count.
		const plain = (name: string) => normalizeTitle(name.replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and '));
		const want = plain(title);
		const matches = shows.filter((s: { name?: string }) => want && plain(s.name ?? '') === want);
		const show = matches.find((s: { name: string }) => release.year && releaseParts(s.name).year === release.year)
			?? (matches.length === 1 && (!release.year || !releaseParts(matches[0].name).year) ? matches[0] : null);
		if (!show) return { options: [], ok: true };
		const language = release.language ?? 'en';
		const gestLang = ({ en: 'english', es: 'spanish', fr: 'french', de: 'german', pt: 'portuguese', it: 'italian', ja: 'japanese', ko: 'korean', zh: 'chinese', ar: 'arabic', ru: 'russian', hi: 'hindi', tl: 'filipino' } as Record<string, string>)[language] ?? 'english';
		const subResp = await fetchSubtitle(
			`${GESTDOWN_API}/subtitles/get/${show.id}/${season}/${episode}/${gestLang}`,
			{ signal: AbortSignal.timeout(8000) }
		);
		if (!subResp.ok) return { options: [], ok: false };
		const subData = await subResp.json();
		const subs = subData?.matchingSubtitles;
		if (!Array.isArray(subs)) return { options: [], ok: false };
		// Addic7ed/Gestdown files are European releases (spa/por), not OpenSubtitles' Latin-American/Brazil codes.
		const gestCodes: Record<string, string> = { en: 'eng', es: 'spa', fr: 'fre', de: 'ger', pt: 'por', it: 'ita', hi: 'hin', ja: 'jpn', ko: 'kor', zh: 'chi', ar: 'ara', ru: 'rus', tl: 'tgl' };
		const code = gestCodes[language] ?? 'eng';
		return {
			ok: true,
			options: subs.slice(0, 10).map((s: any, i: number) => ({
				id: `addic7ed-${i}`,
				url: `${GESTDOWN_API}${s.downloadUri}`,
				lang: code,
				language: langName(code),
				fileName: `${show.name} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')} ${s.version || ''}`.trim(),
				source: 'Addic7ed'
			}))
		};
	} catch {
		return { options: [], ok: false };
	}
}

/** "01:53:30" as `{ lastAt: 6810 }`; nothing when it isn't said ("00:00:00"). */
function lastLine(ts: string | undefined): { lastAt?: number } {
	const m = ts?.match(/^(\d+):(\d+):(\d+)/);
	const seconds = m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0;
	return seconds > 0 ? { lastAt: seconds } : {};
}

/** OpenSubtitles, by IMDb id, or by name when that finds nothing. */
async function fromOpenSubtitles(
	title: string,
	type: 'movie' | 'tv',
	imdbId: string | null,
	release: SubtitleRelease,
	season?: number,
	episode?: number
): Promise<ProviderResult> {
	const seen = new Set<string>();
	const subs: SubtitleOption[] = [];
	let failed = false;

	const matchesEpisode = (s: OSResult) =>
		type !== 'tv' || !season || !episode ||
		(String(s.SeriesSeason) === String(season) && String(s.SeriesEpisode) === String(episode));

	const addSub = (s: OSResult) => {
		if (!s.SubDownloadLink || !s.SubLanguageID) return;
		const key = s.IDSubtitleFile ?? s.SubDownloadLink;
		if (seen.has(key)) return;
		seen.add(key);
		subs.push({
			id: s.IDSubtitleFile ?? String(subs.length),
			url: s.SubDownloadLink,
			lang: s.SubLanguageID,
			language: langName(s.SubLanguageID),
			fileName: s.SubFileName ?? '',
			source: 'OpenSubtitles',
			...lastLine(s.SubLastTS)
		});
	};

	/*
	 * Subtitles split in parts, one per CD or DVD (old rips: often the only ones for an extended
	 * cut, like The Fellowship of the Ring's 3h48 Extended Edition), are offered as one, joined
	 * (`joinedSubtitle`). A part alone covers only some of the film, so loose parts aren't offered.
	 * Only sets in .srt with every part there.
	 */
	const parts = new Map<string, OSResult[]>();
	const addResult = (s: OSResult) => {
		const of = Number(s.SubSumCD ?? 1);
		if (!(of > 1)) return addSub(s);
		if (!s.IDSubtitle || !s.SubDownloadLink || String(s.SubFormat).toLowerCase() !== 'srt') return;
		const set = parts.get(s.IDSubtitle) ?? [];
		if (!set.some((p) => p.SubActualCD === s.SubActualCD)) set.push(s);
		parts.set(s.IDSubtitle, set);
	};
	const addJoined = () => {
		for (const [id, set] of parts) {
			const of = Number(set[0].SubSumCD);
			if (set.length !== of || seen.has(`joined-${id}`)) continue;
			set.sort((a, b) => Number(a.SubActualCD) - Number(b.SubActualCD));
			if (set.some((p, i) => Number(p.SubActualCD) !== i + 1)) continue;
			seen.add(`joined-${id}`);
			const lastAt = set.reduce((sum, p) => sum + (lastLine(p.SubLastTS).lastAt ?? 0), 0);
			subs.push({
				id: `joined-${id}`,
				url: JOINED + set.map((p) => p.SubDownloadLink).join('|'),
				lang: set[0].SubLanguageID!,
				language: langName(set[0].SubLanguageID!),
				fileName: `${set[0].SubFileName ?? 'Subtitles'} (${of} parts joined)`,
				source: 'OpenSubtitles',
				...(lastAt > 0 && set.every((p) => lastLine(p.SubLastTS).lastAt) ? { lastAt } : {})
			});
		}
	};

	const collectResults = (results: OSResult[], byId = false) => results.filter(row => matchesEpisode(row) &&
		(type !== 'tv' || seriesSubtitleMatches(row, title, release, imdbId, byId)));

	// Asked for the one episode: asked for the whole show, OpenSubtitles gives the first hundred
	// it has, and for a long show (Bleach, 366 episodes) the one playing is hardly ever among
	// them. The parts of the address go in alphabetical order (episode, imdbid or query, season,
	// sublanguageid); any other order is sent off to a bad address.
	const one = type === 'tv' && season && episode;
	const ep = one ? `episode-${episode}/` : '';
	const se = one ? `/season-${season}` : '';

	// English, then the profile's own subtitle language, then any: a list in every language stops at a hundred files,
	// and Inception's had no French, German or Chinese one among them (2026-12-23).
	const ask = async (what: string, byId = false) => {
		const path = `${ep}${what}${se}`;
		const lists = await Promise.all([...['eng', ...OS_CODES[release.language ?? 'en']].map((code) => queryOS(`${path}/sublanguageid-${code}`)), queryOS(path)]);
		for (const list of lists) {
			if (!list.ok) failed = true;
			for (const s of collectResults(list.rows, byId)) addResult(s);
			addJoined();
		}
	};

	if (imdbId) await ask(`imdbid-${imdbId.replace(/^tt/, '')}`, true);

	if (subs.length === 0) {
		const askTitles = async (titles: string[]) => {
			for (const t of titles) {
				const spaced = t.toLowerCase().replace(/[-_]/g, ' ').replace(/[^a-z0-9 ]/g, '').trim().replace(/\s+/g, '+');
				const spaceless = t.toLowerCase().replace(/[^a-z0-9]/g, '');
				const variants: string[] = [];
				if (spaced) variants.push(spaced);
				if (spaceless && spaced.includes('+')) variants.push(spaceless);
				for (const terms of variants) await ask(`query-${terms}`);
				if (subs.length > 0) return;
			}
		};
		await askTitles([title]);
		if (subs.length === 0) {
			// Only look the movie up by its English name when the title search found nothing.
			const engTitle = type === 'tv' ? release.name : await fetchEnglishTitle(title, type).catch(() => null);
			if (engTitle && engTitle.toLowerCase() !== title.toLowerCase()) await askTitles([engTitle]);
		}
	}
	return { options: subs, ok: !failed };
}

/** OpenSubtitles first, then Addic7ed; no repeats, and only so many per language (more in English and the profile's own). */
function mergeSubtitles(lists: SubtitleOption[][], language: LanguageCode = 'en'): SubtitleOption[] {
	const many = ['eng', ...OS_CODES[language]];
	const seen = new Set<string>();
	const subs: SubtitleOption[] = [];
	for (const s of lists.flat()) {
		const name = s.fileName.toLowerCase();
		if (seen.has(s.url) || (s.source !== 'OpenSubtitles' && name && seen.has(name))) continue;
		seen.add(s.url);
		if (name) seen.add(name);
		subs.push(s);
	}
	const langCount = new Map<string, number>();
	return subs.filter((s) => {
		const count = (langCount.get(s.lang) ?? 0) + 1;
		langCount.set(s.lang, count);
		return count <= (many.includes(s.lang) ? 25 : 5);
	});
}

/** Complete answers, kept for an hour, so a site that was slow the first time is there next time. */
const complete = new Map<string, { list: SubtitleOption[]; at: number }>();

/**
 * Subtitles from OpenSubtitles and Addic7ed, both asked at once. The list goes back with
 * whatever has answered — 2.5 seconds after OpenSubtitles, six at most; one slow site used to
 * hold it up for half a minute — and the rest is kept for the next time it's asked for.
 */
export async function fetchSubtitlesForTitle(
	title: string,
	type: 'movie' | 'tv',
	season?: number,
	episode?: number,
	release: SubtitleRelease = {}
): Promise<SubtitleOption[]> {
	const key = `${title.toLowerCase()}|${type}|${release.year ?? ''}|${release.showId ?? ''}|${season ?? 0}|${episode ?? 0}|${release.language ?? 'en'}`;
	const known = complete.get(key);
	if (known && Date.now() - known.at < 60 * 60 * 1000) return known.list;

	try {
		// Start the providers at once; IMDb ids are a bonus and must not make a slow TMDB hold up the list.
		const gestWork = queryGestdown(title, type, release, season, episode).catch(() => ({ options: [], ok: false }));
		const lookupImdb = async (): Promise<string | null> => {
			if (type === 'tv') return release.showId ? (await tmdbGet<{ imdb_id?: string }>(`/tv/${release.showId}/external_ids`))?.imdb_id ?? null : null;
			return await fetchImdbId(title, type) ?? await fetchImdbId(title, 'tv');
		};
		let imdbTimer: ReturnType<typeof setTimeout> | undefined;
		const imdbId = await Promise.race([
			lookupImdb().catch(() => null),
			new Promise<null>((resolve) => {
				imdbTimer = setTimeout(() => resolve(null), 1200);
				imdbTimer.unref?.();
			})
		]).finally(() => clearTimeout(imdbTimer));

		// (SubDL was dropped 2026-10-20: it needed a key and added little.)
		const answered: (ProviderResult | null)[] = [null, null];
		const asking = [
			fromOpenSubtitles(title, type, imdbId, release, season, episode),
			gestWork
		].map((p, i) => p.catch(() => ({ options: [], ok: false })).then((result) => (answered[i] = result)));

		const all = Promise.all(asking).then((results) => {
			const list = mergeSubtitles(results.map((one) => one.options), release.language);
			// Only a complete answer is kept for an hour: a provider outage/rate limit must not hide
			// subtitles until the cache expires.
			if (results.every((one) => one.ok)) {
				if (complete.size >= 200) complete.delete(complete.keys().next().value!);
				complete.set(key, { list, at: Date.now() });
			}
			return list;
		});
		// OpenSubtitles has the most; once it has answered, the others get 2.5 seconds more.
		const afterOpenSubtitles = asking[0].then(() => new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)));
		const inTime = await Promise.race([
			all,
			afterOpenSubtitles,
			new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000))
		]);
		return inTime ?? mergeSubtitles(answered.map((one) => one?.options ?? []), release.language);
	} catch {
		return [];
	}
}

const SUB_EXTS = ['.srt', '.ass', '.ssa', '.vtt', '.sub'];

/** 2 = names this season and episode, 1 = names this episode, 0 = another episode or no telling. */
function episodeMark(name: string, season?: number, episode?: number): { score: number; marked: boolean } {
	if (!episode) return { score: 0, marked: false };
	const base = name.split('/').pop() ?? name;
	const se = base.match(/s(\d{1,2})[ ._-]*e(\d{1,3})/i) ?? base.match(/\b(\d{1,2})x(\d{2,3})\b/i);
	if (se) return { score: +se[2] === episode && (!season || +se[1] === season) ? 2 : 0, marked: true };
	const ep =
		base.match(/(?:\be|\bep|episode)[ ._-]*(\d{1,3})\b/i) ??
		base.match(/^(\d{1,3})[ ._-]/) ?? //  "02 Breaking Brad.en.srt"
		base.match(/[ ._-](\d{2,3})[ ._\-[(]/);
	return ep ? { score: +ep[1] === episode ? 1 : 0, marked: true } : { score: 0, marked: false };
}

function inflate(raw: Buffer, method: number, lang?: string): string {
	if (method === 0) return subtitleText(raw, lang);
	if (method === 8) return subtitleText(inflateRawSync(raw), lang);
	return '';
}

/**
 * Season packs hold every episode, so the file has to be chosen by episode — taking the first
 * one gave episode 1's captions on every episode. Reads the zip's central directory, which
 * always has the sizes; the per-file headers can leave them blank.
 */
function extractFromZip(buf: Buffer, season?: number, episode?: number, lang?: string): string {
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
	}
	if (eocd < 0) return extractFromZipScan(buf, lang, season, episode);

	const files: { name: string; method: number; size: number; at: number }[] = [];
	let p = buf.readUInt32LE(eocd + 16);
	const count = buf.readUInt16LE(eocd + 10);
	for (let n = 0; n < count && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; n++) {
		const nameLen = buf.readUInt16LE(p + 28);
		const name = buf.toString('utf-8', p + 46, p + 46 + nameLen);
		if (SUB_EXTS.some((ext) => name.toLowerCase().endsWith(ext))) {
			files.push({ name, method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), at: buf.readUInt32LE(p + 42) });
		}
		p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
	}
	if (files.length === 0) return '';

	// Text formats first: a ".sub" is often a Blu-ray/DVD picture subtitle, with no text to show.
	const format = (name: string) => SUB_EXTS.findIndex((ext) => name.toLowerCase().endsWith(ext));
	const ranked = files
		.map((f, i) => {
			const mark = episodeMark(f.name, season, episode);
			return { f, score: mark.score, marked: mark.marked, i };
		})
		.sort((a, b) => b.score - a.score || format(a.f.name) - format(b.f.name) || a.i - b.i);
	// An episode was asked for and the files name other episodes: don't silently show one of them.
	// Multi-language files for a single episode with no episode marker in their names are still fine.
	if (episode && files.length > 1 && ranked[0].score === 0 && ranked.some((one) => one.marked)) return '';
	const pick = ranked[0].f;
	const dataStart = pick.at + 30 + buf.readUInt16LE(pick.at + 26) + buf.readUInt16LE(pick.at + 28);
	const text = inflate(buf.subarray(dataStart, dataStart + pick.size), pick.method, lang);
	// Pictures, not text (binary): nothing that can be shown.
	return text.includes('\0') ? '' : text;
}

function extractFromZipScan(buf: Buffer, lang?: string, season?: number, episode?: number): string {
	const found: { text: string; score: number; marked: boolean }[] = [];
	let offset = 0;
	while (offset + 30 < buf.length) {
		if (buf.readUInt32LE(offset) !== 0x04034b50) break;
		const method = buf.readUInt16LE(offset + 8);
		const compSize = buf.readUInt32LE(offset + 18);
		const nameLen = buf.readUInt16LE(offset + 26);
		const extraLen = buf.readUInt16LE(offset + 28);
		const name = buf.toString('utf-8', offset + 30, offset + 30 + nameLen);
		const dataStart = offset + 30 + nameLen + extraLen;

		if (SUB_EXTS.some((ext) => name.toLowerCase().endsWith(ext)) && compSize > 0 && (method === 0 || method === 8)) {
			const raw = buf.subarray(dataStart, dataStart + compSize);
			const text = inflate(raw, method, lang);
			if (text) {
				const mark = episodeMark(name, season, episode);
				found.push({ text, score: mark.score, marked: mark.marked });
			}
		}
		offset = dataStart + compSize;
	}
	if (!found.length) return '';
	if (episode && found.length > 1 && !found.some((one) => one.score > 0) && found.some((one) => one.marked)) return '';
	return (found.find((one) => one.score > 0) ?? found[0]).text;
}

/**
 * A subtitle file whose lines are scrambled: every line is base64 ("efuxTo9uhGGaCGUkbRzgGg==")
 * instead of words. Peekaboo's Re:Zero S2E15 on AnimeTosho is like this — the timings are
 * real but the text was encrypted by whoever made it, so it can never be shown.
 */
export function isScrambled(text: string): boolean {
	const rows = text.replace(/\r/g, '').split('\n');
	const spoken = text.includes('Dialogue:')
		? rows.filter((l) => l.startsWith('Dialogue:')).map((l) => l.split(',').slice(9).join(',').trim())
		: rows.map((l) => l.trim()).filter((l) => l && !/^\d+$/.test(l) && !l.includes('-->'));
	if (spoken.length < 10) return false;
	const coded = spoken.filter((l) => /^[A-Za-z0-9+/]{16,}={0,2}$/.test(l)).length;
	return coded / spoken.length > 0.5;
}

/** A subtitle file's text, or '' when it couldn't be had or is scrambled (`isScrambled`). */
export async function downloadSubtitle(url: string, season?: number, episode?: number, lang?: string): Promise<string> {
	return slimSubtitle(await downloadSubtitleWhole(url, season, episode, lang));
}

/** The same, with nothing taken out (fonts, drawings, karaoke): for drawing it as made (styledSubtitles.ts). */
export async function downloadSubtitleWhole(url: string, season?: number, episode?: number, lang?: string): Promise<string> {
	const text = await downloadSubtitleText(url, season, episode, lang);
	return isScrambled(text) ? '' : text;
}

/**
 * OpenSubtitles allows each internet connection so many downloads a day without an account;
 * past that it answers with a page saying the limit's "exceeded" for about 24 hours, and warns
 * that more tries get the connection blocked by its firewall. So once it says so, it isn't asked
 * again for a few hours (the player moves on to the next file each time one won't download).
 * Meanwhile its files come through Stremio's copy of OpenSubtitles instead (`throughStremio`).
 */
let openSubtitlesRestUntil = 0;
const isOpenSubtitlesFile = (url: string) => /(^|\.)opensubtitles\.(org|com)$/i.test(new URL(url).hostname);

/**
 * An OpenSubtitles file fetched by Stremio's server instead, so it doesn't count against this
 * connection's allowance. Its addresses go by the same file number
 * (…/filead/1953225438.gz → …/src-api/file/1953225438), and come back as plain UTF-8 text.
 */
async function throughStremio(url: string, season?: number, episode?: number, lang?: string): Promise<string> {
	const file = url.match(/\/filead\/(\d+)/)?.[1];
	if (!file) return '';
	const resp = await fetchSubtitle(`https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${file}`, {
		headers: { 'User-Agent': UA },
		signal: AbortSignal.timeout(15000)
	}, [season, episode, lang]);
	if (!resp.ok) return '';
	return fromBytes(Buffer.from(await resp.arrayBuffer()), season, episode, lang);
}

/** A joined subtitle's address: `joined:` and its parts' addresses, in order, between `|`. */
const JOINED = 'joined:';

/** OpenSubtitles' own adverts, put into its files (a line at the start, a minute-long one at the end). */
const OPENSUBTITLES_AD = /opensubtitles|osdb\.link|advertise your product|become vip member|subtitles for any video|watch online movies and series/i;

function srtLines(text: string): TimedLine[] {
	const time = (h: string, m: string, s: string, ms: string) => +h * 3600 + +m * 60 + +s + +ms.padEnd(3, '0') / 1000;
	const lines: TimedLine[] = [];
	for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
		const m = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)/.exec(block);
		if (!m) continue;
		const words = block.slice(m.index + m[0].length).trim();
		if (!words || OPENSUBTITLES_AD.test(words)) continue;
		lines.push({ start: time(m[1], m[2], m[3], m[4]), end: time(m[5], m[6], m[7], m[8]), text: words });
	}
	return lines;
}

/** Where each joined set's later parts begin, in its own time (seconds): `joinsOf`. */
const joinedAt = new Map<string, number[]>();

/**
 * Where a joined set's parts after the first begin, once it has been downloaded here: auto-timing
 * times each part on its own (subtitleAlign.ts `fitParts`). Empty for anything else.
 */
export const joinsOf = (url: string): number[] => joinedAt.get(url) ?? [];

/**
 * A set in parts as one file: each part starts where the one before it last spoke. Measured on
 * The Fellowship of the Ring's Extended Edition (2026-11-08): its DVD 2 part, put on after DVD 1's
 * last line, matched a one-file Extended subtitle line for line, 0.5 s out. But it's a guess: two
 * Two Towers sets joined this way agree for the first 1 h 50 m and then differ by 62 s
 * (2026-11-16), more than auto-timing follows in one go, so where each part begins is kept
 * (`joinsOf`) and auto-timing times the parts one by one. '' when any part can't be had.
 */
async function joinedSubtitle(url: string, lang?: string): Promise<string> {
	const texts = await Promise.all(url.slice(JOINED.length).split('|').map((part) => downloadSubtitleText(part, undefined, undefined, lang)));
	if (texts.some((t) => !t)) return '';
	const all: TimedLine[] = [];
	const joins: number[] = [];
	let offset = 0;
	for (const text of texts) {
		const lines = srtLines(text);
		if (!lines.length) return '';
		if (all.length) joins.push(Math.round(offset * 1000) / 1000);
		for (const line of lines) all.push({ start: line.start + offset, end: line.end + offset, text: line.text });
		offset += lines[lines.length - 1].end + 0.5;
	}
	joinedAt.set(url, joins);
	return toSrt(all);
}

async function downloadSubtitleText(url: string, season?: number, episode?: number, lang?: string): Promise<string> {
	if (url.startsWith(JOINED)) return joinedSubtitle(url, lang);
	try {
		if (isOpenSubtitlesFile(url) && Date.now() < openSubtitlesRestUntil) return await throughStremio(url, season, episode, lang);
		// A video source's own caption file (HiAnime's) only answers that source's player.
		let host: URL | null = null;
		try {
			host = new URL(url);
		} catch {}
		const resp = await fetchSubtitle(url, {
			headers: host && trustedVideoHost(host) === 'hianime' ? HIANIME_HEADERS : { 'User-Agent': UA },
			signal: AbortSignal.timeout(15000)
		}, [season, episode, lang]);
		if (!resp.ok) {
			if (isOpenSubtitlesFile(url) && /exceeded/i.test(await resp.text().catch(() => ''))) {
				openSubtitlesRestUntil = Date.now() + 3 * 3600_000;
				return await throughStremio(url, season, episode, lang);
			}
			return '';
		}
		return await fromBytes(Buffer.from(await resp.arrayBuffer()), season, episode, lang);
	} catch {
		return '';
	}
}

/** A download's text, unpacked if it came zipped, gzipped or xz'd, in whatever character set it was saved (`subtitleText`). */
async function fromBytes(buf: Buffer<ArrayBuffer>, season?: number, episode?: number, lang?: string): Promise<string> {
	if (buf[0] === 0x50 && buf[1] === 0x4b) return extractFromZip(buf, season, episode, lang);
	if (buf[0] === 0x1f && buf[1] === 0x8b) {
		return subtitleText(gunzipSync(buf), lang);
	}
	// xz (AnimeTosho's subtitle downloads): FD 37 7A 58 5A 00.
	if (buf[0] === 0xfd && buf[1] === 0x37 && buf[2] === 0x7a && buf[3] === 0x58) {
		const stream = new Blob([buf]).stream();
		return subtitleText(new Uint8Array(await new Response(new xz.XzReadableStream(stream)).arrayBuffer()), lang);
	}
	return subtitleText(buf, lang);
}
