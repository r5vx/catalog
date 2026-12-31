/**
 * Builds data/football-archive.json from pro-football-archive.com: the pre-2009 NFL games the
 * site links by team and season (all hosted on YouTube), as rows of the same shape as
 * data/sports-replays.json, so Live TV -> Replays can list and play them (publisherReplays.ts).
 *
 *   node scripts/build-football-archive.mjs
 *
 * Each team page is read once, slowly (one at a time, a pause between them), and only the
 * primary video of each game is kept (alternate uploads of the same game are skipped). A game
 * listed on both teams' pages is kept once, by its date and matchup.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://pro-football-archive.com';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'football-archive.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const decode = (text) =>
	text
		.replace(/&amp;/g, '&')
		.replace(/&#0?39;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ')
		.trim();

async function page(path) {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const answer = await fetch(BASE + path, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
			if (answer.ok) return await answer.text();
			console.warn(`  ${path}: HTTP ${answer.status}`);
		} catch (error) {
			console.warn(`  ${path}: ${error.message}`);
		}
		await pause(1500);
	}
	return '';
}

const home = await page('/');
const teams = [...new Set([...home.matchAll(/href='([a-z0-9-]+\.html)'/g)].map((m) => m[1]))].filter((name) => !/index|about|contact/i.test(name));
if (!teams.length) throw new Error('No team pages found on the home page');
console.log(`Reading ${teams.length} team pages...`);

const rows = new Map();
const seenGames = new Set();
let skippedNoVideo = 0;
let skippedNoDate = 0;
for (const [at, team] of teams.entries()) {
	const html = await page('/' + team);
	const seasons = html.split(/<div class='season /).slice(1);
	for (const block of seasons) {
		const season = /^[\s\S]*?<h2 class='text-3xl'>\s*(\d{4})\s*<\/h2>/.exec(block)?.[1];
		if (!season) continue;
		for (const [item] of block.matchAll(/<li class='list-inside[\s\S]*?<\/li>/g)) {
			const label = decode(/<span[^>]*>([\s\S]*?)<\/span>/.exec(item)?.[1] ?? '');
			const videoId = /youtube\.com\/watch\?v=([\w-]{11})/.exec(item)?.[1];
			const digits = /pro-football-reference\.com\/boxscores\/(\d{8})/.exec(item)?.[1];
			if (!videoId) {
				skippedNoVideo++;
				continue;
			}
			if (!digits) {
				skippedNoDate++;
				continue;
			}
			const colon = label.indexOf(':');
			const round = (colon > 0 ? label.slice(0, colon) : '').trim() || 'Game';
			const matchup = (colon > 0 ? label.slice(colon + 1) : label).trim();
			if (!matchup) continue;
			const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
			const game = `${date}|${matchup.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
			if (seenGames.has(game) || rows.has(videoId)) continue;
			seenGames.add(game);
			rows.set(videoId, {
				videoId,
				channel: 'Pro Football Archive',
				uploadTitle: `${matchup} | ${season} ${round}`,
				date,
				sport: 'football',
				game: 'NFL'
			});
		}
	}
	if ((at + 1) % 8 === 0 || at + 1 === teams.length) console.log(`  ${at + 1}/${teams.length} ${team}: ${rows.size} games so far`);
	await pause(250);
}

const list = [...rows.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
writeFileSync(OUT, JSON.stringify(list) + '\n');
const years = list.map((r) => r.date.slice(0, 4));
console.log(`Wrote ${list.length} games to data/football-archive.json (${years.at(-1)}..${years[0]}); skipped ${skippedNoVideo} without a video, ${skippedNoDate} without a date`);
console.log('Patriots:', list.filter((r) => /patriots/i.test(r.uploadTitle)).length, 'sample:', list.find((r) => /patriots/i.test(r.uploadTitle)));
