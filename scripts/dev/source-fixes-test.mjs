import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { fitDelays, spoken, FRAME } from '../../src/lib/subtitleAlign.ts';
import { fragmentFlags } from '../../src/lib/subtitleFragments.ts';
import { storyDuringCues, storyAfterCues } from '../../src/lib/skipStory.ts';
import { chooseSkipSegments, animeSkipParts } from '../../src/lib/skipChoice.ts';
import { playlistFacts, playsFast } from '../../src/lib/server/playlistFacts.ts';
import { loadTs } from './load-ts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

// Styled signs/song lines in an anime .ass are not talking for auto-timing.
const cues = [];
const voice = [];
let at = 5;
for (let i = 0; i < 60; i++) {
	const length = 2 + (i % 3) * 0.25;
	voice.push([at, at + length]);
	cues.push({ start: at, end: at + length, text: `Line ${i}` });
	cues.push({ start: at + length + 1, end: at + length + 3, text: `Sign ${i}`, song: true });
	at += 7 + ((i * 13) % 11) * 0.7;
}
const kept = spoken(cues);
assert.equal(kept.length, 60);
assert.ok(kept.every((cue) => !cue.song));
// A musical's lyrics (♪/♫) are still kept, marked sung.
const music = Array.from({ length: 60 }, (_, i) => ({ start: i * 4, end: i * 4 + 2, text: `♪ lyric ${i}` }));
const sung = spoken(music);
assert.equal(sung.length, 60);
assert.ok(sung.every((cue) => cue.sung));
const speech = new Float32Array(Math.ceil((at + 5) / FRAME));
for (const [from, to] of voice) {
	const a = Math.floor(from / FRAME);
	const b = Math.ceil(to / FRAME);
	for (let f = a; f < b && f < speech.length; f++) speech[f] = 1;
}
assert.ok(fitDelays(speech, kept)?.fits);

const inventory = read('src/lib/server/inventory.ts');
assert.ok(!/existingRanked\s*<=/.test(inventory), 'inventory must check TMDB export even with existing titles');
assert.ok(/Math\.max\(status\.startedAt, now - 3 \* 60_000\)/.test(inventory), 'recent per-hour speed window');
assert.ok(/AniDream: \{ at: 1, gap: 400 \}/.test(inventory));
const anidream = read('src/lib/server/sources/anidream.ts');
assert.ok(/CALL_GAP_MS = 400/.test(anidream) && /coolUntil/.test(anidream) && /noteRateLimit/.test(anidream));
const animegg = read('src/lib/server/sources/animegg.ts');
assert.ok(/SEARCH_WAIT = 28_000/.test(animegg) && /noteNoAnswer\('Animegg'\)/.test(animegg));
const availability = read('src/lib/server/availability.ts');
assert.ok((availability.match(/50_000/g) || []).length >= 4, 'Animegg waits long enough in checks');
const refusals = read('src/lib/server/siteRefusals.ts');
assert.ok(/'7Movies': \{ base: 'https:\/\/embed\.vidrift\.net\/embed2\/play', autoSolve: true \}/.test(refusals));
assert.ok(/'7Movies': 5000/.test(refusals) && /function noteRateLimited/.test(refusals) && /function rateLimitedFor/.test(refusals) && /function paceRequest/.test(refusals));
const health = read('src/routes/api/online/source-health/+server.ts');
assert.ok(/embed\.vidrift\.net\/embed2\/play/.test(health) && /timeout: 40_000/.test(health));
const main = read('electron/main.cjs');
const pageFetch = main.slice(main.indexOf('function fetchFromSitePageOnce'), main.indexOf('function fetchFromSitePage('));
assert.ok(!/challenge-platform/.test(pageFetch.replace(/\/\/[^\n]*/g, '')), 'player pages with a normal Cloudflare script are not challenges');
assert.ok(/_cf_chl_opt\|cf-chl-/.test(pageFetch));
assert.ok(/Object\.fromEntries\(r\.headers\)/.test(pageFetch) && /headers: answer\.h/.test(pageFetch), 'in-page fetches return response headers (Retry-After)');
const electronFetch = read('src/lib/server/electron-fetch.ts');
assert.ok(/headers: m\.headers/.test(electronFetch));
const vidrift = read('src/lib/server/sources/vidrift.ts');
assert.ok(/'rigel'/.test(vidrift) && /RIGEL_HEADERS/.test(vidrift) && /isDirectFile/.test(vidrift) && /providerLanes/.test(vidrift), '7Movies asks Rigel and plays its direct MP4s');
assert.ok(/'rate limited'/.test(vidrift) && /'unconfirmed'/.test(vidrift) && /return 'server error'/.test(vidrift));
assert.ok(!/sourceRouteBlockedUntil/.test(vidrift), 'one 7Movies lane answering 502 must not block the other lanes');
const movy = read('src/lib/server/sources/movy.ts');
assert.ok(/movyInventoryCheck/.test(movy) && /api\.wecollege\.net/.test(movy) && /'phoenix'/.test(movy) && /'rate limited'/.test(movy));
assert.ok(/function decryptMovy/.test(movy) && /function movySeed/.test(movy) && /mvm1|MAGIC/.test(movy), 'Movy uses its seeded encrypted API');
const movyAsk = movy.slice(movy.indexOf('async function askOne'), movy.indexOf('type AskSummary'));
assert.ok(/res\.status === 500 && text\.trimStart\(\)\.startsWith\('\{'\)/.test(movyAsk), 'Movy JSON no-copy 500s are a no; HTML/gateway errors are not');
assert.ok(/res\.status === 429/.test(movyAsk) && /res\.status === 401/.test(movyAsk) && /AbortSignal\.timeout\(SERVER_TIMEOUT\)/.test(movyAsk));
const movyAskAll = movy.slice(movy.indexOf('function askServers'), movy.indexOf('/* ------------------------------------------------ its servers */'));
assert.ok(/servers\.map/.test(movyAskAll) && /settleFirst/.test(movyAskAll) && /movySeed\(what\.id, signal, true\)/.test(movyAskAll), 'Movy asks its servers at once, settles on the first, and refreshes an expired seed');
const movyCheck = movy.slice(movy.indexOf('export async function movyInventoryCheck'), movy.indexOf('\n}', movy.indexOf('export async function movyInventoryCheck')) + 2);
assert.ok(/summary\.seedFailed \|\| summary\.failed > 0/.test(movyCheck), 'Movy gateway errors/timeouts are no answer, not a no');
assert.ok(/summary\.limited/.test(movyCheck) && /summary\.no > 0/.test(movyCheck), 'Movy rate limits and real no-copy answers are told apart');
const inv = read('src/lib/server/inventory.ts');
assert.ok(/limitedUntil/.test(inv) && /r\.answer === 'rate limited'/.test(inv) && /r\.answer === 'unconfirmed'/.test(inv));
assert.ok(/stale_no_parked_v1/.test(inv) && /SET state = 'skip' WHERE source IN \('7Movies', 'Movy'\)/.test(inv), 'old false no answers are parked out of counts until rechecked');
assert.ok(/NEXT_RANK_CHUNK = 5_000/.test(inv) && /setTimeout\(r, 0\)/.test(inv), 'inventory scans yield to timers/I/O instead of starving other lanes');
assert.ok(/25_000/.test(availability), 'KickAssAnime inventory waits longer than 8 s');
const vidriftCheck = read('src/lib/server/sources/vidrift.ts');
assert.ok(/meta\.bigbangUrl, meta\.bigbangFallback/.test(vidriftCheck) && !/Promise\.race/.test(vidriftCheck), '7Movies check verifies BigBang from boot before calling /api/source');
assert.ok(/const lanes = providerLanes\(meta, 'avc'\)/.test(vidriftCheck) && /failedLane/.test(vidriftCheck), '7Movies check walks the current lanes without letting one 502 hide the title');
assert.ok(/answer === 'refused' \|\| answer === 'rate limited'/.test(vidriftCheck) && /sawStreams \|\| failure === 'server error' \? 'unconfirmed' : 'no answer'/.test(vidriftCheck), '7Movies 502/no-copy answers do not become refused or a false no');
const refusalsDeadline = read('src/lib/server/siteRefusals.ts');
assert.ok(/deadline\?: number/.test(refusalsDeadline) && /status: 408/.test(refusalsDeadline), 'sourceFetch honours a check deadline instead of queuing late requests');
const skipPrepare = read('src/routes/api/watch/skip-found/prepare/+server.ts');
const skipMaker = read('src/routes/skip-maker/+page.svelte');
const combinedEpisodes = read('src/lib/server/combinedEpisodes.ts');
assert.ok(/original_language === 'ja' \|\| details\.original_language === 'zh'/.test(combinedEpisodes) && /tmdb-show5\|/.test(combinedEpisodes), 'Chinese animation counts as anime (Scissor Seven specials)');
const showFilmsSource = read('src/lib/server/showFilms.ts');
assert.ok(/language === 'ja' \|\| language === 'zh'/.test(showFilmsSource) && /show-films4\|/.test(showFilmsSource), 'donghua films and Specials tab agree');
const sourcePlacement = read('src/lib/server/sources/index.ts');
assert.ok(/\/\^ona\$\/i\.test\(e\.type\.trim\(\)\) && Boolean\(e\.mal \|\| e\.anilist\)/.test(sourcePlacement), 'AniPM ID-backed ONA extras are admitted as specials');
assert.ok(/kaa-placed-v6\|/.test(sourcePlacement) && /anipm-placed-v9\|/.test(sourcePlacement) && /animesuge-placed-v7\|/.test(sourcePlacement) && /anidream-placed-v2\|/.test(sourcePlacement), 'special placement caches refresh after the ONA mapping fix');
const watchPlayer = read('src/lib/WatchPlayer.svelte');
assert.ok(/lang\b/.test(skipPrepare) && /params\.get\('lang'\)/.test(skipMaker), 'skip-maker compares the sound track the TV is playing');
assert.ok(/key: copy, lang: file\.audio/.test(watchPlayer) && /fid: file\.fid, key: copy, lang \}/.test(watchPlayer), 'TV passes the playing audio language to skip-maker');
assert.ok(/tries > 18/.test(watchPlayer) && /10_000/.test(watchPlayer), 'TV polls for found skips instead of only 30/75 s');
assert.ok(/timingAfterSeek/.test(read('src/lib/subtitleSync.ts')) && /syncNow\(\): void \{\s*this\.apply\(true\)/.test(read('src/lib/subtitleSync.ts')), 'a seek keeps the plan timing outside partial speech coverage');

const ui = read('src/routes/settings/owner/Inventory.svelte');
assert.ok(/Rate limited, trying again at/.test(ui));
const sync = read('src/lib/subtitleSync.ts');
assert.ok(/mismatchInfo\(\)/.test(sync) && /previous\.clear >= 0\.25/.test(sync));

// Bleach S7E11: karaoke syllables are positioned single tokens; whole English lyrics stay.
const karaoke = [
	{ style: 'Bleach ED 12 - Romanji', start: 10, end: 12, raw: '{\\pos(100,20)\\alpha&HFF&\\fry90\\t(0,300,\\fry0)}ki', text: 'ki' },
	{ style: 'Bleach ED 12 - Romanji', start: 10, end: 12, raw: '{\\pos(130,20)\\alpha&HFF&\\fry90\\t(0,300,\\fry0)}ma', text: 'ma' },
	{ style: 'Bleach ED 12 - Romanji', start: 17, end: 19, raw: '{\\pos(10,20)\\alpha&HFF&\\fry90\\t(0,300,\\fry0)}de', text: 'de' },
	{ style: 'Bleach ED 12 - English', start: 10, end: 13, raw: '{\\blur1.2\\fade(0,200)}Please don\'t go anymore', text: "Please don't go anymore" },
	{ style: 'Sign', start: 20, end: 23, raw: '{\\pos(50,80)}DANGER', text: 'DANGER' }
];
assert.deepEqual(fragmentFlags(karaoke), [true, true, true, false, false], 'karaoke tokens hidden, full lyrics/signs kept');
const player = read('src/lib/WatchPlayer.svelte');
assert.ok(/fragmentFlags\(/.test(player) && /c\.fragment && !styledShowing/.test(player), 'TV/plain captions skip karaoke fragments, libass still draws them');
assert.ok(/storyDuringCues\(/.test(player), 'player uses the shared story-during check');

// Preview dialogue inside an overlong database credits span is not story over the song.
const previewCues = [1400.04, 1401.65, 1405.12, 1407.19].map((start, i) => ({ start, end: start + 2, text: `Preview line ${i}` }));
const delay195 = (t) => t - 19.5;
assert.equal(storyDuringCues(previewCues, { type: 'credits', start: 1320, end: 1441 }, delay195), false, 'preview lines at the end of credits do not block auto-skip');
assert.equal(storyDuringCues([{ start: 1330, end: 1332, text: 'Early one' }, { start: 1340, end: 1342, text: 'Early two' }, { start: 1401, end: 1403, text: 'Later one' }], { type: 'credits', start: 1320, end: 1441 }, delay195), true, 'talk over the credits still counts');
assert.equal(storyDuringCues(previewCues, { type: 'credits', start: 1320, end: 1441, mixed: true }, delay195), true, 'mixed mark still wins');

// Post-credits scenes (Re:ZERO S3 from the live skip rows and subtitles): the ending song ends
// 27–97 s before the end and the episode's epilogue plays on, so the song is NOT closing credits
// (the scene plays after Skip Credits; auto-skip must not go to the next episode at the song).
const rezeroAfter = [{ start: 1393.5, end: 1396.7, text: 'I will have plenty of time with my wife' }, { start: 1402.9, end: 1406.3, text: 'Theresia, you are beautiful.' }];
assert.equal(storyAfterCues(rezeroAfter, { type: 'credits', start: 1233.5, end: 1324.8 }, 1421.5, (t) => t), true, 'Re:ZERO S3E13 epilogue after the ending song');
assert.equal(storyAfterCues([{ start: 1667, end: 1671, text: 'Besides, frankly, they are all a lot stronger than me.' }], { type: 'credits', start: 1526.8, end: 1616.8 }, 1690.9, (t) => t), true, 'epilogue dialogue 20 s before the end (S3E12)');
assert.equal(storyAfterCues([{ start: 1396.1, end: 1398.9, text: 'Iris and the Thorn King?' }], { type: 'credits', start: 1305, end: 1395 }, 1421.6, (t) => t), true, 'short 27 s tail still has its scene (S3E10)');
assert.equal(storyAfterCues([{ start: 1380, end: 1385, text: 'Over the song' }], { type: 'credits', start: 1320, end: 1400 }, 1421.5, (t) => t), false, 'dialogue before the credits end is not after them');
// Bleach on KickAssAnime (1516 s cut): ending song 1331.1–1420.6, preview/skit dialogue to video
// 1460.8 s, then the production roll to 1516 s. The skit is 55 s before the end: closing credits.
// The ParanDark subtitle runs +16.2 s behind the 25:16 video, so raw cues map through subTimeAt.
const bleachAfter = [{ start: 1421.1, end: 1438.1, text: "Shinigami's Illustrated Picture Book!" }, { start: 1441.5, end: 1444.5, text: "There's something wrong with this family." }];
assert.equal(storyAfterCues(bleachAfter, { type: 'credits', start: 1331.1, end: 1420.6 }, 1516.2, (t) => t - 16.2), false, 'Bleach skit then production roll stays closing credits');
assert.equal(storyAfterCues([{ start: 1400, end: 1402, text: '♪ song line' }, { start: 1487, end: 1490, text: '[closing logo]' }], { type: 'credits', start: 1331.1, end: 1420.6 }, 1516.2, (t) => t), false, 'songs and bracketed sounds are not story');
assert.equal(storyAfterCues([{ start: 1415, end: 1420, text: 'A lasting stinger.' }], { type: 'credits', start: 1300, end: 1395 }, 1410, (t) => t), false, 'parts ending within 20 s of the end keep the classic rule');
assert.equal(storyAfterCues([{ start: 1475, end: 1478, text: 'Still talking at the end.' }], { type: 'credits', start: 1331.1, end: 1420.6 }, 1516.2, (t) => t - 16.2), true, 'dialogue in the last 30 s (here a scene running to the end) is story');

// Bleach S7E11 cut handling: Anime Skip beats AniSkip's overlong ending; other-cut IntroDB is dropped.
const aniSkip = [
	{ type: 'intro', start: 0.066, end: 90.066 },
	{ type: 'recap', start: 95.117, end: 171.29 },
	{ type: 'credits', start: 1320, end: 1435 }
];
const animeSkip = [
	{ type: 'intro', start: 0.1667, end: 100.5 },
	{ type: 'recap', start: 100.5, end: 170.5 },
	{ type: 'credits', start: 1322, end: 1411 }
];
const introDb = [{ type: 'intro', start: 0, end: 100.2, votes: 2 }, { type: 'credits', start: 1320, end: 1441, votes: 1 }];
assert.deepEqual(chooseSkipSegments({ aniSkip, animeSkip, introDb, theIntroDb: { segments: [], otherCut: false }, mixedKinds: [], animeSkipCut: 'match', duration: 1470 }),
	animeSkip.map(({ type, start, end }) => ({ type, start, end })), 'Anime Skip wins ties for the 24:30 cut');
assert.deepEqual(chooseSkipSegments({ aniSkip: [], animeSkip: [], introDb, theIntroDb: { segments: [], otherCut: false }, mixedKinds: [], animeSkipCut: 'other', duration: 1516 }),
	[], 'IntroDB times for another cut are left out');
// Anime Skip stamps: a duplicate stamp of one kind (plain + mixed) is one part, not a cut-short one.
const stamp = (at, name) => ({ at, type: { name } });
assert.deepEqual(animeSkipParts([stamp(0, 'Canon'), stamp(1320, 'Credits'), stamp(1322, 'Mixed Credits'), stamp(1411, 'Canon')], 1470, 1470),
	[{ type: 'credits', start: 1320, end: 1411, mixed: true }], 'duplicate credits stamp keeps the whole part and the mixed mark');
assert.deepEqual(animeSkipParts([stamp(0, 'Canon'), stamp(1320, 'Mixed Credits'), stamp(1322, 'Credits'), stamp(1411, 'Canon')], 1470, 1470),
	[{ type: 'credits', start: 1320, end: 1411, mixed: true }], 'mixed first then plain keeps both');
// Real Re:ZERO S2E16 stamps from Anime Skip: credits run from the Mixed Credits stamp to the next other kind.
assert.deepEqual(
	animeSkipParts([stamp(0, 'Canon'), stamp(105.63, 'Title Card'), stamp(110.62, 'Canon'), stamp(1607.03, 'Mixed Credits'), stamp(1765.55, 'Title Card')], 1770, 1770),
	[{ type: 'credits', start: 1607.03, end: 1765.55, mixed: true }],
	'Anime Skip Mixed Credits to the next stamp'
);
assert.deepEqual(animeSkipParts([stamp(0, 'Mixed Intro'), stamp(66.99, 'Canon'), stamp(1599.95, 'Mixed Credits'), stamp(1688.76, 'Canon'), stamp(1767.03, 'Title Card')], 1770, 1770),
	[{ type: 'intro', start: 0, end: 66.99, mixed: true }, { type: 'credits', start: 1599.95, end: 1688.76, mixed: true }],
	'Anime Skip Mixed Intro and Mixed Credits');
const skFound = read('src/routes/api/watch/skip-found/+server.ts');
assert.ok(/\[a-z\]\[a-z0-9-\]\*:/.test(skFound) && !/\(vidrift\|movy\|/.test(skFound), 'skip-found accepts every source share key (KickAssAnime and the rest)');
assert.ok(/theirs\.v === 2/.test(skFound) && /sharedPut\('skips', key, \{ v: 2, segments: clean \}\)/.test(skFound), 'skip-found shares and accepts only the fixed finder version');
assert.ok(/skip-found-better-match/.test(read('src/lib/server/db/index.ts')), 'previously found skips are found again on the fixed finder');
const finder = read('src/lib/skipFinder.ts');
assert.ok(/f\.source === 'KickAssAnime'/.test(finder), 'KickAssAnime copies can be compared with the next episode');
assert.ok(/betterFound\(mine \?\? \[\], forMine\)/.test(finder) && /wholeCredits\(mine\)/.test(finder), 'skip finder compares on past a short credit roll until the whole ending song is found');
assert.ok(/closingHere\(/.test(watchPlayer) && !/duration - 20/.test(watchPlayer), 'TV closing credits use the two-minute closing window (ending song + preview/skit/roll after it)');
assert.ok(/function closingHere\(seg: SkipSegment\): boolean \{\s*return closingCredits\(seg, duration\) && !storyAfterCues\(subtitleCues, seg, duration, subTimeAt\)/.test(watchPlayer), 'a credits part with a post-credits story scene left to play is not closing credits');
assert.ok(/closingHere\(seg\) && next && playable\(next\)/.test(watchPlayer), 'auto-skip goes straight to the next episode on closing credits');
assert.ok(/wholeCredits\(reference\)/.test(finder) && /betterFound\(reference, forCopy\)/.test(finder), 'downloaded-sound reference also keeps the longer credits part');
assert.ok(/ownTrack/.test(player) && /askComputerForSkips\(ep, file, key, copy, fromAniSkip\)/.test(player), 'TV asks the computer for separate-sound-track copies');
assert.ok(/syncNow\(\)/.test(player) && /syncNow\(\): void/.test(read('src/lib/subtitleSync.ts')), 'a skip applies the new plan delay at once');
assert.ok(/code !== 'ENOSPC'/.test(read('src/lib/server/previewStrips.ts')), 'preview strips tolerate a full disk');
assert.ok(/problem\?\.code === 'ENOSPC'/.test(read('src/routes/api/watch/show-audio/+server.ts')) && /errcode === 13/.test(read('src/routes/api/watch/show-audio/+server.ts')), 'remembering a show audio choice tolerates a full disk');

// Report #372 (Black Dynamite S1E9 on Movy): the player switched to the phoenix copy (sun2, 1080p) and its
// pieces trickled at 0.4 Mbps for 28 s while the copy it left (late-water) played smoothly. Choosing Movy's
// best server now also times a real piece from each copy, and passes over a copy whose server is slow now.
assert.equal(playsFast({ mbps: 8, speed: 0.4 }), false, '0.4 Mbps for an 8 Mbps copy is a slow server');
assert.equal(playsFast({ mbps: 8, speed: 1.5 }), true);
assert.equal(playsFast({ mbps: 8 }), true, 'no sample is not held against a copy');
assert.equal(playsFast({ mbps: 0.5, speed: 0.4 }), true, 'a low-bitrate copy can play at 0.4 Mbps');
assert.ok(/export function playsFast/.test(read('src/lib/server/playlistFacts.ts')) && /speedOf\(/.test(read('src/lib/server/playlistFacts.ts')), 'playlist facts can time one piece');
const movyRank = movy.slice(movy.indexOf('async function noteServers'), movy.indexOf('export type MovyServers'));
assert.ok(/playlistFacts\(url, MOVY_HEADERS, \{ speed: true \}\)/.test(movyRank) && /const usable = copies\.filter\(playsFast\)/.test(movy) && /Number\(playsFast\(b\)\) - Number\(playsFast\(a\)\)/.test(movyRank), 'Movy samples real piece speed when ranking its servers');
assert.ok(/sorted\.map\(\(\{ speed: _speed, \.\.\.rest \}\) => rest\)/.test(movyRank), 'the one-time speed is not kept for days in the server cache');
// The timing itself, against a local playlist: a piece sent at once is fast, a trickling one is slow.
const local = createServer((req, res) => {
	const playlist = (seg) => ['#EXTM3U', '#EXTINF:5,', seg, '#EXTINF:5,', seg, '#EXTINF:5,', seg, ''].join('\n');
	// (Byte ranges given in the playlist, so the size probe doesn't ask these servers for anything.)
	const ranged = (seg) => ['#EXTM3U', '#EXT-X-BYTERANGE:300000@0', '#EXTINF:5,', seg, '#EXT-X-BYTERANGE:300000@0', '#EXTINF:5,', seg, '#EXT-X-BYTERANGE:300000@0', '#EXTINF:5,', seg, ''].join('\n');
	if (req.url === '/fast.m3u8' || req.url === '/slow.m3u8') {
		res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
		res.end(playlist(req.url === '/fast.m3u8' ? '/fast.ts' : '/slow.ts'));
		return;
	}
	if (req.url === '/hang.m3u8' || req.url === '/stall.m3u8') {
		res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
		res.end(ranged(req.url === '/hang.m3u8' ? '/hang.ts' : '/stall.ts'));
		return;
	}
	if (req.url === '/hang.ts') {
		// (Takes the request and never answers: what a stalled Movy server looks like.)
		req.on('close', () => res.destroy());
		return;
	}
	if (req.url === '/stall.ts') {
		res.writeHead(200, { 'content-length': 300000 });
		res.flushHeaders();
		req.on('close', () => res.destroy());
		return;
	}
	if (req.url === '/fast.ts') {
		res.writeHead(200, { 'content-length': 300000 });
		res.end(Buffer.alloc(300000, 7));
		return;
	}
	if (req.url === '/slow.ts') {
		res.writeHead(200, { 'content-length': 300000 });
		let sent = 0;
		const timer = setInterval(() => {
			if (res.destroyed || sent >= 300000) { clearInterval(timer); if (!res.destroyed) res.end(); return; }
			res.write(Buffer.alloc(4096, 7));
			sent += 4096;
		}, 60);
		req.on('close', () => clearInterval(timer));
		return;
	}
	res.writeHead(404); res.end();
});
await new Promise((done) => local.listen(0, '127.0.0.1', done));
const localBase = `http://127.0.0.1:${local.address().port}`;
const [fastFacts, slowFacts, hangFacts, stallFacts] = await Promise.all([
	playlistFacts(`${localBase}/fast.m3u8`, {}, { speed: true, speedMs: 2000 }),
	playlistFacts(`${localBase}/slow.m3u8`, {}, { speed: true, speedMs: 420 }),
	playlistFacts(`${localBase}/hang.m3u8`, {}, { speed: true, speedMs: 500 }),
	playlistFacts(`${localBase}/stall.m3u8`, {}, { speed: true, speedMs: 500 })
]);
local.close();
assert.ok(fastFacts?.speed > 2 && fastFacts.minutes === 0.3, `fast piece timed ${JSON.stringify(fastFacts)}`);
assert.ok(slowFacts?.speed > 0 && slowFacts.speed < 1, `slow piece timed ${JSON.stringify(slowFacts)}`);
assert.equal(playsFast({ mbps: 8, speed: slowFacts.speed }), false, 'the trickling copy is passed over');
assert.equal(hangFacts?.speed, 0, `a server that never answers the sample is 0 Mbps: ${JSON.stringify(hangFacts)}`);
assert.equal(stallFacts?.speed, 0, `a server that sends no bytes in the sample is 0 Mbps: ${JSON.stringify(stallFacts)}`);
assert.equal(playsFast({ mbps: hangFacts.mbps, speed: hangFacts.speed }), false, 'a stalled copy is passed over');
assert.equal(playsFast({ mbps: stallFacts.mbps, speed: stallFacts.speed }), false, 'a copy that sends no bytes is passed over');

// A second caption job waiting behind a long first one is still alive after 60 s while the hidden page works.
{
	const realNow = Date.now;
	let now = 1_000_000;
	Date.now = () => now;
	const sendDescriptor = Object.getOwnPropertyDescriptor(process, 'send');
	Object.defineProperty(process, 'send', { value: () => {}, configurable: true, writable: true });
	try {
		const { askAutoCaptions, autoCaptionState, nextAutoCaptionJob } = loadTs('src/lib/server/autoCaptions.ts', {
			'node:crypto': await import('node:crypto'),
			'./db/queries': { savedSubtitle: () => null, saveSubtitle: () => {} },
			'$lib/i18n/languages': {
				languageFromLabel: (text) => ({ code: String(text ?? '').slice(0, 2).toLowerCase() }),
				languageCodeOf: (text) => String(text ?? '').slice(0, 2).toLowerCase(),
				languageByCode: (code) => ({ code, name: code === 'en' ? 'English' : String(code) })
			}
		});
		const ask = (copy) => ({ copy, master: `master-${copy}`, language: 'en', audio: 'default', show: copy, title: copy, duration: 60 });
		assert.equal(askAutoCaptions(ask('one')).state, 'asked');
		assert.equal(nextAutoCaptionJob()?.copy, 'one');
		assert.equal(askAutoCaptions(ask('two')).state, 'asked');
		now += 61_000;
		assert.equal(autoCaptionState('two', 'en', 'default').state, 'asked', 'queued job waits while the first is being worked on');
		assert.equal(nextAutoCaptionJob()?.copy, 'two', 'queued job is not dropped as interrupted after 60 s');
	} finally {
		Date.now = realNow;
		if (sendDescriptor) Object.defineProperty(process, 'send', sendDescriptor);
		else delete process.send;
	}
}
console.log('source fixes ok');
