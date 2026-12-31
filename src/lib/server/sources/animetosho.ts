/**
 * AnimeTosho (animetosho.net): subtitles for anime, with no human check.
 *
 * AnimeTosho lists anime releases — including the Crunchyroll web copies groups like VARYG and
 * ToonsHub put out with every track left in — and offers each subtitle track inside them as its
 * own download. That's where the good English subtitles come from automatically:
 *   - "English (SDH)": the dub's closed captions, word for word with the English audio (shown
 *     as "English CC", the same captions anime.nexus has);
 *   - "English": the translation for the Japanese audio;
 *   - "English (Forced)": signs and on-screen text only.
 *
 * Its search (feed.animetosho.net/json) answers plain requests; a release's page lists its
 * subtitle tracks with download links (/download/<release>/subs/file/<track>), which hand back
 * the file xz-compressed. `downloadSubtitle` unpacks those.
 */
import { getOrderCache, saveOrderCache, savedSubtitle, saveSubtitle } from '../db/queries';
import { downloadSubtitle } from '../showbox-subs';
import { fetchSubtitle } from '../subtitleFetch';

const FEED = 'https://feed.animetosho.net/json';
const SITE = 'https://animetosho.net';
const HOUR = 60 * 60 * 1000;

export interface ToshoSubtitle {
	/** "English CC", "English" or "English Signs" (other languages keep AnimeTosho's name). */
	label: string;
	lang: string;
	url: string;
	/** Which release it's from, shown as the file name. */
	release: string;
}

type Release = { id: number; title: string; num_files?: number };

/**
 * One copy of an episode: a release of just that episode (its page is /view/<id>), or the
 * episode inside a season pack (its own page within the pack, /file/<name>.<id>).
 */
type Copy = { page: string; title: string };

function saved<T>(key: string, maxAge: number): T | undefined {
	const hit = getOrderCache(key);
	return hit && Date.now() - hit.at < maxAge ? (hit.value as T) : undefined;
}

async function getPage(path: string): Promise<string | null> {
	if (resting()) return null;
	try {
		const resp = await fetchSubtitle(`${SITE}${path}`, { signal: AbortSignal.timeout(10000) });
		if (resp.status === 429 || resp.status === 503) restingUntil = Date.now() + 10 * 60 * 1000;
		return resp.ok ? await resp.text() : null;
	} catch {
		return null;
	}
}

/**
 * AnimeTosho answers 429 to too many searches at once: the season's subtitles fetched in the
 * background sent 4-6 at a time per episode, 19 in 30 s on the owner's computer (2026-11-19), and
 * each refusal counted as "nothing for this episode". After a refusal nothing is asked for 10
 * minutes (the player's own asks included), and nothing is remembered from it.
 */
let restingUntil = 0;
const resting = () => Date.now() < restingUntil;

const searching = new Map<string, Promise<Release[]>>();
async function search(text: string): Promise<Release[]> {
	// Punctuation out: AnimeTosho reads "-word" as "without this word", and Re:Zero's name is
	// "Re:ZERO -Starting Life in Another World-".
	const query = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
	const key = `tosho-search|${query.toLowerCase()}`;
	const known = saved<Release[]>(key, 6 * HOUR);
	if (known?.length) return known;
	if (resting()) return [];
	const under = searching.get(key);
	if (under) return under;
	const job = (async () => {
		try {
			const resp = await fetchSubtitle(`${FEED}?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(10000) });
			if (resp.status === 429 || resp.status === 503) restingUntil = Date.now() + 10 * 60 * 1000;
			if (!resp.ok) return [];
			const releases = ((await resp.json()) as Release[]).map((r) => ({ id: r.id, title: r.title, num_files: r.num_files }));
			// Empty searches are not kept for six hours: a newly released episode may appear shortly.
			if (releases.length) saveOrderCache(key, releases, Date.now());
			return releases;
		} catch {
			return [];
		}
	})().finally(() => searching.delete(key));
	searching.set(key, job);
	return job;
}

/**
 * A release page's subtitle tracks, [download path, "English (SDH) [eng, SRT]"]; null when the page couldn't be had. A refused or timed-out
 * page used to be kept as "no tracks" for a week: Re:Zero S3E8's dub captions went missing that
 * way after AnimeTosho refused a burst of asks (owner, 2026-11-19), while E2-E7 had them. ("2":
 * the ones kept wrongly then are looked at again.)
 */
async function tracksOf(page: string): Promise<[string, string][] | null> {
	const key = `tosho-tracks2|${page}`;
	const known = saved<[string, string][]>(key, 7 * 24 * HOUR);
	if (known?.length) return known;
	const html = await getPage(page);
	// (Not a release page at all, a check page say: not remembered either.)
	if (html === null || !html.includes('animetosho')) return null;
	const tracks = [...html.matchAll(/<a href="(\/download\/\d+\/subs\/file\/\d+)">([^<]+)<\/a>/g)].map(
		(m) => [m[1], m[2].trim()] as [string, string]
	);
	// Only a real track list is kept for a week; an empty/error page is retried next time.
	if (tracks.length) saveOrderCache(key, tracks, Date.now());
	return tracks;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Which season a release's name says: "S02", "S02E03", "Season 2", "2nd Season". */
function seasonOf(title: string): number | null {
	const m =
		title.match(/\bS(\d{1,2})(?:E\d{1,3})?\b/i) ??
		title.match(/\bSeason\s*(\d{1,2})\b/i) ??
		title.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+Season\b/i);
	return m ? Number(m[1]) : null;
}

/**
 * Whether a release is this one episode: "… S02E03 …", or "… - 03 …" with the season named
 * some other way ("Season 2 - 03", "2nd Season - 03"), or with no season for a first season.
 */
function isEpisode(title: string, season: number, episode: number): boolean {
	const se = title.match(/\bS(\d{1,2})E(\d{1,3})(?:v\d)?\b/i);
	if (se) return Number(se[1]) === season && Number(se[2]) === episode;
	const dash = title.match(/\s-\s(\d{1,3})(?:v\d)?(?=$|[\s[(])/);
	if (!dash || Number(dash[1]) !== episode) return false;
	const named = seasonOf(title);
	// "The Final Season Part 3 - 01" names a season without saying which number: unknown.
	if (named === null && /\bseason\b|\bpart\s*\d|\bcour\b/i.test(title)) return false;
	return (named ?? 1) === season;
}

/** Words a release may add to the show's name: its season, its audio, a year. */
const EXTRA_WORDS = /^(season|s\d{1,2}|part|cour|\d{1,4}|\d+(st|nd|rd|th)|tv|english|eng|dub|dubbed|dual|multi|audio|sub|subs|subbed|uncensored)$/;

/**
 * Whether a release is of this show, not another with the same start: the name before its
 * episode number must be one of `names`, give or take a season, a year or "English Dub".
 * Searching "Bleach 01" also finds "Bleach - Sennen Kessen-hen - 01" (Thousand-Year Blood War),
 * which used to be taken for Bleach's first episode.
 */
function isThisShow(title: string, names: string[]): boolean {
	const marker = title.search(/\bS\d{1,2}E\d{1,3}(?:v\d)?\b|\s-\s\d{1,3}(?:v\d)?(?=$|[\s[(])/i);
	const named = (marker >= 0 ? title.slice(0, marker) : title).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ');
	const words = (text: string) => text.toLowerCase().replace(/['’`]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	const release = words(named);
	return names.some((name) => {
		const show = words(name.replace(/\([^)]*\)/g, ' '));
		if (!show.length) return false;
		let i = 0;
		for (const word of release) {
			if (i < show.length && word === show[i]) i++;
			// A season pack has no episode number: its name ends where the quality and the like begin.
			else if (i === show.length && TECH_WORDS.test(word)) break;
			else if (!EXTRA_WORDS.test(word)) return false;
		}
		return i === show.length;
	});
}

const TECH_WORDS = /^(\d{3,4}p|\d+bit|bluray|bd|bdrip|web|webrip|webdl|hevc|avc|x26[45]|h26[45]|aac|flac|opus|complete|batch|remux|amzn|cr|nf|hidive|dsnp)$/;

/** A season pack for this season: several files, the season in its name (none: a first season). */
function isSeasonPack(release: Release, season: number): boolean {
	return (release.num_files ?? 1) > 1 && (seasonOf(release.title) ?? 1) === season;
}

/**
 * The files inside a release with several of them (a season pack, a film told in parts), as the
 * /file/ paths its page links. Kept for a week.
 */
async function packFiles(releaseId: number): Promise<string[] | null> {
	const key = `tosho-pack|${releaseId}`;
	let files = saved<string[]>(key, 7 * 24 * HOUR);
	if (!files) {
		const html = await getPage(`/view/${releaseId}`);
		if (html === null) return null;
		files = [...new Set([...html.matchAll(/href="(\/file\/[^"]+\.\d+)"/g)].map((m) => m[1]))];
		// (A page with no files on it wasn't the pack's page: not remembered, as in tracksOf.)
		if (files.length) saveOrderCache(key, files, Date.now());
	}
	return files;
}

const VIDEO_FILE = /[-.](?:mkv|mp4|avi|m4v|webm)$/i;

/** The file for one part of a film told in parts: by its episode/part number in the name, else their order. */
function filmPartFile(files: string[], part: number): string | null {
	const names = files.filter((p) => VIDEO_FILE.test(p.replace(/\.\d+$/, '')));
	const base = (p: string) => (p.split('/').pop() ?? p).replace(/\.\d+$/, '');
	const tries = [
		new RegExp(`s0?1e0?${part}(?!\\d)`, 'i'),
		new RegExp(`(?:^|[-._])episode[-._]?0?${part}(?=[-._]|$)`, 'i'),
		new RegExp(`(?:^|[-._])0?${part}(?=[-._])`)
	];
	for (const re of tries) {
		const hit = names.find((p) => re.test(base(p)));
		if (hit) return hit;
	}
	return names[part - 1] ?? null;
}

async function episodeInPack(release: Release, season: number, episode: number): Promise<Copy | null> {
	const files = await packFiles(release.id);
	if (!files) return null;
	const named = new RegExp(`s0?${season}e0?${episode}(?!\\d)`, 'i');
	let page = files.find((f) => named.test(f));
	if (!page) {
		const numbered = files.filter((f) => new RegExp(`(?:^|[-_])0?${episode}(?:v\\d)?[-_.]`).test(f.replace(/^\/file\//, '')));
		if (numbered.length === 1) page = numbered[0];
	}
	return page ? { page, title: `${release.title} — S${pad(season)}E${pad(episode)}` } : null;
}

/** Which streaming service a release was taken from, by its name ("CR", "AMZN"…); '' when it doesn't say. */
function serviceOf(title: string): string {
	return title.match(/\b(CR|AMZN|NF|BILI|HIDIVE|DSNP|ADN|ABEMA|B-Global|Baha)\b/i)?.[1].toUpperCase() ?? '';
}

export const releaseHasEnglishDub = (title: string) => /\b(?:dual[\s._-]*audio|(?:english|eng)[\s._-]+dub(?:bed)?)\b/i.test(title);

/** Crunchyroll copies with every track (the dub captions are only in those) come first. */
function rank(title: string): number {
	let score = releaseHasEnglishDub(title) ? 3 : 0;
	if (/multi|dual/i.test(title)) score += 2;
	// Dub-only copies often carry no subtitles at all.
	if (/english dub/i.test(title)) score += 0.5;
	if (/\bCR\b|crunchyroll/i.test(title)) score += 1;
	if (/VARYG|ToonsHub/i.test(title)) score += 1;
	return score;
}

/**
 * The English subtitles AnimeTosho has for one episode, from the best copy that has them.
 * Single-episode releases first; when none of those has the dub's captions, the episode inside
 * a season pack. `names` are the show's names to search by (English and Japanese).
 *
 * `overall`: the episode's number counting from the show's first, for a later season. Long
 * shows' releases often go by it ("Black Clover - 52" is season 2's first episode).
 */
export async function toshoSubtitles(
	names: string[],
	season: number,
	episode: number,
	overall?: number,
	/** In the background: one search at a time, a moment apart (the player's own ask goes at once). */
	oneAtATime = false
): Promise<ToshoSubtitle[]> {
	// Every search at once (each is kept for six hours), or one by one.
	const ask = async (queries: string[]) => {
		if (!oneAtATime) return (await Promise.all(queries.map(search))).flat();
		const found: Release[] = [];
		for (const query of queries) {
			if (resting()) break;
			found.push(...(await search(query)));
			await new Promise((resolve) => setTimeout(resolve, 700));
		}
		return found;
	};
	const counted = overall && overall !== episode ? overall : 0;
	const singles = new Map<number, Release>();
	const collect = (releases: Release[]) => {
		for (const r of releases) {
			if ((r.num_files ?? 1) !== 1 || !isThisShow(r.title, names)) continue;
			if (isEpisode(r.title, season, episode) || (counted && isEpisode(r.title, 1, counted))) singles.set(r.id, r);
		}
	};

	// Up to three copies of the episode, looked at together, best-looking first; one with the
	// dub's captions wins.
	const byRank = (a: Release, b: Release) => rank(b.title) - rank(a.title);
	const best = (lists: ToshoSubtitle[][]) =>
		lists.find((english) => english.some((t) => t.label === 'English CC')) ??
		lists.find((english) => english.some((t) => t.label === 'English')) ??
		lists.find((english) => english.length);
	collect(await ask(names.map((n) => `${n} S${pad(season)}E${pad(episode)}`)));
	const ranked = [...singles.values()].sort(byRank);
	const services = new Set<string>();
	const first = ranked.filter((r) => {
		const service = serviceOf(r.title);
		if (!service || services.has(service)) return false;
		services.add(service);
		return true;
	}).slice(0, 3);
	for (const r of ranked) if (first.length < 3 && !first.includes(r)) first.push(r);
	const fromSingles = await Promise.all(first.map((r) => englishTracks({ page: `/view/${r.id}`, title: r.title })));
	// If none has usable dub captions, try up to three more copies.
	if (!fromSingles.some((english) => english.some((t) => t.label === 'English CC'))) {
		collect(await ask(names.flatMap((n) => [
			`${n} ${pad(episode)}`,
			...(counted ? [`${n} ${pad(counted)}`] : [])
		])));
		const tried = new Set(first.map((r) => r.id));
		const others = [...singles.values()].filter((r) => !tried.has(r.id)).sort(byRank).slice(0, 3);
		fromSingles.push(...await Promise.all(others.map((r) => englishTracks({ page: `/view/${r.id}`, title: r.title }))));
	}
	const single = best(fromSingles);
	if (single?.some((t) => t.label === 'English CC')) return single;

	// No captions yet: season packs (older shows often only come whole).
	const packs = new Map<number, Release>();
	for (const r of await ask(names.flatMap((n) => [`${n} S${pad(season)}`, `${n} Season ${season}`]))) {
		if (isSeasonPack(r, season) && isThisShow(r.title, names)) packs.set(r.id, r);
	}
	const fromPacks = await Promise.all(
		[...packs.values()].sort(byRank).slice(0, 4).map(async (r) => {
			const copy = await episodeInPack(r, season, episode);
			return copy ? englishTracks(copy) : [];
		})
	);
	const packed = best(fromPacks);
	if (packed?.some((t) => t.label === 'English CC')) return packed;
	return single ?? packed ?? [];
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * The English subtitles AnimeTosho has for a film (Re:Zero's Memory Snow): a single-file copy
 * with every word of the film's name in it, that isn't an episode of something. `names`: the
 * film's names (English and Japanese).
 */
export async function toshoFilmSubtitles(names: string[]): Promise<ToshoSubtitle[]> {
	const copies = new Map<number, Release>();
	for (const r of (await Promise.all(names.map(search))).flat()) {
		if ((r.num_files ?? 1) !== 1) continue;
		if (/\bS\d{1,2}E\d{1,3}\b/i.test(r.title) || /\s-\s\d{1,3}(?:v\d)?[\s[(]/.test(r.title)) continue;
		const has = new Set(wordsOf(r.title));
		if (!names.some((n) => wordsOf(n).every((w) => has.has(w)))) continue;
		copies.set(r.id, r);
	}
	// Movie releases often carry only picture subtitles (PGS): work through the best-ranked
	// copies until one has text English, rather than spending the whole budget on the first few.
	let signs: ToshoSubtitle[] | null = null;
	for (const r of [...copies.values()].sort((a, b) => rank(b.title) - rank(a.title)).slice(0, 8)) {
		const tracks = await englishTracks({ page: `/view/${r.id}`, title: r.title });
		if (tracks.some((t) => !/signs/i.test(t.label) && /^English/i.test(t.label))) return tracks;
		if (tracks.length && !signs) signs = tracks;
	}
	return signs ?? [];
}

/**
 * The English text subtitles for one part of a film told in parts (Memories' three segments,
 * which HiAnime lists as episodes 1-3): from a release whose files are named for the part
 * (Sav1or's US Blu-ray release carries the revised translation the English dub was made from),
 * the episode-file one first, else any release. Kept a week with each file's tracks.
 */
export async function toshoFilmPartSubtitles(names: string[], part: number): Promise<ToshoSubtitle[]> {
	if (!(part >= 1)) return [];
	const copies = new Map<number, Release>();
	for (const r of (await Promise.all(names.map(search))).flat()) {
		if ((r.num_files ?? 1) <= 1) continue;
		if (/\bS\d{1,2}E\d{1,3}\b/i.test(r.title) || /\s-\s\d{1,3}(?:v\d)?[\s[(]/.test(r.title)) continue;
		const has = new Set(wordsOf(r.title));
		if (!names.some((n) => wordsOf(n).every((w) => has.has(w)))) continue;
		copies.set(r.id, r);
	}
	const ranked = [...copies.values()].sort((a, b) => rank(b.title) - rank(a.title));
	for (const r of ranked.slice(0, 6)) {
		const files = await packFiles(r.id);
		const page = files ? filmPartFile(files, part) : null;
		if (!page) continue;
		const tracks = await englishTracks({ page, title: `${r.title} · Part ${part}` });
		// Return both the dub captions and the sub translation when present: the route ranks by audio.
		const both = tracks.filter((t) => t.label === 'English CC' || t.label === 'English');
		if (both.length) return both;
	}
	return [];
}
/** Subtitles that are text; picture-based ones (Blu-ray PGS, DVD VobSub) can't be shown. */
const TEXT = /, (ASS|SSA|SRT|VTT)\]/i;

/** The lines a subtitle speaks: an SRT's text lines, or the text of an ASS's "Dialogue:" lines. */
function spokenLines(text: string): string[] {
	const rows = text.replace(/\r/g, '').split('\n');
	return text.includes('Dialogue:')
		? rows.filter((l) => l.startsWith('Dialogue:')).map((l) => l.split(',').slice(9).join(','))
		: rows.map((l) => l.trim()).filter((l) => l && !/^\d+$/.test(l) && !l.includes('-->'));
}

/** How much of a subtitle is sound cues — "[gasps]", "♪" — which only captions have. */
function cueShare(text: string): number {
	const spoken = spokenLines(text);
	if (!spoken.length) return 0;
	return spoken.filter((l) => /\[[^\]]{2,}\]|♪/.test(l)).length / spoken.length;
}

function cueCount(text: string): number {
	return (text.match(/^(?:Dialogue:\s|\s*(?:\d+:)?\d{2}:\d{2}[.,]\d+\s+-->)/gm) ?? []).length;
}

function differentDialogue(translation: string, captions: string): boolean {
	const words = (text: string) => new Set(spokenLines(text).join(' ')
		.replace(/\{[^}]*\}|\[[^\]]*\]|<[^>]*>|\\[Nn]/g, ' ')
		.toLowerCase().match(/\b[a-z]{6,}\b/g) ?? []);
	const left = words(translation);
	const right = words(captions);
	const shorter = Math.min(left.size, right.size);
	if (shorter < 120) return false;
	return [...left].filter((word) => right.has(word)).length / shorter < 0.35;
}

/**
 * A release's English text subtitles, named: "English CC" (the dub's captions), "English", and
 * "English Signs". Newer releases name their tracks ("English (SDH)"). Older ones only say
 * "[eng, SRT]"; there, when it can't be told from the formats, the unnamed tracks are looked
 * inside and the one full of sound cues is the captions. Kept for a week.
 */
async function englishTracks(copy: Copy): Promise<ToshoSubtitle[]> {
	const key = `tosho-english5|${copy.page}`;
	const known = saved<ToshoSubtitle[]>(key, 7 * 24 * HOUR);
	if (known) return known;

	const forced = (label: string) => /forced|signs/i.test(label);
	const tracks = await tracksOf(copy.page);
	if (!tracks) return [];
	const english = tracks.filter(([, label]) => /\[eng,/i.test(label) && TEXT.test(label));
	const plain = english.filter(([, label]) => !forced(label));
	const dubRelease = releaseHasEnglishDub(copy.title);
	let captions = plain.filter(([, label]) => /\b(?:SDH|CC|hearing)\b/i.test(label)).map(([path]) => path);
	/** Unnamed tracks that turned out to be signs only, or that wouldn't download. */
	const signs: string[] = [];
	const broken: string[] = [];
	const reads = new Map<string, Promise<string>>();
	const read = (path: string) => {
		const url = `${SITE}${path}`;
		let content = reads.get(path);
		if (!content) {
			content = Promise.resolve(savedSubtitle(url) || downloadSubtitle(url));
			reads.set(path, content);
		}
		return content;
	};

	if (!captions.length && plain.length) {
		const ass = plain.filter(([, label]) => /, ASS\]/i.test(label));
		const srt = plain.filter(([, label]) => /, SRT\]/i.test(label));
		// Crunchyroll's usual shape: the translation is ASS, the captions SRT.
		if (dubRelease && plain.length === 2 && ass.length === 1 && srt.length === 1) captions = [srt[0][0]];
		else {
			// Unnamed: looked inside. Near-empty is signs only (or nothing), and the one full of
			// sound cues is the captions — even when it's the only track (a dub copy's).
			const looked = await Promise.all(plain.map(async ([path]) => [path, await read(path)] as const));
			const shares: [string, number][] = [];
			for (const [path, text] of looked) {
				const lines = spokenLines(text).length;
				if (!lines) broken.push(path);
				else if (lines < 40) signs.push(path);
				else shares.push([path, cueShare(text)]);
			}
			const best = [...shares].sort((a, b) => b[1] - a[1])[0];
			// (A lone track only needs to be full of cues; several need one clearly ahead.)
			const others = shares.filter((x) => x !== best).map((x) => x[1]);
			if (dubRelease && best && best[1] >= 0.08 && best[1] > 2 * Math.max(0, ...others)) captions = [best[0]];
		}
	}

	// AnimeTosho can link another show's file even under a release's labeled CC track.
	let complete = true;
	const reference = plain.find(([path]) => !captions.includes(path) && !signs.includes(path) && !broken.includes(path));
	if (!dubRelease) captions = [];
	if (captions.length) {
		const [translation, ...dub] = await Promise.all([reference ? read(reference[0]) : Promise.resolve(''), ...captions.map(read)]);
		const baseline = cueCount(translation);
		complete = !reference || baseline > 0;
		for (const [i, path] of captions.entries()) {
			const count = cueCount(dub[i]);
			if (!count) complete = false;
			if (!count || (reference && (!baseline || count < 0.75 * baseline || differentDialogue(translation, dub[i])))) broken.push(path);
		}
	}
	let plainCount = 0;
	const named = english.filter(([path]) => !broken.includes(path)).map(([path, label]) => {
		let name = captions.includes(path) ? 'English CC' : forced(label) || signs.includes(path) ? 'English Signs' : 'English';
		// Two plain English tracks that can't be told apart: numbered rather than identical.
		if (name === 'English' && ++plainCount > 1) name = `English ${plainCount}`;
		return { label: name, lang: 'en', url: `${SITE}${path}`, release: copy.title };
	});
	if (complete) saveOrderCache(key, named, Date.now());
	return named;
}

const keeping = new Set<string>();

/**
 * Keeps this season's English subtitles on this PC, from `episode` on, so the rest of the season
 * plays with them instantly (and without AnimeTosho, should it be down). Runs in the
 * background, one episode at a time; stops at the season's last (`left`: how many episodes come
 * after this one, when TMDB knows), or after two episodes in a row with nothing (episodes not out
 * yet). Files already kept aren't fetched again.
 */
export function keepSeasonSubtitles(show: string, names: string[], season: number, episode: number, overall?: number, left?: number): void {
	const key = `${show.toLowerCase()}|${season}`;
	if (keeping.has(key)) return;
	keeping.add(key);
	(async () => {
		let misses = 0;
		// (This episode is asked again first: it's kept for six hours, so that costs nothing.)
		for (let ep = episode; ep < episode + 30 && ep <= episode + (left ?? 29) && misses < 2; ep++) {
			const tracks = await toshoSubtitles(names, season, ep, overall ? overall + ep - episode : undefined, true);
			// Refused: stop here (it isn't "nothing for this episode"); a later episode starts it again.
			if (resting()) break;
			misses = tracks.length ? 0 : misses + 1;
			for (const track of tracks) {
				// The content route keys episode files as url#seasonxepisode; save under that same key.
				const storageKey = `${track.url}#${season}x${ep}`;
				if (savedSubtitle(storageKey) || savedSubtitle(track.url)) continue;
				const content = await downloadSubtitle(track.url, season, ep);
				if (content) saveSubtitle(storageKey, show, content);
			}
			// Gentle on AnimeTosho.
			await new Promise((resolve) => setTimeout(resolve, 3000));
		}
	})()
		.catch(() => {})
		.finally(() => keeping.delete(key));
}
