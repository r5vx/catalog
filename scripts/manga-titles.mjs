/**
 * Makes src/lib/server/manga-titles.json: the best-known manga, manhwa and manhua, most followed first,
 * so a search in Browse has them at once among the films and shows (src/lib/server/mangaTitles.ts)
 * instead of waiting for a manga site with every letter.
 *
 *   node scripts/manga-titles.mjs            (about 2 minutes; run it again before a release)
 *
 * From MangaDex, whose API is open to this (api.mangadex.org/docs): its 100 pages of 100 titles, then
 * the first volumes' covers of those kept, 25 titles at a time: about 300 small questions, 4 a second
 * at most where it allows 5. Nothing is read from it but names, years and cover names.
 *
 * How well known each is can't come from its followers alone: they follow what's read there now, so
 * Naruto is 2,268th and Slam Dunk not in the first 5,000. How many Wikipedias have an article about it
 * says the rest (Wikidata, one question, free to use by anyone).
 *
 * MangaDex marks some ordinary series "erotica" for a few scenes (Berserk, Vagabond). AniList is asked
 * about those and the ones with such tags only, by their numbers, 50 at a time: what it doesn't count
 * as adult or ecchi is shown to everyone, the rest only with Browse's 18+ on.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGES = 100;
/** The most followed there are all kept; after that, only what some Wikipedias write about. */
const MOST_FOLLOWED = 4000;
const SOME_WIKIPEDIAS = 3;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'server', 'manga-titles.json');
const API = 'https://api.mangadex.org';
const GAP = 260;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let last = 0;
let asked = 0;
async function ask(path, params) {
	for (let attempt = 0; attempt < 4; attempt++) {
		await wait(Math.max(0, last + GAP - Date.now()));
		last = Date.now();
		asked++;
		const response = await fetch(`${API}${path}?${params}`, { headers: { 'user-agent': 'manga-titles/1.0' }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
		if (response?.ok) return response.json();
		// (Asked too fast, or a hiccup: a longer rest each time.)
		await wait(3000 * (attempt + 1));
	}
	throw new Error(`${path} didn't answer`);
}

/* ------------------------------------------------ the titles */

const KINDS = { ja: 'Manga', ko: 'Manhwa', zh: 'Manhua', 'zh-hk': 'Manhua' };
/** Not series of their own: fan works, and the same series colored in. */
const NOT_ITS_OWN = new Set(['doujinshi', 'fan colored', 'official colored']);
const DELICATE = new Set(['sexual violence', 'smut', 'incest', 'loli', 'shota']);
/** Latin letters, digits and the like: names typed here. */
const typed = (name) => /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(name) && /\p{Script=Latin}|\p{N}/u.test(name);
const key = (name) => name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** English first, then the original in Latin letters, and a few others it's known by. */
function namesOf({ title = {}, altTitles = [] }, language) {
	const pick = (code) => [title[code], ...altTitles.map((one) => one[code])].filter(Boolean);
	const roman = pick(`${language}-ro`);
	const all = [...pick('en'), ...roman, ...Object.values(title)].map((name) => name.trim()).filter(typed);
	const seen = new Set();
	return all.filter((name) => name.length <= 90 && key(name) && !seen.has(key(name)) && seen.add(key(name))).slice(0, 6);
}

const wikipedias = new Map();
{
	const query = 'SELECT ?id (MAX(?n) AS ?links) WHERE { ?manga wdt:P8731 ?id ; wikibase:sitelinks ?n . } GROUP BY ?id';
	const response = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, { headers: { 'user-agent': 'manga-titles/1.0', accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(90_000) });
	if (!response.ok) throw new Error(`Wikidata answered ${response.status}`);
	for (const row of (await response.json()).results.bindings) wikipedias.set(Number(row.id.value), Number(row.links.value));
	// (One Piece is 30013 on AniList: the right property, and an answer worth having.)
	if (!(wikipedias.get(30013) > 40)) throw new Error("Wikidata's answer doesn't look right");
	console.log(`${wikipedias.size} manga on Wikidata`);
}

/** From 0 to 100, on the same scale as films' fame (metadata/types.ts): the better of its two measures. */
function fameOf(place, links) {
	const byFollowers = 1 - 0.65 * (Math.log10(place) / Math.log10(5000)) ** 2;
	const byWikipedias = (Math.log10(links + 1) - Math.log10(3)) / (Math.log10(60) - Math.log10(3));
	return Math.round(100 * Math.min(1, Math.max(0, byFollowers, byWikipedias)));
}

let place = 0;
let missed = 0;
const rows = [];
for (let page = 0; page < PAGES; page++) {
	const params = new URLSearchParams({ limit: '100', offset: String(page * 100), 'order[followedCount]': 'desc' });
	params.append('includes[]', 'cover_art');
	for (const rating of ['safe', 'suggestive', 'erotica']) params.append('contentRating[]', rating);
	// (It refuses a page now and then whatever is asked: the next ones still come.)
	const { data } = await ask('/manga', params).catch(() => {
		console.log(`\rpage ${page + 1} didn't come                `);
		missed++;
		return { data: [] };
	});
	if (missed > 5) throw new Error('too many pages missing');
	for (const [i, { id, attributes: a, relationships }] of data.entries()) {
		place = page * 100 + i + 1;
		const links = wikipedias.get(Number(a.links?.al)) ?? 0;
		if (place > MOST_FOLLOWED && links < SOME_WIKIPEDIAS) continue;
		const tags = (a.tags ?? []).map((tag) => tag.attributes?.name?.en?.toLowerCase() ?? '');
		const names = namesOf(a, a.originalLanguage);
		if (!names.length || !KINDS[a.originalLanguage] || tags.some((tag) => NOT_ITS_OWN.has(tag)) || /\b(official|fan)[ -]colou?red\b/i.test(names[0])) continue;
		rows.push({
			id,
			names,
			year: a.year > 1900 ? a.year : 0,
			kind: a.originalLanguage === 'ko' && tags.includes('long strip') ? 'Webtoon' : KINDS[a.originalLanguage],
			anilist: Number(a.links?.al) || 0,
			cover: relationships?.find((r) => r.type === 'cover_art')?.attributes?.fileName ?? '',
			delicate: a.contentRating === 'erotica' || tags.some((tag) => DELICATE.has(tag)),
			language: a.originalLanguage,
			fame: fameOf(place, links)
		});
	}
	process.stdout.write(`\r${rows.length} titles`);
}

/* ------------------------------------------------ their first volumes' covers */

// (MangaDex gives the latest volume's; a title's own page shows the first.)
for (let at = 0; at < rows.length; at += 25) {
	const part = new Map(rows.slice(at, at + 25).map((row) => [row.id, row]));
	const params = new URLSearchParams({ limit: '100', 'order[volume]': 'asc' });
	for (const id of part.keys()) params.append('manga[]', id);
	for (const language of ['ja', 'ko', 'zh', 'en']) params.append('locales[]', language);
	const best = new Map();
	for (const { attributes: a, relationships } of (await ask('/cover', params)).data ?? []) {
		const id = relationships?.find((r) => r.type === 'manga')?.id;
		const volume = Number.parseFloat(a?.volume ?? '');
		if (!part.has(id) || !a.fileName || !(volume > 0 && volume <= 2)) continue;
		const score = volume * 10 - (a.locale === part.get(id).language ? 2 : a.locale === 'en' ? 1 : 0);
		if (!best.has(id) || score < best.get(id).score) best.set(id, { score, file: a.fileName });
	}
	for (const [id, { file }] of best) part.get(id).cover = file;
	process.stdout.write(`\r${Math.min(at + 25, rows.length)} of ${rows.length} covers   `);
}

/* ------------------------------------------------ which are only for 18+ */

const unsure = rows.filter((row) => row.delicate);
const ordinary = new Set();
const ids = [...new Set(unsure.map((row) => row.anilist).filter(Boolean))];
for (let at = 0; at < ids.length; at += 50) {
	const response = await fetch('https://graphql.anilist.co', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ query: 'query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: MANGA) { id isAdult genres } } }', variables: { ids: ids.slice(at, at + 50) } })
	});
	if (!response.ok) throw new Error(`AniList answered ${response.status}`);
	for (const one of (await response.json()).data.Page.media) if (!one.isAdult && !one.genres.includes('Ecchi') && !one.genres.includes('Hentai')) ordinary.add(one.id);
	await wait(3000);
}

/* ------------------------------------------------ kept */

// [names (the shown one first), year, kind, AniList number, MangaDex number, cover, fame from 0 to 100, 1 for 18+ only]
const out = rows
	.sort((a, b) => b.fame - a.fame)
	.map((row) => [row.names, row.year, row.kind, row.anilist, row.id, row.cover, row.fame, row.delicate && !ordinary.has(row.anilist) ? 1 : 0]);
if (out.length < 1000) throw new Error(`only ${out.length} titles came`);
writeFileSync(OUT, `[\n${out.map((row) => JSON.stringify(row)).join(',\n')}\n]\n`);
console.log(`\r${out.length} titles kept, ${out.filter((row) => row[7]).length} of them for 18+ only (${unsure.length} were looked at twice), ${asked} questions asked`);
