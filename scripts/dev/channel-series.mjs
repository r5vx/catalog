/**
 * Finds the full series on a YouTube channel that keeps one playlist per series, and places every
 * episode on TMDB: for src/lib/server/sources/world-works.json, which official.ts reads.
 *
 *   node scripts/dev/channel-series.mjs <a library copy> <work folder> <@handle> "<name shown>" [--country=PK] [--language=Urdu] [--write]
 *
 * Only a copy of the library (its TMDB key is used, never shown). Without --write it only reports.
 *
 * A playlist counts as a TMDB series only when all of this holds:
 *   - its name, without "series", "complete", "4K" and the like, is one of the series' names on TMDB
 *     (original, English, or another listed one), letter for letter once accents are dropped;
 *   - its videos are numbered 1, 2, 3… and the last number is the season's episode count on TMDB;
 *   - with --country (a TV network's own channel), TMDB has the series from that country;
 *   - only one TMDB series fits, or the cast named under the first video settles it.
 * Anything else is listed with why, to be looked at by hand: `channel-series-by-hand.json` holds
 * those that were (playlist id → TMDB id and season, or null for "leave out").
 *
 * Everything fetched is kept in the work folder, so a second run asks nothing again.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [library, work, handle, shown] = process.argv.slice(2);
const write = process.argv.includes('--write');
const country = process.argv.find((a) => a.startsWith('--country='))?.slice(10).split(',');
const language = process.argv.find((a) => a.startsWith('--language='))?.slice(11);
const OUT = new URL('../../src/lib/server/sources/world-works.json', import.meta.url);
const BY_HAND = new URL('./channel-series-by-hand.json', import.meta.url);
mkdirSync(resolve(work), { recursive: true });
const key = new DatabaseSync(resolve(library), { readOnly: true }).prepare("SELECT value FROM settings WHERE key = 'tmdbApiKey'").get()?.value;
if (!key) throw new Error('That library has no TMDB key');

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/** An answer, from the work folder when it was asked before. */
async function kept(name, ask) {
	const file = join(resolve(work), createHash('sha1').update(name).digest('hex') + '.json');
	if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
	const answer = await ask();
	writeFileSync(file, JSON.stringify(answer ?? null));
	return answer;
}

const tmdb = (path, query = {}) =>
	kept(`tmdb ${path} ${JSON.stringify(query)}`, async () => {
		const bearer = key.length > 60;
		const url = new URL(`https://api.themoviedb.org/3${path}`);
		for (const [name, value] of Object.entries({ ...query, ...(bearer ? {} : { api_key: key }) })) url.searchParams.set(name, value);
		await wait(40);
		const r = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}` } : {} });
		if (!r.ok && r.status !== 404) throw new Error(`TMDB answered ${r.status}`);
		return r.ok ? r.json() : null;
	});

/* ------------------------------------------------------------------ YouTube's own pages */

function walk(o, name, out = []) {
	if (!o || typeof o !== 'object') return out;
	if (o[name] && typeof o[name] === 'object') out.push(o[name]);
	for (const k in o) walk(o[k], name, out);
	return out;
}
async function html(url) {
	await wait(500);
	const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' } });
	if (!r.ok) throw new Error(`YouTube answered ${r.status}`);
	return r.text();
}
/** Every card of a list page: playlists on a channel's page, videos in a playlist. */
const cards = (url) =>
	kept(`cards ${url}`, async () => {
		const found = new Map();
		const asked = new Set();
		let data = JSON.parse((await html(url)).match(/var ytInitialData = (\{.*?\});<\/script>/s)?.[1] ?? 'null');
		while (data) {
			for (const l of walk(data, 'lockupViewModel')) {
				const badge = walk(l, 'thumbnailBadgeViewModel').map((b) => b.text).find(Boolean) ?? '';
				found.set(l.contentId, { id: l.contentId, title: l.metadata?.lockupMetadataViewModel?.title?.content ?? '', badge });
			}
			// (The first is the list's own next page; a channel's page has another, for the shelf below.)
			const token = walk(data, 'continuationItemRenderer').map((c) => walk(c, 'continuationCommand')[0]?.token).find((t) => t && !asked.has(t));
			if (!token) break;
			asked.add(token);
			await wait(400);
			const r = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
				body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20251101.00.00', hl: 'en', gl: 'US' } }, continuation: token })
			});
			data = r.ok ? await r.json() : null;
		}
		return [...found.values()];
	});
/** One video's own page: who uploaded it, what's written under it, and whether it plays here. */
const video = (id) =>
	kept(`video ${id}`, async () => {
		const player = JSON.parse((await html(`https://www.youtube.com/watch?v=${id}`)).match(/var ytInitialPlayerResponse = (\{.*?\});(?:var|<\/script>)/s)?.[1] ?? 'null');
		const d = player?.videoDetails ?? {};
		return { status: player?.playabilityStatus?.status ?? 'unknown', why: player?.playabilityStatus?.reason ?? '', embed: player?.playabilityStatus?.playableInEmbed ?? null, about: d.shortDescription ?? '', channel: d.channelId ?? '', seconds: Number(d.lengthSeconds ?? 0) };
	});

/* ------------------------------------------------------------------ names and numbers */

const DIGITS = { '٠': 0, '١': 1, '٢': 2, '٣': 3, '٤': 4, '٥': 5, '٦': 6, '٧': 7, '٨': 8, '٩': 9 };
/** A name for comparing: one way of writing each letter, no marks. */
const plain = (text) =>
	(text ?? '')
		.normalize('NFKD')
		.replace(/[̀-ͯؐ-ًؚ-ٰٟـ​-‏‪-‮⁦-⁩]/g, '')
		.toLowerCase()
		.replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
		.replace(/[٠-٩]/g, (d) => DIGITS[d])
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		// ("and" is written joined to the next word or apart.)
		.replace(/(^| )و (?=\S)/g, '$1و')
		.trim();

/** Words a playlist adds around the series' name. */
const EXTRA = /(^| )(مسلسل|كامل|كاملا|كامله|بجوده|عاليه|4k|hd|full|complete|series|serial|drama|all|episodes?|english|subtitles?|subtitled|eng|sub|official|playlist|with)(?= |$)/g;
const CLIPS = /(^| )(مقاطع|مقطع|اعلانات|روايات|clips?|promos?|teasers?|trailers?|ost|best|scenes|bts|shorts|highlights|اغاني|songs?)(?= |$)/;

function nameAndSeason(title) {
	let name = plain(title.split('|')[0]);
	const clips = CLIPS.test(plain(title));
	while (EXTRA.test(name)) name = name.replace(EXTRA, ' ').replace(/\s+/g, ' ').trim();
	let season = 0;
	const part = name.match(/ (?:الجزء|season|s|part|الموسم) ?(\d{1,2})\b.*$/) ?? name.match(/ (\d{1,2})$/);
	if (part) {
		season = Number(part[1]);
		name = name.slice(0, part.index).trim();
	}
	return { name, season, clips };
}

/** The episode a video is, by its own title ("الحلقة 12", "Ep 12", "Episode 12"), or the first number right after the series' name. */
function numberOf(title, name) {
	const t = plain(title);
	const m = t.match(/(?:الحلقه|حلقه) ?(\d{1,3})(?!\d)/) ?? t.match(/(?:^| )(?:episode|epi|ep|e) ?(\d{1,3})(?= |$)/);
	if (m) return Number(m[1]);
	// ("Tawq Al Banat 1, the last episode": that 1 is the season.)
	if (isLast(title)) return 0;
	const rest = t.replace(EXTRA, ' ').replace(EXTRA, ' ').replace(/\s+/g, ' ').trim();
	const after = rest.startsWith(name) ? rest.slice(name.length) : rest.replace(/^[^\d]*/, ' ');
	return Number(after.match(/^ (\d{1,3})(?= |$)/)?.[1] ?? 0);
}
/** "The last episode", with no number. */
const isLast = (title) => /(^| )(الاخيره|والاخيره|final|last episode)( |$)/.test(plain(title));
const secondsOf = (badge) => (/^[\d:]+$/.test(badge) ? badge.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : 0);

/** Ways to write a name that TMDB's search takes for different ones (it wants the exact letters). */
function spellings(name) {
	const out = new Set([name]);
	for (const n of [...out]) out.add(n.replace(/ و(?=\S)/g, ' و '));
	for (const n of [...out]) out.add(n.replace(/(^| |و)ا(?!ل)/g, '$1أ'));
	for (const n of [...out]) out.add(n.replace(/(^| )ا(?!ل)/g, '$1إ'));
	for (const n of [...out]) out.add(n.replace(/ه(?= |$)/g, 'ة'));
	for (const n of [...out]) out.add(n.replace(/ي(?= |$)/g, 'ى'));
	return [...out].slice(0, 24);
}

const namesOf = async (id) => {
	const d = await tmdb(`/tv/${id}`, { append_to_response: 'alternative_titles,translations,aggregate_credits' });
	if (!d) return null;
	const names = [d.name, d.original_name, ...(d.alternative_titles?.results ?? []).map((a) => a.title), ...(d.translations?.translations ?? []).map((t) => t.data?.name)];
	return { d, names: new Set(names.map(plain).filter(Boolean)) };
};

/** The cast's names in their own writing (TMDB lists them in English: each one's other names are asked). */
async function castNames(d) {
	const out = [];
	for (const person of (d.aggregate_credits?.cast ?? []).slice(0, 8)) {
		const p = await tmdb(`/person/${person.id}`);
		out.push([person.name, person.original_name, ...(p?.also_known_as ?? [])].map(plain).filter((n) => n.includes(' ')));
	}
	return out;
}

/* ------------------------------------------------------------------ matching */

const byHand = existsSync(BY_HAND) ? JSON.parse(readFileSync(BY_HAND, 'utf8')) : {};
const playlists = (await cards(`https://www.youtube.com/${handle}/playlists`)).filter((p) => p.id.startsWith('PL'));
const placed = [];
const left = [];

for (const list of playlists) {
	const hand = byHand[list.id];
	if (hand === null) continue;
	const { name, season, clips } = nameAndSeason(list.title);
	if (!hand && (clips || !name)) continue;
	const size = Number(list.badge.match(/\d+/)?.[0] ?? 0);
	if (!hand && size && size < 6) continue;
	// TMDB first: a playlist with no series of its name isn't read at all.
	const hits = [];
	if (!hand) for (const query of new Set([...spellings(name), list.title.split('|')[0].replace(/مسلسل|كامل[اًةه]*|بجودة|عالية|‏?4[kK]‏?|HD|["“”]/g, ' ').replace(/\s+-\s*$/, '').replace(/\s+/g, ' ').trim()])) {
		hits.push(...((await tmdb('/search/tv', { query }))?.results ?? []).slice(0, 8));
	}
	const named = [];
	for (const id of new Set(hits.map((h) => h.id))) {
		const found = await namesOf(id);
		if (found && country && !found.d.origin_country?.some((c) => country.includes(c))) continue;
		if (found && (found.names.has(name) || (season && found.names.has(`${name} ${season}`)))) named.push(found.d);
	}
	const none = (why) => left.push({ list: list.id, title: list.title, name, season, videos: size, last: size, why });
	if (!hand && !named.length) { none(`no TMDB series of that name (${[...new Set(hits.map((h) => `${h.id} ${h.original_name} ${h.first_air_date?.slice(0, 4) ?? ''}`))].slice(0, 4).join('; ')})`); continue; }
	// (Far from the number of episodes TMDB has: clips, or another series.)
	const expected = named.map((d) => (d.seasons ?? []).find((s) => s.season_number === (season || 1))?.episode_count ?? 0);
	if (!hand && size && !expected.some((n) => n > 1 && size >= n * 0.6 && size <= n * 2.5)) { none(`TMDB: ${named.map((d, i) => `${d.id} ${d.name} ${d.first_air_date?.slice(0, 4)} has ${expected[i]}`).join('; ')}`); continue; }
	const numbered = new Map();
	let again = 0;
	const videos = await cards(`https://www.youtube.com/playlist?list=${list.id}`);
	const lengths = videos.map((v) => secondsOf(v.badge)).filter(Boolean).sort((a, b) => a - b);
	// (A clip among the episodes is far shorter than they are.)
	const least = (lengths[Math.floor(lengths.length / 2)] ?? 0) / 3;
	for (const v of videos) {
		const n = numberOf(v.title, name);
		if (!n || CLIPS.test(plain(v.title)) || secondsOf(v.badge) < least) continue;
		if (numbered.has(n)) again++;
		else numbered.set(n, v);
	}
	const ending = videos.filter((v) => isLast(v.title) && !numberOf(v.title, name) && secondsOf(v.badge) >= least);
	if (ending.length === 1) numbered.set(Math.max(0, ...numbered.keys()) + 1, ending[0]);
	const last = Math.max(0, ...numbered.keys());
	const say = (why) => left.push({ list: list.id, title: list.title, name, season, videos: numbered.size, last, why });
	if (numbered.size < 4) { say('not numbered episodes'); continue; }
	// (Episodes cut into parts share a number.)
	if (!hand && (again > numbered.size / 5 || /by parts/i.test(list.title))) { say('in parts'); continue; }

	let fits = [];
	if (hand) {
		const { d } = await namesOf(hand.tmdb);
		fits = [{ d, season: hand.season ?? 1, cast: 'by hand' }];
	} else {
		const about = plain((await video([...numbered.values()][0].id)).about);
		for (const d of named) {
			const at = (d.seasons ?? []).find((s) => s.season_number === (season || 1) && s.episode_count > 0);
			const cast = await castNames(d);
			const seen = cast.filter((names) => names.some((n) => ` ${about} `.includes(` ${n} `))).length;
			fits.push({ d, season: season || 1, count: at?.episode_count ?? 0, cast: `${seen}/${cast.length}`, seen });
		}
		const exact = fits.filter((f) => f.count === last);
		const sure = exact.length > 1 ? exact.filter((f) => f.seen >= 2) : exact;
		if (sure.length !== 1) { say(`TMDB: ${fits.map((f) => `${f.d.id} ${f.d.name} ${f.d.first_air_date?.slice(0, 4)} has ${f.count} (cast ${f.cast})`).join('; ')}`); continue; }
		fits = sure;
	}
	const { d, season: at, cast } = fits[0];
	const episodes = (await tmdb(`/tv/${d.id}/season/${at}`))?.episodes ?? [];
	// The first, a middle and the last video: do they play here?
	const tried = [];
	for (const n of [1, Math.ceil(last / 2), last]) if (numbered.has(n)) tried.push(await video(numbered.get(n).id));
	if (tried.some((v) => v.status !== 'OK')) { say(`doesn't play here: ${tried.map((v) => `${v.status} ${v.why}`).join(', ')}`); continue; }
	const rows = [];
	for (const [n, v] of numbered) {
		const ep = episodes.find((e) => e.episode_number === n);
		if (!ep) continue;
		rows.push({ videoId: v.id, channel: shown, uploadTitle: v.title, type: 'episode', ...(language ? { language } : {}), title: d.name, year: Number(d.first_air_date?.slice(0, 4)) || null, tmdbId: d.id, season: at, episode: n, tmdbEpisodeId: ep.id, playlistId: list.id });
	}
	if (!rows.length || !rows[0].year) { say('no episodes or no year on TMDB'); continue; }
	placed.push({ list, d, at, last, count: episodes.length, cast, rows, hd: /4k/i.test(list.title) });
}

// The same season twice (an ordinary and a 4K playlist): the 4K one, when it has as many.
const best = new Map();
for (const p of placed) {
	const id = `${p.d.id}|${p.at}`;
	const other = best.get(id);
	if (!other || p.rows.length > other.rows.length || (p.rows.length === other.rows.length && p.hd && !other.hd)) best.set(id, p);
}
for (const p of best.values()) console.log(`OK   ${p.rows.length}/${p.count}  cast ${p.cast}  ${p.list.title}  =>  ${p.d.id} ${p.d.name} (${p.d.first_air_date?.slice(0, 4)}) S${p.at}`);
console.log('');
for (const l of left) console.log(`LEFT ${l.videos}/${l.last}  ${l.list}  ${l.title}  [${l.name}${l.season ? ` ${l.season}` : ''}]  ${l.why}`);
const rows = [...best.values()].flatMap((p) => p.rows);
console.log(`\n${best.size} series or seasons, ${rows.length} episodes; ${left.length} left out`);

if (write) {
	const before = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : [];
	const all = [...before.filter((w) => w.channel !== shown), ...rows].sort((a, b) => a.channel.localeCompare(b.channel) || a.tmdbId - b.tmdbId || a.season - b.season || a.episode - b.episode);
	writeFileSync(OUT, '[\n' + all.map((w) => JSON.stringify(w)).join(',\n') + '\n]\n');
	console.log(`world-works.json: ${all.length} episodes`);
}
