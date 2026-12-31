/**
 * Builds data/nfl-video-archive.json from nfl-video.com's NFL team pages: every game each team
 * page lists (2017-2026, back through the Super Bowls and earlier), as entries of the same shape
 * as the site's recent replays (sources/replays.ts), so Live TV -> Replays can find and play old
 * games without asking the site for hundreds of pages on every refresh.
 *
 *   node scripts/build-nfl-video-archive.mjs
 *
 * Each team page lists its games newest first, paginated (?pageN). Pages are read a team at a
 * time, two teams at once, slowly; every page is asked for once. Playing an entry still asks the
 * site for its page's servers, as the recent games do.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://nfl-video.com';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'nfl-video-archive.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const TEAMS = [
	'arizona-cardinals', 'atlanta-falcons', 'baltimore-ravens', 'buffalo-bills', 'carolina-panthers', 'chicago-bears',
	'cincinnati-bengals', 'cleveland-browns', 'dallas-cowboys', 'denver-broncos', 'detroit-lions', 'green-bay-packers',
	'houston-texans', 'indianapolis-colts', 'jacksonville-jaguars', 'kansas-city-chiefs', 'las-vegas-raiders',
	'los-angeles-chargers', 'los-angeles-rams', 'miami-dolphins', 'minnesota-vikings', 'new-england-patriots',
	'new-orleans-saints', 'new-york-giants', 'new-york-jets', 'philadelphia-eagles', 'pittsburgh-steelers',
	'san-francisco-49ers', 'seattle-seahawks', 'tampa-bay-buccaneers', 'tennessee-titans', 'washington-commanders'
];
const MAX_PAGES = 20;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const decode = (text) =>
	text
		.replace(/<[^>]+>/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&#0?39;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const idOf = (page) => createHash('sha1').update(page).digest('hex').slice(0, 12);

async function get(url) {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const answer = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25_000) });
			if (answer.ok) return await answer.text();
			console.warn(`  ${url.replace(ORIGIN, '')}: HTTP ${answer.status}`);
		} catch (error) {
			console.warn(`  ${url.replace(ORIGIN, '')}: ${error.message}`);
		}
		await pause(1200);
	}
	return '';
}

function monthDate(text) {
	const m = /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(text);
	if (!m) return '';
	const month = MONTHS.findIndex((name) => name.startsWith(m[1].toLowerCase().slice(0, 3)));
	return month < 0 ? '' : `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/** "Tennessee Titans vs New England Patriots Full Game Replay 2021 NFL Week 12" -> the two teams alone. */
function tidyTitle(title, descr) {
	// "NFL 2018 Wild Card Game Replay & Highlights - Colts vs Texans" (or any label before the
	// dash): when the part after the dash is the two teams, that is the game.
	const afterDash = /\s+-\s+(.+)$/.exec(title)?.[1]?.trim() ?? '';
	if (/\bvs?\.?\b|\s@\s/i.test(afterDash) && !/Full Game|NFL|Week|Super Bowl/i.test(afterDash)) return afterDash;
	let text = title
		.replace(/\s*[-|]\s*(?:Full Game|NFL Full Game|Watch).*$/i, '')
		.replace(/\s+Full Game.*$/i, '')
		.replace(/\s*[-|]\s*$/, '')
		.trim();
	// "2018 Super Bowl LII Full Game & Highlights - Eagles vs Patriots": the teams are after the dash.
	const superBowl = /^(?:(\d{4})\s+)?(.+?)\s+Full Game(?:\s*&\s*Highlights)?\s*-\s*(.+)$/i.exec(title);
	if (superBowl && /\bvs?\.?\b|@/i.test(superBowl[3])) text = superBowl[3].trim();
	// "Full Game & Highlights | 2018-02-04 | Super Bowl 52 | NFL 2017 Season": teams first in the description.
	if (!/\bvs?\.?\b|\s@\s/i.test(text)) {
		const before = descr.split(/\s*[-|]\s*/)[0]?.trim() ?? '';
		if (/\bvs?\.?\b|\s@\s/i.test(before)) text = before;
	}
	return text.replace(/\s+/g, ' ').trim();
}

function parseItems(html, team) {
	const parts = html.split('<div class="short_item').slice(1);
	const found = [];
	for (const part of parts) {
		const img = /<img src="([^"]+)"[^>]*>/i.exec(part)?.[1];
		const link = /<h3><a href="([^"]+)">([^<]+)<\/a><\/h3>/i.exec(part);
		if (!link) continue;
		const page = new URL(link[1], ORIGIN).href;
		const rawTitle = decode(link[2]);
		const league = decode(/short_cat">\s*<a[^>]*>([^<]+)<\/a>/i.exec(part)?.[1] ?? team);
		const descr = decode(/short_descr">([\s\S]*?)<\/div>/i.exec(part)?.[1] ?? '');
		// (NFL TV Shows: Hard Knocks, America's Game; and the ManningCast clips in team pages.)
		if (/NFL TV Shows/i.test(league) || /ManningCast|Hard Knocks|America's Game/i.test(rawTitle)) continue;
		const title = tidyTitle(rawTitle, descr);
		if (!title) continue;
		const iso = /\b((?:19|20)\d{2}-\d{2}-\d{2})\b/.exec(descr)?.[1] ?? '';
		const date = iso || monthDate(descr) || monthDate(rawTitle);
		const year = /\b((?:19|20)\d{2})\b/.exec(rawTitle + ' ' + descr + ' ' + league)?.[1] ?? '';
		const entry = {
			id: idOf(page),
			sport: 'football',
			league,
			title,
			date,
			poster: img ? new URL(img, ORIGIN).href : null,
			page
		};
		if (!date && year) entry.about = year;
		found.push(entry);
	}
	return found;
}

const games = new Map();
let pagesRead = 0;
async function readTeam(team) {
	const firstPath = `/${team}-full-game-replays`;
	const first = await get(ORIGIN + firstPath);
	if (!first) return { team, pages: 0, items: 0 };
	pagesRead++;
	const maxPage = Math.min(MAX_PAGES, Math.max(1, ...[...first.matchAll(/\?page(\d+)/g)].map((m) => Number(m[1]))));
	let items = 0;
	const add = (html) => {
		for (const entry of parseItems(html, team)) {
			if (games.has(entry.id)) continue;
			games.set(entry.id, entry);
			items++;
		}
	};
	add(first);
	for (let page = 2; page <= maxPage; page++) {
		await pause(140);
		const html = await get(`${ORIGIN}${firstPath}?page${page}`);
		if (!html) break;
		pagesRead++;
		add(html);
	}
	return { team, pages: maxPage, items };
}

let next = 0;
const workers = Array.from({ length: 2 }, async () => {
	while (next < TEAMS.length) {
		const team = TEAMS[next++];
		const result = await readTeam(team);
		console.log(`  ${result.team}: ${result.pages} pages, ${result.items} new (${games.size} total)`);
	}
});
await Promise.all(workers);

const day = (r) => r.date || r.about || '';
const list = [...games.values()].sort((a, b) => (day(a) < day(b) ? 1 : day(a) > day(b) ? -1 : a.id < b.id ? -1 : 1));
writeFileSync(OUT, JSON.stringify(list) + '\n');
const dated = list.filter((r) => r.date).length;
console.log(`Read ${pagesRead} pages; wrote ${list.length} games to data/nfl-video-archive.json (${dated} with an exact day, ${list.length - dated} with only a year)`);
console.log('Patriots:', list.filter((r) => /patriots/i.test(r.title)).length, 'sample:', list.find((r) => /patriots/i.test(r.title)));
