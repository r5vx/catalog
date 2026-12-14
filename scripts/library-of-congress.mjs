/**
 * Makes the list of films the Library of Congress has online
 * (src/lib/server/sources/library-of-congress.json), each matched to its TMDB film.
 *
 *   node scripts/library-of-congress.mjs <a copy of library.db, for its TMDB key> <a folder to keep its pages in>
 *
 * Run by hand now and then: the Library adds films rarely, and its server is slow and often down, so
 * Catalog ships the finished list rather than have every computer go through it. Its film collections
 * are read through its public JSON API (loc.gov/apis), one page every 8 seconds; pages already in the
 * folder aren't asked for again, so a run that was cut short carries on.
 *
 * A film counts as the same one when a name matches (the Library's own titles and its other ones
 * against TMDB's English and original title), the year is at most one off, the length isn't clearly
 * another film's, and the directors don't disagree (unless the year and length are exact). The
 * Library dates a restored film by its restoration ("Within our gates", 1993), so the year it was
 * first released is read from its notes too.
 *
 * Prints what it matched, and the pairs worth a look by eye.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [libraryFile, folder] = process.argv.slice(2);
if (!libraryFile || !folder) {
	console.error('node scripts/library-of-congress.mjs <copy of library.db> <folder for its pages>');
	process.exit(1);
}
mkdirSync(folder, { recursive: true });

const OUT = 'src/lib/server/sources/library-of-congress.json';
const UA = 'Catalog/4 (https://github.com/r5vx/catalog)';
const COLLECTIONS = [
	'national-screening-room',
	'selections-from-the-national-film-registry',
	'origins-of-american-animation',
	'edison-company-motion-pictures-and-sound-recordings',
	'america-at-work-and-leisure-1894-to-1915',
	'early-films-of-new-york-1898-to-1906',
	'variety-stage-sound-recordings-and-motion-pictures',
	'spanish-american-war-in-motion-pictures',
	'films-of-westinghouse-works-1904',
	'mckinley-and-the-pan-american-expo-films-1901'
];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------ the Library's pages */

/** One page of a collection, from the folder or (slowly, up to 6 tries) from the Library. */
async function page(name, n) {
	const file = join(folder, `${name}-${n}.json`);
	if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
	for (let tries = 1; tries <= 6; tries++) {
		await wait(tries === 1 ? 8000 : 20_000 * (tries - 1));
		try {
			const res = await fetch(`https://www.loc.gov/collections/${name}/?fo=json&c=100&sp=${n}&at=results,pagination`, {
				headers: { 'User-Agent': UA },
				signal: AbortSignal.timeout(60_000)
			});
			const text = await res.text();
			const answer = res.ok && text.startsWith('{') ? JSON.parse(text) : null;
			if (answer?.results?.length) {
				writeFileSync(file, text);
				return answer;
			}
			console.log(`  ${name} page ${n}: answered ${res.status}, try ${tries}`);
			if (res.status === 404) return null;
		} catch (e) {
			console.log(`  ${name} page ${n}: ${e.name}, try ${tries}`);
		}
	}
	return null;
}

const items = new Map();
let missing = 0;
for (const name of COLLECTIONS) {
	let total = 1;
	for (let n = 1; (n - 1) * 100 < total; n++) {
		const answer = await page(name, n);
		if (!answer) {
			missing++;
			if (n === 1) break;
			continue;
		}
		total = answer.pagination.of;
		for (const item of answer.results) if (!items.has(item.id)) items.set(item.id, item);
	}
	console.log(`${name}: ${total} listed, ${items.size} so far`);
}
if (missing) console.log(`${missing} pages could not be read. Run it again later to get them.`);

/* ------------------------------------------------ one film's names, years and video */

/** A name as it's compared: small letters and digits, without "The" or "A" in front. */
const plain = (text) =>
	text
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim()
		.replace(/^(?:the|an?|la|le|les|el) (?=.)/, '');

/** How many letters have to change to make one name the other. */
function lettersApart(a, b) {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		row = next;
	}
	return row[b.length];
}
/** The numbers in a name, roman ones too: "Procession, II" isn't "Procession, III". */
const numbersIn = (name) => (name.match(/\b(?:\d+|[ivx]+)\b/g) ?? []).join(' ');
/** 2 for the same name, 1 for a long one spelled a little differently ("Sinbad", "Sindbad"), else 0. */
const sameName = (a, b) => (a === b ? 2 : Math.min(a.length, b.length) >= 14 && numbersIn(a) === numbersIn(b) && lettersApart(a, b) <= 2 ? 1 : 0);

/** "The life of Buffalo Bill. Parts I-III" → "The life of Buffalo Bill"; "[Gertie on tour--excerpts]" → "Gertie on tour". */
function clean(title) {
	return title
		.replace(/^\[([^\]]+)\]$/, '$1')
		.replace(/\s*\[[^\]]*\]/g, '')
		.replace(/\s*--\s*excerpts?\s*$/i, '')
		.replace(/\.\s*(?:parts?|reels?|nos?\.)\s+[ivx\d][ivx\d\s,-]*\.?\s*$/i, '')
		.replace(/\s*[/=].*$/, '')
		.trim();
}

/** Its other titles come labelled: "Copyright title: …", "Original French title: …". */
const unlabelled = (title) => title.replace(/^[^:"]*\btitles?\b[^:"]*:\s*/i, '').replace(/^"(.*)"$/, '$1');

function namesOf(item) {
	const all = [item.title, item.item?.title, ...[item.item?.other_title ?? [], item.other_title ?? []].flat().map(unlabelled)];
	// (As it's written too: TMDB numbers the parts of some as the Library does, "… 1917 [2]".)
	return [...new Set(all.filter((t) => typeof t === 'string').flatMap((t) => [clean(t), t]).filter((t) => plain(t).length > 1))];
}

/** Television episodes and raw footage aren't films on TMDB, but share names with some. */
const notAFilm = (item) => /footage|home movie/i.test(item.title) || [item.item?.genre ?? []].flat().some((g) => /television/i.test(g));

const wordsOf = (people) => new Set(people.flatMap((name) => plain(name).split(' ')).filter((w) => w.length > 2 && !/^\d+$/.test(w)));
const directorsOf = (item) => wordsOf([item.item?.contributors ?? []].flat().filter((c) => /\bdirector\b/i.test(c)).map((c) => c.split(',').slice(0, 2).join(' ')));

const yearsIn = (text) => [...String(text).matchAll(/\b(1[89]\d\d|20[0-2]\d)\b/g)].map((m) => Number(m[1]));

function yearsOf(item) {
	const years = new Set([item.date, item.dates, item.item?.date, item.item?.created_published].flat().filter(Boolean).flatMap(yearsIn));
	for (const note of [item.item?.notes ?? []].flat()) {
		for (const sentence of String(note).split(/(?<=[a-z0-9)]{2}\.)\s+(?=[A-Z"])/)) {
			if (/\b(?:releas|copyright|filmed|photographed|produced|premiere|first shown)/i.test(sentence) && !/\b(?:viewed|website|www|sources? used)\b/i.test(sentence)) yearsIn(sentence).forEach((y) => years.add(y));
		}
	}
	return [...years];
}

/** Its whole video, as one MP4: the address's own part, its height and seconds. Items in several pieces are left out. */
function videoOf(item) {
	const playable = (item.resources ?? []).filter((r) => /\/storage-services\/[\w./-]+\.mp4$/.test(r.video ?? '') && r.duration > 10);
	if (playable.length !== 1) return null;
	const [r] = playable;
	return { path: r.video.match(/\/storage-services\/(.+)\.mp4$/)[1], height: r.height ?? 0, seconds: Math.round(r.duration) };
}

/* ------------------------------------------------ TMDB */

const library = new DatabaseSync(libraryFile, { readOnly: true });
const key = JSON.parse(JSON.stringify(library.prepare("SELECT value FROM settings WHERE key = 'tmdbApiKey'").get() ?? {})).value?.replace(/^"|"$/g, '');
library.close();
if (!key) throw new Error('That library has no TMDB key.');

async function tmdb(path, params = {}) {
	const url = new URL(`https://api.themoviedb.org/3${path}`);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	const headers = { Accept: 'application/json' };
	if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
	else url.searchParams.set('api_key', key);
	for (let tries = 0; tries < 4; tries++) {
		const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => null);
		if (res?.ok) return res.json();
		if (res && res.status !== 429 && res.status < 500) return null;
		await wait(1500 * (tries + 1));
	}
	return null;
}

/** The TMDB film an item is, or null. */
async function matchOf(item, video) {
	const names = namesOf(item);
	const years = yearsOf(item);
	if (!years.length) return null;
	const wanted = [...new Set(names.map(plain))];
	const directors = directorsOf(item);
	const found = new Map();
	for (const name of names.slice(0, 4)) {
		for (const params of [...years.slice(0, 4).map((year) => ({ year: String(year) })), {}]) {
			const answer = await tmdb('/search/movie', { query: name, include_adult: 'false', ...params });
			for (const hit of answer?.results ?? []) {
				const at = Number(hit.release_date?.slice(0, 4));
				if (!at || !years.some((y) => Math.abs(y - at) <= 1)) continue;
				const name = Math.max(...[hit.title, hit.original_title].filter(Boolean).flatMap((t) => wanted.map((w) => sameName(w, plain(t)))), 0);
				if (name) found.set(hit.id, { ...hit, name });
			}
			if (found.size) break;
		}
		if (found.size) break;
	}
	const minutes = video.seconds / 60;
	const fits = [];
	for (const hit of found.values()) {
		const film = await tmdb(`/movie/${hit.id}`, { append_to_response: 'credits' });
		const runtime = film?.runtime ?? 0;
		const theirs = wordsOf((film?.credits?.crew ?? []).filter((c) => c.job === 'Director').map((c) => c.name));
		// (Credited differently but the same year and length to within a tenth: still the same film. "Duck and Cover".)
		const exact = years.includes(Number(hit.release_date.slice(0, 4))) && runtime > 5 && Math.abs(minutes - runtime) <= runtime * 0.1;
		const otherDirector = !exact && directors.size > 0 && theirs.size > 0 && ![...directors].some((w) => theirs.has(w));
		// Old films run at many speeds, and TMDB rounds shorts up to a minute: only a clear mismatch is turned down.
		const same = !otherDirector && (!runtime || (runtime <= 2 ? minutes <= 6 : minutes >= runtime * 0.6 - 1 && minutes <= runtime * 1.6 + 2));
		fits.push({ id: hit.id, title: hit.title, year: hit.release_date.slice(0, 4), runtime, same, name: hit.name, why: otherDirector ? 'director' : 'length', off: runtime ? Math.abs(minutes - runtime) : 5 });
	}
	fits.sort((a, b) => Number(b.same) - Number(a.same) || b.name - a.name || a.off - b.off);
	return { best: fits[0] ?? null, several: fits.filter((f) => f.same).length > 1 };
}

const films = [...items.values()].filter((item) => !notAFilm(item)).map((item) => ({ item, video: videoOf(item) })).filter((f) => f.video);
console.log(`${items.size} items, ${films.length} with one whole video. Asking TMDB…`);

const matched = [];
const look = [];
let next = 0;
await Promise.all(
	Array.from({ length: 12 }, async () => {
		while (next < films.length) {
			const { item, video } = films[next++];
			const match = await matchOf(item, video);
			if (!match?.best) continue;
			const line = `${item.title} (${yearsOf(item).join('/')}, ${(video.seconds / 60).toFixed(1)} min) = TMDB ${match.best.id} ${match.best.title} (${match.best.year}, ${match.best.runtime} min)`;
			if (!match.best.same) look.push(`${match.best.why.padEnd(8)} ${line}`);
			else {
				if (match.several) look.push(`several  ${line}`);
				else if (match.best.name === 1) look.push(`spelling ${line}`);
				matched.push({ tmdb: match.best.id, off: match.best.off, lccn: item.id.match(/\/item\/([^/]+)/)?.[1] ?? '', ...video, line });
			}
		}
	})
);

// Two items for one film: the sharper one, then the one nearer the film's length.
matched.sort((a, b) => a.tmdb - b.tmdb || b.height - a.height || a.off - b.off);
const one = matched.filter((m, i) => m.tmdb !== matched[i - 1]?.tmdb);
console.log(`\n${matched.length} matched, ${one.length} different TMDB films.`);
console.log(`\nNot taken, or several TMDB films fit (${look.length}):\n${look.sort().join('\n')}`);
writeFileSync(join(folder, 'matched.txt'), one.map((m) => m.line).join('\n'));

/** Each film: [TMDB id, its video, height, seconds, its page on loc.gov]. */
const rows = one.map((m) => [m.tmdb, m.path, m.height, m.seconds, m.lccn]);
const day = new Date().toISOString().slice(0, 10);
writeFileSync(OUT, `{"made":"${day}","online":${films.length},"films":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
console.log(`\nWrote ${OUT}`);
